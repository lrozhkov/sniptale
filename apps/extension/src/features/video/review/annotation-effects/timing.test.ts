import { describe, expect, it } from 'vitest';
import { buildReviewTimeMap } from '../timeline';
import { anchorReviewVisual } from '../visual-anchor';
import {
  hasActiveReviewAnnotationEffectAt,
  projectReviewAnnotationEffect,
  projectReviewAnnotationTextClip,
  resolveReviewAnnotationTextTime,
  sampleReviewAnnotationEffect,
  resolveUpcomingReviewAnnotationEffectSlice,
} from './timing';
import { createReviewAnnotationTextClip, sampleReviewAnnotationText } from './text-animation';

describe('annotation clock over the complete result video', () => {
  it('keeps phase across a removed middle interval and half-open slice boundaries', () => {
    const segments = buildReviewTimeMap(12, [
      { id: 'cut', kind: 'cut', start: 5, end: 7, requestedStart: 5, requestedEnd: 7 },
    ]);
    const projected = projectReviewAnnotationEffect({ start: 2, end: 10 }, segments);
    expect(projected.duration).toBe(6);
    expect(projected.slices).toEqual([
      { sourceStart: 2, sourceEnd: 5, start: 2, end: 5, offset: 0 },
      { sourceStart: 7, sourceEnd: 10, start: 5, end: 8, offset: 3 },
    ]);
    expect(sampleReviewAnnotationEffect(projected, 4, 5)).toEqual({
      time: 3,
      progress: 0.75,
      playbackRate: 1,
    });
    expect(sampleReviewAnnotationEffect(projected, 4, 8)).toBeNull();
    expect(sampleReviewAnnotationEffect(projected, 4, 1.9)).toBeNull();
  });

  it('weights retained intervals by result duration rather than source duration', () => {
    const projected = projectReviewAnnotationEffect(
      { start: 2, end: 10 },
      buildReviewTimeMap(12, [
        { id: 'cut', kind: 'cut', start: 5, end: 7, requestedStart: 5, requestedEnd: 7 },
        {
          id: 'speed',
          kind: 'speed',
          start: 7,
          end: 10,
          requestedStart: 7,
          requestedEnd: 10,
          rate: 2,
          audio: 'mute',
        },
      ])
    );
    expect(projected.duration).toBe(4.5);
    expect(sampleReviewAnnotationEffect(projected, 4, 5)?.time).toBeCloseTo(3);
    // A fragment starting here samples the original full projection, preserving its phase.
    expect(sampleReviewAnnotationEffect(projected, 4, 5.5)?.time).toBeCloseTo(3.5);
  });

  it('retains an authored anchor wholly covered by cuts and resumes after undo', () => {
    const anchor = { start: 3, end: 4 };
    const hidden = projectReviewAnnotationEffect(
      anchor,
      buildReviewTimeMap(10, [
        { id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
      ])
    );
    expect(hidden).toEqual({ slices: [], duration: 0 });
    expect(sampleReviewAnnotationEffect(hidden, 4, 3)).toBeNull();
    expect(anchor).toEqual({ start: 3, end: 4 });
    expect(
      sampleReviewAnnotationEffect(
        projectReviewAnnotationEffect(anchor, buildReviewTimeMap(10, [])),
        4,
        3.5
      )?.progress
    ).toBe(0.125);
  });

  it('clips slices to both the authored interval and visible source bounds', () => {
    const projection = projectReviewAnnotationEffect(
      { start: 1, end: 9 },
      buildReviewTimeMap(6, [])
    );
    expect(projection.slices).toEqual([
      { sourceStart: 1, sourceEnd: 6, start: 1, end: 6, offset: 0 },
    ]);
    expect(sampleReviewAnnotationEffect(projection, 4, 6)).toBeNull();
    expect(() => sampleReviewAnnotationEffect(projection, Infinity, 2)).toThrow();
  });

  it('preserves intrinsic Lottie animation tempo when stretching an annotation clip duration', () => {
    const segments = buildReviewTimeMap(25, []);
    const documentDuration = 5;
    const baseline = projectReviewAnnotationEffect({ start: 2, end: 7 }, segments);
    const stretched = projectReviewAnnotationEffect({ start: 2, end: 12 }, segments);
    const extended = projectReviewAnnotationEffect({ start: 2, end: 22 }, segments);

    const baseHalf = sampleReviewAnnotationEffect(baseline, documentDuration, 2.5);
    const stretchedHalf = sampleReviewAnnotationEffect(stretched, documentDuration, 2.5);
    const extendedHalf = sampleReviewAnnotationEffect(extended, documentDuration, 2.5);
    expect(baseHalf).toEqual({ time: 0.5, progress: 0.1, playbackRate: 1 });
    expect(stretchedHalf).toEqual(baseHalf);
    expect(extendedHalf).toEqual(baseHalf);

    const stretchedLater = sampleReviewAnnotationEffect(stretched, documentDuration, 3.5);
    expect(stretchedLater).toEqual({ time: 1.5, progress: 0.3, playbackRate: 1 });
    expect(stretchedLater!.time - stretchedHalf!.time).toBeCloseTo(1, 9);

    const pastDocument = sampleReviewAnnotationEffect(stretched, documentDuration, 9);
    expect(pastDocument).not.toBeNull();
    expect(pastDocument!.time).toBeGreaterThanOrEqual(0);
    expect(pastDocument!.time).toBeLessThanOrEqual(documentDuration);
    expect(pastDocument!.progress).toBeCloseTo(pastDocument!.time / documentDuration, 7);

    expect(sampleReviewAnnotationEffect(stretched, documentDuration, 12)).toBeNull();
  });
});

it('selects the nearest enabled projected onset within one result second after cuts and speed', () => {
  const segments = buildReviewTimeMap(12, [
    { id: 'cut', kind: 'cut', start: 1, end: 3, requestedStart: 1, requestedEnd: 3 },
    {
      id: 'speed',
      kind: 'speed',
      start: 3,
      end: 7,
      requestedStart: 3,
      requestedEnd: 7,
      rate: 2,
      audio: 'mute',
    },
  ]);
  const instances = [
    { id: 'later', enabled: true, order: 0, start: 5, end: 7 },
    { id: 'disabled', enabled: false, order: 0, start: 3.5, end: 7 },
    { id: 'nearest', enabled: true, order: 1, start: 4, end: 7 },
  ];
  expect(resolveUpcomingReviewAnnotationEffectSlice(instances, segments, 1)?.instance.id).toBe(
    'nearest'
  );
  expect(resolveUpcomingReviewAnnotationEffectSlice(instances, segments, 0)).toBeNull();
  expect(resolveUpcomingReviewAnnotationEffectSlice([], segments, 1)).toBeNull();
});

it('allows a bounded two-second preparation window without changing the default onset query', () => {
  const instances = [{ id: 'cohort', enabled: true, order: 0, start: 4, end: 8 }];
  const segments = buildReviewTimeMap(10, []);
  expect(resolveUpcomingReviewAnnotationEffectSlice(instances, segments, 2)).toBeNull();
  expect(resolveUpcomingReviewAnnotationEffectSlice(instances, segments, 2, 2)?.start).toBe(4);
  expect(resolveUpcomingReviewAnnotationEffectSlice(instances, segments, 1.9, 2)).toBeNull();
  expect(resolveUpcomingReviewAnnotationEffectSlice(instances, segments, 2, Infinity)).toBeNull();
});

it('detects active raster annotations on half-open projected slices including freeze and visualAnchor', () => {
  const original = buildReviewTimeMap(10, []);
  const segments = buildReviewTimeMap(10, [
    { id: 'cut', kind: 'cut', start: 4, end: 6, requestedStart: 4, requestedEnd: 6 },
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 1,
      frameTime: 2,
      frameDuration: 0.04,
    },
  ]);
  const anchored = anchorReviewVisual(
    { start: 6, end: 8, timeDomain: 'result' as const },
    original
  );
  const lane = {
    enabled: true,
    instances: [
      { enabled: true, start: 1, end: 3 },
      { enabled: true, ...anchored },
      { enabled: false, start: 0, end: 10 },
      { enabled: true, start: 4.5, end: 5.5 },
    ],
  };
  expect(hasActiveReviewAnnotationEffectAt(lane, segments, 2.5)).toBe(true);
  expect(hasActiveReviewAnnotationEffectAt(lane, segments, 4)).toBe(false);
  expect(hasActiveReviewAnnotationEffectAt(lane, segments, 5)).toBe(true);
  expect(hasActiveReviewAnnotationEffectAt(lane, segments, 7)).toBe(false);
  expect(hasActiveReviewAnnotationEffectAt({ ...lane, enabled: false }, segments, 2.5)).toBe(false);
  expect(hasActiveReviewAnnotationEffectAt(undefined, segments, 2.5)).toBe(false);
  expect(hasActiveReviewAnnotationEffectAt(lane, segments, Number.NaN)).toBe(false);
  expect(hasActiveReviewAnnotationEffectAt(lane, segments, Infinity)).toBe(false);
});

