import {
  createDeletionDependencyReader,
  createImageSourceClaimReader,
} from '../media-library/deletion-index';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { runWithLibraryTrashMutation } from './trash';
import { runWithDurableAssetLifecycleLock } from '../infrastructure/mutation-barrier';
import { scenarioAssetPublicationAdapter } from '../scenario/aggregate-mutations';
import { recoverStandaloneAssetPublicationGroups } from '../assets/recovery';
import { recoverMediaSourcePublications } from '../media-library/delete-cascade.recovery';
import { MediaAssetDeletionBlockedError } from '../media-library/deletion-errors';
import { createMaintenanceLog } from './maintenance-log';
import {
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
} from '../infrastructure/indexed-db/core.stores';
import {
  IMAGE_WORKSPACES_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  STORE_NAME,
  VIDEO_PROJECTS_STORE,
} from '../infrastructure/indexed-db/core';
import type { IndexedDbWriteTransaction } from '../infrastructure/indexed-db/core';
import type { MediaLibraryEntry } from '../media-library/contracts';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import {
  DRAFT_EXPIRY_PAGE_SIZE,
  readDraftCandidatePages,
  type DraftCandidate,
} from './draft-candidates';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { parseRecordingEntry } from '../recordings/index.guards';
import type { LocalStoragePolicy } from '../../../contracts/settings';
import { createProjectAssetMediaId } from '../../../features/media-hub/media-id';
import { getDraftRetentionMs } from './policy';
import {
  scenarioChildRelation,
  videoEntryRelation,
  reviewReferencesForMedia,
  reviewWorkspaceUsesMedia,
  sameMediaSource,
} from '../media-library/dependencies';
import { isRetiredVideoProjectRow } from '../projects/read-guards';
import { retireInvalidVideoProjectRow } from '../projects/retirement';
import { parseVideoWorkspace } from '../review-workspaces/parser';
import { repairTemporaryProjectLifecycles } from './project-retention';
import { recordingAssetPublicationAdapter } from '../recordings/asset-publication';
import {
  projectAssetPublicationAdapter,
  projectExportPublicationAdapter,
} from '../projects/asset-publication';
import { imageWorkspacePublicationAdapter } from '../image-aggregates/mutations';

const maintenanceLog = createMaintenanceLog();
interface ExpiryCandidate {
  observed: DraftCandidate;
  retention: number | null;
  publicationBlocked: boolean;
}

type DraftRetentionReason = 'in-use' | 'invalid' | 'publication' | 'recording-protected';

export interface DraftCleanupResult {
  movedCount: number;
  movedIds: string[];
  retainedCount: number;
}

/** Committed moves survive a later failure; callers must not report complete success. */
export class DraftCleanupError extends Error {
  constructor(
    readonly result: DraftCleanupResult,
    cause: unknown
  ) {
    super('Draft cleanup stopped before completion', { cause });
    this.name = 'DraftCleanupError';
  }
}

function isExpired(updatedAt: number, retentionMs: number | null, now: number): boolean {
  return retentionMs !== null && updatedAt <= now - retentionMs;
}

async function recoverDraftSnapshot(entry: DraftCandidate): Promise<boolean> {
  try {
    await recoverMediaSourcePublications(entry);
    return true;
  } catch (error) {
    if (error instanceof MediaAssetDeletionBlockedError && error.reason === 'pending-publication')
      return false;
    throw error;
  }
}

export async function cleanupDrafts(args: {
  policy: LocalStoragePolicy;
  includeUnexpired?: boolean;
  signal?: AbortSignal;
  now?: number;
}): Promise<DraftCleanupResult> {
  const empty = { movedCount: 0, movedIds: [], retainedCount: 0 };
  if (args.signal?.aborted) return empty;
  await recoverStandaloneAssetPublicationGroups(
    [
      [recordingAssetPublicationAdapter],
      [projectAssetPublicationAdapter, projectExportPublicationAdapter],
      [imageWorkspacePublicationAdapter],
      [scenarioAssetPublicationAdapter],
    ],
    undefined,
    args.signal
  );
  if (args.signal?.aborted) return empty;
  const now = args.now ?? Date.now();
  await repairTemporaryProjectLifecycles(args.now, args.signal);
  if (args.signal?.aborted || (!args.includeUnexpired && !args.policy.cleanupEnabled)) return empty;
  const ordinaryRetention = getDraftRetentionMs(args.policy, 'ordinary');
  const videoRetention = getDraftRetentionMs(args.policy, 'video');
  const movedIds: string[] = [];
  let retainedCount = 0;
  const result = (): DraftCleanupResult => ({
    movedCount: movedIds.length,
    movedIds: [...movedIds],
    retainedCount,
  });
  const includeUnexpired = Boolean(args.includeUnexpired);
  const candidates: ExpiryCandidate[] = [];
  const flushCandidates = async () => {
    if (!candidates.length || args.signal?.aborted) return;
    const batch = candidates.splice(0);
    const committed = await runWithLibraryTrashMutation(() =>
      runWithDurableAssetLifecycleLock(() =>
        moveExpiredMediaBatchToTrash(
          batch,
          () => args.now ?? Date.now(),
          includeUnexpired,
          args.signal
        )
      )
    );
    movedIds.push(...committed.movedIds);
    retainedCount += committed.retainedCount;
  };
  try {
    for await (const page of readDraftCandidatePages({
      includeUnexpired,
      now,
      ordinaryRetention,
      videoRetention,
      signal: args.signal,
    })) {
      for (const entry of page) {
        if (args.signal?.aborted) return result();
        const lifecycle = entry.lifecycle;
        if (
          !lifecycle ||
          lifecycle.trashedAt !== undefined ||
          lifecycle.storageClass !== 'temporary'
        )
          continue;
        const recording = entry.source.kind === 'recording';
        const retention = recording ? videoRetention : ordinaryRetention;
        if (!includeUnexpired && !isExpired(lifecycle.updatedAt, retention, now)) continue;
        const publicationBlocked =
          entry.source.kind === 'web-snapshot' && !(await recoverDraftSnapshot(entry));
        if (args.signal?.aborted) return result();
        candidates.push({ observed: entry, retention, publicationBlocked });
        if (candidates.length === DRAFT_EXPIRY_PAGE_SIZE) await flushCandidates();
      }
    }
    await flushCandidates();
  } catch (cause) {
    throw new DraftCleanupError(result(), cause);
  }
  return result();
}

function isReviewMediaIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

function hasDisjointReviewPrimary(raw: unknown, mediaId: string): boolean {
  if (!isRecord(raw) || 'historyEvidence' in raw) return false;
  const version = raw['formatVersion'];
  const supportedVersions = 'historyLength' in raw ? [2, 3, 4, 5, 6, 7] : [1, 2, 3, 4];
  if (typeof version !== 'number' || !supportedVersions.includes(version)) return false;
  const aggregate = raw['aggregateId'];
  const source = raw['sourceMediaId'] === undefined ? aggregate : raw['sourceMediaId'];
  return (
    isReviewMediaIdentity(aggregate) &&
    aggregate !== mediaId &&
    isReviewMediaIdentity(source) &&
    source !== mediaId
  );
}

/** Reuse evidence only inside one transaction that prevents reference writers from committing. */
function createExpiryRetentionReader(tx: IndexedDbWriteTransaction) {
  const readDependencies = createDeletionDependencyReader(tx);
  const readImageClaims = createImageSourceClaimReader(tx);
  const parsedReviews = new WeakMap<object, ReturnType<typeof parseVideoWorkspace>>();
  const projectAssetPrefix = createProjectAssetMediaId('');
  const noScenarioChildren = new Set<string>();
  const newlyRetired = new Set<string>();
  const read = async (
    current: MediaLibraryEntry,
    retirements: Map<string, Record<string, unknown>>
  ): Promise<DraftRetentionReason | null> => {
    if ((await tx.objectStore(IMAGE_WORKSPACES_STORE).get(current.id)) !== undefined)
      return 'in-use';
    const image = await readImageClaims(current.id);
    const canBeImageSource = current.kind === 'image' || current.kind === 'screenshot';
    if (image.linked) return 'in-use';
    if (image.unknown && canBeImageSource) return 'invalid';
    // Older Library mirrors can carry the project asset ID only in their Library key.
    const projectAssetId = current.id.startsWith(projectAssetPrefix)
      ? current.id.slice(projectAssetPrefix.length)
      : undefined;
    const matches = await readDependencies(current, projectAssetId);
    if (matches.target.privateProjectAssetIds?.size) return 'in-use';
    for (const raw of matches.children) {
      const relation = scenarioChildRelation(raw, matches.target);
      if (relation !== 'unrelated') return relation === 'linked' ? 'in-use' : 'invalid';
    }
    const videoTarget = projectAssetId
      ? { ...matches.target, privateProjectAssetIds: new Set([projectAssetId]) }
      : matches.target;
    for (const raw of matches.videos) {
      const id = isRecord(raw) ? raw['id'] : undefined;
      if ((typeof id === 'string' && newlyRetired.has(id)) || isRetiredVideoProjectRow(raw))
        continue;
      const relation = videoEntryRelation(raw, videoTarget, noScenarioChildren);
      if (relation === 'linked') return 'in-use';
      if (relation === 'unrelated') continue;
      const retired = retireInvalidVideoProjectRow(raw);
      if (!retired || typeof id !== 'string') return 'invalid';
      retirements.set(id, retired);
    }
    for (const raw of matches.reviews) {
      if (!raw || typeof raw !== 'object') return 'invalid';
      if (!parsedReviews.has(raw)) parsedReviews.set(raw, parseVideoWorkspace(raw));
      const workspace = parsedReviews.get(raw);
      if (workspace) {
        if (
          workspace.aggregateId === current.id ||
          reviewWorkspaceUsesMedia(workspace, matches.target)
        )
          return 'in-use';
      } else if (
        reviewReferencesForMedia(matches.target).size > 0 ||
        !hasDisjointReviewPrimary(raw, current.id)
      ) {
        // An unreadable history can still retain any eligible auxiliary source.
        return 'invalid';
      }
    }
    return null;
  };
  const retire = async (rows: ReadonlyMap<string, Record<string, unknown>>) => {
    for (const [id, retired] of rows) {
      await tx.objectStore(VIDEO_PROJECTS_STORE).put(retired);
      // Unscoped dependency reads are cached until the expiry transaction ends.
      newlyRetired.add(id);
    }
  };
  return { read, retire };
}

