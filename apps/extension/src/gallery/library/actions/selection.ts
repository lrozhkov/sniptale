import { rampProjectTarget } from '../../../composition/persistence/review-workspaces/contracts';
import { connectedLibraryChange } from './connected-library';
import type { SyncNativeEditingRoot } from '../../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import { runWithNativePublicationResources } from '../../../workflows/sync-transfer/editing-admission';
import { addMediaLibraryEntryTagsSafely } from '../../../workflows/media-hub/store';
import { translate } from '../../../platform/i18n';
import { updateScenarioProjectRecordMetadata } from '../../../composition/persistence/scenario/store/public';
import type { GallerySelectionController } from './controller-types';
import {
  isGalleryMediaItem,
  isGalleryRemoteItem,
  isGalleryQuickEditProjectItem,
  isGalleryScenarioExportItem,
  isGalleryScenarioItem,
  isGallerySelectableItem,
  isGalleryVideoProjectItem,
  type GalleryItem,
} from '../items';
import {
  moveLibraryItemsToTrash,
  restoreLibraryTrashItems,
  permanentlyDeleteLibraryItem,
} from '../../../workflows/media-hub/trash';
import type { LibraryTrashTarget } from '../../../composition/persistence/library-lifecycle/trash';
import type { GalleryBusyAction } from './shared';
import {
  getGalleryDeletionContextKey,
  type GalleryDeletionOpening,
  type GalleryPreparedDeletion,
  type GalleryDeletionRequest,
} from '../deletion/types';
import { listMediaAssetProjectUsageBatch } from '../../../composition/persistence/media-library/usage';

function splitSelectableTargets(targets: GalleryItem[]) {
  return {
    media: targets.filter(isGalleryMediaItem),
    images: targets.filter((item) => item.type === 'image-project'),
    quickEdits: targets.filter(isGalleryQuickEditProjectItem),
    scenarios: targets.filter(isGalleryScenarioItem),
    videoProjects: targets.filter(isGalleryVideoProjectItem),
    exports: targets.filter(isGalleryScenarioExportItem),
  };
}

export function trashTarget(item: GalleryItem): LibraryTrashTarget {
  if (isGalleryRemoteItem(item)) throw new Error('Remote roots have no local trash target.');
  if (item.type === 'image-project')
    return {
      kind: 'image-project',
      id: item.entityId,
      expectedRevision: item.project.revision,
      expectedLifecycleUpdatedAt: item.project.lifecycle.updatedAt,
    };
  if (item.type === 'quick-edit-project')
    return {
      kind: 'quick-edit-project',
      id: item.entityId,
      ...rampProjectTarget(item.project),
      expectedRevision: item.project.revision,
    };
  if (isGalleryScenarioExportItem(item)) return { kind: 'scenario-export', id: item.entityId };
  if (isGalleryScenarioItem(item)) return { kind: 'scenario-project', id: item.entityId };
  if (isGalleryVideoProjectItem(item)) return { kind: 'video-project', id: item.entityId };
  return { kind: 'media', id: item.entityId ?? item.id };
}

async function finishTrashAction(
  controller: GallerySelectionController,
  targets?: readonly LibraryTrashTarget[]
) {
  controller.actions.selection.setSelectedIds(new Set());
  controller.actions.preview.setPreview({ inspectorCollapsed: false, item: null, url: null });
  if (targets?.length && targets.every((target) => target.kind === 'media')) {
    await controller.actions.storage.refresh(
      targets.map((target) => target.id),
      'lifecycle'
    );
  } else {
    await controller.actions.storage.refresh();
  }
}

export function createRestoreTrashAction(controller: GallerySelectionController) {
  return async (targets: GalleryItem[], withBusy: GalleryBusyAction): Promise<boolean> => {
    const restoreTargets = [
      ...new Map(
        targets
          .filter((item) => isGallerySelectableItem(item) || isGalleryScenarioExportItem(item))
          .map((item) => {
            const target = trashTarget(item);
            return [`${target.kind}:${target.id}`, target] as const;
          })
      ).values(),
    ];
    if (restoreTargets.length === 0) return false;
    let restored = false;
    await withBusy(async () => {
      await (connectedLibraryChange(
        targets.filter(
          (item) => isGallerySelectableItem(item) || isGalleryScenarioExportItem(item)
        ),
        { action: 'restore' }
      ) ?? restoreLibraryTrashItems(restoreTargets));
      restored = true;
      await finishTrashAction(controller, restoreTargets);
    });
    return restored;
  };
}

