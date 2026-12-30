import { buildReviewActionAudioPlan, iterateReviewActionAudioCues } from './action-audio';
import { patchReviewClicks } from './advanced/click-animation';
import { createReviewPrivacy } from './annotation-effects/shape';
import { createReviewAnnotationTextClip } from './annotation-effects/text-animation';
import {
  projectReviewAnnotationEffect,
  sampleReviewAnnotationEffect,
} from './annotation-effects/timing';
import { reviewAnnotationTextWorkFitsSegments } from './annotation-effects/validation';
import { evaluateReviewClicks, scheduleReviewClicks } from './click-animation';
import { applyReviewOperation, CANONICAL_REVIEW_EDIT_FLAGS, replayReviewHistory } from './document';
import {
  anchorReviewInteractionTimelineBounded,
  parseReviewInteractionTimeline,
  reviewInteractionSourceQueries,
} from './interaction-timeline';
import type { ReviewTelemetryMarker } from './telemetry';
import { evaluateQuickEditCameraAtTime } from './advanced/scene';
import { reconcileReviewFocus, projectReviewFocus } from './focus-edits';
import { createQuickEditZoomRegion } from './advanced/zoom';
import { expect, it } from 'vitest';
import { readSpeedRamps } from './speed-ramp-storage';
import { SpeedRamp, movingTimeAt, speedRamp } from './speed-ramp';
import { buildReviewTimeMap, createReviewDisplayMap, createReviewTimeMap } from './timeline';
import type { ReviewEdit } from './types';
import {
  anchorReviewVisual,
  anchorReviewVisualBounded,
  anchorReviewVisualDisplay,
  displayReviewVisualAnchor,
  isCanonicalReviewVisualAnchor,
  MAX_COMPOSED_VISUAL_ANCHOR_RATE,
  MIN_COMPOSED_VISUAL_ANCHOR_RATE,
  moveReviewVisualDisplayRange,
  parseReviewVisualAnchor,
  projectReviewVisualAnchor,
  resolveReviewVisualAnchorTime,
  resultAtVisualPhase,
  splitReviewVisualAnchor,
  type ReviewVisualPlacement,
} from './visual-anchor';

const speed: ReviewEdit = {
  id: 'speed',
  kind: 'speed',
  start: 0,
  end: 4,
  requestedStart: 0,
  requestedEnd: 4,
  rate: 2,
  audio: 'speed',
};
const freeze: ReviewEdit = {
  id: 'freeze',
  kind: 'freeze',
  start: 4,
  end: 4,
  requestedStart: 4,
  requestedEnd: 4,
  duration: 2,
  frameTime: 3.9,
  frameDuration: 0.1,
};
const cut: ReviewEdit = {
  id: 'cut',
  kind: 'cut',
  start: 3,
  end: 5,
  requestedStart: 3,
  requestedEnd: 5,
};

it('keeps the original Speed phase and Freeze offset when a CUT removes both', () => {
  const edits = [speed, freeze];
  const original = buildReviewTimeMap(8, edits);
  const placement = anchorReviewVisualDisplay(
    { start: 2, end: 7 },
    createReviewDisplayMap(8, edits)
  );
  expect(placement).toEqual(anchorReviewVisual({ start: 1, end: 5 }, original));
  const anchor = placement.visualAnchor!;
  expect(parseReviewVisualAnchor(anchor, 4)).toEqual(anchor);
  const edited = buildReviewTimeMap(8, [...edits, cut]);
  const visible = projectReviewVisualAnchor(anchor, edited);
  expect(visible).toEqual([
    { start: 1, end: 1.5, sourceStart: 2, sourceEnd: 3, offset: 0, rate: 1 },
  ]);
  expect(projectReviewVisualAnchor(anchor, edited)).toBe(visible);
  expect(projectReviewVisualAnchor(anchor, original).map((slice) => slice.offset)).toEqual([
    0, 1, 3,
  ]);
  const display = createReviewDisplayMap(8, edits);
  expect(displayReviewVisualAnchor(placement, display, 2)).toBe(5);
  const hidden = createReviewDisplayMap(8, [...edits, cut]);
  expect(displayReviewVisualAnchor(placement, hidden, 2)).toBe(5);
  expect(hidden.duration).toBe(display.duration);
  expect(hidden.displayToResult(5)).toBe(1.5);
  expect(displayReviewVisualAnchor(placement, createReviewDisplayMap(8, [speed]), 2)).toBe(4);
  expect(displayReviewVisualAnchor(placement, display, 4)).toBe(7);
  expect(displayReviewVisualAnchor({ start: 1, end: 5 }, display, 4)).toBe(7);
});

