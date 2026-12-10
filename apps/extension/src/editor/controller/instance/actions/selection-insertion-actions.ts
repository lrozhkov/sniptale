import { insertEditorControllerImage, insertEditorControllerTechnicalData } from '../../public-api';
import type {
  EditorTechnicalDataKind,
  EditorTechnicalDataLayout,
} from '../../../../features/editor/document/technical-data';
import type { EditorControllerInstance } from '../types';

export async function insertImageForController(
  controller: EditorControllerInstance,
  dataUrl: string,
  name: string | null = null,
  isCurrent?: () => boolean
): Promise<boolean> {
  return insertEditorControllerImage(controller.getPublicApiAdapter(), dataUrl, name, isCurrent);
}

export function insertTechnicalDataForController(
  controller: EditorControllerInstance,
  kinds: readonly EditorTechnicalDataKind[],
  layout: EditorTechnicalDataLayout = 'column'
): void {
  insertEditorControllerTechnicalData(controller.getPublicApiAdapter(), kinds, layout);
}
