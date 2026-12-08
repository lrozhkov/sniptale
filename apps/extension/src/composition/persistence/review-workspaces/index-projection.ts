import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  UNKNOWN_HISTORY_REFERENCES,
  ROW_REFERENCE_FIELD,
  rowReferenceKey,
  stripRowIndexMetadata,
  stripRowReferenceMetadata,
  withRowReferenceMetadata,
} from '../infrastructure/indexed-db/row-index-contract';
import { collectReviewAssetReferences } from './asset-refs';
import type { ReviewOperation } from '../../../features/video/review/types';
import type { ReviewOperationLifetime } from '../../../features/video/review/validation';
import type { VideoWorkspace } from './contracts';
import { sameReviewWorkspaceValue } from './history-retention';
import { getAdmittedVideoWorkspaceSnapshot, inspectVideoWorkspace } from './parser';
import {
  materializeWorkspaceStorage,
  workspaceStorageBaselineRow,
  workspaceStorageHead,
  type VideoWorkspaceHead,
  type VideoWorkspaceHistoryRow,
} from './storage-format';

export const WORKSPACE_HEAD_STORE = 'video_workspaces';
export const WORKSPACE_HISTORY_STORE = 'video_workspace_history';
interface WorkspaceIndexCursor {
  readonly value: unknown;
  update?: ((value: unknown) => Promise<unknown>) | undefined;
  continue(): Promise<WorkspaceIndexCursor | null>;
}

/** The existing native transaction supplies only these scoped source capabilities. */
export interface WorkspaceIndexTransaction {
  objectStore(name: string): {
    get(key: IDBValidKey): Promise<unknown>;
    index(name: string): { getAll(key: IDBValidKey): Promise<unknown[]> };
    put?: ((value: unknown, key?: IDBValidKey) => Promise<IDBValidKey>) | undefined;
    add?: ((value: unknown, key?: IDBValidKey) => Promise<IDBValidKey>) | undefined;
    delete?: ((key: IDBValidKey | IDBKeyRange) => Promise<void>) | undefined;
    clear?: (() => Promise<void>) | undefined;
    openCursor(): Promise<WorkspaceIndexCursor | null>;
  };
}

export interface WorkspaceStorageDelta {
  readonly aggregateId: string;
  readonly deleteOrdinals: readonly number[];
  readonly putRows: readonly VideoWorkspaceHistoryRow[];
  readonly head: VideoWorkspaceHead;
  readonly admittedWorkspace?: VideoWorkspace | undefined;
}

interface WorkspaceIndexTransactionBinding {
  readonly mode: IDBTransactionMode;
  readonly afterPending: <T>(run: () => Promise<T>) => Promise<T>;
  readonly serialized: <T>(run: () => Promise<T>) => Promise<T>;
  readonly isAborted: () => boolean;
}

interface AdmittedWorkspaceRead {
  readonly txToken: symbol;
  readonly aggregateId: string;
  readonly version: string;
  readonly ordinals: ReadonlySet<number>;
  readonly rowsByOrdinal: ReadonlyMap<number, Record<string, unknown>>;
  readonly verifiedOperationsByOrdinal: ReadonlyMap<number, ReviewOperation> | null;
  readonly sourceDuration: number | null;
  readonly hasFullRawRows: boolean;
}

export interface AdmittedWorkspaceSnapshotRead {
  readonly storage: { head: unknown; rows: unknown[]; logical: unknown };
  readonly inspected: ReturnType<typeof inspectVideoWorkspace> | null;
}

interface WorkspaceIndexAdmission {
  read(aggregateId: string): Promise<{ head: unknown; rows: unknown[]; logical: unknown }>;
  readAndInspect(
    aggregateId: string,
    operationLifetime: ReviewOperationLifetime,
    alignWith?: unknown
  ): Promise<AdmittedWorkspaceSnapshotRead>;
  commitDelta(storage: object, delta: WorkspaceStorageDelta): Promise<boolean>;
}

const txAdmissions = new WeakMap<object, WorkspaceIndexAdmission>();
const admittedReads = new WeakMap<object, AdmittedWorkspaceRead>();

function deepFreeze(value: unknown, seen = new Set<object>()): void {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value) || seen.has(value))
    return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item, seen);
  } else {
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key], seen);
    }
  }
  Object.freeze(value);
}

