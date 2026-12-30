import { sameReviewWorkspaceValue as storageValueEqual } from './history-retention';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
} from '../infrastructure/indexed-db/core.stores';
import {
  reviewWorkspaceUsageKeys,
  withReviewWorkspaceUsage,
} from '../media-library/usage-index-keys';
import { readSpeedRamps, type RampFormat } from '../../../features/video/review/speed-ramp-storage';
import {
  isRampStorageVersion,
  isRampWorkspace,
  isSequenceWorkspace,
  VideoWorkspaceError,
} from './contracts';
import type {
  RampWorkspace,
  VideoWorkspace,
  VideoWorkspaceLastDeltaReceipt,
  VideoWorkspaceStorageFormatVersion,
} from './contracts';
import type { ReviewDocument } from '../../../features/video/review/types';
import type { ReviewOperationLifetime } from '../../../features/video/review/validation';
import { inspectVideoWorkspace, parseVideoWorkspace } from './parser';
import { parseReviewAnnotationEffectSnapshots } from '../../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';
import {
  WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
  WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
  materializeAndInspectWorkspaceStorage,
  materializeWorkspaceStorage,
  prepareRampWorkspaceStorage,
  workspaceStorageHead,
  workspaceStorageRows,
  workspaceStorageBaselineRow,
  workspaceStorageCurrentDocumentRow,
  workspaceStorageEffectSnapshotsRow,
  workspaceStorageOperationRow,
  type VideoWorkspaceHistoryRow,
} from './storage-format';
import {
  commitAdmittedWorkspaceDelta,
  commitAdmittedWorkspacePointDelta,
  readAdmittedWorkspacePointHead,
  readAdmittedWorkspacePointRow,
  readAdmittedWorkspaceSnapshot,
  readAdmittedWorkspaceStorage,
  type AdmittedWorkspacePointHead,
  type AdmittedWorkspaceSnapshotRead,
  type WorkspacePointDelta,
  type WorkspaceStorageDelta,
} from './index-projection';

/** Physical reads participate in the caller's existing head/history snapshot. */
export interface WorkspaceStorageReadTransaction {
  objectStore(name: string): {
    get(key: string): Promise<unknown>;
    index(name: string): {
      getAll(key: IDBValidKey): Promise<unknown[]>;
    };
  };
}

/** Enumeration is reserved for existing full graph consumers, never the indexed inspector. */
export interface WorkspaceStorageEnumerationTransaction extends WorkspaceStorageReadTransaction {
  objectStore(
    name: string
  ): ReturnType<WorkspaceStorageReadTransaction['objectStore']> & { getAll(): Promise<unknown[]> };
}

/** The caller retains mutation admission, transaction completion, abort and byte ownership. */
interface WorkspaceStorageWriteTransaction extends WorkspaceStorageEnumerationTransaction {
  objectStore(name: string): Omit<
    ReturnType<WorkspaceStorageEnumerationTransaction['objectStore']>,
    'index'
  > & {
    put(value: unknown): Promise<unknown>;
    delete(key: IDBValidKey): Promise<unknown>;
    index(name: string): ReturnType<
      ReturnType<WorkspaceStorageReadTransaction['objectStore']>['index']
    > & {
      getAllKeys(key: IDBValidKey): Promise<IDBValidKey[]>;
    };
  };
}

/** Read evidence accompanies the already admitted logical document; no second history read. */
export interface WorkspaceStorageRead {
  head: unknown;
  rows: unknown[];
  logical: unknown;
}

