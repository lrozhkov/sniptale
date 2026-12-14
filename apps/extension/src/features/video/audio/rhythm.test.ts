import { it, expect } from 'vitest';
import { parseBeatMarkers, visibleBeats } from './rhythm';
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
