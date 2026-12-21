import { expect, it } from 'vitest';
import { regionMatcher, sparseRegionPath } from './region-tracking';
const area = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
function plane(dx = 0, dy = 0, repeat = false) {
  const data = new Uint8Array(80 * 60);
  for (let y = 17; y < 41; y++)
    for (let x = 22; x < 56; x++) {
      data[(y + dy) * 80 + x + dx] = repeat ? (x % 4 < 2 ? 255 : 0) : ((x * y * 11) ^ x) % 251;
    }
  return { width: 80, height: 60, data };
}
it('tracks both axes from a fixed reference and stops on disappearance or ambiguity', () => {
  const match = regionMatcher(plane(), area)!;
  expect(match(plane(5, -3).data)).toEqual({ x: 5, y: -3 });
  expect(match(plane(6, -13).data)).toEqual({ x: 6, y: -13 });
  expect(match(new Uint8Array(80 * 60))).toBeNull();
  expect(match(new Uint8Array(30))).toBeNull();
  const striped = plane(0, 0, true);
  for (let i = 0; i < striped.data.length; i++) striped.data[i] = i % 4 < 2 ? 255 : 0;
  expect(regionMatcher(striped, area)!(striped.data)).toBeNull();
  expect(regionMatcher({ ...striped, data: new Uint8Array(4800) }, area)).toBeNull();
});
it('keeps the start and end of motion and drops redundant samples', () => {
  const points = [0, 0, 0, 3, 6, 9, 9, 9].map((y, at) => ({ x: 0, y, at }));
  expect(sparseRegionPath(points).map((p) => p.at)).toEqual([0, 2, 5, 7]);
  expect(sparseRegionPath([])).toEqual([]);
});
