import { reviewEditEdgeLimits } from './edit-range';
import { createReviewFragment } from './fragment';
import type { ReviewEdit } from './types';
import { createReviewTransition } from './transition-edit';
import { buildReviewTimeMap, reviewVisibleEditBoundaries } from './timeline';
import { createGlTransitionSelection } from '../project/transition/gl-catalog';
import { expect, it } from 'vitest';
import {
  planReviewCutTransitions,
  reviewCutTransitionAt,
  createReviewCut,
  createReviewSpeed,
  nearestReviewBoundary,
  placeReviewEditMove,
  reviewPlaybackTime,
  reviewPlaybackSettings,
} from './cuts';
const input = {
  id: 'cut',
  selection: { kind: 'range' as const, start: 1.8, end: 4.2 },
  boundaries: [0, 2, 4, 6],
  duration: 6,
  edits: [],
};
it('supports full-video speed and source-aligned sound policy without allowing overlapping cuts', () => {
  const speed = createReviewSpeed({ ...input, rate: 2, audio: 'mute' })!;
  expect(speed).toMatchObject({ kind: 'speed', start: 2, end: 4, rate: 2, audio: 'mute' });
  expect(createReviewCut({ ...input, edits: [speed] })).toMatchObject({
    kind: 'cut',
    start: 2,
    end: 4,
  });
  expect(
    createReviewSpeed({
      ...input,
      rate: 4,
      audio: 'speed',
      selection: { kind: 'range', start: 0, end: 6 },
    })
  ).not.toBeNull();
  const cut = { ...createReviewCut(input)!, start: 0, end: 2 };
  expect(reviewPlaybackSettings(1, [cut, speed])).toEqual({ time: 2, rate: 2, muted: true });
  expect(reviewPlaybackSettings(4, [cut, speed])).toEqual({ time: 4, rate: 1, muted: false });
});

it('places a whole edit only on a safe pair of the same length without same-kind overlap', () => {
  const current = createReviewCut({ ...input, selection: { kind: 'range', start: 0, end: 2 } })!;
  const context = {
    current,
    duration: 10,
    boundaries: [0, 2, 4, 7, 9, 10],
    edits: [current],
  };
  expect(placeReviewEditMove({ ...context, requestedStart: 4 })).toEqual({ start: 0, end: 2 });
  expect(placeReviewEditMove({ ...context, requestedStart: 7.1 })).toEqual({ start: 7, end: 9 });
  const neighbor = { ...current, id: 'neighbor', start: 7, end: 9 };
  expect(
    placeReviewEditMove({ ...context, edits: [current, neighbor], requestedStart: 7 })
  ).toEqual({ start: 0, end: 2 });
});
it('snaps to real boundaries and preserves requested timing', () => {
  expect(createReviewCut(input)).toEqual({
    id: 'cut',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 1.8,
    requestedEnd: 4.2,
  });
  expect(nearestReviewBoundary(3, [0, 2, 4, 6])).toBe(2);
  expect(() => nearestReviewBoundary(1, [])).toThrow();
});
it('rejects empty/full or overlapping cuts and skips adjacent removed regions', () => {
  expect(createReviewCut({ ...input, selection: { kind: 'range', start: 0, end: 6 } })).toBeNull();
  expect(
    createReviewCut({ ...input, selection: { kind: 'range', start: 2, end: 2.1 } })
  ).toBeNull();
  expect(createReviewCut({ ...input, selection: { kind: 'point', time: 2 } })).toBeNull();
  const first = createReviewCut(input)!;
  expect(createReviewCut({ ...input, edits: [first] })).toBeNull();
  const second = { ...first, id: 'second', start: 4, end: 5 };
  expect(reviewPlaybackTime(3, [second, first])).toBe(5);
  expect(reviewPlaybackTime(1, [first])).toBe(1);
});

