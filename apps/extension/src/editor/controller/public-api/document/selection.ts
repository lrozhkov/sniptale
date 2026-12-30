import type { Canvas } from 'fabric';
import type { DrawingToolDefaults } from '../../../../features/drawing/public';

import { applyEditorSelectionSettings } from '../../public-actions';
import { previewEditorSelectionSettings } from '../../public-actions/selection/objects/settings';

type EditorSelectionCanvasSource = {
  canvas: Canvas | null;
  prepareObject: EditorSelectionApplyControllerPrepare;
};

type EditorSelectionApplyControllerPrepare = (object: import('fabric').FabricObject) => void;

type EditorSelectionHistoryScope = {
  withHistoryMuted: <T>(callback: () => T) => T;
};

type EditorSelectionHistoryCommit = {
  commitHistory: () => void;
};

type EditorSelectionRuntimeSync = {
  syncRuntimeState: () => void;
};

type EditorSelectionApplyController = EditorSelectionCanvasSource &
  EditorSelectionHistoryScope &
  EditorSelectionHistoryCommit &
  EditorSelectionRuntimeSync;

type EditorSelectionPreviewController = EditorSelectionCanvasSource &
  EditorSelectionHistoryScope &
  EditorSelectionRuntimeSync;

export function applyEditorSelectionSettingsViaController(
  controller: EditorSelectionApplyController,
  textPatch?: Partial<DrawingToolDefaults['text']>
): void {
  applyEditorSelectionSettings({
    canvas: controller.canvas,
    textPatch,
    prepareObject: (object) => controller.prepareObject(object),
    withHistoryMuted: (callback) => controller.withHistoryMuted(callback),
    commitHistory: () => controller.commitHistory(),
    syncRuntimeState: () => controller.syncRuntimeState(),
  });
}

export function previewEditorSelectionSettingsViaController(
  controller: EditorSelectionPreviewController,
  textPatch?: Partial<DrawingToolDefaults['text']>
): void {
  previewEditorSelectionSettings({
    canvas: controller.canvas,
    textPatch,
    prepareObject: (object) => controller.prepareObject(object),
    withHistoryMuted: (callback) => controller.withHistoryMuted(callback),
    syncRuntimeState: () => controller.syncRuntimeState(),
  });
}