it('keeps a plate wholly inside a suppressed Freeze visible in display time', () => {
  const uncut = buildReviewTimeMap(8, [speed, freeze]);
  const motion = anchorReviewVisual<ReviewVisualPlacement>({ start: 2.25, end: 3.25 }, uncut);
  const edits = [speed, freeze, cut];
  const hidden = createReviewDisplayMap(8, edits);
  expect(displayReviewVisualAnchor(motion, hidden)).toBe(4.25);
  expect(displayReviewVisualAnchor(motion, hidden, 1)).toBe(5.25);
  expect(projectReviewVisualAnchor(motion.visualAnchor!, buildReviewTimeMap(8, edits))).toEqual([]);
});

it('refuses malformed saved spans and keeps legacy omission', () => {
  const span = { start: 1, end: 2, offset: 0, rate: 1 };
  expect(parseReviewVisualAnchor(undefined, 3)).toBeUndefined();
  for (const invalid of [
    false,
    [],
    [false],
    [{ ...span, start: NaN }],
    [{ ...span, end: 1 }],
    [{ ...span, offset: -1 }],
    [{ ...span, rate: 0 }],
    [{ ...span, rate: 101 }],
    [{ ...span, freezeId: 'missing-position' }],
    [{ ...span, freezeId: 'bad-rate', sourceTime: 2, rate: 2 }],
    [{ ...span, offset: 2.5 }],
    [span, { ...span, offset: 0.5 }],
  ]) {
    expect(parseReviewVisualAnchor(invalid, 3)).toBeNull();
  }
});

it('keeps a placement with no map coverage available for authored editing', () => {
  const item = { start: 10, end: 12 };
  expect(anchorReviewVisual(item, buildReviewTimeMap(8, []))).toBe(item);
});

it.each([false, true])('keeps the source focus entrance phase with Freeze=%s', (held) => {
  const entranceCut = { ...cut, start: 1.25, end: 1.5 };
  const focus = {
    ...createQuickEditZoomRegion({ id: 'focus', at: 1, duration: 5 }),
    sourceAnchor: { start: 1, end: 6 },
    enter: { type: 'linear' as const, duration: 1 },
  };
  const before = held ? [freeze] : [];
  const edits = [...before, entranceCut];
  const authored = reconcileReviewFocus({
    regions: [focus],
    duration: 8,
    before,
    after: edits,
    edit: entranceCut,
    preserveUnderCuts: true,
    preserveVisualAnchors: true,
  });
  const slices = projectReviewFocus(authored, buildReviewTimeMap(8, edits));
  expect(slices[1]?.start).toBe(1.25);
  expect(slices[1]?.phaseClock).toMatchObject({ offset: 0.5, enter: focus.enter });
  const original = projectReviewFocus([focus], buildReviewTimeMap(8, before));
  expect(evaluateQuickEditCameraAtTime(slices, 1.125).scale).toBeCloseTo(
    evaluateQuickEditCameraAtTime(original, 1.125).scale,
    9
  );
  expect(evaluateQuickEditCameraAtTime(slices, 1.25).scale).toBeCloseTo(
    evaluateQuickEditCameraAtTime(original, 1.5).scale,
    9
  );
});

