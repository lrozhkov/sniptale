import { createSha256Digest, isSha256Digest } from '@sniptale/platform/security/digest';
import { parseVideoProjectVoiceTextSnapshot } from '../project/text/voice-take';
import { parseReviewOriginalSpeech, type ReviewOriginalSpeech } from './original-speech';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { parseVideoProjectTextBinding } from '../project/text/validation';
import {
  parseVideoProjectSourceVoiceoverDocuments,
  type VideoProjectSourceVoiceoverDocument,
} from '../project/source-voiceover';
import type { ReviewTimeSegment } from './time-segment';
import type {
  VideoProjectAsset,
  VideoProjectAudioClip,
  VideoProjectSourceVoiceoverClock,
} from '../project/types/model';
import type { VideoProjectTrack } from '../project/types/layout';
import { isVideoProjectAsset } from '../project/validation/assets';
import { isVideoProjectClip } from '../project/validation/clips';
import { isVideoProjectTrack } from '../project/validation/tracks';
import {
  MAX_VIDEO_PROJECT_DURATION_SECONDS,
  MAX_VIDEO_PROJECT_ITEMS,
} from '../project/validation/primitives';
import { createQuickEditAdvancedContent } from './advanced/defaults';
import type {
  QuickEditAudioClip,
  ReviewAudioRole,
  QuickEditAudioState,
  QuickEditVoiceoverAnchor,
} from './advanced/types';
import type { ReviewSpeechReplacement } from './speech-transcript';
import { loadQuickEditAdvancedContentState } from './advanced/validation';
import { MAX_AUDIO_ANCHOR_SPANS_PER_CLIP } from './voiceover-validation';
import { isReviewVoiceoverCut, projectReviewVoiceover } from './voiceover-edits';
import { retimeReviewVoiceover } from './voiceover-timing';

const MAX_VOICEOVER_SEGMENT_TIME = 172_800;
// Every extra Montage clip stores and validates another copy of this metadata.
const MAX_DUPLICATE_AUDIO_METADATA_CHARACTERS = 4 * 1024 * 1024;

type Lane = 'voiceover' | 'music';

/** The existing effective-features owner derives application before resource publication. */
interface ReviewProjectAudioApplication {
  originalAudioApplied: boolean;
  voiceoverApplied: boolean;
  musicApplied: boolean;
}

/** The workflow supplies admitted resource identities and neutral, localized track templates. */
export interface ReviewProjectAudioResources {
  assets: readonly { reviewAssetId: string; asset: VideoProjectAsset }[];
  tracks: Record<Lane, VideoProjectTrack> & Partial<Record<'sfx' | 'ambience', VideoProjectTrack>>;
  /** Hashes describe historical transfer provenance, never generation authority. */
  voiceSnapshots?: readonly { lane: Lane; clipId: string; basisHash: string }[];
}

/** Prepares historical snapshot hashes without consulting or authorizing current editable text. */
export async function prepareReviewProjectVoiceSnapshots(
  operationId: string,
  audio: Pick<QuickEditAudioState, 'voiceover' | 'music'>,
  audioTimeline?: readonly ReviewTimeSegment[]
): Promise<NonNullable<ReviewProjectAudioResources['voiceSnapshots']>> {
  const snapshots: NonNullable<ReviewProjectAudioResources['voiceSnapshots']>[number][] = [];
  for (const lane of ['voiceover', 'music'] as const) {
    for (const clip of audio[lane]) {
      if (
        !clip.textSnapshot ||
        (clip.sourceAnchor?.length && !audioTimeline) ||
        clip.dormant === true
      )
        continue;
      const basisHash = await createSha256Digest(
        JSON.stringify({
          kind: 'gallery-transfer',
          operationId,
          lane,
          clipId: clip.id,
          text: clip.textSnapshot,
        })
      );
      snapshots.push({ lane, clipId: clip.id, basisHash });
    }
  }
  return snapshots;
}

/** Refusals retain the complete source snapshot for the later publication workflow. */
export interface ReviewProjectAudioIssue {
  kind: 'audio-input' | 'audio-resources' | 'audio-track' | 'audio-asset' | 'audio-content';
  lane?: Lane;
  clipId?: string;
  field?: string;
}

