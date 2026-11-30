import type { ReviewAnchor, ReviewEdit } from './types';
import type { CoveredReviewFreeze, ReviewTimeSegment } from './time-segment';

export type { ReviewTimeSegment } from './time-segment';

/**
 * One conversion authority for playhead, action markers, snapping, preview, and export.
 * `source` coordinates the original media (persisted ReviewEdit boundaries); `timeline`
 * coordinates the resulting sequence after cuts and speed changes. Removed source points
 * convert to null; timeline times resolve through visible segments only.
 */
interface ReviewTimeMap {
  sourceToTimeline(source: number): number | null;
  timelineToSource(time: number): number | null;
  getDuration(): number;
  getSegments(): readonly ReviewTimeSegment[];
}

/** Copy needs verified boundaries only where authored edits change visible source material. */
export function reviewVisibleEditBoundaries(edits: readonly ReviewEdit[]): number[] {
  const cuts = edits.filter((edit) => edit.kind === 'cut');
  return edits
    .filter((edit) => edit.kind !== 'transition')
    .flatMap((edit) =>
      [edit.start, edit.end].filter(
        (time) => edit.kind === 'cut' || !cuts.some((cut) => cut.start < time && time < cut.end)
      )
    );
}

/** Cut and speed own disjoint source ranges. Transition placement can also occupy inserted time. */
function validateReviewEditIntervals(duration: number, edits: readonly ReviewEdit[]): void {
  for (const edit of edits) {
    if (edit.kind !== 'freeze') continue;
    if (
      ![edit.start, edit.end, edit.duration, edit.frameTime, edit.frameDuration].every(
        Number.isFinite
      ) ||
      edit.start < 0 ||
      edit.start > duration ||
      edit.end !== edit.start ||
      edit.duration <= 0 ||
      edit.duration > 600 ||
      edit.frameTime < 0 ||
      edit.frameTime >= duration ||
      edit.frameDuration <= 0 ||
      edit.frameDuration > 172800
    )
      throw new Error('Review freeze interval is invalid.');
  }
  for (const kind of ['cut', 'speed', 'transition'] as const) {
    let previousEnd = 0;
    for (const edit of edits
      .filter((item) => item.kind === kind)
      .sort((a, b) => a.start - b.start)) {
      if (
        !Number.isFinite(edit.start) ||
        !Number.isFinite(edit.end) ||
        (kind !== 'transition' && edit.start < previousEnd) ||
        edit.start < 0 ||
        edit.start >= edit.end ||
        edit.end > duration
      )
        throw new Error('Review edit interval is invalid.');
      previousEnd = edit.end;
    }
  }
}

/** A cut has precedence within one disjoint source interval, without changing its speed edit. */
function effectiveReviewInterval(start: number, end: number, edits: readonly ReviewEdit[]) {
  const covering = (kind: ReviewEdit['kind']) =>
    edits.find((edit) => edit.kind === kind && edit.start <= start && edit.end >= end);
  if (covering('cut')) return { kind: 'cut' as const, rate: 1 };
  const speed = covering('speed');
  return speed?.kind === 'speed'
    ? { kind: 'speed' as const, rate: speed.rate }
    : { kind: 'keep' as const, rate: 1 };
}

/** Single source-time lane; removed spans retain their source width and have zero result duration. */
export function buildReviewTimeMap(
  duration: number,
  edits: readonly ReviewEdit[]
): ReviewTimeSegment[] {
  return buildReviewSegments(duration, edits, false, false);
}

const cameraTimeMaps = new WeakMap<
  readonly ReviewEdit[],
  { duration: number; segments: readonly ReviewTimeSegment[] }
>();

/** The camera needs covered hold identities. Its derived clock never changes stored audio. */
export function buildReviewCameraTimeMap(duration: number, edits: readonly ReviewEdit[]) {
  const cached = cameraTimeMaps.get(edits);
  if (cached?.duration === duration) return cached.segments;
  const segments = buildReviewSegments(duration, edits, false, true);
  cameraTimeMaps.set(edits, { duration, segments });
  return segments as readonly ReviewTimeSegment[];
}