it('keeps linked focus at full strength through internal slices on both sides of a connection', () => {
  const before = buildReviewTimeMap(8, []);
  const source = {
    ...createQuickEditZoomRegion({ id: 'from', at: 1, duration: 3 }),
    enter: { type: 'linear' as const, duration: 1 },
    exit: { type: 'linear' as const, duration: 1 },
    linkTo: 'to',
  };
  const target = {
    ...createQuickEditZoomRegion({ id: 'to', at: 6, duration: 2 }),
    enter: { type: 'linear' as const, duration: 1 },
  };
  const edits = [
    { ...cut, start: 3.5, end: 3.75 },
    { ...cut, id: 'second-cut', start: 6.1, end: 6.3 },
  ];
  const slices = projectReviewFocus(
    [anchorReviewVisual(source, before), anchorReviewVisual(target, before)],
    buildReviewTimeMap(8, edits)
  );
  expect(slices.slice(0, 2).map((slice) => slice.phaseClock?.exit.type)).toEqual(['none', 'none']);
  expect(slices.slice(2).map((slice) => slice.phaseClock?.enter.type)).toEqual(['none', 'none']);
  expect(evaluateQuickEditCameraAtTime(slices, 3.25).scale).toBeCloseTo(source.transform.scale, 9);
  expect(evaluateQuickEditCameraAtTime(slices, 6.1).scale).toBeCloseTo(target.transform.scale, 9);
});

