import type { EditorDocument } from '../../../features/editor/document/types';
import type { EditorRenderToDataUrlOptions } from '../model/render-options';
import type { EditorSessionAutosaveService } from '../session-autosave';

export interface CanvasReadyPort {
  canvas: unknown | null;
}

export interface EditorDocumentOpenPort extends CanvasReadyPort {
  autosaveService?: Pick<
    EditorSessionAutosaveService,
    'beginHydration' | 'flushAutosave' | 'prepareCheckpointExit' | 'persistSnapshot'
  > | null;
  exportDocument?(): EditorDocument;
  loadDocument(document: EditorDocument): Promise<void>;
  openImage(dataUrl: string, name?: string | null): Promise<void>;
}

export interface EditorDocumentInsertImagePort {
  insertImage(dataUrl: string, name?: string | null, isCurrent?: () => boolean): Promise<boolean>;
}

export interface EditorDocumentExportPort {
  exportDocument(): EditorDocument;
  getRasterRuntime?(): { prepareRasterSave(): Promise<void> } | null;
}

export interface EditorRenderedImagePort extends EditorDocumentExportPort {
  renderToDataUrl(options: EditorRenderToDataUrlOptions): string;
  renderForExport?(options: EditorRenderToDataUrlOptions): Promise<string>;
}
