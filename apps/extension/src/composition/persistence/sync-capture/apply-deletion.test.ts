import { digestImageProjectSnapshot } from './image-snapshot';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { deferCheckpointInTransaction, consumeCheckpointInTransaction } from './checkpoints';
import type { PreparedVideoReviewReplicaRoot } from './prepared-review';
import { reviewAdvancedContentBaseline } from '../../../features/video/review/document';
import { SpeedRamp } from '../../../features/video/review/speed-ramp';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { readArchiveSnapshot } from '../review-workspaces/backup-restore';
import { updateQuickEditBackground } from '../../../features/video/review/advanced/background';
import { applyPreparedVideoReviewReplica } from './apply-review';
import {
  workspace as reviewTemplate,
  annotation,
} from '../review-workspaces/backup-restore.test-support';
import { materializeVideoWorkspaceProject } from '../review-workspaces/project-metadata';
import { parseVideoWorkspace } from '../review-workspaces/parser';
import { fixtureWorkspaceValue } from '../review-workspaces/store.test-support';
import { commitVideoWorkspace } from '../review-workspaces/store';
import {
  isPersistenceMutationTransitionHeld,
  runWithPersistentDataErasureBarrier,
} from '../infrastructure/mutation-barrier';
import { beforeEach, expect, it, vi } from 'vitest';
import { createReviewWorkspaceStoreFixture } from '../review-workspaces/store.test-support';
import {
  createMediaLibraryEntry,
  createVideoProjectEntryWithMediaClip,
} from '../projects/index.test-support';
import { applyPreparedMediaReplica } from './apply-media';
import { applyPreparedVideoProjectRevision } from './apply-video-project';
import { captureRootKey } from './contracts';
import { digestCapturedMediaRows } from './freeze';
import { parseSyncCaptureRecord } from './guards';
import { applyCatalogDeletionNative, type ApplyCatalogDeletionInput } from './apply-deletion';

const io = vi.hoisted(() => ({
  database: vi.fn(),
  journals: vi.fn(),
  cleanup: vi.fn(),
  afterResource: vi.fn(),
  deleteCache: vi.fn(async () => ({ removedCount: 0 })),
  busy: false,
}));
vi.mock('../video-preview-cache', () => ({
  deleteVideoPreviewCacheProjectRecords: io.deleteCache,
  deleteVideoPreviewCacheMediaRecords: io.deleteCache,
}));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: io.database,
}));
vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  listReadyJournals: io.journals,
  completePhysicalDeleteOperation: io.cleanup,
}));
vi.mock('../assets/resource-sessions', async (original) => ({
  ...(await original<typeof import('../assets/resource-sessions')>()),
  tryAssetResourceCleanup: async (operation: () => Promise<unknown>) => {
    if (io.busy) return undefined;
    const result = await operation();
    io.afterResource();
    return result;
  },
}));
beforeEach(() => {
  vi.clearAllMocks();
  io.afterResource.mockReset();
  io.busy = false;
  io.journals.mockResolvedValue([]);
  io.cleanup.mockResolvedValue(undefined);
});

async function setup(kind: 'media' | 'video-project' = 'media') {
  let refused = false;
  const f = createReviewWorkspaceStoreFixture((store) => refused && store === 'sync_capture');
  f.rows.set('web_snapshots', new Map());
  const table = (name: string) => f.rows.get(name)!;
  io.database.mockResolvedValue(f.database);
  table('sync_capture').set('profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    createdAt: 1,
    enabled: true,
    spaceId: 'space',
    connectionGeneration: 3,
  });
  const ref = {
    assetId: 'body',
    createdAt: 1,
    location: { kind: 'opfs' as const, objectKey: 'objects/body' },
    mimeType: 'image/png',
    size: 6,
    sha256: 'b'.repeat(64),
  };
  const rows = {
    ref,
    projectAsset: {
      id: 'source',
      assetId: ref.assetId,
      createdAt: 1,
      mimeType: ref.mimeType,
      size: ref.size,
    },
    media: createMediaLibraryEntry({
      id: 'project-asset:source',
      source: { kind: 'project-asset', projectAssetId: 'source' },
      mimeType: ref.mimeType,
      size: ref.size,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    }),
  };
  const admission = {
    spaceId: 'space',
    profileCreatedAt: 1,
    connectionGeneration: 3,
    expectedBasis: [],
    expectedLocalGeneration: 0,
    operationId: 'original',
    sourceDigest: 'a'.repeat(64),
  };
  const project = createVideoProjectEntryWithMediaClip({ id: 'project' });
  project.project.assets = [];
  project.project.clips = [];
  if (kind === 'media') await applyPreparedMediaReplica({ ...admission, rows });
  else
    await applyPreparedVideoProjectRevision({
      ...admission,
      root: { entry: project, assets: [] },
      dependencies: [],
      expectedWorkspaceRevision: null,
    });
  const input: ApplyCatalogDeletionInput = {
    ...admission,
    operationId: 'delete',
    sourceDigest: 'c'.repeat(64),
    rootKind: kind,
    rootId: kind === 'media' ? rows.media.id : project.id,
    expectedLocalGeneration: 1,
    expectedBasis: ['original'],
    expectedWorkspaceRevision: kind === 'media' ? null : 1,
  };
  const rootKey = captureRootKey('space', kind, input.rootId);
  return {
    ...f,
    nativeRows: f.rows,
    table,
    input,
    rows,
    project,
    admission,
    stateKey: JSON.stringify(['root-state', rootKey]),
    refuseStorage(value: boolean) {
      refused = value;
    },
  };
}

