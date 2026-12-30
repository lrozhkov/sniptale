import { expect, it, vi } from 'vitest';
import {
  folder,
  setupFolderDatabase,
  target,
} from '../../composition/persistence/library-folders/folder-database.test-support';
import {
  applyFolderCommand,
  readLibraryFolders,
} from '../../composition/persistence/library-folders/commands';
import {
  requestSyncCheckpointFlush,
  updateSyncCheckpointInterval,
} from '../../composition/persistence/sync-capture/checkpoint-commands';
import { encodeFolderChanges, parseFolderBatch } from './folder-batches';
import { commandSyncQueue, loadSyncQueue } from '../../composition/persistence/sync-capture/queue';
import { syncFolderCatalog } from './folder-sync';
import type { SyncRemoteStore } from './remote-store';
import { projectSyncCatalog } from './catalog-graph';

const f = setupFolderDatabase();

function setup() {
  const files = new Map<string, Blob>();
  const writes: string[] = [];
  const reads: string[] = [];
  let refuseRead = false;
  const remote: SyncRemoteStore = {
    async list(prefix) {
      expect(prefix).toMatch(/^\.sniptale\/[a-f0-9]{64}\/folders-v1\/$/u);
      return {
        objects: [...files].map(([key, blob]) => ({ key, size: blob.size })),
        nextCursor: null,
        prefixes: [],
      };
    },
    async read(key) {
      if (refuseRead) throw new Error('dropped response');
      reads.push(key);
      return files.get(key)!.stream();
    },
    async write(key, body) {
      writes.push(key);
      files.set(key, body);
    },
    stat: vi.fn(),
  };
  const request = {
    ...target,
    signal: new AbortController().signal,
    remote,
    publish: true,
    bypassCache: false,
    catalog: {
      ...projectSyncCatalog(target.scope.spaceId, []),
      pages: 1,
      metadataBytes: 0,
      invalid: [],
    },
    verifyCurrent: vi.fn(async () => undefined),
  };
  return {
    request,
    writes,
    reads,
    files,
    refuse: (deny: boolean) => {
      refuseRead = deny;
    },
  };
}

it('publishes metadata only and resumes immutable attempts', async () => {
  await f.attach();
  const { request, writes, reads, files, refuse } = setup();
  const selected = await folder('pictures');
  await applyFolderCommand({
    type: 'rename',
    id: 'pictures',
    name: 'Зима',
    commandId: 'rename',
    expectedRevision: selected.revision,
  });
  refuse(true);
  await expect(syncFolderCatalog(request)).rejects.toThrow();
  expect((await readLibraryFolders()).incomplete).toBe(true);
  expect(writes).toHaveLength(1);
  refuse(false);
  await expect(syncFolderCatalog({ ...request, publish: false })).resolves.toBeNull();
  await syncFolderCatalog(request);
  expect(writes).toHaveLength(1);
  expect(reads).toEqual(writes);
  const bytes = await files.get(writes[0]!)!.text();
  expect(bytes).toContain('Зима');
  expect(bytes).not.toContain('Files/');
  expect((await readLibraryFolders()).pending).toBe(0);
  await syncFolderCatalog(request);
  expect(reads).toHaveLength(1);
  expect(writes).toHaveLength(1);
  await syncFolderCatalog({ ...request, bypassCache: true, publish: false });
  expect(reads).toHaveLength(2);
});

it('refuses incomplete history', async () => {
  await f.attach();
  const { request, files } = setup();
  await folder('empty');
  await syncFolderCatalog(request);
  const before = await readLibraryFolders();
  files.clear();
  await expect(syncFolderCatalog(request)).rejects.toThrow();
  expect(await readLibraryFolders()).toEqual({ ...before, incomplete: true });
});

it('defers placement until material enrollment', async () => {
  await f.attach();
  const { request, files } = setup();
  await f.db.put('media_library', { id: 'fresh' });
  const selected = await folder('new');
  await applyFolderCommand({
    type: 'place',
    folderId: 'new',
    items: [{ kind: 'media', id: 'fresh' }],
    commandId: 'p',
    expectedRevision: selected.revision,
  });
  await syncFolderCatalog(request);
  expect(files.size).toBe(1);
  expect(await [...files.values()][0]!.text()).not.toContain('fresh');
  expect(await readLibraryFolders()).toMatchObject({
    pending: 1,
    placements: [{ folderId: 'new' }],
  });
});

