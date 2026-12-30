import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  FolderError,
  folderItemKey,
  type FolderTarget,
} from '../../../features/media-hub/folders/model';
import type { IndexedDbWriteTransaction } from '../infrastructure/indexed-db/core';
import {
  SYNC_CATALOG_CACHE_STORE,
  SYNC_CONNECTION_STORE,
  SYNC_CAPTURE_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { parseConnectionMetadata, type SyncConnectionScope } from '../remote-connection/model';
import { syncCatalogSnapshotDigest } from '../sync-catalog/catalog-cache';
import { captureRootKey } from '../sync-capture/contracts';
import { readCaptureRootState } from '../sync-capture/guards';
import { ITEM_STORES, itemFromRow, libraryItemStatus, type FolderMaterial } from './lifecycle';

export type FolderCatalogEvidence = {
  scope: SyncConnectionScope;
  digest: string;
  selections: ReadonlyMap<string, NonNullable<FolderTarget['remote']>>;
  conflicts: ReadonlySet<string>;
  materials?: ReadonlyMap<string, FolderMaterial>;
};

export const BINDING_STORES = [
  SYNC_CONNECTION_STORE,
  SYNC_CATALOG_CACHE_STORE,
  SYNC_CAPTURE_STORE,
  ...Object.values(ITEM_STORES),
];

async function assertFolderCatalog(
  tx: IndexedDbWriteTransaction,
  evidence: Pick<FolderCatalogEvidence, 'scope' | 'digest'>
) {
  const { scope } = evidence;
  const raw: unknown = await tx.objectStore(SYNC_CONNECTION_STORE).get('connection');
  const current = parseConnectionMetadata(raw);
  if (
    !current ||
    current.binding.spaceId !== scope.spaceId ||
    current.binding.connectionGeneration !== scope.connectionGeneration ||
    current.binding.profileCreatedAt !== scope.profileCreatedAt ||
    syncCatalogSnapshotDigest(
      await tx.objectStore(SYNC_CATALOG_CACHE_STORE).get('active'),
      scope
    ) !== evidence.digest
  )
    throw new FolderError('stale');
  return current;
}

export async function assertFolderTargets(
  tx: IndexedDbWriteTransaction,
  items: readonly FolderTarget[],
  catalog?: FolderCatalogEvidence
): Promise<void> {
  if (catalog) await assertFolderCatalog(tx, catalog);
  for (const target of items) {
    const key = folderItemKey(target);
    if (catalog?.conflicts.has(key)) throw new FolderError('stale');
    if (target.remote) {
      const expected = catalog?.selections.get(key);
      if (
        !catalog ||
        !expected ||
        expected.rootId !== target.remote.rootId ||
        expected.rootKind !== target.remote.rootKind ||
        expected.sourceDigest !== target.remote.sourceDigest ||
        expected.operationId !== target.remote.operationId
      )
        throw new FolderError('stale');
      const anchor = catalog.materials?.get(key);
      if (
        !anchor ||
        anchor.operationId !== expected.operationId ||
        (target.kind === 'scenario-export') !== (anchor.artifact !== null)
      )
        throw new FolderError('stale');
      const rootKey = captureRootKey(catalog.scope.spaceId, expected.rootKind, expected.rootId);
      const state = await readCaptureRootState(tx, rootKey, () => {
        throw new FolderError('stale');
      });
      if (state?.deleted || (state && !state.basis.includes(expected.operationId)))
        throw new FolderError('stale');
      continue;
    }
    const row: unknown = await tx.objectStore(ITEM_STORES[target.kind]).get(target.id);
    const current = itemFromRow(target.kind, row);
    if (
      !current ||
      folderItemKey(current) !== key ||
      libraryItemStatus(target.kind, row) !== 'active'
    )
      throw new FolderError('stale');
    if (target.kind === 'scenario-export' && target.projectId) {
      const project: unknown = await tx
        .objectStore(ITEM_STORES['scenario-project'])
        .get(target.projectId);
      if (!isRecord(project) || project['id'] !== target.projectId) throw new FolderError('stale');
      // The parent supplies the storage class. Only the export owns its Trash marker.
      const lifecycle = project['lifecycle'];
      const source = isRecord(lifecycle)
        ? { ...project, lifecycle: { ...lifecycle, trashedAt: undefined } }
        : project;
      if (libraryItemStatus('scenario-project', source) !== 'active')
        throw new FolderError('stale');
    }
  }
}
