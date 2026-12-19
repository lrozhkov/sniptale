import type {
  GallerySelectionRange,
  GalleryToggleSelectionOptions,
} from '../keyboard/selection-range';
import type { GalleryDeletionOpening } from '../deletion/types';
import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react';
import type { ScenarioProjectSummary } from '../../../features/scenario/contracts/types/project';
import type {
  FolderFilter,
  GalleryGridMetrics,
  GalleryScope,
  GalleryViewMode,
  SortMode,
} from '../types';
import type { GalleryItem } from '../items';

export interface GalleryMainContentProps {
  trashMode?: boolean;
  keyboardEnabled: boolean;
  navigationContext: string;
  previewOpen: boolean;
  trashItemCount?: number;
  allTags?: string[];
  banner: string | null;
  children?: ReactNode;
  filteredItems: GalleryItem[];
  filteredScenarioProjects?: ScenarioProjectSummary[];
  folderFilter: FolderFilter;
  gridMetrics: GalleryGridMetrics;
  gridWidth: number;
  gridViewportRef: RefObject<HTMLDivElement | null>;
  isLoading: boolean;
  libraryEmpty: boolean;
  search: string;
  scope: GalleryScope;
  selectedIds: Set<string>;
  selectedItems: GalleryItem[];
  selectedSize: number;
  selectionTagDraft: string;
  sortMode: SortMode;
  visibleItems: GalleryItem[];
  viewMode: GalleryViewMode;
  onApplySelectionTag: (tag?: string) => void;
  onBannerDismiss: () => void;
  onClearSelection: () => void;
  onDeleteMany: (items: GalleryItem[], opening?: GalleryDeletionOpening) => void;
  onPreviewOpen: (item: GalleryItem, options?: { inspectorCollapsed?: boolean }) => void;
  onProjectOpen?: import('../review-target').OpenGalleryProject;
  onRecordingGroupOpen?: import('../review-target').OpenGalleryProject;
  onScenarioPreviewOpen?: (projectId: string) => void;
  onSearchChange: Dispatch<SetStateAction<string>>;
  onScopeChange: Dispatch<SetStateAction<GalleryScope>>;
  onSelectionTagDraftChange: Dispatch<SetStateAction<string>>;
  onSelectionBackup: () => void;
  onSelectionZip: () => void;
  onSortModeChange: Dispatch<SetStateAction<SortMode>>;
  onToggleSelection: (assetId: string, options?: GalleryToggleSelectionOptions) => void;
  onSelectRange: (range: GallerySelectionRange) => ReadonlySet<string>;
  onViewModeChange: Dispatch<SetStateAction<GalleryViewMode>>;
}
