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
import { parseAssetOwner, parseAssetRef, parsePhysicalDeleteAssetOperation } from './guards';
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
import { deleteAssetObject, readAssetReadyClaims, readWritingAssetIds } from './opfs-store';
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
  lifecyclePermit?: DurableAssetLifecyclePermit
): Promise<void> {
  await completePhysicalDeleteOperations([operation], lifecyclePermit);
}

export type PhysicalDeleteReplayResult = 'checked' | 'busy' | 'global-refusal';

/** Reuse validation only while the lifecycle lock prevents ownership changes between intents. */
export async function completePhysicalDeleteOperations(
  operations: readonly PhysicalDeleteAssetOperation[],
  lifecyclePermit?: DurableAssetLifecyclePermit,
  diagnostics?: PhysicalDeleteReplayDiagnostics,
  unavailableAssetIds?: ReadonlySet<string>
): Promise<PhysicalDeleteReplayResult> {
  if (!operations.length) return 'checked';
  if (!(await tryAssetResourceCleanup(async () => true))) return 'busy';
  await initDB();
  return runWithDurableAssetLifecycleLock<PhysicalDeleteReplayResult>(async (activePermit) => {
    const candidates = new Set(
      operations
        .flatMap((operation) => [
          ...operation.assetIds,
          ...(operation.privateSources ?? []).map((source) => source.expectedAssetId),
          ...(operation.vectorDefinitions ?? []).map((source) => source.expectedAssetId),
        ])
        .filter((id) => !unavailableAssetIds?.has(id))
    );
    let authority: Awaited<ReturnType<typeof readPhysicalDeleteAuthority>> | undefined;
    let globalRefusal = false;
    let busy = false;
    let physicalFailure: PhysicalDeleteFailure | undefined;
    for (const operation of operations) {
      // Probe only: never hold the reader gate across nested retirement or metadata mutation.
      if (!(await tryAssetResourceCleanup(async () => true))) {
        busy = true;
        break;
      }
      let admitted = operation;
      if (operation.privateSources?.length) {
        const checked = await tryAssetResourceCleanup(async () => {
          const ids = (operation.privateSources ?? []).map((source) => source.expectedAssetId);
          const snapshot = await measurePhysicalDeletePhase(diagnostics, 'idbMs', () =>
            runWithIndexedDbMutation((db) => collectTargetAssetSnapshot(db, ids))
          );
          diagnostics?.issue(snapshot.authorityIssue);
          if (snapshot.authorityIssue?.reason === 'idb-unknown-references') return null;
          const ready = await observeReadyClaims(
            () => readAssetReadyClaims(ids, activePermit),
            diagnostics
          );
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
          const snapshot = await measurePhysicalDeletePhase(diagnostics, 'idbMs', () =>
            runWithIndexedDbMutation((db) => collectTargetAssetSnapshot(db, ids))
          );
          diagnostics?.issue(snapshot.authorityIssue);
          if (snapshot.authorityIssue?.reason === 'idb-unknown-references') return null;
          const ready = await observeReadyClaims(
            () => readAssetReadyClaims(ids, activePermit),
            diagnostics
          );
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
      const assetIds = unavailableAssetIds
        ? admitted.assetIds.filter((id) => !unavailableAssetIds.has(id))
        : admitted.assetIds;
      const hasUnavailable = admitted.assetIds.length !== assetIds.length;
      if (!assetIds.length) {
        if (
          !hasUnavailable &&
          !admitted.privateSources?.length &&
          !admitted.vectorDefinitions?.length
        )
          await finishPhysicalDelete(admitted, [], false, diagnostics);
        continue;
      }
      for (const id of assetIds)
        if (!candidates.has(id)) {
          candidates.add(id);
          authority = undefined;
        }
      if (authority === undefined)
        authority = await readPhysicalDeleteAuthority(
          [...candidates],
          undefined,
          activePermit,
          diagnostics
        );
      if (authority === null) {
        globalRefusal = true;
        reportRetainedAssets(assetIds, null, diagnostics);
        continue;
      }
      const currentAuthority = authority;
      const unowned = assetIds.filter((id) => currentAuthority(id) === 'unowned');
      const retained = assetIds.filter(
        (id) => !['unowned', 'adopted'].includes(currentAuthority(id))
      );
      const deferred =
        hasUnavailable ||
        retained.length > 0 ||
        Boolean(admitted.privateSources?.length) ||
        Boolean(admitted.vectorDefinitions?.length);
      reportRetainedAssets(assetIds, currentAuthority, diagnostics);
      const failure = await finishPhysicalDelete(admitted, unowned, deferred, diagnostics);
      physicalFailure ??= failure;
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
    const authority = await readPhysicalDeleteAuthority(candidates, signal, activePermit);
    reportRetainedAssets(candidates, authority);
    const unowned = candidates.filter((id) => authority?.(id) === 'unowned');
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
    const failure = await finishPhysicalDelete(operation, ids, false);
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

async function finishPhysicalDelete(
  operation: PhysicalDeleteAssetOperation,
  ids: readonly string[],
  deferred: boolean,
  diagnostics?: PhysicalDeleteReplayDiagnostics
): Promise<PhysicalDeleteFailure | undefined> {
  let deleted = 0;
  let failed = 0;
  let failure: PhysicalDeleteFailure | undefined;
  const started = performance.now();
  try {
    await measurePhysicalDeletePhase(diagnostics, 'opfsMs', async () => {
      for (const id of ids) {
        try {
          await deleteAssetObject(id);
          deleted += 1;
          diagnostics?.outcome(id, 'deleted');
        } catch (error) {
          failed += 1;
          failure ??= { error };
          diagnostics?.outcome(id, 'failed');
        }
      }
    });
    if (!deferred && !failure)
      await measurePhysicalDeletePhase(diagnostics, 'idbMs', () =>
        runWithIndexedDbMutation((db) => db.delete(ASSET_OPERATIONS_STORE, operation.operationId))
      );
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
  if (failure || deleted)
    reportPhysicalDelete(
      {
        operation: 'physical-delete',
        code: failure ? 'delete-failed' : 'deleted',
        counts: failure ? { deleted, failed } : { deleted },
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
    return { ...session, status: 'aborted', updatedAt: Date.now() };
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
