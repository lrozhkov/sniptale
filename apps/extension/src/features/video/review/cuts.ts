import { SpeedRamp, movingTimeAt } from './speed-ramp';
import { reviewSegmentResultTime } from './time-segment';
import {
  evaluateCompositionJoin,
  fitCompositionJoinPortions,
} from '../project/scene/composition-join';
import {
  buildReviewTimeMap,
  createReviewDisplayMap,
  sourceToReviewResult,
  type ReviewTimeSegment,
} from './timeline';
import { reviewTransitionDisplayRange } from './transition-edit';
import { isReviewSpeedRate } from './speed';
import type {
  ReviewAnchor,
  ReviewEdit,
  ReviewTransitionEdit,
  ReviewTransitionSettings,
} from './types';

/** The supplied index, not a nominal GOP interval, owns selectable cut boundaries. */
export function nearestReviewBoundary(time: number, boundaries: readonly number[]): number {
  if (!Number.isFinite(time) || !boundaries.length)
    throw new Error('Safe boundaries are unavailable.');
  let nearest = boundaries[0]!;
  for (const boundary of boundaries) {
    if (Math.abs(boundary - time) < Math.abs(nearest - time)) nearest = boundary;
  }
  return nearest;
}

/** A body drag may land only where both safe boundaries retain its source duration. */
export function placeReviewEditMove(args: {
  current: ReviewEdit;
  requestedStart: number;
  boundaries: readonly number[];
  duration: number;
  edits: readonly ReviewEdit[];
}): { start: number; end: number } {
  const original = { start: args.current.start, end: args.current.end };
  if (!Number.isFinite(args.requestedStart) || !args.boundaries.length) return original;
  const start = nearestReviewBoundary(args.requestedStart, args.boundaries);
  const end = start + args.current.end - args.current.start;
  if (
    start < 0 ||
    end > args.duration ||
    !args.boundaries.some((boundary) => Math.abs(boundary - end) < 0.000001) ||
    args.edits.some(
      (edit) =>
        edit.id !== args.current.id &&
        edit.kind === args.current.kind &&
        edit.start < end &&
        edit.end > start
    )
  )
    return original;
  return { start, end };
}

/** Returns a non-overlapping effective cut while preserving the user's requested interval. */
export function createReviewCut(args: {
  id: string;
  selection: ReviewAnchor;
  boundaries: readonly number[];
  snapToKeyframes?: boolean;
  duration: number;
  edits: readonly ReviewEdit[];
}): ReviewEdit | null {
  const range = reviewRange(args, 'cut');
  if (!range) return null;
  const removed = args.edits.reduce(
    (sum, edit) => sum + (edit.kind === 'cut' ? edit.end - edit.start : 0),
    range.end - range.start
  );
  return removed >= args.duration - 0.000001 ? null : { ...range, kind: 'cut' };
}

