import type { SyncRemoteCatalogCard } from '../../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import type { VideoWorkspaceSummary } from '../../../composition/persistence/review-workspaces/summaries';
import type { ImageWorkspaceProjectSummary } from '../../../composition/persistence/image-workspaces/read';
import type { RecordingMetadata } from '../../../features/media-hub/recording-metadata';
import type {
  ImageContentState,
  MediaAssetKind,
  MediaAssetSource,
  MediaLibraryItem,
} from '../../../composition/persistence/media-library/contracts';
import type { VideoProjectListItem } from '../../../features/media-hub/video-project-list-items';
import type { ScenarioExportFormat } from '@sniptale/runtime-contracts/scenario/types/base';
import type { ScenarioCatalogueSummary } from '../../../features/scenario/contracts/types/project';
import type { ScenarioExportEntry } from '@sniptale/runtime-contracts/scenario/types/session';
import type { LibraryLifecycle } from '../../../contracts/settings/library-lifecycle';
import type { RecordingGroupMember } from '../../../features/media-hub/recording-groups';

export type GalleryItemKind = MediaAssetKind | 'scenario' | 'scenario-export' | 'video-project';

interface GalleryItemBase {
  folderVersionConflict?: boolean;
  recordingGroup?: RecordingGroupMember;
  recordingGroupView?: RecordingGroupMember & {
    memberCount: number;
    projectId: string | null;
    projectName?: string | null;
  };
  createdAt: number;
  expiresAt?: number | null;
  filename: string;
  hasThumbnail: boolean;
  id: string;
  imageContentState?: ImageContentState;
  kind: GalleryItemKind;
  lifecycle?: LibraryLifecycle;
  originalFilename?: string;
  size: number;
  sourceFavicon: string | null;
  sourceTitle: string | null;
  sourceUrl: string | null;
  tags: string[];
  updatedAt: number;
  presentationRevision?: number | null;
  workspaceRevision?: number;
}

export interface GalleryMediaItem extends GalleryItemBase {
  recordingMetadata?: RecordingMetadata;
  savedIndependently?: MediaLibraryItem['savedIndependently'];
  originalSaveId?: MediaLibraryItem['originalSaveId'];
  duration: number | null;
  entityId?: string;
  height: number | null;
  kind: MediaAssetKind;
  mimeType: string;
  type?: 'media';
  width: number | null;
  source: MediaAssetSource;
}

export interface GalleryScenarioItem extends GalleryItemBase {
  duration: null;
  entityId: string;
  height: null;
  kind: 'scenario';
  mimeType: 'application/x-sniptale-scenario';
  project: ScenarioCatalogueSummary;
  type: 'scenario';
  width: null;
}

export interface GalleryScenarioExportItem extends GalleryItemBase {
  duration: null;
  entityId: string;
  exportEntry: ScenarioExportEntry;
  format: ScenarioExportFormat;
  height: null;
  kind: 'scenario-export';
  mimeType: 'application/x-sniptale-scenario-export';
  project: ScenarioCatalogueSummary;
  type: 'scenario-export';
  width: null;
}

export interface GalleryVideoProjectItem extends GalleryItemBase {
  duration: number;
  entityId: string;
  height: number;
  kind: 'video-project';
  mimeType: 'application/x-sniptale-video-project';
  project: VideoProjectListItem;
  thumbnailSourceMediaId: string | null;
  type: 'video-project';
  unavailableReason: VideoProjectListItem['unavailableReason'] | null;
  width: number;
}

export interface GalleryQuickEditProjectItem extends GalleryItemBase {
  duration: number;
  entityId: string;
  height: number;
  kind: 'video-project';
  mimeType: 'application/x-sniptale-video-project';
  project: VideoWorkspaceSummary;
  type: 'quick-edit-project';
  unavailableReason: VideoWorkspaceSummary['unavailableReason'];
  width: number;
}

