import { legacyQuickEditProjectId } from '../../../../composition/persistence/media-library/legacy-projects';
import {
  runWithPersistenceMutationPermit,
  type PersistenceMutationPermit,
} from '../../../../composition/persistence/infrastructure/mutation-barrier';
import { beforeEach, expect, it, vi } from 'vitest';
import { runWithIndexedDbMutation } from '../../../../composition/persistence/infrastructure/indexed-db/mutation';
import { createReviewWorkspaceStoreFixture } from '../../../../composition/persistence/review-workspaces/store.test-support';
import {
  createMediaLibraryEntry,
  createVideoProjectEntryWithMediaClip,
  createProjectExportEntry,
} from '../../../../composition/persistence/projects/index.test-support';
import { createLibraryLifecycle } from '../../../../composition/persistence/library-lifecycle/contracts';
import { parseSyncCaptureRecord } from '../../../../composition/persistence/sync-capture/guards';
import { captureVideoProjectInTransaction } from '../../../../composition/persistence/sync-capture/capture';
import type {
  ArchiveRestoreSession,
  AssetReadyJournal,
} from '../../../../composition/persistence/assets';
import { assertPortableJson } from '../codec';
import { stageArchiveRootObjects } from '../staging';
import { parsePortableMediaMetadata } from '../root-codecs/media';

const mocks = vi.hoisted(() => ({
  checkpoint: vi.fn(),
  runMutation: vi.fn(),
  db: vi.fn(),
  createWriter: vi.fn(),
  deletePreviewCacheProject: vi.fn(async () => ({ removedCount: 0 })),
}));
vi.mock('../../../../composition/persistence/video-preview-cache', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../composition/persistence/video-preview-cache')
  >()),
  deleteVideoPreviewCacheProjectRecords: mocks.deletePreviewCacheProject,
}));
vi.mock('../../../../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<
    typeof import('../../../../composition/persistence/infrastructure/indexed-db/core')
  >()),
  initDB: mocks.db,
}));

vi.mock('../../../../composition/persistence/assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../composition/persistence/assets')>()),
  appendCommittedArchiveRootInTransaction: mocks.checkpoint,
  assertAssetWriteAdmission: vi.fn(),
  createAssetObjectWriter: mocks.createWriter,
  readAssetFile: vi.fn(
    async (_ref, filename: string) => new File(['source'], filename, { type: 'image/png' })
  ),
}));
// This metadata fixture has no readers. Resource-session tests own reader contention proof.
vi.mock('../../../../composition/persistence/assets/resource-sessions', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../composition/persistence/assets/resource-sessions')
  >()),
  tryAssetResourceCleanup: async (operation: () => Promise<unknown>) => operation(),
}));
vi.mock('../../../../composition/persistence/infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: mocks.runMutation,
}));

import { mediaLibraryRootPublisher } from './media';
import { isCaptureReview } from './media-review-assets';
import { buildProjectExportMediaEntry } from '../../../../composition/persistence/media-library/entry-mapping';
import { projectAssetReviewMetadata, portableJson } from './media.review-assets.test-support';
import { fixtureWorkspaceValue } from '../../../../composition/persistence/review-workspaces/store.test-support';
import {
  workspaceStorageHead,
  workspaceStorageRows,
} from '../../../../composition/persistence/review-workspaces/storage-format';
import { parseVideoWorkspace } from '../../../../composition/persistence/review-workspaces/parser';
import { materializeVideoWorkspaceProject } from '../../../../composition/persistence/review-workspaces/project-metadata';
import { createQuickEditAdvancedState } from '../../../../features/video/review/advanced/defaults';
import { commitVideoWorkspace } from '../../../../composition/persistence/review-workspaces/store';
import { deleteVideoWorkspaceProject } from '../../../../composition/persistence/review-workspaces/project-commands';
import { captureVideoReviewInTransaction } from '../../../../composition/persistence/sync-capture/capture';

const journal = {
  assetRefs: [],
  createdAt: 1,
  domain: 'archive-restore',
  journalId: 'journal-1',
  payload: {},
} satisfies AssetReadyJournal;
const session = {
  archiveFingerprint: 'a'.repeat(64),
  childIdMap: {},
  committedRoots: [],
  conflictedRoots: [],
  createdAt: 1,
  currentRoot: 'media:library-item:media-one',
  kind: 'archive-restore-session' as const,
  operationId: 'restore-1',
  rootIdMap: {},
  skippedRoots: [],
  status: 'pending' as const,
  strategy: 'replace' as const,
  updatedAt: 1,
} satisfies ArchiveRestoreSession;

beforeEach(() => vi.clearAllMocks());

it('routes native export-kind reviews through the existing restore capture owner', () => {
  const projectExport = createProjectExportEntry();
  const media = buildProjectExportMediaEntry(projectExport);
  const workspace = parseVideoWorkspace({
    ...projectAssetReviewMetadata().videoReview.workspace,
    sourceAssetId: projectExport.assetId,
  });
  if (!workspace) throw new Error('Invalid export review fixture.');
  const root = {
    media,
    projectExport,
    projectAsset: null,
    recording: null,
    original: {
      ref: {
        assetId: projectExport.assetId,
        createdAt: 1,
        size: projectExport.size,
        mimeType: projectExport.mimeType!,
        sha256: null,
        location: { kind: 'opfs' as const, objectKey: `objects/${projectExport.assetId}` },
      },
    },
    videoReview: {
      workspace: materializeVideoWorkspaceProject(workspace, 'Export review'),
      draft: null,
    },
  };
  expect(isCaptureReview(root)).toBe(true);
  expect(
    isCaptureReview({
      ...root,
      media: { ...media, source: { kind: 'recording', recordingId: projectExport.id } },
    })
  ).toBe(false);
});