it('keeps exact source timing when keyframe snapping is disabled', () => {
  expect(
    createReviewCut({
      ...input,
      snapToKeyframes: false,
      selection: { kind: 'range', start: 0.3, end: 1.4 },
    })
  ).toMatchObject({ start: 0.3, end: 1.4 });
});

it('fits competing transitions in result time without mutating cuts or borrowing excluded islands', () => {
  const cut = (id: string, start: number, end: number) => ({
    id,
    kind: 'cut' as const,
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
    transition: { type: 'dissolve' as const, before: 2, after: 2 },
  });
  const edits = [
    cut('a', 2, 4),
    cut('b', 6, 8),
    {
      id: 'speed',
      kind: 'speed' as const,
      start: 4,
      end: 6,
      requestedStart: 4,
      requestedEnd: 6,
      rate: 2 as const,
      audio: 'speed' as const,
    },
  ];
  const original = structuredClone(edits);
  const plans = planReviewCutTransitions(10, edits);
  expect(plans).toEqual([
    {
      id: 'a',
      type: 'dissolve',
      seam: 2,
      before: 2,
      after: 0.5,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 6 },
    },
    {
      id: 'b',
      type: 'dissolve',
      seam: 3,
      before: 0.5,
      after: 2,
      left: { start: 4, end: 6 },
      right: { start: 8, end: 10 },
    },
  ]);
  expect(edits).toEqual(original);
  const asymmetric = planReviewCutTransitions(10, [
    { ...cut('a', 2, 4), transition: { type: 'dissolve', before: 2, after: 6 } },
    edits[1]!,
    edits[2]!,
  ]);
  expect(asymmetric[0]?.after).toBe(0.75);
  expect(asymmetric[1]?.before).toBe(0.25);
  expect(reviewCutTransitionAt(2.5, plans)?.plan.id).toBe('b');
  expect(reviewCutTransitionAt(5, plans)).toBeNull();
  expect(planReviewCutTransitions(10, [cut('a', 0, 2), cut('b', 2, 4), cut('c', 8, 10)])).toEqual(
    []
  );
  expect(planReviewCutTransitions(10, [])).toEqual([]);
});

it('evaluates asymmetric and one-sided transitions continuously within their fixed window', () => {
  const edit = {
    id: 'cut',
    kind: 'cut' as const,
    start: 3,
    end: 5,
    requestedStart: 3,
    requestedEnd: 5,
    transition: { type: 'fade-black' as const, before: 1, after: 2 },
  };
  const plans = planReviewCutTransitions(10, [edit]);
  expect(reviewCutTransitionAt(1.99, plans)).toBeNull();
  expect(reviewCutTransitionAt(2, plans)).toMatchObject({ incoming: 0, black: 0 });
  expect(reviewCutTransitionAt(3, plans)).toMatchObject({ incoming: 1 / 3, black: 1 });
  expect(reviewCutTransitionAt(4, plans)).toMatchObject({ incoming: 2 / 3, black: 0.5 });
  expect(reviewCutTransitionAt(5, plans)).toBeNull();
  const oneSide = planReviewCutTransitions(10, [
    { ...edit, transition: { ...edit.transition, before: 0 } },
  ]);
  expect(reviewCutTransitionAt(3, oneSide)).toMatchObject({ incoming: 0, black: 1 });
});

it('clips transition frame authority to a fragment and leaves old cuts unmodified', () => {
  const cut = (id: string, start: number, end: number) => ({
    id,
    kind: 'cut' as const,
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
  });
  const plain = cut('middle', 4, 6);
  expect(planReviewCutTransitions(10, [plain])).toEqual([]);
  const configured = { ...plain, transition: { type: 'dissolve' as const, before: 2, after: 2 } };
  const plans = planReviewCutTransitions(10, [
    cut('fragment-start', 0, 3.75),
    configured,
    cut('fragment-end', 6.5, 10),
  ]);
  expect(plans).toEqual([
    {
      id: 'middle',
      type: 'dissolve',
      seam: 0.25,
      before: 0.25,
      after: 0.5,
      left: { start: 3.75, end: 4 },
      right: { start: 6, end: 6.5 },
    },
  ]);
  expect(configured.transition).toEqual({ type: 'dissolve', before: 2, after: 2 });
});

