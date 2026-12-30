import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { FolderError } from '../../../features/media-hub/folders/model';
import type { IndexedDbWriteTransaction } from '../infrastructure/indexed-db/core';
import {
  LIBRARY_FOLDER_STATE_STORE,
  SYNC_CONNECTION_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  SYNC_CATALOG_CACHE_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { checkSyncConnectionAdmission } from '../remote-connection/store';
import {
  sameSyncConnectionIdentity,
  type SyncConnectionIdentity,
} from '../remote-connection/model';
import { syncCatalogSnapshotDigest } from '../sync-catalog/catalog-cache';
import { parseSyncCaptureRecord } from './guards';
import { readSyncQueueSourceInTransaction } from './queue';
import { recordQueueTransition, type SyncQueueScope } from './queue-model';

const folderPublicationStores = Object.freeze([
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  SYNC_CONNECTION_STORE,
  SYNC_CATALOG_CACHE_STORE,
] as const);
export { folderPublicationStores as FOLDER_QUEUE_STORES };

export interface FolderQueueTarget {
  scope: SyncQueueScope;
  authorization: SyncConnectionIdentity;
  digest: string;
}

export type FolderAttempt = {
  key: 'sending';
  kind: 'sending';
  spaceId: string;
  bodies: string[];
  receipts: { key: string; revision: string }[];
};

export function parseFolderAttempt(value: unknown, spaceId: string): FolderAttempt | null {
  if (value === undefined) return null;
  if (
    !isRecord(value) ||
    value['key'] !== 'sending' ||
    value['kind'] !== 'sending' ||
    value['spaceId'] !== spaceId ||
    !Array.isArray(value['bodies']) ||
    !value['bodies'].length ||
    !Array.isArray(value['receipts']) ||
    !value['receipts'].length
  )
    throw new FolderError('unavailable');
  const bodies = value['bodies'].map((body: unknown) => {
    if (typeof body !== 'string') throw new FolderError('unavailable');
    return body;
  });
  const receipts = value['receipts'].map((row: unknown) => {
    if (
      !isRecord(row) ||
      typeof row['key'] !== 'string' ||
      !row['key'].startsWith('dirty:') ||
      typeof row['revision'] !== 'string'
    )
      throw new FolderError('unavailable');
    return { key: row['key'], revision: row['revision'] };
  });
  return { key: 'sending', kind: 'sending', spaceId, bodies, receipts };
}

/** Folder transfers share connection pause, authorization, enrollment and the durable event history. */
export async function folderQueueAdmission(
  tx: IndexedDbWriteTransaction,
  target: FolderQueueTarget
) {
  const { scope, authorization } = target;
  const connection = await checkSyncConnectionAdmission(tx, scope, authorization);
  const control = await readSyncQueueSourceInTransaction(tx, scope, null);
  if (
    !connection ||
    control.kind !== 'queue-connection' ||
    syncCatalogSnapshotDigest(
      await tx.objectStore(SYNC_CATALOG_CACHE_STORE).get('active'),
      scope
    ) !== target.digest
  )
    throw new FolderError('stale');
  const progress = control.enrollmentProgress;
  const enrolled =
    !connection.workspace ||
    (progress?.scanVersion === 2 &&
      progress.source === 'complete' &&
      sameSyncConnectionIdentity(progress.authorization, authorization));
  const profile = parseSyncCaptureRecord(await tx.objectStore(SYNC_CAPTURE_STORE).get('profile'));
  if (!profile || profile.kind !== 'profile' || !profile.enabled) throw new FolderError('stale');
  return { control, enrolled, interval: profile.checkpointIntervalMs ?? 0 };
}

export async function settleFolderAttempt(tx: IndexedDbWriteTransaction, attempt: FolderAttempt) {
  const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
  for (const { key, revision } of attempt.receipts) {
    const row: unknown = await state.get(key);
    // A newer intent on this key follows the acknowledged immutable attempt.
    await state.delete('parents:' + key);
    if (isRecord(row) && row['revision'] === revision) await state.delete(key);
  }
  await state.delete('sending');
}

export async function recordFolderTransition(
  tx: IndexedDbWriteTransaction,
  control: Awaited<ReturnType<typeof folderQueueAdmission>>['control'],
  code: 'started' | 'published' | 'failed'
): Promise<void> {
  const revision = control.revision + 1;
  if (!Number.isSafeInteger(revision)) throw new FolderError('limit');
  await tx
    .objectStore(SYNC_OUTBOX_STORE)
    .put(recordQueueTransition({ ...control, revision }, code));
}
