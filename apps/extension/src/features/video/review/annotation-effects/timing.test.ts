import { describe, expect, it } from 'vitest';
import { buildReviewTimeMap } from '../timeline';
import { anchorReviewVisual } from '../visual-anchor';
import {
  hasActiveReviewAnnotationEffectAt,
  projectReviewAnnotationEffect,
  sampleReviewAnnotationEffect,
  resolveUpcomingReviewAnnotationEffectSlice,
} from './timing';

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
      time: 2,
      progress: 0.5,
      playbackRate: 2 / 3,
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
    expect(sampleReviewAnnotationEffect(projected, 4, 5)?.time).toBeCloseTo(8 / 3);
    // A fragment starting here samples the original full projection, preserving its phase.
    expect(sampleReviewAnnotationEffect(projected, 4, 5.5)?.time).toBeCloseTo(28 / 9);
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
    ).toBe(0.5);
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
