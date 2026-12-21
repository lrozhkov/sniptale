import { deferCheckpointInTransaction, consumeCheckpointInTransaction } from './checkpoints';
import { applyPreparedVideoReviewReplica } from './apply-review';
import { deleteVideoWorkspaceProject } from '../review-workspaces/project-commands';
import { deleteMediaAssetWithProjectCascade } from '../media-library/delete-cascade';
import {
  readVideoWorkspace,
  readVideoWorkspaceOpening,
  saveVideoWorkspaceSnapshot,
} from '../review-workspaces/store';
import { workspace as reviewTemplate } from '../review-workspaces/backup-restore.test-support';
import { materializeVideoWorkspaceProject } from '../review-workspaces/project-metadata';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createVideoProjectEntryWithMediaClip } from '../projects/index.test-support';

import { parseMediaLibraryEntry } from '../media-library/read-guards';

import { createNativeCapture } from './test-support/frozen-snapshot-database';
import { digestCapturedMediaRows } from './freeze';
import { parseSyncCaptureRecord } from './guards';
import { applyCatalogDeletionNative } from './apply-deletion';
import { applyPreparedMediaReplica, loadMediaReplicaPredecessorRef } from './apply-media';

import { createMediaReplicaFixture, type ProjectAssetInput } from './test-support/apply-media';

const io = vi.hoisted(() => ({ database: vi.fn(), read: vi.fn() }));
// These fixtures replace the native database; cached video bytes have their own IDB owner.
vi.mock('../video-preview-cache', async (original) => ({
  ...(await original<typeof import('../video-preview-cache')>()),
  deleteVideoPreviewCacheProjectRecords: vi.fn(async () => ({ removedCount: 0 })),
  deleteVideoPreviewCacheMediaRecords: vi.fn(async () => ({ removedCount: 0 })),
}));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: io.database,
}));
vi.mock('../assets/opfs-store', async (original) => ({
  ...(await original<typeof import('../assets/opfs-store')>()),
  listReadyJournals: async () => [],
}));
vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  completePhysicalDeleteOperation: vi.fn().mockResolvedValue(undefined),
  listReadyJournals: vi.fn().mockResolvedValue([]),
  readAssetFile: io.read,
}));
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('navigator', {});
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const fixture = createMediaReplicaFixture();
  io.database.mockResolvedValue({
    ...fixture.database,
    transaction(stores: string[], mode: string, options?: { durability?: string }) {
      return Object.assign(fixture.database.transaction(stores, mode), {
        durability: options?.durability ?? 'default',
      });
    },
  });
  return fixture;
}

it('applies explicit visibility once and renews the independent-save fence', async () => {
  const f = setup();
  const input = { ...f.input, rows: { ...f.input.rows, savedIndependently: false } };
  const mediaId = input.rows.media.id;
  await applyPreparedMediaReplica(input);
  const initial = parseMediaLibraryEntry(f.table('media_library').get(mediaId));
  expect(initial).toMatchObject({ savedIndependently: false, originalSaveId: expect.any(String) });
  const next = {
    ...input,
    operationId: 'save-independent',
    sourceDigest: 'b'.repeat(64),
    expectedLocalGeneration: 1,
    expectedBasis: [input.operationId],
    rows: { ...input.rows, savedIndependently: true },
  };
  expect(await applyPreparedMediaReplica(next)).toEqual({ status: 'applied', generation: 2 });
  const saved = parseMediaLibraryEntry(f.table('media_library').get(mediaId));
  expect(saved).toMatchObject({ savedIndependently: true, originalSaveId: expect.any(String) });
  expect(saved?.originalSaveId).not.toBe(initial?.originalSaveId);
  expect(await applyPreparedMediaReplica(next)).toEqual({ status: 'duplicate', generation: 2 });
  expect(f.table('media_library').get(mediaId)).toEqual(saved);
  await expect(
    applyPreparedMediaReplica({ ...next, operationId: 'stale-hide', rows: input.rows })
  ).rejects.toThrow('source-changed');
  expect(f.table('media_library').get(mediaId)).toEqual(saved);
});

