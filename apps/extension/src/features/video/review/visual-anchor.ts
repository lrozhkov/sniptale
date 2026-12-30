import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  SpeedRamp,
  movingTimeAt,
  motionRateAt,
  sameSpeedMotion,
  sourceAtMovingTime,
  type StoredSpeedRamp,
} from './speed-ramp';
import { parseSpeedRamp, readSpeedRamps, type RampFormat } from './speed-ramp-storage';
import { REVIEW_SPEED_RATES } from './speed';
import {
  reviewSegmentResultTime,
  reviewSegmentSourceTime,
  type ReviewTimeSegment,
} from './time-segment';

export const MAX_REVIEW_VISUAL_ANCHOR_SPANS = 4096;
const MIN_SUPPORTED_PLAYBACK_RATE = Math.min(...REVIEW_SPEED_RATES);
const MAX_SUPPORTED_PLAYBACK_RATE = Math.max(...REVIEW_SPEED_RATES);
const MAX_VISUAL_SECONDS = 172800;
// Four rounding units at the largest source coordinate, projected at the slowest rate.
export const VISUAL_EDGE_TOLERANCE =
  (4 * Number.EPSILON * MAX_VISUAL_SECONDS) / MIN_SUPPORTED_PLAYBACK_RATE;
/** Exact ratio extremes when an authored anchor at one supported speed is retimed to another. */
export const MIN_COMPOSED_VISUAL_ANCHOR_RATE =
  MIN_SUPPORTED_PLAYBACK_RATE / MAX_SUPPORTED_PLAYBACK_RATE;
export const MAX_COMPOSED_VISUAL_ANCHOR_RATE =
  MAX_SUPPORTED_PLAYBACK_RATE / MIN_SUPPORTED_PLAYBACK_RATE;

export interface ParseReviewVisualAnchorOptions {
  minRate?: number;
  maxRate?: number;
  allowFreezeRefs?: boolean;
  format?: RampFormat | undefined;
}

interface VisualSpan {
  start: number;
  end: number;
  offset: number;
  rate: number;
  ramp?: StoredSpeedRamp;
  freezeId?: string;
  sourceTime?: number;
}

export interface ReviewVisualPlacement {
  start: number;
  end: number;
  /** Source intervals, or offsets within an identified freeze, in authored phase order. */
  visualAnchor?: VisualSpan[];
}

interface ReviewVisualDisplay {
  parts: readonly { segment: ReviewTimeSegment; start: number; end: number }[];
  resultToDisplay(time: number, edge?: 'start' | 'end'): number;
  sourceToDisplay(time: number, edge?: 'start' | 'end'): number;
  displayToResult(time: number): number;
}

export function parseReviewVisualAnchor(
  value: unknown,
  duration: number,
  options?: ParseReviewVisualAnchorOptions
): VisualSpan[] | undefined | null {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_REVIEW_VISUAL_ANCHOR_SPANS)
    return null;
  const minRate = options?.minRate ?? 0.01;
  const maxRate = options?.maxRate ?? 100;
  const allowFreezeRefs = options?.allowFreezeRefs !== false;
  const result: VisualSpan[] = [];
  const bounded = (time: unknown): time is number =>
    typeof time === 'number' && Number.isFinite(time) && time >= 0 && time <= MAX_VISUAL_SECONDS;
  let previousEnd = 0;
  for (const span of value) {
    if (!isRecord(span)) return null;
    if (!allowFreezeRefs && (Object.hasOwn(span, 'freezeId') || Object.hasOwn(span, 'sourceTime')))
      return null;
    const { start, end, offset, rate, freezeId, sourceTime } = span;
    if (
      !bounded(start) ||
      !bounded(end) ||
      end <= start ||
      !bounded(offset) ||
      offset < previousEnd - 1e-7 ||
      !bounded(rate) ||
      rate < minRate ||
      rate > maxRate ||
      (freezeId !== undefined &&
        (typeof freezeId !== 'string' ||
          !freezeId ||
          freezeId.length > 256 ||
          rate !== 1 ||
          !bounded(sourceTime)))
    )
      return null;
    const parsed: VisualSpan = { start, end, offset, rate };
    if ('ramp' in span) {
      if (options?.format !== readSpeedRamps || 'freezeId' in span || 'sourceTime' in span)
        return null;
      const ramp = parseSpeedRamp(span['ramp'], rate, start, end, MAX_VISUAL_SECONDS);
      if (!ramp) return null;
      parsed.ramp = ramp;
    }
    if (freezeId && typeof sourceTime === 'number') {
      parsed.freezeId = freezeId;
      parsed.sourceTime = sourceTime;
    }
    previousEnd = phaseEnd(parsed);
    if (previousEnd > duration + 1e-7) return null;
    result.push(parsed);
  }
  return result;
}