/** Retains whole source takes and materializes result audio without acquiring or publishing bytes. */
export function planReviewProjectAudio(args: {
  operationId: string;
  audio: QuickEditAudioState;
  audioTimeline?: readonly ReviewTimeSegment[];
  application: ReviewProjectAudioApplication;
  source?: {
    binding: VideoProjectSourceVoiceoverDocument['binding'];
    reference: readonly ReviewTimeSegment[];
  };
  textDocumentIds?: { source: string; result: string; fragments?: ReadonlyMap<string, string> };
  mainDuration: number;
  originalAudioTarget?: NonNullable<VideoProjectAudioClip['originalAudioMute']>['targets'][number];
  resources?: ReviewProjectAudioResources;
}):
  | { status: 'blocked'; issues: ReviewProjectAudioIssue[] }
  | {
      status: 'prepared';
      assets: VideoProjectAsset[];
      tracks: VideoProjectTrack[];
      clips: VideoProjectAudioClip[];
      sourceVoiceoverDocuments: VideoProjectSourceVoiceoverDocument[];
      originalSpeech?: ReviewOriginalSpeech;
    } {
  const blocked = (...issues: ReviewProjectAudioIssue[]) => ({
    status: 'blocked' as const,
    issues,
  });
  const content = loadQuickEditAdvancedContentState({
    ...createQuickEditAdvancedContent(),
    audio: args.audio,
  });
  if (
    !content ||
    !isRecord(args.application) ||
    !['originalAudioApplied', 'voiceoverApplied', 'musicApplied'].every(
      (key) => typeof Reflect.get(args.application, key) === 'boolean'
    ) ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(args.operationId) ||
    !Number.isFinite(args.mainDuration) ||
    args.mainDuration <= 0 ||
    args.mainDuration > MAX_VIDEO_PROJECT_DURATION_SECONDS
  )
    return blocked({ kind: 'audio-input' });
  const audio = content.audio;
  const mutedByTakes = new Set(
    (audio.original.mutes ?? []).flatMap((mute) => (mute.kind === 'take' ? [mute.clipId] : []))
  );
  if (mutedByTakes.size && !args.originalAudioTarget)
    return blocked({ kind: 'audio-resources', field: 'original-target' });
  const roles: ReviewAudioRole[] = [];
  if (audio.voiceover.length || audio.laneVolumes || audio.roleProcessing?.voiceover)
    roles.push('voiceover');
  if (
    audio.music.some((clip) => !clip.role || clip.role === 'music') ||
    audio.laneVolumes ||
    audio.roleProcessing?.music
  )
    roles.push('music');
  for (const role of ['sfx', 'ambience'] as const)
    if (audio.roleProcessing?.[role] || audio.music.some((clip) => clip.role === role))
      roles.push(role);
  const originalSpeech =
    audio.originalSpeech === undefined ? undefined : structuredClone(audio.originalSpeech);
  if (!roles.length && !originalSpeech?.transcript.replacements.length)
    return {
      ...(originalSpeech === undefined ? {} : { originalSpeech }),
      status: 'prepared',
      assets: [],
      tracks: [],
      clips: [],
      sourceVoiceoverDocuments: [],
    };
  const resources = args.resources;
  if (!resources) return blocked({ kind: 'audio-resources' });
  const voiceSnapshots: NonNullable<ReviewProjectAudioResources['voiceSnapshots']> =
    resources.voiceSnapshots ?? [];
  if (resources.voiceSnapshots !== undefined && !Array.isArray(resources.voiceSnapshots))
    return blocked({ kind: 'audio-resources', field: 'text-snapshot' });
  const snapshotKeys = new Set<string>();
  for (const snapshot of voiceSnapshots) {
    if (
      !isRecord(snapshot) ||
      Object.keys(snapshot).some((key) => !['lane', 'clipId', 'basisHash'].includes(key)) ||
      (snapshot['lane'] !== 'voiceover' && snapshot['lane'] !== 'music') ||
      typeof snapshot['clipId'] !== 'string' ||
      typeof snapshot['basisHash'] !== 'string' ||
      !isSha256Digest(snapshot['basisHash']) ||
      !audio[snapshot['lane']].some(
        (clip) => clip.id === snapshot['clipId'] && clip.textSnapshot
      ) ||
      snapshotKeys.has(JSON.stringify([snapshot['lane'], snapshot['clipId']]))
    )
      return blocked({ kind: 'audio-resources', field: 'text-snapshot' });
    snapshotKeys.add(JSON.stringify([snapshot['lane'], snapshot['clipId']]));
  }
  const assetsByReviewId = new Map<string, VideoProjectAsset>();
  const assetIds = new Set<string>();
  for (const binding of resources.assets) {
    const asset = binding.asset;
    if (
      !binding.reviewAssetId ||
      binding.reviewAssetId.trim() !== binding.reviewAssetId ||
      binding.reviewAssetId.length > 256 ||
      assetsByReviewId.has(binding.reviewAssetId) ||
      !isVideoProjectAsset(asset) ||
      asset.type !== 'AUDIO' ||
      !asset.metadata.hasAudio ||
      !asset.metadata.mimeType.startsWith('audio/') ||
      asset.metadata.duration === null ||
      asset.metadata.duration <= 0 ||
      assetIds.has(asset.id)
    )
      return blocked({ kind: 'audio-asset', field: binding.reviewAssetId });
    assetsByReviewId.set(binding.reviewAssetId, asset);
    assetIds.add(asset.id);
  }
  const tracks: VideoProjectTrack[] = [];
  const clips: VideoProjectAudioClip[] = [];
  let duplicateMetadataCharacters = 0;
  const sourceVoiceoverDocuments: VideoProjectSourceVoiceoverDocument[] = [];
  const playbackClock =
    args.source && args.audioTimeline
      ? {
          scene: retainedHolds(args.source.reference),
          audio: retainedHolds(args.audioTimeline),
        }
      : undefined;
  const usedAssets = new Map<string, VideoProjectAsset>();
  const speechIssue = rebindReplacementAssets({
    replacements: originalSpeech?.transcript.replacements ?? [],
    assetsByReviewId,
    usedAssets,
    endField: 'original-speech-end',
  });
  if (speechIssue) return blocked(speechIssue);
  if (originalSpeech && !parseReviewOriginalSpeech(originalSpeech))
    return blocked({ kind: 'audio-input', field: 'original-speech' });
  for (const role of roles) {
    const lane = role === 'voiceover' ? 'voiceover' : 'music';
    const track = resources.tracks[role];
    if (
      !track ||
      !isVideoProjectTrack(track) ||
      track.kind !== 'AUDIO' ||
      !track.visible ||
      track.locked ||
      track.isRoot ||
      track.audioProcessing !== undefined ||
      track.audioMode !== undefined ||
      (track.audioVolume !== undefined && track.audioVolume !== 1) ||
      tracks.some((entry) => entry.id === track.id)
    )
      return blocked({ kind: 'audio-track', lane });
    tracks.push({
      ...structuredClone(track),
      ...(audio.roleProcessing?.[role]
        ? { audioProcessing: structuredClone(audio.roleProcessing[role]) }
        : {}),
      ...(audio.roleModes?.[role] ? { audioMode: audio.roleModes[role] } : {}),
      audioVolume: audio.laneVolumes?.[role] ?? 1,
      visible:
        lane === 'voiceover' ? args.application.voiceoverApplied : args.application.musicApplied,
    });
    // Keep original lane indexes for stable source identities across role changes.
    for (const [index, clip] of audio[lane].entries()) {
      if ((clip.role ?? lane) !== role) continue;
      const sourceAnchored = !!clip.sourceAnchor?.length;
      const retainIndependent = playbackClock && cutTouchesTake(clip, args.audioTimeline);
      const whole =
        (sourceAnchored && (retainIndependent || !args.audioTimeline)) ||
        (lane === 'voiceover' && clip.dormant === true);
      const field = whole
        ? undefined
        : clip.dormant
          ? 'dormant'
          : clip.sourceAnchor && !sourceAnchored
            ? 'sourceAnchor'
            : undefined;
      if (field) return blocked({ kind: 'audio-content', lane, clipId: clip.id, field });
      const asset = assetsByReviewId.get(clip.assetId);
      if (!asset)
        return blocked({ kind: 'audio-resources', lane, clipId: clip.id, field: clip.assetId });
      // This tolerance matches retained source-boundary arithmetic, not an audio-sample trim.
      if (clip.sourceOffset + clip.duration > asset.metadata.duration! + 1e-7)
        return blocked({ kind: 'audio-asset', lane, clipId: clip.id, field: 'source-end' });
      if (whole) {
        const result = convertSourceTake({
          input: args,
          audio,
          clip,
          lane,
          index,
          asset,
          track,
          suppress: mutedByTakes.has(clip.id),
          ...(retainIndependent && playbackClock
            ? { playbackClock: { ...playbackClock, ...(lane === 'music' ? { fill: true } : {}) } }
            : {}),
          assetsByReviewId,
          usedAssets,
        });
        if ('issue' in result) return blocked(result.issue);
        sourceVoiceoverDocuments.push(result.document);
        usedAssets.set(asset.id, asset);
        continue;
      }
      const audible = args.audioTimeline
        ? projectReviewVoiceover([clip], args.audioTimeline, lane === 'music' ? 'fill' : 'continue')
        : clip.freezePlacement
          ? projectReviewVoiceover([clip], audio.voiceoverSegments)
          : [clip];
      if (clips.length + sourceVoiceoverDocuments.length + audible.length > MAX_VIDEO_PROJECT_ITEMS)
        return blocked({
          kind: 'audio-content',
          lane,
          clipId: clip.id,
          field: 'held-placement-clips',
        });
      if (audible.length > 1) {
        duplicateMetadataCharacters +=
          (audible.length - 1) *
          JSON.stringify([
            clip.transcript,
            clip.textSnapshot,
            clip.audioProcessing,
            clip.gainPoints,
            ...(clip.beatMarkers ? [clip.beatMarkers] : []),
          ]).length;
        if (duplicateMetadataCharacters > MAX_DUPLICATE_AUDIO_METADATA_CHARACTERS)
          return blocked({
            kind: 'audio-content',
            lane,
            clipId: clip.id,
            field: 'held-placement-metadata',
          });
      }
      const transcript =
        clip.transcript === undefined ? undefined : structuredClone(clip.transcript);
      const replacementIssue = rebindReplacementAssets({
        replacements: transcript?.replacements ?? [],
        assetsByReviewId,
        usedAssets,
        endField: 'replacement-end',
        context: { lane, clipId: clip.id },
      });
      if (replacementIssue) return blocked(replacementIssue);
      const text = clip.textSnapshot;
      const digest = voiceSnapshots.find(
        (entry) => entry.lane === lane && entry.clipId === clip.id
      );
      const binding =
        text?.timeDomain === 'source' ? args.source?.binding : { kind: 'project' as const };
      const textSnapshot =
        text && binding && args.textDocumentIds && digest
          ? parseVideoProjectVoiceTextSnapshot({
              version: 1,
              documentId:
                args.textDocumentIds.fragments?.get(text.textId) ??
                args.textDocumentIds[text.timeDomain],
              binding,
              basisHash: digest.basisHash,
              text,
            })
          : undefined;
      if (text && !textSnapshot)
        return blocked({ kind: 'audio-resources', lane, clipId: clip.id, field: 'text-snapshot' });
      for (const [part, slice] of audible.entries()) {
        const rate = slice.playbackRate ?? 1;
        const available = (asset.metadata.duration! - slice.sourceOffset) / rate;
        if (args.audioTimeline && available <= 0) continue;
        const converted = convertResultClip({
          input: args,
          clip:
            args.audioTimeline && available < slice.duration && slice.playbackRate !== undefined
              ? { ...slice, duration: available }
              : slice,
          lane,
          index,
          part,
          asset,
          track,
          suppress: mutedByTakes.has(clip.id),
        });
        if (!converted) return blocked({ kind: 'audio-input', lane, clipId: clip.id });
        const retained = {
          ...converted,
          ...(transcript === undefined ? {} : { transcript }),
          ...(textSnapshot ? { textSnapshot } : {}),
        };
        if (!isVideoProjectClip(retained))
          return blocked({ kind: 'audio-input', lane, clipId: clip.id });
        clips.push(retained);
        usedAssets.set(asset.id, asset);
      }
    }
  }
  if (!parseVideoProjectSourceVoiceoverDocuments(sourceVoiceoverDocuments))
    return blocked({ kind: 'audio-input' });
  return {
    status: 'prepared',
    assets: structuredClone([...usedAssets.values()]),
    tracks,
    clips,
    sourceVoiceoverDocuments,
    ...(originalSpeech === undefined ? {} : { originalSpeech }),
  };
}

