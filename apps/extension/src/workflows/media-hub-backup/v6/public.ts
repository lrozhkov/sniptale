import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import type { VideoWorkspaceSnapshot } from '../../../composition/persistence/review-workspaces/contracts';
import { createOutputFilename } from '../../file-naming/index';
import {
  createDirectFileSink,
  type ArchiveTransferProgress,
} from '../../../composition/archive-transfer';
import {
  initDB,
  IMAGE_WORKSPACES_STORE,
  MEDIA_LIBRARY_STORE,
  SCENARIO_PROJECTS_STORE,
  VIDEO_ANIMATION_PACKAGES_STORE,
  VIDEO_GL_TRANSITION_PRESETS_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_WORKSPACES_STORE,
} from '../../../composition/persistence/infrastructure/indexed-db/core';
import type { ArchiveRestoreStrategy } from '../../../composition/persistence/assets';
import { createLogger } from '@sniptale/platform/observability/logger';
import { translate } from '../../../platform/i18n';
import { createMediaHubBackupExportOptions } from './options';
import type {
  MediaHubBackupExportOptions,
  MediaHubLocalBackupSummary,
  MediaHubBackupRootPreparation,
} from './contracts';
import { buildMediaHubBackupExportPlanFromLibraryV6 } from './inventory';
import { exportMediaHubBackupV6 } from './export';
import { isBackupSnapshotCleanupError } from './shared-object-export';
import {
  runWithPersistenceMutationTransition,
  type PersistenceMutationTransitionPermit,
} from '../../../composition/persistence/infrastructure/mutation-barrier';
import { inspectMediaHubBackupV6 } from './inspect';
import { createMediaHubRestoreSession } from './restore-session';
export {
  abortMediaHubBackupRestore,
  listResumableMediaHubRestores,
  readMediaHubRestoreSummary,
} from './restore-session';
import { restoreMediaHubBackupV6 } from './restore';
import { effectBundleRootPublisher } from './root-publication/effect-bundle';
import { mediaLibraryRootPublisher } from './root-publication/media';
import { scenarioProjectRootPublisher } from './root-publication/scenario-project';
import { videoProjectRootPublisher } from './root-publication/video-project';
import { listGallerySavedViews } from '../../../composition/persistence/gallery-saved-views';
import { runWithScenarioResourceRead } from '../../../composition/persistence/scenario/resource-sessions';
import { backfillScenarioLibraryAssets } from '../../../composition/persistence/scenario/library-publication';

const logger = createLogger({ namespace: 'MediaHubBackup' });

function productBackupPreparation(
  signal?: AbortSignal,
  readonlyOnly = false
): MediaHubBackupRootPreparation {
  return async (root) => {
    signal?.throwIfAborted();
    if (readonlyOnly) {
      const { needsNativeEditingPreparation } =
        await import('../../sync-transfer/native-residency');
      const missing = await needsNativeEditingPreparation(root, 'backup');
      signal?.throwIfAborted();
      if (missing) throw new Error('Native backup resources are unavailable.');
      return;
    }
    const { ensureNativeBackupRootAvailable } =
      await import('../../sync-transfer/editing-admission');
    await ensureNativeBackupRootAvailable(root, signal);
  };
}

export type MediaHubImportConflictStrategy = ArchiveRestoreStrategy;

export interface MediaHubBackupSummaryV6 {
  archiveFingerprint: string;
  assetCount: number;
  folderCount?: number;
  conflicts: string[];
  manifest: {
    [key: string]: unknown;
    exportedAt: string;
    format: string;
    version: number;
  };
  rootCount: number;
  thumbnailCount: number;
  totalBytes: number;
}

export interface MediaHubImportResultV6 {
  conflictsResolved: number;
  imported: number;
  operationId: string;
  skipped: number;
}

