import { useLayoutEffect, useMemo, useRef, type ContextType } from 'react';
import { LibraryPageContext } from '../../library/actions/library-page';
import { LibraryPageDialog } from './library-page';
import { canSelectGalleryCard } from '../../library/folders/items';
import { canOpenReview, canEditVideo, type ReviewDestination } from '../../library/review-target';
import { createSecureRandomUuid } from '@sniptale/platform/security/secure-random-id';
import type { GalleryDeletionOpening } from '../../library/deletion/types';
import type { GalleryPreviewPresentation } from '../../library/types';
import type { Dispatch, SetStateAction } from 'react';
import type { ScenarioProjectSummary } from '../../../features/scenario/contracts/types/project';
import type { GalleryAppStateController, GalleryViewMode } from '../../state/types';
import type { GalleryItem, GalleryMediaItem } from '../../library/items';
import type { UseGalleryAppActionsResult } from '../../library/actions/useGalleryAppActions.types';
import { GalleryAppLayout } from './layout';
import type { RuntimeMessagingTransport } from '../../../platform/runtime-messaging';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import {
  isGalleryMediaItem,
  isGalleryRemoteItem,
  isGalleryScenarioExportItem,
  isGalleryScenarioItem,
  isGalleryVideoProjectItem,
} from '../../library/items';
import type { GallerySavedView } from '../../../composition/persistence/gallery-saved-views';
import { translate } from '../../../platform/i18n';
import { openGalleryConfirmDialog } from '../../library/actions/shared';
import { setMediaOriginalClaim } from '../../../workflows/media-hub/store';

function getOriginalClaimWitness(item: GalleryMediaItem) {
  return {
    id: item.entityId ?? item.id,
    createdAt: item.createdAt,
    lifecycleUpdatedAt: item.lifecycle?.updatedAt ?? item.updatedAt,
    originalSaveId: item.originalSaveId ?? null,
  };
}

function resolvePromotionTarget(item: GalleryItem) {
  if (isGalleryMediaItem(item)) return { kind: 'image' as const, id: item.entityId ?? item.id };
  if (isGalleryScenarioExportItem(item)) {
    return { kind: 'scenario' as const, id: item.project.id };
  }
  if (isGalleryScenarioItem(item)) return { kind: 'scenario' as const, id: item.entityId };
  if (isGalleryVideoProjectItem(item)) {
    return { kind: 'video-project' as const, id: item.entityId };
  }
  return null;
}

interface GalleryAppBindingsProps {
  actions: UseGalleryAppActionsResult;
  controller: GalleryAppStateController;
  messaging: Pick<RuntimeMessagingTransport, 'sendRuntimeMessage'>;
  filteredScenarioProjects?: ScenarioProjectSummary[];
  scenarioPreviewProject?: ScenarioProjectSummary | null;
  scenarioProjects?: ScenarioProjectSummary[];
  setScenarioPreviewProject?: Dispatch<SetStateAction<ScenarioProjectSummary | null>>;
  setViewMode: Dispatch<SetStateAction<GalleryViewMode>>;
  viewMode: GalleryViewMode;
}

function removeTag(controller: GalleryAppStateController, tag: string): void {
  controller.actions.preview.setTagDrafts((previous) => previous.filter((value) => value !== tag));
}

function addTag(controller: GalleryAppStateController, tag: string | null = null): void {
  const normalized = (tag ?? controller.state.preview.draft.tagInput).trim();
  if (!normalized || controller.state.preview.draft.tags.includes(normalized)) {
    return;
  }

  controller.actions.preview.setTagDrafts((previous) => [...previous, normalized]);
  controller.actions.preview.setTagDraft('');
}

function openPreview(
  controller: GalleryAppStateController,
  item: GalleryItem | null,
  options?: { inspectorCollapsed?: boolean }
) {
  controller.actions.preview.setPreview({
    inspectorCollapsed:
      options?.inspectorCollapsed ?? controller.state.preview.session.inspectorCollapsed,
    item,
    url: null,
  });
}

function openRemotePreview(
  actions: UseGalleryAppActionsResult,
  controller: GalleryAppStateController,
  item: GalleryItem
) {
  const current = controller.state.preview.session.item;
  if (current && current.id !== item.id) void actions.preview.navigate(item);
  else openPreview(controller, item, { inspectorCollapsed: false });
}

