import {
  canSelectGalleryCard,
  scopeGalleryItems,
  type GalleryFolderScope,
} from '../library/folders/items';
import { useMemo } from 'react';
import {
  getActiveStorageBarClass,
  getAllGalleryTags,
  getFilteredGalleryItems,
  getGalleryFacets,
  getGalleryCounts,
  createGalleryGridMetrics,
} from './selectors';
import type { GalleryAppState } from './types';
import type { GalleryViewMode } from './types';
import type { GalleryItem } from '../library/items';
import { isGalleryMediaItem, isGallerySelectableItem } from '../library/items';
import type { useGalleryFilterState } from './useGalleryFilterState';
import type { useGalleryLibraryState } from './useGalleryLibraryState';
import type { useGalleryViewportState } from './useGalleryViewportState';

type GalleryFiltersState = ReturnType<typeof useGalleryFilterState>;
type GalleryLibraryState = ReturnType<typeof useGalleryLibraryState>;
type GalleryViewportState = ReturnType<typeof useGalleryViewportState>;

function hasGalleryResultContext(state: GalleryFiltersState['state']): boolean {
  return (
    !state.trashMode &&
    (state.folderFilter !== 'all' ||
      state.scope !== 'all' ||
      Boolean(state.activeSavedView) ||
      state.appliedSearch.trim().length > 0 ||
      state.activeTags.length > 0 ||
      Object.values(state.facetFilters).some((values) => values.length > 0))
  );
}

const TRASH_ACTIVE_TAGS: string[] = [];
const TRASH_FACET_FILTERS: GalleryFiltersState['state']['facetFilters'] = {
  created: [],
  duration: [],
  format: [],
  resolution: [],
  size: [],
  source: [],
  updated: [],
};

function getGalleryStoragePressureClass(storageInfo: GalleryLibraryState['storageInfo']) {
  return getActiveStorageBarClass(
    storageInfo?.pressure === 'healthy' ? 'normal' : storageInfo?.pressure
  );
}

function getSelectedGalleryItems(
  items: GalleryLibraryState['items'],
  selectedIds: GalleryFiltersState['state']['selectedIds']
) {
  return items.filter((item) => canSelectGalleryCard(item) && selectedIds.has(item.id));
}

function getSelectedGallerySize(items: GalleryLibraryState['items']) {
  return items.reduce((total, item) => total + item.size, 0);
}

function getGalleryTrashRootCount(items: GalleryLibraryState['items']): number {
  const roots = new Set<string>();
  for (const item of items) {
    if (item.lifecycle?.trashedAt === undefined) continue;
    if (item.type === 'remote-root') {
      roots.add(JSON.stringify([item.remote.selection.rootKind, item.remote.selection.rootId]));
    } else if (isGallerySelectableItem(item)) {
      roots.add(`${item.kind}:${item.entityId ?? item.id}`);
    }
  }
  return roots.size;
}

function getDerivedFilteredGalleryItems(args: {
  activeTags: GalleryFiltersState['state']['activeTags'];
  facetFilters: GalleryFiltersState['state']['facetFilters'];
  folderFilter: GalleryFiltersState['state']['folderFilter'];
  items: GalleryLibraryState['items'];
  search: GalleryFiltersState['state']['appliedSearch'];
  scope: GalleryFiltersState['state']['scope'];
  sortMode: GalleryFiltersState['state']['sortMode'];
}) {
  return getFilteredGalleryItems({
    items: args.items,
    activeTags: args.activeTags,
    facetFilters: args.facetFilters,
    folderFilter: args.folderFilter,
    search: args.search,
    scope: args.scope,
    sortMode: args.sortMode,
  });
}

function useGalleryFilterDerivedState(props: {
  filters: GalleryFiltersState;
  library: GalleryLibraryState;
}) {
  const { filters, library } = props;

  const counts = useMemo(() => getGalleryCounts(library.items), [library.items]);
  const scopedItems = useMemo(
    () =>
      library.items.filter(
        (item) =>
          filters.state.scope === 'all' ||
          (item.lifecycle?.storageClass ?? 'library') === filters.state.scope
      ),
    [filters.state.scope, library.items]
  );
  const allTags = useMemo(() => getAllGalleryTags(scopedItems), [scopedItems]);
  const facets = useMemo(
    () =>
      getGalleryFacets(library.items, {
        activeTags: filters.state.activeTags,
        facetFilters: filters.state.facetFilters,
        folderFilter: filters.state.folderFilter,
        scope: filters.state.scope,
      }),
    [
      filters.state.activeTags,
      filters.state.facetFilters,
      filters.state.folderFilter,
      filters.state.scope,
      library.items,
    ]
  );
  const filteredItems = useMemo(
    () =>
      getDerivedFilteredGalleryItems({
        activeTags: filters.state.activeTags,
        facetFilters: filters.state.facetFilters,
        folderFilter: filters.state.folderFilter,
        items: library.items,
        search: filters.state.appliedSearch,
        scope: filters.state.scope,
        sortMode: filters.state.sortMode,
      }),
    [
      filters.state.activeTags,
      filters.state.facetFilters,
      filters.state.folderFilter,
      filters.state.appliedSearch,
      filters.state.scope,
      filters.state.sortMode,
      library.items,
    ]
  );

  return {
    allTags,
    counts,
    filteredItems,
    facets,
  };
}

