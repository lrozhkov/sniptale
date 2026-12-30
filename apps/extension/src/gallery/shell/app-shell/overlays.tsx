import { isGalleryListInteractionEnabled } from './list-interaction';
import { useGalleryDeleteShortcut } from '../../library/deletion/use-gallery-delete-shortcut';
import { GalleryDeletionMenu } from '../../library/deletion/menu';
import { getGalleryDeletionContextKey } from '../../library/deletion/types';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { BackupExportModalContent } from '../../library/modals/backup-export-content';
import { ImportConflictModalContent } from '../../library/modals/import-conflict-content';
import { MediaImportConflictModalContent } from '../../library/modals/media-import-conflict-content';
import { WebSnapshotImportModalContent } from '../../library/modals/web-snapshot-import-content';
import { isGallerySelectableItem } from '../../library/items';
import { PreviewPanel } from '../../library/preview';
import type { GalleryAppLayoutProps } from './types';

function GalleryImportOverlay(
  props: Pick<GalleryAppLayoutProps, 'onImport' | 'onPendingImportClose' | 'state'>
) {
  if (!props.state.storage.pendingImport) {
    return null;
  }

  return (
    <ImportConflictModalContent
      {...(props.state.storage.pendingImport.resumeStrategy
        ? { fixedStrategy: props.state.storage.pendingImport.resumeStrategy }
        : {})}
      summary={props.state.storage.pendingImport.summary}
      onClose={props.onPendingImportClose}
      onImport={async (strategy) => props.onImport(strategy)}
    />
  );
}

function GalleryMediaImportOverlay(
  props: Pick<GalleryAppLayoutProps, 'onMediaImportConfirm' | 'onPendingMediaImportClose' | 'state'>
) {
  const pending = props.state.storage.pendingMediaImport;
  if (!pending) return null;

  return (
    <MediaImportConflictModalContent
      conflicts={pending.conflicts}
      fileCount={pending.files.length}
      onClose={props.onPendingMediaImportClose}
      onImport={props.onMediaImportConfirm}
    />
  );
}

function GalleryWebSnapshotImportOverlay(
  props: Pick<
    GalleryAppLayoutProps,
    'onPendingWebSnapshotImportClose' | 'onWebSnapshotImportConfirm' | 'state'
  >
) {
  const pending = props.state.storage.pendingWebSnapshotImport;
  if (!pending) return null;
  return (
    <WebSnapshotImportModalContent
      pending={pending}
      onClose={props.onPendingWebSnapshotImportClose ?? (() => undefined)}
      onImport={props.onWebSnapshotImportConfirm ?? (async () => undefined)}
    />
  );
}

function GalleryBackupExportOverlay(
  props: Pick<
    GalleryAppLayoutProps,
    'onBackupExportConfirm' | 'onBackupExportInspect' | 'onPendingExportClose' | 'state'
  >
) {
  if (!props.state.storage.pendingExport) {
    return null;
  }

  return (
    <BackupExportModalContent
      isExporting={props.state.storage.isBusy}
      options={props.state.storage.pendingExport.options}
      summary={props.state.storage.pendingExport.summary}
      {...(props.state.storage.pendingExport.omittedRootCount !== undefined
        ? { omittedRootCount: props.state.storage.pendingExport.omittedRootCount }
        : {})}
      {...(props.state.storage.pendingExport.preparation
        ? { preparation: props.state.storage.pendingExport.preparation }
        : {})}
      onClose={props.onPendingExportClose}
      onExport={async (options) => props.onBackupExportConfirm(options)}
      onInspect={props.onBackupExportInspect}
    />
  );
}

function GalleryConfirmOverlay(
  props: Pick<GalleryAppLayoutProps, 'onConfirmDialogClose' | 'state'>
) {
  if (!props.state.storage.confirmDialog) {
    return null;
  }

  return (
    <ProductConfirmDialog
      title={props.state.storage.confirmDialog.title}
      message={props.state.storage.confirmDialog.message}
      confirmText={props.state.storage.confirmDialog.confirmText}
      cancelText={props.state.storage.confirmDialog.cancelText}
      dialogClassName="sniptale-compact-workspace"
      onCancel={props.onConfirmDialogClose}
      onConfirm={props.state.storage.confirmDialog.onConfirm}
    />
  );
}

type GalleryPreviewOverlayProps = Pick<
  GalleryAppLayoutProps,
  | 'onAddTag'
  | 'onFilenameChange'
  | 'onPreviewPresented'
  | 'onPreviewRetry'
  | 'onPreviewClose'
  | 'onPreviewInspectorToggle'
  | 'onPreviewNavigate'
  | 'onToggleSelection'
  | 'onPreviewCopy'
  | 'onPreviewBackup'
  | 'onPreviewDelete'
  | 'onPreviewDownload'
  | 'onPreviewDownloadOriginal'
  | 'onPreviewEdit'
  | 'onImageProjectPickerRequested'
  | 'onPreviewOpenSnapshotScreenshot'
  | 'onPreviewPromote'
  | 'onPreviewRemoveFromOriginals'
  | 'onPreviewResetChanges'
  | 'onPreviewRestoreTrash'
  | 'onPreviewRestoreOriginal'
  | 'onPreviewSaveCopy'
  | 'onRemoveTag'
  | 'onTagDraftChange'
  | 'state'
>;

function buildPreviewTagProps(props: GalleryPreviewOverlayProps) {
  return props.state.derived.allTags.length === 0 ? {} : { allTags: props.state.derived.allTags };
}

function buildPreviewResetProps(props: GalleryPreviewOverlayProps) {
  return props.onPreviewResetChanges === undefined
    ? {}
    : { onResetChanges: props.onPreviewResetChanges };
}