export async function inspectLocalMediaHubBackup(
  rawOptions: Partial<MediaHubBackupExportOptions> = {}
): Promise<MediaHubLocalBackupSummary> {
  // Match archive export: inventory committed roots without replaying unrelated journals.
  await backfillScenarioLibraryAssets({ validateBorrowedSources: false });
  const options = createMediaHubBackupExportOptions(rawOptions);
  const prepareRoot = productBackupPreparation(undefined, true);
  const plan = await runWithScenarioResourceRead(() =>
    buildMediaHubBackupExportPlanFromLibraryV6(options, {
      reader: readSpeedRamps,
      prepareRoot,
      allowPartialLibraryBackup: true,
    })
  );
  const summary = plan.roots.reduce(
    (total, root) => ({
      draftCount: total.draftCount + root.summary.draftCount,
      recordingCount: total.recordingCount + root.summary.recordingCount,
      sourceMetadataCount: total.sourceMetadataCount + root.summary.sourceMetadataCount,
      telemetryCount: total.telemetryCount + root.summary.telemetryCount,
      thumbnailCount: total.thumbnailCount + root.summary.thumbnailCount,
      webSnapshotCount: total.webSnapshotCount + root.summary.webSnapshotCount,
    }),
    {
      draftCount: 0,
      recordingCount: 0,
      sourceMetadataCount: 0,
      telemetryCount: 0,
      thumbnailCount: 0,
      webSnapshotCount: 0,
    }
  );
  const { rootsByProfile } = plan.manifest.totals;
  const savedViewCount = plan.manifest.galleryViews?.length ?? 0;
  return {
    approximateSizeBytes: plan.manifest.totals.bytes,
    assetCount: rootsByProfile.libraryItems,
    folderCount: plan.manifest.libraryFolders?.folders.length ?? 0,
    draftCount: summary.draftCount,
    dataClasses: {
      drafts: summary.draftCount > 0,
      mediaAssets: rootsByProfile.libraryItems > 0,
      recordings: summary.recordingCount > 0,
      savedViews: savedViewCount > 0,
      scenarioProjects: rootsByProfile.scenarioProjects > 0,
      sourceMetadata: options.includeSourceMetadata && summary.sourceMetadataCount > 0,
      telemetry: options.includeTelemetry && summary.telemetryCount > 0,
      thumbnails: summary.thumbnailCount > 0,
      videoProjects: rootsByProfile.videoProjects > 0,
      webSnapshots: options.includeWebSnapshots && summary.webSnapshotCount > 0,
    },
    recordingCount: summary.recordingCount,
    savedViewCount,
    scenarioProjectCount: rootsByProfile.scenarioProjects,
    ...(plan.omittedRootCount > 0 ? { omittedRootCount: plan.omittedRootCount } : {}),
    selectedCount:
      options.scope === 'selected'
        ? (options.selected?.mediaAssetIds.length ?? 0) +
          (options.selected?.scenarioProjectIds.length ?? 0) +
          (options.selected?.videoProjectIds.length ?? 0)
        : 0,
    sourceMetadataCount: summary.sourceMetadataCount,
    thumbnailCount: summary.thumbnailCount,
    videoProjectCount: rootsByProfile.videoProjects,
    webSnapshotCount: summary.webSnapshotCount,
  };
}