it('retains the exact selected seam and its frame bounds when windows share an endpoint', () => {
  const plans = planReviewCutTransitions(10, [
    {
      id: 'a',
      kind: 'cut',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
      transition: { type: 'dissolve', before: 1, after: 2 },
    },
    {
      id: 'b',
      kind: 'cut',
      start: 6,
      end: 8,
      requestedStart: 6,
      requestedEnd: 8,
      transition: { type: 'fade-black', before: 2, after: 1 },
    },
  ]);
  const sharedBoundary = plans[0]!.seam + plans[0]!.after;
  expect(sharedBoundary).toBe(plans[1]!.seam - plans[1]!.before);
  expect(reviewCutTransitionAt(sharedBoundary, plans)?.plan).toBe(plans[1]);
  expect(reviewCutTransitionAt(sharedBoundary, plans)?.plan.left).toBe(plans[1]!.left);
  expect(reviewCutTransitionAt(NaN, plans)).toBeNull();
});

it('retains GL identity and evaluates easing on the speed-adjusted result clock', () => {
  const selection = createGlTransitionSelection('BowTie')!;
  const transition = {
    type: 'gl' as const,
    selection,
    easing: 'EASE_IN_OUT' as const,
    before: 0.5,
    after: 0.5,
  };
  const plans = planReviewCutTransitions(10, [
    {
      id: 'speed',
      kind: 'speed',
      requestedStart: 0,
      requestedEnd: 2,
      start: 0,
      end: 2,
      rate: 2,
      audio: 'speed',
    },
    { id: 'cut', kind: 'cut', requestedStart: 2, requestedEnd: 4, start: 2, end: 4, transition },
  ]);
  expect(plans).toHaveLength(1);
  expect(plans[0]).toMatchObject({
    type: 'gl',
    selection,
    easing: 'EASE_IN_OUT',
    seam: 1,
    left: { start: 0, end: 2 },
    right: { start: 4, end: 10 },
  });
  expect(reviewCutTransitionAt(0.5, plans)?.incoming).toBe(0);
  expect(reviewCutTransitionAt(0.75, plans)?.incoming).toBe(0.0625);
  expect(reviewCutTransitionAt(1, plans)?.incoming).toBe(0.5);
  expect(reviewCutTransitionAt(1.25, plans)?.incoming).toBe(0.9375);
  expect(reviewCutTransitionAt(1.5, plans)).toBeNull();
});

it.each([1, 4, 6, 9])('keeps finite cut transition portions with a freeze at %s', (at) => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: at,
    end: at,
    requestedStart: at,
    requestedEnd: at,
    duration: 2,
    frameTime: at - 0.02,
    frameDuration: 0.04,
  };
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    transition: { type: 'dissolve' as const, before: 0.5, after: 0.5 },
  };
  const [plan] = planReviewCutTransitions(12, [freeze, cut]);
  expect(plan!.before).toBe(0.5);
  expect(plan!.after).toBe(0.5);
  expect(plan!.seam).toBe(at <= 4 ? 6 : 4);
  expect(reviewCutTransitionAt(plan!.seam - 0.25, [plan!])).not.toBeNull();
  expect(reviewCutTransitionAt(plan!.seam + 0.25, [plan!])).not.toBeNull();
});

