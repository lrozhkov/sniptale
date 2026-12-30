import { galleryFile } from '../../library/folders/items';
import { canEditVideo, canOpenReview, canOpenRemoteVideo } from '../../library/review-target';
import {
  Archive,
  ArrowDownWideNarrow,
  Download,
  ArrowUpRight,
  FileStack,
  FolderArchive,
  Copy,
  X,
  FileDown,
  RefreshCw,
  CalendarArrowDown,
  CalendarArrowUp,
  ArrowDownAZ,
  ArrowUpAZ,
  History,
  Trash2,
  ArchiveRestore,
} from 'lucide-react';
import { translate } from '../../../platform/i18n';
import {
  commandPaletteIcon,
  createCommandPaletteRunAction,
  createCommandPaletteToggleAction,
  getCommandPaletteDisabledContextReason,
} from '../../../ui/command-palette/action-builders';
import type { CommandPaletteAction } from '../../../ui/command-palette/types';
import { SIDEBAR_FOLDERS } from '../../library/constants';
import { isGalleryFolderAvailable } from '../../library/sidebar/folder-visibility';
import type { GalleryCommandPaletteController, SortMode } from '../../state/types';
import type { UseGalleryAppActionsResult } from '../../library/actions/useGalleryAppActions.types';
import { FOLDER_LABELS, getGalleryFolderIcon, isImageKind } from '../../library/ui';
import { isGalleryMediaItem } from '../../library/items';

const sortModeIcons: Record<SortMode, typeof History> = {
  newest: CalendarArrowDown,
  oldest: CalendarArrowUp,
  'name-asc': ArrowDownAZ,
  'name-desc': ArrowUpAZ,
  'size-desc': ArrowDownWideNarrow,
  'recently-modified': History,
};

function buildGalleryFolderFilterActions(
  controller: GalleryCommandPaletteController
): CommandPaletteAction[] {
  if (controller.state.filters.trashMode) return [];

  const { counts } = controller.state.derived;
  const countsKnown =
    !controller.state.folders?.active && controller.state.storage.hasLoadedLibrarySnapshot;
  return SIDEBAR_FOLDERS.filter(
    (folder) => !countsKnown || isGalleryFolderAvailable(counts, folder)
  ).map((folder) => {
    const Icon = getGalleryFolderIcon(folder);
    const icon = <Icon className="size-4" aria-hidden="true" />;

    return createCommandPaletteToggleAction({
      id: `gallery-filter-folder-${folder}`,
      title: FOLDER_LABELS[folder],
      section: translate('shared.ui.commandPaletteFiltersSection'),
      icon,
      active: !controller.state.folders?.active && controller.state.filters.folderFilter === folder,
      onSelect: () => {
        if (controller.state.folders?.active) controller.state.folders.setMode(false);
        controller.actions.filters.setFolderFilter(folder);
      },
    });
  });
}

function buildGallerySortActions(
  controller: GalleryCommandPaletteController
): CommandPaletteAction[] {
  const sortModes: SortMode[] = [
    'newest',
    'oldest',
    'name-asc',
    'name-desc',
    ...(controller.state.filters.folderFilter === 'scenario' ? [] : (['size-desc'] as const)),
    'recently-modified',
  ];

  return sortModes.map((sortMode) => {
    const Icon = sortModeIcons[sortMode];
    const title = {
      newest: translate('gallery.app.sortNewest'),
      oldest: translate('gallery.app.sortOldest'),
      'name-asc': translate('gallery.app.sortNameAsc'),
      'name-desc': translate('gallery.app.sortNameDesc'),
      'size-desc': translate('gallery.app.sortSizeDesc'),
      'recently-modified': translate('gallery.app.sortRecentlyModified'),
    }[sortMode];

    return createCommandPaletteToggleAction({
      id: `gallery-filter-sort-${sortMode}`,
      title,
      section: translate('shared.ui.commandPaletteFiltersSection'),
      icon: commandPaletteIcon(Icon),
      active: controller.state.filters.sortMode === sortMode,
      onSelect: () => controller.actions.filters.setSortMode(sortMode),
    });
  });
}

