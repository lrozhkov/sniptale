import type { GalleryItem } from '../items/types';

type Change =
  | { action: 'tag'; tag: string }
  | { action: 'rename'; filename: string; tags: string[] }
  | { action: 'trash' | 'restore' | 'delete' | 'usage' };
type Connection = {
  libraryChange(input: {
    change: Change;
    targets: { id: string; revision: string }[];
  }): Promise<string[]>;
};

export function connectedLibraryChange(items: readonly GalleryItem[], change: Change) {
  const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as Connection | undefined;
  if (!connection) return;
  const targets = items.map((item) => ({
    id: item.id,
    revision: Reflect.get(item, 'libraryRevision') as string,
  }));
  return connection.libraryChange({ targets, change });
}
