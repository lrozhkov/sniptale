import {
  EDITOR_VECTOR_OWNER_KIND,
  parseEditorVectorBacking,
  isEditorVectorItem,
  editorVectorItemHasMembership,
  isEditorVectorMember,
  isEditorVectorCollection,
  isEditorVectorLibraryRow,
} from '../vector-elements/contracts';
import {
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  EDITOR_VECTOR_LIBRARY_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import type { IndexedDbWriteTransaction } from '../infrastructure/indexed-db/core';
import {
  classifyPhysicalDeleteRefusal,
  parseAssetOwner,
  parseAssetRef,
  parsePhysicalDeleteAssetOperation,
} from './guards';
import { ROW_REFERENCE_INDEX } from '../infrastructure/indexed-db/row-index-contract';
import {
  deferredPhysicalDeleteReferenceKey,
  pendingPhysicalDeleteReferenceKey,
} from './retention-index-projection';
import type { collectDurableAssetSnapshot } from './retention-authority';
import type { AssetReadyJournal } from './contracts';
import { readyJournalClaimsAsset } from './retention-claims';
import { parseSyncCaptureRecord } from '../sync-capture/guards';
import { parseSyncConnectionIdentity } from '../remote-connection/model';
import { checkSyncConnectionAdmission } from '../remote-connection/store';
import {
  SYNC_CAPTURE_STORE,
  SYNC_CONNECTION_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { runWithPersistenceMutationPermit } from '../infrastructure/mutation-barrier';
import { createMaintenanceLog } from '../library-lifecycle/maintenance-log';
import type {
  MaintenanceLogCode,
  MaintenanceLogInput,
} from '../library-lifecycle/maintenance-log-model';
import { runStorageStartupPhase } from '../infrastructure/startup-diagnostics';
import { ASSET_OPERATIONS_STORE, initDB } from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import {
  confirmAssetObjectFilePresent,
  deleteAssetObject,
  isTargetedObjectFailure,
  readAssetReadyClaims,
  readWritingAssetIds,
} from './opfs-store';
import {
  runWithDurableAssetLifecycleLock,
  runWithPersistenceMutationTransition,
  type DurableAssetLifecyclePermit,
} from '../infrastructure/mutation-barrier';
import { parseArchiveRestoreSession, parseBackupAssetOperation } from './guards';
import type {
  AssetOperation,
  AssetOperationCompensation,
  AssetOperationStatus,
  PhysicalDeleteAssetOperation,
  PhysicalDeleteRefusal,
  PhysicalDeleteRefusalReason,
  ArchiveRestoreSession,
  ArchiveRestoreStrategy,
} from './contracts';
import { collectTargetAssetSnapshot } from './retention-index';
import { isInvalidReadyClaimError } from './ready-claim-index';
export { collectBackupRollbackAssetIds, readyJournalClaimsAsset } from './retention-claims';
import { mergeArchiveRestoreChildIdMap } from './restore-child-ids';
import { releaseExpiredPrivateSources } from './private-source-retention';
import { tryAssetResourceCleanup } from './resource-sessions';
import {
  measurePhysicalDeletePhase,
  type PhysicalDeleteReplayDiagnostics,
} from './physical-delete-diagnostics';

const maintenanceLog = createMaintenanceLog();

function reportPhysicalDelete(
  input: MaintenanceLogInput,
  diagnostics?: PhysicalDeleteReplayDiagnostics
): void {
  if (diagnostics) diagnostics.detail(input);
  else void maintenanceLog.append(input);
}

async function observeReadyClaims(
  read: () => ReturnType<typeof readAssetReadyClaims>,
  diagnostics?: PhysicalDeleteReplayDiagnostics
) {
  try {
    const ready = await measurePhysicalDeletePhase(diagnostics, 'opfsMs', read);
    diagnostics?.issue(undefined, ready.invalidReason);
    return ready;
  } catch (error) {
    if (diagnostics && isInvalidReadyClaimError(error))
      diagnostics.issue(undefined, 'opfs-inconsistent-ready-claim');
    throw error;
  }
}

async function readPhysicalDeleteReleaseState(
  ids: readonly string[],
  permit: DurableAssetLifecyclePermit,
  diagnostics?: PhysicalDeleteReplayDiagnostics
) {
  const snapshot = await measurePhysicalDeletePhase(diagnostics, 'idbMs', () =>
    runWithIndexedDbMutation((db) => collectTargetAssetSnapshot(db, ids))
  );
  diagnostics?.issue(snapshot.authorityIssue);
  if (snapshot.authorityIssue?.reason === 'idb-unknown-references') return null;
  const ready = await observeReadyClaims(() => readAssetReadyClaims(ids, permit), diagnostics);
  return { snapshot, ready };
}

interface ArchiveRestoreSessionStore {
  get(operationId: string): Promise<unknown>;
  put(value: ArchiveRestoreSession): Promise<unknown>;
}

function createOperationId(): string {
  if (typeof crypto.randomUUID !== 'function')
    throw new Error('Secure operation IDs are unavailable.');
  return crypto.randomUUID();
}

export function buildPhysicalDeleteOperation(assetIds: string[]): PhysicalDeleteAssetOperation {
  const now = Date.now();
  return {
    operationId: createOperationId(),
    kind: 'physical-delete',
    status: 'pending',
    createdAt: now,
    updatedAt: now,
    assetIds: [...new Set(assetIds)],
  };
}

/** Complete a single intent through the same locked replay owner as recovery batches. */
export async function completePhysicalDeleteOperation(
  operation: PhysicalDeleteAssetOperation,
  lifecyclePermit?: DurableAssetLifecyclePermit,
  options?: Pick<
    PhysicalDeleteReplayOptions,
    'isolateRefusals' | 'signal' | 'verifyObjectTypeBeforeDelete'
  >
): Promise<void> {
  await completePhysicalDeleteOperations(
    [operation],
    lifecyclePermit,
    undefined,
    undefined,
    options
  );
}

export type PhysicalDeleteReplayResult = 'checked' | 'busy' | 'global-refusal';

export interface PhysicalDeleteReplayOptions {
  absentAssetIdsByOperation?: ReadonlyMap<string, readonly string[]>;
  isolateRefusals?: boolean;
  signal?: AbortSignal;
  unavailableRefusals?: ReadonlyMap<string, PhysicalDeleteRefusalReason>;
  verifyObjectTypeBeforeDelete?: boolean;
}

type PhysicalDeleteAssetOwnership = 'deferred' | 'pending' | 'none';

interface LegacyDeleteClaims {
  assetIds?: ReadonlySet<string>;
}

function collectPendingPhysicalDeleteAssetIds(rows: readonly unknown[]): Set<string> {
  const claimed = new Set<string>();
  for (const raw of rows) {
    const operation = parsePhysicalDeleteAssetOperation(raw);
    if (!operation || operation.status !== 'pending') continue;
    for (const id of operation.assetIds) claimed.add(id);
    for (const source of operation.privateSources ?? []) claimed.add(source.expectedAssetId);
    for (const definition of operation.vectorDefinitions ?? []) {
      claimed.add(definition.expectedAssetId);
    }
  }
  return claimed;
}

async function inspectPhysicalDeleteAssetOwnership(
  db: Pick<Awaited<ReturnType<typeof initDB>>, 'getKeyFromIndex' | 'transaction'>,
  assetIds: readonly string[],
  signal?: AbortSignal,
  limit?: number,
  {
    checkDeferred = true,
    legacyClaims = {},
  }: {
    checkDeferred?: boolean;
    legacyClaims?: LegacyDeleteClaims;
  } = {}
): Promise<{ ownership: Map<string, PhysicalDeleteAssetOwnership>; unowned: string[] }> {
  const ownership = new Map<string, PhysicalDeleteAssetOwnership>();
  const unowned: string[] = [];
  if (!assetIds.length || signal?.aborted) return { ownership, unowned };
  const max = limit ?? assetIds.length;
  const anyDeferred = checkDeferred
    ? await db.getKeyFromIndex(ASSET_OPERATIONS_STORE, 'status', 'deferred')
    : undefined;
  if (signal?.aborted) return { ownership, unowned };
  const anyPending = await db.getKeyFromIndex(ASSET_OPERATIONS_STORE, 'status', 'pending');
  if (signal?.aborted) return { ownership, unowned };
  if (anyDeferred === undefined && anyPending === undefined) {
    const selected = assetIds.slice(0, max);
    for (const id of selected) ownership.set(id, 'none');
    return { ownership, unowned: selected };
  }
  const tx = db.transaction([ASSET_OPERATIONS_STORE], 'readonly');
  void tx.done.catch(() => undefined);
  try {
    const store = tx.objectStore(ASSET_OPERATIONS_STORE);
    const refIndex = store.index(ROW_REFERENCE_INDEX);
    const readLegacyPendingAssetIds = async (): Promise<ReadonlySet<string>> => {
      if (legacyClaims.assetIds !== undefined) return legacyClaims.assetIds;
      // Older pending rows can lack the asset key. Read their claims once per cleanup sweep.
      const pendingRows = await store.index('status').getAll('pending');
      legacyClaims.assetIds = collectPendingPhysicalDeleteAssetIds(pendingRows);
      return legacyClaims.assetIds;
    };
    for (const id of assetIds) {
      if (signal?.aborted) break;
      if (anyPending !== undefined) {
        const pendingKey = await refIndex.getKey(pendingPhysicalDeleteReferenceKey(id));
        if (pendingKey !== undefined) {
          ownership.set(id, 'pending');
          continue;
        }
      }
      if (anyDeferred !== undefined) {
        const deferredKey = await refIndex.getKey(deferredPhysicalDeleteReferenceKey(id));
        if (deferredKey !== undefined) {
          ownership.set(id, 'deferred');
          continue;
        }
      }
      if (anyPending !== undefined) {
        const legacyPending = await readLegacyPendingAssetIds();
        if (signal?.aborted) break;
        if (legacyPending.has(id)) {
          ownership.set(id, 'pending');
          continue;
        }
      }
      ownership.set(id, 'none');
      unowned.push(id);
      if (unowned.length >= max) break;
    }
    await tx.done;
    return { ownership, unowned };
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* Native transaction may already be closed. */
    }
    await tx.done.catch(() => undefined);
    throw error;
  }
}

/** Reuse legacy claims within one writing-marker sweep under the lifecycle lock. */
export function createPhysicalDeleteAssetOwnershipReader() {
  const legacyClaims: LegacyDeleteClaims = {};
  return async (
    db: Pick<Awaited<ReturnType<typeof initDB>>, 'getKeyFromIndex' | 'transaction'>,
    assetId: string,
    signal?: AbortSignal
  ): Promise<PhysicalDeleteAssetOwnership> => {
    const { ownership } = await inspectPhysicalDeleteAssetOwnership(db, [assetId], signal, 1, {
      legacyClaims,
    });
    return ownership.get(assetId) ?? 'none';
  };
}

/** Bounded lookup over ROW_REFERENCE_INDEX + pending fallback; never scans deferred rows. */
export async function filterUnownedPhysicalDeleteAssetIds(
  db: Pick<Awaited<ReturnType<typeof initDB>>, 'getKeyFromIndex' | 'transaction'>,
  assetIds: readonly string[],
  signal?: AbortSignal,
  limit?: number
): Promise<string[]> {
  return (await inspectPhysicalDeleteAssetOwnership(db, assetIds, signal, limit)).unowned;
}

/** An earlier pending intent owns removal after a retried journal unlink. */
export async function skipPendingPhysicalDeleteAssetIds(
  db: Pick<Awaited<ReturnType<typeof initDB>>, 'getKeyFromIndex' | 'transaction'>,
  assetIds: readonly string[]
): Promise<string[]> {
  const { unowned } = await inspectPhysicalDeleteAssetOwnership(
    db,
    assetIds,
    undefined,
    undefined,
    {
      checkDeferred: false,
    }
  );
  return unowned;
}

/** Explicitly recheck fresh authority and retry one deferred physical-delete intent by ID. */
export async function retryDeferredPhysicalDeleteOperation(
  operationId: string,
  lifecyclePermit?: DurableAssetLifecyclePermit
): Promise<PhysicalDeleteReplayResult> {
  await initDB();
  return runWithDurableAssetLifecycleLock<PhysicalDeleteReplayResult>(async (activePermit) => {
    const raw: unknown = await runWithIndexedDbMutation((db) =>
      db.get(ASSET_OPERATIONS_STORE, operationId)
    );
    const current = parsePhysicalDeleteAssetOperation(raw);
    if (!current || current.status !== 'deferred') return 'checked';
    return completePhysicalDeleteOperations([current], activePermit, undefined, undefined, {
      verifyObjectTypeBeforeDelete: true,
    });
  }, lifecyclePermit);
}

function hasPendingLogicalRelease(operation: PhysicalDeleteAssetOperation): boolean {
  return Boolean(operation.privateSources?.length || operation.vectorDefinitions?.length);
}

/** A logical release can change the graph and invalidate ownership evidence for later intents. */
function collectReplayAuthorityAssetIds(
  operations: readonly PhysicalDeleteAssetOperation[],
  index: number,
  current: PhysicalDeleteAssetOperation,
  canCheck: (id: string) => boolean
): string[] {
  const ids = new Set(current.assetIds.filter(canCheck));
  for (let nextIndex = index + 1; nextIndex < operations.length; nextIndex += 1) {
    const next = operations[nextIndex]!;
    if (hasPendingLogicalRelease(next)) break;
    for (const id of next.assetIds) if (canCheck(id)) ids.add(id);
  }
  return [...ids];
}

/** Reuse validation only while the lifecycle lock prevents ownership changes between intents. */
export async function completePhysicalDeleteOperations(
  operations: readonly PhysicalDeleteAssetOperation[],
  lifecyclePermit?: DurableAssetLifecyclePermit,
  diagnostics?: PhysicalDeleteReplayDiagnostics,
  unavailableAssetIds?: ReadonlySet<string>,
  options?: PhysicalDeleteReplayOptions
): Promise<PhysicalDeleteReplayResult> {
  if (!operations.length) return 'checked';
  if (options?.signal?.aborted) return 'busy';
  if (!(await tryAssetResourceCleanup(async () => true))) return 'busy';
  await initDB();
  return runWithDurableAssetLifecycleLock<PhysicalDeleteReplayResult>(async (activePermit) => {
    const canCheck = (id: string) =>
      !unavailableAssetIds?.has(id) ||
      Boolean(
        options?.isolateRefusals && !options.signal?.aborted && options.unavailableRefusals?.has(id)
      );
    let authority: Awaited<ReturnType<typeof readPhysicalDeleteAuthority>> | undefined;
    let globalRefusal = false;
    let busy = false;
    let physicalFailure: PhysicalDeleteFailure | undefined;
    for (const [index, operation] of operations.entries()) {
      if (options?.signal?.aborted) {
        busy = true;
        break;
      }
      // Probe only: never hold the reader gate across nested retirement or metadata mutation.
      if (!(await tryAssetResourceCleanup(async () => true))) {
        busy = true;
        break;
      }
      let admitted = operation;
      if (operation.privateSources?.length) {
        const checked = await tryAssetResourceCleanup(async () => {
          const ids = (operation.privateSources ?? []).map((source) => source.expectedAssetId);
          const state = await readPhysicalDeleteReleaseState(ids, activePermit, diagnostics);
          if (!state) return null;
          const { snapshot, ready } = state;
          if (!ready.valid) return operation;
          return measurePhysicalDeletePhase(diagnostics, 'idbMs', () =>
            releaseExpiredPrivateSources(operation, snapshot, ready.journals, ready.assetIds)
          );
        });
        globalRefusal ||= checked === null;
        busy ||= checked === undefined;
        admitted = checked ?? operation;
        if (checked && diagnostics)
          for (const source of checked.privateSources ?? [])
            diagnostics.retainPending(source.expectedAssetId);
        // Logical mutation invalidates a previous projection; a busy reader needs no graph scan.
        authority = undefined;
      }
      if (admitted.vectorDefinitions?.length) {
        const checked = await tryAssetResourceCleanup(async () => {
          const ids = (admitted.vectorDefinitions ?? []).map((entry) => entry.expectedAssetId);
          const state = await readPhysicalDeleteReleaseState(ids, activePermit, diagnostics);
          if (!state) return null;
          const { snapshot, ready } = state;
          if (!ready.valid) return admitted;
          return measurePhysicalDeletePhase(diagnostics, 'idbMs', () =>
            releaseRetiredEditorVectorDefinitions(
              admitted,
              snapshot,
              ready.journals,
              ready.assetIds
            )
          );
        });
        globalRefusal ||= checked === null;
        busy ||= checked === undefined;
        admitted = checked ?? admitted;
        if (checked && diagnostics)
          for (const definition of checked.vectorDefinitions ?? [])
            diagnostics.retainPending(definition.expectedAssetId);
        authority = undefined;
      }
      const presentAssetIds = unavailableAssetIds
        ? admitted.assetIds.filter((id) => !unavailableAssetIds.has(id))
        : admitted.assetIds;
      const refusedProbeIds =
        options?.isolateRefusals &&
        !options.signal?.aborted &&
        unavailableAssetIds &&
        options.unavailableRefusals
          ? admitted.assetIds.filter(
              (id) => unavailableAssetIds.has(id) && options.unavailableRefusals!.has(id)
            )
          : [];
      const hasTransientUnavailable =
        admitted.assetIds.length !== presentAssetIds.length + refusedProbeIds.length;
      const checkedAssetIds = [...presentAssetIds, ...refusedProbeIds];
      if (!checkedAssetIds.length) {
        if (!hasTransientUnavailable && !hasPendingLogicalRelease(admitted))
          await finishPhysicalDelete(admitted, [], false, diagnostics, options);
        continue;
      }
      if (authority === undefined)
        authority = await readPhysicalDeleteAuthority(
          collectReplayAuthorityAssetIds(operations, index, admitted, canCheck),
          options?.signal,
          activePermit,
          diagnostics
        );
      if (authority === null) {
        globalRefusal = true;
        reportRetainedAssets(checkedAssetIds, null, diagnostics);
        continue;
      }
      const currentAuthority = authority;
      const unownedToDelete = presentAssetIds.filter((id) => currentAuthority(id) === 'unowned');
      const probeTerminalRefused = refusedProbeIds.flatMap((id) =>
        currentAuthority(id) === 'unowned'
          ? [{ id, reason: options!.unavailableRefusals!.get(id)! }]
          : []
      );
      const adoptedIds = checkedAssetIds.filter((id) => currentAuthority(id) === 'adopted');
      const retained = checkedAssetIds.filter(
        (id) => !['unowned', 'adopted'].includes(currentAuthority(id))
      );
      const deferred =
        hasTransientUnavailable || retained.length > 0 || hasPendingLogicalRelease(admitted);
      reportRetainedAssets(checkedAssetIds, currentAuthority, diagnostics);
      const absentIds = options?.absentAssetIdsByOperation?.get(admitted.operationId);
      const failure = await finishPhysicalDelete(admitted, unownedToDelete, deferred, diagnostics, {
        ...options,
        ...(absentIds ? { absentIds } : {}),
        adoptedIds,
        probeTerminalRefused,
      });
      physicalFailure ??= failure;
      if (options?.signal?.aborted) {
        busy = true;
        break;
      }
    }
    if (physicalFailure) throw physicalFailure.error;
    if (globalRefusal) return 'global-refusal';
    return busy ? 'busy' : 'checked';
  }, lifecyclePermit);
}

/** Caller holds candidate object locks; validate, journal and delete under one lifecycle hold. */
export async function deleteOrphanAssetObjectBatch(
  candidates: readonly string[],
  signal: AbortSignal,
  lifecyclePermit: DurableAssetLifecyclePermit
): Promise<void> {
  if (!candidates.length || signal.aborted) return;
  await runWithDurableAssetLifecycleLock(async (activePermit) => {
    const activeCandidates = await runWithIndexedDbMutation((db) =>
      filterUnownedPhysicalDeleteAssetIds(db, candidates, signal)
    );
    if (signal.aborted || !activeCandidates.length) return;
    const authority = await readPhysicalDeleteAuthority(activeCandidates, signal, activePermit);
    reportRetainedAssets(activeCandidates, authority);
    const unowned = activeCandidates.filter((id) => authority?.(id) === 'unowned');
    if (signal.aborted || !unowned.length) return;
    const writing = new Set(await readWritingAssetIds(unowned));
    if (signal.aborted) return;
    const ids = unowned.filter((id) => !writing.has(id));
    if (!ids.length) return;
    const operation = buildPhysicalDeleteOperation(ids);
    await runWithIndexedDbMutation(async (db) => {
      if (!signal.aborted) await db.put(ASSET_OPERATIONS_STORE, operation);
    });
    // Cancellation after commit cannot abandon intent; finish or retain it for replay on failure.
    if (signal.aborted) return;
    const failure = await finishPhysicalDelete(operation, ids, false, undefined, {
      isolateRefusals: true,
      signal,
    });
    if (failure) throw failure.error;
  }, lifecyclePermit);
}

/** Read native retention authority. A null result refuses every candidate in the snapshot. */
export async function readPhysicalDeleteAuthority(
  assetIds: readonly string[],
  signal?: AbortSignal,
  lifecyclePermit?: DurableAssetLifecyclePermit,
  diagnostics?: PhysicalDeleteReplayDiagnostics
) {
  const candidates = new Set(assetIds);
  const snapshot = await measurePhysicalDeletePhase(diagnostics, 'idbMs', () =>
    runWithIndexedDbMutation((db) =>
      runStorageStartupPhase('asset-retention-snapshot', () =>
        collectTargetAssetSnapshot(db, candidates, signal)
      )
    )
  );
  diagnostics?.issue(snapshot.authorityIssue);
  if (snapshot.authorityIssue?.reason === 'idb-unknown-references') return null;
  const ready = await observeReadyClaims(
    () =>
      runStorageStartupPhase('asset-ready-journal-list', () =>
        readAssetReadyClaims(candidates, lifecyclePermit)
      ),
    diagnostics
  );
  const refs = new Set(snapshot.refs.map((entry) => entry.assetId));
  const owners = new Set(snapshot.owners.map((entry) => entry.assetId));
  const projected = new Set(snapshot.expectedOwners.map((entry) => entry.assetId));
  return (
    id: string
  ): 'unowned' | 'adopted' | 'invalid' | 'mismatch' | 'referenced' | 'rollback' | 'publication' => {
    if (!candidates.has(id) || !snapshot.authorityValid || !ready.valid) return 'invalid';
    if (refs.has(id) !== owners.has(id)) return 'mismatch';
    if (owners.has(id)) return 'adopted';
    if (projected.has(id)) return 'referenced';
    if (snapshot.protectedRollbackAssetIds.has(id)) return 'rollback';
    if (snapshot.protectedSyncCaptureAssetIds.has(id)) return 'publication';
    if (ready.assetIds.has(id)) return 'publication';
    return 'unowned';
  };
}

function reportRetainedAssets(
  ids: readonly string[],
  authority: Awaited<ReturnType<typeof readPhysicalDeleteAuthority>>,
  diagnostics?: PhysicalDeleteReplayDiagnostics
): void {
  const reasons = new Map<MaintenanceLogCode, number>();
  for (const id of ids) {
    const reason = authority?.(id) ?? 'invalid';
    if (reason !== 'unowned') {
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      diagnostics?.outcome(id, 'retained');
    }
  }
  for (const [code, count] of reasons)
    reportPhysicalDelete(
      { operation: 'physical-delete', code, counts: { retained: count } },
      diagnostics
    );
}

interface PhysicalDeleteFailure {
  error: unknown;
}

/** Isolate only terminal local refusals under fresh IDB state without resurrecting settled rows. */
async function isolatePhysicalDeleteRefusal(
  operation: Pick<PhysicalDeleteAssetOperation, 'operationId' | 'createdAt' | 'updatedAt'>,
  settledIds: readonly string[],
  terminalRefused: ReadonlyArray<{ id: string; reason: PhysicalDeleteRefusalReason }>,
  signal?: AbortSignal
): Promise<void> {
  if (!terminalRefused.length || signal?.aborted) return;
  await runWithIndexedDbMutation(async (db) => {
    if (signal?.aborted) return;
    const tx = db.transaction(ASSET_OPERATIONS_STORE, 'readwrite');
    const store = tx.objectStore(ASSET_OPERATIONS_STORE);
    const abortTx = () => {
      try {
        tx.abort();
      } catch {
        /* Native transaction may already be closed or committing. */
      }
    };
    signal?.addEventListener('abort', abortTx, { once: true });
    try {
      const current = parsePhysicalDeleteAssetOperation(await store.get(operation.operationId));
      if (signal?.aborted) {
        abortTx();
        await tx.done.catch(() => undefined);
        return;
      }
      if (
        !current ||
        current.status !== 'pending' ||
        current.createdAt !== operation.createdAt ||
        current.updatedAt !== operation.updatedAt
      ) {
        await tx.done;
        return;
      }
      const settledSet = new Set(settledIds);
      const reasonById = new Map<string, PhysicalDeleteRefusalReason>();
      for (const entry of terminalRefused) {
        if (!reasonById.has(entry.id)) reasonById.set(entry.id, entry.reason);
      }
      const refusedGroups = new Map<PhysicalDeleteRefusalReason, string[]>();
      for (const id of current.assetIds) {
        const reason = reasonById.get(id);
        if (!reason) continue;
        const group = refusedGroups.get(reason);
        if (group) group.push(id);
        else refusedGroups.set(reason, [id]);
      }
      if (!refusedGroups.size) {
        await tx.done;
        return;
      }
      const remainingPendingAssetIds = current.assetIds.filter(
        (id) => !settledSet.has(id) && !reasonById.has(id)
      );
      const now = Date.now();
      const hasRemainingPendingWork =
        remainingPendingAssetIds.length > 0 ||
        Boolean(current.privateSources?.length) ||
        Boolean(current.vectorDefinitions?.length);
      if (hasRemainingPendingWork) {
        if (signal?.aborted) {
          abortTx();
          await tx.done.catch(() => undefined);
          return;
        }
        await store.put({
          ...current,
          assetIds: remainingPendingAssetIds,
          updatedAt: now,
        });
      }
      let reusedOriginalId = false;
      for (const [reason, assetIds] of refusedGroups) {
        if (signal?.aborted) {
          abortTx();
          await tx.done.catch(() => undefined);
          return;
        }
        const refusal: PhysicalDeleteRefusal = { reason, recordedAt: now };
        if (!hasRemainingPendingWork && !reusedOriginalId) {
          reusedOriginalId = true;
          const isolated: PhysicalDeleteAssetOperation = {
            operationId: current.operationId,
            kind: 'physical-delete',
            status: 'deferred',
            createdAt: current.createdAt,
            updatedAt: now,
            assetIds,
            refusal,
          };
          await store.put(isolated);
        } else {
          const isolated: PhysicalDeleteAssetOperation = {
            operationId: createOperationId(),
            kind: 'physical-delete',
            status: 'deferred',
            createdAt: current.createdAt,
            updatedAt: now,
            assetIds,
            refusal,
          };
          await store.add(isolated);
        }
      }
      if (signal?.aborted) {
        abortTx();
        await tx.done.catch(() => undefined);
        return;
      }
      await tx.done;
    } catch (error) {
      if (signal?.aborted) {
        abortTx();
        await tx.done.catch(() => undefined);
        return;
      }
      return abortIndexedDbMutation(tx, error);
    } finally {
      signal?.removeEventListener('abort', abortTx);
    }
  });
}

async function finishPhysicalDelete(
  operation: PhysicalDeleteAssetOperation,
  ids: readonly string[],
  deferred: boolean,
  diagnostics?: PhysicalDeleteReplayDiagnostics,
  options?: PhysicalDeleteReplayOptions & {
    absentIds?: readonly string[];
    adoptedIds?: readonly string[];
    probeTerminalRefused?: ReadonlyArray<{ id: string; reason: PhysicalDeleteRefusalReason }>;
  }
): Promise<PhysicalDeleteFailure | undefined> {
  let deleted = 0;
  let failed = 0;
  let failure: PhysicalDeleteFailure | undefined;
  const deletedIds: string[] = [];
  const deleteTerminalRefused: Array<{ id: string; reason: PhysicalDeleteRefusalReason }> = [];
  const started = performance.now();
  try {
    await measurePhysicalDeletePhase(diagnostics, 'opfsMs', async () => {
      for (const id of ids) {
        try {
          if (options?.verifyObjectTypeBeforeDelete) {
            const exists = await confirmAssetObjectFilePresent(id);
            if (!exists) {
              deletedIds.push(id);
              diagnostics?.outcome(id, 'absent');
              continue;
            }
          }
          await deleteAssetObject(id);
          deleted += 1;
          deletedIds.push(id);
          diagnostics?.outcome(id, 'deleted');
        } catch (error) {
          failed += 1;
          diagnostics?.outcome(id, 'failed');
          const refusalReason =
            options?.isolateRefusals && !options.signal?.aborted && isTargetedObjectFailure(error)
              ? classifyPhysicalDeleteRefusal(error)
              : null;
          if (refusalReason) deleteTerminalRefused.push({ id, reason: refusalReason });
          else failure ??= { error };
        }
      }
    });
    const allTerminalRefused = [...(options?.probeTerminalRefused ?? []), ...deleteTerminalRefused];
    if (options?.isolateRefusals && !options.signal?.aborted && allTerminalRefused.length > 0) {
      await measurePhysicalDeletePhase(diagnostics, 'idbMs', () =>
        isolatePhysicalDeleteRefusal(
          operation,
          [...deletedIds, ...(options.adoptedIds ?? []), ...(options.absentIds ?? [])],
          allTerminalRefused,
          options.signal
        )
      );
    } else if (!deferred && !failure && allTerminalRefused.length === 0) {
      await measurePhysicalDeletePhase(diagnostics, 'idbMs', () =>
        runWithIndexedDbMutation((db) => db.delete(ASSET_OPERATIONS_STORE, operation.operationId))
      );
    }
  } catch (error) {
    reportPhysicalDelete(
      {
        operation: 'physical-delete',
        code: 'delete-failed',
        counts: { deleted, failed },
        durationMs: Math.round(performance.now() - started),
      },
      diagnostics
    );
    throw error;
  }
  const hasDeleteFailure = Boolean(failure) || deleteTerminalRefused.length > 0;
  if (hasDeleteFailure || deleted)
    reportPhysicalDelete(
      {
        operation: 'physical-delete',
        code: hasDeleteFailure ? 'delete-failed' : 'deleted',
        counts: hasDeleteFailure ? { deleted, failed } : { deleted },
        durationMs: Math.round(performance.now() - started),
      },
      diagnostics
    );
  return failure;
}

export async function createBackupRestoreOperation(): Promise<AssetOperation> {
  const now = Date.now();
  const operation: AssetOperation = {
    operationId: createOperationId(),
    kind: 'backup-restore',
    status: 'pending',
    createdAt: now,
    updatedAt: now,
    compensations: [],
    obsoleteAssetIds: [],
  };
  await runWithIndexedDbMutation(async (db) => db.add(ASSET_OPERATIONS_STORE, operation));
  return operation;
}

export async function readAssetOperation(operationId: string): Promise<AssetOperation | undefined> {
  const db = await initDB();
  const value: unknown = await db.get(ASSET_OPERATIONS_STORE, operationId);
  return parseBackupAssetOperation(value) ?? undefined;
}

async function mutateAssetOperation(
  operationId: string,
  expected: AssetOperationStatus,
  update: (operation: AssetOperation) => AssetOperation
): Promise<void> {
  await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(ASSET_OPERATIONS_STORE, 'readwrite');
    const store = tx.objectStore(ASSET_OPERATIONS_STORE);
    const operation = parseBackupAssetOperation(await store.get(operationId));
    if (!operation || operation.status !== expected) {
      throw new Error(`Restore operation is not ${expected}.`);
    }
    await store.put(update(operation));
    await tx.done;
  });
}

