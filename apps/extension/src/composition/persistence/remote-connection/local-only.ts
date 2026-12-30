import { folderReviewDigest, foldersSettled } from '../library-folders/coverage';
import { detachFolders } from '../library-folders/exchange';
import { FOLDER_STORES } from '../library-folders/store';
import { withSecretProtectionWriter } from '../secret-protection/service';
import { assertSecretProtectionStableInTransaction } from '../secret-protection/transition.store';
import { readSyncQueueHistoryProgressInTransaction } from '../sync-capture/queue-history';
import {
  queueHash,
  queueOperationPrefix,
  parseSyncQueueOperation,
} from '../sync-capture/queue-model';
import {
  assetResidencyCopyId,
  parseAssetResidencyRecord,
  type AssetResidencyCopy,
} from '../assets/residency-records';
import { hashResidencyBlob } from '../assets/opfs-residency';
import { initDB } from '../infrastructure/indexed-db/core';
import * as stores from '../infrastructure/indexed-db/core.stores';
import { runWithPersistenceMutationPermit } from '../infrastructure/mutation-barrier';
import { runWithAssetResourceRead } from '../assets/resource-sessions';
import {
  collectNativeEditingResources,
  NATIVE_EDITING_RESOURCE_STORES,
} from '../assets/editing-resources';
import { parseAssetRef } from '../assets/guards';
import { readAssetFile } from '../assets';
import type { MediaLibraryEntry } from '../media-library/contracts';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { captureRootKey } from '../sync-capture/contracts';
import { parseSyncCaptureRecord, readCaptureRootState } from '../sync-capture/guards';
import { readSyncQueueSourceInTransaction } from '../sync-capture/queue';
import {
  readMaterializedCatalogSelectionsInTransaction,
  type CatalogMaterializationSelection,
} from '../sync-capture/catalog-admission';
import { syncCatalogSnapshotDigest } from '../sync-catalog/catalog-cache';
import { withSyncConnectionAdmissionLock } from './coordination';
import { checkSyncConnectionAdmission, clearLocalOnlySyncConnectionInTransaction } from './store';
import {
  parseConnectionMetadata,
  sameConnectionBinding,
  sameConnectionScope,
  sameSyncConnectionIdentity,
  type SyncConnectionBinding,
  type SyncConnectionMetadata,
  type SyncConnectionScope,
} from './model';
import type { IDBPTransaction } from 'idb';

type Transaction = IDBPTransaction<unknown, string[], 'readonly' | 'readwrite'>;
const retainedStores = [
  stores.ASSET_REFS_STORE,
  stores.MEDIA_LIBRARY_STORE,
  stores.ASSET_RESIDENCY_STORE,
  stores.SYNC_CAPTURE_STORE,
];
const detachStores = [
  ...FOLDER_STORES,
  stores.SECRET_PROTECTION_STORE,
  ...NATIVE_EDITING_RESOURCE_STORES,
  stores.SYNC_CAPTURE_STORE,
  stores.SYNC_OUTBOX_STORE,
  stores.SYNC_CONNECTION_STORE,
  stores.SYNC_CATALOG_CACHE_STORE,
  stores.ASSET_RESIDENCY_STORE,
];

/** Fixed failure codes keep native records and credentials intact on refusal. */
export class SyncLocalOnlyError extends Error {
  constructor(
    readonly code: 'missing-bytes' | 'local-changed' | 'pending-outgoing' | 'invalid-data'
  ) {
    super(`Local-only transition refused: ${code}.`);
  }
}

async function inlineRecoveryDigest(
  tx: Transaction,
  media: MediaLibraryEntry,
  copy: AssetResidencyCopy | undefined
) {
  if (!copy) return null;
  const { target, remote } = copy;
  // An empty Blob type is allowed. Only native metadata can identify a different original.
  if (
    target.kind !== 'inline-image' ||
    media.lifecycle?.storageClass === 'temporary' ||
    target.mediaId !== media.id ||
    target.createdAt !== media.createdAt ||
    target.workspaceRevision !== (media.workspaceRevision ?? 0) ||
    target.size !== media.size ||
    target.mimeType !== media.mimeType
  )
    return null;
  const rootKey = captureRootKey(remote.binding.spaceId, 'media', media.id);
  const state = await readCaptureRootState(tx, rootKey, undefined);
  if (
    !state ||
    state.deleted ||
    state.generation !== target.rootGeneration ||
    state.nativeRevision !== target.workspaceRevision ||
    state.nativeDigest !== target.nativeDigest
  )
    return null;
  return remote.sha256;
}

