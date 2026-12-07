import {
  MIN_VIDEO_PROJECT_PLAYBACK_RATE,
  MAX_VIDEO_PROJECT_PLAYBACK_RATE,
} from '../validation/primitives';
/** Timing inputs stay below the project model and its camera presentation dependencies. */
interface ClipPlaybackWindow {
  offset: number;
  extent?: number;
  holdAt?: number;
  fadePhase?: { offset: number; duration: number };
  gainPhase?: { offset: number; duration: number };
}

interface RetainedSourceClock {
  time: number;
  sourceTime: number;
  rate: number;
}

interface ClipPlacementTiming {
  startTime: number;
  duration: number;
  playbackWindow?: ClipPlaybackWindow;
}

interface SourceClipTiming extends ClipPlacementTiming {
  sourceStart: number;
  sourceDuration: number;
  playbackRate?: number;
}

type VideoClipTiming = SourceClipTiming & {
  type: 'VIDEO';
  cameraTiming?: {
    offsetSeconds: number;
    transitions: 'bounded';
    timeDomain?: 'result';
    layoutClock?: RetainedSourceClock;
  };
  sourceInteractionTiming?: RetainedSourceClock;
};
type AudioClipTiming = SourceClipTiming & { type: 'AUDIO' };

function clampValue(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampClipPlaybackRate(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }

  return clampValue(value, MIN_VIDEO_PROJECT_PLAYBACK_RATE, MAX_VIDEO_PROJECT_PLAYBACK_RATE);
}

export function normalizeClipPlaybackRate(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 1;
  }

  return value;
}

/** Returns elapsed content time independently from the physical placement. */
export function getClipPlaybackOffset(
  clip: Pick<ClipPlacementTiming, 'startTime' | 'duration' | 'playbackWindow'>,
  currentTime: number
): number {
  return (
    (clip.playbackWindow?.offset ?? 0) + clampValue(currentTime - clip.startTime, 0, clip.duration)
  );
}

/** A sliced placement retains its original envelope clocks instead of restarting them. */
export function sliceClipPlaybackWindow(
  clip: Pick<ClipPlacementTiming, 'duration' | 'playbackWindow'>,
  offset: number
): NonNullable<ClipPlacementTiming['playbackWindow']> {
  const window = clip.playbackWindow;
  const phase = (value: { offset: number; duration: number } | undefined) => ({
    offset: (value?.offset ?? 0) + offset,
    duration: value?.duration ?? (clip.duration > 0 ? clip.duration : (window?.extent ?? 0)),
  });
  return {
    ...window,
    offset: (window?.offset ?? 0) + offset,
    extent: window?.extent ?? (window?.offset ?? 0) + clip.duration,
    fadePhase: phase(window?.fadePhase),
    gainPhase: phase(window?.gainPhase),
  };
}

/** Content and envelope clocks scale together when the source playback rate changes. */
export function scaleClipPlaybackWindow(
  window: NonNullable<ClipPlacementTiming['playbackWindow']>,
  factor: number
): NonNullable<ClipPlacementTiming['playbackWindow']> {
  const phase = (value: { offset: number; duration: number }) => ({
    offset: value.offset * factor,
    duration: value.duration * factor,
  });
  return {
    offset: window.offset * factor,
    ...(window.extent === undefined ? {} : { extent: window.extent * factor }),
    ...(window.holdAt === undefined ? {} : { holdAt: window.holdAt * factor }),
    ...(window.fadePhase ? { fadePhase: phase(window.fadePhase) } : {}),
    ...(window.gainPhase ? { gainPhase: phase(window.gainPhase) } : {}),
  };
}

export function getMediaClipSourceTime(
  clip: VideoClipTiming | AudioClipTiming,
  currentTime: number
): number {
  const projectOffset = getClipPlaybackOffset(clip, currentTime);
  return (
    clip.sourceStart +
    projectOffset * normalizeClipPlaybackRate(clip.playbackRate ?? 1) -
    (clip.type === 'VIDEO' ? (clip.cameraTiming?.offsetSeconds ?? 0) : 0)
  );
}

// Authored edges can be placed independently on project ticks or source microseconds.
// Normalize only the roundoff of a derived edge. A predecessor used by a cut stays distinct.
function placedSourceBoundary(time: number, precision: number, projectFps?: number): number {
  if (projectFps) {
    const frame = Math.round(time * projectFps) / projectFps;
    if (Math.abs(frame - time) <= precision) return frame;
  }
  const mediaTime = Math.round(time * 1_000_000) / 1_000_000;
  return Math.abs(mediaTime - time) <= precision ? mediaTime : time;
}

