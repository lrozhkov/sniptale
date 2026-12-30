import { textFontSize } from '../../features/video/review/annotation-effects/text-appearance';
import type { ReviewAnnotationEffectTransform } from '../../features/video/review/annotation-effects/types';
import type { BoxGrip } from './preview-selection';

type Point = { x: number; y: number };
type Size = { width: number; height: number };
type Modifiers = { ctrlKey: boolean; shiftKey: boolean };

export function rotationAt(
  before: number,
  center: Point,
  start: Point,
  point: Point,
  keys?: Modifiers
) {
  const angle =
    before +
    Math.atan2(point.y - center.y, point.x - center.x) -
    Math.atan2(start.y - center.y, start.x - center.x);
  const radians = Math.atan2(Math.sin(angle), Math.cos(angle));
  if (!keys || keys.ctrlKey) return radians;
  const step = ((keys.shiftKey ? 15 : 45) * Math.PI) / 180;
  const snap = Math.round(radians / step) * step;
  const tolerance = (5 * Math.PI) / 180 + Number.EPSILON * 4;
  return keys.shiftKey || Math.abs(snap - radians) <= tolerance ? snap : radians;
}

/** Project the pointer displacement on the diagonal, keeping the opposite corner fixed. */
export function uniformScaleAt(anchor: Point, corner: Point, start: Point, point: Point) {
  const dx = corner.x - anchor.x,
    dy = corner.y - anchor.y;
  const lengthSquared = dx * dx + dy * dy;
  return lengthSquared
    ? 1 + ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared
    : 1;
}

export function shapePose(
  frame: ReviewAnnotationEffectTransform,
  plane: Size,
  grip: BoxGrip,
  start: Point,
  point: Point,
  connector: boolean,
  keys?: Modifiers
) {
  const width = frame.width * plane.width,
    height = frame.height * plane.height;
  const cx = frame.x * plane.width + width / 2,
    cy = frame.y * plane.height + height / 2;
  const angle = (frame.rotation * Math.PI) / 180;
  if (grip === 'rotate') {
    return { rotation: (rotationAt(angle, { x: cx, y: cy }, start, point, keys) * 180) / Math.PI };
  }
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  const dx = point.x - start.x,
    dy = point.y - start.y;
  const x = [-1, 1, 1, -1, 0, 1, 0, -1][grip]!;
  const y = [-1, -1, 1, 1, -1, 0, 1, 0][grip]!;
  if (connector) {
    const vx = width * cos + dx * x,
      vy = width * sin + dy * x;
    const length = Math.hypot(vx, vy);
    if (length < 1) return {};
    return {
      x: (cx + dx / 2 - length / 2) / plane.width,
      y: frame.y + dy / (2 * plane.height),
      width: length / plane.width,
      rotation: (Math.atan2(vy, vx) * 180) / Math.PI,
    };
  }
  // Resolve the drag in local axes. Move the center by half the rotated size change.
  let w = Math.max(1, width + x * (cos * dx + sin * dy));
  let h = Math.max(1, height + y * (cos * dy - sin * dx));
  if (keys?.shiftKey && x && y) {
    const scale = Math.abs(w / width - 1) > Math.abs(h / height - 1) ? w / width : h / height;
    w = width * scale;
    h = height * scale;
  }
  const u = (x * (w - width)) / 2,
    v = (y * (h - height)) / 2;
  return {
    x: (cx + u * cos - v * sin - w / 2) / plane.width,
    y: (cy + u * sin + v * cos - h / 2) / plane.height,
    width: w / plane.width,
    height: h / plane.height,
  };
}

/** Rotate around measured ink, including off-center and left-aligned text. */
export function rotateTitle(
  transform: ReviewAnnotationEffectTransform,
  plane: Size,
  corners: Point[],
  rotation: number,
  offset?: Point
) {
  // Single-object rotation keeps the existing slide or loop direction.
  const x = (corners[0]!.x + corners[2]!.x) / 2 - (offset?.x ?? 0);
  const y = (corners[0]!.y + corners[2]!.y) / 2 - (offset?.y ?? 0);
  const dx = (transform.x + transform.width / 2) * plane.width - x;
  const dy = (transform.y + transform.height / 2) * plane.height - y;
  const cos = Math.cos(rotation - transform.rotation),
    sin = Math.sin(rotation - transform.rotation);
  return {
    ...transform,
    rotation,
    x: (x + dx * cos - dy * sin) / plane.width - transform.width / 2,
    y: (y + dx * sin + dy * cos) / plane.height - transform.height / 2,
  };
}

export function textPose(
  transform: ReviewAnnotationEffectTransform,
  fontSize: number,
  plane: Size,
  corners: Point[],
  grip: BoxGrip,
  start: Point,
  point: Point,
  keys?: Modifiers,
  offset?: Point
) {
  if (grip === 'rotate') {
    const center = {
      x: (corners[0]!.x + corners[2]!.x) / 2,
      y: (corners[0]!.y + corners[2]!.y) / 2,
    };
    return {
      transform: rotateTitle(
        transform,
        plane,
        corners,
        rotationAt(transform.rotation, center, start, point, keys),
        offset
      ),
    };
  }
  const anchor = corners[(grip + 2) % 4]!;
  const ratio = uniformScaleAt(anchor, corners[grip]!, start, point);
  const scale = Math.min(
    textFontSize.max / fontSize,
    16 / transform.width,
    16 / transform.height,
    Math.max(textFontSize.min / fontSize, ratio)
  );
  return {
    fontSize: fontSize * scale,
    transform: {
      ...transform,
      x: transform.x * scale + ((1 - scale) * anchor.x) / plane.width,
      y: transform.y * scale + ((1 - scale) * anchor.y) / plane.height,
      width: transform.width * scale,
      height: transform.height * scale,
    },
  };
}
