import { expect, it } from 'vitest';
import { sampleFocusTrajectory } from './focus-trajectory';

it('meets both sides of a reversing knot without overshooting its value', () => {
  const a = { at: 0, value: 0 },
    b = { at: 0.25, value: 1 },
    c = { at: 1, value: 0.5 };
  const read = (key: typeof a) => [key.value];
  for (const raw of [0, 0.1, 0.5, 0.9, 1]) {
    const left = sampleFocusTrajectory({ from: a, to: b, next: c, raw, t: raw }, 4, read)![0]!;
    const right = sampleFocusTrajectory({ previous: a, from: b, to: c, raw, t: raw }, 4, read)![0]!;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left).toBeLessThanOrEqual(1);
    expect(right).toBeGreaterThanOrEqual(0.5);
    expect(right).toBeLessThanOrEqual(1);
    if (raw === 1) expect(left).toBeCloseTo(1, 12);
    if (raw === 0) expect(right).toBeCloseTo(1, 12);
  }
});