function createAdmittedWorkspaceRead(
  txToken: symbol,
  aggregateId: string,
  version: string,
  rawHead: unknown,
  rawRows: readonly unknown[],
  strippedRows: readonly unknown[]
): AdmittedWorkspaceRead | null {
  if (!isRecord(rawHead) || rawHead['aggregateId'] !== aggregateId) return null;
  const headKeys = rawHead[ROW_REFERENCE_FIELD];
  if (!Array.isArray(headKeys) || headKeys.includes(UNKNOWN_HISTORY_REFERENCES)) return null;
  if (rawRows.length !== strippedRows.length) return null;
  const ordinals = new Set<number>();
  const rowsByOrdinal = new Map<number, Record<string, unknown>>();
  for (let index = 0; index < rawRows.length; index++) {
    const row = rawRows[index];
    const stripped = strippedRows[index];
    if (
      !isRecord(row) ||
      !isRecord(stripped) ||
      row['aggregateId'] !== aggregateId ||
      typeof row['ordinal'] !== 'number' ||
      !Number.isSafeInteger(row['ordinal']) ||
      row['ordinal'] < 0 ||
      ordinals.has(row['ordinal'])
    )
      return null;
    const rowKeys = row[ROW_REFERENCE_FIELD];
    if (!Array.isArray(rowKeys) || rowKeys.length > 0) return null;
    ordinals.add(row['ordinal']);
    rowsByOrdinal.set(row['ordinal'], stripped);
  }
  if (!rowsByOrdinal.has(0)) return null;
  return Object.freeze({
    txToken,
    aggregateId,
    version,
    ordinals,
    rowsByOrdinal,
    verifiedOperationsByOrdinal: null,
    sourceDuration: null,
    hasFullRawRows: true,
  });
}

function createAlignedAdmittedWorkspaceRead(
  txToken: symbol,
  aggregateId: string,
  version: string,
  rawHead: unknown,
  rawRows: readonly unknown[],
  strippedRows: readonly unknown[],
  verifiedOperationsByOrdinal: ReadonlyMap<number, ReviewOperation>,
  sourceDuration: number
): AdmittedWorkspaceRead | null {
  if (verifiedOperationsByOrdinal.has(0)) return null;
  if (!isRecord(rawHead) || rawHead['aggregateId'] !== aggregateId) return null;
  const headKeys = rawHead[ROW_REFERENCE_FIELD];
  if (!Array.isArray(headKeys) || headKeys.includes(UNKNOWN_HISTORY_REFERENCES)) return null;
  if (rawRows.length !== strippedRows.length) return null;
  const ordinals = new Set<number>();
  const rowsByOrdinal = new Map<number, Record<string, unknown>>();
  for (let index = 0; index < rawRows.length; index++) {
    const row = rawRows[index];
    const stripped = strippedRows[index];
    if (
      !isRecord(row) ||
      !isRecord(stripped) ||
      row['aggregateId'] !== aggregateId ||
      typeof row['ordinal'] !== 'number' ||
      !Number.isSafeInteger(row['ordinal']) ||
      row['ordinal'] < 0 ||
      ordinals.has(row['ordinal'])
    )
      return null;
    const rowKeys = row[ROW_REFERENCE_FIELD];
    if (!Array.isArray(rowKeys) || rowKeys.length > 0) return null;
    const ordinal = row['ordinal'];
    ordinals.add(ordinal);
    if (!verifiedOperationsByOrdinal.has(ordinal)) {
      rowsByOrdinal.set(ordinal, stripped);
    }
  }
  if (!ordinals.has(0) || !rowsByOrdinal.has(0)) return null;
  return Object.freeze({
    txToken,
    aggregateId,
    version,
    ordinals,
    rowsByOrdinal,
    verifiedOperationsByOrdinal,
    sourceDuration,
    hasFullRawRows: false,
  });
}

function deriveWorkspaceReferenceKeys(workspace: VideoWorkspace): string[] {
  const keys = new Set([
    rowReferenceKey('media', workspace.aggregateId),
    rowReferenceKey('media', workspace.sourceMediaId ?? workspace.aggregateId),
  ]);
  for (const ref of collectReviewAssetReferences(workspace)) {
    if (ref.startsWith('project-asset:'))
      keys.add(rowReferenceKey('project-asset', ref.slice('project-asset:'.length)));
  }
  return [...keys];
}

function stripHeadSummaryFields(head: unknown): Record<string, unknown> | null {
  const cleaned = stripRowReferenceMetadata(head);
  if (!isRecord(cleaned)) return null;
  const { usageReferenceKeys: _ignored, ...rest } = cleaned;
  return rest;
}

