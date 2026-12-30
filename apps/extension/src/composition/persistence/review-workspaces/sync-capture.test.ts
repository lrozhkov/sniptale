import { initDB } from '../infrastructure/indexed-db/core';
import { parseSyncCaptureRecord } from '../sync-capture/guards';
import {
  captureRootCheckpointInTransaction,
  deferEnrolledVideoReviewCheckpointInTransaction,
} from '../sync-capture/capture';
import { updateMediaLibraryEntry } from '../media-library/index.library';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  createReviewWorkspaceStoreFixture,
  fixtureWorkspaceValue,
  replaceLegacyWorkspaceFixture,
} from './store.test-support';
import {
  createMediaLibraryEntry,
  createProjectAssetEntry,
  createProjectExportEntry,
} from '../projects/index.test-support';
import { parseVideoWorkspace } from './parser';
import {
  openVideoWorkspace,
  readVideoWorkspace,
  commitVideoWorkspace,
  createVideoWorkspaceProject,
  duplicateVideoWorkspaceProject,
  saveVideoWorkspaceDraft,
  moveVideoWorkspaceHistory,
  publishVideoWorkspaceDelta,
} from './store';
import { deleteVideoWorkspaceProject, renameVideoWorkspaceProject } from './project-commands';
import { moveStoredItemsToTrash, restoreStoredItemsFromTrash } from '../library-lifecycle/trash';
import type { VideoWorkspaceSnapshot } from './contracts';

const mocks = vi.hoisted(() => ({ db: vi.fn(), writes: Promise.resolve<unknown>(undefined) }));
// These fixtures replace the native database; cached video bytes have their own IDB owner.
vi.mock('../video-preview-cache', async (original) => ({
  ...(await original<typeof import('../video-preview-cache')>()),
  deleteVideoPreviewCacheProjectRecords: vi.fn(async () => ({ removedCount: 0 })),
}));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: mocks.db,
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: (operation: (db: unknown) => Promise<unknown>) => {
    const pending = mocks.writes.then(async () => operation(await mocks.db()));
    mocks.writes = pending.catch(() => undefined);
    return pending;
  },
}));
vi.mock('../infrastructure/mutation-barrier', async (original) => ({
  ...(await original<typeof import('../infrastructure/mutation-barrier')>()),
  runWithDurableAssetLifecycleLock: async (operation: () => Promise<unknown>) => operation(),
}));
vi.mock('../assets/opfs-store', async (original) => ({
  ...(await original<typeof import('../assets/opfs-store')>()),
  listReadyJournals: async () => [],
}));
vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  completePhysicalDeleteOperation: async () => undefined,
}));

let fixture: ReturnType<typeof createReviewWorkspaceStoreFixture>;
let failStore: string | undefined;
let successfulCaptureWrites: number | undefined;
const id = 'project-asset:review-source';
const source = { duration: 2, width: 640, height: 360, size: 6, mimeType: 'video/webm' };
const annotation = { id: 'note', text: 'Saved', anchor: { kind: 'point' as const, time: 1 } };