function useGallerySelectionDerivedState(props: {
  items: GalleryLibraryState['items'];
  selectedIds: GalleryFiltersState['state']['selectedIds'];
}) {
  const selectedItems = useMemo(
    () => getSelectedGalleryItems(props.items, props.selectedIds),
    [props.items, props.selectedIds]
  );

  return {
    selectedItems,
    selectedSize: getSelectedGallerySize(selectedItems),
  };
}

export function useGalleryDerivedState(props: {
  filters: GalleryFiltersState;
  library: GalleryLibraryState;
  folderScope?: GalleryFolderScope | undefined;
  viewMode: GalleryViewMode;
  viewport: GalleryViewportState;
}) {
  const { filters, viewport, viewMode } = props;
  const modeItems = useMemo(
    () =>
      props.library.items.filter((item) => {
        const trashed = item.lifecycle?.trashedAt !== undefined;
        if (filters.state.trashMode) return trashed;
        return !trashed && !(isGalleryMediaItem(item) && item.savedIndependently === false);
      }),
    [props.library.items, filters.state.trashMode]
  );
  const scope = filters.state.trashMode ? undefined : props.folderScope;
  const searching = Boolean(filters.state.appliedSearch.trim());
  const scopedItems = useMemo(
    () => (scope ? scopeGalleryItems(modeItems, scope, searching) : modeItems),
    [modeItems, scope, searching]
  );
  const library = { ...props.library, items: scopedItems };
  const trashSummary = useMemo(
    () => ({
      count: getGalleryTrashRootCount(props.library.items),
      size: props.library.trashUsage,
    }),
    [props.library.items, props.library.trashUsage]
  );
  const modeFilters = filters.state.trashMode
    ? {
        ...filters,
        state: {
          ...filters.state,
          activeTags: TRASH_ACTIVE_TAGS,
          facetFilters: TRASH_FACET_FILTERS,
          folderFilter: 'all' as const,
          scope: 'all' as const,
        },
      }
    : filters;
  const filterState = useGalleryFilterDerivedState({ filters: modeFilters, library });
  const selectionState = useGallerySelectionDerivedState({
    items: modeItems,
    selectedIds: filters.state.selectedIds,
  });
  const selectGridMetrics = useMemo(
    () =>
      createGalleryGridMetrics({
        filteredItems: filterState.filteredItems,
        gridWidth: viewport.gridWidth,
        viewMode,
      }),
    [filterState.filteredItems, viewMode, viewport.gridWidth]
  );
  // The selector preserves snapshot identity until the overscanned rows change.
  const gridWindow = {
    subscribe: viewport.subscribeScroll,
    getSnapshot: () =>
      selectGridMetrics({
        scrollTop: viewport.scrollTop,
        viewportHeight: viewport.viewportHeight,
      }),
  };

  return {
    activeStorageBarClass: getGalleryStoragePressureClass(library.storageInfo),
    hasResultContext: Boolean(scope) || hasGalleryResultContext(filters.state),
    allItems: modeItems,
    allTags: filterState.allTags,
    counts: filterState.counts,
    facets: filterState.facets,
    filteredItems: filterState.filteredItems,
    gridWindow,
    gridMetrics: gridWindow.getSnapshot(),
    selectedItems: selectionState.selectedItems,
    selectedSize: selectionState.selectedSize,
    trashSummary,
  } satisfies Pick<
    GalleryAppState['derived'],
    | 'activeStorageBarClass'
    | 'allItems'
    | 'allTags'
    | 'counts'
    | 'facets'
    | 'filteredItems'
    | 'gridWindow'
    | 'gridMetrics'
    | 'hasResultContext'
    | 'trashSummary'
  > &
    Pick<GalleryAppState['selection'], 'selectedItems' | 'selectedSize'> & {
      gridMetrics: GalleryAppState['derived']['gridMetrics'] & { visibleItems: GalleryItem[] };
    };
}
