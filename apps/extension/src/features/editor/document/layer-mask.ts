import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { compoundBoundary } from './compound-geometry';
import {
  isCompoundLabel,
  isCompoundMatrix,
  isCompoundPart,
  isCompoundShape,
  type CompoundPart,
  type CompoundShape,
} from './compound-shape';

export const MAX_LAYER_MASK_FEATHER = 64;
/** Bound the combined coverage to the editor's existing 100 MP canvas limit. */
export const MAX_LAYER_MASK_PIXELS = 100_000_000;

/** Both shapes map directly to the uncropped image grid, never to the viewport. */
export type LayerMaskShape =
  | CompoundPart
  | { id: string; name: string; matrix: CompoundPart['matrix']; compound: CompoundShape };

interface LayerMaskOptions {
  version: 1;
  enabled: boolean;
  inverted: boolean;
  linked: boolean;
  feather: number;
}

export interface VectorLayerMask extends LayerMaskOptions {
  kind: 'vector';
  shape: LayerMaskShape;
}

export interface PixelMaskBitmap {
  readonly width: number;
  readonly height: number;
  readonly sniptaleLayerMaskData: string;
}

export interface PixelLayerMask extends LayerMaskOptions {
  kind: 'pixel';
  shape: { matrix: CompoundPart['matrix']; bitmap: PixelMaskBitmap };
}

export type LayerMask = VectorLayerMask | PixelLayerMask;

export function isLayerMask(value: unknown): value is LayerMask {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 7 ||
    value['version'] !== 1 ||
    typeof value['enabled'] !== 'boolean' ||
    typeof value['inverted'] !== 'boolean' ||
    typeof value['linked'] !== 'boolean' ||
    typeof value['feather'] !== 'number' ||
    !(value['feather'] >= 0 && value['feather'] <= MAX_LAYER_MASK_FEATHER)
  )
    return false;
  const shape = value['shape'];
  if (value['kind'] === 'pixel') {
    if (!isRecord(shape) || Object.keys(shape).length !== 2 || !isCompoundMatrix(shape['matrix']))
      return false;
    const bitmap = shape['bitmap'];
    if (!isRecord(bitmap) || Object.keys(bitmap).length !== 3) return false;
    const { width, height, sniptaleLayerMaskData } = bitmap;
    return (
      typeof width === 'number' &&
      Number.isInteger(width) &&
      width > 0 &&
      width <= 32768 &&
      typeof height === 'number' &&
      Number.isInteger(height) &&
      height > 0 &&
      height <= 32768 &&
      width * height <= MAX_LAYER_MASK_PIXELS &&
      typeof sniptaleLayerMaskData === 'string' &&
      !!sniptaleLayerMaskData
    );
  }
  if (value['kind'] !== 'vector') return false;
  return (
    isCompoundPart(shape) ||
    (isRecord(shape) &&
      Object.keys(shape).length === 4 &&
      isCompoundLabel(shape['id']) &&
      isCompoundLabel(shape['name']) &&
      isCompoundMatrix(shape['matrix']) &&
      isCompoundShape(shape['compound']))
  );
}

/** Calculate the final coverage once per outline. Style and opacity are for detachment only. */
export function layerMaskBoundary(shape: LayerMaskShape, budget = { remaining: 20_000 }) {
  if (!('compound' in shape))
    return compoundBoundary(
      { version: 1, parts: [shape], style: shape.style, operation: 'union' },
      budget
    );
  const rings = compoundBoundary(shape.compound, budget);
  if (!rings) return null;
  const [a, b, c, d, e, f] = shape.matrix;
  const result = rings.map((ring) =>
    ring.map(({ x, y }) => ({ x: a * x + c * y + e, y: b * x + d * y + f }))
  );
  return result.every((ring) =>
    ring.every((p) => Math.abs(p.x) <= 131072 && Math.abs(p.y) <= 131072)
  )
    ? result
    : null;
}