it('admits a Library source with a real causal head and no outgoing echo', async () => {
  const f = setup();
  expect(await applyPreparedMediaReplica(f.input)).toEqual({ status: 'applied', generation: 1 });
  expect(f.table('media_library').get(f.input.rows.media.id)).toEqual({
    ...parseMediaLibraryEntry(f.input.rows.media),
    originalSaveId: expect.any(String),
  });
  expect(f.table('project_assets').get('source')).toEqual(f.input.rows.projectAsset);
  expect(f.table('asset_refs').get('local-body')).toEqual(f.input.rows.ref);
  expect(f.table('sync_capture').get(f.stateKey)).toMatchObject({
    basis: ['source-op'],
    generation: 1,
    nativeDigest: digestCapturedMediaRows(f.input.rows),
  });
  expect(
    [...f.table('sync_capture').values()].some(
      (row) => parseSyncCaptureRecord(row)?.kind === 'sync-operation'
    )
  ).toBe(false);
  expect([...f.table('asset_owners').values()]).toEqual([
    { assetId: 'local-body', ownerId: 'source', ownerKind: 'project-asset', role: 'body' },
  ]);
});

it('accepts one absent predecessor and refuses a different concurrent operation', async () => {
  const f = setup();
  const second = structuredClone(f.input);
  second.operationId = 'other-op';
  await applyPreparedMediaReplica(f.input);
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(second)).rejects.toThrow('source-changed');
  expect(f.rows).toEqual(before);
});

it('refuses a retained deleted root instead of recreating it', async () => {
  const f = setup();
  f.table('sync_capture').set(f.stateKey, {
    version: 1,
    kind: 'root-state',
    key: f.stateKey,
    createdAt: 1,
    spaceId: 'space',
    rootKind: 'media',
    rootId: f.input.rows.media.id,
    rootKey: f.rootKey,
    generation: 4,
    basis: ['deleted-op'],
  });
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(f.input)).rejects.toThrow('source-changed');
  expect(f.rows).toEqual(before);
});

it('refuses a recreated native source even when its bytes match', async () => {
  const f = setup();
  f.table('project_assets').set('source', f.input.rows.projectAsset);
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(f.input)).rejects.toThrow('source-changed');
  expect(f.rows).toEqual(before);
});

it('rolls source publication and causal receipt back on failure and accepts one retry', async () => {
  const f = setup();
  const before = structuredClone(f.rows);
  f.failReceipt();
  await expect(applyPreparedMediaReplica(f.input)).rejects.toThrow('No space');
  expect(f.rows).toEqual(before);
  f.allowWrites();
  await expect(applyPreparedMediaReplica(f.input)).resolves.toMatchObject({ status: 'applied' });
  await expect(applyPreparedMediaReplica(f.input)).resolves.toMatchObject({ status: 'duplicate' });
});

it('returns an exact receipt duplicate before checking later native changes', async () => {
  const f = setup();
  await applyPreparedMediaReplica(f.input);
  f.table('media_library').delete(f.input.rows.media.id);
  const profile = parseSyncCaptureRecord(f.table('sync_capture').get('profile'));
  if (!profile || profile.kind !== 'profile') throw new Error('Missing test profile');
  f.table('sync_capture').set('profile', { ...profile, enabled: false });
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(f.input)).resolves.toEqual({
    status: 'duplicate',
    generation: 1,
  });
  expect(f.rows).toEqual(before);
  await expect(
    applyPreparedMediaReplica({ ...f.input, sourceDigest: 'c'.repeat(64) })
  ).rejects.toThrow('receipt-conflict');
});

it('refuses a changed connection before publishing a source', async () => {
  const f = setup();
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica({ ...f.input, connectionGeneration: 4 })).rejects.toThrow(
    'profile-changed'
  );
  expect(f.rows).toEqual(before);
});

