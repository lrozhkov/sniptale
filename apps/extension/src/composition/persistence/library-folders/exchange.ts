import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  FolderError,
  folderItemKey,
  type FolderSnapshot,
} from '../../../features/media-hub/folders/model';
import { publishMediaHubLibraryChanged } from '../../../features/media-hub/events';
import {
  initDB,
  LIBRARY_FOLDER_STATE_STORE,
  LIBRARY_PLACEMENTS_STORE,
  type IndexedDbWriteTransaction,
} from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import { captureRootKey } from '../sync-capture/contracts';
import { readCaptureRootState } from '../sync-capture/guards';
import {
  FOLDER_QUEUE_STORES,
  folderQueueAdmission,
  parseFolderAttempt,
  recordFolderTransition,
  settleFolderAttempt,
  type FolderAttempt,
  type FolderQueueTarget,
} from '../sync-capture/folder-queue';
import { parseSyncQueueScope, sameQueueScope } from '../sync-capture/queue-model';
import {
  dirtyEntry,
  editKey,
  ITEM_STORES,
  type FolderEdit,
  type FolderMaterial,
} from './lifecycle';
import { FOLDER_STORES, readFolderSnapshot, writeFolderChanges } from './store';
import { folderReviewDigest, includeFolderHistory } from './coverage';

const STATE = LIBRARY_FOLDER_STATE_STORE;
type Pending = {
  queuedAt: number;
  key: string;
  revision: string;
  edit: FolderEdit;
  basis?: string[];
  parents?: string[];
  anchor?: FolderMaterial;
};
export type FolderExchange = {
  token: string;
  revision: string;
  attempt: FolderAttempt | null;
  records: Map<string, string>;
};

async function transaction<T>(
  target: FolderQueueTarget,
  action: (
    tx: IndexedDbWriteTransaction,
    admission: Awaited<ReturnType<typeof folderQueueAdmission>>
  ) => Promise<T>
): Promise<T> {
  return runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(
      [...FOLDER_STORES, ...FOLDER_QUEUE_STORES, ...Object.values(ITEM_STORES)],
      'readwrite'
    );
    try {
      const admission = await folderQueueAdmission(tx, target);
      const result = await action(tx, admission);
      await tx.done;
      return result;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
}

async function tokenFor(tx: IndexedDbWriteTransaction, target: FolderQueueTarget) {
  const coverage: unknown = await tx.objectStore(STATE).get('coverage');
  if (coverage === undefined) return 'initial';
  const scope = isRecord(coverage) && parseSyncQueueScope(coverage['scope']);
  if (
    !scope ||
    !sameQueueScope(scope, target.scope) ||
    !isRecord(coverage) ||
    typeof coverage['token'] !== 'string'
  )
    throw new FolderError('unavailable');
  return coverage['token'];
}

async function pendingRows(
  tx: IndexedDbWriteTransaction,
  target: FolderQueueTarget,
  checked: (input: unknown) => FolderEdit
) {
  const rows: unknown[] = await tx.objectStore(STATE).index('kind').getAll('dirty');
  const result: Pending[] = [];
  for (const raw of rows) {
    if (!isRecord(raw) || typeof raw['revision'] !== 'string') throw new FolderError('unavailable');
    const edit = checked(raw['edit']);
    const key = 'dirty:' + editKey(edit);
    if (raw['key'] !== key) throw new FolderError('unavailable');
    if (typeof raw['queuedAt'] !== 'number' || !Number.isSafeInteger(raw['queuedAt']))
      throw new FolderError('unavailable');
    const row: Pending = { key, revision: raw['revision'], edit, queuedAt: raw['queuedAt'] };
    const base: unknown = await tx.objectStore(STATE).get('parents:' + key);
    if (base !== undefined) {
      if (!isRecord(base) || !Array.isArray(base['parents'])) throw new FolderError('unavailable');
      row.parents = base['parents'].map((value: unknown) => {
        if (typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value))
          throw new FolderError('unavailable');
        return value;
      });
    }
    if (edit.type === 'placement' && edit.value) {
      const anchor = raw['anchor'];
      if (anchor !== undefined) {
        if (
          !isRecord(anchor) ||
          typeof anchor['operationId'] !== 'string' ||
          (anchor['artifact'] !== null && typeof anchor['artifact'] !== 'string') ||
          (edit.item.kind === 'scenario-export') !== (anchor['artifact'] !== null)
        )
          throw new FolderError('unavailable');
        row.anchor = { operationId: anchor['operationId'], artifact: anchor['artifact'] };
      }
      const kind = edit.item.kind === 'scenario-export' ? 'scenario-project' : edit.item.kind;
      const id = edit.item.projectId ?? edit.item.id;
      const owner = await readCaptureRootState(
        tx,
        captureRootKey(target.scope.spaceId, kind, id),
        () => {
          throw new FolderError('stale');
        }
      );
      if (owner?.deleted) row.basis = [];
      else if (owner) row.basis = owner.basis;
      else if ((await tx.objectStore(ITEM_STORES[kind]).getKey(id)) !== undefined) row.basis = [];
    }
    result.push(row);
  }
  return result;
}

