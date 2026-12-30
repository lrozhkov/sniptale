// @vitest-environment jsdom
import { it, expect } from 'vitest';
import { createMediaItem } from '../library/actions/test-support';
import {
  applyConnectedFolderChange,
  readConnectedFolders,
  libraryVersions,
  applyLibraryChange,
} from './server-library';
import { emptyFolderSnapshot } from '../../features/media-hub/folders/model';

function setup() {
  const a = createMediaItem({ id: 'a' });
  const b = createMediaItem({ id: 'b' });
  const versions = libraryVersions();
  const catalog = new Map([
    [a.id, a],
    [b.id, b],
  ]);
  const [first, second] = versions.publish([a, b]);
  const targets = [{ id: a.id, revision: first!.libraryRevision }];
  const other = { id: b.id, revision: second!.libraryRevision };
  return { a, b, versions, catalog, targets, other };
}

it('rejects stale targets after another write, deletion and recreation', () => {
  const { a, b, versions, catalog, targets } = setup();
  versions.publish([{ ...a, filename: 'new.webm' }, b]);
  expect(() => versions.resolve(catalog, targets)).toThrow('stale');
  versions.publish([b]);
  versions.publish([a, b]);
  expect(() => versions.resolve(catalog, targets)).toThrow('stale');
});

it('allows retry after refusal and retains unrelated identities', async () => {
  const { a, b, versions, catalog, targets, other } = setup();
  await expect(
    applyLibraryChange(versions, catalog, {
      targets: [...targets, other],
      change: { action: 'rename', filename: 'new.webm', tags: [] },
    })
  ).rejects.toThrow('invalid');
  expect(versions.resolve(catalog, targets)).toEqual([a]);
  versions.invalidate([a]);
  versions.publish([a, b]);
  expect(() => versions.resolve(catalog, targets)).toThrow('stale');
  expect(versions.resolve(catalog, [other])).toEqual([b]);
});

import { vi } from 'vitest';
import { libraryDetails, libraryPreviews, libraryDownload } from './server-library';
const io = vi.hoisted(() => ({
  load: vi.fn(),
  projects: vi.fn(),
  blocking: vi.fn(),
  mutate: vi.fn(),
  file: vi.fn(),
  snapshot: vi.fn(),
  saveMode: vi.fn(),
  place: vi.fn(),
}));
vi.mock('../../composition/persistence/library-folders/commands', () => ({
  readLibraryFolders: io.snapshot,
  saveFolderMode: io.saveMode,
  readFolderMode: async () => true,
}));
vi.mock('../../workflows/sync-transfer/catalog-view', () => ({
  applyCatalogFolderCommand: io.place,
}));
vi.mock('../library/preview/useGalleryPreviewState', () => ({ loadPreviewBlob: io.load }));
vi.mock('../../composition/persistence/review-workspaces/summaries', () => ({
  listVideoProjectsForEditing: io.projects,
}));
vi.mock('../library/actions/selection', () => ({
  applyLibraryTag: io.mutate,
  deleteLibrarySelection: io.mutate,
  blockingLibraryProjects: io.blocking,
  trashTarget: (item: unknown) => item,
}));
vi.mock('../library/actions/preview', () => ({
  persistLibraryMetadata: io.mutate,
  previewMediaFile: io.file,
}));
vi.mock('../../workflows/media-hub/trash', () => ({
  restoreLibraryTrashItems: io.mutate,
  moveLibraryItemsToTrash: io.mutate,
}));

it('fences media grants after clearing and while a read is pending', async () => {
  const { a } = setup();
  const previews = libraryPreviews((gen) => (gen === 'live' ? a : undefined));
  const data = Uint8Array.of(1, 2);
  const blob = { size: 2, type: 'video/webm;codecs=vp9', slice: () => data };
  io.load.mockResolvedValue({ ...blob, slice: () => ({ arrayBuffer: async () => data.buffer }) });
  expect(await previews.preview('old', a.id)).toBeNull();
  const grant = await previews.preview('live', a.id);
  expect(grant?.type).toBe('video/webm');
  const bytes = (end: number) => previews.previewBytes('live', grant!.reference, 0, end);
  expect(await bytes(3)).toBeNull();
  expect(await bytes(2)).toEqual(data);
  const pending = bytes(2);
  previews.clear();
  expect(await pending).toBeNull();
  expect(await bytes(2)).toBeNull();
});