/** A speed property uses the same safe source boundaries without removing the full-video range. */
export function createReviewSpeed(
  args: Parameters<typeof createReviewCut>[0] &
    Pick<Extract<ReviewEdit, { kind: 'speed' }>, 'rate' | 'audio'> & {
      previous?: Extract<ReviewEdit, { kind: 'speed' }>;
    }
): ReviewEdit | null {
  if (args.audio !== 'speed' && args.audio !== 'mute') return null;
  const range = reviewRange(args, 'speed');
  if (!range) return null;
  const before = args.previous;
  if (!before?.ramp)
    return isReviewSpeedRate(args.rate)
      ? { ...range, kind: 'speed', rate: args.rate, audio: args.audio }
      : null;
  const original = SpeedRamp.restore(before.ramp, before.rate, before.start, before.end);
  const { start, end } = range;
  try {
    const delta = start - before.start;
    const moved =
      Math.abs(end - before.end - delta) <= 4 * Number.EPSILON * Math.max(before.end, end);
    const bounds = { sourceStart: start, sourceEnd: end };
    const next = moved
      ? original.translate(delta)
      : original.resize(
          original.mode === 'speed'
            ? { mode: 'speed', rate: before.rate }
            : { mode: 'duration', duration: before.ramp.windowEnd - before.ramp.windowStart },
          bounds
        );
    if (next.profile.sourceStart < 0 || next.profile.sourceEnd > args.duration) return null;
    return {
      ...range,
      kind: 'speed',
      rate: next.profile.rate,
      audio: args.audio,
      ramp: next.store(start, end),
    };
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export function reviewRange(args: Parameters<typeof createReviewCut>[0], kind: ReviewEdit['kind']) {
  const { selection, boundaries, duration, edits } = args;
  if (selection.kind !== 'range' || !boundaries.length) return null;
  if (
    !Number.isFinite(selection.start) ||
    !Number.isFinite(selection.end) ||
    selection.start >= selection.end
  )
    return null;
  const { start, end } = snapReviewRange(selection, boundaries, args.snapToKeyframes);
  if (start < 0 || end > duration || start >= end) return null;
  if (edits.some((edit) => edit.kind === kind && edit.start < end && edit.end > start)) return null;
  return {
    id: args.id,
    start,
    end,
    requestedStart: selection.start,
    requestedEnd: selection.end,
  };
}

function playbackRate(edit: Extract<ReviewEdit, { kind: 'speed' }>, time: number) {
  if (!edit.ramp) return edit.rate;
  const motion = SpeedRamp.restore(edit.ramp, edit.rate, edit.start, edit.end);
  const p = motion.profile;
  return motion.rateAt(movingTimeAt(motion.window(p.sourceStart, p.sourceEnd), time));
}

/** Preview reads speed and sound from the same source intervals used by packet export. */
export function reviewPlaybackSettings(time: number, edits: readonly ReviewEdit[]) {
  const next = reviewPlaybackTime(time, edits);
  const speed = edits.find(
    (edit) => edit.kind === 'speed' && next >= edit.start && next < edit.end
  );
  return {
    time: next,
    rate: speed?.kind === 'speed' ? playbackRate(speed, next) : 1,
    muted: speed?.kind === 'speed' && speed.audio === 'mute',
  };
}

/** Skips adjacent cuts without changing the source-time coordinate system. */
export function reviewPlaybackTime(time: number, edits: readonly ReviewEdit[]): number {
  let next = time;
  for (const edit of [...edits].sort((left, right) => left.start - right.start))
    if (edit.kind === 'cut' && next >= edit.start && next < edit.end) next = edit.end;
  return next;
}

/** Effective result-time window plus admitted source intervals.
 * A freeze side admits its authored physical frame, including a frame inside removed source time.
 */
export type ReviewCutTransitionPlan = ReviewTransitionSettings & {
  id: string;
  seam: number;
  /** A standalone transition samples the continuous source on both sides of this point. */
  sourceSplit?: number;
  /** A standalone split that resolves to an existing cut uses its physical seam. */
  standaloneSplice?: true;
  /** Inserted result time admits the selected physical frame during its visible interval. */
  holds?: readonly { start: number; end: number; frameTime: number }[];
  /** Moving footage admitted around a split that uses a fixed freeze frame on both sides. */
  movingRange?: { start: number; end: number };

  left: { start: number; end: number; frameTime?: number };
  right: { start: number; end: number; frameTime?: number };
};

/** Returns the selected PTS when a standalone transition admits the same hold on both sides. */
export function reviewStandaloneHeldFrameTime(plan: ReviewCutTransitionPlan) {
  if (plan.sourceSplit !== undefined && plan.left.frameTime === plan.right.frameTime)
    return plan.left.frameTime;
  return undefined;
}

/** Fits authored portions to retained islands without changing any timeline coordinate. */
export function planReviewCutTransitions(
  duration: number,
  edits: readonly ReviewEdit[],
  fragment?: { edits: readonly ReviewEdit[]; offset: number }
): ReviewCutTransitionPlan[] {
  const segments = buildReviewTimeMap(duration, edits);
  const cuts = edits.filter((edit) => edit.kind === 'cut').sort((a, b) => a.start - b.start);
  const retainedDuration = (start: number, end: number) =>
    segments.reduce(
      (sum, segment) =>
        sum +
        (segment.kind === 'cut'
          ? 0
          : segment.kind === 'freeze'
            ? segment.sourceStart >= start && segment.sourceStart <= end
              ? segment.resultEnd - segment.resultStart
              : 0
            : segment.sourceStart >= end || segment.sourceEnd <= start
              ? 0
              : reviewSegmentResultTime(segment, Math.min(end, segment.sourceEnd)) -
                reviewSegmentResultTime(segment, Math.max(start, segment.sourceStart))),
      0
    );
  const plans: ReviewCutTransitionPlan[] = [];
  for (const [index, cut] of cuts.entries()) {
    if (!cut.transition) continue;
    const left = { start: cuts[index - 1]?.end ?? 0, end: cut.start };
    const right = { start: cut.end, end: cuts[index + 1]?.start ?? duration };
    const cutIndex = segments.findIndex(
      (segment) => segment.kind === 'cut' && segment.sourceStart === cut.start
    );
    const leftFreeze = transitionFreezeEndpoint(segments[cutIndex - 1]);
    const cutEndIndex = segments.findIndex(
      (segment) => segment.kind === 'cut' && segment.sourceEnd === cut.end
    );
    const rightFreeze = transitionFreezeEndpoint(segments[cutEndIndex + 1]);
    // A held frame can be the entire visible island between adjacent source cuts.
    if ((!leftFreeze && left.start >= left.end) || (!rightFreeze && right.start >= right.end))
      continue;
    const seam = segments[cutIndex]!.resultStart;
    plans.push({
      ...cut.transition,
      id: cut.id,
      seam,
      left: leftFreeze?.range ?? left,
      right: rightFreeze?.range ?? right,
      before: Math.min(
        cut.transition.before,
        leftFreeze?.duration ?? retainedDuration(left.start, left.end)
      ),
      after: Math.min(
        cut.transition.after,
        rightFreeze?.duration ?? retainedDuration(right.start, right.end)
      ),
    });
  }
  for (let index = 1; index < plans.length; index++) {
    const previous = plans[index - 1]!;
    const current = plans[index]!;
    const previousCutIndex = cuts.findIndex((cut) => cut.id === previous.id);
    if (cuts[previousCutIndex + 1]?.id !== current.id) continue;
    const available = current.seam - previous.seam;
    if (previous.after + current.before > available) {
      const outgoing = cuts[previousCutIndex]!.transition!.after;
      const incoming = cuts[previousCutIndex + 1]!.transition!.before;
      const fitted = fitCompositionJoinPortions(outgoing, incoming, available);
      previous.after = Math.min(previous.after, fitted.outgoing);
      current.before = Math.min(current.before, fitted.incoming);
    }
  }
  const standalone = fragment
    ? planReviewStandaloneTransitions(
        duration,
        fragment.edits,
        buildReviewTimeMap(duration, fragment.edits)
      )
        .filter((plan) => edits.some((edit) => edit.kind === 'transition' && edit.id === plan.id))
        .flatMap((plan) => clipReviewTransitionFrames(plan, segments, fragment.offset))
    : planReviewStandaloneTransitions(duration, edits, segments);
  if (!standalone.length) return plans;
  for (const cut of plans) {
    for (const plan of standalone) {
      const start = plan.seam - plan.before;
      const end = plan.seam + plan.after;
      if (plan.seam === cut.seam) {
        cut.before = 0;
        cut.after = 0;
      }
      if (end <= cut.seam + 1e-9) cut.before = Math.min(cut.before, Math.max(0, cut.seam - end));
      if (start >= cut.seam - 1e-9) cut.after = Math.min(cut.after, Math.max(0, start - cut.seam));
    }
  }
  return [...plans.filter((plan) => plan.before + plan.after > 0), ...standalone].sort(
    (a, b) => a.seam - a.before - (b.seam - b.before)
  );
}

function clipReviewTransitionRange(
  range: ReviewCutTransitionPlan['left'],
  segments: readonly ReviewTimeSegment[]
): ReviewCutTransitionPlan['left'] | undefined {
  if (range.frameTime !== undefined)
    return segments.some((part) => part.kind === 'freeze' && part.frameTime === range.frameTime)
      ? range
      : undefined;
  const retained = segments.filter(
    (part) =>
      part.kind !== 'cut' &&
      part.kind !== 'freeze' &&
      part.sourceEnd > range.start &&
      part.sourceStart < range.end
  );
  const first = retained[0];
  const last = retained.at(-1);
  if (first && last)
    return {
      start: Math.max(range.start, first.sourceStart),
      end: Math.min(range.end, last.sourceEnd),
    };
  return undefined;
}

function clipReviewTransitionHold(
  plan: ReviewCutTransitionPlan,
  segments: readonly ReviewTimeSegment[]
): ReviewCutTransitionPlan['left'] | undefined {
  const selectedHold = segments.find(
    (part) =>
      part.kind === 'freeze' &&
      part.resultStart < plan.seam + plan.after &&
      part.resultEnd > plan.seam - plan.before &&
      plan.holds?.some(
        (hold) =>
          hold.frameTime === part.frameTime &&
          hold.start < part.resultEnd &&
          hold.end > part.resultStart
      )
  );
  return transitionFreezeEndpoint(selectedHold)?.range;
}

/** A fragment retains the full blend clock while restricting source frames to its own video. */
function clipReviewTransitionFrames(
  plan: ReviewCutTransitionPlan,
  segments: readonly ReviewTimeSegment[],
  offset: number
): ReviewCutTransitionPlan[] {
  const local = {
    ...plan,
    seam: plan.seam - offset,
    ...(plan.holds
      ? {
          holds: plan.holds.map((hold) => ({
            ...hold,
            start: hold.start - offset,
            end: hold.end - offset,
          })),
        }
      : {}),
  };
  if (
    local.seam + local.after <= 0 ||
    local.seam - local.before >= (segments.at(-1)?.resultEnd ?? 0)
  )
    return [];
  if (plan.movingRange) {
    const { movingRange: _original, ...pinned } = local;
    const movingRange = clipReviewTransitionRange(plan.movingRange, segments);
    const held = clipReviewTransitionRange(plan.left, segments);
    if (held) return [{ ...pinned, ...(movingRange ? { movingRange } : {}) }];
    if (!movingRange) {
      const held = clipReviewTransitionHold(local, segments);
      return held ? [{ ...pinned, left: held, right: held }] : [];
    }
    const split = Math.max(movingRange.start, Math.min(movingRange.end, plan.sourceSplit!));
    return [
      {
        ...pinned,
        left: { start: movingRange.start, end: split },
        right: { start: split, end: movingRange.end },
      },
    ];
  }
  if (plan.sourceSplit === undefined || reviewStandaloneHeldFrameTime(plan) !== undefined) {
    const left = clipReviewTransitionRange(plan.left, segments);
    const right = clipReviewTransitionRange(plan.right, segments);
    const held = left ?? right ?? clipReviewTransitionHold(local, segments);
    return held ? [{ ...local, left: left ?? held, right: right ?? held }] : [];
  }
  const retained = clipReviewTransitionRange(
    { start: plan.left.start, end: plan.right.end },
    segments
  );
  if (!retained) {
    const held = segments.find(
      (part) =>
        part.kind === 'freeze' &&
        part.sourceStart >= plan.left.start &&
        part.sourceStart <= plan.right.end
    );
    const frozen = transitionFreezeEndpoint(held);
    return frozen ? [{ ...local, left: frozen.range, right: frozen.range }] : [];
  }
  const { start, end } = retained;
  const split = Math.max(start, Math.min(end, plan.left.end));
  return [{ ...local, left: { start, end: split }, right: { start: split, end } }];
}

export function reviewStandaloneTransitionPlacements(
  duration: number,
  edits: readonly ReviewEdit[],
  segments: readonly ReviewTimeSegment[]
): ReviewCutTransitionPlan[] {
  const cuts: { start: number; end: number }[] = [];
  for (const segment of segments) {
    if (segment.kind !== 'cut') continue;
    const previous = cuts.at(-1);
    if (
      previous?.end === segment.sourceStart &&
      !segments.some((part) => part.kind === 'freeze' && part.sourceStart === segment.sourceStart)
    )
      previous.end = segment.sourceEnd;
    else cuts.push({ start: segment.sourceStart, end: segment.sourceEnd });
  }
  const display = segments.some((part) => part.kind === 'freeze')
    ? createReviewDisplayMap(duration, edits)
    : undefined;
  const plans: ReviewCutTransitionPlan[] = [];
  for (const authored of edits.filter((entry) => entry.kind === 'transition')) {
    let edit = authored;
    if (display) {
      const view = reviewTransitionDisplayRange(authored, display);
      const onHold = planStandaloneWithFreeze(authored, display, view);
      if (onHold) {
        plans.push(onHold);
        continue;
      }
      edit = {
        ...authored,
        start: display.displayToSource(view.start),
        split: display.displayToSource(view.split),
        end: display.displayToSource(view.end),
      };
    }
    const cut = cuts.find((entry) => entry.start <= edit.split && edit.split <= entry.end);
    const priorCut = cuts.findLast((entry) => entry.end <= (cut?.start ?? edit.split));
    const nextCut = cuts.find((entry) => entry.start >= (cut?.end ?? edit.split));
    const leftStart = priorCut?.end ?? 0;
    const rightEnd = nextCut?.start ?? duration;
    if (cut) {
      const splice = planStandaloneSplice(edit, cut, { start: leftStart, end: rightEnd }, segments);
      if (splice) plans.push(splice);
      continue;
    }
    const start = sourceToReviewResult(Math.max(leftStart, edit.start), segments);
    const seam = sourceToReviewResult(edit.split, segments);
    const end = standaloneResultEnd(Math.min(rightEnd, edit.end), segments);
    if (start === null || seam === null || end === null) continue;
    plans.push({
      ...edit.effect,
      id: edit.id,
      seam,
      before: seam - start,
      after: end - seam,
      sourceSplit: edit.split,
      left: { start: leftStart, end: edit.split },
      right: { start: edit.split, end: rightEnd },
    });
  }
  return plans;
}

function planReviewStandaloneTransitions(
  duration: number,
  edits: readonly ReviewEdit[],
  segments: readonly ReviewTimeSegment[]
): ReviewCutTransitionPlan[] {
  const occupied = new Set<number>();
  const plans = reviewStandaloneTransitionPlacements(duration, edits, segments).filter((plan) => {
    if (plan.standaloneSplice && occupied.has(plan.seam)) return false;
    occupied.add(plan.seam);
    return true;
  });
  plans.sort((left, right) => left.seam - right.seam);
  for (let index = 1; index < plans.length; index++) {
    const previous = plans[index - 1]!;
    const current = plans[index]!;
    const available = current.seam - previous.seam;
    if (previous.after + current.before <= available) continue;
    // Borrowed cut footage yields to the portion already placed on that retained interval.
    if (previous.standaloneSplice && !current.standaloneSplice)
      previous.after = Math.max(0, available - current.before);
    else if (current.standaloneSplice && !previous.standaloneSplice)
      current.before = Math.max(0, available - previous.after);
    else {
      const fitted = fitCompositionJoinPortions(previous.after, current.before, available);
      previous.after = fitted.outgoing;
      current.before = fitted.incoming;
    }
  }
  return plans.filter((plan) => plan.before + plan.after > 0);
}

/** Project one contiguous transition through the actual visible hold and moving intervals. */
function planStandaloneWithFreeze(
  edit: ReviewTransitionEdit,
  display: ReturnType<typeof createReviewDisplayMap>,
  view: ReturnType<typeof reviewTransitionDisplayRange>
): ReviewCutTransitionPlan | null {
  const part = display.parts.find((entry) => entry.start <= view.split && view.split < entry.end);
  if (!part || part.segment.kind === 'cut') return null;
  const leftCut = display.parts.findLast(
    (entry) => entry.segment.kind === 'cut' && entry.end <= view.split
  );
  const rightCut = display.parts.find(
    (entry) => entry.segment.kind === 'cut' && entry.start >= view.split
  );
  const start = Math.max(view.start, leftCut?.end ?? 0);
  const end = Math.min(view.end, rightCut?.start ?? display.duration);
  const visible = display.parts.filter((entry) => entry.start < end && entry.end > start);
  const holds = visible.flatMap(({ segment }) =>
    segment.kind === 'freeze' && segment.resultEnd > segment.resultStart
      ? [{ start: segment.resultStart, end: segment.resultEnd, frameTime: segment.frameTime! }]
      : []
  );
  if (!holds.length) return null;
  const seam = display.displayToResult(view.split);
  const before = seam - display.displayToResult(start);
  const after = display.displayToResult(end) - seam;
  const split = display.displayToSource(view.split);
  const left = { start: leftCut?.segment.sourceEnd ?? 0, end: split };
  const right = {
    start: split,
    end: rightCut?.segment.sourceStart ?? display.displayToSource(display.duration),
  };
  const held = transitionFreezeEndpoint(part.segment);
  const movingRange =
    held && visible.some(({ segment }) => segment.kind !== 'freeze' && segment.kind !== 'cut')
      ? { start: left.start, end: right.end }
      : undefined;
  return {
    ...edit.effect,
    id: edit.id,
    seam,
    before,
    after,
    sourceSplit: split,
    left: held?.range ?? left,
    right: held?.range ?? right,
    holds,
    ...(movingRange ? { movingRange } : {}),
  };
}

/** A split inside removed source borrows only from the two adjacent retained intervals. */
function planStandaloneSplice(
  edit: ReviewTransitionEdit,
  cut: { start: number; end: number },
  bounds: { start: number; end: number },
  segments: readonly ReviewTimeSegment[]
): ReviewCutTransitionPlan | null {
  const startIndex = segments.findIndex(
    (part) => part.kind === 'cut' && part.sourceStart === cut.start
  );
  const endIndex = segments.findIndex((part) => part.kind === 'cut' && part.sourceEnd === cut.end);
  const leftFreeze = transitionFreezeEndpoint(segments[startIndex - 1]);
  const rightFreeze = transitionFreezeEndpoint(segments[endIndex + 1]);
  const seam = segments[startIndex]?.resultStart;
  if (seam === undefined) return null;
  const hasLeft = !!leftFreeze || bounds.start < cut.start;
  const hasRight = !!rightFreeze || cut.end < bounds.end;
  if (!hasLeft && !hasRight) return null;
  const soleFreeze = (!hasLeft ? rightFreeze : !hasRight ? leftFreeze : null)?.range;
  const start = sourceToReviewResult(
    Math.max(bounds.start, Math.min(cut.start, edit.start)),
    segments
  );
  const end = standaloneResultEnd(Math.min(bounds.end, Math.max(cut.end, edit.end)), segments);
  const leftLimit = sourceToReviewResult(bounds.start, segments) ?? seam;
  const rightLimit = standaloneResultEnd(bounds.end, segments) ?? seam;
  return {
    ...edit.effect,
    id: edit.id,
    seam,
    standaloneSplice: true,
    before: Math.min(
      (start === null ? 0 : seam - start) || edit.split - edit.start,
      leftFreeze?.duration ?? seam - leftLimit
    ),
    after: Math.min(
      (end === null ? 0 : end - seam) || edit.end - edit.split,
      rightFreeze?.duration ?? rightLimit - seam
    ),
    ...(!hasLeft || !hasRight ? { sourceSplit: hasLeft ? cut.start : cut.end } : {}),
    left:
      soleFreeze ??
      leftFreeze?.range ??
      (hasLeft ? { start: bounds.start, end: cut.start } : { start: cut.end, end: cut.end }),
    right:
      soleFreeze ??
      rightFreeze?.range ??
      (hasRight ? { start: cut.end, end: bounds.end } : { start: cut.start, end: cut.start }),
  };
}

function standaloneResultEnd(time: number, segments: readonly ReviewTimeSegment[]) {
  const part = segments.find((part) => part.sourceStart < time && time <= part.sourceEnd);
  return part
    ? part.kind === 'cut'
      ? part.resultStart
      : reviewSegmentResultTime(part, time)
    : null;
}

function transitionFreezeEndpoint(segment: ReviewTimeSegment | undefined) {
  if (segment?.kind !== 'freeze') return null;
  const frameTime = segment.frameTime!;
  return {
    range: { start: frameTime, end: frameTime + segment.frameDuration!, frameTime },
    duration: segment.resultEnd - segment.resultStart,
  };
}

/** Shared blend evaluation; outside a transition the native frame remains unchanged. */
export function reviewCutTransitionAt(time: number, plans: readonly ReviewCutTransitionPlan[]) {
  for (const plan of plans) {
    if (time < plan.seam - plan.before || time >= plan.seam + plan.after) continue;
    const blend = evaluateCompositionJoin(
      time,
      plan.seam,
      plan.before,
      plan.after,
      plan.type === 'gl' ? plan.easing : 'LINEAR'
    );
    if (blend) {
      const held = plan.holds?.find((hold) => hold.start <= time && time < hold.end);
      return { plan, ...blend, ...(held ? { heldFrameTime: held.frameTime } : {}) };
    }
  }
  return null;
}

/** Invalid authored transitions refuse the operation instead of degrading it to a hard cut. */

export function snapReviewRange(
  selection: { start: number; end: number },
  boundaries: readonly number[],
  snapToKeyframes?: boolean
) {
  return {
    start:
      snapToKeyframes === false
        ? selection.start
        : nearestReviewBoundary(selection.start, boundaries),
    end:
      snapToKeyframes === false ? selection.end : nearestReviewBoundary(selection.end, boundaries),
  };
}
