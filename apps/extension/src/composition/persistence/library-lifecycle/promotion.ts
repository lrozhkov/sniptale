import { createScenarioProjectStore } from '../scenario/storage';
import { withVideoProjectUsage } from '../media-library/usage-index-keys';
import {
  AGGREGATE_PRESENTATIONS_STORE,
  IMAGE_WORKSPACES_STORE,
  MEDIA_LIBRARY_STORE,
  MEDIA_PROJECT_ASSET_SOURCE_INDEX,
  MEDIA_RECORDING_SOURCE_INDEX,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
  STORE_NAME,
  VIDEO_PROJECTS_STORE,
} from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import { createAggregatePresentationKey } from '../aggregate-presentations/contracts';
import { parseAggregatePresentationEntry } from '../aggregate-presentations/parser';
import { parseImageWorkspaceEntry } from '../image-workspaces/parser';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { parseProjectAssetEntry, parseVideoProjectEntry } from '../projects/read-guards';
import { parseRecordingEntry } from '../recordings/index.guards';
import { parseScenarioAssetEntry, parseScenarioProjectEntry } from '../scenario/read-guards';
import { createLibraryLifecycle, promoteLibraryLifecycle } from './contracts';
import { collectVideoProjectReferences } from './references';

type LifecycleMutationStore = {
  get(key: string): Promise<unknown>;
  put: ((value: unknown) => Promise<unknown>) | undefined;
};

/** Retain accepted logical sources inside the caller's aggregate transaction. */
export async function promoteReferencedMediaLifecycles(args: {
  mediaIds: ReadonlySet<string>;
  mediaStore: LifecycleMutationStore;
  recordingStore: LifecycleMutationStore;
  now: number;
  preserveOriginalVisibility?: boolean;
}): Promise<void> {
  for (const mediaId of args.mediaIds) {
    const media = parseMediaLibraryEntry(await args.mediaStore.get(mediaId));
    if (!media || media.id !== mediaId) continue;
    if (media.lifecycle?.storageClass === 'temporary') {
      await args.mediaStore.put!({
        ...media,
        ...(args.preserveOriginalVisibility
          ? {}
          : { savedIndependently: media.savedIndependently ?? false }),
        lifecycle: promoteLibraryLifecycle(media.lifecycle, args.now),
      });
    }
    if (media.source.kind !== 'recording') continue;
    const recording = parseRecordingEntry(await args.recordingStore.get(media.source.recordingId));
    if (
      recording?.id === media.source.recordingId &&
      recording.lifecycle?.storageClass === 'temporary'
    ) {
      await args.recordingStore.put!({
        ...recording,
        lifecycle: promoteLibraryLifecycle(recording.lifecycle, args.now),
      });
    }
  }
}

export type LibraryLifecycleTarget =
  | { kind: 'media'; id: string }
  | { kind: 'scenario-project'; id: string }
  | { kind: 'video-project'; id: string };

/** Returns the committed media identities for a newly promoted stored video project. */
export async function promoteStoredItem(
  target: LibraryLifecycleTarget
): Promise<readonly string[] | undefined> {
  if (target.kind === 'media') {
    await promoteMediaAggregate(target.id);
    return;
  }
  if (target.kind === 'video-project') {
    return promoteVideoProjectGraph(target.id);
  }
  await promoteScenarioAggregate(target.id);
}

function assertCurrentPresentation(args: {
  aggregateId: string;
  aggregateKind: 'image' | 'scenario' | 'video-project';
  presentation: unknown;
  workspaceRevision: number;
}): void {
  const presentation = parseAggregatePresentationEntry(args.presentation);
  if (
    !presentation ||
    presentation.aggregateId !== args.aggregateId ||
    presentation.aggregateKind !== args.aggregateKind ||
    presentation.presentationRevision !== args.workspaceRevision
  ) {
    throw new Error(`Stored ${args.aggregateKind} ${args.aggregateId} presentation is stale.`);
  }
}

