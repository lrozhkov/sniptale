import { expect, it } from 'vitest';
import {
  changeNativeRectangle,
  localRectanglePose,
  nativeRectangleValues,
  parseRectangleKeys,
  rectangleTransform,
  sampleRectangle,
  validNativeRectangle,
  validRectangleOuterTransform,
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

it('applies one outer pose after independent curves and retains it when the last key is removed', () => {
  const plane = { width: 800, height: 400 };
  const outer = { x: 0.8, y: -0.5, rotation: 90, scale: 1.5, aspect: 2 };
  const previous = {
    duration: 3,
    enabled: true,
    id: 'motion',
    fullFrame: false,
    outer,
    keys: { x: [{ ...a, value: 0.25 }] },
  };
  const target = {
    rectangle: previous,
    transform: rectangleTransform(base, plane),
    style: { fillColor: base.fill, borderRadius: base.radius },
  };
  const frame = nativeRectangleValues(target, plane, 0);
  expect(
    changeNativeRectangle(target, plane, { property: 'x', at: 1, value: 3, previous })
  ).toBeNull();
  expect(frame.x + frame.width / 2).toBeCloseTo(0.8 - (1.5 * 0.5) / 2, 12);
  expect(frame.y + frame.height / 2).toBeCloseTo(-0.5 + 1.5 * 0.45 * 2, 12);
  expect(frame).toMatchObject({ rotation: 105, radius: 18 });
  const local = localRectanglePose(frame, outer);
  expect(local.x).toBeCloseTo(0.25, 12);
  expect(local.y).toBeCloseTo(base.y, 12);
  const result = changeNativeRectangle(target, plane, {
    property: 'x',
    at: 0,
    value: null,
    previous,
  })!;
  expect(result.rectangle).not.toHaveProperty('keys');
  expect(result.transform.x).toBe(200);
  expect(nativeRectangleValues(result, plane, 0)).toEqual(frame);
});

it('rejects invalid post-animation transforms and bounds independently timed extrema', () => {
  const outer = { x: 0.7, y: -0.5, rotation: 90, scale: 1, aspect: 2 };
  const motion = { duration: 3, enabled: true, id: 'm', fullFrame: false, outer };
  expect(validNativeRectangle(motion)).toBe(true);
  expect(validRectangleOuterTransform(outer, { ...base, keys: { x: [a, b] } })).toBe(true);
  expect(
    validRectangleOuterTransform(outer, { ...base, keys: { x: [a, { ...b, value: 3 }] } })
  ).toBe(false);
  for (const change of [{ scale: 0 }, { aspect: NaN }, { rotation: 361 }, { y: 100 }, { z: 0 }])
    expect(validNativeRectangle({ ...motion, outer: { ...outer, ...change } })).toBe(false);
  expect(validNativeRectangle({ ...motion, headSize: 321 })).toBe(false);
});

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

it('retains the last sampled live value and rejects invalid or stale channel edits', () => {
  const live = {
    sourceX: 0.2,
    sourceY: 0.3,
    sourceWidth: 0.4,
    sourceHeight: 0.2,
    shadow: 0.25,
    assetId: 'a',
    sourceInstanceId: 'i',
  };
  const plane = { width: 800, height: 600 };
  const previous = {
    duration: 3,
    enabled: true,
    fullFrame: false,
    id: 'm',
    live,
    keys: { sourceX: [{ ...a, value: 0.35 }] },
  };
  const target = {
    rectangle: previous,
    transform: rectangleTransform(base, plane),
    style: { fillColor: base.fill, borderRadius: base.radius },
  };
  const edit = { property: 'sourceX', value: null, at: 0, previous } as const;
  const result = changeNativeRectangle(target, plane, edit);
  expect(result?.rectangle.live.sourceX).toBe(0.35);
  expect(result?.rectangle).not.toHaveProperty('keys');
  expect(changeNativeRectangle(result!, plane, edit)).toBeNull();
  expect(
    changeNativeRectangle(target, plane, { ...edit, property: 'fill', value: '#ffaabbff' })
  ).toBeNull();
  const { live: _live, keys: _keys, ...plain } = previous;
  expect(
    changeNativeRectangle({ ...target, rectangle: plain }, plane, {
      ...edit,
      previous: plain,
      value: 0.1,
    })
  ).toBeNull();
  const pinned = { ...previous, fullFrame: true };
  expect(
    changeNativeRectangle({ ...target, rectangle: pinned }, plane, {
      ...edit,
      previous: pinned,
      property: 'x',
      value: 0,
    })
  ).toBeNull();
  expect(
    changeNativeRectangle({ ...target, rectangle: pinned }, plane, {
      ...edit,
      previous: pinned,
      value: 0.15,
    })?.rectangle.keys.sourceX[0]?.value
  ).toBe(0.15);
  const invalid = { ...previous, keys: { sourceX: [{ ...a, value: 0.99 }] } };
  expect(
    changeNativeRectangle({ ...target, rectangle: invalid }, plane, { ...edit, previous: invalid })
  ).toBeNull();
});

it('retimes a retained key and refuses replay or crossing its neighbour', () => {
  const plane = { width: 800, height: 600 };
  const previous = { duration: 3, enabled: true, fullFrame: false, id: 'm', keys: { x: [a, b] } };
  const target = {
    rectangle: previous,
    transform: rectangleTransform(base, plane),
    style: { fillColor: base.fill, borderRadius: base.radius },
  };
  const edit = { property: 'x', value: 1, at: 2, previous, moveTo: 1.8 } as const;
  const result = changeNativeRectangle(target, plane, edit);
  expect(result?.rectangle.keys.x).toEqual([a, { ...b, at: 1.8 }]);
  expect(changeNativeRectangle(result!, plane, edit)).toBeNull();
  expect(changeNativeRectangle(target, plane, { ...edit, moveTo: 0 })).toBeNull();
});

it('changes cubic endpoint speeds in Native and preserves them through value updates', () => {
  const plane = { width: 800, height: 600 };
  const previous = {
    duration: 3,
    id: 'motion',
    enabled: true,
    fullFrame: false,
    keys: { x: [a, b] },
  };
  const target = {
    rectangle: previous,
    transform: rectangleTransform(base, plane),
    style: { fillColor: base.fill, borderRadius: base.radius },
  };
  const edit = { property: 'x' as const, at: 0, value: 0, previous };
  const result = changeNativeRectangle(target, plane, { ...edit, speed: { start: 0, end: 2 } })!;
  expect(result.rectangle.keys.x[0]).toMatchObject({ id: 'a', easeWeights: [0, 1, 0] });
  const next = changeNativeRectangle(result, plane, {
    ...edit,
    value: 0.1,
    previous: result.rectangle,
  })!;
  expect(next.rectangle.keys.x[0]).toMatchObject({ id: 'a', value: 0.1, easeWeights: [0, 1, 0] });
  expect(changeNativeRectangle(result, plane, { ...edit, speed: { start: 1, end: 0 } })).toBeNull();
  expect(changeNativeRectangle(target, plane, { ...edit, speed: { start: 2, end: 1 } })).toBeNull();
});
