import { perspectiveScale } from '@sniptale/runtime-contracts/video/spatial';
import type {
  CameraSpatialFrame as QuickEditSpatialFrame,
  SpatialQuaternion as SpatialQuaternion,
} from '../../project/motion/spatial';
import type { CameraSpatialRect as QuickEditRect } from '../../project/motion/spatial';

export type QuickEditHomography = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

/** Scale around the rectangle center in its existing coordinate units. */
export function scaleQuickEditRectAboutCenter(
  rect: QuickEditRect,
  scale: number
): QuickEditHomography {
  return [
    scale,
    0,
    (rect.x + rect.width / 2) * (1 - scale),
    0,
    scale,
    (rect.y + rect.height / 2) * (1 - scale),
    0,
    0,
    1,
  ];
}

/** Union rectangle starts and ends without normalizing signed sizes or rounding. */
export function unionQuickEditRects(rects: readonly QuickEditRect[]): QuickEditRect {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) - x,
    height: Math.max(...rects.map((rect) => rect.y + rect.height)) - y,
  };
}

/** Row-major rotation matrix, shared by geometry and the depth shader. */
export function quickEditRotationMatrix([x, y, z, w]: SpatialQuaternion) {
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  ];
}

/** Shared by WebGL and WebGPU. A signed offset preserves defocus even for a front view. */
export function spatialDepthPlane(frame: QuickEditSpatialFrame, window: QuickEditRect) {
  const camera = frame.camera;
  if (!camera || frame.manualFocus) {
    const rotation = quickEditRotationMatrix(frame.rotation);
    return { x: rotation[6]!, y: rotation[7]!, offset: undefined };
  }
  const rotation = quickEditRotationMatrix(frame.rotation);
  const x = -rotation[6]! || 0;
  const y = -rotation[7]! || 0;
  return {
    x,
    y,
    offset:
      camera.distance -
      camera.focusDistance -
      (camera.targetX * window.width * x + camera.targetY * window.height * y) /
        Math.hypot(window.width, window.height),
  };
}

/** One projection for all poses. Strength runs from orthographic to the usable perspective. */
export function quickEditPlaneProjection(
  base: QuickEditRect,
  target: QuickEditRect,
  spatial: QuickEditSpatialFrame
): QuickEditHomography {
  const { camera } = spatial;
  const r = quickEditRotationMatrix(spatial.rotation);
  const diagonal = Math.hypot(base.width, base.height);
  const scale = camera
    ? Math.hypot(target.width, target.height) /
      (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.distance * diagonal)
    : target.width / base.width;
  const cx = base.x + base.width * (camera?.targetX ?? 0.5);
  const cy = base.y + base.height * (camera?.targetY ?? 0.5);
  const tx = target.x + target.width / 2;
  const ty = target.y + target.height / 2;
  // Reserve positive depth at the nearest corner even when the eye leaves the window.
  const nearest = camera
    ? (r[6]! * base.width * (r[6]! > 0 ? 1 - camera.targetX : -camera.targetX) +
        r[7]! * base.height * (r[7]! > 0 ? 1 - camera.targetY : -camera.targetY)) /
      diagonal
    : 0;
  const focal =
    (perspectiveScale * spatial.perspective) /
    (diagonal * Math.max(camera?.distance ?? 1, nearest + 0.01));
  const g = -focal * r[6]!,
    h = -focal * r[7]!,
    i = 1 - g * cx - h * cy;
  const projection: QuickEditHomography = [
    scale * r[0]! + tx * g,
    scale * r[1]! + tx * h,
    tx * i - scale * (r[0]! * cx + r[1]! * cy),
    scale * r[3]! + ty * g,
    scale * r[4]! + ty * h,
    ty * i - scale * (r[3]! * cx + r[4]! * cy),
    g,
    h,
    i,
  ];
  if (!spatial.fitWindow || !(base.width > 0 && base.height > 0)) return projection;
  // Keep the cell centre stationary. A single uniform scale preserves perspective
  // and guarantees the projected edges stay inside the layer raster.
  const x = base.x + base.width / 2;
  const y = base.y + base.height / 2;
  let extent = 1;
  for (const u of [base.x, base.x + base.width]) {
    for (const v of [base.y, base.y + base.height]) {
      const corner = projectQuickEditPoint(projection, { x: u, y: v });
      if (!corner) return projection;
      extent = Math.max(
        extent,
        (2 * Math.abs(corner.x - x)) / base.width,
        (2 * Math.abs(corner.y - y)) / base.height
      );
    }
  }
  if (extent <= 1) return projection;
  const fit = 1 / extent;
  return multiplyQuickEditProjections(
    [fit, 0, x * (1 - fit), 0, fit, y * (1 - fit), 0, 0, 1],
    projection
  );
}

/** Inverse pointer projection; null denotes a degenerate or behind-camera point. */
export function projectQuickEditPoint(
  matrix: QuickEditHomography,
  point: { x: number; y: number }
) {
  const [a, b, c, d, e, f, g, h, i] = matrix;
  const w = g * point.x + h * point.y + i;
  if (!Number.isFinite(w) || w <= 1e-8) return null;
  return { x: (a * point.x + b * point.y + c) / w, y: (d * point.x + e * point.y + f) / w };
}

/** Inverts the planar projection without DOMMatrix or runtime dependencies. */
export function invertQuickEditProjection(m: QuickEditHomography): QuickEditHomography | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(determinant) < 1e-9) return null;
  return [
    (e * i - f * h) / determinant,
    (c * h - b * i) / determinant,
    (b * f - c * e) / determinant,
    (f * g - d * i) / determinant,
    (a * i - c * g) / determinant,
    (c * d - a * f) / determinant,
    (d * h - e * g) / determinant,
    (b * g - a * h) / determinant,
    (a * e - b * d) / determinant,
  ];
}

/** CSS uses the same projective map for interactive sharp content overlays. */
export function quickEditProjectionCss(m: QuickEditHomography) {
  const [a, b, c, d, e, f, g, h, i] = m;
  return `matrix3d(${a},${d},0,${g},${b},${e},0,${h},0,0,1,0,${c},${f},0,${i})`;
}

/** Compose projective maps in application order: right first, then left. */
export function multiplyQuickEditProjections(
  a: QuickEditHomography,
  b: QuickEditHomography
): QuickEditHomography {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

/** Use the same reference and camera zoom frames for ordinary and sharp spatial captures. */
export function resolveSpatialCameraRenderFrames(
  camera: { viewportX: number; viewportY: number; scale: number },
  base: QuickEditRect,
  scale: number
) {
  return {
    base: {
      x: base.x * scale,
      y: base.y * scale,
      width: base.width * scale,
      height: base.height * scale,
    },
    target: {
      x: (base.x - camera.viewportX) * camera.scale * scale,
      y: (base.y - camera.viewportY) * camera.scale * scale,
      width: base.width * camera.scale * scale,
      height: base.height * camera.scale * scale,
    },
  };
}
