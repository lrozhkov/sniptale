import {
  Ellipse,
  Polygon,
  Rect,
  Shadow,
  Triangle,
  util,
  type FabricObject,
  type TMat2D,
} from 'fabric';
import type { CompoundPart, CompoundStyle } from '../../../features/editor/document/compound-shape';
import { readEditorDrawingObject } from './metadata';
import { createEditorDrawingFabricObject } from './vector';

function readShadow(object: FabricObject): CompoundStyle['shadow'] {
  if (!object.shadow) return null;
  const { color, blur, offsetX, offsetY, affectStroke, nonScaling } = object.shadow;
  return { color, blur, offsetX, offsetY, affectStroke, nonScaling };
}

export function readCompoundPart(object: FabricObject): CompoundPart | null {
  const shape = readEditorDrawingObject(object);
  if (
    !shape ||
    object.sniptaleType !== 'shape' ||
    object.sniptaleRole !== 'annotation' ||
    shape.id !== object.sniptaleId ||
    object.clipPath ||
    object.sniptaleEffects?.length ||
    (shape.kind !== 'rectangle' &&
      shape.kind !== 'ellipse' &&
      shape.kind !== 'triangle' &&
      shape.kind !== 'parallelogram')
  )
    return null;
  const supported =
    shape.kind === 'rectangle'
      ? object instanceof Rect && !object.rx && !object.ry
      : shape.kind === 'ellipse' && !shape.skewX
        ? object instanceof Ellipse
        : shape.kind === 'triangle' && !shape.skewX
          ? object instanceof Triangle
          : object instanceof Polygon;
  if (!supported) return null;
  return {
    id: shape.id,
    name: object.sniptaleLabel ?? shape.id,
    kind: shape.kind,
    width: object instanceof Polygon ? shape.bounds.width : object.width,
    height: object instanceof Polygon ? shape.bounds.height : object.height,
    skewX: shape.skewX ?? 0,
    matrix: [...object.calcTransformMatrix()],
    style: {
      stroke: shape.color,
      fill: shape.fillColor ?? null,
      strokeWidth: shape.width,
      opacity: object.opacity,
      shadow: readShadow(object),
    },
  };
}

export function restoreCompoundPart(part: CompoundPart, plane: TMat2D) {
  const matrix = util.multiplyTransformMatrices(plane, part.matrix);
  const object = createEditorDrawingFabricObject(
    {
      kind: part.kind,
      id: part.id,
      skewX: part.skewX,
      bounds: {
        x: matrix[4] - part.width / 2,
        y: matrix[5] - part.height / 2,
        width: part.width,
        height: part.height,
      },
      rotation: util.qrDecompose(matrix).angle,
      color: part.style.stroke,
      fillColor: part.style.fill,
      width: part.style.strokeWidth,
    },
    1
  );
  object.sniptaleLabel = part.name;
  object.set({
    originX: 'center',
    originY: 'center',
    opacity: part.style.opacity,
    shadow: part.style.shadow ? new Shadow(part.style.shadow) : null,
  });
  util.applyTransformToObject(object, matrix);
  object.setCoords();
  return object;
}
