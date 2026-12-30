import { expect, it } from 'vitest';
import { acceptsCanvasVersion, inspectCanvasContent } from './canvas-content';
import { resolveEditorCanvasFormat } from './guards';
import type { CompoundPart } from './compound-shape';
import type { LayerMask } from './layer-mask';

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
const image = {
  type: 'Image',
  sniptaleType: 'image',
  sniptaleRole: 'annotation',
  sniptaleId: 'layer',
  sniptaleLayerMask: mask,
};
const group = (child: unknown) => ({ type: 'Group', sniptaleType: 'group', objects: [child] });
it('bounds all retained coverage before decoding, including hidden nested layers', () => {
  const masked = (id: string, height: number) => ({
    ...image,
    sniptaleId: id,
    sniptaleLayerMask: {
      ...mask,
      kind: 'pixel',
      enabled: false,
      shape: {
        matrix: shape.matrix,
        bitmap: { width: 10000, height, sniptaleLayerMaskData: 'sniptale-asset:shared' },
      },
    },
  });
  const canvas = { objects: [masked('photo', 5000), group(masked('second', 5000))] };
  const dual = {
    ...masked('photo', 5000),
    sniptaleFilterMask: masked('photo', 5000).sniptaleLayerMask,
  };
  expect(acceptsCanvasVersion({ objects: [dual] }, 8)).toBe(true);
  expect(inspectCanvasContent({ objects: [dual, masked('overflow', 1)] })).toBeNull();
  expect(acceptsCanvasVersion(canvas, 7)).toBe(true);
  expect(acceptsCanvasVersion(canvas, 6)).toBe(false);
  expect(inspectCanvasContent({ objects: [...canvas.objects, masked('overflow', 1)] })).toBeNull();
});

it('reserves level eight only for linked filter masks and shares both mask budgets', () => {
  const filter = { ...mask, enabled: false, shape: { ...shape, id: 'copy' } };
  const canvas = (value: unknown) => ({ objects: [{ ...image, sniptaleFilterMask: value }] });
  expect(resolveEditorCanvasFormat(canvas(filter), undefined)).toEqual({ version: 8 });
  expect(acceptsCanvasVersion(canvas(filter), 7)).toBe(false);
  for (const invalid of [mask, { ...filter, linked: false }, { ...filter, kind: 'unknown' }])
    expect(inspectCanvasContent(canvas(invalid))).toBeNull();
});

it('requires version six even for disabled masks and reverts when the last one is removed', () => {
  const source = { ...image, sniptaleType: 'source-image', sniptaleRole: 'source' };
  for (const owner of [
    source,
    image,
    group({ ...image, sniptaleLayerMask: { ...mask, enabled: false } }),
  ]) {
    const canvas = { objects: [owner] };
    expect(resolveEditorCanvasFormat(canvas, undefined)).toEqual({ version: 6 });
    for (const version of [2, 3, 4, 5, 6, 7])
      expect(acceptsCanvasVersion(canvas, version)).toBe(version === 6);
  }
  expect(acceptsCanvasVersion({ objects: [] }, 6)).toBe(false);
  expect(resolveEditorCanvasFormat({ objects: [] }, {})).toEqual({ version: 2 });
});
it('rejects hidden nodes, duplicate identities and invalid image owners', () => {
  const nested = {
    ...image,
    sniptaleLayerMask: {
      ...mask,
      shape: {
        id: 'root',
        name: 'Root',
        matrix: shape.matrix,
        compound: {
          version: 1,
          operation: 'union',
          style: shape.style,
          parts: [shape, { ...shape, id: 'second' }],
        },
      },
    },
  };
  expect(inspectCanvasContent({ objects: [nested] })).toEqual({
    hasMasks: true,
    hasFilterMasks: false,
    hasPixelMasks: false,
    hasCompounds: false,
  });
  for (const id of ['root', 'layer', 'oval', 'second']) {
    expect(inspectCanvasContent({ objects: [nested, { sniptaleId: id }] })).toBeNull();
    expect(inspectCanvasContent({ objects: [{ sniptaleId: id }, nested] })).toBeNull();
  }
  for (const invalid of [
    { ...image, type: 'Rect' },
    { ...image, sniptaleType: 'shape' },
    { ...image, sniptaleRole: 'background' },
    { ...image, objects: [] },
    { ...image, sniptaleLayerMask: null },
    { clipPath: image },
    { objects: [image] },
    group({ ...image, sniptaleType: 'source-image', sniptaleRole: 'source' }),
  ])
    expect(inspectCanvasContent({ objects: [invalid] })).toBeNull();
  expect(inspectCanvasContent({ objects: [], sniptaleLayerMask: mask })).toBeNull();
});