async function restoredOriginalFixture(enabled = true, failCapture = false, workspaceRevision = 0) {
  const fixture = createReviewWorkspaceStoreFixture(
    (name) => failCapture && name === 'sync_capture'
  );
  const entry = createMediaLibraryEntry({
    id: 'project-asset:archived-original',
    source: { kind: 'project-asset', projectAssetId: 'archived-original' },
    mimeType: 'image/png',
    size: 6,
    workspaceRevision,
    lifecycle: createLibraryLifecycle('library', 1),
  });
  fixture.rows.get('media_library')!.set(entry.id, entry);
  fixture.rows.get('sync_capture')!.set('profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    createdAt: 1,
    enabled,
    spaceId: 'restored-original-space',
    connectionGeneration: 3,
  });
  mocks.runMutation.mockImplementation(async (callback) =>
    callback({
      ...fixture.database,
      get: async (name: string, key: string) => fixture.rows.get(name)?.get(key),
    })
  );
  mocks.checkpoint.mockImplementation(async (store) =>
    store.put({ operationId: 'archive-receipt', type: 'test-receipt' })
  );
  const metadata: unknown = {
    entry,
    projectAsset: { id: 'archived-original', mimeType: 'image/png', size: 6, createdAt: 1 },
    originalObjectId: 'original',
  };
  assertPortableJson(metadata);
  const input = {
    session: { ...session, strategy: 'duplicate' as const },
    journal,
    envelope: {
      descriptor: {
        rootKind: 'media' as const,
        mediaSubtype: 'library-item' as const,
        rootId: entry.id,
        metadataPath: '_sniptale/metadata/original.json',
        objectCount: 1,
        totalBytes: 6,
      },
      metadata,
      objects: [],
    },
    staged: [
      {
        objectId: 'original',
        ref: {
          assetId: 'restored-bytes',
          createdAt: 1,
          location: { kind: 'opfs' as const, objectKey: 'objects/restored-bytes' },
          mimeType: 'image/png',
          size: 6,
          sha256: null,
        },
      },
    ],
  };
  return {
    fixture,
    input,
    entry,
    allowCapture: () => {
      failCapture = false;
    },
  };
}

it('captures a duplicated restored original before a project borrows its accepted causal head', async () => {
  const { fixture, input, entry } = await restoredOriginalFixture();
  await mediaLibraryRootPublisher.publish(input);
  const captures = [...fixture.rows.get('sync_capture')!.values()]
    .map(parseSyncCaptureRecord)
    .filter((row) => row?.kind === 'sync-operation');
  expect(captures).toHaveLength(1);
  const captured = captures[0];
  if (
    captured?.phase !== 'native' ||
    captured.change.kind !== 'image' ||
    !captured.change.rows.projectAsset
  )
    throw new Error('Restored media capture is missing.');
  expect(captured).toMatchObject({ origin: 'local-restore', generation: 1, basis: [] });
  expect(captured.rootId).not.toBe(entry.id);
  expect(captured).toMatchObject({
    rootKind: 'media',
    change: { kind: 'image', rows: { media: { id: captured.rootId, workspaceRevision: 1 } } },
  });
  expect(captured.change.rows.media).not.toHaveProperty('originalSaveId');
  expect(fixture.rows.get('media_library')!.get(captured.rootId)).toEqual({
    ...captured.change.rows.media,
    originalSaveId: expect.any(String),
  });
  expect(fixture.rows.get('media_library')!.get(entry.id)).toEqual(entry);
  expect(captured.change.rows.originalRef).toEqual(input.staged[0]!.ref);
  expect(captured.change.rows.projectAsset.id).toBe(
    captured.change.rows.media.source.kind === 'project-asset'
      ? captured.change.rows.media.source.projectAssetId
      : undefined
  );
  const project = createVideoProjectEntryWithMediaClip({ id: 'restored-borrowing-project' });
  const asset = project.project.assets[0]!;
  asset.source = { kind: 'library-asset', mediaId: captured.rootId };
  asset.metadata.mimeType = 'image/png';
  asset.metadata.size = 6;
  const after = await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction([...fixture.rows.keys()], 'readwrite');
    await tx.objectStore('video_projects').put(project);
    const after = await captureVideoProjectInTransaction(tx, project.id, { checkpoint: 'freeze' });
    await tx.done;
    return after;
  });
  expect(after).toMatchObject({
    change: {
      kind: 'video-project',
      rows: {
        mediaDependencies: [
          { mediaId: captured.rootId, generation: 1, basis: [captured.operationId] },
        ],
      },
    },
  });
});

it('aborts restored native rows and archive receipt when supported capture cannot commit', async () => {
  const { fixture, input, allowCapture } = await restoredOriginalFixture(true, true);
  const before = structuredClone(fixture.rows);
  await expect(mediaLibraryRootPublisher.publish(input)).rejects.toMatchObject({
    name: 'QuotaExceededError',
  });
  expect(fixture.rows).toEqual(before);
  allowCapture();
  await expect(mediaLibraryRootPublisher.publish(input)).resolves.toMatchObject({ imported: true });
  expect(
    [...fixture.rows.get('sync_capture')!.values()]
      .map(parseSyncCaptureRecord)
      .filter((row) => row?.kind === 'sync-operation')
  ).toHaveLength(1);
  expect([...fixture.rows.get('asset_operations')!.values()]).toEqual([
    { operationId: 'archive-receipt', type: 'test-receipt' },
  ]);
});