it.each(['media', 'video-project'] as const)(
  'deletes an admitted %s root with an atomic graveyard and no outgoing echo',
  async (kind) => {
    const f = await setup(kind);
    expect(await applyCatalogDeletionNative(f.input)).toEqual({ status: 'applied', generation: 2 });
    expect(f.table(kind === 'media' ? 'media_library' : 'video_projects').has(f.input.rootId)).toBe(
      false
    );
    expect(f.table('sync_capture').get(f.stateKey)).toMatchObject({
      generation: 2,
      basis: ['delete'],
      deleted: true,
    });
    expect(f.table('sync_capture').get(f.stateKey)).not.toHaveProperty('nativeDigest');
    expect(f.table('sync_capture').get(f.stateKey)).toHaveProperty('deleted', true);
    expect(
      [...f.table('sync_capture').values()].some(
        (raw) => parseSyncCaptureRecord(raw)?.kind === 'sync-operation'
      )
    ).toBe(false);
    if (kind === 'media') {
      expect(f.table('project_assets').has('source')).toBe(false);
      expect(f.table('asset_operations').size).toBe(1);
      expect(io.cleanup).toHaveBeenCalledWith(
        expect.objectContaining({ assetIds: ['body'] }),
        expect.anything()
      );
    } else expect(f.table('video_project_revisions').get('project')).toMatchObject({ revision: 1 });
  }
);

it.each(['media', 'video-project'] as const)(
  'admits a generation-zero graveyard for an unclaimed %s target',
  async (kind) => {
    const f = await setup(kind);
    const input = {
      ...f.input,
      rootId: 'absent',
      expectedLocalGeneration: 0,
      expectedBasis: [],
      expectedWorkspaceRevision: null,
    };
    expect(await applyCatalogDeletionNative(input)).toEqual({ status: 'applied', generation: 1 });
    expect(io.cleanup).not.toHaveBeenCalled();
  }
);

it.each(['media', 'video-project'] as const)(
  'rolls back a refused %s deletion and permits exact retry',
  async (kind) => {
    const f = await setup(kind);
    const before = structuredClone(f.table('sync_capture'));
    const nativeBefore = structuredClone(
      f.table(kind === 'media' ? 'media_library' : 'video_projects')
    );
    f.refuseStorage(true);
    await expect(applyCatalogDeletionNative(f.input)).rejects.toThrow('No space');
    expect(f.table('sync_capture')).toEqual(before);
    expect(f.table(kind === 'media' ? 'media_library' : 'video_projects')).toEqual(nativeBefore);
    expect(io.cleanup).not.toHaveBeenCalled();
    f.refuseStorage(false);
    expect(await applyCatalogDeletionNative(f.input)).toEqual({ status: 'applied', generation: 2 });
  }
);

it('refuses a competing deletion after the first commit', async () => {
  const f = await setup();
  await applyCatalogDeletionNative(f.input);
  const before = structuredClone(f.table('sync_capture'));
  await expect(
    applyCatalogDeletionNative({ ...f.input, operationId: 'competing' })
  ).rejects.toThrow('Incoming deletion refused');
  expect(f.table('sync_capture')).toEqual(before);
});

it('accepts a later descendant tombstone while retaining the retired Image lifetime', async () => {
  const f = await setup();
  await applyCatalogDeletionNative(f.input);
  const identity = structuredClone(f.table('image_workspace_identities').get(f.input.rootId));
  expect(identity).toMatchObject({ retired: true });
  // The receiver skips the remote restore and observes its subsequent deletion.
  const descendant = {
    ...f.input,
    operationId: 'delete-after-remote-restore',
    sourceDigest: 'd'.repeat(64),
    expectedLocalGeneration: 2,
    expectedBasis: ['delete'],
  };
  expect(await applyCatalogDeletionNative(descendant)).toEqual({
    status: 'applied',
    generation: 3,
  });
  expect(f.table('image_workspace_identities').get(f.input.rootId)).toEqual(identity);
  expect(f.table('sync_capture').get(f.stateKey)).toMatchObject({
    generation: 3,
    basis: [descendant.operationId],
    deleted: true,
  });
  const before = structuredClone(f.nativeRows);
  expect(await applyCatalogDeletionNative(descendant)).toEqual({
    status: 'duplicate',
    generation: 3,
  });
  expect(f.nativeRows).toEqual(before);
});

