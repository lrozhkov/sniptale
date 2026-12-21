import { activeReviewAnnotationSlice } from '../../review/annotation-effects/timing';
import { isRecord, isBoundedNumber } from '../validation/primitives';
import { getClipPlaybackOffset } from '../timeline/rate';
import type { AnimationClock } from '../types/model';
import type { VideoProjectClip } from '../types';
import type { VideoProjectEffectInstance } from './types';

const EFFECT_INSTANCE_TIMING_EPSILON = 1e-7;

export function isEffectInstanceTimingEqual(left: number, right: number): boolean {
  return Math.abs(left - right) <= EFFECT_INSTANCE_TIMING_EPSILON;
}

interface EffectInstanceTime {
  effectTime: number;
  progress: number;
}

/** Validates the retained document interval without requiring a whole-document instance. */
export function isEffectInstanceSourceRangeValid(
  instance: Pick<VideoProjectEffectInstance, 'duration' | 'playbackRate' | 'sourceStart' | 'kind'>,
  documentDuration: number
): boolean {
  const sourceStart = instance.sourceStart ?? 0;
  const sourceEnd = sourceStart + instance.duration * instance.playbackRate;
  return (
    Number.isFinite(documentDuration) &&
    documentDuration > 0 &&
    Number.isFinite(sourceStart) &&
    sourceStart >= 0 &&
    Number.isFinite(instance.duration) &&
    instance.duration > 0 &&
    Number.isFinite(instance.playbackRate) &&
    instance.playbackRate > 0 &&
    Number.isFinite(sourceEnd) &&
    sourceEnd <= documentDuration + EFFECT_INSTANCE_TIMING_EPSILON
  );
}

export function resolveEffectInstanceTime(
  instance: Pick<
    VideoProjectEffectInstance,
    'duration' | 'playbackRate' | 'startTime' | 'sourceStart'
  >,
  documentDuration: number,
  projectTime: number,
  placement?: Pick<VideoProjectClip, 'duration' | 'playbackWindow'>
): EffectInstanceTime | null {
  if (
    !Number.isFinite(projectTime) ||
    !Number.isFinite(documentDuration) ||
    documentDuration <= 0 ||
    instance.duration <= 0 ||
    instance.playbackRate <= 0 ||
    projectTime < instance.startTime ||
    projectTime >= instance.startTime + (placement?.duration ?? instance.duration)
  ) {
    return null;
  }
  const effectTime = Math.min(
    documentDuration,
    Math.max(
      0,
      (instance.sourceStart ?? 0) +
        Math.min(
          (placement?.playbackWindow?.offset ?? 0) + projectTime - instance.startTime,
          placement?.playbackWindow?.holdAt ?? Infinity
        ) *
          instance.playbackRate
    )
  );
  return { effectTime, progress: effectTime / documentDuration };
}

/** A retained document interval remains independent from its physical EFFECT placement. */
export function isEffectHostTimingValid(
  host: Pick<VideoProjectClip, 'startTime' | 'duration' | 'playbackWindow'> & {
    animationClock?: AnimationClock;
  },
  instance: Pick<VideoProjectEffectInstance, 'startTime' | 'duration'>
): boolean {
  if (!isEffectInstanceTimingEqual(host.startTime, instance.startTime)) return false;
  const window = host.playbackWindow;
  if (host.animationClock)
    return (
      !!window &&
      window.extent !== undefined &&
      window.offset + host.duration <= window.extent + 1e-6
    );
  if (!window) return isEffectInstanceTimingEqual(host.duration, instance.duration);
  const end = Math.min(window.offset + host.duration, window.holdAt ?? Infinity);
  return (
    Number.isFinite(end) &&
    end >= 0 &&
    end <= instance.duration + EFFECT_INSTANCE_TIMING_EPSILON &&
    (window.holdAt === undefined ||
      window.holdAt <= instance.duration + EFFECT_INSTANCE_TIMING_EPSILON)
  );
}

/** Local result intervals share one editable placement, including discontinuities from cuts. */

export function localAnimationClock(projection: AnimationClock, start: number): AnimationClock {
  return {
    duration: projection.duration,
    slices: projection.slices.map((slice) => ({
      ...slice,
      start: slice.start - start,
      end: slice.end - start,
    })),
  };
}

export function validAnimationClock(clock: unknown): clock is AnimationClock {
  if (
    !isRecord(clock) ||
    !isBoundedNumber(clock['duration'], Number.MIN_VALUE, 172800) ||
    !Array.isArray(clock['slices']) ||
    clock['slices'].length > 65536 ||
    !clock['slices'].length
  )
    return false;
  let previous = 0;
  for (const slice of clock['slices']) {
    if (
      !isRecord(slice) ||
      !isBoundedNumber(slice['start'], 0, 172800) ||
      slice['start'] < previous - 1e-7 ||
      !isBoundedNumber(slice['end'], slice['start'], 172800) ||
      slice['start'] === slice['end'] ||
      !isBoundedNumber(slice['sourceStart'], 0, 172800) ||
      !isBoundedNumber(slice['sourceEnd'], slice['sourceStart'], 172800) ||
      !isBoundedNumber(slice['offset'], 0, clock['duration'] + 1e-7) ||
      (slice['rate'] !== undefined && !isBoundedNumber(slice['rate'], Number.MIN_VALUE, 86400))
    )
      return false;
    previous = slice['end'];
  }
  return true;
}
type AnimationHost = Pick<VideoProjectClip, 'startTime' | 'duration' | 'playbackWindow'> & {
  animationClock?: AnimationClock;
};
export function animationPlacementTime(clip: AnimationHost, time: number) {
  return Math.min(clip.playbackWindow?.holdAt ?? Infinity, getClipPlaybackOffset(clip, time));
}
export function animationElapsed(clip: AnimationHost, time: number) {
  const local = animationPlacementTime(clip, time);
  if (!clip.animationClock) return local;
  const slice = activeReviewAnnotationSlice(clip.animationClock, local);
  return slice ? slice.offset + (local - slice.start) * (slice.rate ?? 1) : null;
}
