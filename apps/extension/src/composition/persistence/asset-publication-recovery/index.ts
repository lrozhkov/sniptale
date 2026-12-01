import { recoverNativeRecordingHistories } from '../recordings/native-history/recovery';
import { retireJournalRecordingEventStages } from '../recordings/recording-events/staging';
import { publishMediaHubLibraryChanged } from '../../../features/media-hub/events';
import {
  confirmAssetObjectFilePresent,
  deleteAssetObject,
  prepareAssetReadyClaimIndex,
  probeAssetObjectIds,
} from '../assets/opfs-store';
import { syncReplicaPublicationAdapter } from '../sync-capture/replica-publication';
import { recordingCursorTrajectoryPublicationAdapter } from '../recordings/telemetry';
import { retireJournalCursorTrajectoryStages } from '../recordings/cursor-trajectory/staging';
import { readAllWorkspaceStorage } from '../review-workspaces/storage';
import { createMaintenanceLog } from '../library-lifecycle/maintenance-log';
import {
  completePhysicalDeleteOperations,
  createPhysicalDeleteAssetOwnershipReader,
  readPhysicalDeleteAuthority,
  type PhysicalDeleteReplayOptions,
  type PhysicalDeleteReplayResult,
} from '../assets/operations';
import {
  createPhysicalDeleteReplayDiagnostics,
  type PhysicalDeleteReplayDiagnostics,
} from '../assets/physical-delete-diagnostics';
import { runStorageStartupPhase } from '../infrastructure/startup-diagnostics';
import { sameMediaSource } from '../media-library/dependencies';
import { readImageSourceClaims } from '../media-library/deletion-index';
import type { DurableAssetLifecyclePermit } from '../infrastructure/mutation-barrier';
import {
  cancelAssetPublication,
  deleteReadyJournal,
  listReadyJournals,
  parseBackupAssetOperation,
  parseArchiveRestoreSession,
  parsePhysicalDeleteAssetOperation,
  completePhysicalDeleteOperation,
  collectQuiescentWritingObjects,
  recoverStandaloneAssetPublications,
  type AssetOperation,
  type PhysicalDeleteAssetOperation,
  type AssetOperationCompensation,
  type ArchiveRestoreSession,
  clearArchiveRestoreCurrentRoot,
  buildPhysicalDeleteOperation,
} from '../assets';
import { parseAssetOwner, parseAssetRef } from '../assets';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { assertMediaSourceReplaceable } from '../projects/source-admission';
import { MediaAssetDeletionBlockedError } from '../media-library/deletion-errors';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import type { MediaDependencyTarget } from '../media-library/dependencies';
import {
  VIDEO_PROJECTS_STORE,
  SCENARIO_ASSETS_STORE,
  IMAGE_WORKSPACES_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
} from '../infrastructure/indexed-db/core';
import {
  ASSET_OPERATIONS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  RECORDING_TELEMETRY_STORE,
  STORE_NAME,
  THUMBNAILS_STORE,
  WEB_SNAPSHOTS_STORE,
  initDB,
} from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import {
  abortIndexedDbMutation,
  readUntilIndexedDbTransactionEnds,
} from '../infrastructure/indexed-db/transaction';
import {
  runWithDurableAssetLifecycleLock,
  runWithDurableAssetOperationRecovery,
  type DurableAssetOperationPermit,
  type PersistenceMutationTransitionPermit,
} from '../infrastructure/mutation-barrier';
import {
  RECORDING_ASSET_OWNER_KIND,
  RECORDING_ASSET_ROLE,
  recordingAssetPublicationAdapter,
} from '../recordings/asset-publication';
import {
  projectAssetPublicationAdapter,
  projectExportPublicationAdapter,
} from '../projects/asset-publication';
import { scenarioAssetPublicationAdapter } from '../scenario/aggregate-mutations';
import { scenarioHtmlPublicationAdapter } from '../scenario/export-artifacts';
import { editorVectorPublicationAdapter } from '../vector-elements';
import { imageWorkspacePublicationAdapter } from '../image-aggregates/mutations';
import { videoProjectWorkspacePublicationAdapter } from '../projects/workspace-commit';
import { webSnapshotPublicationAdapter } from '../web-snapshots/publication';
import { repairWebSnapshotAssetReferences } from '../web-snapshots/retention-repair';
export { auditDurableAssets, collectOrphanAssetObjects } from './audit';
import { collectOrphanAssetObjects } from './audit';

const maintenanceLog = createMaintenanceLog();
const INITIAL_PHYSICAL_DELETE_RETRY_MS = 30_000;
const MAX_PHYSICAL_DELETE_RETRY_MS = 300_000;
const MAX_DELETE_PORTION_OPERATIONS = 16;
const MAX_DELETE_PORTION_CANDIDATES = 32;
// Advisory scheduling only. A new runtime can always recheck the durable queue.
let physicalDeleteRetry: { delayMs: number; at: number } | undefined;

async function restorePreviousRecord(
  store: { put(value: unknown): Promise<unknown> },
  value: unknown
): Promise<void> {
  if (value !== undefined) await store.put(value);
}

type RecoveryTransaction = ReturnType<Awaited<ReturnType<typeof initDB>>['transaction']>;

