import {
  parseFolderSnapshot,
  type FolderCommand,
  type FolderSnapshot,
} from '../../../features/media-hub/folders/model';
import {
  readLibraryFolders,
  readFolderMode,
  saveFolderMode,
} from '../../../composition/persistence/library-folders/commands';
import { applyCatalogFolderCommand } from '../../../workflows/sync-transfer/catalog-view';
import type { GalleryItem } from '../items/types';

interface FolderConnection {
  read(query: { kind: 'library-folders'; surface: 'gallery'; enabled?: boolean }): Promise<unknown>;
  folderChange(request: {
    command: FolderCommand;
    targets: { id: string; revision: string }[];
  }): Promise<unknown>;
}

function connected(value: unknown): value is FolderConnection {
  return (
    typeof value === 'object' &&
    value !== null &&
    'read' in value &&
    typeof value.read === 'function' &&
    'folderChange' in value &&
    typeof value.folderChange === 'function'
  );
}

function connection() {
  const value: unknown = Reflect.get(globalThis, 'sniptaleConnectedGallery');
  if (value === undefined) return null;
  if (!connected(value)) throw Error('unavailable');
  return value;
}

function checkedSnapshot(value: unknown): FolderSnapshot {
  const snapshot = parseFolderSnapshot(value);
  if (!snapshot) throw Error('unavailable');
  return snapshot;
}

export async function readGalleryFolders() {
  const remote = connection();
  if (!remote) {
    const [snapshot, enabled] = await Promise.all([
      readLibraryFolders(),
      readFolderMode('gallery').catch(() => false),
    ]);
    return { snapshot, enabled };
  }
  const value = await remote.read({ kind: 'library-folders', surface: 'gallery' });
  if (
    !value ||
    typeof value !== 'object' ||
    !('snapshot' in value) ||
    !('enabled' in value) ||
    typeof value.enabled !== 'boolean'
  )
    throw Error('unavailable');
  return { snapshot: checkedSnapshot(value.snapshot), enabled: value.enabled };
}

export async function saveGalleryFolderMode(enabled: boolean) {
  const remote = connection();
  if (!remote) return saveFolderMode('gallery', enabled);
  await remote.read({ kind: 'library-folders', surface: 'gallery', enabled });
}

/** A placement carries the server-issued Gallery revisions as well as native identities. */
export function galleryRevision(item: GalleryItem) {
  const revision: unknown = Reflect.get(item, 'libraryRevision');
  if (typeof revision !== 'string') throw Error('stale');
  return { id: item.id, revision };
}

export async function writeGalleryFolders(command: FolderCommand, items: GalleryItem[]) {
  const remote = connection();
  if (!remote) return applyCatalogFolderCommand(command);
  const result = await remote.folderChange({
    command,
    targets: items.map(galleryRevision),
  });
  if (result && typeof result === 'object' && 'error' in result && typeof result.error === 'string')
    throw Object.assign(Error('unavailable'), { code: result.error });
  return checkedSnapshot(result);
}