function physicalDeltaMatchesAdmittedWorkspace(
  head: VideoWorkspaceHead,
  fact: AdmittedWorkspaceRead,
  nextOrdinals: ReadonlySet<number>,
  putRowsByOrdinal: ReadonlyMap<number, VideoWorkspaceHistoryRow>,
  workspace: VideoWorkspace
): boolean {
  if (!isRecord(head) || head['aggregateId'] !== workspace.aggregateId) return false;
  const complete = workspace.formatVersion === 2 || workspace.formatVersion === 4;
  let historyStart = 0;
  if (complete) {
    const start = head['historyStart'];
    if (
      typeof start !== 'number' ||
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !Number.isSafeInteger(start + workspace.history.length)
    )
      return false;
    historyStart = start;
  } else if ('historyStart' in head) {
    return false;
  }
  const actualHead = stripHeadSummaryFields(head);
  const expectedHead = stripHeadSummaryFields(workspaceStorageHead(workspace, [], historyStart));
  if (!actualHead || !expectedHead || !sameReviewWorkspaceValue(actualHead, expectedHead))
    return false;
  if (nextOrdinals.size !== workspace.history.length + 1) return false;
  const baselineRow = putRowsByOrdinal.get(0) ?? fact.rowsByOrdinal.get(0);
  if (
    !baselineRow ||
    !sameReviewWorkspaceValue(
      stripRowReferenceMetadata(baselineRow),
      workspaceStorageBaselineRow(workspace)
    )
  )
    return false;
  for (let index = 0; index < workspace.history.length; index++) {
    const ordinal = historyStart + index + 1;
    if (!nextOrdinals.has(ordinal)) return false;
    const putRow = putRowsByOrdinal.get(ordinal);
    if (putRow !== undefined) {
      if (
        !sameReviewWorkspaceValue(stripRowReferenceMetadata(putRow), {
          aggregateId: workspace.aggregateId,
          ordinal,
          operation: workspace.history[index],
        })
      )
        return false;
      continue;
    }
    const verifiedOperation = fact.verifiedOperationsByOrdinal?.get(ordinal);
    if (verifiedOperation !== undefined) {
      if (
        fact.sourceDuration !== workspace.source.duration ||
        !Object.is(verifiedOperation, workspace.history[index])
      )
        return false;
      continue;
    }
    const retainedRow = fact.rowsByOrdinal.get(ordinal);
    if (
      !retainedRow ||
      !sameReviewWorkspaceValue(stripRowReferenceMetadata(retainedRow), {
        aggregateId: workspace.aggregateId,
        ordinal,
        operation: workspace.history[index],
      })
    )
      return false;
  }
  return true;
}

/** Reads workspace storage through the confined transaction-scoped admission if present. */
export function readAdmittedWorkspaceStorage(
  tx: object,
  aggregateId: string
): Promise<{ head: unknown; rows: unknown[]; logical: unknown }> | null {
  const admission = txAdmissions.get(tx);
  return admission ? admission.read(aggregateId) : null;
}

/** Reads and inspects workspace storage inside the confined transaction-scoped admission. */
export function readAdmittedWorkspaceSnapshot(
  tx: object,
  aggregateId: string,
  operationLifetime: ReviewOperationLifetime,
  alignWith?: unknown
): Promise<AdmittedWorkspaceSnapshotRead> | null {
  const admission = txAdmissions.get(tx);
  return admission ? admission.readAndInspect(aggregateId, operationLifetime, alignWith) : null;
}

/** Commits a canonical delta directly when exact in-transaction read facts remain valid. */
export function commitAdmittedWorkspaceDelta(
  tx: object,
  storage: object,
  delta: WorkspaceStorageDelta
): Promise<boolean> | null {
  const admission = txAdmissions.get(tx);
  return admission ? admission.commitDelta(storage, delta) : null;
}

/** Scoped history admission uses the caller's native transaction, never an imported summary. */
export function projectWorkspaceReferenceKeys(head: unknown, rows: readonly unknown[]): string[] {
  const logical = materializeWorkspaceStorage(
    stripRowReferenceMetadata(head),
    rows.map(stripRowReferenceMetadata)
  );
  const { workspace } = inspectVideoWorkspace(logical, 'transient');
  if (!workspace) return [UNKNOWN_HISTORY_REFERENCES];
  return deriveWorkspaceReferenceKeys(workspace);
}