function buildGalleryPrimaryActions(
  controller: GalleryCommandPaletteController,
  actions: UseGalleryAppActionsResult,
  onRefresh: (() => void) | undefined
): CommandPaletteAction[] {
  return [
    createCommandPaletteRunAction({
      id: 'gallery-refresh',
      title: translate('gallery.app.refresh'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(RefreshCw),
      onSelect: () => {
        void controller.state.folders?.refresh();
        if (onRefresh) {
          onRefresh();
          return;
        }

        void controller.actions.storage.refresh();
      },
    }),
    createCommandPaletteRunAction({
      id: 'gallery-export-backup',
      title: translate('gallery.app.exportBackup'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(FolderArchive),
      onSelect: () => actions.backup.exportBackup(),
    }),
    createCommandPaletteRunAction({
      id: 'gallery-import-backup',
      title: translate('gallery.app.importBackup'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(ArchiveRestore),
      onSelect: () => controller.refs.importInputRef.current?.click(),
    }),
  ];
}

function buildGallerySelectionActions(
  controller: Pick<GalleryCommandPaletteController, 'actions' | 'state'>,
  actions: UseGalleryAppActionsResult
): CommandPaletteAction[] {
  const selected = controller.state.selection.selectedItems;
  const hasSelection = selected.length > 0;
  const files = selected.filter(galleryFile);
  const canDelete = hasSelection && !selected.some((item) => item.type === 'remote-root');
  const disabledReason = getCommandPaletteDisabledContextReason();

  return [
    createCommandPaletteRunAction({
      id: 'gallery-selection-clear',
      title: translate('gallery.app.clearSelection'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(X),
      disabled: !hasSelection,
      disabledReason: !hasSelection ? disabledReason : undefined,
      onSelect: () => controller.actions.selection.setSelectedIds(new Set()),
    }),
    createCommandPaletteRunAction({
      id: 'gallery-selection-download-zip',
      title: translate('gallery.preview.downloadZip'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(Download),
      disabled: !files.length,
      disabledReason: !files.length ? disabledReason : undefined,
      onSelect: () => {
        const folders = controller.state.folders;
        if (
          folders?.snapshot &&
          (files.length > 1 ||
            files.length !== selected.length ||
            files.some((item) => item.type === 'remote-root'))
        )
          folders.setDialog({ kind: 'download', items: files });
        else void actions.selection.downloadZip();
      },
    }),
    createCommandPaletteRunAction({
      id: 'gallery-selection-download-backup',
      title: translate('gallery.app.selectionBackup'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(Archive),
      disabled: !hasSelection,
      disabledReason: !hasSelection ? disabledReason : undefined,
      onSelect: () =>
        controller.state.folders
          ? actions.backup.exportBackup()
          : actions.selection.downloadBackup(),
    }),
    createCommandPaletteRunAction({
      id: 'gallery-selection-delete',
      title: translate('common.actions.delete'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(Trash2),
      disabled: !canDelete,
      disabledReason: !canDelete ? disabledReason : undefined,
      onSelect: () => actions.selection.deleteMany(controller.state.selection.selectedItems),
    }),
  ];
}

function buildGalleryPreviewActions(
  controller: Pick<GalleryCommandPaletteController, 'state'>,
  actions: UseGalleryAppActionsResult
): CommandPaletteAction[] {
  const previewItem = controller.state.preview.session.item;
  const disabledReason = getCommandPaletteDisabledContextReason();
  const projectUnavailable =
    previewItem?.type === 'video-project' ||
    (previewItem?.type === 'quick-edit-project' && !canOpenReview(previewItem)) ||
    (previewItem?.type === 'remote-root' && !canOpenRemoteVideo(previewItem)) ||
    (previewItem &&
      isGalleryMediaItem(previewItem) &&
      previewItem.mimeType.startsWith('video/') &&
      !canEditVideo(previewItem)) ||
    false;
  const imageAggregate =
    previewItem !== null &&
    isGalleryMediaItem(previewItem) &&
    isImageKind(previewItem.kind) &&
    previewItem.source.kind === 'screenshot';
  const hasEditedImageContent = imageAggregate && previewItem.imageContentState === 'edited';

  return [
    ...buildGalleryPreviewMediaActions({
      actions,
      disabledReason,
      hasEditedImageContent,
      imageAggregate,
      previewItem,
    }),
    ...buildGalleryPreviewNavigationActions({
      actions,
      disabledReason,
      previewItem,
      projectUnavailable,
    }),
  ];
}

type GalleryPreviewActionContext = {
  actions: UseGalleryAppActionsResult;
  disabledReason: string;
  imageAggregate: boolean;
  hasEditedImageContent: boolean;
  previewItem: GalleryCommandPaletteController['state']['preview']['session']['item'];
};

function buildGalleryPreviewMediaActions({
  actions,
  disabledReason,
  imageAggregate,
  hasEditedImageContent,
  previewItem,
}: GalleryPreviewActionContext): CommandPaletteAction[] {
  return [
    createCommandPaletteRunAction({
      id: 'gallery-preview-download',
      title: translate('gallery.preview.download'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(Download),
      disabled: !previewItem,
      disabledReason: !previewItem ? disabledReason : undefined,
      onSelect: async () => {
        await actions.preview.download();
      },
    }),
    createCommandPaletteRunAction({
      id: 'gallery-preview-download-original',
      title: translate('gallery.preview.downloadOriginal'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(FileDown),
      disabled: !hasEditedImageContent,
      disabledReason: !hasEditedImageContent ? disabledReason : undefined,
      onSelect: async () => {
        await actions.preview.downloadOriginal();
      },
    }),
    createCommandPaletteRunAction({
      id: 'gallery-preview-copy',
      title: translate('gallery.preview.copy'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(Copy),
      disabled: !previewItem,
      disabledReason: !previewItem ? disabledReason : undefined,
      onSelect: async () => {
        await actions.preview.copy();
      },
    }),
    createCommandPaletteRunAction({
      id: 'gallery-preview-save-copy',
      title: translate('gallery.preview.saveCopy'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(FileStack),
      disabled: !imageAggregate,
      disabledReason: !imageAggregate ? disabledReason : undefined,
      onSelect: async () => {
        await actions.preview.saveCopy();
      },
    }),
    createCommandPaletteRunAction({
      id: 'gallery-preview-restore-original',
      title: translate('gallery.preview.restoreOriginal'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(RefreshCw),
      disabled: !hasEditedImageContent,
      disabledReason: !hasEditedImageContent ? disabledReason : undefined,
      onSelect: () => actions.preview.restoreOriginal(),
    }),
  ];
}

function buildGalleryPreviewNavigationActions({
  actions,
  disabledReason,
  previewItem,
  projectUnavailable,
}: Omit<GalleryPreviewActionContext, 'hasEditedImageContent' | 'imageAggregate'> & {
  projectUnavailable: boolean;
}): CommandPaletteAction[] {
  return [
    createCommandPaletteRunAction({
      id: 'gallery-preview-open-editor',
      title: translate('gallery.preview.openInEditor'),
      section: translate('shared.ui.commandPaletteActionsSection'),
      icon: commandPaletteIcon(ArrowUpRight),
      disabled: !previewItem || projectUnavailable,
      disabledReason: !previewItem || projectUnavailable ? disabledReason : undefined,
      onSelect: () => {
        if (previewItem) {
          actions.preview.openInEditor(previewItem);
        }
      },
    }),
  ];
}

export function buildGalleryCommandPaletteActions(
  controller: GalleryCommandPaletteController,
  actions: UseGalleryAppActionsResult,
  onRefresh?: () => void
): CommandPaletteAction[] {
  return [
    ...buildGalleryFolderFilterActions(controller),
    ...buildGallerySortActions(controller),
    ...buildGalleryPrimaryActions(controller, actions, onRefresh),
    ...buildGallerySelectionActions(controller, actions),
    ...buildGalleryPreviewActions(controller, actions),
  ];
}