it.each([
  ['left', true, false],
  ['right', false, true],
  ['both', true, true],
] as const)(
  'uses the adjacent held raster and duration on the %s of a cut',
  (_side, leftHeld, rightHeld) => {
    const freeze = (at: number) => ({
      id: `hold-${at}`,
      kind: 'freeze' as const,
      start: at,
      end: at,
      requestedStart: at,
      requestedEnd: at,
      duration: 0.25,
      frameTime: at - 0.04,
      frameDuration: 0.04,
    });
    const cut = {
      id: 'cut',
      kind: 'cut' as const,
      start: 4,
      end: 6,
      requestedStart: 4,
      requestedEnd: 6,
      transition: { type: 'dissolve' as const, before: 0.5, after: 0.5 },
    };
    const edits = [cut, ...(leftHeld ? [freeze(4)] : []), ...(rightHeld ? [freeze(6)] : [])];
    const [plan] = planReviewCutTransitions(12, edits);
    expect(plan!.left).toEqual(
      leftHeld ? { start: 3.96, end: 4, frameTime: 3.96 } : { start: 0, end: 4 }
    );
    expect(plan!.right).toEqual(
      rightHeld ? { start: 5.96, end: 6, frameTime: 5.96 } : { start: 6, end: 12 }
    );
    expect(plan!.before).toBe(leftHeld ? 0.25 : 0.5);
    expect(plan!.after).toBe(rightHeld ? 0.25 : 0.5);
  }
);

it('keeps both transitions when a freeze is the only retained island between cuts', () => {
  const cut = (id: string, start: number, end: number) => ({
    id,
    kind: 'cut' as const,
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
    transition: { type: 'dissolve' as const, before: 2, after: 2 },
  });
  const plans = planReviewCutTransitions(10, [
    cut('a', 2, 4),
    cut('b', 4, 6),
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 1,
      frameTime: 3.96,
      frameDuration: 0.04,
    },
  ]);
  expect(plans).toHaveLength(2);
  expect(plans[0]!.right).toEqual(plans[1]!.left);
  expect(plans[0]!.right).toEqual({ start: 3.96, end: 4, frameTime: 3.96 });
  expect(plans[0]!.after).toBe(0.5);
  expect(plans[1]!.before).toBe(0.5);
});

it('finds the incoming freeze after internal speed boundaries within the removed span', () => {
  const [plan] = planReviewCutTransitions(10, [
    {
      id: 'cut',
      kind: 'cut',
      start: 4,
      end: 6,
      requestedStart: 4,
      requestedEnd: 6,
      transition: { type: 'dissolve', before: 0.5, after: 0.5 },
    },
    {
      id: 'speed',
      kind: 'speed',
      start: 5,
      end: 7,
      requestedStart: 5,
      requestedEnd: 7,
      rate: 2,
      audio: 'speed',
    },
    {
      id: 'freeze',
      kind: 'freeze',
      start: 6,
      end: 6,
      requestedStart: 6,
      requestedEnd: 6,
      duration: 1,
      frameTime: 5.96,
      frameDuration: 0.04,
    },
  ]);
  expect(plan!.right).toEqual({ start: 5.96, end: 6, frameTime: 5.96 });
});

it('does not expand short freeze portions when two holds reuse the same source frame', () => {
  const cut = (id: string, start: number, end: number) => ({
    id,
    kind: 'cut' as const,
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
    transition: { type: 'dissolve' as const, before: 10, after: 10 },
  });
  const hold = (at: number) => ({
    id: `hold-${at}`,
    kind: 'freeze' as const,
    start: at,
    end: at,
    requestedStart: at,
    requestedEnd: at,
    duration: 0.25,
    frameTime: 3.96,
    frameDuration: 0.04,
  });
  const plans = planReviewCutTransitions(12, [cut('a', 2, 4), hold(4), hold(6), cut('b', 6, 8)]);
  expect(plans[0]!.after).toBe(0.25);
  expect(plans[1]!.before).toBe(0.25);
});

