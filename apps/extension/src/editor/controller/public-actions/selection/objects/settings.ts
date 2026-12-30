import {
  createDrawingCleanup,
  type DrawingToolDefaults,
} from '../../../../../features/drawing/public';
import { readEditorDrawingObject } from '../../../../drawing/object/metadata';
import {
  cancelPendingEditorSimplify,
  requestEditorSimplify,
} from '../../../../drawing/simplify-runtime';
import type { Canvas } from 'fabric';

import { useEditorStore } from '../../../../state/useEditorStore';
import { applySelectionToolSettingsToObjects } from '../../../selection';
import { getSingleSelectionType } from '../../../../document/model';
import { getMutableEditorSelection } from './active-selection';
import { isTextbox } from '../../../core/helpers';
import { setEditingTextboxFont } from '../../../document/objects/textbox-lifecycle';

type SelectionSettingsOptions = {
  canvas: Canvas | null;
  textPatch?: Partial<DrawingToolDefaults['text']> | undefined;
  prepareObject: (object: import('fabric').FabricObject) => void;
  withHistoryMuted: <T>(callback: () => T) => T;
  syncRuntimeState: () => void;
};

function runSelectionSettingsMutation(options: SelectionSettingsOptions, preview = false): boolean {
  const { canvas, withHistoryMuted } = options;
  if (!canvas) {
    return false;
  }
  const activeObjects = getMutableEditorSelection(canvas);
  if (!activeObjects) {
    return false;
  }

  const selectedType = getSingleSelectionType(activeObjects);
  if (!selectedType || (options.textPatch && selectedType !== 'text')) {
    return false;
  }

  const [active] = activeObjects;
  const family = options.textPatch?.fontFamily;
  if (family && active && activeObjects.length === 1 && isTextbox(active) && active.isEditing) {
    return withHistoryMuted(() => setEditingTextboxFont(active, family));
  }

  if (
    selectedType === 'blur' &&
    !preview &&
    useEditorStore.getState().selectionToolSettings.blur.clean
  ) {
    for (const object of activeObjects) {
      const drawing = readEditorDrawingObject(object);
      if (drawing?.kind === 'blur') {
        const replacement = createDrawingCleanup(drawing);
        requestEditorSimplify(canvas, object, replacement.settings, false, false, replacement);
      }
    }
    return false;
  }

  if (selectedType === 'simplify' && activeObjects.length === 1 && activeObjects[0]) {
    requestEditorSimplify(
      canvas,
      activeObjects[0],
      useEditorStore.getState().selectionToolSettings.simplify,
      preview
    );
    return false;
  }

  if (selectedType === 'blur' && !preview) cancelPendingEditorSimplify(canvas);

  withHistoryMuted(() => {
    const settings = useEditorStore.getState().selectionToolSettings;
    applySelectionToolSettingsToObjects(
      canvas,
      activeObjects,
      selectedType,
      options.textPatch ? { ...settings, text: options.textPatch } : settings,
      options.prepareObject
    );
    canvas?.requestRenderAll();
  });

  return true;
}

export function applyEditorSelectionSettings(
  options: SelectionSettingsOptions & {
    commitHistory: () => void;
  }
): void {
  if (runSelectionSettingsMutation(options)) {
    options.commitHistory();
    options.syncRuntimeState();
  }
}

export function previewEditorSelectionSettings(options: SelectionSettingsOptions): void {
  if (runSelectionSettingsMutation(options, true)) {
    options.syncRuntimeState();
  }
}
