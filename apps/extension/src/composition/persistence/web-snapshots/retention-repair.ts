import { WEB_SNAPSHOTS_STORE } from '../infrastructure/indexed-db/core.stores';
import type { initDB } from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import {
  ROW_REFERENCE_INDEX,
  QUARANTINED_WEB_SNAPSHOT_REFERENCES,
  UNKNOWN_ASSET_REFERENCES,
} from '../infrastructure/indexed-db/row-index-contract';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import { hasWebSnapshotAssetBindings } from './guards';

const REPAIR_BATCH_SIZE = 32;
type RepairBatchResult = 'drained' | 'quarantined' | 'more';
type SnapshotIndexDatabase = Pick<Awaited<ReturnType<typeof initDB>>, 'getKeyFromIndex'>;

export async function hasQuarantinedWebSnapshotReferences(
  db: SnapshotIndexDatabase
): Promise<boolean> {
  return (
    (await db.getKeyFromIndex(
      WEB_SNAPSHOTS_STORE,
      ROW_REFERENCE_INDEX,
      QUARANTINED_WEB_SNAPSHOT_REFERENCES
    )) !== undefined
  );
}

async function repairBatch(signal?: AbortSignal): Promise<RepairBatchResult> {
  return runWithIndexedDbMutation(async (db) => {
    if (signal?.aborted) return 'drained';
    const tx = db.transaction(WEB_SNAPSHOTS_STORE, 'readwrite');
    try {
      const store = tx.objectStore(WEB_SNAPSHOTS_STORE);
      const index = store.index(ROW_REFERENCE_INDEX);
      if ((await index.getKey(QUARANTINED_WEB_SNAPSHOT_REFERENCES)) !== undefined) {
        await tx.done;
        return 'quarantined';
      }
      const records: unknown[] = await index.getAll(UNKNOWN_ASSET_REFERENCES, REPAIR_BATCH_SIZE);
      let quarantined = false;
      for (const record of records) {
        if (signal?.aborted) break;
        await store.put(record);
        if (!hasWebSnapshotAssetBindings(record)) quarantined = true;
      }
      await tx.done;
      if (quarantined) return 'quarantined';
      return records.length === REPAIR_BATCH_SIZE ? 'more' : 'drained';
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
}

/** Reproject legacy markers and report a durable block on automatic byte cleanup. */
export async function repairWebSnapshotAssetReferences(
  db: SnapshotIndexDatabase,
  signal?: AbortSignal
): Promise<boolean> {
  if (signal?.aborted) return false;
  if (await hasQuarantinedWebSnapshotReferences(db)) return true;
  if (
    (await db.getKeyFromIndex(
      WEB_SNAPSHOTS_STORE,
      ROW_REFERENCE_INDEX,
      UNKNOWN_ASSET_REFERENCES
    )) === undefined
  )
    return false;
  while (!signal?.aborted) {
    const result = await repairBatch(signal);
    if (result !== 'more') return result === 'quarantined';
  }
  return false;
}