async function readCompensationMediaTarget(
  tx: RecoveryTransaction,
  item: AssetOperationCompensation
): Promise<MediaDependencyTarget | null> {
  const role = item.ownerRole ?? 'body';
  const sourceId =
    item.nextWebSnapshotId ??
    item.nextProjectAssetId ??
    item.nextProjectExportId ??
    item.nextOwnerId;
  const store = item.nextWebSnapshotId
    ? WEB_SNAPSHOTS_STORE
    : item.nextProjectAssetId
      ? PROJECT_ASSETS_STORE
      : item.nextProjectExportId
        ? PROJECT_EXPORTS_STORE
        : STORE_NAME;
  const raw: unknown = await tx.objectStore(store).get(sourceId);
  const assetField = item.nextWebSnapshotId
    ? role === 'package'
      ? 'packageAssetId'
      : role === 'screenshot'
        ? 'screenshotAssetId'
        : null
    : 'assetId';
  if (!isRecord(raw) || raw['id'] !== sourceId || !assetField || raw[assetField] !== item.assetId)
    return null;
  const media: unknown = await tx.objectStore(MEDIA_LIBRARY_STORE).get(item.nextMediaId);
  const parsedMedia = parseMediaLibraryEntry(media);
  if (media !== undefined && (!parsedMedia || parsedMedia.id !== item.nextMediaId)) return null;
  if ((await tx.objectStore(VIDEO_WORKSPACES_STORE).get(item.nextMediaId)) !== undefined)
    return null;
  let source: MediaDependencyTarget['source'];
  if (item.nextWebSnapshotId) source = { kind: 'web-snapshot', snapshotId: sourceId };
  else if (item.nextProjectAssetId) source = { kind: 'project-asset', projectAssetId: sourceId };
  else if (item.nextProjectExportId) {
    if (typeof raw['projectId'] !== 'string') return null;
    source = { kind: 'project-export', exportId: sourceId, projectId: raw['projectId'] };
  } else source = { kind: 'recording', recordingId: sourceId };
  if (parsedMedia && !sameMediaSource(parsedMedia.source, source)) return null;
  return { id: item.nextMediaId, source };
}

function previousOwnershipReceiptIsValid(item: AssetOperationCompensation): boolean {
  const ownerKind = item.ownerKind ?? 'recording';
  const role = item.ownerRole ?? 'body';
  const previousOwner = item.previousRecords['assetOwnerEntry'];
  const previousRef = item.previousRecords['assetRefEntry'];
  if (previousOwner !== undefined) {
    const owner = parseAssetOwner(previousOwner);
    if (
      !owner ||
      owner.ownerKind !== ownerKind ||
      owner.ownerId !== item.nextOwnerId ||
      owner.role !== role
    )
      return false;
  }
  if (previousRef !== undefined && !parseAssetRef(previousRef)) return false;
  const previousOwners = item.previousRecords['assetOwnerEntries'];
  const previousRefs = item.previousRecords['assetRefEntries'];
  if (
    previousOwners !== undefined &&
    (!Array.isArray(previousOwners) ||
      previousOwners.some((raw) => {
        const owner = parseAssetOwner(raw);
        return !owner || owner.ownerKind !== ownerKind || owner.ownerId !== item.nextOwnerId;
      }))
  )
    return false;
  if (
    previousRefs !== undefined &&
    (!Array.isArray(previousRefs) || previousRefs.some((raw) => !parseAssetRef(raw)))
  )
    return false;
  return true;
}

function currentReceiptOwnerIsExclusive(
  owners: ReadonlyArray<ReturnType<typeof parseAssetOwner>>,
  item: AssetOperationCompensation,
  receiptKeys: ReadonlySet<string>
): boolean {
  const ownerKind = item.ownerKind ?? 'recording';
  const role = item.ownerRole ?? 'body';
  const own = owners.find(
    (owner) =>
      owner?.ownerKind === ownerKind && owner.ownerId === item.nextOwnerId && owner.role === role
  );
  return (
    !!own &&
    own.assetId === item.assetId &&
    !owners.some(
      (owner) =>
        owner?.assetId === item.assetId &&
        !receiptKeys.has(JSON.stringify([owner.ownerKind, owner.ownerId, owner.role]))
    )
  );
}

async function compensationIsStillExclusive(
  tx: RecoveryTransaction,
  operation: AssetOperation
): Promise<boolean> {
  const owners = (await tx.objectStore(ASSET_OWNERS_STORE).getAll()).map(parseAssetOwner);
  if (owners.some((owner) => !owner)) return false;
  const receiptKeys = new Set(
    operation.compensations.map((item) =>
      JSON.stringify([item.ownerKind ?? 'recording', item.nextOwnerId, item.ownerRole ?? 'body'])
    )
  );
  for (const item of operation.compensations) {
    if (
      !currentReceiptOwnerIsExclusive(owners, item, receiptKeys) ||
      !previousOwnershipReceiptIsValid(item)
    )
      return false;
    const currentRef = parseAssetRef(await tx.objectStore(ASSET_REFS_STORE).get(item.assetId));
    if (currentRef?.assetId !== item.assetId) return false;
    const target = await readCompensationMediaTarget(tx, item);
    if (!target) return false;
    const images = await readImageSourceClaims(tx, target.id);
    if (images.linked || images.unknown) return false;
    try {
      await assertMediaSourceReplaceable(target, {
        assets: tx.objectStore(PROJECT_ASSETS_STORE),
        projects: tx.objectStore(VIDEO_PROJECTS_STORE),
        scenarioAssets: tx.objectStore(SCENARIO_ASSETS_STORE),
        videoWorkspaces: { getAll: () => readAllWorkspaceStorage(tx) },
      });
    } catch (error) {
      if (error instanceof MediaAssetDeletionBlockedError) return false;
      throw error;
    }
  }
  return true;
}