/** Reads source preflight metadata only; the write transaction still admits the full workspace. */
export async function readWorkspaceEffectSnapshots(
  tx: { objectStore(name: string): { get(key: string | [string, number]): Promise<unknown> } },
  aggregateId: string,
  options?: { allowMissingHead: boolean }
): Promise<ReviewAnnotationEffectSnapshot[] | null> {
  const head = await tx.objectStore(VIDEO_WORKSPACES_STORE).get(aggregateId);
  if (head === undefined && options?.allowMissingHead) return [];
  if (!isRecord(head) || head['aggregateId'] !== aggregateId) return null;
  if (isRampStorageVersion(head['formatVersion'])) return null;
  let registry = head['effectSnapshots'];
  if ('historyLength' in head) {
    const version = head['formatVersion'];
    const length = head['historyLength'];
    if (
      (version !== 2 &&
        version !== 3 &&
        version !== 4 &&
        version !== 5 &&
        version !== 6 &&
        version !== 7 &&
        version !== 8) ||
      typeof length !== 'number' ||
      !Number.isSafeInteger(length) ||
      length < 0 ||
      'effectSnapshots' in head
    )
      return null;
    if (version === 7 || version === 8) {
      if (typeof head['hasEffectSnapshotsRow'] !== 'boolean') return null;
      if (!head['hasEffectSnapshotsRow']) {
        if (Array.isArray(head['effectSchemas']) && head['effectSchemas'].length > 0) return null;
        return [];
      }
      const row = await tx
        .objectStore(VIDEO_WORKSPACE_HISTORY_STORE)
        .get([aggregateId, WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL]);
      if (
        !isRecord(row) ||
        row['aggregateId'] !== aggregateId ||
        row['ordinal'] !== WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL ||
        !Array.isArray(row['effectSnapshots']) ||
        !Object.keys(row).every(
          (key) => key === 'aggregateId' || key === 'ordinal' || key === 'effectSnapshots'
        )
      )
        return null;
      return parseReviewAnnotationEffectSnapshots(row['effectSnapshots']);
    }
    const baseline = await tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE).get([aggregateId, 0]);
    if (!isRecord(baseline) || baseline['aggregateId'] !== aggregateId || baseline['ordinal'] !== 0)
      return null;
    registry = baseline['effectSnapshots'];
  }
  return registry === undefined ? [] : parseReviewAnnotationEffectSnapshots(registry);
}

// An in-memory result of a complete physical read. A raw physical 6/7 header cannot claim it.
class RampUsageSnapshot {
  constructor(readonly workspace: RampWorkspace) {}
}

/** Legacy logical input and fully inspected ramp snapshots share the relationship queries only. */
export function parseWorkspaceUsage(value: unknown): VideoWorkspace | RampWorkspace | null {
  return value instanceof RampUsageSnapshot ? value.workspace : parseVideoWorkspace(value);
}

/** Materializes an already selected indexed head in the same native readonly transaction. */
export async function materializeWorkspaceHead(
  tx: WorkspaceStorageReadTransaction,
  head: unknown,
  reader?: RampFormat
): Promise<unknown> {
  if (!isRecord(head) || typeof head['aggregateId'] !== 'string') return head;
  const rows = await tx
    .objectStore(VIDEO_WORKSPACE_HISTORY_STORE)
    .index('aggregateId')
    .getAll(head['aggregateId']);
  if (reader === readSpeedRamps && isRampStorageVersion(head['formatVersion'])) {
    const { inspected } = materializeAndInspectWorkspaceStorage(head, rows, reader);
    if (!inspected?.workspace) throw new VideoWorkspaceError('invalid');
    return new RampUsageSnapshot(inspected.workspace);
  }
  return materializeWorkspaceStorage(head, rows);
}

/** Missing heads with retained rows are invalid evidence, never empty new workspaces. */
export async function readWorkspaceStorage(
  tx: WorkspaceStorageReadTransaction,
  aggregateId: string
): Promise<WorkspaceStorageRead> {
  const admitted = readAdmittedWorkspaceStorage(tx, aggregateId);
  if (admitted) return admitted;
  const [head, rows] = await Promise.all([
    tx.objectStore(VIDEO_WORKSPACES_STORE).get(aggregateId),
    tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE).index('aggregateId').getAll(aggregateId),
  ]);
  return { head, rows, logical: materializeWorkspaceStorage(head, rows) };
}

/** Full readers must validate the current row and every retained operation before using a profile. */
export function inspectStoredWorkspace(
  storage: WorkspaceStorageRead,
  lifetime: ReviewOperationLifetime = 'retained',
  alignWith?: unknown
) {
  const { head, rows, logical } = storage;
  if (isRecord(head) && isRampStorageVersion(head['formatVersion'])) {
    const { inspected } = materializeAndInspectWorkspaceStorage(head, rows, readSpeedRamps);
    if (!inspected) throw new VideoWorkspaceError('invalid');
    return inspected;
  }
  return inspectVideoWorkspace(logical, lifetime, alignWith);
}

