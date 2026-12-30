import { deferCheckpointInTransaction } from '../sync-capture/checkpoints';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { betaV1Fixture } from '../infrastructure/indexed-db/fixtures/beta-v1';
import { parseSyncCaptureRecord } from '../sync-capture/guards';
import { captureRootKey, pendingCheckpointKey } from '../sync-capture/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createReviewWorkspaceStoreFixture, fixtureWorkspaceValue } from './store.test-support';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { parseVideoWorkspace } from './parser';
import { acquireAssetResourceSession } from '../assets/resource-sessions';
import { sequenceBackupWorkspace } from './backup-restore.test-support';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import {
  prepareRampWorkspaceStorage,
  materializeAndInspectWorkspaceStorage,
  workspaceStorageHead,
  workspaceStorageRows,
} from './storage-format';
import {
  withReviewWorkspaceUsage,
  reviewWorkspaceUsageKeys,
} from '../media-library/usage-index-keys';
import {
  renameVideoWorkspaceProject,
  setVideoWorkspaceCover,
  deleteVideoWorkspaceProject,
} from './project-commands';
import {
  moveStoredItemsToTrash,
  restoreStoredItemsFromTrash,
  runWithStoredItemLifecycle,
  runWithTrashedStoredItem,
} from '../library-lifecycle/trash';