/** Uses the complete original clock for an effect authored directly on source frames. */
export function anchorReviewVisualSource(range: { start: number; end: number }) {
  return [{ start: range.start, end: range.end, offset: 0, rate: 1 }];
}

export function phaseEnd(span: VisualSpan) {
  return (
    span.offset +
    (span.ramp ? span.ramp.windowEnd - span.ramp.windowStart : (span.end - span.start) / span.rate)
  );
}

export function reviewVisualAnchorDuration(
  anchor: NonNullable<ReviewVisualPlacement['visualAnchor']>
) {
  return phaseEnd(anchor.at(-1)!);
}

/** A projected tail may end before the last authored camera key. */
export function focusAnchorDuration(region: ReviewVisualPlacement) {
  const authored = region.end - region.start;
  return region.visualAnchor
    ? Math.max(authored, reviewVisualAnchorDuration(region.visualAnchor))
    : authored;
}

/** True when spans are non-overlapping and physically monotonic within source time and each freeze. */
export function isCanonicalReviewVisualAnchor(anchor: readonly VisualSpan[]): boolean {
  let lastSourceEnd = -Infinity;
  let lastFreezeEnd: Map<string, number> | undefined;
  for (const span of anchor) {
    if (span.freezeId === undefined) {
      if (span.start < lastSourceEnd) return false;
      lastSourceEnd = span.end;
      continue;
    }
    if (!lastFreezeEnd) lastFreezeEnd = new Map();
    const prevEnd = lastFreezeEnd.get(span.freezeId);
    if (prevEnd !== undefined && span.start < prevEnd) return false;
    lastFreezeEnd.set(span.freezeId, span.end);
  }
  return true;
}

function capturedRamp(segment: ReviewTimeSegment, start: number, end: number) {
  return segment.ramp
    ? { ramp: SpeedRamp.fromMotion(segment.ramp.profile, segment.rate).store(start, end) }
    : {};
}

function sourceEdge(segment: ReviewTimeSegment, time: number) {
  return segment.kind === 'freeze'
    ? time - segment.resultStart
    : reviewSegmentSourceTime(segment, time);
}

