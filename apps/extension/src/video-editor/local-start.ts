import { listGallerySavedViews } from '../composition/persistence/gallery-saved-views';
import {
  pickerMediaRows,
  pickerProjects,
  pickerSyncActive,
  preparePickerMedia,
  readPickerRemote,
} from '../composition/library-preview/catalog';
import {
  getMediaAssetBlob,
  getMediaLibraryEntry,
  getMediaThumbnail,
  readMediaLibraryCatalog,
} from '../composition/persistence/media-library/index.library';
import {
  listVideoProjectsForEditing,
  listVideoWorkspaceSummaries,
} from '../composition/persistence/review-workspaces/summaries';
import { requireStartVideo, startVideos } from '../composition/video-review/start-catalog';
import type {
  ReviewStartSource,
  StartOperation,
  StartVideo,
} from '../composition/video-review/start-source';
import { subscribeToMediaHubEvents } from '../features/media-hub/events';
import { blobsHaveSameContent, matchesMediaFile } from '../features/media-hub/media-file-conflicts';
import { createRecordingMediaId } from '../features/media-hub/media-id';
import { requireMediaImportMimeType } from '../features/media-hub/media-import-profile';
import type { VideoEditorTarget } from '../platform/navigation/extension-pages/video-editor';
import { importLocalMediaFile } from '../workflows/media-hub/import-file';

export interface LocalReview {
  aggregateId: string;
  sourceMediaId?: string;
}

async function library() {
  const { mediaItems } = await readMediaLibraryCatalog({ includeProjectRetained: true });
  return mediaItems;
}

async function original(
  id: string,
  signal: AbortSignal,
  selection?: StartVideo,
  directMedia = false
) {
  signal.throwIfAborted();
  const entry = await getMediaLibraryEntry(id);
  signal.throwIfAborted();
  if (!entry) throw Error('project-unavailable');
  // A new project can inherit a retained original that is hidden from the picker.
  const { savedIndependently, ...source } = entry;
  if (savedIndependently === false) {
    if (!directMedia || !(await listVideoProjectsForEditing(id)).length)
      throw Error('project-unavailable');
    signal.throwIfAborted();
  }
  const video = requireStartVideo(startVideos([source]), id, selection);
  const kind = entry.source.kind === 'project-export' ? 'export' : entry.source.kind;
  if (kind !== 'export' && kind !== 'recording' && kind !== 'project-asset')
    throw Error('project-unavailable');
  return {
    video,
    target: { aggregateId: kind + ':quick-project:' + crypto.randomUUID(), sourceMediaId: id },
  };
}

/** A group link chooses among all displays. An explicit recording link keeps its own target. */
export async function resolveLocalTarget(
  target: VideoEditorTarget,
  signal: AbortSignal
): Promise<LocalReview | { groupId: string }> {
  signal.throwIfAborted();
  if (target.kind === 'workspace') return { aggregateId: target.id };
  if (target.kind === 'group') {
    const videos = startVideos(await library()).filter(
      (video) => video.recordingGroup?.groupId === target.id
    );
    signal.throwIfAborted();
    const [only] = videos;
    if (!only) throw Error('project-unavailable');
    if (videos.length > 1 || only.incompleteGroup) return { groupId: target.id };
    return (await original(only.id, signal, only)).target;
  }
  const id = target.kind === 'recording' ? createRecordingMediaId(target.id) : target.id;
  return (await original(id, signal, undefined, target.kind === 'media')).target;
}

async function hasDuplicate(file: File, signal: AbortSignal) {
  const matches = matchesMediaFile(file);
  for (const candidate of await library()) {
    if (!matches(candidate)) continue;
    signal.throwIfAborted();
    const blob = await getMediaAssetBlob(candidate.id);
    signal.throwIfAborted();
    if (blob && (await blobsHaveSameContent(file, blob))) return true;
  }
  return false;
}

/** The local page owns navigation. The existing library and Review writers own all publication. */
export function localStart(open: (target: LocalReview) => void): ReviewStartSource {
  return {
    local: true,
    async list() {
      const [workspaces, items, views, cards, active] = await Promise.all([
        listVideoWorkspaceSummaries(),
        library(),
        listGallerySavedViews().catch(() => []),
        readPickerRemote(),
        pickerSyncActive(),
      ]);
      const projects = workspaces
        .filter((workspace) => workspace.lifecycle.trashedAt === undefined)
        .map((workspace) => ({ ...workspace, thumbnailId: workspace.aggregateId }));
      const remote = pickerProjects(
        cards,
        'video-review',
        workspaces.map((item) => item.aggregateId)
      );
      const hidden = items.filter(
        (item) => item.savedIndependently === false || item.lifecycle?.trashedAt !== undefined
      );
      return {
        projects: [
          ...projects,
          ...remote.map((item) => ({
            aggregateId: item.id,
            thumbnailId: item.id,
            folderItem: item.folderItem,
            prepare: item.prepare,
            name: item.title,
            updatedAt: item.updatedAt,
            source: null,
            unavailableReason: item.unavailable ? ('missing-source' as const) : null,
          })),
        ],
        videos: startVideos([...pickerMediaRows(items, cards, active), ...hidden]),
        views,
      };
    },
    subscribe(refresh) {
      return subscribeToMediaHubEvents((event) => {
        if (event.type === 'library-changed') refresh();
      });
    },
    async thumbnail(id, signal) {
      signal.throwIfAborted();
      const cached = await getMediaThumbnail(id);
      signal.throwIfAborted();
      return cached?.blob;
    },
    async open(aggregateId) {
      open({ aggregateId });
    },
    async create(video, operation) {
      const id = await preparePickerMedia(video, operation.signal);
      const { target } = await original(id, operation.signal, video.folderItem ? undefined : video);
      operation.opening();
      open(target);
    },
    async importVideo(file, signal, asCopy) {
      signal.throwIfAborted();
      if (!requireMediaImportMimeType(file).startsWith('video/')) throw Error('video-required');
      if (!asCopy && (await hasDuplicate(file, signal))) return 'duplicate';
      signal.throwIfAborted();
      const recordingId = await importLocalMediaFile(file, signal);
      signal.throwIfAborted();
      if (!recordingId) throw Error('video-required');
      const id = createRecordingMediaId(recordingId);
      let saved: StartVideo | undefined;
      return async (operation: StartOperation) => {
        const { target, video } = await original(id, operation.signal, saved);
        saved = video;
        operation.opening();
        open(target);
      };
    },
  };
}