it.each(['live', 'malformed'] as const)(
  'refuses descendant deletion with %s orphan lifetime evidence',
  async (kind) => {
    const f = await setup();
    await applyCatalogDeletionNative(f.input);
    f.table('image_workspace_identities').set(f.input.rootId, {
      version: 1,
      aggregateId: f.input.rootId,
      generation: kind === 'malformed' ? 42 : 'live-orphan',
      retired: kind !== 'live',
    });
    const before = structuredClone(f.nativeRows);
    await expect(
      applyCatalogDeletionNative({
        ...f.input,
        operationId: 'descendant',
        sourceDigest: 'd'.repeat(64),
        expectedLocalGeneration: 2,
        expectedBasis: ['delete'],
      })
    ).rejects.toThrow();
    expect(f.nativeRows).toEqual(before);
  }
);

it.each(['media', 'video-project'] as const)(
  'refuses a delayed delete after restore or same-ID recreation of %s',
  async (kind) => {
    const f = await setup(kind);
    await applyCatalogDeletionNative(f.input);
    if (kind === 'media') {
      await applyPreparedMediaReplica({
        ...f.admission,
        rows: f.rows,
        operationId: 'restore',
        expectedLocalGeneration: 2,
        expectedBasis: ['delete'],
      });
    } else
      await applyPreparedVideoProjectRevision({
        ...f.admission,
        root: { entry: f.project, assets: [] },
        dependencies: [],
        operationId: 'restore',
        expectedLocalGeneration: 2,
        expectedBasis: ['delete'],
        expectedWorkspaceRevision: null,
      });
    const before = structuredClone(f.table(kind === 'media' ? 'media_library' : 'video_projects'));
    await expect(
      applyCatalogDeletionNative({ ...f.input, operationId: 'stale-delete' })
    ).rejects.toThrow();
    expect(f.table(kind === 'media' ? 'media_library' : 'video_projects')).toEqual(before);
    expect(await applyCatalogDeletionNative(f.input)).toEqual({
      status: 'duplicate',
      generation: 2,
    });
    expect(f.table(kind === 'media' ? 'media_library' : 'video_projects')).toEqual(before);
  }
);

it('refuses a pending source publication and active resource readers', async () => {
  const f = await setup();
  const before = structuredClone(f.table('media_library'));
  io.journals.mockResolvedValue([
    { domain: 'project-assets', payload: { entry: { id: 'source' } } },
  ]);
  await expect(applyCatalogDeletionNative(f.input)).rejects.toThrow();
  io.journals.mockResolvedValue([]);
  io.busy = true;
  await expect(applyCatalogDeletionNative(f.input)).rejects.toThrow();
  expect(f.table('media_library')).toEqual(before);
});

it('retains independent dependent roots instead of applying a media cascade', async () => {
  const f = await setup();
  const dependent = createVideoProjectEntryWithMediaClip({ id: 'independent' });
  dependent.project.assets[0]!.source = { kind: 'library-asset', mediaId: f.input.rootId };
  f.table('video_projects').set(dependent.id, dependent);
  const before = structuredClone(f.table('video_projects'));
  await expect(applyCatalogDeletionNative(f.input)).rejects.toThrow();
  expect(f.table('video_projects')).toEqual(before);
  expect(f.table('media_library').has(f.input.rootId)).toBe(true);
});

it.each(['space', 'lifetime', 'generation', 'basis', 'workspace'] as const)(
  'refuses changed admission: %s',
  async (change) => {
    const f = await setup('video-project');
    const input = {
      ...f.input,
      ...(change === 'space' ? { spaceId: 'different' } : {}),
      ...(change === 'lifetime' ? { profileCreatedAt: 2 } : {}),
      ...(change === 'generation' ? { expectedLocalGeneration: 3 } : {}),
      ...(change === 'basis' ? { expectedBasis: ['other-branch'] } : {}),
      ...(change === 'workspace' ? { expectedWorkspaceRevision: 4 } : {}),
    };
    const before = structuredClone(f.table('video_projects'));
    await expect(applyCatalogDeletionNative(input)).rejects.toThrow();
    expect(f.table('video_projects')).toEqual(before);
  }
);

it('retains a shared physical source owner when deleting the media root', async () => {
  const f = await setup();
  const owner = {
    assetId: 'body',
    ownerKind: 'project-asset',
    ownerId: 'independent',
    role: 'body',
  };
  f.table('asset_owners').set(JSON.stringify(['project-asset', 'independent', 'body']), owner);
  await applyCatalogDeletionNative(f.input);
  expect(f.table('asset_refs').get('body')).toEqual(f.rows.ref);
  expect([...f.table('asset_owners').values()]).toEqual([owner]);
  expect(io.cleanup).not.toHaveBeenCalled();
});