it('keeps restored originals usable without capture when the experimental profile is disabled', async () => {
  const { fixture, input } = await restoredOriginalFixture(false);
  await expect(mediaLibraryRootPublisher.publish(input)).resolves.toMatchObject({ imported: true });
  expect(
    [...fixture.rows.get('sync_capture')!.values()]
      .map(parseSyncCaptureRecord)
      .filter((row) => row?.kind === 'sync-operation')
  ).toEqual([]);
});

it('skips an existing original without appending a capture under the enabled profile', async () => {
  const { fixture, input } = await restoredOriginalFixture();
  const before = structuredClone(fixture.rows.get('sync_capture'));
  await expect(
    mediaLibraryRootPublisher.publish({ ...input, session: { ...input.session, strategy: 'skip' } })
  ).resolves.toMatchObject({ imported: false });
  expect(fixture.rows.get('sync_capture')).toEqual(before);
  expect(fixture.rows.get('media_library')!.size).toBe(2);
});

it('captures a restored project-asset image through its target-local revision and source binding', async () => {
  const { fixture, input, entry } = await restoredOriginalFixture(true, false, 1);
  await expect(mediaLibraryRootPublisher.publish(input)).resolves.toMatchObject({ imported: true });
  const captures = [...fixture.rows.get('sync_capture')!.values()]
    .map(parseSyncCaptureRecord)
    .filter((row) => row?.kind === 'sync-operation');
  expect(captures).toHaveLength(1);
  const captured = captures[0];
  if (captured?.phase !== 'native' || captured.change.kind !== 'image')
    throw new Error('Restored image capture is missing.');
  expect(captured.rootId).not.toBe(entry.id);
  expect(captured).toMatchObject({
    rootKind: 'media',
    origin: 'local-restore',
    generation: 1,
    basis: [],
    change: {
      kind: 'image',
      rows: {
        media: { id: captured.rootId, workspaceRevision: 1 },
        originalRef: input.staged[0]!.ref,
      },
    },
  });
  expect(captured.change.rows.media).not.toHaveProperty('originalSaveId');
  expect(fixture.rows.get('media_library')!.get(captured.rootId)).toEqual({
    ...captured.change.rows.media,
    originalSaveId: expect.any(String),
  });
  expect(fixture.rows.get('media_library')!.get(entry.id)).toEqual(entry);
});

it.each(['screenshot', 'stored-asset'] as const)(
  'captures a restored %s image with a target-local revision',
  async (sourceKind) => {
    const { fixture, input, entry } = await restoredOriginalFixture();
    const restored = {
      ...entry,
      id: 'restored-image',
      kind: 'screenshot' as const,
      source: { kind: sourceKind },
      workspaceRevision: 0,
      imageContentState: 'original' as const,
    };
    input.envelope.descriptor.rootId = restored.id;
    const metadata: unknown = JSON.parse(
      JSON.stringify({ entry: restored, originalObjectId: 'original' })
    );
    assertPortableJson(metadata);
    input.envelope.metadata = metadata;
    await mediaLibraryRootPublisher.publish(input);
    const capture = [...fixture.rows.get('sync_capture')!.values()]
      .map(parseSyncCaptureRecord)
      .find((row) => row?.kind === 'sync-operation');
    expect(capture).toMatchObject({
      phase: 'native',
      origin: 'local-restore',
      change: { kind: 'image', rows: { media: { id: restored.id, workspaceRevision: 1 } } },
    });
    if (
      capture?.kind !== 'sync-operation' ||
      capture.phase !== 'native' ||
      capture.change.kind !== 'image'
    )
      throw new Error('Expected restored image capture.');
    if (sourceKind === 'screenshot') {
      expect(capture.change.rows.media.blob).toBeInstanceOf(Blob);
      expect(capture.change.rows.media.blob).not.toBeInstanceOf(File);
      expect(await capture.change.rows.media.blob?.text()).toBe('source');
    } else {
      expect(capture.change.rows.media.blob).toBeUndefined();
      expect(capture.change.rows.originalRef).toEqual(input.staged[0]!.ref);
    }
  }
);

