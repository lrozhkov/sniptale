import { expect, it } from 'vitest';
import { editBackgroundKeys, parseBackgroundKeys, backgroundValues } from './background-keys';
import { hasSceneBackgroundMotion } from './background-motion';
import { hasWindowKeys, windowValues, placeSourceWindow } from './window-motion';

const layout = { padding: 40, cornerRadius: 8 };
const paint = { layout, color: '#112233ff' };
const output = { width: 1280, height: 720 };
const frame = { x: 64, y: 36, width: 1152, height: 648 };

it('places the decorated window about its center without changing the background paint clock', () => {
  const motion = editBackgroundKeys(paint, [
    { property: 'padding', at: 1, value: 20 },
    { property: 'padding', at: 3, value: 60 },
    { property: 'windowScale', at: 1, value: 50 },
    { property: 'offsetX', at: 1, value: -10 },
    { property: 'offsetY', at: 1, value: 5 },
    { property: 'cornerRadius', at: 1, value: 28 },
    { property: 'shadowIntensity', at: 1, value: 50 },
    { property: 'shadowColor', at: 1, value: '#000000' },
    { property: 'shadowColor', at: 3, value: '#ffffff' },
  ]);
  expect(hasWindowKeys(motion.keys)).toBe(true);
  expect(hasSceneBackgroundMotion(motion)).toBe(false);
  const values = windowValues(layout, motion.keys, 2);
  expect(values).toEqual({
    padding: 40,
    offsetX: -10,
    offsetY: 5,
    windowScale: 50,
    cornerRadius: 28,
    shadowIntensity: 50,
    shadowColor: '#808080ff',
  });
  expect(backgroundValues({ ...paint, motion }, 2)).toMatchObject(values);
  const placed = placeSourceWindow(frame, output, values, true);
  expect(placed.height).toBeCloseTo(320);
  expect(placed.width / placed.height).toBeCloseTo(16 / 9);
  expect(placed.x + placed.width / 2).toBeCloseTo(512);
  expect(placed.y + placed.height / 2).toBeCloseTo(396);
  expect(placeSourceWindow(frame, output, windowValues(layout), false)).toEqual(frame);
  expect(hasWindowKeys(undefined)).toBe(false);
});
it('constrains every channel and retains a visible pixel under extreme inset', () => {
  const k = { at: 0, id: 'p', value: 4096, transition: 'linear' };
  expect(parseBackgroundKeys({ offsetX: [k] })).toBeNull();
  expect(parseBackgroundKeys({ windowScale: [{ ...k, value: 0 }] })).toBeNull();
  expect(parseBackgroundKeys({ shadowColor: [k] })).toBeNull();
  const keys = parseBackgroundKeys({ padding: [k] })!;
  const placed = placeSourceWindow(frame, output, windowValues(layout, keys), true);
  expect(placed.width).toBeCloseTo(1);
  expect(placed.height).toBeGreaterThan(0);
});