export interface GalleryImageProjectItem extends GalleryItemBase {
  duration: null;
  entityId: string;
  height: number;
  kind: 'image';
  mimeType: 'application/x-sniptale-image-project';
  project: ImageWorkspaceProjectSummary;
  type: 'image-project';
  sourceAvailable: boolean;
  width: number;
}

export function isGalleryQuickEditProjectItem(
  item: GalleryItem
): item is GalleryQuickEditProjectItem {
  return item.type === 'quick-edit-project';
}

/** Catalog presentation only. No native entity or persistence source exists until preparation commits. */
export interface GalleryRemoteRootItem extends GalleryItemBase {
  type: 'remote-root';
  remote: SyncRemoteCatalogCard;
  entityId?: never;
  mimeType: string;
  duration: number | null;
  width: number | null;
  height: number | null;
}

export function isGalleryRemoteItem(item: GalleryItem): item is GalleryRemoteRootItem {
  return item.type === 'remote-root';
}

export type GalleryItem =
  | GalleryRemoteRootItem
  | GalleryMediaItem
  | GalleryScenarioItem
  | GalleryScenarioExportItem
  | GalleryImageProjectItem
  | GalleryVideoProjectItem
  | GalleryQuickEditProjectItem;

export function isGalleryMediaItem(item: GalleryItem): item is GalleryMediaItem {
  return item.type === 'media';
}

export function usesGalleryImagePresentation(item: GalleryMediaItem): boolean {
  return (
    (item.kind === 'image' || item.kind === 'screenshot') &&
    (item.source.kind === 'screenshot' ||
      (item.source.kind === 'stored-asset' &&
        (typeof item.presentationRevision === 'number' || item.imageContentState === 'original')))
  );
}

export function isGalleryScenarioItem(item: GalleryItem): item is GalleryScenarioItem {
  return item.type === 'scenario';
}

export function isGalleryScenarioExportItem(item: GalleryItem): item is GalleryScenarioExportItem {
  return item.type === 'scenario-export';
}

export function isGalleryVideoProjectItem(item: GalleryItem): item is GalleryVideoProjectItem {
  return item.type === 'video-project';
}

export function isGalleryVideoProjectAvailable(item: GalleryItem): boolean {
  return !isGalleryVideoProjectItem(item) || item.unavailableReason === null;
}

export function isGallerySelectableItem(item: GalleryItem): boolean {
  return (
    item.type === 'media' ||
    item.type === 'scenario' ||
    item.type === 'scenario-export' ||
    item.type === 'image-project' ||
    item.type === 'video-project' ||
    item.type === 'quick-edit-project'
  );
}

export function createGalleryMediaItem(item: MediaLibraryItem): GalleryMediaItem {
  return {
    ...item,
    lifecycle: item.lifecycle ?? {
      savedAt: item.updatedAt,
      storageClass: 'library',
      updatedAt: item.updatedAt,
    },
    entityId: item.id,
    expiresAt: null,
    type: 'media',
  };
}

/** Trash preparation materializes the same version for an explicit local restore. */
export function canPrepareRemoteTrash(item: GalleryRemoteRootItem): boolean {
  return (
    item.lifecycle?.trashedAt !== undefined &&
    !item.remote.conflict &&
    !item.remote.deleted &&
    !item.remote.unavailable
  );
}

/** Project availability is shared by gallery cards, details and editor actions. */
export function canOpenGalleryProject(item: GalleryItem): boolean {
  if (isGalleryRemoteItem(item))
    return (
      item.lifecycle?.trashedAt === undefined &&
      !item.remote.scenarioExport &&
      item.remote.selection.rootKind !== 'video-project' &&
      !item.remote.conflict &&
      !item.remote.unavailable &&
      !item.remote.deleted
    );
  if (item.lifecycle?.trashedAt !== undefined) return false;
  if (item.type === 'image-project') return item.sourceAvailable;
  if (item.type === 'scenario') return item.project.availability === 'available';
  return item.type === 'quick-edit-project' && item.unavailableReason === null;
}
