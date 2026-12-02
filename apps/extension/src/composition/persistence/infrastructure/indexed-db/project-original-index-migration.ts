import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { projectRowReferenceKeys } from '../../assets/retention-index-projection';
import { MEDIA_LIBRARY_STORE } from './core.stores';
import { readPendingDeletionReferenceBackfill } from './deletion-index-migration';
import { readPendingDraftExpiryBackfill } from './draft-expiry-index';
import { readPendingLegacyLibraryProjectMigration } from './legacy-library-projects-migration';
import {
  COLLECTABLE_PROJECT_ORIGINAL,
  ROW_REFERENCE_FIELD,
  withRowReferenceMetadata,
} from './row-index-contract';
import type { DatabaseMigrationSource, UpgradeTransaction } from './upgrade/types';

const pageSize = 128;
const baseReserve = 64 * 1024;
const markerReserve = 1024;

function addOriginalCandidateMetadata(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const current = raw[ROW_REFERENCE_FIELD];
  const hadKey = Array.isArray(current) && current.includes(COLLECTABLE_PROJECT_ORIGINAL);
  if (!hadKey && raw['savedIndependently'] !== false) return raw;
  const keys = projectRowReferenceKeys(MEDIA_LIBRARY_STORE, raw);
  return hadKey === keys.includes(COLLECTABLE_PROJECT_ORIGINAL)
    ? raw
    : withRowReferenceMetadata(raw, keys);
}

async function backfillProjectOriginalKeys(tx: UpgradeTransaction): Promise<void> {
  const earlier =
    readPendingDraftExpiryBackfill(tx) ??
    readPendingLegacyLibraryProjectMigration(tx) ??
    readPendingDeletionReferenceBackfill(tx);
  if (earlier) await earlier;
  const store = tx.objectStore(MEDIA_LIBRARY_STORE);
  if (!store.getAllKeys) throw new Error('Project original backfill requires media keys.');
  let range: IDBKeyRange | undefined;
  while (true) {
    const [rows, primaryKeys] = await Promise.all([
      store.getAll(range, pageSize),
      store.getAllKeys(range, pageSize),
    ]);
    if (!Array.isArray(rows) || rows.length !== primaryKeys.length)
      throw new Error('Project original backfill did not receive complete media rows.');
    const writes: unknown[] = [];
    for (const raw of rows) {
      const projected = addOriginalCandidateMetadata(raw);
      if (projected !== raw) writes.push(store.put(projected));
    }
    await Promise.all(writes);
    if (primaryKeys.length < pageSize) return;
    range = IDBKeyRange.lowerBound(primaryKeys[pageSize - 1]!, true);
  }
}

/** Publish the candidate locator only after the native backfill completes. */
export function installProjectOriginalKeys(tx: UpgradeTransaction): undefined {
  void backfillProjectOriginalKeys(tx).catch(() => {
    try {
      tx.abort();
    } catch {
      /* A failed native request can already have aborted the upgrade. */
    }
  });
  return undefined;
}

/** Reserve the marker and a duplicate primary key without loading source values. */
export async function estimateProjectOriginalIndexBytes(
  source?: DatabaseMigrationSource
): Promise<number> {
  const store = source?.transaction(MEDIA_LIBRARY_STORE, 'readonly').store;
  if (!store?.getAllKeys) throw new Error('Project original estimate requires media keys.');
  let bytes = baseReserve;
  let range: IDBKeyRange | undefined;
  while (true) {
    const keys = await store.getAllKeys(range, pageSize);
    for (const key of keys) {
      if (typeof key === 'string') bytes += markerReserve + 3 * JSON.stringify(key).length;
    }
    if (!Number.isSafeInteger(bytes)) throw new Error('Project original reserve is invalid.');
    if (keys.length < pageSize) return bytes;
    range = IDBKeyRange.lowerBound(keys[pageSize - 1]!, true);
  }
}
