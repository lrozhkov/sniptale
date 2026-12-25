import { LibraryLoadingPanel } from '../../../composition/library-loading';
import { memo, useRef, useSyncExternalStore, type Ref, type RefObject } from 'react';
import { useGalleryLibraryShortcuts } from '../../library/keyboard/use-library-shortcuts';
import { isGalleryListInteractionEnabled } from './list-interaction';
import { GalleryHeader } from '../../library/main-content/header';
import { GalleryMainContent } from '../../library/main-content';
import { GalleryOverlays } from './overlays';
import { isGallerySelectableItem } from '../../library/items';
import { GallerySidebar } from '../../library/sidebar';
import { GalleryImportProgressCard } from '../../library/import-progress-card';
import type { GalleryAppLayoutProps } from './types';
import { MEDIA_IMPORT_ACCEPT } from '../../../features/media-hub/media-import-profile';
import { GalleryImportDropTarget } from './import-drop-target';
import { GalleryRecordingRecovery } from '../../recording-recovery';
import { EditorSettingsButton } from '../../video-review/standalone-settings';

function GalleryImportInput(props: GalleryAppLayoutProps) {
  return (
    <input
      ref={props.importInputRef as Ref<HTMLInputElement>}
      type="file"
      accept=".zip,application/zip"
      className="hidden"
      onChange={(event) => props.onImportFileChange(event.target.files?.[0] ?? null)}
    />
  );
}

function GalleryMediaImportInput(props: GalleryAppLayoutProps) {
  return (
    <input
      ref={props.mediaImportInputRef as Ref<HTMLInputElement>}
      type="file"
      accept={MEDIA_IMPORT_ACCEPT}
      multiple
      className="hidden"
      onChange={(event) => props.onMediaImportFileChange(Array.from(event.target.files ?? []))}
    />
  );
}

function GalleryWebSnapshotImportInput(props: GalleryAppLayoutProps) {
  return (
    <input
      ref={props.webSnapshotImportInputRef as Ref<HTMLInputElement> | undefined}
      type="file"
      accept=".sniptale-page-package.zip,application/zip"
      className="hidden"
      onChange={(event) => props.onWebSnapshotImportFileChange?.(event.target.files?.[0] ?? null)}
    />
  );
}

function GallerySidebarSection(props: GalleryAppLayoutProps) {
  const { state } = props;

  return (
    <GallerySidebar
      trashMode={Boolean(state.filters.trashMode)}
      busy={state.storage.isBusy}
      selectedCount={state.selection.selectedItems.length}
      onClearSelection={props.onClearSelection}
      trashSummary={state.derived.trashSummary}
      {...(props.onTrashModeChange ? { onTrashModeChange: props.onTrashModeChange } : {})}
      {...(props.onRestoreTrash ? { onRestoreTrash: props.onRestoreTrash } : {})}
      onDeleteTrash={(opening) => props.onDeleteMany(state.selection.selectedItems, opening)}
      onEmptyTrash={(opening) => props.onDeleteMany(state.derived.allItems, opening)}
      activeSavedView={state.filters.activeSavedView}
      activeTags={state.filters.activeTags}
      allTags={state.derived.allTags}
      counts={state.derived.counts}
      countsKnown={state.storage.hasLoadedLibrarySnapshot}
      countsLoading={state.storage.isLoading}
      facetFilters={state.filters.facetFilters}
      facets={state.derived.facets}
      filteredItemCount={state.derived.filteredItems.length}
      allFilteredSelected={
        Boolean(state.filters.trashMode) &&
        state.derived.filteredItems.every(
          (item) => !isGallerySelectableItem(item) || state.selection.selectedIds.has(item.id)
        )
      }
      folderFilter={state.filters.folderFilter}
      isSavedViewDirty={state.filters.isSavedViewDirty}
      savedViews={state.filters.savedViews}
      savedViewsLoadFailed={state.filters.savedViewsLoadFailed}
      savedViewsLoaded={state.filters.savedViewsLoaded}
      scope={state.filters.scope}
      onActiveTagsChange={props.onActiveTagsChange}
      onFacetFilterChange={props.onFacetFilterChange ?? (() => undefined)}
      {...(props.onCreateSavedView ? { onCreateSavedView: props.onCreateSavedView } : {})}
      {...(props.onDeleteSavedView ? { onDeleteSavedView: props.onDeleteSavedView } : {})}
      {...(props.onMoveSavedView ? { onMoveSavedView: props.onMoveSavedView } : {})}
      onFolderFilterChange={props.onFolderFilterChange}
      onResetFilters={props.onResetFilters}
      {...(props.onSavedViewSelect ? { onSavedViewSelect: props.onSavedViewSelect } : {})}
      onSelectAll={props.onSelectAllFiltered}
      onScopeChange={props.onScopeChange ?? (() => undefined)}
      {...(props.onUpdateSavedView ? { onUpdateSavedView: props.onUpdateSavedView } : {})}
    />
  );
}

