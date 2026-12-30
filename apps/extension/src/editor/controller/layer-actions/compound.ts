import { ActiveSelection, type Canvas, type FabricObject } from 'fabric';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { translate } from '../../../platform/i18n';
import {
  type CompoundOperation,
  type CompoundPart,
  type CompoundShape,
} from '../../../features/editor/document/compound-shape';
import { resolveEditorCanvasFormat } from '../../../features/editor/document/guards';
import { compoundPlane, createCompoundPath, isCompoundObject } from '../../objects/compound-shape';
import { presentCompoundPreview } from '../../document/canvas-surface/compound-preview';
import { readCompoundPart, restoreCompoundPart } from '../../drawing/object/compound-part';
import {
  getEditorDocumentTransitionRevision,
  hasPendingEditorDocumentTransition,
} from '../history/transition-queue';
import {
  captureEditorHistoryCheckpoint,
  flushDeferredEditorHistory,
  readCurrentEditorSnapshot,
} from '../history';
import { captureCanvasObjects, serializeEditorCanvasObject } from '../document/serialization';
import type { EditorControllerPublicApiAdapter } from '../public-api/types';

export type LayerChangeController = Pick<
  EditorControllerPublicApiAdapter,
  | 'canvas'
  | 'source'
  | 'history'
  | 'layerMutationToken'
  | 'activeTool'
  | 'prepareObject'
  | 'commitHistory'
  | 'syncRuntimeState'
  | 'withHistoryMuted'
>;

export function ownsCompoundMember(canvas: Canvas, object: FabricObject) {
  let target = object;
  while (true) {
    if (
      target.visible === false ||
      target.sniptaleLocked ||
      target.sniptaleContentLocked ||
      !target.sniptaleId
    )
      return false;
    const parent = target.parent;
    if (!parent) return canvas.getObjects().includes(target);
    if (parent.sniptaleType !== 'group' || !parent.getObjects().includes(target)) return false;
    target = parent;
  }
}

function readSelection(canvas: Canvas) {
  const active = canvas.getActiveObjects();
  const parent = active[0]?.parent;
  const collection = parent ?? canvas;
  const stack = collection.getObjects();
  const members = stack.filter((member) => active.includes(member));
  if (
    !members.length ||
    members.length !== active.length ||
    members.some((obj) => !ownsCompoundMember(canvas, obj) || obj.parent !== parent)
  )
    return null;
  const first = members[0]!;
  if (members.length === 1)
    return isCompoundObject(first)
      ? { members, stack, collection, existing: first, parts: first.sniptaleCompoundShape.parts }
      : null;
  const parts: CompoundPart[] = [];
  for (const member of members) {
    const part = readCompoundPart(member);
    if (!part) return null;
    parts.push(part);
  }
  return { members, stack, collection, existing: null, parts };
}

export function reportCompoundFailure(empty = false) {
  showToast(
    empty
      ? translate('editor.toolbar.contourEmpty')
      : translate('editor.toolbar.contourUnavailable'),
    'warning',
    5000
  );
}

// Test the proposed versions against a detached history graph before touching the collection.
export function canCommitLayerChange(
  controller: Pick<LayerChangeController, 'canvas' | 'history'>,
  members: FabricObject[],
  replace: (item: Record<string, unknown>) => unknown[],
  sourceImageData?: string
) {
  const { canvas, history } = controller;
  if (!canvas || !history) return false;
  flushDeferredEditorHistory(history);
  const current = readCurrentEditorSnapshot(history);
  if (!current) return false;
  const ids = new Set(members.map((member) => member.sniptaleId));
  const captured = captureCanvasObjects(canvas);
  let replaced = 0;
  function substitute(items: unknown[]): unknown[] {
    return items.flatMap((item): unknown[] => {
      if (!isRecord(item)) return [item];
      const id = item['sniptaleId'];
      if (typeof id === 'string' && ids.has(id)) {
        replaced++;
        return replace(item);
      }
      if (Array.isArray(item['objects'])) item['objects'] = substitute(item['objects']);
      return [item];
    });
  }
  const candidate = { ...captured, objects: substitute(captured.objects) };
  if (replaced !== members.length) return false;
  const { vectorDefinitions, ...document } = current;
  const format = resolveEditorCanvasFormat(candidate, vectorDefinitions);
  const proposed = captureEditorHistoryCheckpoint(history, {
    ...document,
    ...format,
    ...(sourceImageData ? { sourceImageData } : {}),
    canvasJson: JSON.stringify(candidate),
  });
  return (
    !!proposed &&
    proposed.cursor > 0 &&
    proposed.snapshots[proposed.cursor - 1] === history.getCurrent()
  );
}

