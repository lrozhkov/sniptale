import type { QuickEditAudioClip, QuickEditVoiceoverAnchor } from './advanced/types';
import type { ReviewTimeSegment } from './time-segment';
import { SpeedRamp, movingTimeAt, sourceAtMovingTime, type SpeedWindow } from './speed-ramp';

/** Result seconds between two source points on the same moving interval. */
export function motionDelta(window: SpeedWindow, start: number, end: number) {
  return movingTimeAt(window, end) - movingTimeAt(window, start);
}

/** Native asset time advances at the take's tempo, independently of the video speed. */
export function moveWithinMotion(window: SpeedWindow, source: number, seconds: number) {
  const elapsed = movingTimeAt(window, source) + seconds;
  return sourceAtMovingTime(window, Math.max(0, Math.min(window.duration, elapsed)));
}

/** Native sample seconds between source positions; cut footprints remain recoverable at 1x. */
export function reviewVoiceoverSampleDelta(
  from: number,
  to: number,
  tempo: number,
  map?: readonly ReviewTimeSegment[]
): number {
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  let samples = end - start;
  for (const part of map ?? []) {
    if (part.kind !== 'speed') continue;
    const left = Math.max(start, part.sourceStart);
    const right = Math.min(end, part.sourceEnd);
    if (right <= left) continue;
    const overlap = right - left;
    samples += (part.ramp ? motionDelta(part.ramp, left, right) : overlap / part.rate) - overlap;
  }
  return samples * tempo * (to < from ? -1 : 1);
}

/** Inverts native sample displacement across Speed boundaries for explicit audio edge extension. */
export function reviewVoiceoverSourceAtOffset(
  start: number,
  samples: number,
  tempo: number,
  map?: readonly ReviewTimeSegment[]
): number {
  const direction = samples < 0 ? -1 : 1;
  let remaining = Math.abs(samples);
  let source = start;
  while (remaining > 0) {
    const part = map?.find((segment) =>
      direction > 0
        ? source >= segment.sourceStart && source < segment.sourceEnd
        : source > segment.sourceStart && source <= segment.sourceEnd
    );
    if (!part) return source + (direction * remaining) / tempo;
    const rate = part.kind === 'speed' ? part.rate : 1;
    const boundary = direction > 0 ? part.sourceEnd : part.sourceStart;
    const capacity = part.ramp
      ? Math.abs(motionDelta(part.ramp, source, boundary)) * tempo
      : (Math.abs(boundary - source) * tempo) / rate;
    if (remaining < capacity)
      return part.ramp
        ? moveWithinMotion(part.ramp, source, (direction * remaining) / tempo)
        : source + (direction * remaining * rate) / tempo;
    source = boundary;
    remaining -= capacity;
  }
  return source;
}

export function voiceoverGroupStart(
  groups: readonly QuickEditVoiceoverAnchor[],
  index: number,
  previousEnd: number | undefined
): number {
  const start = groups[index]!.start;
  return previousEnd === undefined ? start : previousEnd + start - groups[index - 1]!.end;
}

export function capturedAudioMotion(span: QuickEditVoiceoverAnchor) {
  if (!span.ramp) return undefined;
  return SpeedRamp.restore(span.ramp, span.rate!, span.start, span.end);
}

export function buildVoiceoverTimingSpan(input: {
  source: number;
  offset: number;
  remaining: number;
  boundary: number | undefined;
  rate: number;
  tempo: number;
  preserveRate: boolean;
  ramp?: SpeedWindow | undefined;
}): QuickEditVoiceoverAnchor {
  const { source, offset, remaining, boundary, rate, tempo, preserveRate, ramp } = input;
  const capacity =
    boundary === undefined
      ? remaining
      : ramp
        ? motionDelta(ramp, source, boundary) * tempo
        : ((boundary - source) * tempo) / rate;
  const duration = Math.min(remaining, capacity);
  const end =
    boundary !== undefined && remaining >= capacity
      ? boundary
      : ramp
        ? moveWithinMotion(ramp, source, duration / tempo)
        : source + (duration * rate) / tempo;
  const captured =
    preserveRate && ramp ? SpeedRamp.fromMotion(ramp.profile, rate).store(source, end) : undefined;
  return {
    start: source,
    end,
    offset,
    duration,
    ...(preserveRate ? { rate } : {}),
    ...(captured && { ramp: captured }),
  };
}

