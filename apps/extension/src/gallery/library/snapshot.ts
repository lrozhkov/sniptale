import { readPersistedSyncCatalogCards } from '../../workflows/sync-transfer/catalog-view';
import { createRemoteRootGalleryItem } from './items';
import { listVideoWorkspaceSummaries } from '../../composition/persistence/review-workspaces/summaries';
import { listImageWorkspaceProjectSummaries } from '../../composition/persistence/image-workspaces/read';
import { runStorageStartupPhase } from '../../composition/persistence/infrastructure/startup-diagnostics';
import { readMediaLibraryCatalog } from '../../composition/persistence/media-library/index.library.ts';
import { listVideoProjects } from '../../composition/persistence/projects/index';
import { listScenarioExportRecords } from '../../composition/persistence/scenario/store/project-records/exports';
import { listScenarioProjectSummaries } from '../../composition/persistence/scenario/store/project-records/index';
import {
  getStorageEstimateInfo,
  type StorageEstimateInfo,
} from '../../features/media-hub/storage-capacity';
import { createGalleryItems, type GalleryItem } from './items';
import { isGalleryMediaItem } from './items';
import { isGalleryVideoProjectItem } from './items';
import { loadSettings } from '../../composition/persistence/settings';
import {
  DEFAULT_LOCAL_STORAGE_POLICY,
  getDraftRetentionMs,
} from '../../composition/persistence/library-lifecycle';
import { listAggregatePresentations } from '../../composition/persistence/aggregate-presentations';

type GalleryLibrarySnapshotOptions = { includeRemote?: boolean; signal?: AbortSignal };
let snapshotTail = Promise.resolve();

function readCatalogBranches<T extends readonly unknown[]>(reads: T) {
  return Promise.all(reads).catch(async (error: unknown) => {
    await Promise.allSettled(reads);
    throw error;
  });
}

async function loadScenarioExports(projectId: string) {
  return [projectId, await listScenarioExportRecords(projectId)] as const;
}

async function loadScenarioExportsByProject(projectIds: string[]) {
  return readCatalogBranches(projectIds.map((projectId) => loadScenarioExports(projectId)));
}

async function loadRemoteGalleryItems() {
  const cards = await readPersistedSyncCatalogCards();
  return {
    items: cards.filter((card) => !card.deleted).map(createRemoteRootGalleryItem),
    unavailable: false,
  };
}

export function loadGalleryLibrarySnapshot(options: GalleryLibrarySnapshotOptions = {}) {
  // Both the mounted Gallery and direct local-only callers use this read queue.
  const snapshot = snapshotTail.then(() => {
    options.signal?.throwIfAborted();
    return readGalleryLibrarySnapshot(options);
  });
  snapshotTail = snapshot.then(
    () => undefined,
    () => undefined
  );
  return snapshot;
}

async function readGalleryLibrarySnapshot(options: GalleryLibrarySnapshotOptions): Promise<{
  estimate: Promise<StorageEstimateInfo | null>;
  nextItems: GalleryItem[];
  remoteUnavailable?: boolean;
}> {
  const settings = await loadSettings().catch(() => null);
  const policy = settings?.localStoragePolicy ?? DEFAULT_LOCAL_STORAGE_POLICY;
  const [
    { mediaItems, thumbnailIds },
    scenarioProjects,
    videoProjects,
    presentations,
    imageProjects,
    quickEditProjects,
    remote,
  ] = await readCatalogBranches([
    runStorageStartupPhase('gallery-media-list', () =>
      readMediaLibraryCatalog({ includeProjectRetained: true })
    ),
    runStorageStartupPhase('gallery-scenario-list', listScenarioProjectSummaries),
    runStorageStartupPhase('gallery-video-project-list', listVideoProjects),
    runStorageStartupPhase('gallery-presentations', listAggregatePresentations),
    runStorageStartupPhase('gallery-image-project-list', listImageWorkspaceProjectSummaries),
    runStorageStartupPhase('gallery-quick-edit-project-list', listVideoWorkspaceSummaries),
    options.includeRemote === false
      ? { items: [], unavailable: false }
      : loadRemoteGalleryItems().catch(() => ({ items: [], unavailable: true })),
  ] as const);
  const scenarioExportsByProject = await runStorageStartupPhase('gallery-scenario-exports', () =>
    loadScenarioExportsByProject(scenarioProjects.map((project) => project.id))
  );

  const localItems = createGalleryItems({
    mediaItems,
    imageProjects,
    quickEditProjects,
    presentations,
    scenarioExportsByProjectId: new Map(scenarioExportsByProject),
    scenarioProjects,
    thumbnailIds,
    videoProjects,
  }).map((item) => {
    if (item.lifecycle?.storageClass !== 'temporary' || item.lifecycle.trashedAt !== undefined)
      return item;
    const retention = getDraftRetentionMs(
      policy,
      (isGalleryMediaItem(item) && item.source.kind === 'recording') ||
        (isGalleryVideoProjectItem(item) && item.project.retentionKind === 'video')
        ? 'video'
        : 'ordinary'
    );
    return {
      ...item,
      expiresAt: retention === null ? null : item.lifecycle.updatedAt + retention,
    };
  });
  const localRoots = new Set(
    localItems.flatMap((item) => {
      const kind =
        item.type === 'video-project'
          ? 'video-project'
          : item.type === 'quick-edit-project'
            ? 'video-review'
            : item.type === 'image-project'
              ? 'image-project'
              : isGalleryMediaItem(item)
                ? 'media'
                : null;
      return kind ? [JSON.stringify([kind, item.entityId ?? item.id])] : [];
    })
  );
  const remoteItems = remote.items.filter(
    (item) =>
      !item.remote.materialized ||
      !localRoots.has(
        JSON.stringify([item.remote.selection.rootKind, item.remote.selection.rootId])
      )
  );
  return {
    ...(remote.unavailable ? { remoteUnavailable: true } : {}),
    estimate: runStorageStartupPhase('gallery-storage-estimate', getStorageEstimateInfo).catch(
      () => null
    ),
    nextItems: [...localItems, ...remoteItems],
  };
}
