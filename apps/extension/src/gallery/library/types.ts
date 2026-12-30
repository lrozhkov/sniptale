import type { Dispatch, SetStateAction } from 'react';
import type {
  FolderCommand,
  FolderConflict,
  FolderIndex,
  FolderNode,
  FolderSnapshot,
  FolderTree,
} from '../../features/media-hub/folders/model';
import type {
  MediaHubBackupExportOptions,
  MediaHubLocalBackupSummary,
} from '../../workflows/media-hub-backup/index';
import type { RetainedLibraryPlan } from '../../workflows/sync-transfer/retained-library';
import type { GalleryFolderScope } from './folders/items';
import type { ReviewRequest } from './review-target';
import type {
  LibraryFacetId,
  LibraryFacetFilters,
  LibraryFilterScope,
} from '../../features/media-hub/library-filters';
import type { GalleryItem } from './items';
import type { GallerySavedViewFolder } from '../../composition/persistence/gallery-saved-views';

export type GalleryFolderDialog =
  | { kind: 'create'; tree: FolderTree; parentId: string | null }
  | { kind: 'rename' | 'move-folder' | 'delete'; folder: FolderNode }
  | { kind: 'place'; items: GalleryItem[] }
  | { kind: 'import'; ids: string[]; folderId: string }
  | { kind: 'resolve'; conflict: FolderConflict }
  | { kind: 'download'; items: GalleryItem[]; folder?: FolderNode };

export type GalleryFolders = {
  active: boolean;
  readFailed: boolean;
  snapshot: FolderSnapshot | null;
  index: FolderIndex;
  tree: FolderTree;
  folderId: string | null;
  ancestors: FolderNode[];
  scope: GalleryFolderScope | undefined;
  everywhere: boolean;
  expanded: Set<string>;
  toggle: (key: string) => void;
  setMode: (value: boolean) => void;
  setEverywhere: Dispatch<SetStateAction<boolean>>;
  open: (branch: FolderTree, id: string | null) => void;
  dialog: GalleryFolderDialog | null;
  setDialog: Dispatch<SetStateAction<GalleryFolderDialog | null>>;
  refresh: () => Promise<FolderSnapshot | undefined>;
  apply: (command: FolderCommand, items?: GalleryItem[]) => Promise<FolderSnapshot>;
  offerImport: (ids: string[]) => void;
};

export interface PendingExportState {
  omittedRootCount?: number;
  options: MediaHubBackupExportOptions;
  summary: MediaHubLocalBackupSummary | null;
  preparation?: RetainedLibraryPlan;
  selectedVersions?: {
    selection: RetainedLibraryPlan['missing'][number];
    draft: boolean;
    web: boolean;
  }[];
}

export type FolderFilter = GallerySavedViewFolder;

export type GalleryFolderCounts = Record<
  Exclude<FolderFilter, 'web-snapshot' | 'video-project' | 'image-project'>,
  number
> & {
  'web-snapshot'?: number;
  'video-project'?: number;
  'image-project'?: number;
};

export type SortMode =
  | 'newest'
  | 'oldest'
  | 'name-asc'
  | 'name-desc'
  | 'size-desc'
  | 'recently-modified';
export type GalleryScope = LibraryFilterScope;
export type GalleryViewMode = 'list' | 'compact-grid' | 'large-grid';

export type GalleryRefresh = (
  mediaIds?: readonly string[],
  scope?: 'lifecycle' | { promotedVideoProjectId: string }
) => Promise<void>;

export type GalleryTrashSize =
  | { status: 'loading' }
  | { status: 'ready'; bytes: number }
  | { status: 'unavailable' };

export interface GalleryTrashSummary {
  count: number;
  size: GalleryTrashSize;
}

export type GalleryFacetFilterId = LibraryFacetId;

export type GalleryFacetId = 'status' | 'tags' | GalleryFacetFilterId;

export type GalleryFacetFilters = LibraryFacetFilters;

interface GalleryFacetOption {
  count: number;
  label: string;
  value: string;
}

export interface GalleryFacetDefinition {
  id: GalleryFacetId;
  options: GalleryFacetOption[];
  searchable: boolean;
}

export interface GalleryGridMetrics {
  columnCount: number;
  rowTops: number[];
  rowBottoms?: number[];
  startRow: number;
  totalRows: number;
}

export interface GalleryPreviewSessionState {
  imageProjectPickerRequest?: string | undefined;
  requestRevision?: number | undefined;
  initialMode?: 'edit';
  reviewRequest?: ReviewRequest | undefined;
  inspectorCollapsed: boolean;
  item: GalleryItem | null;
  url: string | null;
  loadStatus?: 'loading' | 'ready' | 'missing' | 'error' | undefined;
}

/** Confirms that the requested frame or its terminal feedback replaced the previous frame. */
export interface GalleryPreviewPresentation {
  requestRevision: number;
  url: string | null;
  outcome: 'presented' | 'terminal';
}