it('retains independent Library sources and saved exports when deleting their consumer project', async () => {
  const f = await setup();
  const entry = createVideoProjectEntryWithMediaClip({ id: 'consumer' });
  entry.project.assets[0]!.source = { kind: 'library-asset', mediaId: f.input.rootId };
  entry.project.assets[0]!.metadata = {
    ...entry.project.assets[0]!.metadata,
    mimeType: f.rows.ref.mimeType,
    size: f.rows.ref.size,
  };
  await applyPreparedVideoProjectRevision({
    ...f.admission,
    operationId: 'consumer-op',
    root: { entry, assets: [] },
    expectedWorkspaceRevision: null,
    dependencies: [
      { entry: f.rows.media, ref: f.rows.ref, expectedGeneration: 1, expectedBasis: ['original'] },
    ],
  });
  const exported = {
    id: 'independent-export',
    projectId: 'consumer',
    assetId: 'export-body',
    createdAt: 1,
    filename: 'saved.png',
    mimeType: 'image/png',
    size: 6,
  };
  f.table('project_exports').set(exported.id, exported);
  await applyCatalogDeletionNative({
    ...f.input,
    rootKind: 'video-project',
    rootId: 'consumer',
    expectedBasis: ['consumer-op'],
    expectedWorkspaceRevision: 1,
  });
  expect(f.table('media_library').get(f.input.rootId)).toMatchObject({ id: f.input.rootId });
  expect(f.table('project_assets').get('source')).toEqual(f.rows.projectAsset);
  expect(f.table('project_exports').get(exported.id)).toEqual(exported);
  expect(io.cleanup).not.toHaveBeenCalled();
});

it('refuses cancellation while waiting for ready-publication discovery without changing native data', async () => {
  const f = await setup();
  const before = structuredClone(f.table('media_library'));
  const causalBefore = structuredClone(f.table('sync_capture'));
  let entered!: () => void;
  let release!: (journals: never[]) => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  io.journals.mockImplementationOnce(() => {
    entered();
    return new Promise<never[]>((resolve) => {
      release = resolve;
    });
  });
  const controller = new AbortController();
  const pending = applyCatalogDeletionNative(f.input, controller.signal);
  const refused = expect(pending).rejects.toThrow();
  await ready;
  controller.abort();
  release([]);
  await refused;
  expect(f.table('media_library')).toEqual(before);
  expect(f.table('sync_capture')).toEqual(causalBefore);
  expect(f.table('asset_operations').size).toBe(0);
  expect(io.cleanup).not.toHaveBeenCalled();
});

it.each(['absent', 'video-project:absent'])(
  'refuses generation-zero project admission with orphan authored history at %s',
  async (aggregateId) => {
    const f = await setup('video-project');
    f.table('video_workspace_history').set(JSON.stringify([aggregateId, 0]), {
      aggregateId,
      ordinal: 0,
    });
    const before = structuredClone(f.table('sync_capture'));
    await expect(
      applyCatalogDeletionNative({
        ...f.input,
        rootId: 'absent',
        expectedLocalGeneration: 0,
        expectedBasis: [],
        expectedWorkspaceRevision: null,
      })
    ).rejects.toThrow();
    expect(f.table('sync_capture')).toEqual(before);
    expect(f.table('video_workspace_history').size).toBe(1);
  }
);

it('returns the committed deletion when cancellation arrives before physical cleanup', async () => {
  const f = await setup();
  const controller = new AbortController();
  io.afterResource.mockImplementationOnce(() => controller.abort());
  expect(await applyCatalogDeletionNative(f.input, controller.signal)).toEqual({
    status: 'applied',
    generation: 2,
  });
  expect(f.table('media_library').has(f.input.rootId)).toBe(false);
  expect(f.table('asset_operations').size).toBe(1);
  expect(f.table('sync_capture').get(f.stateKey)).toMatchObject({ basis: ['delete'] });
  expect(io.cleanup).not.toHaveBeenCalled();
});

it('restores a deleted media root through native admission without replaying the old deletion', async () => {
  const f = await setup();
  await applyCatalogDeletionNative(f.input);
  const rows = structuredClone(f.rows);
  rows.ref.assetId = 'restored-body';
  rows.ref.location.objectKey = 'objects/restored-body';
  rows.projectAsset.assetId = rows.ref.assetId;
  const restored = await applyPreparedMediaReplica({
    ...f.admission,
    rows,
    operationId: 'restore-media',
    sourceDigest: 'd'.repeat(64),
    expectedLocalGeneration: 2,
    expectedBasis: ['delete'],
  });
  expect(restored).toEqual({ status: 'applied', generation: 3 });
  expect(f.table('project_assets').get('source')).toEqual(rows.projectAsset);
  expect(f.table('sync_capture').get(f.stateKey)).toMatchObject({
    generation: 3,
    basis: ['restore-media'],
    nativeDigest: digestCapturedMediaRows(rows),
  });
  expect(f.table('sync_capture').get(f.stateKey)).not.toHaveProperty('deleted');
  const source = structuredClone(f.table('media_library').get(f.input.rootId));
  expect(await applyCatalogDeletionNative(f.input)).toEqual({ status: 'duplicate', generation: 2 });
  expect(f.table('media_library').get(f.input.rootId)).toEqual(source);
});