function buildReviewSegments(
  duration: number,
  edits: readonly ReviewEdit[],
  retainHiddenFreezes: boolean,
  retainCoveredFreezes: boolean
): ReviewTimeSegment[] {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Review duration is invalid.');
  validateReviewEditIntervals(duration, edits);
  const segments: ReviewTimeSegment[] = [];
  let sourceEnd = 0;
  let resultEnd = 0;
  const append = (
    end: number,
    kind: ReviewTimeSegment['kind'],
    rate: number,
    coveredFreezes: CoveredReviewFreeze[]
  ) => {
    if (end <= sourceEnd) return;
    const next = resultEnd + (kind === 'cut' ? 0 : (end - sourceEnd) / rate);
    segments.push({
      sourceStart: sourceEnd,
      sourceEnd: end,
      resultStart: resultEnd,
      resultEnd: next,
      kind,
      rate,
      ...(coveredFreezes.length ? { coveredFreezes } : {}),
    });
    sourceEnd = end;
    resultEnd = next;
  };
  const boundaries = [
    ...new Set([
      0,
      duration,
      ...edits
        .filter((edit) => edit.kind !== 'transition')
        .flatMap((edit) => [edit.start, edit.end]),
    ]),
  ].sort((a, b) => a - b);
  const holds = (at: number) => {
    const hidden = edits.some((edit) => edit.kind === 'cut' && edit.start < at && at < edit.end);
    const covered: CoveredReviewFreeze[] = [];
    for (const edit of edits
      .filter((edit) => edit.kind === 'freeze' && edit.start === at)
      .sort((a, b) => a.id.localeCompare(b.id))) {
      if (edit.kind !== 'freeze') continue;
      if (hidden && !retainHiddenFreezes) {
        if (retainCoveredFreezes) covered.push({ id: edit.id, duration: edit.duration });
        continue;
      }
      segments.push({
        sourceStart: at,
        sourceEnd: at,
        resultStart: resultEnd,
        resultEnd: resultEnd + (hidden ? 0 : edit.duration),
        kind: 'freeze',
        rate: 0,
        freezeId: edit.id,
        frameTime: edit.frameTime,
        frameDuration: edit.frameDuration,
      });
      if (!hidden) resultEnd += edit.duration;
    }
    return covered;
  };
  for (let index = 1; index < boundaries.length; index += 1) {
    const start = boundaries[index - 1]!;
    const covered = holds(start);
    const end = boundaries[index]!;
    const interval = effectiveReviewInterval(start, end, edits);
    append(end, interval.kind, interval.rate, covered);
  }
  holds(duration);
  return segments;
}

/** Exact physical source sample; inserted project time never advances the held source. */
export function reviewSegmentSourceTime(segment: ReviewTimeSegment, time: number): number {
  return segment.kind === 'freeze'
    ? (segment.frameTime ?? segment.sourceStart)
    : segment.sourceStart + (time - segment.resultStart) * segment.rate;
}

/** Wraps the segment builder in the shared conversion API for every timeline-time consumer. */
export function createReviewTimeMap(duration: number, edits: readonly ReviewEdit[]): ReviewTimeMap {
  const segments = buildReviewTimeMap(duration, edits);
  const duration_ = segments.at(-1)?.resultEnd ?? 0;
  return {
    sourceToTimeline: (source) => sourceToReviewResult(source, segments),
    timelineToSource: (time) => {
      const last = segments.at(-1);
      if (last && time === last.resultEnd) return last.sourceEnd;
      const segment = segments.find(
        (part) => part.kind !== 'cut' && time >= part.resultStart && time < part.resultEnd
      );
      if (!segment) return null;
      return reviewSegmentSourceTime(segment, time);
    },
    getDuration: () => duration_,
    getSegments: () => segments,
  };
}

/** A removed source point has no result time; the final source endpoint maps to result duration. */
export function sourceToReviewResult(
  time: number,
  segments: readonly ReviewTimeSegment[]
): number | null {
  const last = segments.at(-1);
  if (last && time === last.sourceEnd) return last.resultEnd;
  const segment = segments.find((part) => time >= part.sourceStart && time < part.sourceEnd);
  return !segment || segment.kind === 'cut'
    ? null
    : segment.resultStart + (time - segment.sourceStart) / segment.rate;
}