const mocks = vi.hoisted(() => ({
  db: vi.fn(),
  complete: vi.fn(),
  deleteCache: vi.fn(async () => ({ removedCount: 0 })),
}));
vi.mock('../video-preview-cache', () => ({
  deleteVideoPreviewCacheProjectRecords: mocks.deleteCache,
}));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: mocks.db,
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: async (operation: (db: unknown) => Promise<unknown>) =>
    operation(await mocks.db()),
}));
vi.mock('../infrastructure/mutation-barrier', async (original) => ({
  ...(await original<typeof import('../infrastructure/mutation-barrier')>()),
  runWithDurableAssetLifecycleLock: async (operation: () => Promise<unknown>) => operation(),
}));
vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  completePhysicalDeleteOperation: mocks.complete,
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const id = 'recording:beta-v1-recording';
let fixture: ReturnType<typeof createReviewWorkspaceStoreFixture>;
let fail = false;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('chrome', undefined);
  vi.stubGlobal('navigator', {});
  fail = false;
  fixture = createReviewWorkspaceStoreFixture(() => fail);
  const workspace = parseVideoWorkspace({
    aggregateId: id,
    formatVersion: 3,
    revision: 1,
    cursor: 1,
    sourceAssetId: 'beta-v1-recording-asset',
    source: { duration: 2, width: 640, height: 360, size: 15, mimeType: 'video/webm' },
    history: [
      {
        id: 'op',
        at: 1,
        target: 'annotation',
        before: null,
        after: { id: 'a', text: 'Saved', anchor: { kind: 'point', time: 1 } },
      },
    ],
    advanced: createQuickEditAdvancedState(),
    createdAt: 1,
    updatedAt: 1,
    project: { name: 'Edit', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 } },
  });
  if (!workspace) throw new Error('Invalid project fixture');
  fixture.rows
    .get('video_workspaces')!
    .set(
      id,
      workspaceStorageHead(workspace, withReviewWorkspaceUsage(workspace).usageReferenceKeys)
    );
  for (const row of workspaceStorageRows(workspace))
    fixture.rows.get('video_workspace_history')!.set(JSON.stringify([id, row.ordinal]), row);
  fixture.rows.get('video_workspace_drafts')!.set(id, {
    aggregateId: id,
    revision: 7,
    annotation: { id: 'draft', text: 'Recovery', anchor: { kind: 'point', time: 1 } },
    before: null,
    updatedAt: 1,
  });
  mocks.db.mockResolvedValue(fixture.database);
  mocks.complete.mockResolvedValue(undefined);
});
it('renames with CAS without changing source metadata, history, or recovery', async () => {
  const before = structuredClone(fixture.rows);
  await renameVideoWorkspaceProject(id, 1, ' Renamed ');
  expect(parseVideoWorkspace(fixtureWorkspaceValue(fixture.rows, id))).toMatchObject({
    revision: 2,
    project: { name: 'Renamed' },
  });
  for (const store of [
    'media_library',
    'recordings',
    'video_workspace_history',
    'video_workspace_drafts',
  ])
    expect(fixture.rows.get(store)).toEqual(before.get(store));
  await expect(renameVideoWorkspaceProject(id, 1, 'Stale')).rejects.toMatchObject({
    code: 'conflict',
  });
});
it('moves only the project to Trash and restores it with unchanged history and source', async () => {
  const before = structuredClone(fixture.rows);
  await moveStoredItemsToTrash([{ kind: 'quick-edit-project', id, expectedRevision: 1 }], 100);
  expect(parseVideoWorkspace(fixtureWorkspaceValue(fixture.rows, id))).toMatchObject({
    revision: 2,
    project: { lifecycle: { trashedAt: 100 } },
  });
  await expect(renameVideoWorkspaceProject(id, 2, 'Trashed')).rejects.toMatchObject({
    code: 'conflict',
  });
  await restoreStoredItemsFromTrash([{ kind: 'quick-edit-project', id, expectedRevision: 2 }], 200);
  const restored = parseVideoWorkspace(fixtureWorkspaceValue(fixture.rows, id));
  expect(restored?.revision).toBe(3);
  expect(restored?.project?.lifecycle).not.toHaveProperty('trashedAt');
  for (const store of [
    'media_library',
    'recordings',
    'video_workspace_history',
    'video_workspace_drafts',
    'asset_owners',
    'asset_refs',
  ])
    expect(fixture.rows.get(store)).toEqual(before.get(store));
});
it('purges only project head, history and recovery while preserving the source', async () => {
  const before = structuredClone(fixture.rows);
  await deleteVideoWorkspaceProject(id, 1);
  expect(mocks.deleteCache).toHaveBeenCalledWith(id);
  for (const store of ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'])
    expect(fixture.rows.get(store)?.size).toBe(0);
  for (const store of ['media_library', 'recordings', 'asset_owners', 'asset_refs'])
    expect(fixture.rows.get(store)).toEqual(before.get(store));
  await expect(deleteVideoWorkspaceProject(id, 1)).rejects.toMatchObject({ code: 'invalid' });
  expect(mocks.complete).not.toHaveBeenCalled();
});
it('rejects a stale purge and rolls back metadata failure without consuming recovery', async () => {
  const before = structuredClone(fixture.rows);
  await expect(deleteVideoWorkspaceProject(id, 0)).rejects.toMatchObject({ code: 'conflict' });
  expect(mocks.deleteCache).not.toHaveBeenCalled();
  fail = true;
  await expect(renameVideoWorkspaceProject(id, 1, 'Failure')).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
});

it.each(['committed', 'journal-failure', 'physical-failure'] as const)(
  'journals causal private resources before purge (%s)',
  async (mode) => {
    const workspace = parseVideoWorkspace(fixtureWorkspaceValue(fixture.rows, id));
    if (!workspace) throw new Error('Missing fixture');
    const candidate = parseVideoWorkspace({
      ...workspace,
      advanced: {
        ...workspace.advanced,
        background: {
          enabled: true,
          type: 'image',
          imageFit: 'cover',
          assetId: 'project-asset:private',
          layout: { padding: 8, cornerRadius: 12 },
        },
      },
    });
    if (!candidate) throw new Error('Invalid resource fixture');
    fixture.rows
      .get('video_workspaces')!
      .set(
        id,
        workspaceStorageHead(candidate, withReviewWorkspaceUsage(candidate).usageReferenceKeys)
      );
    for (const row of workspaceStorageRows(candidate))
      fixture.rows.get('video_workspace_history')!.set(JSON.stringify([id, row.ordinal]), row);
    fixture.rows.get('project_assets')!.set('private', {
      id: 'private',
      assetId: 'bytes',
      createdAt: 1,
      size: 3,
      mimeType: 'image/png',
    });
    const before = structuredClone(fixture.rows);
    if (mode === 'journal-failure') fail = true;
    if (mode === 'physical-failure') mocks.complete.mockRejectedValueOnce(new Error('IO'));
    if (mode === 'journal-failure') {
      await expect(deleteVideoWorkspaceProject(id, 1)).rejects.toThrow();
      expect(fixture.rows).toEqual(before);
      expect(mocks.complete).not.toHaveBeenCalled();
      return;
    }
    await deleteVideoWorkspaceProject(id, 1);
    expect(fixture.rows.get('video_workspaces')!.has(id)).toBe(false);
    expect([...fixture.rows.get('asset_operations')!.values()]).toEqual([
      expect.objectContaining({
        privateSources: [{ projectAssetId: 'private', expectedAssetId: 'bytes' }],
      }),
    ]);
    expect(mocks.complete).toHaveBeenCalledOnce();
    expect(fixture.rows.get('project_assets')).toEqual(before.get('project_assets'));
    expect(fixture.rows.get('media_library')).toEqual(before.get('media_library'));
  }
);

it('rejects stale confirmation after restore and rolls back a mixed move before any partial commit', async () => {
  const before = structuredClone(fixture.rows);
  await expect(
    moveStoredItemsToTrash(
      [
        { kind: 'media', id },
        { kind: 'quick-edit-project', id, expectedRevision: 0 },
      ],
      100
    )
  ).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  await moveStoredItemsToTrash([{ kind: 'quick-edit-project', id, expectedRevision: 1 }], 100);
  await restoreStoredItemsFromTrash([{ kind: 'quick-edit-project', id, expectedRevision: 2 }], 200);
  const operation = vi.fn(async () => undefined);
  await expect(
    runWithStoredItemLifecycle(
      { kind: 'quick-edit-project', id, expectedRevision: 2 },
      { updatedAt: 1, trashedAt: 100 },
      operation
    )
  ).rejects.toThrow();
  expect(operation).not.toHaveBeenCalled();
  expect(fixture.rows.get('media_library')).toEqual(before.get('media_library'));
});

it('refuses purge while an old editor can write and permits retry only after its session drains', async () => {
  let readers = 0;
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        _name: string,
        options: { mode: string },
        action: (lock: object | null) => Promise<unknown>
      ) => {
        if (options.mode === 'exclusive') return action(readers ? null : {});
        readers++;
        try {
          return await action({});
        } finally {
          readers--;
        }
      },
    },
  });
  const editor = await acquireAssetResourceSession();
  const before = structuredClone(fixture.rows);
  try {
    await expect(deleteVideoWorkspaceProject(id, 1)).rejects.toMatchObject({ code: 'conflict' });
    expect(fixture.rows).toEqual(before);
    expect(mocks.complete).not.toHaveBeenCalled();
  } finally {
    await editor.release();
  }
  await deleteVideoWorkspaceProject(id, 1);
  expect(fixture.rows.get('video_workspaces')!.has(id)).toBe(false);
  expect(fixture.rows.get('media_library')).toEqual(before.get('media_library'));
});

