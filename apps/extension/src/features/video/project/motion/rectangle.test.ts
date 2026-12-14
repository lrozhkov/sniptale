import { expect, it } from 'vitest';
import {
  parseRectangleKeys,
  rectangleTransform,
  sampleRectangle,
  validNativeRectangle,
} from './rectangle';

const base = {
  x: 0.1,
  y: 0.25,
  width: 0.4,
  height: 0.5,
  fill: '#112233ff',
  rotation: 15,
  opacity: 1,
  radius: 12,
};
const a = { id: 'a', at: 0, value: 0, transition: 'linear' } as const;
const b = { id: 'b', at: 2, value: 1, transition: 'hold' } as const;

it('samples sparse shape motion and preserves the authored box under full frame', () => {
  const keys = parseRectangleKeys(
    {
      opacity: [a, b],
      fill: [
        { ...a, id: 'c', value: '#000000ff' },
        { ...b, id: 'd', value: '#ffffffff' },
      ],
    },
    2
  )!;
  const motion = { fullFrame: false, keys };
  expect(sampleRectangle(base, { fullFrame: false }, 0)).toBe(base);
  expect(sampleRectangle(base, motion, 1)).toEqual({ ...base, opacity: 0.5, fill: '#808080ff' });
  for (const plane of [
    { width: 1920, height: 1080 },
    { width: 720, height: 1280 },
  ]) {
    const full = sampleRectangle(base, { ...motion, fullFrame: true }, 1);
    expect(rectangleTransform(full, plane)).toEqual({
      ...plane,
      x: 0,
      y: 0,
      opacity: 0.5,
      rotation: 0,
    });
    expect(full.radius).toBe(0);
    expect(sampleRectangle(base, motion, 2)).toMatchObject({
      width: 0.4,
      rotation: 15,
      radius: 12,
    });
  }
});

it('refuses foreign, duplicate, malformed and out-of-range keys before use', () => {
  const rectangle = { id: 'shape', enabled: true, fullFrame: false, duration: 2 };
  expect(validNativeRectangle(rectangle)).toBe(true);
  expect(validNativeRectangle({ ...rectangle, dormant: true, keys: { opacity: [a, b] } })).toBe(
    true
  );
  for (const keys of [
    null,
    {},
    [],
    { opacity: [] },
    { opacity: [a, b], x: [a] },
    { width: [a] },
    { fill: [a] },
    { id: [a] },
    { constructor: [a] },
    { opacity: [{ ...a, at: 3 }] },
  ]) {
    expect(validNativeRectangle({ ...rectangle, keys })).toBe(false);
  }
  for (const invalid of [
    null,
    { ...rectangle, duration: Infinity },
    { ...rectangle, id: '' },
    { ...rectangle, dormant: false },
    { ...rectangle, foreign: true },
  ])
    expect(validNativeRectangle(invalid)).toBe(false);
});
