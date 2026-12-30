import { beforeEach, expect, it, vi } from 'vitest';
import { localStart, resolveLocalTarget } from './local-start';

const db = vi.hoisted(() => ({
  entry: vi.fn(),
  summaries: vi.fn(),
  retained: vi.fn(),
  library: vi.fn(),
  thumbnail: vi.fn(),
  frame: vi.fn(),
  blob: vi.fn(),
  subscribe: vi.fn(),
  import: vi.fn(),
}));

vi.mock('../composition/persistence/media-library/index.library', () => ({
  getMediaAssetBlob: db.blob,
  getMediaLibraryEntry: db.entry,
  getMediaThumbnail: db.thumbnail,
  readMediaLibraryCatalog: db.library,
}));
vi.mock('../composition/persistence/review-workspaces/summaries', () => ({
  listVideoWorkspaceSummaries: db.summaries,
  listVideoProjectsForEditing: db.retained,
}));
vi.mock('../features/media-hub/events', () => ({ subscribeToMediaHubEvents: db.subscribe }));
vi.mock('../platform/media-utils/video-thumbnails', () => ({ createVideoThumbnailBlob: db.frame }));
vi.mock('../workflows/media-hub/import-file', () => ({ importLocalMediaFile: db.import }));

const first = {
  id: 'recording:a',
  filename: 'A.mp4',
  size: 3,
  originalSaveId: 'generation',
  source: { kind: 'recording', recordingId: 'a' },
  mimeType: 'video/mp4',
  recordingGroup: { groupId: 'g', role: 'display', order: 0 },
};
const second = {
  ...first,
  id: 'recording:b',
  source: { kind: 'recording', recordingId: 'b' },
  recordingGroup: { ...first.recordingGroup, order: 1 },
};
const group = { kind: 'group', id: 'g' } as const;
const file = new File(['abc'], 'a.mp4', { type: 'video/mp4' });

function setup() {
  const controller = new AbortController();
  const open = vi.fn();
  const source = localStart(open);
  const operation = { signal: controller.signal, opening: vi.fn() };
  return { controller, open, signal: controller.signal, source, operation };
}

beforeEach(() => {
  vi.resetAllMocks();
  db.library.mockResolvedValue({ mediaItems: [first, second] });
  db.summaries.mockResolvedValue([]);
  db.entry.mockImplementation((id) => [first, second].find((item) => item.id === id));
});

it('resolves an explicit saved recording set without opening the group picker', async () => {
  const { signal, source, open } = setup();
  const id = 'recording:quick-project:' + crypto.randomUUID();
  await expect(resolveLocalTarget({ kind: 'workspace', id }, signal)).resolves.toEqual({
    aggregateId: id,
  });
  await source.open(id);
  expect(open).toHaveBeenCalledExactlyOnceWith({ aggregateId: id });
  expect(db.library).not.toHaveBeenCalled();
  expect(db.import).not.toHaveBeenCalled();
});

it('lists active Review metadata, preserving unavailable projects and excluding trash', async () => {
  const { open, source } = setup();
  const project = { aggregateId: 'p', sourceMediaId: first.id, lifecycle: {} };
  db.summaries.mockResolvedValue([
    project,
    { ...project, aggregateId: 'gone', unavailableReason: 'missing-source' },
    { ...project, aggregateId: 'trash', lifecycle: { trashedAt: 0 } },
  ]);
  const { projects, videos } = await source.list();
  expect(db.library).toHaveBeenCalledWith({ includeProjectRetained: true });
  expect(projects.map((p) => p.thumbnailId)).toEqual(['p', 'gone']);
  expect(projects[1]?.unavailableReason).toBe('missing-source');
  expect(videos.map((v) => v.id)).toEqual([first.id, second.id]);
  expect(db.blob).not.toHaveBeenCalled();
  expect(db.thumbnail).not.toHaveBeenCalled();
  await source.open('p');
  expect(open).toHaveBeenCalledExactlyOnceWith({ aggregateId: 'p' });
});

it('refreshes only on library changes and loads thumbnails on demand', async () => {
  const { source, signal, controller } = setup();
  const refresh = vi.fn();
  const unsubscribe = vi.fn();
  db.subscribe.mockReturnValue(unsubscribe);
  const stop = source.subscribe(refresh);
  const [notify] = db.subscribe.mock.calls[0]!;
  notify({ type: 'storage-alert' });
  notify({ type: 'library-changed' });
  expect(refresh).toHaveBeenCalledOnce();
  stop();
  expect(unsubscribe).toHaveBeenCalledOnce();
  const cover = new Blob(['cover']);
  db.thumbnail.mockResolvedValueOnce({ blob: cover });
  expect(await source.thumbnail('p', signal)).toBe(cover);
  expect(db.blob).not.toHaveBeenCalled();
  expect(await source.thumbnail(first.id, signal)).toBeUndefined();
  expect(db.blob).not.toHaveBeenCalled();
  expect(db.frame).not.toHaveBeenCalled();
  expect(await source.thumbnail('missing', signal)).toBeUndefined();
  controller.abort();
  await expect(source.thumbnail('p', signal)).rejects.toThrow();
  expect(db.thumbnail).toHaveBeenCalledTimes(3);
});

