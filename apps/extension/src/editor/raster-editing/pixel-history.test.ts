import { expect, it } from 'vitest';
import {
  captureRasterPixelChange,
  createRasterPixelHistory,
  replayRasterPixelChange,
} from './pixel-history';
import type { RasterPixelData } from './pixels';

function image(width: number, height: number): RasterPixelData {
  return {
    width,
    height,
    color: new Uint8ClampedArray(width * height * 4),
    visibility: null,
    key: null,
  };
}

it('keeps only changed tiles and reverses every plane at clipped image edges', () => {
  const before = image(67, 65);
  before.color.set([55, 66, 77, 0], 0);
  const after = {
    ...before,
    color: before.color.slice(),
    visibility: new Uint8Array(67 * 65).fill(255),
    key: new Uint8ClampedArray(67 * 65 * 4),
  };
  after.color.set([12, 34, 56, 0], 0);
  after.visibility[67 * 65 - 1] = 10;
  after.key.set([120, 11, 72, 10], (67 * 65 - 1) * 4);
  const change = captureRasterPixelChange(before, after, { x: 0, y: 0, width: 67, height: 65 });
  expect(change?.tiles).toHaveLength(2);
  expect(change?.byteLength).toBeLessThan(before.color.byteLength);
  expect(replayRasterPixelChange(before, change!, 'redo')).toEqual(after);
  expect(replayRasterPixelChange(after, change!, 'undo')).toEqual(before);
  expect(after.visibility.at(-1)).toBe(10);
});

it('ignores a no-op even when a brush allocated a default visibility plane', () => {
  const before = image(40, 40);
  const after = { ...before, visibility: new Uint8Array(1600).fill(255) };
  expect(captureRasterPixelChange(before, after, { x: 0, y: 0, width: 40, height: 40 })).toBeNull();
});

it('bounds retained bytes, moves the root forward, and branches only after a real edit', () => {
  const before = image(32, 32);
  const history = createRasterPixelHistory(before, { maxBytes: 8192, maxActions: 3 });
  const bounds = { x: 0, y: 0, width: 32, height: 32 };
  function write(value: number) {
    const source = history.current();
    const color = source.color.slice();
    color[0] = value;
    return history.push({ ...source, color }, bounds);
  }
  for (const value of [1, 2, 3]) expect(write(value)).toBe(true);
  expect(history.getState()).toEqual({ index: 2, size: 3, retainedBytes: 8192 });
  expect(history.capture().baseline.color[0]).toBe(1);
  expect(history.seek(0)).toBe(true);
  expect(history.current().color[0]).toBe(1);
  expect(write(1)).toBe(false);
  expect(history.getState().size).toBe(3);
  expect(history.seek(2)).toBe(true);
  expect(history.current().color[0]).toBe(3);
  expect(history.seek(1)).toBe(true);
  expect(write(5)).toBe(true);
  expect(history.seek(0)).toBe(true);
  expect(history.current().color[0]).toBe(1);
  expect(history.seek(2)).toBe(true);
  expect(history.current().color[0]).toBe(5);
});