it('checks canonical span order per namespace, bounds anchor generation, and reuses cached lookup', () => {
  expect(
    isCanonicalReviewVisualAnchor([
      { start: 0, end: 2, offset: 0, rate: 1 },
      { start: 2, end: 4, offset: 2, rate: 1 },
    ])
  ).toBe(true);
  expect(
    isCanonicalReviewVisualAnchor([
      { start: 4, end: 6, offset: 0, rate: 1 },
      { start: 0, end: 2, offset: 2, rate: 1 },
    ])
  ).toBe(false);
  expect(
    isCanonicalReviewVisualAnchor([
      { start: 0, end: 2, offset: 0, rate: 1 },
      { start: 0, end: 2, offset: 2, rate: 1 },
    ])
  ).toBe(false);
  expect(
    isCanonicalReviewVisualAnchor([
      { start: 0, end: 1, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 2 },
      { start: 0, end: 1, offset: 1, rate: 1, freezeId: 'f2', sourceTime: 2 },
      { start: 1, end: 2, offset: 2, rate: 1, freezeId: 'f1', sourceTime: 2 },
    ])
  ).toBe(true);
  expect(
    isCanonicalReviewVisualAnchor([
      { start: 1, end: 2, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 2 },
      { start: 0, end: 1, offset: 1, rate: 1, freezeId: 'f1', sourceTime: 2 },
    ])
  ).toBe(false);
  expect(
    isCanonicalReviewVisualAnchor([
      { start: 0, end: 1.5, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 2 },
      { start: 1, end: 2, offset: 1.5, rate: 1, freezeId: 'f1', sourceTime: 2 },
    ])
  ).toBe(false);

  const edits = [speed, freeze];
  const segments = buildReviewTimeMap(8, edits);
  const full = anchorReviewVisual<ReviewVisualPlacement>({ start: 1, end: 5 }, segments);
  expect(full.visualAnchor).toHaveLength(3);
  expect(isCanonicalReviewVisualAnchor(full.visualAnchor!)).toBe(true);
  expect(anchorReviewVisualBounded({ start: 1, end: 5 }, segments, 2)).toBeNull();
  expect(anchorReviewVisualBounded({ start: 1, end: 5 }, segments, 3)).toEqual({
    item: full,
    spanCount: 3,
  });

  // Indexed lookup matches projected slices across speed/freeze/cut/end boundaries without scanning all segments.
  const rawCutSegments = buildReviewTimeMap(8, [
    speed,
    freeze,
    cut,
    { id: 'leading-cut', kind: 'cut', start: 0, end: 0.5, requestedStart: 0, requestedEnd: 0.5 },
    { id: 'trailing-cut', kind: 'cut', start: 7.5, end: 8, requestedStart: 7.5, requestedEnd: 8 },
  ]);
  const projected = projectReviewVisualAnchor(full.visualAnchor!, rawCutSegments);
  const endResult = rawCutSegments.at(-1)!.resultEnd;
  for (const t of [-0.1, 0, 0.5, 0.75, 1, 1.25, 1.5, 2.5, 4, endResult - 1e-6, endResult, 9]) {
    const slice = projected.find((part) => t >= part.start && t < part.end);
    const expected = slice ? slice.offset + (t - slice.start) * slice.rate : null;
    expect(resolveReviewVisualAnchorTime(full.visualAnchor!, rawCutSegments, t)).toBe(expected);
  }
  expect(resolveReviewVisualAnchorTime(full.visualAnchor!, rawCutSegments, Number.NaN)).toBeNull();
  expect(resolveReviewVisualAnchorTime(full.visualAnchor!, rawCutSegments, Infinity)).toBeNull();

  // Bounded indexed reads on many normal segments without materializing per-clip projections.
  const manyEdits: ReviewEdit[] = [];
  for (let i = 0; i < 600; i += 1) {
    const base = i * 4;
    manyEdits.push({
      id: `cut-${i}`,
      kind: 'cut',
      start: base + 1,
      end: base + 1.5,
      requestedStart: base + 1,
      requestedEnd: base + 1.5,
    });
    manyEdits.push({
      id: `speed-${i}`,
      kind: 'speed',
      start: base + 2,
      end: base + 3,
      requestedStart: base + 2,
      requestedEnd: base + 3,
      rate: 2,
      audio: 'speed',
    });
  }
  manyEdits.push({
    id: 'end-cut',
    kind: 'cut',
    start: 2399.5,
    end: 2400,
    requestedStart: 2399.5,
    requestedEnd: 2400,
  });
  const rawManySegments = buildReviewTimeMap(2400, manyEdits);
  expect(rawManySegments.length).toBeGreaterThan(2000);
  const maxReadsPerLookup = Math.ceil(Math.log2(rawManySegments.length + 1)) + 1;
  let segmentReads = 0;
  const manySegments = new Proxy(rawManySegments, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/u.test(prop)) segmentReads += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
  const manySpanAnchor = Array.from({ length: 64 }, (_, i) => ({
    start: i * 35,
    end: i * 35 + 20,
    offset: i * 20,
    rate: 1,
  }));
  let anchorReads = 0;
  const countedAnchor = new Proxy(manySpanAnchor, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/u.test(prop)) anchorReads += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
  const manyEnd = rawManySegments.at(-1)!.resultEnd;
  const sampleTimes = [0, 1, 1.5, 2, 100, 500, 1200, manyEnd - 0.01, manyEnd, manyEnd + 1];
  const expectedManySlices = projectReviewVisualAnchor(manySpanAnchor, rawManySegments);
  for (let i = 0; i < sampleTimes.length; i += 1) {
    const t = sampleTimes[i]!;
    const readsBefore = segmentReads;
    const anchorReadsBefore = anchorReads;
    const resolved = resolveReviewVisualAnchorTime(countedAnchor, manySegments, t);
    const slice = expectedManySlices.find((part) => t >= part.start && t < part.end);
    const expected = slice ? slice.offset + (t - slice.start) * slice.rate : null;
    expect(resolved).toBe(expected);
    expect(segmentReads - readsBefore).toBeLessThanOrEqual(maxReadsPerLookup);
    if (i > 0) {
      expect(anchorReads - anchorReadsBefore).toBeLessThanOrEqual(
        Math.ceil(Math.log2(manySpanAnchor.length + 1)) + 1
      );
    }
  }

  // Non-text out-of-order/overlapping anchors retain legacy slice projection semantics.
  const repeated = [
    { start: 1, end: 3, offset: 0, rate: 1 },
    { start: 1, end: 3, offset: 2, rate: 1 },
  ];
  const flatSegments = buildReviewTimeMap(8, []);
  expect(projectReviewVisualAnchor(repeated, flatSegments)).toHaveLength(2);
  expect(resolveReviewVisualAnchorTime(repeated, flatSegments, 2)).toBe(1);
});

