import { util, type FabricObject, type FabricImage } from 'fabric';
import type { VectorLayerMask, LayerMaskShape } from '../../../features/editor/document/layer-mask';
import { imageGrid, validMask } from '../../document/canvas-surface/layer-mask-transform';
import { isCompoundObject, compoundPlane, createCompoundPath } from '../../objects/compound-shape';
import { readCompoundPart, restoreCompoundPart } from './compound-part';

export function maskFromShape(image: FabricImage, object: FabricObject): VectorLayerMask | null {
  const local = util.invertTransform(imageGrid(image));
  let shape: LayerMaskShape;
  if (isCompoundObject(object)) {
    if (!object.sniptaleId) return null;
    shape = {
      id: object.sniptaleId,
      name: object.sniptaleLabel ?? object.sniptaleId,
      matrix: util.multiplyTransformMatrices(local, compoundPlane(object)),
      compound: structuredClone(object.sniptaleCompoundShape),
    };
  } else {
    const part = readCompoundPart(object);
    if (!part) return null;
    shape = { ...part, matrix: util.multiplyTransformMatrices(local, part.matrix) };
  }
  const mask: VectorLayerMask = {
    version: 1,
    kind: 'vector',
    enabled: true,
    inverted: false,
    linked: true,
    feather: 0,
    shape,
  };
  return validMask(mask) ? mask : null;
}

export function restoreMaskedShape(image: FabricImage, shape: LayerMaskShape) {
  const grid = imageGrid(image);
  if (!('compound' in shape)) return restoreCompoundPart(shape, grid);
  const object = createCompoundPath(
    shape.compound,
    shape.id,
    shape.name,
    util.multiplyTransformMatrices(grid, shape.matrix)
  );
  if (!object || object === 'empty') throw new Error('Invalid mask contour');
  return object;
}