it('projects anchored text clips across cuts and preserves animation phase without restarting', () => {
  const original = buildReviewTimeMap(10, []);
  const cutSegments = buildReviewTimeMap(10, [
    { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
  ]);
  const makeClip = (id: string, start: number, end: number) => ({
    ...anchorReviewVisual(createReviewAnnotationTextClip(id, id, start, end, 0), original),
    entrance: {
      preset: 'fade' as const,
      duration: 3,
      direction: 'up' as const,
      distance: 0.15,
      stagger: 0.6,
    },
  });
  const textA = makeClip('text-a', 1, 4);
  const textB = makeClip('text-b', 2, 5);
  const textC = makeClip('text-c', 6, 8);
  const covered = makeClip('covered', 2.5, 3.5);

  expect(projectReviewAnnotationTextClip(covered, cutSegments).slices).toEqual([]);
  expect(sampleReviewAnnotationText(covered, 2, cutSegments)).toBeNull();

  // At result t=1.5 (source 1.5): textA is active at elapsed 0.5/3; textB and textC are inactive.
  expect(resolveReviewAnnotationTextTime(textA, 1.5, cutSegments)).toEqual({
    elapsed: 0.5,
    duration: 3,
  });
  expect(sampleReviewAnnotationText(textA, 1.5, cutSegments)?.motion.opacity).toBeCloseTo(
    0.5 / 3,
    9
  );
  expect(sampleReviewAnnotationText(textB, 1.5, cutSegments)).toBeNull();
  expect(sampleReviewAnnotationText(textC, 1.5, cutSegments)).toBeNull();

  // At result t=2.5 (source 4.5, right after cut seam): textA is excluded, textB resumes at elapsed 2.5/3.
  expect(sampleReviewAnnotationText(textA, 2.5, cutSegments)).toBeNull();
  expect(resolveReviewAnnotationTextTime(textB, 2.5, cutSegments)).toEqual({
    elapsed: 2.5,
    duration: 3,
  });
  expect(sampleReviewAnnotationText(textB, 2.5, cutSegments)?.motion.opacity).toBeCloseTo(
    2.5 / 3,
    9
  );

  // At result t=4.5 (source 6.5): textC is active at elapsed 0.5/2; at t=6.5 (source 8.5) it is inactive.
  expect(resolveReviewAnnotationTextTime(textC, 4.5, cutSegments)).toEqual({
    elapsed: 0.5,
    duration: 2,
  });
  expect(sampleReviewAnnotationText(textC, 6.5, cutSegments)).toBeNull();

  // Without segments (e.g. preset preview), sampling falls back to authored result coordinates.
  expect(sampleReviewAnnotationText(textC, 6.5)?.motion.opacity).toBeCloseTo(0.5 / 2, 9);
});

it('resolves anchored text elapsed time identically to projected slices across Cut, Speed, and Freeze', () => {
  const speed = {
    id: 'speed-1',
    kind: 'speed' as const,
    start: 0,
    end: 4,
    requestedStart: 0,
    requestedEnd: 4,
    rate: 2 as const,
    audio: 'mute' as const,
  };
  const freeze = {
    id: 'hold-1',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 0.04,
  };
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 3,
    end: 5,
    requestedStart: 3,
    requestedEnd: 5,
  };
  const authoredSegments = buildReviewTimeMap(10, [speed, freeze]);
  const clip = anchorReviewVisual(
    createReviewAnnotationTextClip('multi', 'Multi', 1, 5, 0),
    authoredSegments
  );
  for (const rawSegments of [
    authoredSegments,
    buildReviewTimeMap(10, [
      speed,
      freeze,
      cut,
      {
        id: 'end-cut',
        kind: 'cut' as const,
        start: 9.5,
        end: 10,
        requestedStart: 9.5,
        requestedEnd: 10,
      },
    ]),
  ]) {
    const projected = projectReviewAnnotationTextClip(clip, rawSegments);
    const endResult = rawSegments.at(-1)!.resultEnd;
    for (const t of [0, 0.99, 1, 1.25, 1.5, 2, 3, 4, 4.5, 5, endResult - 1e-6, endResult]) {
      const slice = projected.slices.find((part) => t >= part.start && t < part.end);
      const sliceRate = slice && 'rate' in slice && typeof slice.rate === 'number' ? slice.rate : 1;
      const expected = slice
        ? { elapsed: slice.offset + (t - slice.start) * sliceRate, duration: 4 }
        : null;
      expect(resolveReviewAnnotationTextTime(clip, t, rawSegments)).toEqual(expected);
    }
  }

  // Live text sampling uses bounded lower-bound reads on finely partitioned timelines without materializing slices.
  const partitionEdits = Array.from({ length: 500 }, (_, i) => ({
    id: `cut-${i}`,
    kind: 'cut' as const,
    start: i * 2 + 0.5,
    end: i * 2 + 1,
    requestedStart: i * 2 + 0.5,
    requestedEnd: i * 2 + 1,
  }));
  const rawDenseSegments = buildReviewTimeMap(1000, [
    ...partitionEdits,
    {
      id: 'dense-speed',
      kind: 'speed' as const,
      start: 20,
      end: 30,
      requestedStart: 20,
      requestedEnd: 30,
      rate: 2,
      audio: 'mute' as const,
    },
    {
      id: 'dense-freeze',
      kind: 'freeze' as const,
      start: 40,
      end: 40,
      requestedStart: 40,
      requestedEnd: 40,
      duration: 2,
      frameTime: 40,
      frameDuration: 0.04,
    },
  ]);
  expect(rawDenseSegments.length).toBeGreaterThan(1000);
  const maxReadsPerLookup = Math.ceil(Math.log2(rawDenseSegments.length + 1)) + 1;
  let segmentReads = 0;
  const denseSegments = new Proxy(rawDenseSegments, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/u.test(prop)) segmentReads += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
  const baseMap = buildReviewTimeMap(1000, []);
  const denseClip = anchorReviewVisual(
    createReviewAnnotationTextClip('dense', 'Dense', 10, 500, 0),
    baseMap
  );
  const expectedDense = projectReviewAnnotationTextClip(denseClip, rawDenseSegments);
  for (const t of [0, 7.5, 15, 20, 31, 150, 375, rawDenseSegments.at(-1)!.resultEnd]) {
    const readsBefore = segmentReads;
    const actual = resolveReviewAnnotationTextTime(denseClip, t, denseSegments);
    const slice = expectedDense.slices.find((part) => t >= part.start && t < part.end);
    const sliceRate = slice && 'rate' in slice && typeof slice.rate === 'number' ? slice.rate : 1;
    const expected = slice
      ? { elapsed: slice.offset + (t - slice.start) * sliceRate, duration: 490 }
      : null;
    expect(actual).toEqual(expected);
    expect(segmentReads - readsBefore).toBeLessThanOrEqual(maxReadsPerLookup);
  }
});