// A transferred trim stores its start and duration. Reconstruct their media-clock sum
// without moving an exclusive edge past the sample whose PTS equals the authored end.
function addSourceBoundarySeconds(start: number, duration: number): number {
  const end = start + duration;
  if (!start || !duration) return end;
  const ticks = 1_000_000;
  const startTicks = Math.round(start * ticks);
  const durationTicks = Math.round(duration * ticks);
  if (
    Number.isSafeInteger(startTicks + durationTicks) &&
    startTicks / ticks === start &&
    durationTicks / ticks === duration
  )
    return (startTicks + durationTicks) / ticks;
  const mediaEdge = Math.round(end * ticks) / ticks;
  // A non-grid start can also come from subtracting it from this exact authored edge.
  return mediaEdge - start === duration ? mediaEdge : end;
}

/** Resolve the authored hold and its source interval for preview and retained export samples. */
export function resolveVideoClipSourceSample(
  clip: VideoClipTiming,
  currentTime: number,
  projectFps?: number
) {
  const cameraOffset = clip.cameraTiming?.offsetSeconds ?? 0;
  const rangeStart = addSourceBoundarySeconds(clip.sourceStart, -cameraOffset);
  const rangeEnd = addSourceBoundarySeconds(
    addSourceBoundarySeconds(clip.sourceStart, clip.sourceDuration),
    -cameraOffset
  );
  const rate = normalizeClipPlaybackRate(clip.playbackRate ?? 1);
  const offset = getClipPlaybackOffset(clip, currentTime);
  const holdAt = clip.playbackWindow?.holdAt;
  // A rate edit rescales the stored hold. Recover an authored terminal edge from its source duration.
  // The requested time stays exact so that the sample immediately before a cut keeps its side.
  const terminalHold =
    holdAt !== undefined &&
    Math.abs(holdAt * rate - clip.sourceDuration) <=
      4 * Number.EPSILON * Math.max(1, clip.sourceDuration);
  const holdOffset = terminalHold ? clip.sourceDuration / rate : holdAt;
  const windowStart = clip.playbackWindow?.offset ?? 0;
  const placementPrecision =
    4 * Number.EPSILON * Math.max(1, clip.startTime, holdOffset ?? 0, windowStart);
  const held =
    holdOffset !== undefined &&
    (holdOffset <= windowStart ||
      Math.min(
        currentTime,
        placedSourceBoundary(clip.startTime + clip.duration, placementPrecision, projectFps)
      ) >=
        placedSourceBoundary(
          clip.startTime + (holdOffset - windowStart),
          placementPrecision,
          projectFps
        ));
  const time =
    held && terminalHold
      ? rangeEnd
      : clip.sourceStart + (held ? holdOffset : offset) * rate - cameraOffset;
  return { time, held, rangeStart, rangeEnd };
}

export function getVideoClipSourceTime(
  clip: VideoClipTiming,
  currentTime: number,
  projectFps?: number
): number {
  if (clip.playbackWindow?.holdAt === undefined) return getMediaClipSourceTime(clip, currentTime);
  return resolveVideoClipSourceSample(clip, currentTime, projectFps).time;
}

type CameraLayoutTimedClip = Pick<
  VideoClipTiming,
  'startTime' | 'sourceStart' | 'playbackRate' | 'playbackWindow'
> & { cameraTiming?: { layoutClock?: RetainedSourceClock } };

/** Retained camera layout seconds per current timeline second. */
export function getCameraLayoutRate(clip: CameraLayoutTimedClip): number {
  const clock = clip.cameraTiming?.layoutClock;
  return clock ? (clip.playbackRate ?? 1) / clock.rate : 1;
}

type InteractionTimedClip = Pick<
  VideoClipTiming,
  'startTime' | 'sourceStart' | 'playbackRate' | 'playbackWindow' | 'sourceInteractionTiming'
>;

function retainedClockOrigin(
  clip: Pick<VideoClipTiming, 'startTime' | 'sourceStart' | 'playbackWindow'>,
  clock: VideoClipTiming['sourceInteractionTiming'],
  rate: number
): number {
  return clock
    ? clock.time +
        (clip.sourceStart - clock.sourceTime) / clock.rate +
        (clip.playbackWindow?.offset ?? 0) * rate
    : clip.startTime;
}

/** Retained interaction seconds per current timeline second. */
export function getVideoClipInteractionRate(clip: InteractionTimedClip): number {
  return clip.sourceInteractionTiming
    ? (clip.playbackRate ?? 1) / clip.sourceInteractionTiming.rate
    : 1;
}

