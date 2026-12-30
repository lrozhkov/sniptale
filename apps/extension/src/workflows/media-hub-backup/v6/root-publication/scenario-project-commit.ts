import {
  captureScenarioProjectInTransaction,
  readScenarioRevisionFence,
} from '../../../../composition/persistence/sync-capture/capture';
import { SCENARIO_CAPTURE_STORES } from '../../../../composition/persistence/sync-capture/scenario-snapshot';
import { createScenarioProjectStore } from '../../../../composition/persistence/scenario/storage';
import type { DurableAssetLifecyclePermit } from '../../../../composition/persistence/infrastructure/mutation-barrier';
import {
  appendCommittedArchiveRootInTransaction,
  completePhysicalDeleteOperation,
  parseAssetRef,
  type ArchiveRestoreSession,
} from '../../../../composition/persistence/assets';
import {
  AGGREGATE_PRESENTATIONS_STORE,
  ASSET_OPERATIONS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_EXPORTS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  SCENARIO_STEP_EDITOR_DOCUMENTS_STORE,
  STORE_NAME,
  THUMBNAILS_STORE,
  VIDEO_PROJECTS_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import type { initDB } from '../../../../composition/persistence/infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../../../../composition/persistence/infrastructure/indexed-db/mutation';
import { putScenarioProjectBackupRestore } from '../../../../composition/persistence/scenario/backup-restore';
import { parseScenarioAssetEntry } from '../../../../composition/persistence/scenario/read-guards';
import { assertBorrowedScenarioAssetSource } from '../../../../composition/persistence/scenario/library-publication';
import { scenarioAssetRestoreKey } from '../reference-keys';
import type { ArchiveRootPublicationResult } from '../restore';
import type { PreparedScenarioPublication } from './scenario-project-publication';
import { publishMediaHubLibraryChanged } from '../../../../features/media-hub/events';
import { FOLDER_STORES } from '../../../../composition/persistence/library-folders/store';
import {
  prepareArchivePlacements,
  publishArchivePlacements,
  type ArchiveFolderRestore,
  type RestoredFolderItem,
} from '../../../../composition/persistence/library-folders/restore';

type ScenarioProjectPublicationTransaction = ReturnType<
  Awaited<ReturnType<typeof initDB>>['transaction']
>;

async function checkpointScenarioChildren(
  tx: ScenarioProjectPublicationTransaction,
  prepared: PreparedScenarioPublication,
  imported: boolean
): Promise<Record<string, string>> {
  if (imported) {
    return Object.fromEntries(
      [...prepared.assetIds].map(([sourceId, targetId]) => [
        scenarioAssetRestoreKey(sourceId),
        targetId,
      ])
    );
  }
  const childIds: Record<string, string> = {};
  for (const item of prepared.metadata.assets) {
    const existing = parseScenarioAssetEntry(
      await tx.objectStore(SCENARIO_ASSETS_STORE).get(item.entry.id)
    );
    if (existing?.projectId === prepared.targetProjectId) {
      childIds[scenarioAssetRestoreKey(item.entry.id)] = existing.id;
    }
  }
  return childIds;
}

export async function commitScenarioProjectPublication(
  prepared: PreparedScenarioPublication,
  session: ArchiveRestoreSession,
  lifecyclePermit?: DurableAssetLifecyclePermit,
  folders?: ArchiveFolderRestore
): Promise<ArchiveRootPublicationResult> {
  const projectId = prepared.metadata.entry.id;
  const targetId = prepared.targetProjectId;
  const items: RestoredFolderItem[] = [
    {
      source: { kind: 'scenario-project', id: projectId },
      target: { kind: 'scenario-project', id: targetId },
    },
  ];
  for (const [source, target] of prepared.exportIds) {
    items.push({
      source: { kind: 'scenario-export', id: source, projectId },
      target: { kind: 'scenario-export', id: target, projectId: targetId },
    });
  }
  const result = await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(
      [
        ...SCENARIO_CAPTURE_STORES,
        ...FOLDER_STORES,
        SCENARIO_PROJECTS_STORE,
        SCENARIO_PROJECT_HISTORY_STORE,
        SCENARIO_PROJECT_UNITS_STORE,
        SCENARIO_ASSETS_STORE,
        SCENARIO_EXPORTS_STORE,
        SCENARIO_STEP_EDITOR_DOCUMENTS_STORE,
        THUMBNAILS_STORE,
        AGGREGATE_PRESENTATIONS_STORE,
        ASSET_REFS_STORE,
        MEDIA_LIBRARY_STORE,
        PROJECT_ASSETS_STORE,
        STORE_NAME,
        ASSET_OWNERS_STORE,
        ASSET_OPERATIONS_STORE,
        VIDEO_PROJECTS_STORE,
      ],
      'readwrite'
    );
    try {
      for (const asset of prepared.root.assets) {
        if (!asset.entry.borrowedMediaId) continue;
        await assertBorrowedScenarioAssetSource(tx, asset.entry);
        const currentRef = parseAssetRef(
          await tx.objectStore(ASSET_REFS_STORE).get(asset.ref.assetId)
        );
        if (
          !currentRef ||
          currentRef.assetId !== asset.ref.assetId ||
          JSON.stringify(currentRef.location) !== JSON.stringify(asset.ref.location)
        ) {
          throw new Error('Restored borrowed scenario source changed before publication.');
        }
      }
      const fence = await readScenarioRevisionFence(tx, prepared.root.entry.id);
      if (fence !== null && prepared.root.entry.workspaceRevision <= fence)
        prepared.root.entry = { ...prepared.root.entry, workspaceRevision: fence + 1 };
      const placements = await prepareArchivePlacements(tx, session.strategy, folders, items);
      const restored = await putScenarioProjectBackupRestore({
        tx,
        operation: prepared.operation,
        root: prepared.root,
        stores: {
          assets: tx.objectStore(SCENARIO_ASSETS_STORE),
          exports: tx.objectStore(SCENARIO_EXPORTS_STORE),
          operations: tx.objectStore(ASSET_OPERATIONS_STORE),
          owners: tx.objectStore(ASSET_OWNERS_STORE),
          presentations: tx.objectStore(AGGREGATE_PRESENTATIONS_STORE),
          projects: createScenarioProjectStore(tx),
          refs: tx.objectStore(ASSET_REFS_STORE),
          stepDocuments: tx.objectStore(SCENARIO_STEP_EDITOR_DOCUMENTS_STORE),
          thumbnails: tx.objectStore(THUMBNAILS_STORE),
        },
        strategy: session.strategy,
      });
      if (restored.imported)
        await captureScenarioProjectInTransaction(tx, prepared.root.entry.id, {
          origin: 'local-restore',
        });
      const childIds = await checkpointScenarioChildren(tx, prepared, restored.imported);
      if (restored.imported) {
        if (folders) {
          for (const [source, target] of prepared.exportIds)
            childIds[`scenario-export:${JSON.stringify([projectId, source])}`] = target;
        }
        await publishArchivePlacements(tx, placements);
      }
      if (prepared.operation.assetIds.length > 0) {
        await tx.objectStore(ASSET_OPERATIONS_STORE).put(prepared.operation);
      }
      await appendCommittedArchiveRootInTransaction(
        tx.objectStore(ASSET_OPERATIONS_STORE),
        session.operationId,
        {
          childIds,
          conflicted: restored.conflicted,
          imported: restored.imported,
          rootKey: prepared.rootKey,
          targetRootId: prepared.targetProjectId,
        }
      );
      await tx.done;
      if (restored.imported && placements.length) publishMediaHubLibraryChanged('update', []);
      return restored;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* The transaction may already have closed. */
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  });
  if (prepared.operation.assetIds.length > 0) {
    await completePhysicalDeleteOperation(prepared.operation, lifecyclePermit).catch(
      () => undefined
    );
  }
  return {
    conflicted: result.conflicted,
    imported: result.imported,
    retainedAssetIds: result.imported
      ? [
          ...prepared.root.assets.map((asset) => asset.ref.assetId),
          ...(prepared.root.exportRefs ?? []).map((ref) => ref.assetId),
          ...prepared.root.stepDocuments.flatMap((document) =>
            document.refs.map((ref) => ref.assetId)
          ),
        ]
      : [],
  };
}
