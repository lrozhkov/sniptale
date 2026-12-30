import { it, expect, vi } from 'vitest';
import { assertRasterSize, nativeRasterMatrix } from './raster-geometry';

it('maps the original bitmap through crop, reflection and shear with its parent pose', () => {
  const image = {
    width: 12,
    height: 10,
    cropX: 3,
    cropY: 2,
    calcTransformMatrix: () =>
      [-2, 1, 0.5, 2, 20, 40] as [number, number, number, number, number, number],
  };
  expect(nativeRasterMatrix(image, { width: 20, height: 30 })).toEqual([-2, 1, 0.5, 2, 34.5, 17]);
});
it('keeps raster limits and rejects a bad source before inspecting the transform', () => {
  expect(assertRasterSize({ width: 32768, height: 1 })).toBe(32768);
  expect(assertRasterSize({ width: 10000, height: 10000 })).toBe(100_000_000);
  const image = { width: 1, height: 1, cropX: 0, cropY: 0, calcTransformMatrix: vi.fn() };
  for (const [width, height] of [
    [10001, 10000],
    [0, 2],
    [1, 32769],
    [1.5, 1],
  ] as const)
    expect(() => nativeRasterMatrix(image, { width, height })).toThrow(RangeError);
  expect(image.calcTransformMatrix).not.toHaveBeenCalled();
});
