import { captureMediaInTransaction } from '../sync-capture/capture';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  STORE_NAME,
  RECORDING_TELEMETRY_STORE,
  ASSET_OWNERS_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  IMAGE_WORKSPACES_STORE,
  SYNC_CAPTURE_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  WEB_SNAPSHOTS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import {
  abortIndexedDbMutation,
  readUntilIndexedDbTransactionEnds,
} from '../infrastructure/indexed-db/transaction';
import {
  initDB,
  ASSET_REFS_STORE,
  MEDIA_LIBRARY_STORE,
  THUMBNAILS_STORE,
  TRASHED_AT_INDEX,
} from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import {
  COLLECTABLE_PROJECT_ORIGINAL,
  ROW_REFERENCE_INDEX,
} from '../infrastructure/indexed-db/row-index-contract';
import { getProjectAsset, getProjectExport } from '../projects/index';
import { readAssetFile, parseAssetRef } from '../assets';
import { getRecording } from '../recordings/index';
import { deleteVideoPreviewCacheMediaRecords } from '../video-preview-cache';
import { getWebSnapshotPackageFile } from '../web-snapshots';
import type {
  MediaLibraryEntry,
  MediaLibraryItem,
  MediaThumbnailEntry,
  MediaTrashAdmission,
} from './contracts';
import { getTrashIndexRange, parseDbEntries } from '../infrastructure/indexed-db/read-primitives';
import {
  isCollectableProjectOriginal,
  parseMediaLibraryEntry,
  parseMediaThumbnailEntry,
} from './read-guards';
import { sanitizeProvenanceUrl } from '@sniptale/platform/security/provenance-url';
import {
  listMediaAssetProjectUsage,
  MEDIA_PROJECT_USAGE_STORES,
  readMediaProjectUsageInTransaction,
} from './usage';
import type { MediaAssetProjectUsage } from './usage';
import { deleteMediaAssetWithProjectCascade } from './delete-cascade';
import { mediaHasPendingPublication } from './delete-cascade.sources';
import {
  MediaAssetDeletionBlockedError,
  StaleMediaAssetDeletePreviewError,
} from './deletion-errors';
import { readAssetReadyPublicationClaims } from '../assets/opfs-store';
import {
  runWithDurableAssetLifecycleLock,
  runWithPersistenceMutationTransition,
} from '../infrastructure/mutation-barrier';

export { syncLegacyMediaLibrary } from './index.legacy-sync.ts';

const MEDIA_CAPTURE_STORES = [
  MEDIA_LIBRARY_STORE,
  STORE_NAME,
  RECORDING_TELEMETRY_STORE,
  ASSET_OWNERS_STORE,
  IMAGE_WORKSPACES_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  ASSET_REFS_STORE,
  SYNC_CAPTURE_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  WEB_SNAPSHOTS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  THUMBNAILS_STORE,
] as const;

type MediaLibraryDeleteFailureStage = 'linked-source-cleanup' | 'media-library-transaction';

export class MediaLibraryDeleteError extends Error {
  constructor(
    public readonly assetId: string,
    public readonly stage: MediaLibraryDeleteFailureStage,
    cause: unknown,
    public readonly logicalDeleteCommitted = false
  ) {
    super(`Failed to delete media library asset during ${stage}.`, { cause });
    this.name = 'MediaLibraryDeleteError';
  }
}

export async function listMediaLibrary(
  options: { includeProjectRetained?: boolean } = {}
): Promise<MediaLibraryItem[]> {
  return (await readMediaLibraryCatalog(options)).mediaItems;
}

