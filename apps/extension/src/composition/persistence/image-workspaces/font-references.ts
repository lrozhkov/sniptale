import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import type { IDBPDatabase } from 'idb';
import { DRAWING_TEXT_FONT_FAMILIES } from '../../../features/drawing/public';
import { normalizeEditorCustomShapeStoredDefinition } from '../../../features/editor/document/rich-shape/custom';
import type { EditorDocument } from '../../../features/editor/document/types';
import { getFrameCalloutLibraryFonts } from '../../../features/highlighter/frame-annotation/callout/font-readiness';
import { parseSerializedFrameAnnotationSnapshot } from '../../../features/highlighter/frame-annotation/parser';
import type { AssetRef } from '../assets/contracts';
import { parseAssetRef } from '../assets/guards';
import { parseFrameAnnotationRasterSnapshots } from '../frame-annotation-raster-jobs';
import {
  ASSET_REFS_STORE,
  EDITOR_CUSTOM_SHAPES_STORE,
  FRAME_ANNOTATION_RASTER_JOBS_STORE,
  IMAGE_WORKSPACES_STORE,
  SCENARIO_STEP_EDITOR_DOCUMENTS_STORE,
  type IndexedDbWriteTransaction,
} from '../infrastructure/indexed-db/core';
import { sameLibrarySourceRef } from '../projects/library-source-ref';
import { parseScenarioStepEditorDocumentEntry } from '../scenario/editor-documents/index.guards';
import { visitImageHistoryDocuments } from './history-codec';
import {
  imageHistoryJsonAssetIds,
  parsePersistedImageHistory,
  type PersistedImageHistory,
} from './history-contracts';
import { parseImageWorkspaceEntry } from './parser';

const NON_TEXT_DRAWINGS: readonly string[] = [
  'pencil',
  'marker',
  'rectangle',
  'ellipse',
  'triangle',
  'parallelogram',
  'arrow',
  'blur',
  'simplify',
];

function retainDrawingFont(object: Record<string, unknown>, retained: Set<string>): void {
  const value = object['sniptaleDrawingJson'];
  if (typeof value !== 'string') throw new Error('Missing editor drawing metadata.');
  const metadata: unknown = JSON.parse(value);
  if (
    !isPlainRecord(metadata) ||
    (metadata['version'] !== 1 && metadata['version'] !== 2) ||
    !isPlainRecord(metadata['object'])
  )
    throw new Error('Invalid editor drawing metadata.');
  const drawing = metadata['object'];
  const kind = drawing['kind'];
  if (kind !== 'text') {
    if (
      object['sniptaleType'] === 'text' ||
      typeof kind !== 'string' ||
      !NON_TEXT_DRAWINGS.includes(kind)
    )
      throw new Error('Unsupported editor drawing metadata.');
    return;
  }
  const family = drawing['fontFamily'];
  if (isLibraryFont(family)) retained.add(family);
  else if (family !== undefined && !DRAWING_TEXT_FONT_FAMILIES.some((preset) => family === preset))
    throw new Error('Invalid editor drawing font.');
}

function retainDocumentFonts(
  document: Pick<EditorDocument, 'canvasJson' | 'richShapes'>,
  retained: Set<string>
): void {
  for (const shape of document.richShapes ?? [])
    if (isLibraryFont(shape.text.fontFamily)) retained.add(shape.text.fontFamily);
  const canvas: unknown = JSON.parse(document.canvasJson);
  if (!isPlainRecord(canvas) || !Array.isArray(canvas['objects']))
    throw new Error('Invalid editor canvas.');
  // Match the editor import traversal, including hidden layers, groups and clip paths.
  let nodes = 0;
  const visit = (value: unknown, depth: number) => {
    if (++nodes > 20_000 || depth > 40 || !isPlainRecord(value))
      throw new Error('Invalid editor canvas object.');
    if (value['sniptaleType'] === 'text' || value['sniptaleDrawingJson'] !== undefined)
      retainDrawingFont(value, retained);
    if (
      value['sniptaleType'] === 'frame-annotation' ||
      value['sniptaleFrameAnnotationJson'] !== undefined
    ) {
      const snapshot = parseSerializedFrameAnnotationSnapshot(value['sniptaleFrameAnnotationJson']);
      if (!snapshot) throw new Error('Invalid editor frame annotation.');
      for (const id of getFrameCalloutLibraryFonts(snapshot, true)) retained.add(id);
    }
    const children = value['objects'];
    if (children !== undefined) {
      if (!Array.isArray(children)) throw new Error('Invalid editor canvas children.');
      for (const child of children) visit(child, depth + 1);
    }
    if (value['clipPath'] !== undefined) visit(value['clipPath'], depth + 1);
  };
  for (const object of canvas['objects']) visit(object, 0);
}