/** Reads and inspects workspace storage through the confined transaction admission when present. */
export async function readWorkspaceStorageWithInspection(
  tx: WorkspaceStorageReadTransaction,
  aggregateId: string,
  operationLifetime: ReviewOperationLifetime,
  alignWith?: unknown
): Promise<AdmittedWorkspaceSnapshotRead> {
  const admitted = readAdmittedWorkspaceSnapshot(tx, aggregateId, operationLifetime, alignWith);
  if (admitted) return admitted;
  const [head, rows] = await Promise.all([
    tx.objectStore(VIDEO_WORKSPACES_STORE).get(aggregateId),
    tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE).index('aggregateId').getAll(aggregateId),
  ]);
  const { logical, inspected } = materializeAndInspectWorkspaceStorage(
    head,
    rows,
    operationLifetime,
    alignWith
  );
  return { storage: { head, rows, logical }, inspected };
}

interface WorkspacePointTransaction {
  objectStore(name: string): {
    get(key: string | [string, number]): Promise<unknown>;
    put(value: unknown): Promise<unknown>;
    delete(key: IDBValidKey): Promise<unknown>;
  };
}

/** Point-reads a Format 6 head bound to the transaction's index projection authority when present. */
export async function readWorkspacePointHead(
  tx: WorkspacePointTransaction,
  aggregateId: string
): Promise<AdmittedWorkspacePointHead> {
  const admitted = readAdmittedWorkspacePointHead(tx, aggregateId);
  if (admitted) return admitted;
  return { head: await tx.objectStore(VIDEO_WORKSPACES_STORE).get(aggregateId) };
}

/** Point-reads one Format 6 history row bound to the active point-head handle. */
export async function readWorkspacePointRow(
  tx: WorkspacePointTransaction,
  handle: AdmittedWorkspacePointHead,
  aggregateId: string,
  ordinal: number
): Promise<unknown> {
  const admitted = readAdmittedWorkspacePointRow(tx, handle, ordinal);
  if (admitted) return admitted;
  return tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE).get([aggregateId, ordinal]);
}

/** Commits a Format 6 point delta directly through the confined transaction authority. */
export async function commitWorkspacePointDelta(
  tx: WorkspacePointTransaction,
  handle: AdmittedWorkspacePointHead,
  delta: WorkspacePointDelta
): Promise<boolean> {
  if (isRecord(handle.head) && isRampStorageVersion(handle.head['formatVersion'])) return false;
  const committed = commitAdmittedWorkspacePointDelta(tx, handle, delta);
  if (committed) return committed;
  const store = tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE);
  for (const ordinal of delta.deleteOrdinals) await store.delete([delta.aggregateId, ordinal]);
  for (const row of delta.putRows) await store.put(row);
  await tx.objectStore(VIDEO_WORKSPACES_STORE).put(delta.head);
  return true;
}

async function deleteWorkspaceRows(tx: WorkspaceStorageWriteTransaction, aggregateId: string) {
  const store = tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE);
  const keys = await store.index('aggregateId').getAllKeys(aggregateId);
  for (const key of keys) await store.delete(key);
}

/** Explicit full replacement, used for restore, detach, baseline changes and legacy admission. */
export async function replaceWorkspaceStorage(
  tx: WorkspaceStorageWriteTransaction,
  workspace: VideoWorkspace,
  usageReferenceKeys: string[],
  currentDocument?: ReviewDocument,
  lastDelta?: VideoWorkspaceLastDeltaReceipt
): Promise<VideoWorkspaceStorageFormatVersion> {
  const rows = workspaceStorageRows(workspace, 0, currentDocument);
  const currentRow = rows.find((row) => row.ordinal === WORKSPACE_CURRENT_DOCUMENT_ORDINAL);
  const resolvedCurrent =
    currentDocument ?? (currentRow && 'document' in currentRow ? currentRow.document : undefined);
  const head = workspaceStorageHead(workspace, usageReferenceKeys, 0, resolvedCurrent);
  const storedHead =
    lastDelta !== undefined && (head.formatVersion === 7 || head.formatVersion === 8)
      ? { ...head, lastDelta }
      : head;
  await replaceWorkspaceRows(tx, storedHead, rows);
  return head.formatVersion;
}

async function replaceWorkspaceRows(
  tx: WorkspaceStorageWriteTransaction,
  head: { aggregateId: string },
  rows: readonly VideoWorkspaceHistoryRow[]
) {
  await deleteWorkspaceRows(tx, head.aggregateId);
  const store = tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE);
  for (const row of rows) await store.put(row);
  await tx.objectStore(VIDEO_WORKSPACES_STORE).put(head);
}

