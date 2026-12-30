import { expect, it } from 'vitest';
import { SpeedRamp, movingTimeAt, sourceAtMovingTime, sameSpeedMotion } from './speed-ramp';

const full = {
  sourceStart: 2,
  sourceEnd: 10,
  inSeconds: 0.4,
  outSeconds: 0.8,
  curve: 'smooth',
} as const;

it('solves both locks for fast and slow footage, with absolute source coordinates', () => {
  for (const [goal, seconds, rate] of [
    [{ mode: 'duration', duration: 2 }, 2, 37 / 7],
    [{ mode: 'speed', rate: 4 }, 2.45, 4],
    [{ mode: 'duration', duration: 16 }, 16, 37 / 77],
    [{ mode: 'speed', rate: 0.5 }, 15.4, 0.5],
  ] as const) {
    const ramp = SpeedRamp.create(full, goal);
    expect(ramp.profile.seconds).toBeCloseTo(seconds, 12);
    expect(ramp.profile.rate).toBeCloseTo(rate, 12);
    expect(ramp.rateAt(0)).toBe(1);
    expect(ramp.rateAt(0.5)).toBeCloseTo(rate, 12);
    expect(ramp.rateAt(ramp.profile.seconds)).toBe(1);
    const window = ramp.window(2, 10);
    expect(sourceAtMovingTime(window, 0)).toBe(2);
    expect(sourceAtMovingTime(window, window.duration)).toBe(10);
    expect(movingTimeAt(window, 10)).toBe(window.duration);
    const switched = ramp.lock('speed').lock('duration');
    expect(switched.profile).toEqual(ramp.profile);
    expect(switched.lock('duration')).toBe(switched);
  }
  const fast = SpeedRamp.create(full, { mode: 'speed', rate: 4 });
  const window = fast.window(2, 10);
  expect(sourceAtMovingTime(window, 0.2)).toBeCloseTo(2.3125, 12);
  expect(movingTimeAt(window, 6)).toBeCloseTo(1.15, 12);
  expect(movingTimeAt(fast.window(3, 8), 6)).toBeCloseTo(0.75, 12);
  const fixed = SpeedRamp.create(full, { mode: 'duration', duration: 3, holdSeconds: 1 });
  expect(movingTimeAt(fixed.window(2, 10), 6)).toBeCloseTo(34 / 37, 12);
});

it('fits only on resize, locks the accepted curve and restores the requested edges on growth', () => {
  const base = SpeedRamp.create(full, { mode: 'duration', duration: 2 });
  const fit = base.resize({ mode: 'duration', duration: 0.8 });
  expect(fit.profile.inSeconds).toBeCloseTo(0.64 / 3, 12);
  expect(fit.profile.outSeconds).toBeCloseTo(1.28 / 3, 12);
  expect(fit.profile.rate).toBe(16);
  const switched = fit.lock('speed');
  expect(switched.profile.seconds).toBe(0.8);
  expect(switched.resize({ mode: 'speed', rate: 16 }).profile).toEqual(fit.profile);
  expect(switched.lock('duration').resize({ mode: 'duration', duration: 2 }).profile).toEqual(
    base.profile
  );
  const short = base.resize({ mode: 'speed', rate: 4 }, { sourceStart: 0, sourceEnd: 0.9 });
  expect(short.profile.seconds).toBeCloseTo(0.36, 12);
  expect(short.profile.inSeconds).toBeCloseTo(0.12, 12);
  expect(short.profile.outSeconds).toBeCloseTo(0.24, 12);
  expect(short.rateAt(short.profile.inSeconds)).toBe(4);
  const changed = short.drag('inSeconds', 1);
  expect(changed.profile.outSeconds).toBe(short.profile.outSeconds);
  expect(changed.profile.inSeconds).toBeCloseTo(0.12, 12);
  const reset = changed.drag('outSeconds', 0);
  expect(reset.profile.outSeconds).toBe(0);
  expect(reset.resize({ mode: 'speed', rate: 4 }, full).profile.outSeconds).toBe(0);
});