export async function appendAssetOperationCompensation(
  operationId: string,
  compensation: AssetOperationCompensation
): Promise<void> {
  await mutateAssetOperation(operationId, 'pending', (operation) => ({
    ...operation,
    compensations: [...operation.compensations, compensation],
    updatedAt: Date.now(),
  }));
}

export async function transitionAssetOperation(
  operationId: string,
  expected: AssetOperationStatus,
  status: AssetOperationStatus
): Promise<void> {
  await mutateAssetOperation(operationId, expected, (operation) => ({
    ...operation,
    status,
    updatedAt: Date.now(),
  }));
}

export async function createArchiveRestoreSession(args: {
  archiveFingerprint: string;
  strategy: ArchiveRestoreStrategy;
}): Promise<ArchiveRestoreSession> {
  if (!/^[a-f0-9]{64}$/.test(args.archiveFingerprint)) {
    throw new Error('Archive restore fingerprint is invalid.');
  }
  const now = Date.now();
  const session: ArchiveRestoreSession = {
    archiveFingerprint: args.archiveFingerprint,
    childIdMap: {},
    committedRoots: [],
    conflictedRoots: [],
    createdAt: now,
    currentRoot: null,
    kind: 'archive-restore-session',
    operationId: createOperationId(),
    rootIdMap: {},
    skippedRoots: [],
    status: 'pending',
    strategy: args.strategy,
    updatedAt: now,
  };
  await runWithIndexedDbMutation(async (db) => db.add(ASSET_OPERATIONS_STORE, session));
  return session;
}

