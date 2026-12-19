import { requireStartVideo, startVideos } from '../../../composition/video-review/start-catalog';
import type { StartVideo } from '../../../composition/video-review/start-source';
import { isGalleryMediaItem, type GalleryMediaItem } from '../items/types';
import { loadGalleryLibrarySnapshot } from '../snapshot';

export interface ScreenChoice {
  item: GalleryMediaItem;
  video: StartVideo;
}

/** Read the complete group even when the visible grid has one matching member. */
export async function groupScreens(groupId: string, signal: AbortSignal): Promise<ScreenChoice[]> {
  const { nextItems } = await loadGalleryLibrarySnapshot({ includeRemote: false, signal });
  signal.throwIfAborted();
  const members = nextItems
    .filter(isGalleryMediaItem)
    .filter((item) => item.recordingGroup?.groupId === groupId);
  const screens = startVideos(members).sort(
    (a, b) => (a.recordingGroup?.order ?? 0) - (b.recordingGroup?.order ?? 0)
  );
  return screens.map((video) => ({ item: members.find((item) => item.id === video.id)!, video }));
}

export class ScreenUnavailable extends Error {
  constructor(readonly remaining: ScreenChoice[]) {
    super('project-unavailable');
  }
}

/** Missing, replaced or moved displays never fall back to another member. */
export async function confirmScreen(choice: ScreenChoice, signal: AbortSignal) {
  const groupId = choice.video.recordingGroup?.groupId;
  if (!groupId) throw Error('project-unavailable');
  const current = await groupScreens(groupId, signal);
  try {
    const video = requireStartVideo(
      current.map((screen) => screen.video),
      choice.video.id,
      choice.video
    );
    return current.find((screen) => screen.video === video)!.item;
  } catch {
    throw new ScreenUnavailable(current);
  }
}

export function screenName({ video }: ScreenChoice) {
  const group = video.recordingGroup!;
  const { width, height } = group.dimensions ?? video;
  return [
    String(group.order + 1),
    group.sourceLabel || video.filename,
    width && height && `${width} × ${height}`,
  ]
    .filter(Boolean)
    .join(' · ');
}
