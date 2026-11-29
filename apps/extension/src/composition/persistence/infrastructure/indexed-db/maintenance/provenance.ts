import type { IDBPDatabase } from 'idb';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { compareIndexedDbKeys, initDB } from '../core';
import { IMAGE_WORKSPACES_STORE, MEDIA_LIBRARY_STORE, STATE_MANAGER_STORE } from '../core.stores';
import { runWithPersistenceMutationPermit } from '../../mutation-barrier';
import { sanitizeStoredProvenance } from './provenance-fields';

const PROVENANCE_PAGE_SIZE = 128;
const DOMAIN = 'maintenance';
const COMPLETE = { complete: true } as const;
const OPAQUE_BOOKMARK =
  /^(?:(?:(?:recording|project-asset|export|scenario-asset|image-project|web-snapshot):)?[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}|image-project:legacy:[a-f0-9]{64})$/iu;

type Progress = typeof COMPLETE | { after: IDBValidKey };

interface MaintenanceOptions {
  signal?: AbortSignal | undefined;
  mutate?: (operation: () => Promise<Progress>) => Promise<Progress>;
}

function progressKey(storeName: string): [string, string] {
  return [DOMAIN, `provenance-v1:${storeName}`];
}

function isOpaqueBookmark(key: unknown): key is string {
  return typeof key === 'string' && key.trim() === key && OPAQUE_BOOKMARK.test(key);
}

function readProgress(value: unknown): Progress | undefined {
  if (!isPlainRecord(value) || !isPlainRecord(value['value'])) return undefined;
  const progress = value['value'];
  if (progress['complete'] === true) return COMPLETE;
  const after = progress['after'];
  return isOpaqueBookmark(after) ? { after } : undefined;
}

function resumeRange(
  progress: Progress | undefined,
  previous: IDBValidKey | undefined
): IDBKeyRange | undefined {
  const saved = progress && 'after' in progress ? progress.after : undefined;
  const after =
    saved !== undefined && (previous === undefined || compareIndexedDbKeys(saved, previous) > 0)
      ? saved
      : previous;
  return after === undefined ? undefined : IDBKeyRange.lowerBound(after, true);
}

async function advanceStore(
  db: IDBPDatabase,
  name: string,
  previous: IDBValidKey | undefined,
  signal: AbortSignal | undefined
): Promise<Progress> {
  if (signal?.aborted) return COMPLETE;
  const tx = db.transaction([STATE_MANAGER_STORE, name], 'readwrite');
  void tx.done.catch(() => undefined);
  try {
    const progressStore = tx.objectStore(STATE_MANAGER_STORE);
    const key = progressKey(name);
    const progress = readProgress(await progressStore.get(key));
    if (progress === COMPLETE) {
      await tx.done;
      return COMPLETE;
    }
    const source = tx.objectStore(name);
    const range = resumeRange(progress, previous);
    const rows: unknown[] = await source.getAll(range, PROVENANCE_PAGE_SIZE);
    const complete = rows.length < PROVENANCE_PAGE_SIZE;
    const keys = complete ? [] : await source.getAllKeys(range, PROVENANCE_PAGE_SIZE);
    const after = keys.at(-1);
    if (!complete && after === undefined) throw new Error('Provenance page lost its key.');
    if (signal?.aborted) {
      await tx.done;
      return COMPLETE;
    }
    const writes: Promise<unknown>[] = [];
    for (const row of rows) {
      const next = sanitizeStoredProvenance(name, row, true);
      if (next !== row) writes.push(source.put(next));
    }
    await Promise.all(writes);
    if (signal?.aborted) {
      tx.abort();
      await tx.done.catch(() => undefined);
      return COMPLETE;
    }
    // Archive IDs can contain URLs. Keep those positions only in this pass.
    const bookmark = keys.findLast(isOpaqueBookmark);
    if (complete || bookmark !== undefined)
      await progressStore.put({
        domain: key[0],
        key: key[1],
        updatedAtEpochMs: Date.now(),
        value: complete ? COMPLETE : { after: bookmark },
      });
    await tx.done;
    return after === undefined ? COMPLETE : { after };
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* The failed request may already have aborted the transaction. */
    }
    await tx.done.catch(() => undefined);
    throw error;
  }
}

/** Repair preexisting rows and release the persistence mutation permit between pages. */
export async function runProvenanceUrlMaintenance(
  db: IDBPDatabase,
  options: MaintenanceOptions = {}
): Promise<void> {
  for (const name of [MEDIA_LIBRARY_STORE, IMAGE_WORKSPACES_STORE]) {
    if (options.signal?.aborted) return;
    const progress = readProgress(await db.get(STATE_MANAGER_STORE, progressKey(name)));
    if (progress === COMPLETE) continue;
    let previous: IDBValidKey | undefined;
    while (!options.signal?.aborted) {
      const step = () => advanceStore(db, name, previous, options.signal);
      const result = await (options.mutate ? options.mutate(step) : step());
      if ('complete' in result) break;
      previous = result.after;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
}

/** Canonical writes sanitize new data. Gallery only backfills rows already in storage. */
export async function maintainProvenanceUrls(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await runProvenanceUrlMaintenance(await initDB(), {
    signal,
    mutate: (step) => runWithPersistenceMutationPermit(step),
  });
}
