import { expect, it } from 'vitest';
import { compoundBoundary } from './compound-geometry';
import type { CompoundPart, CompoundOperation } from './compound-shape';

const style = { stroke: '#048', fill: null, opacity: 1, strokeWidth: 2, shadow: null };
function square(x = 0, y = 0, size = 40): CompoundPart {
  return {
    kind: 'rectangle',
    id: String(x),
    name: 'Shape',
    style,
    width: size,
    height: size,
    skewX: 0,
    matrix: [1, 0, 0, 1, x, y],
  };
}

function contours(operation: CompoundOperation, ...parts: CompoundPart[]) {
  return compoundBoundary({ version: 1, operation, style, parts });
}

function area(loops: ReturnType<typeof contours>) {
  return loops?.reduce(
    (sum, loop) =>
      sum +
      loop.reduce((n, p, i) => {
        const next = loop[(i + 1) % loop.length]!;
        return n + (p.x * next.y - p.y * next.x) / 2;
      }, 0),
    0
  );
}

it('keeps only exposed boundaries including a reversed hole, touching edges and odd overlaps', () => {
  const a = square(),
    b = square(20),
    c = square(10),
    touch = square(40);
  expect(area(contours('union', a, b))).toBe(2400);
  expect(area(contours('intersect', a, b, c))).toBe(800);
  expect(area(contours('subtract', a, b, c))).toBe(400);
  expect(area(contours('xor', a, b, c))).toBe(1600);
  expect(area(contours('union', a, touch))).toBe(3200);
  const seam = contours('union', a, touch)!;
  expect(seam).toHaveLength(1);
  expect(seam[0]?.some((p, i, l) => p.x === 20 && l[(i + 1) % l.length]?.x === 20)).toBe(false);
  expect(contours('union', a, square(41))).toHaveLength(2);
  expect(area(contours('union', a, square(40, 40)))).toBe(3200);
  expect(contours('intersect', a, touch)).toEqual([]);
  expect(contours('intersect', a, square(41))).toEqual([]);
  expect(contours('subtract', a, a)).toEqual([]);
  expect(contours('xor', a, a)).toEqual([]);
  expect(contours('subtract', a, square(0, 0, 60))).toEqual([]);
  expect(contours('subtract', a, square(0, 0, 24))).toHaveLength(2);
  expect(area(contours('subtract', a, square(0, 0, 24)))).toBe(1024);
});

it('bounds curve error and calculation work while retaining sheared and mirrored legacy forms', () => {
  const a = square();
  const circle: CompoundPart = { ...a, kind: 'ellipse', matrix: [-2, 0, 0, 2, 100, 10] };
  const oval = contours('union', a, circle)!;
  expect(oval).toHaveLength(2);
  const n = Math.max(...oval.map((loop) => loop.length));
  expect(4 * 40 * (1 - Math.cos(Math.PI / n))).toBeLessThanOrEqual(0.1);
  expect(area(oval)).toBeGreaterThan(6600);
  const slanted = { ...circle, skewX: 18 };
  expect(contours('union', a, slanted)?.some((loop) => loop.length === 64)).toBe(true);
  const triangle: CompoundPart = { ...a, kind: 'triangle', matrix: [-1, 0, 0, 1, 80, 0] };
  expect(area(contours('union', a, triangle))).toBe(2400);
  const skew: CompoundPart = { ...a, kind: 'parallelogram', matrix: [0, 1, -1, 0, 80, 0] };
  expect(area(contours('union', a, skew))).toBeCloseTo(2848);
  expect(area(contours('union', a, { ...a, skewX: 18 }))).toBe(1600);
  expect(contours('union', a, { ...circle, width: 32768 })).toBeNull();
  expect(contours('union', a, { ...a, matrix: [1, 0, 0, 1, 131072, 0] })).toBeNull();
  expect(contours('union', ...Array.from({ length: 17 }, () => a))).toBeNull();
  const budget = { remaining: 128 };
  const shape = { version: 1, operation: 'union', style, parts: [a, a] } as const;
  expect(compoundBoundary({ ...shape, parts: [a, a] }, budget)).toHaveLength(1);
  expect(compoundBoundary({ ...shape, parts: [a, a] }, budget)).toBeNull();
});
