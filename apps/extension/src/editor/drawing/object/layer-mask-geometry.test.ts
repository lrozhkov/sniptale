// @vitest-environment jsdom
import { FabricImage, Rect, util } from 'fabric';
import { expect, it } from 'vitest';
import {
  createLayerMaskFixture,
  createCompoundObjectFixture,
} from '../../../composition/persistence/document-assets/test-support';
import { createCompoundPath } from '../../objects/compound-shape';
import { restoreCompoundPart } from './compound-part';
import { imageGrid } from '../../document/canvas-surface/layer-mask-transform';
import { maskFromShape, restoreMaskedShape } from './layer-mask-geometry';

it('restores a reflected shape and its style after the crop origin changes', () => {
  const image = new FabricImage(document.createElement('canvas'), {
    cropX: 10,
    cropY: 15,
    width: 60,
    height: 50,
    left: 80,
    top: 100,
    flipX: true,
    angle: 27,
  });
  const { shape } = createLayerMaskFixture();
  if ('compound' in shape) throw new Error('Expected a simple shape');
  const original = restoreCompoundPart(shape, imageGrid(image));
  const mask = maskFromShape(image, original)!;
  expect(mask.shape).toMatchObject({ id: shape.id, style: shape.style });
  const before = imageGrid(image);
  image.set({ cropX: 15, width: 50 });
  expect(imageGrid(image)).toEqual(before);
  const detached = restoreMaskedShape(image, mask.shape);
  detached
    .calcTransformMatrix()
    .forEach((value, i) => expect(value).toBeCloseTo(original.calcTransformMatrix()[i]!));
  expect(maskFromShape(image, new Rect())).toBeNull();
  image.scaleX = 0;
  expect(() => imageGrid(image)).toThrow('Invalid image grid');
});

it('round trips the contour plane separately from its path center', () => {
  const image = new FabricImage(document.createElement('canvas'), { angle: 11, scaleY: 1.75 });
  const { sniptaleCompoundShape: shape } = createCompoundObjectFixture();
  const path = createCompoundPath(
    shape,
    'outline',
    'Outline',
    util.createRotateMatrix({ angle: 33 })
  );
  if (!path || path === 'empty') throw new Error('Missing contour');
  const mask = maskFromShape(image, path)!;
  expect(mask.shape).toMatchObject({ compound: shape });
  const restored = restoreMaskedShape(image, mask.shape);
  restored
    .calcTransformMatrix()
    .forEach((value, i) => expect(value).toBeCloseTo(path.calcTransformMatrix()[i]!));
  expect(restored.sniptaleCompoundShape).toEqual(shape);
  expect(restored.sniptaleCompoundShape).not.toBe(shape);
});
