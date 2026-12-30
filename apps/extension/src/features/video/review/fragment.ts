import { SpeedRamp } from './speed-ramp';
import { reviewSegmentResultTime, reviewSegmentSourceTime } from './time-segment';
import { planReviewCutTransitions, snapReviewRange } from './cuts';
import { buildReviewTimeMap, type ReviewTimeSegment } from './timeline';
import type { ReviewAnchor, ReviewEdit } from './types';

type Bounds = { start: number; end: number };
type SelectedHolds = ReadonlyMap<string, number | 'full'>;

/** A disposable fragment request. Result bounds preserve positions inside inserted video. */
export type ReviewFragmentSelection = Extract<ReviewAnchor, { kind: 'range' }> & {
  result?: Bounds;
};

function sourceAt(segment: ReviewTimeSegment, time: number): number {
  if (time <= segment.resultStart || segment.kind === 'freeze') return segment.sourceStart;
  if (time >= segment.resultEnd) return segment.sourceEnd;
  return Math.min(segment.sourceEnd, reviewSegmentSourceTime(segment, time));
}

function resultProjection(map: readonly ReviewTimeSegment[], result: Bounds) {
  const { start, end } = result;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= end ||
    end > (map.at(-1)?.resultEnd ?? 0)
  )
    return null;

  const visible = map.filter(
    (part) => part.kind !== 'cut' && part.resultStart < end && part.resultEnd > start
  );
  const first = visible[0];
  const last = visible.at(-1);
  if (!first || !last) return null;
  const holds = new Map<string, number | 'full'>();
  for (const segment of visible) {
    if (segment.kind === 'freeze' && segment.freezeId !== undefined)
      holds.set(
        segment.freezeId,
        start <= segment.resultStart && end >= segment.resultEnd
          ? 'full'
          : Math.min(end, segment.resultEnd) - Math.max(start, segment.resultStart)
      );
  }
  return { start: sourceAt(first, start), end: sourceAt(last, end), holds };
}

function sourceFragmentOffset(map: readonly ReviewTimeSegment[], time: number): number {
  const segment = map.find(
    (part) => time < part.sourceEnd || (part.kind === 'freeze' && time === part.sourceStart)
  );
  if (!segment) return map.at(-1)?.resultEnd ?? 0;
  return segment.rate > 0 && segment.kind !== 'cut'
    ? reviewSegmentResultTime(segment, time)
    : segment.resultStart;
}

/** Trim a temporary export. The requested clock names the clip, and result bounds align its effects. */
export function createReviewFragment(args: {
  selection: ReviewFragmentSelection | Extract<ReviewAnchor, { kind: 'point' }>;
  duration: number;
  boundaries: readonly number[];
  snapToKeyframes?: boolean;
  edits: readonly ReviewEdit[];
}): (Bounds & { result: Bounds; edits: ReviewEdit[] }) | null {
  const { selection, duration, boundaries } = args;
  const snap = args.snapToKeyframes !== false;
  if (
    selection.kind !== 'range' ||
    (snap && !boundaries.length) ||
    !Number.isFinite(duration) ||
    duration <= 0
  )
    return null;

  const exactResult = snap ? undefined : selection.result;
  if (
    !exactResult &&
    (!Number.isFinite(selection.start) ||
      !Number.isFinite(selection.end) ||
      selection.start < 0 ||
      selection.end > duration ||
      selection.start >= selection.end)
  )
    return null;
  const source = exactResult ? null : snapReviewRange(selection, boundaries, snap);
  if (source && (source.start < 0 || source.end > duration || source.start >= source.end))
    return null;

  const fullMap = buildReviewTimeMap(duration, args.edits);
  const projection: (Bounds & { holds?: SelectedHolds }) | null = exactResult
    ? resultProjection(fullMap, exactResult)
    : source;
  if (!projection) return null;
  const { start, end, holds } = projection;
  const edits = args.edits.flatMap((edit): ReviewEdit[] => {
    if (edit.kind === 'freeze') {
      if (holds) {
        const duration = holds.get(edit.id);
        if (duration === undefined) return [];
        return [
          {
            ...edit,
            duration: duration === 'full' ? edit.duration : Math.min(duration, edit.duration),
          },
        ];
      }
      return edit.start >= start && (edit.start < end || (end === duration && edit.start === end))
        ? [{ ...edit }]
        : [];
    }
    if (!(start < end && edit.start < end && edit.end > start)) return [];
    // Preserve the authored phase and split for a partial transition.
    if (edit.kind === 'transition') return [edit];
    const clipped = { ...edit, start: Math.max(start, edit.start), end: Math.min(end, edit.end) };
    if (edit.kind === 'speed' && edit.ramp) {
      const motion = SpeedRamp.restore(edit.ramp, edit.rate, edit.start, edit.end);
      return [
        {
          ...edit,
          start: clipped.start,
          end: clipped.end,
          ramp: motion.store(clipped.start, clipped.end),
        },
      ];
    }
    return [clipped];
  });

  const ids = new Set(args.edits.map((edit) => edit.id));
  const exclude = (from: number, to: number) => {
    if (from >= to) return;
    let id = 'fragment-boundary';
    while (ids.has(id)) id += '-';
    ids.add(id);
    edits.push({ id, kind: 'cut', start: from, end: to, requestedStart: from, requestedEnd: to });
  };
  exclude(0, start);
  exclude(end, duration);
  edits.sort((left, right) => left.start - right.start);

  const length = buildReviewTimeMap(duration, edits).at(-1)?.resultEnd ?? 0;
  if (length <= 0) return null;
  const offset = exactResult?.start ?? sourceFragmentOffset(fullMap, start);
  const result = exactResult ?? { start: offset, end: offset + length };
  // A transition can render on a borrowed cut shore or an inserted frame with no source width.
  const projectedTransitions = new Set(
    args.edits.some((edit) => edit.kind === 'transition')
      ? planReviewCutTransitions(duration, args.edits)
          .filter(
            (plan) =>
              (plan.standaloneSplice || plan.sourceSplit !== undefined) &&
              plan.seam - plan.before < result.end &&
              plan.seam + plan.after > result.start
          )
          .map((plan) => plan.id)
      : []
  );
  for (const edit of args.edits) {
    if (
      edit.kind === 'transition' &&
      projectedTransitions.has(edit.id) &&
      !edits.some((entry) => entry.id === edit.id)
    )
      edits.push(edit);
  }
  if (projectedTransitions.size) edits.sort((left, right) => left.start - right.start);
  return {
    ...(exactResult ?? { start, end }),
    result,
    edits,
  };
}
