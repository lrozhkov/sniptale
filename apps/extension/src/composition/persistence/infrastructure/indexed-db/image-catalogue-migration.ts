import {
  imageProjectSourceReferenceRange,
  projectImageWorkspaceSummary,
} from '../../image-workspaces/catalogue-projection';
import { parseImageWorkspaceEntry } from '../../image-workspaces/parser';
import { IMAGE_WORKSPACES_STORE, IMAGE_WORKSPACE_SUMMARIES_STORE } from './core.stores';
import { readPendingDeletionReferenceBackfill } from './deletion-index-migration';
import { readPendingLegacyLibraryProjectMigration } from './legacy-library-projects-migration';
import { ROW_REFERENCE_INDEX, stripRowReferenceMetadata } from './row-index-contract';
import type { DatabaseMigrationSource, UpgradeDatabase, UpgradeTransaction } from './upgrade/types';

const activeMigrations = new WeakMap<UpgradeTransaction, Promise<void>>();
const catalogueStoreBytes = 64 * 1024;
const minimumCardBytes = 2 * 1024;
const linkedImageProjectsVersion = 72;

export function readPendingImageCatalogueMigration(tx: UpgradeTransaction) {
  return activeMigrations.get(tx);
}

function readCatalogueSource(raw: unknown) {
  try {
    return parseImageWorkspaceEntry(stripRowReferenceMetadata(raw));
  } catch (error) {
    // A legacy document with cyclic metadata can exhaust the parser's traversal stack.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

async function backfillImageWorkspaceSummaries(tx: UpgradeTransaction): Promise<void> {
  const workspaces = tx.objectStore(IMAGE_WORKSPACES_STORE);
  const referenceIndex = workspaces.index?.(ROW_REFERENCE_INDEX);
  if (!referenceIndex?.openCursor) {
    throw new Error('Image workspace reference index cursor is unavailable.');
  }
  const summaries = tx.objectStore(IMAGE_WORKSPACE_SUMMARIES_STORE);
  let cursor = await referenceIndex.openCursor(imageProjectSourceReferenceRange());
  while (cursor) {
    const entry = readCatalogueSource(cursor.value);
    const summary = entry ? projectImageWorkspaceSummary(entry) : null;
    if (summary) await summaries.put(summary);
    cursor = await cursor.continue();
  }
}

/** Queue only native requests so failure rolls the derived store and schema back together. */
export function installImageCatalogueMigration(
  db: UpgradeDatabase,
  tx: UpgradeTransaction
): undefined {
  if (!db.objectStoreNames.contains(IMAGE_WORKSPACE_SUMMARIES_STORE)) {
    db.createObjectStore(IMAGE_WORKSPACE_SUMMARIES_STORE, { keyPath: 'aggregateId' });
  }
  const pending = (async () => {
    const deletionBackfill = readPendingDeletionReferenceBackfill(tx);
    if (deletionBackfill) await deletionBackfill;
    const legacyMigration = readPendingLegacyLibraryProjectMigration(tx);
    if (legacyMigration) await legacyMigration;
    await backfillImageWorkspaceSummaries(tx);
  })();
  activeMigrations.set(tx, pending);
  void pending.catch(() => {
    try {
      tx.abort();
    } catch {
      /* A failed native request can already have aborted the upgrade. */
    }
  });
  return undefined;
}

function estimateImageCardBytes(raw: unknown, mayLinkLegacyRows: boolean): number {
  const entry = readCatalogueSource(raw);
  if (!entry || (!mayLinkLegacyRows && entry.sourceMediaId === undefined)) return 0;
  const { aggregateId, sourceMediaId, document } = entry;
  // Count the ID twice because the derived store has a separate primary key.
  const strings = [
    aggregateId,
    aggregateId,
    sourceMediaId ?? '',
    document.displayName?.trim() ?? '',
  ];
  // Three bytes per escaped code unit bound both UTF-8 and UTF-16 representations.
  return Math.max(minimumCardBytes, 1024 + JSON.stringify(strings).length * 3);
}

type MigrationSourceStore = ReturnType<DatabaseMigrationSource['transaction']>['store'];

function openImageEstimateCursor(store: MigrationSourceStore, version: number) {
  // Older paths may convert unlinked rows into projects before the summary backfill.
  if (version < linkedImageProjectsVersion) return store.openCursor();
  const index = store.index?.(ROW_REFERENCE_INDEX);
  return index?.openCursor?.(imageProjectSourceReferenceRange()) ?? store.openCursor();
}

/** Reserve space before versionchange, including the full titles and primary keys of admitted cards. */
export async function estimateImageCatalogueBytes(
  source?: DatabaseMigrationSource
): Promise<number> {
  if (!source) throw new Error('Image catalogue migration requires a source database.');
  let store;
  try {
    store = source.transaction(IMAGE_WORKSPACES_STORE, 'readonly').store;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return catalogueStoreBytes;
    throw error;
  }
  let bytes = catalogueStoreBytes;
  const version = source.version ?? 0;
  let cursor = await openImageEstimateCursor(store, version);
  while (cursor) {
    bytes += estimateImageCardBytes(cursor.value, version < linkedImageProjectsVersion);
    cursor = await cursor.continue();
  }
  if (!Number.isSafeInteger(bytes)) throw new Error('Image catalogue size is invalid.');
  return bytes;
}
