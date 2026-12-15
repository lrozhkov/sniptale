import { expect, it } from 'vitest';
import {
  animationElapsed,
  localAnimationClock,
  validAnimationClock,
} from '../effect-instance/timing';
import { sliceClipPlaybackWindow } from '../timeline/rate';
import { buildReviewTimeMap } from '../../review/timeline';
import {
  anchorReviewVisualSource,
  projectReviewVisualAnchor,
  resolveReviewVisualAnchorTime,
} from '../../review/visual-anchor';
import {
  propertyEasings,
  isPropertyEasing,
  editablePropertyKey,
  duplicatePropertyKeys,
  interpolateNumber,
  interpolatePoint,
  lerpHexRgba,
  speedWeights,
  keySpeed,
  parsePropertyKeys,
  propertyKeyAtOrBefore,
  removePropertyKey,
  sampleProperty,
  slicePropertyKeys,
  type PropertyKey,
} from './property-keys';

const scalar = {
  accepts: (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value),
  interpolate: interpolateNumber,
};
const keys: PropertyKey<number>[] = [
  { id: 'a', at: 1, value: 0, transition: 'ease-in-out' },
  { id: 'b', at: 5, value: 1, transition: 'hold' },
  { id: 'c', at: 6, value: 2, transition: 'linear' },
  { id: 'd', at: 7, value: 3, transition: 'hold' },
];

it('holds both edges and uses the left key until the exact next time', () => {
  expect(sampleProperty(7, undefined, 0, scalar)).toBe(7);
  expect(sampleProperty(7, keys.slice(0, 1), 5, scalar)).toBe(0);
  expect(
    [0, 1, 2, 5, 5.99999, 6, 6.25, 8].map((at) => sampleProperty(7, keys, at, scalar))
  ).toEqual([0, 0, 0.15625, 1, 1, 2, 2.25, 3]);
  expect(interpolatePoint({ x: 1, y: 0 }, { x: 0, y: 1 }, 0.25)).toEqual({ x: 0.75, y: 0.25 });
  expect(lerpHexRgba('#0000ffff', '#ff000000', 0.5)).toBe('#80008080');
});

it('rejects invalid time, identity, value and interpolation before sampling', () => {
  expect(parsePropertyKeys(keys, 7, scalar)).toEqual(keys);
  for (const patch of [
    { id: 'a' },
    { id: ' ' },
    { at: -1 },
    { at: 1 },
    { at: NaN },
    { at: 8 },
    { transition: 'bounce' },
    { value: Infinity },
    { extra: true },
  ]) {
    expect(parsePropertyKeys([keys[0], { ...keys[1], ...patch }], 7, scalar)).toBeNull();
  }
  const discrete = { accepts: scalar.accepts };
  expect(parsePropertyKeys(keys, 7, discrete)).toBeNull();
  expect(parsePropertyKeys([keys[1]], 7, discrete)).toEqual([keys[1]]);
  expect(propertyKeyAtOrBefore(keys, 5)).toBe(1);
});

it('duplicates with fresh identities and keeps the visible value on last deletion', () => {
  const copy = duplicatePropertyKeys(keys);
  expect(new Set([...keys, ...copy].map((key) => key.id)).size).toBe(8);
  expect(removePropertyKey(5, copy, copy[0]!.id).keys).toEqual(copy.slice(1));
  expect(removePropertyKey(5, [copy[0]!], copy[0]!.id)).toEqual({ base: 0 });
  expect(() => removePropertyKey(5, copy, 'a')).toThrow('missing-key');
  expect(copy).toHaveLength(4);
});

it('samples the same authored phase through speed, cut, a restored Native clock and a split', () => {
  const anchor = anchorReviewVisualSource({ start: 0, end: 7 });
  const map = buildReviewTimeMap(7, [
    {
      id: 's',
      kind: 'speed',
      start: 1,
      end: 3,
      requestedStart: 1,
      requestedEnd: 3,
      rate: 2,
      audio: 'speed',
    },
    { id: 'c', kind: 'cut', start: 3, end: 4, requestedStart: 3, requestedEnd: 4 },
  ]);
  const projection = { slices: projectReviewVisualAnchor(anchor, map), duration: 7 };
  const animationClock: unknown = JSON.parse(JSON.stringify(localAnimationClock(projection, 0)));
  if (!validAnimationClock(animationClock)) throw new Error('invalid-clock');
  const clip = { startTime: 0, duration: 5, animationClock };
  const right = {
    ...clip,
    startTime: 1.5,
    duration: 3.5,
    playbackWindow: sliceClipPlaybackWindow(clip, 1.5),
  };
  for (const [at, expected] of [
    [1.5, 2],
    [1.999, 2.998],
    [2, 4],
    [2.25, 4.25],
  ] as const) {
    const gallery = resolveReviewVisualAnchorTime(anchor, map, at)!;
    const native = animationElapsed(right, at)!;
    expect(gallery).toBeCloseTo(expected, 9);
    expect(native).toBeCloseTo(expected, 9);
    expect(sampleProperty(0, keys, native, scalar)).toBeCloseTo(
      sampleProperty(0, keys, gallery, scalar),
      9
    );
  }
});