/** Read only trashed media entries via the sparse lifecycle.trashedAt index without scanning all thumbnails. */
export async function listTrashedMediaLibrary(
  options: {
    includeProjectRetained?: boolean;
    includeThumbnailPresence?: boolean;
    maxTrashedAt?: number;
    signal?: AbortSignal;
  } = {}
): Promise<MediaLibraryItem[]> {
  options.signal?.throwIfAborted();
  const range = getTrashIndexRange(options.maxTrashedAt);
  if (!range) return [];
  const db = await initDB();
  options.signal?.throwIfAborted();
  const checkThumbnails = options.includeThumbnailPresence !== false;
  const tx = db.transaction(
    checkThumbnails ? [MEDIA_LIBRARY_STORE, THUMBNAILS_STORE] : [MEDIA_LIBRARY_STORE],
    'readonly'
  );
  const items = await readUntilIndexedDbTransactionEnds(tx, async () => {
    const rawEntries: unknown[] = await tx
      .objectStore(MEDIA_LIBRARY_STORE)
      .index(TRASHED_AT_INDEX)
      .getAll(range);
    options.signal?.throwIfAborted();
    const entries = parseDbEntries(rawEntries, parseMediaLibraryEntry).filter((entry) => {
      const trashedAt = entry.lifecycle?.trashedAt;
      if (trashedAt === undefined) return false;
      if (options.maxTrashedAt !== undefined && trashedAt > options.maxTrashedAt) return false;
      return options.includeProjectRetained || entry.savedIndependently !== false;
    });
    const thumbnailKeys =
      checkThumbnails && entries.length > 0
        ? await Promise.all(
            entries.map((entry) => tx.objectStore(THUMBNAILS_STORE).getKey(entry.id))
          )
        : [];
    return entries
      .map(({ blob: _blob, ...entry }, index) => ({
        ...entry,
        hasThumbnail: checkThumbnails && thumbnailKeys[index] !== undefined,
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
  });
  options.signal?.throwIfAborted();
  return items;
}

/** Read media cards and all thumbnail keys, including keys owned by scenario exports. */
export async function readMediaLibraryCatalog(
  options: { includeProjectRetained?: boolean } = {}
): Promise<{ mediaItems: MediaLibraryItem[]; thumbnailIds: Set<string> }> {
  const db = await initDB();
  const reads = [db.getAll(MEDIA_LIBRARY_STORE), db.getAllKeys(THUMBNAILS_STORE)] as const;
  const [rawEntries, thumbnails] = await Promise.all(reads).catch(async (error: unknown) => {
    await Promise.allSettled(reads);
    throw error;
  });
  const entries = parseDbEntries(rawEntries, parseMediaLibraryEntry);
  const thumbnailIds = new Set(thumbnails.map(String));

  const mediaItems = entries
    .filter((entry) => options.includeProjectRetained || entry.savedIndependently !== false)
    .map(({ blob: _blob, ...entry }) => ({
      ...entry,
      hasThumbnail: thumbnailIds.has(entry.id),
    }))
    .sort((a, b) => b.createdAt - a.createdAt);
  return { mediaItems, thumbnailIds };
}

/** Discover recovery candidates without loading thumbnails or project documents. */
export async function listCollectableProjectOriginalIds(signal: AbortSignal): Promise<string[]> {
  if (signal.aborted) return [];
  const db = await initDB();
  if (signal.aborted) return [];
  const keys = await db.getAllKeysFromIndex(
    MEDIA_LIBRARY_STORE,
    ROW_REFERENCE_INDEX,
    COLLECTABLE_PROJECT_ORIGINAL
  );
  return signal.aborted ? [] : keys.filter((key): key is string => typeof key === 'string');
}

export async function getMediaLibraryEntry(
  id: string,
  options?: { throwOnUnreadable?: boolean }
): Promise<MediaLibraryEntry | undefined> {
  const db = await initDB();
  const raw: unknown = await db.get(MEDIA_LIBRARY_STORE, id);
  const entry = parseMediaLibraryEntry(raw);
  if (options?.throwOnUnreadable && !entry && raw !== undefined)
    throw new Error('Media metadata is invalid.');
  return entry ?? undefined;
}

export async function getMediaThumbnail(assetId: string): Promise<MediaThumbnailEntry | undefined> {
  const db = await initDB();
  const entry = parseMediaThumbnailEntry(await db.get(THUMBNAILS_STORE, assetId));
  return entry ?? undefined;
}

export async function saveMediaThumbnail(entry: MediaThumbnailEntry): Promise<void> {
  await runWithIndexedDbMutation((db) => db.put(THUMBNAILS_STORE, entry));
}

export async function deleteMediaThumbnail(assetId: string): Promise<void> {
  await runWithIndexedDbMutation((db) => db.delete(THUMBNAILS_STORE, assetId));
}

export async function getMediaAssetBlob(
  assetId: string,
  options?: { throwOnUnreadable?: boolean }
): Promise<Blob | undefined> {
  const entry = await getMediaLibraryEntry(assetId, options);
  if (!entry) {
    return undefined;
  }

  if (entry.source.kind === 'screenshot') {
    return entry.blob;
  }

  if (entry.source.kind === 'stored-asset') {
    const db = await initDB();
    const rawRef: unknown = await db.get(ASSET_REFS_STORE, entry.source.assetId);
    const ref = parseAssetRef(rawRef);
    if (options?.throwOnUnreadable && !ref && rawRef !== undefined)
      throw new Error('Media asset reference is invalid.');
    return ref ? readAssetFile(ref, entry.filename) : undefined;
  }

  if (entry.source.kind === 'recording') {
    const recording = await getRecording(entry.source.recordingId, options);
    return recording?.file;
  }

  if (entry.source.kind === 'project-export') {
    const projectExport = await getProjectExport(entry.source.exportId, options);
    return projectExport?.file;
  }

  if (entry.source.kind === 'web-snapshot') {
    return getWebSnapshotPackageFile(entry.source.snapshotId);
  }

  const projectAsset = await getProjectAsset(entry.source.projectAssetId, options);
  if (projectAsset.status === 'ready') return projectAsset.entry.file;
  if (projectAsset.status === 'not-found') return undefined;
  throw new Error(`Project asset ${entry.source.projectAssetId} ${projectAsset.status}.`);
}

async function mutateMediaLibraryEntry(
  assetId: string,
  mutate: (entry: MediaLibraryEntry) => MediaLibraryEntry
): Promise<MediaLibraryEntry> {
  return runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction([...MEDIA_CAPTURE_STORES], 'readwrite');
    try {
      const store = tx.objectStore(MEDIA_LIBRARY_STORE);
      const existing = parseMediaLibraryEntry(await store.get(assetId));
      if (!existing) throw new Error(`Asset ${assetId} не найден.`);
      const nextEntry = mutate(existing);
      if (nextEntry !== existing) {
        await store.put(nextEntry);
        await captureMediaInTransaction(tx, assetId);
      }
      await tx.done;
      return nextEntry;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
}

export async function updateMediaLibraryEntry(
  assetId: string,
  patch: Partial<
    Pick<MediaLibraryEntry, 'filename' | 'tags' | 'sourceUrl' | 'sourceTitle' | 'sourceFavicon'>
  >
): Promise<void> {
  await mutateMediaLibraryEntry(assetId, (existing) => ({
    ...existing,
    ...patch,
    ...(patch.sourceUrl === undefined ? {} : { sourceUrl: sanitizeProvenanceUrl(patch.sourceUrl) }),
    ...(patch.sourceFavicon === undefined
      ? {}
      : { sourceFavicon: sanitizeProvenanceUrl(patch.sourceFavicon) }),
    updatedAt: Date.now(),
    tags: patch.tags ?? existing.tags,
  }));
}

export async function addMediaLibraryEntryTags(
  assetId: string,
  tagsToAdd: string[]
): Promise<MediaLibraryEntry> {
  return mutateMediaLibraryEntry(assetId, (existing) => {
    const nextTags = Array.from(new Set([...existing.tags, ...tagsToAdd]));
    if (nextTags.length === existing.tags.length) return existing;
    return { ...existing, tags: nextTags, updatedAt: Date.now() };
  });
}

/** Change visibility on the accepted original without opening or saving a project. */
export async function setMediaLibraryOriginalClaim(
  expected: {
    id: string;
    createdAt: number;
    lifecycleUpdatedAt: number;
    originalSaveId: string | null;
  },
  savedIndependently: boolean
): Promise<boolean> {
  return runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(
      [...new Set([...MEDIA_PROJECT_USAGE_STORES, ...MEDIA_CAPTURE_STORES])],
      'readwrite'
    );
    try {
      const store = tx.objectStore(MEDIA_LIBRARY_STORE);
      const raw: unknown = await store.get(expected.id);
      const original = parseMediaLibraryEntry(raw);
      if (
        !isRecord(raw) ||
        !original ||
        original.id !== expected.id ||
        original.createdAt !== expected.createdAt ||
        (original.lifecycle?.updatedAt ?? original.updatedAt) !== expected.lifecycleUpdatedAt
      )
        throw new Error('The original changed.');
      if (!isCollectableProjectOriginal({ ...original, savedIndependently: false }))
        throw new Error('The original is unavailable.');
      const changed = (original.savedIndependently !== false) !== savedIndependently;
      if (
        (!savedIndependently || changed) &&
        (original.originalSaveId ?? null) !== expected.originalSaveId
      )
        throw new Error('The original changed.');
      if (!changed) {
        await tx.done;
        return false;
      }
      if (
        !savedIndependently &&
        !(await readMediaProjectUsageInTransaction(tx, original, { includeHistory: true })).length
      )
        throw new Error('No project retains this original.');
      await store.put({
        ...raw,
        savedIndependently,
        ...(savedIndependently ? { originalSaveId: crypto.randomUUID() } : {}),
      });
      await captureMediaInTransaction(tx, original.id, { checkpoint: 'freeze' });
      await tx.done;
      return true;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
}

export async function deleteMediaLibraryAsset(
  assetId: string,
  options: {
    expectedUsage?: readonly MediaAssetProjectUsage[];
    projectRetainedOnly?: boolean;
    automaticTrashAdmission?: MediaTrashAdmission;
  } = {}
): Promise<boolean> {
  const db = await initDB();
  let logicalDeleteCommitted = false;
  const onCommitted = () => {
    logicalDeleteCommitted = true;
  };
  try {
    await runWithPersistenceMutationTransition(() =>
      runWithDurableAssetLifecycleLock(async (permit) => {
        const entry = parseMediaLibraryEntry(await db.get(MEDIA_LIBRARY_STORE, assetId));
        if (options.projectRetainedOnly && !isCollectableProjectOriginal(entry)) return;
        // Missing roots still have pending image/sync media-ID claims that can publish later.
        const target = entry ?? { id: assetId };
        const claims = await readAssetReadyPublicationClaims(target, permit);
        if (
          !claims.valid ||
          claims.pending ||
          claims.journals.some((journal) => mediaHasPendingPublication(journal, target))
        )
          throw new MediaAssetDeletionBlockedError('pending-publication');
        if (
          options.automaticTrashAdmission !== undefined &&
          (entry?.lifecycle?.trashedAt !== options.automaticTrashAdmission.trashedAt ||
            entry.originalSaveId !== options.automaticTrashAdmission.originalSaveId)
        )
          throw new StaleMediaAssetDeletePreviewError();
        if (!entry) {
          await deleteVideoPreviewCacheMediaRecords(assetId);
          return;
        }
        const consumers = await listMediaAssetProjectUsage(assetId);
        if (options.projectRetainedOnly && consumers.length > 0) return;
        if (consumers.length > 0 && !options.expectedUsage) {
          if (options.automaticTrashAdmission !== undefined)
            throw new StaleMediaAssetDeletePreviewError();
          throw new Error('The media asset is still used by projects.');
        }
        // Purge checkpoints that contain pixels from this source or auxiliary media.
        // The lifecycle lock also invalidates the jobs that retained this media earlier.
        await deleteVideoPreviewCacheMediaRecords(assetId);
        if (options.projectRetainedOnly) {
          await deleteMediaAssetWithProjectCascade(assetId, [], permit, true, { onCommitted });
        } else if (options.expectedUsage) {
          await deleteMediaAssetWithProjectCascade(assetId, options.expectedUsage, permit, false, {
            confirmedLibraryDeletion: true,
            onCommitted,
          });
        } else if (options.automaticTrashAdmission !== undefined) {
          await deleteMediaAssetWithProjectCascade(assetId, [], permit, false, {
            automaticTrashAdmission: options.automaticTrashAdmission,
            onCommitted,
          });
        } else {
          await deleteMediaAssetWithProjectCascade(assetId, [], permit, false, { onCommitted });
        }
      })
    );
  } catch (error) {
    throw new MediaLibraryDeleteError(
      assetId,
      'linked-source-cleanup',
      error,
      logicalDeleteCommitted
    );
  }
  return logicalDeleteCommitted;
}