it('preserves authored phase duration when moving across Speed, Cut, Freeze, and end bounds', () => {
  const speed2x: ReviewEdit = {
    id: 'speed-2x',
    kind: 'speed',
    start: 0.15,
    end: 6,
    requestedStart: 0.15,
    requestedEnd: 6,
    rate: 2,
    audio: 'speed',
  };
  const distantCut: ReviewEdit = {
    id: 'cut-tail',
    kind: 'cut',
    start: 10.7,
    end: 11.2,
    requestedStart: 10.7,
    requestedEnd: 11.2,
  };
  const display = createReviewDisplayMap(12, [speed2x, distantCut]);

  // Moving from 2x Speed into 1x Keep near the end clamps to display end without shortening 3s duration.
  const nearEnd = moveReviewVisualDisplayRange(display, 3, 9.5, 'start')!;
  expect(nearEnd.start).toBeCloseTo(9, 6);
  expect(nearEnd.end).toBeCloseTo(12, 6);
  const anchoredEnd = anchorReviewVisualDisplay(nearEnd, display);
  expect(anchoredEnd.end - anchoredEnd.start).toBeCloseTo(3, 6);
  expect(displayReviewVisualAnchor(anchoredEnd, display, 0)).toBeCloseTo(nearEnd.start, 6);
  expect(displayReviewVisualAnchor(anchoredEnd, display, 3)).toBeCloseTo(nearEnd.end, 6);

  // Moving from 1x into 2x with an end-edge snap derives the start edge through the phase axis.
  const endSnapped = moveReviewVisualDisplayRange(display, 2, 6, 'end')!;
  expect(endSnapped.start).toBeCloseTo(2, 6);
  expect(endSnapped.end).toBeCloseTo(6, 6);
  const anchoredSnap = anchorReviewVisualDisplay(endSnapped, display);
  expect(anchoredSnap.end - anchoredSnap.start).toBeCloseTo(2, 6);

  // Moving across a slow 0.5x Speed segment shrinks display width while preserving authored duration.
  const slowDisplay = createReviewDisplayMap(8, [
    {
      id: 'slow',
      kind: 'speed',
      start: 0,
      end: 4,
      requestedStart: 0,
      requestedEnd: 4,
      rate: 0.5,
      audio: 'mute',
    },
  ]);
  const intoSlow = moveReviewVisualDisplayRange(slowDisplay, 3, 1, 'start')!;
  expect(intoSlow.start).toBeCloseTo(1, 6);
  expect(intoSlow.end).toBeCloseTo(2.5, 6);
  const anchoredSlow = anchorReviewVisualDisplay(intoSlow, slowDisplay);
  expect(anchoredSlow.end - anchoredSlow.start).toBeCloseTo(3, 6);

  // Crossing Freeze + Cut preserves authored duration and display round-trip.
  const freezeDisplay = createReviewDisplayMap(8, [speed, freeze, cut]);
  const acrossFreeze = moveReviewVisualDisplayRange(freezeDisplay, 3, 2, 'start')!;
  const anchoredFreeze = anchorReviewVisualDisplay(acrossFreeze, freezeDisplay);
  expect(anchoredFreeze.end - anchoredFreeze.start).toBeCloseTo(3, 6);
  expect(displayReviewVisualAnchor(anchoredFreeze, freezeDisplay, 0)).toBeCloseTo(
    acrossFreeze.start,
    6
  );
  expect(displayReviewVisualAnchor(anchoredFreeze, freezeDisplay, 3)).toBeCloseTo(
    acrossFreeze.end,
    6
  );

  // Returns null when total authored phase cannot fit the title anywhere (e.g. full 8x Speed).
  const fullFast = createReviewDisplayMap(12, [
    {
      id: 'all',
      kind: 'speed',
      start: 0,
      end: 12,
      requestedStart: 0,
      requestedEnd: 12,
      rate: 8,
      audio: 'mute',
    },
  ]);
  expect(moveReviewVisualDisplayRange(fullFast, 3, 6, 'start')).toBeNull();
  expect(moveReviewVisualDisplayRange(fullFast, 3, 6, 'end')).toBeNull();
  expect(moveReviewVisualDisplayRange({ parts: [] }, 3, 0, 'start')).toBeNull();
});

