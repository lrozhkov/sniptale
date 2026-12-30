import { expect, it } from 'vitest';
import {
  findVideoExportSampleWindowIndex,
  normalizeVideoExportSample,
  projectVideoExportSize,
  videoBitrateBudget,
  selectVideoExportSampleFrame,
  videoExportSampleWindows,
} from './size-estimate';

it('bounds sample work to 135 frames without changing frame rate', () => {
  for (const fps of [24, 30, 60, 120]) {
    const windows = videoExportSampleWindows(600, fps);
    expect(windows).toHaveLength(9);
    expect(
      windows.reduce((sum, window) => sum + (window.end - window.start) * fps, 0)
    ).toBeLessThanOrEqual(135.000001);
    expect(windows[0]!.start).toBeGreaterThan(0);
    expect(windows.at(-1)!.end).toBeLessThan(600);
    for (let i = 1; i < windows.length; i++)
      expect(windows[i]!.start).toBeGreaterThan(windows[i - 1]!.end);
  }
  expect(videoExportSampleWindows(0.25)).toEqual([{ start: 0, end: 0.25 }]);
  for (const duration of [0, -1, NaN, Infinity])
    expect(() => videoExportSampleWindows(duration)).toThrow();
});
it('corrects forced probe keyframes to one every two seconds', () => {
  const result = normalizeVideoExportSample(
    { bytes: 2900, keyBytes: 1000, frames: 20, keyFrames: 1, seconds: 2 / 3 },
    30,
    100
  );
  expect(result.bytes / result.seconds).toBe(1000 / 2 + 100 * 29.5);
});
it('projects sampled bytes with audio allowance and exposes content variation as an approximate range', () => {
  const result = projectVideoExportSize(
    [
      { bytes: 1000, seconds: 2 },
      { bytes: 3000, seconds: 2 },
    ],
    100,
    128000
  );
  expect(result.bytes).toBe(Math.ceil((100000 + 1600000) * 1.02 + 4096));
  expect(result.lowerBytes).toBeLessThan(result.bytes);
  expect(result.upperBytes).toBeGreaterThan(result.bytes);
  expect(result.sampledSeconds).toBe(4);
  expect(() => projectVideoExportSize([], 100, 0)).toThrow();
  expect(() => projectVideoExportSize([{ bytes: 0, seconds: 1 }], 100, 0)).toThrow();
});

it('does not overweight brief opening and closing effects when sampling a long static scene', () => {
  const duration = 120;
  const windows = videoExportSampleWindows(duration, 30);
  const rate = (time: number) => (time < 2 || time > duration - 0.5 ? 20 : 1);
  const estimate =
    windows.reduce((sum, window) => sum + rate((window.start + window.end) / 2), 0) /
    windows.length;
  const actual = (duration - 2.5 + 2.5 * 20) / duration;
  expect(Math.abs(estimate - actual) / actual).toBeLessThan(0.3);
});

it('samples short videos in full before representative windows can overlap', () => {
  for (const fps of [24, 30, 60, 120]) {
    const duration = Math.min(0.75, 15 / fps) * 9;
    expect(videoExportSampleWindows(duration, fps)).toEqual([{ start: 0, end: duration }]);
  }
});

it('uses the checkpoint encoder keyframe cadence instead of the direct render cadence', () => {
  const result = normalizeVideoExportSample(
    { bytes: 2900, keyBytes: 1000, frames: 20, keyFrames: 1, seconds: 2 / 3 },
    30,
    100,
    0.6
  );
  expect(result.bytes / result.seconds).toBeCloseTo(1000 * 0.6 + 100 * 29.4);
});

it('retains spontaneous encoder keyframes instead of subtracting real scene-change cost', () => {
  const result = normalizeVideoExportSample(
    { bytes: 8000, keyBytes: 7000, frames: 20, keyFrames: 10, seconds: 1, forcedKeyFrames: 1 },
    20,
    100,
    0.6
  );
  expect(result.bytes / result.seconds).toBeCloseTo(700 * 9.6 + 100 * 10.4);
});

