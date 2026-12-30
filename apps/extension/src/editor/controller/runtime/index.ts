import { hasPendingEditorFreehandCompletion } from '../draw-workflow/released';
import { reconcileEditorDrawingSelectionContinuity } from '../draw-workflow/selection-actions-continuity';
import { readEditorHistoryState } from '../history';
import type { Canvas, FabricObject } from 'fabric';
import type { EditorViewportState } from '../../../features/editor/document/types';
import type { SnapshotHistory } from '@sniptale/foundation/history/snapshot-history';
import { useEditorStore } from '../../state/useEditorStore';
import { collectLayers, getObjectDimensions } from '../document/layers';
import { isRichShapeObject } from '../../objects/rich-shape';
import { syncSelectionToolSettingsFromObject } from '../selection';
import { getSingleSelectionType, isUserObject, isBrowserFrameObject } from '../../document/model';
import { readEditorDrawingObject } from '../../drawing/object/metadata';

function getSelectedObjectLabel(object: FabricObject | null): string | null {
  if (!object || !isRichShapeObject(object)) {
    return null;
  }

  return object.sniptaleRichShape.source?.name ?? object.sniptaleRichShape.shapeKind;
}

function getSelectedObject(activeObjects: FabricObject[]) {
  const [singleActiveObject] = activeObjects;
  return activeObjects.length === 1 && singleActiveObject ? singleActiveObject : null;
}

export function syncEditorRuntimeState(
  canvas: Canvas | null,
  history: SnapshotHistory<string> | null,
  cropGuide: FabricObject | null,
  cropSelection: { left: number; top: number; width: number; height: number } | null,
  viewport: EditorViewportState
): void {
  const store = useEditorStore.getState();
  const layers = collectLayers(canvas);
  const activeObjects = canvas?.getActiveObjects().filter(isUserObject) ?? [];
  reconcileEditorDrawingSelectionContinuity(canvas, activeObjects.length > 0);
  const selectedObjectIds = activeObjects
    .map((object) => object.sniptaleId)
    .filter((id): id is string => Boolean(id));
  const singleType = activeObjects.some(
    (member) => member.sniptaleType === 'compound-shape' && !member.sniptaleCompoundShape
  )
    ? null
    : getSingleSelectionType(activeObjects);
  const selectedObject = getSelectedObject(activeObjects);
  const selectedObjectsAreDrawing =
    activeObjects.length > 0 && activeObjects.every((object) => readEditorDrawingObject(object));
  const selectedDimensions = selectedObject ? getObjectDimensions(selectedObject) : null;

  if (selectedObject && singleType) {
    syncSelectionToolSettingsFromObject(selectedObject, singleType);
  }

  const historyState = readEditorHistoryState(
    history,
    hasPendingEditorFreehandCompletion(canvas) ? 1 : 0
  );

  store.syncRuntime({
    layers,
    selection: {
      hasSelection: activeObjects.length > 0,
      selectedObjectsAreDrawing,
      selectedObjectCount: activeObjects.length,
      selectedObjectType: singleType,
      selectedObjectId: selectedObject
        ? ((selectedObject.sniptaleId ?? null) as string | null)
        : null,
      selectedObjectIds,
      selectedObjectLabel: getSelectedObjectLabel(selectedObject),
      selectedObjectLocked: Boolean(selectedObject?.sniptaleLocked),
      selectedObjectWidth: selectedDimensions?.width ?? null,
      selectedObjectHeight: selectedDimensions?.height ?? null,
    },
    cropReady: Boolean(cropGuide && cropSelection),
    cropSelection,
    history: historyState,
    viewport,
    frame: store.frame,
    browserFrame: {
      ...store.browserFrame,
      enabled: (canvas?.getObjects?.() ?? []).some(isBrowserFrameObject),
    },
  });
}

export function scheduleEditorZoomToFit(callback: () => void): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(callback);
  });
}

/** Publishes only Undo availability while the released stroke awaits its scene capture. */
export function syncEditorHistoryRuntimeState(
  canvas: Canvas | null,
  history: SnapshotHistory<string> | null
): void {
  const store = useEditorStore.getState();
  store.syncRuntime({
    cropReady: store.cropReady,
    cropSelection: store.cropSelection,
    history: readEditorHistoryState(history, hasPendingEditorFreehandCompletion(canvas) ? 1 : 0),
  });
}
