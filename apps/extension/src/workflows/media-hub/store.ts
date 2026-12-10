import { runWithNativePublicationResources } from '../sync-transfer/editing-admission';
import type { ProjectAssetPublicationOptions } from '../../composition/persistence/projects/index';
import {
  addMediaLibraryEntryTags,
  deleteMediaLibraryAsset,
  setMediaLibraryOriginalClaim,
  saveScreenshotMediaAsset,
  updateMediaLibraryEntry,
} from '../../composition/persistence/media-library/index';
import { MediaLibraryDeleteError } from '../../composition/persistence/media-library/index.library.ts';
import {
  deleteRecording,
  saveRecording,
  saveRecordingsBatch,
  saveRecordingsBatchWithCompletion,
  type SaveRecordingBatchInput,
} from '../../composition/persistence/recordings/index';
import {
  deleteProjectExport,
  commitProjectExport,
  saveProjectAsset,
} from '../../composition/persistence/projects/index';
import { saveWebSnapshotMediaAsset } from '../../composition/persistence/web-snapshots';
import { saveRecordingTelemetry } from '../../composition/persistence/recordings/telemetry';
import type {
  MediaLibraryEntry,
  MediaLibraryItem,
  MediaTrashAdmission,
  SaveScreenshotMediaAssetInput,
  SaveWebSnapshotMediaAssetInput,
} from '../../composition/persistence/media-library/contracts';
import type { SaveProjectExportInput } from '../../composition/persistence/projects/index.exports';
import type { RecordingTelemetryEntry } from '../../composition/persistence/recordings/contracts';
import type { VideoPostRecordResult } from '@sniptale/runtime-contracts/video/types/types';
import { isSafeArchiveEntryLeafFilename } from '@sniptale/platform/data/zip-profile/entry-filenames';
import { translate } from '../../platform/i18n';
import { publishMediaHubLibraryChanged } from '../../features/media-hub/events';
import { assertSafeProjectAssetStorageInput } from '../../features/media-hub/project-assets';
import { withMediaHubWriteGuard } from '../../features/media-hub/storage-errors';
import { PrimaryMediaAssetDeleteError } from '../../composition/persistence/media-library/deletion-errors';
import type { MediaAssetProjectUsage } from '../../composition/persistence/media-library/usage';

export { deleteStorageCleanupCandidatesSafely, getStorageCleanupReport } from './store.cleanup';

function assertSafeMediaFilename(filename: string): void {
  if (!isSafeArchiveEntryLeafFilename(filename)) {
    throw new Error('Unsafe media filename.');
  }
}

function assertSafeOptionalMediaFilename(filename: string | undefined): void {
  if (filename !== undefined) assertSafeMediaFilename(filename);
}

export async function saveScreenshotMediaAssetSafely(
  input: SaveScreenshotMediaAssetInput
): Promise<MediaLibraryEntry> {
  assertSafeMediaFilename(input.filename);
  const entry = await withMediaHubWriteGuard(
    translate('shared.mediaHub.saveScreenshotAction'),
    () => saveScreenshotMediaAsset(input)
  );
  publishMediaHubLibraryChanged('create', [entry.id]);
  return entry;
}

export async function saveWebSnapshotMediaAssetSafely(
  input: SaveWebSnapshotMediaAssetInput,
  assertPersistenceAllowed: () => Promise<void>
): Promise<{ assetId: string }> {
  assertSafeMediaFilename(input.filename);
  const result = await withMediaHubWriteGuard(
    translate('shared.mediaHub.saveWebSnapshotAction'),
    async () => {
      await assertPersistenceAllowed();
      return saveWebSnapshotMediaAsset(input);
    }
  );
  publishMediaHubLibraryChanged('create', [result.assetId]);
  return { assetId: result.assetId };
}

export async function saveRecordingSafely(id: string, blob: Blob, filename: string): Promise<void> {
  assertSafeMediaFilename(filename);
  await withMediaHubWriteGuard(translate('shared.mediaHub.saveRecordingAction'), () =>
    saveRecording(id, blob, filename)
  );
  publishMediaHubLibraryChanged('create', [`recording:${id}`]);
}

async function saveRecordingBatchThroughGuard(
  inputs: readonly SaveRecordingBatchInput[],
  commit: () => ReturnType<typeof saveRecordingsBatch>
): Promise<void> {
  inputs.forEach((input) => assertSafeMediaFilename(input.filename));
  const entries = await withMediaHubWriteGuard(
    translate('shared.mediaHub.saveRecordingAction'),
    commit
  );
  publishMediaHubLibraryChanged(
    'create',
    entries.map((entry) => `recording:${entry.id}`)
  );
}

export function saveRecordingsBatchSafely(
  inputs: readonly SaveRecordingBatchInput[]
): Promise<void> {
  return saveRecordingBatchThroughGuard(inputs, () => saveRecordingsBatch(inputs));
}

export async function saveRecordingsBatchWithCompletionSafely(
  inputs: readonly SaveRecordingBatchInput[],
  completion: VideoPostRecordResult
): Promise<void> {
  return saveRecordingBatchThroughGuard(inputs, () =>
    saveRecordingsBatchWithCompletion(inputs, completion)
  );
}

export async function saveRecordingTelemetrySafely(entry: RecordingTelemetryEntry): Promise<void> {
  await withMediaHubWriteGuard(translate('shared.mediaHub.saveRecordingAction'), () =>
    saveRecordingTelemetry(entry)
  );
  publishMediaHubLibraryChanged('update', [`recording:${entry.recordingId}`]);
}

