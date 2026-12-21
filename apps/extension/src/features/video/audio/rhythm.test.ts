import { it, expect } from 'vitest';
import {
  nearestBeat,
  canSnapKey,
  applyBeatGrid,
  estimateBeats,
  parseBeatMarkers,
  visibleBeats,
} from './rhythm';
it('requires finite ordered bounded file times and copies accepted input', () => {
  for (const bad of [
    false,
    null,
    {},
    ['0'],
    [NaN],
    [Infinity],
    [86401],
    [-1],
    [2, 1],
    [1, 1],
    Array.from({ length: 2049 }, (_, i) => i),
  ])
    expect(parseBeatMarkers(bad)).toBeNull();
  const marks = [0, 0.001, 7200, 86400];
  expect(parseBeatMarkers(marks)).toEqual(marks);
  expect(parseBeatMarkers(marks)).not.toBe(marks);
  expect(parseBeatMarkers([])).toEqual([]);
});
it('shows only audible marks and assigns a shared cut to the right slice', () => {
  const times = [0, 1, 1.5, 2, 2.25, 4];
  expect(visibleBeats(times, 1, 1)).toEqual([0, 0.5]);
  expect(visibleBeats(times, 2, 1)).toEqual([0, 0.25]);
  expect(visibleBeats(times, 2, 0)).toEqual([]);
});

it.each([60, 72, 89, 110.5, 120, 128, 165, 200])(
  'estimates %s BPM after a skip in a late window',
  (bpm) => {
    const peaks = Array<number>(3200).fill(0.02);
    for (let i = 0; i < 50; i++) {
      const index = Math.round((0.145 + (i * 60) / bpm) * 200);
      if (index >= peaks.length) break;
      if (i !== 5) peaks[index] = i % 4 ? 0.65 : 1;
    }
    const result = estimateBeats(peaks, 7184, 7200);
    expect(result).not.toBeNull();
    expect(Math.abs(result!.bpm - bpm)).toBeLessThan(1);
    expect(Math.abs(result!.first - 7184.145)).toBeLessThan(0.025);
    expect(result!.confidence).toBeGreaterThan(0.75);
  }
);
it('refuses silence, sustained tones, sparse clicks and inconsistent pulses', () => {
  const peaks = Array<number>(2000).fill(0);
  expect(estimateBeats(peaks, 0, 10)).toBeNull();
  expect(
    estimateBeats(
      peaks.map((_, i) => 0.5 + 0.001 * Math.cos(i)),
      0,
      10
    )
  ).toBeNull();
  for (const i of [35, 135, 235]) peaks[i] = 1;
  expect(estimateBeats(peaks, 0, 10)).toBeNull();
  for (const i of [288, 511, 597, 723, 804, 927, 950, 1276, 1370, 1412, 1601, 1740, 1899])
    peaks[i] = 1;
  expect(estimateBeats(peaks, 0, 10)).toBeNull();
});
it('replaces only the chosen grid interval and refuses invalid or excessive marks', () => {
  expect(applyBeatGrid([0, 2, 2.1, 4, 5], 2, 4, 2.25, 120)).toEqual([
    0, 2.25, 2.75, 3.25, 3.75, 4, 5,
  ]);
  expect(applyBeatGrid([], 0, 4, 0, 0)).toBeNull();
  expect(applyBeatGrid([], 0, 4, 4, 120)).toBeNull();
  expect(
    applyBeatGrid(
      Array.from({ length: 2048 }, (_, i) => 10 + i),
      0,
      4,
      0,
      120
    )
  ).toBeNull();
});
it('retains a downbeat on the left boundary', () => {
  const peaks = Array.from({ length: 2000 }, (_, i) => (i % 100 === 0 ? 1 : 0));
  expect(estimateBeats(peaks, 50, 60)).toMatchObject({ bpm: 120, first: 50 });
});

it('snaps file marks after trim and speed, excludes the end and breaks ties early', () => {
  const slice = {
    timelineStart: 3,
    sourceOffset: 2,
    duration: 1,
    playbackRate: 2,
    beatMarkers: [1, 2.5, 3.5, 4],
  };
  expect(nearestBeat([slice], 3.5)).toBe(3.25);
  expect(nearestBeat([slice], 4)).toBe(3.75);
  expect(nearestBeat([slice], 0)).toBe(3.25);
  expect(nearestBeat([{ ...slice, beatMarkers: [1, 4] }], 3)).toBeUndefined();
  expect(nearestBeat([slice, { ...slice, timelineStart: 2 }], 3)).toBe(2.75);
  const keys = [{ at: 0 }, { at: 1 }, { at: 1.2 }, { at: 2 }];
  expect(canSnapKey(keys, 1, 2, 1.1)).toBe(true);
  for (const at of [0, 1, 1.2, 1.3, 1.1999999]) expect(canSnapKey(keys, 1, 2, at)).toBe(false);
  for (const i of [0, 3, -1]) expect(canSnapKey(keys, i, 2, i === 0 ? 0.5 : 1.5)).toBe(false);
});

it('finds the pulse under sustained music with syncopated and unrelated attacks', () => {
  const peaks = Array.from(
    { length: 3200 },
    (_, i) => 0.22 + 0.08 * Math.sin(i * 0.31) + 0.06 * Math.sin(i * 0.57)
  );
  for (let i = 0; i < 32; i++) {
    const beat = 34 + Math.round((i * 12000) / 126);
    peaks[beat] = i % 2 ? 0.87 : 0.99;
    if (i % 4 !== 2) peaks[beat + 48] = 0.78;
    peaks[beat + 20 + ((i * 17) % 18)] = 0.59;
  }
  const estimate = estimateBeats(peaks, 30, 46);
  expect(estimate).not.toBeNull();
  expect(Math.abs(estimate!.bpm - 126)).toBeLessThan(1);
  expect(Math.abs(estimate!.first - 30.17)).toBeLessThan(0.025);
});

it('does not impose a tempo on uncorrelated background noise', () => {
  let seed = 41;
  const noise = Array.from({ length: 3200 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return 0.3 + 0.4 * (seed / 2 ** 32);
  });
  expect(estimateBeats(noise, 0, 16)).toBeNull();
});
