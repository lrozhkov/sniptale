import { materializeVideoWorkspaceProject } from '../review-workspaces/project-metadata';
import { parseImageWorkspaceEntry } from '../image-workspaces/parser';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { promoteReferencedMediaLifecycles } from './promotion';
import { createScenarioProjectStore, materializeScenarioPage } from '../scenario/storage';
import { createVideoWorkspaceStore, materializeReviewPage } from '../review-workspaces/storage';
import { promoteReviewSourceLifecycles } from '../review-workspaces/new-reference-admission';
import { parseVideoWorkspace } from '../review-workspaces/parser';
import { promoteProjectSourceLifecycles } from '../projects/new-reference-admission';
import { promoteScenarioSourceLifecycles } from '../scenario/library-publication';
import {
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  IMAGE_WORKSPACES_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  STORE_NAME,
  RETENTION_CLASS_INDEX,
  type IndexedDbWriteTransaction,
} from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { isRecord } from '../infrastructure/indexed-db/read-primitives';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import { parseVideoProjectEntry } from '../projects/read-guards';
import { parseScenarioProjectEntry } from '../scenario/read-guards';
import { promoteLibraryLifecycle } from './contracts';
import {
  repairProjectSourcePage,
  type ProjectSourceProgress,
  type RetentionConsumer,
} from './project-source-retention-candidates';

const REPAIR_PAGE_SIZE = 128;

interface RepairPage {
  rows: unknown[];
  range: IDBKeyRange;
}

interface RepairOwner {
  root: string;
  stores: readonly string[];
  temporary?: true;
  consumer?: RetentionConsumer;
  repair(tx: IndexedDbWriteTransaction, page: RepairPage, now: number): Promise<number>;
}

async function repairMontages(
  tx: IndexedDbWriteTransaction,
  { rows }: RepairPage,
  now: number
): Promise<number> {
  const videoProjects = tx.objectStore(VIDEO_PROJECTS_STORE);
  const stores = {
    mediaLibraryStore: tx.objectStore(MEDIA_LIBRARY_STORE),
    projectAssetStore: tx.objectStore(PROJECT_ASSETS_STORE),
    recordingStore: tx.objectStore(STORE_NAME),
    scenarioAssetStore: tx.objectStore(SCENARIO_ASSETS_STORE),
  };
  let repaired = 0;
  for (const raw of rows) {
    const entry = parseVideoProjectEntry(raw);
    if (!entry || !isRecord(raw)) continue;
    if (entry.lifecycle?.storageClass === 'temporary') {
      await videoProjects.put({ ...raw, lifecycle: promoteLibraryLifecycle(entry.lifecycle, now) });
      repaired++;
    }
    await promoteProjectSourceLifecycles(entry.project, stores, now, entry.history);
  }
  return repaired;
}

async function repairScenarios(
  tx: IndexedDbWriteTransaction,
  { rows }: RepairPage,
  now: number
): Promise<number> {
  const scenarioProjects = createScenarioProjectStore(tx);
  let repaired = 0;
  for (const head of rows) {
    if (!isRecord(head) || typeof head['id'] !== 'string') continue;
    const [raw] = await materializeScenarioPage(tx, [head], IDBKeyRange.only(head['id']));
    const entry = parseScenarioProjectEntry(raw);
    if (!entry || !isRecord(raw)) continue;
    if (entry.lifecycle?.storageClass === 'temporary') {
      await scenarioProjects.put({
        ...raw,
        lifecycle: promoteLibraryLifecycle(entry.lifecycle, now),
      });
      repaired++;
    }
    await promoteScenarioSourceLifecycles(tx, entry, now);
  }
  return repaired;
}

async function repairImageWorkspaces(
  tx: IndexedDbWriteTransaction,
  { rows }: RepairPage,
  now: number
): Promise<number> {
  const mediaStore = tx.objectStore(MEDIA_LIBRARY_STORE);
  const recordingStore = tx.objectStore(STORE_NAME);
  let repaired = 0;
  for (const raw of rows) {
    const workspace = parseImageWorkspaceEntry(raw);
    if (!workspace) continue;
    const sourceMediaId = workspace.sourceMediaId ?? workspace.aggregateId;
    const media = parseMediaLibraryEntry(await mediaStore.get(sourceMediaId));
    if (media?.lifecycle?.storageClass === 'temporary') repaired++;
    await promoteReferencedMediaLifecycles({
      mediaIds: new Set([sourceMediaId]),
      mediaStore,
      recordingStore,
      now,
      preserveOriginalVisibility: workspace.sourceMediaId === undefined,
    });
  }
  return repaired;
}

