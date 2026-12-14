import { expect, it } from 'vitest';
import { followShape, parseShapeParent, shapeParent } from './shape-parent';

const scene = { width: 1600, height: 900 };
const base = { x: 0.3, y: 0.4, width: 0.4, height: 0.2, rotation: 0 };
const label = {
  transform: { x: 0.5, y: 0.45, width: 0.2, height: 0.1, rotation: 0 },
  fontSize: 0.04,
  order: 4,
};

it('rotates a label 160 pixels from the pivot and keeps paint order independent', () => {
  const sample = followShape(label, base, { ...base, rotation: 90 }, scene);
  expect(sample.transform.x).toBeCloseTo(0.4, 9);
  expect(sample.transform.y).toBeCloseTo(0.45 + 160 / 900, 9);
  expect(sample.transform.rotation).toBeCloseTo(Math.PI / 2, 9);
  expect(sample.order).toBe(4);
});

it('preserves type proportions and the current frame across a change of parent', () => {
  const wide = { ...base, width: 0.9, rotation: 37 };
  const moved = followShape(label, base, wide, scene);
  expect(moved.fontSize).toBeCloseTo(0.06, 9);
  expect(moved.transform.width / moved.transform.height).toBeCloseTo(2, 9);
  const other = { ...base, x: -0.02, rotation: -58 };
  const same = followShape(moved, other, other, scene);
  expect(same.transform.x).toBeCloseTo(moved.transform.x, 9);
  expect(same.transform.y).toBeCloseTo(moved.transform.y, 9);
  const back = followShape(same, wide, base, scene);
  expect(back.transform.x).toBeCloseTo(label.transform.x, 9);
  expect(back.transform.y).toBeCloseTo(label.transform.y, 9);
  expect(back.fontSize).toBeCloseTo(label.fontSize, 9);
});

it('only stores a stable identity and a bounded invertible pose', () => {
  const region = { ...base, sourceX: 0.3, keys: {} };
  const ref = shapeParent('lift', region);
  expect(parseShapeParent(ref)).toEqual({ id: 'lift', pose: base });
  expect(parseShapeParent({ ...ref, id: '' })).toBeNull();
  expect(parseShapeParent({ ...ref, pose: region })).toBeNull();
  expect(parseShapeParent({ ...ref, pose: { ...base, height: 0 } })).toBeNull();
  expect(parseShapeParent({ ...ref, pose: { ...base, x: NaN } })).toBeNull();
});
