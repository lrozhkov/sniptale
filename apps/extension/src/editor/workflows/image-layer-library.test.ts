// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  entry: vi.fn(),
  original: vi.fn(),
  thumbnail: vi.fn(),
  presentation: vi.fn(),
}));
vi.mock('../../composition/persistence/media-library', () => ({
  listMediaLibrary: mocks.list,
  getMediaLibraryEntry: mocks.entry,
  getMediaAssetBlob: mocks.original,
  getMediaThumbnail: mocks.thumbnail,
}));
vi.mock('../../composition/persistence/aggregate-presentations', () => ({
  getAggregatePresentation: mocks.presentation,
}));

import { listImageLayerLibrary, readImageLayerLibraryFile } from './image-layer-library';

const source = {
  id: 'target',
  kind: 'screenshot',
  source: { kind: 'screenshot' },
  filename: 'Dashboard.png',
  originalFilename: 'dashboard-old.png',
  updatedAt: 4,
  width: 120,
  height: 80,
  sourceTitle: 'Design Review',
  sourceUrl: 'https://example.test/',
  tags: ['Work'],
  hasThumbnail: true,
};
const original = new Blob(['original'], { type: 'image/png' });
const edited = new Blob(['edited pixels'], { type: 'image/png' });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue([source]);
  mocks.entry.mockResolvedValue(source);
  mocks.original.mockResolvedValue(original);
});

it('lists reusable image metadata and only reads the thumbnail when requested', async () => {
  mocks.list.mockResolvedValue([
    source,
    { ...source, id: 'trashed', lifecycle: { trashedAt: 6 } },
    { ...source, id: 'project-only', savedIndependently: false },
    { ...source, id: 'audio', kind: 'audio' },
  ]);
  mocks.thumbnail.mockResolvedValue({ blob: original });
  const items = await listImageLayerLibrary();
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    id: 'target',
    kind: 'screenshot',
    detail: '120 × 80',
    searchText: 'dashboard.png dashboard-old.png design review https://example.test/ work',
  });
  expect(mocks.original).not.toHaveBeenCalled();
  expect(mocks.thumbnail).not.toHaveBeenCalled();
  expect(await items[0]!.loadThumbnail?.(new AbortController().signal)).toBe(original);
  expect(mocks.original).not.toHaveBeenCalled();
});

it('reads original bytes and uses only the full presentation of the current edited version', async () => {
  const [originalItem] = await listImageLayerLibrary();
  const file = await readImageLayerLibraryFile(originalItem!);
  expect(file.name).toBe(source.filename);
  expect(file.size).toBe(original.size);
  expect(file.type).toBe(original.type);
  const editedEntry = { ...source, imageContentState: 'edited', workspaceRevision: 7 };
  mocks.list.mockResolvedValue([editedEntry]);
  mocks.entry.mockResolvedValue(editedEntry);
  const [editedItem] = await listImageLayerLibrary();
  mocks.presentation.mockResolvedValue({ presentationRevision: 6, previewBlob: edited });
  await expect(readImageLayerLibraryFile(editedItem!)).rejects.toThrow('unavailable');
  mocks.presentation.mockResolvedValue({ presentationRevision: 7, previewBlob: edited });
  expect((await readImageLayerLibraryFile(editedItem!)).size).toBe(edited.size);
  expect(mocks.original).toHaveBeenCalledTimes(1);
});

it('refuses obsolete, removed, aborted and unsupported image reads', async () => {
  const [item] = await listImageLayerLibrary();
  mocks.entry.mockResolvedValueOnce({ ...source, updatedAt: 5 });
  await expect(readImageLayerLibraryFile(item!)).rejects.toThrow('changed');
  mocks.entry.mockResolvedValueOnce(source).mockResolvedValueOnce(undefined);
  await expect(readImageLayerLibraryFile(item!)).rejects.toThrow('unavailable');
  const abort = new AbortController();
  abort.abort();
  await expect(readImageLayerLibraryFile(item!, abort.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  mocks.original.mockResolvedValue(new Blob(['svg'], { type: 'image/svg+xml' }));
  await expect(readImageLayerLibraryFile(item!)).rejects.toThrow('Invalid editor raster');
});

it('checks the prepared identity and refuses replacement during a remote preview read', async () => {
  const [local] = await listImageLayerLibrary();
  const remote = {
    ...local!,
    id: 'catalog-version',
    folderItem: { kind: 'media' as const, id: source.id },
    prepare: vi.fn().mockResolvedValue(source.id),
  };
  const barrier = Promise.withResolvers<Blob>();
  const started = Promise.withResolvers<void>();
  mocks.original.mockImplementationOnce(() => {
    started.resolve();
    return barrier.promise;
  });
  const pending = readImageLayerLibraryFile(remote);
  await started.promise;
  expect(mocks.original).toHaveBeenCalledWith(source.id, { throwOnUnreadable: true });
  mocks.entry.mockResolvedValue({ ...source, originalSaveId: 'replacement' });
  barrier.resolve(original);
  await expect(pending).rejects.toThrow('unavailable');
  mocks.entry.mockResolvedValue(source);
  expect((await readImageLayerLibraryFile(remote)).name).toBe(source.filename);
  expect(remote.prepare).toHaveBeenCalledTimes(2);
});
