import { expect, it } from 'vitest';
import { buildDrawingStrokeOutline } from './freehand';

it('rounds a fast circle sampled at wide intervals for pencil and marker previews', () => {
  const radius = 60;
  const samples = Array.from({ length: 9 }, (_, index) => {
    const angle = (index * Math.PI) / 4;
    return { x: 100 + Math.cos(angle) * radius, y: 100 + Math.sin(angle) * radius, t: index * 4 };
  });
  const midpointAngle = Math.PI / 8;
  for (const dynamicWidth of [false, true]) {
    for (const preview of [false, true]) {
      const outline = buildDrawingStrokeOutline(samples, 2, {
        dynamicWidth,
        preview,
        smoothingLevel: preview ? 4 : 10,
      });
      const midpointRadius = Math.max(
        ...outline
          .filter((point) => {
            const angle = Math.atan2(point.y - 100, point.x - 100);
            return Math.abs(angle - midpointAngle) < Math.PI / 48;
          })
          .map((point) => Math.hypot(point.x - 100, point.y - 100))
      );
      expect(midpointRadius).toBeGreaterThan(preview ? 58.5 : 59);
    }
  }
});

it('preserves an intentional right-angle corner', () => {
  const corner = buildDrawingStrokeOutline(
    [
      { x: 0, y: 0, t: 0 },
      { x: 40, y: 0, t: 4 },
      { x: 40, y: 40, t: 8 },
    ],
    2,
    { dynamicWidth: false, smoothingLevel: 10 }
  );
  expect(corner.some((point) => Math.hypot(point.x - 40, point.y) < 4)).toBe(true);
});

it('fills both sides of a thick pencil turn when the pointer slows down', () => {
  for (const direction of [-1, 0, 1]) {
    const samples = Array.from({ length: 31 }, (_, i) => ({
      x: (direction * 20 * (i - 15)) / 15,
      y: Math.abs(i - 15) * 10,
      t: 10 * i + (i >= 15 ? 200 : 0) + (i > 15 ? 200 : 0),
    }));
    for (const preview of [true, false]) {
      const outline = buildDrawingStrokeOutline(samples, 64, { dynamicWidth: true, preview });
      // Canvas fills a point when its signed ray crossings do not cancel.
      for (let y = 10; y <= 18; y += 1) {
        for (let x = -12; x <= 12; x += 1) {
          let winding = 0;
          let a = outline[outline.length - 1]!;
          for (const b of outline) {
            if (a.y > y !== b.y > y && a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y) > x) {
              winding += a.y > y ? 1 : -1;
            }
            a = b;
          }
          expect(winding, `preview=${preview} pixel=(${x},${y})`).not.toBe(0);
        }
      }
    }
  }
});

it('starts a broad pencil stroke without a full-size dab or a jump on first motion', () => {
  for (const interval of [2, 80]) {
    const samples = Array.from({ length: 41 }, (_, i) => ({ x: i * 2, y: 0, t: i * interval }));
    const diameter = (count: number) => {
      const points = buildDrawingStrokeOutline(samples.slice(0, count), 64, { dynamicWidth: true });
      return 2 * Math.max(...points.map(({ y }) => Math.abs(y)));
    };
    expect(diameter(1)).toBeLessThan(25);
    for (let count = 2; count <= 9; count += 1) {
      expect(Math.abs(diameter(count) - diameter(count - 1))).toBeLessThan(3);
    }
    if (interval === 80) expect(diameter(samples.length)).toBeGreaterThan(60);
  }
});
