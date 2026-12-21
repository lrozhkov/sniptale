import { isRecord } from '../validation/primitives';
import { isPropertyKeyId } from './property-keys';
import { rectangleProperties, type RectangleValues } from './rectangle';

type Pose = Pick<RectangleValues, 'x' | 'y' | 'width' | 'height' | 'rotation'>;
type Label = { transform: Pose; fontSize: number };

/** A title can follow a shape. Shapes cannot have parents or inherit paint order. */
export interface ShapeParent {
  id: string;
  pose: Pose;
}

export function shapeParent(id: string, { x, y, width, height, rotation }: Pose): ShapeParent {
  return { id, pose: { x, y, width, height, rotation } };
}

export function parseShapeParent(raw: unknown): ShapeParent | null {
  if (!isRecord(raw) || !isPropertyKeyId(raw['id']) || !isRecord(raw['pose'])) return null;
  const { x, y, width, height, rotation } = raw['pose'];
  if (
    Object.keys(raw).length !== 2 ||
    Object.keys(raw['pose']).length !== 5 ||
    !rectangleProperties.x.accepts(x) ||
    !rectangleProperties.y.accepts(y) ||
    !rectangleProperties.width.accepts(width) ||
    !rectangleProperties.height.accepts(height) ||
    !rectangleProperties.rotation.accepts(rotation)
  )
    return null;
  return shapeParent(raw['id'], { x, y, width, height, rotation });
}

/** Map the label centre through the parent's local axes in pixels. Keep glyphs isotropic. */
export function followShape<T extends Label>(
  label: T,
  from: Pose,
  to: Pose,
  plane: { width: number; height: number }
): T {
  if (
    from.x === to.x &&
    from.y === to.y &&
    from.width === to.width &&
    from.height === to.height &&
    from.rotation === to.rotation
  )
    return label;
  const box = label.transform;
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  const scale = Math.sqrt(sx * sy);
  const a = (from.rotation * Math.PI) / 180;
  const b = (to.rotation * Math.PI) / 180;
  const dx = (box.x + box.width / 2 - from.x - from.width / 2) * plane.width;
  const dy = (box.y + box.height / 2 - from.y - from.height / 2) * plane.height;
  const u = (dx * Math.cos(a) + dy * Math.sin(a)) * sx;
  const v = (dy * Math.cos(a) - dx * Math.sin(a)) * sy;
  const width = box.width * scale;
  const height = box.height * scale;
  return {
    ...label,
    fontSize: label.fontSize * scale,
    transform: {
      x: to.x + (to.width - width) / 2 + (u * Math.cos(b) - v * Math.sin(b)) / plane.width,
      y: to.y + (to.height - height) / 2 + (u * Math.sin(b) + v * Math.cos(b)) / plane.height,
      width,
      height,
      rotation: (box.rotation + b - a) % (2 * Math.PI),
    },
  };
}