async function promoteScenarioAggregate(projectId: string): Promise<void> {
  await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(
      [
        SCENARIO_PROJECTS_STORE,
        SCENARIO_PROJECT_HISTORY_STORE,
        SCENARIO_PROJECT_UNITS_STORE,
        SCENARIO_ASSETS_STORE,
        AGGREGATE_PRESENTATIONS_STORE,
      ],
      'readwrite'
    );
    const store = createScenarioProjectStore(tx);
    const project = parseScenarioProjectEntry(await store.get(projectId));
    if (!project) throw new Error(`Stored scenario-project ${projectId} was not found.`);
    const lifecycle = project.lifecycle ?? createLibraryLifecycle('library', project.updatedAt);
    if (lifecycle.storageClass === 'library') {
      await tx.done;
      return;
    }
    assertCurrentPresentation({
      aggregateId: projectId,
      aggregateKind: 'scenario',
      presentation: await tx
        .objectStore(AGGREGATE_PRESENTATIONS_STORE)
        .get(createAggregatePresentationKey({ id: projectId, kind: 'scenario' })),
      workspaceRevision: project.workspaceRevision ?? 0,
    });
    const referencedAssetIds = project.project.items.flatMap((item) =>
      item.kind === 'step'
        ? item.blocks.flatMap((block) => (block.kind === 'image' ? [block.assetId] : []))
        : []
    );
    const assetStore = tx.objectStore(SCENARIO_ASSETS_STORE);
    for (const assetId of new Set(referencedAssetIds)) {
      const asset = parseScenarioAssetEntry(await assetStore.get(assetId));
      if (!asset || asset.projectId !== projectId) {
        throw new Error(`Linked scenario asset ${assetId} was not found.`);
      }
    }
    await store.put({ ...project, lifecycle: promoteLibraryLifecycle(lifecycle) });
    await tx.done;
  });
}