/** Authored result time advances through holds independently from physical source pixels. */
export function getVideoClipInteractionTime(clip: InteractionTimedClip, time: number): number {
  const rate = getVideoClipInteractionRate(clip);
  return (
    retainedClockOrigin(clip, clip.sourceInteractionTiming, rate) + (time - clip.startTime) * rate
  );
}

/** Locate a retained authored boundary in the current physical placement. */
export function getVideoClipInteractionTimelineTime(
  clip: InteractionTimedClip,
  time: number
): number {
  const rate = getVideoClipInteractionRate(clip);
  return (
    clip.startTime + (time - retainedClockOrigin(clip, clip.sourceInteractionTiming, rate)) / rate
  );
}

/** Result authoring joins only through adjacent placements with the same clock phase and speed. */
export function areVideoClipInteractionClocksContinuous(
  left: VideoClipTiming,
  right: VideoClipTiming
): boolean {
  return (
    Math.abs(getVideoClipInteractionRate(left) - getVideoClipInteractionRate(right)) < 1e-6 &&
    Math.abs(
      getVideoClipInteractionTime(left, left.startTime + left.duration) -
        getVideoClipInteractionTime(right, right.startTime)
    ) < 1e-6
  );
}

/** Read retained layout time independently from camera pixels and clip placement. */
export function getCameraLayoutTime(clip: CameraLayoutTimedClip, time: number): number {
  const rate = getCameraLayoutRate(clip);
  return (
    retainedClockOrigin(clip, clip.cameraTiming?.layoutClock, rate) + (time - clip.startTime) * rate
  );
}

/** Locate an immutable layout boundary in the current timeline placement. */
export function getCameraLayoutTimelineTime(clip: CameraLayoutTimedClip, time: number): number {
  const rate = getCameraLayoutRate(clip);
  return (
    clip.startTime + (time - retainedClockOrigin(clip, clip.cameraTiming?.layoutClock, rate)) / rate
  );
}

export function getSourceTimedClipProjectDuration(
  clip: Pick<VideoClipTiming | AudioClipTiming, 'playbackRate' | 'sourceDuration'>
): number {
  return clip.sourceDuration / normalizeClipPlaybackRate(clip.playbackRate ?? 1);
}

export function getSourceTimedClipProjectOffset(
  clip: Pick<
    VideoClipTiming | AudioClipTiming,
    'playbackRate' | 'sourceDuration' | 'playbackWindow'
  >,
  sourceOffset: number
): number {
  return (
    clampValue(sourceOffset, 0, clip.sourceDuration) /
      normalizeClipPlaybackRate(clip.playbackRate ?? 1) -
    (clip.playbackWindow?.offset ?? 0)
  );
}

export function getSourceTimedClipSourceOffset(
  clip: Pick<VideoClipTiming | AudioClipTiming, 'duration' | 'playbackRate'>,
  projectOffset: number
): number {
  return (
    clampValue(projectOffset, -clip.duration, clip.duration) *
    normalizeClipPlaybackRate(clip.playbackRate ?? 1)
  );
}

/** Returns the retained visual presentation clock in project seconds for a source clip. */
export function getVideoClipPresentationTime(clip: VideoClipTiming, currentTime: number): number {
  return (
    clip.startTime +
    getSourceTimedClipProjectOffset(
      clip,
      getVideoClipSourceTime(clip, currentTime) -
        clip.sourceStart +
        (clip.cameraTiming?.offsetSeconds ?? 0)
    )
  );
}

/** Checks retained source and visual clock continuity at adjacent video edges. */
export function areVideoClipSourceClocksContinuous(
  left: VideoClipTiming,
  right: VideoClipTiming
): boolean {
  if (!left.playbackWindow && !right.playbackWindow)
    return Math.abs(left.sourceStart + left.sourceDuration - right.sourceStart) <= 0.000_001;
  if ((left.playbackRate ?? 1) !== (right.playbackRate ?? 1)) return false;
  const source = (clip: VideoClipTiming, time: number, visual: boolean) => {
    const value =
      (visual ? getVideoClipSourceTime(clip, time) : getMediaClipSourceTime(clip, time)) +
      (clip.cameraTiming?.offsetSeconds ?? 0);
    return visual ? Math.min(clip.sourceStart + clip.sourceDuration, value) : value;
  };
  const end = left.startTime + left.duration;
  return (
    Math.abs(source(left, end, false) - source(right, right.startTime, false)) <= 0.000_001 &&
    Math.abs(source(left, end, true) - source(right, right.startTime, true)) <= 0.000_001
  );
}