function retainedHolds(map: readonly ReviewTimeSegment[]) {
  return map.flatMap((part) =>
    part.kind === 'freeze'
      ? [{ sourceTime: part.sourceStart, duration: part.resultEnd - part.resultStart }]
      : []
  );
}

/** Preserve hidden anchors as well as Cut spans reached after reapplying a Speed edit. */
function cutTouchesTake(clip: QuickEditAudioClip, map?: readonly ReviewTimeSegment[]) {
  return (
    isReviewVoiceoverCut(clip, map) || isReviewVoiceoverCut(retimeReviewVoiceover(clip, map), map)
  );
}

function rebindReplacementAssets(args: {
  replacements: readonly ReviewSpeechReplacement[];
  assetsByReviewId: ReadonlyMap<string, VideoProjectAsset>;
  usedAssets: Map<string, VideoProjectAsset>;
  endField: 'original-speech-end' | 'replacement-end';
  context?: Pick<ReviewProjectAudioIssue, 'lane' | 'clipId'>;
}): ReviewProjectAudioIssue | undefined {
  for (const replacement of args.replacements) {
    const asset = args.assetsByReviewId.get(replacement.assetId);
    if (!asset) return { kind: 'audio-resources', ...args.context, field: replacement.assetId };
    if (replacement.duration > asset.metadata.duration! + 1e-7)
      return { kind: 'audio-asset', ...args.context, field: args.endField };
    replacement.assetId = asset.id;
    args.usedAssets.set(asset.id, asset);
  }
  return undefined;
}

