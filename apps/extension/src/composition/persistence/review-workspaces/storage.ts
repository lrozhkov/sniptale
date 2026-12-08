import { sameReviewWorkspaceValue as storageValueEqual } from './history-retention';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { withReviewWorkspaceUsage } from '../media-library/usage-index-keys';
import type { VideoWorkspace } from './contracts';
import type { ReviewOperationLifetime } from '../../../features/video/review/validation';
import { parseVideoWorkspace } from './parser';
import { parseReviewAnnotationEffectSnapshots } from '../../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';
import {
  materializeWorkspaceStorage,
  workspaceStorageHead,
  workspaceStorageRows,
  workspaceStorageBaselineRow,
  workspaceStorageOperationRow,
  type VideoWorkspaceHistoryRow,
} from './storage-format';
import {
  commitAdmittedWorkspaceDelta,
  readAdmittedWorkspaceSnapshot,
  readAdmittedWorkspaceStorage,
  type AdmittedWorkspaceSnapshotRead,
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
  let registry = head['effectSnapshots'];
  if ('historyLength' in head) {
    const version = head['formatVersion'];
    const length = head['historyLength'];
    if (
      (version !== 2 && version !== 3 && version !== 4 && version !== 5) ||
      typeof length !== 'number' ||
      !Number.isSafeInteger(length) ||
      length < 0 ||
      'effectSnapshots' in head
    )
      return null;
    const baseline = await tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE).get([aggregateId, 0]);
    if (!isRecord(baseline) || baseline['aggregateId'] !== aggregateId || baseline['ordinal'] !== 0)
      return null;
    registry = baseline['effectSnapshots'];
  }
  return registry === undefined ? [] : parseReviewAnnotationEffectSnapshots(registry);
}

/** Materializes an already selected indexed head in the same native readonly transaction. */
export async function materializeWorkspaceHead(
  tx: WorkspaceStorageReadTransaction,
  head: unknown
): Promise<unknown> {
  if (!isRecord(head) || typeof head['aggregateId'] !== 'string') return head;
  const rows = await tx
    .objectStore(VIDEO_WORKSPACE_HISTORY_STORE)
    .index('aggregateId')
    .getAll(head['aggregateId']);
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

/** Reads and inspects workspace storage through the confined transaction admission when present. */
export async function readWorkspaceStorageWithInspection(
  tx: WorkspaceStorageReadTransaction,
  aggregateId: string,
  operationLifetime: ReviewOperationLifetime,
  alignWith?: unknown
): Promise<AdmittedWorkspaceSnapshotRead> {
  const admitted = readAdmittedWorkspaceSnapshot(tx, aggregateId, operationLifetime, alignWith);
  if (admitted) return admitted;
  return { storage: await readWorkspaceStorage(tx, aggregateId), inspected: null };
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
  usageReferenceKeys: string[]
): Promise<void> {
  await deleteWorkspaceRows(tx, workspace.aggregateId);
  const store = tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE);
  for (const row of workspaceStorageRows(workspace)) await store.put(row);
  await tx
    .objectStore(VIDEO_WORKSPACES_STORE)
    .put(workspaceStorageHead(workspace, usageReferenceKeys));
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
): Promise<boolean> {
  const { storage, previous, workspace, mode, usageReferenceKeys } = args;
  if (
    !isRecord(storage.head) ||
    (storage.head['formatVersion'] !== 3 && storage.head['formatVersion'] !== 5) ||
    (workspace.formatVersion !== 2 && workspace.formatVersion !== 4) ||
    (mode === 'replace' && args.retentionStart === undefined)
  )
    return false;
  const start = storage.head['historyStart'];
  if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0) return false;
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
    if (!storageValueEqual(operation, previous.history[oldIndex])) return false;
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
  await applyWorkspaceDelta(tx, storage, {
    aggregateId: workspace.aggregateId,
    deleteOrdinals,
    putRows,
    head: workspaceStorageHead(workspace, usageReferenceKeys, nextStart),
    admittedWorkspace: workspace,
  });
  return true;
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
  }
): Promise<void> {
  const { storage, previous, workspace, usageReferenceKeys, mode } = args;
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
  if (await writeCompleteWorkspaceDelta(tx, args)) return;
  const retained = mode === 'append' ? previous.cursor : previous.history.length;
  const unchanged =
    unchangedStoredHistory(storage, previous) &&
    storageValueEqual(previous.advanced, workspace.advanced) &&
    previous.history
      .slice(0, retained)
      .every((operation, index) => storageValueEqual(operation, workspace.history[index]));
  if (mode === 'replace' || !unchanged) {
    await replaceWorkspaceStorage(tx, workspace, usageReferenceKeys);
    return;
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
  await applyWorkspaceDelta(tx, storage, {
    aggregateId: workspace.aggregateId,
    deleteOrdinals,
    putRows,
    head: workspaceStorageHead(workspace, usageReferenceKeys),
    admittedWorkspace: workspace,
  });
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
      const workspace = parseVideoWorkspace(value);
      if (!workspace) throw new Error('Invalid workspace replacement.');
      const stored = await readWorkspaceStorage(tx, workspace.aggregateId);
      if (stored.logical !== undefined && !parseVideoWorkspace(stored.logical))
        throw new Error('Invalid existing workspace replacement.');
      const indexed = withReviewWorkspaceUsage(workspace);
      await replaceWorkspaceStorage(tx, workspace, indexed.usageReferenceKeys);
    },
    async delete(aggregateId: string): Promise<void> {
      await deleteWorkspaceRows(tx, aggregateId);
      await tx.objectStore(VIDEO_WORKSPACES_STORE).delete(aggregateId);
    },
  };
}
