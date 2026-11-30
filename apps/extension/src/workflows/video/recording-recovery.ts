import {
  listRecoverableRecordings as listStoredRecoveryRecordings,
  readRecoveryRecording,
  readRecoverySelection,
  deleteRecoveryRecording as deleteStoredRecoveryRecording,
  withRecoveryRecording,
  type RecoveryRecording,
} from '../../composition/persistence/recordings/recovery';
import { getRecording } from '../../composition/persistence/recordings';
import { saveRecordingsBatchSafely } from '../media-hub/store';
import { remuxRecoveryRecording } from './recording-recovery-remux';
import {
  runWithPersistenceMutationTransition,
  type PersistenceMutationPermit,
} from '../../composition/persistence/infrastructure/mutation-barrier';
import { releaseAssetReadyProtection } from '../../composition/persistence/assets';
import {
  createRecoveryProgressReporter,
  type RecordingRecoveryProgressObserver,
} from './recording-recovery-progress';

export type { RecoveryRecording };
export type { RecordingRecoveryProgress } from './recording-recovery-progress';

function readCanonicalRecoveryTarget(
  id: string,
  persistenceMutationPermit?: PersistenceMutationPermit
): ReturnType<typeof getRecording> {
  return getRecording(id, {
    allowUnavailableAsset: true,
    throwOnUnreadable: true,
    ...(persistenceMutationPermit ? { persistenceMutationPermit } : {}),
  });
}

async function isRecoverable(
  entry: RecoveryRecording,
  read: (id: string) => ReturnType<typeof getRecording> = getRecording
): Promise<boolean> {
  if (!entry.published) return true;
  return !(await read(entry.id)) && !(await read(entry.recoveryId));
}

/** Show inactive sources only when publication failed or both saved targets are unavailable. */
export async function listRecoverableRecordings(): Promise<RecoveryRecording[]> {
  const entries = await listStoredRecoveryRecordings();
  const interrupted: RecoveryRecording[] = [];
  for (const entry of entries) if (await isRecoverable(entry)) interrupted.push(entry);
  return interrupted;
}

/** Discard only while the source still qualifies for Gallery recovery. */
export function deleteRecoveryRecording(id: string, incarnation: string): Promise<void> {
  return deleteStoredRecoveryRecording(id, incarnation, (entry, permit) =>
    isRecoverable(entry, (targetId) => readCanonicalRecoveryTarget(targetId, permit))
  );
}

/** Resolve a stale bulk slot only when its exact source is gone or has a readable saved target. */
export async function isRecoveryActionSettled(entry: RecoveryRecording): Promise<boolean> {
  const current = await readRecoverySelection(entry.id, entry.incarnation);
  return !current || !(await isRecoverable(current, readCanonicalRecoveryTarget));
}

/** Materializes an immutable download snapshot. The download consumer owns release. */
export function prepareOriginalRecordingDownload(entry: RecoveryRecording) {
  return withRecoveryRecording(entry.id, entry.incarnation, async () => {
    const snapshot = await readRecoveryRecording(entry.id);
    return {
      file: snapshot.file,
      filename: entry.filename,
      release: snapshot.release,
    };
  });
}

/** Publishes a separately validated playable copy and retains every original block. */
export function recoverRecording(
  entry: RecoveryRecording,
  onProgress?: RecordingRecoveryProgressObserver
): Promise<string> {
  const report = createRecoveryProgressReporter(onProgress);
  report({ stage: 'preparing', completed: 0 });
  return withRecoveryRecording(entry.id, entry.incarnation, async (current) => {
    if (await getRecording(current.recoveryId))
      throw new Error('The recovery target already exists. The saved copy was retained.');
    return runWithPersistenceMutationTransition(async (transitionPermit) => {
      const original = await readRecoveryRecording(current.id, transitionPermit);
      try {
        const result = await remuxRecoveryRecording(original.file, transitionPermit, onProgress);
        try {
          report({ stage: 'publishing', completed: 0 });
          await saveRecordingsBatchSafely([
            {
              id: current.recoveryId,
              preparedAsset: result.preparedAsset,
              filename: current.filename,
              recoverySource: {
                id: current.id,
                incarnation: current.incarnation,
                epoch: current.epoch,
              },
            },
          ]);
          return current.recoveryId;
        } finally {
          // Publication owns its journal and asset after handoff, including retryable failures.
          await releaseAssetReadyProtection([result.preparedAsset.ref.assetId]);
        }
      } finally {
        await original.release();
      }
    });
  });
}
