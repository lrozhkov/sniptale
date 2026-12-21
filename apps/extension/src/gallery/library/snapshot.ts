import { readPersistedSyncCatalogCards } from '../../workflows/sync-transfer/catalog-view';
import { createRemoteRootGalleryItem } from './items';
import { listVideoWorkspaceSummaries } from '../../composition/persistence/review-workspaces/summaries';
import { listImageWorkspaceProjectSummaries } from '../../composition/persistence/image-workspaces/read';
import { runStorageStartupPhase } from '../../composition/persistence/infrastructure/startup-diagnostics';
import { readMediaLibraryCatalog } from '../../composition/persistence/media-library/index.library.ts';
import { listVideoProjects } from '../../composition/persistence/projects/index';
import { listScenarioExportRecordsByProject } from '../../composition/persistence/scenario/store/project-records/exports';
import { listCommittedScenarioCatalogue } from '../../composition/persistence/scenario/projects';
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
import type { LocalStoragePolicy } from '../../contracts/settings';

type GalleryLibrarySnapshotOptions = { includeRemote?: boolean; signal?: AbortSignal };
let snapshotTail = Promise.resolve();

export function applyGalleryDraftExpiry<T extends GalleryItem>(
  item: T,
  policy: LocalStoragePolicy
): T {
  if (item.lifecycle?.storageClass !== 'temporary' || item.lifecycle.trashedAt !== undefined)
    return item;
  const retention = getDraftRetentionMs(
    policy,
    (isGalleryMediaItem(item) && item.source.kind === 'recording') ||
      (isGalleryVideoProjectItem(item) && item.project.retentionKind === 'video')
      ? 'video'
      : 'ordinary'
  );
  const expiresAt = retention === null ? null : item.lifecycle.updatedAt + retention;
  return item.expiresAt === expiresAt ? item : { ...item, expiresAt };
}

function readCatalogBranches<T extends readonly unknown[]>(reads: T) {
  return Promise.all(reads).catch(async (error: unknown) => {
    await Promise.allSettled(reads);
    throw error;
  });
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
    const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as
      | {
          read(query: {
            kind: 'library';
          }): Promise<{ estimate: StorageEstimateInfo | null; nextItems: GalleryItem[] }>;
        }
      | undefined;
    if (connection)
      return connection.read({ kind: 'library' }).then(({ estimate, nextItems }) => {
        options.signal?.throwIfAborted();
        return { estimate: Promise.resolve(estimate), nextItems, remoteUnavailable: false };
      });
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
    runStorageStartupPhase('gallery-scenario-list', listCommittedScenarioCatalogue),
    runStorageStartupPhase('gallery-video-project-list', listVideoProjects),
    runStorageStartupPhase('gallery-presentations', listAggregatePresentations),
    runStorageStartupPhase('gallery-image-project-list', () =>
      listImageWorkspaceProjectSummaries(options.signal ? { signal: options.signal } : undefined)
    ),
    runStorageStartupPhase('gallery-quick-edit-project-list', listVideoWorkspaceSummaries),
    options.includeRemote === false
      ? { items: [], unavailable: false }
      : loadRemoteGalleryItems().catch(() => ({ items: [], unavailable: true })),
  ] as const);
  const scenarioExportsByProject = await runStorageStartupPhase('gallery-scenario-exports', () =>
    listScenarioExportRecordsByProject(scenarioProjects.map((project) => project.id))
  );

  const localItems = createGalleryItems({
    mediaItems,
    imageProjects,
    quickEditProjects,
    presentations,
    scenarioExportsByProjectId: scenarioExportsByProject,
    scenarioProjects,
    thumbnailIds,
    videoProjects,
  }).map((item) => applyGalleryDraftExpiry(item, policy));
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