function table(name: string) {
  const rows = fixture.rows.get(name);
  if (!rows) throw new Error('Missing test store');
  return rows;
}
function captures(rootId?: string) {
  return [...table('sync_capture').values()]
    .filter(isRecord)
    .filter(
      (row) =>
        row['kind'] === 'sync-operation' &&
        row['rootKind'] === 'video-review' &&
        (rootId === undefined || row['rootId'] === rootId)
    );
}
function pendingRecords() {
  return [...table('sync_capture').values()]
    .map(parseSyncCaptureRecord)
    .filter((row) => row?.kind === 'pending-checkpoint');
}
function pending(rootId = id) {
  const selected = pendingRecords().find(
    (row) => row?.rootKind === 'video-review' && row.rootId === rootId
  );
  if (!selected || selected.kind !== 'pending-checkpoint')
    throw new Error('Missing pending Review root.');
  return selected;
}
async function checkpoint(rootId = id) {
  const selected = pending(rootId);
  const db = await initDB();
  const tx = db.transaction([...fixture.rows.keys()], 'readwrite');
  try {
    const captured = await captureRootCheckpointInTransaction(tx, selected, {
      now: selected.dueAt,
    });
    await tx.done;
    if (!captured) throw new Error('Expected due native Review checkpoint.');
    return captured;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* A failed transaction can already be inactive. */
    }
    await tx.done.catch(() => undefined);
    throw error;
  }
}
function current(rootId = id) {
  const workspace = parseVideoWorkspace(fixtureWorkspaceValue(fixture.rows, rootId));
  if (!workspace) throw new Error('Missing native review');
  return workspace;
}
function commit(snapshot: VideoWorkspaceSnapshot, text = 'Saved') {
  return commitVideoWorkspace({
    aggregateId: snapshot.workspace.aggregateId,
    expectedRevision: snapshot.workspace.revision,
    expectedSourceAssetId: snapshot.workspace.sourceAssetId,
    operation: {
      id: `note-${text}`,
      at: 1,
      target: 'annotation',
      before: null,
      after: { ...annotation, text },
    },
  });
}
function create(snapshot: VideoWorkspaceSnapshot, newProjectId: string) {
  return createVideoWorkspaceProject({
    aggregateId: snapshot.workspace.aggregateId,
    expectedRevision: snapshot.workspace.revision,
    expectedSourceAssetId: snapshot.workspace.sourceAssetId,
    expectedGeneration: snapshot.workspace.generation,
    newProjectId,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('chrome', undefined);
  vi.stubGlobal('navigator', {});
  mocks.writes = Promise.resolve();
  failStore = undefined;
  successfulCaptureWrites = undefined;
  fixture = createReviewWorkspaceStoreFixture((store) => {
    if (store === 'sync_capture' && successfulCaptureWrites !== undefined) {
      if (successfulCaptureWrites === 0) return true;
      successfulCaptureWrites--;
    }
    return store === failStore;
  });
  mocks.db.mockResolvedValue(fixture.database);
  table('project_assets').set(
    'review-source',
    createProjectAssetEntry({
      id: 'review-source',
      assetId: 'review-original',
      mimeType: source.mimeType,
      size: source.size,
    })
  );
  table('asset_refs').set('review-original', {
    assetId: 'review-original',
    createdAt: 1,
    mimeType: source.mimeType,
    size: source.size,
    sha256: null,
    location: { kind: 'opfs', objectKey: 'objects/review-original' },
  });
  table('asset_owners').set(JSON.stringify(['project-asset', 'review-source', 'body']), {
    assetId: 'review-original',
    ownerKind: 'project-asset',
    ownerId: 'review-source',
    role: 'body',
  });
  table('media_library').set(
    id,
    createMediaLibraryEntry({
      id,
      kind: 'video',
      mimeType: source.mimeType,
      size: source.size,
      source: { kind: 'project-asset', projectAssetId: 'review-source' },
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    })
  );
  table('sync_capture').set('profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    createdAt: 100,
    enabled: true,
    spaceId: 'review-writer-proof',
    connectionGeneration: 1,
  });
});
afterEach(() => vi.unstubAllGlobals());