/** The enclosing transaction owns admission, rollback and acknowledgement of this full rewrite. */
export async function replaceRampWorkspaceStorage(
  tx: WorkspaceStorageWriteTransaction,
  workspace: RampWorkspace
): Promise<RampWorkspace> {
  const snapshot = prepareRampWorkspaceStorage(workspace, reviewWorkspaceUsageKeys);
  if (!snapshot) throw new VideoWorkspaceError('invalid');
  await replaceWorkspaceRows(tx, snapshot.head, snapshot.rows);
  const { head, rows } = await readWorkspaceStorage(tx, snapshot.head.aggregateId);
  const { inspected } = materializeAndInspectWorkspaceStorage(head, rows, readSpeedRamps);
  if (!inspected?.workspace) throw new VideoWorkspaceError('invalid');
  return inspected.workspace;
}

function unchangedStoredHistory(storage: WorkspaceStorageRead, previous: VideoWorkspace) {
  const { head, logical } = storage;
  return (
    isRecord(head) &&
    (head['formatVersion'] === 2 || head['formatVersion'] === 4) &&
    head['historyLength'] === previous.history.length &&
    isRecord(logical) &&
    storageValueEqual(logical['history'], previous.history) &&
    storageValueEqual(logical['advanced'], previous.advanced) &&
    storageValueEqual(logical['effectSnapshots'], previous.effectSnapshots)
  );
}

async function applyWorkspaceDelta(
  tx: WorkspaceStorageWriteTransaction,
  storage: WorkspaceStorageRead,
  delta: WorkspaceStorageDelta
): Promise<void> {
  const committed = commitAdmittedWorkspaceDelta(tx, storage, delta);
  if (committed && (await committed)) return;
  const store = tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE);
  const putOrdinals = new Set(delta.putRows.map((row) => row.ordinal));
  for (const ordinal of delta.deleteOrdinals) {
    if (!putOrdinals.has(ordinal)) await store.delete([delta.aggregateId, ordinal]);
  }
  for (const row of delta.putRows) await store.put(row);
  await tx.objectStore(VIDEO_WORKSPACES_STORE).put(delta.head);
}

async function writeCompleteWorkspaceDelta(
  tx: WorkspaceStorageWriteTransaction,
  args: Parameters<typeof writeWorkspaceStorage>[1]
): Promise<VideoWorkspaceStorageFormatVersion | null> {
  const { storage, previous, workspace, mode, usageReferenceKeys } = args;
  const separateEffects =
    isRecord(storage.head) &&
    ((storage.head['formatVersion'] === 7 && workspace.formatVersion === 4) ||
      (storage.head['formatVersion'] === 8 && workspace.formatVersion === 5));
  const isFormat3 =
    isRecord(storage.head) && storage.head['formatVersion'] === 3 && workspace.formatVersion === 2;
  if (
    !isRecord(storage.head) ||
    (!separateEffects && !isFormat3) ||
    (mode === 'replace' && args.retentionStart === undefined)
  )
    return null;
  const start = storage.head['historyStart'];
  if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0) return null;
  const removedPrefix = args.retentionStart ?? 0;
  const nextStart = start + removedPrefix;
  if (!Number.isSafeInteger(nextStart) || removedPrefix < 0)
    throw new Error('Invalid retained ordinal range.');
  let sharedPrefix = 0;
  for (const [index, operation] of workspace.history.entries()) {
    const oldIndex = removedPrefix + index;
    if (mode === 'replace') {
      if (!storageValueEqual(operation, previous.history[oldIndex])) break;
      sharedPrefix++;
      continue;
    }
    if (mode === 'append' && oldIndex === previous.cursor) continue;
    if (!storageValueEqual(operation, previous.history[oldIndex])) return null;
  }
  const deleteOrdinals: number[] = [];
  const end = nextStart + workspace.history.length;
  for (let ordinal = start + 1; ordinal <= start + previous.history.length; ordinal++) {
    if (
      ordinal <= nextStart ||
      ordinal > end ||
      (mode === 'replace' && ordinal > nextStart + sharedPrefix)
    )
      deleteOrdinals.push(ordinal);
  }
  const putRows: VideoWorkspaceHistoryRow[] = [];
  let resolvedCurrentDocument = args.currentDocument;
  if (separateEffects) {
    const previousEffectSnapshots = storage.rows.find(
      (row) => isRecord(row) && row['ordinal'] === WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL
    );
    const nextEffectSnapshots = workspaceStorageEffectSnapshotsRow(workspace);
    if (nextEffectSnapshots) {
      if (!storageValueEqual(previousEffectSnapshots, nextEffectSnapshots)) {
        putRows.push(nextEffectSnapshots);
      }
    } else if (previousEffectSnapshots !== undefined) {
      deleteOrdinals.push(WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL);
    }
    const previousCurrent = storage.rows.find(
      (row) => isRecord(row) && row['ordinal'] === WORKSPACE_CURRENT_DOCUMENT_ORDINAL
    );
    const current = workspaceStorageCurrentDocumentRow(workspace, args.currentDocument);
    resolvedCurrentDocument = current.document;
    if (!storageValueEqual(previousCurrent, current)) putRows.push(current);
  }
  const previousBaseline = storage.rows.find((row) => isRecord(row) && row['ordinal'] === 0);
  const baseline = workspaceStorageBaselineRow(workspace);
  if (!storageValueEqual(previousBaseline, baseline)) putRows.push(baseline);
  if (mode === 'replace') {
    for (let index = sharedPrefix; index < workspace.history.length; index++) {
      putRows.push(workspaceStorageOperationRow(workspace, index, nextStart));
    }
  }
  if (mode === 'append') {
    const newIndex = previous.cursor - removedPrefix;
    if (newIndex >= 0 && newIndex < workspace.history.length) {
      putRows.push(workspaceStorageOperationRow(workspace, newIndex, nextStart));
    }
  }
  const head = workspaceStorageHead(
    workspace,
    usageReferenceKeys,
    nextStart,
    resolvedCurrentDocument
  );
  await applyWorkspaceDelta(tx, storage, {
    aggregateId: workspace.aggregateId,
    deleteOrdinals,
    putRows,
    head,
    admittedWorkspace: workspace,
  });
  return head.formatVersion;
}

