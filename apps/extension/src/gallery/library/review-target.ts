import {
  listVideoProjectsForEditing,
  type VideoWorkspaceSummary,
} from '../../composition/persistence/review-workspaces/summaries';
import {
  canOpenGalleryProject,
  isGalleryMediaItem,
  type GalleryItem,
  type GalleryMediaItem,
} from './items/types';

export type ReviewDestination = 'choose' | 'new' | { projectId: string };
export type OpenGalleryProject = (item: GalleryItem, destination?: ReviewDestination) => void;

export interface ReviewRequest {
  id: string;
  target: ReviewDestination;
}

export interface ReviewChoice {
  id: string;
  name: string;
  updatedAt: number;
  clips?: number;
  sounds?: number;
}

export function reviewChoice(project: VideoWorkspaceSummary, mediaId: string): ReviewChoice {
  const placement = project.placements?.find((item) => item.mediaId === mediaId);
  return {
    id: project.aggregateId,
    name: project.name,
    updatedAt: project.updatedAt,
    ...(placement && { clips: placement.clips, sounds: placement.sounds }),
  };
}

export function canEditVideo(
  item: GalleryItem
): item is GalleryMediaItem & { mimeType: `video/${string}` } {
  return (
    isGalleryMediaItem(item) &&
    item.lifecycle?.trashedAt === undefined &&
    item.savedIndependently !== false &&
    item.mimeType.startsWith('video/') &&
    (!item.recordingGroup || item.recordingGroup.role === 'display') &&
    (!item.recordingGroupView || item.recordingGroupView.role === 'display')
  );
}

export function canOpenReview(item: GalleryItem) {
  return item.type === 'quick-edit-project' && canOpenGalleryProject(item);
}

export function canOpenReviewTab() {
  return (
    import.meta.env.MODE !== 'standalone' && !Reflect.get(globalThis, 'sniptaleConnectedGallery')
  );
}

export async function videoProjects(mediaId: string): Promise<ReviewChoice[]> {
  const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as
    | { read(query: { kind: 'projects'; id: string }): Promise<ReviewChoice[]> }
    | undefined;
  if (connection) return connection.read({ kind: 'projects', id: mediaId });
  return (await listVideoProjectsForEditing(mediaId)).map((project) =>
    reviewChoice(project, mediaId)
  );
}

export function canOpenRemoteVideo(item: GalleryItem) {
  return remoteVideo(item) && canOpenGalleryProject(item);
}

export function remoteVideo(item: GalleryItem) {
  return (
    item.type === 'remote-root' &&
    (item.remote.selection.rootKind === 'video-review' ||
      (item.remote.selection.rootKind === 'media' &&
        !item.remote.auxiliaryRecording &&
        item.mimeType.startsWith('video/')))
  );
}