it('coalesces accepted opening, content, draft and Undo into one due native checkpoint', async () => {
  const opened = await openVideoWorkspace(id, source, 'review-original');
  const first = pending();
  expect(first.dueAt).toBe(first.createdAt + 300000);
  expect(captures(id)).toHaveLength(0);
  await openVideoWorkspace(id, source, 'review-original');
  expect(pending().dueAt).toBe(first.dueAt);
  const saved = await commit(opened);
  const content = pending();
  const drafted = await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedRevision: saved.workspace.revision,
    expectedSourceAssetId: saved.workspace.sourceAssetId,
    expectedDraftRevision: null,
    annotation: { ...annotation, id: 'draft', text: 'Recovery' },
    before: null,
  });
  expect(drafted.workspace.revision).toBe(saved.workspace.revision);
  expect(pending().revision).not.toBe(content.revision);
  expect(pending().dueAt).toBe(first.dueAt);
  const undone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: drafted.workspace.revision,
    expectedSourceAssetId: drafted.workspace.sourceAssetId,
    direction: 'undo',
  });
  expect(undone.workspace.cursor).toBe(0);
  const boundary = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: undone.workspace.revision,
    expectedSourceAssetId: undone.workspace.sourceAssetId,
    direction: 'undo',
  });
  expect(boundary.workspace.revision).toBe(undone.workspace.revision);
  expect(captures(id)).toHaveLength(0);
  expect(pendingRecords()).toHaveLength(1);
  await checkpoint();
  expect(captures(id)).toHaveLength(1);
  expect(captures(id)[0]).toMatchObject({
    change: {
      kind: 'video-review',
      rows: { review: { workspace: { cursor: 0 }, draft: { annotation: { text: 'Recovery' } } } },
    },
  });
  expect(pendingRecords()).toHaveLength(0);
});

