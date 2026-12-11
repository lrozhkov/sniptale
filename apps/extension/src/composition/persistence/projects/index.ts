import { deleteVideoPreviewCacheMediaRecords } from '../video-preview-cache';
import { captureCheckpointReceiptInTransaction } from '../sync-capture/checkpoints';
import type { SyncCheckpointReceipt } from '../sync-capture/contracts';
import {
  allocateVideoProjectRevisionInTransaction,
  readRetainedVideoProjectRevisionInTransaction,
  readVideoProjectRevisionSnapshot,
} from './revisions';
import { createVideoProjectHistoryChange } from '../../../features/video/project/history-change';
import { replaceEditorDocumentAssetOwnership } from '../document-assets/ownership';
import type { DurableAssetLifecyclePermit } from '../infrastructure/mutation-barrier';
import { captureVideoProjectInTransaction } from '../sync-capture/capture';
import { publishLibraryProjectBindingInTransaction } from './known-library-source';
import {
  assertVideoReviewOriginalCurrent,
  assertVideoWorkspaceUnchanged,
} from '../review-workspaces/store';
import { withVideoProjectUsage } from '../media-library/usage-index-keys';
import {
  parseProjectAssetSpeechClaim,
  parseProjectAssetAnnotationEffectClaim,
} from './asset-publication-payload';
import { retainReviewAttachmentLock } from './voiceover-publication-lock';
import { readAssetReadyPublicationClaims } from '../assets/opfs-store';
import { recoverMediaSourcePublications } from '../media-library/delete-cascade.recovery';
import { releaseAssetPublicationTransitions } from '../assets/opfs-store';
import {
  runWithDurableAssetLifecycleLock,
  runWithPersistenceMutationTransition,
} from '../infrastructure/mutation-barrier';
import { isValidProjectAssetReviewResource } from './asset-publication-payload';
import { assertNewProjectSources, promoteProjectSourceLifecycles } from './new-reference-admission';
import type { VideoProject } from '../../../features/video/project/types';
import {
  AGGREGATE_PRESENTATIONS_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  initDB,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  THUMBNAILS_STORE,
  VIDEO_PROJECTS_STORE,
} from '../infrastructure/indexed-db/core';
import { createAggregatePresentationKey } from '../aggregate-presentations/contracts';
import { parseAggregatePresentationEntry } from '../aggregate-presentations/parser';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { deleteMediaAssetWithProjectCascade } from '../media-library/delete-cascade';
import { MediaAssetDeletionBlockedError } from '../media-library/deletion-errors';
import { releaseUnpublishedProjectAssets } from '../media-library/delete-cascade.sources';
import { createProjectDeletionStores, createProjectMutationStores } from './mutation-stores';
import { collectVideoProjectReferences } from '../library-lifecycle/references';
import { promoteLinkedRecordingLifecycles } from '../library-lifecycle/project-recordings';
import { createProjectAssetMediaId } from '../../../features/media-hub/media-id';
import {
  collectProjectEntryOwnedAssetIds,
  deleteProjectAssetsUnreferencedByOtherProjects,
  syncProjectAssetMirrorLifecycles,
} from './asset-references';
import {
  type ProjectAssetReadResult,
  type StoredProjectAssetEntry,
  type VideoProjectEntry,
  type VideoProjectReadResult,
  type VideoProjectWorkspaceReadResult,
} from './contracts';
import {
  assertAssetWriteAdmission,
  buildPhysicalDeleteOperation,
  completePhysicalDeleteOperation,
  createAssetPublicationJournal,
  cancelAssetPublication,
  discardPreparedAsset,
  MissingAssetObjectError,
  parseAssetRef,
  parseAssetOwner,
  publishReadyJournalWithRetry,
  readAssetFile,
  releaseAssetReadyProtection,
  writeBlobToAsset,
  type AssetReadyJournal,
  listReadyJournals,
  type AssetRef,
  SupersededAssetPublicationError,
} from '../assets';
import {
  PROJECT_ASSET_PUBLICATION_DOMAIN,
  publishProjectAssetJournal,
  recoverProjectMediaPublications,
  type ProjectAssetPublicationPayload,
  type ProjectAssetPublicationOptions,
} from './asset-publication';
import {
  createInvalidVideoProjectListItem,
  createVideoProjectListItem,
  createUnsupportedVideoProjectListItem,
  type VideoProjectListItem,
} from '../../../features/media-hub/video-project-list-items';
import { publishMediaHubLibraryChanged } from '../../../features/media-hub/events';
import {
  guardStaleVideoProjectSave,
  StaleVideoProjectSaveError,
  type SaveVideoProjectOptions,
} from './index.save-guard.ts';
import { parseDbEntries } from '../infrastructure/indexed-db/read-primitives';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import {
  parseProjectAssetEntry,
  parseVideoProjectEntry,
  parseVideoProjectCurrentEntryResult,
} from './read-guards';
import { isHydratableVideoProject } from '../../../features/video/project/validation';
import { verifyVideoProjectEffectSnapshotIntegrity } from '../../../features/video/project/effect-instance';
import {
  createLibraryLifecycle,
  promoteLibraryLifecycle,
  updateLibraryLifecycle,
} from '../library-lifecycle/contracts';
import { hydratePersistedVideoProjectHistory } from './history-codec';
import {
  VIDEO_PROJECT_HISTORY_OWNER_KIND,
  videoProjectHistoryAssetBindings,
  type PreparedVideoProjectWorkspaceWrite,
} from './history-contracts';

