import { MEDIA_LIBRARY_STORE } from './core.stores';
import { readPendingLegacyLibraryProjectMigration } from './legacy-library-projects-migration';
import { readPendingDeletionReferenceBackfill } from './deletion-index-migration';
import {
  DRAFT_EXPIRY_INDEX,
  DRAFT_EXPIRY_KEY_PATH,
  withDraftExpiryMetadata,
} from './row-index-contract';
import type { DatabaseMigrationSource, UpgradeTransaction } from './upgrade/types';

const BACKFILL_PAGE_SIZE = 128;
const activeBackfills = new WeakMap<UpgradeTransaction, Promise<void>>();

export function readPendingDraftExpiryBackfill(transaction: UpgradeTransaction) {
  return activeBackfills.get(transaction);
}

async function populateDraftExpiryIndex(transaction: UpgradeTransaction): Promise<void> {
  const earlier =
    readPendingLegacyLibraryProjectMigration(transaction) ??
    readPendingDeletionReferenceBackfill(transaction);
  if (earlier) await earlier;
  const store = transaction.objectStore(MEDIA_LIBRARY_STORE);
  let range: IDBKeyRange | undefined;
  while (true) {
    const rows: unknown = await store.getAll(range, BACKFILL_PAGE_SIZE);
    if (!Array.isArray(rows)) throw new Error('Draft expiry backfill did not receive media rows.');
    const media: unknown[] = rows;
    const pendingWrites: unknown[] = [];
    for (const current of media) {
      const projected = withDraftExpiryMetadata(current);
      if (projected !== current) pendingWrites.push(store.put(projected));
    }
    await Promise.all(pendingWrites);
    if (rows.length < BACKFILL_PAGE_SIZE) return;
    const keys = await store.getAllKeys?.(range, BACKFILL_PAGE_SIZE);
    const last = keys?.at(-1);
    if (last === undefined) throw new Error('Draft expiry backfill did not receive media keys.');
    range = IDBKeyRange.lowerBound(last, true);
  }
}

/** Populate the native locator in the same transaction that publishes the new schema. */
export function installDraftExpiryIndex(transaction: UpgradeTransaction): undefined {
  const store = transaction.objectStore(MEDIA_LIBRARY_STORE);
  if (!store.createIndex) throw new Error('Draft expiry index creation is unavailable.');
  if (!store.indexNames?.contains(DRAFT_EXPIRY_INDEX))
    store.createIndex(DRAFT_EXPIRY_INDEX, DRAFT_EXPIRY_KEY_PATH);
  const pending = populateDraftExpiryIndex(transaction);
  activeBackfills.set(transaction, pending);
  void pending.catch(() => {
    try {
      transaction.abort();
    } catch {
      /* A failed native request can already have aborted the upgrade. */
    }
  });
  return undefined;
}

export async function estimateDraftExpiryIndexBytes(
  source?: DatabaseMigrationSource
): Promise<number> {
  const store = source?.transaction(MEDIA_LIBRARY_STORE, 'readonly').store;
  if (!store?.count) throw new Error('Draft expiry migration requires a row count.');
  const count = await store.count();
  const bytes = 64 * 1024 + count * 2 * 1024;
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(bytes))
    throw new Error('Draft expiry index size estimate is invalid.');
  return bytes;
}