/** Capture the authored phase before any visible duration is removed, stopping if span count exceeds maxSpans. */
export function anchorReviewVisualBounded<T extends ReviewVisualPlacement>(
  item: T,
  segments: readonly ReviewTimeSegment[],
  maxSpans: number,
  placement?: { firstStart: number; nextStart: number }
): { item: T; spanCount: number } | null {
  if (item.visualAnchor) {
    return item.visualAnchor.length <= maxSpans
      ? { item, spanCount: item.visualAnchor.length }
      : null;
  }
  const visualAnchor: VisualSpan[] = [];
  let lo = 0;
  let hi = segments.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (segments[mid]!.resultEnd <= item.start) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < segments.length; i += 1) {
    const segment = segments[i]!;
    if (segment.resultStart >= item.end) break;
    if (segment.kind === 'cut') continue;
    const start = Math.max(item.start, segment.resultStart);
    const end = Math.min(item.end, segment.resultEnd);
    if (end <= start) continue;
    if (visualAnchor.length >= maxSpans) return null;
    const rate = segment.kind === 'freeze' ? 1 : segment.rate;
    const base = segment.kind === 'freeze' ? 0 : segment.sourceStart;
    let sourceStart = sourceEdge(segment, start);
    let sourceEnd =
      end === segment.resultEnd && segment.kind !== 'freeze'
        ? segment.sourceEnd
        : sourceEdge(segment, end);
    // Keep the first frame inside the validated span. Never separate internal slices.
    if (placement) {
      if (start === placement.firstStart && resultEdge(segment, base, rate, sourceStart) > start)
        sourceStart = Math.max(base, sourceStart - 2 * Number.EPSILON * Math.max(1, sourceStart));
      if (
        end <= placement.nextStart &&
        resultEdge(segment, base, rate, sourceEnd) > placement.nextStart
      )
        sourceEnd -= 2 * Number.EPSILON * Math.max(1, sourceEnd);
      if (sourceStart >= sourceEnd) return null;
    }
    visualAnchor.push({
      start: sourceStart,
      end: sourceEnd,
      offset: start - item.start,
      rate,
      ...capturedRamp(segment, sourceStart, sourceEnd),
      ...(segment.freezeId ? { freezeId: segment.freezeId, sourceTime: segment.sourceStart } : {}),
    });
  }
  return {
    item: visualAnchor.length ? { ...item, visualAnchor } : item,
    spanCount: visualAnchor.length,
  };
}

/** Capture the authored phase before any visible duration is removed. */
export function anchorReviewVisual<T extends ReviewVisualPlacement>(
  item: T,
  segments: readonly ReviewTimeSegment[]
): T {
  return anchorReviewVisualBounded(item, segments, Number.POSITIVE_INFINITY)!.item;
}

export interface ProjectedVisualClock {
  start: number;
  end: number;
  offset: number;
  rate?: number;
  /** Resolved media and authored phase, only on curved intervals. */
  motion?: { segment: ReviewTimeSegment; span: VisualSpan };
}

interface ProjectedVisualSlice extends ProjectedVisualClock {
  sourceStart: number;
  sourceEnd: number;
  rate: number;
}

/** Preserve a phase across a shifted or cropped result interval, including its exclusive edge. */
export function visualPhaseAt(slice: ProjectedVisualClock, time: number) {
  const rate = slice.rate ?? 1;
  if (!slice.motion || time <= slice.start) return slice.offset + (time - slice.start) * rate;
  const { segment, span } = slice.motion;
  const end = Math.min(segment.sourceEnd, span.end);
  if (time >= slice.end) return phaseAt(span, end) + (time - slice.end) * rate;
  const first = Math.max(segment.sourceStart, span.start);
  const from = reviewSegmentResultTime(segment, first);
  const source = reviewSegmentSourceTime(
    segment,
    Math.min(segment.resultEnd, from + (time - slice.start))
  );
  return phaseAt(span, Math.max(first, Math.min(source, end)));
}

/** Ratio of the instantaneous source rates on the current and authored clocks. */
export function visualPhaseRateAt(slice: ProjectedVisualClock, time: number) {
  if (!slice.motion) return slice.rate ?? 1;
  const { segment, span } = slice.motion;
  const first = Math.max(segment.sourceStart, span.start);
  const position =
    reviewSegmentResultTime(segment, first) - segment.resultStart + (time - slice.start);
  const current = segment.ramp
    ? motionRateAt(
        segment.ramp.profile,
        Math.max(0, Math.min(segment.ramp.profile.seconds, segment.ramp.offset + position))
      )
    : segment.rate;
  if (!span.ramp) return current / span.rate;
  const phase = visualPhaseAt(slice, time) - span.offset;
  const clock = SpeedRamp.restore(span.ramp, span.rate, span.start, span.end);
  return (
    current /
    clock.rateAt(Math.min(clock.profile.seconds, Math.max(0, span.ramp.windowStart + phase)))
  );
}

