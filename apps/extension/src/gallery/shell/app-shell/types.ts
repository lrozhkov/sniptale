import type {
  GallerySelectionRange,
  GalleryToggleSelectionOptions,
} from '../../library/keyboard/selection-range';
import type { GalleryDeletionOpening } from '../../library/deletion/types';
import type { GalleryPreviewPresentation } from '../../library/types';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { MediaHubImportConflictStrategy } from '../../../workflows/media-hub-backup/index';
import type {
  MediaHubBackupExportOptions,
  MediaHubLocalBackupSummary,
} from '../../../workflows/media-hub-backup/index';
import type { ScenarioProjectSummary } from '../../../features/scenario/contracts/types/project';
import type {
  FolderFilter,
  GalleryFacetFilterId,
  GalleryAppState,
  GalleryScope,
  GalleryViewMode,
  SortMode,
} from '../../state/types';
import type { GalleryItem } from '../../library/items';
import type { MediaFileImportConflictStrategy } from '../../library/import-types';
import type { GallerySavedViewActionHandlers } from '../../library/sidebar/types';

export interface GalleryAppLayoutProps extends GallerySavedViewActionHandlers {
  onCancelDownload?: () => void;
  onFolderRefresh?: () => Promise<void>;
  onFolderPlaced?: (ids: Set<string>) => void;
  onFolderBackup?: (folder: import('../../library/actions/backup').SelectedFolderBackup) => void;
  onTrashModeChange?: (value: boolean) => void;
  onRestoreTrash?: () => void;
  onPreviewRestoreTrash?: (item: GalleryItem) => Promise<boolean>;
  gridViewportRef: RefObject<HTMLDivElement | null>;
  importInputRef: RefObject<HTMLInputElement | null>;
  importTriggerRef: RefObject<HTMLButtonElement | null>;
  mediaImportInputRef: RefObject<HTMLInputElement | null>;
  mediaImportTriggerRef: RefObject<HTMLButtonElement | null>;
  webSnapshotImportInputRef?: RefObject<HTMLInputElement | null>;
  webSnapshotImportTriggerRef?: RefObject<HTMLButtonElement | null>;
  filteredScenarioProjects?: ScenarioProjectSummary[];
  scenarioPreviewProject?: ScenarioProjectSummary | null;
  scenarioProjects?: ScenarioProjectSummary[];
  state: GalleryAppState;
  viewMode: GalleryViewMode;
  onImportFileChange: (file: File | null) => void;
  onMediaImportFileChange: (files: File[]) => void;
  onImportFilesDrop?: (files: File[]) => void;
  onWebSnapshotImportFileChange?: (file: File | null) => void;
  onActiveImportCancel: () => void;
  onActiveImportDismiss: () => void;
  onConfirmDialogClose: () => void;
  onDeletionRequestClose: () => void;
  onPendingImportClose: () => void;
  onPendingMediaImportClose: () => void;
  onPendingWebSnapshotImportClose?: () => void;
  onWebSnapshotImportConfirm?: () => Promise<void>;
  onMediaImportConfirm: (strategy: MediaFileImportConflictStrategy) => Promise<void>;
  onPendingExportClose: () => void;
  onBackupExportConfirm: (options: MediaHubBackupExportOptions) => void;
  onBackupExportInspect: (
    options: MediaHubBackupExportOptions
  ) => Promise<MediaHubLocalBackupSummary>;
  onImport: (strategy: MediaHubImportConflictStrategy) => void;
  onPreviewPresented?: ((presentation: GalleryPreviewPresentation) => void) | undefined;
  onPreviewRetry?: (itemId: string, requestRevision: number | undefined) => void;
  onPreviewClose: () => void;
  onPreviewInspectorToggle: () => void;
  onFilenameChange: Dispatch<SetStateAction<string>>;
  onTagDraftChange: Dispatch<SetStateAction<string>>;
  onRemoveTag: (tag: string) => void;
  onAddTag: (tag?: string) => void;
  onPreviewResetChanges?: () => void;
  onSaveMetadata?: () => void;
  onPreviewBackup: (item: GalleryItem) => Promise<void>;
  onPreviewDownload: () => Promise<boolean>;
  onPreviewDownloadOriginal: () => Promise<boolean>;
  onPreviewCopy: () => Promise<boolean>;
  onPreviewEdit: (item: GalleryItem) => void;
  onImageProjectPickerRequested?: (request: string) => void;
  onPreviewOpenSnapshotScreenshot: () => void;
  onPreviewDelete: (item: GalleryItem, opening?: GalleryDeletionOpening) => void;
  onPreviewPromote?: (item: GalleryItem) => Promise<void>;
  onPreviewRemoveFromOriginals?: (item: GalleryItem) => Promise<void>;
  onPreviewRestoreOriginal: () => void;
  onPreviewSaveCopy: () => Promise<boolean>;
  onScenarioPreviewClose?: () => void;
  onFolderFilterChange: Dispatch<SetStateAction<FolderFilter>>;
  onScopeChange?: Dispatch<SetStateAction<GalleryScope>>;
  onActiveTagsChange: Dispatch<SetStateAction<string[]>>;
  onFacetFilterChange?: (id: GalleryFacetFilterId, values: string[]) => void;
  onSelectAllFiltered: () => void;
  onExportBackup: () => void;
  onImportBackupClick: () => void;
  onImportMediaClick: () => void;
  onImportWebSnapshotClick?: () => void;
  onSearchChange: Dispatch<SetStateAction<string>>;
  onSearchCommit: (value: string) => void;
  onSortModeChange: Dispatch<SetStateAction<SortMode>>;
  onViewModeChange: Dispatch<SetStateAction<GalleryViewMode>>;
  onBannerDismiss: () => void;
  onSelectionTagDraftChange: Dispatch<SetStateAction<string>>;
  onApplySelectionTag: (tag?: string) => void;
  onSelectionBackup: () => void;
  onSelectionZip: (
    options?: import('../../library/folders/paths').GalleryZipOptions
  ) => void | Promise<void>;
  onDeleteMany: (items: GalleryItem[], opening?: GalleryDeletionOpening) => void;
  onClearSelection: () => void;
  onToggleSelection: (assetId: string, options?: GalleryToggleSelectionOptions) => void;
  onSelectRange: (range: GallerySelectionRange) => ReadonlySet<string>;
  onPreviewOpen: (item: GalleryItem, options?: { inspectorCollapsed?: boolean }) => void;
  onProjectOpen?: import('../../library/review-target').OpenGalleryProject;
  onRecordingGroupOpen?: import('../../library/review-target').OpenGalleryProject;
  onPreviewNavigate: (item: GalleryItem) => void;
  onScenarioPreviewOpen?: (projectId: string) => void;
}
