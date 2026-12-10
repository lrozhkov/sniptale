import { initDB, TRASHED_AT_INDEX, VIDEO_PROJECTS_STORE } from '../infrastructure/indexed-db/core';
import {
  getTrashIndexRange,
  visitIndexedDbStoreRows,
} from '../infrastructure/indexed-db/read-primitives';
import { readUntilIndexedDbTransactionEnds } from '../infrastructure/indexed-db/transaction';
import { parseVideoProjectEntry } from './read-guards';
import type { VideoProjectEntry } from './contracts';

/** Read valid project entries in descending update order without mutation dependencies. */
export async function listVideoProjectEntries(): Promise<VideoProjectEntry[]> {
  const db = await initDB();
  const tx = db.transaction([VIDEO_PROJECTS_STORE], 'readonly');
  void tx.done.catch(() => undefined);
  try {
    const entries: VideoProjectEntry[] = [];
    await visitIndexedDbStoreRows(tx.objectStore(VIDEO_PROJECTS_STORE), (raw) => {
      const entry = parseVideoProjectEntry(raw);
      if (entry) entries.push(entry);
      return true;
    });
    await tx.done;
    return entries.sort((left, right) => right.updatedAt - left.updatedAt);
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // A completed transaction needs no abort.
    }
    await tx.done.catch(() => undefined);
    throw error;
  }
}

/** Read only valid trashed project entries via the sparse lifecycle.trashedAt index. */
export async function listTrashedVideoProjectEntries(
  options: { maxTrashedAt?: number; signal?: AbortSignal } = {}
): Promise<VideoProjectEntry[]> {
  options.signal?.throwIfAborted();
  const range = getTrashIndexRange(options.maxTrashedAt);
  if (!range) return [];
  const db = await initDB();
  options.signal?.throwIfAborted();
  const tx = db.transaction([VIDEO_PROJECTS_STORE], 'readonly');
  const entries = await readUntilIndexedDbTransactionEnds(tx, async () => {
    const rawEntries: unknown[] = await tx
      .objectStore(VIDEO_PROJECTS_STORE)
      .index(TRASHED_AT_INDEX)
      .getAll(range);
    options.signal?.throwIfAborted();
    const parsed: VideoProjectEntry[] = [];
    for (const raw of rawEntries) {
      const entry = parseVideoProjectEntry(raw);
      const trashedAt = entry?.lifecycle?.trashedAt;
      if (
        entry &&
        trashedAt !== undefined &&
        (options.maxTrashedAt === undefined || trashedAt <= options.maxTrashedAt)
      ) {
        parsed.push(entry);
      }
    }
    return parsed.sort((left, right) => right.updatedAt - left.updatedAt);
  });
  options.signal?.throwIfAborted();
  return entries;
}