async function restoredReviewFixture(enabled = true) {
  let failCapture = false;
  const fixture = createReviewWorkspaceStoreFixture(
    (name) => failCapture && name === 'sync_capture'
  );
  const metadata = projectAssetReviewMetadata();
  const id = metadata.entry.id;
  const projectId = legacyQuickEditProjectId(metadata.entry);
  const table = (name: string) => fixture.rows.get(name)!;
  const workspace = materializeVideoWorkspaceProject(
    {
      aggregateId: projectId,
      sourceMediaId: id,
      sourceAssetId: 'old-review-bytes',
      formatVersion: 1,
      source: metadata.videoReview.workspace.source,
      revision: 20,
      history: [],
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 2,
    },
    'Existing review'
  );
  table('media_library').set(id, metadata.entry);
  table('project_assets').set('review-original', {
    ...metadata.projectAsset,
    assetId: 'old-review-bytes',
  });
  table('asset_refs').set('old-review-bytes', {
    assetId: 'old-review-bytes',
    size: 6,
    mimeType: 'video/webm',
    createdAt: 1,
    sha256: null,
    location: { kind: 'opfs', objectKey: 'objects/old-review-bytes' },
  });
  table('asset_owners').set(JSON.stringify(['project-asset', 'review-original', 'body']), {
    assetId: 'old-review-bytes',
    ownerKind: 'project-asset',
    ownerId: 'review-original',
    role: 'body',
  });
  table('video_workspaces').set(projectId, workspace);
  table('video_workspace_drafts').set(projectId, {
    ...metadata.videoReview.draft,
    aggregateId: projectId,
    revision: 30,
  });
  table('sync_capture').set('profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    createdAt: 1,
    enabled,
    spaceId: 'review-restore-space',
    connectionGeneration: 1,
  });
  mocks.db.mockResolvedValue(fixture.database);
  mocks.runMutation.mockImplementation(async (callback) =>
    callback({
      ...fixture.database,
      get: async (name: string, key: string) => table(name)?.get(key),
    })
  );
  mocks.checkpoint.mockImplementation(async (store) =>
    store.put({ operationId: 'review-receipt', type: 'test-receipt' })
  );
  const input = {
    session: { ...session, currentRoot: `media:library-item:${id}` },
    journal,
    envelope: {
      descriptor: {
        rootKind: 'media' as const,
        mediaSubtype: 'library-item' as const,
        rootId: id,
        metadataPath: '_sniptale/metadata/review.json',
        objectCount: 1,
        totalBytes: 6,
      },
      metadata: portableJson(metadata),
      objects: [],
    },
    staged: [
      {
        objectId: 'review-original-object',
        ref: {
          assetId: 'restored-review-bytes',
          size: 6,
          mimeType: 'video/webm',
          createdAt: 1,
          sha256: null,
          location: { kind: 'opfs' as const, objectKey: 'objects/restored-review-bytes' },
        },
      },
    ],
  };
  const current = () => {
    const value = parseVideoWorkspace(fixtureWorkspaceValue(fixture.rows, projectId));
    if (!value) throw new Error('Missing review fixture');
    return value;
  };
  const captures = () =>
    [...table('sync_capture').values()]
      .map(parseSyncCaptureRecord)
      .filter((row) => row?.kind === 'sync-operation');
  return {
    fixture,
    input,
    metadata,
    workspace,
    projectId,
    table,
    current,
    captures,
    failCapture: (value: boolean) => {
      failCapture = value;
    },
  };
}

it('rebases Replace review and recovery clocks above native and sender revisions atomically', async () => {
  const data = await restoredReviewFixture();
  // Keep the exact original binding to isolate the restored native revision fence.
  data.input.staged[0]!.ref.assetId = 'old-review-bytes';
  data.input.staged[0]!.ref.location.objectKey = 'objects/old-review-bytes';
  await mediaLibraryRootPublisher.publish(data.input);
  expect(data.current().revision).toBeGreaterThan(20);
  expect(data.table('video_workspace_drafts').get(data.projectId)).toMatchObject({
    revision: 31,
  });
  expect(data.captures()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ rootKind: 'video-review', origin: 'local-restore' }),
      expect.objectContaining({ rootKind: 'media', origin: 'local-restore' }),
    ])
  );
  const capture = data.captures().find((row) => row?.rootKind === 'video-review');
  expect(capture).toMatchObject({
    change: {
      kind: 'video-review',
      rows: {
        review: {
          workspace: { revision: data.current().revision },
          draft: { revision: 31 },
        },
      },
    },
  });
  const before = structuredClone(data.fixture.rows);
  await expect(
    commitVideoWorkspace({
      aggregateId: data.projectId,
      expectedRevision: 20,
      expectedSourceAssetId: 'old-review-bytes',
      operation: {
        id: 'stale',
        at: 1,
        target: 'annotation',
        before: null,
        after: { id: 'note', text: 'Stale', anchor: { kind: 'point', time: 1 } },
      },
    })
  ).rejects.toThrow();
  expect(data.fixture.rows).toEqual(before);
});

it('restores the same default identity above its native purge fence', async () => {
  const data = await restoredReviewFixture();
  const id = data.projectId;
  const reviewCaptures = () => data.captures().filter((row) => row?.rootKind === 'video-review');
  const rootState = () =>
    [...data.table('sync_capture').values()]
      .map(parseSyncCaptureRecord)
      .find(
        (row) => row?.kind === 'root-state' && row.rootKind === 'video-review' && row.rootId === id
      );
  await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction([...data.fixture.rows.keys()], 'readwrite');
    await captureVideoReviewInTransaction(tx, id, { checkpoint: 'freeze' });
    await tx.done;
  });
  expect(reviewCaptures()).toHaveLength(1);
  const initial = reviewCaptures()[0];
  expect(initial).toMatchObject({
    rootKind: 'video-review',
    rootId: id,
    generation: 1,
    basis: [],
    change: { kind: 'video-review', rows: { review: { workspace: { revision: 20 } } } },
  });
  expect(rootState()).toMatchObject({
    rootKind: 'video-review',
    rootId: id,
    generation: 1,
    nativeRevision: 20,
    basis: [initial?.operationId],
  });
  await deleteVideoWorkspaceProject(id, 20);
  expect(mocks.deletePreviewCacheProject).toHaveBeenCalledWith(id);
  expect(data.table('video_workspaces').has(id)).toBe(false);
  expect(reviewCaptures()).toHaveLength(2);
  const tombstone = reviewCaptures()[1];
  expect(tombstone).toMatchObject({
    rootKind: 'video-review',
    rootId: id,
    generation: 2,
    basis: [initial?.operationId],
    change: { kind: 'tombstone' },
  });
  expect(rootState()).toMatchObject({
    rootKind: 'video-review',
    rootId: id,
    generation: 2,
    nativeRevision: 20,
    deleted: true,
    basis: [tombstone?.operationId],
  });
  await mediaLibraryRootPublisher.publish(data.input);
  expect(data.current().revision).toBeGreaterThan(20);
  expect(reviewCaptures()).toHaveLength(3);
  const restored = reviewCaptures()[2];
  expect(restored).toMatchObject({
    rootKind: 'video-review',
    rootId: id,
    origin: 'local-restore',
    generation: 3,
    basis: [tombstone?.operationId],
    change: {
      kind: 'video-review',
      rows: { review: { workspace: { revision: data.current().revision } } },
    },
  });
  expect(rootState()).toMatchObject({
    rootKind: 'video-review',
    rootId: id,
    generation: 3,
    nativeRevision: data.current().revision,
    basis: [restored?.operationId],
  });
  expect(rootState()).not.toHaveProperty('deleted');
});