async function compensateRestoreOperation(
  operation: AssetOperation,
  lifecyclePermit: DurableAssetLifecyclePermit,
  automatic: boolean,
  signal?: AbortSignal,
  snapshotsQuarantined = false
): Promise<boolean> {
  const compensated: AssetOperationCompensation[] = [];
  const physicalDelete = buildPhysicalDeleteOperation([]);
  let admitted = false;
  await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(
      [
        ASSET_OPERATIONS_STORE,
        ASSET_OWNERS_STORE,
        ASSET_REFS_STORE,
        MEDIA_LIBRARY_STORE,
        PROJECT_ASSETS_STORE,
        PROJECT_EXPORTS_STORE,
        RECORDING_TELEMETRY_STORE,
        STORE_NAME,
        THUMBNAILS_STORE,
        WEB_SNAPSHOTS_STORE,
        VIDEO_PROJECTS_STORE,
        SCENARIO_ASSETS_STORE,
        IMAGE_WORKSPACES_STORE,
        VIDEO_WORKSPACES_STORE,
        VIDEO_WORKSPACE_HISTORY_STORE,
      ],
      'readwrite'
    );
    const operationStore = tx.objectStore(ASSET_OPERATIONS_STORE);
    const current = parseBackupAssetOperation(await operationStore.get(operation.operationId));
    if (!current || current.status === 'committed') {
      await tx.done;
      return;
    }
    if (!(await compensationIsStillExclusive(tx, current))) {
      await tx.done;
      return;
    }
    admitted = true;
    try {
      for (const compensation of [...current.compensations].reverse()) {
        if (compensation.nextWebSnapshotId) {
          await tx.objectStore(WEB_SNAPSHOTS_STORE).delete(compensation.nextWebSnapshotId);
        } else if (compensation.nextProjectAssetId) {
          await tx.objectStore(PROJECT_ASSETS_STORE).delete(compensation.nextProjectAssetId);
        } else if (compensation.nextProjectExportId) {
          await tx.objectStore(PROJECT_EXPORTS_STORE).delete(compensation.nextProjectExportId);
        } else {
          await tx.objectStore(STORE_NAME).delete(compensation.nextOwnerId);
        }
        await tx.objectStore(MEDIA_LIBRARY_STORE).delete(compensation.nextMediaId);
        await tx.objectStore(THUMBNAILS_STORE).delete(compensation.nextMediaId);
        if (
          !compensation.nextProjectAssetId &&
          !compensation.nextProjectExportId &&
          !compensation.nextWebSnapshotId
        ) {
          await tx.objectStore(RECORDING_TELEMETRY_STORE).delete(compensation.nextOwnerId);
        }
        await tx
          .objectStore(ASSET_OWNERS_STORE)
          .delete([
            compensation.ownerKind ?? RECORDING_ASSET_OWNER_KIND,
            compensation.nextOwnerId,
            compensation.ownerRole ?? RECORDING_ASSET_ROLE,
          ]);
        await tx.objectStore(ASSET_REFS_STORE).delete(compensation.assetId);
        const previous = compensation.previousRecords;
        await restorePreviousRecord(tx.objectStore(STORE_NAME), previous['recordingEntry']);
        await restorePreviousRecord(
          tx.objectStore(RECORDING_TELEMETRY_STORE),
          previous['recordingTelemetryEntry']
        );
        await restorePreviousRecord(
          tx.objectStore(PROJECT_EXPORTS_STORE),
          previous['projectExportEntry']
        );
        await restorePreviousRecord(
          tx.objectStore(PROJECT_ASSETS_STORE),
          previous['projectAssetEntry']
        );
        await restorePreviousRecord(
          tx.objectStore(WEB_SNAPSHOTS_STORE),
          previous['webSnapshotEntry']
        );
        await restorePreviousRecord(
          tx.objectStore(MEDIA_LIBRARY_STORE),
          previous['mediaLibraryEntry']
        );
        await restorePreviousRecord(tx.objectStore(THUMBNAILS_STORE), previous['thumbnailEntry']);
        await restorePreviousRecord(tx.objectStore(ASSET_REFS_STORE), previous['assetRefEntry']);
        await restorePreviousRecord(
          tx.objectStore(ASSET_OWNERS_STORE),
          previous['assetOwnerEntry']
        );
        for (const ref of Array.isArray(previous['assetRefEntries'])
          ? previous['assetRefEntries']
          : []) {
          await restorePreviousRecord(tx.objectStore(ASSET_REFS_STORE), ref);
        }
        for (const owner of Array.isArray(previous['assetOwnerEntries'])
          ? previous['assetOwnerEntries']
          : []) {
          await restorePreviousRecord(tx.objectStore(ASSET_OWNERS_STORE), owner);
        }
        compensated.push(compensation);
      }
      await operationStore.put({
        ...current,
        compensations: [],
        status: 'aborted',
        updatedAt: Date.now(),
      });
      physicalDelete.assetIds = [...new Set(compensated.map((item) => item.assetId))];
      if (physicalDelete.assetIds.length) await operationStore.put(physicalDelete);
      await tx.done;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* The transaction may already have aborted. */
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  });
  for (const compensation of compensated) {
    await deleteReadyJournal(compensation.journalId);
  }
  if (physicalDelete.assetIds.length) {
    await replayRecoveryPhysicalDelete(
      physicalDelete,
      lifecyclePermit,
      automatic,
      signal,
      snapshotsQuarantined
    );
  }
  return admitted;
}

