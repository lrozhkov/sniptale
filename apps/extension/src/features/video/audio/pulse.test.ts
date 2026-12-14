import { expect, it } from 'vitest';
import { estimateMixedPulse } from './pulse';

it('rejects short or undersampled windows and noise followed by silence', () => {
  let seed = 12;
  const noise = Array.from({ length: 3200 }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return i < 1600 ? seed / 2 ** 32 : 0;
  });
  expect(estimateMixedPulse(noise, 0, 16)).toBeNull();
  expect(estimateMixedPulse(noise.slice(0, 500), 0, 2.5)).toBeNull();
  expect(estimateMixedPulse(noise.slice(0, 200), 0, 8)).toBeNull();
  expect(estimateMixedPulse(Array(3200).fill(0), 0, 16)).toBeNull();
});

it.each([120, 140, 180])('resolves %i BPM even when a slower accent repeats', (bpm) => {
  const start = 2.0003;
  const peaks = Array.from({ length: 3200 }, (_, i) => 0.12 + 0.07 * Math.sin(i * 0.41));
  for (let i = 0; ; i++) {
    const at = Math.round((i * 12000) / bpm);
    if (at >= peaks.length) break;
    peaks[at] = i % (bpm === 180 ? 3 : 2) === 0 ? 1 : 0.7;
  }
  const estimate = estimateMixedPulse(peaks, start, 16);
  expect(estimate?.bpm).toBeCloseTo(bpm, 0);
  expect(estimate!.first).toBeGreaterThanOrEqual(start);
  expect(estimate!.first - start).toBeLessThan(0.025);
});