function convertSourceTake(args: {
  input: Pick<
    Parameters<typeof planReviewProjectAudio>[0],
    'source' | 'operationId' | 'originalAudioTarget' | 'audioTimeline'
  >;
  audio: Pick<QuickEditAudioState, 'voiceoverSegments'>;
  clip: QuickEditAudioClip;
  lane: Lane;
  index: number;
  asset: VideoProjectAsset;
  track: VideoProjectTrack;
  suppress: boolean;
  playbackClock?: VideoProjectSourceVoiceoverClock;
  assetsByReviewId: ReadonlyMap<string, VideoProjectAsset>;
  usedAssets: Map<string, VideoProjectAsset>;
}): { document: VideoProjectSourceVoiceoverDocument } | { issue: ReviewProjectAudioIssue } {
  const { clip, lane, index, asset, track } = args;
  const source = args.input.source;
  const binding = source ? parseVideoProjectTextBinding(source.binding) : null;
  if (!source || !binding || binding.kind !== 'source')
    return {
      issue: {
        kind: 'audio-resources',
        lane,
        clipId: clip.id,
        field: 'source-binding',
      },
    };
  const identity = lane === 'voiceover' ? `${index}` : `${lane}:${index}`;
  const take = structuredClone(clip);
  // Native carries the mix role on the destination track.
  delete take.role;
  take.id = `${args.input.operationId}:take:${identity}`;
  take.assetId = asset.id;
  const replacementIssue = rebindReplacementAssets({
    replacements: take.transcript?.replacements ?? [],
    assetsByReviewId: args.assetsByReviewId,
    usedAssets: args.usedAssets,
    endField: 'replacement-end',
    context: { lane, clipId: clip.id },
  });
  if (replacementIssue) return { issue: replacementIssue };
  const suppress = args.suppress;
  const target = args.input.originalAudioTarget
    ? parseVideoProjectTextBinding({ kind: 'source', ...args.input.originalAudioTarget })
    : null;
  if (
    (suppress || args.input.originalAudioTarget !== undefined) &&
    (!target || target.kind !== 'source' || target.assetId !== binding.assetId)
  )
    return {
      issue: {
        kind: 'audio-resources',
        lane,
        clipId: clip.id,
        field: 'original-target',
      },
    };
  const originalInstance = target?.kind === 'source' ? target.sourceInstanceId : undefined;
  // Every occurrence needs the accepted transfer rates before its own source window.
  const baseReference =
    (args.playbackClock ? args.input.audioTimeline : args.audio.voiceoverSegments) ??
    source.reference;
  // Native SourceVoiceover documents only admit constant-rate references.
  // Never materialize a Cut using a ramp's plateau as the speed of the whole span.
  if (baseReference.some((part) => part.ramp) || take.sourceAnchor?.some((span) => span.ramp))
    return { issue: { kind: 'audio-input', lane, clipId: clip.id } };
  const hasRatedSpan = take.sourceAnchor?.some((span) => span.rate !== undefined) ?? false;
  let reference: ReviewTimeSegment[];
  if (hasRatedSpan) {
    const materialized = materializeRatedCutReference(baseReference, take.sourceAnchor!);
    if (!materialized) return { issue: { kind: 'audio-input', lane, clipId: clip.id } };
    reference = materialized;
    take.sourceAnchor = take.sourceAnchor!.map(({ rate: _rate, ...span }) => span);
  } else {
    reference = structuredClone(baseReference) as ReviewTimeSegment[];
  }
  const admitted = parseVideoProjectSourceVoiceoverDocuments([
    {
      id: `${args.input.operationId}:source-voiceover:${identity}`,
      binding: structuredClone(binding),
      trackId: track.id,
      reference,
      ...(args.playbackClock ? { playbackClock: args.playbackClock } : {}),
      enabled: true,
      take,
      ...(suppress ? { originalAudioMuteVolume: 0 } : {}),
      ...(originalInstance !== undefined && originalInstance !== binding.sourceInstanceId
        ? { originalAudioSourceInstanceId: originalInstance }
        : {}),
    },
  ]);
  if (!admitted) return { issue: { kind: 'audio-input', lane, clipId: clip.id } };
  return { document: admitted[0]! };
}