/** Legacy metadata and retention upgrades never change the project's clock. */
function requireSameWorkspaceClock(previous: VideoWorkspace, next: VideoWorkspace) {
  if (
    isSequenceWorkspace(previous) !== isSequenceWorkspace(next) ||
    (isRampWorkspace(previous) && !isRampWorkspace(next))
  )
    throw new Error('Unsupported workspace clock replacement.');
}

/** Applies an owner-selected delta only after complete before/candidate/redo admission. */
export async function writeWorkspaceStorage(
  tx: WorkspaceStorageWriteTransaction,
  args: {
    storage: WorkspaceStorageRead;
    previous: VideoWorkspace;
    workspace: VideoWorkspace;
    usageReferenceKeys: string[];
    mode: 'append' | 'cursor' | 'replace';
    retentionStart?: number | undefined;
    currentDocument?: ReviewDocument | undefined;
  }
): Promise<VideoWorkspaceStorageFormatVersion> {
  const { storage, previous, workspace, usageReferenceKeys, mode } = args;
  if (isRecord(storage.head) && isRampStorageVersion(storage.head['formatVersion']))
    throw new VideoWorkspaceError('invalid');
  requireSameWorkspaceClock(previous, workspace);
  if (mode === 'cursor' && !storageValueEqual(previous.effectSnapshots, workspace.effectSnapshots))
    throw new Error('Invalid workspace cursor registry change.');
  if (mode === 'append') {
    const existing = new Map(
      (previous.effectSnapshots ?? []).map((snapshot) => [snapshot.id, snapshot])
    );
    for (const snapshot of workspace.effectSnapshots ?? []) {
      const retained = existing.get(snapshot.id);
      if (retained && !storageValueEqual(retained, snapshot))
        throw new Error('Immutable workspace effect snapshot changed.');
    }
  }
  const completeFormat = await writeCompleteWorkspaceDelta(tx, args);
  if (completeFormat !== null) return completeFormat;
  const retained = mode === 'append' ? previous.cursor : previous.history.length;
  const unchanged =
    unchangedStoredHistory(storage, previous) &&
    storageValueEqual(previous.advanced, workspace.advanced) &&
    previous.history
      .slice(0, retained)
      .every((operation, index) => storageValueEqual(operation, workspace.history[index]));
  if (
    mode === 'replace' ||
    !unchanged ||
    workspace.formatVersion === 2 ||
    workspace.formatVersion === 4 ||
    workspace.formatVersion === 5
  ) {
    return replaceWorkspaceStorage(tx, workspace, usageReferenceKeys, args.currentDocument);
  }
  const deleteOrdinals: number[] = [];
  const putRows: VideoWorkspaceHistoryRow[] = [];
  if (mode === 'append') {
    const operation = workspace.history[retained];
    if (!operation || workspace.history.length !== retained + 1)
      throw new Error('Invalid workspace append.');
    for (let ordinal = retained + 1; ordinal <= previous.history.length; ordinal++)
      deleteOrdinals.push(ordinal);
    putRows.push({ aggregateId: workspace.aggregateId, ordinal: retained + 1, operation });
  } else if (workspace.history.length !== previous.history.length) {
    throw new Error('Invalid workspace cursor update.');
  }
  if (!storageValueEqual(previous.effectSnapshots, workspace.effectSnapshots)) {
    if (mode !== 'append') throw new Error('Invalid workspace cursor registry change.');
    putRows.push({
      aggregateId: workspace.aggregateId,
      ordinal: 0,
      advanced: workspace.advanced,
      ...(workspace.effectSnapshots ? { effectSnapshots: workspace.effectSnapshots } : {}),
    });
  }
  const head = workspaceStorageHead(workspace, usageReferenceKeys);
  await applyWorkspaceDelta(tx, storage, {
    aggregateId: workspace.aggregateId,
    deleteOrdinals,
    putRows,
    head,
    admittedWorkspace: workspace,
  });
  return head.formatVersion;
}