/** Inverse for authored keys. Neighbouring interpolation points may lie outside the visible slice. */
export function resultAtVisualPhase(slice: ProjectedVisualClock, phase: number) {
  const rate = slice.rate ?? 1;
  if (!slice.motion || phase <= slice.offset) return slice.start + (phase - slice.offset) / rate;
  const last = visualPhaseAt(slice, slice.end);
  if (phase >= last) return slice.end + (phase - last) / rate;
  const { segment, span } = slice.motion;
  const first = Math.max(segment.sourceStart, span.start);
  const end = Math.min(segment.sourceEnd, span.end);
  const source = Math.max(first, Math.min(end, sourceAtPhase(span, phase)));
  return (
    slice.start +
    (reviewSegmentResultTime(segment, source) - reviewSegmentResultTime(segment, first))
  );
}

interface IndexedVisualSpans {
  spans: readonly VisualSpan[];
  canonical: boolean;
}

interface VisualAnchorIndex {
  source: IndexedVisualSpans;
  freezes: Map<string, IndexedVisualSpans> | undefined;
}

const EMPTY_VISUAL_SPANS: readonly VisualSpan[] = [];

const visualAnchorIndices = new WeakMap<
  NonNullable<ReviewVisualPlacement['visualAnchor']>,
  VisualAnchorIndex
>();

const projectedAnchors = new WeakMap<
  NonNullable<ReviewVisualPlacement['visualAnchor']>,
  WeakMap<readonly ReviewTimeSegment[], ProjectedVisualSlice[]>
>();

function getVisualAnchorIndex(
  anchor: NonNullable<ReviewVisualPlacement['visualAnchor']>
): VisualAnchorIndex {
  const cached = visualAnchorIndices.get(anchor);
  if (cached) return cached;
  let sourceCanonical = true;
  let lastSourceEnd = -Infinity;
  let sourceCount = 0;
  let freezes: Map<string, { spans: VisualSpan[]; canonical: boolean }> | undefined;
  for (const span of anchor) {
    if (span.freezeId === undefined) {
      if (span.start < lastSourceEnd) sourceCanonical = false;
      lastSourceEnd = span.end;
      sourceCount += 1;
      continue;
    }
    if (!freezes) freezes = new Map();
    let entry = freezes.get(span.freezeId);
    if (!entry) {
      entry = { spans: [span], canonical: true };
      freezes.set(span.freezeId, entry);
      continue;
    }
    if (span.start < entry.spans.at(-1)!.end) entry.canonical = false;
    entry.spans.push(span);
  }
  const sourceSpans =
    sourceCount === anchor.length
      ? anchor
      : sourceCount === 0
        ? EMPTY_VISUAL_SPANS
        : anchor.filter((span) => span.freezeId === undefined);
  const index: VisualAnchorIndex = {
    source: { spans: sourceSpans, canonical: sourceCanonical },
    freezes,
  };
  visualAnchorIndices.set(anchor, index);
  return index;
}

function segmentAxisOrigin(segment: ReviewTimeSegment): number {
  return segment.kind === 'freeze' ? 0 : segment.sourceStart;
}

function segmentAxisLimit(segment: ReviewTimeSegment): number {
  return segment.kind === 'freeze' ? segment.resultEnd - segment.resultStart : segment.sourceEnd;
}

function segmentAxisRate(segment: ReviewTimeSegment): number {
  return segment.kind === 'freeze' ? 1 : segment.rate;
}

function resultEdge(segment: ReviewTimeSegment, origin: number, rate: number, point: number) {
  return segment.ramp
    ? reviewSegmentResultTime(segment, point)
    : segment.resultStart + (point - origin) / rate;
}

