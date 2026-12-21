import {
  projectQuickEditPoint,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  reviewAnnotationClipContours,
  type ReviewAnnotationGeometry,
} from './annotation-effects-geometry';

type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };
type Polygon = readonly Point[];

/** Visible video window and later opaque video layers in CSS stage coordinates. */
export type CursorVisibility = { window: Polygon; covers: Polygon[] };

export function cursorRect({ x, y, width, height }: Rect) {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

export function projectCursorContour(points: Polygon, matrix: QuickEditHomography) {
  const result: Point[] = [];
  for (const point of points) {
    const next = projectQuickEditPoint(matrix, point);
    if (!next) return [];
    result.push(next);
  }
  return result;
}

function side(a: Point, b: Point, p: Point) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

function winding(points: Polygon) {
  let area = 0;
  for (let i = 1; i + 1 < points.length; i++) area += side(points[0]!, points[i]!, points[i + 1]!);
  return Math.sign(area);
}

// Projected video windows are convex. Mirroring reverses the interior half-plane.
export function clipCursorWindow(subject: Polygon, boundary: Polygon): Polygon {
  const direction = winding(boundary);
  if (!direction) return [];
  let points = subject;
  for (let i = 0; i < boundary.length && points.length; i++) {
    const a = boundary[i]!;
    const b = boundary[(i + 1) % boundary.length]!;
    if (a.x === b.x && a.y === b.y) continue;
    const clipped: Point[] = [];
    let last = points.at(-1)!;
    let from = direction * side(a, b, last);
    for (const point of points) {
      const to = direction * side(a, b, point);
      if (from < 0 !== to < 0) {
        const t = from / (from - to);
        clipped.push({ x: last.x + t * (point.x - last.x), y: last.y + t * (point.y - last.y) });
      }
      if (to >= 0) clipped.push(point);
      last = point;
      from = to;
    }
    points = clipped;
  }
  return points;
}

export function cursorWindow(geometry: ReviewAnnotationGeometry, matrix: QuickEditHomography) {
  const { window, crop } = reviewAnnotationClipContours(geometry);
  const viewport = cursorRect({ x: 0, y: 0, ...geometry.viewport });
  const visible = clipCursorWindow(window, viewport);
  return projectCursorContour(crop ? clipCursorWindow(visible, crop) : visible, matrix);
}

function contains(points: Polygon, point: Point) {
  const direction = winding(points);
  return (
    !!direction &&
    points.every((a, i) => direction * side(a, points[(i + 1) % points.length]!, point) >= 0)
  );
}

export function visibleCursorPoint(visibility: CursorVisibility, point: Point) {
  return (
    contains(visibility.window, point) && !visibility.covers.some((cover) => contains(cover, point))
  );
}