/** Enumerates full logical history, including opaque orphan evidence for conservative cleanup. */
export async function readAllWorkspaceStorage(
  tx: WorkspaceStorageEnumerationTransaction
): Promise<unknown[]> {
  const [heads, rows] = await Promise.all([
    tx.objectStore(VIDEO_WORKSPACES_STORE).getAll(),
    tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE).getAll(),
  ]);
  return materializeWorkspaceRows(heads, rows);
}

function materializeWorkspaceRows(heads: unknown[], rows: unknown[]): unknown[] {
  const grouped = new Map<string, unknown[]>();
  const invalidRows: unknown[] = [];
  for (const row of rows) {
    if (!isRecord(row) || typeof row['aggregateId'] !== 'string') invalidRows.push(row);
    else {
      const own = grouped.get(row['aggregateId']) ?? [];
      own.push(row);
      grouped.set(row['aggregateId'], own);
    }
  }
  const logical = heads.map((head) => {
    const id = isRecord(head) ? head['aggregateId'] : undefined;
    const ownRows = typeof id === 'string' ? (grouped.get(id) ?? []) : [];
    if (typeof id === 'string') grouped.delete(id);
    return materializeWorkspaceStorage(head, ownRows);
  });
  for (const [aggregateId, ownRows] of grouped)
    logical.push({ aggregateId, formatVersion: 2, historyEvidence: ownRows });
  if (invalidRows.length) logical.push({ formatVersion: 2, historyEvidence: invalidRows });
  return logical;
}

/** Full logical values for existing lifecycle/publication owners in their original transaction. */
export function createVideoWorkspaceStore(tx: WorkspaceStorageWriteTransaction) {
  return {
    async get(aggregateId: string): Promise<unknown> {
      return (await readWorkspaceStorage(tx, aggregateId)).logical;
    },
    getAll: () => readAllWorkspaceStorage(tx),
    async put(value: unknown): Promise<void> {
      const workspace =
        isRecord(value) && (value['formatVersion'] === 6 || value['formatVersion'] === 7)
          ? inspectVideoWorkspace(value, readSpeedRamps).workspace
          : parseVideoWorkspace(value);
      if (!workspace) throw new Error('Invalid workspace replacement.');
      const stored = await readWorkspaceStorage(tx, workspace.aggregateId);
      if (stored.logical !== undefined) {
        const previous = inspectStoredWorkspace(stored).workspace;
        if (!previous) throw new Error('Invalid existing workspace replacement.');
        requireSameWorkspaceClock(previous, workspace);
      }
      if (isRampWorkspace(workspace)) {
        await replaceRampWorkspaceStorage(tx, workspace);
        return;
      }
      const indexed = withReviewWorkspaceUsage(workspace);
      await replaceWorkspaceStorage(tx, workspace, indexed.usageReferenceKeys);
    },
    async delete(aggregateId: string): Promise<void> {
      await deleteWorkspaceRows(tx, aggregateId);
      await tx.objectStore(VIDEO_WORKSPACES_STORE).delete(aggregateId);
    },
  };
}