export { deleteVideoProject } from './index.delete.ts';
export * from './index.exports.ts';
export { InvalidVideoProjectError, UnsupportedEngine1VideoProjectError } from './contracts';

/** Transient writer ACK; checkpoint metadata is never part of the stored project entry. */
export interface VideoProjectSaveResult extends VideoProjectEntry {
  readonly checkpointReceipt?: SyncCheckpointReceipt;
}

export async function saveVideoProject(
  project: VideoProject,
  options: SaveVideoProjectOptions = {}
): Promise<VideoProjectSaveResult> {
  const ownedOptions = {
    ...options,
    ...(options.expectedReviewWorkspace
      ? { expectedReviewWorkspace: structuredClone(options.expectedReviewWorkspace) }
      : {}),
    ...(options.expectedReviewOriginal
      ? { expectedReviewOriginal: structuredClone(options.expectedReviewOriginal) }
      : {}),
    libraryBindings: structuredClone(options.libraryBindings ?? []),
  };
  const candidate = await prepareVideoProjectSave(project);
  return persistVideoProjectSave(candidate, ownedOptions);
}

/** Commit an owner-prepared graph. Journal recovery must admit its bytes before this boundary. */
export async function commitPreparedVideoProjectWorkspace(
  input: PreparedVideoProjectWorkspaceWrite,
  journal: Pick<AssetReadyJournal, 'journalId' | 'assetRefs'>,
  lifecyclePermit?: DurableAssetLifecyclePermit
): Promise<VideoProjectSaveResult> {
  if (!isHydratableVideoProject(input.project)) throw new Error('Invalid video project payload');
  await verifyVideoProjectEffectSnapshotIntegrity(input.project);
  return persistVideoProjectSave(
    input.project,
    {
      expectedWorkspaceRevision: input.expectedWorkspaceRevision,
      expectedProject: input.expectedProject,
    },
    { input, journal, ...(lifecyclePermit ? { lifecyclePermit } : {}) }
  );
}

function workspacePublicationStatus(
  existing: VideoProjectEntry | null,
  retained: number,
  input: PreparedVideoProjectWorkspaceWrite,
  journalId: string
): 'acknowledged' | 'superseded' | 'ready' {
  if (
    existing?.historyPublicationId === journalId &&
    existing.workspaceRevision === input.expectedRetainedRevision + 1 &&
    retained === existing.workspaceRevision &&
    JSON.stringify(existing.history) === JSON.stringify(input.history) &&
    !createVideoProjectHistoryChange(existing.project, input.project)
  )
    return 'acknowledged';
  if (
    retained !== input.expectedRetainedRevision ||
    (existing?.history && existing.history.epoch !== input.history.epoch)
  )
    return 'superseded';
  return 'ready';
}

/** Recovery can settle or retire a prepared attempt before reading its obsolete file payloads. */
export async function readVideoProjectWorkspacePublicationStatus(
  input: PreparedVideoProjectWorkspaceWrite,
  journalId: string
): Promise<'acknowledged' | 'superseded' | 'ready'> {
  const db = await initDB();
  const { existing, retained } = await readVideoProjectRevisionSnapshot(db, input.project.id);
  const status = workspacePublicationStatus(existing, retained, input, journalId);
  if (status !== 'ready') return status;
  try {
    guardStaleVideoProjectSave({
      existing: existing ?? undefined,
      project: input.project,
      replacesHistory: true,
      options: {
        expectedWorkspaceRevision: input.expectedWorkspaceRevision,
        expectedProject: input.expectedProject,
      },
    });
    return 'ready';
  } catch (error) {
    if (error instanceof StaleVideoProjectSaveError) return 'superseded';
    throw error;
  }
}

