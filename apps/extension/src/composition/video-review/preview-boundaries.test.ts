import { expect, it } from 'vitest';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import type { ReviewCutTransitionPlan } from '../../features/video/review/cuts';
import {
  buildReviewPreviewBoundaries,
  nearestReviewCut,
  nextReviewCutDeadline,
  nextReviewPlaybackDeadline,
  reviewPlaybackFirstUse,
  reviewTransitionFrameSpan,
  reviewSpeedFrameTimes,
  reviewPlaybackSpans,
} from './preview-boundaries';

const edits = [
  { kind: 'cut', id: 'skip', start: 6, end: 10, requestedStart: 6, requestedEnd: 10 },
] as const;
const segments = buildReviewTimeMap(20, edits);

it('declares the authored interval start only for its first off-grid output sample', () => {
  const fps = 39.52;
  const time = 1220 / fps;
  const segment = { ...segments.at(-1)!, resultStart: 1219 / fps + 0.005, resultEnd: 32 };
  expect(reviewPlaybackFirstUse(segment, time, fps)).toBe(segment.resultStart);
  expect(reviewPlaybackFirstUse(segment, time + 1 / fps, fps)).toBeUndefined();
  expect(reviewPlaybackFirstUse({ ...segment, resultStart: time }, time, fps)).toBeUndefined();
  expect(reviewPlaybackFirstUse(segment, segment.resultStart, fps)).toBeUndefined();
  expect(reviewPlaybackFirstUse(undefined, time, fps)).toBeUndefined();
});

it('keeps rate changes and a hold on the current source frame on one grid and separates cuts', () => {
  const map = buildReviewTimeMap(20, [
    {
      kind: 'speed',
      id: 'fast',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
      rate: 2,
      audio: 'speed',
    },
    ...edits,
    {
      kind: 'freeze',
      id: 'hold',
      start: 15,
      end: 15,
      requestedStart: 15,
      requestedEnd: 15,
      duration: 1,
      frameTime: 15,
      frameDuration: 1 / 30,
    },
  ]);
  const spans = reviewPlaybackSpans(map);
  const ordered = map.map((segment) => spans.get(segment));
  expect(map.map((segment) => segment.kind)).toEqual([
    'keep',
    'speed',
    'keep',
    'cut',
    'keep',
    'freeze',
    'keep',
  ]);
  expect(ordered[0]).toBe(ordered[1]);
  expect(ordered[1]).toBe(ordered[2]);
  expect(ordered[0]).toEqual({ resultStart: 0, resultEnd: 5 });
  expect(new Set(ordered.slice(2)).size).toBe(3);
  expect(ordered[4]).toBe(ordered[5]);
  expect(ordered[5]).toBe(ordered[6]);
  const remoteFrame = map.map((segment) =>
    segment.kind === 'freeze' ? { ...segment, frameTime: 12 } : segment
  );
  const isolated = reviewPlaybackSpans(remoteFrame);
  expect(isolated.get(remoteFrame[4]!)).not.toBe(isolated.get(remoteFrame[5]!));
  expect(isolated.get(remoteFrame[5]!)).not.toBe(isolated.get(remoteFrame[6]!));
});

it('prepares one independent source position across a removed span', () => {
  expect(buildReviewPreviewBoundaries(segments, [], [])).toEqual([
    { kind: 'cut', time: 6, incoming: { time: 10, segmentId: 'video:2' } },
  ]);
});

it.each([8, 16] as const)(
  'prepares a decoder at the %sx exit on the unchanged result grid',
  (rate) => {
    const start = 6 - 8 / rate;
    const end = start + 8;
    const map = buildReviewTimeMap(20, [
      {
        kind: 'speed',
        id: 'rush',
        start,
        end,
        requestedStart: start,
        requestedEnd: end,
        rate,
        audio: 'speed',
      },
    ]);
    const boundaries = buildReviewPreviewBoundaries(map, [], []);
    expect(boundaries).toEqual([
      { kind: 'speed-exit', time: 6, incoming: { time: end, segmentId: 'video:2' } },
    ]);
    expect(nearestReviewCut(boundaries, 5.75, 0.9)).toBeUndefined();
    const spans = reviewPlaybackSpans(map);
    expect(spans.get(map[1]!)).toBe(spans.get(map[2]!));
  }
);

it('keeps 4x playback on the ordinary decoder', () => {
  const map = buildReviewTimeMap(20, [
    {
      kind: 'speed',
      id: 'fast',
      start: 4,
      end: 12,
      requestedStart: 4,
      requestedEnd: 12,
      rate: 4,
      audio: 'speed',
    },
  ]);
  expect(buildReviewPreviewBoundaries(map, [], [])).toEqual([]);
});