export function phaseAt(span: VisualSpan, point: number) {
  if (!span.ramp) return span.offset + (point - span.start) / span.rate;
  const motion = SpeedRamp.restore(span.ramp, span.rate, span.start, span.end);
  return span.offset + movingTimeAt(motion.window(span.start, span.end), point);
}

function projectSpanToSlice(
  segment: ReviewTimeSegment,
  span: VisualSpan,
  origin: number,
  limit: number,
  rate: number
): ProjectedVisualSlice | null {
  const start = Math.max(origin, span.start);
  const end = Math.min(limit, span.end);
  if (end <= start) return null;
  const freeze = segment.kind === 'freeze';
  const curved =
    (segment.ramp || span.ramp) &&
    !sameSpeedMotion({ rate, ...(segment.ramp && { ramp: segment.ramp.profile }) }, span);
  return {
    start: resultEdge(segment, origin, rate, start),
    end: resultEdge(segment, origin, rate, end),
    sourceStart: freeze ? segment.sourceStart : start,
    sourceEnd: freeze ? segment.sourceEnd : end,
    offset: phaseAt(span, start),
    rate: rate / span.rate,
    ...(curved && { motion: { segment, span } }),
  };
}

function resolveSpanTimeInSegment(
  segment: ReviewTimeSegment,
  span: VisualSpan,
  origin: number,
  limit: number,
  rate: number,
  resultTime: number
): number | null {
  const start = Math.max(origin, span.start);
  const end = Math.min(limit, span.end);
  if (end <= start) return null;
  const sliceStart = resultEdge(segment, origin, rate, start);
  const sliceEnd = resultEdge(segment, origin, rate, end);
  if (resultTime < sliceStart || resultTime >= sliceEnd) return null;
  if (span.ramp || segment.ramp) {
    const source = reviewSegmentSourceTime(segment, resultTime);
    return phaseAt(span, Math.max(start, Math.min(end, source)));
  }
  const offset = phaseAt(span, start);
  return offset + (resultTime - sliceStart) * (rate / span.rate);
}

/** Each retained slice carries its phase on the complete authored interval. */
export function projectReviewVisualAnchor(
  anchor: NonNullable<ReviewVisualPlacement['visualAnchor']>,
  segments: readonly ReviewTimeSegment[]
) {
  let projections = projectedAnchors.get(anchor);
  if (!projections) {
    projections = new WeakMap();
    projectedAnchors.set(anchor, projections);
  }
  const previous = projections.get(segments);
  if (previous) return previous;
  const projected = buildReviewVisualSlices(anchor, segments);
  projections.set(segments, projected);
  return projected;
}

function findFirstSpanEndingAfter(spans: readonly VisualSpan[], origin: number, from = 0): number {
  let lo = from;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid]!.end <= origin) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function buildReviewVisualSlices(
  anchor: NonNullable<ReviewVisualPlacement['visualAnchor']>,
  segments: readonly ReviewTimeSegment[]
): ProjectedVisualSlice[] {
  // Fast O(S + A) traversal when source spans are sorted and non-overlapping;
  // uses binary-search indexing on non-monotonic jumps.
  const index = getVisualAnchorIndex(anchor);
  if (!index.source.canonical) {
    return segments.flatMap((segment) => {
      if (segment.kind === 'cut') return [];
      const origin = segmentAxisOrigin(segment);
      const limit = segmentAxisLimit(segment);
      const rate = segmentAxisRate(segment);
      return anchor.flatMap((span) => {
        if (span.freezeId !== segment.freezeId) return [];
        const slice = projectSpanToSlice(segment, span, origin, limit, rate);
        return slice ? [slice] : [];
      });
    });
  }
  const sourceSpans = index.source.spans;
  const slices: ProjectedVisualSlice[] = [];
  let sourceIndex = 0;
  let prevSegmentSourceEnd = -Infinity;
  for (const segment of segments) {
    if (segment.kind === 'cut') continue;
    const origin = segmentAxisOrigin(segment);
    const limit = segmentAxisLimit(segment);
    const rate = segmentAxisRate(segment);
    if (segment.kind === 'freeze') {
      const spans = segment.freezeId ? index.freezes?.get(segment.freezeId)?.spans : undefined;
      if (!spans) continue;
      for (const span of spans) {
        const slice = projectSpanToSlice(segment, span, origin, limit, rate);
        if (slice) slices.push(slice);
      }
      continue;
    }
    if (sourceSpans.length === 0) continue;
    if (origin < prevSegmentSourceEnd) {
      sourceIndex = findFirstSpanEndingAfter(sourceSpans, origin);
    } else if (sourceIndex < sourceSpans.length && sourceSpans[sourceIndex]!.end <= origin) {
      sourceIndex = findFirstSpanEndingAfter(sourceSpans, origin, sourceIndex);
    }
    prevSegmentSourceEnd = limit;
    for (let i = sourceIndex; i < sourceSpans.length; i += 1) {
      const span = sourceSpans[i]!;
      if (span.start >= limit) break;
      const slice = projectSpanToSlice(segment, span, origin, limit, rate);
      if (slice) slices.push(slice);
      if (span.end <= limit) sourceIndex = i + 1;
    }
  }
  return slices;
}