const subscribeStaticGrid = () => () => {};

function GalleryMainSection(props: GalleryAppLayoutProps) {
  const { gridViewportRef, state } = props;
  const gridWindow = state.derived.gridWindow;
  const snapshot = useSyncExternalStore(
    gridWindow?.subscribe ?? subscribeStaticGrid,
    gridWindow?.getSnapshot ?? (() => null),
    () => null
  );

  return (
    <GalleryMainContent
      resultActions={{
        visible: props.state.derived.hasResultContext,
        count: props.state.derived.filteredItems.length,
        disabled: props.state.storage.isBusy,
        onSelectAll: props.onSelectAllFiltered,
      }}
      navigationContext={JSON.stringify([
        state.filters.trashMode,
        state.filters.folderFilter,
        state.filters.scope,
        state.filters.appliedSearch,
        state.filters.activeTags,
        state.filters.facetFilters,
        state.filters.activeSavedView?.id,
        state.filters.sortMode,
        props.viewMode,
      ])}
      keyboardEnabled={isGalleryListInteractionEnabled(state)}
      previewOpen={Boolean(state.preview.session.item)}
      trashMode={Boolean(state.filters.trashMode)}
      trashItemCount={state.derived.allItems.length}
      allTags={state.derived.allTags}
      banner={state.storage.banner}
      filteredItems={state.derived.filteredItems}
      folderFilter={state.filters.folderFilter}
      gridMetrics={snapshot ?? state.derived.gridMetrics}
      gridWidth={state.derived.gridWidth}
      gridViewportRef={gridViewportRef}
      isLoading={state.storage.isLoading}
      libraryEmpty={state.storage.hasLoadedLibrarySnapshot && state.derived.counts.all === 0}
      search={state.filters.appliedSearch}
      scope={state.filters.scope}
      selectedIds={state.selection.selectedIds}
      selectedItems={state.selection.selectedItems}
      selectedSize={state.selection.selectedSize}
      selectionTagDraft={state.selection.selectionTagDraft}
      sortMode={state.filters.sortMode}
      visibleItems={snapshot?.visibleItems ?? state.derived.visibleItems}
      viewMode={props.viewMode}
      onApplySelectionTag={props.onApplySelectionTag}
      onBannerDismiss={props.onBannerDismiss}
      onClearSelection={props.onClearSelection}
      onDeleteMany={props.onDeleteMany}
      onPreviewOpen={props.onPreviewOpen}
      {...(props.onProjectOpen ? { onProjectOpen: props.onProjectOpen } : {})}
      {...(props.onRecordingGroupOpen ? { onRecordingGroupOpen: props.onRecordingGroupOpen } : {})}
      onSearchChange={props.onSearchChange}
      onScopeChange={props.onScopeChange ?? (() => undefined)}
      onSelectionTagDraftChange={props.onSelectionTagDraftChange}
      onSelectionBackup={props.onSelectionBackup}
      onSelectionZip={props.onSelectionZip}
      onSortModeChange={props.onSortModeChange}
      onToggleSelection={props.onToggleSelection}
      onSelectRange={props.onSelectRange}
      onViewModeChange={props.onViewModeChange}
    />
  );
}

