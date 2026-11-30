import { getMediaLibraryEntry } from '../../composition/persistence/media-library/index.library';
import { loadSettings } from '../../composition/persistence/settings';
import { DEFAULT_LOCAL_STORAGE_POLICY } from '../../composition/persistence/library-lifecycle/policy';
import type { LocalStoragePolicy } from '../../contracts/settings';
import { createGalleryMediaItem, type GalleryItem, type GalleryMediaItem } from './items';
import { applyGalleryDraftExpiry } from './snapshot';

async function readMediaReplacement(
  current: GalleryMediaItem,
  equivalent: (left: GalleryItem, right: GalleryItem) => boolean,
  lifecyclePolicy?: LocalStoragePolicy
): Promise<GalleryMediaItem | null> {
  const row = await getMediaLibraryEntry(current.id);
  if (!row) return null;

  const { blob: _blob, ...entry } = row;
  const fields = {
    ...current,
    filename: entry.filename,
    tags: entry.tags,
    updatedAt: entry.updatedAt,
    sourceFavicon: entry.sourceFavicon,
    sourceTitle: entry.sourceTitle,
    sourceUrl: entry.sourceUrl,
  };
  const projected = createGalleryMediaItem({ ...entry, hasThumbnail: current.hasThumbnail });
  const updated = lifecyclePolicy
    ? applyGalleryDraftExpiry(
        {
          ...fields,
          ...(projected.lifecycle ? { lifecycle: projected.lifecycle } : {}),
          expiresAt: null,
        },
        lifecyclePolicy
      )
    : fields;

  return equivalent(updated, {
    ...projected,
    ...(current.presentationRevision === undefined
      ? {}
      : { presentationRevision: current.presentationRevision }),
    ...(current.recordingGroupView === undefined
      ? {}
      : { recordingGroupView: current.recordingGroupView }),
    ...(updated.expiresAt === undefined ? {} : { expiresAt: updated.expiresAt }),
  })
    ? updated
    : null;
}

export async function readGalleryMediaRows(
  items: GalleryItem[],
  ids: readonly string[],
  equivalent: (left: GalleryItem, right: GalleryItem) => boolean,
  includeLifecycle: boolean
): Promise<GalleryItem[] | null> {
  const targetIds = new Set(ids);
  const media = new Map<string, GalleryMediaItem>();
  for (const item of items) {
    if (item.type === 'image-project' && targetIds.has(item.project.sourceMediaId)) return null;
    if (includeLifecycle && item.type === 'remote-root') return null;
    if (
      includeLifecycle &&
      item.type === 'quick-edit-project' &&
      targetIds.has(item.project.sourceMediaId ?? item.project.aggregateId)
    ) {
      return null;
    }
    if (item.type === 'media' && targetIds.has(item.id)) media.set(item.id, item);
  }
  if (media.size !== targetIds.size) return null;

  const policy = includeLifecycle
    ? ((await loadSettings().catch(() => null))?.localStoragePolicy ?? DEFAULT_LOCAL_STORAGE_POLICY)
    : undefined;
  const reads = await Promise.allSettled(
    [...media.values()].map((item) => readMediaReplacement(item, equivalent, policy))
  );
  const replacements = new Map<string, GalleryMediaItem>();
  for (const read of reads) {
    if (read.status === 'rejected' || read.value === null) return null;
    replacements.set(read.value.id, read.value);
  }

  return items.map((item) => {
    const replacement = item.type === 'media' ? replacements.get(item.id) : undefined;
    if (replacement) return replacement;
    return policy ? applyGalleryDraftExpiry(item, policy) : item;
  });
}