/**
 * Materializes Gallery-only cut-captured anchor rates into backward-compatible Montage
 * reference speed segments in a single bounded monotone walk over both sorted arrays.
 */
function materializeRatedCutReference(
  baseReference: readonly ReviewTimeSegment[],
  anchors: readonly QuickEditVoiceoverAnchor[]
): ReviewTimeSegment[] | null {
  const result: ReviewTimeSegment[] = [];
  let resultEnd = 0;
  let anchorIndex = 0;

  const pushSegment = (segment: ReviewTimeSegment): boolean => {
    if (segment.kind === 'freeze') {
      const nextEnd = resultEnd + (segment.resultEnd - segment.resultStart);
      if (nextEnd > MAX_VOICEOVER_SEGMENT_TIME || result.length >= MAX_AUDIO_ANCHOR_SPANS_PER_CLIP)
        return false;
      result.push({ ...segment, resultStart: resultEnd, resultEnd: nextEnd });
      resultEnd = nextEnd;
      return true;
    }
    const prev = result.at(-1);
    if (
      prev &&
      prev.kind === segment.kind &&
      prev.rate === segment.rate &&
      prev.sourceEnd === segment.sourceStart
    ) {
      const nextEnd =
        prev.resultStart +
        (prev.kind === 'cut' ? 0 : (segment.sourceEnd - prev.sourceStart) / prev.rate);
      if (nextEnd > MAX_VOICEOVER_SEGMENT_TIME) return false;
      prev.sourceEnd = segment.sourceEnd;
      prev.resultEnd = nextEnd;
      resultEnd = nextEnd;
      return true;
    }
    const nextEnd =
      resultEnd +
      (segment.kind === 'cut' ? 0 : (segment.sourceEnd - segment.sourceStart) / segment.rate);
    if (nextEnd > MAX_VOICEOVER_SEGMENT_TIME || result.length >= MAX_AUDIO_ANCHOR_SPANS_PER_CLIP)
      return false;
    result.push({
      kind: segment.kind,
      rate: segment.rate,
      sourceStart: segment.sourceStart,
      sourceEnd: segment.sourceEnd,
      resultStart: resultEnd,
      resultEnd: nextEnd,
    });
    resultEnd = nextEnd;
    return true;
  };

  for (const part of baseReference) {
    if (part.kind !== 'cut') {
      if (!pushSegment(part)) return null;
      continue;
    }
    while (anchorIndex < anchors.length && anchors[anchorIndex]!.end <= part.sourceStart) {
      anchorIndex += 1;
    }
    let cursor = part.sourceStart;
    while (anchorIndex < anchors.length && anchors[anchorIndex]!.start < part.sourceEnd) {
      const span = anchors[anchorIndex]!;
      if (span.rate !== undefined && span.rate !== 1) {
        const ratedStart = Math.max(cursor, span.start);
        const ratedEnd = Math.min(part.sourceEnd, span.end);
        if (ratedStart > cursor) {
          if (
            !pushSegment({
              kind: 'cut',
              rate: 1,
              sourceStart: cursor,
              sourceEnd: ratedStart,
              resultStart: resultEnd,
              resultEnd,
            })
          )
            return null;
        }
        if (ratedEnd > ratedStart) {
          if (
            !pushSegment({
              kind: 'speed',
              rate: span.rate,
              sourceStart: ratedStart,
              sourceEnd: ratedEnd,
              resultStart: resultEnd,
              resultEnd,
            })
          )
            return null;
          cursor = ratedEnd;
        }
      }
      if (span.end <= part.sourceEnd) anchorIndex += 1;
      else break;
    }
    if (cursor < part.sourceEnd) {
      if (
        !pushSegment({
          kind: 'cut',
          rate: 1,
          sourceStart: cursor,
          sourceEnd: part.sourceEnd,
          resultStart: resultEnd,
          resultEnd,
        })
      )
        return null;
    }
  }
  return result;
}