async function preparePermanentDeletion(
  controller: GallerySelectionController,
  targets: readonly GalleryItem[],
  withBusy: GalleryBusyAction,
  isCurrent: () => boolean,
  emptyTrash: boolean
): Promise<GalleryPreparedDeletion | null> {
  let prepared: GalleryPreparedDeletion | null = null;
  await withBusy(
    async () => {
      const affectedProjects = await (connectedLibraryChange(targets, { action: 'usage' }) ??
        blockingLibraryProjects(targets));
      if (!isCurrent()) return;
      if (affectedProjects.length > 0) {
        prepared = {
          warning: [
            translate('gallery.app.deleteBlockedReferences'),
            `(${affectedProjects.join(', ')}).`,
            translate('gallery.app.deleteReferencesNextStep'),
          ].join(' '),
          confirm: null,
        };
        return;
      }
      prepared = {
        warning: emptyTrash
          ? translate('gallery.app.emptyTrashWarning').replace('{count}', String(targets.length))
          : translate('gallery.app.permanentDeleteConfirm'),
        confirm: async () => {
          if (!isCurrent()) return false;
          let deleted = false;
          await withBusy(
            async () => {
              try {
                await (connectedLibraryChange(targets, { action: 'delete' }) ??
                  deleteLibrarySelection(targets));
                deleted = true;
              } finally {
                await finishTrashAction(controller);
              }
            },
            {
              stage: 'permanent-delete',
              materialType: targets.length === 1 ? trashTarget(targets[0]!).kind : 'mixed',
            }
          );
          return deleted;
        },
      };
    },
    {
      stage: 'prepare-delete',
      materialType: targets.length === 1 ? trashTarget(targets[0]!).kind : 'mixed',
    }
  );
  return prepared;
}

export function createDeleteManyAction(
  controller: GallerySelectionController,
  readController: () => GallerySelectionController = () => controller
) {
  return async (
    targets: GalleryItem[],
    withBusy: GalleryBusyAction,
    opening?: GalleryDeletionOpening
  ) => {
    if (
      targets.some(isGalleryRemoteItem) &&
      opening?.intent !== 'all' &&
      opening?.intent !== 'empty-trash'
    )
      return;
    const selectable = [
      ...new Map(
        targets
          .filter(isGallerySelectableItem)
          .map((item) => [
            item.id,
            { ...item, ...(item.lifecycle ? { lifecycle: { ...item.lifecycle } } : {}) },
          ])
      ).values(),
    ];
    if (selectable.length === 0) return;
    const emptyTrash = opening?.intent === 'empty-trash';
    if (emptyTrash && selectable.some((item) => item.lifecycle?.trashedAt === undefined)) return;
    const contextKey = getGalleryDeletionContextKey(
      controller.state.selection.selectedItems,
      controller.state.preview.session.item
    );
    const isCurrent = () => {
      const current = readController().state;
      return (
        current.storage.deletionRequest === request &&
        contextKey ===
          getGalleryDeletionContextKey(
            current.selection.selectedItems,
            current.preview.session.item
          )
      );
    };
    const move = async () => {
      let moved = false;
      await withBusy(async () => {
        const targets = selectable.map(trashTarget);
        await (connectedLibraryChange(selectable, { action: 'trash' }) ??
          moveLibraryItemsToTrash(targets));
        moved = true;
        await finishTrashAction(controller, targets);
      });
      return moved;
    };
    if (opening?.intent === 'trash') {
      const current = readController().state;
      if (
        current.storage.deletionRequest ||
        contextKey !==
          getGalleryDeletionContextKey(
            current.selection.selectedItems,
            current.preview.session.item
          ) ||
        selectable.some((item) => item.lifecycle?.trashedAt !== undefined)
      )
        return;
      await move();
      return;
    }
    const request: GalleryDeletionRequest = {
      ...(opening?.intent === 'all' ? { intent: opening.intent } : {}),
      ...(opening?.inline ? { inline: opening.inline } : {}),
      anchor: opening?.anchor ?? null,
      keyboard: opening?.keyboard ?? false,
      contextKey,
      targets: selectable,
      moveToTrash:
        opening?.intent !== 'permanent' &&
        selectable.some((item) => item.lifecycle?.trashedAt === undefined)
          ? () => (isCurrent() ? move() : Promise.resolve(false))
          : null,
      preparePermanent: () =>
        isCurrent()
          ? preparePermanentDeletion(controller, selectable, withBusy, isCurrent, emptyTrash)
          : Promise.resolve(null),
    };
    controller.actions.surface.setDeletionRequest(request);
  };
}

