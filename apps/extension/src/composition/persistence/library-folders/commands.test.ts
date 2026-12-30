import { expect, it } from 'vitest';
import { createMediaLibraryEntry } from '../projects/index.test-support';
import { createLibraryLifecycle } from '../library-lifecycle/contracts';
import { indexFolders } from '../../../features/media-hub/folders/model';
import { applyFolderCommand, readFolderMode, readLibraryFolders, saveFolderMode } from './commands';
import { folder, setupFolderDatabase } from './folder-database.test-support';

const f = setupFolderDatabase();
const image = { kind: 'media', id: 'image' } as const;

it('rejects concurrent reciprocal moves', async () => {
  await folder('a');
  const { revision: expectedRevision } = await folder('b');
  const results = await Promise.allSettled(
    ['a', 'b'].map((id) =>
      applyFolderCommand({
        type: 'move-folder',
        id,
        parentId: id === 'a' ? 'b' : 'a',
        commandId: id,
        expectedRevision,
      })
    )
  );
  expect(results.filter((value) => value.status === 'fulfilled')).toHaveLength(1);
  expect(results).toContainEqual({
    status: 'rejected',
    reason: expect.objectContaining({ code: 'stale' }),
  });
  const index = indexFolders(await readLibraryFolders());
  expect(index.children('files', null)).toHaveLength(1);
  expect([index.path('a').length, index.path('b').length].sort()).toEqual([1, 2]);
});

it('rejects placement after purge or restore', async () => {
  const active = createMediaLibraryEntry({
    id: image.id,
    lifecycle: createLibraryLifecycle('library', 1),
  });
  await f.db.put('media_library', active);
  const selected = await folder('destination');
  const place = {
    type: 'place' as const,
    items: [image],
    folderId: 'destination',
    expectedRevision: selected.revision,
    commandId: 'placement',
  };
  const moved = await applyFolderCommand(place);
  const delayed = {
    ...place,
    folderId: null,
    commandId: 'delayed',
    expectedRevision: moved.revision,
  };
  await f.db.put('media_library', { ...active, lifecycle: { ...active.lifecycle, trashedAt: 2 } });
  const trashed = await readLibraryFolders();
  expect(indexFolders(trashed).location(image)).toBe('destination');
  await f.db.put('media_library', active);
  await expect(applyFolderCommand(delayed)).rejects.toMatchObject({ code: 'stale' });
  await expect(
    applyFolderCommand({ ...delayed, expectedRevision: trashed.revision })
  ).rejects.toMatchObject({ code: 'stale' });
  const restored = await readLibraryFolders();
  expect(indexFolders(restored).location(image)).toBe('destination');
  await f.db.delete('media_library', image.id);
  await f.db.put('media_library', active);
  await expect(
    applyFolderCommand({ ...delayed, expectedRevision: restored.revision })
  ).rejects.toMatchObject({ code: 'stale' });
  expect(indexFolders(await readLibraryFolders()).location(image)).toBeNull();
});

it('retries a refused batch exactly once', async () => {
  const record = createMediaLibraryEntry({ id: image.id });
  await f.db.put('media_library', record);
  const selected = await folder('destination');
  const group = [image, { ...image, id: 'second' }];
  const place = {
    type: 'place' as const,
    folderId: 'destination',
    items: group,
    expectedRevision: selected.revision,
    commandId: 'retry',
  };
  await expect(applyFolderCommand(place)).rejects.toMatchObject({ code: 'stale' });
  expect(await readLibraryFolders()).toEqual(selected);
  await f.db.put('media_library', { ...record, id: 'second' });
  f.changes.mockClear();
  const moved = await applyFolderCommand(place);
  expect((await applyFolderCommand(place)).revision).toBe(moved.revision);
  expect(f.changes).toHaveBeenCalledExactlyOnceWith('update', []);
  expect((await readLibraryFolders()).placements).toHaveLength(2);
  expect(await f.db.get('media_library', image.id)).toEqual(record);
  await expect(applyFolderCommand({ ...place, folderId: null })).rejects.toMatchObject({
    code: 'stale',
  });
});

it('lifts direct children together or leaves a colliding destination untouched', async () => {
  await folder('base');
  await folder('parent', 'base');
  await folder('child', 'parent', 'files', 'Пример');
  const before = await folder('sibling', 'base', 'files', 'ПРИМЕР');
  const remove = {
    type: 'delete' as const,
    id: 'parent',
    commandId: 'delete',
    expectedRevision: before.revision,
  };
  await expect(applyFolderCommand(remove)).rejects.toMatchObject({ code: 'duplicate' });
  expect(await readLibraryFolders()).toEqual(before);
  const fixed = await applyFolderCommand({
    type: 'rename',
    id: 'child',
    name: 'Новый',
    commandId: 'rename',
    expectedRevision: before.revision,
  });
  const after = await applyFolderCommand({ ...remove, expectedRevision: fixed.revision });
  expect(
    indexFolders(after)
      .path('child')
      .map((node) => node.id)
  ).toEqual(['base', 'child']);
  await expect(folder('parent')).rejects.toMatchObject({ code: 'stale' });
});

it('stores only the surface mode and refuses to replace an unreadable snapshot', async () => {
  expect(await readFolderMode('gallery')).toBe(false);
  await saveFolderMode('gallery', true);
  expect(await readFolderMode('gallery')).toBe(true);
  expect(await readFolderMode('audio')).toBe(false);
  await f.db.put('library_folders', { id: 'orphan' });
  await expect(readLibraryFolders()).rejects.toMatchObject({ code: 'unavailable' });
  expect(await f.db.get('library_folders', 'orphan')).toEqual({ id: 'orphan' });
});
