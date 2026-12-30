import { Group, util, type FabricObject, type FabricImage, Point } from 'fabric';
import type { PixelLayerMask } from '../../features/editor/document/layer-mask';
import { previewMask } from '../document/canvas-surface/layer-mask-transform';
import { pixelMaskProjection, projectPixelMask } from '../objects/layer-mask';
import { createMaskBrushPath } from './brush';
import type { RasterSourceGeometry, SourcePoint } from './contracts';
import { decodeRasterCoverage } from './image-state';
import { isRasterSourcePointVisible } from './selection';

/** Hydrate detached objects first. A failed decode must leave the live canvas intact. */
export async function restorePixelMasks(object: FabricObject) {
  if (object.sniptaleType === 'group' && object instanceof Group) {
    for (const child of object.getObjects()) await restorePixelMasks(child);
  }
  for (const mask of [object.sniptaleLayerMask, object.sniptaleFilterMask]) {
    if (mask?.kind !== 'pixel') continue;
    const { bitmap } = mask.shape;
    const bytes = await decodeRasterCoverage(bitmap.sniptaleLayerMaskData, bitmap);
    projectPixelMask(bitmap, bytes);
  }
}

export function preparePixelMask(
  width: number,
  height: number,
  coverage: Uint8Array,
  dataUrl: string,
  previous?: PixelLayerMask
): PixelLayerMask {
  const bitmap = { width, height, sniptaleLayerMaskData: dataUrl };
  projectPixelMask(bitmap, coverage);
  return {
    version: 1,
    kind: 'pixel',
    enabled: true,
    inverted: false,
    linked: true,
    feather: 0,
    ...previous,
    shape: { matrix: previous?.shape.matrix ?? [1, 0, 0, 1, 0, 0], bitmap },
  };
}

/** Paint in mask space even when a pinned image has moved or rotated since creation. */
export function beginMaskStroke(
  image: FabricImage,
  mask: PixelLayerMask,
  geometry: RasterSourceGeometry,
  settings: { diameter: number; hardness: number; opacity: number; show: boolean }
) {
  const { matrix, bitmap } = mask.shape;
  const { width, height } = bitmap;
  const accepted = pixelMaskProjection(bitmap).bytes;
  const bytes = accepted.slice();
  const draft = { ...bitmap };
  const canvas = image.canvas;
  const inverse = util.invertTransform(matrix);
  const desired = settings.show !== mask.inverted ? 255 : 0;
  let changed = false;
  const sweep = createMaskBrushPath(
    {
      diameter: settings.diameter,
      hardness: settings.hardness,
      geometry: {
        width,
        height,
        crop: { x: 0, y: 0, width, height },
        periodic: false,
        sourceToScene: util.multiplyTransformMatrices([...geometry.sourceToScene], matrix),
      },
    },
    (index, strength, x, y) => {
      const source = new Point(x + 0.5, y + 0.5).transform(matrix);
      if (!isRasterSourcePointVisible(geometry, source)) return false;
      const before = accepted[index]!;
      const after = Math.round(before + (desired - before) * settings.opacity * (strength / 255));
      if (bytes[index] === after) return false;
      bytes[index] = after;
      return true;
    }
  );
  let clear: (() => void) | undefined;
  return {
    add(point: SourcePoint) {
      const dirty = sweep(new Point(point.x, point.y).transform(inverse));
      if (!dirty) return;
      projectPixelMask(draft, bytes, changed ? dirty : undefined);
      changed = true;
      if (canvas) {
        clear?.();
        const value = { ...mask, shape: { matrix, bitmap: draft } };
        clear = previewMask(canvas, {
          image,
          read: () => (image.sniptaleLayerMask === mask ? value : null),
        });
      }
    },
    finish: () => (changed ? bytes : null),
    cancel() {
      clear?.();
      clear = undefined;
    },
  };
}
