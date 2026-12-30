import {
  folderTree,
  folderItemKey,
  type FolderIndex,
  type FolderItem,
  type FolderTarget,
  type FolderTree,
} from '../../../features/media-hub/folders/model';
import { isGallerySelectableItem, type GalleryItem } from '../items/types';

/** Placement uses the native identity. A server card also pins the selected version. */
export function galleryFolderTarget(item: GalleryItem): FolderTarget {
  const id = item.entityId ?? item.id;
  switch (item.type) {
    case 'scenario-export':
      return { kind: 'scenario-export', id, projectId: item.project.id };
    case 'scenario':
      return { kind: 'scenario-project', id };
    case 'image-project':
    case 'video-project':
      return { kind: item.type, id };
    case 'quick-edit-project':
      return { kind: 'video-review', id };
    case 'remote-root': {
      const { selection, scenarioExport } = item.remote;
      return scenarioExport
        ? {
            kind: 'scenario-export',
            id: scenarioExport.id,
            projectId: scenarioExport.projectId,
            remote: selection,
          }
        : { kind: selection.rootKind, id: selection.rootId, remote: selection };
    }
    default:
      return { kind: 'media', id };
  }
}

/** Backup stores placement identities independently from transient remote receipts. */
export function galleryFolderItem(item: GalleryItem): FolderItem {
  const { kind, id, projectId } = galleryFolderTarget(item);
  return projectId === undefined ? { kind, id } : { kind, id, projectId };
}

export function canSelectGalleryCard(item: GalleryItem) {
  return item.type === 'remote-root'
    ? !item.remote.conflict &&
        !item.remote.deleted &&
        !item.remote.unavailable &&
        item.lifecycle?.trashedAt === undefined
    : isGallerySelectableItem(item);
}

export function canMoveGalleryCard(item: GalleryItem) {
  return (
    canSelectGalleryCard(item) &&
    item.lifecycle?.trashedAt === undefined &&
    item.lifecycle?.storageClass !== 'temporary' &&
    !(item.type === 'media' && item.savedIndependently === false) &&
    !item.folderVersionConflict
  );
}

export function galleryFile(item: GalleryItem): boolean {
  return folderTree(galleryFolderTarget(item).kind) === 'files';
}

export type GalleryFolderScope = {
  tree: FolderTree;
  folderId: string | null;
  everywhere: boolean;
  index: FolderIndex;
};

/** Scope precedes facets, sorting, group collapse, selection ranges and virtualization. */
export function scopeGalleryItems(
  items: GalleryItem[],
  scope: GalleryFolderScope,
  searching: boolean
) {
  if (searching && scope.everywhere) return items;
  return items.filter((item) => {
    const target = galleryFolderTarget(item);
    if (folderTree(target.kind) !== scope.tree) return false;
    const location = scope.index.location(target);
    return searching ? scope.index.contains(scope.folderId, location) : scope.folderId === location;
  });
}

/** Only an exact native version suppresses a remote card, including a child export. */
export function mergeGalleryItems(local: GalleryItem[], remote: GalleryItem[]) {
  const localKeys = new Set(local.map((item) => folderItemKey(galleryFolderItem(item))));
  const divergent = new Set<string>();
  const visible = remote.filter((item) => {
    const key = folderItemKey(galleryFolderItem(item));
    if (item.type !== 'remote-root' || !localKeys.has(key)) return true;
    if (item.remote.materialized && !item.remote.conflict) return false;
    divergent.add(key);
    return true;
  });
  const result = [...local, ...visible].map((item) =>
    divergent.size && divergent.has(folderItemKey(galleryFolderItem(item)))
      ? { ...item, folderVersionConflict: true }
      : item
  );
  const counts = new Map<string, number>();
  for (const item of result) {
    const group = item.recordingGroup;
    if (
      group &&
      item.lifecycle?.trashedAt === undefined &&
      !item.folderVersionConflict &&
      !(item.type === 'media' && item.savedIndependently === false)
    )
      counts.set(group.groupId, (counts.get(group.groupId) ?? 0) + 1);
  }
  return result.map((item) => {
    const group = item.recordingGroup;
    if (
      !group ||
      item.lifecycle?.trashedAt !== undefined ||
      item.folderVersionConflict ||
      (item.type === 'media' && item.savedIndependently === false)
    )
      return item;
    const memberCount = counts.get(group.groupId) ?? 0;
    if (memberCount < 2 || item.recordingGroupView?.memberCount === memberCount) return item;
    return {
      ...item,
      recordingGroupView: {
        ...(item.recordingGroupView ?? { ...group, projectId: null }),
        memberCount,
      },
    };
  });
}
