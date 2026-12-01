import { sha256 as createHash } from '@noble/hashes/sha2.js';
import type { ArchiveObjectRef, ArchiveStreamSource } from '../../../composition/archive-transfer';
import {
  createAssetObjectWriter,
  discardPreparedAsset,
  readAssetFile,
  type AssetObjectWriter,
  type PreparedAssetObject,
} from '../../../composition/persistence/assets';
import type { PersistenceMutationTransitionPermit } from '../../../composition/persistence/infrastructure/mutation-barrier';
import { parseRootEnvelope } from './codec';
import { digestBackupObject } from './shared-objects';
import { openArchiveRootObjectSource } from './object-source';
import { sharedRootEnvelopeValue } from './shared-object-envelope';
import type {
  ArchiveRootObjectSource,
  MediaHubBackupRootEnvelope,
  MediaHubBackupRootInventoryItem,
  MediaHubBackupSharedObject,
} from './contracts';

interface PreparedSharedRoot {
  metadata: ReturnType<typeof sharedRootEnvelopeValue>;
  objects: ArchiveRootObjectSource[];
}

export interface ExportObjectSnapshot {
  readonly ref: ArchiveObjectRef;
  readonly sha256: string;
  readonly mimeType: string;
  open(signal?: AbortSignal): Promise<ArchiveStreamSource>;
  dispose(): Promise<void>;
}

interface DisposablePreparedObjectSource {
  ref: ArchiveObjectRef;
  open(signal?: AbortSignal): Promise<ArchiveStreamSource>;
  dispose(): Promise<void>;
}

interface PreparedSnapshotSharedRoot {
  metadata: ReturnType<typeof sharedRootEnvelopeValue>;
  objects: DisposablePreparedObjectSource[];
}

class BackupSnapshotStorageError extends Error {
  constructor(cause: unknown) {
    super('Media backup snapshot storage failed.', { cause });
    this.name = 'BackupSnapshotStorageError';
  }
}

export function isBackupSnapshotStorageError(error: unknown): error is BackupSnapshotStorageError {
  return error instanceof BackupSnapshotStorageError;
}

export class BackupSnapshotCleanupError extends AggregateError {
  constructor(errors: readonly unknown[]) {
    super(errors, 'Media backup completed, but temporary snapshot cleanup failed.');
    this.name = 'BackupSnapshotCleanupError';
  }
}

export function isBackupSnapshotCleanupError(error: unknown): error is BackupSnapshotCleanupError {
  return error instanceof BackupSnapshotCleanupError;
}

const MAX_SNAPSHOT_DISPOSE_ATTEMPTS = 2;

/** Retries transient snapshot disposal failures up to a small bound and returns persistent faults. */
export async function disposeBackupObjectSnapshots(
  snapshots: readonly ExportObjectSnapshot[],
  maxAttempts = MAX_SNAPSHOT_DISPOSE_ATTEMPTS
): Promise<unknown[]> {
  let remaining = [...snapshots];
  let latestFailures: unknown[] = [];
  for (let attempt = 0; attempt < maxAttempts && remaining.length > 0; attempt += 1) {
    const results = await Promise.allSettled(remaining.map((snapshot) => snapshot.dispose()));
    const nextRemaining: ExportObjectSnapshot[] = [];
    const failures: unknown[] = [];
    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        nextRemaining.push(remaining[index]!);
        failures.push(result.reason as unknown);
      }
    });
    remaining = nextRemaining;
    latestFailures = failures;
  }
  return latestFailures;
}

async function abortOpfsSnapshotWriter(writer: AssetObjectWriter): Promise<unknown> {
  try {
    await writer.abort();
    return undefined;
  } catch {
    try {
      await discardPreparedAsset(writer.assetId);
      return undefined;
    } catch (retryError) {
      return retryError;
    }
  }
}