/** First segment whose sourceEnd is strictly greater than source (skips zero-width freezes at source). */
export function firstSegmentEndingAfterSource(
  map: readonly ReviewTimeSegment[],
  source: number
): number {
  let low = 0;
  let high = map.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (map[mid]!.sourceEnd <= source) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** First anchor whose end is strictly greater than source. */
export function firstAnchorEndingAfterSource(
  anchors: readonly QuickEditVoiceoverAnchor[],
  source: number
): number {
  let low = 0;
  let high = anchors.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (anchors[mid]!.end <= source) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Projects native audio samples onto the current source-video axis at the clip's
 * own tempo. Obsolete creation-Speed boundaries merge; authored source gaps stay.
 * Cuts retain their captured Speed rate when present, or a 1x footprint on legacy anchors.
 */
export function retimeReviewVoiceover(
  clip: QuickEditAudioClip,
  map?: readonly ReviewTimeSegment[]
): QuickEditAudioClip {
  if (!clip.sourceAnchor || !map?.length || clip.dormant) return clip;
  const tempo = clip.tempo ?? 1;
  const original = clip.sourceAnchor;
  const hasRatedSpan = original.some((span) => span.rate !== undefined);
  const groups: QuickEditVoiceoverAnchor[] = [];
  for (const anchor of original) {
    const previous = groups.at(-1);
    if (previous && Math.abs(previous.end - anchor.start) < 1e-7) {
      previous.end = anchor.end;
      previous.duration += anchor.duration;
    } else groups.push({ ...anchor });
  }
  const anchors: QuickEditVoiceoverAnchor[] = [];
  let previousEnd: number | undefined;
  let segIndex = 0;
  let ratedIndex = 0;
  for (const [index, group] of groups.entries()) {
    let source = voiceoverGroupStart(groups, index, previousEnd);
    let offset = group.offset;
    let remaining = group.duration;
    if (index === 0 || (segIndex < map.length && map[segIndex]!.sourceStart > source)) {
      segIndex = firstSegmentEndingAfterSource(map, source);
    }
    if (
      hasRatedSpan &&
      ratedIndex > 0 &&
      ratedIndex < original.length &&
      original[ratedIndex]!.start > source
    ) {
      ratedIndex = firstAnchorEndingAfterSource(original, source);
    }
    // Every positive native interval needs a first span, even below the residual tolerance.
    do {
      while (segIndex < map.length && map[segIndex]!.sourceEnd <= source) segIndex += 1;
      const candidate = map[segIndex];
      const part =
        candidate && source >= candidate.sourceStart && source < candidate.sourceEnd
          ? candidate
          : undefined;
      let rate = part?.kind === 'speed' ? part.rate : 1;
      let ramp = part?.ramp;
      let boundary = part ? part.sourceEnd : Number.POSITIVE_INFINITY;
      let preserveRate = false;
      if (hasRatedSpan && part?.kind === 'cut') {
        while (
          ratedIndex < original.length &&
          (original[ratedIndex]!.rate === undefined || original[ratedIndex]!.end <= source)
        ) {
          ratedIndex += 1;
        }
        const rated = original[ratedIndex];
        if (rated && rated.start <= source && source < rated.end) {
          rate = rated.rate!;
          ramp = capturedAudioMotion(rated)?.window(rated.start, rated.end);
          boundary = Math.min(part.sourceEnd, rated.end);
          preserveRate = true;
        } else if (rated && rated.start > source && rated.start < boundary) {
          boundary = rated.start;
        }
      }
      const span = buildVoiceoverTimingSpan({
        source,
        offset,
        remaining,
        boundary: part ? boundary : undefined,
        ramp,
        rate,
        tempo,
        preserveRate,
      });
      anchors.push(span);
      source = span.end;
      offset += span.duration;
      remaining -= span.duration;
    } while (remaining > 1e-7);
    previousEnd = source;
  }
  return { ...clip, timelineStart: anchors[0]!.start, sourceAnchor: anchors };
}
