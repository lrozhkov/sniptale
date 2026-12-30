import type { LibraryFilterItem } from '../../features/media-hub/library-filters';
import type { FolderItem } from '../../features/media-hub/folders/model';
import type { SyncRemoteCatalogCard } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import type { GallerySavedView } from '../persistence/gallery-saved-views';
import type { RecordingGroupMember } from '../../features/media-hub/recording-groups';
import { translate } from '../../platform/i18n';
import type { VideoWorkspaceSummary } from '../persistence/review-workspaces/summaries';

export type StartProject = Pick<
  VideoWorkspaceSummary,
  | 'aggregateId'
  | 'sourceMediaId'
  | 'name'
  | 'updatedAt'
  | 'source'
  | 'unavailableReason'
  | 'placements'
> & {
  thumbnailId: string;
  folderItem?: FolderItem;
  prepare?: (signal: AbortSignal) => Promise<string>;
};

export function reviewPlacementLabel(item: { clips?: number; sounds?: number }) {
  return [
    item.clips && translate('gallery.preview.reviewClips').replace('{count}', String(item.clips)),
    item.sounds &&
      translate('gallery.preview.reviewSounds').replace('{count}', String(item.sounds)),
  ]
    .filter(Boolean)
    .join(' · ');
}

export interface StartVideo {
  prepareNative?: boolean;
  folderItem?: FolderItem;
  remote?: SyncRemoteCatalogCard;
  filters?: LibraryFilterItem;
  id: string;
  filename: string;
  duration?: number | null;
  width: number | null;
  height: number | null;
  recordingGroup?: RecordingGroupMember;
  revision: string;
  incompleteGroup?: boolean;
}

export interface StartCatalog {
  projects: StartProject[];
  videos: StartVideo[];
  views?: GallerySavedView[];
}

export interface StartOperation {
  signal: AbortSignal;
  /** Call immediately before handing navigation to the host. */
  opening(): void;
}

export type OpenSavedVideo = (operation: StartOperation) => Promise<void>;

export interface ReviewStartSource {
  local?: boolean;
  list(): Promise<StartCatalog>;
  subscribe(refresh: () => void): () => void;
  thumbnail(id: string, signal: AbortSignal): Promise<Blob | undefined>;
  open(id: string): Promise<unknown>;
  create(video: StartVideo, operation: StartOperation): Promise<unknown>;
  importVideo(
    file: File,
    signal: AbortSignal,
    asCopy: boolean
  ): Promise<'duplicate' | OpenSavedVideo>;
}
