import { getMediaLibraryEntry } from '../../composition/persistence/media-library/index.library';
import { readVideoProjectPromotionRows } from '../../composition/persistence/projects/index';
import { loadSettings } from '../../composition/persistence/settings';
import { DEFAULT_LOCAL_STORAGE_POLICY } from '../../composition/persistence/library-lifecycle/policy';
import type { LocalStoragePolicy } from '../../contracts/settings';
import {
  createGalleryItems,
  createGalleryMediaItem,
  isGalleryVideoProjectItem,
  type GalleryItem,
  type GalleryMediaItem,
} from './items';
import { applyGalleryDraftExpiry } from './snapshot';

async function loadGalleryDraftPolicy(): Promise<LocalStoragePolicy> {
  return (
    (await loadSettings().catch(() => null))?.localStoragePolicy ?? DEFAULT_LOCAL_STORAGE_POLICY
  );
}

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

  const policy = includeLifecycle ? await loadGalleryDraftPolicy() : undefined;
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

/** Reconcile the exact records from a stored Montage promotion with a complete local catalogue. */
export async function readGalleryPromotedVideoProject(
  items: GalleryItem[],
  projectId: string,
  mediaIds: readonly string[],
  equivalent: (left: GalleryItem, right: GalleryItem) => boolean
): Promise<GalleryItem[] | null> {
  const [rows, policy] = await Promise.all([
    readVideoProjectPromotionRows(projectId, mediaIds).catch(() => null),
    loadGalleryDraftPolicy(),
  ]);
  if (!rows) return null;
  const affected = new Map(rows.mediaItems.map((item) => [item.id, item]));
  const currentProject = items.find(
    (item) => item.type === 'video-project' && item.entityId === projectId
  );
  const [project] = createGalleryItems({
    mediaItems: [],
    presentations: [rows.presentation],
    scenarioExportsByProjectId: new Map(),
    scenarioProjects: [],
    thumbnailIds: new Set(),
    videoProjects: [rows.project],
  });
  if (
    !currentProject ||
    !currentProject.lifecycle ||
    !project ||
    !isGalleryVideoProjectItem(project) ||
    project.lifecycle?.storageClass !== 'library' ||
    project.lifecycle.trashedAt !== currentProject.lifecycle?.trashedAt ||
    !equivalent(
      {
        ...project,
        lifecycle: currentProject.lifecycle,
        expiresAt: currentProject.expiresAt ?? null,
      },
      currentProject
    )
  ) {
    return null;
  }
  const replacements = new Map<string, GalleryMediaItem>();
  for (const item of items) {
    if (item.type === 'remote-root') return null;
    if (item.type === 'image-project' && affected.has(item.project.sourceMediaId)) return null;
    if (
      item.type === 'quick-edit-project' &&
      affected.has(item.project.sourceMediaId ?? item.project.aggregateId)
    ) {
      return null;
    }
    if (item.type !== 'media') continue;
    const row = affected.get(item.id);
    if (!row) continue;
    const updated = {
      ...createGalleryMediaItem(row),
      ...(item.recordingGroupView ? { recordingGroupView: item.recordingGroupView } : {}),
    };
    if (
      !item.lifecycle ||
      updated.lifecycle?.storageClass !== 'library' ||
      updated.lifecycle.trashedAt !== item.lifecycle?.trashedAt ||
      !equivalent(
        {
          ...updated,
          lifecycle: item.lifecycle,
          expiresAt: item.expiresAt ?? null,
          savedIndependently: item.savedIndependently,
        },
        item
      )
    ) {
      return null;
    }
    replacements.set(item.id, updated);
  }
  if (replacements.size !== affected.size) return null;
  return items.map((item) => {
    if (item === currentProject) return project;
    const replacement = item.type === 'media' ? replacements.get(item.id) : undefined;
    return replacement ?? applyGalleryDraftExpiry(item, policy);
  });
}