function isReadOnlyTrashPreview(controller: GalleryAppStateController): boolean {
  return Boolean(
    controller.state.filters.trashMode ||
    controller.state.preview.session.item?.lifecycle?.trashedAt !== undefined
  );
}

function buildGalleryPreviewHandlers(
  actions: UseGalleryAppActionsResult,
  controller: GalleryAppStateController,
  messaging: Pick<RuntimeMessagingTransport, 'sendRuntimeMessage'>
) {
  function openProject(item: GalleryItem, destination?: ReviewDestination) {
    if (controller.state.filters.trashMode || item.lifecycle?.trashedAt !== undefined) return;
    if (isGalleryRemoteItem(item)) {
      openRemotePreview(actions, controller, item);
      return;
    }
    if (canOpenReview(item) || canEditVideo(item)) {
      const target =
        item.type === 'quick-edit-project'
          ? { projectId: item.entityId }
          : (destination ?? 'choose');
      controller.actions.preview.setPreview({
        item,
        inspectorCollapsed: false,
        url: null,
        reviewRequest: { id: createSecureRandomUuid(), target },
      });
      return;
    }
    actions.preview.openInEditor(item);
  }
  return {
    onPreviewPresented: (presentation: GalleryPreviewPresentation) =>
      controller.actions.preview.acknowledgePresented?.(presentation),
    onPreviewRetry: (itemId: string, requestRevision: number | undefined) =>
      controller.actions.preview.setPreview((previous) => {
        if (
          previous.item?.id !== itemId ||
          previous.requestRevision !== requestRevision ||
          (previous.loadStatus !== 'missing' && previous.loadStatus !== 'error')
        )
          return previous;
        return {
          ...previous,
          url: null,
          loadStatus: 'loading',
          requestRevision: (requestRevision ?? 0) + 1,
        };
      }),
    onPreviewClose: () => {
      if (isReadOnlyTrashPreview(controller)) {
        openPreview(controller, null, { inspectorCollapsed: false });
        return;
      }
      void actions.preview.close();
    },
    onPreviewInspectorToggle: () =>
      controller.actions.preview.setPreview((previous) => ({
        ...previous,
        inspectorCollapsed: !previous.inspectorCollapsed,
      })),
    onPreviewResetChanges: () => {
      if (!isReadOnlyTrashPreview(controller)) actions.preview.resetChanges();
    },
    onPreviewBackup: (item: GalleryItem) =>
      isReadOnlyTrashPreview(controller) ? Promise.resolve() : actions.preview.backup(item),
    onPreviewDownload: () =>
      isReadOnlyTrashPreview(controller) ? Promise.resolve(false) : actions.preview.download(),
    onPreviewDownloadOriginal: () =>
      isReadOnlyTrashPreview(controller)
        ? Promise.resolve(false)
        : actions.preview.downloadOriginal(),
    onPreviewCopy: () =>
      isReadOnlyTrashPreview(controller) ? Promise.resolve(false) : actions.preview.copy(),
    onImageProjectPickerRequested: (request: string) => {
      controller.actions.preview.setPreview((current) =>
        current.imageProjectPickerRequest === request
          ? { ...current, imageProjectPickerRequest: undefined }
          : current
      );
    },
    onPreviewEdit: (item: GalleryItem) => {
      if (isGalleryRemoteItem(item)) {
        if (!isReadOnlyTrashPreview(controller)) openRemotePreview(actions, controller, item);
        return;
      }
      if (!isReadOnlyTrashPreview(controller) && item.lifecycle?.trashedAt === undefined) {
        actions.preview.openInEditor(item);
      }
    },
    onProjectOpen: openProject,
    onRecordingGroupOpen: openProject,
    onPreviewOpenSnapshotScreenshot: () => {
      if (!isReadOnlyTrashPreview(controller)) actions.preview.openSnapshotScreenshotInEditor();
    },
    onPreviewRestoreOriginal: () => {
      if (!isReadOnlyTrashPreview(controller)) actions.preview.restoreOriginal();
    },
    onPreviewSaveCopy: () =>
      isReadOnlyTrashPreview(controller) ? Promise.resolve(false) : actions.preview.saveCopy(),
    onPreviewDelete: (
      item: Parameters<UseGalleryAppActionsResult['selection']['deleteMany']>[0][number],
      opening?: GalleryDeletionOpening
    ) => {
      void actions.selection.deleteMany([item], opening);
    },
    onPreviewPromote: async (item: GalleryItem) => {
      if (isReadOnlyTrashPreview(controller) || item.lifecycle?.trashedAt !== undefined) return;
      if (isGalleryMediaItem(item) && item.savedIndependently === false) {
        const witness = getOriginalClaimWitness(item);
        await setMediaOriginalClaim(witness, true);
        await controller.actions.storage.refresh([witness.id]);
        return;
      }
      const target = resolvePromotionTarget(item);
      if (!target) return;
      const response = await messaging.sendRuntimeMessage({
        aggregate: target,
        type: MessageType.PROMOTE_AGGREGATE_TO_LIBRARY,
      });
      if (!response.success) throw new Error(response.error ?? 'Could not save to the library.');
      if (target.kind === 'video-project' && response.promotedMediaIds !== undefined) {
        await controller.actions.storage.refresh(response.promotedMediaIds, {
          promotedVideoProjectId: target.id,
        });
        return;
      }
      await controller.actions.storage.refresh();
    },
    onPreviewRemoveFromOriginals: async (item: GalleryItem) => {
      if (isReadOnlyTrashPreview(controller) || !isGalleryMediaItem(item)) return;
      const witness = getOriginalClaimWitness(item);
      await setMediaOriginalClaim(witness, false);
      await controller.actions.storage.refresh([witness.id]);
    },
    onPreviewOpen: (item: GalleryItem, options?: { inspectorCollapsed?: boolean }) =>
      controller.state.filters.trashMode
        ? item.lifecycle?.trashedAt !== undefined
          ? openPreview(controller, item, { inspectorCollapsed: false })
          : undefined
        : item.lifecycle?.trashedAt === undefined
          ? controller.state.preview.session.item &&
            controller.state.preview.session.item.id !== item.id &&
            (isGalleryRemoteItem(item) ||
              isGalleryRemoteItem(controller.state.preview.session.item))
            ? void actions.preview.navigate(item)
            : openPreview(
                controller,
                item,
                isGalleryRemoteItem(item) ? { inspectorCollapsed: false } : options
              )
          : undefined,
    onPreviewNavigate: (item: GalleryItem) => {
      if (isReadOnlyTrashPreview(controller)) {
        if (item.lifecycle?.trashedAt !== undefined && controller.state.filters.trashMode) {
          openPreview(controller, item);
        }
        return;
      }
      if (item.lifecycle?.trashedAt === undefined) void actions.preview.navigate(item);
    },
    onPreviewRestoreTrash: async (item: GalleryItem) => {
      if (
        !controller.state.filters.trashMode ||
        item.lifecycle?.trashedAt === undefined ||
        controller.state.preview.session.item?.id !== item.id ||
        controller.state.storage.isBusy
      )
        return false;
      return (await actions.selection.restoreTrash?.([item])) ?? false;
    },
  };
}