async function retainedSet(tx: Transaction, binding: SyncConnectionBinding) {
  const copies = [];
  const current = new Map<string, AssetResidencyCopy>();
  const residency = tx.objectStore(stores.ASSET_RESIDENCY_STORE);
  for (const key of await residency.getAllKeys()) {
    const record = parseAssetResidencyRecord(await residency.get(key));
    if (!record || record.id !== key) throw new SyncLocalOnlyError('invalid-data');
    if (record.kind !== 'copy') continue;
    copies.push(record);
    if (sameConnectionBinding(record.remote.binding, binding)) current.set(record.id, record);
  }
  const refs = [];
  for (const raw of await tx.objectStore(stores.ASSET_REFS_STORE).getAll()) {
    const ref = parseAssetRef(raw);
    if (!ref) throw new SyncLocalOnlyError('invalid-data');
    const copy = current.get(assetResidencyCopyId({ kind: 'opfs', ref }));
    const recoveryDigest =
      copy?.target.kind === 'opfs' && JSON.stringify(copy.target.ref) === JSON.stringify(ref)
        ? copy.remote.sha256
        : null;
    refs.push({ ref, sha256: ref.sha256 ?? recoveryDigest });
  }
  const inline = [];
  const inlineSources = [];
  for (const key of await tx.objectStore(stores.MEDIA_LIBRARY_STORE).getAllKeys()) {
    const media = parseMediaLibraryEntry(await tx.objectStore(stores.MEDIA_LIBRARY_STORE).get(key));
    if (!media) throw new SyncLocalOnlyError('invalid-data');
    if (media.source.kind === 'screenshot') {
      if (
        !media.blob ||
        media.blob.size !== media.size ||
        (media.blob.type && media.blob.type !== media.mimeType)
      )
        throw new SyncLocalOnlyError('missing-bytes');
      const copy = current.get(assetResidencyCopyId({ kind: 'inline-image', mediaId: media.id }));
      const sha256 = await inlineRecoveryDigest(tx, media, copy);
      inlineSources.push({ mediaId: media.id, blob: media.blob, sha256 });
      inline.push({
        id: media.id,
        createdAt: media.createdAt,
        revision: media.workspaceRevision ?? 0,
        size: media.size,
        mimeType: media.mimeType,
        blobType: media.blob.type,
        sha256,
      });
    }
  }
  // Blob handles are for physical reads only. Compare the native and recovery identities at commit.
  return { snapshot: { refs, inline, copies }, inlineSources };
}

interface RetainedDigests {
  refs: ReadonlyMap<string, string>;
  inline: ReadonlyMap<string, string>;
}

async function readRetainedDigests(
  retained: Awaited<ReturnType<typeof retainedSet>>
): Promise<RetainedDigests | null> {
  const refs = new Map<string, string>();
  const inline = new Map<string, string>();
  try {
    for (const { ref, sha256 } of retained.snapshot.refs) {
      const actual = await hashResidencyBlob(await readAssetFile(ref, ref.assetId));
      if (sha256 !== null && actual !== sha256) return null;
      // Publication can outlive a file. Only the complete parsed reference identifies its bytes.
      refs.set(JSON.stringify(ref), actual);
    }
    for (const { mediaId, blob, sha256 } of retained.inlineSources) {
      const actual = await hashResidencyBlob(blob);
      if (sha256 !== null && actual !== sha256) return null;
      inline.set(mediaId, actual);
    }
    return { refs, inline };
  } catch {
    return null;
  }
}

async function historyDelivered(
  tx: Transaction,
  source: Awaited<ReturnType<typeof readSyncQueueSourceInTransaction>>
): Promise<boolean> {
  try {
    return (
      (await readSyncQueueHistoryProgressInTransaction(
        tx,
        queueHash(source.key),
        source.eventSequence
      )) === source.eventSequence
    );
  } catch {
    // Invalid diagnostic progress is an explicit history gap; native data still has its own checks.
    return false;
  }
}

