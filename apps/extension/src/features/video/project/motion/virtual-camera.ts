import { cameraFields, type VirtualCamera } from '@sniptale/runtime-contracts/video/spatial';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';

export type { VirtualCamera };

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
