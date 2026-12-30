import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { capturePreparedDatabase } from '../infrastructure/indexed-db/core';
import {
  SYNC_CAPTURE_STORE,
  SYNC_CONNECTION_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { runWithPersistenceMutationPermit } from '../infrastructure/mutation-barrier';
import { parseSyncCaptureRecord } from '../sync-capture/guards';
import { withSyncConnectionAdmissionLock } from './coordination';
import {
  connectionExact,
  connectionText,
  connectionUuid,
  parseConnectionMetadata,
  sameConnectionBinding,
  sameSyncConnectionIdentity,
  type SyncConnectionMetadata,
} from './model';

interface UploadIdentity {
  repair?: true;
  operationId: string;
  preparedSha256: string;
  objectId: string;
  size: number;
  sha256: string;
}

/** Part numbers start at one. Only the contiguous, acknowledged prefix can survive a restart. */
export interface MultipartProgress {
  remoteKey: string;
  uploadId: string;
  parts: string[];
}

function refuse(): never {
  throw new Error('Multipart checkpoint refused.');
}

function hash(value: string) {
  return bytesToHex(sha256(new TextEncoder().encode(value)));
}

function uploadIdentity(value: unknown): UploadIdentity {
  if (!isRecord(value)) return refuse();
  const { operationId, objectId, preparedSha256, sha256, size, repair } = value;
  if (
    !connectionText(operationId, 2048) ||
    !connectionText(objectId, 2048) ||
    typeof preparedSha256 !== 'string' ||
    !/^[0-9a-f]{64}$/u.test(preparedSha256) ||
    typeof sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/u.test(sha256) ||
    typeof size !== 'number' ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    (repair !== undefined && repair !== true)
  )
    return refuse();
  return { operationId, objectId, preparedSha256, sha256, size, ...(repair ? { repair } : {}) };
}

function journalPrefix(connection: SyncConnectionMetadata, repair = false) {
  if (
    connection.phase !== 'active' ||
    connection.binding.provider !== 's3' ||
    !connection.workspace ||
    !connection.credentialId
  )
    return refuse();
  // A pause can advance the revision. A different credential or workspace starts a new lifetime.
  return (
    's3-part:' +
    hash(
      JSON.stringify([
        connection.identity.incarnation,
        connection.credentialId,
        connection.binding,
        connection.workspace,
      ])
    ) +
    (repair ? ':repair:' : ':queue:')
  );
}

function journalKey(connection: SyncConnectionMetadata, source: UploadIdentity, proposed: string) {
  const segments = proposed.split('/');
  if (
    !connectionText(proposed, 2048) ||
    segments.length !== 5 ||
    segments[0] !== 'Files' ||
    segments[1] !== hash(connection.binding.spaceId) ||
    !connectionUuid(segments[2]) ||
    segments[3] !== source.objectId ||
    !segments[4]
  )
    return refuse();
  return journalPrefix(connection, source.repair) + hash(JSON.stringify([source, segments[4]]));
}

function progress(
  value: unknown,
  key: string,
  proposed: string,
  connection: SyncConnectionMetadata
): MultipartProgress | null {
  if (value === undefined) return null;
  if (
    !isRecord(value) ||
    !connectionExact(value, [
      'version',
      'kind',
      'key',
      'source',
      'remoteKey',
      'uploadId',
      'target',
      'parts',
    ]) ||
    value['key'] !== key ||
    value['version'] !== 1 ||
    value['kind'] !== 's3-multipart'
  )
    return refuse();
  const { remoteKey, uploadId, parts } = value;
  if (
    !connectionText(remoteKey, 2048) ||
    !connectionText(uploadId, 2048) ||
    journalKey(connection, uploadIdentity(value['source']), remoteKey) !== key ||
    value['target'] !== hash(JSON.stringify([key, remoteKey, uploadId])) ||
    !Array.isArray(parts) ||
    parts.length > 10000
  )
    return refuse();
  const checkedParts = Array.from<unknown>(parts);
  if (!checkedParts.every((part) => connectionText(part, 256))) return refuse();
  const segments = remoteKey.split('/');
  if (!connectionUuid(segments[2])) return refuse();
  segments[2] = proposed.split('/')[2]!;
  if (segments.join('/') !== proposed) return refuse();
  return { remoteKey, uploadId, parts: checkedParts };
}

function active(connection: SyncConnectionMetadata, raw: unknown, capture: unknown) {
  const current = parseConnectionMetadata(raw);
  const profile = parseSyncCaptureRecord(capture);
  if (
    !current ||
    current.phase !== 'active' ||
    current.credentialId !== connection.credentialId ||
    !sameSyncConnectionIdentity(current.identity, connection.identity) ||
    !sameConnectionBinding(current.binding, connection.binding) ||
    current.workspace?.fingerprint !== connection.workspace?.fingerprint ||
    profile?.kind !== 'profile' ||
    !profile.enabled ||
    profile.spaceId !== current.binding.spaceId ||
    profile.connectionGeneration !== current.binding.connectionGeneration ||
    profile.createdAt !== current.binding.profileCreatedAt
  )
    refuse();
}

/** Capture the native handle before any wait. No remote request holds the lock or transaction. */
export function createMultipartJournal(
  selection: SyncConnectionMetadata,
  source: UploadIdentity,
  proposed: string
) {
  const connection = parseConnectionMetadata(selection);
  const db = capturePreparedDatabase();
  if (!connection || !db) return refuse();
  const identity = uploadIdentity(source);
  const key = journalKey(connection, identity, proposed);
  const row = (value: MultipartProgress) => ({
    version: 1,
    kind: 's3-multipart',
    key,
    source: identity,
    target: hash(JSON.stringify([key, value.remoteKey, value.uploadId])),
    remoteKey: value.remoteKey,
    uploadId: value.uploadId,
    parts: value.parts,
  });

  async function access(
    signal: AbortSignal,
    change?: {
      previous: MultipartProgress | null;
      next: MultipartProgress | null;
    }
  ) {
    signal.throwIfAborted();
    if (capturePreparedDatabase() !== db) return refuse();
    const tx = db!.transaction(
      [SYNC_CONNECTION_STORE, SYNC_CAPTURE_STORE],
      change ? 'readwrite' : 'readonly'
    );
    try {
      const store = tx.objectStore(SYNC_CONNECTION_STORE);
      active(
        connection!,
        await store.get('connection'),
        await tx.objectStore(SYNC_CAPTURE_STORE).get('profile')
      );
      const current = progress(await store.get(key), key, proposed, connection!);
      signal.throwIfAborted();
      if (change) {
        const { previous, next } = change;
        if (
          JSON.stringify(previous) !== JSON.stringify(current) ||
          (current && current.remoteKey !== proposed) ||
          (next &&
            (next.remoteKey !== proposed ||
              next.parts.length !== (current ? current.parts.length + 1 : 0) ||
              (current &&
                (next.uploadId !== current.uploadId ||
                  current.parts.some((tag, index) => next.parts[index] !== tag)))))
        )
          refuse();
        if (next) await store.put!(row(next));
        else await store.delete!(key);
      }
      await tx.done;
      return current;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // A failed request can close the transaction first.
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  }

  return {
    read: (signal: AbortSignal) => access(signal),
    async commit(
      previous: MultipartProgress | null,
      next: MultipartProgress | null,
      signal: AbortSignal
    ) {
      const checked = (item: MultipartProgress | null) =>
        item && progress(row(item), key, proposed, connection!);
      const change = { previous: checked(previous), next: checked(next) };
      await withSyncConnectionAdmissionLock(() =>
        runWithPersistenceMutationPermit(() => access(signal, change))
      );
    },
  };
}

export type MultipartJournal = ReturnType<typeof createMultipartJournal>;

// The cursor only distributes work. Each pass still validates all durable evidence.
class MultipartUploadScan {
  readonly pageSize = 8;
  #after = '';

  range(prefix: string) {
    const lower = this.#after.startsWith(prefix) ? this.#after : prefix;
    return IDBKeyRange.bound(lower, prefix + 'g', true, true);
  }

  advance(keys: readonly IDBValidKey[]) {
    const last = keys.at(-1);
    this.#after = keys.length === this.pageSize && typeof last === 'string' ? last : '';
  }
}

const uploadScan = new MultipartUploadScan();

/** Select a bounded page of this credential's uploads. A journal alone never authorizes abort. */
export async function readQueueUploadPage(selection: SyncConnectionMetadata, signal: AbortSignal) {
  signal.throwIfAborted();
  const connection = parseConnectionMetadata(selection);
  const db = capturePreparedDatabase();
  if (!connection || !db) return refuse();
  const prefix = journalPrefix(connection);
  const range = uploadScan.range(prefix);
  const tx = db.transaction([SYNC_CONNECTION_STORE, SYNC_CAPTURE_STORE], 'readonly');
  const store = tx.objectStore(SYNC_CONNECTION_STORE);
  const result: { journal: MultipartJournal; saved: MultipartProgress; operationId: string }[] = [];
  try {
    active(
      connection,
      await store.get('connection'),
      await tx.objectStore(SYNC_CAPTURE_STORE).get('profile')
    );
    const keys = await store.getAllKeys(range, uploadScan.pageSize);
    for (const key of keys) {
      signal.throwIfAborted();
      if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
      const row: unknown = await store.get(key);
      if (!isRecord(row) || !connectionText(row['remoteKey'], 2048)) continue;
      try {
        const saved = progress(row, key, row['remoteKey'], connection);
        const source = uploadIdentity(row['source']);
        if (saved && !source.repair)
          result.push({
            saved,
            operationId: source.operationId,
            journal: createMultipartJournal(connection, source, saved.remoteKey),
          });
      } catch {
        // Preserve untrusted or corrupt rows without granting cleanup.
      }
    }
    await tx.done;
    uploadScan.advance(keys);
    return result;
  } catch (error) {
    await tx.done.catch(() => undefined);
    throw error;
  }
}