it('handles one-sided jumps, touching edges, a constant and both playback limits', () => {
  for (const rate of [1 / 16, 0.5, 1, 4, 16]) {
    const zero = { ...full, inSeconds: 0, outSeconds: 0 };
    const flat = SpeedRamp.create(zero, { mode: 'duration', duration: 8 / rate });
    expect(flat.profile.rate).toBe(rate);
    expect(flat.rateAt(0)).toBe(rate);
    expect(flat.rateAt(flat.profile.seconds)).toBe(rate);
    expect(sourceAtMovingTime(flat.window(2, 10), 4 / rate)).toBe(6);
    const one = SpeedRamp.create({ ...zero, outSeconds: 0.25 }, { mode: 'speed', rate });
    expect(one.rateAt(0)).toBe(rate);
    expect(one.rateAt(one.profile.seconds)).toBe(1);
    const other = SpeedRamp.create({ ...zero, inSeconds: 0.25 }, { mode: 'speed', rate });
    expect(other.rateAt(other.profile.seconds)).toBe(rate);
    if (rate === 16 || rate === 1 / 16) {
      expect(flat.drag('outSeconds', 1).profile.outSeconds).toBe(0);
    }
  }
  const triangle = SpeedRamp.create(
    { ...full, inSeconds: 1, outSeconds: 1, curve: 'linear' },
    { mode: 'duration', duration: 2 }
  );
  expect(triangle.rateAt(1)).toBe(7);
  expect(sourceAtMovingTime(triangle.window(2, 10), 1)).toBe(6);
});

it('refuses invalid targets, transition lengths, source windows and non-finite times', () => {
  for (const rate of [0, -1, 1 / 17, 17, Infinity, NaN])
    expect(() => SpeedRamp.create(full, { mode: 'speed', rate })).toThrow(RangeError);
  for (const duration of [0, 0.4, 0.5, 128, 129, Infinity, NaN])
    expect(() => SpeedRamp.create(full, { mode: 'duration', duration })).toThrow(RangeError);
  for (const override of [
    { inSeconds: -1 },
    { outSeconds: NaN },
    { sourceStart: -1 },
    { sourceEnd: Infinity },
    { sourceEnd: 2 },
    { inSeconds: 8 },
  ]) {
    expect(() => SpeedRamp.create({ ...full, ...override }, { mode: 'speed', rate: 4 })).toThrow(
      RangeError
    );
  }
  const ramp = SpeedRamp.create(full, { mode: 'speed', rate: 4 });
  for (const [start, end] of [
    [1, 2],
    [3, 11],
    [5, 4],
    [NaN, 3],
  ] as const)
    expect(() => ramp.window(start, end)).toThrow(RangeError);
  expect(() => ramp.rateAt(Infinity)).toThrow(RangeError);
  expect(() => ramp.drag('inSeconds', NaN)).toThrow(RangeError);
  expect(() => ramp.resize({ mode: 'duration', duration: 3, holdSeconds: 3 })).toThrow(RangeError);
});

// Simpson's rule is exact for each cubic interval. Independent weights avoid using the inverse
// or the closed-form integral of the implementation as the reference for a seek.
it('matches piecewise numerical integration for shuffled seeks in both directions', () => {
  let seed = 41;
  for (const curve of ['smooth', 'linear'] as const) {
    for (const rate of [1 / 16, 0.5, 1.25, 4, 16]) {
      const ramp = SpeedRamp.create(
        { ...full, curve, inSeconds: 0.3, outSeconds: 0.5 },
        { mode: 'speed', rate }
      );
      const window = ramp.window(2, 10);
      const end = window.duration;
      function reference(time: number) {
        const u = Math.max(0, Math.min(1, time / 0.3, (end - time) / 0.5));
        return 1 + (rate - 1) * (curve === 'linear' ? u : u * u * (3 - 2 * u));
      }
      for (let i = 0; i < 128; i++) {
        seed = (seed * 16807) % 2147483647;
        const t = (seed / 2147483647) * end;
        let source = 2;
        let left = 0;
        for (const edge of [0.3, end - 0.5, end]) {
          const right = Math.min(t, edge);
          const sum = reference(left) + 4 * reference((left + right) / 2) + reference(right);
          source += ((right - left) * sum) / 6;
          if (t <= right) break;
          left = right;
        }
        // A nanosecond is already three orders below a microsecond timestamp tick.
        expect(sourceAtMovingTime(window, t)).toBeCloseTo(source, 9);
        expect(movingTimeAt(window, source)).toBeCloseTo(t, 9);
        expect(ramp.rateAt(t)).toBeCloseTo(reference(t), 9);
      }
    }
  }
});

it('accepts a decimal edge sum on the exact limit without rounding a longer request down', () => {
  const shape = { ...full, sourceEnd: 5 };
  // 0.4 + 0.8 is one double above the computed 1.2 s threshold in both modes.
  for (const goal of [
    { mode: 'duration', duration: 1.2 },
    { mode: 'speed', rate: 4 },
  ] as const) {
    const ramp = SpeedRamp.create(shape, goal);
    expect(ramp.profile.seconds).toBe(1.2);
    expect(ramp.profile.rate).toBe(4);
    expect(ramp.profile.entryEnd).toBe(ramp.profile.exitStart);
    expect(ramp.rateAt(0.4)).toBeCloseTo(4, 12);
    expect(movingTimeAt(ramp.window(2, 5), 3)).toBeCloseTo(0.4, 12);
    expect(() => SpeedRamp.create({ ...shape, outSeconds: 0.800001 }, goal)).toThrow(RangeError);
  }
  const fitted = SpeedRamp.create(full, { mode: 'duration', duration: 2 }).resize({
    mode: 'duration',
    duration: 0.8,
  });
  let current = fitted;
  for (let i = 0; i < 100; i++) current = current.lock('speed').lock('duration');
  expect(current.profile).toEqual(fitted.profile);
  const extended = SpeedRamp.create({ ...full, outSeconds: 0 }, { mode: 'speed', rate: 4 });
  const changed = extended.drag('outSeconds', 0.8);
  expect(changed.profile.seconds - extended.profile.seconds).toBeCloseTo(0.3, 12);
  expect(changed.profile.seconds - 0.8 - extended.profile.seconds).toBeCloseTo(-0.5, 12);
});