function buildGallerySelectionHandlers(
  actions: UseGalleryAppActionsResult,
  controller: GalleryAppStateController
) {
  return {
    onSelectionTagDraftChange: controller.actions.selection.setSelectionTagDraft,
    onApplySelectionTag: (tag?: string) => {
      if (!controller.state.filters.trashMode) void actions.selection.applyTag(tag);
    },
    onSelectionBackup: () => {
      if (controller.state.filters.trashMode) return;
      if (controller.state.folders) void actions.backup.exportBackup();
      else void actions.selection.downloadBackup();
    },
    onSelectionZip: (options?: import('../../library/folders/paths').GalleryZipOptions) => {
      if (controller.state.filters.trashMode) return;
      if (!options) return actions.selection.downloadZip();
      return actions.selection.downloadZip(options);
    },
    onDeleteMany: (
      items: Parameters<UseGalleryAppActionsResult['selection']['deleteMany']>[0],
      opening?: GalleryDeletionOpening
    ) => void actions.selection.deleteMany(items, opening),
    onClearSelection: () => controller.actions.selection.setSelectedIds(new Set()),
    onSelectAllFiltered: () =>
      controller.actions.selection.setSelectedIds(
        new Set(
          controller.state.derived.filteredItems.filter(canSelectGalleryCard).map((item) => item.id)
        )
      ),
    onToggleSelection: controller.actions.selection.toggleSelection,
    onSelectRange: controller.actions.selection.selectRange,
  };
}

