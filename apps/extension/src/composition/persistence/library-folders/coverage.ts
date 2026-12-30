import type { IDBPTransaction } from 'idb';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { LIBRARY_FOLDER_STATE_STORE } from '../infrastructure/indexed-db/core.stores';
import { sameConnectionScope, type SyncConnectionScope } from '../remote-connection/model';
import { queueHash, parseSyncQueueScope } from '../sync-capture/queue-model';

type Transaction = IDBPTransaction<unknown, string[], 'readonly' | 'readwrite'>;

export function includeFolderHistory(catalog: string, hashes: string[]): string {
  return hashes.length ? queueHash(JSON.stringify([catalog, [...hashes].sort()])) : catalog;
}

/** A previously reviewed catalog cannot authorize detaching a different folder history. */
export async function folderReviewDigest(
  tx: Transaction,
  scope: SyncConnectionScope,
  catalog: string | null
): Promise<string | null> {
  if (!catalog) return null;
  const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
  const stamp: unknown = await state.get('revision');
  const coverage: unknown = await state.get('coverage');
  if ((await state.get('sending')) || (await state.get('incomplete'))) return null;
  if (stamp === undefined && coverage === undefined) return catalog;
  if (
    !isRecord(coverage) ||
    coverage['pending'] !== false ||
    coverage['catalog'] !== catalog ||
    !Array.isArray(coverage['hashes']) ||
    !coverage['hashes'].every(
      (key: unknown): key is string => typeof key === 'string' && /^[a-f0-9]{64}$/u.test(key)
    )
  )
    return null;
  const observed = parseSyncQueueScope(coverage['scope']);
  if (
    !observed ||
    !sameConnectionScope(observed, scope) ||
    coverage['revision'] !== (isRecord(stamp) ? stamp['revision'] : 'initial')
  )
    return null;
  return includeFolderHistory(catalog, coverage['hashes']);
}

export async function foldersSettled(tx: Transaction) {
  const state = tx.objectStore(LIBRARY_FOLDER_STATE_STORE);
  if ((await state.get('sending')) || (await state.get('incomplete'))) return false;
  if ((await state.get('revision')) === undefined) return true;
  return (
    !(await state.index('kind').count('dirty')) && !(await state.index('kind').count('conflict'))
  );
}