it('rolls back restored review, draft, source and archive receipt when capture cannot commit', async () => {
  const data = await restoredReviewFixture();
  const before = structuredClone(data.fixture.rows);
  data.failCapture(true);
  await expect(mediaLibraryRootPublisher.publish(data.input)).rejects.toThrow();
  expect(data.fixture.rows).toEqual(before);
  data.failCapture(false);
  await expect(mediaLibraryRootPublisher.publish(data.input)).resolves.toMatchObject({
    imported: true,
  });
});

it.each(['with a review', 'without a review'] as const)(
  'leaves an enrolled combined Quick Edit workspace intact on ZIP Replace %s',
  async (incoming) => {
    const data = await restoredReviewFixture();
    const id = data.metadata.entry.id;
    if (incoming === 'without a review') {
      const { videoReview: _review, ...original } = data.metadata;
      data.input.envelope.metadata = portableJson(original);
    }
    const { sourceMediaId: _linkedSource, ...workspace } = data.workspace;
    data.table('video_workspaces').delete(data.projectId);
    data.table('video_workspace_drafts').delete(data.projectId);
    const combinedWorkspace = { ...workspace, aggregateId: id };
    data.table('video_workspaces').set(id, workspaceStorageHead(combinedWorkspace, []));
    for (const row of workspaceStorageRows(combinedWorkspace))
      data.table('video_workspace_history').set(JSON.stringify([id, row.ordinal]), row);
    data.table('video_workspace_drafts').set(id, {
      ...data.metadata.videoReview.draft,
      aggregateId: id,
      revision: 30,
    });
    await runWithIndexedDbMutation(async (db) => {
      const tx = db.transaction([...data.fixture.rows.keys()], 'readwrite');
      await captureVideoReviewInTransaction(tx, id, { checkpoint: 'defer' });
      await tx.done;
    });
    const capture = new Map(data.table('sync_capture'));
    expect(capture.size).toBeGreaterThan(1);
    const original = data.table('media_library').get(id);
    const combined = data.table('video_workspaces').get(id);
    const recovery = data.table('video_workspace_drafts').get(id);
    const history = new Map(data.table('video_workspace_history'));

    await expect(mediaLibraryRootPublisher.publish(data.input)).resolves.toMatchObject({
      imported: false,
      conflicted: true,
    });

    expect(data.table('sync_capture')).toEqual(capture);
    expect(data.table('media_library').get(id)).toEqual(original);
    expect(data.table('video_workspaces').get(id)).toEqual(combined);
    expect(data.table('video_workspace_drafts').get(id)).toEqual(recovery);
    expect(data.table('video_workspace_history')).toEqual(history);
    expect(data.table('video_workspaces').has(data.projectId)).toBe(false);
  }
);

it('preserves newly imported review clocks when capture is disabled', async () => {
  const data = await restoredReviewFixture(false);
  data.table('video_workspaces').delete(data.projectId);
  data.table('video_workspace_drafts').delete(data.projectId);
  await mediaLibraryRootPublisher.publish(data.input);
  expect(data.current().revision).toBe(data.metadata.videoReview.workspace.revision);
  expect(data.table('video_workspace_drafts').get(data.projectId)).toMatchObject({
    revision: data.metadata.videoReview.draft?.revision,
  });
  expect(data.captures()).toEqual([]);
});

it.each([false, true])(
  'fences offline Quick Edit ZIP Replace with a retained source, purge=%s',
  async (purge) => {
    const data = await restoredReviewFixture(false);
    data.metadata.videoReview.workspace.revision = 20;
    data.metadata.videoReview.draft.revision = 30;
    data.input.envelope.metadata = portableJson(data.metadata);
    const native = data.current();
    data.table('video_workspaces').set(data.projectId, workspaceStorageHead(native, []));
    for (const row of workspaceStorageRows(native)) {
      data.table('video_workspace_history').set(JSON.stringify([data.projectId, row.ordinal]), row);
    }
    if (purge) {
      const otherId = 'project-asset:quick-project:other';
      data.table('video_workspaces').set(otherId, { ...data.current(), aggregateId: otherId });
      await deleteVideoWorkspaceProject(data.projectId, 20);
      expect(mocks.deletePreviewCacheProject).toHaveBeenCalledWith(data.projectId);
      expect(data.table('video_workspaces').has(data.projectId)).toBe(false);
    } else {
      expect(mocks.deletePreviewCacheProject).not.toHaveBeenCalled();
    }
    await mediaLibraryRootPublisher.publish(data.input);
    expect(data.current()).toMatchObject({ sourceAssetId: 'old-review-bytes', revision: 21 });
    expect(data.table('video_workspace_drafts').get(data.projectId)).toMatchObject({
      revision: 31,
    });
    const before = structuredClone(data.fixture.rows);
    await expect(
      commitVideoWorkspace({
        aggregateId: data.projectId,
        expectedRevision: 20,
        expectedSourceAssetId: 'old-review-bytes',
        operation: {
          id: 'stale',
          at: 1,
          target: 'annotation',
          before: null,
          after: { id: 'note', text: 'Stale', anchor: { kind: 'point', time: 1 } },
        },
      })
    ).rejects.toThrow();
    expect(data.fixture.rows).toEqual(before);
    expect(data.captures()).toEqual([]);
  }
);