function buildGalleryLayoutProps(props: GalleryAppBindingsProps) {
  const { actions, controller } = props;

  return {
    onCancelDownload: controller.actions.surface.cancelActiveBackupExport,
    onFolderRefresh: () => controller.actions.storage.refresh(),
    onFolderPlaced: (ids: Set<string>) =>
      controller.actions.selection.setSelectedIds(
        (previous) => new Set([...previous].filter((id) => !ids.has(id)))
      ),
    onFolderBackup: (selection: import('../../library/actions/backup').SelectedFolderBackup) =>
      void actions.backup.exportBackup(selection),
    onTrashModeChange: (value: boolean) => {
      controller.actions.preview.setPreview({ inspectorCollapsed: false, item: null, url: null });
      controller.actions.filters.setTrashMode?.(value);
    },
    onRestoreTrash: () =>
      void actions.selection.restoreTrash?.(controller.state.selection.selectedItems),
    gridViewportRef: controller.refs.gridViewportRef,
    importInputRef: controller.refs.importInputRef,
    importTriggerRef: controller.refs.importTriggerRef,
    mediaImportInputRef: controller.refs.mediaImportInputRef,
    mediaImportTriggerRef: controller.refs.mediaImportTriggerRef,
    webSnapshotImportInputRef: controller.refs.webSnapshotImportInputRef,
    webSnapshotImportTriggerRef: controller.refs.webSnapshotImportTriggerRef,
    state: controller.state,
    viewMode: props.viewMode,
    onImportFileChange: (file: File | null) => void actions.importing.importSelectedFile(file),
    onMediaImportFileChange: (files: File[]) => void actions.importing.importMediaFiles(files),
    onImportFilesDrop: (files: File[]) => void actions.importing.importDroppedFiles(files),
    onWebSnapshotImportFileChange: (file: File | null) =>
      void actions.importing.inspectWebSnapshot(file),
    onActiveImportCancel: actions.importing.cancelActiveImport,
    onActiveImportDismiss: actions.importing.dismissActiveImport,
    onConfirmDialogClose: () => controller.actions.surface.setConfirmDialog(null),
    onDeletionRequestClose: () => controller.actions.surface.setDeletionRequest(null),
    onPendingImportClose: actions.importing.closePendingImport,
    onPendingMediaImportClose: actions.importing.closePendingMediaImport,
    onPendingWebSnapshotImportClose: actions.importing.closePendingWebSnapshotImport,
    onWebSnapshotImportConfirm: actions.importing.confirmWebSnapshotImport,
    onMediaImportConfirm: actions.importing.confirmMediaFileImport,
    onPendingExportClose: actions.backup.closePendingExport,
    onBackupExportConfirm: (
      options: Parameters<UseGalleryAppActionsResult['backup']['confirmExport']>[0]
    ) => actions.backup.confirmExport(options),
    onBackupExportInspect: (
      options: Parameters<UseGalleryAppActionsResult['backup']['inspectExport']>[0]
    ) => actions.backup.inspectExport(options),
    onImport: (strategy: Parameters<UseGalleryAppActionsResult['importing']['importBackup']>[0]) =>
      void actions.importing.importBackup(strategy),
    onExportBackup: () => void actions.backup.exportBackup(),
    onImportBackupClick: () => controller.refs.importInputRef.current?.click(),
    onImportMediaClick: () => controller.refs.mediaImportInputRef.current?.click(),
    onImportWebSnapshotClick: () => controller.refs.webSnapshotImportInputRef.current?.click(),
    onBannerDismiss: () => controller.actions.surface.setBanner(null),
    onFilenameChange: (
      value: Parameters<typeof controller.actions.preview.setFilenameDraft>[0]
    ) => {
      if (!isReadOnlyTrashPreview(controller)) controller.actions.preview.setFilenameDraft(value);
    },
    onTagDraftChange: (value: Parameters<typeof controller.actions.preview.setTagDraft>[0]) => {
      if (!isReadOnlyTrashPreview(controller)) controller.actions.preview.setTagDraft(value);
    },
    onRemoveTag: (tag: string) => {
      if (!isReadOnlyTrashPreview(controller)) removeTag(controller, tag);
    },
    onAddTag: (tag?: string) => {
      if (!isReadOnlyTrashPreview(controller)) addTag(controller, tag ?? null);
    },
    onFolderFilterChange: controller.actions.filters.setFolderFilter,
    onScopeChange: controller.actions.filters.setScope,
    onActiveTagsChange: controller.actions.filters.setActiveTags,
    onFacetFilterChange: controller.actions.filters.setFacetFilter,
    onCreateSavedView: controller.actions.filters.createSavedView,
    onDeleteSavedView: (view: GallerySavedView) =>
      openGalleryConfirmDialog(controller, {
        title: translate('gallery.app.savedViewDeleteTitle'),
        message: translate('gallery.app.savedViewDeleteMessage').replace('{name}', view.name),
        onConfirm: async () => {
          try {
            await controller.actions.filters.deleteSavedView(view.id);
          } catch (error) {
            controller.actions.surface.setBanner(translate('gallery.app.savedViewDeleteFailed'));
            throw error;
          }
        },
      }),
    onMoveSavedView: (id: string, direction: 'down' | 'up') =>
      void controller.actions.filters.moveSavedView(id, direction).catch(() => {
        controller.actions.surface.setBanner(translate('gallery.app.savedViewReorderFailed'));
      }),
    onResetFilters: controller.actions.filters.resetFilters,
    onSavedViewSelect: controller.actions.filters.selectSavedView,
    onUpdateSavedView: controller.actions.filters.updateSavedView,
    onSearchChange: controller.actions.filters.setSearch,
    onSearchCommit: controller.actions.filters.commitSearch,
    onSortModeChange: controller.actions.filters.setSortMode,
    onViewModeChange: props.setViewMode,
    ...buildGalleryPreviewHandlers(actions, controller, props.messaging),
    ...buildGallerySelectionHandlers(actions, controller),
  };
}