async function repairReviewWorkspaces(
  tx: IndexedDbWriteTransaction,
  { rows, range }: RepairPage,
  now: number
): Promise<number> {
  const workspaces = createVideoWorkspaceStore(tx);
  const mediaStore = tx.objectStore(MEDIA_LIBRARY_STORE);
  const recordingStore = tx.objectStore(STORE_NAME);
  const assets = tx.objectStore(PROJECT_ASSETS_STORE);
  let repaired = 0;
  for (const raw of await materializeReviewPage(tx, rows, range)) {
    const workspace = parseVideoWorkspace(raw);
    if (!workspace) continue;
    const sourceMediaId = workspace.sourceMediaId ?? workspace.aggregateId;
    const media = parseMediaLibraryEntry(await mediaStore.get(sourceMediaId));
    await promoteReferencedMediaLifecycles({
      mediaIds: new Set([sourceMediaId]),
      mediaStore,
      recordingStore,
      now,
      preserveOriginalVisibility: workspace.sourceMediaId === undefined,
    });
    if (media && !workspace.project) {
      await workspaces.put({
        ...materializeVideoWorkspaceProject(workspace, media.filename),
        revision: workspace.revision + 1,
        updatedAt: Math.max(now, workspace.updatedAt),
      });
      repaired++;
    } else if (media?.lifecycle?.storageClass === 'temporary') repaired++;
    await promoteReviewSourceLifecycles(
      workspace,
      { assets, media: mediaStore, recordings: recordingStore },
      { assets: new Map(), libraryAudioClaims: [] }
    );
  }
  return repaired;
}

function sourceOwners(
  consumer: RetentionConsumer,
  stores: readonly string[],
  repair: RepairOwner['repair']
): RepairOwner[] {
  return [STORE_NAME, MEDIA_LIBRARY_STORE].map((root) => ({
    root,
    stores: [consumer, ...stores],
    temporary: true,
    consumer,
    repair,
  }));
}

const scenarioStores = [
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  SCENARIO_ASSETS_STORE,
];

const owners: readonly RepairOwner[] = [
  {
    root: VIDEO_PROJECTS_STORE,
    stores: [PROJECT_ASSETS_STORE, SCENARIO_ASSETS_STORE],
    temporary: true,
    repair: repairMontages,
  },
  ...sourceOwners(
    VIDEO_PROJECTS_STORE,
    [PROJECT_ASSETS_STORE, SCENARIO_ASSETS_STORE],
    repairMontages
  ),
  {
    root: SCENARIO_PROJECTS_STORE,
    stores: scenarioStores,
    temporary: true,
    repair: repairScenarios,
  },
  ...sourceOwners(SCENARIO_PROJECTS_STORE, scenarioStores, repairScenarios),
  ...sourceOwners(IMAGE_WORKSPACES_STORE, [], repairImageWorkspaces),
  {
    root: VIDEO_WORKSPACES_STORE,
    stores: [VIDEO_WORKSPACE_HISTORY_STORE, PROJECT_ASSETS_STORE],
    repair: repairReviewWorkspaces,
  },
];

/** Repair retained sources in fresh native pages. Failure leaves already committed pages intact. */
export async function repairTemporaryProjectLifecycles(
  now?: number,
  signal?: AbortSignal
): Promise<number> {
  if (signal?.aborted) return 0;
  return runWithIndexedDbMutation(async (db) => {
    let repaired = 0;
    let includeOpaque = true;
    let opaqueAfter: IDBValidKey | undefined;
    for (const owner of owners) {
      let after: IDBValidKey | undefined;
      let progress: ProjectSourceProgress | undefined;
      do {
        if (signal?.aborted) return repaired;
        const tx = db.transaction(
          [...new Set([owner.root, ...owner.stores, MEDIA_LIBRARY_STORE, STORE_NAME])],
          'readwrite'
        );
        try {
          const store = tx.objectStore(owner.root);
          const reader = owner.temporary ? store.index(RETENTION_CLASS_INDEX) : store;
          const query = owner.temporary
            ? IDBKeyRange.bound(
                after === undefined ? ['temporary'] : ['temporary', after],
                ['temporary', []],
                true
              )
            : after === undefined
              ? undefined
              : IDBKeyRange.lowerBound(after, true);
          const [rows, keys]: [unknown[], IDBValidKey[]] = await Promise.all([
            reader.getAll(query, REPAIR_PAGE_SIZE),
            reader.getAllKeys(query, REPAIR_PAGE_SIZE),
          ]);
          const first = keys[0];
          const last = keys.at(-1);
          if (rows.length !== keys.length) throw new Error('Retention page lost its keys.');
          if (first !== undefined && last !== undefined && !signal?.aborted) {
            const range = IDBKeyRange.bound(first, last);
            const repairTime = now ?? Date.now();
            if (
              owner.consumer &&
              (owner.root === MEDIA_LIBRARY_STORE || owner.root === STORE_NAME)
            ) {
              const result = await repairProjectSourcePage(
                tx,
                {
                  source: owner.root,
                  consumer: owner.consumer,
                  rows,
                  after,
                  progress,
                  includeOpaque,
                  opaqueAfter,
                  limit: REPAIR_PAGE_SIZE,
                },
                (project) => owner.repair(tx, { rows: [project], range }, repairTime)
              );
              repaired += result.repaired;
              progress = result.progress;
              includeOpaque = !result.opaqueComplete;
              opaqueAfter = result.progress?.opaqueAfter;
            } else {
              repaired += await owner.repair(tx, { rows, range }, repairTime);
            }
          } else progress = undefined;
          await tx.done;
          after = progress
            ? progress.sourceAfter
            : rows.length === REPAIR_PAGE_SIZE
              ? last
              : undefined;
        } catch (error) {
          return abortIndexedDbMutation(tx, error);
        }
      } while (after !== undefined || progress !== undefined);
    }
    return repaired;
  });
}
