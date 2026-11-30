import { getMediaLibraryEntry } from '../../composition/persistence/media-library/index.library';
import { createGalleryMediaItem, type GalleryItem, type GalleryMediaItem } from './items';

async function readMetadataReplacement(
  current: GalleryMediaItem,
  equivalent: (left: GalleryItem, right: GalleryItem) => boolean
): Promise<GalleryMediaItem | null> {
  const row = await getMediaLibraryEntry(current.id);
  if (!row) return null;

  const { blob: _blob, ...entry } = row;
  const updated = {
    ...current,
    filename: entry.filename,
    tags: entry.tags,
    updatedAt: entry.updatedAt,
    sourceFavicon: entry.sourceFavicon,
    sourceTitle: entry.sourceTitle,
    sourceUrl: entry.sourceUrl,
  };
  const projected = createGalleryMediaItem({ ...entry, hasThumbnail: current.hasThumbnail });

  return equivalent(updated, {
    ...projected,
    ...(current.presentationRevision === undefined
      ? {}
      : { presentationRevision: current.presentationRevision }),
    ...(current.recordingGroupView === undefined
      ? {}
      : { recordingGroupView: current.recordingGroupView }),
    ...(current.expiresAt === undefined ? {} : { expiresAt: current.expiresAt }),
  })
    ? updated
    : null;
}

export async function readGalleryMediaMetadata(
  items: GalleryItem[],
  ids: readonly string[],
  equivalent: (left: GalleryItem, right: GalleryItem) => boolean
): Promise<GalleryItem[] | null> {
  const targetIds = new Set(ids);
  const media = new Map<string, GalleryMediaItem>();
  for (const item of items) {
    if (item.type === 'image-project' && targetIds.has(item.project.sourceMediaId)) return null;
    if (item.type === 'media' && targetIds.has(item.id)) media.set(item.id, item);
  }
  if (media.size !== targetIds.size) return null;

  const reads = await Promise.allSettled(
    [...media.values()].map((item) => readMetadataReplacement(item, equivalent))
  );
  const replacements = new Map<string, GalleryMediaItem>();
  for (const read of reads) {
    if (read.status === 'rejected' || read.value === null) return null;
    replacements.set(read.value.id, read.value);
  }

  return items.map((item) => (item.type === 'media' ? (replacements.get(item.id) ?? item) : item));
}