it('samples piecewise enter, hold, exit and end-hold phase tempo without stretching clip duration', () => {
  const sampleWithPhase = sampleReviewAnnotationEffect as (
    projection: ReturnType<typeof projectReviewAnnotationEffect>,
    documentDuration: number,
    globalResultTime: number,
    phaseTiming?: {
      enterEnd: number;
      exitStart: number;
      tempo?: { enter?: number; hold?: number; exit?: number };
    }
  ) => ReturnType<typeof sampleReviewAnnotationEffect>;

  const segments = buildReviewTimeMap(20, []);
  const documentDuration = 5;
  const projection = projectReviewAnnotationEffect({ start: 2, end: 10 }, segments);
  const phaseTiming = {
    enterEnd: 1,
    exitStart: 4,
    tempo: { enter: 2, hold: 0.5, exit: 4 },
  };

  // Enter [0, 0.5s clip): u = 0.25 -> time = 0.5, rate = 2.
  const inEnter = sampleWithPhase(projection, documentDuration, 2.25, phaseTiming);
  expect(inEnter).not.toBeNull();
  expect(inEnter!.time).toBeCloseTo(0.5, 9);
  expect(inEnter!.progress).toBeCloseTo(0.1, 9);
  expect(inEnter!.playbackRate).toBeCloseTo(2, 9);

  // Exact enter->hold boundary u = 0.5 -> time = 1, rate = 0.5.
  const atHoldStart = sampleWithPhase(projection, documentDuration, 2.5, phaseTiming);
  expect(atHoldStart).not.toBeNull();
  expect(atHoldStart!.time).toBeCloseTo(1, 9);
  expect(atHoldStart!.progress).toBeCloseTo(0.2, 9);
  expect(atHoldStart!.playbackRate).toBeCloseTo(0.5, 9);

  // Hold [0.5s, 6.5s clip): u = 2.5 -> time = 1 + (2.5 - 0.5) * 0.5 = 2, rate = 0.5.
  const inHold = sampleWithPhase(projection, documentDuration, 4.5, phaseTiming);
  expect(inHold).not.toBeNull();
  expect(inHold!.time).toBeCloseTo(2, 9);
  expect(inHold!.progress).toBeCloseTo(0.4, 9);
  expect(inHold!.playbackRate).toBeCloseTo(0.5, 9);

  // Exit [6.5s, 6.75s clip): u = 6.625 -> time = 4 + (6.625 - 6.5) * 4 = 4.5, rate = 4.
  const inExit = sampleWithPhase(projection, documentDuration, 8.625, phaseTiming);
  expect(inExit).not.toBeNull();
  expect(inExit!.time).toBeCloseTo(4.5, 9);
  expect(inExit!.progress).toBeCloseTo(0.9, 9);
  expect(inExit!.playbackRate).toBeCloseTo(4, 9);

  // End-hold u >= 6.75s: clamps to documentDuration while clip remains active, ends at clip.end.
  const inEndHold = sampleWithPhase(projection, documentDuration, 9.5, phaseTiming);
  expect(inEndHold).not.toBeNull();
  expect(inEndHold!.time).toBeCloseTo(5, 9);
  expect(inEndHold!.progress).toBeCloseTo(1, 9);
  expect(sampleWithPhase(projection, documentDuration, 10, phaseTiming)).toBeNull();

  // No clip stretch: slow tempo never extends the clip past its authored end.
  const shortClip = projectReviewAnnotationEffect({ start: 2, end: 6 }, segments);
  expect(
    sampleWithPhase(shortClip, documentDuration, 5.5, {
      enterEnd: 1,
      exitStart: 4,
      tempo: { enter: 0.25, hold: 0.25, exit: 0.25 },
    })?.time
  ).toBeCloseTo(0.875, 9);
  expect(
    sampleWithPhase(shortClip, documentDuration, 6, {
      enterEnd: 1,
      exitStart: 4,
      tempo: { enter: 0.25, hold: 0.25, exit: 0.25 },
    })
  ).toBeNull();

  // Default tempo (1x or omitted) matches baseline sampling identically.
  for (const t of [2.25, 4.5, 6.9, 9.5]) {
    expect(
      sampleWithPhase(projection, documentDuration, t, {
        enterEnd: 1,
        exitStart: 4,
        tempo: { enter: 1, hold: 1, exit: 1 },
      })
    ).toEqual(sampleReviewAnnotationEffect(projection, documentDuration, t));
  }

  // Invalid phase boundaries or out-of-range tempo multipliers throw.
  for (const bad of [
    { enterEnd: 4, exitStart: 1, tempo: { enter: 2 } },
    { enterEnd: -0.1, exitStart: 4, tempo: { enter: 2 } },
    { enterEnd: 1, exitStart: 5.1, tempo: { enter: 2 } },
    { enterEnd: 1, exitStart: 4, tempo: { enter: 0.2 } },
    { enterEnd: 1, exitStart: 4, tempo: { exit: 5 } },
  ]) {
    expect(() => sampleWithPhase(projection, documentDuration, 3, bad)).toThrow();
  }
});