/** Head admission clears changed history and previously unadmitted rows from earlier transactions. */
export function createWorkspaceIndexMutation(tx: WorkspaceIndexTransaction) {
  const txToken = Symbol('workspace-index-tx');
  const pending = new Map<string, Set<number>>();
  const invalidated = new Set<string>();
  const aggregateVersions = new Map<string, number>();
  let globalVersion = 0;
  const versionFor = (aggregateId: string) =>
    `${globalVersion}:${aggregateVersions.get(aggregateId) ?? 0}`;
  const bumpAggregate = (aggregateId: string | undefined) => {
    if (typeof aggregateId === 'string') {
      aggregateVersions.set(aggregateId, (aggregateVersions.get(aggregateId) ?? 0) + 1);
    } else {
      globalVersion++;
    }
  };
  const history = () => tx.objectStore(WORKSPACE_HISTORY_STORE);
  const heads = () => tx.objectStore(WORKSPACE_HEAD_STORE);
  const write = (
    name: string,
    value: unknown,
    method: 'put' | 'add' = 'put',
    key?: IDBValidKey
  ): Promise<IDBValidKey> => {
    const store = tx.objectStore(name);
    const request = store[method];
    if (!request) throw new Error('Workspace index requires a writable transaction.');
    return request.call(store, value, key);
  };
  const remove = (name: string, key: IDBValidKey | IDBKeyRange) => {
    const store = tx.objectStore(name);
    if (!store.delete) throw new Error('Workspace index requires a writable transaction.');
    return store.delete(key);
  };
  const remember = (raw: unknown) => {
    if (
      !isRecord(raw) ||
      typeof raw['aggregateId'] !== 'string' ||
      typeof raw['ordinal'] !== 'number'
    )
      return;
    const ordinals = pending.get(raw['aggregateId']) ?? new Set<number>();
    ordinals.add(raw['ordinal']);
    pending.set(raw['aggregateId'], ordinals);
  };
  const invalidateHead = async (aggregateId: string) => {
    if (invalidated.has(aggregateId)) return;
    const head: unknown = await heads().get(aggregateId);
    if (head !== undefined)
      await write(
        WORKSPACE_HEAD_STORE,
        withRowReferenceMetadata(head, [UNKNOWN_HISTORY_REFERENCES])
      );
    invalidated.add(aggregateId);
  };
  return {
    bindTransaction(wrappedTx: object, binding: WorkspaceIndexTransactionBinding): void {
      txAdmissions.set(wrappedTx, {
        read: (aggregateId: string) =>
          binding.afterPending(async () => {
            if (binding.isAborted()) throw new Error('Workspace index transaction is aborted.');
            const version = versionFor(aggregateId);
            const [rawHead, rawRows] = await Promise.all([
              heads().get(aggregateId),
              history().index('aggregateId').getAll(aggregateId),
            ]);
            const head = stripRowIndexMetadata(rawHead);
            const rows = rawRows.map(stripRowIndexMetadata);
            let fact: AdmittedWorkspaceRead | null = null;
            if (
              binding.mode === 'readwrite' &&
              version === versionFor(aggregateId) &&
              !pending.has(aggregateId) &&
              !invalidated.has(aggregateId)
            ) {
              fact = createAdmittedWorkspaceRead(
                txToken,
                aggregateId,
                version,
                rawHead,
                rawRows,
                rows
              );
            }
            const result = { head, rows, logical: materializeWorkspaceStorage(head, rows) };
            if (fact) {
              deepFreeze(head);
              deepFreeze(rows);
              admittedReads.set(result, fact);
            }
            return result;
          }),
        readAndInspect: (
          aggregateId: string,
          operationLifetime: ReviewOperationLifetime,
          alignWith?: unknown
        ) =>
          binding.afterPending(async () => {
            if (binding.isAborted()) throw new Error('Workspace index transaction is aborted.');
            const version = versionFor(aggregateId);
            const [rawHead, rawRows] = await Promise.all([
              heads().get(aggregateId),
              history().index('aggregateId').getAll(aggregateId),
            ]);
            const head = stripRowIndexMetadata(rawHead);
            const rows = rawRows.map(stripRowIndexMetadata);
            const logical = materializeWorkspaceStorage(head, rows);
            const inspected =
              logical === undefined
                ? null
                : inspectVideoWorkspace(logical, operationLifetime, alignWith);
            let fact: AdmittedWorkspaceRead | null = null;
            if (
              binding.mode === 'readwrite' &&
              version === versionFor(aggregateId) &&
              !pending.has(aggregateId) &&
              !invalidated.has(aggregateId)
            ) {
              const historyStart =
                isRecord(head) &&
                head['formatVersion'] === 5 &&
                typeof head['historyStart'] === 'number' &&
                Number.isSafeInteger(head['historyStart']) &&
                head['historyStart'] >= 0
                  ? head['historyStart']
                  : null;
              const admittedReference =
                operationLifetime === 'transient' &&
                historyStart !== null &&
                inspected?.workspace &&
                inspected.workspace.formatVersion === 4 &&
                inspected.workspace.baseline !== undefined &&
                isRecord(head) &&
                head['historyLength'] === inspected.workspace.history.length
                  ? getAdmittedVideoWorkspaceSnapshot(alignWith)
                  : null;
              if (
                admittedReference &&
                admittedReference.formatVersion === 4 &&
                admittedReference.baseline !== undefined &&
                historyStart !== null &&
                inspected?.workspace &&
                admittedReference.source.duration === inspected.workspace.source.duration
              ) {
                const admittedOperations = new Set(admittedReference.history);
                const verifiedOperationsByOrdinal = new Map<number, ReviewOperation>();
                for (let index = 0; index < inspected.workspace.history.length; index++) {
                  const operation = inspected.workspace.history[index];
                  if (operation && admittedOperations.has(operation)) {
                    verifiedOperationsByOrdinal.set(historyStart + index + 1, operation);
                  }
                }
                fact =
                  verifiedOperationsByOrdinal.size > 0
                    ? createAlignedAdmittedWorkspaceRead(
                        txToken,
                        aggregateId,
                        version,
                        rawHead,
                        rawRows,
                        rows,
                        verifiedOperationsByOrdinal,
                        inspected.workspace.source.duration
                      )
                    : createAdmittedWorkspaceRead(
                        txToken,
                        aggregateId,
                        version,
                        rawHead,
                        rawRows,
                        rows
                      );
              } else {
                fact = createAdmittedWorkspaceRead(
                  txToken,
                  aggregateId,
                  version,
                  rawHead,
                  rawRows,
                  rows
                );
              }
            }
            const storage = { head, rows, logical };
            if (fact) {
              deepFreeze(head);
              if (fact.hasFullRawRows) {
                deepFreeze(rows);
              } else {
                for (const row of fact.rowsByOrdinal.values()) deepFreeze(row);
              }
              admittedReads.set(storage, fact);
            }
            return { storage, inspected };
          }),
        commitDelta: (storage: object, delta: WorkspaceStorageDelta) =>
          binding.serialized(async () => {
            if (binding.isAborted()) throw new Error('Workspace index transaction is aborted.');
            if (binding.mode !== 'readwrite') return false;
            const fact = admittedReads.get(storage);
            if (
              !fact ||
              fact.txToken !== txToken ||
              fact.aggregateId !== delta.aggregateId ||
              fact.version !== versionFor(delta.aggregateId) ||
              pending.has(delta.aggregateId) ||
              invalidated.has(delta.aggregateId) ||
              !isRecord(delta.head) ||
              delta.head['aggregateId'] !== delta.aggregateId
            )
              return false;
            const nextOrdinals = new Set<number>(fact.ordinals);
            const deletedOrdinals = new Set<number>();
            for (const ordinal of delta.deleteOrdinals) {
              if (!Number.isSafeInteger(ordinal) || ordinal <= 0) return false;
              deletedOrdinals.add(ordinal);
              nextOrdinals.delete(ordinal);
            }
            const putRowsByOrdinal = new Map<number, VideoWorkspaceHistoryRow>();
            for (const row of delta.putRows) {
              if (
                !isRecord(row) ||
                row['aggregateId'] !== delta.aggregateId ||
                typeof row['ordinal'] !== 'number' ||
                !Number.isSafeInteger(row['ordinal']) ||
                row['ordinal'] < 0 ||
                putRowsByOrdinal.has(row['ordinal'])
              )
                return false;
              putRowsByOrdinal.set(row['ordinal'], row);
              nextOrdinals.add(row['ordinal']);
            }
            const admittedNext = getAdmittedVideoWorkspaceSnapshot(delta.admittedWorkspace);
            const fastPathMatched =
              admittedNext !== null &&
              physicalDeltaMatchesAdmittedWorkspace(
                delta.head,
                fact,
                nextOrdinals,
                putRowsByOrdinal,
                admittedNext
              );
            let keys: string[];
            if (fastPathMatched && admittedNext) {
              keys = deriveWorkspaceReferenceKeys(admittedNext);
            } else if (fact.hasFullRawRows) {
              const nextRows: unknown[] = [];
              for (const ordinal of nextOrdinals) {
                const row = putRowsByOrdinal.get(ordinal) ?? fact.rowsByOrdinal.get(ordinal);
                if (!row) return false;
                nextRows.push(row);
              }
              keys = projectWorkspaceReferenceKeys(delta.head, nextRows);
            } else {
              return false;
            }
            if (keys.includes(UNKNOWN_HISTORY_REFERENCES)) return false;
            bumpAggregate(delta.aggregateId);
            for (const ordinal of deletedOrdinals) {
              if (!putRowsByOrdinal.has(ordinal) && fact.ordinals.has(ordinal))
                await remove(WORKSPACE_HISTORY_STORE, [delta.aggregateId, ordinal]);
            }
            for (const row of delta.putRows) {
              await write(WORKSPACE_HISTORY_STORE, withRowReferenceMetadata(row, []), 'put');
            }
            await write(WORKSPACE_HEAD_STORE, withRowReferenceMetadata(delta.head, keys), 'put');
            return true;
          }),
      });
    },
    async put(
      store: string,
      raw: unknown,
      method: 'put' | 'add',
      key?: IDBValidKey
    ): Promise<IDBValidKey> {
      const id =
        isRecord(raw) && typeof raw['aggregateId'] === 'string' ? raw['aggregateId'] : undefined;
      bumpAggregate(id);
      if (store === WORKSPACE_HISTORY_STORE) {
        remember(raw);
        return write(
          WORKSPACE_HISTORY_STORE,
          withRowReferenceMetadata(raw, [UNKNOWN_HISTORY_REFERENCES]),
          method,
          key
        );
      }
      const rows: unknown[] =
        typeof id === 'string' ? await history().index('aggregateId').getAll(id) : [];
      const keys = projectWorkspaceReferenceKeys(raw, rows);
      const result = await write(
        WORKSPACE_HEAD_STORE,
        withRowReferenceMetadata(raw, keys),
        method,
        key
      );
      if (typeof id === 'string') {
        if (keys.includes(UNKNOWN_HISTORY_REFERENCES)) invalidated.add(id);
        else invalidated.delete(id);
      }
      if (!keys.includes(UNKNOWN_HISTORY_REFERENCES) && typeof id === 'string') {
        const changed = pending.get(id);
        for (const row of rows) {
          if (!isRecord(row) || typeof row['ordinal'] !== 'number') continue;
          const previousKeys = row[ROW_REFERENCE_FIELD];
          const unadmitted =
            Array.isArray(previousKeys) && previousKeys.includes(UNKNOWN_HISTORY_REFERENCES);
          if (changed?.has(row['ordinal']) || unadmitted) {
            await write(WORKSPACE_HISTORY_STORE, withRowReferenceMetadata(row, []));
          }
        }
        pending.delete(id);
      }
      return result;
    },
    async delete(store: string, key: IDBValidKey | IDBKeyRange): Promise<void> {
      // Range deletes are not used by this owner. Refuse rather than bypass history admission.
      if (store === WORKSPACE_HISTORY_STORE) {
        if (!Array.isArray(key) || typeof key[0] !== 'string')
          throw new Error('Workspace history deletion requires its aggregate identity.');
        bumpAggregate(key[0]);
        await invalidateHead(key[0]);
        await remove(WORKSPACE_HISTORY_STORE, key);
      } else {
        if (typeof key !== 'string')
          throw new Error('Workspace deletion requires its aggregate identity.');
        bumpAggregate(key);
        const rows: unknown[] = await history().index('aggregateId').getAll(key);
        for (const row of rows)
          await write(
            WORKSPACE_HISTORY_STORE,
            withRowReferenceMetadata(row, [UNKNOWN_HISTORY_REFERENCES])
          );
        await remove(WORKSPACE_HEAD_STORE, key);
      }
    },
    async clear(store: string): Promise<void> {
      // Full erasure is an explicit global operation, not candidate deletion admission.
      bumpAggregate(undefined);
      const other = store === WORKSPACE_HISTORY_STORE ? heads() : history();
      let cursor = await other.openCursor();
      while (cursor) {
        if (!cursor.update) throw new Error('Workspace index requires a writable transaction.');
        await cursor.update(withRowReferenceMetadata(cursor.value, [UNKNOWN_HISTORY_REFERENCES]));
        cursor = await cursor.continue();
      }
      const source = tx.objectStore(store);
      if (!source.clear) throw new Error('Workspace index requires a writable transaction.');
      await source.clear();
    },
  };
}