it('supports composed rate bounds and pre-normalization freeze refusal without relaxing Gallery defaults', () => {
  expect(MIN_COMPOSED_VISUAL_ANCHOR_RATE).toBe(0.0625 / 16);
  expect(MAX_COMPOSED_VISUAL_ANCHOR_RATE).toBe(16 / 0.0625);
  // Default Gallery bounds stay [0.01, 100].
  expect(parseReviewVisualAnchor([{ start: 0, end: 1, offset: 0, rate: 101 }], 1)).toBeNull();
  expect(parseReviewVisualAnchor([{ start: 0, end: 1, offset: 0, rate: 0.005 }], 300)).toBeNull();
  expect(
    parseReviewVisualAnchor(
      [{ start: 0, end: 0.6, offset: 0.2, rate: 1, freezeId: 'f1', sourceTime: 2.0 }],
      0.8
    )
  ).not.toBeNull();
  // Composed bounds admit [1/256, 256] and refuse beyond.
  const composed = {
    minRate: MIN_COMPOSED_VISUAL_ANCHOR_RATE,
    maxRate: MAX_COMPOSED_VISUAL_ANCHOR_RATE,
    allowFreezeRefs: false,
  };
  expect(
    parseReviewVisualAnchor([{ start: 0, end: 1, offset: 0, rate: 256 }], 1, composed)
  ).not.toBeNull();
  expect(
    parseReviewVisualAnchor([{ start: 0, end: 1, offset: 0, rate: 0.0625 / 16 }], 300, composed)
  ).not.toBeNull();
  expect(
    parseReviewVisualAnchor([{ start: 0, end: 1, offset: 0, rate: 256.01 }], 1, composed)
  ).toBeNull();
  expect(
    parseReviewVisualAnchor([{ start: 0, end: 1, offset: 0, rate: 0.003 }], 500, composed)
  ).toBeNull();
  // allowFreezeRefs: false rejects raw standalone sourceTime as well as freezeId before normalization.
  expect(
    parseReviewVisualAnchor(
      [{ start: 0, end: 1, offset: 0, rate: 1, sourceTime: 2.0 }],
      1,
      composed
    )
  ).toBeNull();
  expect(
    parseReviewVisualAnchor(
      [{ start: 0, end: 1, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 2.0 }],
      1,
      composed
    )
  ).toBeNull();
});

it('uses binary-search indexing for non-monotonic segment projection and bounded anchoring', () => {
  const rawAnchor = Array.from({ length: 128 }, (_, i) => ({
    start: i * 2,
    end: i * 2 + 1,
    offset: i,
    rate: 1,
  }));
  let spanReads = 0;
  const countedAnchor = new Proxy(rawAnchor, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/u.test(prop)) spanReads += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
  const nonMonotonicSegments = Array.from({ length: 10 }, (_, i) => ({
    sourceStart: i % 2 === 0 ? 240 : 236,
    sourceEnd: i % 2 === 0 ? 241 : 237,
    resultStart: i,
    resultEnd: i + 1,
    kind: 'keep' as const,
    rate: 1,
  }));
  const slices = projectReviewVisualAnchor(countedAnchor, nonMonotonicSegments);
  expect(slices).toHaveLength(10);
  // First call indexes the 128 spans once; each of the 10 non-monotonic jumps does O(log2(128)) reads,
  // far below the old O(10 * 128) = 1280 linear scan.
  expect(spanReads).toBeLessThan(300);

  const manySegments = Array.from({ length: 200 }, (_, i) => ({
    sourceStart: i,
    sourceEnd: i + 1,
    resultStart: i,
    resultEnd: i + 1,
    kind: 'keep' as const,
    rate: 1,
  }));
  let segReads = 0;
  const countedSegments = new Proxy(manySegments, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/u.test(prop)) segReads += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
  const anchored = anchorReviewVisualBounded({ start: 150.2, end: 151.5 }, countedSegments, 10);
  expect(anchored?.spanCount).toBe(2);
  expect(segReads).toBeLessThan(20);
});

