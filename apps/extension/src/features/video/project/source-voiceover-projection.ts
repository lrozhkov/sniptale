import { REVIEW_VOICEOVER_CONTINUITY_EPSILON } from '../review/voiceover-edits';
import type {
  VideoProjectAudioClip,
  VideoProjectClip,
  VideoProjectSourceVoiceoverDocument,
  VideoProjectSourceVoiceoverHold,
  VideoProjectVideoClip,
} from './types/model';
import {
  projectSourceVoiceoverPlacement,
  sourceVoiceoverPlacementRange,
} from './voiceover-placement';

const MAX_PROJECTED_VOICEOVER_SLICES = 65_536;
const MAX_VOICEOVER_PROJECTION_WORK = 262_144;
const MAX_VOICEOVER_JOIN_CHECKS = 1_048_576;
// Each join can shift the chain end by the matching tolerance, plus rounding.
// The playback index also checks adjacent cells of width twice that tolerance.
const JOIN_ENDPOINT_SLACK =
  2 * (MAX_PROJECTED_VOICEOVER_SLICES + 4) * REVIEW_VOICEOVER_CONTINUITY_EPSILON;

type Placement = VideoProjectAudioClip | VideoProjectVideoClip;

function holdBoundary(holds: readonly VideoProjectSourceVoiceoverHold[], time: number) {
  let low = 0;
  let high = holds.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (holds[middle]!.sourceTime < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

interface ProjectionGroup {
  document: VideoProjectSourceVoiceoverDocument;
  candidates: readonly Placement[];
}

function projectedJoinsFit(groups: readonly ProjectionGroup[]): boolean {
  let remainingSlices = MAX_PROJECTED_VOICEOVER_SLICES;
  let remainingChecks = MAX_VOICEOVER_JOIN_CHECKS;
  for (const { document, candidates } of groups) {
    const starts: number[] = [];
    const ends: number[] = [];
    for (const placement of candidates) {
      const views = projectSourceVoiceoverPlacement(
        document.take,
        document.reference,
        placement,
        document.playbackClock
      );
      remainingSlices -= views.length;
      if (remainingSlices < 0) return false;
      for (const view of views) {
        starts.push(view.timelineStart);
        ends.push(view.timelineStart + view.duration);
      }
    }
    starts.sort((a, b) => a - b);
    ends.sort((a, b) => a - b);
    let first = 0;
    let pastLast = 0;
    for (const start of starts) {
      while (first < ends.length && ends[first]! < start - JOIN_ENDPOINT_SLACK) first++;
      while (pastLast < ends.length && ends[pastLast]! <= start + JOIN_ENDPOINT_SLACK) pastLast++;
      remainingChecks -= pastLast - first;
      if (remainingChecks < 0) return false;
    }
  }
  return true;
}

/** Limits current Native occurrence expansion before publication or mounted mutation. */
export function sourceVoiceoverProjectionFits(
  documents: readonly VideoProjectSourceVoiceoverDocument[] | undefined,
  clips: readonly VideoProjectClip[]
): boolean {
  const retained = documents?.filter((document) => document.playbackClock);
  if (!retained?.length) return true;
  const placements = new Map<string, Placement[]>();
  const key = (asset: string, instance: string) => JSON.stringify([asset, instance]);
  for (const clip of clips) {
    if (clip.type !== 'VIDEO' && clip.type !== 'AUDIO') continue;
    const id = key(clip.assetId, clip.sourceInstanceId ?? clip.id);
    const group = placements.get(id);
    if (group) group.push(clip);
    else placements.set(id, [clip]);
  }
  let work = 0;
  let projected = 0;
  let joinChecks = 0;
  const groups: ProjectionGroup[] = [];
  for (const document of retained) {
    const { assetId, sourceInstanceId } = document.binding;
    const candidates = placements.get(key(assetId, sourceInstanceId)) ?? [];
    const paired = document.originalAudioSourceInstanceId;
    const clock = document.playbackClock!;
    const sourceAnchors = document.take.sourceAnchor?.length ?? 0;
    const pairedCount =
      paired && document.originalAudioMuteVolume !== undefined
        ? (placements.get(key(assetId, paired))?.length ?? 0)
        : 0;
    let slices = 0;
    let occurrenceWork = clips.length;
    for (const clip of candidates) {
      const { start, end } = sourceVoiceoverPlacementRange(clip);
      if (end <= start) continue;
      const sceneHolds = holdBoundary(clock.scene, end) - holdBoundary(clock.scene, start);
      const audioHolds = holdBoundary(clock.audio, end) - holdBoundary(clock.audio, start);
      const boundaries = 1 + sceneHolds + 2 * audioHolds;
      slices += boundaries + sourceAnchors + document.reference.length;
      occurrenceWork += boundaries + sourceAnchors + document.reference.length;
      if (slices + projected > MAX_PROJECTED_VOICEOVER_SLICES) return false;
    }
    projected += slices;
    joinChecks += slices * slices;
    if (slices) groups.push({ document, candidates });
    // Paired attenuation consults the retained placement views for each original clip.
    work += occurrenceWork * (1 + pairedCount);
    if (work > MAX_VOICEOVER_PROJECTION_WORK) return false;
  }
  return joinChecks <= MAX_VOICEOVER_JOIN_CHECKS || projectedJoinsFit(groups);
}
