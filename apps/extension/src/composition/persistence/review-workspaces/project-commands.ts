import {
  captureVideoReviewInTransaction,
  captureDeletionInTransaction,
  allocateVideoReviewRevision,
} from '../sync-capture/capture';
import { initDB, type IndexedDbWriteTransaction } from '../infrastructure/indexed-db/core';
import {
  MEDIA_LIBRARY_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  PROJECT_ASSETS_STORE,
  ASSET_OPERATIONS_STORE,
  RECORDING_TELEMETRY_STORE,
  STORE_NAME,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  PROJECT_EXPORTS_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  THUMBNAILS_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  IMAGE_WORKSPACES_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { runWithDurableAssetLifecycleLock } from '../infrastructure/mutation-barrier';
import { buildPhysicalDeleteOperation, completePhysicalDeleteOperation } from '../assets';
import { enqueuePrivateSourceRetirement } from '../assets/private-source-retention';
import { tryAssetResourceCleanup } from '../assets/resource-sessions';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { withReviewWorkspaceUsage } from '../media-library/usage-index-keys';
import { collectReviewAssetReferences } from './asset-refs';
import { sequenceCarrier } from './sequence-sources';
import { parseVideoWorkspace } from './parser';
import { materializeVideoWorkspaceProject, parseWorkspaceProject } from './project-metadata';
import { createVideoWorkspaceStore, readWorkspaceStorage, writeWorkspaceStorage } from './storage';
import type { WorkspaceStorageReadTransaction } from './storage';
import type { VideoWorkspaceProject } from './contracts';
import { VideoWorkspaceError } from './contracts';
import { fenceVideoReviewIdentity } from './identity';
import { deleteVideoPreviewCacheProjectRecords } from '../video-preview-cache';

const PROJECT_STORES = [
  MEDIA_LIBRARY_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  RECORDING_TELEMETRY_STORE,
  STORE_NAME,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  THUMBNAILS_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  IMAGE_WORKSPACES_STORE,
];

/** Admit existing project content in the caller's transaction; never create a missing project. */
export async function readStoredVideoWorkspaceProject(
  tx: WorkspaceStorageReadTransaction,
  id: string
) {
  const storage = await readWorkspaceStorage(tx, id);
  const workspace = parseVideoWorkspace(storage.logical);
  if (!workspace || workspace.aggregateId !== id) throw new VideoWorkspaceError('invalid');
  if (workspace.project)
    return { storage, workspace: { ...workspace, project: workspace.project } };
  const media = parseMediaLibraryEntry(
    await tx.objectStore(MEDIA_LIBRARY_STORE).get(workspace.sourceMediaId ?? id)
  );
  return { storage, workspace: materializeVideoWorkspaceProject(workspace, media?.filename ?? id) };
}

/** Metadata shares workspace CAS and preserves physical history and recovery in the caller's transaction. */
export async function writeVideoWorkspaceProject(
  tx: IndexedDbWriteTransaction,
  id: string,
  expectedRevision: number,
  project: VideoWorkspaceProject,
  now: number,
  options: { checkpoint?: 'defer' | 'freeze' | 'lifecycle' } = {}
): Promise<void> {
  const { storage, workspace } = await readStoredVideoWorkspaceProject(tx, id);
  if (workspace.revision !== expectedRevision) throw new VideoWorkspaceError('conflict');
  const admitted = parseWorkspaceProject(project);
  if (
    !admitted ||
    !Number.isFinite(now) ||
    now < 0 ||
    !Number.isSafeInteger(workspace.revision + 1)
  )
    throw new VideoWorkspaceError('invalid');
  const next = {
    ...workspace,
    project: admitted,
    revision: await allocateVideoReviewRevision(tx, id, workspace.revision + 1),
    updatedAt: Math.max(now, workspace.updatedAt),
  };
  await writeWorkspaceStorage(tx, {
    storage,
    previous: workspace,
    workspace: next,
    mode: 'cursor',
    usageReferenceKeys: withReviewWorkspaceUsage(next).usageReferenceKeys,
  });
  await captureVideoReviewInTransaction(tx, id, options);
}

/** Rename only the confirmed project; source metadata and authored history remain independent. */
export async function renameVideoWorkspaceProject(
  id: string,
  expectedRevision: number,
  name: string
): Promise<void> {
  return updateProjectMetadata(id, expectedRevision, { name: name.trim() });
}

export function projectCoverEntry(assetId: string, blob: Blob, now: number) {
  if (!blob.size || blob.size > 1024 * 1024 || !/^image\/(webp|jpeg|png)$/.test(blob.type))
    throw new VideoWorkspaceError('invalid');
  return { assetId, blob, createdAt: now, updatedAt: now, width: 320, height: 180 };
}

export function setVideoWorkspaceCover(id: string, expectedRevision: number, cover: Blob) {
  return updateProjectMetadata(id, expectedRevision, { cover });
}

async function updateProjectMetadata(
  id: string,
  expectedRevision: number,
  change: { name: string } | { cover: Blob }
) {
  await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(PROJECT_STORES, 'readwrite', { durability: 'strict' });
    try {
      const { workspace } = await readStoredVideoWorkspaceProject(tx, id);
      if (workspace.project.lifecycle.trashedAt !== undefined)
        throw new VideoWorkspaceError('conflict');
      const now = Math.max(Date.now(), workspace.project.lifecycle.updatedAt + 1);
      if ('cover' in change) {
        if (
          workspace.aggregateId === workspace.sourceMediaId ||
          (await tx.objectStore(MEDIA_LIBRARY_STORE).get(id)) !== undefined
        )
          throw new VideoWorkspaceError('conflict');
        await tx.objectStore(THUMBNAILS_STORE).put(projectCoverEntry(id, change.cover, now));
      }
      await writeVideoWorkspaceProject(
        tx,
        id,
        expectedRevision,
        {
          ...workspace.project,
          name: 'name' in change ? change.name : workspace.project.name,
          lifecycle: { ...workspace.project.lifecycle, updatedAt: now },
        },
        now
      );
      await tx.done;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* The transaction may already be inactive. */
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  });
}

