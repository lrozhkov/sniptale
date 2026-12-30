import {
  createProjectAssetMediaId,
  createRecordingMediaId,
} from '../../../features/media-hub/media-id';
import { importLocalMediaFile } from '../../../workflows/media-hub/import-file';
import type { GalleryImportController } from './controller-types';
import { registerGalleryImportAbortController } from './backup';
import type { GalleryBusyAction } from './shared';
import {
  requireMediaImportMimeType,
  resolveMediaImportMimeType,
} from '../../../features/media-hub/media-import-profile';
import type { MediaFileImportConflictStrategy } from '../import-types';
import { hasPotentialMediaFileConflicts, inspectMediaFileConflicts } from './media-file-conflicts';

let mediaImportRunSequence = 0;

export async function importMediaFile(
  file: File,
  signal: AbortSignal
): Promise<string | undefined> {
  const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as
    | {
        libraryFile(file: File, action: 'import', signal: AbortSignal): Promise<string | undefined>;
      }
    | undefined;
  if (!connection) return importLocalMediaFile(file, signal);
  requireMediaImportMimeType(file);
  return connection.libraryFile(file, 'import', signal);
}

interface MediaFileOutcome {
  mediaId?: string;
  failed: boolean;
  imported: boolean;
}

async function processMediaFile(args: {
  file: File;
  isConflict: boolean;
  signal: AbortSignal;
}): Promise<MediaFileOutcome> {
  if (args.isConflict) return { failed: false, imported: false };
  if (!resolveMediaImportMimeType(args.file)) return { failed: true, imported: false };
  try {
    const id = await importMediaFile(args.file, args.signal);
    if (!id) return { failed: false, imported: true };
    const video = resolveMediaImportMimeType(args.file)?.startsWith('video/');
    return {
      failed: false,
      imported: true,
      mediaId: video ? createRecordingMediaId(id) : createProjectAssetMediaId(id),
    };
  } catch {
    if (args.signal.aborted) throw new DOMException('Import cancelled.', 'AbortError');
    return { failed: true, imported: false };
  }
}

async function runMediaFileImport(args: {
  controller: GalleryImportController;
  files: File[];
  conflictingIndexes: ReadonlySet<number>;
}) {
  const runId = `gallery-media-import-${Date.now()}-${++mediaImportRunSequence}`;
  const totalBytes = args.files.reduce((total, file) => total + file.size, 0);
  const abortController = new AbortController();
  const releaseAbortController = registerGalleryImportAbortController(runId, abortController);
  args.controller.actions.surface.setActiveImport({
    file: args.files[0]!,
    id: runId,
    kind: 'media-files',
    progress: { bytesRead: 0, bytesWritten: 0, currentFilename: null, rootsComplete: 0 },
    status: 'running',
    totalBytes,
    totalRoots: args.files.length,
  });

  const ids: string[] = [];
  let imported = 0;
  const failedFilenames: string[] = [];
  let processedBytes = 0;
  let skipped = 0;
  try {
    for (const [index, file] of args.files.entries()) {
      if (abortController.signal.aborted) break;
      args.controller.actions.surface.setActiveImport((current) =>
        current?.id === runId
          ? { ...current, progress: { ...current.progress, currentFilename: file.name } }
          : current
      );
      const outcome = await processMediaFile({
        file,
        isConflict: args.conflictingIndexes.has(index),
        signal: abortController.signal,
      }).catch(() => null);
      if (!outcome) break;
      if (outcome.imported) imported += 1;
      else skipped += 1;
      if (outcome.mediaId) ids.push(outcome.mediaId);
      if (outcome.failed) failedFilenames.push(file.name);
      processedBytes += file.size;
      args.controller.actions.surface.setActiveImport((current) =>
        current?.id === runId
          ? {
              ...current,
              progress: {
                bytesRead: processedBytes,
                bytesWritten: processedBytes,
                currentFilename: file.name,
                rootsComplete: imported + skipped,
              },
            }
          : current
      );
    }
    args.controller.actions.surface.setActiveImport((current) =>
      current?.id === runId
        ? {
            ...current,
            result: {
              conflictsResolved: args.conflictingIndexes.size,
              imported,
              operationId: runId,
              skipped,
            },
            ...(failedFilenames.length > 0 ? { failedFilenames } : {}),
            status: abortController.signal.aborted
              ? 'cancelled'
              : imported === 0 && failedFilenames.length > 0
                ? 'failed'
                : 'completed',
          }
        : current
    );
    if (imported > 0) {
      try {
        await args.controller.actions.storage.refresh();
      } finally {
        if (ids.length > 0) args.controller.state.folders?.offerImport(ids);
      }
    }
  } finally {
    releaseAbortController();
  }
}

export function createImportMediaFilesAction(
  controller: GalleryImportController,
  withBusy: GalleryBusyAction
) {
  return async (files: File[], strategy?: MediaFileImportConflictStrategy) => {
    if (
      files.length === 0 ||
      controller.state.storage.activeImport?.status === 'running' ||
      controller.state.storage.activeImport?.status === 'cancelling'
    ) {
      return;
    }
    await withBusy(async () => {
      const inspection =
        strategy === 'duplicate' ||
        !hasPotentialMediaFileConflicts(files, controller.state.derived.allItems)
          ? { conflicts: [], conflictingIndexes: new Set<number>() }
          : await inspectMediaFileConflicts(files, controller.state.derived.allItems);
      if (strategy === undefined && inspection.conflicts.length > 0) {
        controller.actions.surface.setPendingMediaImport({
          conflicts: inspection.conflicts,
          files,
        });
        return;
      }
      controller.actions.surface.setPendingMediaImport(null);
      await runMediaFileImport({
        controller,
        files,
        conflictingIndexes: strategy === 'skip' ? inspection.conflictingIndexes : new Set<number>(),
      });
    });
    if (controller.refs.mediaImportInputRef.current) {
      controller.refs.mediaImportInputRef.current.value = '';
    }
  };
}
