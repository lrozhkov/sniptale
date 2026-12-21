import {
  downloadArchive,
  backupConnection,
  inspectConnectedArchive,
  restoreConnectedArchive,
  discardConnectedArchive,
} from './connected-backup';
import {
  planRetainedLibrary,
  RetainedLibraryNotReadyError,
  prepareLibraryBackup,
} from '../../../workflows/sync-transfer/retained-library';
import { runWithAssetResourceRead } from '../../../composition/persistence/assets/resource-sessions';
import {
  createMediaHubBackupExportOptions,
  exportMediaHubBackup,
  importMediaHubBackup,
  inspectLocalMediaHubBackup,
  inspectMediaHubBackup,
  listResumableMediaHubRestores,
  readMediaHubRestoreSummary,
  resumeMediaHubBackupImport,
  type MediaHubBackupExportOptions,
  type MediaHubImportConflictStrategy,
  backupFailure,
} from '../../../workflows/media-hub-backup/index';
import type { GalleryBackupExportController, GalleryImportController } from './controller-types';
import type { GalleryItem } from '../items';
import {
  isGalleryRemoteItem,
  isGalleryMediaItem,
  isGalleryScenarioItem,
  isGalleryVideoProjectItem,
} from '../items';
import { type GalleryBusyAction } from './shared';

const activeImportAbortControllers = new Map<string, AbortController>();
let importRunSequence = 0;

function buildSelectedBackupScope(
  items: GalleryItem[]
): NonNullable<MediaHubBackupExportOptions['selected']> {
  return {
    mediaAssetIds: [
      ...new Set(
        items
          .filter(
            (item) =>
              isGalleryMediaItem(item) ||
              item.type === 'quick-edit-project' ||
              item.type === 'image-project'
          )
          .map((item) => item.entityId ?? item.id)
      ),
    ],
    scenarioProjectIds: [
      ...new Set(
        items.flatMap((item) =>
          item.type === 'scenario-export'
            ? [item.project.id]
            : isGalleryScenarioItem(item)
              ? [item.entityId]
              : []
        )
      ),
    ],
    videoProjectIds: [
      ...new Set(items.filter(isGalleryVideoProjectItem).map((item) => item.entityId)),
    ],
  };
}

function hasSelectedBackupScope(
  selected: NonNullable<MediaHubBackupExportOptions['selected']>
): boolean {
  return Boolean(
    selected &&
    (selected.mediaAssetIds.length > 0 ||
      selected.scenarioProjectIds.length > 0 ||
      selected.videoProjectIds.length > 0)
  );
}

export function createSelectedBackupExportOptions(
  items: GalleryItem[]
): MediaHubBackupExportOptions | null {
  if (items.some(isGalleryRemoteItem)) return null;
  const selected = buildSelectedBackupScope(items);
  if (!hasSelectedBackupScope(selected)) return null;

  return createMediaHubBackupExportOptions({
    includeDrafts: items.some(
      (item) =>
        item.lifecycle?.storageClass === 'temporary' ||
        (item.type === 'scenario-export' && item.project.lifecycle?.storageClass === 'temporary')
    ),
    scope: 'selected',
    selected,
  });
}

function createInitialBackupExportOptions(
  controller: GalleryBackupExportController
): MediaHubBackupExportOptions {
  return (
    createSelectedBackupExportOptions(controller.state.selection.selectedItems) ??
    createMediaHubBackupExportOptions()
  );
}

export function createExportBackupAction(
  controller: GalleryBackupExportController,
  withBusy: GalleryBusyAction
) {
  return async () => {
    if (controller.state.selection.selectedItems.some(isGalleryRemoteItem)) return;
    const activeImport = controller.state.storage.activeImport;
    if (activeImport?.status === 'running' || activeImport?.status === 'cancelling') return;
    await withBusy(
      async () => {
        try {
          const options = createInitialBackupExportOptions(controller);
          const connection = backupConnection();
          if (connection) {
            const summary = await connection.read({ kind: 'archive-summary', options });
            controller.actions.surface.setPendingExport({ options, summary });
            return;
          }
          const preparation = await planRetainedLibrary(options);
          if (preparation) {
            controller.actions.surface.setPendingExport({ options, summary: null, preparation });
          } else {
            const summary = await inspectLocalMediaHubBackup(options);
            controller.actions.surface.setPendingExport({ options, summary });
          }
        } catch (error) {
          if (error instanceof RetainedLibraryNotReadyError) throw error;
          throw backupFailure(error, 'prepare');
        }
      },
      { stage: 'backup-prepare', materialType: 'mixed' }
    );
  };
}