export function prepareFolderExchange(
  target: FolderQueueTarget,
  checked: (input: unknown) => FolderEdit,
  freeze: (
    records: Map<string, string>,
    pending: Pending[],
    enrolled: boolean
  ) => FolderAttempt | null,
  publish: boolean
): Promise<FolderExchange | null> {
  return transaction(target, async (tx, { control, enrolled, interval }) => {
    if (control.paused) return null;
    const state = tx.objectStore(STATE);
    const token = await tokenFor(tx, target);
    const records = new Map<string, string>();
    const rows: unknown[] = await state.index('kind').getAll('batch');
    for (const raw of rows) {
      if (
        !isRecord(raw) ||
        typeof raw['hash'] !== 'string' ||
        typeof raw['body'] !== 'string' ||
        raw['key'] !== 'batch:' + raw['hash']
      )
        throw new FolderError('unavailable');
      records.set(raw['hash'], raw['body']);
    }
    let attempt = parseFolderAttempt(await state.get('sending'), target.scope.spaceId);
    if (attempt && !publish) return null;
    if (!attempt && publish) {
      const pending = await pendingRows(tx, target, checked);
      const flush: unknown = await state.get('flush');
      const deadline = Math.max(
        Date.now() - interval,
        isRecord(flush) && typeof flush['through'] === 'number' ? flush['through'] : 0
      );
      if (pending.some((row) => row.queuedAt <= deadline))
        attempt = freeze(records, pending, enrolled);
      if (attempt) {
        await state.put(attempt);
        await recordFolderTransition(tx, control, 'started');
      }
    }
    const stamp: unknown = await state.get('revision');
    const revision = isRecord(stamp) ? stamp['revision'] : 'initial';
    if (typeof revision !== 'string') throw new FolderError('unavailable');
    return { token, revision, attempt, records };
  });
}

export async function verifyFolderPublication(target: FolderQueueTarget, exchange: FolderExchange) {
  return transaction(target, async (tx, { control }) => {
    if (
      control.paused ||
      (await tokenFor(tx, target)) !== exchange.token ||
      JSON.stringify(
        parseFolderAttempt(await tx.objectStore(STATE).get('sending'), target.scope.spaceId)
      ) !== JSON.stringify(exchange.attempt)
    )
      throw new FolderError('stale');
  });
}