export function GalleryAppLayout(props: GalleryAppLayoutProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  useGalleryLibraryShortcuts({
    enabled: isGalleryListInteractionEnabled(props.state),
    gridRef: props.gridViewportRef,
    searchRef,
    selectedCount: props.state.selection.selectedItems.length,
    onSelectAll: props.onSelectAllFiltered,
    onClearSelection: props.onClearSelection,
  });
  if (!props.state.storage.hasLoadedLibrarySnapshot && props.state.storage.isLoading) {
    return <LibraryLoadingPanel />;
  }
  return (
    <GalleryImportDropTarget
      disabled={props.state.storage.isBusy}
      {...(props.onImportFilesDrop ? { onFilesDrop: props.onImportFilesDrop } : {})}
    >
      <GalleryImportInput {...props} />
      <GalleryMediaImportInput {...props} />
      <GalleryWebSnapshotImportInput {...props} />
      <GalleryOverlays {...props} />
      {props.state.storage.activeImport ? (
        <GalleryImportProgressCard
          state={props.state.storage.activeImport}
          onCancel={props.onActiveImportCancel}
          onDismiss={props.onActiveImportDismiss}
        />
      ) : null}
      <GalleryBrowser {...props} searchRef={searchRef} />
    </GalleryImportDropTarget>
  );
}

// The modal owns input while open. Resume the browser with the latest props on close.
const GalleryBrowser = memo(
  function GalleryBrowser(
    props: GalleryAppLayoutProps & { searchRef: RefObject<HTMLInputElement | null> }
  ) {
    const { searchRef } = props;
    return (
      <div
        inert={Boolean(props.state.preview.session.item)}
        className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-clip [&>*:not(:last-child)]:mr-3"
      >
        <GalleryHeader
          {...(props.onTrashModeChange ? { onTrashModeChange: props.onTrashModeChange } : {})}
          {...(import.meta.env.MODE === 'standalone'
            ? { titleAction: <EditorSettingsButton /> }
            : {})}
          searchNavigation={{
            inputRef: searchRef,
            onExit: () => props.gridViewportRef.current?.focus(),
          }}
          trashMode={Boolean(props.state.filters.trashMode)}
          activeStorageBarClass={props.state.derived.activeStorageBarClass}
          folderFilter={props.state.filters.folderFilter}
          isBusy={props.state.storage.isBusy}
          importTriggerRef={props.importTriggerRef}
          mediaImportTriggerRef={props.mediaImportTriggerRef}
          {...(props.webSnapshotImportTriggerRef
            ? { webSnapshotImportTriggerRef: props.webSnapshotImportTriggerRef }
            : {})}
          onDeleteAll={(opening) => props.onDeleteMany(props.state.derived.allItems, opening)}
          onExportBackup={props.onExportBackup}
          onSearchChange={props.onSearchChange}
          onSearchCommit={props.onSearchCommit}
          onImportBackupClick={props.onImportBackupClick}
          onImportMediaClick={props.onImportMediaClick}
          {...(props.onImportWebSnapshotClick
            ? { onImportWebSnapshotClick: props.onImportWebSnapshotClick }
            : {})}
          onSortModeChange={props.onSortModeChange}
          onViewModeChange={props.onViewModeChange}
          search={props.state.filters.search}
          sortMode={props.state.filters.sortMode}
          storageInfo={props.state.storage.storageInfo}
          viewMode={props.viewMode}
        />
        {!Reflect.has(globalThis, 'sniptaleConnectedGallery') && (
          <GalleryRecordingRecovery disabled={props.state.storage.isBusy} />
        )}
        <div className="flex min-h-0 min-w-0 flex-1 gap-2 overflow-hidden [&>:first-child]:mb-3">
          <GallerySidebarSection {...props} />
          <GalleryMainSection {...props} />
        </div>
      </div>
    );
  },
  (before, after) =>
    Boolean(before.state.preview.session.item && after.state.preview.session.item) &&
    before.state.derived.filteredItems === after.state.derived.filteredItems &&
    before.state.storage.isBusy === after.state.storage.isBusy &&
    before.state.storage.isLoading === after.state.storage.isLoading &&
    before.viewMode === after.viewMode
);