async function retainCustomShapeFonts(tx: IndexedDbWriteTransaction, retained: Set<string>) {
  // Disabled definitions can be enabled and inserted after their original document is deleted.
  let shape = await tx.objectStore(EDITOR_CUSTOM_SHAPES_STORE).openCursor();
  while (shape) {
    const definition = normalizeEditorCustomShapeStoredDefinition(shape.value);
    if (!definition || shape.key !== definition.id) throw new Error('Invalid custom shape.');
    const family = definition.richShapeDefaults?.text?.fontFamily;
    if (isLibraryFont(family)) retained.add(family);
    shape = await shape.continue();
  }
}

async function readHistoryBindings(db: IDBPDatabase, signal?: AbortSignal) {
  const tx = db.transaction([IMAGE_WORKSPACES_STORE, ASSET_REFS_STORE], 'readonly');
  const histories = new Map<string, PersistedImageHistory>();
  const ids = new Set<string>();
  let cursor = await tx.objectStore(IMAGE_WORKSPACES_STORE).openCursor();
  while (cursor) {
    signal?.throwIfAborted();
    const raw: unknown = cursor.value;
    if (!isPlainRecord(raw) || typeof cursor.key !== 'string' || raw['aggregateId'] !== cursor.key)
      throw new Error('Invalid image workspace identity.');
    if (raw['history'] !== undefined) {
      const history = parsePersistedImageHistory(raw['history']);
      if (!history) throw new Error('Invalid image workspace history.');
      histories.set(cursor.key, history);
      for (const id of imageHistoryJsonAssetIds(history)) ids.add(id);
    }
    cursor = await cursor.continue();
  }
  const store = tx.objectStore(ASSET_REFS_STORE);
  const refs = new Map<string, AssetRef>();
  await Promise.all(
    [...ids].map(async (id) => {
      const ref = parseAssetRef(await store.get(id));
      if (!ref || ref.assetId !== id) throw new Error('Missing image history binding.');
      refs.set(id, ref);
    })
  );
  await tx.done;
  return { histories, refs };
}

/**
 * Read OPFS outside the deletion transaction. Recheck history and its immutable bindings
 * there, together with current documents, step editors and pending raster inputs.
 */
export async function prepareImageFontReferences(db: IDBPDatabase, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { histories, refs } = await readHistoryBindings(db, signal);
  const historyFonts = new Set<string>();
  for (const history of histories.values()) {
    await visitImageHistoryDocuments(
      history,
      imageHistoryJsonAssetIds(history).map((id) => refs.get(id)!),
      (document) => retainDocumentFonts(document, historyFonts),
      signal
    );
  }
  return async (tx: IndexedDbWriteTransaction, retained: Set<string>): Promise<void> => {
    signal?.throwIfAborted();
    let checked = 0;
    let workspace = await tx.objectStore(IMAGE_WORKSPACES_STORE).openCursor();
    while (workspace) {
      const entry = parseImageWorkspaceEntry(workspace.value);
      if (!entry || entry.aggregateId !== workspace.key)
        throw new Error('Invalid image workspace.');
      if (entry.history) {
        const previous = histories.get(entry.aggregateId);
        if (!previous || JSON.stringify(previous) !== JSON.stringify(entry.history))
          throw new Error('Image workspace history changed.');
        checked++;
      }
      retainDocumentFonts(entry.document, retained);
      workspace = await workspace.continue();
    }
    if (checked !== histories.size) throw new Error('Image workspace history removed.');
    const store = tx.objectStore(ASSET_REFS_STORE);
    await Promise.all(
      [...refs.values()].map(async (ref) => {
        const current = parseAssetRef(await store.get(ref.assetId));
        if (!current || !sameLibrarySourceRef(current, ref))
          throw new Error('Image history binding changed.');
      })
    );
    for (const id of historyFonts) retained.add(id);
    await retainCustomShapeFonts(tx, retained);
    let step = await tx.objectStore(SCENARIO_STEP_EDITOR_DOCUMENTS_STORE).openCursor();
    while (step) {
      const entry = parseScenarioStepEditorDocumentEntry(step.value);
      if (!entry || entry.stepId !== step.key) throw new Error('Invalid step editor document.');
      retainDocumentFonts(entry.document, retained);
      step = await step.continue();
    }
    for (const job of await tx.objectStore(FRAME_ANNOTATION_RASTER_JOBS_STORE).getAll()) {
      const snapshots = parseFrameAnnotationRasterSnapshots(job);
      if (!snapshots) throw new Error('Invalid raster job snapshots.');
      for (const snapshot of snapshots)
        for (const id of getFrameCalloutLibraryFonts(snapshot, true)) retained.add(id);
    }
    signal?.throwIfAborted();
  };
}