async function replayRecoveryPhysicalDelete(
  operation: PhysicalDeleteAssetOperation,
  lifecyclePermit: DurableAssetLifecyclePermit,
  automatic: boolean,
  signal?: AbortSignal,
  snapshotsQuarantined = false
): Promise<void> {
  if (!operation.assetIds.length || snapshotsQuarantined) return;
  if (!automatic) {
    await completePhysicalDeleteOperation(operation, lifecyclePermit, {
      verifyObjectTypeBeforeDelete: true,
    });
    return;
  }
  if (signal?.aborted) return;
  const diagnostics = createPhysicalDeleteReplayDiagnostics(performance.now());
  let failed = true;
  try {
    await replayPendingPhysicalDeletes([operation], lifecyclePermit, diagnostics, {
      isolateRefusals: true,
      ...(signal ? { signal } : {}),
    });
    failed = false;
  } finally {
    const summary = diagnostics.summary(failed);
    if (summary) void maintenanceLog.append(summary);
    diagnostics.appendDetails(maintenanceLog.append);
  }
}

async function precheckWritingAsset(
  assetId: string,
  readOwnership: ReturnType<typeof createPhysicalDeleteAssetOwnershipReader>,
  signal?: AbortSignal
): Promise<'continue' | 'retire-marker' | 'keep-marker'> {
  if (signal?.aborted) return 'keep-marker';
  const ownership = await runWithIndexedDbMutation((db) => readOwnership(db, assetId, signal));
  if (signal?.aborted) return 'keep-marker';
  if (ownership === 'deferred') return 'retire-marker';
  if (ownership === 'pending') return 'keep-marker';
  return 'continue';
}

async function settleUnownedWritingAsset(
  assetId: string,
  lifecyclePermit: DurableAssetLifecyclePermit,
  automatic: boolean,
  signal?: AbortSignal
): Promise<'deleted' | 'retire-marker' | 'keep-marker'> {
  if (signal?.aborted) return 'keep-marker';
  if (!automatic) {
    if (await confirmAssetObjectFilePresent(assetId)) await deleteAssetObject(assetId);
    return 'deleted';
  }
  const diagnostics = createPhysicalDeleteReplayDiagnostics(performance.now());
  let failed = true;
  try {
    const inventory = await diagnostics.measure('opfsMs', () => probeAssetObjectIds([assetId]));
    if (signal?.aborted) {
      failed = false;
      return 'keep-marker';
    }
    if (!inventory.present.length && !inventory.unavailable.length) {
      failed = false;
      return 'deleted';
    }
    const refusal = inventory.refusals[assetId];
    if (inventory.unavailable.length && !refusal) {
      failed = false;
      return 'keep-marker';
    }
    const operation = buildPhysicalDeleteOperation([assetId]);
    diagnostics.inventory([operation]);
    await diagnostics.measure('idbMs', () =>
      runWithIndexedDbMutation((db) => db.put(ASSET_OPERATIONS_STORE, operation))
    );
    const unavailable = inventory.unavailable.length ? new Set(inventory.unavailable) : undefined;
    const replayOptions: PhysicalDeleteReplayOptions = {
      isolateRefusals: true,
      ...(signal ? { signal } : {}),
      ...(refusal ? { unavailableRefusals: new Map([[assetId, refusal]]) } : {}),
    };
    await runStorageStartupPhase('asset-physical-delete-replay', () =>
      completePhysicalDeleteOperations(
        [operation],
        lifecyclePermit,
        diagnostics,
        unavailable,
        replayOptions
      )
    );
    const remaining: unknown = await runWithIndexedDbMutation((db) =>
      db.get(ASSET_OPERATIONS_STORE, operation.operationId)
    );
    failed = false;
    if (remaining === undefined) return 'deleted';
    const parsed = parsePhysicalDeleteAssetOperation(remaining);
    return parsed?.status === 'deferred' ? 'retire-marker' : 'keep-marker';
  } finally {
    const summary = diagnostics.summary(failed);
    if (summary) void maintenanceLog.append(summary);
    diagnostics.appendDetails(maintenanceLog.append);
  }
}

async function deleteOperation(operationId: string): Promise<void> {
  await runWithIndexedDbMutation(async (db) => db.delete(ASSET_OPERATIONS_STORE, operationId));
}

