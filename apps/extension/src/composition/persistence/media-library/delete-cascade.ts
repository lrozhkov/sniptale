import { retainedSequenceSources } from '../review-workspaces/sequence-sources';
import { deleteVideoPreviewCacheMediaRecords } from '../video-preview-cache';
import { readAssetReadyPublicationClaims } from '../assets/opfs-store';
import {
  runWithDurableAssetLifecycleLock,
  runWithPersistenceMutationTransition,
  isActivePersistenceMutationTransitionPermit,
  type PersistenceMutationTransitionPermit,
  type DurableAssetLifecyclePermit,
} from '../infrastructure/mutation-barrier';
import { createDeletionDependencyReader } from './deletion-index';
import type { MediaTrashAdmission } from './contracts';
import {
  captureDeletionInTransaction,
  captureVideoProjectInTransaction,
  readEnabledCaptureProfile,
} from '../sync-capture/capture';
import { captureRootKey, SYNC_CAPTURE_PROFILE_KEY } from '../sync-capture/contracts';
import { parseSyncCaptureRecord } from '../sync-capture/guards';
import { createStrictRecordingTransaction } from '../recordings/recovery/transaction';
import { recoverMediaSourcePublications } from './delete-cascade.recovery';
import { createScenarioProjectStore } from '../scenario/storage';
import { createVideoWorkspaceStore, parseWorkspaceUsage } from '../review-workspaces/storage';
import {
  activeReviewMedia,
  withVideoProjectUsage,
  withReviewWorkspaceUsage,
} from './usage-index-keys';
import { sameMediaSource, videoHistoryUsesMedia } from './dependencies';
import { hasVideoProjectHistoryChanges } from '../projects/history-contracts';
import {
  MediaAssetDeletionBlockedError,
  type MediaAssetGraphDomain,
  PrimaryMediaAssetDeleteError,
  StaleMediaAssetDeletePreviewError,
} from './deletion-errors';
export { StaleMediaAssetDeletePreviewError } from './deletion-errors';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { removeVideoProjectLibrarySources } from '../../../features/video/project/library-source-removal';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import {
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  ASSET_OPERATIONS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  IMAGE_WORKSPACE_IDENTITIES_STORE,
  IMAGE_WORKSPACES_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  PROJECT_EXPORT_INPUTS_STORE,
  WEB_SNAPSHOTS_STORE,
  RECORDING_TELEMETRY_STORE,
  RECORDING_CURSOR_TRAJECTORIES_STORE,
  RECORDING_CURSOR_BLOCKS_STORE,
  RECORDING_EVENTS_STORE,
  NATIVE_TRANSFER_SESSIONS_STORE,
  RECORDING_RECOVERY_SESSIONS_STORE,
  RECORDING_RECOVERY_BLOCKS_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  STORE_NAME,
  THUMBNAILS_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  initDB,
  type IndexedDbWriteTransaction,
} from '../infrastructure/indexed-db/core';
import { buildPhysicalDeleteOperation, completePhysicalDeleteOperation } from '../assets';
import { tryAssetResourceCleanup } from '../assets/resource-sessions';
import { fenceVideoReviewIdentity } from '../review-workspaces/identity';
import { isCollectableProjectOriginal, parseMediaLibraryEntry } from './read-guards';
import { parseVideoProjectEntry } from '../projects/read-guards';
import { parseScenarioAssetEntry, parseScenarioProjectEntry } from '../scenario/read-guards';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { VideoWorkspaceError, isRampWorkspace } from '../review-workspaces/contracts';
import { stripReviewAssetReference } from '../review-workspaces/strip-asset';
import { removeScenarioAssetReferences } from '../scenario/asset-reference-removal';
import { applyScenarioAssetMutations } from '../scenario/aggregate-mutations';
import { tryScenarioResourceCleanup } from '../scenario/resource-sessions';
import type { MediaAssetProjectUsage } from './usage';
import {
  deleteMediaSidecars,
  releaseMediaSource,
  releaseUnpublishedProjectAssets,
} from './delete-cascade.sources';
import {
  mediaProjectAssetKeyAlias,
  withProjectAssetKeyAlias,
  reviewReferencesForMedia,
  scenarioChildUsesMedia,
  scenarioChildIsUnrelated,
  videoEntryIsUnrelated,
  videoProjectIsUnrelatedForAutomaticTrashCleanup,
  videoProjectIsUnrelatedForMediaDeletion,
  videoSourceUsesMedia,
  isVideoPrimaryMediaSource,
  reviewWorkspaceUsesMedia,
  type MediaDependencyTarget,
} from './dependencies';