it.each(['image_workspaces', 'video_workspace_drafts', 'thumbnails'])(
  'refuses orphan %s sidecars',
  async (name) => {
    const f = setup();
    f.table(name).set(f.input.rows.media.id, { aggregateId: f.input.rows.media.id });
    const before = structuredClone(f.rows);
    await expect(applyPreparedMediaReplica(f.input)).rejects.toThrow('source-changed');
    expect(f.rows).toEqual(before);
  }
);

it('refuses a changed physical binding without replacing its ref', async () => {
  const f = setup();
  f.table('asset_refs').set('local-body', { ...f.input.rows.ref, size: 100 });
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(f.input)).rejects.toThrow('source-changed');
  expect(f.rows).toEqual(before);
});

it('refuses mismatched metadata and incomplete nonzero predecessor admission', async () => {
  const f = setup();
  const before = structuredClone(f.rows);
  await expect(
    applyPreparedMediaReplica({ ...f.input, expectedLocalGeneration: 1 })
  ).rejects.toThrow('invalid-input');
  const changed = structuredClone(f.input);
  changed.rows.ref.size++;
  await expect(applyPreparedMediaReplica(changed)).rejects.toThrow('invalid-input');
  expect(f.rows).toEqual(before);
});

function successor(input: ProjectAssetInput, generation = 1) {
  const next = structuredClone(input);
  next.expectedLocalGeneration = generation;
  next.expectedBasis = [input.operationId];
  next.operationId = `${input.operationId}-next`;
  next.sourceDigest = 'd'.repeat(64);
  next.rows.ref.assetId = `${input.rows.ref.assetId}-next`;
  next.rows.ref.location = { kind: 'opfs', objectKey: `objects/${next.rows.ref.assetId}` };
  next.rows.projectAsset.assetId = next.rows.ref.assetId;
  return next;
}

it('replaces an admitted original and retains old bytes shared by another canonical owner', async () => {
  const f = setup();
  await applyPreparedMediaReplica(f.input);
  const shared = {
    assetId: f.input.rows.ref.assetId,
    ownerKind: 'project-asset',
    ownerId: 'other',
    role: 'body',
  };
  f.table('asset_owners').set(JSON.stringify(['project-asset', 'other', 'body']), shared);
  const next = successor(f.input);
  await expect(applyPreparedMediaReplica(next)).resolves.toEqual({
    status: 'applied',
    generation: 2,
  });
  expect(f.table('project_assets').get('source')).toEqual(next.rows.projectAsset);
  expect(f.table('asset_refs').get(f.input.rows.ref.assetId)).toEqual(f.input.rows.ref);
  expect(f.table('sync_capture').get(f.stateKey)).toMatchObject({
    generation: 2,
    basis: [next.operationId],
  });
});

it('refuses a competing update after the first causal revision commits', async () => {
  const f = setup();
  await applyPreparedMediaReplica(f.input);
  const first = successor(f.input);
  const competing = { ...first, operationId: 'competing' };
  await applyPreparedMediaReplica(first);
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(competing)).rejects.toThrow('source-changed');
  expect(f.rows).toEqual(before);
});

it.each(['deletion', 'restore', 'recreation', 'basis', 'enrollment'])(
  'refuses a delayed update after native %s',
  async (change) => {
    const f = setup();
    await applyPreparedMediaReplica(f.input);
    const next = successor(f.input);
    if (change === 'deletion') f.table('media_library').delete(f.input.rows.media.id);
    if (change === 'restore' || change === 'recreation') {
      const state = parseSyncCaptureRecord(f.table('sync_capture').get(f.stateKey));
      if (!state || state.kind !== 'root-state') throw new Error('Missing state');
      f.table('sync_capture').set(f.stateKey, { ...state, generation: 3 });
    }
    if (change === 'basis') next.expectedBasis = ['outside-selected-ancestry'];
    if (change === 'enrollment') next.profileCreatedAt = 2;
    const before = structuredClone(f.rows);
    await expect(applyPreparedMediaReplica(next)).rejects.toThrow();
    expect(f.rows).toEqual(before);
  }
);