it('serializes parallel native writers and checkpoints only the admitted workspace CAS', async () => {
  const opened = await openVideoWorkspace(id, source);
  const first = pending();
  const result = await Promise.allSettled([commit(opened, 'First'), commit(opened, 'Second')]);
  expect(result.map((entry) => entry.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(current().history).toHaveLength(1);
  expect(captures(id)).toHaveLength(0);
  expect(pendingRecords()).toHaveLength(1);
  expect(pending().revision).not.toBe(first.revision);
  expect(pending().dueAt).toBe(first.dueAt);
  await checkpoint();
  expect(captures(id)).toHaveLength(1);
  expect(captures(id)[0]).toMatchObject({
    change: { rows: { review: { workspace: { history: [{ after: { text: 'First' } }] } } } },
  });
});

it('captures independent creation and replays without changing either checkpoint', async () => {
  const saved = await commit(await openVideoWorkspace(id, source));
  const newProjectId = 'project-asset:quick-project:first';
  const next = await create(saved, newProjectId);
  expect(current(newProjectId).sourceMediaId).toBe(id);
  expect(current().history).toEqual(saved.workspace.history);
  expect(next.workspace.history).toEqual([]);
  expect(table('media_library').has(newProjectId)).toBe(false);
  expect(captures()).toHaveLength(0);
  expect(pendingRecords()).toHaveLength(2);
  const beforeReplay = structuredClone(fixture.rows);
  const replay = await create(saved, newProjectId);
  expect(replay.workspace).toEqual(next.workspace);
  expect(replay).not.toHaveProperty('newProjectCheckpointReceipt');
  expect(replay).not.toHaveProperty('checkpointReceipt');
  expect(fixture.rows).toEqual(beforeReplay);
  await checkpoint(newProjectId);
  await checkpoint(id);
  expect(captures(newProjectId)).toHaveLength(1);
  expect(captures(id)).toHaveLength(1);
});

it('rolls back New native rows and both pending roots after capture failure and retries the command', async () => {
  const opened = await openVideoWorkspace(id, source);
  const before = structuredClone(fixture.rows);
  successfulCaptureWrites = 1;
  const newProjectId = 'project-asset:quick-project:retry';
  await expect(create(opened, newProjectId)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  successfulCaptureWrites = undefined;
  const created = await create(opened, newProjectId);
  expect(created.newProjectCheckpointReceipt?.revision).toBe(pending(newProjectId).revision);
  expect(pendingRecords()).toHaveLength(2);
  expect(captures()).toHaveLength(0);
  await checkpoint(newProjectId);
  expect(captures(newProjectId)).toHaveLength(1);
});

it('defers rename and captures Trash transitions only for the selected independent archive root', async () => {
  const opened = await openVideoWorkspace(id, source);
  const firstId = 'project-asset:quick-project:first';
  const secondId = 'project-asset:quick-project:second';
  const next = await create(opened, firstId);
  await create(next, secondId);
  const untouched = structuredClone(current(secondId));
  const sourceBefore = structuredClone(table('media_library').get(id));
  const first = current(firstId);
  await renameVideoWorkspaceProject(firstId, first.revision, 'Independent name');
  expect(captures(firstId)).toHaveLength(0);
  expect(pending(firstId).rootId).toBe(firstId);
  const otherPending = structuredClone(pending(secondId));
  await moveStoredItemsToTrash(
    [{ kind: 'quick-edit-project', id: firstId, expectedRevision: current(firstId).revision }],
    100
  );
  await restoreStoredItemsFromTrash(
    [{ kind: 'quick-edit-project', id: firstId, expectedRevision: current(firstId).revision }],
    200
  );
  expect(current(firstId).project?.name).toBe('Independent name');
  expect(current(firstId).project?.lifecycle.trashedAt).toBeUndefined();
  expect(current(secondId)).toEqual(untouched);
  expect(table('media_library').get(id)).toEqual(sourceBefore);
  expect(captures(firstId)).toHaveLength(2);
  expect(captures(secondId)).toHaveLength(0);
  expect(pending(secondId)).toEqual(otherPending);
  await checkpoint(secondId);
  expect(captures(secondId)).toHaveLength(1);
});

it('fences a delayed writer after purge and reopening the same default identity', async () => {
  const old = await openVideoWorkspace(id, source);
  const oldPending = pending();
  await deleteVideoWorkspaceProject(id, old.workspace.revision);
  expect(pendingRecords()).toHaveLength(0);
  expect(await readVideoWorkspace(id)).toBeNull();
  const reopened = await openVideoWorkspace(id, source);
  expect(reopened.workspace.revision).toBeGreaterThan(old.workspace.revision);
  const before = structuredClone(fixture.rows);
  await expect(commit(old, 'Delayed')).rejects.toMatchObject({ code: 'conflict' });
  expect(fixture.rows).toEqual(before);
  expect(captures(id)).toHaveLength(1);
  expect(captures(id)[0]).toMatchObject({ change: { kind: 'tombstone' } });
  expect(pending().revision).not.toBe(oldPending.revision);
});

it('refuses replay after the created project was purged', async () => {
  const opened = await openVideoWorkspace(id, source);
  const newProjectId = 'project-asset:quick-project:purged';
  await create(opened, newProjectId);
  await deleteVideoWorkspaceProject(newProjectId, current(newProjectId).revision);
  const before = structuredClone(fixture.rows);
  await expect(create(opened, newProjectId)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  expect(current().revision).toBe(opened.workspace.revision + 1);
});

it('rolls back draft and metadata publication when their capture intent cannot commit', async () => {
  const opened = await openVideoWorkspace(id, source);
  const before = structuredClone(fixture.rows);
  failStore = 'sync_capture';
  await expect(
    saveVideoWorkspaceDraft({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
      expectedDraftRevision: null,
      annotation,
      before: null,
    })
  ).rejects.toThrow();
  await expect(
    renameVideoWorkspaceProject(id, opened.workspace.revision, 'Refused')
  ).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
});

it('refuses unsupported enrolled recording opening atomically and preserves disabled behavior', async () => {
  const before = structuredClone(fixture.rows);
  await expect(
    openVideoWorkspace('recording:beta-v1-recording', { ...source, size: 15 })
  ).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  table('sync_capture').delete('profile');
  const opened = await openVideoWorkspace('recording:beta-v1-recording', { ...source, size: 15 });
  expect(opened.workspace.aggregateId).toBe('recording:beta-v1-recording');
  expect(captures()).toEqual([]);
});

it('defers legacy materialization and rolls back initial opening pending failure', async () => {
  failStore = 'sync_capture';
  const before = structuredClone(fixture.rows);
  await expect(openVideoWorkspace(id, source)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  failStore = undefined;
  const opened = await openVideoWorkspace(id, source);
  const { project: _project, baseline: _baseline, ...legacy } = opened.workspace;
  replaceLegacyWorkspaceFixture(fixture.rows, id, { ...legacy, formatVersion: 1 });
  const materialized = await openVideoWorkspace(id, source);
  expect(materialized.workspace.project).toBeDefined();
  expect(materialized.workspace.formatVersion).toBe(4);
  expect(materialized.storageFormatVersion).toBe(7);
  expect(materialized.workspace.revision).toBeGreaterThan(opened.workspace.revision);
  expect(captures(id)).toHaveLength(0);
  expect(pendingRecords()).toHaveLength(1);
  await checkpoint();
  expect(captures(id)).toHaveLength(1);
});

it('admits only one parallel draft-only writer without advancing the document revision', async () => {
  const opened = await openVideoWorkspace(id, source);
  const request = {
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedDraftRevision: null,
    annotation,
    before: null,
  };
  const result = await Promise.allSettled([
    saveVideoWorkspaceDraft(request),
    saveVideoWorkspaceDraft({
      ...request,
      annotation: { ...annotation, text: 'Competing recovery' },
    }),
  ]);
  expect(result.map((entry) => entry.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(current().revision).toBe(opened.workspace.revision);
  expect(captures(id)).toHaveLength(0);
  expect(pendingRecords()).toHaveLength(1);
  expect((await readVideoWorkspace(id))?.draft?.annotation.text).toBe('Saved');
  await checkpoint();
  expect(captures(id)).toHaveLength(1);
  expect(captures(id)[0]).toMatchObject({
    change: { rows: { review: { draft: { annotation: { text: 'Saved' } } } } },
  });
});

it('keeps three projects independent across creation and explicit checkpoints', async () => {
  const saved = await commit(await openVideoWorkspace(id, source));
  const firstId = 'project-asset:quick-project:from-default';
  await create(saved, firstId);
  const first = await readVideoWorkspace(firstId);
  if (!first) throw new Error('Missing archived review');
  const firstBefore = structuredClone(first);
  const secondId = 'project-asset:quick-project:from-archive';
  await create(first, secondId);
  expect(await readVideoWorkspace(firstId)).toEqual({
    ...firstBefore,
    workspace: { ...firstBefore.workspace, revision: firstBefore.workspace.revision + 1 },
  });
  expect(current(secondId).sourceMediaId).toBe(id);
  expect(current().history).toEqual(saved.workspace.history);
  expect(captures(firstId)).toHaveLength(0);
  expect(captures(secondId)).toHaveLength(0);
  expect(pendingRecords()).toHaveLength(3);
  await checkpoint(firstId);
  await checkpoint(secondId);
  expect(captures(firstId)).toHaveLength(1);
  expect(captures(secondId)).toHaveLength(1);
  expect(captures(id)).toHaveLength(0);
  expect(pending(id).rootId).toBe(id);
});

it('captures original Library metadata without changing its independent review or draft', async () => {
  const opened = await openVideoWorkspace(id, source, 'review-original');
  await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: 'review-original',
    expectedDraftRevision: null,
    annotation,
    before: null,
  });
  const reviewBefore = structuredClone(fixtureWorkspaceValue(fixture.rows, id));
  const draftBefore = structuredClone(table('video_workspace_drafts').get(id));
  const reviewCapturesBefore = structuredClone(captures());
  await updateMediaLibraryEntry(id, { filename: 'Renamed.webm', tags: ['work'] });
  expect(fixtureWorkspaceValue(fixture.rows, id)).toEqual(reviewBefore);
  expect(table('video_workspace_drafts').get(id)).toEqual(draftBefore);
  expect(captures()).toEqual(reviewCapturesBefore);
  expect([...table('sync_capture').values()]).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        rootKind: 'media',
        change: expect.objectContaining({
          kind: 'media',
          rows: expect.objectContaining({
            media: expect.objectContaining({ filename: 'Renamed.webm', tags: ['work'] }),
          }),
        }),
      }),
    ])
  );
});

