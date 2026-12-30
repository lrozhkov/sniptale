import { reviewSegmentResultTime } from '../time-segment';
import type { ReviewEdit } from '../types';
import { retimeTrack } from './clips';
import { endsAt, sequenceDuration, spanSegments } from './clock';
import type { ReviewSequence, SequenceClip, SequenceTrack } from './model';

/** Copy packets only for an ordered subset of one original. Cuts here belong to the muxer. */
export function sequenceOutput(
  sequence: ReviewSequence,
  boundaries?: readonly number[],
  audio?: Parameters<typeof sequenceDuration>[1]
) {
  const duration = sequenceDuration(sequence, audio);
  const track = sequence.tracks[0];
  const source = sequence.sources[0];
  const mixed = { cuts: null, duration, mix: true, native: false };
  if (
    !track ||
    !source ||
    sequence.tracks.length !== 1 ||
    sequence.sources.length !== 1 ||
    sequence.backgrounds.length ||
    !duration
  )
    return mixed;
  const cuts: ReviewEdit[] = [];
  let previous: SequenceClip | undefined;
  let offset = 0;
  let mix = !!(
    sequence.sounds.length ||
    track.gains.length ||
    track.audio.muted ||
    track.audio.volume !== 1 ||
    track.audio.audioProcessing ||
    track.audio.ranges?.length ||
    track.audio.mutes?.length
  );
  function remove(start: number, end: number) {
    if (start === end) return;
    cuts.push({
      id: 'skip-' + cuts.length,
      kind: 'cut',
      start,
      end,
      requestedStart: start,
      requestedEnd: end,
    });
  }
  let render = !!(
    !!sequence.composition ||
    track.webcam?.enabled ||
    track.layerStyle ||
    !track.visible ||
    track.hidden.length ||
    track.joins.length ||
    track.styles.length ||
    track.positions.length ||
    track.position.layout.kind !== 'full' ||
    track.position.crop ||
    track.decoration ||
    track.appearance.background.enabled ||
    track.appearance.windowHeader ||
    track.appearance.sourceFilters
  );
  for (const clip of track.clips) {
    if (clip.cut?.mode === 'ripple') continue;
    if (
      clip.cut ||
      clip.rate !== 1 ||
      clip.holds.length ||
      clip.sourceId !== source.id ||
      (previous ? !endsAt(previous, clip.start) : clip.start !== 0) ||
      clip.sourceStart < offset ||
      clip.sourceEnd <= clip.sourceStart
    )
      return mixed;
    remove(offset, clip.sourceStart);
    offset = clip.sourceEnd;
    previous = clip;
    render ||=
      !!clip.framing || !!clip.appearance || !!clip.syncOffset || !!clip.fadeIn || !!clip.fadeOut;
    mix ||= !!clip.audio;
  }
  if (!previous || !endsAt(previous, duration)) return mixed;
  remove(offset, source.duration);
  // Exact keys are required at the muxer. Allow for sub-microsecond rounding of edit math.
  function packetTime(time: number) {
    if (time === 0 || time === source!.duration || boundaries?.includes(time)) return time;
    return boundaries?.find((key) => Math.abs(key - time) < 0.000001);
  }
  for (const cut of cuts) {
    const start = packetTime(cut.start);
    const end = packetTime(cut.end);
    if (start === undefined || end === undefined || start >= end) return mixed;
    cut.start = cut.requestedStart = start;
    cut.end = cut.requestedEnd = end;
  }
  return { cuts: render ? null : cuts, duration, mix, native: !render && !cuts.length };
}

/** Only an unmodified file clock can reuse the temporary exclusions of a selection. */
export function sequencePacketCuts(
  output: ReturnType<typeof sequenceOutput>,
  edits: ReviewEdit[],
  fragment?: { sourceDuration: number | undefined; boundaries: readonly number[] }
): ReviewEdit[] | null {
  if (!fragment || !output.native) return edits.length ? null : output.cuts;
  const { sourceDuration, boundaries } = fragment;
  if (!sourceDuration || boundaries.at(-1) !== sourceDuration) return null;
  const cuts: ReviewEdit[] = [];
  for (const edit of edits) {
    if (
      edit.kind !== 'cut' ||
      edit.transition ||
      (edit.start !== 0 && edit.end !== output.duration)
    )
      return null;
    // Only the generated trailing exclusion ends on the computed timeline endpoint.
    // Keep every selected edge exact, including Advanced requests just off a key.
    const end = edit.end === output.duration ? sourceDuration : edit.end;
    if (edit.start >= end || !boundaries.includes(edit.start) || !boundaries.includes(end))
      return null;
    cuts.push(end === edit.end ? edit : { ...edit, end, requestedEnd: end });
  }
  return cuts;
}

