import { expect, it } from 'vitest';
import { createValueDragMotion, dragStepsPerPixel } from './value-drag-motion';

const point = (clientX: number, clientY: number) => ({
  clientX,
  clientY,
  shiftKey: false,
  altKey: false,
});

it('preserves clicks and ignores diagonal drift until the drag direction is clear', () => {
  const move = createValueDragMotion(point(0, 0), 1);
  expect(move(point(3, 0))).toBeNull();
  expect(move(point(5, 5))).toBeNull();
  expect(move(point(6, 9))).toBe(-9);
  expect(move(point(7, 4))).toBe(5);
});

it('continues vertically at a horizontal screen edge without a jump on the turn', () => {
  const move = createValueDragMotion(point(0, 0), 1);
  expect(move(point(20, 0))).toBe(20);
  expect(move(point(20, -10))).toBe(0);
  expect(move({ ...point(20, -15), shiftKey: true })).toBe(1);
  expect(move({ ...point(20, -13), altKey: true })).toBe(-10);
});

it('scales percent steps by range and limits the rate for large time spans', () => {
  expect(dragStepsPerPixel({ min: 0, max: 100, unit: '%' })).toBe(0.4);
  expect(dragStepsPerPixel({ min: 0, max: 10, unit: '%' })).toBe(0.1);
  expect(dragStepsPerPixel({ min: 0, max: 3600, step: 0.01, unit: 's' })).toBe(1);
});
