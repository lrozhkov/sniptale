import {
  resolveGallerySelectionRange,
  type GalleryToggleSelectionOptions,
} from '../library/keyboard/selection-range';
import type { LibraryPage } from '../library/actions/library-page';
import { canOpenReviewTab } from '../library/review-target';
import { useEffect, useRef, useState } from 'react';
import type { GalleryAppStateController, GalleryViewMode } from './types';
import { useGalleryFolders } from './useGalleryFolders';
import { canSelectGalleryCard } from '../library/folders/items';
import { isGalleryMediaItem, type GalleryItem } from '../library/items';
import { useGalleryFilterState } from './useGalleryFilterState';
import { useGalleryPreviewState } from '../library/preview/useGalleryPreviewState';
import { useGalleryViewportState } from './useGalleryViewportState';
import { useGalleryDerivedState } from './derived';
import { useGalleryStorageWorkflow } from './storage-workflow';
import { clearGalleryRecordingPreviewUrlParams } from '../platform/browser-driver';

type GalleryFiltersState = ReturnType<typeof useGalleryFilterState>;
type GalleryPreviewState = ReturnType<typeof useGalleryPreviewState>;
type GalleryStorageWorkflow = ReturnType<typeof useGalleryStorageWorkflow>;

function toggleSelectedGalleryItem(
  setSelectedIds: GalleryFiltersState['actions']['setSelectedIds'],
  filteredItems: GalleryItem[],
  selectionAnchorRef: { current: string | null },
  assetId: string,
  options: GalleryToggleSelectionOptions = {}
) {
  const selectable = new Set(filteredItems.filter(canSelectGalleryCard).map((item) => item.id));
  const selectableIds = options.orderedIds
    ? options.orderedIds.filter((id) => selectable.has(id))
    : [...selectable];

  if (options.shiftKey && selectionAnchorRef.current) {
    const rangeStart = selectableIds.indexOf(selectionAnchorRef.current);
    const rangeEnd = selectableIds.indexOf(assetId);

    if (rangeStart !== -1 && rangeEnd !== -1) {
      const [from, to] = rangeStart < rangeEnd ? [rangeStart, rangeEnd] : [rangeEnd, rangeStart];
      const rangeIds = selectableIds.slice(from, to + 1);

      setSelectedIds((previous) => new Set([...previous, ...rangeIds]));
      selectionAnchorRef.current = assetId;
      return;
    }
  }

  setSelectedIds((previous) => {
    const next = new Set(previous);
    if (next.has(assetId)) {
      next.delete(assetId);
    } else {
      next.add(assetId);
    }
    return next;
  });
  selectionAnchorRef.current = assetId;
}

function buildGalleryAppState(props: {
  derived: ReturnType<typeof useGalleryDerivedState>;
  filters: GalleryFiltersState;
  preview: GalleryPreviewState;
  storage: GalleryAppStateController['state']['storage'];
  viewport: ReturnType<typeof useGalleryViewportState>;
}) {
  return {
    derived: buildGalleryDerivedViewState(props.derived, props.viewport),
    filters: buildGalleryFilterViewState(props.filters),
    preview: buildGalleryPreviewViewState(props.preview),
    selection: buildGallerySelectionViewState(props.derived, props.filters),
    storage: props.storage,
  };
}

function buildGalleryFilterViewState(filters: GalleryFiltersState) {
  return {
    activeSavedView: filters.state.activeSavedView,
    activeTags: filters.state.activeTags,
    facetFilters: filters.state.facetFilters,
    folderFilter: filters.state.folderFilter,
    isSavedViewDirty: filters.state.isSavedViewDirty,
    savedViews: filters.state.savedViews,
    savedViewsLoadFailed: filters.state.savedViewsLoadFailed,
    savedViewsLoaded: filters.state.savedViewsLoaded,
    search: filters.state.search,
    appliedSearch: filters.state.appliedSearch,
    scope: filters.state.scope,
    trashMode: filters.state.trashMode,
    sortMode: filters.state.sortMode,
  };
}

function buildGalleryPreviewViewState(preview: GalleryPreviewState) {
  return {
    draft: {
      filename: preview.state.draft.filename,
      hasChanges: preview.state.draft.hasChanges,
      tagInput: preview.state.draft.tagInput,
      tags: preview.state.draft.tags,
    },
    session: preview.state.session,
  };
}