/** A file's independent sample boundaries are local to each occurrence on the output. */
export function sequenceBoundaries(
  sequence: ReviewSequence,
  sourceId: string,
  keys: readonly number[]
) {
  const source = sequence.sources[0];
  const points = new Set([0, sequenceDuration(sequence)]);
  if (source?.id === sourceId && sequenceOutput(sequence).native) {
    // The toolbar and End key use the projected end. Interior keys retain the file's exact PTS.
    for (const key of keys) if (key > 0 && key < source.duration) points.add(key);
    return [...points].sort((a, b) => a - b);
  }
  for (const track of sequence.tracks)
    for (const clip of track.clips) {
      if (clip.cut || clip.sourceId !== sourceId) continue;
      const segments = spanSegments(clip);
      for (const physical of keys) {
        const key = physical + (clip.syncOffset ?? 0);
        if (key < clip.sourceStart || key > clip.sourceEnd) continue;
        // A key exactly on an insertion belongs to its leading edge.
        const part = segments.find((item) => key <= item.sourceEnd);
        if (part)
          points.add(
            part.kind === 'freeze' ? part.resultStart : reviewSegmentResultTime(part, key)
          );
      }
    }
  return [...points].sort((a, b) => a - b);
}

function hiddenHolds(track: SequenceTrack) {
  return track.clips.flatMap((clip) =>
    clip.still || clip.cut?.mode === 'ripple' || !clip.holds.length
      ? []
      : spanSegments(clip).filter((part) => part.kind === 'freeze')
  );
}

/** Each endpoint at a collapsed hold stays on its own side of the edit. */
export function resultToAuthoredTime(
  track: SequenceTrack,
  time: number,
  edge: 'start' | 'end' = 'start'
) {
  let result = time;
  for (const hold of hiddenHolds(track)) {
    if (result < hold.resultStart || (result === hold.resultStart && edge === 'end')) break;
    result += hold.resultEnd - hold.resultStart;
  }
  return result;
}

/** Suppressing holds in basic mode never rewrites the authored sequence or the other tracks. */
export function effectiveSequence(
  sequence: ReviewSequence,
  mode: 'basic' | 'advanced'
): ReviewSequence {
  if (mode === 'advanced') return sequence;
  let changed = false;
  const tracks = sequence.tracks.map((track) => {
    const holds = hiddenHolds(track);
    if (
      !holds.length &&
      !track.joins.length &&
      !track.styles.length &&
      !track.appearance.background.enabled &&
      !track.appearance.windowHeader &&
      !track.appearance.sourceFilters &&
      !track.clips.some((clip) => clip.appearance || clip.fadeIn || clip.fadeOut)
    )
      return track;
    changed = true;
    const shifted = retimeTrack(track, (time) => {
      let value = time;
      for (const { resultStart, resultEnd } of holds) {
        if (time <= resultStart) break;
        value -= Math.min(time, resultEnd) - resultStart;
      }
      return value;
    });
    const clips = shifted.clips.flatMap((clip) => {
      if (clip.cut?.mode === 'ripple') return [clip];
      if (clip.still) {
        const { appearance: _appearance, fadeIn: _fadeIn, fadeOut: _fadeOut, ...still } = clip;
        return [still];
      }
      if (clip.sourceStart === clip.sourceEnd) return [];
      const { appearance: _appearance, fadeIn: _fadeIn, fadeOut: _fadeOut, ...rest } = clip;
      return [{ ...rest, holds: [] }];
    });
    return {
      ...shifted,
      clips,
      joins: [],
      styles: [],
      appearance: { background: { enabled: false as const } },
    };
  });
  return changed ? { ...sequence, tracks } : sequence;
}