it('retains the captured mask phase through a curve change, a split and removal of the ramp', () => {
  const shape = {
    sourceStart: 2,
    sourceEnd: 10,
    inSeconds: 0.4,
    outSeconds: 0.8,
    curve: 'smooth',
  } as const;
  const goal = { mode: 'speed', rate: 4 } as const;
  const original = SpeedRamp.create(shape, goal);
  const replacement = SpeedRamp.create({ ...shape, curve: 'linear' }, goal);
  // Only the first second of source footage belongs to the 0.4 s mask.
  const captured = structuredClone(original.window(2, 3));
  const edit = {
    kind: 'speed',
    rate: 4,
    audio: 'speed',
    id: 'curve',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
    [speedRamp]: replacement,
  } as const;
  const changed = createReviewTimeMap(12, [edit]);
  const unchanged = createReviewTimeMap(12, [{ ...edit, [speedRamp]: original }]);
  expect(unchanged.timelineToSource(2.2)).toBeCloseTo(2.3125, 12);
  expect(changed.timelineToSource(2.2)).toBeCloseTo(2.35, 12);
  const split = createReviewTimeMap(12, [
    { ...edit, end: 2.25, requestedEnd: 2.25 },
    { ...edit, id: 'right', start: 2.25, requestedStart: 2.25 },
  ]);
  const anchor = anchorReviewVisual<ReviewVisualPlacement>(
    { start: 2, end: 2.4 },
    unchanged.getSegments()
  ).visualAnchor!;
  const restored = parseReviewVisualAnchor(structuredClone(anchor), 0.4, {
    format: readSpeedRamps,
  })!;
  expect(restored).toEqual(anchor);
  const display = createReviewDisplayMap(12, [{ ...edit, [speedRamp]: original }]);
  const lane = anchorReviewVisualDisplay({ start: 2, end: 3 }, display);
  expect(displayReviewVisualAnchor(lane, display, 0.2)).toBeCloseTo(2.3125, 12);
  expect(moveReviewVisualDisplayRange(display, 0.2, 2)?.end).toBeCloseTo(2.3125, 12);
  expect(moveReviewVisualDisplayRange(display, 0.2, 2.3125, 'end')?.start).toBeCloseTo(2, 12);
  const partition = splitReviewVisualAnchor(restored, unchanged.getSegments(), 2.2);
  expect(partition.elapsed).toBeCloseTo(0.2, 12);
  expect(partition.left[0]!.ramp!.windowEnd).toBe(partition.right[0]!.ramp!.windowStart);
  expect(parseReviewVisualAnchor(partition.right, 0.2, { format: readSpeedRamps })).toEqual(
    partition.right
  );
  for (const map of [unchanged, changed, split, createReviewTimeMap(12, [])]) {
    const result = map.sourceToTimeline(2.3125)!;
    const source = map.timelineToSource(result)!;
    expect(resolveReviewVisualAnchorTime(restored, map.getSegments(), result)).toBeCloseTo(0.2, 12);
    expect(movingTimeAt(captured, source)).toBeCloseTo(0.2, 12);
    expect(movingTimeAt(captured, 3)).toBeCloseTo(0.4, 12);
  }
});

it('measures a retained phase on the original curve and refuses overlap or freeze substitution', () => {
  const ramp = {
    version: 1,
    mode: 'speed',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 2.45,
    inSeconds: 0.4,
    outSeconds: 0.8,
    curve: 'smooth',
    windowStart: 0,
    windowEnd: 0.4,
  };
  const entry = { start: 2, end: 3, offset: 0.1, rate: 4, ramp };
  const hold = { start: 0, end: 1, offset: 0.5, rate: 1, freezeId: 'f', sourceTime: 3 };
  const read = (spans: unknown, length = 1.5) =>
    parseReviewVisualAnchor(spans, length, { format: readSpeedRamps });
  expect(read([entry, hold])).toEqual([entry, hold]);
  expect(parseReviewVisualAnchor([entry], 1)).toBeNull();
  expect(read([entry], 0.49)).toBeNull();
  expect(read([entry, { ...hold, offset: 0.45 }])).toBeNull();
  expect(read([{ ...entry, freezeId: 'f', sourceTime: 2, rate: 1 }])).toBeNull();
  expect(read([{ ...entry, sourceTime: 2 }])).toBeNull();
  expect(read([{ ...entry, ramp: { ...ramp, windowEnd: 0.25 } }])).toBeNull();
  const segments = buildReviewTimeMap(12, [{ ...cut, start: 2.25, end: 2.3 }]);
  const anchor = read([entry])!;
  expect(projectReviewVisualAnchor(anchor, segments)).toHaveLength(2);
  expect(resolveReviewVisualAnchorTime(anchor, segments, 2.3125 - 0.05)).toBeCloseTo(0.3, 12);
});

function rampEdit() {
  const shape = {
    sourceStart: 2,
    sourceEnd: 10,
    curve: 'smooth',
    inSeconds: 0.4,
    outSeconds: 0.8,
  } as const;
  const motion = SpeedRamp.create(shape, { mode: 'speed', rate: 4 });
  return {
    id: 'curve',
    kind: 'speed',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
    rate: 4,
    audio: 'speed',
    ramp: motion.store(),
  } as const;
}