type CascadeTransaction = IndexedDbWriteTransaction;
type PhysicalDelete = ReturnType<typeof buildPhysicalDeleteOperation>;
type CascadeDatabase = Awaited<
  ReturnType<typeof import('../infrastructure/indexed-db/core').initDB>
>;
type CascadeAdmission =
  | { kind: 'strict' }
  | { kind: 'confirmed-library-deletion' }
  | { kind: 'automatic-trash-cleanup'; candidate: MediaTrashAdmission };

function usageKey(usage: Pick<MediaAssetProjectUsage, 'id' | 'kind'>): string {
  return `${usage.kind}:${usage.id}`;
}

function assertExpectedUsage(
  actual: readonly MediaAssetProjectUsage[],
  expected: readonly MediaAssetProjectUsage[]
): void {
  const actualKeys = actual.map(usageKey).sort();
  const expectedKeys = expected.map(usageKey).sort();
  if (
    actualKeys.length !== expectedKeys.length ||
    actualKeys.some((key, index) => key !== expectedKeys[index])
  )
    throw new StaleMediaAssetDeletePreviewError();
}

/** Commit project detach, library deletion and physical-delete intent as one IDB mutation. */
export async function deleteMediaAssetWithProjectCascade(
  mediaId: string,
  expectedUsage: readonly MediaAssetProjectUsage[],
  lifecyclePermit?: DurableAssetLifecyclePermit,
  projectRetainedOnly = false,
  options: {
    confirmedLibraryDeletion?: boolean;
    automaticTrashAdmission?: MediaTrashAdmission;
    onCommitted?: () => void;
  } = {}
): Promise<void> {
  const physicalDelete = buildPhysicalDeleteOperation([]);
  const scenarioIds = expectedUsage
    .filter((usage) => usage.kind === 'scenario')
    .map((usage) => usage.id)
    .sort();
  let admission: CascadeAdmission = { kind: 'strict' };
  if (!projectRetainedOnly && options.confirmedLibraryDeletion) {
    admission = { kind: 'confirmed-library-deletion' };
  } else if (
    !projectRetainedOnly &&
    options.automaticTrashAdmission !== undefined &&
    expectedUsage.length === 0
  ) {
    admission = { kind: 'automatic-trash-cleanup', candidate: options.automaticTrashAdmission };
  }
  let committed = false;
  await withScenarioLocks(scenarioIds, () =>
    runWithIndexedDbMutation(async (db) => {
      const commit = async () => {
        committed = await commitCascadeTransaction(
          db,
          mediaId,
          expectedUsage,
          physicalDelete,
          undefined,
          projectRetainedOnly,
          admission
        );
      };
      if (projectRetainedOnly) await tryAssetResourceCleanup(commit);
      else await commit();
    })
  );
  if (committed) options.onCommitted?.();
  if (physicalDelete.assetIds.length > 0)
    await completePhysicalDeleteOperation(physicalDelete, lifecyclePermit);
}