it('rolls back a refused causal update and permits exact retry', async () => {
  const f = setup();
  await applyPreparedMediaReplica(f.input);
  const next = successor(f.input);
  const before = structuredClone(f.rows);
  f.failReceipt();
  await expect(applyPreparedMediaReplica(next)).rejects.toThrow('No space');
  expect(f.rows).toEqual(before);
  f.allowWrites();
  await expect(applyPreparedMediaReplica(next)).resolves.toEqual({
    status: 'applied',
    generation: 2,
  });
});

it('replays a receipt after a later revision without replacing the source', async () => {
  const f = setup();
  await applyPreparedMediaReplica(f.input);
  await applyPreparedMediaReplica(successor(f.input));
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(f.input)).resolves.toEqual({
    status: 'duplicate',
    generation: 1,
  });
  expect(f.rows).toEqual(before);
});

it('refuses a changed native source even when generation and basis still match', async () => {
  const f = setup();
  await applyPreparedMediaReplica(f.input);
  f.table('media_library').set(f.input.rows.media.id, {
    ...f.input.rows.media,
    filename: 'local edit.png',
  });
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(successor(f.input))).rejects.toThrow();
  expect(f.rows).toEqual(before);
});

it.each(['native', 'published'] as const)(
  'keeps pending local media changes as conflicts: %s',
  async (phase) => {
    const f = setup();
    await applyPreparedMediaReplica(f.input);
    const capture = createNativeCapture({
      version: 1,
      kind: 'sync-operation',
      key: 'local-change',
      createdAt: 1,
      spaceId: 'space',
      connectionGeneration: 3,
      rootKind: 'media',
      rootId: f.input.rows.media.id,
      rootKey: f.rootKey,
      generation: 1,
      operationId: 'local-change',
      basis: [],
      origin: 'local-edit',
      publicationId: null,
      change: { kind: 'media', rows: f.input.rows },
    });
    const { change: _change, phase: _phase, ...header } = capture;
    f.table('sync_capture').set(
      capture.key,
      phase === 'native'
        ? capture
        : {
            ...header,
            phase: 'published',
            publication: {
              kind: 'verified',
              acceptedAt: 2,
              preparedSha256: 'a'.repeat(64),
              attemptId: '11111111-1111-4111-8111-111111111111',
              recordKey: 'records/local.json',
              recordSha256: 'a'.repeat(64),
            },
            objects: [],
          }
    );
    const before = structuredClone(f.rows);
    if (phase === 'published')
      await expect(applyPreparedMediaReplica(successor(f.input))).resolves.toMatchObject({
        status: 'applied',
      });
    else {
      await expect(loadMediaReplicaPredecessorRef(predecessorInput(f))).rejects.toThrow(
        'source-changed'
      );
      await expect(applyPreparedMediaReplica(successor(f.input))).rejects.toThrow('source-changed');
      expect(f.rows).toEqual(before);
    }
  }
);

it('refuses replacement while a dependent project retains the original source identity', async () => {
  const f = setup();
  await applyPreparedMediaReplica(f.input);
  const project = createVideoProjectEntryWithMediaClip({ id: 'dependent' });
  project.project.assets[0]!.source = { kind: 'library-asset', mediaId: f.input.rows.media.id };
  f.table('video_projects').set(project.id, project);
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(successor(f.input))).rejects.toThrow();
  expect(f.rows).toEqual(before);
});

it.each(['space', 'enrollment'] as const)(
  'refuses first import into a different %s lifetime',
  async (change) => {
    const f = setup();
    const candidate = {
      ...f.input,
      ...(change === 'space' ? { spaceId: 'another-space' } : { profileCreatedAt: 2 }),
    };
    const before = structuredClone(f.rows);
    await expect(applyPreparedMediaReplica(candidate)).rejects.toThrow('profile-changed');
    expect(f.rows).toEqual(before);
  }
);

it('refuses an absent live media predecessor without an explicit graveyard', async () => {
  const f = setup();
  await applyPreparedMediaReplica(f.input);
  f.table('media_library').delete(f.input.rows.media.id);
  f.table('project_assets').delete('source');
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(successor(f.input))).rejects.toThrow();
  expect(f.rows).toEqual(before);
});

