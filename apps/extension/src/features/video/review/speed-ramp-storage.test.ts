import { expect, it } from 'vitest';
import { parseSpeedRamp, parseSpeedWindow } from './speed-ramp-storage';
import { SpeedRamp, type StoredSpeedRamp } from './speed-ramp';

const full: StoredSpeedRamp = {
  version: 1,
  mode: 'duration',
  sourceStart: 2,
  sourceEnd: 10,
  inSeconds: 0.4,
  outSeconds: 0.8,
  curve: 'smooth',
  seconds: 2.45,
  windowStart: 1.15,
  windowEnd: 2.45,
};

it('restores a detached right window and a hold-only window without a neighbour', () => {
  const saved = parseSpeedRamp(JSON.parse(JSON.stringify(full)), 4, 6, 10, 12)!;
  expect(saved).toEqual(full);
  const ramp = SpeedRamp.restore(saved, 4, 6, 10);
  expect(ramp.window(6, 10).duration).toBeCloseTo(1.3, 12);
  expect(ramp.rateAt(saved.windowStart)).toBe(4);
  const pause = { ...full, windowEnd: full.windowStart };
  expect(parseSpeedRamp(pause, 4, 6, 6, 12)).toEqual(pause);
  const slow = {
    ...full,
    mode: 'speed',
    curve: 'linear',
    seconds: 15.4,
    windowStart: 0,
    windowEnd: 15.4,
  };
  expect(parseSpeedRamp(slow, 0.5, 2, 10, 12)).toEqual(slow);
  const flat = { ...full, inSeconds: 0, outSeconds: 0, seconds: 2, windowStart: 0, windowEnd: 2 };
  expect(parseSpeedRamp(flat, 4, 2, 10, 12)).toEqual(flat);
});

it('rejects invalid saved targets, bounds and inconsistent motion without fitting', () => {
  for (const patch of [
    { version: 9 },
    { rate: 4 },
    { mode: 'stretch' },
    { mode: null },
    { curve: 'step' },
    { inSeconds: -1 },
    { outSeconds: Infinity },
    { inSeconds: 8 },
    { sourceStart: 6.1 },
    { sourceEnd: 9.9 },
    { sourceStart: -1 },
    { seconds: 3.45 },
    { seconds: 0 },
    { windowStart: 1.16 },
    { windowEnd: 2.44 },
    { windowEnd: 1 },
    { windowStart: NaN },
    { requested: null },
    { requested: undefined },
    { requested: { inSeconds: 1 } },
    { requested: { inSeconds: 0.4, outSeconds: 0.7 } },
    { requested: { inSeconds: 1, outSeconds: 1, other: 2 } },
    { requested: { inSeconds: Number.MAX_VALUE, outSeconds: Number.MAX_VALUE } },
  ])
    expect(parseSpeedRamp({ ...full, ...patch }, 4, 6, 10, 12)).toBeNull();
  for (const rate of [3.99, 0, 17, NaN]) expect(parseSpeedRamp(full, rate, 6, 10, 12)).toBeNull();
  expect(parseSpeedRamp(full, 4, 6, 10, 9)).toBeNull();
  expect(parseSpeedRamp(full, 4, 10, 6, 12)).toBeNull();
});

it('reconstructs the shared clock for a partial recording and rejects substituted coverage', () => {
  const clock = SpeedRamp.restore(full, 4, 6, 10).forRecording(2.5, 0, 6);
  const saved = clock.store();
  expect(saved.coverage).toEqual({ offset: 0.5, length: 8 });
  expect(parseSpeedRamp(saved, 4, 0, 6, 6)).toEqual(saved);
  const window = clock.window(0, 6);
  expect(parseSpeedWindow(structuredClone(window), 4, 0, 6)).toEqual(window);
  expect(parseSpeedWindow(null, 4, 0, 6)).toBeNull();
  expect(parseSpeedWindow({ ...window, offset: 0 }, 4, 0, 6)).toBeNull();
  expect(parseSpeedWindow(window, 4, 0, 6.1)).toBeNull();
  for (const coverage of [
    { offset: -1, length: 8 },
    { offset: 3, length: 8 },
    { offset: 1, length: 7 },
    { offset: 0.5, length: 8, unknown: true },
    null,
    undefined,
  ]) {
    expect(parseSpeedRamp({ ...saved, coverage }, 4, 0, 6, 6)).toBeNull();
    expect(
      parseSpeedWindow({ ...window, profile: { ...window.profile, coverage } }, 4, 0, 6)
    ).toBeNull();
  }
});
