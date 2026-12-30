import { ReviewAnnotationEffectUnavailableError } from '../../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';
import {
  buildPhysicalDeleteOperation,
  completePhysicalDeleteOperation,
  type PhysicalDeleteAssetOperation,
} from '../assets';
import {
  initDB,
  MEDIA_LIBRARY_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
} from '../infrastructure/indexed-db/core';
import {
  AGGREGATE_PRESENTATIONS_STORE,
  ASSET_OPERATIONS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  IMAGE_WORKSPACES_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  RECORDING_TELEMETRY_STORE,
  SCENARIO_ASSETS_STORE,
  STORE_NAME,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  THUMBNAILS_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import type { DurableAssetLifecyclePermit } from '../infrastructure/mutation-barrier';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { parseProjectAssetEntry, parseProjectExportEntry } from '../projects/read-guards';
import { parseRecordingEntry } from '../recordings/index.guards';
import { VideoWorkspaceError } from './contracts';
import {
  readReviewReadySources,
  verifyReviewAnnotationEffectSources,
  type ReviewReadySources,
} from './new-reference-admission';
import {
  readWorkspaceEffectSnapshots,
  readWorkspaceStorage,
  inspectStoredWorkspace,
} from './storage';
import { isRampStorageVersion } from './contracts';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';

export const REVIEW_WORKSPACE_WRITE_STORES = [
  RECORDING_TELEMETRY_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  MEDIA_LIBRARY_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  STORE_NAME,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  VIDEO_PROJECTS_STORE,
  SCENARIO_ASSETS_STORE,
  IMAGE_WORKSPACES_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  THUMBNAILS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  ASSET_OPERATIONS_STORE,
];

type ReviewWorkspaceDatabase = Awaited<ReturnType<typeof initDB>>;
export type ReviewWorkspaceTransaction = ReturnType<ReviewWorkspaceDatabase['transaction']>;

function beginReviewWorkspaceWriteTransaction(db: ReviewWorkspaceDatabase) {
  return db.transaction(REVIEW_WORKSPACE_WRITE_STORES, 'readwrite', { durability: 'strict' });
}

export type ReviewWorkspaceWriteTransaction = ReturnType<
  typeof beginReviewWorkspaceWriteTransaction
>;

export async function readReviewWorkspaceSourceAssetId(
  tx: ReviewWorkspaceTransaction,
  mediaId: string
): Promise<string> {
  const media = parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId));
  if (!media || !media.mimeType.startsWith('video/'))
    throw new VideoWorkspaceError('missing-media');
  const source = media.source;
  const entry =
    source.kind === 'recording'
      ? parseRecordingEntry(await tx.objectStore(STORE_NAME).get(source.recordingId))
      : source.kind === 'project-asset'
        ? parseProjectAssetEntry(
            await tx.objectStore(PROJECT_ASSETS_STORE).get(source.projectAssetId)
          )
        : source.kind === 'project-export'
          ? parseProjectExportEntry(
              await tx.objectStore(PROJECT_EXPORTS_STORE).get(source.exportId)
            )
          : null;
  if (!entry) throw new VideoWorkspaceError('missing-media');
  return entry.assetId;
}

export async function prepareReviewWorkspaceReadySources(options: {
  aggregateId: string;
  effectSnapshots?: readonly ReviewAnnotationEffectSnapshot[] | undefined;
  missingHeadBehavior: 'allow-empty' | 'invalid' | 'conflict';
  db?: ReviewWorkspaceDatabase | undefined;
}): Promise<ReviewReadySources> {
  const { aggregateId, effectSnapshots, missingHeadBehavior } = options;
  const prepared = await readReviewReadySources(aggregateId);
  if (!effectSnapshots?.length) return prepared;
  const db = options.db ?? (await initDB());
  const tx = db.transaction([VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE], 'readonly');
  let registry: ReviewAnnotationEffectSnapshot[] | null;
  try {
    const head: unknown = await tx.objectStore(VIDEO_WORKSPACES_STORE).get(aggregateId);
    if (missingHeadBehavior === 'conflict' && head === undefined) {
      await tx.done;
      throw new VideoWorkspaceError('conflict');
    }
    if (isRecord(head) && isRampStorageVersion(head['formatVersion'])) {
      const { workspace } = inspectStoredWorkspace(await readWorkspaceStorage(tx, aggregateId));
      if (!workspace || workspace.aggregateId !== aggregateId)
        throw new VideoWorkspaceError('invalid');
      registry = workspace.effectSnapshots ?? [];
    } else
      registry = await readWorkspaceEffectSnapshots(tx, aggregateId, {
        allowMissingHead: missingHeadBehavior === 'allow-empty',
      });
    await tx.done;
  } catch (error) {
    await tx.done.catch(() => undefined);
    throw error;
  }
  if (!registry) throw new VideoWorkspaceError('invalid');
  return prepareEffectSources(registry, effectSnapshots, prepared);
}

/** Full openings have an immutable registry that the writer will compare again under the lock. */
export async function prepareFullReviewSources(
  previous: { aggregateId: string; effectSnapshots?: ReviewAnnotationEffectSnapshot[] },
  snapshots: readonly ReviewAnnotationEffectSnapshot[] | undefined
): Promise<ReviewReadySources> {
  const prepared = await readReviewReadySources(previous.aggregateId);
  return snapshots?.length
    ? prepareEffectSources(previous.effectSnapshots ?? [], snapshots, prepared)
    : prepared;
}

async function prepareEffectSources(
  registry: ReviewAnnotationEffectSnapshot[],
  snapshots: readonly ReviewAnnotationEffectSnapshot[],
  prepared: ReviewReadySources
) {
  try {
    return await verifyReviewAnnotationEffectSources(
      { effectSnapshots: registry },
      snapshots,
      prepared
    );
  } catch (error) {
    if (
      error instanceof ReviewAnnotationEffectUnavailableError &&
      error.code === 'resource-unavailable'
    )
      throw new VideoWorkspaceError('missing-media');
    throw new VideoWorkspaceError('invalid');
  }
}

export async function runReviewWorkspaceWriteTransaction<T>(
  lifecyclePermit: DurableAssetLifecyclePermit | undefined,
  execute: (
    tx: ReviewWorkspaceWriteTransaction,
    physicalDelete: PhysicalDeleteAssetOperation
  ) => Promise<T>,
  options?: { onMutationStart?: () => void }
): Promise<T> {
  const physicalDelete = buildPhysicalDeleteOperation([]);
  const committed = await runWithIndexedDbMutation(async (db) => {
    options?.onMutationStart?.();
    const tx = beginReviewWorkspaceWriteTransaction(db);
    try {
      const result = await execute(tx, physicalDelete);
      if (physicalDelete.assetIds.length || physicalDelete.privateSources?.length)
        await tx.objectStore(ASSET_OPERATIONS_STORE).put(physicalDelete);
      await tx.done;
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* A failed transaction may already be inactive. */
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  });
  // Authored content is already committed; a physical failure retains its durable replay intent.
  if (physicalDelete.assetIds.length || physicalDelete.privateSources?.length)
    await completePhysicalDeleteOperation(physicalDelete, lifecyclePermit).catch(() => undefined);
  return committed;
}
