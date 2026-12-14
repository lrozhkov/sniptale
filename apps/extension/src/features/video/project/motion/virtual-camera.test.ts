import { expect, it } from 'vitest';
import {
  defaultVirtualCamera,
  focalLengthMm,
  interpolateVirtualCamera,
  parseVirtualCamera,
} from './virtual-camera';
import { cameraFields } from '@sniptale/runtime-contracts/video/spatial';

it('admits only a complete bounded camera and derives the focal length from the diagonal field of view', () => {
  const pose = defaultVirtualCamera();
  expect(parseVirtualCamera(pose)).toEqual(pose);
  for (const [key, field] of Object.entries(cameraFields)) {
    for (const value of [field.min - 0.01, field.max + 0.01, NaN, null, undefined])
      expect(parseVirtualCamera({ ...pose, [key]: value })).toBeNull();
  }
  expect(parseVirtualCamera({ ...pose, focalLength: 30 })).toBeNull();
  expect(parseVirtualCamera(null)).toBeNull();
  expect(focalLengthMm(pose.fov)).toBeCloseTo(Math.hypot(36, 24), 8);
  expect(focalLengthMm(90)).toBeCloseTo(Math.hypot(36, 24) / 2, 8);
});

it('links position, aim, angle and the focal plane in one pose', () => {
  const start = { ...defaultVirtualCamera(), x: 0, targetY: 0, fov: 30 };
  const end = { ...start, x: 1, targetY: 1, z: 2, fov: 60, focusDistance: 2, blur: 1 };
  expect(interpolateVirtualCamera(start, end, 0)).toBe(start);
  expect(interpolateVirtualCamera(start, end, 1)).toBe(end);
  expect(interpolateVirtualCamera(start, end, 0.5)).toEqual({
    ...start,
    x: 0.5,
    z: 1.5,
    targetY: 0.5,
    fov: 45,
    focusDistance: 1.5,
    blur: 0.5,
  });
});