export function createConfirmExportBackupAction(controller: GalleryBackupExportController) {
  return async (options: MediaHubBackupExportOptions, withBusy: GalleryBusyAction) => {
    await withBusy(
      async () => {
        const abortController = new AbortController();
        controller.actions.surface.replaceActiveBackupExport(abortController);
        let phase: 'prepare' | 'write' = 'prepare';
        let omittedRootCount = 0;
        try {
          const preparation = controller.state.storage.pendingExport?.preparation;
          const connection = backupConnection();
          if (connection) {
            phase = 'write';
            omittedRootCount = await downloadArchive(
              connection,
              options,
              'library',
              abortController.signal
            );
          } else
            await runWithAssetResourceRead(async () => {
              const prepared = await prepareLibraryBackup(
                options,
                abortController.signal,
                preparation?.authorization
              );
              if (!prepared) {
                const summary = await inspectLocalMediaHubBackup(options);
                abortController.signal.throwIfAborted();
                controller.actions.surface.setPendingExport({ options, summary });
              }
              abortController.signal.throwIfAborted();
              phase = 'write';
              await exportMediaHubBackup(options, {
                signal: abortController.signal,
                onOmittedRoots: (count) => {
                  omittedRootCount = count;
                },
                ...(prepared ? { requirePreparedNative: true } : {}),
              });
            });
          if (abortController.signal.aborted) {
            return;
          }
          controller.actions.surface.setPendingExport(
            omittedRootCount > 0 ? { options, summary: null, omittedRootCount } : null
          );
          await controller.actions.storage.refresh();
        } catch (error) {
          if (abortController.signal.aborted)
            throw new DOMException('Media backup export cancelled.', 'AbortError');
          if (error instanceof RetainedLibraryNotReadyError) throw error;
          throw backupFailure(error, phase);
        } finally {
          controller.actions.surface.releaseActiveBackupExport(abortController);
        }
      },
      { stage: 'backup-export', materialType: 'mixed' }
    );
  };
}

export function createClosePendingExportAction(controller: GalleryBackupExportController) {
  return () => {
    controller.actions.surface.cancelActiveBackupExport();
    controller.actions.surface.setPendingExport(null);
  };
}

export function createInspectExportBackupAction() {
  return async (options: MediaHubBackupExportOptions) =>
    backupConnection()?.read({ kind: 'archive-summary', options }) ??
    inspectLocalMediaHubBackup(options);
}

export function createImportSelectedFileAction(controller: GalleryImportController) {
  return async (file: File | null, withBusy: GalleryBusyAction) => {
    if (
      !file ||
      controller.state.storage.activeImport?.status === 'running' ||
      controller.state.storage.activeImport?.status === 'cancelling'
    ) {
      return;
    }

    await withBusy(
      async () => {
        try {
          const connection = backupConnection();
          if (connection) {
            controller.actions.surface.setPendingImport(
              await inspectConnectedArchive(connection, file)
            );
            return;
          }
          const summary = await inspectMediaHubBackup(file);
          const resumable = (await listResumableMediaHubRestores()).find(
            (session) => session.archiveFingerprint === summary.archiveFingerprint
          );
          controller.actions.surface.setPendingImport({
            file,
            ...(resumable
              ? {
                  resumeOperationId: resumable.operationId,
                  resumeStrategy: resumable.strategy,
                }
              : {}),
            summary,
          });
        } catch (error) {
          throw backupFailure(error, 'read');
        }
      },
      { stage: 'backup-import', materialType: 'mixed' }
    );

    if (controller.refs.importInputRef.current) {
      controller.refs.importInputRef.current.value = '';
    }
  };
}

