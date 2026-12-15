import { expect, it } from 'vitest';
import {
  cameraPosition,
  travelCamera,
  positionCamera,
  positionForPose,
  cameraOrbit,
  cameraPresetKeys,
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

const pose = { enabled: true, rotateX: -12, rotateY: 18, rotateZ: 27, strength: 0.35 };

it('links position, aim, angle and the focal plane in one pose', () => {
  const start = { ...defaultVirtualCamera(), targetX: 0, targetY: 0, fov: 30 };
  const end = { ...start, targetX: 1, targetY: 1, distance: 2, fov: 60, focusDistance: 2, blur: 1 };
  expect(interpolateVirtualCamera(start, end, 0)).toBe(start);
  expect(interpolateVirtualCamera(start, end, 1)).toBe(end);
  expect(interpolateVirtualCamera(start, end, 0.5)).toEqual({
    ...start,
    targetX: 0.5,
    distance: 1.5,
    targetY: 0.5,
    fov: 45,
    focusDistance: 1.5,
    blur: 0.5,
  });
});

it('builds reversible detail and return moves with distinct editable identities', () => {
  const camera = { ...defaultVirtualCamera(), targetY: 0.42, focusDistance: 1.2, blur: 0.1 };
  const detail = cameraPresetKeys({ ...pose, camera }, 'detail');
  const back = cameraPresetKeys({ ...pose, camera }, 'return');
  expect(detail.map((k) => k.at)).toEqual([0.2, 0.8]);
  expect(detail.map((k) => k.perspective.camera)).toEqual([
    defaultVirtualCamera(),
    { ...camera, fov: 39 },
  ]);
  expect(back.map((k) => k.perspective.camera)).toEqual(
    detail.map((k) => k.perspective.camera).reverse()
  );
  expect(new Set([...detail, ...back].map((k) => k.id)).size).toBe(4);
  expect(camera.fov).toBeGreaterThan(39);
});

it.each([0, 0.5, 1])(
  'moves the target at %s without changing focus or leaving the plane',
  (targetX) => {
    const camera = { ...defaultVirtualCamera(), targetX, fov: 26, blur: 0.4 };
    const keys = cameraPresetKeys({ ...pose, camera }, 'shift');
    const end = keys[1]!.perspective.camera;
    expect(keys[1]!.perspective).toMatchObject(pose);
    expect(Math.abs(end.targetX - targetX)).toBeCloseTo(0.12);
    expect(parseVirtualCamera(end)).toEqual(end);
    expect(end.fov).toBe(26);
    expect(end.blur).toBe(0.4);
    expect(keys[0]!.perspective.camera).toEqual(camera);
  }
);

it('round trips the whole tilt envelope through XYZ without changing orbit distance', () => {
  for (const rotateX of [-60, -12, 0, 60]) {
    for (const rotateY of [-60, 0, 18, 60]) {
      for (const distance of [0.65, 1, Math.hypot(4, 1)]) {
        const original = { rotateX, rotateY, distance };
        let pose = original;
        for (let i = 0; i < 100; i++) pose = cameraOrbit(cameraPosition(pose))!;
        expect(pose.rotateX).toBeCloseTo(rotateX, 10);
        expect(pose.rotateY).toBeCloseTo(rotateY, 10);
        expect(pose.distance).toBeCloseTo(distance, 10);
      }
    }
  }
  expect(cameraOrbit({ x: 0, y: 1, z: 0 })).toBeNull();
  expect(cameraOrbit({ x: Infinity, y: 0, z: 1 })).toBeNull();
  expect(cameraOrbit({ x: 0, y: 0, z: -1 })).toBeNull();
});

it('keeps aim, roll and lens during XYZ edits and rejects incompatible eye positions', () => {
  const camera = { ...defaultVirtualCamera(), targetX: 0.22, fov: 40, blur: 0.1 };
  const input = { ...pose, camera };
  const result = positionCamera(input, { x: 0.2, y: 0.1, z: 1 })!;
  expect(result).toMatchObject({
    rotateZ: 27,
    strength: 0.35,
    camera: { targetX: 0.22, fov: 40, blur: 0.1 },
  });
  expect(positionForPose(result).x).toBeCloseTo(0.2, 12);
  expect(positionForPose(result).y).toBeCloseTo(0.1, 12);
  expect(positionForPose(result).z).toBeCloseTo(1, 12);
  expect(positionCamera(input, { x: 0, y: 1, z: 0.18 })).toBeNull();
  expect(positionCamera(input, { x: 0, y: 0, z: 0.5 })).toBeNull();
  expect(positionCamera(input, { x: 1, z: 4.25 })).toBeNull();
  expect(input.camera.distance).toBe(1);
});

it('tracks a straight eye path and keeps intermediate keys editable at the nearest orbit', () => {
  const a = positionCamera(pose, { x: -0.5, y: 0.1, z: 1 })!;
  const b = positionCamera(pose, { x: 0.5, y: 0.3, z: 2 })!;
  const point = positionForPose(travelCamera(a, b, 0.25));
  expect(point.x).toBeCloseTo(-0.25, 12);
  expect(point.y).toBeCloseTo(0.15, 12);
  expect(point.z).toBeCloseTo(1.25, 12);
  const close = { ...a, rotateX: 60, rotateY: 60, camera: { ...a.camera, distance: 0.65 } };
  const reverse = { ...close, rotateX: -60, rotateY: -60 };
  for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const mid = travelCamera(close, reverse, t);
    expect(parseVirtualCamera(mid.camera)).toEqual(mid.camera);
    expect(positionCamera(mid, {})).not.toBeNull();
  }
});