it('refuses project purge without native session coordination in the extension', async () => {
  vi.stubGlobal('chrome', {});
  const before = structuredClone(fixture.rows);
  await expect(deleteVideoWorkspaceProject(id, 1)).rejects.toMatchObject({ code: 'conflict' });
  expect(fixture.rows).toEqual(before);
});

it('defers Review rename but immediately captures Trash and restore with matching pending revisions', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(10);
  const captureStore = fixture.rows.get('sync_capture')!;
  captureStore.set('profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    enabled: true,
    createdAt: 1,
    spaceId: 'review-lifecycle',
    connectionGeneration: 1,
    checkpointIntervalMs: 300000,
  });
  const ref = structuredClone(betaV1Fixture.records.asset_refs[0]);
  fixture.rows.get('asset_refs')!.set(ref.assetId, ref);
  const owner = structuredClone(betaV1Fixture.records.asset_owners[0]);
  fixture.rows
    .get('asset_owners')!
    .set(JSON.stringify([owner.ownerKind, owner.ownerId, owner.role]), owner);
  const retained = structuredClone(fixture.rows);
  await renameVideoWorkspaceProject(id, 1, 'Latest rename');
  const rootKey = captureRootKey('review-lifecycle', 'video-review', id);
  const key = pendingCheckpointKey(rootKey);
  // Transactions replace the fixture maps; read fresh authority after each operation.
  const getPending = () => parseSyncCaptureRecord(fixture.rows.get('sync_capture')!.get(key));
  const firstPending = getPending();
  expect(firstPending).toMatchObject({ kind: 'pending-checkpoint', rootId: id });
  expect(parseVideoWorkspace(fixtureWorkspaceValue(fixture.rows, id))).toMatchObject({
    revision: 2,
    project: { name: 'Latest rename' },
  });
  expect(
    [...fixture.rows.get('sync_capture')!.values()]
      .map(parseSyncCaptureRecord)
      .filter((row) => row?.kind === 'sync-operation')
  ).toHaveLength(0);
  const beforeRefusal = structuredClone(fixture.rows);
  fail = true;
  await expect(
    moveStoredItemsToTrash([{ kind: 'quick-edit-project', id, expectedRevision: 2 }], 100)
  ).rejects.toThrow();
  expect(fixture.rows).toEqual(beforeRefusal);
  fail = false;
  await moveStoredItemsToTrash([{ kind: 'quick-edit-project', id, expectedRevision: 2 }], 100);
  expect(getPending()).toBeNull();
  const reviewCaptures = () =>
    [...fixture.rows.get('sync_capture')!.values()]
      .map(parseSyncCaptureRecord)
      .filter((row) => row?.kind === 'sync-operation' && row.rootKind === 'video-review');
  expect(reviewCaptures()).toHaveLength(1);
  expect(reviewCaptures()[0]).toMatchObject({
    generation: 1,
    change: {
      kind: 'video-review',
      rows: {
        review: {
          workspace: {
            revision: 3,
            project: { name: 'Latest rename', lifecycle: { trashedAt: 100 } },
          },
        },
      },
    },
  });
  if (!firstPending || firstPending.kind !== 'pending-checkpoint')
    throw new Error('Missing pending revision');
  fixture.rows.get('sync_capture')!.set(key, { ...firstPending, revision: crypto.randomUUID() });
  const sourceBefore = [...fixture.rows.get('sync_capture')!.values()]
    .map(parseSyncCaptureRecord)
    .find((row) => row?.kind === 'sync-operation' && row.rootKind === 'media');
  if (!sourceBefore || sourceBefore.kind !== 'sync-operation')
    throw new Error('Missing unpublished review source');
  const media = parseMediaLibraryEntry(fixture.rows.get('media_library')!.get(id));
  if (!media) throw new Error('Missing native review source');
  const editedSource = { ...media, tags: ['edited-before-restore'] };
  fixture.rows.get('media_library')!.set(id, editedSource);
  retained.get('media_library')!.set(id, editedSource);
  const pendingSource = fixture.database.transaction(['sync_capture'], 'readwrite');
  await deferCheckpointInTransaction(pendingSource, { rootKind: 'media', rootId: id }, 100);
  await pendingSource.done;
  await restoreStoredItemsFromTrash([{ kind: 'quick-edit-project', id, expectedRevision: 3 }], 200);
  expect(getPending()).toBeNull();
  expect(reviewCaptures()).toHaveLength(2);
  expect(reviewCaptures()[1]).toMatchObject({
    generation: 2,
    change: {
      kind: 'video-review',
      rows: { review: { workspace: { revision: 4, project: { lifecycle: { updatedAt: 200 } } } } },
    },
  });
  const sourceAfter = [...fixture.rows.get('sync_capture')!.values()]
    .map(parseSyncCaptureRecord)
    .find(
      (row) =>
        row?.kind === 'sync-operation' &&
        row.rootKind === 'media' &&
        row.generation === sourceBefore.generation + 1
    );
  expect(sourceAfter).toMatchObject({
    basis: [sourceBefore.operationId],
    change: { rows: { media: { tags: ['edited-before-restore'] } } },
  });
  expect(fixture.rows.get('sync_capture')!.get(sourceBefore.key)).toEqual(sourceBefore);
  expect(
    fixture.rows
      .get('sync_capture')!
      .has(pendingCheckpointKey(captureRootKey('review-lifecycle', 'media', id)))
  ).toBe(false);
  const restored = parseVideoWorkspace(fixtureWorkspaceValue(fixture.rows, id));
  if (!restored) throw new Error('Expected restored review');
  expect(restored.project?.lifecycle).not.toHaveProperty('trashedAt');
  for (const store of [
    'media_library',
    'recordings',
    'video_workspace_history',
    'video_workspace_drafts',
    'asset_refs',
  ])
    expect(fixture.rows.get(store)).toEqual(retained.get(store));
});

