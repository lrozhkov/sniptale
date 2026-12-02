import { insertEditorImageObject, insertEditorTechnicalDataObject } from '../../public-actions';
import type {
  EditorTechnicalDataKind,
  EditorTechnicalDataLayout,
} from '../../../../features/editor/document/technical-data';
import { insertEditorControllerRichShapeFromAdapter } from '../rich-shape-adapter';
import type { EditorInsertionControllerApi } from './contracts';
import {
  getEditorDocumentTransitionRevision,
  hasPendingEditorDocumentTransition,
} from '../../history/transition-queue';

export async function insertEditorControllerImage(
  controller: EditorInsertionControllerApi,
  dataUrl: string,
  name: string | null = null,
  isCurrent?: () => boolean
): Promise<boolean> {
  const { canvas, source } = controller;
  if (isCurrent?.() === false || hasPendingEditorDocumentTransition(canvas)) return false;
  const revision = getEditorDocumentTransitionRevision(canvas);
  return insertEditorImageObject({
    canvas,
    source,
    isCurrent: () =>
      isCurrent?.() !== false &&
      controller.canvas === canvas &&
      controller.source === source &&
      !hasPendingEditorDocumentTransition(canvas) &&
      getEditorDocumentTransitionRevision(canvas) === revision,
    dataUrl,
    name,
    prepareObject: (object) => controller.prepareObject(object),
    nextLabelIndex: () => controller.nextLabelIndex('image'),
    commitHistory: () => controller.commitHistory(),
    syncRuntimeState: () => controller.syncRuntimeState(),
  });
}

export function insertEditorControllerTechnicalData(
  controller: EditorInsertionControllerApi,
  kinds: readonly EditorTechnicalDataKind[],
  layout: EditorTechnicalDataLayout = 'column'
): void {
  insertEditorTechnicalDataObject({
    canvas: controller.canvas,
    source: controller.source,
    kinds,
    layout,
    prepareObject: (object) => controller.prepareObject(object),
    nextLabelIndex: () => controller.nextLabelIndex('text'),
    commitHistory: () => controller.commitHistory(),
    syncRuntimeState: () => controller.syncRuntimeState(),
  });
}

export function insertEditorControllerRichShape(
  controller: EditorInsertionControllerApi,
  shapeId: string
): void {
  insertEditorControllerRichShapeFromAdapter(controller, shapeId);
}
