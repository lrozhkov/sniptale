import { createSyncProductClient } from '../../../platform/runtime-messaging/sync-product-client';
import type { EditorDocument } from '../../../features/editor/document/types';
import type { EditorSessionAutosaveService } from '../session-autosave';

/** Complete the local save and request early publication of its exact pending checkpoint. */
export async function flushEditorDocumentForExit(
  autosave: Pick<EditorSessionAutosaveService, 'flushAutosave' | 'prepareCheckpointExit'>,
  getDocument: () => EditorDocument,
  intent?: 'save-and-return'
): Promise<void> {
  if (!autosave.prepareCheckpointExit) {
    if (intent) throw new Error('Editor save preparation is unavailable.');
    await autosave.flushAutosave(getDocument);
    return;
  }
  const exit = intent
    ? await autosave.prepareCheckpointExit(getDocument, intent)
    : await autosave.prepareCheckpointExit(getDocument);
  // Only a separate, confirmed file discard can intentionally have an unsaved document.
  if (!exit.receipt && !intent) return;
  if (!exit.isCurrent()) throw new Error('Editor document changed during exit.');
  if (!exit.receipt) return;
  try {
    await createSyncProductClient().requestCheckpointExit(exit.receipt);
  } catch {
    // The durable interval remains the recovery path when advisory delivery fails.
  }
  if (!exit.isCurrent()) throw new Error('Editor document changed during exit.');
}
