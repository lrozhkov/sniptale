import {
  cameraPresets,
  perspectiveFields,
  type CameraPreset,
  cameraFields,
  type VirtualCamera,
} from '@sniptale/runtime-contracts/video/spatial';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';

export type { VirtualCamera };

export interface CameraDepthOfField {
  enabled: boolean;
  mode: 'area' | 'depth';
  x: number;
  y: number;
  width: number;
  softness: number;
  strength: number;
}

export interface CameraPerspective {
  travel?: true;
  camera?: VirtualCamera;
  enabled: boolean;
  rotateX: number;
  rotateY: number;
  rotateZ: number;
  strength: number;
}

export const cameraAxes = Object.keys(cameraFields) as (keyof VirtualCamera)[];

export function defaultVirtualCamera(): VirtualCamera {
  const result = {} as VirtualCamera;
  for (const field of cameraAxes) result[field] = cameraFields[field].initial;
  return result;
}

export function parseVirtualCamera(raw: unknown): VirtualCamera | null {
  if (!isRecord(raw) || Object.keys(raw).length !== cameraAxes.length) return null;
  const result = defaultVirtualCamera();
  for (const key of cameraAxes) {
    const { min, max } = cameraFields[key];
    const value = raw[key];
    if (
      !Object.hasOwn(raw, key) ||
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < min ||
      value > max
    )
      return null;
    result[key] = value;
  }
  return result;
}

/** One interpolated pose projects both endpoints. Interpolate the angle, never a second lens value. */
export function interpolateVirtualCamera(
  a: VirtualCamera,
  b: VirtualCamera,
  t: number
): VirtualCamera {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const result = { ...a };
  for (const key of cameraAxes) result[key] = a[key] + (b[key] - a[key]) * t;
  return result;
}

/** Diagonal focal length on a 36 × 24 mm virtual sensor. */
export function focalLengthMm(fov: number) {
  return Math.hypot(36, 24) / (2 * Math.tan((fov * Math.PI) / 360));
}

/** Expand once at authoring time. The ordinary Focus clock drives both holds and the move. */
export function cameraPresetKeys(
  pose: CameraPerspective,
  preset: CameraPreset,
  depthOfField?: CameraDepthOfField
) {
  const camera = pose.camera ?? defaultVirtualCamera();
  if (!cameraPresets.includes(preset)) throw new Error('invalid-spatial');
  const wide = defaultVirtualCamera();
  const detail = { ...camera, fov: Math.min(39, camera.fov) };
  let start = wide;
  let end = detail;
  if (preset === 'return') {
    start = detail;
    end = wide;
  } else if (preset === 'shift') {
    // Keep the viewing direction as the lens and its target travel together.
    const delta = camera.targetX > 0.5 ? -0.12 : 0.12;
    const move = (amount: number) => ({
      ...detail,
      targetX: camera.targetX + amount,
    });
    start = move(0);
    end = move(delta);
  }
  const key = (at: number, lens: VirtualCamera) => ({
    id: crypto.randomUUID(),
    family: '3d' as const,
    ...(depthOfField ? { depthOfField: { ...depthOfField } } : {}),
    at,
    perspective: { ...pose, enabled: true, camera: lens },
  });
  return [{ ...key(0.2, start), transition: 'ease-in-out' as const }, key(0.8, end)];
}

/** Eye coordinates relative to the aim point, in decorated window diagonals. */
export interface CameraPosition {
  x: number;
  y: number;
  z: number;
}

interface CameraOrbit {
  rotateX: number;
  rotateY: number;
  distance: number;
}

const radians = Math.PI / 180;

/** Orbit the target at a constant distance. Roll does not change the eye position. */
export function cameraPosition({ rotateX, rotateY, distance }: CameraOrbit): CameraPosition {
  const x = rotateX * radians;
  const y = rotateY * radians;
  const radius = Math.cos(y) * distance;
  return { x: -Math.sin(y) * distance, y: Math.sin(x) * radius, z: Math.cos(x) * radius };
}

/** The positive Z hemisphere makes the inverse unique even at the outer tilt limits. */
export function cameraOrbit(position: CameraPosition): CameraOrbit | null {
  const { x, y, z } = position;
  if (![x, y, z].every(Number.isFinite) || z <= 0) return null;
  const radius = Math.hypot(y, z);
  const distance = Math.hypot(x, radius);
  const rotateX = Math.atan2(y, z) / radians;
  const rotateY = Math.atan2(-x, radius) / radians;
  if (!Number.isFinite(distance)) return null;
  return { rotateX, rotateY, distance };
}

/** Discard only round-off at a bound, never a requested change outside the camera envelope. */
function atLimit(value: number, field: { min: number; max: number }) {
  const tolerance = 8 * Number.EPSILON * Math.max(1, Math.abs(value));
  if (value < field.min - tolerance || value > field.max + tolerance) return null;
  return Math.max(field.min, Math.min(field.max, value));
}

export function positionForPose(pose: CameraPerspective) {
  return cameraPosition({ ...pose, distance: pose.camera?.distance ?? 1 });
}

export function positionCamera(pose: CameraPerspective, change: Partial<CameraPosition>) {
  const orbit = cameraOrbit({ ...positionForPose(pose), ...change });
  if (!orbit) return null;
  const rotateX = atLimit(orbit.rotateX, perspectiveFields.rotateX);
  const rotateY = atLimit(orbit.rotateY, perspectiveFields.rotateY);
  const distance = atLimit(orbit.distance, cameraFields.distance);
  if (rotateX === null || rotateY === null || distance === null) return null;
  return {
    ...pose,
    travel: true as const,
    rotateX,
    rotateY,
    camera: { ...(pose.camera ?? defaultVirtualCamera()), distance },
  };
}

/** Roll that keeps a horizontal line in the image level for a given viewing direction. */
function levelRoll({ x, y, z }: CameraPosition) {
  return Math.atan2(-x * y, Math.hypot(x, y, z) * z) / radians;
}

/** A straight dolly interpolates eye coordinates, not two endpoint angles. */
export function travelCamera(a: CameraPerspective, b: CameraPerspective, t: number) {
  const from = positionForPose(a);
  const to = positionForPose(b);
  const mix = (x: number, y: number) => x + (y - x) * t;
  const eye = { x: mix(from.x, to.x), y: mix(from.y, to.y), z: mix(from.z, to.z) };
  const orbit = cameraOrbit(eye)!;
  // A chord between two valid eyes can cross the near sphere or leave the tilt cone.
  // Follow the boundary there so that a sampled pose remains a legal editable key.
  const limit = perspectiveFields.rotateY.max;
  const rotateY = Math.max(-limit, Math.min(limit, orbit.rotateY));
  const rotateX = Math.max(-limit, Math.min(limit, orbit.rotateX));
  const distance = Math.min(
    cameraFields.distance.max,
    Math.max(cameraFields.distance.min, orbit.distance)
  );
  const sampled = cameraPosition({ rotateX, rotateY, distance });
  const left = a.rotateZ - levelRoll(from);
  const right = b.rotateZ - levelRoll(to);
  const delta = ((right - left + 540) % 360) - 180;
  const lens = interpolateVirtualCamera(
    a.camera ?? defaultVirtualCamera(),
    b.camera ?? defaultVirtualCamera(),
    t
  );
  return {
    enabled: true,
    rotateX,
    rotateY,
    rotateZ: ((levelRoll(sampled) + left + t * delta + 540) % 360) - 180,
    strength: mix(a.enabled ? a.strength : b.strength, b.enabled ? b.strength : a.strength),
    camera: { ...lens, distance },
    travel: true as const,
  };
}