/** Compensation and service cleanup may release a source only when no retained consumer adopted it. */
export async function deleteUnreferencedMediaSource(
  target: MediaDependencyTarget,
  options: {
    transitionPermit?: PersistenceMutationTransitionPermit;
    lifecyclePermit?: DurableAssetLifecyclePermit;
  } = {}
): Promise<void> {
  await initDB();
  const remove = (transitionPermit: PersistenceMutationTransitionPermit) =>
    runWithDurableAssetLifecycleLock(async (permit) => {
      await recoverMediaSourcePublications(target, { transitionPermit, lifecyclePermit: permit });
      const claims = await readAssetReadyPublicationClaims(target, permit);
      if (!claims.valid || claims.pending)
        throw new MediaAssetDeletionBlockedError('pending-publication');
      await deleteVideoPreviewCacheMediaRecords(target.id);
      const physicalDelete = buildPhysicalDeleteOperation([]);
      await runWithIndexedDbMutation((db) =>
        commitCascadeTransaction(db, target.id, [], physicalDelete, target)
      );
      if (physicalDelete.assetIds.length)
        await completePhysicalDeleteOperation(physicalDelete, permit);
    }, options.lifecyclePermit);
  if (isActivePersistenceMutationTransitionPermit(options.transitionPermit))
    await remove(options.transitionPermit);
  else await runWithPersistenceMutationTransition(remove);
}

async function withScenarioLocks(
  scenarioIds: readonly string[],
  operation: () => Promise<void>
): Promise<void> {
  if (scenarioIds.length === 0) return operation();
  const result = await tryScenarioResourceCleanup(scenarioIds, async () => {
    await operation();
    return true;
  });
  if (result === undefined) throw new MediaAssetDeletionBlockedError('scenario-busy');
}

function requireVerifiedGraphEntries<T>(
  raw: readonly unknown[],
  parse: (value: unknown) => T | null,
  domain: MediaAssetGraphDomain,
  proveUnrelated: (value: unknown) => boolean
): T[] {
  const verified: T[] = [];
  for (const value of raw) {
    const entry = parse(value);
    if (entry) verified.push(entry);
    else if (!proveUnrelated(value))
      throw new MediaAssetDeletionBlockedError('invalid-graph', domain);
  }
  return verified;
}

async function loadCascadeGraph(
  tx: CascadeTransaction,
  mediaId: string,
  expectedSource: MediaDependencyTarget | undefined,
  admission: CascadeAdmission
) {
  const raw: unknown = await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId);
  const current = parseMediaLibraryEntry(raw);
  if (
    admission.kind === 'automatic-trash-cleanup' &&
    (current?.lifecycle?.trashedAt !== admission.candidate.trashedAt ||
      current.originalSaveId !== admission.candidate.originalSaveId)
  )
    throw new StaleMediaAssetDeletePreviewError();
  const media = raw === undefined ? expectedSource : current;
  if (!media) throw new StaleMediaAssetDeletePreviewError();
  if (media.id !== mediaId) throw new MediaAssetDeletionBlockedError('source-unavailable');
  if (expectedSource && !sameMediaSource(media.source, expectedSource.source))
    throw new MediaAssetDeletionBlockedError('source-unavailable');
  const projectAssetAlias =
    admission.kind === 'automatic-trash-cleanup' ? mediaProjectAssetKeyAlias(media) : undefined;
  const matches = await createDeletionDependencyReader(tx, {
    scopeReviewHistoryToPrimary: true,
    reader: readSpeedRamps,
  })(media, projectAssetAlias).catch((error: unknown) => {
    if (error instanceof VideoWorkspaceError && error.code === 'invalid')
      throw new MediaAssetDeletionBlockedError('invalid-graph', 'quick-edit');
    throw error;
  });
  const { target, videos: rawVideo, children: rawChildren, reviews: rawReview } = matches;
  const children = requireVerifiedGraphEntries(
    rawChildren,
    parseScenarioAssetEntry,
    'scenario-asset',
    (value) => scenarioChildIsUnrelated(value, target)
  );
  const scenarioChildren = children.filter((child) => scenarioChildUsesMedia(child, target));
  const scenarioChildIds = new Set(scenarioChildren.map((child) => child.id));
  const scenarioIds = new Set(scenarioChildren.map((child) => child.projectId));
  const rawScenario = await Promise.all(
    [...scenarioIds].map((id) => createScenarioProjectStore(tx).get(id))
  );
  const videoIsUnrelated =
    admission.kind === 'confirmed-library-deletion'
      ? videoProjectIsUnrelatedForMediaDeletion
      : admission.kind === 'automatic-trash-cleanup'
        ? videoProjectIsUnrelatedForAutomaticTrashCleanup
        : videoEntryIsUnrelated;
  const videoTarget = projectAssetAlias ? withProjectAssetKeyAlias(target) : target;
  const videos = requireVerifiedGraphEntries(
    rawVideo,
    parseVideoProjectEntry,
    'video-project',
    (value) => videoIsUnrelated(value, videoTarget, scenarioChildIds)
  );
  if (
    projectAssetAlias &&
    videos.some(
      ({ project, history }) =>
        videoHistoryUsesMedia(history?.sources ?? [], videoTarget, scenarioChildIds) ||
        project.assets.some((asset) =>
          videoSourceUsesMedia(asset.source, videoTarget, scenarioChildIds)
        )
    )
  )
    throw new StaleMediaAssetDeletePreviewError();
  const scenarios = requireVerifiedGraphEntries(
    rawScenario,
    parseScenarioProjectEntry,
    'scenario-project',
    (value) => isRecord(value) && typeof value['id'] === 'string' && !scenarioIds.has(value['id'])
  );
  const externalReferences = reviewReferencesForMedia(target).size > 0;
  const reviews = requireVerifiedGraphEntries(
    rawReview.filter((value) => {
      if (externalReferences || !isRecord(value)) return true;
      // Only a known single-source document can be excluded by its primary ID.
      // An unreadable history can leave just the aggregate ID here.
      const version = value['formatVersion'];
      const image = current?.kind === 'image' || current?.kind === 'screenshot';
      if (
        version === 5 ||
        version === 8 ||
        (!image && version !== 1 && version !== 2 && version !== 3 && version !== 4)
      )
        return true;
      const sourceId =
        value['sourceMediaId'] === undefined ? value['aggregateId'] : value['sourceMediaId'];
      // Exclude only a proven disjoint primary identity; uncertain source evidence must be admitted below.
      return (
        typeof sourceId !== 'string' || !sourceId || sourceId.length > 256 || sourceId === media.id
      );
    }),
    parseWorkspaceUsage,
    'quick-edit',
    () => false
  );
  return { media: { ...media, ...target }, videos, scenarios, scenarioChildren, reviews };
}

