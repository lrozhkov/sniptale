import { Group, Path, type Point, util, type Canvas, type FabricObject } from 'fabric';
import type { CompoundPart, CompoundShape } from '../../../features/editor/document/compound-shape';
import { containsCompoundPoint } from '../../../features/editor/document/compound-geometry';
import { EditorSelectionCanvas } from '../../document/canvas-surface/canvas-selection';
import { compoundPlane, createCompoundPath, isCompoundObject } from '../../objects/compound-shape';
import { presentCompoundPreview } from '../../document/canvas-surface/compound-preview';
import { restoreCompoundPart } from '../../drawing/object/compound-part';
import {
  getEditorDocumentTransitionRevision,
  hasPendingEditorDocumentTransition,
} from '../history/transition-queue';
import { nudgeEditHandle } from '../tools/nudge';
import { ownsCompoundMember, reportCompoundFailure } from './compound';

type Owner = Path & { sniptaleCompoundShape: CompoundShape };
interface PartEdit {
  owner: Owner;
  handle: FabricObject;
  current: () => boolean;
  finish: () => boolean;
}
const edits = new WeakMap<Canvas, PartEdit>();

function hitPart(owner: Owner, point: Point) {
  const local = point.transform(util.invertTransform(compoundPlane(owner)));
  const { style, parts } = owner.sniptaleCompoundShape;
  return parts.findLast((part) => containsCompoundPoint(part, local, style.strokeWidth / 2));
}

function updatePath(owner: Owner, next: Path, shape: CompoundShape) {
  const scene = next.calcTransformMatrix();
  const placement = owner.parent
    ? util.multiplyTransformMatrices(
        util.invertTransform(owner.parent.calcTransformMatrix()),
        scene
      )
    : scene;
  owner.sniptaleCompoundShape = shape;
  owner.set({
    width: next.width,
    height: next.height,
    path: next.path,
    pathOffset: next.pathOffset,
    dirty: true,
  });
  util.applyTransformToObject(owner, placement);
  owner.setCoords();
  owner.parent?.triggerLayout();
  next.dispose();
}

function begin(canvas: Canvas, owner: Owner, initial: CompoundPart) {
  const revision = getEditorDocumentTransitionRevision(canvas);
  let accepted = owner.sniptaleCompoundShape;
  let part = initial;
  const handle = restoreCompoundPart(part, compoundPlane(owner));
  delete handle.sniptaleDrawingJson;
  handle.sniptaleType = 'compound-shape';
  handle.canvas = canvas;
  handle.set({ objectCaching: false, transparentCorners: false });
  handle.render = () => undefined;
  let reset = util.saveObjectTransform(handle);
  let clearDraft: (() => void) | undefined;
  const clear = () => {
    clearDraft?.();
    clearDraft = undefined;
  };
  const current = () =>
    !canvas.disposed &&
    canvas.getActiveObject() === handle &&
    owner.sniptaleCompoundShape === accepted &&
    ownsCompoundMember(canvas, owner) &&
    getEditorDocumentTransitionRevision(canvas) === revision &&
    !hasPendingEditorDocumentTransition(canvas);
  const proposed = () => {
    const plane = compoundPlane(owner);
    const matrix = util.multiplyTransformMatrices(
      util.invertTransform(plane),
      handle.calcTransformMatrix()
    );
    const changed = { ...part, matrix };
    const shape = {
      ...accepted,
      parts: accepted.parts.map((item) => (item === part ? changed : item)),
    };
    const path = createCompoundPath(shape, owner.sniptaleId!, owner.sniptaleLabel!, plane);
    return { changed, shape, path };
  };
  const preview = () => {
    clear();
    if (!current()) return;
    const { path } = proposed();
    const transform = handle.calcTransformMatrix();
    if (path instanceof Path)
      clearDraft = presentCompoundPreview(canvas, {
        members: [owner],
        path,
        current: () =>
          current() && handle.calcTransformMatrix().every((n, i) => n === transform[i]),
      });
  };
  const finish = () => {
    clear();
    if (!current()) return false;
    const { changed, shape, path } = proposed();
    if (!(path instanceof Path)) {
      handle.set(reset);
      handle.setCoords();
      canvas.requestRenderAll();
      reportCompoundFailure(path === 'empty');
      return false;
    }
    if (changed.matrix.every((value, i) => value === part.matrix[i])) {
      path.dispose();
      return false;
    }
    updatePath(owner, path, shape);
    part = changed;
    accepted = shape;
    reset = util.saveObjectTransform(handle);
    canvas.requestRenderAll();
    return true;
  };
  handle.on({ moving: preview, scaling: preview, rotating: preview, skewing: preview });
  handle.on('deselected', () => handle.dispose());
  handle.onDeselect = () => {
    if (canvas._currentTransform?.target === handle && canvas instanceof EditorSelectionCanvas)
      canvas.cancelCurrentTransform();
    clear();
    if (edits.get(canvas)?.handle === handle) edits.delete(canvas);
    return false;
  };
  canvas.discardActiveObject();
  edits.set(canvas, { owner, handle, current, finish });
  canvas.setActiveObject(handle);
  if (canvas instanceof EditorSelectionCanvas) canvas.setLayerSelectionPriority(handle);
  handle.setCoords();
  canvas.requestRenderAll();
}

export function editCompoundAtPoint(canvas: Canvas, owner: FabricObject, point: Point) {
  if (
    !isCompoundObject(owner) ||
    !ownsCompoundMember(canvas, owner) ||
    hasPendingEditorDocumentTransition(canvas)
  )
    return false;
  const part = hitPart(owner, point);
  if (!part) return false;
  begin(canvas, owner, part);
  return true;
}

export function editCompoundById(canvas: Canvas, id: string) {
  const visit = (objects: FabricObject[]): boolean =>
    objects.some((object) => {
      if (object instanceof Group && object.sniptaleType === 'group')
        return visit(object.getObjects());
      if (!isCompoundObject(object)) return false;
      const part = object.sniptaleCompoundShape.parts.find((item) => item.id === id);
      if (!part) return false;
      if (ownsCompoundMember(canvas, object) && !hasPendingEditorDocumentTransition(canvas))
        begin(canvas, object, part);
      return true;
    });
  return visit(canvas.getObjects());
}

export function finishCompoundGesture(canvas: Canvas | null, object: FabricObject) {
  const edit = canvas && edits.get(canvas);
  if (!edit || object !== edit.handle) return null;
  return edit.finish();
}

export function nudgeCompoundPart(canvas: Canvas, delta: { deltaX: number; deltaY: number }) {
  return nudgeEditHandle(edits.get(canvas), delta);
}

export function leaveCompoundEdit(canvas: Canvas) {
  const edit = edits.get(canvas);
  if (!edit) return false;
  const restore = edit.current();
  canvas.discardActiveObject();
  if (restore) canvas.setActiveObject(edit.owner);
  canvas.requestRenderAll();
  return true;
}
