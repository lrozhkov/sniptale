import { captureVideoProjectInTransaction } from '../../../../composition/persistence/sync-capture/capture';
import { SCENARIO_CAPTURE_STORES } from '../../../../composition/persistence/sync-capture/scenario-snapshot';
import { verifyPreparedMediaReviewAnnotations } from './media-review-assets';
import { createVideoWorkspaceStore } from '../../../../composition/persistence/review-workspaces/storage';
import {
  VIDEO_PROJECT_REVISIONS_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  STORE_NAME,
  IMAGE_WORKSPACE_IDENTITIES_STORE,
  IMAGE_WORKSPACES_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import {
  restoredOriginMediaId,
  readSharedProjectAsset,
  readSharedProjectExport,
  restoredProjectMediaId,
} from './shared-project-media';
import {
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core.stores';
import { prepareVideoReviewRestore } from '../../../../composition/persistence/review-workspaces/backup-restore';
import {
  appendCommittedArchiveRootInTransaction,
  buildPhysicalDeleteOperation,
  completePhysicalDeleteOperation,
  readAssetFile,
} from '../../../../composition/persistence/assets';
import { parseMediaThumbnailEntry } from '../../../../composition/persistence/media-library/read-guards';
import {
  AGGREGATE_PRESENTATIONS_STORE,
  ASSET_OPERATIONS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_EXPORT_INPUTS_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  THUMBNAILS_STORE,
  VIDEO_PROJECTS_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../../../../composition/persistence/infrastructure/indexed-db/mutation';
import { putVideoProjectBackupRestore } from '../../../../composition/persistence/projects/backup-restore';
import { parseVideoProjectEntry } from '../../../../composition/persistence/projects/read-guards';
import {
  preparePortableVideoProjectAsset,
  preparePortableVideoProjectExport,
  parsePortableVideoProjectMetadata,
} from '../root-codecs/projects';
import type { ArchiveRootPublisher } from '../restore';
import { publishMediaHubLibraryChanged } from '../../../../features/media-hub/events';
import { FOLDER_STORES } from '../../../../composition/persistence/library-folders/store';
import {
  prepareArchivePlacements,
  publishArchivePlacements,
  type RestoredFolderItem,
} from '../../../../composition/persistence/library-folders/restore';
import type { StagedArchiveObject } from '../staging';
import { rebaseTemporaryLifecycle } from '../restore-lifecycle';
import { preparePortableAggregatePresentation } from './presentation';
import { transformPortableVideoProjectReferences } from './video-project-references';
import {
  prepareVideoProjectHistoryStaged,
  readPortableVideoProjectCurrent,
  readPortableVideoProjectHistory,
  restoredHistoryProjectAssetIds,
} from './video-project-history';

const VIDEO_PROJECT_RESTORE_STORES = [
  ...SCENARIO_CAPTURE_STORES,
  ...FOLDER_STORES,
  VIDEO_PROJECT_REVISIONS_STORE,
  SYNC_CAPTURE_STORE,
  SYNC_OUTBOX_STORE,
  STORE_NAME,
  VIDEO_PROJECTS_STORE,
  PROJECT_EXPORT_INPUTS_STORE,
  PROJECT_ASSETS_STORE,
  PROJECT_EXPORTS_STORE,
  MEDIA_LIBRARY_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  THUMBNAILS_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_OPERATIONS_STORE,
  IMAGE_WORKSPACE_IDENTITIES_STORE,
  IMAGE_WORKSPACES_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
] as const;

function newId() {
  if (typeof crypto.randomUUID !== 'function')
    throw new Error('Secure restore IDs are unavailable.');
  return crypto.randomUUID();
}

function stagedMap(staged: readonly StagedArchiveObject[]) {
  return new Map(staged.map((object) => [object.objectId, object]));
}

function required(staged: ReadonlyMap<string, StagedArchiveObject>, objectId: string) {
  const object = staged.get(objectId);
  if (!object) throw new Error(`Video project archive object is missing: ${objectId}.`);
  return object;
}

export const videoProjectRootPublisher: ArchiveRootPublisher = {
  profile: 'video-project',
  prepareStaged: prepareVideoProjectHistoryStaged,
  async checkpointSkipIfExisting({ envelope, session }) {
    const metadata = parsePortableVideoProjectMetadata(envelope.metadata);
    return runWithIndexedDbMutation(async (db) => {
      const tx = db.transaction([VIDEO_PROJECTS_STORE, ASSET_OPERATIONS_STORE], 'readwrite');
      if (!(await tx.objectStore(VIDEO_PROJECTS_STORE).get(metadata.entry.id))) {
        await tx.done;
        return false;
      }
      await appendCommittedArchiveRootInTransaction(
        tx.objectStore(ASSET_OPERATIONS_STORE),
        session.operationId,
        {
          rootKey: `video-project:${envelope.descriptor.rootId}`,
          targetRootId: metadata.entry.id,
          imported: false,
          conflicted: true,
        }
      );
      await tx.done;
      return true;
    });
  },
  async publish({ envelope, session, staged, lifecyclePermit, folders }) {
    const metadata = parsePortableVideoProjectMetadata(envelope.metadata);
    const objects = stagedMap(staged);
    const assetIdMap = metadata.history
      ? restoredHistoryProjectAssetIds(metadata, staged, session)
      : new Map(
          metadata.projectAssets.map((asset) => [
            asset.entry.id,
            asset.libraryMediaId
              ? restoredProjectMediaId(asset.libraryMediaId, session.rootIdMap, 'project-asset:')
              : session.strategy === 'duplicate'
                ? newId()
                : asset.entry.id,
          ])
        );
    const exportIdMap = new Map(
      metadata.projectExports.map((item) => [
        item.entry.id,
        item.libraryMediaId
          ? restoredProjectMediaId(item.libraryMediaId, session.rootIdMap, 'export:')
          : session.strategy === 'duplicate'
            ? newId()
            : item.entry.id,
      ])
    );
    const portableEntry = await readPortableVideoProjectCurrent(metadata, staged);
    const transformedProject = transformPortableVideoProjectReferences(
      portableEntry.project,
      assetIdMap,
      session.rootIdMap,
      session.childIdMap
    );
    const history = await readPortableVideoProjectHistory({
      metadata,
      staged,
      current: transformedProject,
      restored: { assetIds: assetIdMap, session },
    });
    const sourceExists = await runWithIndexedDbMutation(async (db) =>
      Boolean(await db.get(VIDEO_PROJECTS_STORE, metadata.entry.id))
    );
    const targetProjectId =
      session.strategy === 'duplicate' && sourceExists ? newId() : metadata.entry.id;
    const rootKey = `video-project:${envelope.descriptor.rootId}`;
    const entry = parseVideoProjectEntry({
      ...rebaseTemporaryLifecycle(metadata.entry),
      id: targetProjectId,
      project: { ...transformedProject, id: targetProjectId },
      ...(history ? { history: history.history } : {}),
    });
    if (!entry) throw new Error('Restored video project metadata is invalid.');
    const assets = await prepareProjectAssets(metadata, objects, assetIdMap, session.rootIdMap);
    const exports = await Promise.all(
      metadata.projectExports.map(async (item) => {
        const object = required(objects, item.objectId);
        if (item.libraryMediaId) {
          const shared = await readSharedProjectExport(
            item.libraryMediaId,
            session.rootIdMap,
            object.ref
          );
          return {
            entry: { ...shared.entry, projectId: targetProjectId },
            ref: shared.ref,
            reusePublished: true as const,
          };
        }
        const exportId = exportIdMap.get(item.entry.id)!;
        const parsed = preparePortableVideoProjectExport({
          entry: item.entry,
          originalRef: object.ref,
          id: exportId,
          projectId: targetProjectId,
        });
        const thumbnail = item.thumbnail
          ? parseMediaThumbnailEntry({
              ...item.thumbnail,
              assetId: `export:${exportId}`,
              blob: await readAssetFile(
                required(objects, item.thumbnail.objectId).ref,
                `${exportId}-thumbnail`
              ),
            })
          : null;
        if (item.thumbnail && !thumbnail)
          throw new Error('Restored project export thumbnail is invalid.');
        const videoReview = item.videoReview
          ? prepareVideoReviewRestore({
              review: item.videoReview,
              sourceAggregateId: `export:${item.entry.id}`,
              targetAggregateId: `export:${exportId}`,
              sourceAssetId: object.ref.assetId,
              assetIdMap,
            })
          : null;
        if (videoReview && videoReview.workspace.source.size !== object.ref.size)
          throw new Error('Video review source bytes are inconsistent.');
        if (videoReview) await verifyPreparedMediaReviewAnnotations(videoReview, assets);
        return {
          entry: parsed,
          ref: object.ref,
          ...(thumbnail ? { thumbnail } : {}),
          ...(videoReview ? { videoReview } : {}),
        };
      })
    );
    const thumbnail = metadata.thumbnail
      ? parseMediaThumbnailEntry({
          ...metadata.thumbnail,
          assetId: `video-project:${targetProjectId}`,
          blob: await readAssetFile(
            required(objects, metadata.thumbnail.objectId).ref,
            `${targetProjectId}-thumbnail`
          ),
        })
      : null;
    if (metadata.thumbnail && !thumbnail)
      throw new Error('Restored video project thumbnail is invalid.');
    const presentation = await preparePortableAggregatePresentation({
      getObjectRef: (objectId) => required(objects, objectId).ref,
      invalidMessage: 'Restored video project presentation is invalid.',
      metadata: metadata.presentation,
      targetId: targetProjectId,
    });
    const operation = buildPhysicalDeleteOperation([]);
    const items: RestoredFolderItem[] = [
      {
        source: { kind: 'video-project', id: metadata.entry.id },
        target: { kind: 'video-project', id: targetProjectId },
      },
    ];
    for (const asset of metadata.projectAssets) {
      if (asset.libraryMediaId || asset.publishToLibrary === false) continue;
      items.push({
        source: { kind: 'media', id: `project-asset:${asset.entry.id}` },
        target: { kind: 'media', id: `project-asset:${assetIdMap.get(asset.entry.id)!}` },
      });
    }
    for (const child of metadata.projectExports) {
      if (child.libraryMediaId) continue;
      items.push({
        source: { kind: 'media', id: `export:${child.entry.id}` },
        target: { kind: 'media', id: `export:${exportIdMap.get(child.entry.id)!}` },
      });
    }
    let conflicted = false;
    let imported = false;
    await runWithIndexedDbMutation(async (db) => {
      const tx = db.transaction(VIDEO_PROJECT_RESTORE_STORES, 'readwrite');
      try {
        const placements = await prepareArchivePlacements(tx, session.strategy, folders, items);
        const restored = await putVideoProjectBackupRestore({
          tx,
          operation,
          root: {
            assets,
            entry,
            exports,
            ...(history ? { historyRefs: history.refs } : {}),
            ...(presentation ? { presentation } : {}),
            ...(thumbnail ? { thumbnail } : {}),
          },
          stores: {
            imageIdentities: tx.objectStore(IMAGE_WORKSPACE_IDENTITIES_STORE),
            assets: tx.objectStore(PROJECT_ASSETS_STORE),
            exports: tx.objectStore(PROJECT_EXPORTS_STORE),
            media: tx.objectStore(MEDIA_LIBRARY_STORE),
            videoWorkspaces: createVideoWorkspaceStore(tx),
            videoDrafts: tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE),
            operations: tx.objectStore(ASSET_OPERATIONS_STORE),
            owners: tx.objectStore(ASSET_OWNERS_STORE),
            presentations: tx.objectStore(AGGREGATE_PRESENTATIONS_STORE),
            projects: tx.objectStore(VIDEO_PROJECTS_STORE),
            refs: tx.objectStore(ASSET_REFS_STORE),
            thumbnails: tx.objectStore(THUMBNAILS_STORE),
            scenarioAssets: tx.objectStore(SCENARIO_ASSETS_STORE),
          },
          strategy: session.strategy,
        });
        if (operation.assetIds.length > 0)
          await tx.objectStore(ASSET_OPERATIONS_STORE).put(operation);
        await appendCommittedArchiveRootInTransaction(
          tx.objectStore(ASSET_OPERATIONS_STORE),
          session.operationId,
          {
            rootKey,
            targetRootId: targetProjectId,
            imported: restored.imported,
            conflicted: restored.conflicted,
            ...(folders && restored.imported
              ? {
                  childIds: Object.fromEntries(
                    items
                      .slice(1)
                      .map(({ source, target }) => [
                        'video-media:' + JSON.stringify([metadata.entry.id, source.id]),
                        target.id,
                      ])
                  ),
                }
              : {}),
          }
        );
        if (restored.imported) {
          await captureVideoProjectInTransaction(tx, entry.id, { origin: 'local-restore' });
          await publishArchivePlacements(tx, placements);
        }
        await tx.done;
        if (restored.imported && placements.length) publishMediaHubLibraryChanged('update', []);
        imported = restored.imported;
        conflicted = restored.conflicted;
      } catch (error) {
        try {
          tx.abort();
        } catch {
          /* The transaction may already have aborted. */
        }
        await tx.done.catch(() => undefined);
        throw error;
      }
    });
    if (operation.assetIds.length > 0)
      await completePhysicalDeleteOperation(operation, lifecyclePermit).catch(() => undefined);
    return {
      conflicted,
      imported,
      retainedAssetIds: [
        ...(imported ? assets.map((asset) => asset.ref.assetId) : []),
        ...(imported ? exports.map((item) => item.ref.assetId) : []),
        ...(imported && history ? history.refs.map((ref) => ref.assetId) : []),
      ],
    };
  },
};

async function prepareProjectAssets(
  metadata: ReturnType<typeof parsePortableVideoProjectMetadata>,
  objects: ReturnType<typeof stagedMap>,
  assetIdMap: ReadonlyMap<string, string>,
  rootIdMap: Readonly<Record<string, string>>
) {
  const preparedAssets = await Promise.all(
    metadata.projectAssets.map(async (asset) => {
      const object = required(objects, asset.objectId);
      if (asset.libraryMediaId) {
        const shared = await readSharedProjectAsset(asset.libraryMediaId, rootIdMap, object.ref);
        return {
          entry: shared.entry,
          filename: asset.filename,
          ref: shared.ref,
          reusePublished: true as const,
        };
      }
      const parsed = preparePortableVideoProjectAsset({
        entry: {
          ...asset.entry,
          ...restoredOriginMediaId(asset.entry.originMediaId, rootIdMap),
        },
        originalRef: object.ref,
        id: assetIdMap.get(asset.entry.id),
      });
      const videoReview = asset.videoReview
        ? prepareVideoReviewRestore({
            review: asset.videoReview,
            sourceAggregateId: `project-asset:${asset.entry.id}`,
            targetAggregateId: `project-asset:${parsed.id}`,
            sourceAssetId: object.ref.assetId,
            assetIdMap,
          })
        : null;
      if (videoReview && videoReview.workspace.source.size !== object.ref.size)
        throw new Error('Video review source bytes are inconsistent.');
      return {
        entry: parsed,
        filename: asset.filename,
        ...(asset.publishToLibrary === false ? { publishToLibrary: false } : {}),
        ref: object.ref,
        ...(videoReview ? { videoReview } : {}),
      };
    })
  );
  for (const asset of preparedAssets) {
    if ('videoReview' in asset && asset.videoReview)
      await verifyPreparedMediaReviewAnnotations(asset.videoReview, preparedAssets);
  }
  return preparedAssets.filter((asset): asset is NonNullable<typeof asset> => asset !== null);
}