async function settledCaptures(
  tx: Transaction,
  connection: SyncConnectionMetadata,
  verifiedRefs?: RetainedDigests['refs']
) {
  const scope = connection.binding;
  const control = await readSyncQueueSourceInTransaction(tx, scope, null);
  if (control.kind !== 'queue-connection') throw new SyncLocalOnlyError('invalid-data');
  if (!(await foldersSettled(tx))) throw new SyncLocalOnlyError('pending-outgoing');
  // The coordinator revokes exactly the active revision that was reviewed before draining.
  const retiring = connection.phase === 'paused';
  const active = {
    incarnation: connection.identity.incarnation,
    revision: connection.identity.revision - (retiring ? 1 : 0),
  };
  if (
    control.paused ||
    (connection.workspace &&
      (control.enrollmentProgress?.scanVersion !== 2 ||
        control.enrollmentProgress.source !== 'complete' ||
        !sameSyncConnectionIdentity(control.enrollmentProgress.authorization, active)))
  )
    throw new SyncLocalOnlyError('pending-outgoing');
  let historyComplete = retiring && (await historyDelivered(tx, control));
  const prefix = queueOperationPrefix(scope);
  const cancelled = new Set<string>();
  for (const key of await tx.objectStore(stores.SYNC_OUTBOX_STORE).getAllKeys()) {
    if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
    const raw = parseSyncQueueOperation(await tx.objectStore(stores.SYNC_OUTBOX_STORE).get(key));
    if (!raw) throw new SyncLocalOnlyError('invalid-data');
    const row = await readSyncQueueSourceInTransaction(tx, scope, raw.operationId);
    if (
      row.kind !== 'queue-operation' ||
      (row.status !== 'published' && row.status !== 'cancelled')
    )
      throw new SyncLocalOnlyError('pending-outgoing');
    if (row.status === 'cancelled') cancelled.add(row.operationId);
    historyComplete = historyComplete && (await historyDelivered(tx, row));
  }

  for (const key of await tx.objectStore(stores.SYNC_CAPTURE_STORE).getAllKeys()) {
    const row = parseSyncCaptureRecord(await tx.objectStore(stores.SYNC_CAPTURE_STORE).get(key));
    if (!row || row.spaceId !== scope.spaceId) throw new SyncLocalOnlyError('invalid-data');
    if (row.kind === 'pending-checkpoint') throw new SyncLocalOnlyError('pending-outgoing');
    if (row.kind === 'sync-operation') {
      if (
        row.profileCreatedAt !== scope.profileCreatedAt ||
        row.connectionGeneration !== scope.connectionGeneration
      )
        throw new SyncLocalOnlyError('invalid-data');
      if (row.phase !== 'published' && !cancelled.has(row.operationId))
        throw new SyncLocalOnlyError('pending-outgoing');
      if (row.phase === 'published' && verifiedRefs) {
        for (const object of row.objects) {
          const actual = verifiedRefs.get(JSON.stringify(object.ref));
          if (actual !== undefined && actual !== object.sha256)
            throw new SyncLocalOnlyError('missing-bytes');
        }
      }
    }
  }
  return historyComplete;
}

/** Check work before review. Retirement repeats this check atomically. */
export async function assertSyncLocalOnlySettled(
  connection: SyncConnectionMetadata
): Promise<void> {
  const db = await initDB();
  const tx = db.transaction(
    [
      stores.SYNC_CAPTURE_STORE,
      stores.SYNC_CONNECTION_STORE,
      stores.SYNC_OUTBOX_STORE,
      stores.LIBRARY_FOLDER_STATE_STORE,
    ],
    'readonly'
  );
  try {
    const active = await checkSyncConnectionAdmission(tx, connection.binding, connection.identity);
    if (!active) throw new SyncLocalOnlyError('local-changed');
    await settledCaptures(tx, active);
  } finally {
    await tx.done;
  }
}

interface RetirementCatalog {
  scope: SyncConnectionScope;
  snapshotDigest: string;
  selections: readonly CatalogMaterializationSelection[];
  mediaOriginalDigests: ReadonlyMap<string, string>;
}

