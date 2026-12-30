import { expect, it } from 'vitest';
import type { CompoundPart } from './compound-shape';
import { isLayerMask, layerMaskBoundary, type LayerMask } from './layer-mask';

const shape: CompoundPart = {
  id: 'oval',
  name: 'Oval',
  kind: 'ellipse',
  width: 16,
  height: 12,
  skewX: 0,
  style: { stroke: '#000', strokeWidth: 0, opacity: 0, fill: null, shadow: null },
  matrix: [1, 0, 0, 1, 16, 12],
};
const mask: LayerMask = {
  version: 1,
  kind: 'vector',
  enabled: true,
  inverted: false,
  linked: true,
  feather: 0,
  shape,
};

it('limits portable masks to a bounded shape, settings and invertible transform', () => {
  expect(isLayerMask(mask)).toBe(true);
  expect(isLayerMask({ ...mask, enabled: false, feather: 64 })).toBe(true);
  for (const extra of [
    { kind: 'pixel' },
    { version: 2 },
    { enabled: 1 },
    { inverted: 0 },
    { linked: null },
    { feather: 65 },
    { feather: -1 },
    { feather: NaN },
    { id: 'borrowed' },
    { shape: null },
  ])
    expect(isLayerMask({ ...mask, ...extra })).toBe(false);
  for (const extra of [
    { matrix: [0, 0, 0, 1, 0, 0] },
    { matrix: [1, 0, 0, 1, 0, Infinity] },
    { name: 'blob:id' },
    { id: 'data:a' },
    { src: 'blob:private' },
    { objects: [] },
    { width: 0 },
  ])
    expect(isLayerMask({ ...mask, shape: { ...shape, ...extra } })).toBe(false);
});
it('maps the final outline once independent of appearance and shares the geometry budget', () => {
  const changed = { ...shape, style: { ...shape.style, opacity: 1, strokeWidth: 45 } };
  expect(layerMaskBoundary(shape)).toEqual(layerMaskBoundary(changed));
  const compound = {
    id: 'root',
    name: 'Root',
    matrix: [-1, 0, 0, 1, 4, 0] as CompoundPart['matrix'],
    compound: {
      version: 1 as const,
      operation: 'union' as const,
      style: shape.style,
      parts: [shape, { ...shape, id: 'second' }],
    },
  };
  expect(isLayerMask({ ...mask, shape: compound })).toBe(true);
  expect(isLayerMask({ ...mask, shape: { ...compound, id: '', matrix: [1] } })).toBe(false);
  expect(layerMaskBoundary(compound)?.[0]?.every((p) => p.x < 0)).toBe(true);
  expect(layerMaskBoundary(compound, { remaining: 1 })).toBeNull();
  expect(layerMaskBoundary({ ...compound, matrix: [1, 0, 0, 1, 131072, 0] })).toBeNull();
});