it('keeps privacy erasure outside incoming deletion until physical cleanup finishes', async () => {
  const f = await setup();
  let erasure: Promise<void> | undefined;
  let erasureEntered = false;
  let cleanupFinished = false;
  let entered!: () => void;
  let release!: () => void;
  const cleanupEntered = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const finishCleanup = new Promise<void>((resolve) => {
    release = resolve;
  });
  io.cleanup.mockImplementationOnce(async () => {
    expect(isPersistenceMutationTransitionHeld()).toBe(true);
    const intent = structuredClone(f.table('asset_operations'));
    expect(intent.size).toBe(1);
    erasure = runWithPersistentDataErasureBarrier(async () => {
      erasureEntered = true;
      expect(cleanupFinished).toBe(true);
      expect(f.table('asset_operations')).toEqual(intent);
      expect(f.table('sync_capture').get(f.stateKey)).toMatchObject({
        deleted: true,
        basis: ['delete'],
      });
    });
    entered();
    await finishCleanup;
    cleanupFinished = true;
  });
  const deletion = applyCatalogDeletionNative(f.input);
  await cleanupEntered;
  expect(erasureEntered).toBe(false);
  expect(isPersistenceMutationTransitionHeld()).toBe(true);
  release();
  expect(await deletion).toEqual({ status: 'applied', generation: 2 });
  expect(erasure).toBeDefined();
  await erasure;
  expect(erasureEntered).toBe(true);
  expect(isPersistenceMutationTransitionHeld()).toBe(false);
});

async function setupReview() {
  const f = await setup();
  const rows = structuredClone(f.rows);
  rows.ref.assetId = 'video-body';
  rows.ref.location.objectKey = 'objects/video-body';
  rows.projectAsset.assetId = rows.ref.assetId;
  rows.ref.mimeType = 'video/webm';
  rows.projectAsset.mimeType = rows.ref.mimeType;
  rows.media.kind = 'video';
  rows.media.mimeType = rows.ref.mimeType;
  await applyPreparedMediaReplica({
    ...f.admission,
    rows,
    operationId: 'video-source',
    expectedLocalGeneration: 1,
    expectedBasis: ['original'],
  });
  const makeReview = (id: string) => ({
    ...f.admission,
    operationId: `review-${id}`,
    expectedWorkspaceRevision: null,
    root: {
      review: {
        workspace: materializeVideoWorkspaceProject(
          {
            ...structuredClone(reviewTemplate),
            aggregateId: id,
            sourceAssetId: rows.ref.assetId,
            history: [],
            cursor: 0,
            ...(id === rows.media.id ? {} : { sourceMediaId: rows.media.id }),
          },
          'Review'
        ),
        draft: null,
      },
      sourceMediaId: rows.media.id,
      assets: [],
    },
    dependencies: [
      { entry: rows.media, ref: rows.ref, expectedGeneration: 2, expectedBasis: ['video-source'] },
    ],
  });
  const value = makeReview(rows.media.id);
  const archive = makeReview('project-asset:quick-project:archive');
  await applyPreparedVideoReviewReplica(value);
  await applyPreparedVideoReviewReplica(archive);
  const current = () => {
    const workspace = parseVideoWorkspace(fixtureWorkspaceValue(f.nativeRows, rows.media.id));
    if (!workspace) throw new Error('Missing review');
    return workspace;
  };
  const reviewStateKey = JSON.stringify([
    'root-state',
    captureRootKey('space', 'video-review', rows.media.id),
  ]);
  const deletion: ApplyCatalogDeletionInput = {
    ...f.input,
    rootKind: 'video-review',
    rootId: rows.media.id,
    expectedBasis: [value.operationId],
    expectedWorkspaceRevision: current().revision,
  };
  return { ...f, value, archive, current, deletion, reviewStateKey };
}

it('deletes only the selected review and preserves its original and sibling archive', async () => {
  const f = await setupReview();
  const source = structuredClone(f.table('media_library'));
  const bytes = structuredClone(f.table('asset_refs'));
  const owners = structuredClone(f.table('asset_owners'));
  const archive = structuredClone(
    fixtureWorkspaceValue(f.nativeRows, f.archive.root.review.workspace.aggregateId)
  );
  const revision = f.current().revision;
  io.cleanup.mockClear();
  expect(await applyCatalogDeletionNative(f.deletion)).toEqual({
    status: 'applied',
    generation: 2,
  });
  expect(f.table('video_workspaces').has(f.deletion.rootId)).toBe(false);
  expect(io.deleteCache).toHaveBeenCalledWith(f.deletion.rootId);
  expect(f.table('media_library')).toEqual(source);
  expect(f.table('asset_refs')).toEqual(bytes);
  expect(f.table('asset_owners')).toEqual(owners);
  expect(fixtureWorkspaceValue(f.nativeRows, f.archive.root.review.workspace.aggregateId)).toEqual(
    archive
  );
  expect(f.table('sync_capture').get(f.reviewStateKey)).toMatchObject({
    deleted: true,
    nativeRevision: revision,
  });
  expect(io.cleanup).not.toHaveBeenCalled();
});

it('restores a deleted review above its clock and refuses stale writers and delete replay', async () => {
  const f = await setupReview();
  const revision = f.current().revision;
  await applyCatalogDeletionNative(f.deletion);
  await applyPreparedVideoReviewReplica({
    ...f.value,
    operationId: 'review-restore',
    expectedLocalGeneration: 2,
    expectedBasis: ['delete'],
    expectedWorkspaceRevision: null,
  });
  expect(f.current().revision).toBeGreaterThan(revision);
  const before = structuredClone(f.nativeRows);
  io.deleteCache.mockClear();
  await expect(
    commitVideoWorkspace({
      aggregateId: f.deletion.rootId,
      expectedRevision: revision,
      expectedSourceAssetId: f.value.root.review.workspace.sourceAssetId,
      operation: { id: 'stale', at: 1, target: 'annotation', before: null, after: annotation },
    })
  ).rejects.toThrow();
  await expect(
    applyCatalogDeletionNative({ ...f.deletion, operationId: 'stale-delete' })
  ).rejects.toThrow();
  expect(await applyCatalogDeletionNative(f.deletion)).toEqual({
    status: 'duplicate',
    generation: 2,
  });
  expect(f.nativeRows).toEqual(before);
  expect(io.deleteCache).not.toHaveBeenCalled();
});