function buildGallerySelectionViewState(
  derived: ReturnType<typeof useGalleryDerivedState>,
  filters: GalleryFiltersState
) {
  return {
    selectedIds: filters.state.selectedIds,
    selectedItems: derived.selectedItems,
    selectedSize: derived.selectedSize,
    selectionTagDraft: filters.state.selectionTagDraft,
  };
}

function buildGalleryDerivedViewState(
  derived: ReturnType<typeof useGalleryDerivedState>,
  viewport: ReturnType<typeof useGalleryViewportState>
) {
  return {
    activeStorageBarClass: derived.activeStorageBarClass,
    allItems: derived.allItems,
    allTags: derived.allTags,
    counts: derived.counts,
    trashSummary: derived.trashSummary,
    hasResultContext: derived.hasResultContext,
    facets: derived.facets,
    filteredItems: derived.filteredItems,
    gridWindow: derived.gridWindow,
    gridMetrics: {
      columnCount: derived.gridMetrics.columnCount,
      rowTops: derived.gridMetrics.rowTops,
      startRow: derived.gridMetrics.startRow,
      totalRows: derived.gridMetrics.totalRows,
    },
    gridWidth: viewport.gridWidth,
    visibleItems: derived.gridMetrics.visibleItems,
  };
}

function buildGalleryAppActions(args: {
  derived: ReturnType<typeof useGalleryDerivedState>;
  filters: GalleryFiltersState;
  preview: GalleryPreviewState;
  selectionAnchorRef: { current: string | null };
  storage: GalleryStorageWorkflow['actions'];
}): GalleryAppStateController['actions'] {
  return {
    filters: {
      createSavedView: args.filters.actions.createSavedView,
      deleteSavedView: args.filters.actions.deleteSavedView,
      moveSavedView: args.filters.actions.moveSavedView,
      reloadSavedViews: args.filters.actions.reloadSavedViews,
      resetFilters: args.filters.actions.resetFilters,
      selectSavedView: args.filters.actions.selectSavedView,
      setActiveTags: args.filters.actions.setActiveTags,
      setFolderFilter: args.filters.actions.setFolderFilter,
      setFacetFilter: args.filters.actions.setFacetFilter,
      setSearch: args.filters.actions.setSearch,
      commitSearch: args.filters.actions.commitSearch,
      setScope: args.filters.actions.setScope,
      setTrashMode: args.filters.actions.setTrashMode,
      setSortMode: args.filters.actions.setSortMode,
      updateSavedView: args.filters.actions.updateSavedView,
    },
    preview: {
      acknowledgePresented: args.preview.actions.acknowledgePresented,
      setFilenameDraft: args.preview.actions.setFilenameDraft,
      setPreview: args.preview.actions.setPreview,
      setTagDraft: args.preview.actions.setTagDraft,
      setTagDrafts: args.preview.actions.setTagDrafts,
    },
    selection: {
      selectRange: (range) => {
        const next = resolveGallerySelectionRange(
          range,
          new Set(args.derived.filteredItems.filter(canSelectGalleryCard).map((item) => item.id))
        );
        if (!next) return args.filters.state.selectedIds;
        args.filters.actions.setSelectedIds(next);
        return next;
      },
      setSelectedIds: args.filters.actions.setSelectedIds,
      setSelectionTagDraft: args.filters.actions.setSelectionTagDraft,
      toggleSelection: (assetId, options) =>
        toggleSelectedGalleryItem(
          args.filters.actions.setSelectedIds,
          args.derived.filteredItems,
          args.selectionAnchorRef,
          assetId,
          options
        ),
    },
    storage: {
      refresh: args.storage.refresh,
    },
    surface: {
      beginBlockingOperation: args.storage.beginBlockingOperation,
      cancelActiveBackupExport: args.storage.cancelActiveBackupExport,
      releaseActiveBackupExport: args.storage.releaseActiveBackupExport,
      replaceActiveBackupExport: args.storage.replaceActiveBackupExport,
      setActiveImport: args.storage.setActiveImport,
      setBanner: args.storage.setBanner,
      setConfirmDialog: args.storage.setConfirmDialog,
      setDeletionRequest: args.storage.setDeletionRequest,
      setPendingExport: args.storage.setPendingExport,
      setPendingImport: args.storage.setPendingImport,
      setPendingMediaImport: args.storage.setPendingMediaImport,
      setPendingWebSnapshotImport: args.storage.setPendingWebSnapshotImport,
    },
  };
}

