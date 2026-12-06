// @vitest-environment jsdom

import { expect, it, vi } from 'vitest';
import { clampMarkerOffset, clampMarkerOffsetForRect } from './position';

function createTarget(): Element {
  const target = document.createElement('div');
  const rect = DOMRect.fromRect({ height: 40, width: 80, x: 100, y: 100 });
  Object.defineProperty(target, 'getBoundingClientRect', {
    configurable: true,
    value: vi.fn(() => rect),
  });
  document.body.append(target);
  return target;
}

it('keeps a dragged marker within a small corridor around its target', () => {
  const target = createTarget();

  expect(clampMarkerOffset(target, { x: 10_000, y: 10_000 })).toEqual({ x: 28, y: 44 });
  expect(clampMarkerOffset(target, { x: -10_000, y: -10_000 })).toEqual({ x: -84, y: -4 });
  expect(target.getBoundingClientRect).toHaveBeenCalledTimes(2);
});

it('clamps an offset against a pre-measured rect without reading DOM geometry again', () => {
  expect(
    clampMarkerOffsetForRect({ height: 40, width: 80, x: 100, y: 100 }, { x: 10_000, y: 10_000 })
  ).toEqual({ x: 28, y: 44 });
  expect(
    clampMarkerOffsetForRect({ height: 40, width: 80, x: 100, y: 100 }, { x: -10_000, y: -10_000 })
  ).toEqual({ x: -84, y: -4 });
});