it('rolls back a review deletion refusal and completes an exact retry', async () => {
  const f = await setupReview();
  const before = structuredClone(f.nativeRows);
  f.refuseStorage(true);
  await expect(applyCatalogDeletionNative(f.deletion)).rejects.toThrow();
  expect(f.nativeRows).toEqual(before);
  f.refuseStorage(false);
  expect(await applyCatalogDeletionNative(f.deletion)).toEqual({
    status: 'applied',
    generation: 2,
  });
});

it('refuses uncaptured review drafts and an own pending publication without blocking a sibling', async () => {
  const f = await setupReview();
  io.journals.mockResolvedValue([
    { domain: 'sync-replica', payload: { kind: 'video-review', input: f.value } },
  ]);
  await expect(applyCatalogDeletionNative(f.deletion)).rejects.toThrow();
  io.journals.mockResolvedValue([
    { domain: 'sync-replica', payload: { kind: 'video-review', input: f.archive } },
  ]);
  f.table('video_workspace_drafts').set(f.deletion.rootId, {
    aggregateId: f.deletion.rootId,
    revision: 1,
    annotation,
    before: null,
    updatedAt: 2,
  });
  await expect(applyCatalogDeletionNative(f.deletion)).rejects.toThrow();
  f.table('video_workspace_drafts').delete(f.deletion.rootId);
  expect(await applyCatalogDeletionNative(f.deletion)).toEqual({
    status: 'applied',
    generation: 2,
  });
});

it('retains a nested private review while its parent publication is pending', async () => {
  const f = await setupReview();
  const id = 'project-asset:private-review';
  const root: PreparedVideoReviewReplicaRoot = structuredClone(f.archive.root);
  const source = f.value.dependencies[0]!;
  root.review.workspace.advanced.background = updateQuickEditBackground(
    root.review.workspace.advanced.background,
    { enabled: true, type: 'image', assetId: id }
  );
  root.assets = [
    {
      entry: {
        id: 'private-review',
        assetId: source.ref.assetId,
        createdAt: 1,
        size: source.ref.size,
        mimeType: source.ref.mimeType,
      },
      ref: source.ref,
      filename: 'private.webm',
      videoReview: {
        workspace: {
          ...structuredClone(f.value.root.review.workspace),
          aggregateId: id,
        },
        draft: null,
      },
    },
  ];
  io.journals.mockResolvedValue([
    {
      domain: 'sync-replica',
      payload: {
        kind: 'video-review',
        input: { ...f.archive, root },
      },
    },
  ]);
  const deletion = {
    ...f.deletion,
    rootId: id,
    expectedLocalGeneration: 0,
    expectedBasis: [],
    expectedWorkspaceRevision: null,
  };
  const before = structuredClone(f.nativeRows);
  await expect(applyCatalogDeletionNative(deletion)).rejects.toThrow();
  expect(f.nativeRows).toEqual(before);
  io.journals.mockResolvedValue([]);
  expect(await applyCatalogDeletionNative(deletion)).toEqual({ status: 'applied', generation: 1 });
});

it.each([
  ['recording:orphan', 'recordings', 'orphan'],
  ['recording:orphan', 'recording_telemetry', 'orphan'],
  ['project-asset:orphan', 'project_assets', 'orphan'],
  ['export:orphan', 'project_exports', 'orphan'],
  ['absent', 'web_snapshots', 'absent'],
  ['absent', 'image_workspaces', 'absent'],
  ['absent', 'video_workspaces', 'absent'],
  ['absent', 'video_workspace_drafts', 'absent'],
  ['absent', 'thumbnails', 'absent'],
])(
  'refuses an absent %s root while its %s source evidence survives',
  async (rootId, store, key) => {
    const f = await setup();
    f.table(store).set(key, { id: key, source: 'retained' });
    const before = structuredClone(f.nativeRows);
    await expect(
      applyCatalogDeletionNative({
        ...f.input,
        rootId,
        expectedLocalGeneration: 0,
        expectedBasis: [],
        expectedWorkspaceRevision: null,
      })
    ).rejects.toThrow('Incoming deletion refused');
    expect(f.nativeRows).toEqual(before);
    expect(io.cleanup).not.toHaveBeenCalled();
  }
);

it.each(['disabled', 'disconnected', 'malformed'])(
  'preserves source history when the capture profile is %s',
  async (state) => {
    const f = await setup();
    f.table('sync_capture').set('profile', {
      version: 1,
      kind: 'profile',
      key: 'profile',
      createdAt: 1,
      enabled: state !== 'disabled',
      spaceId: 'space',
      connectionGeneration: state === 'disconnected' ? 4 : state === 'malformed' ? -1 : 3,
    });
    const before = structuredClone(f.nativeRows);
    await expect(applyCatalogDeletionNative(f.input)).rejects.toThrow('Incoming deletion refused');
    expect(f.nativeRows).toEqual(before);
    expect(io.cleanup).not.toHaveBeenCalled();
  }
);