it('limits project details and downloads to live catalog targets', async () => {
  const a = createMediaItem({ id: 'm', mimeType: 'video/webm' });
  const catalog = new Map([[a.id, a]]);
  const versions = libraryVersions();
  const [row] = versions.publish([a]);
  io.projects.mockResolvedValue([{ aggregateId: 'x', name: 'one', updatedAt: 2, private: true }]);
  expect(await libraryDetails(catalog, 'projects', a.entityId ?? a.id)).toEqual([
    { id: 'x', name: 'one', updatedAt: 2 },
  ]);
  io.projects.mockResolvedValue([
    {
      aggregateId: 'x',
      name: 'one',
      updatedAt: 3,
      placements: [
        { mediaId: 'unrelated', clips: 2, sounds: 0 },
        { mediaId: a.entityId ?? a.id, clips: 5, sounds: 1, filename: 'private.webm' },
      ],
    },
  ]);
  expect(await libraryDetails(catalog, 'projects', a.entityId ?? a.id)).toEqual([
    { id: 'x', name: 'one', updatedAt: 3, clips: 5, sounds: 1 },
  ]);
  await expect(libraryDetails(catalog, 'metadata', 'bad')).rejects.toThrow('unavailable');
  const fetchFile = () =>
    libraryDownload(versions, catalog, {
      kind: 'library-download',
      target: { id: a.id, revision: row!.libraryRevision },
      original: true,
    });
  io.file.mockResolvedValue(new Blob(['x']));
  expect((await fetchFile()).file.name).toBe(a.originalFilename ?? a.filename);
  const late = fetchFile();
  versions.invalidate([a]);
  await expect(late).rejects.toThrow('stale');
});

it.each(['trash', 'restore', 'delete', 'rename', 'tag'])('invalidates after %s', async (action) => {
  const { versions, catalog, targets } = setup();
  io.blocking.mockResolvedValue([]);
  const change =
    action === 'tag'
      ? { action, tag: 'new' }
      : action === 'rename'
        ? { action, filename: 'new.webm', tags: [] }
        : { action };
  await applyLibraryChange(versions, catalog, { targets, change });
  expect(() => versions.resolve(catalog, targets)).toThrow('stale');
});
it('refuses deletion of an original still used by a project', async () => {
  const { versions, catalog, targets } = setup();
  io.blocking.mockResolvedValue(['project']);
  const send = (action: string) =>
    applyLibraryChange(versions, catalog, { targets, change: { action } });
  expect(await send('usage')).toEqual(['project']);
  await expect(send('delete')).rejects.toThrow('in-use');
});

it('rejects stale targets after deletion and recreation', async () => {
  const { a, b, versions, catalog, targets } = setup();
  const command = {
    type: 'place',
    folderId: null,
    expectedRevision: 'initial',
    commandId: 'same-command',
    items: [{ kind: 'media', id: a.id }],
  };
  const submit = () => applyConnectedFolderChange(versions, catalog, { command, targets });
  await expect(
    applyConnectedFolderChange(versions, catalog, {
      command: { ...command, items: [{ kind: 'media', id: b.id }] },
      targets,
    })
  ).rejects.toThrow('stale');
  versions.invalidate([a]);
  const [replacement] = versions.publish([a, b]);
  await expect(submit()).rejects.toThrow('stale');
  expect(io.place).not.toHaveBeenCalled();
  io.place.mockResolvedValueOnce(emptyFolderSnapshot());
  targets[0]!.revision = replacement!.libraryRevision;
  await expect(submit()).resolves.toEqual(emptyFolderSnapshot());
  expect(io.place).toHaveBeenCalledExactlyOnceWith(command);
});

it('returns only the file tree to a connected project and refuses arbitrary mode keys', async () => {
  const snapshot = emptyFolderSnapshot();
  snapshot.folders.push(
    { tree: 'files', id: 'f', parentId: null, name: 'Files', revision: '1' },
    { tree: 'projects', id: 'p', parentId: null, name: 'Other project', revision: '2' }
  );
  io.snapshot.mockResolvedValue(snapshot);
  const input = { kind: 'library-folders', surface: 'video-start', enabled: true };
  await expect(readConnectedFolders({ ...input, surface: '../profile' }, false)).rejects.toThrow();
  await expect(readConnectedFolders({ ...input, surface: 'gallery' }, false)).rejects.toThrow();
  expect(io.saveMode).not.toHaveBeenCalled();
  expect((await readConnectedFolders(input, false)).snapshot.folders).toEqual([
    snapshot.folders[0],
  ]);
  expect(io.saveMode).toHaveBeenCalledExactlyOnceWith('video-start', true);
  expect((await readConnectedFolders({ ...input, surface: 'gallery' }, true)).snapshot).toEqual(
    snapshot
  );
});

it('refuses a stale ZIP before publishing any file', async () => {
  const { versions, catalog, targets } = setup();
  const input = {
    kind: 'library-zip',
    ticket: crypto.randomUUID(),
    targets,
    revision: 'old',
    preserve: true,
    relativeTo: null,
  };
  io.snapshot.mockResolvedValue(emptyFolderSnapshot());
  await expect(libraryDownload(versions, catalog, input)).rejects.toThrow('stale');
  await expect(
    libraryDownload(versions, catalog, { ...input, path: '../forged' })
  ).rejects.toThrow();
});