it('preserves later native edits when an already committed archive checkpoint refuses a publisher retry', async () => {
  const data = await restoredReviewFixture();
  const actual = await vi.importActual<typeof import('../../../../composition/persistence/assets')>(
    '../../../../composition/persistence/assets'
  );
  mocks.checkpoint.mockImplementation(actual.appendCommittedArchiveRootInTransaction);
  data.table('asset_operations').set(data.input.session.operationId, data.input.session);
  await mediaLibraryRootPublisher.publish(data.input);
  const saved = data.current();
  await commitVideoWorkspace({
    aggregateId: saved.aggregateId,
    expectedRevision: saved.revision,
    expectedSourceAssetId: saved.sourceAssetId,
    operation: {
      id: 'later-edit',
      at: 2,
      target: 'annotation',
      before: null,
      after: { id: 'later-note', text: 'Keep later work', anchor: { kind: 'point', time: 1 } },
    },
  });
  const before = structuredClone(data.fixture.rows);
  await expect(mediaLibraryRootPublisher.publish(data.input)).rejects.toThrow('checkpoint');
  expect(data.fixture.rows).toEqual(before);
  expect(data.current().history).toHaveLength(1);
});

it('allocates restored clocks above higher sender workspace and recovery revisions', async () => {
  const data = await restoredReviewFixture();
  data.metadata.videoReview.workspace.revision = 70;
  data.metadata.videoReview.draft.revision = 80;
  data.input.envelope.metadata = portableJson(data.metadata);
  await mediaLibraryRootPublisher.publish(data.input);
  expect(data.current().revision).toBeGreaterThan(70);
  expect(data.table('video_workspace_drafts').get(data.projectId)).toMatchObject({
    revision: 81,
  });
});

async function restoredRecordingFixture(
  withReview: boolean,
  failCapture = false,
  kind: 'recording' | 'video' = 'recording'
) {
  const data = await restoredOriginalFixture(true, failCapture);
  data.fixture.rows.set('recording_telemetry', new Map());
  const base = projectAssetReviewMetadata();
  const id = 'recording:archived-recording';
  const recording = {
    id: 'archived-recording',
    filename: 'recording.webm',
    mimeType: 'video/webm',
    size: 6,
    createdAt: 1,
    lifecycle: createLibraryLifecycle('library', 1),
  };
  const telemetry = {
    recordingId: recording.id,
    actionEvents: [],
    signals: [],
    cursorTrack: null,
    viewport: null,
    captureMode: null,
    createdAt: 1,
    updatedAt: 2,
  };
  const metadata = {
    entry: {
      ...base.entry,
      id,
      kind,
      filename: recording.filename,
      source: { kind: 'recording', recordingId: recording.id },
    },
    recording: { entry: recording, telemetry },
    originalObjectId: 'original',
    ...(withReview
      ? {
          videoReview: {
            ...base.videoReview,
            workspace: { ...base.videoReview.workspace, aggregateId: id },
            draft: { ...base.videoReview.draft, aggregateId: id },
          },
        }
      : {}),
  };
  data.input.envelope.descriptor.rootId = id;
  data.input.envelope.metadata = portableJson(metadata);
  data.input.staged[0]!.ref.mimeType = 'video/webm';
  return { ...data, metadata };
}

it('captures a duplicated restored recording and telemetry as one accepted original', async () => {
  const data = await restoredRecordingFixture(false);
  const existingRecording = {
    ...data.metadata.recording.entry,
    assetId: 'existing-recording-bytes',
  };
  const existingRef = {
    ...data.input.staged[0]!.ref,
    assetId: existingRecording.assetId,
    location: { kind: 'opfs' as const, objectKey: 'objects/existing-recording-bytes' },
  };
  data.fixture.rows.get('media_library')!.set(data.metadata.entry.id, data.metadata.entry);
  data.fixture.rows.get('recordings')!.set(existingRecording.id, existingRecording);
  data.fixture.rows.get('asset_refs')!.set(existingRef.assetId, existingRef);
  const ownerKey = JSON.stringify(['recording', existingRecording.id, 'body']);
  const existingOwner = {
    assetId: existingRef.assetId,
    ownerKind: 'recording',
    ownerId: existingRecording.id,
    role: 'body',
  };
  data.fixture.rows.get('asset_owners')!.set(ownerKey, existingOwner);
  await mediaLibraryRootPublisher.publish(data.input);
  const capture = [...data.fixture.rows.get('sync_capture')!.values()]
    .map(parseSyncCaptureRecord)
    .find((row) => row?.kind === 'sync-operation');
  expect(capture).toMatchObject({
    origin: 'local-restore',
    change: {
      kind: 'media',
      rows: {
        media: { source: { kind: 'recording' } },
        recording: { filename: 'recording.webm', assetId: data.input.staged[0]!.ref.assetId },
        telemetry: { actionEvents: [], signals: [] },
      },
    },
  });
  if (
    capture?.kind !== 'sync-operation' ||
    capture.phase !== 'native' ||
    capture.change.kind !== 'media' ||
    !('recording' in capture.change.rows)
  )
    throw new Error('Expected restored recording capture.');
  expect(capture.change.rows.recording.id).not.toBe(data.metadata.recording.entry.id);
  expect(capture.change.rows.telemetry?.recordingId).toBe(capture.change.rows.recording.id);
  expect(data.fixture.rows.get('media_library')!.get(data.metadata.entry.id)).toEqual(
    data.metadata.entry
  );
  expect(data.fixture.rows.get('recordings')!.get(existingRecording.id)).toEqual(existingRecording);
  expect(data.fixture.rows.get('asset_refs')!.get(existingRef.assetId)).toEqual(existingRef);
  expect(data.fixture.rows.get('asset_owners')!.get(ownerKey)).toEqual(existingOwner);
});