async function detachVideoProjects(
  tx: CascadeTransaction,
  graph: Awaited<ReturnType<typeof loadCascadeGraph>>,
  now: number
): Promise<MediaAssetProjectUsage[]> {
  const affected: MediaAssetProjectUsage[] = [];
  const scenarioChildIds = new Set(graph.scenarioChildren.map((child) => child.id));
  for (const entry of graph.videos) {
    if (videoHistoryUsesMedia(entry.history?.sources ?? [], graph.media, scenarioChildIds))
      throw new MediaAssetDeletionBlockedError('retained-history');
    const primary = isVideoPrimaryMediaSource(entry.project, graph.media);
    const sources = entry.project.assets
      .filter((asset) => videoSourceUsesMedia(asset.source, graph.media, scenarioChildIds))
      .map((asset) => asset.source);
    if (!primary && sources.length === 0) continue;
    if (hasVideoProjectHistoryChanges(entry.history))
      throw new MediaAssetDeletionBlockedError('retained-history');
    affected.push({ id: entry.id, kind: 'video', name: entry.project.name, primary });
    if (primary) throw new PrimaryMediaAssetDeleteError();
    const project = removeVideoProjectLibrarySources(entry.project, sources);
    const { historyPublicationId: _publicationId, ...independentEntry } = entry;
    await tx.objectStore(VIDEO_PROJECTS_STORE).put!(
      withVideoProjectUsage({
        ...independentEntry,
        project: { ...project, updatedAt: now },
        updatedAt: now,
        workspaceRevision: (entry.workspaceRevision ?? 0) + 1,
      })
    );
  }
  return affected;
}

