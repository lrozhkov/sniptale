import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { folderItemKey, indexFolders } from '../../../features/media-hub/folders/model';
import {
  appendCommittedArchiveRootInTransaction,
  beginArchiveRestoreRoot,
  createArchiveRestoreSession,
  readArchiveRestoreSession,
  type ArchiveRestoreSession,
} from '../assets';
import {
  ASSET_OPERATIONS_STORE,
  DB_VERSION,
  LIBRARY_FOLDER_STATE_STORE,
  MEDIA_LIBRARY_STORE,
  SCENARIO_EXPORTS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { withIndexedRowProjections } from '../infrastructure/indexed-db/indexed-row-projections';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import { handleDatabaseUpgrade } from '../infrastructure/indexed-db/upgrade/core';
import { installPersistenceLockManagerForTests } from '../infrastructure/mutation-barrier';
import { createMediaLibraryEntry } from '../projects/index.test-support';
import { applyFolderCommand, readLibraryFolders } from './commands';
import * as store from './store';
import {
  prepareArchivePlacements,
  publishArchivePlacements,
  restoreArchiveFolders,
  type ArchiveFolderRestore,
} from './restore';

let database: IDBPDatabase;
let databaseName: string;
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: async () => database,
}));
vi.mock('../../../features/media-hub/events', () => ({ publishMediaHubLibraryChanged: vi.fn() }));

