import { createArchivePathAllocator } from '../../../composition/archive-transfer';
import { indexFolders, type FolderSnapshot } from '../../../features/media-hub/folders/model';
import type { GalleryItem } from '../items/types';
import { galleryFile, galleryFolderItem } from './items';

export interface GalleryZipOptions {
  items: GalleryItem[];
  snapshot: FolderSnapshot;
  preserve: boolean;
  relativeTo: string | null;
}

/** Never concatenate a user label into a path. Every segment goes through the archive owner. */
export function galleryZipPaths(options?: GalleryZipOptions) {
  const relative = options?.relativeTo ?? null;
  const index = options?.preserve ? indexFolders(options.snapshot) : null;
  if (relative && index?.byId.get(relative)?.tree !== 'files') throw Error('stale');
  const allocator = createArchivePathAllocator();
  return (item: GalleryItem, filename: string) => {
    if (!galleryFile(item)) throw Error('invalid');
    const ancestors = index ? index.path(index.location(galleryFolderItem(item))) : [];
    const start = relative ? ancestors.findIndex((folder) => folder.id === relative) + 1 : 0;
    if (relative && !start) throw Error('stale');
    return allocator.reserve([...ancestors.slice(start).map((folder) => folder.name), filename]);
  };
}
