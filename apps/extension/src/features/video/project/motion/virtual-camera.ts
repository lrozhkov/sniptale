import {
  cameraPresets,
  type CameraPreset,
  cameraFields,
  type VirtualCamera,
} from '@sniptale/runtime-contracts/video/spatial';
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

/** Expand once at authoring time. The ordinary Focus clock drives both holds and the move. */
export function cameraPresetKeys(camera: VirtualCamera, preset: CameraPreset) {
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
      x: Math.max(0, Math.min(1, camera.x + amount)),
      targetX: camera.targetX + amount,
    });
    start = move(0);
    end = move(delta);
  }
  const key = (at: number, pose: VirtualCamera) => ({
    id: crypto.randomUUID(),
    family: '3d' as const,
    at,
    perspective: { enabled: true as const, camera: pose },
  });
  return [{ ...key(0.2, start), transition: 'ease-in-out' as const }, key(0.8, end)];
}
