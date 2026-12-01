import {
  IMAGE_WORKSPACES_STORE,
  TRASHED_AT_INDEX,
  initDB,
} from '../infrastructure/indexed-db/core';
import { getTrashIndexRange } from '../infrastructure/indexed-db/read-primitives';
import type { LibraryLifecycle } from '../library-lifecycle/contracts';
import { parseImageWorkspaceEntry } from './parser';

interface TrashedImageWorkspaceProject {
  aggregateId: string;
  lifecycle: LibraryLifecycle;
  revision: number;
}

/** Find expired Image project roots. Deletion revalidates the selected lifecycle and revision. */
export async function listTrashedImageWorkspaceProjects({
  maxTrashedAt,
  signal,
}: {
  maxTrashedAt: number;
  signal?: AbortSignal;
}): Promise<TrashedImageWorkspaceProject[]> {
  signal?.throwIfAborted();
  const range = getTrashIndexRange(maxTrashedAt);
  if (!range) return [];
  const db = await initDB();
  signal?.throwIfAborted();
  const rows: unknown[] = await db.getAllFromIndex(IMAGE_WORKSPACES_STORE, TRASHED_AT_INDEX, range);
  signal?.throwIfAborted();
  return rows
    .flatMap((raw) => {
      const row = parseImageWorkspaceEntry(raw);
      if (row?.lifecycle?.trashedAt === undefined) return [];
      const { aggregateId, lifecycle, revision, updatedAt } = row;
      return [{ aggregateId, lifecycle, revision, updatedAt }];
    })
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .map(({ updatedAt: _updatedAt, ...project }) => project);
}
