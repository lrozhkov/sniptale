import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { DrawingShapeKind } from '../../drawing/public';

export const COMPOUND_OPERATIONS = ['union', 'subtract', 'intersect', 'xor'] as const;
export type CompoundOperation = (typeof COMPOUND_OPERATIONS)[number];

export interface CompoundStyle {
  stroke: string;
  strokeWidth: number;
  fill: string | null;
  opacity: number;
  shadow: null | {
    color: string;
    blur: number;
    offsetX: number;
    offsetY: number;
    affectStroke: boolean;
    nonScaling: boolean;
  };
}

export interface CompoundPart {
  id: string;
  name: string;
  kind: DrawingShapeKind;
  width: number;
  height: number;
  skewX: number;
  /** Transform from the original primitive's center into the compound path's coordinate system. */
  matrix: [number, number, number, number, number, number];
  style: CompoundStyle;
}

export interface CompoundShape {
  version: 1;
  operation: CompoundOperation;
  parts: CompoundPart[];
  style: CompoundStyle;
}

function bounded(value: unknown, limit = 131072): value is number {
  return typeof value === 'number' && Math.abs(value) <= limit;
}

export function isCompoundLabel(value: unknown, max = 200000): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= max &&
    !/^(?:blob|data|sniptale-asset|sniptale-history-asset):/u.test(value)
  );
}

function isShadow(value: unknown) {
  return (
    value === null ||
    (isRecord(value) &&
      Object.keys(value).length === 6 &&
      isCompoundLabel(value['color'], 128) &&
      bounded(value['blur'], 32768) &&
      value['blur'] >= 0 &&
      bounded(value['offsetX']) &&
      bounded(value['offsetY']) &&
      typeof value['affectStroke'] === 'boolean' &&
      typeof value['nonScaling'] === 'boolean')
  );
}

function isStyle(value: unknown) {
  return (
    isRecord(value) &&
    Object.keys(value).length === 5 &&
    isCompoundLabel(value['stroke'], 128) &&
    (value['fill'] === null || isCompoundLabel(value['fill'], 128)) &&
    bounded(value['strokeWidth'], 32768) &&
    value['strokeWidth'] >= 0 &&
    bounded(value['opacity'], 1) &&
    value['opacity'] >= 0 &&
    isShadow(value['shadow'])
  );
}

export function isCompoundMatrix(matrix: unknown): matrix is CompoundPart['matrix'] {
  if (!Array.isArray(matrix) || matrix.length !== 6 || !matrix.every((item) => bounded(item)))
    return false;
  const [a, b, c, d]: unknown[] = matrix;
  return (
    bounded(a) && bounded(b) && bounded(c) && bounded(d) && Number.isFinite(1 / (a * d - b * c))
  );
}

export function isCompoundPart(value: unknown): value is CompoundPart {
  if (!isRecord(value) || Object.keys(value).length !== 8) return false;
  const kind = value['kind'];
  return (
    isCompoundMatrix(value['matrix']) &&
    isCompoundLabel(value['id']) &&
    isCompoundLabel(value['name']) &&
    (kind === 'rectangle' ||
      kind === 'ellipse' ||
      kind === 'triangle' ||
      kind === 'parallelogram') &&
    bounded(value['width'], 32768) &&
    value['width'] > 0 &&
    bounded(value['height'], 32768) &&
    value['height'] > 0 &&
    bounded(value['skewX']) &&
    isStyle(value['style'])
  );
}

export function isCompoundShape(value: unknown): value is CompoundShape {
  return (
    isRecord(value) &&
    Object.keys(value).length === 4 &&
    value['version'] === 1 &&
    COMPOUND_OPERATIONS.some((operation) => operation === value['operation']) &&
    Array.isArray(value['parts']) &&
    value['parts'].length >= 2 &&
    value['parts'].length <= 16 &&
    value['parts'].every(isCompoundPart) &&
    isStyle(value['style'])
  );
}

// The accepted path has no independently editable Fabric children, resources or saved commands.
export const COMPOUND_OBJECT_FIELDS = [
  'type',
  'sniptaleType',
  'sniptaleId',
  'sniptaleRole',
  'sniptaleLabel',
  'sniptaleLocked',
  'sniptaleContentLocked',
  'sniptaleCompoundShape',
  'flipX',
  'flipY',
  'scaleX',
  'scaleY',
  'skewX',
  'skewY',
  'angle',
  'left',
  'top',
  'visible',
  'originX',
  'originY',
];

/** Bounds shared by a saved contour and the Fabric shape detached from a mask. */
export function isStoredShapePlacement(object: unknown) {
  return (
    isRecord(object) &&
    ['left', 'top', 'angle', 'skewX', 'skewY'].every((key) => bounded(object[key])) &&
    ['scaleX', 'scaleY'].every((key) => {
      const scale = object[key];
      return bounded(scale, 100) && scale > 0;
    })
  );
}

export function isCompoundEnvelope(object: Record<string, unknown>) {
  return (
    object['type'] === 'Path' &&
    object['sniptaleRole'] === 'annotation' &&
    object['sniptaleType'] === 'compound-shape' &&
    isCompoundLabel(object['sniptaleId']) &&
    isCompoundLabel(object['sniptaleLabel']) &&
    object['originX'] === 'center' &&
    object['originY'] === 'center' &&
    Object.keys(object).every((key) => COMPOUND_OBJECT_FIELDS.includes(key)) &&
    isStoredShapePlacement(object) &&
    ['flipX', 'flipY', 'visible'].every((key) => typeof object[key] === 'boolean') &&
    ['sniptaleLocked', 'sniptaleContentLocked'].every(
      (key) => object[key] === undefined || typeof object[key] === 'boolean'
    )
  );
}