export function findReviewTimeSegmentAtResultTime(
  segments: readonly ReviewTimeSegment[],
  resultTime: number
): ReviewTimeSegment | undefined {
  let lo = 0;
  let hi = segments.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (segments[mid]!.resultEnd <= resultTime) lo = mid + 1;
    else hi = mid;
  }
  const segment = segments[lo];
  return segment &&
    segment.kind !== 'cut' &&
    resultTime >= segment.resultStart &&
    resultTime < segment.resultEnd
    ? segment
    : undefined;
}

/** Resolves the elapsed authored phase at one result timestamp without materializing projected slices. */
export function resolveReviewVisualAnchorTime(
  anchor: NonNullable<ReviewVisualPlacement['visualAnchor']>,
  segments: readonly ReviewTimeSegment[],
  resultTime: number
): number | null {
  if (!Number.isFinite(resultTime) || anchor.length === 0 || segments.length === 0) return null;
  const segment = findReviewTimeSegmentAtResultTime(segments, resultTime);
  if (!segment) return null;
  const index = getVisualAnchorIndex(anchor);
  const indexed =
    segment.kind === 'freeze'
      ? segment.freezeId
        ? index.freezes?.get(segment.freezeId)
        : undefined
      : index.source;
  if (!indexed || indexed.spans.length === 0) return null;
  const origin = segmentAxisOrigin(segment);
  const limit = segmentAxisLimit(segment);
  const rate = segmentAxisRate(segment);
  const { spans, canonical } = indexed;
  if (!canonical) {
    for (const span of spans) {
      const resolved = resolveSpanTimeInSegment(segment, span, origin, limit, rate, resultTime);
      if (resolved !== null) return resolved;
    }
    return null;
  }
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const span = spans[mid]!;
    const sliceEnd = resultEdge(segment, origin, rate, Math.max(origin, Math.min(limit, span.end)));
    if (sliceEnd <= resultTime) lo = mid + 1;
    else hi = mid;
  }
  const span = spans[lo];
  return span ? resolveSpanTimeInSegment(segment, span, origin, limit, rate, resultTime) : null;
}

/** Bounds on the source axis, including parts currently hidden by a cut. */
export function reviewVisualAnchorSourceRange(
  anchor: NonNullable<ReviewVisualPlacement['visualAnchor']>
) {
  const first = anchor[0]!;
  const last = anchor.at(-1)!;
  return { start: first.sourceTime ?? first.start, end: last.sourceTime ?? last.end };
}

