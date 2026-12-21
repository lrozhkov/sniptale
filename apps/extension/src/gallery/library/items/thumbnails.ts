import { dataUrlToBlob } from '../../../platform/media-utils/data-url';
import { getMediaThumbnail } from '../../../composition/persistence/media-library/index.library';
import type { MediaThumbnailEntry } from '../../../composition/persistence/media-library/contracts';
import { getAggregatePresentation } from '../../../composition/persistence/aggregate-presentations';
import { type GalleryItem, usesGalleryImagePresentation } from './types';
import { ensureLegacyGalleryThumbnail } from './legacy-thumbnails';
import { getGalleryProjectCover } from './project-covers';
import { readRemoteGalleryThumbnail } from './remote-thumbnails';

const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_HEIGHT = 180;

function resolveEditableAggregateRef(item: GalleryItem) {
  if (item.type === 'image-project') return { id: item.entityId, kind: 'image' as const };
  if (item.type === 'media' && usesGalleryImagePresentation(item)) {
    return { id: item.entityId ?? item.id, kind: 'image' as const };
  }
  return null;
}

async function readAggregateThumbnail(item: GalleryItem): Promise<MediaThumbnailEntry | undefined> {
  const ref = resolveEditableAggregateRef(item);
  if (!ref) return undefined;
  const presentation = await getAggregatePresentation(ref);
  if (!presentation) return undefined;
  return {
    assetId: item.id,
    blob: presentation.thumbnailBlob,
    createdAt: item.createdAt,
    height: THUMBNAIL_HEIGHT,
    updatedAt: presentation.updatedAt,
    width: THUMBNAIL_WIDTH,
  };
}

export async function ensureGalleryItemThumbnail(
  item: GalleryItem,
  signal?: AbortSignal,
  mode: 'cache' | 'read-only' = 'cache'
): Promise<MediaThumbnailEntry | undefined> {
  const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as
    | {
        read(query: {
          kind: 'thumbnail';
          id: string;
        }): Promise<(Omit<MediaThumbnailEntry, 'blob'> & { url: string }) | null>;
      }
    | undefined;
  if (connection) {
    signal?.throwIfAborted();
    const result = await connection.read({ kind: 'thumbnail', id: item.id });
    if (!result) return undefined;
    const { url, ...thumbnail } = result;
    return { ...thumbnail, blob: await dataUrlToBlob(url, signal) };
  }
  if (item.type === 'remote-root') return readRemoteGalleryThumbnail(item, signal);
  if (item.type === 'quick-edit-project') {
    const thumbnail = await getMediaThumbnail(item.entityId);
    return thumbnail ? { ...thumbnail, assetId: item.id } : undefined;
  }
  if (item.type === 'scenario' || item.type === 'video-project') {
    const blob = await getGalleryProjectCover(item, signal);
    return blob
      ? {
          assetId: item.id,
          blob,
          createdAt: item.createdAt,
          height: 360,
          updatedAt: item.updatedAt,
          width: 640,
        }
      : undefined;
  }
  if (resolveEditableAggregateRef(item)) {
    const presentation = await readAggregateThumbnail(item);
    if (presentation || item.type !== 'media' || item.imageContentState !== 'original')
      return presentation;
  }
  return ensureLegacyGalleryThumbnail(item, mode);
}
