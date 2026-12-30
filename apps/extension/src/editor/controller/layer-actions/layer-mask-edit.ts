import { util, type Canvas, type FabricObject, type FabricImage, type Point } from 'fabric';
import type { LayerMask } from '../../../features/editor/document/layer-mask';
import { containsCompoundPoint } from '../../../features/editor/document/compound-geometry';
import { EditorSelectionCanvas } from '../../document/canvas-surface/canvas-selection';
import {
  imageGrid,
  tryImageGrid,
  replaceMaskPlane,
  validMask,
  previewMask,
  setImageMask,
} from '../../document/canvas-surface/layer-mask-transform';
import { restoreMaskedShape } from '../../drawing/object/layer-mask-geometry';
import { restoreCompoundPart } from '../../drawing/object/compound-part';
import { findRasterContentObject } from '../document/layers';
import {
  getEditorDocumentTransitionRevision,
  hasPendingEditorDocumentTransition,
} from '../history/transition-queue';
import { nudgeEditHandle } from '../tools/nudge';

type Admission = (mask: LayerMask) => boolean;
type Edit = {
  image: FabricImage;
  handle: FabricObject;
  current: () => boolean;
  finish: () => boolean;
  admit: Admission;
};
const edits = new WeakMap<Canvas, Edit>();

export function activeMaskImage(canvas: Canvas) {
  const edit = edits.get(canvas);
  return edit?.current() ? edit.image : null;
}

export function editLayerMask(
  canvas: Canvas,
  image: FabricImage,
  admit: Admission,
  partId?: string
) {
  const mask = image.sniptaleLayerMask;
  if (
    mask?.kind !== 'vector' ||
    !image.sniptaleId ||
    findRasterContentObject(canvas, image.sniptaleId) !== image ||
    hasPendingEditorDocumentTransition(canvas)
  )
    return false;
  const shape = mask.shape;
  const part =
    partId && 'compound' in shape
      ? shape.compound.parts.find((item) => item.id === partId)
      : undefined;
  let handle: FabricObject;
  try {
    handle = part
      ? restoreCompoundPart(part, util.multiplyTransformMatrices(imageGrid(image), shape.matrix))
      : restoreMaskedShape(image, shape);
  } catch {
    return false;
  }
  // Like contour parts this handle is transient and never enters the layer collection.
  delete handle.sniptaleDrawingJson;
  delete handle.sniptaleCompoundShape;
  handle.sniptaleType = 'compound-shape';
  handle.sniptaleId = image.sniptaleId;
  handle.canvas = canvas;
  handle.set({
    objectCaching: false,
    transparentCorners: false,
    strokeWidth: 0,
    perPixelTargetFind: false,
    opacity: 1,
  });
  handle.render = () => undefined;
  const revision = getEditorDocumentTransitionRevision(canvas);
  let accepted: LayerMask = mask;
  let placement = util.saveObjectTransform(handle);
  let previous = handle.calcTransformMatrix();
  const current = () =>
    !canvas.disposed &&
    canvas.getActiveObject() === handle &&
    image.sniptaleLayerMask === accepted &&
    findRasterContentObject(canvas, image.sniptaleId!) === image &&
    revision === getEditorDocumentTransitionRevision(canvas) &&
    !hasPendingEditorDocumentTransition(canvas);
  const proposed = (): LayerMask | null => {
    if (!current()) return null;
    const grid = tryImageGrid(image);
    if (!grid) return null;
    if (accepted.kind !== 'vector') return null;
    const value = accepted.shape;
    const base = part ? util.multiplyTransformMatrices(grid, value.matrix) : grid;
    const delta = util.multiplyTransformMatrixArray([
      util.invertTransform(base),
      handle.calcTransformMatrix(),
      util.invertTransform(previous),
      base,
    ]);
    if (!part || !('compound' in value)) return replaceMaskPlane(accepted, delta);
    const parts = value.compound.parts.map((item) =>
      item.id === part.id
        ? { ...item, matrix: util.multiplyTransformMatrices(delta, item.matrix) }
        : item
    );
    return { ...accepted, shape: { ...value, compound: { ...value.compound, parts } } };
  };
  let clear: (() => void) | undefined;
  const preview = () => {
    clear?.();
    clear = previewMask(canvas, {
      image,
      read: () => (canvas._currentTransform?.target === handle ? proposed() : null),
    });
  };
  const finish = () => {
    clear?.();
    if (!current() || handle.calcTransformMatrix().every((n, i) => n === previous[i])) return false;
    const next = proposed();
    if (!next || !validMask(next) || !admit(next)) {
      handle.set(placement);
      handle.setCoords();
      canvas.requestRenderAll();
      return false;
    }
    setImageMask(image, next);
    accepted = next;
    previous = handle.calcTransformMatrix();
    placement = util.saveObjectTransform(handle);
    canvas.requestRenderAll();
    return true;
  };
  handle.on({ moving: preview, scaling: preview, rotating: preview, skewing: preview });
  handle.onDeselect = () => {
    if (canvas._currentTransform?.target === handle && canvas instanceof EditorSelectionCanvas)
      canvas.cancelCurrentTransform();
    clear?.();
    if (edits.get(canvas)?.handle === handle) edits.delete(canvas);
    return false;
  };
  handle.on('deselected', () => handle.dispose());
  canvas.discardActiveObject();
  edits.set(canvas, { image, handle, current, finish, admit });
  canvas.setActiveObject(handle);
  if (canvas instanceof EditorSelectionCanvas) canvas.setLayerSelectionPriority(handle);
  handle.setCoords();
  canvas.requestRenderAll();
  return true;
}

export function editMaskPartAtPoint(canvas: Canvas, point: Point) {
  const edit = edits.get(canvas);
  const shape = edit?.image.sniptaleLayerMask?.shape;
  if (!edit?.current() || !shape || !('compound' in shape)) return false;
  const grid = tryImageGrid(edit.image);
  if (!grid) return false;
  const local = point.transform(
    util.invertTransform(util.multiplyTransformMatrices(grid, shape.matrix))
  );
  const part = shape.compound.parts.findLast((item) => containsCompoundPoint(item, local, 0));
  return !!part && editLayerMask(canvas, edit.image, edit.admit, part.id);
}

export function finishMaskGesture(canvas: Canvas | null, object: FabricObject) {
  const edit = canvas && edits.get(canvas);
  return edit?.handle === object ? edit.finish() : null;
}

export function nudgeLayerMask(canvas: Canvas, delta: { deltaX: number; deltaY: number }) {
  return nudgeEditHandle(edits.get(canvas), delta);
}

export function leaveMaskEdit(canvas: Canvas) {
  const edit = edits.get(canvas);
  if (!edit) return false;
  const restore = edit.current();
  canvas.discardActiveObject();
  if (restore) canvas.setActiveObject(edit.image);
  canvas.requestRenderAll();
  return true;
}