it('selects only the bounded deadlines inside a fast span offset from the regular frame grid', () => {
  const map = buildReviewTimeMap(20, [
    {
      kind: 'speed',
      id: 'rush',
      start: 5.51,
      end: 13.51,
      requestedStart: 5.51,
      requestedEnd: 13.51,
      rate: 16,
      audio: 'speed',
    },
  ]);
  expect(reviewSpeedFrameTimes(map[1]!, 30, 15)).toEqual(
    Array.from({ length: 15 }, (_, index) => (166 + index) / 30)
  );
  expect(reviewSpeedFrameTimes(map[1]!, 30, 14)).toEqual([]);
});

it.each(['dissolve', 'fade-black'] as const)(
  'retains the start, source jump and end of %s',
  (type) => {
    const plan: ReviewCutTransitionPlan = {
      id: 'skip',
      type,
      seam: 6,
      before: 0.5,
      after: 0.25,
      left: { start: 0, end: 6 },
      right: { start: 10, end: 20 },
    };
    expect(buildReviewPreviewBoundaries(segments, [plan], [])).toEqual([
      { kind: type, time: 5.5 },
      { kind: type, time: 6, incoming: { time: 10, segmentId: 'video:2' } },
      { kind: type, time: 6.25 },
    ]);
  }
);

it('prepares effect entry, exit start and the first ordinary frame after the effect', () => {
  const transform = { scale: 2, centerX: 0.5, centerY: 0.5 };
  expect(
    buildReviewPreviewBoundaries(
      segments,
      [],
      [
        {
          id: 'focus',
          start: 2,
          end: 4,
          transform,
          enter: { type: 'ease-in-out', duration: 0.5 },
          exit: { type: 'ease-in-out', duration: 0.75 },
        },
      ]
    )
  ).toEqual([
    { kind: 'effect-entry', time: 2 },
    { kind: 'effect-entry', time: 2.5 },
    { kind: 'effect-exit', time: 3.25 },
    { kind: 'effect-exit', time: 4 },
    { kind: 'cut', time: 6, incoming: { time: 10, segmentId: 'video:2' } },
  ]);
});

it('keeps adjacent cut deadlines when intake runs a paint late', () => {
  const frame = 1 / 30;
  const next = nextReviewCutDeadline(5.913, 6, 30, 0.09, 6 - 2 * frame);
  expect(next).toBeCloseTo(6 - frame, 8);
  expect(nextReviewCutDeadline(5.949, 6, 30, 0.09, next)).toBe(6);
});

it('keeps the deadline queue within its lookahead and skips expired deadlines', () => {
  expect(nextReviewCutDeadline(5.9, 6, 30, 0.09, 6 - 1 / 30)).toBeNull();
  expect(nextReviewCutDeadline(6.019, 6, 30, 0.09, 5.98)).toBe(6);
  expect(nextReviewCutDeadline(6.04, 6, 30, 0.09, 6)).toBeCloseTo(6 + 1 / 30, 8);
  expect(nextReviewCutDeadline(6.057, 6, 30, 0.09, 6)).toBeCloseTo(6 + 2 / 30, 8);
});

it('uses the closest incoming cut and targets its own nonaligned seam', () => {
  const map = buildReviewTimeMap(20, [
    ...edits,
    { kind: 'cut', id: 'second', start: 10.517, end: 13, requestedStart: 10.517, requestedEnd: 13 },
  ]);
  const plan = buildReviewPreviewBoundaries(map, [], []);
  expect(nearestReviewCut(plan, 5.95, 0.9)?.time).toBe(6);
  const upcoming = nearestReviewCut(plan, 6.44, 0.9);
  expect(upcoming?.incoming?.time).toBe(13);
  expect(upcoming?.time).toBeCloseTo(6.517, 8);
  expect(nextReviewCutDeadline(6.44, upcoming!.time, 30, 0.126, 6.5)).toBe(upcoming!.time);
});

it('starts lookahead at the first upcoming frame before filling the dissolve reserve', () => {
  expect(nextReviewCutDeadline(5.121, 6, 30, 0.175, null)).toBeCloseTo(5.1333333333, 8);
});