it('preserves piecewise phase tempo across cuts, speed, freeze, and visualAnchor without restarting', () => {
  const sampleWithPhase = sampleReviewAnnotationEffect as (
    projection: ReturnType<typeof projectReviewAnnotationEffect>,
    documentDuration: number,
    globalResultTime: number,
    phaseTiming?: {
      enterEnd: number;
      exitStart: number;
      tempo?: { enter?: number; hold?: number; exit?: number };
    }
  ) => ReturnType<typeof sampleReviewAnnotationEffect>;

  const segments = buildReviewTimeMap(12, [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 1,
      frameTime: 2,
      frameDuration: 0.04,
    },
    { id: 'cut', kind: 'cut', start: 4, end: 6, requestedStart: 4, requestedEnd: 6 },
    {
      id: 'speed',
      kind: 'speed',
      start: 6,
      end: 10,
      requestedStart: 6,
      requestedEnd: 10,
      rate: 2,
      audio: 'mute',
    },
  ]);
  const projection = projectReviewAnnotationEffect({ start: 1, end: 11 }, segments);
  const phaseTiming = {
    enterEnd: 1.5,
    exitStart: 3.5,
    tempo: { enter: 0.5, hold: 2, exit: 2 },
  };

  // Inside freeze slice [2, 3): elapsed u = 1.5 -> enter at 0.5x => time = 0.75.
  const duringFreeze = sampleWithPhase(projection, 5, 2.5, phaseTiming);
  expect(duringFreeze?.time).toBeCloseTo(0.75, 9);
  expect(duringFreeze?.progress).toBeCloseTo(0.15, 9);
  expect(duringFreeze?.playbackRate).toBeCloseTo(0.5, 9);

  // Before cut seam [3, 5): elapsed u = 3.5 -> hold at 2x => time = 1.5 + 0.5 * 2 = 2.5.
  const beforeCut = sampleWithPhase(projection, 5, 4.5, phaseTiming);
  expect(beforeCut?.time).toBeCloseTo(2.5, 9);
  expect(beforeCut?.progress).toBeCloseTo(0.5, 9);
  expect(beforeCut?.playbackRate).toBeCloseTo(2, 9);

  // Immediately after cut seam inside speed slice [5, 7): elapsed u = 4.25 -> exit at 2x => time = 4.0.
  const afterCut = sampleWithPhase(projection, 5, 5.25, phaseTiming);
  expect(afterCut?.time).toBeCloseTo(4, 9);
  expect(afterCut?.progress).toBeCloseTo(0.8, 9);
  expect(afterCut?.playbackRate).toBeCloseTo(2, 9);

  // End-hold inside speed slice [5, 7): elapsed u = 5.5 >= 4.75 -> clamps at documentDuration = 5.
  const endHold = sampleWithPhase(projection, 5, 6.5, phaseTiming);
  expect(endHold?.time).toBeCloseTo(5, 9);
  expect(endHold?.progress).toBeCloseTo(1, 9);
  expect(sampleWithPhase(projection, 5, 8, phaseTiming)).toBeNull();

  // Visual-anchored clip under 2x speed multiplies slice rate by phase rate.
  const plainMap = buildReviewTimeMap(10, []);
  const speedMap = buildReviewTimeMap(10, [
    {
      id: 'fast',
      kind: 'speed',
      start: 0,
      end: 4,
      requestedStart: 0,
      requestedEnd: 4,
      rate: 2,
      audio: 'mute',
    },
  ]);
  const anchored = anchorReviewVisual(
    { start: 0, end: 4, timeDomain: 'result' as const },
    plainMap
  );
  const anchoredProjection = projectReviewAnnotationEffect(anchored, speedMap);
  const anchoredSample = sampleWithPhase(anchoredProjection, 5, 0.5, phaseTiming);
  expect(anchoredSample?.time).toBeCloseTo(0.5, 9);
  expect(anchoredSample?.progress).toBeCloseTo(0.1, 9);
  expect(anchoredSample?.playbackRate).toBeCloseTo(1, 9);

  // Existing text clip timing remains unaffected.
  const textClip = createReviewAnnotationTextClip('text', 'Title', 1, 4, 0);
  expect(resolveReviewAnnotationTextTime(textClip, 2.5)).toEqual({ elapsed: 1.5, duration: 3 });
  expect(sampleReviewAnnotationText(textClip, 2.5)).not.toBeNull();
});