export function sourceAtPhase(span: VisualSpan, phase: number) {
  if (phase <= span.offset) return span.start;
  if (phase >= phaseEnd(span)) return span.end;
  if (!span.ramp) return Math.min(span.end, span.start + (phase - span.offset) * span.rate);
  const clock = SpeedRamp.restore(span.ramp, span.rate, span.start, span.end);
  const window = clock.window(span.start, span.end);
  return sourceAtMovingTime(window, Math.min(window.duration, phase - span.offset));
}

/** Timeline geometry includes cut intervals, using the existing source and freeze display axes. */
export function displayReviewVisualAnchor(
  item: ReviewVisualPlacement,
  display: ReviewVisualDisplay,
  phase = 0
) {
  const anchor = item.visualAnchor;
  if (!anchor) return display.resultToDisplay(item.start + phase, phase ? 'end' : 'start');
  const span = anchor.find((span) => phase <= phaseEnd(span)) ?? anchor.at(-1)!;
  const position = sourceAtPhase(span, phase);
  if (!span.freezeId) return display.sourceToDisplay(position, phase ? 'end' : 'start');
  const part = display.parts.find(({ segment }) => segment.freezeId === span.freezeId);
  if (part) return Math.min(part.end, part.start + position);
  return display.sourceToDisplay(span.sourceTime ?? 0);
}

/** A deliberate lane gesture creates a new placement, including the portion under a cut. */
export function anchorReviewVisualDisplay(
  range: { start: number; end: number },
  display: ReviewVisualDisplay
): ReviewVisualPlacement {
  let offset = 0;
  const visualAnchor = display.parts.flatMap((part) => {
    const from = Math.max(part.start, range.start);
    const to = Math.min(part.end, range.end);
    if (to <= from) return [];
    const { segment } = part;
    const base = segment.kind === 'freeze' ? 0 : segment.sourceStart;
    const rate = segment.kind === 'freeze' ? 1 : segment.rate;
    const spanEnd =
      to === part.end && segment.kind !== 'freeze'
        ? segment.sourceEnd
        : segment.kind === 'freeze'
          ? Math.min(part.end - part.start, base + (to - part.start))
          : Math.min(segment.sourceEnd, base + (to - part.start));
    const spanStart = base + (from - part.start);
    if (spanEnd <= spanStart) return [];
    const span = {
      start: spanStart,
      end: spanEnd,
      offset,
      rate,
      ...capturedRamp(segment, spanStart, spanEnd),
      ...(segment.freezeId ? { freezeId: segment.freezeId, sourceTime: segment.sourceStart } : {}),
    };
    offset = segment.ramp ? phaseEnd(span) : offset + (to - from) / rate;
    return [span];
  });
  const start = display.displayToResult(range.start);
  return { start, end: start + offset, visualAnchor };
}