it('coalesces delta into pending checkpoint, rolls back on capture error, and dedupes ACK replay', async () => {
  const opened = await openVideoWorkspace(id, source, 'review-original');
  expect(opened.workspace.formatVersion).toBe(4);
  expect(opened.storageFormatVersion).toBe(7);
  const firstPending = pending();
  const appendRequest = {
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedDraftRevision: null,
    expectedGeneration: opened.workspace.generation,
    requestToken: 'sync-delta-append-1',
    delta: {
      kind: 'append' as const,
      operation: {
        id: 'delta-note-1',
        at: 2,
        target: 'annotation' as const,
        before: null,
        after: { ...annotation, text: 'Delta saved' },
      },
    },
  };

  failStore = 'sync_capture';
  const beforeFailure = structuredClone(fixture.rows);
  await expect(publishVideoWorkspaceDelta(appendRequest)).rejects.toThrow();
  expect(fixture.rows).toEqual(beforeFailure);

  failStore = undefined;
  const ack = await publishVideoWorkspaceDelta(appendRequest);
  expect(ack.checkpointReceipt?.revision).toBe(pending().revision);
  expect(pending().revision).not.toBe(firstPending.revision);
  expect(pending().dueAt).toBe(firstPending.dueAt);
  expect(captures(id)).toHaveLength(0);
  expect(pendingRecords()).toHaveLength(1);

  const pendingBeforeReplay = structuredClone(pending());
  const replayedAck = await publishVideoWorkspaceDelta(appendRequest);
  expect(replayedAck).toEqual(ack);
  expect(pending()).toEqual(pendingBeforeReplay);

  await checkpoint();
  expect(captures(id)).toHaveLength(1);
  expect(captures(id)[0]).toMatchObject({
    change: {
      kind: 'video-review',
      rows: {
        review: {
          workspace: {
            revision: ack.revision,
            history: [{ id: 'delta-note-1', after: { text: 'Delta saved' } }],
          },
        },
      },
    },
  });
  expect(pendingRecords()).toHaveLength(0);
});

