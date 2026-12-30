import {
  applyEditorSelectionSettingsViaController,
  deleteEditorControllerSelection,
  duplicateEditorControllerSelection,
  previewEditorSelectionSettingsViaController,
  redoEditorControllerSnapshot,
  resetEditorControllerToOriginal,
  restoreEditorControllerOriginalDocument,
  undoEditorControllerSnapshot,
} from '../../public-api';
import type { EditorDocument } from '../../../../features/editor/document/types';
import type { DrawingToolDefaults } from '../../../../features/drawing/public';
import {
  applyEditorTextSelectionStyle,
  type EditorTextInlineStyleCommand,
} from '../../text-formatting';
import type { EditorControllerInstance } from '../types';

export function applySelectionSettingsForController(
  controller: EditorControllerInstance,
  textPatch?: Partial<DrawingToolDefaults['text']>
): void {
  applyEditorSelectionSettingsViaController(controller.getPublicApiAdapter(), textPatch);
}

export function previewSelectionSettingsForController(
  controller: EditorControllerInstance,
  textPatch?: Partial<DrawingToolDefaults['text']>
): void {
  previewEditorSelectionSettingsViaController(controller.getPublicApiAdapter(), textPatch);
}

export function applyTextSelectionStyleForController(
  controller: EditorControllerInstance,
  command: EditorTextInlineStyleCommand
): boolean {
  return applyEditorTextSelectionStyle(controller.getPublicApiAdapter(), command);
}

export async function undoForController(controller: EditorControllerInstance): Promise<void> {
  await undoEditorControllerSnapshot(controller.getPublicApiAdapter());
}

export async function redoForController(controller: EditorControllerInstance): Promise<void> {
  await redoEditorControllerSnapshot(controller.getPublicApiAdapter());
}

export async function resetToOriginalForController(
  controller: EditorControllerInstance
): Promise<void> {
  await resetEditorControllerToOriginal(controller.getPublicApiAdapter());
}

export async function restoreOriginalDocumentForController(
  controller: EditorControllerInstance,
  original: EditorDocument,
  isCurrent: () => boolean
): Promise<void> {
  const autosaveService = controller.autosaveService;
  await restoreEditorControllerOriginalDocument(
    controller.getPublicApiAdapter(),
    original,
    autosaveService ? () => autosaveService.saveNow(() => controller.exportDocument()) : undefined,
    isCurrent
  );
}

export function deleteSelectionForController(controller: EditorControllerInstance): void {
  deleteEditorControllerSelection(controller.getPublicApiAdapter());
}

export async function duplicateSelectionForController(
  controller: EditorControllerInstance
): Promise<void> {
  await duplicateEditorControllerSelection(controller.getPublicApiAdapter());
}