async function persistVideoProjectSave(
  candidate: VideoProject,
  options: SaveVideoProjectOptions,
  prepared?: {
    input: PreparedVideoProjectWorkspaceWrite;
    journal: Pick<AssetReadyJournal, 'journalId' | 'assetRefs'>;
    lifecyclePermit?: DurableAssetLifecyclePermit;
  }
): Promise<VideoProjectSaveResult> {
  const expectedReviewWorkspace = options.expectedReviewWorkspace;
  const expectedReviewOriginal = options.expectedReviewOriginal;
  const libraryBindings = options.libraryBindings ?? [];
  const physicalDelete = buildPhysicalDeleteOperation([]);
  const saved = await runWithIndexedDbMutation(async (db) => {
    const stores = createProjectMutationStores(db, {
      reviewSourceAdmission: expectedReviewOriginal !== undefined,
    });
    const { assetOperationStore, mediaLibraryStore, projectStore, recordingStore, tx } = stores;
    try {
      const rawExisting: unknown = await projectStore.get(candidate.id);
      const existing = parseVideoProjectEntry(rawExisting);
      if (rawExisting !== undefined && !existing)
        throw new Error('Stored video project is invalid.');
      if (prepared) {
        const retained = await readRetainedVideoProjectRevisionInTransaction(
          tx,
          candidate.id,
          existing?.workspaceRevision ?? 0
        );
        const status = workspacePublicationStatus(
          existing,
          retained,
          prepared.input,
          prepared.journal.journalId
        );
        if (status === 'acknowledged' && existing) {
          await tx.done;
          return existing;
        }
        if (status === 'superseded') throw new SupersededAssetPublicationError();
        await assertPreparedHistoryReferences(stores, existing, prepared.input, prepared.journal);
      }
      if (expectedReviewWorkspace) await assertVideoWorkspaceUnchanged(tx, expectedReviewWorkspace);
      if (expectedReviewOriginal) {
        if (existing || expectedReviewWorkspace) throw new Error('Invalid review transfer source.');
        await assertVideoReviewOriginalCurrent(
          tx,
          expectedReviewOriginal,
          expectedReviewOriginal.assetId
        );
      }
      let guardedSave: ReturnType<typeof guardStaleVideoProjectSave>;
      try {
        guardedSave = guardStaleVideoProjectSave({
          existing: existing ?? undefined,
          options,
          project: candidate,
          ...(prepared ? { replacesHistory: true } : {}),
        });
      } catch (error) {
        if (prepared && error instanceof StaleVideoProjectSaveError)
          throw new SupersededAssetPublicationError();
        throw error;
      }
      const expectedReviewMediaId =
        expectedReviewOriginal?.mediaId ??
        expectedReviewWorkspace?.sourceMediaId ??
        expectedReviewWorkspace?.aggregateId;
      for (const binding of libraryBindings) {
        if (
          existing ||
          binding.claim.mediaId !== expectedReviewMediaId ||
          !guardedSave.project.assets.some(
            (asset) =>
              asset.source.kind === 'project-asset' &&
              asset.source.projectAssetId === binding.entry.id
          )
        )
          throw new Error('Invalid review destination source binding.');
        await publishLibraryProjectBindingInTransaction(tx, binding);
      }
      const nextHistory = prepared?.input.history ?? existing?.history;
      await assertNewProjectSources(guardedSave.project, existing?.project, stores, {
        ...(nextHistory ? { next: nextHistory } : {}),
        ...(existing?.history ? { previous: existing.history } : {}),
      });
      const existingProjectAssetIds = collectProjectEntryOwnedAssetIds(existing);
      const nextProjectAssetIds = new Set(
        collectProjectEntryOwnedAssetIds({
          project: guardedSave.project,
          ...(nextHistory ? { history: nextHistory } : {}),
        })
      );
      const removedProjectAssetIds = guardedSave.preservePersistedAssets
        ? []
        : existingProjectAssetIds.filter(
            (projectAssetId) => !nextProjectAssetIds.has(projectAssetId)
          );
      const now = Date.now();
      const entry: VideoProjectEntry = {
        id: candidate.id,
        project: {
          ...guardedSave.project,
          updatedAt: now,
        },
        createdAt: existing?.createdAt ?? candidate.createdAt,
        updatedAt: now,
        lifecycle: buildSavedProjectLifecycle(existing, now),
        ...(prepared
          ? { history: prepared.input.history, historyPublicationId: prepared.journal.journalId }
          : existing?.history
            ? { history: existing.history }
            : {}),
        workspaceRevision: await allocateVideoProjectRevisionInTransaction(
          tx,
          candidate.id,
          existing?.workspaceRevision ?? 0
        ),
      };

      if (prepared)
        await replaceEditorDocumentAssetOwnership({
          nextDocument: { assets: videoProjectHistoryAssetBindings(entry.history) },
          nextRefs: prepared.input.refs,
          ownerId: entry.id,
          ownerKind: VIDEO_PROJECT_HISTORY_OWNER_KIND,
          previousDocument: { assets: videoProjectHistoryAssetBindings(existing?.history) },
          physicalDelete,
          stores: { owners: stores.assetOwnerStore, refs: stores.assetRefStore },
        });

      await persistProjectReferences({
        entry,
        mediaLibraryStore,
        now,
        projectAssetIds: nextProjectAssetIds,
        projectStore,
        recordingStore,
      });
      await promoteProjectSourceLifecycles(entry.project, stores, now, entry.history);
      await deleteProjectAssetsUnreferencedByOtherProjects({
        tx,
        operation: physicalDelete,
        projectAssetIds: removedProjectAssetIds,
        deferForReaders: true,
      });
      if (physicalDelete.assetIds.length > 0 || physicalDelete.privateSources?.length)
        await assetOperationStore.put(physicalDelete);
      const checkpointReceipt = await captureCheckpointReceiptInTransaction(
        tx,
        { rootKind: 'video-project', rootId: entry.id },
        () => captureVideoProjectInTransaction(tx, entry.id)
      );
      await tx.done;
      publishMediaHubLibraryChanged(existing ? 'update' : 'create', [
        `video-project:${candidate.id}`,
      ]);
      return { ...entry, ...(checkpointReceipt ? { checkpointReceipt } : {}) };
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* Transaction may already be closed. */
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  });
  if (physicalDelete.assetIds.length > 0 || physicalDelete.privateSources?.length)
    await completePhysicalDeleteOperation(physicalDelete, prepared?.lifecyclePermit).catch(
      () => undefined
    );
  return saved;
}

async function assertPreparedHistoryReferences(
  stores: ReturnType<typeof createProjectMutationStores>,
  existing: VideoProjectEntry | null,
  input: PreparedVideoProjectWorkspaceWrite,
  journal: Pick<AssetReadyJournal, 'assetRefs'>
): Promise<void> {
  const bindings = videoProjectHistoryAssetBindings(input.history);
  const refs = new Map(input.refs.map((ref) => [ref.assetId, ref]));
  const staged = new Map(journal.assetRefs.map((ref) => [ref.assetId, ref]));
  const previous = new Set(
    videoProjectHistoryAssetBindings(existing?.history).map((binding) => binding.assetId)
  );
  if (
    refs.size !== input.refs.length ||
    refs.size !== bindings.length ||
    staged.size !== journal.assetRefs.length ||
    [...staged].some(([id, ref]) => JSON.stringify(refs.get(id)) !== JSON.stringify(ref))
  )
    throw new Error('Prepared video history references are inconsistent.');
  for (const binding of bindings) {
    const ref = parseAssetRef(refs.get(binding.assetId));
    if (!ref || ref.mimeType !== 'application/json' || !ref.sha256)
      throw new Error('Prepared video history reference is invalid.');
    const stored: unknown = await stores.assetRefStore.get(binding.assetId);
    if (staged.has(binding.assetId)) {
      if (stored !== undefined) throw new Error('Prepared video history identity already exists.');
    } else {
      const owner = parseAssetOwner(
        await stores.assetOwnerStore.get([
          VIDEO_PROJECT_HISTORY_OWNER_KIND,
          input.project.id,
          binding.role,
        ])
      );
      if (
        !previous.has(binding.assetId) ||
        !owner ||
        owner.assetId !== binding.assetId ||
        JSON.stringify(parseAssetRef(stored)) !== JSON.stringify(ref)
      )
        throw new Error('Reused video history reference changed.');
    }
  }
}

async function persistProjectReferences(args: {
  entry: VideoProjectEntry;
  mediaLibraryStore: ReturnType<typeof createProjectMutationStores>['mediaLibraryStore'];
  now: number;
  projectAssetIds: ReadonlySet<string>;
  projectStore: ReturnType<typeof createProjectMutationStores>['projectStore'];
  recordingStore: ReturnType<typeof createProjectMutationStores>['recordingStore'];
}): Promise<void> {
  await args.projectStore.put(withVideoProjectUsage(args.entry));
  await promoteLinkedRecordingLifecycles({
    mediaStore: args.mediaLibraryStore,
    now: args.now,
    recordingIds: collectVideoProjectReferences(args.entry).recordingIds,
    recordingStore: args.recordingStore,
  });
  await syncProjectAssetMirrorLifecycles({
    lifecycle: args.entry.lifecycle!,
    mediaLibraryStore: args.mediaLibraryStore,
    now: args.now,
    ownerProjectId: args.entry.id,
    projectAssetIds: args.projectAssetIds,
    projectStore: args.projectStore,
  });
}

function buildSavedProjectLifecycle(existing: VideoProjectEntry | null, now: number) {
  const lifecycle = existing
    ? (existing.lifecycle ?? createLibraryLifecycle('library', existing.updatedAt))
    : createLibraryLifecycle('library', now);
  return updateLibraryLifecycle(promoteLibraryLifecycle(lifecycle, now), now);
}

async function prepareVideoProjectSave(project: VideoProject): Promise<VideoProject> {
  const candidate = withVideoProjectCreatedAt(project);
  if (!isHydratableVideoProject(candidate)) throw new Error('Invalid video project payload');
  await verifyVideoProjectEffectSnapshotIntegrity(candidate);
  await recoverProjectMediaPublications();
  return candidate;
}

function withVideoProjectCreatedAt(project: VideoProject): VideoProject {
  return typeof project.createdAt === 'number' ? project : { ...project, createdAt: Date.now() };
}

export async function getVideoProject(id: string): Promise<VideoProjectReadResult> {
  const db = await initDB();
  const result = parseVideoProjectCurrentEntryResult(await db.get(VIDEO_PROJECTS_STORE, id));
  if (result.status !== 'ready') return result;
  try {
    await verifyVideoProjectEffectSnapshotIntegrity(result.entry.project);
    return {
      ...(result.entry.lifecycle ? { lifecycle: result.entry.lifecycle } : {}),
      project: result.entry.project,
      status: 'ready',
      workspaceRevision: result.entry.workspaceRevision ?? 0,
    };
  } catch {
    return {
      diagnostics: ['invalid-video-project-entry'],
      opaqueId: result.entry.id,
      status: 'invalid',
    };
  }
}

/** Read one native workspace snapshot. Callers hold the editing-resource lease during file IO. */
export async function getVideoProjectWorkspace(
  id: string
): Promise<VideoProjectWorkspaceReadResult> {
  const db = await initDB();
  const tx = db.transaction(
    [VIDEO_PROJECTS_STORE, ASSET_REFS_STORE, ASSET_OWNERS_STORE],
    'readonly'
  );
  const raw: unknown = await tx.objectStore(VIDEO_PROJECTS_STORE).get(id);
  const current = parseVideoProjectCurrentEntryResult(raw);
  const full = parseVideoProjectEntry(raw);
  const refs: unknown[] = [];
  let available = full !== null;
  for (const binding of videoProjectHistoryAssetBindings(full?.history)) {
    const owner = parseAssetOwner(
      await tx
        .objectStore(ASSET_OWNERS_STORE)
        .get([VIDEO_PROJECT_HISTORY_OWNER_KIND, id, binding.role])
    );
    const ref: unknown = await tx.objectStore(ASSET_REFS_STORE).get(binding.assetId);
    if (
      !owner ||
      owner.assetId !== binding.assetId ||
      owner.ownerId !== id ||
      owner.ownerKind !== VIDEO_PROJECT_HISTORY_OWNER_KIND ||
      owner.role !== binding.role
    )
      available = false;
    refs.push(ref);
  }
  await tx.done;
  if (current.status !== 'ready') return current;
  if (current.entry.id !== id)
    return { status: 'invalid', diagnostics: ['invalid-video-project-entry'] };
  try {
    await verifyVideoProjectEffectSnapshotIntegrity(current.entry.project);
  } catch {
    return { status: 'invalid', diagnostics: ['invalid-video-project-entry'], opaqueId: id };
  }
  const result = {
    status: 'ready' as const,
    project: current.entry.project,
    workspaceRevision: current.entry.workspaceRevision ?? 0,
    ...(current.entry.lifecycle ? { lifecycle: current.entry.lifecycle } : {}),
  };
  if (!available || !full) return { ...result, history: { status: 'unavailable' } };
  if (!full.history) return { ...result, history: { status: 'absent' } };
  try {
    const value = await hydratePersistedVideoProjectHistory({
      history: full.history,
      refs,
      current: result.project,
    });
    return { ...result, history: { status: 'ready', value } };
  } catch {
    return { ...result, history: { status: 'unavailable' } };
  }
}

export async function listVideoProjects(): Promise<VideoProjectListItem[]> {
  const db = await initDB();
  const entries = (await db.getAll(VIDEO_PROJECTS_STORE)).map(parseVideoProjectCurrentEntryResult);
  // Listing metadata must not read/hash every project's effect assets. Exact reads still verify them.
  return entries
    .flatMap((result, index) =>
      result.status === 'ready'
        ? [
            createVideoProjectListItem(
              result.entry.project,
              result.entry.lifecycle,
              result.entry.workspaceRevision
            ),
          ]
        : result.status === 'unsupported'
          ? [createUnsupportedVideoProjectListItem(result.metadata)]
          : result.status === 'invalid'
            ? [createInvalidVideoProjectListItem(result.opaqueId ?? `invalid:${index}`)]
            : []
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Read the catalogue rows for a promoted project and its recorded aliases in one snapshot. */
export async function readVideoProjectPromotionRows(
  projectId: string,
  mediaIds: readonly string[]
) {
  const db = await initDB();
  const tx = db.transaction(
    [VIDEO_PROJECTS_STORE, AGGREGATE_PRESENTATIONS_STORE, MEDIA_LIBRARY_STORE, THUMBNAILS_STORE],
    'readonly'
  );
  const mediaStore = tx.objectStore(MEDIA_LIBRARY_STORE);
  const thumbnails = tx.objectStore(THUMBNAILS_STORE);
  const projectRow: Promise<unknown> = tx.objectStore(VIDEO_PROJECTS_STORE).get(projectId);
  const presentationRow: Promise<unknown> = tx
    .objectStore(AGGREGATE_PRESENTATIONS_STORE)
    .get(createAggregatePresentationKey({ id: projectId, kind: 'video-project' }));
  const [rawProject, rawPresentation, mediaItems] = await Promise.all([
    projectRow,
    presentationRow,
    Promise.all(
      mediaIds.map(async (id) => {
        const mediaRow: Promise<unknown> = mediaStore.get(id);
        const [row, thumbnailKey] = await Promise.all([mediaRow, thumbnails.getKey(id)]);
        const media = parseMediaLibraryEntry(row);
        if (media?.id !== id) return null;
        const { blob: _blob, ...entry } = media;
        return { ...entry, hasThumbnail: thumbnailKey !== undefined };
      })
    ),
    tx.done,
  ]);
  const result = parseVideoProjectCurrentEntryResult(rawProject);
  const presentation = parseAggregatePresentationEntry(rawPresentation);
  if (
    result.status !== 'ready' ||
    result.entry.project.id !== projectId ||
    presentation?.aggregateId !== projectId ||
    presentation.aggregateKind !== 'video-project' ||
    mediaItems.some((item) => item === null)
  ) {
    return null;
  }
  const { project, lifecycle, workspaceRevision } = result.entry;
  return {
    mediaItems: mediaItems.filter((item) => item !== null),
    presentation,
    project: createVideoProjectListItem(project, lifecycle, workspaceRevision),
  };
}

export async function listVideoProjectReadResults(): Promise<VideoProjectReadResult[]> {
  const db = await initDB();
  const all = (await db.getAll(VIDEO_PROJECTS_STORE)).map(parseVideoProjectCurrentEntryResult);
  const verified: VideoProjectReadResult[] = [];
  for (const result of all) {
    if (result.status !== 'ready') {
      verified.push(result);
      continue;
    }
    try {
      await verifyVideoProjectEffectSnapshotIntegrity(result.entry.project);
      verified.push({
        ...(result.entry.lifecycle ? { lifecycle: result.entry.lifecycle } : {}),
        project: result.entry.project,
        status: 'ready',
        workspaceRevision: result.entry.workspaceRevision ?? 0,
      });
    } catch {
      verified.push({
        diagnostics: ['invalid-video-project-entry'],
        opaqueId: result.entry.id,
        status: 'invalid',
      });
    }
  }
  return verified;
}

export { listTrashedVideoProjectEntries, listVideoProjectEntries } from './queries';

export interface PreparedProjectAsset {
  id: string;
  ref: AssetRef;
  /** Makes staged bytes recoverable before another owner attaches their reference. */
  protect(): Promise<void>;
  /** Protects a private annotation buffer without holding the global erasure transition gate. */
  retainForSession(): Promise<() => Promise<void>>;
  /** Reads only this retained annotation's staged physical object, without publication. */
  readForSession?(signal: AbortSignal): Promise<Blob>;
  /** Cancels a protected import only when its caller proved no durable reference exists. */
  cancel(): Promise<void>;
  /** Publishes source ownership and optional Library identity, then releases ready protection. */
  publish(): Promise<void>;
  /** Discards the staged object unless a publication journal already owns it. */
  discard(): Promise<void>;
}

/**
 * Stages one project asset under ready protection without publishing it: the
 * caller attaches a durable reference first and only then publishes or discards.
 */
export async function prepareProjectAsset(
  blob: Blob,
  mimeType: string,
  filename?: string,
  id?: string,
  createdAt = Date.now(),
  requiredReview?: ProjectAssetPublicationPayload['requiredReview'],
  options: ProjectAssetPublicationOptions = {}
): Promise<PreparedProjectAsset> {
  if (
    options.requiredReviewAnnotationEffect &&
    (!parseProjectAssetAnnotationEffectClaim(options.requiredReviewAnnotationEffect) ||
      options.publishToLibrary !== false ||
      !['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(mimeType) ||
      requiredReview !== undefined ||
      options.requiredReviewSpeech !== undefined ||
      options.requiredReviewResource !== undefined ||
      options.originMediaId !== undefined)
  )
    throw new Error('Invalid private annotation publication.');
  if (
    (options.requiredReviewResource?.slot !== 'watermark' &&
      options.requiredReviewResource?.acquisition === 'library-binding') ||
    !isValidProjectAssetReviewResource({
      mimeType,
      resource: options.requiredReviewResource,
      requiredReview,
      publishToLibrary: options.publishToLibrary,
    })
  )
    throw new Error('Invalid private review resource publication.');
  if (
    options.requiredReviewSpeech &&
    (!parseProjectAssetSpeechClaim(options.requiredReviewSpeech) ||
      options.publishToLibrary !== false ||
      !mimeType.startsWith('audio/') ||
      requiredReview !== undefined ||
      options.requiredReviewResource !== undefined ||
      options.originMediaId !== undefined)
  )
    throw new Error('Invalid private speech publication.');
  const entryId = id ?? crypto.randomUUID();
  await recoverProjectMediaPublications();
  const sourceDb = await initDB();
  const rawPrevious: unknown = await sourceDb.get(PROJECT_ASSETS_STORE, entryId);
  const previous = parseProjectAssetEntry(rawPrevious);
  if (rawPrevious !== undefined && (!previous || previous.id !== entryId))
    throw new Error('Invalid existing project asset.');
  const expectedAssetId = previous?.assetId ?? null;
  if (
    options.projectRetained &&
    (expectedAssetId !== null ||
      options.publishToLibrary === false ||
      options.originMediaId !== undefined ||
      requiredReview !== undefined ||
      options.requiredReviewSpeech !== undefined ||
      options.requiredReviewResource !== undefined ||
      options.requiredReviewAnnotationEffect !== undefined)
  )
    throw new Error('Project-retained publication requires a new import.');
  if (options.requiredReviewAnnotationEffect && expectedAssetId !== null)
    throw new Error('Private annotation publication requires a new immutable identity.');
  await assertAssetWriteAdmission(blob.size);
  const prepared = await writeBlobToAsset(blob, { mimeType });
  const entry: StoredProjectAssetEntry = {
    assetId: prepared.ref.assetId,
    id: entryId,
    mimeType: prepared.ref.mimeType,
    createdAt,
    size: prepared.ref.size,
    ...(options.publishToLibrary === false && options.originMediaId
      ? { originMediaId: options.originMediaId }
      : {}),
  };
  return createPreparedProjectAssetPublication(prepared.ref, {
    entry,
    expectedAssetId,
    filename: filename || entryId,
    ...(requiredReview ? { requiredReview } : {}),
    ...(options.requiredReviewSpeech ? { requiredReviewSpeech: options.requiredReviewSpeech } : {}),
    ...(options.requiredReviewAnnotationEffect
      ? { requiredReviewAnnotationEffect: options.requiredReviewAnnotationEffect }
      : {}),
    ...(options.requiredReviewResource
      ? { requiredReviewResource: options.requiredReviewResource }
      : {}),
    ...(options.publishToLibrary === false ? { publishToLibrary: false } : {}),
    ...(options.projectRetained ? { projectRetained: true } : {}),
  });
}

/** Owns the staged asset's protection, publication retry and terminal cleanup state. */
function createPreparedProjectAssetPublication(
  ref: AssetRef,
  payload: ProjectAssetPublicationPayload
): PreparedProjectAsset {
  let journal: AssetReadyJournal<ProjectAssetPublicationPayload> | null = null;
  let complete = false;
  let inFlight: Promise<void> | null = null;
  let sessionLease: Promise<() => Promise<void>> | null = null;
  const protect = async () => {
    journal ??= await createAssetPublicationJournal({
      assetRefs: [ref],
      domain: PROJECT_ASSET_PUBLICATION_DOMAIN,
      payload,
    });
  };
  const publish = async () => {
    if (complete) return;
    if (inFlight) return inFlight;
    inFlight = (async () => {
      await protect();
      if (!journal) throw new Error('Project asset publication journal is unavailable.');
      await publishReadyJournalWithRetry(journal, publishProjectAssetJournal);
      await releaseAssetReadyProtection([ref.assetId]);
      complete = true;
    })();
    try {
      await inFlight;
    } finally {
      inFlight = null;
    }
  };
  return {
    id: payload.entry.id,
    ref,
    protect,
    retainForSession: () => {
      if (!payload.requiredReviewAnnotationEffect)
        return Promise.reject(new Error('Session retention requires an annotation claim.'));
      if (complete) return Promise.resolve(async () => undefined);
      sessionLease ??= (async () => {
        const release = await retainReviewAttachmentLock(`project-asset:${payload.entry.id}`);
        try {
          await protect();
          await releaseAssetPublicationTransitions([ref.assetId]);
        } catch (error) {
          await release();
          throw error;
        }
        return async () => {
          await release();
          sessionLease = null;
        };
      })();
      void sessionLease.catch(() => {
        sessionLease = null;
      });
      return sessionLease;
    },
    readForSession: async (signal) => {
      signal.throwIfAborted();
      const retained = sessionLease;
      if (!payload.requiredReviewAnnotationEffect || complete || !retained)
        throw new Error('Annotation resource retention is unavailable.');
      await retained;
      signal.throwIfAborted();
      if (complete || sessionLease !== retained)
        throw new Error('Annotation resource retention is unavailable.');
      let blob: Blob;
      try {
        blob = await readAssetFile(ref, payload.entry.id);
      } catch {
        signal.throwIfAborted();
        throw new Error('Annotation resource bytes are unavailable.');
      }
      signal.throwIfAborted();
      if (complete || sessionLease !== retained)
        throw new Error('Annotation resource retention is unavailable.');
      return blob;
    },
    cancel: async () => {
      if (complete) return;
      if (journal && payload.requiredReviewAnnotationEffect) {
        await initDB();
        await runWithDurableAssetLifecycleLock(async (permit) => {
          // Erasure may have removed the ready journal while a paused editor still owns its lease.
          const retained = (await listReadyJournals()).find(
            (value) => value.journalId === journal?.journalId
          );
          if (retained) await cancelAssetPublication(retained, permit);
          else await releaseAssetReadyProtection([ref.assetId]);
        });
      } else if (journal) await cancelAssetPublication(journal);
      else await discardPreparedAsset(ref.assetId);
      complete = true;
    },
    publish,
    discard: async () => {
      if (journal) return;
      await discardPreparedAsset(ref.assetId);
    },
  };
}

export async function saveProjectAsset(
  id: string,
  blob: Blob,
  mimeType: string,
  filename = id,
  createdAt = Date.now(),
  options: ProjectAssetPublicationOptions = {}
): Promise<void> {
  const prepared = await prepareProjectAsset(
    blob,
    mimeType,
    filename,
    id,
    createdAt,
    undefined,
    options
  );
  try {
    await prepared.publish();
  } catch (error) {
    await prepared.discard();
    throw error;
  }
}

export async function getProjectAsset(
  id: string,
  options?: { throwOnUnreadable?: boolean }
): Promise<ProjectAssetReadResult> {
  let db: Awaited<ReturnType<typeof initDB>>;
  let storedEntry: unknown;
  try {
    db = await initDB();
    storedEntry = await db.get(PROJECT_ASSETS_STORE, id);
  } catch {
    return { reason: 'asset-entry-unavailable', status: 'unavailable' };
  }
  if (storedEntry === undefined) return { status: 'not-found' };
  const entry = parseProjectAssetEntry(storedEntry);
  if (!entry) return { reason: 'invalid-asset-entry', status: 'invalid' };

  let storedRef: unknown;
  try {
    storedRef = await db.get(ASSET_REFS_STORE, entry.assetId);
  } catch {
    return { reason: 'asset-reference-unavailable', status: 'unavailable' };
  }
  if (options?.throwOnUnreadable && storedRef === undefined)
    throw new MissingAssetObjectError(entry.assetId);
  const ref = parseAssetRef(storedRef);
  if (!ref) return { reason: 'invalid-asset-reference', status: 'invalid' };
  try {
    return { entry: { ...entry, file: await readAssetFile(ref, id) }, status: 'ready' };
  } catch (error) {
    if (options?.throwOnUnreadable) throw error;
    return { reason: 'asset-file-unavailable', status: 'unavailable' };
  }
}

export async function listProjectAssets(): Promise<
  Array<StoredProjectAssetEntry & { filename: string }>
> {
  const db = await initDB();
  const entries = parseDbEntries(await db.getAll(PROJECT_ASSETS_STORE), parseProjectAssetEntry);
  const mediaEntries = parseDbEntries(await db.getAll(MEDIA_LIBRARY_STORE), parseMediaLibraryEntry);
  const mediaMap = new Map(mediaEntries.map((entry) => [entry.id, entry]));

  return entries.map((entry) => ({
    assetId: entry.assetId,
    id: entry.id,
    mimeType: entry.mimeType,
    createdAt: entry.createdAt,
    size: entry.size,
    filename: mediaMap.get(createProjectAssetMediaId(entry.id))?.filename ?? entry.id,
  }));
}

export async function deleteProjectAsset(id: string): Promise<void> {
  const db = await initDB();
  await runWithPersistenceMutationTransition((transitionPermit) =>
    runWithDurableAssetLifecycleLock(async (lifecyclePermit) => {
      const mediaId = createProjectAssetMediaId(id);
      const target = {
        id: mediaId,
        source: { kind: 'project-asset' as const, projectAssetId: id },
      };
      await recoverMediaSourcePublications(target, { transitionPermit, lifecyclePermit });
      const claims = await readAssetReadyPublicationClaims(target, lifecyclePermit);
      if (!claims.valid || claims.pending)
        throw new MediaAssetDeletionBlockedError('pending-publication');
      const rawMedia: unknown = await db.get(MEDIA_LIBRARY_STORE, mediaId);
      if (rawMedia !== undefined) {
        const media = parseMediaLibraryEntry(rawMedia);
        if (
          !media ||
          media.id !== mediaId ||
          media.source.kind !== 'project-asset' ||
          media.source.projectAssetId !== id
        )
          throw new MediaAssetDeletionBlockedError('source-unavailable');
        await deleteVideoPreviewCacheMediaRecords(mediaId);
        await deleteMediaAssetWithProjectCascade(
          mediaId,
          [],
          lifecyclePermit,
          media.savedIndependently === false
        );
        return;
      }
      await deleteVideoPreviewCacheMediaRecords(mediaId);
      const physicalDelete = buildPhysicalDeleteOperation([]);
      await runWithIndexedDbMutation(async (database) => {
        const { tx, assetOperationStore } = createProjectDeletionStores(database);
        try {
          await releaseUnpublishedProjectAssets(tx, new Set([id]), physicalDelete);
          if (physicalDelete.assetIds.length > 0) await assetOperationStore.put(physicalDelete);
          await tx.done;
        } catch (error) {
          try {
            tx.abort();
          } catch {
            /* Transaction may already be closed. */
          }
          await tx.done.catch(() => undefined);
          throw error;
        }
      });
      if (physicalDelete.assetIds.length > 0)
        await completePhysicalDeleteOperation(physicalDelete, lifecyclePermit);
    })
  );
}

export type { ProjectAssetPublicationOptions };
