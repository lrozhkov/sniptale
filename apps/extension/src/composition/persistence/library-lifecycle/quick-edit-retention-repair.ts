import { retainedSequenceSources } from '../review-workspaces/sequence-sources';
import {
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  REVIEW_WORKSPACE_FORMAT_INDEX,
  STORE_NAME,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACES_STORE,
  compareIndexedDbKeys,
  type IndexedDbWriteTransaction,
  type initDB,
} from '../infrastructure/indexed-db/core';
import {
  ROW_REFERENCE_INDEX,
  UNKNOWN_HISTORY_REFERENCES,
} from '../infrastructure/indexed-db/row-index-contract';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { promoteReviewSourceLifecycles } from '../review-workspaces/new-reference-admission';
import { parseVideoWorkspace } from '../review-workspaces/parser';
import { materializeVideoWorkspaceProject } from '../review-workspaces/project-metadata';
import { createVideoWorkspaceStore, readWorkspaceStorage } from '../review-workspaces/storage';
import { promoteReferencedMediaLifecycles } from './promotion';
import { readReferencePrimaryKeys } from './project-source-retention-candidates';

type Database = Awaited<ReturnType<typeof initDB>>;

const stores = [
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  MEDIA_LIBRARY_STORE,
  STORE_NAME,
  PROJECT_ASSETS_STORE,
];

interface RepairOptions {
  limit: number;
  now?: number | undefined;
  signal?: AbortSignal | undefined;
  includeOpaque: boolean;
}

async function collectReviewCandidates(
  db: Database,
  candidates: Set<string>,
  options: RepairOptions
): Promise<void> {
  const indexes = [
    ...[1, 2, 3].map((format) => ({
      store: VIDEO_WORKSPACES_STORE,
      index: REVIEW_WORKSPACE_FORMAT_INDEX,
      key: format,
    })),
    ...(options.includeOpaque
      ? [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE].map((store) => ({
          store,
          index: ROW_REFERENCE_INDEX,
          key: UNKNOWN_HISTORY_REFERENCES,
        }))
      : []),
  ];
  for (const { store, index, key } of indexes) {
    let after: IDBValidKey | undefined;
    do {
      if (options.signal?.aborted) return;
      const tx = db.transaction(store, 'readonly');
      const keys: IDBValidKey[] = await readReferencePrimaryKeys(
        tx.objectStore(store).index(index),
        key,
        after,
        options.limit
      );
      await tx.done;
      for (const primaryKey of keys) {
        const id = Array.isArray(primaryKey) ? primaryKey[0] : primaryKey;
        if (typeof id === 'string') candidates.add(id);
      }
      after = keys.length === options.limit ? keys.at(-1) : undefined;
    } while (after !== undefined);
  }
}

async function repairReviewWorkspace(
  tx: IndexedDbWriteTransaction,
  id: string,
  now: number
): Promise<number> {
  const { logical } = await readWorkspaceStorage(tx, id);
  const workspace = parseVideoWorkspace(logical);
  if (!workspace) return 0;

  const mediaStore = tx.objectStore(MEDIA_LIBRARY_STORE);
  const recordingStore = tx.objectStore(STORE_NAME);
  const sourceIds =
    workspace.formatVersion === 5
      ? retainedSequenceSources(workspace).flatMap((source) =>
          source.mediaId ? [source.mediaId] : []
        )
      : [workspace.sourceMediaId ?? workspace.aggregateId];
  const sources = await Promise.all(
    [...new Set(sourceIds)].map(async (id) => parseMediaLibraryEntry(await mediaStore.get(id)))
  );
  const media = sources[0];
  await promoteReferencedMediaLifecycles({
    mediaIds: new Set(sourceIds),
    mediaStore,
    recordingStore,
    now,
    preserveOriginalVisibility: workspace.sourceMediaId === undefined,
  });
  const addProject = media && !workspace.project;
  if (addProject) {
    await createVideoWorkspaceStore(tx).put({
      ...materializeVideoWorkspaceProject(workspace, media.filename),
      revision: workspace.revision + 1,
      updatedAt: Math.max(now, workspace.updatedAt),
    });
  }
  await promoteReviewSourceLifecycles(
    workspace,
    { assets: tx.objectStore(PROJECT_ASSETS_STORE), media: mediaStore, recordings: recordingStore },
    { assets: new Map(), libraryAudioClaims: [] }
  );
  return addProject || sources.some((item) => item?.lifecycle?.storageClass === 'temporary')
    ? 1
    : 0;
}

/** Re-admit the selected graph in primary key order to preserve legacy source visibility. */
export async function repairSelectedReviewWorkspaces(
  db: Database,
  candidates: Set<string>,
  options: RepairOptions
): Promise<number> {
  await collectReviewCandidates(db, candidates, options);
  const ids = [...candidates].sort(compareIndexedDbKeys);
  let repaired = 0;
  for (let offset = 0; offset < ids.length && !options.signal?.aborted; offset += options.limit) {
    const tx = db.transaction(stores, 'readwrite');
    const now = options.now ?? Date.now();
    try {
      for (const id of ids.slice(offset, offset + options.limit))
        repaired += await repairReviewWorkspace(tx, id, now);
      await tx.done;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  }
  return repaired;
}