it.each([4, 6])(
  'fits neighboring windows when only the cut at %s adjoins the shared freeze',
  (at) => {
    const cut = (id: string, start: number, end: number) => ({
      id,
      kind: 'cut' as const,
      start,
      end,
      requestedStart: start,
      requestedEnd: end,
      transition: { type: 'dissolve' as const, before: 10, after: 10 },
    });
    const plans = planReviewCutTransitions(10, [
      cut('a', 2, 4),
      cut('b', 6, 8),
      {
        id: 'hold',
        kind: 'freeze',
        start: at,
        end: at,
        requestedStart: at,
        requestedEnd: at,
        duration: 1,
        frameTime: at - 0.04,
        frameDuration: 0.04,
      },
    ]);
    const [left, right] = plans;
    expect(left!.seam + left!.after).toBeLessThanOrEqual(right!.seam - right!.before);
    expect(at === 4 ? left!.after : right!.before).toBeLessThanOrEqual(1);
    const boundary = left!.seam + left!.after;
    const afterBoundary = reviewCutTransitionAt(boundary, plans);
    expect(afterBoundary === null || afterBoundary.plan.id === 'b').toBe(true);
  }
);

it('plans standalone transitions on retained video without splitting the edit clock', () => {
  const speed = createReviewSpeed({ ...input, rate: 2, audio: 'speed' })!;
  const transition = createReviewTransition({
    ...input,
    id: 'join',
    selection: { kind: 'range', start: 1, end: 5 },
    split: 3,
  })!;
  const original = buildReviewTimeMap(6, [speed]);
  expect(buildReviewTimeMap(6, [speed, transition])).toEqual(original);
  expect(reviewVisibleEditBoundaries([speed, transition])).toEqual([2, 4]);
  const plans = planReviewCutTransitions(6, [speed, transition]);
  expect(plans).toMatchObject([{ id: 'join', seam: 2.5, before: 1.5, after: 1.5, sourceSplit: 3 }]);
  expect(reviewCutTransitionAt(0.9999, plans)).toBeNull();
  expect(reviewCutTransitionAt(1, plans)?.incoming).toBe(0);
  expect(reviewCutTransitionAt(4, plans)).toBeNull();
  expect(createReviewTransition({ ...input, edits: [transition] })).toBeNull();
  const cut = createReviewCut(input)!;
  expect(planReviewCutTransitions(6, [cut, transition])).toMatchObject([
    { id: 'join', seam: 2, before: 1, after: 1, left: { end: 2 }, right: { start: 4 } },
  ]);
});

it('places a standalone transition exactly over a cut and owns its result seam', () => {
  const cut = {
    ...createReviewCut(input)!,
    transition: { type: 'fade-black' as const, before: 1, after: 1 },
  };
  const transition = createReviewTransition({
    ...input,
    selection: { kind: 'range', start: 2, end: 4 },
    id: 'join',
    edits: [cut],
  });
  expect(transition).toMatchObject({ start: 2, split: 3, end: 4 });
  const plans = planReviewCutTransitions(6, [cut, transition!]);
  expect(reviewCutTransitionAt(1.5, plans)).toMatchObject({ plan: { id: 'join' }, incoming: 0.25 });
  expect(reviewCutTransitionAt(2.5, plans)).toMatchObject({ plan: { id: 'join' }, incoming: 0.75 });
  expect(buildReviewTimeMap(6, [cut, transition!])).toEqual(buildReviewTimeMap(6, [cut]));
});

it('fits a standalone splice beside an existing standalone transition', () => {
  const cut = createReviewCut(input)!;
  const other = createReviewTransition({
    ...input,
    id: 'before',
    selection: { kind: 'range', start: 1, end: 2 },
  })!;
  const splice = createReviewTransition({
    ...input,
    id: 'splice',
    selection: { kind: 'range', start: 2, end: 4 },
    edits: [cut, other],
  })!;
  const plans = planReviewCutTransitions(6, [other, cut, splice]);
  expect(plans).toMatchObject([
    { id: 'before', seam: 1.5, before: 0.5, after: 0.5 },
    { id: 'splice', seam: 2, before: 0, after: 1 },
  ]);
  expect(reviewCutTransitionAt(1.95, plans)?.plan.id).toBe('before');
  expect(reviewCutTransitionAt(2, plans)?.plan.id).toBe('splice');
});