export async function commitFolderExchange(
  target: FolderQueueTarget,
  exchange: FolderExchange,
  records: Map<string, string>,
  merge: (
    current: FolderSnapshot,
    pending: Set<string>
  ) => {
    snapshot: FolderSnapshot;
    deferred: boolean;
    anchors?: ReadonlyMap<string, FolderMaterial>;
  },
  concurrentBases: ReadonlyMap<string, string[]> = new Map()
) {
  const result = await transaction(target, async (tx, { control }) => {
    const state = tx.objectStore(STATE);
    if (
      control.paused ||
      (await tokenFor(tx, target)) !== exchange.token ||
      JSON.stringify(parseFolderAttempt(await state.get('sending'), target.scope.spaceId)) !==
        JSON.stringify(exchange.attempt)
    )
      throw new FolderError('stale');
    const before = await readFolderSnapshot(tx);
    if (before.revision !== exchange.revision) throw new FolderError('stale');
    if (exchange.attempt) {
      await settleFolderAttempt(tx, exchange.attempt);
      await recordFolderTransition(tx, control, 'published');
    }
    const keys = await state.index('kind').getAllKeys('dirty');
    const pendingKeys = new Set(keys.map((key) => String(key).slice('dirty:'.length)));
    // A refresh cannot rebase an unsent local intent onto a concurrent remote version.
    for (const [subject, parents] of concurrentBases) {
      if (!pendingKeys.has(subject)) continue;
      const key = 'parents:dirty:' + subject;
      if ((await state.getKey(key)) === undefined)
        await state.put({ key, kind: 'parents', parents });
    }
    const { snapshot, deferred, anchors } = merge(before, pendingKeys);
    if (deferred) await state.put({ key: 'incomplete', kind: 'incomplete' });
    else await state.delete('incomplete');
    const after = await writeFolderChanges(tx, before, snapshot, 'incoming', anchors);
    for (const [hash, body] of records) {
      if (!exchange.records.has(hash))
        await state.put({ key: 'batch:' + hash, kind: 'batch', hash, body });
    }
    const hashes = [...records.keys()].sort();
    if (!after.pending) await state.delete('flush');
    const pending = !!(after.pending || after.conflicts.length || deferred);
    await state.put({
      key: 'coverage',
      kind: 'coverage',
      scope: target.scope,
      token: crypto.randomUUID(),
      revision: after.revision,
      catalog: target.digest,
      pending,
      hashes,
    });
    return {
      changed:
        before.revision !== after.revision ||
        before.pending !== after.pending ||
        before.incomplete !== after.incomplete,
      digest: pending ? null : includeFolderHistory(target.digest, hashes),
    };
  });
  if (result.changed) publishMediaHubLibraryChanged('sync', []);
  return result;
}

export async function markFolderExchangeIncomplete(target: FolderQueueTarget, token: string) {
  const changed = await transaction(target, async (tx, { control }) => {
    if (control.paused || (await tokenFor(tx, target)) !== token) return false;
    const state = tx.objectStore(STATE);
    if (await state.get('incomplete')) return false;
    await state.put({ key: 'incomplete', kind: 'incomplete' });
    await recordFolderTransition(tx, control, 'failed');
    return true;
  });
  if (changed) publishMediaHubLibraryChanged('sync', []);
}

export async function reviewedFolderCatalog(scope: FolderQueueTarget['scope'], digest: string) {
  const db = await initDB();
  const tx = db.transaction([STATE], 'readonly');
  const result = await folderReviewDigest(tx, scope, digest);
  await tx.done;
  return result;
}

/** Re-enrollment starts with the complete local tree and no authority from the previous space. */
export async function detachFolders(tx: IndexedDbWriteTransaction) {
  const state = tx.objectStore(STATE);
  if (!(await state.get('coverage')) && !(await state.get('revision'))) return;
  const snapshot = await readFolderSnapshot(tx);
  for (const key of await state.index('kind').getAllKeys('batch')) await state.delete(key);
  for (const key of await state.index('kind').getAllKeys('parents')) await state.delete(key);
  await state.delete('coverage');
  for (const value of snapshot.folders)
    await state.put(dirtyEntry({ type: 'folder', id: value.id, value }, snapshot.revision));
  for (const value of snapshot.placements) {
    // Drop the former remote anchor before this local item can be moved in another workspace.
    await tx
      .objectStore(LIBRARY_PLACEMENTS_STORE)
      .put({ key: folderItemKey(value.item), ...value });
    await state.put(dirtyEntry({ type: 'placement', item: value.item, value }, snapshot.revision));
  }
}
