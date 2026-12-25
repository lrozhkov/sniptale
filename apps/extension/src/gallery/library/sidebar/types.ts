import type { GalleryDeletionOpening } from '../deletion/types';
import type { Dispatch, SetStateAction } from 'react';
import type {
  FolderFilter,
  GalleryFacetDefinition,
  GalleryFacetFilterId,
  GalleryFacetFilters,
  GalleryFolderCounts,
  GalleryScope,
  GalleryTrashSummary,
} from '../types';
import type { GallerySavedView } from '../../../composition/persistence/gallery-saved-views';
import type { LocalStoragePolicy } from '../../../contracts/settings';

export interface GalleryTrashRetentionProps {
  status: 'loading' | 'ready' | 'unavailable';
  policy: Pick<LocalStoragePolicy, 'trashCleanupEnabled' | 'trashRetentionDays'> | null;
  saving: boolean;
  feedback: 'error' | null;
  onChange(patch: { trashCleanupEnabled?: boolean; trashRetentionDays?: number }): void;
  onRetry(): void;
}

export interface GallerySavedViewActionHandlers {
  onCreateSavedView?: (name: string) => Promise<GallerySavedView>;
  onDeleteSavedView?: (view: GallerySavedView) => void;
  onMoveSavedView?: (id: string, direction: 'down' | 'up') => void;
  onResetFilters: () => void;
  onSavedViewSelect?: (id: string) => void;
  onUpdateSavedView?: () => Promise<void>;
}

export interface GallerySidebarProps extends GallerySavedViewActionHandlers {
  trashSummary?: GalleryTrashSummary;
  trashMode?: boolean;
  busy?: boolean;
  selectedCount?: number;
  onClearSelection: () => void;
  onTrashModeChange?: (value: boolean) => void;
  onRestoreTrash?: () => void;
  onDeleteTrash?: (opening: GalleryDeletionOpening) => void;
  onEmptyTrash?: (opening: GalleryDeletionOpening) => void;
  activeSavedView?: GallerySavedView | null;
  activeTags: string[];
  allTags: string[];
  counts: GalleryFolderCounts;
  countsKnown: boolean;
  countsLoading?: boolean;
  facetFilters: GalleryFacetFilters;
  facets: GalleryFacetDefinition[];
  filteredItemCount: number;
  allFilteredSelected?: boolean;
  folderFilter: FolderFilter;
  isSavedViewDirty?: boolean;
  savedViews?: GallerySavedView[];
  savedViewsLoadFailed?: boolean;
  savedViewsLoaded?: boolean;
  scope: GalleryScope;
  onActiveTagsChange: Dispatch<SetStateAction<string[]>>;
  onFolderFilterChange: Dispatch<SetStateAction<FolderFilter>>;
  onFacetFilterChange: (id: GalleryFacetFilterId, values: string[]) => void;
  onSelectAll: () => void;
  onScopeChange: Dispatch<SetStateAction<GalleryScope>>;
}
