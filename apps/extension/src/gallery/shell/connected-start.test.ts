// @vitest-environment jsdom
import { createMediaItem } from '../library/actions/test-support';
import { libraryVersions } from './server-library';
import { expect, it, vi } from 'vitest';
import { connectedStart } from './connected-start';

const media = {
  id: 'recording:a',
  libraryRevision: 'first',
  originalSaveId: 'original',
  type: 'media',
  mimeType: 'video/webm',
  filename: 'test.webm',
  size: 1,
  recordingGroup: { groupId: 'group', role: 'display' },
};
const file = () => new File(['x'], media.filename, { type: media.mimeType });
function setup(items: unknown[] = [media]) {
  const connection = {
    idleGeneration: vi.fn().mockReturnValue('idle'),
    read: vi.fn().mockResolvedValue({ nextItems: items }),
    navigate: vi.fn(),
    libraryFile: vi.fn(),
    create: vi.fn(),
  };
  const controller = new AbortController();
  const operation = { signal: controller.signal, opening: vi.fn() };
  return { connection, source: connectedStart(connection), controller, operation };
}

it('reads only Review projects and independently available videos from the server', async () => {
  const project = { aggregateId: 'p', name: 'one' };
  const entry = { id: 'quick-edit-project:p', type: 'quick-edit-project', project };
  const { connection, source, controller } = setup([
    media,
    entry,
    { ...entry, lifecycle: { trashedAt: 0 } },
    { ...entry, type: 'video-project' },
    { ...media, recordingGroup: { role: 'webcam' } },
    { ...media, mimeType: 'audio/webm' },
    { ...media, lifecycle: { trashedAt: 1 } },
    { ...media, savedIndependently: false },
    { ...media, type: 'remote' },
  ]);
  const result = await source.list();
  expect(result.projects).toEqual([
    {
      ...project,
      thumbnailId: entry.id,
      folderItem: { kind: 'video-review', id: 'p' },
    },
  ]);
  expect(result.videos[0]?.folderItem).toEqual({ kind: 'media', id: 'recording:a' });
  expect(result.videos).toHaveLength(1);
  connection.read.mockResolvedValueOnce(null);
  await source.thumbnail(entry.id, controller.signal);
  expect(connection.read).toHaveBeenLastCalledWith({ kind: 'thumbnail', id: entry.id });
  await source.open('p');
  expect(connection.navigate).toHaveBeenCalledExactlyOnceWith('p');
  expect(connection.create).not.toHaveBeenCalled();
});

it('rechecks a selected screen before creating and rejects a replaced source', async () => {
  const { connection, source, operation } = setup();
  const [selected] = (await source.list()).videos;
  for (const nextItems of [
    [],
    [{ ...media, libraryRevision: 'second', originalSaveId: 'replacement' }],
    [{ ...media, recordingGroup: { groupId: 'different', role: 'display' } }],
  ]) {
    connection.read.mockResolvedValueOnce({ nextItems });
    await expect(source.create(selected!, operation)).rejects.toThrow('project-unavailable');
  }
  expect(connection.create).not.toHaveBeenCalled();
  await source.create(selected!, operation);
  expect(connection.create).toHaveBeenCalledExactlyOnceWith(media.id);
});

it('stops a delayed import before opening a project', async () => {
  const { connection, source, controller, operation } = setup([]);
  const upload = Promise.withResolvers<string>();
  const started = Promise.withResolvers<void>();
  connection.libraryFile.mockImplementation(() => {
    started.resolve();
    return upload.promise;
  });
  const result = source.importVideo(file(), operation.signal, false);
  await started.promise;
  controller.abort();
  upload.resolve('a');
  await expect(result).rejects.toThrow();
  expect(connection.read).toHaveBeenCalledOnce();
  expect(connection.create).not.toHaveBeenCalled();
});

it('uses the confirmed import only after refreshing and never falls back to local storage', async () => {
  const { connection, source, operation } = setup();
  await expect(
    source.importVideo(new File(['x'], 'image.png'), operation.signal, false)
  ).rejects.toThrow('video-required');
  connection.libraryFile.mockResolvedValueOnce(true);
  expect(await source.importVideo(file(), operation.signal, false)).toBe('duplicate');
  expect(connection.libraryFile).toHaveBeenCalledTimes(1);
  expect(connection.create).not.toHaveBeenCalled();
  connection.libraryFile.mockResolvedValueOnce(false).mockResolvedValueOnce('a');
  const open = await source.importVideo(file(), operation.signal, false);
  if (open === 'duplicate') throw Error('unexpected duplicate');
  await open(operation);
  expect(connection.libraryFile.mock.calls.map((args) => args[1])).toEqual([
    'inspect',
    'inspect',
    'import',
  ]);
  expect(connection.create).toHaveBeenCalledExactlyOnceWith('recording:a');
  connection.read.mockRejectedValueOnce(Error('closed'));
  await expect(source.importVideo(file(), operation.signal, false)).rejects.toThrow('closed');
  expect(connection.libraryFile).toHaveBeenCalledTimes(3);
});

