import { getAggregatePreviewBlob } from '../../../composition/persistence/aggregate-presentations';
import { getMediaAssetBlob } from '../../../composition/persistence/media-library/index.library';
import type { GalleryMediaItem } from './types';

/** Only an unchanged original can use its source bytes in place of a missing presentation. */
export async function readGalleryImagePreview(
  item: GalleryMediaItem,
  options?: { throwOnUnreadable?: boolean }
): Promise<Blob | null> {
  const id = item.entityId ?? item.id;
  const useOriginalFallback = item.imageContentState === 'original';
  const preview = await getAggregatePreviewBlob(
    { id, kind: 'image' },
    useOriginalFallback ? undefined : options
  );
  if (preview || !useOriginalFallback) return preview ?? null;
  return (await getMediaAssetBlob(id, options)) ?? null;
}