it('matches sample window index with 1e-6 inclusive start tolerance, exclusive end, and window order', () => {
  const windows = [
    { start: 1, end: 2 },
    { start: 2, end: 3 },
  ];
  expect(findVideoExportSampleWindowIndex(windows, 1 - 1e-6)).toBe(0);
  expect(findVideoExportSampleWindowIndex(windows, 1 - 2e-6)).toBe(-1);
  expect(findVideoExportSampleWindowIndex(windows, 2)).toBe(1);
  expect(findVideoExportSampleWindowIndex(windows, 3)).toBe(-1);
  expect(findVideoExportSampleWindowIndex(windows, Number.NaN)).toBe(-1);
  expect(findVideoExportSampleWindowIndex([], 1.5)).toBe(-1);

  const overlapping = [
    { start: 2, end: 4 },
    { start: 1, end: 3 },
  ];
  expect(findVideoExportSampleWindowIndex(overlapping, 2.5)).toBe(0);
  expect(findVideoExportSampleWindowIndex(overlapping, 1.5)).toBe(1);
});

it('selects a sample frame by converting microseconds, enforcing dimensions first, and honoring window bounds', () => {
  const windows = [
    { start: 1, end: 2 },
    { start: 1.5, end: 3 },
  ];
  const dims = { width: 160, height: 90 };

  expect(
    selectVideoExportSampleFrame(
      { displayWidth: 160, displayHeight: 90, timestamp: 999_999 },
      dims,
      windows
    )
  ).toEqual({
    index: 0,
    time: 0.999999,
    window: windows[0],
  });

  expect(
    selectVideoExportSampleFrame(
      { displayWidth: 160, displayHeight: 90, timestamp: 1_750_000 },
      dims,
      windows
    )
  ).toEqual({
    index: 0,
    time: 1.75,
    window: windows[0],
  });

  expect(
    selectVideoExportSampleFrame(
      { displayWidth: 160, displayHeight: 90, timestamp: 2_000_000 },
      dims,
      windows
    )
  ).toEqual({
    index: 1,
    time: 2,
    window: windows[1],
  });

  expect(() =>
    selectVideoExportSampleFrame(
      { displayWidth: 160, displayHeight: 90, timestamp: 999_998 },
      dims,
      windows
    )
  ).toThrow('Sample outside export window');

  expect(() =>
    selectVideoExportSampleFrame(
      { displayWidth: 160, displayHeight: 90, timestamp: 3_000_000 },
      dims,
      windows
    )
  ).toThrow('Sample outside export window');

  expect(() =>
    selectVideoExportSampleFrame(
      { displayWidth: 162, displayHeight: 90, timestamp: 9_000_000 },
      dims,
      windows
    )
  ).toThrow('Sample dimensions changed');

  expect(() =>
    selectVideoExportSampleFrame(
      { displayWidth: 160, displayHeight: 92, timestamp: 9_000_000 },
      dims,
      windows
    )
  ).toThrow('Sample dimensions changed');
});

it('reserves sound and the same mux allowance as the estimate before choosing a VBR target', () => {
  const seconds = 3.12;
  const target = 321456;
  const budget = videoBitrateBudget(target, seconds, 128000)!;
  expect(videoBitrateBudget(target, seconds, 0)).toEqual(budget + 128000);
  const size = (rate: number) =>
    projectVideoExportSize([{ bytes: (rate / 8) * seconds, seconds }], seconds, 128000).bytes;
  expect(size(budget)).toBeLessThanOrEqual(target);
  expect(size(budget + 1)).toBeGreaterThan(target);
  expect(videoBitrateBudget(4096, seconds, 0)).toBeNull();
  expect(videoBitrateBudget(4096 + 16320, 1, 128000)).toBeNull();
  expect(videoBitrateBudget(target, 0, 0)).toBeNull();
});