async function detachScenarioProjects(
  tx: CascadeTransaction,
  graph: Awaited<ReturnType<typeof loadCascadeGraph>>,
  now: number,
  physicalDelete: PhysicalDelete
): Promise<MediaAssetProjectUsage[]> {
  const affected: MediaAssetProjectUsage[] = [];
  const childIdsByProject = new Map<string, Set<string>>();
  for (const child of graph.scenarioChildren) {
    const ids = childIdsByProject.get(child.projectId) ?? new Set<string>();
    ids.add(child.id);
    childIdsByProject.set(child.projectId, ids);
  }
  for (const entry of graph.scenarios) {
    const childIds = childIdsByProject.get(entry.id);
    if (!childIds?.size) continue;
    affected.push({ id: entry.id, kind: 'scenario', name: entry.project.name, primary: false });
    const next = removeScenarioAssetReferences(entry, childIds, now);
    await createScenarioProjectStore(tx).put(next);
    await applyScenarioAssetMutations(
      tx,
      entry.id,
      { assetDeletes: [...childIds] },
      physicalDelete
    );
  }
  return affected;
}

async function detachReviewWorkspaces(
  tx: CascadeTransaction,
  graph: Awaited<ReturnType<typeof loadCascadeGraph>>,
  now: number
): Promise<MediaAssetProjectUsage[]> {
  const affected: MediaAssetProjectUsage[] = [];
  for (const workspace of graph.reviews) {
    if (activeReviewMedia(workspace).has(graph.media.id)) throw new PrimaryMediaAssetDeleteError();
    if (retainedSequenceSources(workspace).some((item) => item.mediaId === graph.media.id))
      throw new MediaAssetDeletionBlockedError('retained-history');
    const attached = reviewWorkspaceUsesMedia(workspace, graph.media);
    if (!attached) continue;
    affected.push({
      id: workspace.aggregateId,
      kind: 'review',
      name:
        workspace.project?.name ??
        ('filename' in graph.media ? graph.media.filename : graph.media.id),
      primary: false,
    });
    let next = workspace;
    for (const ref of reviewReferencesForMedia(graph.media))
      next = stripReviewAssetReference(next, ref, now);
    await createVideoWorkspaceStore(tx).put(
      isRampWorkspace(next) ? next : withReviewWorkspaceUsage(next)
    );
  }
  return affected;
}

/** A peer may already hold this source as an independent original. */
async function hasSyncedOriginal(tx: CascadeTransaction, mediaId: string): Promise<boolean> {
  const capture = tx.objectStore(SYNC_CAPTURE_STORE);
  const raw: unknown = await capture.get(SYNC_CAPTURE_PROFILE_KEY);
  if (raw === undefined) return false;
  const profile = parseSyncCaptureRecord(raw);
  if (profile?.kind !== 'profile') return true;
  const key = captureRootKey(profile.spaceId, 'media', mediaId);
  return (await capture.get(JSON.stringify(['root-state', key]))) !== undefined;
}