it('guards fast-defer checkpoint to active enrolled or pending roots only and preserves exact receipt', async () => {
  const db = await initDB();
  const tx1 = db.transaction(['sync_capture'], 'readwrite');
  const unenrolledDeferred = await deferEnrolledVideoReviewCheckpointInTransaction(
    tx1 as never,
    id
  );
  await tx1.done;
  expect(unenrolledDeferred).toBe(false);
  expect(pendingRecords()).toHaveLength(0);

  const opened = await openVideoWorkspace(id, source);
  await checkpoint();
  expect(captures(id)).toHaveLength(1);
  expect(pendingRecords()).toHaveLength(0);

  const enrolledAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedDraftRevision: null,
    expectedGeneration: opened.workspace.generation,
    requestToken: 'sync-enrolled-fast-defer-1',
    delta: {
      kind: 'append',
      operation: {
        id: 'enrolled-note-1',
        at: 3,
        target: 'annotation',
        before: null,
        after: { ...annotation, text: 'Enrolled fast defer' },
      },
    },
  });
  expect(enrolledAck.checkpointReceipt?.revision).toBe(pending().revision);
  expect(captures(id)).toHaveLength(1);
  const storedHead = table('video_workspaces').get(id) as Record<string, unknown>;
  expect((storedHead['lastDelta'] as { ack: unknown }).ack).toEqual(enrolledAck);

  // Deleted/tombstoned video-review root-state must never be fast-deferred even with pending row.
  const rootStateEntry = [...table('sync_capture').entries()].find(
    ([, row]) =>
      isRecord(row) &&
      row['kind'] === 'root-state' &&
      row['rootKind'] === 'video-review' &&
      row['rootId'] === id
  );
  if (!rootStateEntry) throw new Error('Expected enrolled video-review root-state');
  const { nativeDigest: _digest, ...tombstoneBase } = rootStateEntry[1] as Record<string, unknown>;
  table('sync_capture').set(rootStateEntry[0], { ...tombstoneBase, deleted: true });
  const pendingBeforeTombstone = structuredClone(pending());
  const tx2 = db.transaction(['sync_capture'], 'readwrite');
  const deletedDeferred = await deferEnrolledVideoReviewCheckpointInTransaction(tx2 as never, id);
  await tx2.done;
  expect(deletedDeferred).toBe(false);
  expect(pending()).toEqual(pendingBeforeTombstone);
});

