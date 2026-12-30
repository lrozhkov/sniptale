import {
  getDrawingEllipsePoints,
  getDrawingShapePoints,
  type DrawingPoint as Position,
  type DrawingShapeObject,
} from '../../drawing/public';
import type { CompoundPart, CompoundShape, CompoundOperation as Operation } from './compound-shape';

type Segment = { a: Position; b: Position };
type Interval = { start: number; end: number; side: number; index: number };

function convexEdges(points: Position[]): Segment[] {
  let area = 0;
  let previous = points.at(-1)!;
  for (const point of points) {
    area += previous.x * point.y - previous.y * point.x;
    previous = point;
  }
  if (area < 0) points = points.toReversed();
  return points.map((a, i) => ({ a, b: points[(i + 1) % points.length]! }));
}

// A line meets a convex polygon in one interval. A shared edge occupies just one side.
function cover(segment: Segment, polygon: Segment[], index: number, precision: number) {
  const { a, b } = segment;
  let start = 0,
    end = 1,
    side = 0;
  for (const { a: origin, b: point } of polygon) {
    const x = point.x - origin.x,
      y = point.y - origin.y;
    const first = x * (a.y - origin.y) - y * (a.x - origin.x);
    const last = x * (b.y - origin.y) - y * (b.x - origin.x);
    const error = precision * (Math.abs(x) + Math.abs(y));
    if (first < -error && last < -error) return null;
    if (Math.abs(first) <= error && Math.abs(last) <= error) {
      side = Math.sign(x * (b.x - a.x) + y * (b.y - a.y));
    } else if (first < -error) {
      start = Math.max(start, first / (first - last));
    } else if (last < -error) {
      end = Math.min(end, first / (first - last));
    }
    if (start >= end) return null;
  }
  return { start, end, side, index };
}

function inside(operation: Operation, count: number, total: number, base: boolean) {
  switch (operation) {
    case 'union':
      return count > 0;
    case 'intersect':
      return count === total;
    case 'subtract':
      return base && count === 1;
    case 'xor':
      return count % 2 !== 0;
  }
}

function orientation(
  operation: Operation,
  total: number,
  owner: number,
  intervals: Interval[],
  at: number
) {
  let left = 1,
    right = 0,
    baseLeft = owner === 0,
    baseRight = false;
  for (const { start, end, side, index } of intervals) {
    if (at < start || at > end) continue;
    if (side >= 0) {
      left++;
      if (index === 0) baseLeft = true;
    }
    if (side <= 0) {
      right++;
      if (index === 0) baseRight = true;
    }
  }
  return (
    Number(inside(operation, left, total, baseLeft)) -
    Number(inside(operation, right, total, baseRight))
  );
}

