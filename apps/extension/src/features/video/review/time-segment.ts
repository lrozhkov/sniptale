import {
  movingTimeAt,
  sourceAtMovingTime,
  type SpeedWindow,
  type StoredSpeedRamp,
} from './speed-ramp';

export interface CoveredReviewFreeze {
  id: string;
  duration: number;
}

export interface ReviewTimeSegment {
  sourceStart: number;
  sourceEnd: number;
  resultStart: number;
  resultEnd: number;
  kind: 'keep' | 'cut' | 'speed' | 'freeze';
  /** Present only on an inserted hold; rate is zero and sourceStart equals sourceEnd. */
  freezeId?: string;
  frameTime?: number;
  frameDuration?: number;
  /** Holds at the start of a Cut segment. They contribute camera pose, but emit no frames. */
  coveredFreezes?: CoveredReviewFreeze[];
  /** Resolved motion of this slice. When present, rate describes only its parent plateau. */
  ramp?: SpeedWindow;
  rate: number;
}

/** A cropped window can retain its parent profile while playing entirely on the plateau. */
export function hasVariableSpeed(segment: ReviewTimeSegment) {
  const profile = segment.ramp?.profile;
  return (
    !!profile &&
    profile.rate !== 1 &&
    (segment.sourceStart < profile.entryEnd || segment.sourceEnd > profile.exitStart)
  );
}

/** Exact physical source sample; inserted project time never advances the held source. */
export function reviewSegmentSourceTime(segment: ReviewTimeSegment, time: number): number {
  if (segment.kind === 'freeze') return segment.frameTime ?? segment.sourceStart;
  const elapsed = time - segment.resultStart;
  if (!segment.ramp) return segment.sourceStart + elapsed * segment.rate;
  // A shared track boundary can be normalized to the start of its incoming neighbour.
  if (time === segment.resultEnd) return segment.sourceEnd;
  return sourceAtMovingTime(segment.ramp, Math.min(elapsed, segment.ramp.duration));
}

export function reviewSegmentResultTime(segment: ReviewTimeSegment, source: number) {
  if (!segment.ramp) return segment.resultStart + (source - segment.sourceStart) / segment.rate;
  if (source === segment.sourceEnd) return segment.resultEnd;
  return segment.resultStart + movingTimeAt(segment.ramp, source);
}

/** Keep the same motion and hold identity when a result-time query clips either edge. */
export function sliceReviewSegment(
  segment: ReviewTimeSegment,
  start: number,
  end: number
): ReviewTimeSegment {
  if (!(start >= segment.resultStart && start <= end && end <= segment.resultEnd))
    throw new RangeError('invalid-segment-window');
  const fixed = segment.kind === 'freeze' || segment.kind === 'cut';
  const sourceStart =
    fixed || start === segment.resultStart
      ? segment.sourceStart
      : reviewSegmentSourceTime(segment, start);
  const sourceEnd =
    fixed || end === segment.resultEnd ? segment.sourceEnd : reviewSegmentSourceTime(segment, end);
  return {
    ...segment,
    resultStart: start,
    resultEnd: end,
    sourceStart,
    sourceEnd,
    ...(segment.ramp && {
      ramp: {
        ...segment.ramp,
        sourceStart,
        sourceEnd,
        offset: segment.ramp.offset + (start - segment.resultStart),
        duration: end - start,
      },
    }),
  };
}

/** A file slip translates source coordinates, leaving the rate and result-time phase intact. */
export function shiftSpeedWindow(window: SpeedWindow, delta: number): SpeedWindow {
  if (delta === 0) return window;
  const p = window.profile;
  return {
    ...window,
    sourceStart: window.sourceStart + delta,
    sourceEnd: window.sourceEnd + delta,
    profile: {
      ...p,
      sourceStart: p.sourceStart + delta,
      sourceEnd: p.sourceEnd + delta,
      entryEnd: p.entryEnd + delta,
      exitStart: p.exitStart + delta,
    },
  };
}

/** Source intervals retain their authored offsets and duration through result-time projection. */
export interface QuickEditVoiceoverAnchor {
  start: number;
  end: number;
  offset: number;
  duration: number;
  /** Effective video Speed rate captured under a Cut; omitted on 1x spans. */
  rate?: number;
  /** Original motion hidden by a Cut. Native sample offsets still belong to the take. */
  ramp?: StoredSpeedRamp;
}

/** Shift within the file. The video clock does not change, even at an uncovered edge. */
export function fileWindow(
  segment: ReviewTimeSegment,
  offset: number,
  duration: number
): ReviewTimeSegment | null {
  const first = segment.sourceStart - offset;
  const last = segment.sourceEnd - offset;
  if (segment.ramp) {
    if (first >= duration || last <= 0) return null;
    const start = first < 0 ? reviewSegmentResultTime(segment, offset) : segment.resultStart;
    const end =
      last > duration ? reviewSegmentResultTime(segment, duration + offset) : segment.resultEnd;
    if (start >= end) return null;
    const slice = sliceReviewSegment(segment, start, end);
    const sourceStart = Math.max(0, first);
    const sourceEnd = Math.min(duration, last);
    return {
      ...slice,
      sourceStart,
      sourceEnd,
      ramp: { ...shiftSpeedWindow(slice.ramp!, -offset), sourceStart, sourceEnd },
    };
  }
  const resultStart = segment.resultStart + Math.max(0, -first) / segment.rate;
  const resultEnd = segment.resultEnd - Math.max(0, last - duration) / segment.rate;
  if (resultStart >= resultEnd || first >= duration || last <= 0) return null;
  return {
    ...segment,
    resultStart,
    resultEnd,
    sourceStart: Math.max(0, first),
    sourceEnd: Math.min(duration, last),
  };
}