it('projects pointer movement, click sound and interaction queries through the same captured clock', () => {
  const segments = buildReviewTimeMap(12, [rampEdit()]);
  const marker = {
    ref: { kind: 'action', id: 'tap' },
    eventType: 'CLICK',
    start: 2.3125,
    end: 2.3125,
    focusPoint: { x: 0.5, y: 0.5 },
  } as const;
  const style = patchReviewClicks([], ['tap'], { effect: 'ripple' });
  expect(scheduleReviewClicks([marker], style, segments)[0]?.anchor).toBeCloseTo(2.2, 12);
  const plan = buildReviewActionAudioPlan({
    segments,
    markers: [marker],
    applied: true,
    settings: [
      { ref: marker.ref, presetId: 'mouse-classic-v1', enabled: true, volume: 0.35, offset: 0 },
    ],
  });
  const sounds = [...iterateReviewActionAudioCues(plan, { start: 0, end: 5 })].flat();
  expect(sounds[0]?.start).toBeCloseTo(2.2, 12);
  const drag: ReviewTelemetryMarker = {
    ...marker,
    start: 2,
    end: 3,
    gesture: {
      id: 'tap',
      type: 'selection',
      button: 0,
      downTime: 2,
      upTime: 3,
      completion: 'released',
      path: [
        { time: 2, x: 0, y: 0 },
        { time: 3, x: 1, y: 1 },
      ],
    },
  };
  const cues = scheduleReviewClicks([drag], style, segments);
  expect(evaluateReviewClicks(cues, 2.2)[0]?.point.x).toBeCloseTo(0.3125, 12);
  const timeline = anchorReviewInteractionTimelineBounded(
    {
      presses: [],
      overrides: [
        {
          ref: marker.ref,
          start: 2,
          end: 2.4,
          sourceRange: { start: 10, end: 11 },
          timeDomain: 'result',
          enabled: true,
        },
      ],
    },
    segments,
    12
  )!;
  expect(parseReviewInteractionTimeline(timeline, { allowVisualAnchors: true })).toBeNull();
  expect(
    parseReviewInteractionTimeline(timeline, { allowVisualAnchors: true, format: readSpeedRamps })
  ).toEqual(timeline);
  const query = reviewInteractionSourceQueries(timeline, { start: 2.3125, end: 2.3125 });
  expect(query[0]?.range.start).toBeCloseTo(10.5, 12);
});

it('retains the mask phase after removing a ramp and bounds overlapping titles by their visible time', () => {
  const source = { duration: 12, width: 640, height: 360, mimeType: 'video/mp4', size: 1000 };
  const edit = rampEdit();
  const baseline = replayReviewHistory([], 0, source);
  baseline.edits = [edit];
  baseline.advancedContent.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [createReviewPrivacy(2, 2.4, 0, 'cover')],
  };
  const removed = applyReviewOperation(
    baseline,
    {
      id: 'remove',
      at: 1,
      target: 'edit',
      before: edit,
      after: null,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    source
  );
  const clip = removed.advancedContent.annotationEffects!.shapeClips![0]!;
  const projection = projectReviewAnnotationEffect(clip, buildReviewTimeMap(12, []));
  const sample = sampleReviewAnnotationEffect(projection, 1, 2.3125);
  expect(sample?.time).toBeCloseTo(0.2, 12);
  expect(sample?.playbackRate).toBeCloseTo(0.4, 12);
  expect(resultAtVisualPhase(projection.slices[0]!, 0.2)).toBeCloseTo(2.3125, 12);
  const titles = Array.from({ length: 128 }, (_, order) => ({
    ...createReviewAnnotationTextClip(String(order), 'A', 2, 2.3125, order),
    visualAnchor: [{ start: 2, end: 2.3125, rate: 1, offset: 0 }],
  }));
  const fits = (start: number) =>
    reviewAnnotationTextWorkFitsSegments(
      [...titles, createReviewAnnotationTextClip('last', 'A', start, 2.25, 128)],
      buildReviewTimeMap(12, [edit])
    );
  expect(fits(2.15)).toBe(false);
  expect(fits(2.21)).toBe(true);
});