export async function listArchiveRestoreSessions(): Promise<ArchiveRestoreSession[]> {
  const db = await initDB();
  const values: unknown = await db.getAll(ASSET_OPERATIONS_STORE);
  if (!Array.isArray(values)) return [];
  return values
    .map(parseArchiveRestoreSession)
    .filter((value): value is ArchiveRestoreSession => value !== null);
}

export async function readArchiveRestoreSession(
  operationId: string
): Promise<ArchiveRestoreSession | undefined> {
  const db = await initDB();
  return parseArchiveRestoreSession(await db.get(ASSET_OPERATIONS_STORE, operationId)) ?? undefined;
}

async function mutateArchiveRestoreSession(
  operationId: string,
  mutate: (session: ArchiveRestoreSession) => ArchiveRestoreSession
): Promise<ArchiveRestoreSession> {
  return runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(ASSET_OPERATIONS_STORE, 'readwrite');
    const store = tx.objectStore(ASSET_OPERATIONS_STORE);
    const session = parseArchiveRestoreSession(await store.get(operationId));
    if (!session) throw new Error('Archive restore session is unavailable.');
    const next = mutate(session);
    await store.put(next);
    await tx.done;
    return next;
  });
}

export async function beginArchiveRestoreRoot(
  operationId: string,
  rootKey: string
): Promise<ArchiveRestoreSession> {
  if (rootKey.length === 0) throw new Error('Archive restore root key is invalid.');
  return mutateArchiveRestoreSession(operationId, (session) => {
    if (session.status !== 'pending' || session.currentRoot !== null) {
      throw new Error('Archive restore session is not ready for another root.');
    }
    if (session.committedRoots.includes(rootKey)) {
      throw new Error('Archive restore root is already committed.');
    }
    return { ...session, currentRoot: rootKey, updatedAt: Date.now() };
  });
}

