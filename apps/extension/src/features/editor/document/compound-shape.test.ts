import { expect, it } from 'vitest';
import { operations } from '../../video/review/annotation-effects/layer-style';
import { acceptsCanvasVersion, inspectCanvasContent } from './canvas-content';
import {
  COMPOUND_OPERATIONS,
  isCompoundShape,
  type CompoundShape,
  type CompoundPart,
} from './compound-shape';

function createCompoundObjectFixture() {
  const style = { stroke: '#002299', fill: '#cc0011', opacity: 0.8, strokeWidth: 0, shadow: null };
  const parts: CompoundPart[] = ['lower', 'upper'].map((id, i) => ({
    id,
    name: id,
    kind: 'rectangle',
    width: 40,
    height: 30,
    skewX: 0,
    matrix: [i === 0 ? 1 : -1, 0, 0, 1, 20 * i, 0],
    style: { ...style },
  }));
  return {
    type: 'Path',
    sniptaleType: 'compound-shape',
    sniptaleRole: 'annotation',
    sniptaleId: 'contour',
    sniptaleLabel: 'Contour',
    left: 50,
    top: 40,
    scaleX: 1,
    scaleY: 1,
    flipX: false,
    flipY: false,
    angle: 0,
    originX: 'center',
    originY: 'center',
    skewX: 0,
    skewY: 0,
    visible: true,
    sniptaleCompoundShape: { version: 1, operation: 'union', parts, style } satisfies CompoundShape,
  };
}

it('matches operation order and requires the new version for nested live contours only', () => {
  expect(COMPOUND_OPERATIONS).toEqual(operations);
  const object = createCompoundObjectFixture();
  const canvas = { objects: [{ type: 'Group', sniptaleType: 'group', objects: [object] }] };
  expect(acceptsCanvasVersion(canvas, 5)).toBe(true);
  for (const version of [2, 3, 4]) {
    expect(acceptsCanvasVersion(canvas, version)).toBe(false);
    expect(acceptsCanvasVersion({ objects: [{ sniptaleType: 'shape' }] }, version)).toBe(true);
  }
  expect(acceptsCanvasVersion({ objects: [] }, 5)).toBe(false);
  expect(acceptsCanvasVersion(canvas, 6)).toBe(false);
  expect(inspectCanvasContent({ objects: [{ clipPath: object }] })).toBeNull();
  expect(inspectCanvasContent({ objects: [{ objects: [object] }] })).toBeNull();
  for (const extra of [
    { path: [] },
    { objects: [] },
    { src: 'blob:other' },
    { type: 'Image' },
    { scaleX: 0 },
    { left: Infinity },
    { sniptaleType: 'shape' },
    { sniptaleCompoundShape: undefined },
  ]) {
    expect(inspectCanvasContent({ objects: [{ ...object, ...extra }] })).toBeNull();
  }
  for (const id of ['lower', 'upper', 'contour']) {
    expect(inspectCanvasContent({ objects: [object, { sniptaleId: id }] })).toBeNull();
    expect(inspectCanvasContent({ objects: [{ sniptaleId: id }, object] })).toBeNull();
  }
});

it('limits shape descriptions and refuses empty or degenerate persisted contours', () => {
  const object = createCompoundObjectFixture();
  const shape = object.sniptaleCompoundShape;
  const [a, b] = shape.parts;
  const shadow = {
    color: '#000',
    blur: 4,
    offsetX: 0,
    offsetY: -4,
    affectStroke: true,
    nonScaling: false,
  };
  for (const kind of ['rectangle', 'triangle', 'ellipse', 'parallelogram']) {
    expect(
      isCompoundShape({ ...shape, parts: [a, { ...b, kind }], style: { ...shape.style, shadow } })
    ).toBe(true);
  }
  for (const style of [
    { stroke: '' },
    { fill: {} },
    { opacity: -1 },
    { strokeWidth: Infinity },
    { shadow: { ...shadow, blur: -1 } },
    { shadow: { ...shadow, src: 'data:x' } },
  ]) {
    expect(isCompoundShape({ ...shape, style: { ...shape.style, ...style } })).toBe(false);
  }
  for (const change of [
    { matrix: [0, 0, 0, 1, 0, 0] },
    { matrix: [1, 0, 0, 1, NaN, 0] },
    { matrix: [1] },
    { kind: 'arrow' },
    { name: '' },
    { id: 'data:a' },
    { width: 0 },
    { height: -1 },
    { skewX: Infinity },
    { path: [] },
  ]) {
    expect(isCompoundShape({ ...shape, parts: [a, { ...b, ...change }] })).toBe(false);
  }
  for (const change of [
    { version: 2 },
    { operation: 'unknown' },
    { parts: [a] },
    { parts: Array(17).fill(a) },
    { parts: [a, a] },
    { parts: [a, { ...a, id: 'b' }], operation: 'xor' },
  ]) {
    expect(
      inspectCanvasContent({
        objects: [{ ...object, sniptaleCompoundShape: { ...shape, ...change } }],
      })
    ).toBeNull();
  }
  expect(inspectCanvasContent({ objects: Array(20001).fill({}) })).toBeNull();
  const deep = Array.from({ length: 42 }).reduce<object>((child) => ({ objects: [child] }), object);
  expect(inspectCanvasContent(deep)).toBeNull();
});