function isAbortLikeError(error: unknown, signal?: AbortSignal): boolean {
  return (
    Boolean(signal?.aborted) ||
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

function canUseOpfsSnapshot(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function' &&
    typeof navigator.locks?.request === 'function'
  );
}

function createVerifiedBlobStream(
  blob: Blob,
  expectedSize: number,
  expectedSha256: string
): ArchiveStreamSource {
  if (blob.size !== expectedSize) {
    throw new Error('Media backup object source size changed.');
  }
  return {
    size: expectedSize,
    async pipeTo(sink, abort) {
      const writer = sink.getWriter();
      const digest = createHash.create();
      let bytes = 0;
      try {
        await blob.stream().pipeTo(
          new WritableStream<Uint8Array>({
            async write(chunk) {
              abort?.throwIfAborted();
              if (!(chunk instanceof Uint8Array))
                throw new Error('Media backup object source emitted invalid bytes.');
              bytes += chunk.byteLength;
              if (!Number.isSafeInteger(bytes) || bytes > expectedSize)
                throw new Error('Media backup object source size changed.');
              digest.update(chunk);
              await writer.write(chunk);
            },
          }),
          abort ? { signal: abort } : {}
        );
        abort?.throwIfAborted();
        const actual = Array.from(digest.digest(), (byte) =>
          byte.toString(16).padStart(2, '0')
        ).join('');
        if (bytes !== expectedSize || actual !== expectedSha256)
          throw new Error('Media backup object source content changed.');
        await writer.close();
      } catch (error) {
        await writer.abort(error).catch(() => undefined);
        throw error;
      } finally {
        writer.releaseLock();
      }
    },
  };
}

/** Materializes one object in a single verified pass so unstable sources are never reopened. */
async function snapshotBackupObject(
  object: ArchiveRootObjectSource,
  ref: ArchiveObjectRef,
  signal?: AbortSignal,
  persistenceTransitionPermit?: PersistenceMutationTransitionPermit
): Promise<ExportObjectSnapshot> {
  const source = await openArchiveRootObjectSource(object, signal);
  if (source.size !== ref.size) throw new Error('Media backup object source size changed.');
  const mimeType = ref.mimeType.toLowerCase();

  if (canUseOpfsSnapshot()) {
    let writer: Awaited<ReturnType<typeof createAssetObjectWriter>>;
    try {
      writer = await createAssetObjectWriter(
        { mimeType: ref.mimeType },
        persistenceTransitionPermit ? { persistenceTransitionPermit } : {}
      );
    } catch (error) {
      throw new BackupSnapshotStorageError(error);
    }
    const digest = createHash.create();
    let bytes = 0;
    let storageError: unknown = null;
    try {
      await source.pipeTo(
        new WritableStream<Uint8Array>({
          async write(chunk) {
            signal?.throwIfAborted();
            if (!(chunk instanceof Uint8Array))
              throw new Error('Media backup object source emitted invalid bytes.');
            bytes += chunk.byteLength;
            if (!Number.isSafeInteger(bytes) || bytes > ref.size)
              throw new Error('Media backup object source size changed.');
            const copy = new Uint8Array(chunk.byteLength);
            copy.set(chunk);
            digest.update(copy);
            try {
              await writer.append(new Blob([copy.buffer], { type: ref.mimeType }));
            } catch (error) {
              storageError = error;
              throw error;
            }
          },
        }),
        signal
      );
      signal?.throwIfAborted();
      if (bytes !== ref.size) throw new Error('Media backup shared object size does not match.');
    } catch (error) {
      const cleanupError = await abortOpfsSnapshotWriter(writer);
      if (storageError !== null) {
        const cause =
          cleanupError !== undefined
            ? new AggregateError(
                [storageError, cleanupError],
                'Media backup snapshot storage and cleanup failed.',
                { cause: storageError }
              )
            : storageError;
        throw new BackupSnapshotStorageError(cause);
      }
      if (cleanupError !== undefined) {
        if (isAbortLikeError(error, signal)) {
          throw new AggregateError([error, cleanupError], 'Media backup snapshot cleanup failed.', {
            cause: error,
          });
        }
        throw new BackupSnapshotStorageError(
          new AggregateError([error, cleanupError], 'Media backup snapshot cleanup failed.', {
            cause: error,
          })
        );
      }
      throw error;
    }
    let prepared: PreparedAssetObject;
    try {
      prepared = await writer.finalize();
    } catch (error) {
      const cleanupError = await abortOpfsSnapshotWriter(writer);
      const cause =
        cleanupError !== undefined
          ? new AggregateError(
              [error, cleanupError],
              'Media backup snapshot finalization and cleanup failed.',
              { cause: error }
            )
          : error;
      throw new BackupSnapshotStorageError(cause);
    }
    const sha256 = Array.from(digest.digest(), (byte) => byte.toString(16).padStart(2, '0')).join(
      ''
    );
    let disposed = false;
    let closed = false;
    let disposing: Promise<void> | null = null;
    return {
      ref,
      sha256,
      mimeType,
      async open(abort) {
        abort?.throwIfAborted();
        if (closed || disposed)
          throw new Error('Media backup object snapshot was already disposed.');
        const file = await readAssetFile(prepared.ref, ref.filename);
        abort?.throwIfAborted();
        return createVerifiedBlobStream(file, ref.size, sha256);
      },
      async dispose() {
        if (disposed) return;
        if (disposing) return disposing;
        closed = true;
        const run = discardPreparedAsset(prepared.ref.assetId)
          .then(() => {
            disposed = true;
          })
          .finally(() => {
            if (disposing === run) disposing = null;
          });
        disposing = run;
        return run;
      },
    };
  }

  const digest = createHash.create();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  await source.pipeTo(
    new WritableStream<Uint8Array>({
      write(chunk) {
        signal?.throwIfAborted();
        if (!(chunk instanceof Uint8Array))
          throw new Error('Media backup object source emitted invalid bytes.');
        bytes += chunk.byteLength;
        if (!Number.isSafeInteger(bytes) || bytes > ref.size)
          throw new Error('Media backup object source size changed.');
        const copy = new Uint8Array(chunk.byteLength);
        copy.set(chunk);
        digest.update(copy);
        chunks.push(copy);
      },
    }),
    signal
  );
  signal?.throwIfAborted();
  if (bytes !== ref.size) throw new Error('Media backup shared object size does not match.');
  const sha256 = Array.from(digest.digest(), (byte) => byte.toString(16).padStart(2, '0')).join('');
  let blob: Blob | null = new Blob(chunks, { type: ref.mimeType });
  return {
    ref,
    sha256,
    mimeType,
    async open(abort) {
      abort?.throwIfAborted();
      if (!blob) throw new Error('Media backup object snapshot was already disposed.');
      return createVerifiedBlobStream(blob, ref.size, sha256);
    },
    async dispose() {
      blob = null;
    },
  };
}

/** Snapshots every object of one root and cleans up partial snapshots on failure. */
export async function snapshotBackupRoot(
  item: MediaHubBackupRootInventoryItem,
  signal?: AbortSignal,
  options?: {
    onSnapshot?: (snapshot: ExportObjectSnapshot) => void;
    persistenceTransitionPermit?: PersistenceMutationTransitionPermit;
  }
): Promise<{ envelope: MediaHubBackupRootEnvelope; snapshots: ExportObjectSnapshot[] }> {
  signal?.throwIfAborted();
  const payload = await item.load(signal);
  const envelope = parseRootEnvelope({
    descriptor: item.descriptor,
    metadata: payload.metadata,
    objects: payload.objects.map((object) => object.ref),
  });
  const snapshots: ExportObjectSnapshot[] = [];
  try {
    for (const [index, object] of payload.objects.entries()) {
      signal?.throwIfAborted();
      const ref = envelope.objects[index]!;
      const snapshot = await snapshotBackupObject(
        object,
        ref,
        signal,
        options?.persistenceTransitionPermit
      );
      snapshots.push(snapshot);
      options?.onSnapshot?.(snapshot);
    }
    return { envelope, snapshots };
  } catch (error) {
    if (options?.onSnapshot) {
      await Promise.allSettled(snapshots.map((snapshot) => snapshot.dispose()));
    } else {
      const cleanupFailures = await disposeBackupObjectSnapshots(snapshots);
      if (cleanupFailures.length > 0) {
        throw new AggregateError(
          [error, ...cleanupFailures],
          'Media backup snapshot cleanup failed.',
          {
            cause: error,
          }
        );
      }
    }
    throw error;
  }
}

/** Assigns shared-object aliases strictly over the surviving root set and discards duplicate snapshots. */
export async function finalizeSharedBackupSnapshots(
  roots: readonly {
    envelope: MediaHubBackupRootEnvelope;
    snapshots: readonly ExportObjectSnapshot[];
  }[]
): Promise<{
  roots: PreparedSnapshotSharedRoot[];
  sharedObjects: MediaHubBackupSharedObject[];
}> {
  const content = new Map<string, MediaHubBackupSharedObject>();
  const shared = new Map<string, MediaHubBackupSharedObject>();
  const prepared: PreparedSnapshotSharedRoot[] = [];
  for (const root of roots) {
    const aliases = new Map<string, string>();
    const objects: DisposablePreparedObjectSource[] = [];
    for (const snapshot of root.snapshots) {
      const key = `${snapshot.sha256}:${snapshot.ref.size}:${snapshot.mimeType}`;
      const existing = content.get(key);
      if (existing && snapshot.ref.path.startsWith('_sniptale/assets/')) {
        aliases.set(snapshot.ref.objectId, existing.id);
        shared.set(existing.id, existing);
        await snapshot.dispose().catch(() => undefined);
      } else {
        objects.push({
          ref: snapshot.ref,
          open: (abort) => snapshot.open(abort),
          dispose: () => snapshot.dispose(),
        });
        if (!existing) {
          content.set(key, {
            id: `shared-${String(content.size + 1).padStart(6, '0')}`,
            path: snapshot.ref.path,
            sha256: snapshot.sha256,
            mimeType: snapshot.mimeType,
            size: snapshot.ref.size,
          });
        }
      }
    }
    prepared.push({ metadata: sharedRootEnvelopeValue(root.envelope, aliases), objects });
  }
  return { roots: prepared, sharedObjects: [...shared.values()] };
}

/** One export owns this registry; independent readable entries keep their selected paths. */
export async function prepareSharedBackupExport(
  roots: readonly MediaHubBackupRootInventoryItem[],
  signal?: AbortSignal
): Promise<{ roots: PreparedSharedRoot[]; sharedObjects: MediaHubBackupSharedObject[] }> {
  const content = new Map<string, MediaHubBackupSharedObject>();
  const shared = new Map<string, MediaHubBackupSharedObject>();
  const prepared: PreparedSharedRoot[] = [];
  for (const item of roots) {
    signal?.throwIfAborted();
    const payload = await item.load(signal);
    const envelope = parseRootEnvelope({
      descriptor: item.descriptor,
      metadata: payload.metadata,
      objects: payload.objects.map((object) => object.ref),
    });
    const aliases = new Map<string, string>();
    const objects: ArchiveRootObjectSource[] = [];
    for (const [index, object] of payload.objects.entries()) {
      const source = await openArchiveRootObjectSource(object, signal);
      const ref = envelope.objects[index]!;
      if (source.size !== ref.size) throw new Error('Media backup object source size changed.');
      const sha256 = await digestBackupObject(source, signal);
      const mimeType = ref.mimeType.toLowerCase();
      const key = `${sha256}:${ref.size}:${mimeType}`;
      const existing = content.get(key);
      if (existing && ref.path.startsWith('_sniptale/assets/')) {
        aliases.set(ref.objectId, existing.id);
        shared.set(existing.id, existing);
      } else {
        if (object.open) {
          objects.push({
            ref,
            open: async (signal) => {
              const loaded = await openArchiveRootObjectSource(object, signal);
              return {
                size: loaded.size,
                async pipeTo(sink, abort) {
                  const writer = sink.getWriter();
                  const digest = createHash.create();
                  let bytes = 0;
                  try {
                    await loaded.pipeTo(
                      new WritableStream<Uint8Array>({
                        async write(chunk) {
                          abort?.throwIfAborted();
                          if (!(chunk instanceof Uint8Array))
                            throw new Error('Media backup object source emitted invalid bytes.');
                          bytes += chunk.byteLength;
                          if (!Number.isSafeInteger(bytes) || bytes > ref.size)
                            throw new Error('Media backup object source size changed.');
                          digest.update(chunk);
                          await writer.write(chunk);
                        },
                      }),
                      abort
                    );
                    abort?.throwIfAborted();
                    const actual = Array.from(digest.digest(), (byte) =>
                      byte.toString(16).padStart(2, '0')
                    ).join('');
                    if (bytes !== ref.size || actual !== sha256)
                      throw new Error('Media backup object source content changed.');
                    await writer.close();
                  } catch (error) {
                    await writer.abort(error).catch(() => undefined);
                    throw error;
                  } finally {
                    writer.releaseLock();
                  }
                },
              };
            },
          });
        } else objects.push(object);
        if (!existing)
          content.set(key, {
            id: `shared-${String(content.size + 1).padStart(6, '0')}`,
            path: ref.path,
            sha256,
            mimeType,
            size: ref.size,
          });
      }
    }
    prepared.push({ metadata: sharedRootEnvelopeValue(envelope, aliases), objects });
  }
  return { roots: prepared, sharedObjects: [...shared.values()] };
}