it('restores fitted requests after switching locks without a second fit', () => {
  const base = SpeedRamp.create(full, { mode: 'duration', duration: 2 });
  const fitted = base.resize({ mode: 'duration', duration: 0.8 }).lock('speed');
  for (const ramp of [
    fitted,
    fitted.drag('inSeconds', 0),
    base.lock('speed'),
    SpeedRamp.create(full, { mode: 'speed', rate: 4 }).lock('duration'),
  ]) {
    const { entryEnd, exitStart, rate, ...shape } = ramp.profile;
    const saved = {
      ...shape,
      version: 1,
      mode: ramp.mode,
      requested: ramp.requested,
      windowStart: 0,
      windowEnd: shape.seconds,
    } as const;
    const restored = SpeedRamp.restore(structuredClone(saved), rate, 2, 10);
    expect(restored).toEqual(ramp);
    expect(restored.window(entryEnd, exitStart)).toEqual(ramp.window(entryEnd, exitStart));
    expect(restored.resize({ mode: 'duration', duration: 2 })).toEqual(
      ramp.resize({ mode: 'duration', duration: 2 })
    );
  }
});

it('keeps the fitted exit at or below its stored request after a one-unit rounding change', () => {
  const shape = { ...full, sourceStart: 0, inSeconds: 0.7, outSeconds: 0.4 };
  const goal = { mode: 'speed', rate: 4 } as const;
  const fitted = SpeedRamp.create(shape, goal).resize(goal, {
    sourceStart: 0,
    sourceEnd: 2.7499999999999996,
  });
  const { entryEnd: _, exitStart: __, rate, ...accepted } = fitted.profile;
  const saved = {
    ...accepted,
    version: 1,
    mode: fitted.mode,
    requested: fitted.requested,
    windowStart: 0,
    windowEnd: accepted.seconds,
  } as const;
  expect(accepted.outSeconds).toBeLessThanOrEqual(fitted.requested.outSeconds);
  expect(SpeedRamp.restore(saved, rate, accepted.sourceStart, accepted.sourceEnd)).toEqual(fitted);
});

it('preserves both crossing phases of an independently translated recording window', () => {
  const primary = SpeedRamp.create(full, { mode: 'speed', rate: 4 });
  const cropped = primary.forRecording(2.3125, 0, 7.0625);
  const saved = cropped.store();
  expect(saved.coverage).toEqual({ offset: 0.3125, length: 8 });
  expect(saved.windowStart).toBeCloseTo(0.2, 12);
  expect(saved.windowEnd).toBeCloseTo(2.05, 12);
  const window = SpeedRamp.restore(saved, 4, 0, 7.0625).window(0, 7.0625);
  expect(movingTimeAt(window, 0.6875)).toBeCloseTo(0.2, 12);
  expect(sourceAtMovingTime(window, 0.2)).toBeCloseTo(0.6875, 12);
  expect(sourceAtMovingTime(window, window.duration)).toBe(7.0625);
  expect(cropped.translate(1.25).store()).toEqual({
    ...saved,
    sourceStart: 1.25,
    sourceEnd: 8.3125,
  });
  const left = cropped.store(0, 0.6875);
  const right = cropped.store(0.6875, 7.0625);
  expect(left.windowEnd).toBe(right.windowStart);
  expect(sameSpeedMotion({ rate: 4, ramp: left }, { rate: 4, ramp: right })).toBe(true);
  const shifted = primary.forRecording(2.5, 0, 7.0625).store();
  expect(sameSpeedMotion({ rate: 4, ramp: saved }, { rate: 4, ramp: shifted })).toBe(false);
  expect(() => cropped.window(0, 7.1)).toThrow('invalid-speed-ramp');
  expect(() => cropped.forRecording(0.5, 0, 7)).toThrow('invalid-speed-ramp');
  expect(() => primary.forRecording(2.3, 0, 8)).toThrow('invalid-speed-ramp');
  expect(() => primary.forRecording(1, 0, 4)).toThrow('invalid-speed-ramp');
});
