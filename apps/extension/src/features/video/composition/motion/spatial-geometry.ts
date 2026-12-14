import type { VirtualCamera } from '../../project/motion/virtual-camera';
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

/** A right-handed screen basis uses X right, Y down and positive view depth toward the recording. */
function viewDirection(camera: VirtualCamera, base: QuickEditRect) {
  const diagonal = Math.hypot(base.width, base.height);
  const x = ((camera.targetX - camera.x) * base.width) / diagonal;
  const y = ((camera.targetY - camera.y) * base.height) / diagonal;
  const distance = Math.hypot(x, y, camera.z);
  return { x, y, diagonal, distance };
}

/** The optical axis meets the recording at the authored target. The nearest corner stays in front:
 * the dot product along the view is at least (z² − 1/4) / distance for XY inside the window. */
function cameraProjection(
  base: QuickEditRect,
  target: QuickEditRect,
  camera: VirtualCamera
): QuickEditHomography {
  const { x, y, distance, diagonal } = viewDirection(camera, base);
  const horizontal = Math.hypot(x, camera.z);
  const focal =
    Math.hypot(target.width, target.height) / (2 * Math.tan((camera.fov * Math.PI) / 360));
  const scale = focal / (distance * diagonal);
  const cx = base.x + camera.targetX * base.width;
  const cy = base.y + camera.targetY * base.height;
  const tx = target.x + target.width / 2;
  const ty = target.y + target.height / 2;
  const g = x / (distance * distance * diagonal);
  const h = y / (distance * distance * diagonal);
  const i = 1 - g * cx - h * cy;
  const right = (scale * camera.z) / horizontal;
  const downX = (-scale * x * y) / (horizontal * distance);
  const downY = (scale * horizontal) / distance;
  return [
    right + tx * g,
    tx * h,
    tx * i - right * cx,
    downX + ty * g,
    downY + ty * h,
    ty * i - downX * cx - downY * cy,
    g,
    h,
    i,
  ];
}

/** Shared by WebGL and WebGPU. A signed offset preserves defocus even for a front view. */
export function spatialDepthPlane(frame: QuickEditSpatialFrame, window: QuickEditRect) {
  const camera = frame.camera;
  if (!camera) {
    const rotation = quickEditRotationMatrix(frame.rotation);
    return { x: rotation[6]!, y: rotation[7]!, offset: undefined };
  }
  const { x, y, distance, diagonal } = viewDirection(camera, window);
  return {
    x: x / distance,
    y: y / distance,
    offset:
      distance -
      camera.focusDistance -
      (camera.targetX * window.width * x + camera.targetY * window.height * y) /
        (diagonal * distance),
  };
}

/** Base window to zoomed, rotated window. Bounded inverse focal length keeps every corner in front. */
export function quickEditPlaneProjection(
  base: QuickEditRect,
  target: QuickEditRect,
  spatial: QuickEditSpatialFrame
): QuickEditHomography {
  if (spatial.camera) return cameraProjection(base, target, spatial.camera);
  const r = quickEditRotationMatrix(spatial.rotation);
  const scale = target.width / base.width;
  const cx = base.x + base.width / 2,
    cy = base.y + base.height / 2;
  const tx = target.x + target.width / 2,
    ty = target.y + target.height / 2;
  const focal = (0.7 * spatial.perspective) / Math.hypot(base.width, base.height);
  const g = -focal * r[6]!,
    h = -focal * r[7]!,
    i = 1 - g * cx - h * cy;
  return [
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