it('keeps one output sample lattice through an off-grid transition entry and its prepared range', () => {
  const fps = 29.99975;
  const transition: ReviewCutTransitionPlan = {
    id: 'off-grid-transition',
    type: 'dissolve',
    seam: 10.25,
    before: 0.6,
    after: 0.6,
    left: { start: 0, end: 10.25 },
    right: { start: 10.45, end: 20 },
  };
  const first = Math.ceil((transition.seam - transition.before) * fps) / fps;
  const next = nextReviewPlaybackDeadline(first - 0.3, fps, 0.4, first, [transition]);
  expect(next).toBeCloseTo(first + 1 / fps, 9);
  expect(reviewTransitionFrameSpan(transition, fps)).toMatchObject({ start: first, frames: 36 });
});

it('plans the first regular transition frame only when its deadline is inside the lookahead', () => {
  const transition: ReviewCutTransitionPlan = {
    id: 'precise-entry',
    type: 'dissolve',
    seam: 4.75,
    before: 0.6,
    after: 0.6,
    left: { start: 0, end: 4.75 },
    right: { start: 5, end: 10 },
  };
  const plans = [transition];
  expect(reviewTransitionFrameSpan(transition, 30)).toMatchObject({ start: 125 / 30, frames: 36 });
  expect(nextReviewPlaybackDeadline(3.75, 30, 0.405, 4.1, plans)).toBeCloseTo(124 / 30, 8);
  expect(nextReviewPlaybackDeadline(3.75, 30, 0.405, 124 / 30, plans)).toBeNull();
  expect(nextReviewPlaybackDeadline(3.75, 30, 0.42, 124 / 30, plans)).toBeCloseTo(125 / 30, 8);
  expect(nextReviewPlaybackDeadline(3.77, 30, 0.405, 125 / 30, plans)).toBeNull();
  expect(nextReviewPlaybackDeadline(3.8, 30, 0.405, 125 / 30, plans)).toBeCloseTo(126 / 30, 8);
});

it('does not skip a minimum-length transition between two ordinary frames', () => {
  const transition: ReviewCutTransitionPlan = {
    id: 'short-interval',
    type: 'dissolve',
    seam: 4.15,
    before: 0.01,
    after: 0.01,
    left: { start: 0, end: 4.15 },
    right: { start: 4.15, end: 10 },
  };
  expect(nextReviewPlaybackDeadline(4.125, 30, 0.15, 124 / 30, [transition])).toBeCloseTo(4.15, 8);
  expect(nextReviewPlaybackDeadline(4.125, 30, 0.15, 4.15, [transition])).toBeCloseTo(125 / 30, 8);
});

it.each([0.31, 0.4])(
  'keeps the first playable transition frame at a near-30 Hz rate with %s s lookahead',
  (lead) => {
    const sourceCut = 2.00001666666667;
    const fps = 29.99975;
    const transition: ReviewCutTransitionPlan = {
      id: 'transition-between-grids',
      type: 'dissolve',
      seam: 2,
      before: 0.6,
      after: 0.6,
      left: { start: 0, end: 2 },
      right: { start: 2.2, end: 5 },
    };
    const previous = sourceCut - 19 / fps;
    const firstFrame = nextReviewPlaybackDeadline(1.1, fps, lead, previous, [transition]);
    expect(firstFrame).toBeCloseTo(sourceCut - 18 / fps, 8);
    const nextFrame = nextReviewPlaybackDeadline(1.15, fps, lead, firstFrame, [transition]);
    expect(firstFrame).toBeCloseTo(reviewTransitionFrameSpan(transition, fps).start, 8);
    expect(nextFrame).toBeCloseTo(firstFrame! + 1 / fps, 8);
  }
);

it.each([24, 25, 29.97, 29.99975, 30, 50, 59.94, 59.9995, 60])(
  'preserves the regular sample before an off-grid transition phase at %s FPS',
  (fps) => {
    const transition: ReviewCutTransitionPlan = {
      id: 'fractional-entry',
      type: 'dissolve',
      seam: 7.5,
      before: 0.6,
      after: 0.6,
      left: { start: 0, end: 7.5 },
      right: { start: 8, end: 12 },
    };
    const firstPhase = reviewTransitionFrameSpan(transition, fps).start;
    for (const offset of [0.05, 0.25, 0.499, 0.5, 0.75, 0.95]) {
      const previous = firstPhase - (1 + offset) / fps;
      const current = previous - 0.15;
      const bridge = nextReviewPlaybackDeadline(current, fps, 0.3, previous, [transition]);
      expect(bridge).toBeCloseTo(firstPhase - 1 / fps, 8);
      expect(nextReviewPlaybackDeadline(current, fps, 0.3, bridge, [transition])).toBeCloseTo(
        firstPhase,
        8
      );
    }
  }
);