beforeEach(async () => {
  installPersistenceLockManagerForTests({
    request: async (_name, _options, operation) => operation({}),
  });
  databaseName = 'restore-folders-' + crypto.randomUUID();
  database = withIndexedRowProjections(
    await openDB(databaseName, DB_VERSION, { upgrade: handleDatabaseUpgrade })
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  database.close();
  await deleteDB(databaseName);
  installPersistenceLockManagerForTests(null);
});

const file = { kind: 'media' as const, id: 'asset' };
const members = new Set([folderItemKey(file)]);
const section = {
  scope: 'all' as const,
  folders: [
    { tree: 'files' as const, id: 'child', parentId: 'parent', name: 'Reports' },
    { tree: 'files' as const, id: 'parent', parentId: null, name: 'Photos' },
    { tree: 'projects' as const, id: 'project', parentId: null, name: 'Photos' },
  ],
  placements: [{ item: file, folderId: 'child' }],
};
const entry = createMediaLibraryEntry({
  id: file.id,
  kind: 'screenshot',
  source: { kind: 'screenshot' },
});

function session(strategy: ArchiveRestoreSession['strategy']) {
  return createArchiveRestoreSession({ archiveFingerprint: 'a'.repeat(64), strategy });
}

async function createLocal() {
  const { revision } = await readLibraryFolders();
  await applyFolderCommand({
    type: 'create',
    id: 'local',
    name: 'Photos',
    parentId: null,
    tree: 'files',
    expectedRevision: revision,
    commandId: 'new-local',
  });
  await database.put(MEDIA_LIBRARY_STORE, entry);
}

async function move(folderId: string | null) {
  const { revision } = await readLibraryFolders();
  return applyFolderCommand({
    type: 'place',
    folderId,
    items: [file],
    commandId: crypto.randomUUID(),
    expectedRevision: revision,
  });
}

async function publish(active: ArchiveRestoreSession, mapping?: ArchiveFolderRestore) {
  const rootKey = 'media:library-item:' + file.id;
  const target = active.strategy === 'duplicate' ? { ...file, id: 'copy' } : file;
  await beginArchiveRestoreRoot(active.operationId, rootKey);
  const tx = database.transaction(
    [...store.FOLDER_STORES, ASSET_OPERATIONS_STORE, MEDIA_LIBRARY_STORE],
    'readwrite'
  );
  try {
    const planned = await prepareArchivePlacements(tx, active.strategy, mapping, [
      { source: file, target },
    ]);
    const media = tx.objectStore(MEDIA_LIBRARY_STORE);
    if (active.strategy === 'replace') await media.delete(file.id);
    await media.put({ ...entry, id: target.id });
    await appendCommittedArchiveRootInTransaction(
      tx.objectStore(ASSET_OPERATIONS_STORE),
      active.operationId,
      { rootKey, targetRootId: target.id }
    );
    await publishArchivePlacements(tx, planned);
    await tx.done;
  } catch (error) {
    return abortIndexedDbMutation(tx, error);
  }
}

it('reuses folder mappings across competing resumptions', async () => {
  await createLocal();
  await move('local');
  const active = await session('duplicate');
  const write = store.writeFolderChanges;
  const pending: { competing?: Promise<ArchiveFolderRestore> } = {};
  vi.spyOn(store, 'writeFolderChanges').mockImplementationOnce(async (...args) => {
    const changes = await write(...args);
    // Queue the second transaction after the tree write and before the first session checkpoint.
    pending.competing = restoreArchiveFolders(active, section, members);
    return changes;
  });
  const first = await restoreArchiveFolders(active, section, members);
  expect((await pending.competing)?.identities).toEqual(first.identities);
  expect(store.writeFolderChanges).toHaveBeenCalledOnce();
  await publish(active, first);
  const snapshot = await readLibraryFolders();
  expect(snapshot.folders).toHaveLength(4);
  const index = indexFolders(snapshot);
  expect(index.location(file)).toBe('local');
  expect(index.path(index.location({ ...file, id: 'copy' })).map((row) => row.name)).toEqual([
    'Photos (2)',
    'Reports',
  ]);
  expect(index.children('projects', null).map((row) => row.name)).toEqual(['Photos']);
});

it('retries an aborted folder transaction without partial state', async () => {
  const active = await session('skip');
  const write = store.writeFolderChanges;
  vi.spyOn(store, 'writeFolderChanges').mockImplementationOnce(async (...args) => {
    await write(...args);
    throw new Error('injected session failure');
  });
  await expect(restoreArchiveFolders(active, section, members)).rejects.toThrow(
    'injected session failure'
  );
  expect((await readLibraryFolders()).folders).toEqual([]);
  expect(await database.count(LIBRARY_FOLDER_STATE_STORE)).toBe(0);
  expect((await readArchiveRestoreSession(active.operationId))?.childIdMap).toEqual({});
  const mapping = await restoreArchiveFolders(active, section, members);
  expect((await readLibraryFolders()).folders).toHaveLength(3);
  expect((await readArchiveRestoreSession(active.operationId))?.childIdMap).toEqual(
    mapping.identities
  );
});

it('preserves newer moves and recreated identities after a committed root', async () => {
  await createLocal();
  const active = await session('replace');
  const mapping = await restoreArchiveFolders(active, section, members);
  await move('local');
  await publish(active, mapping);
  expect(indexFolders(await readLibraryFolders()).location(file)).toBe('local');
  const newer = await move(mapping.identities['library-folder:parent']!);
  await restoreArchiveFolders(active, section, members);
  expect((await readLibraryFolders()).placements).toEqual(newer.placements);
  await database.delete(MEDIA_LIBRARY_STORE, file.id);
  await database.put(MEDIA_LIBRARY_STORE, { ...entry, createdAt: 2, updatedAt: 2 });
  await restoreArchiveFolders(active, section, members);
  expect((await readLibraryFolders()).placements).toEqual([]);
});

it('uses the nearest surviving ancestor when the chosen folder was deleted during a pause', async () => {
  const active = await session('skip');
  const mapping = await restoreArchiveFolders(active, section, members);
  const { revision } = await readLibraryFolders();
  await applyFolderCommand({
    type: 'delete',
    id: mapping.identities['library-folder:child']!,
    expectedRevision: revision,
    commandId: 'deleted',
  });
  const resumed = await restoreArchiveFolders(active, section, members);
  await publish(active, resumed);
  const snapshot = await readLibraryFolders();
  expect(snapshot.folders).toHaveLength(2);
  expect(indexFolders(snapshot).location(file)).toBe(mapping.identities['library-folder:parent']);
  const repeated = await restoreArchiveFolders(await session('skip'), section, members);
  expect(repeated.identities['library-folder:parent']).toBe(
    mapping.identities['library-folder:parent']
  );
  expect(repeated.identities['library-folder:child']).not.toBe(
    mapping.identities['library-folder:child']
  );
  expect((await readLibraryFolders()).folders).toHaveLength(3);
});

it.each(['legacy', 'selected dependency', 'all', 'selected target'] as const)(
  'only replaces the location of confirmed targets (%s)',
  async (mode) => {
    await createLocal();
    await move('local');
    const active = await session('replace');
    const mapping =
      mode === 'legacy'
        ? undefined
        : await restoreArchiveFolders(
            active,
            {
              ...section,
              scope: mode === 'all' ? 'all' : 'selected',
              placements: mode === 'selected target' ? section.placements : [],
            },
            members
          );
    await publish(active, mapping);
    const found = indexFolders(await readLibraryFolders()).location(file);
    if (mode === 'all') expect(found).toBeNull();
    else if (mode === 'selected target')
      expect(found).toBe(mapping?.identities['library-folder:child']);
    else expect(found).toBe('local');
  }
);

it('rolls back the root and its checkpoint if a child belongs to a different project', async () => {
  const active = await session('skip');
  const rootKey = 'scenario-project:guide';
  await beginArchiveRestoreRoot(active.operationId, rootKey);
  const tx = database.transaction(
    [...store.FOLDER_STORES, ASSET_OPERATIONS_STORE, SCENARIO_EXPORTS_STORE],
    'readwrite'
  );
  const commit = async () => {
    try {
      await tx.objectStore(SCENARIO_EXPORTS_STORE).put({ id: 'one', projectId: 'other' });
      await appendCommittedArchiveRootInTransaction(
        tx.objectStore(ASSET_OPERATIONS_STORE),
        active.operationId,
        { rootKey, targetRootId: 'guide' }
      );
      await publishArchivePlacements(tx, [
        { item: { kind: 'scenario-export', id: 'one', projectId: 'guide' }, folderId: null },
      ]);
      await tx.done;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  };
  await expect(commit()).rejects.toThrow('stale');
  expect(await database.count(SCENARIO_EXPORTS_STORE)).toBe(0);
  expect(await readArchiveRestoreSession(active.operationId)).toMatchObject({
    committedRoots: [],
    currentRoot: rootKey,
    status: 'pending',
  });
});