it('retains the original phases across two trims, split edges and held gaps', () => {
  const sample = (curve: PropertyKey<number>[], t: number) => sampleProperty(0, curve, t, scalar);
  for (const [start, end] of [
    [0, 0.5],
    [1, 3],
    [3, 7],
    [1.25, 4.5],
    [3.5, 6.5],
    [5, 6],
    [6.5, 7],
    [8, 9],
  ] as const) {
    const first = slicePropertyKeys(keys, start, end, scalar);
    expect(parsePropertyKeys(first, end - start, scalar)).toEqual(first);
    const second = slicePropertyKeys(first, 0.1, end - start - 0.1, scalar);
    for (let i = 0; i <= 32; i++) {
      const t = ((end - start) * i) / 32;
      expect(sample(first, t)).toBeCloseTo(sample(keys, start + t), 9);
      if (t >= 0.1 && t <= end - start - 0.1)
        expect(sample(second, t - 0.1)).toBeCloseTo(sample(keys, start + t), 9);
    }
  }
  expect(() => slicePropertyKeys(keys, 1, 1, scalar)).toThrow('invalid-key-range');
  for (const easeWeights of [[-1, 1], [0.2, 0.2], [1, 0.5], [0, Infinity], [0, 1, 2], null])
    expect(parsePropertyKeys([{ ...keys[0], easeWeights }], 7, scalar)).toBeNull();
  expect(parsePropertyKeys([{ ...keys[1], easeWeights: [0, 1] }], 7, scalar)).toBeNull();
});

it('normalizes even a subnormal retained smooth interval', () => {
  expect(
    parsePropertyKeys([{ ...keys[0], easeWeights: [0, Number.MIN_VALUE, 0] }], 5, scalar)
  ).toBeNull();
  expect(
    parsePropertyKeys([{ ...keys[0], easeWindow: [0, Number.MIN_VALUE] }], 5, scalar)
  ).toBeNull();
  const parsed = parsePropertyKeys(
    [{ ...keys[0], easeWeights: [0, 1, Number.MIN_VALUE] }, keys[1]],
    5,
    scalar
  )!;
  expect(sampleProperty(0, parsed, 3, scalar)).toBeCloseTo(0.25, 9);
  expect(sampleProperty(0, slicePropertyKeys(parsed, 1, 3, scalar), 1, scalar)).toBeCloseTo(
    0.0625,
    9
  );
});

it('selects the nearest editing key within one microsecond and prefers exact positions', () => {
  const keys = [{ at: 0.1 }, { at: 0.1000004 }];
  expect(editablePropertyKey(keys, 0.1000004)).toBe(keys[1]);
  expect(editablePropertyKey(keys, 0.1000003)).toBe(keys[1]);
  expect(editablePropertyKey(keys, 0.0999992)).toBe(keys[0]);
  expect(editablePropertyKey(keys, 0.100002)).toBeUndefined();
  expect(editablePropertyKey(undefined, 0)).toBeUndefined();
});

it('keeps normalized Bézier speeds and phase through successive cuts', () => {
  for (const [start, end] of [
    [0, 0],
    [1, 1],
    [0.2, 1.3],
    [2, 0],
    [0, 2],
    [0.55, 0.12],
  ] as const) {
    const first = { ...keys[0]!, easeWeights: speedWeights({ start, end }) };
    const decoded = keySpeed(first)!;
    expect(decoded.start).toBeCloseTo(start, 12);
    expect(decoded.end).toBeCloseTo(end, 12);
    const full = [first, keys[1]!];
    const cut = slicePropertyKeys(slicePropertyKeys(full, 1.25, 4.75, scalar), 0.25, 3, scalar);
    for (const at of [0, 0.25, 1.45, 2, 2.75]) {
      const t = (at + 0.5) / 4;
      const progress = start * t * (1 - t) ** 2 + (3 - end) * t * t * (1 - t) + t ** 3;
      expect(sampleProperty(0, cut, at, scalar)).toBeCloseTo(progress, 9);
    }
  }
  expect(keySpeed(keys[1]!)).toBeNull();
  expect(keySpeed(keys[2]!)).toEqual({ start: 1, end: 1 });
  expect(() => speedWeights({ start: 2, end: 1 })).toThrow('invalid-key-speed');
});

it('publishes the accepted property transitions without coercion', () => {
  expect(propertyEasings).toEqual(['linear', 'ease-in-out', 'hold']);
  expect(propertyEasings.every(isPropertyEasing)).toBe(true);
  for (const candidate of [null, '', 'ease', 'LINEAR', ['linear'], false])
    expect(isPropertyEasing(candidate)).toBe(false);
});