/** Keeps every visible part of a range comment when cuts split its resulting interval. */
export function mapReviewAnchor(anchor: ReviewAnchor, segments: readonly ReviewTimeSegment[]) {
  if (anchor.kind === 'point') {
    const time = sourceToReviewResult(anchor.time, segments);
    return {
      excludedFromResult: time === null,
      partiallyExcluded: false,
      ranges: time === null ? [] : [{ start: time, end: time }],
    };
  }
  const ranges = [];
  let removed = false;
  for (const segment of segments) {
    if (segment.kind === 'freeze') {
      if (anchor.start <= segment.sourceStart && segment.sourceStart < anchor.end)
        ranges.push({ start: segment.resultStart, end: segment.resultEnd });
      continue;
    }
    const start = Math.max(anchor.start, segment.sourceStart);
    const end = Math.min(anchor.end, segment.sourceEnd);
    if (end <= start) continue;
    if (segment.kind === 'cut') {
      removed = true;
      continue;
    }
    ranges.push({
      start: segment.resultStart + (start - segment.sourceStart) / segment.rate,
      end: segment.resultStart + (end - segment.sourceStart) / segment.rate,
    });
  }
  return {
    excludedFromResult: ranges.length === 0,
    partiallyExcluded: removed && ranges.length > 0,
    ranges,
  };
}

/** Timeline display retains cut widths and source speed widths, while insertions have their own width. */
export function createReviewDisplayMap(duration: number, edits: readonly ReviewEdit[]) {
  let cursor = 0;
  const freezeWidths = new Map(
    edits.flatMap((edit) => (edit.kind === 'freeze' ? [[edit.id, edit.duration] as const] : []))
  );
  const parts = buildReviewSegments(duration, edits, true, false).map((segment) => {
    const start = cursor;
    cursor +=
      segment.kind === 'freeze'
        ? (freezeWidths.get(segment.freezeId!) ?? 0)
        : segment.sourceEnd - segment.sourceStart;
    return { segment, start, end: cursor };
  });
  const findResult = (time: number, edge: 'start' | 'end') =>
    parts.find(
      ({ segment }) =>
        segment.kind !== 'cut' &&
        (edge === 'end'
          ? time > segment.resultStart && time <= segment.resultEnd
          : time >= segment.resultStart && time < segment.resultEnd)
    );
  const sourceToDisplay = (time: number, edge: 'start' | 'end' = 'start') => {
    const part = parts.find(
      ({ segment }) =>
        segment.kind !== 'freeze' &&
        (edge === 'end'
          ? time > segment.sourceStart && time <= segment.sourceEnd
          : time >= segment.sourceStart && time < segment.sourceEnd)
    );
    return part ? part.start + time - part.segment.sourceStart : time <= 0 ? 0 : cursor;
  };
  const displayToSource = (time: number) => {
    const part = parts.find((part) => time >= part.start && time < part.end);
    return part
      ? part.segment.sourceStart + (part.segment.kind === 'freeze' ? 0 : time - part.start)
      : time <= 0
        ? 0
        : duration;
  };
  const resultToDisplay = (time: number, edge: 'start' | 'end' = 'start') => {
    const part = findResult(time, edge);
    return part
      ? part.start +
          (time - part.segment.resultStart) *
            (part.segment.kind === 'freeze' ? 1 : part.segment.rate)
      : time <= 0
        ? 0
        : cursor;
  };
  const displayToResult = (time: number) => {
    const part = parts.find((part) => time >= part.start && time < part.end);
    return part
      ? part.segment.resultStart +
          (part.segment.resultEnd === part.segment.resultStart
            ? 0
            : (time - part.start) / (part.segment.kind === 'freeze' ? 1 : part.segment.rate))
      : time <= 0
        ? 0
        : (parts.at(-1)?.segment.resultEnd ?? 0);
  };
  return {
    duration: cursor,
    parts,
    sourceToDisplay,
    displayToSource,
    resultToDisplay,
    displayToResult,
  };
}
