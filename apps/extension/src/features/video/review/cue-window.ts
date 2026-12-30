import { reviewSegmentResultTime, type ReviewTimeSegment } from './time-segment';
import {
  projectReviewVisualAnchor,
  resultAtVisualPhase,
  visualPhaseAt,
  type ReviewVisualPlacement,
} from './visual-anchor';

export function reviewCueWindow(
  segments: readonly ReviewTimeSegment[],
  sourceTime: number,
  offset: number,
  before: number,
  after: number,
  timeDomain?: 'result'
) {
  if (timeDomain === 'result') {
    const duration = segments.at(-1)?.resultEnd ?? 0;
    const anchor = sourceTime + offset;
    return { anchor, start: Math.max(0, anchor - before), end: Math.min(duration, anchor + after) };
  }
  const index = segments.findIndex(
    (part) => sourceTime >= part.sourceStart && sourceTime < part.sourceEnd
  );
  const part = segments[index];
  if (!part || part.kind === 'cut') return null;
  let first = index;
  let last = index;
  while (first > 0 && segments[first - 1]!.kind !== 'cut') first--;
  while (last + 1 < segments.length && segments[last + 1]!.kind !== 'cut') last++;
  const anchor = reviewSegmentResultTime(part, sourceTime) + offset;
  return {
    anchor,
    start: Math.max(segments[first]!.resultStart, anchor - before),
    end: Math.min(segments[last]!.resultEnd, anchor + after),
  };
}

/** Builds contiguous non-cut kept runs in result time for indexed cue-window lookups. */
export function buildReviewKeptRuns(
  segments: readonly ReviewTimeSegment[]
): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = [];
  let activeRun: { start: number; end: number } | null = null;
  for (const part of segments) {
    if (part.kind === 'cut') {
      activeRun = null;
      continue;
    }
    if (activeRun) {
      activeRun.end = part.resultEnd;
    } else {
      activeRun = { start: part.resultStart, end: part.resultEnd };
      runs.push(activeRun);
    }
  }
  return runs;
}

/** Whether the kept runs support the ordered cue lookup. */
export function areKeptRunsMonotonic(runs: readonly { start: number; end: number }[]): boolean {
  for (let i = 1; i < runs.length; i += 1) {
    const prev = runs[i - 1]!;
    const curr = runs[i]!;
    if (curr.start < prev.start || curr.end < prev.end) return false;
  }
  return true;
}

/** Find the first kept run that fully contains the projected cue slice. */
export function findKeptRunIndex(
  runs: readonly { start: number; end: number }[],
  monotonic: boolean,
  sliceStart: number,
  sliceEnd: number,
  cursor: number
): number {
  if (!monotonic) {
    for (let i = 0; i < runs.length; i += 1) {
      const run = runs[i]!;
      if (sliceStart >= run.start - 1e-7 && sliceEnd <= run.end + 1e-7) return i;
    }
    return -1;
  }
  const matches = (index: number) => {
    const run = runs[index];
    return !!run && sliceStart >= run.start - 1e-7 && sliceEnd <= run.end + 1e-7;
  };
  if (matches(cursor) && (cursor === 0 || runs[cursor - 1]!.end < sliceEnd - 1e-7)) return cursor;
  if (matches(cursor + 1) && (cursor < 0 || runs[cursor]!.end < sliceEnd - 1e-7)) return cursor + 1;
  let lo = 0;
  let hi = runs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (runs[mid]!.end < sliceEnd - 1e-7) lo = mid + 1;
    else hi = mid;
  }
  return matches(lo) ? lo : -1;
}

/** Projects an anchored interaction into retained kept-run cue windows, omitting cut-covered slices. */
export function reviewAnchoredCueWindows(
  segments: readonly ReviewTimeSegment[],
  visualAnchor: NonNullable<ReviewVisualPlacement['visualAnchor']>,
  offset: number,
  before: number,
  after: number,
  keptRuns?: readonly { start: number; end: number }[]
): { anchor: number; start: number; end: number }[] {
  const slices = projectReviewVisualAnchor(visualAnchor, segments);
  if (!slices.length) return [];
  const runs = keptRuns ?? buildReviewKeptRuns(segments);
  const monotonicRuns = areKeptRunsMonotonic(runs);
  let runCursor = 0;
  const groups: { runIndex: number; slices: typeof slices }[] = [];
  for (const slice of slices) {
    const runIndex = findKeptRunIndex(runs, monotonicRuns, slice.start, slice.end, runCursor);
    if (runIndex < 0) continue;
    runCursor = runIndex;
    const prevGroup = groups.at(-1);
    const prevSlice = prevGroup?.slices.at(-1);
    const prevPhaseEnd = prevSlice ? visualPhaseAt(prevSlice, prevSlice.end) : 0;
    if (
      prevGroup &&
      prevSlice &&
      prevGroup.runIndex === runIndex &&
      Math.abs(slice.start - prevSlice.end) <= 1e-7 &&
      Math.abs(slice.offset - prevPhaseEnd) <= 1e-7
    ) {
      prevGroup.slices.push(slice);
    } else {
      groups.push({ runIndex, slices: [slice] });
    }
  }
  const windows: { anchor: number; start: number; end: number }[] = [];
  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i]!;
    const run = runs[group.runIndex]!;
    const first = group.slices[0]!;
    const last = group.slices.at(-1)!;
    const anchor = resultAtVisualPhase(first, 0) + offset;
    const minStart = first.offset > 1e-7 ? Math.max(run.start, first.start) : run.start;
    const hasLaterGroupInRun = i + 1 < groups.length && groups[i + 1]!.runIndex === group.runIndex;
    const maxEnd = hasLaterGroupInRun ? Math.min(run.end, last.end) : run.end;
    const start = Math.max(minStart, anchor - before);
    const end = Math.min(maxEnd, anchor + after);
    if (end > start) windows.push({ anchor, start, end });
  }
  return windows;
}
