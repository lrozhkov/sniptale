import { expect, it } from 'vitest';
import {
  backgroundChannels,
  backgroundValues,
  editBackgroundKeys,
  parseBackgroundKeys,
  sampleBackgroundPaint,
} from './background-keys';
import { createSceneGradientBackground } from './background-gradient';
import { parseSceneBackgroundMotion } from './background-motion';
const paint = createSceneGradientBackground();
const preset = { mode: 'waves' as const, speed: 45, intensity: 23 };
const changes = [
  { property: 'angle', at: 3, value: 360 },
  { property: 'angle', at: 1, value: 0 },
  { property: 'firstColor', at: 1, value: '#000000' },
  { property: 'firstColor', at: 3, value: '#ffffff00' },
  { property: 'lastColor', at: 1, value: '#112233' },
] as const;
it('samples gradient endpoints and angle before the preset, preserves ids and holds outside the range', () => {
  const motion = editBackgroundKeys({ ...paint, motion: preset }, changes);
  const data = { ...paint, motion };
  expect(parseSceneBackgroundMotion(motion)).toEqual(motion);
  expect(sampleBackgroundPaint(paint, 1)).toBe(paint);
  expect(backgroundValues(data, 0).angle).toBe(0);
  expect(backgroundValues(data, 4).angle).toBe(360);
  expect(backgroundValues(data, 2)).toEqual({
    firstColor: '#80808080',
    lastColor: '#112233ff',
    angle: 180,
  });
  const frame = sampleBackgroundPaint(data, 2);
  expect(frame.motion).toEqual(preset);
  expect(frame.gradient.stops[0]!.id).toBe(paint.gradient.stops[0]!.id);
  const previous = motion.keys!.angle![0]!;
  const updated = editBackgroundKeys(data, [
    { property: 'angle', at: 1, value: 200, transition: 'hold' },
  ]);
  expect(updated.keys!.angle![0]!.id).toBe(previous.id);
  expect(backgroundValues({ ...paint, motion: updated }, 2).angle).toBe(200);
  expect(edited(data)).toEqual(motion.keys?.firstColor);
  function edited(input: typeof data) {
    return editBackgroundKeys(input, [{ property: 'angle', at: 1, value: null }]).keys?.firstColor;
  }
});
it('keeps dormant curves through paint switches and removes only the requested key', () => {
  const motion = editBackgroundKeys(paint, changes);
  const solid = { color: '#121212ff', motion };
  const added = editBackgroundKeys(solid, [
    { property: 'solidColor', at: 0.123, value: '#aabbcc' },
  ]);
  expect(backgroundValues({ ...solid, motion: added }, 3)).toEqual({ solidColor: '#aabbccff' });
  expect(
    editBackgroundKeys({ ...solid, motion: added }, [
      { property: 'solidColor', at: 0.123, value: null },
    ])
  ).toEqual(motion);
  expect(sampleBackgroundPaint(solid, 2).color).toBe(solid.color);
  expect(backgroundChannels({ motion })).toEqual([]);
  expect(() => editBackgroundKeys(solid, changes)).toThrow();
  expect(() => editBackgroundKeys(paint, [changes[0], changes[0]])).toThrow();
  expect(() => editBackgroundKeys(paint, [{ ...changes[0], value: null }])).toThrow();
  expect(() => editBackgroundKeys(paint, [{ ...changes[0], value: 361 }])).toThrow();
  const key = { at: 0, value: '#123456ff', id: 'one', transition: 'hold' };
  for (const value of [
    null,
    {},
    { fake: [key] },
    { angle: [key] },
    { solidColor: [] },
    { firstColor: [key], lastColor: [key] },
  ]) {
    expect(parseBackgroundKeys(value)).toBeNull();
    expect(parseSceneBackgroundMotion({ ...preset, keys: value })).toBeNull();
  }
});