function splitEdge(
  segment: Segment,
  owner: number,
  polygons: Segment[][],
  op: Operation,
  precision: number,
  add: (a: Position, b: Position) => void
) {
  const { a, b } = segment;
  const intervals: Interval[] = [];
  const cuts = [0, 1];
  for (const [index, polygon] of polygons.entries()) {
    if (owner === index) continue;
    const interval = cover(segment, polygon, index, precision);
    if (!interval) continue;
    intervals.push(interval);
    if (interval.start > 0) cuts.push(interval.start);
    if (interval.end < 1) cuts.push(interval.end);
  }
  cuts.sort((x, y) => x - y);
  const position = (t: number) => ({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
  for (let i = 1; i < cuts.length; i++) {
    const start = cuts[i - 1]!,
      end = cuts[i]!;
    if (end <= start) continue;
    const side = orientation(op, polygons.length, owner, intervals, (start + end) / 2);
    if (side > 0) add(position(start), position(end));
    if (side < 0) add(position(end), position(start));
  }
}

function turn(a: Position, b: Position, c: Position) {
  const x = b.x - a.x,
    y = b.y - a.y;
  return Math.atan2(x * (c.y - b.y) - y * (c.x - b.x), x * (c.x - b.x) + y * (c.y - b.y));
}

function contours(outgoing: Map<Position, Set<Position>>) {
  const loops: Position[][] = [];
  for (const [origin, links] of outgoing) {
    while (links.size) {
      const loop: Position[] = [];
      let at = origin;
      do {
        const choices = outgoing.get(at);
        if (!choices?.size) return null;
        const previous = loop.at(-1);
        let next = choices.values().next().value!;
        if (previous && choices.size > 1) {
          for (const point of choices)
            if (turn(previous, at, point) > turn(previous, at, next)) next = point;
        }
        choices.delete(next);
        loop.push(at);
        at = next;
      } while (at !== origin);
      if (loop.length < 3) return null;
      loops.push(loop);
    }
  }
  return loops;
}

function boundary(input: Position[][], operation: Operation) {
  // Intersection points calculated from two different edges must share a vertex.
  // Scale by coordinate precision, never by a fixed distance in screen pixels.
  let max = 1;
  for (const polygon of input)
    for (const point of polygon) max = Math.max(max, Math.abs(point.x), Math.abs(point.y));
  const precision = max * Number.EPSILON * 512;
  const vertices = new Map<string, Position>();
  const outgoing = new Map<Position, Set<Position>>();
  function vertex(point: Position) {
    const x = Math.round(point.x / precision),
      y = Math.round(point.y / precision);
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = y - 1; j <= y + 1; j++) {
        const known = vertices.get(i + ',' + j);
        if (known) return known;
      }
    vertices.set(x + ',' + y, point);
    return point;
  }
  function add(a: Position, b: Position) {
    const from = vertex(a),
      to = vertex(b);
    if (from === to) return;
    let edges = outgoing.get(from);
    if (!edges) {
      edges = new Set<Position>();
      outgoing.set(from, edges);
    }
    edges.add(to);
  }
  const polygons = input.map(convexEdges);
  for (const [index, polygon] of polygons.entries())
    for (const segment of polygon) splitEdge(segment, index, polygons, operation, precision, add);
  return contours(outgoing);
}

/** Reserve space before allocating polygons or comparing their edges. */
function edgeCount(part: CompoundPart) {
  if (part.kind !== 'ellipse') return part.kind === 'triangle' ? 3 : 4;
  // The drawing adapter uses a 64-vertex Polygon for sheared ellipses.
  if (part.skewX) return 64;
  const [a, b, c, d] = part.matrix;
  const radius = Math.hypot(part.width * Math.hypot(a, b), part.height * Math.hypot(c, d)) / 2;
  // Bound chord error to 0.1 px at 4x export. Include all four extrema.
  const angle = Math.acos(1 - Math.min(1, 0.025 / radius));
  return Math.max(12, 4 * Math.ceil(Math.PI / (4 * angle)));
}

function polygon(part: CompoundPart, count: number) {
  const shape: DrawingShapeObject = {
    kind: part.kind,
    id: part.id,
    color: part.style.stroke,
    width: part.style.strokeWidth,
    bounds: { x: 0, y: 0, width: part.width, height: part.height },
    // Fabric Rect does not project the historical drawing's shear.
    skewX: part.kind === 'rectangle' ? 0 : part.skewX,
  };
  const points =
    shape.kind === 'ellipse' ? getDrawingEllipsePoints(shape, count) : getDrawingShapePoints(shape);
  const x = points.map((p) => p.x),
    y = points.map((p) => p.y);
  const cx = (Math.min(...x) + Math.max(...x)) / 2;
  const cy = (Math.min(...y) + Math.max(...y)) / 2;
  const [a, b, c, d, e, f] = part.matrix;
  return points.map((p) => ({
    x: a * (p.x - cx) + c * (p.y - cy) + e,
    y: b * (p.x - cx) + d * (p.y - cy) + f,
  }));
}

/** Test the primitive itself. Overlapping rectangular bounds alone do not identify a part. */
export function containsCompoundPoint(part: CompoundPart, point: Position, padding: number) {
  const count = edgeCount(part);
  if (!Number.isFinite(count) || count > 2048) return false;
  const edges = convexEdges(polygon(part, count));
  return edges.every(({ a, b }) => {
    const dx = b.x - a.x,
      dy = b.y - a.y;
    return dx * (point.y - a.y) - dy * (point.x - a.x) >= -padding * Math.hypot(dx, dy);
  });
}

/** Null denotes a failed or excessive calculation. No rings denotes a valid empty result. */
export function compoundBoundary(shape: CompoundShape, budget = { remaining: 20_000 }) {
  const sizes = shape.parts.map(edgeCount);
  const edges = sizes.reduce((n, size) => n + size, 0);
  // Crossings increase with the number of operands even for short polygons.
  const cost = Math.max(edges, shape.parts.length * 64);
  if (!Number.isFinite(edges) || edges > 2048 || shape.parts.length > 16 || cost > budget.remaining)
    return null;
  budget.remaining -= cost;
  const polygons = shape.parts.map((part, i) => polygon(part, sizes[i]!));
  for (const points of polygons) {
    if (points.some((p) => !(Math.abs(p.x) <= 131072 && Math.abs(p.y) <= 131072))) return null;
  }
  return boundary(polygons, shape.operation);
}