function convertResultClip(args: {
  input: Pick<Parameters<typeof planReviewProjectAudio>[0], 'operationId' | 'originalAudioTarget'>;
  clip: QuickEditAudioClip;
  lane: Lane;
  index: number;
  part: number;
  asset: VideoProjectAsset;
  track: VideoProjectTrack;
  suppress: boolean;
}): VideoProjectAudioClip | null {
  const { clip, lane, index, asset, track } = args;
  const rate = clip.playbackRate ?? clip.tempo ?? 1;
  const duration = clip.playbackRate === undefined ? clip.duration / rate : clip.duration;
  const sourceDuration = clip.playbackRate === undefined ? clip.duration : duration * rate;
  const originalId = `${args.input.operationId}:${lane}:${index}`;
  const id = args.part ? `${originalId}:${args.part}` : originalId;
  const converted: VideoProjectAudioClip = {
    id,
    sourceInstanceId: originalId,
    ...(clip.beatMarkers ? { beatMarkers: [...clip.beatMarkers] } : {}),
    ...(clip.gainPoints ? { gainPoints: structuredClone(clip.gainPoints) } : {}),
    ...(clip.audioProcessing ? { audioProcessing: structuredClone(clip.audioProcessing) } : {}),
    type: 'AUDIO',
    trackId: track.id,
    timelineLaneId: track.logicalLanes?.[0]?.id ?? null,
    assetId: asset.id,
    name: asset.name,
    groupId: null,
    linkMode: 'DETACHED',
    startTime: clip.timelineStart,
    duration,
    durationMode: 'project',
    ...(clip.fadePhase
      ? {
          playbackWindow: {
            offset: 0,
            fadePhase: {
              offset: clip.fadePhase.offset / rate,
              duration: clip.fadePhase.duration / rate,
            },
          },
        }
      : {}),
    ...(lane === 'voiceover' && args.suppress && args.input.originalAudioTarget
      ? {
          originalAudioMute: {
            volume: 0,
            targets: [structuredClone(args.input.originalAudioTarget)],
          },
        }
      : {}),
    sourceStart: clip.sourceOffset,
    sourceDuration,
    playbackRate: rate,
    muted: clip.muted,
    volume: clip.volume,
    audioGainStart: clip.volume,
    audioGainEnd: clip.volume,
    volumeEnvelopeStart: 1,
    volumeEnvelopeEnd: 1,
    fadeInMs: (clip.fadeIn / rate) * 1000,
    fadeOutMs: (clip.fadeOut / rate) * 1000,
    transitionIn: 'NONE',
    transitionOut: 'NONE',
    transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0, opacity: 1 },
  };
  return isVideoProjectClip(converted) ? converted : null;
}