/** Settle absent targets and replay existing bytes before any compensation changes authority. */
async function replayPendingPhysicalDeletes(
  physicalDeletes: readonly PhysicalDeleteAssetOperation[],
  lifecyclePermit: DurableAssetLifecyclePermit,
  diagnostics: PhysicalDeleteReplayDiagnostics,
  options?: PhysicalDeleteReplayOptions
): Promise<PhysicalDeleteReplayResult> {
  if (!physicalDeletes.length) return 'checked';
  diagnostics.inventory(physicalDeletes);
  const inventory = await diagnostics.measure('opfsMs', () =>
    probeAssetObjectIds(
      physicalDeletes.flatMap((operation) => [
        ...operation.assetIds,
        ...(operation.privateSources ?? []).map((source) => source.expectedAssetId),
        ...(operation.vectorDefinitions ?? []).map((source) => source.expectedAssetId),
      ])
    )
  );
  const objects = new Set(inventory.present);
  const unavailable = new Set(inventory.unavailable);
  const unavailableRefusals = new Map(Object.entries(inventory.refusals ?? {}));
  for (const id of unavailable) diagnostics.outcome(id, 'failed');
  if (unavailable.size)
    diagnostics.detail({
      operation: 'physical-delete',
      code: 'delete-failed',
      counts: { failed: unavailable.size },
    });
  const pending: PhysicalDeleteAssetOperation[] = [];
  const absentAssetIdsByOperation = new Map<string, string[]>();
  for (const operation of physicalDeletes) {
    const absentForOperation: string[] = [];
    const assetIds = operation.assetIds.filter((id) => {
      const present = objects.has(id) || unavailable.has(id);
      if (!present) {
        diagnostics.outcome(id, 'absent');
        absentForOperation.push(id);
      }
      return present;
    });
    if (
      assetIds.length ||
      operation.privateSources?.length ||
      operation.vectorDefinitions?.length
    ) {
      if (absentForOperation.length)
        absentAssetIdsByOperation.set(operation.operationId, absentForOperation);
      pending.push({ ...operation, assetIds });
    } else {
      await diagnostics.measure('idbMs', () => deleteOperation(operation.operationId));
      diagnostics.detail({
        operation: 'physical-delete',
        code: 'absent',
        counts: { absent: operation.assetIds.length },
      });
    }
  }
  // No snapshot escapes this batch or crosses compensation/publication graph mutations.
  if (!pending.length) return 'checked';
  const replayOptions: PhysicalDeleteReplayOptions | undefined =
    unavailableRefusals.size || absentAssetIdsByOperation.size
      ? {
          ...options,
          ...(unavailableRefusals.size ? { unavailableRefusals } : {}),
          ...(absentAssetIdsByOperation.size ? { absentAssetIdsByOperation } : {}),
        }
      : options;
  return runStorageStartupPhase('asset-physical-delete-replay', () =>
    completePhysicalDeleteOperations(
      pending,
      lifecyclePermit,
      diagnostics,
      unavailable.size ? unavailable : undefined,
      replayOptions
    )
  );
}

function deleteCandidateCount(raw: unknown): number {
  if (!isRecord(raw) || raw['kind'] !== 'physical-delete' || raw['status'] !== 'pending') return 0;
  return ['privateSources', 'vectorDefinitions', 'assetIds'].reduce((sum, field) => {
    const values = raw[field];
    return sum + (Array.isArray(values) ? values.length : 0);
  }, 0);
}