it('preserves the review if cache erasure fails and allows an exact retry', async () => {
  const before = structuredClone(fixture.rows);
  mocks.deleteCache.mockRejectedValueOnce(new Error('cache unavailable'));
  await expect(deleteVideoWorkspaceProject(id, 1)).rejects.toThrow('cache unavailable');
  expect(fixture.rows).toEqual(before);
  await deleteVideoWorkspaceProject(id, 1);
  expect(fixture.rows.get('video_workspaces')!.has(id)).toBe(false);
});

function storedRampProject() {
  const workspace = sequenceBackupWorkspace(2);
  if (!workspace.baseline) throw new Error('Missing fixture baseline');
  const background = {
    enabled: true,
    type: 'image',
    imageFit: 'cover',
    assetId: 'project-asset:private',
    layout: { padding: 8, cornerRadius: 12 },
  } as const;
  const snapshot = prepareRampWorkspaceStorage(
    {
      ...workspace,
      formatVersion: 7,
      advanced: { ...workspace.advanced, background },
      baseline: {
        ...workspace.baseline,
        advancedContent: { ...workspace.baseline.advancedContent, background },
      },
    },
    reviewWorkspaceUsageKeys
  );
  if (!snapshot) throw new Error('Invalid fixture');
  const { head, rows } = snapshot;
  const project = head.aggregateId;
  const heads = fixture.rows.get('video_workspaces')!;
  const history = fixture.rows.get('video_workspace_history')!;
  heads.set(project, head);
  for (const row of rows) history.set(JSON.stringify([project, row.ordinal]), row);
  fixture.rows.get('video_workspace_drafts')!.set(project, {
    aggregateId: project,
    revision: 2,
    annotation: { id: 'memo', text: 'Recover', anchor: { kind: 'point', time: 18 } },
    before: null,
    updatedAt: 2,
  });
  fixture.rows.get('project_assets')!.set('private', {
    id: 'private',
    assetId: 'bytes',
    createdAt: 1,
    size: 3,
    mimeType: 'image/png',
  });
  const guard = { reader: readSpeedRamps, expectedGeneration: head.generation } as const;
  return {
    project,
    head,
    heads,
    guard,
    read: () =>
      materializeAndInspectWorkspaceStorage(
        fixture.rows.get('video_workspaces')!.get(project),
        rows.map((row) =>
          fixture.rows.get('video_workspace_history')!.get(JSON.stringify([project, row.ordinal]))
        ),
        readSpeedRamps
      ).inspected?.workspace,
  };
}