function getInitialRecordingPreviewId(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get('recordingId');
}

function getInitialMediaPreviewId(): string | null {
  return new URLSearchParams(window.location.search).get('mediaId');
}

function findRecordingPreviewItem(items: GalleryItem[], recordingId: string): GalleryItem | null {
  return (
    items.find(
      (item) =>
        isGalleryMediaItem(item) &&
        item.lifecycle?.trashedAt === undefined &&
        item.source.kind === 'recording' &&
        item.source.recordingId === recordingId
    ) ?? null
  );
}

function useInitialRecordingPreview({
  allItems,
  setPreview,
}: {
  allItems: GalleryItem[];
  setPreview: GalleryPreviewState['actions']['setPreview'];
}) {
  const initialRecordingIdRef = useRef(getInitialRecordingPreviewId());
  const initialMediaIdRef = useRef(getInitialMediaPreviewId());
  const appliedRef = useRef(false);
  const quickEditRef = useRef(new URLSearchParams(window.location.search).get('mode') === 'edit');

  useEffect(() => {
    const recordingId = initialRecordingIdRef.current;
    const mediaId = initialMediaIdRef.current;
    if (appliedRef.current || (!recordingId && !mediaId)) {
      return;
    }

    const item = mediaId
      ? (allItems.find(
          (entry) =>
            entry.lifecycle?.trashedAt === undefined &&
            (isGalleryMediaItem(entry) ||
              (quickEditRef.current && entry.type === 'quick-edit-project')) &&
            (entry.entityId ?? entry.id) === mediaId
        ) ?? null)
      : findRecordingPreviewItem(allItems, recordingId!);
    if (!item) {
      return;
    }

    appliedRef.current = true;
    if (!quickEditRef.current) clearGalleryRecordingPreviewUrlParams();
    setPreview({
      ...(quickEditRef.current ? { initialMode: 'edit' as const } : {}),
      inspectorCollapsed: false,
      item,
      url: null,
    });
  }, [allItems, setPreview]);
}

export function useGalleryAppState(viewMode: GalleryViewMode): GalleryAppStateController {
  const [libraryPage, setLibraryPage] = useState<LibraryPage | null>(null);
  const folders = useGalleryFolders();
  const filters = useGalleryFilterState(folders.active);
  const preview = useGalleryPreviewState();
  const storage = useGalleryStorageWorkflow({
    setPreview: preview.actions.setPreview,
    setSelectedIds: filters.actions.setSelectedIds,
  });
  const viewport = useGalleryViewportState(
    storage.state.hasLoadedLibrarySnapshot || !storage.state.isLoading
  );
  const derived = useGalleryDerivedState({
    filters,
    library: storage.library,
    folderScope: folders.scope,
    viewMode,
    viewport,
  });
  const selectionAnchorRef = useRef<string | null>(null);
  useInitialRecordingPreview({
    allItems: storage.library.items,
    setPreview: preview.actions.setPreview,
  });
  const state = buildGalleryAppState({
    derived,
    filters,
    preview,
    storage: { ...storage.state, libraryPage },
    viewport,
  });
  const actions = buildGalleryAppActions({
    derived,
    filters,
    preview,
    selectionAnchorRef,
    storage: storage.actions,
  });

  if (canOpenReviewTab()) actions.surface.setLibraryPage = setLibraryPage;
  return {
    actions,
    refs: {
      gridViewportRef: viewport.gridViewportRef,
      importInputRef: viewport.importInputRef,
      importTriggerRef: viewport.importTriggerRef,
      mediaImportInputRef: viewport.mediaImportInputRef,
      mediaImportTriggerRef: viewport.mediaImportTriggerRef,
      webSnapshotImportInputRef: viewport.webSnapshotImport.inputRef,
      webSnapshotImportTriggerRef: viewport.webSnapshotImport.triggerRef,
    },
    state: { ...state, folders },
  };
}