async function moveExpiredMediaBatchToTrash(
  candidates: readonly ExpiryCandidate[],
  clock: () => number,
  includeUnexpired: boolean,
  signal?: AbortSignal
) {
  return runWithIndexedDbMutation(async (db) => {
    const movedIds: string[] = [];
    const retainedByReason = new Map<DraftRetentionReason, number>();
    let retainedCount = 0;
    if (signal?.aborted) return { movedIds, retainedCount };
    const tx = db.transaction(
      [
        MEDIA_LIBRARY_STORE,
        VIDEO_WORKSPACES_STORE,
        VIDEO_WORKSPACE_HISTORY_STORE,
        IMAGE_WORKSPACES_STORE,
        STORE_NAME,
        VIDEO_PROJECTS_STORE,
        PROJECT_ASSETS_STORE,
        SCENARIO_ASSETS_STORE,
      ],
      'readwrite'
    );
    const projectRetention = createExpiryRetentionReader(tx);
    try {
      for (const candidate of candidates) {
        if (signal?.aborted) break;
        const outcome = await moveExpiredMediaToTrash(
          tx,
          candidate,
          clock,
          includeUnexpired,
          projectRetention,
          signal
        );
        if (outcome === 'moved') movedIds.push(candidate.observed.id);
        else if (outcome !== 'skipped') {
          retainedCount++;
          retainedByReason.set(outcome, (retainedByReason.get(outcome) ?? 0) + 1);
        }
      }
      await tx.done;
      // Submit outcomes under this batch's mutation permit, before erasure can complete.
      for (const [code, retained] of retainedByReason)
        void maintenanceLog.append({ operation: 'drafts', code, counts: { retained } });
      if (movedIds.length)
        void maintenanceLog.append({
          operation: 'drafts',
          code: 'moved-to-trash',
          counts: { moved: movedIds.length, retained: retainedCount },
        });
      return { movedIds, retainedCount };
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* The transaction may already be closed. */
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  });
}

async function moveExpiredMediaToTrash(
  tx: IndexedDbWriteTransaction,
  candidate: ExpiryCandidate,
  clock: () => number,
  includeUnexpired: boolean,
  projectRetention: ReturnType<typeof createExpiryRetentionReader>,
  signal?: AbortSignal
): Promise<'moved' | 'skipped' | DraftRetentionReason> {
  const mediaStore = tx.objectStore(MEDIA_LIBRARY_STORE);
  const { observed } = candidate;
  const current = parseMediaLibraryEntry(await mediaStore.get(observed.id));
  if (
    !current ||
    current.lifecycle?.storageClass !== 'temporary' ||
    current.lifecycle.trashedAt !== undefined ||
    (current.source.kind === 'recording') !== (observed.source.kind === 'recording') ||
    (!includeUnexpired && !isExpired(current.lifecycle.updatedAt, candidate.retention, clock()))
  )
    return 'skipped';
  if (
    (includeUnexpired || candidate.publicationBlocked) &&
    (current.lifecycle.updatedAt !== observed.lifecycle?.updatedAt ||
      current.createdAt !== observed.createdAt ||
      current.originalSaveId !== observed.originalSaveId ||
      !sameMediaSource(current.source, observed.source))
  )
    return 'skipped';
  if (candidate.publicationBlocked) return 'publication';
  const retirements = new Map<string, Record<string, unknown>>();
  try {
    const retention = await projectRetention.read(current, retirements);
    if (retention) return retention;
  } catch (error) {
    // The refusal pertains to this candidate. Unscoped invalid evidence is checked for every root.
    if (
      error instanceof MediaAssetDeletionBlockedError &&
      (error.reason === 'invalid-graph' || error.reason === 'source-unavailable')
    )
      return 'invalid';
    throw error;
  }
  const recording =
    current.source.kind === 'recording'
      ? parseRecordingEntry(await tx.objectStore(STORE_NAME).get(current.source.recordingId))
      : null;
  if (
    recording &&
    (recording.lifecycle?.storageClass !== 'temporary' ||
      (!includeUnexpired &&
        !isExpired(recording.lifecycle.updatedAt, candidate.retention, clock())))
  )
    return 'recording-protected';
  if (signal?.aborted) return 'skipped';
  const trashedAt = Math.max(clock(), current.lifecycle.updatedAt + 1);
  await mediaStore.put({ ...current, lifecycle: { ...current.lifecycle, trashedAt } });
  await projectRetention.retire(retirements);
  return 'moved';
}