interface ArchiveRestoreRootCheckpoint {
  rootKey: string;
  targetRootId: string;
  imported?: boolean;
  conflicted?: boolean;
  childIds?: Readonly<Record<string, string>>;
}

export async function appendCommittedArchiveRootInTransaction(
  store: ArchiveRestoreSessionStore,
  operationId: string,
  checkpoint: ArchiveRestoreRootCheckpoint
): Promise<ArchiveRestoreSession> {
  const { rootKey, targetRootId } = checkpoint;
  if (targetRootId.length === 0) throw new Error('Archive restore target root ID is invalid.');
  const session = parseArchiveRestoreSession(await store.get(operationId));
  if (!session || session.status !== 'pending' || session.currentRoot !== rootKey) {
    throw new Error('Archive restore root checkpoint does not match the active session.');
  }
  if (session.committedRoots.includes(rootKey)) {
    throw new Error('Archive restore root is already committed.');
  }
  const childIdMap = mergeArchiveRestoreChildIdMap(session.childIdMap, checkpoint.childIds ?? {});
  const next: ArchiveRestoreSession = {
    ...session,
    childIdMap,
    committedRoots: [...session.committedRoots, rootKey],
    conflictedRoots: checkpoint.conflicted
      ? [...session.conflictedRoots, rootKey]
      : session.conflictedRoots,
    currentRoot: null,
    rootIdMap: { ...session.rootIdMap, [rootKey]: targetRootId },
    skippedRoots:
      checkpoint.imported === false ? [...session.skippedRoots, rootKey] : session.skippedRoots,
    updatedAt: Date.now(),
  };
  await store.put(next);
  return next;
}