it('resolves explicit links without reading recent projects or substituting a sibling', async () => {
  const { signal } = setup();
  await expect(resolveLocalTarget({ kind: 'workspace', id: 'p' }, signal)).resolves.toEqual({
    aggregateId: 'p',
  });
  const result = await resolveLocalTarget({ kind: 'recording', id: 'b' }, signal);
  expect(result).toEqual({
    aggregateId: expect.stringMatching(/^recording:quick-project:/),
    sourceMediaId: second.id,
  });
  expect(db.entry).toHaveBeenCalledExactlyOnceWith(second.id);
  db.entry.mockResolvedValueOnce({
    ...first,
    id: 'export:final',
    source: { kind: 'project-export', exportId: 'final' },
  });
  await expect(resolveLocalTarget({ kind: 'media', id: 'export:final' }, signal)).resolves.toEqual({
    aggregateId: expect.stringMatching(/^export:quick-project:/),
    sourceMediaId: 'export:final',
  });
  expect(db.library).not.toHaveBeenCalled();
  expect(db.summaries).not.toHaveBeenCalled();
  db.entry.mockResolvedValueOnce({ ...second, lifecycle: { trashedAt: 0 } });
  await expect(resolveLocalTarget({ kind: 'recording', id: 'b' }, signal)).rejects.toThrow();
});

it('requires a choice for multiple or incomplete displays and skips it for one full display', async () => {
  const { signal } = setup();
  await expect(resolveLocalTarget(group, signal)).resolves.toEqual({ groupId: 'g' });
  db.library.mockResolvedValueOnce({
    mediaItems: [second, { ...first, savedIndependently: false }],
  });
  await expect(resolveLocalTarget(group, signal)).resolves.toEqual({ groupId: 'g' });
  expect(db.entry).not.toHaveBeenCalled();
  db.library.mockResolvedValueOnce({
    mediaItems: [first, { ...second, recordingGroup: { groupId: 'g', role: 'webcam' } }],
  });
  await expect(resolveLocalTarget(group, signal)).resolves.toMatchObject({
    sourceMediaId: first.id,
  });
  db.library.mockResolvedValueOnce({ mediaItems: [] });
  await expect(resolveLocalTarget(group, signal)).rejects.toThrow('project-unavailable');
});

it('refuses deletion, recreation, and a late read after cancelling before opening', async () => {
  const { source, controller, operation, open } = setup();
  const picked = (await source.list()).videos[1]!;
  db.entry.mockResolvedValueOnce(undefined);
  await expect(source.create(picked, operation)).rejects.toThrow('project-unavailable');
  db.entry.mockResolvedValueOnce({ ...second, originalSaveId: 'replacement' });
  await expect(source.create(picked, operation)).rejects.toThrow('project-unavailable');
  const held = Promise.withResolvers<typeof second>();
  db.entry.mockReturnValueOnce(held.promise);
  const pending = source.create(picked, operation);
  controller.abort();
  held.resolve(second);
  await expect(pending).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
  expect(operation.opening).not.toHaveBeenCalled();
  await source.create(picked, setup().operation);
  expect(open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ sourceMediaId: second.id })
  );
});

it('retries the confirmed copy by ID after refusal without writing a second recording', async () => {
  const { source, signal, operation, open } = setup();
  db.blob.mockResolvedValue(file);
  expect(await source.importVideo(file, signal, false)).toBe('duplicate');
  expect(db.import).not.toHaveBeenCalled();
  db.import.mockResolvedValueOnce('b');
  const saved = await source.importVideo(file, signal, true);
  if (saved === 'duplicate') throw Error('unexpected duplicate');
  db.entry.mockRejectedValueOnce(Error('read'));
  await expect(saved(operation)).rejects.toThrow('read');
  expect(open).not.toHaveBeenCalled();
  await saved(operation);
  expect(db.entry.mock.calls).toEqual([[second.id], [second.id]]);
  expect(open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ sourceMediaId: second.id })
  );
  expect(db.import).toHaveBeenCalledExactlyOnceWith(file, signal);
});

it('refuses non-video files and never opens a late import after cancellation', async () => {
  const { source, controller, signal, open } = setup();
  await expect(source.importVideo(new File(['x'], 'image.png'), signal, false)).rejects.toThrow(
    'video-required'
  );
  expect(db.library).not.toHaveBeenCalled();
  const started = Promise.withResolvers<void>();
  const result = Promise.withResolvers<string>();
  db.import.mockImplementationOnce(() => {
    started.resolve();
    return result.promise;
  });
  const pending = source.importVideo(file, signal, false);
  await started.promise;
  controller.abort();
  result.resolve('a');
  await expect(pending).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
  expect(db.entry).not.toHaveBeenCalled();
  expect(db.import).toHaveBeenCalledOnce();
});

it('reloads a retained original only for a direct media link while an active project holds it', async () => {
  const { signal, source } = setup();
  const entry = { ...first, savedIndependently: false };
  db.library.mockResolvedValue({ mediaItems: [entry] });
  db.entry.mockResolvedValue(entry);
  db.retained.mockResolvedValue([{ aggregateId: 'owner' }]);
  expect((await source.list()).videos).toEqual([]);
  await expect(resolveLocalTarget({ kind: 'recording', id: 'a' }, signal)).rejects.toThrow();
  const target = { kind: 'media', id: first.id } as const;
  await expect(resolveLocalTarget(target, signal)).resolves.toMatchObject({
    sourceMediaId: first.id,
  });
  expect(db.retained).toHaveBeenCalledExactlyOnceWith(first.id);
  db.retained.mockResolvedValue([]);
  await expect(resolveLocalTarget(target, signal)).rejects.toThrow();
});
