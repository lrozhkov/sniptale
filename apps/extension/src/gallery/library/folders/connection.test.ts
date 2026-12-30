import { afterEach, expect, it, vi } from 'vitest';
import { emptyFolderSnapshot, type FolderCommand } from '../../../features/media-hub/folders/model';
import { createMediaItem } from '../test-support/items';
import { readGalleryFolders, saveGalleryFolderMode, writeGalleryFolders } from './connection';

const local = vi.hoisted(() => ({ read: vi.fn(), mode: vi.fn(), save: vi.fn(), write: vi.fn() }));
vi.mock('../../../composition/persistence/library-folders/commands', () => ({
  readLibraryFolders: local.read,
  readFolderMode: local.mode,
  saveFolderMode: local.save,
}));
vi.mock('../../../workflows/sync-transfer/catalog-view', () => ({
  applyCatalogFolderCommand: local.write,
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const command: FolderCommand = {
  type: 'place',
  commandId: 'move',
  expectedRevision: 'initial',
  folderId: null,
  items: [{ kind: 'media', id: 'photo' }],
};
const item = createMediaItem({ id: 'photo' });
const snapshot = emptyFolderSnapshot();

it('uses local folders without a host and keeps the tree if the preference is unavailable', async () => {
  local.read.mockResolvedValue(snapshot);
  local.mode.mockRejectedValueOnce(Error('unavailable'));
  local.write.mockResolvedValue(snapshot);
  await expect(readGalleryFolders()).resolves.toEqual({ snapshot, enabled: false });
  await saveGalleryFolderMode(true);
  expect(local.save).toHaveBeenCalledWith('gallery', true);
  await expect(writeGalleryFolders(command, [item])).resolves.toEqual(snapshot);
  expect(local.write).toHaveBeenCalledExactlyOnceWith(command);
});

it('binds each connected move to the host revision and relays a stale response for retry', async () => {
  const read = vi.fn().mockResolvedValue({ snapshot, enabled: true });
  const folderChange = vi
    .fn()
    .mockResolvedValueOnce({ error: 'stale' })
    .mockResolvedValue(snapshot);
  vi.stubGlobal('sniptaleConnectedGallery', { read, folderChange });
  await expect(readGalleryFolders()).resolves.toEqual({ snapshot, enabled: true });
  await saveGalleryFolderMode(false);
  expect(read.mock.calls).toEqual([
    [{ kind: 'library-folders', surface: 'gallery' }],
    [{ kind: 'library-folders', surface: 'gallery', enabled: false }],
  ]);
  await expect(writeGalleryFolders(command, [item])).rejects.toThrow('stale');
  expect(folderChange).not.toHaveBeenCalled();
  const previous = { ...item, libraryRevision: 'first' };
  await expect(writeGalleryFolders(command, [previous])).rejects.toMatchObject({ code: 'stale' });
  const fresh = { ...item, libraryRevision: 'second' };
  await expect(writeGalleryFolders(command, [fresh])).resolves.toEqual(snapshot);
  expect(folderChange.mock.calls).toEqual([
    [{ command, targets: [{ id: 'photo', revision: 'first' }] }],
    [{ command, targets: [{ id: 'photo', revision: 'second' }] }],
  ]);
  expect(local.read).not.toHaveBeenCalled();
  expect(local.write).not.toHaveBeenCalled();
  expect(local.save).not.toHaveBeenCalled();
});

it('rejects invalid host data without switching to local authority', async () => {
  vi.stubGlobal('sniptaleConnectedGallery', { read: vi.fn() });
  await expect(readGalleryFolders()).rejects.toThrow('unavailable');
  const read = vi.fn().mockResolvedValueOnce({}).mockResolvedValue({ snapshot: {}, enabled: true });
  vi.stubGlobal('sniptaleConnectedGallery', { read, folderChange: vi.fn().mockResolvedValue({}) });
  await expect(readGalleryFolders()).rejects.toThrow('unavailable');
  await expect(readGalleryFolders()).rejects.toThrow('unavailable');
  await expect(writeGalleryFolders(command, [])).rejects.toThrow('unavailable');
  expect(local.read).not.toHaveBeenCalled();
  expect(local.write).not.toHaveBeenCalled();
});