it.each([
  { domain: 'sync-replica', payload: null },
  { domain: 'sync-replica', payload: { kind: 'video-project', input: null } },
  { domain: 'sync-replica', payload: { kind: 'video-project', input: { root: {} } } },
  { domain: 'sync-replica', payload: { kind: 'video-project', input: { root: { entry: {} } } } },
  { domain: 'sync-replica', payload: { kind: 'video-review', input: { root: {} } } },
])(
  'refuses project deletion while an unreadable ready publication retains its predecessor',
  async (journal) => {
    const f = await setup('video-project');
    io.journals.mockResolvedValue([journal]);
    const before = structuredClone(f.nativeRows);
    await expect(applyCatalogDeletionNative(f.input)).rejects.toThrow('Incoming deletion refused');
    expect(f.nativeRows).toEqual(before);
    expect(io.cleanup).not.toHaveBeenCalled();
  }
);
it('refuses incoming deletion while the native root has a pending checkpoint', async () => {
  const f = await setup();
  const tx = f.database.transaction(['sync_capture'], 'readwrite');
  const pending = await deferCheckpointInTransaction(
    tx,
    { rootKind: f.input.rootKind, rootId: f.input.rootId },
    2
  );
  await tx.done;
  expect(pending).not.toBeNull();
  const before = structuredClone(f.nativeRows);
  await expect(applyCatalogDeletionNative(f.input)).rejects.toThrow();
  expect(f.nativeRows).toEqual(before);
  if (!pending) throw new Error('Missing pending checkpoint fixture');
  const consume = f.database.transaction(['sync_capture'], 'readwrite');
  expect(await consumeCheckpointInTransaction(consume, pending)).toBe(true);
  await consume.done;
  await expect(applyCatalogDeletionNative(f.input)).resolves.toMatchObject({ status: 'applied' });
});

it('deletes one linked image project without loading the original or touching its sibling', async () => {
  const f = await setup();
  const sourceMediaId = 'unloaded-original';
  const original = createMediaLibraryEntry({
    id: sourceMediaId,
    kind: 'screenshot',
    source: { kind: 'screenshot' },
    savedIndependently: false,
  });
  f.table('media_library').set(sourceMediaId, original);
  const projects = ['first-image-project', 'second-image-project'].map((aggregateId) => ({
    workspace: {
      aggregateId,
      sourceMediaId,
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      sourceTitle: null,
      sourceUrl: null,
      lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 1 },
      document: createPersistedEditorDocumentFixture(
        createEditorDocumentFixture(),
        f.rows.ref.assetId
      ),
    },
    presentation: {
      aggregateId,
      aggregateKind: 'image' as const,
      updatedAt: 2,
      presentationRevision: 1,
      thumbnailBlob: new Blob(['thumbnail'], { type: 'image/png' }),
    },
    refs: [f.rows.ref],
  }));
  for (const project of projects) {
    const id = project.workspace.aggregateId;
    f.table('image_workspaces').set(id, project.workspace);
    f.table('aggregate_presentations').set(JSON.stringify(['image', id]), project.presentation);
  }
  const [first, sibling] = projects as [(typeof projects)[number], (typeof projects)[number]];
  const rootId = first.workspace.aggregateId;
  const rootKey = captureRootKey('space', 'image-project', rootId);
  const key = JSON.stringify(['root-state', rootKey]);
  f.table('sync_capture').set(key, {
    version: 1,
    kind: 'root-state',
    key,
    createdAt: 1,
    spaceId: 'space',
    rootKind: 'image-project',
    rootId,
    rootKey,
    generation: 1,
    basis: ['first-image-head'],
    nativeRevision: 1,
    nativeDigest: digestImageProjectSnapshot(first),
  });
  const deletion = {
    ...f.input,
    rootKind: 'image-project' as const,
    rootId,
    expectedBasis: ['first-image-head'],
    expectedWorkspaceRevision: 1,
  };
  await expect(
    applyCatalogDeletionNative({ ...deletion, expectedWorkspaceRevision: 0 })
  ).rejects.toThrow('Incoming deletion refused');
  expect(f.table('image_workspaces').get(rootId)).toEqual(first.workspace);
  await expect(applyCatalogDeletionNative(deletion)).resolves.toMatchObject({ status: 'applied' });
  await expect(applyCatalogDeletionNative(deletion)).resolves.toMatchObject({
    status: 'duplicate',
  });
  expect(f.table('image_workspaces').has(rootId)).toBe(false);
  expect(f.table('aggregate_presentations').has(JSON.stringify(['image', rootId]))).toBe(false);
  expect(f.table('image_workspaces').get(sibling.workspace.aggregateId)).toEqual(sibling.workspace);
  expect(f.table('media_library').get(sourceMediaId)).toEqual(original);
});