/** Rewrite queue metadata atomically under the recovery gate, without holding the lifecycle lock. */
async function partitionOversizedDeleteOperation(
  operationId: string,
  signal: AbortSignal
): Promise<string[]> {
  return runWithIndexedDbMutation(async (db) => {
    if (signal.aborted) return [];
    const tx = db.transaction(ASSET_OPERATIONS_STORE, 'readwrite');
    const store = tx.objectStore(ASSET_OPERATIONS_STORE);
    try {
      const raw: unknown = await store.get(operationId);
      const current = parsePhysicalDeleteAssetOperation(raw);
      if (
        !current ||
        current.status !== 'pending' ||
        deleteCandidateCount(raw) <= MAX_DELETE_PORTION_CANDIDATES
      ) {
        await tx.done;
        return current && current.status === 'pending' ? [operationId] : [];
      }

      const operationIds: string[] = [];
      let privateOffset = 0;
      let vectorOffset = 0;
      let assetOffset = 0;
      let left = deleteCandidateCount(current);
      do {
        const privateSources = (current.privateSources ?? []).slice(
          privateOffset,
          privateOffset + MAX_DELETE_PORTION_CANDIDATES
        );
        const vectorCapacity = MAX_DELETE_PORTION_CANDIDATES - privateSources.length;
        const vectorDefinitions = (current.vectorDefinitions ?? []).slice(
          vectorOffset,
          vectorOffset + vectorCapacity
        );
        const assetCapacity = vectorCapacity - vectorDefinitions.length;
        const assetIds = current.assetIds.slice(assetOffset, assetOffset + assetCapacity);
        privateOffset += privateSources.length;
        vectorOffset += vectorDefinitions.length;
        assetOffset += assetIds.length;
        const last = left <= MAX_DELETE_PORTION_CANDIDATES;
        const operation = {
          ...(last ? current : buildPhysicalDeleteOperation(assetIds)),
          assetIds,
          privateSources,
          vectorDefinitions,
        };
        if (last) await store.put(operation);
        else await store.add(operation);
        operationIds.push(operation.operationId);
        left -= MAX_DELETE_PORTION_CANDIDATES;
      } while (left > 0);
      await tx.done;
      return operationIds;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
}

async function readGalleryDeletePortion(
  operationIds: readonly string[],
  start: number
): Promise<{ operations: PhysicalDeleteAssetOperation[]; next: number; oversized?: string }> {
  return runWithIndexedDbMutation((db) => {
    const tx = db.transaction(ASSET_OPERATIONS_STORE, 'readonly');
    return readUntilIndexedDbTransactionEnds(tx, async () => {
      const store = tx.objectStore(ASSET_OPERATIONS_STORE);
      const operations: PhysicalDeleteAssetOperation[] = [];
      const end = Math.min(start + MAX_DELETE_PORTION_OPERATIONS, operationIds.length);
      let remaining = MAX_DELETE_PORTION_CANDIDATES;
      let next = start;
      while (next < end && remaining > 0) {
        const id = operationIds[next]!;
        const raw: unknown = await store.get(id);
        const count = deleteCandidateCount(raw);
        if (count > remaining) {
          if (next === start) return { operations, next, oversized: id };
          break;
        }
        remaining -= count;
        const operation = parsePhysicalDeleteAssetOperation(raw);
        if (operation && operation.status === 'pending') operations.push(operation);
        next++;
      }
      return { operations, next };
    });
  });
}

function rememberPhysicalDeleteResult(
  result: PhysicalDeleteReplayResult,
  automatic: boolean
): void {
  if (result === 'checked') physicalDeleteRetry = undefined;
  if (automatic && result === 'global-refusal') {
    const delayMs = physicalDeleteRetry
      ? Math.min(physicalDeleteRetry.delayMs * 2, MAX_PHYSICAL_DELETE_RETRY_MS)
      : INITIAL_PHYSICAL_DELETE_RETRY_MS;
    physicalDeleteRetry = { delayMs, at: performance.now() + delayMs };
  }
}

function physicalDeleteRetryIsDue(): boolean {
  return !physicalDeleteRetry || performance.now() >= physicalDeleteRetry.at;
}

async function readPendingGalleryDeleteKeys(): Promise<string[]> {
  const startedAt = performance.now();
  try {
    const keys = await runStorageStartupPhase('asset-operation-list', () =>
      runWithIndexedDbMutation((db) =>
        db.getAllKeysFromIndex(ASSET_OPERATIONS_STORE, 'status', 'pending')
      )
    );
    return keys.filter((key) => typeof key === 'string');
  } catch (error) {
    void maintenanceLog.append({
      operation: 'physical-delete',
      code: 'failed',
      idbMs: Math.round(performance.now() - startedAt),
    });
    throw error;
  }
}

async function replayGalleryPhysicalDeletes(signal: AbortSignal): Promise<void> {
  if (signal.aborted || !physicalDeleteRetryIsDue()) return;
  let operationIds = await readPendingGalleryDeleteKeys();
  let next = 0;
  while (next < operationIds.length && !signal.aborted) {
    const lockRequestedAt = performance.now();
    let oversized: string | undefined;
    const result = await runWithDurableAssetLifecycleLock(async (permit) => {
      if (signal.aborted) return 'busy';
      const diagnostics = createPhysicalDeleteReplayDiagnostics(lockRequestedAt);
      let failed = true;
      try {
        const portion = await diagnostics.measure('idbMs', () =>
          readGalleryDeletePortion(operationIds, next)
        );
        next = portion.next;
        oversized = portion.oversized;
        const outcome = signal.aborted
          ? 'busy'
          : await replayPendingPhysicalDeletes(portion.operations, permit, diagnostics, {
              isolateRefusals: true,
              signal,
            });
        failed = false;
        return outcome;
      } finally {
        const summary = diagnostics.summary(failed);
        if (summary) void maintenanceLog.append(summary);
        diagnostics.appendDetails(maintenanceLog.append);
      }
    });
    if (result !== 'checked') {
      rememberPhysicalDeleteResult(result, true);
      return;
    }
    if (oversized && !signal.aborted) {
      const partitions = await partitionOversizedDeleteOperation(oversized, signal);
      operationIds = operationIds.slice(0, next).concat(partitions, operationIds.slice(next + 1));
    }
  }
  if (!signal.aborted) rememberPhysicalDeleteResult('checked', true);
}

async function recoverBackupRestoreOperations(
  lifecyclePermit: DurableAssetLifecyclePermit,
  lockRequestedAt: number,
  automatic: boolean,
  deferDeleteReplay: boolean,
  signal?: AbortSignal,
  snapshotsQuarantined = false
): Promise<void> {
  const diagnostics = createPhysicalDeleteReplayDiagnostics(lockRequestedAt);
  let operations: unknown[];
  let failed = true;
  try {
    operations = await diagnostics.measure('idbMs', () =>
      runStorageStartupPhase('asset-operation-list', () =>
        runWithIndexedDbMutation(async (db) => {
          // A deferred physical intent is not recovery input. Keep the original primary-key order.
          const transaction = db.transaction(ASSET_OPERATIONS_STORE, 'readonly');
          const index = transaction.objectStore(ASSET_OPERATIONS_STORE).index('status');
          const statusRows = Promise.all(
            ['aborted', 'committed', 'completed', 'pending'].map((status) => index.getAll(status))
          );
          const [recoverable] = await Promise.all([statusRows, transaction.done]);
          const rows: unknown[] = recoverable.flat();
          return rows.sort((left, right) => {
            const leftId =
              isRecord(left) && typeof left['operationId'] === 'string' ? left['operationId'] : '';
            const rightId =
              isRecord(right) && typeof right['operationId'] === 'string'
                ? right['operationId']
                : '';
            return leftId < rightId ? -1 : Number(leftId > rightId);
          });
        })
      )
    );
    if (!deferDeleteReplay && (!automatic || physicalDeleteRetryIsDue())) {
      const physicalDeletes = operations.flatMap((raw) => {
        const operation = parsePhysicalDeleteAssetOperation(raw);
        if (!operation || operation.status !== 'pending') return [];
        return [operation];
      });
      const result = await replayPendingPhysicalDeletes(
        physicalDeletes,
        lifecyclePermit,
        diagnostics,
        { isolateRefusals: automatic }
      );
      rememberPhysicalDeleteResult(result, automatic);
    }
    failed = false;
  } finally {
    const summary = diagnostics.summary(failed);
    if (summary) void maintenanceLog.append(summary);
    // Keep the summary within the offscreen Port budget even when detail rows fill it.
    diagnostics.appendDetails(maintenanceLog.append);
  }
  const byId = new Map<string, AssetOperation>();
  const blockedCompensations = new Set<string>();
  const archiveSessions = new Map<string, ArchiveRestoreSession>();
  const archiveSessionsWithAmbiguousJournals = new Set<string>();
  for (const raw of operations) {
    const archiveSession = parseArchiveRestoreSession(raw);
    if (archiveSession) {
      archiveSessions.set(archiveSession.operationId, archiveSession);
      continue;
    }
    const parsedOperation = parseBackupAssetOperation(raw);
    if (!parsedOperation) continue;
    let operation = parsedOperation;
    if (operation.status === 'pending') {
      await runWithIndexedDbMutation(async (db) => {
        const tx = db.transaction(ASSET_OPERATIONS_STORE, 'readwrite');
        await tx.objectStore(ASSET_OPERATIONS_STORE).put({
          ...operation,
          status: 'aborted',
          updatedAt: Date.now(),
        });
        await tx.done;
      });
      operation = { ...operation, status: 'aborted' };
    }
    byId.set(operation.operationId, operation);
    if (operation.status === 'aborted' && operation.compensations.length > 0) {
      if (
        !(await compensateRestoreOperation(
          operation,
          lifecyclePermit,
          automatic,
          signal,
          snapshotsQuarantined
        ))
      )
        blockedCompensations.add(operation.operationId);
    }
  }
  for (const journal of await runStorageStartupPhase(
    'asset-ready-journal-list',
    listReadyJournals
  )) {
    if (!journal.operationId) continue;
    if (blockedCompensations.has(journal.operationId)) continue;
    const operation = byId.get(journal.operationId);
    if (operation?.status === 'committed') {
      await deleteReadyJournal(journal.journalId);
      continue;
    }
    const archiveSession = archiveSessions.get(journal.operationId);
    if (archiveSession) {
      const referenced = await runWithIndexedDbMutation(async (db) =>
        Promise.all(
          journal.assetRefs.map(
            async (ref) =>
              (await db.get(ASSET_REFS_STORE, ref.assetId)) !== undefined ||
              (await db.getAll(ASSET_OWNERS_STORE)).some(
                (raw) => !parseAssetOwner(raw) || parseAssetOwner(raw)?.assetId === ref.assetId
              )
          )
        )
      );
      const rootKey =
        typeof journal.payload === 'object' &&
        journal.payload !== null &&
        'rootKey' in journal.payload &&
        typeof journal.payload.rootKey === 'string'
          ? journal.payload.rootKey
          : null;
      const committed = rootKey !== null && archiveSession.committedRoots.includes(rootKey);
      if (!committed && referenced.some(Boolean)) {
        archiveSessionsWithAmbiguousJournals.add(archiveSession.operationId);
        continue;
      }
      if (journal.domain === 'archive-restore-root') {
        await retireJournalCursorTrajectoryStages(journal.journalId);
        await retireJournalRecordingEventStages(journal.journalId);
      }
      await cancelAssetPublication(journal, lifecyclePermit, {
        reusePendingPhysicalDelete: automatic,
        completePhysicalDelete: (op, activePermit) =>
          replayRecoveryPhysicalDelete(op, activePermit, automatic, signal, snapshotsQuarantined),
      });
      continue;
    }
    const referenced = await runWithIndexedDbMutation(async (db) => {
      const owners = (await db.getAll(ASSET_OWNERS_STORE)).map(parseAssetOwner);
      if (owners.some((owner) => !owner)) return true;
      for (const ref of journal.assetRefs) {
        if (
          (await db.get(ASSET_REFS_STORE, ref.assetId)) !== undefined ||
          owners.some((owner) => owner?.assetId === ref.assetId)
        )
          return true;
      }
      return false;
    });
    if (!referenced) {
      if (journal.domain === 'archive-restore-root') {
        await retireJournalCursorTrajectoryStages(journal.journalId);
        await retireJournalRecordingEventStages(journal.journalId);
      }
      await cancelAssetPublication(journal, lifecyclePermit, {
        reusePendingPhysicalDelete: automatic,
        completePhysicalDelete: (op, activePermit) =>
          replayRecoveryPhysicalDelete(op, activePermit, automatic, signal, snapshotsQuarantined),
      });
    }
  }
  for (const session of archiveSessions.values()) {
    if (
      session.status === 'pending' &&
      session.currentRoot !== null &&
      !archiveSessionsWithAmbiguousJournals.has(session.operationId)
    ) {
      await clearArchiveRestoreCurrentRoot(session.operationId);
    }
  }
  for (const operation of byId.values()) {
    if (operation.status === 'committed') {
      const cleanup = buildPhysicalDeleteOperation(operation.obsoleteAssetIds);
      await runWithIndexedDbMutation(async (db) => {
        const tx = db.transaction(ASSET_OPERATIONS_STORE, 'readwrite');
        try {
          if (cleanup.assetIds.length) await tx.objectStore(ASSET_OPERATIONS_STORE).put(cleanup);
          await tx.objectStore(ASSET_OPERATIONS_STORE).delete(operation.operationId);
          await tx.done;
        } catch (error) {
          try {
            tx.abort();
          } catch {
            /* The transaction may already have aborted. */
          }
          await tx.done.catch(() => undefined);
          throw error;
        }
      });
      if (cleanup.assetIds.length) {
        await replayRecoveryPhysicalDelete(
          cleanup,
          lifecyclePermit,
          automatic,
          signal,
          snapshotsQuarantined
        );
      }
      continue;
    }
    const remaining = await runWithIndexedDbMutation<unknown>(async (db) =>
      Promise.resolve(db.get(ASSET_OPERATIONS_STORE, operation.operationId) as unknown)
    );
    const parsedRemaining = parseBackupAssetOperation(remaining);
    if (parsedRemaining?.status === 'aborted' && parsedRemaining.compensations.length === 0) {
      await deleteOperation(operation.operationId);
    }
  }
}

async function recoverPublications(
  permit: DurableAssetOperationPermit | undefined,
  transitionPermit: PersistenceMutationTransitionPermit | undefined,
  collectOrphans: boolean,
  gallerySignal?: AbortSignal
): Promise<number> {
  if (gallerySignal?.aborted) return 0;
  // Cold database admission reserves the exclusive transition gate; it must settle before
  // the durable operation and lifecycle locks are held or nested IndexedDB mutations would
  // queue it behind this context's own holds.
  const db = await initDB();
  // A failed repair leaves the legacy marker as evidence for the existing fail-closed deletion.
  const snapshotsQuarantined = await repairWebSnapshotAssetReferences(db, gallerySignal).catch(
    () => false
  );
  return runStorageStartupPhase('asset-recovery', () =>
    runWithDurableAssetOperationRecovery(permit, async () => {
      if (gallerySignal?.aborted) return 0;
      await runWithDurableAssetLifecycleLock(async (lifecyclePermit) => {
        if (gallerySignal?.aborted) return;
        await prepareAssetReadyClaimIndex(lifecyclePermit);
      });
      if (gallerySignal && !snapshotsQuarantined) await replayGalleryPhysicalDeletes(gallerySignal);
      if (gallerySignal?.aborted) return 0;
      await runStorageStartupPhase('asset-backup-recovery', () => {
        const lockRequestedAt = performance.now();
        return runWithDurableAssetLifecycleLock(async (lifecyclePermit) => {
          if (gallerySignal?.aborted) return;
          await recoverBackupRestoreOperations(
            lifecyclePermit,
            lockRequestedAt,
            !collectOrphans,
            !!gallerySignal || snapshotsQuarantined,
            gallerySignal,
            snapshotsQuarantined
          );
          if (gallerySignal?.aborted || snapshotsQuarantined) return;
          const readWritingOwnership = createPhysicalDeleteAssetOwnershipReader();
          await runStorageStartupPhase('asset-writing-cleanup', () =>
            collectQuiescentWritingObjects(
              {},
              async (assetId) => {
                const authority = await readPhysicalDeleteAuthority(
                  [assetId],
                  gallerySignal,
                  lifecyclePermit
                );
                const state = authority?.(assetId) ?? 'invalid';
                return state === 'invalid' || state === 'mismatch' ? null : state !== 'unowned';
              },
              lifecyclePermit,
              {
                beforeRetentionCheck: (assetId) =>
                  precheckWritingAsset(assetId, readWritingOwnership, gallerySignal),
                settleUnownedObject: (assetId) =>
                  settleUnownedWritingAsset(
                    assetId,
                    lifecyclePermit,
                    !collectOrphans,
                    gallerySignal
                  ),
                ...(gallerySignal ? { signal: gallerySignal } : {}),
              }
            )
          );
        });
      });
      if (gallerySignal?.aborted) return 0;
      let galleryChanged = false;
      const markGalleryChanged = () => {
        galleryChanged = true;
      };
      const adapters = [
        recordingAssetPublicationAdapter,
        recordingCursorTrajectoryPublicationAdapter,
        projectAssetPublicationAdapter,
        projectExportPublicationAdapter,
        scenarioAssetPublicationAdapter,
        scenarioHtmlPublicationAdapter,
        imageWorkspacePublicationAdapter,
        videoProjectWorkspacePublicationAdapter,
        editorVectorPublicationAdapter,
        webSnapshotPublicationAdapter,
        syncReplicaPublicationAdapter,
      ];
      try {
        const recovered = await runStorageStartupPhase('asset-publication-replay', () =>
          recoverStandaloneAssetPublications(
            gallerySignal
              ? adapters.map((adapter) => ({ ...adapter, onRecovered: markGalleryChanged }))
              : adapters,
            transitionPermit,
            gallerySignal,
            !collectOrphans
              ? {
                  completePhysicalDelete: (op, activePermit) =>
                    replayRecoveryPhysicalDelete(
                      op,
                      activePermit,
                      true,
                      gallerySignal,
                      snapshotsQuarantined
                    ),
                }
              : undefined
          )
        );
        if (gallerySignal?.aborted) return recovered;
        const nativeRecovered = await recoverNativeRecordingHistories(
          transitionPermit,
          gallerySignal
        );
        if (nativeRecovered > 0) markGalleryChanged();
        if (collectOrphans && !snapshotsQuarantined) await collectOrphanAssetObjects();
        return recovered + nativeRecovered;
      } finally {
        if (gallerySignal && galleryChanged) publishMediaHubLibraryChanged('sync', []);
      }
    })
  );
}

/** Preserve the full maintenance behavior for existing explicit recovery consumers. */
export async function recoverAssetPublications(
  permit?: DurableAssetOperationPermit,
  transitionPermit?: PersistenceMutationTransitionPermit
): Promise<number> {
  return recoverPublications(permit, transitionPermit, true);
}

/** Recover durable publication intents without a full orphan sweep on the interactive path. */
export function recoverPendingAssetPublications(gallerySignal?: AbortSignal): Promise<number> {
  return recoverPublications(undefined, undefined, false, gallerySignal);
}