it('keeps ramp history and recovery through metadata changes and restoration', async () => {
  const { project, head, guard, read } = storedRampProject();
  const version = head.revision;
  const before = structuredClone(fixture.rows);
  const rename = (revision: number) =>
    renameVideoWorkspaceProject(project, revision, '  Cut  ', guard);
  await expect(renameVideoWorkspaceProject(project, version, 'Legacy')).rejects.toMatchObject({
    code: 'invalid',
  });
  await expect(
    renameVideoWorkspaceProject(project, version, 'Stale', {
      ...guard,
      expectedGeneration: 'other',
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(fixture.rows).toEqual(before);
  await rename(version);
  const cover = new Blob(['cover'], { type: 'image/png' });
  await setVideoWorkspaceCover(project, version + 1, cover, guard);
  expect(fixture.rows.get('thumbnails')!.get(project)).toMatchObject({
    assetId: project,
    blob: { size: cover.size },
  });
  const target = {
    kind: 'quick-edit-project',
    id: project,
    expectedRevision: version + 2,
    ramp: guard,
  } as const;
  await moveStoredItemsToTrash([target], 50);
  await expect(rename(version + 3)).rejects.toMatchObject({ code: 'conflict' });
  const at = read()?.project?.lifecycle.trashedAt;
  if (at === undefined) throw new Error('Not in Trash');
  const inTrash = { ...target, expectedRevision: version + 3 };
  await expect(runWithTrashedStoredItem(inTrash, at, async () => true)).resolves.toBe(true);
  await restoreStoredItemsFromTrash([inTrash], at + 1);
  const restored = read();
  expect(restored).toMatchObject({
    formatVersion: 7,
    revision: version + 4,
    project: { name: 'Cut' },
  });
  expect(restored?.project?.lifecycle).not.toHaveProperty('trashedAt');
  expect(restored?.generation).not.toEqual(guard.expectedGeneration);
  await expect(rename(version + 4)).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    runWithStoredItemLifecycle(inTrash, { updatedAt: at, trashedAt: at }, async () => true)
  ).rejects.toThrow();
  for (const store of [
    'video_workspace_history',
    'video_workspace_drafts',
    'project_assets',
    'media_library',
  ])
    expect(fixture.rows.get(store)).toEqual(before.get(store));
});

it('purges only the confirmed ramp lifetime after checking live state', async () => {
  const { project, head, heads, guard } = storedRampProject();
  const purge = () => deleteVideoWorkspaceProject(project, head.revision, guard);
  const capture = fixture.rows.get('sync_capture')!;
  capture.set('profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    enabled: true,
    createdAt: 1,
    spaceId: 'test',
    connectionGeneration: 1,
  });
  await expect(
    deleteVideoWorkspaceProject(project, head.revision, { ...guard, expectedGeneration: 'stale' })
  ).rejects.toMatchObject({ code: 'conflict' });
  capture.delete('profile');
  await expect(deleteVideoWorkspaceProject(project, head.revision)).rejects.toThrow();
  expect(mocks.deleteCache).not.toHaveBeenCalled();
  mocks.deleteCache.mockImplementationOnce(async () => {
    heads.set(project, { ...head, generation: 'replacement' });
    return { removedCount: 0 };
  });
  await expect(purge()).rejects.toMatchObject({ code: 'conflict' });
  expect(heads.get(project)).toMatchObject({ generation: 'replacement' });
  heads.set(project, head);
  const before = structuredClone(fixture.rows);
  fail = true;
  await expect(purge()).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  fail = false;
  expect(await purge()).toBe('project-asset:two');
  expect(fixture.rows.get('video_workspaces')!.has(project)).toBe(false);
  expect(fixture.rows.get('video_workspace_drafts')!.has(project)).toBe(false);
  expect(fixture.rows.get('video_workspaces')!.get(id)).toEqual(
    before.get('video_workspaces')!.get(id)
  );
  expect(fixture.rows.get('media_library')).toEqual(before.get('media_library'));
  expect([...fixture.rows.get('asset_operations')!.values()]).toEqual([
    expect.objectContaining({
      privateSources: [{ projectAssetId: 'private', expectedAssetId: 'bytes' }],
    }),
  ]);
  expect(mocks.complete).toHaveBeenCalledOnce();
});

it('requires explicit generation evidence and intact recovery before ramp metadata writes', async () => {
  const { project, head, heads, guard } = storedRampProject();
  const { generation: _generation, ...ungenerated } = head;
  heads.set(project, ungenerated);
  const known = { ...guard, expectedGeneration: undefined };
  const missing = { ...known };
  Reflect.deleteProperty(missing, 'expectedGeneration');
  const foreign = { ...known };
  Object.defineProperty(foreign, 'reader', { value: Symbol('readSpeedRamps') });
  const rename = (access: typeof guard) =>
    renameVideoWorkspaceProject(project, head.revision, 'Rename', access);
  const before = structuredClone(fixture.rows);
  await expect(rename(missing)).rejects.toMatchObject({ code: 'invalid' });
  await expect(rename(foreign)).rejects.toMatchObject({ code: 'invalid' });
  await expect(rename(guard)).rejects.toMatchObject({ code: 'conflict' });
  expect(fixture.rows).toEqual(before);
  const drafts = fixture.rows.get('video_workspace_drafts')!;
  const draft = drafts.get(project);
  drafts.set(project, drafts.get(id));
  await expect(rename(known)).rejects.toMatchObject({ code: 'invalid' });
  expect(heads.get(project)).toEqual(ungenerated);
  drafts.set(project, draft);
  // A mutation of the caller's guard after submission cannot select a different generation.
  const pending = rename(known);
  Object.assign(known, { expectedGeneration: 'other' });
  await pending;
  expect(fixture.rows.get('video_workspaces')!.get(project)).toMatchObject({
    formatVersion: 10,
    project: { name: 'Rename' },
  });
});