export async function clearArchiveRestoreCurrentRoot(
  operationId: string
): Promise<ArchiveRestoreSession> {
  return mutateArchiveRestoreSession(operationId, (session) => {
    if (session.status !== 'pending') return session;
    return { ...session, currentRoot: null, updatedAt: Date.now() };
  });
}

export async function completeArchiveRestoreSession(
  operationId: string
): Promise<ArchiveRestoreSession> {
  return mutateArchiveRestoreSession(operationId, (session) => {
    if (session.status !== 'pending' || session.currentRoot !== null) {
      throw new Error('Archive restore session cannot be completed.');
    }
    return { ...session, status: 'completed', updatedAt: Date.now() };
  });
}

export async function abortArchiveRestoreSession(
  operationId: string
): Promise<ArchiveRestoreSession> {
  return mutateArchiveRestoreSession(operationId, (session) => {
    if (session.status !== 'pending') throw new Error('Archive restore session is not pending.');
    return { ...session, status: 'aborted', currentRoot: null, updatedAt: Date.now() };
  });
}

function hasRetainedNativeClaim(
  snapshot: Awaited<ReturnType<typeof collectTargetAssetSnapshot>>,
  assetId: string
): boolean {
  return (
    snapshot.refs.some((entry) => entry.assetId === assetId) ||
    snapshot.owners.some((entry) => entry.assetId === assetId) ||
    snapshot.expectedOwners.some((entry) => entry.assetId === assetId) ||
    snapshot.protectedRollbackAssetIds.has(assetId)
  );
}