export async function saveProjectAssetSafely(
  id: string,
  blob: Blob,
  mimeType: string,
  filename = id,
  createdAt = Date.now(),
  options: ProjectAssetPublicationOptions = {}
): Promise<void> {
  assertSafeMediaFilename(filename);
  assertSafeProjectAssetStorageInput(blob, mimeType);
  await withMediaHubWriteGuard(translate('shared.mediaHub.saveProjectAssetAction'), () =>
    saveProjectAsset(id, blob, mimeType, filename, createdAt, options)
  );
  if (options.publishToLibrary !== false)
    publishMediaHubLibraryChanged('create', [`project-asset:${id}`]);
}

export async function saveProjectExportSafely(entry: SaveProjectExportInput): Promise<void> {
  assertSafeMediaFilename(entry.filename);
  await withMediaHubWriteGuard(translate('shared.mediaHub.saveProjectExportAction'), () =>
    commitProjectExport(entry)
  );
  publishMediaHubLibraryChanged('create', [`export:${entry.id}`]);
}

export async function deleteProjectExportSafely(id: string): Promise<void> {
  await withMediaHubWriteGuard(translate('shared.mediaHub.deleteProjectExportAction'), () =>
    deleteProjectExport(id)
  );
  publishMediaHubLibraryChanged('delete', [`export:${id}`]);
}

export async function updateMediaLibraryEntrySafely(
  assetId: string,
  patch: Partial<
    Pick<MediaLibraryEntry, 'filename' | 'tags' | 'sourceUrl' | 'sourceTitle' | 'sourceFavicon'>
  >
): Promise<void> {
  assertSafeOptionalMediaFilename(patch.filename);
  await withMediaHubWriteGuard(translate('shared.mediaHub.updateMediaMetadataAction'), () =>
    runWithNativePublicationResources([{ rootKind: 'media', rootId: assetId }], () =>
      updateMediaLibraryEntry(assetId, patch)
    )
  );
  publishMediaHubLibraryChanged('update', [assetId], 'media-metadata');
}

export async function addMediaLibraryEntryTagsSafely(
  assetId: string,
  tagsToAdd: string[]
): Promise<void> {
  await withMediaHubWriteGuard(translate('shared.mediaHub.updateMediaMetadataAction'), () =>
    runWithNativePublicationResources([{ rootKind: 'media', rootId: assetId }], () =>
      addMediaLibraryEntryTags(assetId, tagsToAdd)
    )
  );
  publishMediaHubLibraryChanged('update', [assetId]);
}

export async function setMediaOriginalClaim(
  expected: Parameters<typeof setMediaLibraryOriginalClaim>[0],
  savedIndependently: boolean
): Promise<void> {
  const changed = await withMediaHubWriteGuard(
    translate('shared.mediaHub.updateMediaMetadataAction'),
    () =>
      runWithNativePublicationResources([{ rootKind: 'media', rootId: expected.id }], () =>
        setMediaLibraryOriginalClaim(expected, savedIndependently)
      )
  );
  if (changed) publishMediaHubLibraryChanged('update', [expected.id], 'media-metadata');
}

export async function deleteMediaLibraryAssetsBatchSafely(
  assetIds: string[],
  expectedUsageById?: ReadonlyMap<string, readonly MediaAssetProjectUsage[]>,
  options?: {
    automaticTrashAdmission?: MediaTrashAdmission;
    onCommittedDelete?: ((assetIds: string[]) => void) | undefined;
  }
): Promise<void> {
  const committedIds: string[] = [];
  try {
    await withMediaHubWriteGuard(translate('shared.mediaHub.deleteMediaBatchAction'), async () => {
      if (assetIds.some((id) => expectedUsageById?.get(id)?.some((usage) => usage.primary))) {
        throw new PrimaryMediaAssetDeleteError();
      }
      for (const assetId of assetIds) {
        const expectedUsage = expectedUsageById?.get(assetId);
        const deleteOptions =
          expectedUsage !== undefined
            ? { expectedUsage }
            : options?.automaticTrashAdmission !== undefined
              ? { automaticTrashAdmission: options.automaticTrashAdmission }
              : {};
        try {
          if (await deleteMediaLibraryAsset(assetId, deleteOptions)) committedIds.push(assetId);
        } catch (error) {
          if (error instanceof MediaLibraryDeleteError && error.logicalDeleteCommitted) {
            committedIds.push(assetId);
          }
          throw error;
        }
      }
    });
  } finally {
    // A later item can fail after earlier commits, or physical cleanup can fail after IDB commit.
    if (committedIds.length > 0) {
      if (options?.onCommittedDelete) {
        options.onCommittedDelete(committedIds);
      } else {
        publishMediaHubLibraryChanged('delete', committedIds);
      }
    }
  }
}

export async function deleteOrphanedRawRecordingsSafely(recordingIds: string[]): Promise<void> {
  await withMediaHubWriteGuard(
    translate('shared.mediaHub.cleanupOrphanedRecordingsAction'),
    async () => {
      for (const recordingId of recordingIds) {
        await deleteRecording(recordingId);
      }
    }
  );
  publishMediaHubLibraryChanged(
    'cleanup',
    recordingIds.map((recordingId) => `recording:${recordingId}`)
  );
}

export function filterMediaItemsByTags(
  items: MediaLibraryItem[],
  activeTags: string[]
): MediaLibraryItem[] {
  if (activeTags.length === 0) {
    return items;
  }

  return items.filter((item) => activeTags.every((tag) => item.tags.includes(tag)));
}