it('stops between upload and creation if the server changes idle generations', async () => {
  const { connection, source, operation } = setup([]);
  connection.libraryFile.mockImplementation(async () => {
    connection.idleGeneration.mockReturnValue('other');
    return 'a';
  });
  await expect(source.importVideo(file(), operation.signal, false)).rejects.toThrow('stale');
  expect(connection.read).toHaveBeenCalledOnce();
  expect(connection.create).not.toHaveBeenCalled();
});

it('accepts thumbnail publication but rejects a new original at the same ID', async () => {
  const versions = libraryVersions();
  const original = createMediaItem({
    id: 'recording:a',
    kind: 'recording',
    source: { kind: 'recording', recordingId: 'a' },
    mimeType: 'video/webm',
    hasThumbnail: false,
  });
  const first = versions.publish([{ ...original, originalSaveId: 'original' }]);
  const { connection, source, operation } = setup(first);
  const [selected] = (await source.list()).videos;
  const cached = versions.publish([
    { ...original, originalSaveId: 'original', hasThumbnail: true },
  ]);
  expect(cached[0]!.libraryRevision).not.toBe(first[0]!.libraryRevision);
  connection.read.mockResolvedValueOnce({ nextItems: cached });
  await source.create(selected!, operation);
  versions.publish([]);
  connection.read.mockResolvedValueOnce({
    nextItems: versions.publish([
      { ...original, originalSaveId: 'replacement', hasThumbnail: true },
    ]),
  });
  await expect(source.create(selected!, operation)).rejects.toThrow('project-unavailable');
  expect(connection.create).toHaveBeenCalledExactlyOnceWith(original.id);
});

it('imports a copy only after confirmation when the matching file is hidden', async () => {
  const hidden = { ...media, lifecycle: { trashedAt: 1 } };
  const { connection, source, operation } = setup([hidden]);
  connection.libraryFile.mockResolvedValueOnce(true).mockResolvedValueOnce('new');
  expect((await source.list()).videos).toHaveLength(0);
  expect(await source.importVideo(file(), operation.signal, false)).toBe('duplicate');
  expect(operation.opening).not.toHaveBeenCalled();
  connection.read.mockResolvedValueOnce({ nextItems: [hidden] }).mockResolvedValueOnce({
    nextItems: [hidden, { ...media, id: 'recording:new' }],
  });
  const open = await source.importVideo(file(), operation.signal, true);
  if (open === 'duplicate') throw Error('unexpected duplicate');
  await open(operation);
  expect(connection.libraryFile.mock.calls.map((args) => args[1])).toEqual(['inspect', 'import']);
  expect(operation.opening).toHaveBeenCalledOnce();
  expect(connection.create).toHaveBeenCalledExactlyOnceWith('recording:new');
});

it('retries exactly the confirmed copy after a read or create refusal and never re-uploads', async () => {
  const copy = { ...media, id: 'recording:copy', originalSaveId: 'copy' };
  const { connection, source, operation } = setup([media, copy]);
  connection.libraryFile.mockResolvedValueOnce('copy');
  const open = await source.importVideo(file(), operation.signal, true);
  if (open === 'duplicate') throw Error('unexpected duplicate');
  connection.read.mockRejectedValueOnce(Error('busy'));
  await expect(open(operation)).rejects.toThrow('busy');
  connection.create.mockRejectedValueOnce(Error('unavailable'));
  await expect(open(operation)).rejects.toThrow('unavailable');
  connection.read.mockResolvedValueOnce({
    nextItems: [media, { ...copy, originalSaveId: 'replaced' }],
  });
  await expect(open(operation)).rejects.toThrow('project-unavailable');
  await open(operation);
  connection.idleGeneration.mockReturnValue('different');
  await expect(open(operation)).rejects.toThrow('stale');
  expect(connection.create.mock.calls).toEqual([[copy.id], [copy.id]]);
  expect(connection.libraryFile).toHaveBeenCalledOnce();
});

it('keeps hidden siblings in the group availability check on the connected start page', async () => {
  const { source } = setup([
    media,
    { ...media, id: 'recording:hidden', savedIndependently: false },
    { ...media, id: 'recording:trashed', lifecycle: { trashedAt: 0 } },
  ]);
  const { videos } = await source.list();
  expect(videos).toEqual([expect.objectContaining({ id: media.id, incompleteGroup: true })]);
});