export function GalleryAppBindings(props: GalleryAppBindingsProps) {
  const { controller, actions } = props;
  const page = controller.state.storage.libraryPage;
  const sourceId = controller.state.preview.session.item?.id;
  const restore = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (page || !restore.current) return;
    const id = restore.current;
    restore.current = undefined;
    if (sourceId || controller.state.folders?.dialog || document.activeElement !== document.body)
      return;
    const grid = controller.refs.gridViewportRef.current;
    const card = grid?.querySelector<HTMLElement>(`[data-gallery-keyboard-id="${CSS.escape(id)}"]`);
    (card ?? grid)?.focus({ preventScroll: true });
  }, [page, sourceId, controller]);
  const current = useRef({ preview: actions.preview, sourceId });
  useLayoutEffect(() => {
    current.current = { preview: actions.preview, sourceId };
  });
  const available = Boolean(actions.preview.launchPage);
  const context = useMemo<ContextType<typeof LibraryPageContext>>(
    () =>
      available
        ? {
            launch: async (...args) => {
              if (current.current.sourceId === sourceId)
                await current.current.preview.launchPage?.(...args);
            },
            edit: (...args) => current.current.preview.openInEditor(...args),
            screenshot: (tab) => current.current.preview.openSnapshotScreenshotInEditor(tab),
          }
        : null,
    [available, sourceId]
  );
  return (
    <LibraryPageContext.Provider value={context}>
      <GalleryAppLayout {...buildGalleryLayoutProps(props)} />
      {page ? (
        <LibraryPageDialog
          page={page}
          onExit={(destination) => {
            const item = controller.state.preview.session.item;
            if (destination === 'close' || !page.previewId || item?.id !== page.previewId)
              openPreview(controller, null, { inspectorCollapsed: false });
            restore.current = page.previewId ?? page.openerId;
            controller.actions.surface.setLibraryPage?.(null);
            void controller.actions.storage.refresh();
          }}
        />
      ) : null}
    </LibraryPageContext.Provider>
  );
}