it('keeps standalone duration and advances its blend while an inserted frame is on screen', () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 3,
    end: 3,
    requestedStart: 3,
    requestedEnd: 3,
    duration: 2,
    frameTime: 2.98,
    frameDuration: 0.04,
  };
  const transition = createReviewTransition({
    ...input,
    selection: { kind: 'range', start: 2, end: 4 },
    id: 'join',
    edits: [freeze],
  })!;
  expect(transition).toBeTruthy();
  const plans = planReviewCutTransitions(6, [freeze, transition]);
  expect(reviewCutTransitionAt(3, plans)).toMatchObject({ incoming: 0.5, heldFrameTime: 2.98 });
  expect(reviewCutTransitionAt(3.5, plans)).toMatchObject({ incoming: 0.75, heldFrameTime: 2.98 });
  expect(reviewCutTransitionAt(4, plans)).toBeNull();
});

it.each([
  [1.25, 1.75, 1.75],
  [3, 4, 3],
])(
  'preserves transition progress and clips source frames to fragment %s–%s',
  (start, end, split) => {
    const transition = createReviewTransition({
      ...input,
      selection: { kind: 'range', start: 1, end: 5 },
      split: 2,
    })!;
    const edits = [transition];
    const fragment = createReviewFragment({
      ...input,
      edits,
      snapToKeyframes: false,
      selection: { kind: 'range', start, end },
    })!;
    const plans = planReviewCutTransitions(6, fragment.edits, {
      edits,
      offset: fragment.result.start,
    });
    expect(plans).toMatchObject([
      { sourceSplit: 2, left: { start, end: split }, right: { start: split, end } },
    ]);
    expect(reviewCutTransitionAt(0, plans)?.incoming).toBe((start - 1) / 4);
  }
);

it('bounds standalone trims by the split and neighboring transitions instead of the speed track', () => {
  const make = (id: string, start: number, end: number) =>
    createReviewTransition({ ...input, id, selection: { kind: 'range', start, end } })!;
  const edit = make('center', 2, 4);
  const speed = createReviewSpeed({ ...input, rate: 2, audio: 'speed' })!;
  const edits = [make('first', 0, 1), edit, make('last', 5, 6), speed];
  expect(reviewEditEdgeLimits({ edit, duration: 6, edits, edge: 'start' })).toEqual({
    min: 1,
    max: 2.99,
    values: undefined,
  });
  expect(reviewEditEdgeLimits({ edit, duration: 6, edits, edge: 'end' })).toEqual({
    min: 3.01,
    max: 5,
    values: undefined,
  });
});

it('keeps a held transition two seconds long and follows a moved hold', () => {
  const freeze = (at: number, duration: number): ReviewEdit => ({
    id: 'freeze',
    kind: 'freeze',
    start: at,
    end: at,
    requestedStart: at,
    requestedEnd: at,
    duration,
    frameTime: 2.98,
    frameDuration: 0.04,
  });
  const transition = createReviewTransition({
    ...input,
    id: 'join',
    selection: { kind: 'range', start: 3, end: 5 },
    split: 4,
    edits: [freeze(3, 3)],
    freezeStart: { freezeId: 'freeze', offset: 0.5 },
  })!;
  for (const at of [3, 2]) {
    const hold = freeze(at, 3);
    const plans = planReviewCutTransitions(6, [hold, transition]);
    expect(reviewCutTransitionAt(at + 0.25, plans)).toBeNull();
    expect(reviewCutTransitionAt(at + 1, plans)).toMatchObject({
      incoming: 0.25,
      heldFrameTime: 2.98,
    });
    expect(reviewCutTransitionAt(at + 2, plans)).toMatchObject({
      incoming: 0.75,
      heldFrameTime: 2.98,
    });
    expect(reviewCutTransitionAt(at + 2.5, plans)).toBeNull();
  }
  const shortened = planReviewCutTransitions(6, [freeze(2, 0.25), transition]);
  expect(shortened).toMatchObject([{ seam: 3.25, before: 1, after: 1, sourceSplit: 3 }]);
});