it.each(['legacy', 'child', 'sidecar', 'physical-ref', 'pending'] as const)(
  'refuses restoring a deleted media source with conflicting %s evidence',
  async (change) => {
    const f = setup();
    await applyPreparedMediaReplica(f.input);
    await applyCatalogDeletionNative({
      rootKind: 'media',
      rootId: f.input.rows.media.id,
      operationId: 'delete',
      sourceDigest: 'e'.repeat(64),
      spaceId: f.input.spaceId,
      profileCreatedAt: f.input.profileCreatedAt,
      connectionGeneration: f.input.connectionGeneration,
      expectedLocalGeneration: 1,
      expectedBasis: [f.input.operationId],
      expectedWorkspaceRevision: null,
    });
    const restore = successor(f.input, 2);
    restore.expectedBasis = ['delete'];
    if (change === 'legacy') {
      const state = parseSyncCaptureRecord(f.table('sync_capture').get(f.stateKey));
      if (!state || state.kind !== 'root-state') throw new Error('Missing graveyard');
      const { deleted: _deleted, ...legacy } = state;
      f.table('sync_capture').set(f.stateKey, legacy);
    }
    if (change === 'child') f.table('project_assets').set('source', f.input.rows.projectAsset);
    if (change === 'sidecar')
      f.table('image_workspaces').set(f.input.rows.media.id, { authored: true });
    if (change === 'physical-ref')
      f.table('asset_refs').set(restore.rows.ref.assetId, { ...restore.rows.ref, size: 99 });
    if (change === 'pending')
      f.table('sync_capture').set(
        'pending',
        createNativeCapture({
          version: 1,
          kind: 'sync-operation',
          key: 'pending',
          createdAt: 1,
          spaceId: f.input.spaceId,
          connectionGeneration: f.input.connectionGeneration,
          rootKind: 'media',
          rootId: f.input.rows.media.id,
          rootKey: f.rootKey,
          generation: 2,
          operationId: 'pending',
          basis: ['delete'],
          origin: 'local-edit',
          publicationId: null,
          change: { kind: 'tombstone' },
        })
      );
    const before = structuredClone(f.rows);
    await expect(applyPreparedMediaReplica(restore)).rejects.toThrow();
    expect(f.rows).toEqual(before);
  }
);

function predecessorInput(f: ReturnType<typeof setup>) {
  return {
    spaceId: 'space',
    profileCreatedAt: 1,
    connectionGeneration: 3,
    mediaId: f.input.rows.media.id,
    expectedLocalGeneration: 1,
    expectedBasis: [f.input.operationId],
  };
}

it('loads only the exact committed original predecessor without mutation', async () => {
  const f = setup();
  await applyPreparedMediaReplica(f.input);
  const before = structuredClone(f.rows);
  expect(await loadMediaReplicaPredecessorRef(predecessorInput(f))).toEqual(f.input.rows.ref);
  expect(f.rows).toEqual(before);
  await expect(
    loadMediaReplicaPredecessorRef({ ...predecessorInput(f), expectedBasis: ['other-head'] })
  ).rejects.toThrow('source-changed');
  await expect(
    loadMediaReplicaPredecessorRef({ ...predecessorInput(f), profileCreatedAt: 2 })
  ).rejects.toThrow('profile-changed');
  f.table('media_library').set(f.input.rows.media.id, {
    ...f.input.rows.media,
    filename: 'local.png',
  });
  await expect(loadMediaReplicaPredecessorRef(predecessorInput(f))).rejects.toThrow(
    'source-changed'
  );
});