function selectObjects(canvas: Canvas, objects: FabricObject[]) {
  canvas.setActiveObject(
    objects.length === 1 ? objects[0]! : new ActiveSelection(objects, { canvas })
  );
  canvas.requestRenderAll();
}

function replace(
  controller: LayerChangeController,
  canvas: Canvas,
  selection: NonNullable<ReturnType<typeof readSelection>>,
  next: FabricObject[]
) {
  const { members, stack, collection } = selection;
  const at = stack.indexOf(members.at(-1)!) - members.length + 1;
  try {
    next.forEach((object) => controller.prepareObject(object));
    const top = members.at(-1)!.sniptaleId;
    if (
      !canCommitLayerChange(controller, members, (item) =>
        item['sniptaleId'] === top ? next.map((obj) => serializeEditorCanvasObject(obj)) : []
      )
    )
      return false;
  } catch {
    // Admission may reject a combined document even if the selected parts are valid.
    return false;
  }
  controller.withHistoryMuted(() => {
    canvas.discardActiveObject();
    collection.remove(...members);
    collection.insertAt(at, ...next);
    selectObjects(canvas, next);
  });
  controller.commitHistory();
  controller.syncRuntimeState();
  return true;
}

export type CompoundActions = NonNullable<ReturnType<typeof getCompoundActions>>;

/** One menu lifetime is tied to exactly the selected objects, their parent and their accepted order. */
export function getCompoundActions(controller: LayerChangeController) {
  const { canvas, source, layerMutationToken } = controller;
  if (
    !canvas ||
    controller.activeTool !== 'select' ||
    canvas._currentTransform ||
    hasPendingEditorDocumentTransition(canvas)
  )
    return null;
  const selection = readSelection(canvas);
  if (!selection) return null;
  const { existing, members, parts, stack, collection } = selection;
  const revision = getEditorDocumentTransitionRevision(canvas);
  const transforms = members.map((member) => member.calcTransformMatrix().slice());
  const accepted = existing?.sniptaleCompoundShape;
  const current = () => {
    if (
      controller.canvas !== canvas ||
      controller.source !== source ||
      controller.layerMutationToken !== layerMutationToken ||
      canvas.disposed ||
      controller.activeTool !== 'select' ||
      canvas._currentTransform ||
      hasPendingEditorDocumentTransition(canvas) ||
      revision !== getEditorDocumentTransitionRevision(canvas) ||
      existing?.sniptaleCompoundShape !== accepted
    )
      return false;
    const active = canvas.getActiveObjects();
    const order = collection.getObjects();
    return (
      active.length === members.length &&
      stack.length === order.length &&
      stack.every((o, i) => order[i] === o) &&
      members.every(
        (o, i) =>
          active.includes(o) &&
          ownsCompoundMember(canvas, o) &&
          o.calcTransformMatrix().every((n, j) => n === transforms[i]![j])
      )
    );
  };
  let clear: (() => void) | undefined;
  const cancel = () => {
    clear?.();
    clear = undefined;
  };
  function make(operation: CompoundOperation) {
    const shape: CompoundShape = {
      version: 1,
      operation,
      parts,
      style: accepted?.style ?? parts[0]!.style,
    };
    return createCompoundPath(
      shape,
      existing?.sniptaleId ?? crypto.randomUUID(),
      existing?.sniptaleLabel ?? translate('editor.runtime.compoundShape'),
      existing ? compoundPlane(existing) : undefined
    );
  }
  const finish = (next: FabricObject[]) => {
    cancel();
    if (current() && replace(controller, canvas, selection, next)) return true;
    next.forEach((object) => object.dispose());
    reportCompoundFailure();
    return false;
  };
  return {
    operation: accepted?.operation ?? null,
    isCurrent: current,
    cancel,
    preview(operation: CompoundOperation) {
      cancel();
      if (!current()) return 'unavailable' as const;
      const path = make(operation);
      if (!path) return 'unavailable' as const;
      if (path === 'empty') return 'empty' as const;
      clear = presentCompoundPreview(canvas, { members, path, current });
      return 'ready' as const;
    },
    apply(operation: CompoundOperation) {
      cancel();
      if (!current() || accepted?.operation === operation) return false;
      const path = make(operation);
      if (!path || path === 'empty') {
        reportCompoundFailure(path === 'empty');
        return false;
      }
      return finish([path]);
    },
    separate() {
      if (!current() || !existing) return false;
      const plane = compoundPlane(existing);
      return finish(parts.map((part) => restoreCompoundPart(part, plane)));
    },
  };
}