it('refuses a remote tombstone when durable authorization is revoked before native deletion', async () => {
  const f = await setup();
  const authorization = { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 };
  const connection = {
    version: 1,
    kind: 'sync-connection',
    key: 'connection',
    binding: {
      spaceId: f.input.spaceId,
      profileCreatedAt: f.input.profileCreatedAt,
      connectionGeneration: f.input.connectionGeneration,
      provider: 'webdav',
      rootUrl: 'https://dav.example.test/root/',
      accountId: 'account',
    },
    identity: authorization,
    phase: 'active',
    updateNonce: null,
    credentialId: '10000000-0000-4000-8000-000000000002',
  };
  f.table('sync_connection').set('connection', connection);
  io.journals.mockImplementationOnce(async () => {
    f.table('sync_connection').set('connection', {
      ...connection,
      phase: 'paused',
      identity: { ...authorization, revision: 2 },
    });
    return [];
  });
  const input = { ...f.input, authorization };
  await expect(applyCatalogDeletionNative(input)).rejects.toThrow('admission refused');
  expect(f.table('media_library').get(input.rootId)).toBeDefined();
  expect(io.cleanup).not.toHaveBeenCalled();
});

it('retries cache cleanup from an admitted tombstone receipt without recreating a deleted review', async () => {
  const f = await setupReview();
  io.deleteCache.mockRejectedValueOnce(new Error('cache unavailable'));
  await expect(applyCatalogDeletionNative(f.deletion)).rejects.toThrow('cache unavailable');
  expect(f.table('video_workspaces').has(f.deletion.rootId)).toBe(false);
  expect(await applyCatalogDeletionNative(f.deletion)).toEqual({
    status: 'duplicate',
    generation: 2,
  });
  expect(io.deleteCache).toHaveBeenCalledTimes(2);
});

it('fences delayed ramp replicas after delete, restore and recreation of the same identity', async () => {
  const f = await setupReview();
  const id = f.archive.root.review.workspace.aggregateId;
  const snapshot = async () => {
    const tx = f.database.transaction([...f.nativeRows.keys()], 'readonly');
    const current = await readArchiveSnapshot(
      tx as unknown as Parameters<typeof readArchiveSnapshot>[0],
      id,
      readSpeedRamps
    );
    if (!current) throw new Error('Missing archived review.');
    return current.workspace;
  };
  const predecessor = await snapshot();
  const next = {
    ...f.archive,
    operationId: 'new-speed',
    expectedLocalGeneration: 1,
    expectedBasis: [f.archive.operationId],
    expectedWorkspaceRevision: predecessor.revision,
  };
  const ramp = SpeedRamp.create(
    { sourceStart: 0, sourceEnd: 2, inSeconds: 0.1, outSeconds: 0.3, curve: 'smooth' },
    { mode: 'speed', rate: 2 }
  ).store();
  next.root.review.workspace = {
    ...next.root.review.workspace,
    formatVersion: 6,
    cursor: 1,
    baseline: {
      edits: [],
      annotations: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(predecessor.advanced),
    },
    history: [
      {
        target: 'edit',
        at: 2,
        id: 'speed',
        before: null,
        after: {
          id: 'faster',
          kind: 'speed',
          start: 0,
          end: 2,
          requestedStart: 0,
          requestedEnd: 2,
          rate: 2,
          audio: 'speed',
          ramp,
        },
      },
    ],
  };
  await applyPreparedVideoReviewReplica(next);
  const accepted = await snapshot();
  const deletion = {
    ...f.deletion,
    rootId: id,
    expectedBasis: [next.operationId],
    expectedLocalGeneration: 2,
    expectedWorkspaceRevision: accepted.revision,
  };
  f.table('thumbnails').set(id, {
    assetId: id,
    createdAt: 2,
    updatedAt: 3,
    generatorVersion: 2,
    width: 320,
    height: 180,
    blob: new Blob(['local'], { type: 'image/webp' }),
  });
  const retained = structuredClone(f.nativeRows);
  await expect(applyCatalogDeletionNative(deletion)).rejects.toThrow();
  expect(f.nativeRows).toEqual(retained);
  f.table('thumbnails').delete(id);
  expect(await applyCatalogDeletionNative(deletion)).toEqual({ status: 'applied', generation: 3 });
  expect(f.table('video_workspaces').has(id)).toBe(false);
  const restore = {
    ...next,
    operationId: 'restore-linked',
    expectedLocalGeneration: 3,
    expectedBasis: [deletion.operationId],
    expectedWorkspaceRevision: null,
  };
  expect(await applyPreparedVideoReviewReplica(restore)).toEqual({
    status: 'applied',
    generation: 4,
  });
  const restored = await snapshot();
  expect(restored.revision).toBeGreaterThan(accepted.revision);
  expect(restored.generation).not.toEqual(accepted.generation);
  expect(restored.history).toEqual(accepted.history);
  const stable = structuredClone(f.nativeRows);
  await expect(applyPreparedVideoReviewReplica({ ...next, operationId: 'late' })).rejects.toThrow();
  expect(await applyCatalogDeletionNative(deletion)).toEqual({
    status: 'duplicate',
    generation: 3,
  });
  expect(f.nativeRows).toEqual(stable);
});