/** Moves a display-axis range while preserving its authored phase duration across segment rates. */
export function moveReviewVisualDisplayRange(
  display: Pick<ReviewVisualDisplay, 'parts'>,
  authoredDuration: number,
  target: number,
  anchor: 'start' | 'end' = 'start'
): { start: number; end: number } | null {
  const { parts } = display;
  const displayEnd = parts.at(-1)?.end ?? 0;
  if (!(authoredDuration > 0)) {
    const clamped = Math.max(0, Math.min(displayEnd, target));
    return { start: clamped, end: clamped };
  }
  if (!parts.length) return null;
  const partRate = (part: ReviewVisualDisplay['parts'][number]) =>
    part.segment.kind === 'freeze' ? 1 : part.segment.rate;

  type Part = ReviewVisualDisplay['parts'][number];
  function elapsedInPart(part: Part, time: number) {
    const ramp = part.segment.ramp;
    if (!ramp) return (time - part.start) / partRate(part);
    if (time === part.end) return ramp.duration;
    return movingTimeAt(ramp, Math.min(ramp.sourceEnd, ramp.sourceStart + (time - part.start)));
  }
  function displayAt(part: Part, elapsed: number) {
    const ramp = part.segment.ramp;
    if (!ramp) return part.start + elapsed * partRate(part);
    if (elapsed >= ramp.duration) return part.end;
    return part.start + (sourceAtMovingTime(ramp, Math.max(0, elapsed)) - ramp.sourceStart);
  }

  const advanceFrom = (startDisplay: number, phase: number) => {
    let remaining = phase;
    for (const part of parts) {
      if (part.end <= startDisplay) continue;
      const from = Math.max(part.start, startDisplay);
      const elapsed = elapsedInPart(part, from);
      const available = elapsedInPart(part, part.end) - elapsed;
      if (remaining <= available) {
        return { time: Math.min(part.end, displayAt(part, elapsed + remaining)), remaining: 0 };
      }
      remaining -= available;
    }
    return { time: displayEnd, remaining };
  };

  const retreatFrom = (endDisplay: number, phase: number) => {
    let remaining = phase;
    for (let index = parts.length - 1; index >= 0; index -= 1) {
      const part = parts[index]!;
      if (part.start >= endDisplay) continue;
      const to = Math.min(part.end, endDisplay);
      const available = elapsedInPart(part, to);
      if (remaining <= available) {
        return { time: Math.max(part.start, displayAt(part, available - remaining)), remaining: 0 };
      }
      remaining -= available;
    }
    return { time: 0, remaining };
  };

  const clamped = Math.max(0, Math.min(displayEnd, target));
  if (anchor === 'start') {
    const forward = advanceFrom(clamped, authoredDuration);
    if (forward.remaining <= 1e-9) return { start: clamped, end: forward.time };
    const backward = retreatFrom(displayEnd, authoredDuration);
    return backward.remaining <= 1e-9 ? { start: backward.time, end: displayEnd } : null;
  }
  const backward = retreatFrom(clamped, authoredDuration);
  if (backward.remaining <= 1e-9) return { start: backward.time, end: clamped };
  const forward = advanceFrom(0, authoredDuration);
  return forward.remaining <= 1e-9 ? { start: 0, end: forward.time } : null;
}

/** Partition on the active source or freeze axis. The result frame at the cut belongs to the right. */
export function splitReviewVisualAnchor(
  anchor: VisualSpan[],
  segments: readonly ReviewTimeSegment[],
  time: number
) {
  const segment = findReviewTimeSegmentAtResultTime(segments, time);
  if (!segment) throw new Error('invalid-split');
  const origin = segmentAxisOrigin(segment);
  const limit = segmentAxisLimit(segment);
  const rate = segmentAxisRate(segment);
  const freeze = segment.kind === 'freeze' ? segment.freezeId : undefined;
  const index = anchor.findIndex(
    (span) =>
      span.freezeId === freeze &&
      resolveSpanTimeInSegment(segment, span, origin, limit, rate, time) !== null
  );
  const span = anchor[index];
  if (!span) throw new Error('invalid-split');
  const min = Math.max(origin, span.start);
  let edge = Math.max(min, sourceEdge(segment, time));
  // Bias only a rounded-up inverse projection toward the earlier representable boundary.
  if (resultEdge(segment, origin, rate, edge) > time || edge >= Math.min(limit, span.end))
    edge = Math.max(min, edge - 2 * Number.EPSILON * Math.max(1, edge));
  const elapsed = phaseAt(span, edge);
  const parent = span.ramp && SpeedRamp.restore(span.ramp, span.rate, span.start, span.end);
  const left = anchor.slice(0, index);
  if (edge > span.start)
    left.push({ ...span, end: edge, ...(parent && { ramp: parent.store(span.start, edge) }) });
  const right = [
    { ...span, start: edge, offset: 0, ...(parent && { ramp: parent.store(edge, span.end) }) },
    ...anchor
      .slice(index + 1)
      .map((item) => ({ ...item, offset: Math.max(0, item.offset - elapsed) })),
  ];
  return { left, right, elapsed };
}