it('fast-defers delta checkpoints for verified recording and project-export sources', async () => {
  // 1) Recording-backed review source with verified library ownership fast-defers delta.
  const recMediaId = 'recording:sync-rec-1';
  table('recordings').set('sync-rec-1', {
    id: 'sync-rec-1',
    assetId: 'sync-rec-asset',
    filename: 'sync-rec.webm',
    mimeType: source.mimeType,
    size: source.size,
    createdAt: 1,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
  });
  table('asset_refs').set('sync-rec-asset', {
    assetId: 'sync-rec-asset',
    createdAt: 1,
    mimeType: source.mimeType,
    size: source.size,
    sha256: null,
    location: { kind: 'opfs', objectKey: 'objects/sync-rec-asset' },
  });
  table('asset_owners').set(JSON.stringify(['recording', 'sync-rec-1', 'body']), {
    assetId: 'sync-rec-asset',
    ownerKind: 'recording',
    ownerId: 'sync-rec-1',
    role: 'body',
  });
  table('media_library').set(
    recMediaId,
    createMediaLibraryEntry({
      id: recMediaId,
      kind: 'recording',
      filename: 'sync-rec.webm',
      originalFilename: 'sync-rec.webm',
      mimeType: source.mimeType,
      size: source.size,
      source: { kind: 'recording', recordingId: 'sync-rec-1' },
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    })
  );

  const openedRec = await openVideoWorkspace(recMediaId, source, 'sync-rec-asset');
  const recAck = await publishVideoWorkspaceDelta({
    aggregateId: recMediaId,
    expectedRevision: openedRec.workspace.revision,
    expectedSourceAssetId: 'sync-rec-asset',
    expectedDraftRevision: null,
    expectedGeneration: openedRec.workspace.generation,
    requestToken: 'sync-rec-delta-1',
    delta: {
      kind: 'append',
      operation: {
        id: 'rec-note-1',
        at: 2,
        target: 'annotation',
        before: null,
        after: { ...annotation, text: 'Recording delta' },
      },
    },
  });
  expect(recAck.checkpointReceipt?.revision).toBe(pending(recMediaId).revision);
  expect(captures(recMediaId)).toHaveLength(0);

  // 2) Project-export-backed review source with verified library ownership fast-defers delta.
  const expMediaId = 'export:sync-exp-1';
  const expEntry = createProjectExportEntry({
    id: 'sync-exp-1',
    assetId: 'sync-exp-asset',
    projectId: 'proj-sync-1',
    filename: 'sync-exp.webm',
    createdAt: 1,
    size: source.size,
    duration: source.duration,
    width: source.width,
    height: source.height,
    fps: 30,
    mimeType: source.mimeType,
  });
  table('project_exports').set(expEntry.id, expEntry);
  table('asset_refs').set(expEntry.assetId, {
    assetId: expEntry.assetId,
    createdAt: 1,
    mimeType: source.mimeType,
    size: source.size,
    sha256: null,
    location: { kind: 'opfs', objectKey: `objects/${expEntry.assetId}` },
  });
  table('asset_owners').set(JSON.stringify(['project-export', expEntry.id, 'body']), {
    assetId: expEntry.assetId,
    ownerKind: 'project-export',
    ownerId: expEntry.id,
    role: 'body',
  });
  table('media_library').set(
    expMediaId,
    createMediaLibraryEntry({
      id: expMediaId,
      kind: 'export',
      filename: expEntry.filename,
      originalFilename: expEntry.filename,
      mimeType: source.mimeType,
      size: source.size,
      source: { kind: 'project-export', exportId: expEntry.id, projectId: expEntry.projectId },
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    })
  );

  const openedExp = await openVideoWorkspace(expMediaId, source, 'sync-exp-asset');
  const expAck = await publishVideoWorkspaceDelta({
    aggregateId: expMediaId,
    expectedRevision: openedExp.workspace.revision,
    expectedSourceAssetId: 'sync-exp-asset',
    expectedDraftRevision: null,
    expectedGeneration: openedExp.workspace.generation,
    requestToken: 'sync-exp-delta-1',
    delta: {
      kind: 'append',
      operation: {
        id: 'exp-note-1',
        at: 2,
        target: 'annotation',
        before: null,
        after: { ...annotation, text: 'Export delta' },
      },
    },
  });
  expect(expAck.checkpointReceipt?.revision).toBe(pending(expMediaId).revision);
  expect(captures(expMediaId)).toHaveLength(0);
});