it.each(['recording', 'video'] as const)(
  'captures restored %s review and original atomically with rebased revisions',
  async (kind) => {
    const data = await restoredRecordingFixture(true, true, kind);
    const before = structuredClone(data.fixture.rows);
    await expect(mediaLibraryRootPublisher.publish(data.input)).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    expect(data.fixture.rows).toEqual(before);
    data.allowCapture();
    await mediaLibraryRootPublisher.publish(data.input);
    const captures = [...data.fixture.rows.get('sync_capture')!.values()]
      .map(parseSyncCaptureRecord)
      .filter((row) => row?.kind === 'sync-operation');
    const original = captures.find((row) => row?.rootKind === 'media');
    const review = captures.find((row) => row?.rootKind === 'video-review');
    expect(captures).toHaveLength(2);
    expect(original).toMatchObject({
      origin: 'local-restore',
      change: {
        kind: 'media',
        rows: {
          recording: { filename: 'recording.webm' },
          telemetry: { actionEvents: [] },
        },
      },
    });
    expect(review).toMatchObject({
      origin: 'local-restore',
      change: {
        kind: 'video-review',
        mediaDependencies: [
          {
            mediaId: original?.rootId,
            generation: original?.generation,
            basis: [original?.operationId],
          },
        ],
      },
    });
    if (review?.phase !== 'native' || review.change.kind !== 'video-review')
      throw new Error('Expected restored recording review capture.');
    expect(review.change.rows.review.workspace.revision).toBeGreaterThan(
      data.metadata.videoReview!.workspace.revision
    );
  }
);

it('captures a restored recording original with its disposable thumbnail', async () => {
  const data = await restoredRecordingFixture(false);
  data.input.envelope.metadata = portableJson({
    ...data.metadata,
    thumbnail: { objectId: 'thumbnail', createdAt: 1, updatedAt: 2, width: 16, height: 9 },
  });
  data.input.staged.push({
    objectId: 'thumbnail',
    ref: {
      ...data.input.staged[0]!.ref,
      assetId: 'restored-thumbnail',
      mimeType: 'image/png',
      location: { kind: 'opfs', objectKey: 'objects/restored-thumbnail' },
    },
  });
  await mediaLibraryRootPublisher.publish(data.input);
  const captures = [...data.fixture.rows.get('sync_capture')!.values()]
    .map(parseSyncCaptureRecord)
    .filter((row) => row?.kind === 'sync-operation');
  expect(captures).toHaveLength(1);
  expect(captures[0]).toMatchObject({ rootKind: 'media', origin: 'local-restore' });
  expect(data.fixture.rows.get('thumbnails')!.get(data.metadata.entry.id)).toBeDefined();
  expect(mocks.checkpoint).toHaveBeenCalledOnce();
});

it('replaces a restored recording atomically while retaining its original recovery blocks', async () => {
  const data = await restoredRecordingFixture(false);
  const replacement = {
    ...data.input,
    session: { ...data.input.session, strategy: 'replace' as const },
  };
  const id = data.metadata.recording.entry.id;
  const previousRef = {
    ...data.input.staged[0]!.ref,
    assetId: 'predecessor-recording',
    location: { kind: 'opfs' as const, objectKey: 'objects/predecessor-recording' },
  };
  const previous = { ...data.metadata.recording.entry, assetId: previousRef.assetId };
  const table = (name: string) => data.fixture.rows.get(name)!;
  table('media_library').set(data.metadata.entry.id, data.metadata.entry);
  table('recordings').set(id, previous);
  table('asset_refs').set(previousRef.assetId, previousRef);
  table('asset_owners').set(JSON.stringify(['recording', id, 'body']), {
    assetId: previousRef.assetId,
    ownerKind: 'recording',
    ownerId: id,
    role: 'body',
  });
  const safety = { id, published: true };
  const block = { id, index: 0, bytes: new Uint8Array([1, 2, 3]).buffer };
  table('recording_recovery_sessions').set(id, safety);
  table('recording_recovery_blocks').set(JSON.stringify([id, 0]), block);
  mocks.checkpoint.mockRejectedValueOnce(new Error('Recording archive checkpoint failed'));
  const before = structuredClone(data.fixture.rows);
  await expect(mediaLibraryRootPublisher.publish(replacement)).rejects.toThrow(
    'archive checkpoint'
  );
  expect(data.fixture.rows).toEqual(before);
  await mediaLibraryRootPublisher.publish(replacement);
  expect(table('recordings').get(id)).toMatchObject({ assetId: data.input.staged[0]!.ref.assetId });
  expect(table('recording_recovery_sessions').get(id)).toEqual(safety);
  expect(table('recording_recovery_blocks').get(JSON.stringify([id, 0]))).toEqual(block);
  expect(table('asset_refs').has(previousRef.assetId)).toBe(false);
  const captures = [...table('sync_capture').values()]
    .map(parseSyncCaptureRecord)
    .filter((row) => row?.kind === 'sync-operation');
  expect(captures).toHaveLength(1);
  expect(captures[0]).toMatchObject({ rootKind: 'media', origin: 'local-restore' });
});

