import { MAX_AUDIO_FADE_SECONDS } from '../../audio/fades';
import { retimeReviewVoiceover } from '../voiceover-timing';
import { refitHeldAudioPlacement } from '../held-audio-edit';
import {
  anchorReviewVoiceover,
  moveReviewVoiceover,
  trimReviewVoiceover,
} from '../voiceover-edits';
import {
  audioClipFields,
  type QuickEditAudioClip,
  type QuickEditAudioState,
  type QuickEditOriginalAudio,
} from './types';
import type { createReviewDisplayMap, ReviewTimeSegment } from '../timeline';

/** Renderer-consistent clip bounds, matching the persisted validation. */
const MIN_CLIP_SECONDS = audioClipFields.duration.min;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
/** One clip reference; assetId resolves through the shared media library. */
export function createQuickEditAudioClip(args: {
  id: string;
  assetId: string;
  timelineStart: number;
  duration: number;
  endMax: number;
}): QuickEditAudioClip {
  const timelineStart = clamp(args.timelineStart, 0, Math.max(0, args.endMax - MIN_CLIP_SECONDS));
  return {
    id: args.id,
    assetId: args.assetId,
    timelineStart,
    sourceOffset: 0,
    duration: Math.max(MIN_CLIP_SECONDS, Math.min(args.duration, args.endMax - timelineStart)),
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
}

/** Applies a bounded patch; edits never move a clip outside the asset or the timeline. */
export function updateQuickEditAudioClip(
  clip: QuickEditAudioClip,
  patch: Partial<Omit<QuickEditAudioClip, 'id' | 'assetId'>>
): QuickEditAudioClip {
  const next = { ...clip, ...patch };
  return {
    ...next,
    timelineStart: Math.max(0, next.timelineStart),
    duration: Math.max(MIN_CLIP_SECONDS, next.duration),
    sourceOffset: Math.max(0, next.sourceOffset),
    ...(next.tempo === undefined
      ? {}
      : { tempo: clamp(next.tempo, audioClipFields.tempo.min, audioClipFields.tempo.max) }),
    volume: clamp(next.volume, audioClipFields.volume.min, audioClipFields.volume.max),
    fadeIn: clamp(next.fadeIn, 0, MAX_AUDIO_FADE_SECONDS),
    fadeOut: clamp(next.fadeOut, 0, MAX_AUDIO_FADE_SECONDS),
  };
}

/** Clips stay inside the output timeline; the UI never renders past the end. */
export function clampQuickEditAudioClip(
  clip: QuickEditAudioClip,
  timelineDuration: number
): QuickEditAudioClip {
  if (clip.sourceAnchor || clip.freezePlacement) return clip;
  const timelineStart = clamp(
    clip.timelineStart,
    0,
    Math.max(0, timelineDuration - MIN_CLIP_SECONDS)
  );
  const duration = clamp(
    clip.duration,
    MIN_CLIP_SECONDS,
    (timelineDuration - timelineStart) * (clip.tempo ?? 1)
  );
  return { ...clip, timelineStart, duration };
}

/** Fades never exceed the clip and share its length proportionally when it shrinks. */
function normalizeFades(clip: QuickEditAudioClip): QuickEditAudioClip {
  const sum = clip.fadeIn + clip.fadeOut;
  const factor = sum > clip.duration && sum > 0 ? clip.duration / sum : 1;
  return { ...clip, fadeIn: clip.fadeIn * factor, fadeOut: clip.fadeOut * factor };
}

/**
 * Bounded edge trim: a left trim advances into the asset instead of inventing
 * audio before the file, and a right trim is bounded by the known asset length
 * as well as the timeline. Unknown assets conservatively retain their existing source end.
 */
export function trimQuickEditAudioClip(
  clip: QuickEditAudioClip,
  edge: 'start' | 'end',
  timelineTime: number,
  timelineDuration: number,
  assetDuration?: number,
  voiceoverSegments?: readonly ReviewTimeSegment[]
): QuickEditAudioClip {
  if (clip.sourceAnchor)
    return trimReviewVoiceover(
      retimeReviewVoiceover(clip, voiceoverSegments),
      edge,
      timelineTime,
      timelineDuration,
      assetDuration,
      voiceoverSegments
    );
  const tempo = clip.tempo ?? 1;
  if (edge === 'start') {
    const minStart = Math.max(0, clip.timelineStart - clip.sourceOffset / tempo);
    const nextStart = clamp(
      timelineTime,
      minStart,
      clip.timelineStart + (clip.duration - MIN_CLIP_SECONDS) / tempo
    );
    const shift = (nextStart - clip.timelineStart) * tempo;
    return normalizeFades(
      clampQuickEditAudioClip(
        {
          ...clip,
          timelineStart: nextStart,
          sourceOffset: clip.sourceOffset + shift,
          duration: clip.duration - shift,
        },
        timelineDuration
      )
    );
  }
  const assetMax =
    assetDuration === undefined
      ? clip.duration
      : Math.max(MIN_CLIP_SECONDS, assetDuration - clip.sourceOffset);
  const maxDuration = Math.min(assetMax, (timelineDuration - clip.timelineStart) * tempo);
  const duration = clamp(
    (timelineTime - clip.timelineStart) * tempo,
    MIN_CLIP_SECONDS,
    maxDuration
  );
  return normalizeFades(clampQuickEditAudioClip({ ...clip, duration }, timelineDuration));
}

/** Moving never trims: the requested start clamps to the free timeline window. */
export function moveQuickEditAudioClip(
  clip: QuickEditAudioClip,
  requestedStart: number,
  timelineDuration: number,
  voiceoverSegments?: readonly ReviewTimeSegment[]
): QuickEditAudioClip {
  if (clip.sourceAnchor)
    return moveReviewVoiceover(clip, requestedStart, timelineDuration, voiceoverSegments);
  return {
    ...clip,
    timelineStart: clamp(
      requestedStart,
      0,
      Math.max(0, timelineDuration - clip.duration / (clip.tempo ?? 1))
    ),
  };
}

/** Preview and export share one original-audio gate: speed muting wins over the original flag. */
export function resolveOriginalAudioPlayback(
  original: QuickEditOriginalAudio,
  speedMuted: boolean
): QuickEditOriginalAudio {
  return { muted: speedMuted || original.muted, volume: original.volume };
}

/** Own-tempo edits establish lossless timing before applying the bounded clip patch. */
export function updateQuickEditVoiceoverTempo(args: {
  audio: QuickEditAudioState;
  id: string;
  patch: Partial<Omit<QuickEditAudioClip, 'id' | 'assetId'>>;
  segments: readonly ReviewTimeSegment[];
  display?: ReturnType<typeof createReviewDisplayMap> | undefined;
}): QuickEditAudioState {
  const segments = args.audio.voiceoverSegments ?? [...args.segments];
  return {
    ...args.audio,
    voiceoverSegments: segments,
    voiceover: args.audio.voiceover.map((stored) => {
      const clip = anchorReviewVoiceover(stored, segments);
      if (clip.id !== args.id) return clip;
      const next = updateQuickEditAudioClip(clip, args.patch);
      return args.display && clip.freezePlacement && next.tempo !== clip.tempo
        ? (refitHeldAudioPlacement(next, args.display) ?? clip)
        : next;
    }),
  };
}