/**
 * Release only checked publication pins for ownerless native bytes.
 * Remote verification precedes the lifecycle hold. Existing delete authority rechecks every other claim.
 */
export async function releasePublishedOperationPins(
  expectedValue: unknown,
  authorizationValue: unknown,
  verifyRemote: (
    object: import('../sync-capture/contracts').PublishedCaptureOperation['objects'][number]
  ) => Promise<void>,
  signal?: AbortSignal
): Promise<{ released: string[]; intent: PhysicalDeleteAssetOperation | null }> {
  const expected = parseSyncCaptureRecord(structuredClone(expectedValue));
  const authorization = parseSyncConnectionIdentity(structuredClone(authorizationValue));
  if (
    !expected ||
    expected.kind !== 'sync-operation' ||
    expected.phase !== 'published' ||
    !authorization
  )
    throw new Error('Invalid publication pin release.');
  const db = await initDB();
  signal?.throwIfAborted();
  const selected = expected.objects.filter((object) => object.pinned);
  // A probe avoids downloading retained media while a reader already prevents cleanup.
  // Native admission reacquires the gate after verification and remains authoritative.
  if (!(await tryAssetResourceCleanup(async () => true))) return { released: [], intent: null };
  const snapshot = await collectTargetAssetSnapshot(
    db,
    selected.map((object) => object.ref.assetId),
    signal
  );
  if (!snapshot.authorityValid) throw new Error('Invalid asset retention authority.');
  signal?.throwIfAborted();
  const verifiedCandidates = selected.filter(
    ({ ref }) => !hasRetainedNativeClaim(snapshot, ref.assetId)
  );
  if (!verifiedCandidates.length) return { released: [], intent: null };
  for (const object of verifiedCandidates) await verifyRemote(structuredClone(object));
  return runWithPersistenceMutationTransition(() =>
    runWithDurableAssetLifecycleLock(async (lifecyclePermit) => {
      signal?.throwIfAborted();
      const released = await tryAssetResourceCleanup(async () => {
        const ids = verifiedCandidates.map((object) => object.ref.assetId);
        const snapshot = await collectTargetAssetSnapshot(db, ids, signal);
        if (snapshot.authorityIssue?.reason === 'idb-unknown-references')
          throw new Error('Invalid asset retention authority.');
        const ready = await readAssetReadyClaims(ids, lifecyclePermit);
        const writing = new Set(await readWritingAssetIds(ids));
        if (!snapshot.authorityValid || !ready.valid)
          throw new Error('Invalid asset retention authority.');
        // Newly ownerless objects wait for another verified pass; new claims still prevent release.
        const eligible = verifiedCandidates.filter(
          ({ ref }) =>
            !hasRetainedNativeClaim(snapshot, ref.assetId) &&
            !writing.has(ref.assetId) &&
            !ready.assetIds.has(ref.assetId)
        );
        if (!eligible.length) return { released: [], intent: null };
        const assetIds = [...new Set(eligible.map((object) => object.ref.assetId))];
        const intent = buildPhysicalDeleteOperation(assetIds);
        return runWithPersistenceMutationPermit(async () => {
          const tx = db.transaction(
            [SYNC_CAPTURE_STORE, SYNC_CONNECTION_STORE, ASSET_OPERATIONS_STORE],
            'readwrite'
          );
          try {
            const scope = {
              spaceId: expected.spaceId,
              connectionGeneration: expected.connectionGeneration,
              profileCreatedAt: expected.profileCreatedAt,
            };
            await checkSyncConnectionAdmission(tx, scope, authorization);
            const current = parseSyncCaptureRecord(
              await tx.objectStore(SYNC_CAPTURE_STORE).get(expected.key)
            );
            if (
              !current ||
              current.kind !== 'sync-operation' ||
              current.phase !== 'published' ||
              JSON.stringify(current) !== JSON.stringify(expected)
            )
              throw new Error('Publication pin binding changed.');
            // Other sync pins stay authoritative. Their later release can make this intent eligible.
            const objects = current.objects.map((object) =>
              eligible.some((item) => item.objectId === object.objectId)
                ? { ...object, pinned: false }
                : object
            );
            signal?.throwIfAborted();
            await tx.objectStore(SYNC_CAPTURE_STORE).put({ ...current, objects });
            await tx.objectStore(ASSET_OPERATIONS_STORE).add(intent);
            signal?.throwIfAborted();
            await tx.done;
            return { released: assetIds, intent };
          } catch (error) {
            try {
              tx.abort();
            } catch {
              /* Transaction can already be closed. */
            }
            await tx.done.catch(() => undefined);
            throw error;
          }
        });
      });
      if (!released) return { released: [], intent: null };
      if (released.intent) await completePhysicalDeleteOperation(released.intent, lifecyclePermit);
      return released;
    })
  );
}