it('keeps a soft Trash original eligible and refuses a delayed metadata predecessor', async () => {
  const f = setup();
  await applyPreparedMediaReplica(f.input);
  const next = {
    ...f.input,
    operationId: 'trashed',
    expectedLocalGeneration: 1,
    expectedBasis: [f.input.operationId],
    rows: {
      ...f.input.rows,
      media: {
        ...f.input.rows.media,
        lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2, trashedAt: 2 },
      },
    },
  };
  const project = createVideoProjectEntryWithMediaClip({ id: 'dependent' });
  project.project.assets[0]!.source = { kind: 'library-asset', mediaId: f.input.rows.media.id };
  f.table('video_projects').set(project.id, project);
  await applyPreparedMediaReplica(next);
  expect(f.table('video_projects').get(project.id)).toEqual(project);
  expect(f.table('asset_refs').size).toBe(1);
  expect(
    await loadMediaReplicaPredecessorRef({
      ...predecessorInput(f),
      expectedLocalGeneration: 2,
      expectedBasis: ['trashed'],
    })
  ).toEqual(f.input.rows.ref);
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica({ ...next, operationId: 'delayed' })).rejects.toThrow(
    'source-changed'
  );
  expect(f.rows).toEqual(before);
});

it.each(['soft Trash', 'permanent deletion'] as const)(
  'fences an unpublished original after remote restoration from %s',
  async (removal) => {
    const f = setup();
    const { input } = f;
    input.rows.media.kind = 'video';
    input.rows.media.mimeType = 'video/webm';
    input.rows.projectAsset.mimeType = 'video/webm';
    input.rows.ref.mimeType = 'video/webm';
    await applyPreparedMediaReplica(input);
    const mediaId = input.rows.media.id;
    const originalSaveId = crypto.randomUUID();
    f.table('media_library').set(mediaId, {
      ...input.rows.media,
      savedIndependently: false,
      originalSaveId,
    });
    const source = {
      duration: 2,
      width: 640,
      height: 360,
      size: input.rows.ref.size,
      mimeType: input.rows.ref.mimeType,
    };
    const projectId = 'project-asset:quick-project:pending';
    const open = () =>
      readVideoWorkspaceOpening({
        aggregateId: projectId,
        sourceMediaId: mediaId,
        expectedSourceAssetId: input.rows.ref.assetId,
        source,
      });
    const opening = await open();
    const next = (operationId: string, basis: string, generation: number, trashedAt?: number) => ({
      ...input,
      operationId,
      expectedLocalGeneration: generation,
      expectedBasis: [basis],
      rows: {
        ...input.rows,
        media: {
          ...input.rows.media,
          filename: 'Updated.webm',
          lifecycle: {
            storageClass: 'library' as const,
            savedAt: 1,
            updatedAt: generation + 2,
            ...(trashedAt === undefined ? {} : { trashedAt }),
          },
        },
      },
    });
    const changed = next('rename', input.operationId, 1);
    await applyPreparedMediaReplica(changed);
    expect(f.table('media_library').get(mediaId)).toMatchObject({
      savedIndependently: false,
      originalSaveId,
    });
    expect((await open()).original).toEqual(opening.original);

    const removalId = 'remote-removal';
    if (removal === 'soft Trash') {
      await applyPreparedMediaReplica(next(removalId, changed.operationId, 2, 4));
    } else {
      await applyCatalogDeletionNative({
        rootKind: 'media',
        rootId: mediaId,
        operationId: removalId,
        sourceDigest: 'e'.repeat(64),
        spaceId: input.spaceId,
        profileCreatedAt: input.profileCreatedAt,
        connectionGeneration: input.connectionGeneration,
        expectedLocalGeneration: 2,
        expectedBasis: [changed.operationId],
        expectedWorkspaceRevision: null,
      });
    }
    const restored = next('restored-video', removalId, 3);
    await applyPreparedMediaReplica(restored);
    const afterRestore = structuredClone(f.rows);
    await expect(applyPreparedMediaReplica(restored)).resolves.toMatchObject({
      status: 'duplicate',
    });
    expect(f.rows).toEqual(afterRestore);
    if (removal === 'soft Trash')
      expect(f.table('media_library').get(mediaId)).toMatchObject({ savedIndependently: false });
    await expect(
      saveVideoWorkspaceSnapshot({
        aggregateId: projectId,
        original: opening.original!,
        expectedRevision: opening.snapshot.workspace.revision,
        expectedDraftRevision: null,
        expectedSourceAssetId: input.rows.ref.assetId,
        workspace: {
          ...opening.snapshot.workspace,
          history: [
            {
              id: 'first',
              at: 1,
              target: 'annotation',
              before: null,
              after: { id: 'first', text: 'First', anchor: { kind: 'point', time: 1 } },
            },
          ],
          cursor: 1,
        },
        draft: null,
      })
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(f.rows).toEqual(afterRestore);
  }
);

async function setupWithIndependentReview(includeLegacy = true) {
  const f = setup();
  f.input.rows.media.kind = 'video';
  f.input.rows.media.mimeType = 'video/webm';
  f.input.rows.projectAsset.mimeType = 'video/webm';
  f.input.rows.ref.mimeType = 'video/webm';
  await applyPreparedMediaReplica(f.input);
  const projects = [
    ...(includeLegacy ? [f.input.rows.media.id] : []),
    'project-asset:quick-project:archive',
  ];
  for (const id of projects) {
    await applyPreparedVideoReviewReplica({
      ...f.input,
      operationId: `review-${id}`,
      expectedWorkspaceRevision: null,
      root: {
        sourceMediaId: f.input.rows.media.id,
        assets: [],
        review: {
          draft: null,
          workspace: materializeVideoWorkspaceProject(
            {
              ...structuredClone(reviewTemplate),
              aggregateId: id,
              sourceAssetId: f.input.rows.ref.assetId,
              history: [],
              cursor: 0,
              ...(id === f.input.rows.media.id ? {} : { sourceMediaId: f.input.rows.media.id }),
            },
            'Review'
          ),
        },
      },
      dependencies: [
        {
          entry: f.input.rows.media,
          ref: f.input.rows.ref,
          expectedGeneration: 1,
          expectedBasis: [f.input.operationId],
        },
      ],
    });
  }
  return f;
}

it.each([false, true])(
  'keeps the source and its remote head on project-only purge when capture is paused: %s',
  async (paused) => {
    const f = await setupWithIndependentReview(false);
    const projectId = 'project-asset:quick-project:archive';
    const media = { ...f.input.rows.media, savedIndependently: false };
    f.table('media_library').set(media.id, media);
    const project = await readVideoWorkspace(projectId);
    expect(project).not.toBeNull();
    const profile = parseSyncCaptureRecord(f.table('sync_capture').get('profile'));
    if (profile?.kind !== 'profile') throw new Error('Missing capture profile');
    const operations = () =>
      [...f.table('sync_capture').values()]
        .map(parseSyncCaptureRecord)
        .filter((record) => record?.kind === 'sync-operation');

    const sourceId = await deleteVideoWorkspaceProject(projectId, project!.workspace.revision);
    expect(sourceId).toBe(media.id);
    expect(await readVideoWorkspace(projectId)).toBeNull();
    expect(operations()).toEqual([
      expect.objectContaining({
        rootKind: 'video-review',
        rootId: projectId,
        change: { kind: 'tombstone' },
      }),
    ]);
    if (paused) f.table('sync_capture').set('profile', { ...profile, enabled: false });
    const before = structuredClone(f.rows);
    await deleteMediaAssetWithProjectCascade(sourceId, [], undefined, true);
    expect(f.rows).toEqual(before);

    f.table('sync_capture').set('profile', profile);
    await deleteMediaAssetWithProjectCascade(sourceId, []);
    expect(f.table('media_library').has(media.id)).toBe(false);
    expect(operations()).toContainEqual(
      expect.objectContaining({
        rootKind: 'media',
        rootId: media.id,
        change: { kind: 'tombstone' },
      })
    );
  }
);

it('reuses and updates an original metadata head without changing independent reviews', async () => {
  const f = await setupWithIndependentReview();
  const native = [
    'video_workspaces',
    'video_workspace_history',
    'video_workspace_drafts',
    'thumbnails',
  ];
  const before = native.map((name) => structuredClone(f.table(name)));
  const admission = {
    spaceId: 'space',
    profileCreatedAt: 1,
    connectionGeneration: 3,
    mediaId: f.input.rows.media.id,
    expectedLocalGeneration: 1,
    expectedBasis: [f.input.operationId],
  };
  expect(await loadMediaReplicaPredecessorRef(admission)).toEqual(f.input.rows.ref);
  const next = {
    ...structuredClone(f.input),
    operationId: 'rename-original',
    expectedLocalGeneration: 1,
    expectedBasis: [f.input.operationId],
  };
  next.rows.media.filename = 'Renamed.webm';
  next.rows.media.tags = ['work'];
  expect(await applyPreparedMediaReplica(next)).toEqual({ status: 'applied', generation: 2 });
  expect(native.map((name) => f.table(name))).toEqual(before);
  expect(f.table('media_library').get(f.input.rows.media.id)).toMatchObject({
    filename: 'Renamed.webm',
    tags: ['work'],
  });
});

it('refuses changed original bytes while a default or archived review retains them', async () => {
  const f = await setupWithIndependentReview();
  const next = {
    ...structuredClone(f.input),
    operationId: 'replace-original',
    expectedLocalGeneration: 1,
    expectedBasis: [f.input.operationId],
  };
  next.rows.ref.assetId = 'replacement-body';
  next.rows.ref.location.objectKey = 'objects/replacement-body';
  next.rows.projectAsset.assetId = next.rows.ref.assetId;
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(next)).rejects.toThrow();
  expect(f.rows).toEqual(before);
});