function getItemsMissingSelectionTag(
  controller: GallerySelectionController,
  normalizedTag: string
) {
  return controller.state.selection.selectedItems.filter((item) => {
    return (
      (isGalleryMediaItem(item) || isGalleryScenarioItem(item)) &&
      !item.tags.includes(normalizedTag)
    );
  });
}

export function createApplySelectionTagAction(controller: GallerySelectionController) {
  return async (withBusy: GalleryBusyAction, tag?: string) => {
    if (controller.state.selection.selectedItems.some(isGalleryRemoteItem)) return;
    const normalizedTag = (tag ?? controller.state.selection.selectionTagDraft).trim();
    const targets = getItemsMissingSelectionTag(controller, normalizedTag);
    if (!normalizedTag || targets.length === 0) {
      return;
    }

    await withBusy(async () => {
      await (connectedLibraryChange(targets, { action: 'tag', tag: normalizedTag }) ??
        applyLibraryTag(targets, normalizedTag));
      controller.actions.selection.setSelectionTagDraft('');
      await controller.actions.storage.refresh();
    });
  };
}

function deletionSelection(targets: readonly GalleryItem[]) {
  const { media, images, scenarios, videoProjects, exports, quickEdits } = splitSelectableTargets([
    ...targets,
  ]);
  const scenarioIds = new Set(scenarios.map((item) => item.entityId));
  const independentExports = exports.filter((item) => !scenarioIds.has(item.project.id));
  const selectedOriginalIds = new Set(media.map((item) => item.entityId ?? item.id));
  const removedProjectKeys = new Set([
    ...images.map((item) => `image:${item.entityId}`),
    ...quickEdits.map((item) => `review:${item.entityId}`),
    ...scenarios.map((item) => `scenario:${item.entityId}`),
    ...videoProjects.map((item) => `video:${item.entityId}`),
  ]);

  return {
    media,
    images,
    scenarios,
    videoProjects,
    independentExports,
    quickEdits,
    removedProjectKeys,
    selectedOriginalIds,
  };
}
export async function blockingLibraryProjects(targets: readonly GalleryItem[]) {
  const { media, removedProjectKeys } = deletionSelection(targets);
  const usageById = await listMediaAssetProjectUsageBatch(
    media.map((item) => item.entityId ?? item.id)
  );

  const affectedProjects = [
    ...new Map(
      [...usageById.values()]
        .flat()
        .filter((project) => !removedProjectKeys.has(`${project.kind}:${project.id}`))
        .map((project) => [`${project.kind}:${project.id}`, project])
    ).values(),
  ];

  return affectedProjects.map((project) => project.name);
}
export async function deleteLibrarySelection(targets: readonly GalleryItem[]) {
  const {
    media,
    images,
    scenarios,
    videoProjects,
    independentExports,
    quickEdits,
    selectedOriginalIds,
  } = deletionSelection(targets);
  for (const item of [
    ...independentExports,
    ...scenarios,
    ...videoProjects,
    ...images,
    ...quickEdits,
    ...media,
  ]) {
    await permanentlyDeleteLibraryItem(
      {
        target: trashTarget(item),
        ...(item.type === 'image-project' && selectedOriginalIds.has(item.project.sourceMediaId)
          ? { releaseUnclaimedOriginal: false }
          : {}),
        lifecycle: {
          updatedAt: item.lifecycle?.updatedAt ?? item.updatedAt,
          ...(item.lifecycle?.trashedAt !== undefined
            ? { trashedAt: item.lifecycle.trashedAt }
            : {}),
        },
      },
      isGalleryMediaItem(item) ? [] : undefined
    );
  }
}
export async function applyLibraryTag(targets: GalleryItem[], normalizedTag: string) {
  await runWithNativePublicationResources(
    targets.flatMap<SyncNativeEditingRoot>((item) => {
      if (isGalleryMediaItem(item))
        return [{ rootKind: 'media' as const, rootId: item.entityId ?? item.id }];
      if (isGalleryScenarioItem(item))
        return [{ rootKind: 'scenario-project' as const, rootId: item.entityId }];
      return [];
    }),
    () =>
      Promise.all(
        targets.map((item) => {
          if (isGalleryMediaItem(item))
            return addMediaLibraryEntryTagsSafely(item.entityId ?? item.id, [normalizedTag]);
          if (!isGalleryScenarioItem(item)) return;
          return updateScenarioProjectRecordMetadata(item.entityId, {
            tags: [...item.tags, normalizedTag],
          });
        })
      )
  );
}
