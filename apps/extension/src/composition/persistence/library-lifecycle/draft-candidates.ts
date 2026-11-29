import { initDB, MEDIA_LIBRARY_STORE } from '../infrastructure/indexed-db/core';
import { DRAFT_EXPIRY_INDEX } from '../infrastructure/indexed-db/row-index-contract';
import type { MediaLibraryEntry } from '../media-library/contracts';
import { parseMediaLibraryEntry } from '../media-library/read-guards';

export const DRAFT_EXPIRY_PAGE_SIZE = 64;

interface DraftCandidateOptions {
  includeUnexpired: boolean;
  now: number;
  ordinaryRetention: number | null;
  videoRetention: number | null;
  signal?: AbortSignal | undefined;
}

export type DraftCandidate = Pick<
  MediaLibraryEntry,
  'id' | 'source' | 'lifecycle' | 'createdAt' | 'originalSaveId'
>;

function readCandidate(value: unknown): DraftCandidate | null {
  const entry = parseMediaLibraryEntry(value);
  if (!entry) return null;
  const { id, source, lifecycle, createdAt, originalSaveId } = entry;
  return {
    id,
    source,
    createdAt,
    ...(lifecycle === undefined ? {} : { lifecycle }),
    ...(originalSaveId === undefined ? {} : { originalSaveId }),
  };
}

/** Freeze the identities and lifetimes that the explicit command can change. */
async function readManualSnapshot(signal?: AbortSignal): Promise<DraftCandidate[]> {
  const db = await initDB();
  const tx = db.transaction(MEDIA_LIBRARY_STORE, 'readonly');
  void tx.done.catch(() => undefined);
  const candidates: DraftCandidate[] = [];
  let cursor = await tx.store.index(DRAFT_EXPIRY_INDEX).openCursor();
  while (cursor && !signal?.aborted) {
    const entry = readCandidate(cursor.value);
    if (entry) candidates.push(entry);
    cursor = await cursor.continue();
  }
  await tx.done;
  return candidates;
}

/** Discover only active drafts in the selected deadline ranges. Release each read before writes. */
export async function* readDraftCandidatePages(
  options: DraftCandidateOptions
): AsyncGenerator<DraftCandidate[]> {
  if (options.signal?.aborted) return;
  if (options.includeUnexpired) {
    const candidates = await readManualSnapshot(options.signal);
    for (let offset = 0; offset < candidates.length; offset += DRAFT_EXPIRY_PAGE_SIZE) {
      if (options.signal?.aborted) return;
      yield candidates.slice(offset, offset + DRAFT_EXPIRY_PAGE_SIZE);
    }
    return;
  }

  const groups = [
    ['ordinary', options.ordinaryRetention],
    ['video', options.videoRetention],
  ] as const;
  for (const [group, retention] of groups) {
    if (options.signal?.aborted) return;
    if (retention === null) continue;
    const cutoff = options.now - retention;
    // An array sorts after string IDs, so the inclusive cutoff also admits every tie.
    const upper = [group, cutoff, []];
    let lower: IDBValidKey | undefined = [group];
    const db = await initDB();
    while (lower !== undefined && !options.signal?.aborted) {
      const tx = db.transaction(MEDIA_LIBRARY_STORE, 'readonly');
      void tx.done.catch(() => undefined);
      const range = IDBKeyRange.bound(lower, upper, true);
      let cursor = await tx.store.index(DRAFT_EXPIRY_INDEX).openCursor(range);
      const entries: DraftCandidate[] = [];
      lower = undefined;
      for (let count = 1; cursor && !options.signal?.aborted; count++) {
        const entry = readCandidate(cursor.value);
        if (entry) entries.push(entry);
        if (count === DRAFT_EXPIRY_PAGE_SIZE) {
          lower = cursor.key;
          break;
        }
        cursor = await cursor.continue();
      }
      await tx.done;
      if (entries.length && !options.signal?.aborted) yield entries;
    }
  }
}
