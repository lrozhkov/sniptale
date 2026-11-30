import { parseLibraryLifecycle } from '../../../../composition/persistence/library-lifecycle/parser';
import {
  parseAssetRef,
  parseAssetOwner,
  type AssetRef,
} from '../../../../composition/persistence/assets';
import type { MediaHubBackupRootPreparation } from '../contracts';
import {
  inventoryProjectThumbnail,
  projectInventoryDescriptor,
  projectInventoryLoader,
} from './helpers';
import { projectRecordingMetadataPrivacy } from '../privacy';
import {
  readVideoReviewForBackup,
  type VideoReviewBackupDatabase,
} from '../../../../composition/persistence/review-workspaces/backup-restore';
import {
  collectReviewAssetReferences,
  encodePortableReviewAssetRefs,
} from '../../../../composition/persistence/review-workspaces/asset-refs';
import type {
  ArchivePathAllocator,
  ArchiveObjectRef,
} from '../../../../composition/archive-transfer';
import { parseMediaThumbnailEntry } from '../../../../composition/persistence/media-library/read-guards';
import {
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  MEDIA_LIBRARY_STORE,
  THUMBNAILS_STORE,
  VIDEO_PROJECTS_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import {
  parseProjectAssetEntry,
  parseProjectExportEntry,
  parseVideoProjectEntryResult,
} from '../../../../composition/persistence/projects/read-guards';
import { parseMediaLibraryEntry } from '../../../../composition/persistence/media-library/read-guards';
import { createProjectAssetMediaId } from '../../../../features/media-hub/media-id';
import {
  UnsupportedEngine1VideoProjectError,
  type VideoProjectEntry,
  type ProjectAssetEntry,
} from '../../../../composition/persistence/projects/contracts';
import { verifyVideoProjectEffectSnapshotIntegrity } from '../../../../features/video/project/effect-instance';
import { encodePortableThumbnail } from '../root-codecs/media';
import {
  encodePortableVideoProjectAssetRefs,
  encodePortableVideoProjectAsset,
  encodePortableVideoProjectExport,
  type PortableVideoProjectMetadata,
} from '../root-codecs/projects';
import type { MediaHubBackupExportOptions } from '../contracts';
import type { MediaHubBackupRootInventoryItem } from '../export';
import {
  createObjectCollector,
  createReadableAssetFilename,
  type DeferredInventoryAssets,
  type InventoryDatabase,
} from './helpers';
import { METADATA_ROOT, withDraftRoot } from '../layout';
import { buildPortableAggregatePresentation } from './presentation';
import { isRecord } from '../../../../composition/persistence/infrastructure/indexed-db/read-primitives';
import { collectProjectEntryOwnedAssetIds } from '../../../../composition/persistence/projects/asset-references';
import { hydratePersistedVideoProjectHistory } from '../../../../composition/persistence/projects/history-codec';
import {
  VIDEO_PROJECT_HISTORY_OWNER_KIND,
  videoProjectHistoryAssetBindings,
} from '../../../../composition/persistence/projects/history-contracts';
import { encodePortableVideoProjectHistory } from '../root-codecs/video-project-history';

interface VideoInventoryDatabase extends InventoryDatabase, VideoReviewBackupDatabase {}

/** Sync can retain admitted exports while ordinary archive inventory still reads every body. */
interface DeferredProjectExportInventory {
  refs: ReadonlyMap<string, AssetRef>;
  onObject(assetId: string, object: ArchiveObjectRef): void;
}

/** Select project roots before archive reads or explicit Library preparation. */
export function isVideoProjectBackupSelected(
  id: string,
  lifecycle: { storageClass: string } | undefined,
  options: MediaHubBackupExportOptions
) {
  if (lifecycle?.storageClass === 'temporary' && !options.includeDrafts) return false;
  return options.scope === 'all' || Boolean(options.selected?.videoProjectIds.includes(id));
}

function readSelectedVideoProjects(
  rows: unknown[],
  options: MediaHubBackupExportOptions,
  onOmittedRoot?: () => void
): VideoProjectEntry[] {
  return rows
    .flatMap((raw) => {
      if (options.scope === 'selected') {
        const selectedIds = options.selected?.videoProjectIds ?? [];
        if (selectedIds.length === 0) return [];
        if (isRecord(raw) && typeof raw['id'] === 'string' && !selectedIds.includes(raw['id'])) {
          return [];
        }
      }
      const result = parseVideoProjectEntryResult(raw);
      if (onOmittedRoot && (result.status === 'unsupported' || result.status === 'invalid')) {
        const lifecycle = isRecord(raw)
          ? parseLibraryLifecycle(raw['lifecycle'], { storageClass: 'library', updatedAt: 0 })
          : null;
        if (lifecycle?.storageClass !== 'temporary' || options.includeDrafts) onOmittedRoot();
        return [];
      }
      if (result.status === 'unsupported') {
        throw new UnsupportedEngine1VideoProjectError(result.metadata);
      }
      if (result.status === 'invalid') {
        throw new Error('Stored video project is invalid and cannot be exported.');
      }
      return result.status === 'ready' &&
        isVideoProjectBackupSelected(result.entry.id, result.entry.lifecycle, options)
        ? [result.entry]
        : [];
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

function portableProjectAssetInventory(args: {
  asset: ProjectAssetEntry;
  portable: ReturnType<typeof encodePortableVideoProjectAsset>;
  media: ReturnType<typeof parseMediaLibraryEntry>;
  videoReview: Awaited<ReturnType<typeof readVideoReviewForBackup>> | undefined;
  objectId: string;
  filename: string;
}) {
  const { asset, portable, media, videoReview, objectId, filename } = args;
  return {
    entry: portable,
    ...(media
      ? { libraryMediaId: createProjectAssetMediaId(asset.id) }
      : { publishToLibrary: false }),
    ...(videoReview && !media ? { videoReview: encodePortableReviewAssetRefs(videoReview) } : {}),
    filename,
    objectId,
  };
}

function addProjectAssetObject(
  db: VideoInventoryDatabase,
  entry: VideoProjectEntry,
  collector: ReturnType<typeof createObjectCollector>,
  asset: ProjectAssetEntry,
  filename: string
): Promise<string> {
  return collector.addAsset(
    db,
    asset.assetId,
    filename,
    asset.mimeType,
    withDraftRoot(entry.lifecycle?.storageClass === 'temporary', [
      'Recordings',
      'Projects',
      entry.project.name,
      'Assets',
    ])
  );
}

async function buildProjectAssets(
  db: VideoInventoryDatabase,
  entry: VideoProjectEntry,
  collector: ReturnType<typeof createObjectCollector>,
  referencedIds: Set<string>
) {
  const output = [];
  const ids = collectProjectEntryOwnedAssetIds(entry);
  for (const [index, id] of ids.entries()) {
    const asset = parseProjectAssetEntry(await db.get(PROJECT_ASSETS_STORE, id));
    if (!asset) throw new Error(`Video project asset is invalid: ${id}.`);
    const media = parseMediaLibraryEntry(
      await db.get(MEDIA_LIBRARY_STORE, createProjectAssetMediaId(asset.id))
    );
    const filename = media?.filename ?? createReadableAssetFilename(index, asset.mimeType);
    const objectId = await addProjectAssetObject(db, entry, collector, asset, filename);
    const portable = encodePortableVideoProjectAsset(asset);
    const videoReview = asset.mimeType.startsWith('video/')
      ? await readVideoReviewForBackup({
          db,
          aggregateId: createProjectAssetMediaId(asset.id),
          sourceAssetId: asset.assetId,
        })
      : undefined;
    if (videoReview && !media) {
      for (const id of collectReviewAssetReferences(videoReview.workspace)) referencedIds.add(id);
    }
    output.push(
      portableProjectAssetInventory({
        asset,
        portable,
        media,
        videoReview,
        objectId,
        filename,
      })
    );
  }
  return output;
}

async function buildProjectExports({
  db,
  entry,
  collector,
  referencedIds,
  options,
  deferredExports,
}: {
  db: VideoInventoryDatabase;
  entry: VideoProjectEntry;
  collector: ReturnType<typeof createObjectCollector>;
  referencedIds: Set<string>;
  options: MediaHubBackupExportOptions;
  deferredExports?: DeferredProjectExportInventory;
}) {
  const output = [];
  const exports = (await db.getAllFromIndex(PROJECT_EXPORTS_STORE, 'projectId', entry.id))
    .map(parseProjectExportEntry)
    .filter((value): value is NonNullable<typeof value> => value !== null)
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const exportEntry of exports) {
    const media = parseMediaLibraryEntry(
      await db.get(MEDIA_LIBRARY_STORE, `export:${exportEntry.id}`)
    );
    const deferred = deferredExports?.refs.get(exportEntry.assetId);
    const directory = withDraftRoot(entry.lifecycle?.storageClass === 'temporary', [
      'Exports',
      entry.project.name,
    ]);
    let objectId: string;
    if (deferred) {
      const native = parseAssetRef(await db.get('asset_refs', exportEntry.assetId));
      if (
        !native ||
        JSON.stringify(native) !== JSON.stringify(deferred) ||
        native.size !== exportEntry.size ||
        (exportEntry.mimeType !== undefined && native.mimeType !== exportEntry.mimeType)
      )
        throw new Error('Deferred export descriptor differs from its native reference.');
      const object = collector.addObjectDescriptor(
        native.size,
        exportEntry.filename,
        exportEntry.mimeType ?? native.mimeType,
        directory
      );
      deferredExports!.onObject(exportEntry.assetId, object);
      objectId = object.objectId;
    } else {
      objectId = await collector.addAsset(
        db,
        exportEntry.assetId,
        exportEntry.filename,
        exportEntry.mimeType,
        directory
      );
    }
    const { recordingMetadata, ...portable } = encodePortableVideoProjectExport(exportEntry);
    const thumbnail = parseMediaThumbnailEntry(
      await db.get(THUMBNAILS_STORE, `export:${exportEntry.id}`)
    );
    const videoReview = (exportEntry.mimeType ?? 'video/webm').startsWith('video/')
      ? await readVideoReviewForBackup({
          db,
          aggregateId: `export:${exportEntry.id}`,
          sourceAssetId: exportEntry.assetId,
        })
      : undefined;
    if (videoReview && !media) {
      for (const id of collectReviewAssetReferences(videoReview.workspace)) referencedIds.add(id);
    }
    output.push({
      entry: { ...portable, ...projectRecordingMetadataPrivacy(recordingMetadata, options) },
      ...(media ? { libraryMediaId: `export:${exportEntry.id}` } : {}),
      ...(videoReview && !media
        ? { videoReview: videoReview && encodePortableReviewAssetRefs(videoReview) }
        : {}),
      objectId,
      ...(thumbnail
        ? {
            thumbnail: encodePortableThumbnail(
              thumbnail,
              collector.addObject(
                thumbnail.blob,
                `${exportEntry.id}-thumbnail`,
                thumbnail.blob.type || 'image/png'
              )
            ),
          }
        : {}),
    });
  }
  return output;
}

function buildPortableEffectSnapshots(
  entry: VideoProjectEntry,
  collector: ReturnType<typeof createObjectCollector>
) {
  return entry.project.effectSnapshots?.map((snapshot) => {
    const { assets, ...snapshotMetadata } = snapshot;
    return {
      ...snapshotMetadata,
      assets: assets.map(({ blob, ...asset }) => ({
        ...asset,
        objectId: collector.addObject(blob, `${snapshot.id}-${asset.id}`, asset.mimeType),
      })),
    };
  });
}

/** Collect each review-owned resource once, including its private review dependencies. */
async function buildReviewReferencedAssets(
  db: VideoInventoryDatabase,
  entry: VideoProjectEntry,
  collector: ReturnType<typeof createObjectCollector>,
  collectedIds: ReadonlySet<string>,
  referencedIds: Set<string>
) {
  const output = [];
  const collected = new Set(collectedIds);
  let fallbackIndex = 0;
  const prefix = 'project-asset:';
  for (const reference of referencedIds) {
    if (!reference.startsWith(prefix)) continue;
    const id = reference.slice(prefix.length);
    if (collected.has(id)) continue;
    collected.add(id);
    const raw = await db.get(PROJECT_ASSETS_STORE, id);
    const asset = raw === undefined ? null : parseProjectAssetEntry(raw);
    if (!asset) throw new Error(`Review-referenced project asset is missing: ${reference}.`);
    const media = parseMediaLibraryEntry(
      await db.get(MEDIA_LIBRARY_STORE, createProjectAssetMediaId(asset.id))
    );
    const filename =
      media?.filename ?? createReadableAssetFilename(fallbackIndex++, asset.mimeType);
    const objectId = await addProjectAssetObject(db, entry, collector, asset, filename);
    const portable = encodePortableVideoProjectAsset(asset);
    const videoReview =
      !media && asset.mimeType.startsWith('video/')
        ? await readVideoReviewForBackup({
            db,
            aggregateId: createProjectAssetMediaId(asset.id),
            sourceAssetId: asset.assetId,
          })
        : undefined;
    if (videoReview) {
      for (const reference of collectReviewAssetReferences(videoReview.workspace))
        referencedIds.add(reference);
    }
    output.push(
      portableProjectAssetInventory({
        asset,
        portable,
        media,
        videoReview,
        objectId,
        filename,
      })
    );
  }
  return output;
}

async function buildVideoProjectRoot(args: {
  db: VideoInventoryDatabase;
  entry: VideoProjectEntry;
  index: number;
  paths: ArchivePathAllocator;
  prepareRoot?: MediaHubBackupRootPreparation;
  deferredAssets?: DeferredInventoryAssets;
  deferredExports?: DeferredProjectExportInventory;
  options: MediaHubBackupExportOptions;
}): Promise<MediaHubBackupRootInventoryItem> {
  await args.prepareRoot?.({ rootKind: 'video-project', rootId: args.entry.id });
  await verifyVideoProjectEffectSnapshotIntegrity(args.entry.project);
  const collector = createObjectCollector(
    `video-${String(args.index + 1).padStart(6, '0')}`,
    args.paths,
    args.deferredAssets
  );
  const referencedIds = new Set<string>();
  const historyObjects = new Map<string, string>();
  if (args.entry.history) {
    const bindings = videoProjectHistoryAssetBindings(args.entry.history);
    for (const binding of bindings) {
      const owner = parseAssetOwner(
        await args.db.get('asset_owners', [
          VIDEO_PROJECT_HISTORY_OWNER_KIND,
          args.entry.id,
          binding.role,
        ])
      );
      if (
        !owner ||
        owner.assetId !== binding.assetId ||
        owner.ownerId !== args.entry.id ||
        owner.ownerKind !== VIDEO_PROJECT_HISTORY_OWNER_KIND ||
        owner.role !== binding.role
      )
        throw new Error('Stored video history ownership is unavailable.');
    }
    await hydratePersistedVideoProjectHistory({
      current: args.entry.project,
      history: args.entry.history,
      refs: await Promise.all(bindings.map(({ assetId }) => args.db.get('asset_refs', assetId))),
    });
    for (const [index, { assetId }] of bindings.entries())
      historyObjects.set(
        assetId,
        await collector.addAsset(args.db, assetId, `history-${index + 1}.json`, 'application/json')
      );
  }
  const sourceAssets = await buildProjectAssets(args.db, args.entry, collector, referencedIds);
  const projectExports = await buildProjectExports({
    db: args.db,
    entry: args.entry,
    collector,
    referencedIds,
    options: args.options,
    ...(args.deferredExports ? { deferredExports: args.deferredExports } : {}),
  });
  const projectAssets = [
    ...sourceAssets,
    ...(await buildReviewReferencedAssets(
      args.db,
      args.entry,
      collector,
      new Set(collectProjectEntryOwnedAssetIds(args.entry)),
      referencedIds
    )),
  ];
  const { effectSnapshots: _effectSnapshots, ...project } = args.entry.project;
  const portableSnapshots = buildPortableEffectSnapshots(args.entry, collector);
  const projectThumbnail = await inventoryProjectThumbnail(
    args.db,
    `video-project:${args.entry.id}`,
    args.entry.id,
    collector
  );
  const presentation = await buildPortableAggregatePresentation({
    addObject: collector.addObject,
    aggregateId: args.entry.id,
    aggregateKind: 'video-project',
    db: args.db,
  });
  const { history: _history, historyPublicationId: _publication, ...portableEntry } = args.entry;
  const metadata: PortableVideoProjectMetadata = {
    entry: {
      ...portableEntry,
      project: {
        ...(encodePortableVideoProjectAssetRefs(project) as typeof project),
        ...(portableSnapshots ? { effectSnapshots: portableSnapshots } : {}),
      },
    },
    projectAssets,
    projectExports,
    ...(args.entry.history
      ? { history: encodePortableVideoProjectHistory(args.entry.history, historyObjects) }
      : {}),
    ...(projectThumbnail ? { thumbnail: projectThumbnail } : {}),
    ...(presentation ? { presentation } : {}),
  };
  return {
    descriptor: projectInventoryDescriptor(
      'video-project',
      args.entry.id,
      `${METADATA_ROOT}/video-projects/${encodeURIComponent(args.entry.id)}.json`,
      collector.references
    ),
    load: projectInventoryLoader(metadata, collector.objects),
    summary: {
      draftCount: args.entry.lifecycle?.storageClass === 'temporary' ? 1 : 0,
      recordingCount: projectExports.length,
      sourceMetadataCount: 0,
      telemetryCount: projectExports.filter((item) => item.entry.recordingMetadata).length,
      thumbnailCount:
        projectExports.filter((item) => item.thumbnail).length +
        (projectThumbnail ? 1 : 0) +
        (presentation ? 1 + (presentation.previewObjectId ? 1 : 0) : 0),
      webSnapshotCount: 0,
    },
  };
}

export async function buildVideoProjectRootInventory(args: {
  db: VideoInventoryDatabase;
  options: MediaHubBackupExportOptions;
  paths: ArchivePathAllocator;
  prepareRoot?: MediaHubBackupRootPreparation;
  deferredAssets?: DeferredInventoryAssets;
  deferredExports?: DeferredProjectExportInventory;
  onOmittedRoot?: () => void;
  onAdmittedProject?: (entry: VideoProjectEntry) => void;
}): Promise<MediaHubBackupRootInventoryItem[]> {
  const entries = readSelectedVideoProjects(
    await args.db.getAll(VIDEO_PROJECTS_STORE),
    args.options,
    args.onOmittedRoot
  );
  const roots: MediaHubBackupRootInventoryItem[] = [];
  for (const [index, entry] of entries.entries()) {
    try {
      roots.push(await buildVideoProjectRoot({ ...args, entry, index }));
    } catch (error) {
      if (!args.onOmittedRoot || (error instanceof Error && error.name === 'AbortError'))
        throw error;
      args.onOmittedRoot();
      continue;
    }
    args.onAdmittedProject?.(entry);
  }
  return roots;
}