/** Purge only a confirmed project and journal its private resources; retain the Library source. */
export async function deleteVideoWorkspaceProject(
  id: string,
  expectedRevision: number
): Promise<string> {
  const db = await initDB();
  return runWithDurableAssetLifecycleLock(async (permit) => {
    const operation = buildPhysicalDeleteOperation([]);
    // Live editors hold the reader through disposal; reject before removing their CAS evidence.
    const sourceMediaId = await tryAssetResourceCleanup(async () => {
      // Check the confirmed identity before touching cached completed work. The actual
      // mutation rechecks CAS after the separately owned derived cache has been erased.
      const read = db.transaction(PROJECT_STORES, 'readonly');
      const { workspace } = await readStoredVideoWorkspaceProject(read, id);
      await read.done;
      if (workspace.revision !== expectedRevision) throw new VideoWorkspaceError('conflict');
      await deleteVideoPreviewCacheProjectRecords(id);
      return runWithIndexedDbMutation(async (db) => {
        const tx = db.transaction([...PROJECT_STORES, ASSET_OPERATIONS_STORE], 'readwrite', {
          durability: 'strict',
        });
        try {
          const { workspace } = await readStoredVideoWorkspaceProject(tx, id);
          if (workspace.revision !== expectedRevision) throw new VideoWorkspaceError('conflict');
          await enqueuePrivateSourceRetirement(
            tx,
            [...collectReviewAssetReferences(workspace)]
              .filter((reference) => reference.startsWith('project-asset:'))
              .map((reference) => reference.slice('project-asset:'.length)),
            operation
          );
          await captureDeletionInTransaction(
            tx,
            'video-review',
            id,
            'local-edit',
            workspace.revision
          );
          await fenceVideoReviewIdentity(tx, 'retired-project', id, workspace.revision);
          await createVideoWorkspaceStore(tx).delete(id);
          if ((await tx.objectStore(MEDIA_LIBRARY_STORE).get(id)) === undefined)
            await tx.objectStore(THUMBNAILS_STORE).delete(id);
          await tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE).delete(id);
          if (operation.privateSources?.length)
            await tx.objectStore(ASSET_OPERATIONS_STORE).put(operation);
          await tx.done;
          return workspace.formatVersion === 5
            ? (sequenceCarrier(workspace)?.mediaId ?? workspace.aggregateId)
            : (workspace.sourceMediaId ?? workspace.aggregateId);
        } catch (error) {
          try {
            tx.abort();
          } catch {
            /* The transaction may already be inactive. */
          }
          await tx.done.catch(() => undefined);
          throw error;
        }
      });
    });
    if (!sourceMediaId) throw new VideoWorkspaceError('conflict');
    // The committed journal retains retry authority if physical cleanup is unavailable.
    if (operation.privateSources?.length)
      await completePhysicalDeleteOperation(operation, permit).catch(() => undefined);
    return sourceMediaId;
  });
}