it('retires an unloaded inline copy atomically when archive Replace publishes new screenshot bytes', async () => {
  const f = await restoredOriginalFixture(false);
  const mediaId = f.entry.id;
  const oldCopy = {
    version: 1,
    kind: 'copy',
    id: JSON.stringify(['copy', 'inline-image', mediaId]),
    revision: 2,
    operationId: 'old-unload',
    phase: 'unloaded',
    target: {
      kind: 'inline-image',
      mediaId,
      createdAt: 1,
      workspaceRevision: 0,
      rootGeneration: 1,
      nativeDigest: 'a'.repeat(64),
      size: 6,
      mimeType: 'image/png',
      blobType: 'image/png',
    },
    remote: {
      binding: {
        provider: 'webdav',
        rootUrl: 'https://dav.test/root/',
        accountId: 'alice',
        spaceId: 'space',
        connectionGeneration: 1,
        profileCreatedAt: 1,
      },
      key: 'Files/original.png',
      sha256: 'b'.repeat(64),
    },
    lastUsedAt: 1,
  };
  f.fixture.rows.get('asset_residency')!.set(oldCopy.id, oldCopy);
  const entry = {
    ...f.entry,
    kind: 'screenshot' as const,
    source: { kind: 'screenshot' as const },
  };
  f.fixture.rows.get('media_library')!.set(mediaId, entry);
  mocks.runMutation.mockImplementation(
    (
      callback: (
        db: typeof f.fixture.database,
        permit: PersistenceMutationPermit
      ) => Promise<unknown>
    ) => runWithPersistenceMutationPermit((permit) => callback(f.fixture.database, permit))
  );
  const metadata = { entry, originalObjectId: 'original' };
  assertPortableJson(metadata);
  const input = {
    ...f.input,
    session: { ...f.input.session, strategy: 'replace' as const },
    envelope: { ...f.input.envelope, metadata },
  };
  const before = structuredClone(f.fixture.rows);
  mocks.checkpoint.mockRejectedValueOnce(new Error('Archive checkpoint refused'));
  await expect(mediaLibraryRootPublisher.publish(input)).rejects.toThrow(
    'Archive checkpoint refused'
  );
  expect(f.fixture.rows).toEqual(before);
  await mediaLibraryRootPublisher.publish(input);
  expect(f.fixture.rows.get('media_library')!.get(mediaId)).toMatchObject({
    blob: expect.any(Blob),
    source: { kind: 'screenshot' },
  });
  expect(f.fixture.rows.get('asset_residency')!.has(oldCopy.id)).toBe(false);
});

it.each(['video/webm;codecs=vp8', 'audio/webm;codecs=opus'])(
  'captures restored native %s after archive staging',
  async (mimeType) => {
    const { fixture, input } = await restoredOriginalFixture();
    const metadata = parsePortableMediaMetadata(input.envelope.metadata);
    const entry = {
      ...metadata.entry,
      kind: mimeType.startsWith('video/') ? ('video' as const) : ('audio' as const),
      mimeType,
    };
    const portable = { ...metadata, entry, projectAsset: { ...metadata.projectAsset!, mimeType } };
    assertPortableJson(portable);
    input.envelope.metadata = portable;
    const descriptor = {
      objectId: 'original',
      path: 'Video/source.webm',
      filename: 'source.webm',
      mimeType: mimeType.split(';')[0]!,
      size: 6,
    };
    const envelope = { ...input.envelope, objects: [descriptor] };
    const originalRef = input.staged[0]!.ref;
    mocks.createWriter.mockImplementation(async ({ mimeType }: { mimeType: string }) => ({
      assetId: originalRef.assetId,
      append: vi.fn(),
      abort: vi.fn(),
      finalize: async () => ({ ref: { ...originalRef, mimeType } }),
    }));
    const staged = await stageArchiveRootObjects({
      envelope,
      reader: {
        close: vi.fn(),
        entries: () => [],
        entry: () => ({
          ...descriptor,
          compressedSize: 6,
          crc32: 0,
          directory: false,
          text: vi.fn(),
          async pipeTo(stream: WritableStream<Uint8Array>) {
            const writer = stream.getWriter();
            await writer.write(new TextEncoder().encode('source'));
            await writer.close();
          },
        }),
      },
    });
    await mediaLibraryRootPublisher.publish({ ...input, envelope, staged });
    const captures = [...fixture.rows.get('sync_capture')!.values()]
      .map(parseSyncCaptureRecord)
      .filter((row) => row?.kind === 'sync-operation');
    expect(captures).toHaveLength(1);
    expect(captures[0]).toMatchObject({
      phase: 'native',
      origin: 'local-restore',
      change: {
        kind: 'media',
        rows: {
          media: { mimeType },
          projectAsset: { mimeType },
          ref: { mimeType, assetId: originalRef.assetId },
        },
      },
    });
    expect(envelope.objects[0]!.mimeType).toBe(mimeType.split(';')[0]);
  }
);
