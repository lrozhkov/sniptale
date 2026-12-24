import type { GalleryItem } from '../items';

export interface InlineDeletion {
  description: string;
  ready: boolean;
  unlocked: boolean;
  confirm: () => void;
}

export interface GalleryDeletionOpening {
  inline?: (state: InlineDeletion | null) => void;
  intent?: 'all' | 'trash' | 'permanent' | 'empty-trash';
  anchor: HTMLElement | null;
  keyboard: boolean;
}

export interface GalleryPreparedDeletion {
  warning: string;
  confirm: (() => Promise<boolean>) | null;
}

/** One disposable request; persistence owners independently revalidate every destructive commit. */
export interface GalleryDeletionRequest extends GalleryDeletionOpening {
  contextKey: string;
  targets: readonly GalleryItem[];
  moveToTrash: (() => Promise<boolean>) | null;
  preparePermanent: () => Promise<GalleryPreparedDeletion | null>;
}

export function getGalleryDeletionContextKey(
  selectedItems: readonly GalleryItem[],
  previewItem: GalleryItem | null
): string {
  return JSON.stringify([selectedItems.map((item) => item.id).sort(), previewItem?.id ?? null]);
}
