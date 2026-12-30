import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { IndexedDbWriteTransaction } from '../infrastructure/indexed-db/core';
import { SYNC_CAPTURE_STORE } from '../infrastructure/indexed-db/core.stores';
import { parseSyncCaptureRecord } from './guards';

// Reject opaque portable payloads and native editor snapshots before decoding their resources.
// The full owner parser still has to admit each record that passes this filter.
function hasPendingSnapshot(value: unknown): boolean {
  if (!isRecord(value) || value['kind'] !== 'sync-operation') return false;
  if (value['phase'] === 'prepared') return true;
  if (value['phase'] !== 'native') return false;
  const change = value['change'];
  if (!isRecord(change)) return true;
  if (change['kind'] === 'image') {
    const rows = change['rows'];
    return !isRecord(rows) || rows['workspace'] !== null;
  }
  return change['kind'] !== 'media' && change['kind'] !== 'tombstone';
}

/** Unpublished snapshots can outlive their local project. Publication leaves only facts and pins. */
export async function assertSyncFontCleanupSafe(tx: IndexedDbWriteTransaction): Promise<void> {
  let cursor = await tx.objectStore(SYNC_CAPTURE_STORE).openCursor();
  while (cursor) {
    const raw: unknown = cursor.value;
    if (hasPendingSnapshot(raw)) throw new Error('Pending sync snapshot may reference fonts.');
    const record = parseSyncCaptureRecord(raw);
    if (!record || record.key !== cursor.primaryKey) throw new Error('Invalid sync capture.');
    cursor = await cursor.continue();
  }
}