function buildPreviewNavigationProps(
  props: GalleryPreviewOverlayProps,
  previewItem: NonNullable<GalleryPreviewOverlayProps['state']['preview']['session']['item']>
) {
  const items = props.state.derived.filteredItems;
  const index = items.findIndex((item) => item.id === previewItem.id);
  if (index < 0 || items.length < 2) {
    return {};
  }

  const previousItem = items[index - 1] ?? null;
  const nextItem = items[index + 1] ?? null;
  return {
    navigation: {
      current: index + 1,
      total: items.length,
      hasPrevious: previousItem !== null,
      hasNext: nextItem !== null,
      onPrevious: () => {
        if (previousItem) props.onPreviewNavigate(previousItem);
      },
      onNext: () => {
        if (nextItem) props.onPreviewNavigate(nextItem);
      },
    },
  };
}

function renderPreviewOverlayPanel(
  props: GalleryPreviewOverlayProps,
  previewItem: NonNullable<GalleryPreviewOverlayProps['state']['preview']['session']['item']>
) {
  return (
    <PreviewPanel
      listFocusReturn
      selection={
        isGallerySelectableItem(previewItem) && !props.state.storage.isBusy
          ? {
              selected: props.state.selection.selectedIds.has(previewItem.id),
              toggle: () => props.onToggleSelection(previewItem.id),
            }
          : undefined
      }
      trashMode={Boolean(
        props.state.filters.trashMode || previewItem.lifecycle?.trashedAt !== undefined
      )}
      restoreBusy={props.state.storage.isBusy}
      {...(props.state.preview.session.initialMode && previewItem.lifecycle?.trashedAt === undefined
        ? { initialMode: props.state.preview.session.initialMode }
        : {})}
      {...(props.onPreviewRestoreTrash && previewItem.lifecycle?.trashedAt !== undefined
        ? {
            onRestoreTrash: () =>
              props.onPreviewRestoreTrash?.(previewItem) ?? Promise.resolve(false),
          }
        : {})}
      {...buildPreviewTagProps(props)}
      {...(props.state.preview.draft.hasChanges ? { hasChanges: true } : {})}
      {...buildPreviewNavigationProps(props, previewItem)}
      item={previewItem}
      previewUrl={props.state.preview.session.url}
      previewLoadStatus={props.state.preview.session.loadStatus}
      previewRequestRevision={props.state.preview.session.requestRevision}
      onRetryPreview={
        props.onPreviewRetry
          ? () =>
              props.onPreviewRetry?.(previewItem.id, props.state.preview.session.requestRevision)
          : undefined
      }
      onPresented={props.onPreviewPresented}
      inspectorCollapsed={props.state.preview.session.inspectorCollapsed}
      filenameDraft={props.state.preview.draft.filename}
      tagDraft={props.state.preview.draft.tagInput}
      tagDrafts={props.state.preview.draft.tags}
      onClose={props.onPreviewClose}
      onInspectorToggle={props.onPreviewInspectorToggle}
      onFilenameChange={props.onFilenameChange}
      onTagDraftChange={props.onTagDraftChange}
      onRemoveTag={props.onRemoveTag}
      onAddTag={props.onAddTag}
      {...buildPreviewResetProps(props)}
      onBackup={() => props.onPreviewBackup(previewItem)}
      onDownload={async () => props.onPreviewDownload()}
      onDownloadOriginal={async () => props.onPreviewDownloadOriginal()}
      onCopy={async () => props.onPreviewCopy()}
      onEdit={() => props.onPreviewEdit(previewItem)}
      reviewRequest={props.state.preview.session.reviewRequest}
      imageProjectPickerRequest={props.state.preview.session.imageProjectPickerRequest}
      onImageProjectPickerRequested={props.onImageProjectPickerRequested}
      onOpenSnapshotScreenshot={async () => props.onPreviewOpenSnapshotScreenshot()}
      onDelete={async (opening) => props.onPreviewDelete(previewItem, opening)}
      onRestoreOriginal={props.onPreviewRestoreOriginal}
      onSaveCopy={async () => props.onPreviewSaveCopy()}
      {...(props.onPreviewPromote
        ? { onPromote: async () => props.onPreviewPromote?.(previewItem) }
        : {})}
      {...(props.onPreviewRemoveFromOriginals
        ? { onRemoveFromOriginals: async () => props.onPreviewRemoveFromOriginals?.(previewItem) }
        : {})}
    />
  );
}

function GalleryPreviewOverlay(props: GalleryPreviewOverlayProps) {
  if (props.state.storage.libraryPage) return null;
  const previewItem = props.state.preview.session.item;
  return previewItem ? renderPreviewOverlayPanel(props, previewItem) : null;
}

export function GalleryOverlays(props: GalleryAppLayoutProps) {
  useGalleryDeleteShortcut({
    enabled: isGalleryListInteractionEnabled(props.state),
    selectedItems: props.state.selection.selectedItems,
    gridRef: props.gridViewportRef,
    onDelete: props.onDeleteMany,
  });
  return (
    <>
      <GalleryPreviewOverlay {...props} />
      <GalleryBackupExportOverlay {...props} />
      <GalleryImportOverlay {...props} />
      <GalleryMediaImportOverlay {...props} />
      <GalleryWebSnapshotImportOverlay {...props} />
      {props.state.storage.deletionRequest ? (
        <GalleryDeletionMenu
          request={props.state.storage.deletionRequest}
          contextKey={getGalleryDeletionContextKey(
            props.state.selection.selectedItems,
            props.state.preview.session.item
          )}
          onClose={props.onDeletionRequestClose}
        />
      ) : null}
      <GalleryConfirmOverlay {...props} />
    </>
  );
}