it('checks authorization before mutation and replays committed results after pause', async () => {
  const f = setup();
  const authorization = { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 };
  f.input.authorization = authorization;
  const connection = {
    version: 1,
    kind: 'sync-connection',
    key: 'connection',
    binding: {
      provider: 'webdav',
      rootUrl: 'https://dav.example.test/root/',
      accountId: 'alice',
      spaceId: 'space',
      profileCreatedAt: 1,
      connectionGeneration: 3,
    },
    identity: authorization,
    phase: 'active',
    updateNonce: null,
    credentialId: '10000000-0000-4000-8000-000000000002',
  };
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(f.input)).rejects.toThrow('admission refused');
  expect(f.rows).toEqual(before);
  f.table('sync_connection').set('connection', connection);
  await expect(applyPreparedMediaReplica(f.input)).resolves.toMatchObject({ status: 'applied' });
  f.table('sync_connection').set('connection', {
    ...connection,
    identity: { ...authorization, revision: 2 },
    phase: 'paused',
  });
  const committed = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(f.input)).resolves.toMatchObject({ status: 'duplicate' });
  expect(f.rows).toEqual(committed);
});

it('refuses a pending checkpoint before the first causal media state', async () => {
  const f = setup();
  const tx = f.database.transaction(['sync_capture'], 'readwrite');
  const pending = await deferCheckpointInTransaction(
    tx,
    { rootKind: 'media', rootId: f.input.rows.media.id },
    2
  );
  await tx.done;
  expect(pending).not.toBeNull();
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(f.input)).rejects.toThrow();
  expect(f.rows).toEqual(before);
  if (!pending) throw new Error('Missing pending checkpoint fixture');
  const consume = f.database.transaction(['sync_capture'], 'readwrite');
  expect(await consumeCheckpointInTransaction(consume, pending)).toBe(true);
  await consume.done;
  await expect(applyPreparedMediaReplica(f.input)).resolves.toMatchObject({ status: 'applied' });
});

it('refuses pending work with unchanged causal generation and native digest', async () => {
  const f = setup();
  await applyPreparedMediaReplica(f.input);
  const next = successor(f.input);
  const tx = f.database.transaction(['sync_capture'], 'readwrite');
  const pending = await deferCheckpointInTransaction(
    tx,
    { rootKind: 'media', rootId: f.input.rows.media.id },
    2
  );
  await tx.done;
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(next)).rejects.toThrow();
  expect(f.rows).toEqual(before);
  if (!pending) throw new Error('Missing pending checkpoint fixture');
  const consume = f.database.transaction(['sync_capture'], 'readwrite');
  expect(await consumeCheckpointInTransaction(consume, pending)).toBe(true);
  await consume.done;
  await expect(applyPreparedMediaReplica(next)).resolves.toMatchObject({ status: 'applied' });
});
