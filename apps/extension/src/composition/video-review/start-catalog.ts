import type { PickerMedia } from '../library-preview/catalog';
import type { StartVideo } from './start-source';

type VideoCandidate = Pick<
  PickerMedia,
  | 'id'
  | 'filename'
  | 'width'
  | 'height'
  | 'source'
  | 'folderItem'
  | 'remote'
  | 'prepareNative'
  | 'createdAt'
  | 'updatedAt'
  | 'size'
  | 'duration'
  | 'mimeType'
  | 'lifecycle'
  | 'recordingGroup'
> & {
  tags?: string[];
  sourceUrl?: string | null;
  originalSaveId?: string | undefined;
  savedIndependently?: boolean | undefined;
};

function available(item: VideoCandidate) {
  return (
    item.lifecycle?.trashedAt === undefined &&
    item.savedIndependently !== false &&
    item.mimeType.startsWith('video/') &&
    (!item.recordingGroup || item.recordingGroup.role === 'display')
  );
}

/** Read the entire group before hiding trashed and project-retained originals. */
export function startVideos(items: readonly VideoCandidate[]): StartVideo[] {
  const incomplete = new Set(
    items.flatMap((item) =>
      item.recordingGroup?.role === 'display' && !available(item)
        ? [item.recordingGroup.groupId]
        : []
    )
  );
  return items
    .filter(available)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((item) => ({
      filters: {
        filename: item.filename,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        mimeType: item.mimeType,
        size: item.size,
        width: item.width,
        height: item.height,
        duration: item.duration,
        tags: item.tags ?? [],
        sourceUrl: item.sourceUrl ?? null,
        ...(item.lifecycle && { lifecycle: item.lifecycle }),
      },
      id: item.id,
      ...(item.folderItem && { folderItem: item.folderItem }),
      ...(item.remote && { remote: item.remote }),
      ...(item.prepareNative && { prepareNative: true }),
      filename: item.filename,
      width: item.width,
      height: item.height,
      duration: item.duration,
      // The transport revision includes the disposable thumbnail cache.
      revision: JSON.stringify([
        item.originalSaveId,
        item.source,
        item.createdAt,
        item.updatedAt,
        item.size,
        item.mimeType,
        item.width,
        item.height,
        item.duration,
        item.recordingGroup?.groupId,
        item.recordingGroup?.order,
        item.recordingGroup?.startedAt,
      ]),
      ...(item.recordingGroup && {
        recordingGroup: item.recordingGroup,
        incompleteGroup: incomplete.has(item.recordingGroup.groupId),
      }),
    }));
}

/** A missing or replaced source must not silently select another member of its group. */
export function requireStartVideo(
  videos: readonly StartVideo[],
  id: string,
  selection?: StartVideo
): StartVideo {
  const current = videos.find((video) => video.id === id);
  if (
    !current ||
    (selection &&
      (selection.id !== id ||
        current.revision !== selection.revision ||
        current.recordingGroup?.groupId !== selection.recordingGroup?.groupId))
  )
    throw Error('project-unavailable');
  return current;
}