export async function exportMediaHubBackup(
  rawOptions: Partial<MediaHubBackupExportOptions> = {},
  runtime: {
    createSink?: () => Promise<Awaited<ReturnType<typeof createDirectFileSink>>>;
    expectedReview?: VideoWorkspaceSnapshot;
    requireSelected?: boolean;
    requirePreparedNative?: boolean;
    filename?: string;
    onProgress?: (progress: ArchiveTransferProgress) => void;
    onOmittedRoots?: (count: number) => void;
    signal?: AbortSignal;
  } = {}
): Promise<void> {
  const options = createMediaHubBackupExportOptions(rawOptions);
  const allowPartialLibraryBackup =
    runtime.onOmittedRoots !== undefined &&
    !runtime.requirePreparedNative &&
    !runtime.requireSelected;
  await backfillScenarioLibraryAssets({ validateBorrowedSources: !allowPartialLibraryBackup });
  await runWithScenarioResourceRead(async () => {
    const sink = runtime.createSink
      ? await runtime.createSink()
      : await createDirectFileSink({
          description: translate('gallery.backupExportModal.archiveDescription'),
          extension: '.zip',
          filename:
            runtime.filename ??
            (await createOutputFilename({
              category: 'archives',
              type: 'media-hub-backup',
              extension: 'zip',
            })),
          mimeType: 'application/zip',
        });
    try {
      const prepareRoot = productBackupPreparation(
        runtime.signal,
        Boolean(runtime.requirePreparedNative) || allowPartialLibraryBackup
      );
      const executeBackup = async (
        persistenceTransitionPermit?: PersistenceMutationTransitionPermit
      ): Promise<number> => {
        const plan = await buildMediaHubBackupExportPlanFromLibraryV6(options, {
          reader: readSpeedRamps,
          ...runtime,
          prepareRoot,
          allowPartialLibraryBackup,
        });
        let lateOmittedRootCount = 0;
        try {
          await exportMediaHubBackupV6({
            reviewReader: readSpeedRamps,
            plan,
            sink,
            ...(allowPartialLibraryBackup
              ? {
                  allowPartialLibraryBackup: true,
                  ...(persistenceTransitionPermit ? { persistenceTransitionPermit } : {}),
                  onOmittedRoots(count) {
                    lateOmittedRootCount = count;
                  },
                }
              : {}),
            ...(runtime.onProgress ? { onProgress: runtime.onProgress } : {}),
            ...(runtime.signal ? { signal: runtime.signal } : {}),
          });
        } catch (error) {
          if (allowPartialLibraryBackup && isBackupSnapshotCleanupError(error)) {
            logger.warn('backup-snapshot-cleanup-deferred', {
              failureCount: error.errors.length,
            });
            return plan.omittedRootCount + lateOmittedRootCount;
          }
          throw error;
        }
        return plan.omittedRootCount + lateOmittedRootCount;
      };
      const omittedRootCount = allowPartialLibraryBackup
        ? await runWithPersistenceMutationTransition(executeBackup)
        : await executeBackup();
      if (omittedRootCount > 0) runtime.onOmittedRoots?.(omittedRootCount);
    } catch (error) {
      if (!isBackupSnapshotCleanupError(error)) {
        await sink.abort(error).catch(() => undefined);
      }
      throw error;
    }
  });
}

type PortablePackageRuntime = Parameters<typeof exportMediaHubBackup>[1];

export function exportVideoProjectPackage(
  projectId: string,
  runtime: PortablePackageRuntime = {}
): Promise<void> {
  return exportMediaHubBackup(
    {
      includeSourceMetadata: true,
      includeDrafts: true,
      includeFolders: false,
      includeTelemetry: true,
      includeWebSnapshots: true,
      scope: 'selected',
      selected: { mediaAssetIds: [], scenarioProjectIds: [], videoProjectIds: [projectId] },
    },
    { ...runtime, requireSelected: true }
  );
}

export function exportScenarioProjectPackage(
  projectId: string,
  runtime: PortablePackageRuntime = {}
): Promise<void> {
  const { onOmittedRoots: _onOmittedRoots, ...strictRuntime } = runtime;
  return exportMediaHubBackup(
    {
      includeSourceMetadata: true,
      includeDrafts: true,
      includeFolders: false,
      includeTelemetry: true,
      includeWebSnapshots: true,
      scope: 'selected',
      selected: { mediaAssetIds: [], scenarioProjectIds: [projectId], videoProjectIds: [] },
    },
    strictRuntime
  );
}

export const importPortableMediaPackage = importMediaHubBackup;

function keyParts(key: string) {
  for (const prefix of [
    'media:library-item:',
    'media:effect-bundle:',
    'video-project:',
    'scenario-project:',
  ]) {
    if (key.startsWith(prefix)) return { id: key.slice(prefix.length), prefix };
  }
  throw new Error('Inspected media backup root identity is invalid.');
}