it('flushes pending folder work without changing materials', async () => {
  await f.attach();
  const { request, writes } = setup();
  await updateSyncCheckpointInterval(target.scope, 300000);
  await folder('delayed');
  await syncFolderCatalog(request);
  expect(writes).toHaveLength(0);
  expect(await requestSyncCheckpointFlush(target.scope, target.authorization)).toMatchObject({
    updated: 1,
  });
  await syncFolderCatalog(request);
  expect(writes).toHaveLength(1);
  expect(await f.db.count('media_library')).toBe(0);
});

it('keeps offline and remote renames distinct through refresh and explicit resolution', async () => {
  await f.attach();
  const { request, writes, files } = setup();
  await folder('trips');
  await syncFolderCatalog(request);
  const base = parseFolderBatch(target.scope.spaceId, await files.get(writes[0]!)!.text());
  const first = await readLibraryFolders();
  const original = first.folders[0]!;
  await applyFolderCommand({
    type: 'rename',
    id: original.id,
    name: 'Local',
    expectedRevision: first.revision,
    commandId: 'offline',
  });
  const body = encodeFolderChanges(target.scope.spaceId, [
    {
      edit: {
        type: 'folder',
        id: original.id,
        value: { ...original, name: 'Remote', revision: 'other' },
      },
      parents: [base.digest],
      material: null,
    },
  ])[0]!;
  const other = parseFolderBatch(target.scope.spaceId, body);
  files.set(writes[0]!.replace(base.digest, other.digest), new Blob([body]));
  await syncFolderCatalog({ ...request, publish: false });
  await syncFolderCatalog({ ...request, publish: false });
  const local = await readLibraryFolders();
  expect(local.folders[0]?.name).toBe('Local');
  expect(local.pending).toBe(1);
  await applyFolderCommand({
    type: 'rename',
    id: original.id,
    name: 'Local again',
    expectedRevision: local.revision,
    commandId: 'offline-again',
  });
  await syncFolderCatalog(request);
  const conflict = await readLibraryFolders();
  const both = conflict.conflicts[0]!;
  expect(both.choices.map(({ name }) => name).sort()).toEqual(['Local again', 'Remote']);
  await applyFolderCommand({
    type: 'resolve',
    key: both.key,
    version: other.digest,
    expectedRevision: conflict.revision,
    folderId: null,
    commandId: 'choose',
  });
  await syncFolderCatalog(request);
  const resolved = parseFolderBatch(target.scope.spaceId, await files.get(writes[2]!)!.text());
  expect(resolved.changes[0]?.parents).toEqual(both.choices.map((row) => row.version).sort());
  expect(await readLibraryFolders()).toMatchObject({
    folders: [{ name: 'Remote' }],
    pending: 0,
    conflicts: [],
  });
});

it('keeps unsent folder work during pause and verifies the connection again after resume', async () => {
  await f.attach();
  const { request, writes } = setup();
  const pause = await commandSyncQueue(target.scope, 0, 'pause');
  await folder('paused');
  expect(await syncFolderCatalog(request)).toBeNull();
  await expect(syncFolderCatalog({ ...request, publish: false })).resolves.toBeNull();
  expect(await readLibraryFolders()).toMatchObject({ pending: 1 });
  expect(writes).toEqual([]);
  await commandSyncQueue(target.scope, pause.revision, 'resume');
  request.verifyCurrent.mockRejectedValueOnce(new Error('Workspace changed'));
  await expect(syncFolderCatalog(request)).rejects.toThrow('Workspace changed');
  expect(writes).toEqual([]);
  expect(await readLibraryFolders()).toMatchObject({ incomplete: true, pending: 1 });
  await syncFolderCatalog(request);
  expect(writes).toHaveLength(1);
  expect(await readLibraryFolders()).toMatchObject({ incomplete: false, pending: 0 });
});

it('stops a prepared folder write when the queue is paused during admission', async () => {
  await f.attach();
  const { request, writes } = setup();
  await folder('pictures');
  let revision = 0;
  const remote: SyncRemoteStore = {
    ...request.remote,
    withRequestCheck: (check) => ({
      ...request.remote,
      async write(key, body, signal) {
        const queue = await loadSyncQueue(target.scope);
        revision = (await commandSyncQueue(target.scope, queue.connection.revision, 'pause'))
          .revision;
        await check();
        await request.remote.write(key, body, signal);
      },
    }),
  };
  await expect(syncFolderCatalog({ ...request, remote })).rejects.toThrow();
  expect(writes).toEqual([]);
  expect(await readLibraryFolders()).toMatchObject({ pending: 1 });
  await commandSyncQueue(target.scope, revision, 'resume');
  await syncFolderCatalog(request);
  expect(writes).toHaveLength(1);
  expect(await readLibraryFolders()).toMatchObject({ pending: 0 });
});
