import { Path, Shadow, util, type FabricObject, type TMat2D } from 'fabric';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { compoundBoundary } from '../../features/editor/document/compound-geometry';
import {
  isCompoundShape,
  type CompoundShape,
  type CompoundStyle,
} from '../../features/editor/document/compound-shape';

export function isCompoundObject(
  object: FabricObject
): object is Path & { sniptaleCompoundShape: CompoundShape } {
  return (
    object instanceof Path &&
    object.sniptaleType === 'compound-shape' &&
    !!object.sniptaleCompoundShape
  );
}

function paint(style: CompoundStyle) {
  return {
    fill: style.fill ?? 'transparent',
    fillRule: 'evenodd' as const,
    stroke: style.stroke,
    strokeWidth: style.strokeWidth,
    strokeUniform: true,
    strokeLineJoin: 'round' as const,
    opacity: style.opacity,
    shadow: style.shadow ? new Shadow(style.shadow) : null,
    perPixelTargetFind: true,
    objectCaching: false,
  };
}

function commands(rings: NonNullable<ReturnType<typeof compoundBoundary>>) {
  const path: Path['path'] = [];
  for (const ring of rings) {
    ring.forEach(({ x, y }, i) => path.push(i === 0 ? ['M', x, y] : ['L', x, y]));
    path.push(['Z']);
  }
  return path;
}

/** Map local primitive coordinates to the scene independently of the current path bounds. */
export function compoundPlane(path: Path) {
  const { x, y } = path.pathOffset;
  return util.multiplyTransformMatrices(path.calcTransformMatrix(), [1, 0, 0, 1, -x, -y]);
}

export function createCompoundPath(
  shape: CompoundShape,
  id: string,
  label: string,
  plane?: TMat2D
) {
  if (!isCompoundShape(shape)) return null;
  const rings = compoundBoundary(shape);
  if (!rings) return null;
  if (!rings.length) return 'empty';
  const path = new Path(commands(rings), {
    ...paint(shape.style),
    originX: 'center',
    originY: 'center',
  });
  path.sniptaleRole = 'annotation';
  path.sniptaleType = 'compound-shape';
  path.sniptaleCompoundShape = shape;
  path.sniptaleId = id;
  path.sniptaleLabel = label;
  if (plane)
    util.applyTransformToObject(path, util.multiplyTransformMatrices(plane, path.calcOwnMatrix()));
  path.setCoords();
  return path;
}

/** Expand only validated contours before Fabric can replace the active document. */
export function projectCompoundPaths(canvasJson: string) {
  const canvas: unknown = JSON.parse(canvasJson);
  function expand(value: unknown) {
    if (!isRecord(value)) return;
    if (value['sniptaleType'] === 'compound-shape') {
      const shape = value['sniptaleCompoundShape'];
      if (!isCompoundShape(shape)) throw new Error('Invalid compound shape');
      const rings = compoundBoundary(shape);
      if (!rings?.length) throw new Error('Invalid compound geometry');
      const style = paint(shape.style);
      Object.assign(value, style, {
        path: commands(rings),
        shadow: style.shadow?.toObject() ?? null,
      });
      return;
    }
    const children = value['objects'];
    if (Array.isArray(children)) children.forEach(expand);
  }
  expand(canvas);
  return JSON.stringify(canvas);
}