export async function inspectMediaHubBackup(file: Blob): Promise<MediaHubBackupSummaryV6> {
  const inspection = await inspectMediaHubBackupV6(file, readSpeedRamps);
  const db = await initDB();
  const conflicts: string[] = [];
  for (const key of inspection.rootKeys) {
    const { id: portableId, prefix } = keyParts(key);
    const visual = prefix === 'media:effect-bundle:';
    const visualKind = portableId.startsWith('animation:')
      ? 'animation'
      : portableId.startsWith('transition:')
        ? 'transition'
        : null;
    if (visual && !visualKind)
      throw new Error('Inspected visual catalogue root identity is invalid.');
    const id = visual
      ? portableId.slice(visualKind === 'animation' ? 'animation:'.length : 'transition:'.length)
      : portableId;
    const projectKind =
      prefix === 'media:library-item:' ? inspection.linkedProjectKinds?.get(id) : undefined;
    if (projectKind) {
      const records = await Promise.all([
        db.get(MEDIA_LIBRARY_STORE, id),
        db.get(IMAGE_WORKSPACES_STORE, id),
        db.get(VIDEO_WORKSPACES_STORE, id),
      ]);
      if (records.some((record) => record !== undefined)) conflicts.push(key);
      continue;
    }
    const store =
      prefix === 'media:library-item:'
        ? MEDIA_LIBRARY_STORE
        : prefix === 'media:effect-bundle:'
          ? visualKind === 'animation'
            ? VIDEO_ANIMATION_PACKAGES_STORE
            : VIDEO_GL_TRANSITION_PRESETS_STORE
          : prefix === 'video-project:'
            ? VIDEO_PROJECTS_STORE
            : SCENARIO_PROJECTS_STORE;
    if (await db.get(store, id)) conflicts.push(key);
  }
  if (inspection.manifest.galleryViews?.length) {
    const currentViews = await listGallerySavedViews();
    for (const importedView of inspection.manifest.galleryViews) {
      const importedName = importedView.name.toLocaleLowerCase('en-US');
      if (
        currentViews.some(
          (view) =>
            view.id === importedView.id ||
            (view.folderFilter === importedView.folderFilter &&
              view.name.toLocaleLowerCase('en-US') === importedName)
        )
      ) {
        conflicts.push(`gallery-view:${importedView.id}`);
      }
    }
  }
  return {
    archiveFingerprint: inspection.fingerprint,
    assetCount: inspection.manifest.totals.rootsByProfile.libraryItems,
    folderCount: inspection.manifest.libraryFolders?.folders.length ?? 0,
    conflicts,
    manifest: {
      exportedAt: inspection.manifest.exportedAt,
      format: inspection.manifest.format,
      version: inspection.manifest.version,
    },
    rootCount: inspection.manifest.totals.roots,
    thumbnailCount: inspection.thumbnailCount,
    totalBytes: inspection.manifest.totals.bytes,
  };
}

export async function importMediaHubBackup(
  file: Blob,
  strategy: MediaHubImportConflictStrategy,
  runtime: {
    onSessionCreated?: (operationId: string) => void;
    onProgress?: (progress: ArchiveTransferProgress) => void;
    signal?: AbortSignal;
  } = {}
): Promise<MediaHubImportResultV6> {
  const { session } = await createMediaHubRestoreSession({
    file,
    strategy,
    reviewReader: readSpeedRamps,
  });
  runtime.onSessionCreated?.(session.operationId);
  const completed = await restoreMediaHubBackupV6({
    reviewReader: readSpeedRamps,
    file,
    operationId: session.operationId,
    publishers: [
      mediaLibraryRootPublisher,
      effectBundleRootPublisher,
      videoProjectRootPublisher,
      scenarioProjectRootPublisher,
    ],
    ...(runtime.signal ? { signal: runtime.signal } : {}),
    ...(runtime.onProgress ? { onProgress: runtime.onProgress } : {}),
  });
  return {
    conflictsResolved: completed.conflictedRoots.length,
    imported: completed.committedRoots.length - completed.skippedRoots.length,
    operationId: completed.operationId,
    skipped: completed.skippedRoots.length,
  };
}

export async function resumeMediaHubBackupImport(args: {
  file: Blob;
  operationId: string;
  onProgress?: (progress: ArchiveTransferProgress) => void;
  signal?: AbortSignal;
}): Promise<MediaHubImportResultV6> {
  const completed = await restoreMediaHubBackupV6({
    reviewReader: readSpeedRamps,
    file: args.file,
    operationId: args.operationId,
    publishers: [
      mediaLibraryRootPublisher,
      effectBundleRootPublisher,
      videoProjectRootPublisher,
      scenarioProjectRootPublisher,
    ],
    ...(args.signal ? { signal: args.signal } : {}),
    ...(args.onProgress ? { onProgress: args.onProgress } : {}),
  });
  return {
    conflictsResolved: completed.conflictedRoots.length,
    imported: completed.committedRoots.length - completed.skippedRoots.length,
    operationId: completed.operationId,
    skipped: completed.skippedRoots.length,
  };
}