/** The physical owner holds lifecycle and exclusive reader gates before entering this transaction. */
async function releaseRetiredEditorVectorDefinitions(
  operation: PhysicalDeleteAssetOperation,
  snapshot: Awaited<ReturnType<typeof collectDurableAssetSnapshot>>,
  journals: readonly AssetReadyJournal[],
  preparedAssetIds: ReadonlySet<string>
): Promise<PhysicalDeleteAssetOperation> {
  if (!operation.vectorDefinitions?.length || !snapshot.authorityValid) return operation;
  return runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(
      [EDITOR_VECTOR_LIBRARY_STORE, ASSET_REFS_STORE, ASSET_OWNERS_STORE, ASSET_OPERATIONS_STORE],
      'readwrite'
    );
    try {
      const current = parsePhysicalDeleteAssetOperation(
        await tx.objectStore(ASSET_OPERATIONS_STORE).get(operation.operationId)
      );
      if (!current) {
        await tx.done;
        return operation;
      }
      const pending: NonNullable<PhysicalDeleteAssetOperation['vectorDefinitions']> = [];
      const assetIds = new Set(current.assetIds);
      const vectorDefinitions = current.vectorDefinitions ?? [];
      for (const candidate of vectorDefinitions) {
        const backing = parseEditorVectorBacking(
          await tx
            .objectStore(EDITOR_VECTOR_LIBRARY_STORE)
            .get(`definition:${candidate.definitionId}`)
        );
        if (
          !backing ||
          backing.assetId !== candidate.expectedAssetId ||
          backing.incarnation !== candidate.incarnation
        )
          continue;
        const owners = tx.objectStore(ASSET_OWNERS_STORE);
        const owner = parseAssetOwner(
          await owners.get([EDITOR_VECTOR_OWNER_KIND, candidate.definitionId, 'body'])
        );
        const ref = parseAssetRef(
          await tx.objectStore(ASSET_REFS_STORE).get(candidate.expectedAssetId)
        );
        if (
          backing.retained ||
          (await vectorLibraryMetadataRetains(tx, candidate.definitionId)) ||
          !ref ||
          owner?.assetId !== candidate.expectedAssetId ||
          preparedAssetIds.has(candidate.expectedAssetId) ||
          journals.some((journal) => readyJournalClaimsAsset(journal, candidate.expectedAssetId)) ||
          snapshot.protectedRollbackAssetIds.has(candidate.expectedAssetId) ||
          (await hasOtherOwners(tx, candidate.definitionId, candidate.expectedAssetId, snapshot))
        ) {
          pending.push(candidate);
          continue;
        }
        await tx.objectStore(EDITOR_VECTOR_LIBRARY_STORE).delete(backing.key);
        await owners.delete([EDITOR_VECTOR_OWNER_KIND, candidate.definitionId, 'body']);
        await tx.objectStore(ASSET_REFS_STORE).delete(candidate.expectedAssetId);
        assetIds.add(candidate.expectedAssetId);
      }
      if (pending.length === vectorDefinitions.length) {
        await tx.done;
        return current;
      }
      const next = {
        ...current,
        assetIds: [...assetIds],
        vectorDefinitions: pending,
        updatedAt: Date.now(),
      };
      await tx.objectStore(ASSET_OPERATIONS_STORE).put(next);
      await tx.done;
      return next;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
}

async function hasOtherOwners(
  tx: IndexedDbWriteTransaction,
  definitionId: string,
  assetId: string,
  snapshot: Awaited<ReturnType<typeof collectDurableAssetSnapshot>>
): Promise<boolean> {
  const own = (owner: { ownerKind: string; ownerId: string; role: string }) =>
    owner.ownerKind === EDITOR_VECTOR_OWNER_KIND &&
    owner.ownerId === definitionId &&
    owner.role === 'body';
  if (snapshot.expectedOwners.some((owner) => owner.assetId === assetId && !own(owner)))
    return true;
  const rows: unknown[] = await tx.objectStore(ASSET_OWNERS_STORE).index('assetId').getAll(assetId);
  return rows.some((row) => {
    const owner = parseAssetOwner(row);
    return !owner || !own(owner);
  });
}

async function vectorLibraryMetadataRetains(
  tx: IndexedDbWriteTransaction,
  definitionId: string
): Promise<boolean> {
  const store = tx.objectStore(EDITOR_VECTOR_LIBRARY_STORE);
  const rows: unknown[] = await store.index('definitionId').getAll(definitionId);
  for (const row of rows) {
    if (!isEditorVectorLibraryRow(row)) return true;
    if (isEditorVectorItem(row) && editorVectorItemHasMembership(row)) return true;
    if (isEditorVectorMember(row)) {
      const collection: unknown = await store.get(`collection:${row.collectionId}`);
      if (
        !isEditorVectorCollection(collection) ||
        (!collection.deleted && collection.incarnation === row.collectionIncarnation)
      )
        return true;
    }
  }
  return false;
}
