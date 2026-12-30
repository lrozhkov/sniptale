import { it, expect } from 'vitest';
import {
  changeRectangleKey,
  createReviewRectangle,
  editRectangleKeys,
  parseReviewShape,
} from './shape';
import { layerStyleSchema } from './layer-style';
import { createReviewAnnotationTextClip } from './text-animation';
import { parseReviewAnnotationEffect, parseTextClip } from './validation';

it('admits masks on text and effects while rejecting self references and shape combinations', () => {
  const text = createReviewAnnotationTextClip('title', 'Caption', 0, 3, 0);
  const effect = {
    id: 'effect',
    snapshotId: 'snapshot',
    enabled: true,
    start: 0,
    end: 3,
    attachment: 'viewport',
    transform: text.transform,
    controls: {},
    order: 1,
  };
  const mask = { sourceId: 'matte', inverted: true, feather: 8 };
  for (const [clip, parse] of [
    [text, parseTextClip],
    [effect, parseReviewAnnotationEffect],
  ] as const) {
    expect(parse({ ...clip, layerStyle: {} })).toStrictEqual(clip);
    const styled = { ...clip, graphicTrack: null, layerStyle: { mask } };
    expect(parse(styled)).toStrictEqual(styled);
    expect(parse({ ...styled, graphicTrack: 'constructor' })).toBeNull();
    for (const layerStyle of [
      { mask: { ...mask, sourceId: clip.id } },
      { combine: { sourceId: 'matte', operation: 'union' } },
      { mask, extra: true },
    ]) {
      expect(parse({ ...clip, layerStyle })).toBeNull();
    }
  }
});

it('rejects invalid pixels, modes, self references and multiple operations', () => {
  const shape = createReviewRectangle(0, 5, 0);
  const mask = { sourceId: 'source', inverted: false, feather: 4 };
  const combine = { sourceId: 'source', operation: 'subtract' };
  for (const layerStyle of [
    { blend: 'bright' },
    { mask, combine },
    { mask: { ...mask, sourceId: shape.id } },
    { mask: { ...mask, feather: 65 } },
    { mask: { ...mask, feather: -1 } },
    { combine: { ...combine, operation: 'cut' } },
  ]) {
    expect(parseReviewShape({ ...shape, layerStyle })).toBeNull();
  }
  expect(layerStyleSchema.parse({ blend: 'overlay', mask })).toEqual({ blend: 'overlay', mask });
  expect(parseReviewShape({ ...shape, layerStyle: { combine } })?.layerStyle).toEqual({ combine });
});

it('accepts geometry operations only on independent filled shapes', () => {
  const shape = createReviewRectangle(0, 5, 0);
  const combine = { sourceId: 'other', operation: 'xor' };
  const layerStyle = { combine };
  for (const candidate of [
    { ...shape, kind: 'line', strokeWidth: 4 },
    createReviewRectangle(0, 5, 0, true),
  ]) {
    expect(parseReviewShape(candidate)).not.toBeNull();
    expect(parseReviewShape({ ...candidate, layerStyle })).toBeNull();
  }
  expect(parseReviewShape({ ...shape, kind: 'ellipse', layerStyle })?.layerStyle).toEqual(
    layerStyle
  );
  expect(
    parseReviewShape({ ...shape, layerStyle: { combine: { ...combine, sourceId: shape.id } } })
  ).toBeNull();
  for (const graphicTrack of ['constructor', 'prototype', '__proto__', 2]) {
    expect(parseReviewShape({ ...shape, graphicTrack, layerStyle })).toBeNull();
  }
  for (const invalid of [
    { binding: 'invalid' },
    { binding: 'timeline', visualAnchor: [] },
    { keys: 42 },
    { kind: 'line' },
    { strokeWidth: 1 },
    { kind: 'ellipse', fullFrame: true },
    { end: 0 },
    { id: 'constructor' },
    { id: 'prototype' },
    { id: '__proto__' },
    { start: -1 },
    { end: 86401 },
    { order: 0.1 },
    { enabled: 1 },
    { fullFrame: 0 },
    { x: Infinity },
    { y: NaN },
    { height: -1 },
    { fill: 'invalid' },
    { width: -1 },
    { opacity: 2 },
    { rotation: Infinity },
    { radius: -1 },
  ]) {
    expect(parseReviewShape({ ...shape, ...invalid, layerStyle })).toBeNull();
  }
});

it('preserves a mask through key edits and rejects broken edits without changing the source', () => {
  const layerStyle = { mask: { sourceId: 'matte', feather: 8, inverted: false } };
  const base = { ...createReviewRectangle(0, 4, 0), layerStyle };
  const point = { property: 'x' as const, at: 1, value: 0.25 };
  const keyed = editRectangleKeys(base, [point]);
  const key = keyed.keys!.x![0]!;
  expect(() => editRectangleKeys(base, [point, point])).toThrow('invalid-shape-key');
  expect(() => changeRectangleKey(keyed, 'layerStyle', key.id, null)).toThrow('invalid-shape-key');
  expect(() => changeRectangleKey(keyed, 'x', 'unknown', null)).toThrow('missing-item');
  expect(() => changeRectangleKey(keyed, 'x', key.id, {})).toThrow('invalid-shape-key');
  expect(() => changeRectangleKey(keyed, 'x', key.id, { ...key, at: 10 })).toThrow('invalid-shape');
  expect(changeRectangleKey(keyed, 'x', key.id, null)).toEqual({ ...base, x: point.value });
  expect(keyed.layerStyle).toEqual(layerStyle);
  expect(keyed.keys!.x).toEqual([key]);
});

it('restores an unstyled shape after the last operation is removed', () => {
  const shape = createReviewRectangle(0, 4, 0);
  expect(parseReviewShape({ ...shape, layerStyle: {} })).not.toHaveProperty('layerStyle');
});
