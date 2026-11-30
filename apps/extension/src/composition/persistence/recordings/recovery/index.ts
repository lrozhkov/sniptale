import { createStrictRecordingTransaction } from './transaction';
import {
  assertRecoveryIdentity,
  acquireRecoveryLock,
  recoveryLockName,
  parseRecoveryRecording,
  readRecoveryHeader,
  deleteRecoveryInTransaction,
  streamRecoveryRecording,
  type RecoveryRecording,
} from './storage';
import {
  initDB,
  RECORDING_RECOVERY_SESSIONS_STORE as SESSIONS,
  RECORDING_RECOVERY_BLOCKS_STORE as BLOCKS,
} from '../../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../../infrastructure/indexed-db/mutation';
import {
  runWithAtomicPersistenceMutationPermit,
  type PersistenceMutationPermit,
  type PersistenceMutationTransitionPermit,
} from '../../infrastructure/mutation-barrier';
import { createAssetObjectWriter, readAssetFile, discardPreparedAsset } from '../../assets';
export { streamRecoveryRecording, type RecoveryRecording } from './storage';

/** Discover interrupted sessions and saved copies without blocking live recording. */
export async function listRecoverableRecordings(): Promise<RecoveryRecording[]> {
  if (!navigator.locks) throw new Error('Recording recovery requires Web Locks.');
  const db = await initDB();
  const rows: unknown[] = await db.getAll(SESSIONS);
  const entries: RecoveryRecording[] = [];
  for (const raw of rows) {
    const entry = parseRecoveryRecording(raw);
    if (!entry || entry.size === 0) continue;
    await navigator.locks.request(
      recoveryLockName(entry.id),
      { ifAvailable: true },
      async (lock) => {
        if (!lock) return;
        try {
          await assertRecoveryIdentity(entry);
          entries.push(entry);
        } catch {
          /* Deleted during discovery. */
        }
      }
    );
  }
  return entries.sort((a, b) => b.createdAt - a.createdAt);
}

/** Read an exact selection even if an active writer temporarily hides it from discovery. */
export async function readRecoverySelection(
  id: string,
  incarnation: string
): Promise<RecoveryRecording | null> {
  const db = await initDB();
  const raw: unknown = await db.get(SESSIONS, id);
  if (raw === undefined) return null;
  const entry = parseRecoveryRecording(raw);
  if (!entry) throw new Error('Recording recovery metadata is invalid.');
  return entry.incarnation === incarnation ? entry : null;
}

/** Hold the source identity across repair, download and publication. */
export async function withRecoveryRecording<T>(
  id: string,
  incarnation: string,
  operation: (entry: RecoveryRecording) => Promise<T>
): Promise<T> {
  await initDB();
  const before = await readRecoveryHeader(id);
  if (before.incarnation !== incarnation) throw new Error('Recording recovery identity is stale.');
  const release = await acquireRecoveryLock(id, true);
  try {
    await assertRecoveryIdentity(before);
    return await operation(await readRecoveryHeader(id));
  } finally {
    await release();
  }
}

/** Produce a disk-backed file with bounded memory. The caller must release it. */
export async function readRecoveryRecording(
  id: string,
  persistenceTransitionPermit?: PersistenceMutationTransitionPermit
): Promise<{ entry: RecoveryRecording; file: File; release(): Promise<void> }> {
  const entry = await readRecoveryHeader(id);
  await assertRecoveryIdentity(entry);
  const writer = await createAssetObjectWriter(
    { mimeType: entry.mimeType },
    persistenceTransitionPermit ? { persistenceTransitionPermit } : {}
  );
  const reader = streamRecoveryRecording(entry).getReader();
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      await writer.append(new Blob([result.value.slice().buffer]));
    }
    const prepared = await writer.finalize();
    return {
      entry,
      file: await readAssetFile(prepared.ref, entry.filename),
      release: () => discardPreparedAsset(prepared.ref.assetId),
    };
  } catch (error) {
    await writer.abort().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function requireCurrentEntry(raw: unknown, expected: RecoveryRecording): RecoveryRecording {
  const current = parseRecoveryRecording(raw);
  if (!current || current.incarnation !== expected.incarnation || current.epoch !== expected.epoch)
    throw new Error('Recording recovery identity is stale.');
  return current;
}

/** Delete the selected incarnation. An optional read guard runs under the publication write permit. */
export async function deleteRecoveryRecording(
  id: string,
  incarnation: string,
  mayDelete?: (entry: RecoveryRecording, permit: PersistenceMutationPermit) => Promise<boolean>
): Promise<void> {
  await withRecoveryRecording(id, incarnation, async (entry) => {
    const discard = async (
      db: Awaited<ReturnType<typeof initDB>>,
      permit: PersistenceMutationPermit
    ) => {
      if (mayDelete) {
        const current = requireCurrentEntry(await db.get(SESSIONS, id), entry);
        if (!(await mayDelete(current, permit))) return;
      }
      const tx = createStrictRecordingTransaction(db, [SESSIONS, BLOCKS]);
      try {
        requireCurrentEntry(await tx.objectStore(SESSIONS).get(id), entry);
        await deleteRecoveryInTransaction(tx, id);
        await tx.done;
      } catch (error) {
        try {
          tx.abort();
        } catch {
          /* Already closed. */
        }
        await tx.done.catch(() => undefined);
        throw error;
      }
    };
    if (mayDelete) {
      await runWithAtomicPersistenceMutationPermit(async (permit) =>
        discard(await initDB(permit), permit)
      );
    } else {
      await runWithIndexedDbMutation(discard);
    }
  });
}

export type { RecordingRecoverySource } from './publication';
