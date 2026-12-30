import { expect, it } from 'vitest';
import { checkedEdit } from '../../../workflows/sync-transfer/folder-batches';
import { applyFolderCommand, readLibraryFolders } from './commands';
import {
  commitFolderExchange,
  detachFolders,
  prepareFolderExchange,
  verifyFolderPublication,
} from './exchange';
import { folderItemKey } from '../../../features/media-hub/folders/model';
import { FOLDER_STORES } from './store';
import { folder, target, setupFolderDatabase } from './folder-database.test-support';

const f = setupFolderDatabase();
const empty = () => prepareFolderExchange(target, checkedEdit, () => null, true);
const same = (snapshot: Awaited<ReturnType<typeof readLibraryFolders>>) => ({
  snapshot,
  deferred: false,
});

it('keeps a concurrent edit pending after acknowledgement', async () => {
  await f.attach();
  const before = await folder('first');
  const start = () =>
    prepareFolderExchange(
      target,
      checkedEdit,
      (_known, pending) => ({
        key: 'sending',
        kind: 'sending',
        spaceId: 'space',
        bodies: ['frozen'],
        receipts: pending.map(({ key, revision }) => ({ key, revision })),
      }),
      true
    );
  const exchange = await start();
  expect(exchange?.attempt?.receipts).toHaveLength(1);
  await applyFolderCommand({
    type: 'rename',
    name: 'new',
    id: 'first',
    commandId: 'second',
    expectedRevision: before.revision,
  });
  await expect(commitFolderExchange(target, exchange!, new Map(), same)).rejects.toMatchObject({
    code: 'stale',
  });
  const retry = await start();
  expect(retry?.attempt).toEqual(exchange?.attempt);
  await commitFolderExchange(target, retry!, new Map(), same);
  expect(await readLibraryFolders()).toMatchObject({ pending: 1, folders: [{ name: 'new' }] });
});

it('preserves pending edits when the active catalog disappears and retries after restoration', async () => {
  await f.attach();
  const before = await folder('draft');
  expect(before.pending).toBe(1);
  const outbox = await f.db.getAll('sync_outbox');
  const catalog = await f.db.get('sync_catalog_cache', 'active');
  await f.db.delete('sync_catalog_cache', 'active');

  await expect(empty()).rejects.toMatchObject({ code: 'stale' });
  expect(await readLibraryFolders()).toEqual(before);
  expect(await f.db.getAll('sync_outbox')).toEqual(outbox);

  await f.db.put('sync_catalog_cache', catalog);
  expect(await empty()).toMatchObject({ revision: before.revision });
});

it('rejects stale refresh after restore and detach', async () => {
  await f.attach();
  const exchange = await empty();
  await commitFolderExchange(target, exchange!, new Map(), same);
  await expect(commitFolderExchange(target, exchange!, new Map(), same)).rejects.toMatchObject({
    code: 'stale',
  });
  const active = await empty();
  await f.db.delete('sync_connection', 'connection');
  await expect(verifyFolderPublication(target, active!)).rejects.toThrow();
  expect((await readLibraryFolders()).folders).toEqual([]);
});

it('does not reuse a deleted lifetime', async () => {
  await f.attach();
  await f.db.put('media_library', { id: 'item' });
  const before = await folder('folder');
  await applyFolderCommand({
    type: 'place',
    folderId: 'folder',
    items: [{ id: 'item', kind: 'media' }],
    commandId: 'place',
    expectedRevision: before.revision,
  });
  const exchange = await empty();
  await f.db.delete('media_library', 'item');
  await f.db.put('media_library', { id: 'item' });
  await expect(commitFolderExchange(target, exchange!, new Map(), same)).rejects.toMatchObject({
    code: 'stale',
  });
  expect((await readLibraryFolders()).placements).toEqual([]);
});

it('retains the local tree and drops old publication anchors before re-enrollment', async () => {
  await f.attach();
  const item = { kind: 'media' as const, id: 'existing' };
  const key = folderItemKey(item);
  await f.db.put('media_library', { id: item.id });
  const selected = await folder('pictures');
  const moved = await applyFolderCommand({
    type: 'place',
    folderId: 'pictures',
    items: [item],
    expectedRevision: selected.revision,
    commandId: 'location',
  });
  const placement = moved.placements[0]!;
  await f.db.put('library_placements', {
    key,
    ...placement,
    anchor: { operationId: 'old', artifact: null },
  });
  await f.db.put('library_folder_state', { key: 'batch:old', kind: 'batch' });
  const tx = f.db.transaction([...FOLDER_STORES], 'readwrite');
  await detachFolders(tx);
  await tx.done;
  expect(await f.db.get('library_placements', key)).toEqual({ key, ...placement });
  expect(await f.db.get('library_folder_state', 'batch:old')).toBeUndefined();
  const renamed = await applyFolderCommand({
    type: 'delete',
    id: 'pictures',
    expectedRevision: moved.revision,
    commandId: 'lift',
  });
  expect(renamed.placements[0]?.folderId).toBeNull();
  expect(await f.db.get('library_folder_state', 'dirty:item:' + key)).not.toHaveProperty('anchor');
});