async function commitCascadeTransaction(
  db: CascadeDatabase,
  mediaId: string,
  expectedUsage: readonly MediaAssetProjectUsage[],
  physicalDelete: PhysicalDelete,
  expectedSource?: MediaDependencyTarget,
  projectRetainedOnly = false,
  admission: CascadeAdmission = { kind: 'strict' }
): Promise<boolean> {
  const tx = createStrictRecordingTransaction(db, [
    SYNC_CAPTURE_STORE,
    SYNC_OUTBOX_STORE,
    MEDIA_LIBRARY_STORE,
    VIDEO_PROJECTS_STORE,
    SCENARIO_PROJECTS_STORE,
    SCENARIO_PROJECT_HISTORY_STORE,
    SCENARIO_PROJECT_UNITS_STORE,
    SCENARIO_ASSETS_STORE,
    VIDEO_WORKSPACES_STORE,
    VIDEO_REVIEW_IDENTITIES_STORE,
    VIDEO_WORKSPACE_HISTORY_STORE,
    VIDEO_WORKSPACE_DRAFTS_STORE,
    PROJECT_ASSETS_STORE,
    PROJECT_EXPORTS_STORE,
    PROJECT_EXPORT_INPUTS_STORE,
    WEB_SNAPSHOTS_STORE,
    STORE_NAME,
    RECORDING_TELEMETRY_STORE,
    RECORDING_CURSOR_TRAJECTORIES_STORE,
    RECORDING_CURSOR_BLOCKS_STORE,
    RECORDING_EVENTS_STORE,
    NATIVE_TRANSFER_SESSIONS_STORE,
    RECORDING_RECOVERY_SESSIONS_STORE,
    RECORDING_RECOVERY_BLOCKS_STORE,
    THUMBNAILS_STORE,
    IMAGE_WORKSPACE_IDENTITIES_STORE,
    IMAGE_WORKSPACES_STORE,
    AGGREGATE_PRESENTATIONS_STORE,
    ASSET_REFS_STORE,
    ASSET_OWNERS_STORE,
    ASSET_OPERATIONS_STORE,
  ]);
  try {
    if (
      projectRetainedOnly &&
      (!isCollectableProjectOriginal(
        parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId))
      ) ||
        (await hasSyncedOriginal(tx, mediaId)))
    ) {
      await tx.done;
      return false;
    }
    const graph = await loadCascadeGraph(tx, mediaId, expectedSource, admission);
    const captureProfile = await readEnabledCaptureProfile(tx);
    const currentMedia = parseMediaLibraryEntry(
      await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId)
    );
    const imageNativeRevision =
      currentMedia?.source.kind === 'screenshot' ||
      (currentMedia?.source.kind === 'stored-asset' &&
        (currentMedia.kind === 'image' || currentMedia.kind === 'screenshot'))
        ? (currentMedia.workspaceRevision ?? 0)
        : undefined;
    const now = Date.now();
    const scenarioChildIds = new Set(graph.scenarioChildren.map((child) => child.id));
    const detachedRepresentations = new Set([
      ...(graph.media.privateProjectAssetIds ?? []),
      ...graph.videos.flatMap((entry) =>
        entry.project.assets.flatMap((asset) =>
          asset.source.kind === 'project-asset' &&
          videoSourceUsesMedia(asset.source, graph.media, scenarioChildIds) &&
          (graph.media.source.kind !== 'project-asset' ||
            asset.source.projectAssetId !== graph.media.source.projectAssetId)
            ? [asset.source.projectAssetId]
            : []
        )
      ),
    ]);
    const affectedVideos = await detachVideoProjects(tx, graph, now);
    const affected = [
      ...affectedVideos,
      ...(await detachScenarioProjects(tx, graph, now, physicalDelete)),
      ...(await detachReviewWorkspaces(tx, graph, now)),
    ];
    assertExpectedUsage(affected, expectedUsage);
    if (captureProfile && affected.length !== affectedVideos.length)
      throw new Error('The experimental sync capture does not support this cascade graph.');
    const ownAuxiliaries = await deleteMediaSidecars(tx, mediaId, physicalDelete);
    if (currentMedia?.mimeType.startsWith('video/')) {
      await fenceVideoReviewIdentity(tx, 'original', mediaId);
    }
    for (const id of ownAuxiliaries) detachedRepresentations.add(id);
    if (graph.media.source.kind === 'project-asset')
      detachedRepresentations.delete(graph.media.source.projectAssetId);
    await releaseUnpublishedProjectAssets(tx, detachedRepresentations, physicalDelete);
    await releaseMediaSource(tx, graph.media, physicalDelete);
    physicalDelete.assetIds = [...new Set(physicalDelete.assetIds)];
    if (physicalDelete.assetIds.length > 0)
      await tx.objectStore(ASSET_OPERATIONS_STORE).put(physicalDelete);
    if (captureProfile && !projectRetainedOnly) {
      for (const entry of affectedVideos) await captureVideoProjectInTransaction(tx, entry.id);
      await captureDeletionInTransaction(tx, 'media', mediaId, 'local-edit', imageNativeRevision);
    }
    await tx.done;
    return true;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* Transaction may already be closed. */
    }
    await tx.done.catch(() => undefined);
    throw error;
  }
}