async function promoteVideoProjectGraph(projectId: string): Promise<readonly string[] | undefined> {
  return runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(
      [
        VIDEO_PROJECTS_STORE,
        STORE_NAME,
        MEDIA_LIBRARY_STORE,
        PROJECT_ASSETS_STORE,
        AGGREGATE_PRESENTATIONS_STORE,
      ],
      'readwrite'
    );
    try {
      const projectStore = tx.objectStore(VIDEO_PROJECTS_STORE);
      const project = parseVideoProjectEntry(await projectStore.get(projectId));
      if (!project) throw new Error(`Stored video-project ${projectId} was not found.`);
      const existingLifecycle =
        project.lifecycle ?? createLibraryLifecycle('library', project.updatedAt);
      if (existingLifecycle.storageClass === 'library') {
        await tx.done;
        return;
      }
      assertCurrentPresentation({
        aggregateId: projectId,
        aggregateKind: 'video-project',
        presentation: await tx
          .objectStore(AGGREGATE_PRESENTATIONS_STORE)
          .get(createAggregatePresentationKey({ id: projectId, kind: 'video-project' })),
        workspaceRevision: project.workspaceRevision ?? 0,
      });

      const promotedAt = Date.now();
      const { recordingIds, projectAssetIds } = collectVideoProjectReferences(project);
      const recordingStore = tx.objectStore(STORE_NAME);
      const mediaStore = tx.objectStore(MEDIA_LIBRARY_STORE);
      const projectAssetStore = tx.objectStore(PROJECT_ASSETS_STORE);
      const recordings: NonNullable<ReturnType<typeof parseRecordingEntry>>[] = [];
      for (const recordingId of recordingIds) {
        const recording = parseRecordingEntry(await recordingStore.get(recordingId));
        if (!recording) throw new Error(`Linked recording ${recordingId} was not found.`);
        recordings.push(recording);
      }
      for (const projectAssetId of projectAssetIds) {
        const projectAsset = parseProjectAssetEntry(await projectAssetStore.get(projectAssetId));
        if (!projectAsset) throw new Error(`Linked project asset ${projectAssetId} was not found.`);
      }
      for (const recording of recordings) {
        await recordingStore.put({
          ...recording,
          lifecycle: promoteLibraryLifecycle(
            recording.lifecycle ?? createLibraryLifecycle('library', recording.createdAt),
            promotedAt
          ),
        });
      }
      const sources = [
        [MEDIA_RECORDING_SOURCE_INDEX, 'recording', recordingIds],
        [MEDIA_PROJECT_ASSET_SOURCE_INDEX, 'project-asset', projectAssetIds],
      ] as const;
      const mediaIds: string[] = [];
      for (const [indexName, kind, ids] of sources) {
        for (const id of ids) {
          const aliases: unknown[] = await mediaStore.index(indexName).getAll([kind, id]);
          for (const raw of aliases) {
            const media = parseMediaLibraryEntry(raw);
            if (media?.source.kind !== kind) continue;
            const sourceId =
              media.source.kind === 'recording'
                ? media.source.recordingId
                : media.source.projectAssetId;
            if (sourceId !== id) continue;
            await mediaStore.put({
              ...media,
              ...(media.lifecycle?.storageClass === 'temporary'
                ? { savedIndependently: media.savedIndependently ?? false }
                : {}),
              lifecycle: promoteLibraryLifecycle(
                media.lifecycle ?? createLibraryLifecycle('library', media.updatedAt),
                promotedAt
              ),
            });
            mediaIds.push(media.id);
          }
        }
      }
      await projectStore.put(
        withVideoProjectUsage({
          ...project,
          lifecycle: promoteLibraryLifecycle(existingLifecycle, promotedAt),
        })
      );
      await tx.done;
      return mediaIds;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
}

async function promoteMediaAggregate(assetId: string): Promise<void> {
  await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(
      [
        MEDIA_LIBRARY_STORE,
        STORE_NAME,
        PROJECT_ASSETS_STORE,
        IMAGE_WORKSPACES_STORE,
        AGGREGATE_PRESENTATIONS_STORE,
      ],
      'readwrite'
    );
    const mediaStore = tx.objectStore(MEDIA_LIBRARY_STORE);
    const media = parseMediaLibraryEntry(await mediaStore.get(assetId));
    if (!media) throw new Error(`Stored media ${assetId} was not found.`);
    const lifecycle = media.lifecycle ?? createLibraryLifecycle('library', media.updatedAt);
    if (lifecycle.storageClass === 'library') {
      if (media.savedIndependently === false && lifecycle.trashedAt === undefined) {
        await mediaStore.put({
          ...media,
          savedIndependently: true,
          originalSaveId: crypto.randomUUID(),
        });
      }
      await tx.done;
      return;
    }

    if (media.kind === 'image' || media.kind === 'screenshot') {
      const workspaceRevision = media.workspaceRevision ?? 0;
      const workspace = parseImageWorkspaceEntry(
        await tx.objectStore(IMAGE_WORKSPACES_STORE).get(assetId)
      );
      if (workspace && workspace.revision !== workspaceRevision) {
        throw new Error(`Stored image ${assetId} workspace is stale.`);
      }
      assertCurrentPresentation({
        aggregateId: assetId,
        aggregateKind: 'image',
        presentation: await tx
          .objectStore(AGGREGATE_PRESENTATIONS_STORE)
          .get(createAggregatePresentationKey({ id: assetId, kind: 'image' })),
        workspaceRevision,
      });
    }

    const promotedAt = Date.now();
    if (media.source.kind === 'recording') {
      const recordingStore = tx.objectStore(STORE_NAME);
      const recording = parseRecordingEntry(await recordingStore.get(media.source.recordingId));
      if (!recording) {
        throw new Error(`Linked recording ${media.source.recordingId} was not found.`);
      }
      await recordingStore.put({
        ...recording,
        lifecycle: promoteLibraryLifecycle(
          recording.lifecycle ?? createLibraryLifecycle('library', recording.createdAt),
          promotedAt
        ),
      });
    }
    if (media.source.kind === 'project-asset') {
      const projectAsset = parseProjectAssetEntry(
        await tx.objectStore(PROJECT_ASSETS_STORE).get(media.source.projectAssetId)
      );
      if (!projectAsset) {
        throw new Error(`Linked project asset ${media.source.projectAssetId} was not found.`);
      }
    }
    await mediaStore.put({
      ...media,
      savedIndependently: true,
      originalSaveId: crypto.randomUUID(),
      lifecycle: promoteLibraryLifecycle(lifecycle, promotedAt),
    });
    await tx.done;
  });
}
