import {
  FabricImage,
  ActiveSelection,
  util,
  type FabricObject,
  type Canvas,
  type TMat2D,
} from 'fabric';
import { isCompoundMatrix } from '../../../features/editor/document/compound-shape';
import {
  isLayerMask,
  layerMaskBoundary,
  type LayerMask,
} from '../../../features/editor/document/layer-mask';
import { nativeRasterMatrix } from '../model/raster-geometry';

export function isMaskImage(object: FabricObject | null | undefined): object is FabricImage {
  return (
    object instanceof FabricImage &&
    (object.sniptaleType === 'image' || object.sniptaleType === 'source-image')
  );
}

export function imageGrid(image: FabricImage) {
  const size = image.sniptaleRasterState ?? image.getOriginalSize();
  const grid = nativeRasterMatrix(image, size);
  // The uncropped origin can be far outside the scene after scaling a small crop.
  // Only the stored mask matrix has bounded translations.
  const [a, b, c, d, x, y] = grid;
  if (!isCompoundMatrix([a, b, c, d, 0, 0]) || !Number.isFinite(x) || !Number.isFinite(y))
    throw new Error('Invalid image grid');
  return grid;
}

export function tryImageGrid(image: FabricImage) {
  try {
    return imageGrid(image);
  } catch {
    return null;
  }
}

export function validMask(mask: LayerMask) {
  return isLayerMask(mask) && (mask.kind === 'pixel' || !!layerMaskBoundary(mask.shape)?.length);
}

/** A handle's path center is not necessarily the origin of the stored contour. */
export function replaceMaskPlane(mask: LayerMask, plane: TMat2D): LayerMask {
  const matrix = util.multiplyTransformMatrices(plane, mask.shape.matrix);
  const next = { ...mask };
  next.shape = { ...mask.shape, matrix };
  return next;
}

export function maskImageBounds(image: FabricImage) {
  return {
    x: image.cropX,
    y: image.cropY,
    width: Math.round(image.width),
    height: Math.round(image.height),
  };
}

type MaskDraft = { image: FabricImage; read: () => LayerMask | null };
const previews = new WeakMap<Canvas, MaskDraft>();

export function previewMask(canvas: Canvas, draft: MaskDraft) {
  previews.set(canvas, draft);
  canvas.requestRenderAll();
  return () => {
    if (previews.get(canvas) === draft) previews.delete(canvas);
    canvas.requestRenderAll();
  };
}

/** Only selected images move relative to their parent. A selected group moves as one object. */
export function captureUnlinkedMasks(targets: FabricObject[]) {
  const drafts: MaskDraft[] = [];
  for (const image of targets) {
    const accepted = image.sniptaleLayerMask;
    if (!accepted || accepted.linked || !isMaskImage(image)) continue;
    // Keep an invalid draft so the whole gesture rolls back instead of moving a pinned mask.
    const before = tryImageGrid(image);
    drafts.push({
      image,
      read: () => {
        if (!before || image.sniptaleLayerMask !== accepted) return null;
        const after = imageGrid(image);
        if (before.every((v, i) => v === after[i])) return accepted;
        return replaceMaskPlane(
          accepted,
          util.multiplyTransformMatrices(util.invertTransform(after), before)
        );
      },
    });
  }
  return drafts;
}

function resolveMasks(drafts: MaskDraft[]) {
  try {
    return drafts.map(({ image, read }) => {
      const mask = read();
      if (!mask || !validMask(mask)) throw new Error('Invalid mask transform');
      return { image, mask, original: image.sniptaleLayerMask! };
    });
  } catch {
    return null;
  }
}

export function setImageMask(image: FabricObject, mask: LayerMask | null) {
  if (mask) image.sniptaleLayerMask = mask;
  else delete image.sniptaleLayerMask;
  image.set('dirty', true);
}

export function commitUnlinkedMasks(drafts: MaskDraft[]) {
  const next = resolveMasks(drafts);
  if (!next) return false;
  for (const { image, mask } of next) setImageMask(image, mask);
  return true;
}

/** Scope compensation to this operation so a later move of the parent stays linked. */
export function beginImageMove(objects: FabricObject[]) {
  const drafts = captureUnlinkedMasks(objects);
  const rollback = drafts.length
    ? objects.map((object) => ({ object, placement: util.saveObjectTransform(object) }))
    : [];
  return () => {
    if (commitUnlinkedMasks(drafts)) return true;
    for (const { object, placement } of rollback) {
      object.set(placement);
      object.setCoords();
    }
    return false;
  };
}

/** Keep transient coverage out of serialization and offscreen exports. */
export function paintWithMaskPreview(
  canvas: Canvas,
  ctx: CanvasRenderingContext2D,
  drafts: MaskDraft[] | undefined,
  render: () => void
) {
  const edit = previews.get(canvas);
  if ((!drafts?.length && !edit) || ctx !== canvas.getContext()) return render();
  const next = resolveMasks(edit ? [edit] : drafts!);
  if (!next) return render();
  try {
    for (const { image, mask } of next) setImageMask(image, mask);
    render();
  } finally {
    for (const { image, original } of next) setImageMask(image, original);
  }
}

/** Fabric wraps a mixed layer selection in a new transformable object. */
export function protectLockedSelection(object: FabricObject | undefined) {
  if (
    !(object instanceof ActiveSelection) ||
    !object.getObjects().some((member) => member.sniptaleLocked)
  )
    return;
  object.set({
    lockMovementX: true,
    lockMovementY: true,
    lockScalingX: true,
    lockScalingY: true,
    lockRotation: true,
    lockSkewingX: true,
    lockSkewingY: true,
    hasControls: false,
  });
}