async function assertRetainedCatalog(
  tx: Transaction,
  catalog: RetirementCatalog,
  verified: RetainedDigests
) {
  const matches = await readMaterializedCatalogSelectionsInTransaction(tx, catalog);
  if (matches.length !== catalog.selections.length) throw new SyncLocalOnlyError('local-changed');
  for (const selection of matches) {
    // The editing reader may open an original when the Review itself is absent.
    if (
      selection.rootKind === 'video-review' &&
      (await tx.objectStore(stores.VIDEO_WORKSPACES_STORE).get(selection.rootId)) === undefined
    )
      throw new SyncLocalOnlyError('local-changed');
    let actual: string | undefined;
    try {
      // Check the actual root and its bindings against the same references verified on disk.
      await collectNativeEditingResources(tx, selection, 'backup');
      if (selection.rootKind !== 'media') continue;
      const original = await collectNativeEditingResources(tx, selection, 'original');
      const ref = original.refs[0];
      actual = ref
        ? verified.refs.get(JSON.stringify(ref))
        : verified.inline.get(original.inlineMediaIds[0]!);
    } catch {
      throw new SyncLocalOnlyError('local-changed');
    }
    if (!actual || actual !== catalog.mediaOriginalDigests.get(selection.rootId))
      throw new SyncLocalOnlyError('missing-bytes');
  }
}

/** Rebuild the catalog through the background-owned reader after containment, then retire its profile atomically. */
export async function completeSyncLocalOnly(
  expectedInput: unknown,
  snapshotDigest: string,
  readCatalog: () => Promise<RetirementCatalog | null>
): Promise<'delivered' | 'incomplete'> {
  const expected = parseConnectionMetadata(structuredClone(expectedInput));
  if (!expected || expected.phase !== 'paused') throw new SyncLocalOnlyError('invalid-data');
  const db = await initDB();
  return withSecretProtectionWriter(() =>
    withSyncConnectionAdmissionLock(() =>
      runWithPersistenceMutationPermit(() =>
        runWithAssetResourceRead(async () => {
          const before = db.transaction(retainedStores, 'readonly');
          const retained = await retainedSet(before, expected.binding);
          await before.done;
          const verified = await readRetainedDigests(retained);
          if (!verified) throw new SyncLocalOnlyError('missing-bytes');
          // A caller can know the digest before downloading any root. Resolve the whole
          // checked graph here and bind it to the same snapshot inside the write transaction.
          const checked = await readCatalog();
          if (
            !checked?.snapshotDigest ||
            checked.snapshotDigest !== snapshotDigest ||
            !sameConnectionScope(checked.scope, expected.binding)
          )
            throw new SyncLocalOnlyError('local-changed');
          const tx = db.transaction(detachStores, 'readwrite');
          try {
            await assertSecretProtectionStableInTransaction(tx);
            const current = await retainedSet(tx, expected.binding);
            if (JSON.stringify(current.snapshot) !== JSON.stringify(retained.snapshot))
              throw new SyncLocalOnlyError('local-changed');
            const snapshot: unknown = await tx
              .objectStore(stores.SYNC_CATALOG_CACHE_STORE)
              .get('active');
            const digest = syncCatalogSnapshotDigest(snapshot, expected.binding);
            if (
              !digest ||
              (await folderReviewDigest(tx, expected.binding, digest)) !== snapshotDigest
            )
              throw new SyncLocalOnlyError('local-changed');
            const historyComplete = await settledCaptures(tx, expected, verified.refs);
            await assertRetainedCatalog(tx, checked, verified);
            await detachFolders(tx);
            await clearLocalOnlySyncConnectionInTransaction(tx, expected);
            await tx.objectStore(stores.SYNC_CATALOG_CACHE_STORE).clear();
            // Pins/budget are local preferences. Remote recovery descriptors lose authority with the profile.
            for (const copy of current.snapshot.copies)
              await tx.objectStore(stores.ASSET_RESIDENCY_STORE).delete(copy.id);
            await tx.done;
            return historyComplete ? ('delivered' as const) : ('incomplete' as const);
          } catch (error) {
            try {
              tx.abort();
            } catch {
              /* The transaction may already have aborted. */
            }
            await tx.done.catch(() => undefined);
            throw error;
          }
        })
      )
    )
  );
}