it('captures post-commit sync receipt for un-enrolled delta and full-fallback delta', async () => {
  // Open workspace while sync is disabled so no root-state or pending checkpoint exists yet.
  const savedProfile = structuredClone(table('sync_capture').get('profile'));
  table('sync_capture').delete('profile');
  const opened = await openVideoWorkspace(id, source, 'review-original');
  expect(pendingRecords()).toHaveLength(0);

  // Re-enable sync: un-enrolled delta cannot fast-defer and runs post-commit capture instead.
  table('sync_capture').set('profile', savedProfile);
  const unenrolledAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedDraftRevision: null,
    expectedGeneration: opened.workspace.generation,
    requestToken: 'sync-unenrolled-delta-1',
    delta: {
      kind: 'append',
      operation: {
        id: 'unenrolled-note-1',
        at: 2,
        target: 'annotation',
        before: null,
        after: { ...annotation, text: 'Unenrolled delta' },
      },
    },
  });
  expect(unenrolledAck.checkpointReceipt?.revision).toBe(pending(id).revision);
  const headAfterUnenrolled = table('video_workspaces').get(id) as Record<string, unknown>;
  expect((headAfterUnenrolled['lastDelta'] as { ack: unknown }).ack).toEqual(unenrolledAck);

  // Full-fallback cursor jump updates lastDelta.ack with its post-capture checkpointReceipt.
  const fallbackAck = await publishVideoWorkspaceDelta({
    aggregateId: id,
    expectedRevision: unenrolledAck.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedDraftRevision: null,
    expectedGeneration: opened.workspace.generation,
    requestToken: 'sync-fallback-cursor-1',
    delta: { kind: 'cursor', direction: 'start' },
  });
  expect(fallbackAck.cursor).toBe(0);
  expect(fallbackAck.checkpointReceipt?.revision).toBe(pending(id).revision);
  const headAfterFallback = table('video_workspaces').get(id) as Record<string, unknown>;
  expect((headAfterFallback['lastDelta'] as { ack: unknown }).ack).toEqual(fallbackAck);
});

it('enrolls a duplicate once and rolls back if sync capture fails', async () => {
  const saved = await commit(await openVideoWorkspace(id, source));
  const newProjectId = 'project-asset:quick-project:duplicate';
  const duplicate = () =>
    duplicateVideoWorkspaceProject({
      aggregateId: id,
      expectedRevision: saved.workspace.revision,
      expectedGeneration: saved.workspace.generation,
      newProjectId,
    });
  const before = structuredClone(fixture.rows);
  failStore = 'sync_capture';
  await expect(duplicate()).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  failStore = undefined;
  const copied = await duplicate();
  const after = structuredClone(fixture.rows);
  expect((await duplicate()).workspace).toEqual(copied.workspace);
  expect(fixture.rows).toEqual(after);
  expect(pendingRecords()).toHaveLength(2);
  await checkpoint(newProjectId);
  expect(captures(newProjectId)).toHaveLength(1);
  expect(pending().rootId).toBe(id);
});