export function createImportAction(controller: GalleryImportController) {
  return async (strategy: MediaHubImportConflictStrategy, withBusy: GalleryBusyAction) => {
    const pendingImport = controller.state.storage.pendingImport;
    if (!pendingImport) {
      return;
    }

    const runId = `gallery-import-${Date.now()}-${++importRunSequence}`;
    controller.actions.surface.setPendingImport(null);
    controller.actions.surface.setActiveImport({
      file: pendingImport.file,
      id: runId,
      kind: 'backup',
      progress: { bytesRead: 0, bytesWritten: 0, currentFilename: null, rootsComplete: 0 },
      status: 'running',
      strategy,
      totalBytes: pendingImport.summary.totalBytes,
      totalRoots: pendingImport.summary.rootCount,
    });
    controller.refs.importTriggerRef.current?.focus();

    await withBusy(
      async () => {
        const abortController = new AbortController();
        let operationId = pendingImport.resumeOperationId ?? null;
        activeImportAbortControllers.set(runId, abortController);
        try {
          const onProgress = (progress: {
            bytesRead: number;
            bytesWritten: number;
            currentFilename: string | null;
            rootsComplete: number;
          }) => {
            controller.actions.surface.setActiveImport((current) =>
              current?.id === runId ? { ...current, progress } : current
            );
          };
          const connection = backupConnection();
          const restored = connection
            ? await restoreConnectedArchive(
                connection,
                pendingImport.file,
                strategy,
                abortController.signal,
                onProgress
              )
            : undefined;
          if (restored?.failed || (restored && !restored.result)) {
            controller.actions.surface.setActiveImport((current) =>
              current?.id === runId
                ? {
                    ...current,
                    ...(restored.result ? { result: restored.result } : {}),
                    status: abortController.signal.aborted ? 'cancelled' : 'failed',
                  }
                : current
            );
            await controller.actions.storage.refresh();
            return;
          }
          const result =
            restored?.result ??
            (pendingImport.resumeOperationId
              ? await resumeMediaHubBackupImport({
                  file: pendingImport.file,
                  operationId: pendingImport.resumeOperationId,
                  onProgress,
                  signal: abortController.signal,
                })
              : await importMediaHubBackup(pendingImport.file, strategy, {
                  onSessionCreated: (createdOperationId) => {
                    operationId = createdOperationId;
                  },
                  onProgress,
                  signal: abortController.signal,
                }));
          if (abortController.signal.aborted) {
            controller.actions.surface.setActiveImport((current) =>
              current?.id === runId ? { ...current, result, status: 'cancelled' } : current
            );
            return;
          }
          controller.actions.surface.setActiveImport((current) =>
            current?.id === runId ? { ...current, result, status: 'completed' } : current
          );
          await controller.actions.filters.reloadSavedViews();
          await controller.actions.storage.refresh();
        } catch {
          let partialResult:
            | {
                conflictsResolved: number;
                imported: number;
                operationId: string;
                skipped: number;
              }
            | undefined;
          if (operationId && !backupConnection()) {
            const session = await readMediaHubRestoreSummary(operationId).catch(() => null);
            if (session) {
              partialResult = {
                conflictsResolved: session.conflictedRootCount,
                imported: session.committedRootCount - session.skippedRootCount,
                operationId: session.operationId,
                skipped: session.skippedRootCount,
              };
            }
          }
          controller.actions.surface.setActiveImport((current) =>
            current?.id === runId
              ? {
                  ...current,
                  ...(partialResult ? { result: partialResult } : {}),
                  status: abortController.signal.aborted ? 'cancelled' : 'failed',
                }
              : current
          );
        } finally {
          if (activeImportAbortControllers.get(runId) === abortController) {
            activeImportAbortControllers.delete(runId);
          }
        }
      },
      { stage: 'backup-import', materialType: 'mixed' }
    );
  };
}

export function createClosePendingImportAction(controller: GalleryImportController) {
  return () => {
    const file = controller.state.storage.pendingImport?.file;
    if (file) discardConnectedArchive(file);
    controller.actions.surface.setPendingImport(null);
  };
}

export function createCancelActiveImportAction(controller: GalleryImportController) {
  return () => {
    const active = controller.state.storage.activeImport;
    if (!active || active.status !== 'running') return;
    controller.actions.surface.setActiveImport({ ...active, status: 'cancelling' });
    activeImportAbortControllers.get(active.id)?.abort();
  };
}

export function registerGalleryImportAbortController(
  runId: string,
  abortController: AbortController
): () => void {
  activeImportAbortControllers.set(runId, abortController);
  return () => {
    if (activeImportAbortControllers.get(runId) === abortController) {
      activeImportAbortControllers.delete(runId);
    }
  };
}

export function createDismissActiveImportAction(controller: GalleryImportController) {
  return () => {
    const active = controller.state.storage.activeImport;
    if (active?.status === 'running' || active?.status === 'cancelling') return;
    controller.actions.surface.setActiveImport(null);
  };
}
