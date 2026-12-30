import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PAGE_PACKAGE_ARCHIVE_MIME_TYPE } from '@sniptale/runtime-contracts/page-package';
import { createCleanupWebSnapshotRecord } from '../../../workflows/media-hub/cleanup.test-support';
import { capturePreparedDatabase } from '../infrastructure/indexed-db/core';
import { installPersistenceLockManagerForTests } from '../infrastructure/mutation-barrier';
import * as captureOwner from './capture';
import { betaV1Fixture } from '../infrastructure/indexed-db/fixtures/beta-v1';
import {
  createVideoProjectEntry,
  createMediaLibraryEntry,
  createProjectAssetEntry,
  createProjectExportEntry,
} from '../projects/index.test-support';
import { buildProjectExportMediaEntry } from '../media-library/entry-mapping';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';
import { deferCheckpointInTransaction } from './checkpoints';
import { materializeDueSyncCheckpoints } from './checkpoint-schedule';
import { captureRootKey, type SyncPendingCheckpoint } from './contracts';
import { discoverInitialSyncRoots } from './enrollment';
import { parseSyncCaptureRecord } from './guards';
import { parseSyncQueueConnection, queueConnectionKey } from './queue-model';
import {
  authorization,
  scope,
  deferred,
  createReconciliationFixture,
  installReconciliationKeyRanges,
} from './queue-reconciliation.test-support';

const io = vi.hoisted(() => ({ prepared: vi.fn(), initialize: vi.fn() }));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  capturePreparedDatabase: io.prepared,
  initDB: io.initialize,
}));

type Fixture = ReturnType<typeof createReconciliationFixture>;
const mediaId = 'recording:beta-v1-recording';
function setup() {
  const f = createReconciliationFixture();
  for (const name of [
    'web_snapshots',
    'scenario_projects',
    'scenario_versions',
    'scenario_resources',
  ])
    if (!f.rows.has(name)) f.rows.set(name, new Map());
  const ref = structuredClone(betaV1Fixture.records.asset_refs[0]);
  const owner = structuredClone(betaV1Fixture.records.asset_owners[0]);
  f.table('asset_refs').set(ref.assetId, ref);
  f.table('asset_owners').set(JSON.stringify([owner.ownerKind, owner.ownerId, owner.role]), owner);
  io.prepared.mockReturnValue(f.database);
  io.initialize.mockResolvedValue(f.database);
  return f;
}
function captures(f: Fixture) {
  return [...f.table('sync_capture').values()].flatMap((value) => {
    const row = parseSyncCaptureRecord(value);
    return row?.kind === 'sync-operation' ? [row] : [];
  });
}
function progress(f: Fixture) {
  return parseSyncQueueConnection(f.table('sync_outbox').get(queueConnectionKey(scope)))
    ?.enrollmentProgress;
}
function seedRecording(f: Fixture, id: string) {
  const recording = { ...structuredClone(betaV1Fixture.records.recordings[0]), id };
  const media = {
    ...structuredClone(betaV1Fixture.records.media_library[0]),
    id: `recording:${id}`,
    source: { kind: 'recording', recordingId: id },
  };
  const owner = { ...structuredClone(betaV1Fixture.records.asset_owners[0]), ownerId: id };
  f.table('recordings').set(id, recording);
  f.table('media_library').set(media.id, media);
  f.table('asset_owners').set(JSON.stringify([owner.ownerKind, owner.ownerId, owner.role]), owner);
  return media.id;
}
async function captureNative(f: Fixture, id: string) {
  const db = capturePreparedDatabase();
  if (!db) throw new Error('Missing prepared fixture database');
  const tx = db.transaction([...f.rows.keys()], 'readwrite');
  const result = await captureOwner.captureMediaInTransaction(tx, id);
  await tx.done;
  return result;
}
function holdDiscovery(f: Fixture) {
  const reached = deferred();
  const release = deferred();
  const transaction = f.database.transaction.bind(f.database);
  let held = false;
  vi.spyOn(f.database, 'transaction').mockImplementation((stores, mode) => {
    const tx = transaction(stores, mode);
    if (mode !== 'readonly' || held) return tx;
    const objectStore = tx.objectStore.bind(tx);
    vi.spyOn(tx, 'objectStore').mockImplementation((name) => {
      const store = objectStore(name);
      if (name === 'media_library' && !held) {
        held = true;
        const getAllKeys = store.getAllKeys;
        vi.spyOn(store, 'getAllKeys').mockImplementation(async (query, count) => {
          const keys = await getAllKeys(query, count);
          reached.resolve();
          await release.promise;
          return keys;
        });
      }
      return store;
    });
    return tx;
  });
  return { reached, release };
}
beforeEach(() => {
  vi.clearAllMocks();
  installReconciliationKeyRanges();
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('IDBKeyRange', {
    ...globalThis.IDBKeyRange,
    bound: (lower: string, upper: string, lowerOpen = false, upperOpen = false) => ({
      lower,
      upper,
      lowerOpen,
      upperOpen,
    }),
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('Unexpected network');
    })
  );
});
afterEach(() => {
  installPersistenceLockManagerForTests(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('captures a saved native root that predates enrollment through the real capture owner', async () => {
  const f = setup();
  const source = structuredClone(f.table('media_library'));
  expect(await discoverInitialSyncRoots(scope, authorization)).toEqual({
    captured: 1,
    existing: 0,
    refused: 0,
    remaining: true,
  });
  expect(captures(f)).toHaveLength(1);
  expect(captures(f)[0]).toMatchObject({
    rootKind: 'media',
    rootId: mediaId,
    generation: 1,
    basis: [],
    phase: 'native',
    change: { kind: 'media', rows: { recording: { id: 'beta-v1-recording' } } },
  });
  expect(f.table('media_library')).toEqual(source);
  expect(io.initialize).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('enrolls a retained source through its project rather than independent discovery', async () => {
  const f = setup();
  const media = betaV1Fixture.records.media_library[0];
  f.table('media_library').set(mediaId, { ...media, savedIndependently: false });
  const project = createVideoProjectEntry({
    id: 'with-source',
    baseRecordingId: 'beta-v1-recording',
    source: { kind: 'recording', recordingId: 'beta-v1-recording' },
  });
  f.table('video_projects').set(project.id, project);

  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
    captured: 0,
    existing: 1,
    refused: 0,
  });
  expect(captures(f)).toEqual([]);

  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
    captured: 1,
    refused: 0,
  });
  expect(
    captures(f)
      .map((op) => op.rootId)
      .sort()
  ).toEqual([mediaId, project.id].sort());
});

it('resumes bounded native pages after a worker restart and completes empty source families once', async () => {
  const f = setup();
  f.table('media_library').clear();
  for (let index = 0; index < 70; index++)
    seedRecording(f, `enroll-${String(index).padStart(3, '0')}`);
  expect(await discoverInitialSyncRoots(scope, authorization)).toEqual({
    captured: 64,
    existing: 0,
    refused: 0,
    remaining: true,
  });
  expect(progress(f)).toEqual({
    scanVersion: 2,
    authorization,
    revision: 1,
    source: 'media',
    afterKey: 'recording:enroll-063',
  });
  const accepted = structuredClone(captures(f));
  const replacement = setup();
  replacement.rows.clear();
  for (const [name, rows] of structuredClone(f.rows)) replacement.rows.set(name, rows);
  expect(await discoverInitialSyncRoots(scope, authorization)).toEqual({
    captured: 6,
    existing: 0,
    refused: 0,
    remaining: true,
  });
  expect(captures(replacement)).toHaveLength(70);
  for (const row of accepted) expect(replacement.table('sync_capture').get(row.key)).toEqual(row);
  for (let index = 0; index < 4; index++) await discoverInitialSyncRoots(scope, authorization);
  expect(progress(replacement)).toMatchObject({ source: 'complete', afterKey: null });
  const complete = structuredClone(replacement.rows);
  expect(await discoverInitialSyncRoots(scope, authorization)).toEqual({
    captured: 0,
    existing: 0,
    refused: 0,
    remaining: false,
  });
  expect(replacement.rows).toEqual(complete);
});

it('does not duplicate a native write accepted after discovery and before initial capture', async () => {
  const f = setup();
  const hold = holdDiscovery(f);
  const pending = discoverInitialSyncRoots(scope, authorization);
  await hold.reached.promise;
  const accepted = await captureNative(f, mediaId);
  const before = structuredClone(f.table('sync_capture'));
  hold.release.resolve();
  expect(await pending).toEqual({ captured: 0, existing: 1, refused: 0, remaining: true });
  expect(captures(f)).toHaveLength(1);
  expect(f.table('sync_capture')).toEqual(before);
  expect(captures(f)[0]?.operationId).toBe(accepted?.operationId);
});

it('does not recreate a native root deleted after discovery', async () => {
  const f = setup();
  const hold = holdDiscovery(f);
  const pending = discoverInitialSyncRoots(scope, authorization);
  await hold.reached.promise;
  f.table('media_library').delete(mediaId);
  hold.release.resolve();
  expect(await pending).toEqual({ captured: 0, existing: 1, refused: 0, remaining: true });
  expect(captures(f)).toHaveLength(0);
  expect(f.table('media_library').has(mediaId)).toBe(false);
});

it.each([true, false])(
  'preserves retained root state through tombstone or recreation: deleted=%s',
  async (deleted) => {
    const f = setup();
    const rootKey = captureRootKey(scope.spaceId, 'media', mediaId);
    const key = JSON.stringify(['root-state', rootKey]);
    const state = {
      version: 1,
      kind: 'root-state',
      key,
      createdAt: 1,
      spaceId: scope.spaceId,
      rootKind: 'media',
      rootId: mediaId,
      rootKey,
      generation: 7,
      basis: ['33333333-3333-4333-8333-333333333333'],
      ...(deleted ? { deleted: true } : {}),
    };
    expect(parseSyncCaptureRecord(state)).not.toBeNull();
    f.table('sync_capture').set(key, state);
    expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
      captured: 0,
      existing: 1,
    });
    expect(f.table('sync_capture').get(key)).toEqual(state);
    expect(captures(f)).toHaveLength(0);
  }
);

it.each(['authorization', 'paused', 'profile'] as const)(
  'refuses late %s changes without advancing enrollment or duplicating accepted captures',
  async (kind) => {
    const f = setup();
    f.table('media_library').clear();
    seedRecording(f, 'first');
    seedRecording(f, 'second');
    const transaction = f.database.transaction.bind(f.database);
    let writes = 0;
    vi.spyOn(f.database, 'transaction').mockImplementation((stores, mode) => {
      if (mode === 'readwrite' && ++writes === 2) {
        if (kind === 'authorization')
          f.table('sync_connection').set('connection', {
            ...f.connection,
            identity: { ...authorization, revision: 2 },
          });
        if (kind === 'paused')
          f.table('sync_connection').set('connection', { ...f.connection, phase: 'paused' });
        if (kind === 'profile')
          f.table('sync_capture').set('profile', { ...f.profile, createdAt: 2 });
      }
      return transaction(stores, mode);
    });
    await expect(discoverInitialSyncRoots(scope, authorization)).rejects.toThrow();
    expect(captures(f)).toHaveLength(1);
    expect(captures(f)[0]?.rootId).toBe('recording:first');
    expect(progress(f)).toBeUndefined();
    const accepted = structuredClone(captures(f)[0]);
    f.table('sync_connection').set('connection', f.connection);
    f.table('sync_capture').set('profile', f.profile);
    expect(await discoverInitialSyncRoots(scope, authorization)).toEqual({
      captured: 1,
      existing: 1,
      refused: 0,
      remaining: true,
    });
    expect(captures(f)).toHaveLength(2);
    expect(f.table('sync_capture').get(accepted!.key)).toEqual(accepted);
  }
);

it('preserves completed native captures when the final enrollment cursor write exceeds quota', async () => {
  const f = setup();
  f.failNextProgressWrite();
  await expect(discoverInitialSyncRoots(scope, authorization)).rejects.toMatchObject({
    name: 'QuotaExceededError',
  });
  expect(progress(f)).toBeUndefined();
  const accepted = structuredClone(captures(f));
  expect(accepted).toHaveLength(1);
  expect(await discoverInitialSyncRoots(scope, authorization)).toEqual({
    captured: 0,
    existing: 1,
    refused: 0,
    remaining: true,
  });
  expect(captures(f)).toEqual(accepted);
});

it('keeps legacy queue connections valid without synthesizing enrollment progress', async () => {
  const f = setup();
  await discoverInitialSyncRoots(scope, authorization);
  const row = parseSyncQueueConnection(f.table('sync_outbox').get(queueConnectionKey(scope)))!;
  const { enrollmentProgress: ignored, ...legacy } = row;
  void ignored;
  expect(parseSyncQueueConnection(legacy)).toEqual(legacy);
  expect(Object.hasOwn(parseSyncQueueConnection(legacy)!, 'enrollmentProgress')).toBe(false);
});

it.each([
  null,
  undefined,
  {},
  { authorization, revision: 0, source: 'media', afterKey: null },
  { authorization, revision: Number.MAX_SAFE_INTEGER + 1, source: 'media', afterKey: null },
  { authorization: {}, revision: 1, source: 'media', afterKey: null },
  { authorization, revision: 1, source: 'unknown', afterKey: null },
  { authorization, scanVersion: 3, revision: 1, source: 'complete', afterKey: null },
  { authorization, revision: 1, source: 'media', afterKey: {} },
  { authorization, revision: 1, source: 'media', afterKey: NaN },
  { authorization, revision: 1, source: 'complete', afterKey: 'must-be-null' },
])(
  'refuses malformed enrollment continuation without repairing evidence: %j',
  async (enrollmentProgress) => {
    const f = setup();
    await discoverInitialSyncRoots(scope, authorization);
    const row = parseSyncQueueConnection(f.table('sync_outbox').get(queueConnectionKey(scope)))!;
    const invalid = { ...row, enrollmentProgress };
    expect(parseSyncQueueConnection(invalid)).toBeNull();
    f.table('sync_outbox').set(row.key, invalid);
    const before = structuredClone(f.rows);
    await expect(discoverInitialSyncRoots(scope, authorization)).rejects.toThrow(
      'Invalid sync queue connection'
    );
    expect(f.rows).toEqual(before);
  }
);

it('keeps uncaptured pending project ownership during initial discovery', async () => {
  const f = setup();
  f.table('media_library').clear();
  f.table('sync_capture').set('profile', { ...f.profile, checkpointIntervalMs: 300000 });
  const entry = createVideoProjectEntry({ id: 'pending-project', name: 'Latest local edits' });
  f.table('video_projects').set(entry.id, entry);
  const db = capturePreparedDatabase();
  if (!db) throw new Error('Expected prepared enrollment database');
  const tx = db.transaction(['sync_capture'], 'readwrite');
  const pending = await deferCheckpointInTransaction(
    tx,
    { rootKind: 'video-project', rootId: entry.id },
    100
  );
  await tx.done;
  if (!pending) throw new Error('Expected pending project ownership');
  await discoverInitialSyncRoots(scope, authorization);
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
    captured: 0,
    existing: 1,
    refused: 0,
  });
  expect(f.table('sync_capture').get(pending.key)).toEqual(pending);
  expect(captures(f)).toHaveLength(0);
  expect(f.table('video_projects').get(entry.id)).toEqual(entry);
});

it('immediately captures a preexisting project during interval-enabled initial discovery', async () => {
  const f = setup();
  f.table('media_library').clear();
  f.table('sync_capture').set('profile', { ...f.profile, checkpointIntervalMs: 300000 });
  const entry = createVideoProjectEntry({
    id: 'preexisting-project',
    name: 'Existing local project',
  });
  f.table('video_projects').set(entry.id, entry);
  await discoverInitialSyncRoots(scope, authorization);
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
    captured: 1,
    refused: 0,
  });
  expect(captures(f)).toHaveLength(1);
  expect(captures(f)[0]).toMatchObject({
    rootId: entry.id,
    phase: 'native',
    change: { kind: 'video-project', rows: { project: entry } },
  });
  expect(
    [...f.table('sync_capture').values()]
      .map(parseSyncCaptureRecord)
      .filter((row) => row?.kind === 'pending-checkpoint')
  ).toHaveLength(0);
});

it('preserves pending work created after initial root discovery and before capture', async () => {
  const f = setup();
  f.table('sync_capture').set('profile', { ...f.profile, checkpointIntervalMs: 300000 });
  const held = holdDiscovery(f);
  const discovery = discoverInitialSyncRoots(scope, authorization);
  await held.reached.promise;
  const db = capturePreparedDatabase();
  if (!db) throw new Error('Expected prepared enrollment database');
  const tx = db.transaction(['sync_capture'], 'readwrite');
  const pending = await deferCheckpointInTransaction(
    tx,
    { rootKind: 'media', rootId: mediaId },
    100
  );
  await tx.done;
  if (!pending) throw new Error('Expected pending root');
  held.release.resolve();
  expect(await discovery).toMatchObject({ captured: 0, existing: 1, refused: 0 });
  expect(f.table('sync_capture').get(pending.key)).toEqual(pending);
  expect(captures(f)).toHaveLength(0);
  expect(f.table('media_library').get(mediaId)).toEqual(betaV1Fixture.records.media_library[0]);
});

it.each([false, true])(
  'enrolls imported Image source without changing original ownership, edited=%s',
  async (edited) => {
    const f = setup();
    f.table('media_library').clear();
    f.table('recordings').clear();
    for (const name of ['project_assets', 'image_workspaces', 'aggregate_presentations'])
      if (!f.rows.has(name)) f.rows.set(name, new Map());
    const ref = {
      assetId: 'enrolled-image',
      createdAt: 1,
      location: { kind: 'opfs' as const, objectKey: 'objects/enrolled-image' },
      mimeType: 'image/png',
      size: 8,
      sha256: null,
    };
    const child = createProjectAssetEntry({
      id: 'enrolled-image-child',
      assetId: ref.assetId,
      size: ref.size,
      mimeType: ref.mimeType,
    });
    const media = createMediaLibraryEntry({
      id: `project-asset:${child.id}`,
      kind: 'image',
      source: { kind: 'project-asset', projectAssetId: child.id },
      size: ref.size,
      mimeType: ref.mimeType,
      workspaceRevision: edited ? 2 : 0,
      imageContentState: edited ? 'edited' : 'original',
      lifecycle: { savedAt: 1, updatedAt: 1, storageClass: 'library' },
    });
    const owner = {
      assetId: ref.assetId,
      ownerKind: 'project-asset',
      ownerId: child.id,
      role: 'body',
    };
    f.table('media_library').set(media.id, media);
    f.table('project_assets').set(child.id, child);
    f.table('asset_refs').set(ref.assetId, ref);
    const ownerKey = JSON.stringify(['project-asset', child.id, 'body']);
    f.table('asset_owners').set(ownerKey, owner);
    const workspace = {
      aggregateId: media.id,
      revision: 2,
      createdAt: 1,
      updatedAt: 2,
      sourceTitle: null,
      sourceUrl: null,
      document: createPersistedEditorDocumentFixture(createEditorDocumentFixture(), ref.assetId),
    };
    if (edited) f.table('image_workspaces').set(media.id, workspace);
    expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
      captured: 1,
      refused: 0,
    });
    const captured = captures(f);
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      rootId: media.id,
      change: {
        kind: edited ? 'image' : 'media',
        rows: {
          media,
          projectAsset: child,
          ...(edited ? { workspace, originalRef: ref } : { ref }),
        },
      },
    });
    expect(f.table('media_library').get(media.id)).toEqual(media);
    expect(f.table('project_assets').get(child.id)).toEqual(child);
    expect(f.table('asset_owners').get(ownerKey)).toEqual(owner);
    expect(f.table('asset_refs').get(ref.assetId)).toEqual(ref);
    expect(fetch).not.toHaveBeenCalled();
  }
);

it('enrolls a linked image project with a hidden original and no extra native media row', async () => {
  const f = setup();
  f.table('media_library').clear();
  const source = createMediaLibraryEntry({
    id: 'hidden-original',
    kind: 'screenshot',
    source: { kind: 'screenshot' },
    blob: new Blob(['original'], { type: 'image/png' }),
    size: 8,
    workspaceRevision: 0,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    savedIndependently: false,
  });
  const ref = {
    assetId: 'image-bitmap',
    createdAt: 1,
    location: { kind: 'opfs' as const, objectKey: 'objects/image-bitmap' },
    mimeType: 'image/png',
    size: 8,
    sha256: null,
  };
  const workspace = {
    aggregateId: 'linked-project',
    sourceMediaId: source.id,
    revision: 1,
    createdAt: 1,
    updatedAt: 2,
    sourceTitle: null,
    sourceUrl: null,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    document: createPersistedEditorDocumentFixture(createEditorDocumentFixture(), ref.assetId),
  };
  f.table('media_library').set(source.id, source);
  f.table('image_workspaces').set(workspace.aggregateId, workspace);
  f.table('asset_refs').set(ref.assetId, ref);

  for (let index = 0; index < 4; index++) {
    await expect(discoverInitialSyncRoots(scope, authorization)).resolves.toMatchObject({
      captured: 0,
      refused: 0,
    });
  }
  expect(captures(f)).toEqual([]);
  await expect(discoverInitialSyncRoots(scope, authorization)).resolves.toMatchObject({
    captured: 1,
    refused: 0,
    remaining: false,
  });
  const operations = captures(f);
  const original = operations.find((item) => item.rootKind === 'media');
  expect(original).toMatchObject({
    rootId: source.id,
    change: { kind: 'image', rows: { savedIndependently: false } },
  });
  expect(operations.find((item) => item.rootKind === 'image-project')).toMatchObject({
    rootId: workspace.aggregateId,
    change: {
      kind: 'image',
      rows: { workspace },
      mediaDependencies: [{ mediaId: source.id, generation: 1, basis: [original!.operationId] }],
    },
  });
  expect([...f.table('media_library').keys()]).toEqual([source.id]);
});

function pendingRoots(f: Fixture): SyncPendingCheckpoint[] {
  return [...f.table('sync_capture').values()].flatMap((raw) => {
    const row = parseSyncCaptureRecord(raw);
    return row?.kind === 'pending-checkpoint' ? [row] : [];
  });
}

function brokenProject(f: Fixture) {
  const entry = createVideoProjectEntry({
    id: 'refused',
    name: 'My recording',
    baseRecordingId: 'missing-recording',
    source: { kind: 'recording', recordingId: 'missing-recording' },
  });
  f.table('video_projects').set(entry.id, entry);
  return entry;
}

async function startProjectEnrollment() {
  const f = setup();
  f.table('media_library').clear();
  f.table('sync_capture').set('profile', { ...f.profile, checkpointIntervalMs: 300000 });
  const entry = brokenProject(f);
  await discoverInitialSyncRoots(scope, authorization);
  return { f, entry };
}

it('resumes after refusal at a page boundary', async () => {
  const f = setup();
  f.table('media_library').clear();
  for (let index = 0; index < 65; index++)
    seedRecording(f, `batch-${String(index).padStart(2, '0')}`);
  const recording = f.table('recordings').get('batch-63');
  f.table('recordings').delete('batch-63');
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
    captured: 63,
    refused: 1,
    remaining: true,
    advanced: true,
  });
  expect(progress(f)).toMatchObject({ source: 'media', afterKey: 'recording:batch-63' });
  expect(pendingRoots(f)).toMatchObject([
    {
      ...scope,
      rootKind: 'media',
      rootId: 'recording:batch-63',
      enrollmentFailure: { reason: 'unsupported-root' },
      flushRequested: true,
    },
  ]);
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
    captured: 1,
    refused: 0,
  });
  expect(captures(f).some((item) => item.rootId === 'recording:batch-64')).toBe(true);
  for (let index = 0; index < 4; index++) await discoverInitialSyncRoots(scope, authorization);
  expect(progress(f)).toMatchObject({ source: 'complete', scanVersion: 2 });
  const restarted = setup();
  for (const [name, rows] of structuredClone(f.rows)) restarted.rows.set(name, rows);
  expect(await materializeDueSyncCheckpoints(scope, authorization)).toMatchObject({ refused: 1 });
  expect(pendingRoots(restarted)).toEqual(pendingRoots(f));
  restarted.table('recordings').set('batch-63', recording);
  expect(await materializeDueSyncCheckpoints(scope, authorization)).toMatchObject({ captured: 1 });
  expect(pendingRoots(restarted)).toEqual([]);
  expect(captures(restarted)).toHaveLength(65);
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({ remaining: false });
  expect(await materializeDueSyncCheckpoints(scope, authorization)).toMatchObject({ captured: 0 });
  expect(captures(restarted)).toHaveLength(65);
});

it('rolls back the refusal and the cursor together before an explicit retry', async () => {
  const { f, entry } = await startProjectEnrollment();
  const before = structuredClone(progress(f));
  f.failNextProgressWrite();
  await expect(discoverInitialSyncRoots(scope, authorization)).rejects.toMatchObject({
    name: 'QuotaExceededError',
  });
  expect(progress(f)).toEqual(before);
  expect(pendingRoots(f)).toEqual([]);
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({ refused: 1 });
  expect(pendingRoots(f)).toMatchObject([
    {
      rootKind: 'video-project',
      rootId: entry.id,
      enrollmentFailure: { reason: 'unsupported-root', label: entry.project.name },
    },
  ]);
  expect(f.table('video_projects').get(entry.id)).toEqual(entry);
  expect(captures(f)).toEqual([]);
});

it('parallel discovery preserves one pending target', async () => {
  installPersistenceLockManagerForTests({
    request: async (_name, _options, operation) => operation({}),
  });
  const f = setup();
  f.table('recordings').clear();
  const held = holdDiscovery(f);
  const old = discoverInitialSyncRoots(scope, authorization);
  await held.reached.promise;
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({ refused: 1 });
  const pending = structuredClone(pendingRoots(f));
  expect(pending).toHaveLength(1);
  held.release.resolve();
  await old;
  expect(pendingRoots(f)).toEqual(pending);
  expect(progress(f)?.revision).toBe(1);
});

it('retries a refused root without reviving deleted data', async () => {
  const { f, entry } = await startProjectEnrollment();
  await discoverInitialSyncRoots(scope, authorization);
  const pending = pendingRoots(f)[0]!;
  const db = capturePreparedDatabase()!;
  const tx = db.transaction([...f.rows.keys()], 'readwrite');
  await tx.objectStore('video_projects').delete(entry.id);
  await captureOwner.captureDeletionInTransaction(tx, 'video-project', entry.id);
  await tx.done;
  const late = db.transaction([...f.rows.keys()], 'readwrite');
  expect(await captureOwner.captureRootCheckpointInTransaction(late, pending)).toBeNull();
  await late.done;
  expect(pendingRoots(f)).toEqual([]);
  expect(captures(f)).toMatchObject([{ change: { kind: 'tombstone' } }]);
  expect(f.table('video_projects').has(entry.id)).toBe(false);
});

it('rechecks the recreated root before retry', async () => {
  const { f, entry } = await startProjectEnrollment();
  await discoverInitialSyncRoots(scope, authorization);
  const pending = pendingRoots(f)[0]!;
  const db = capturePreparedDatabase()!;
  const replacement = createVideoProjectEntry({ id: entry.id, createdAt: 200, name: 'New' });
  const write = db.transaction([...f.rows.keys()], 'readwrite');
  await write.objectStore('video_projects').delete(entry.id);
  await write.objectStore('video_projects').put(replacement);
  await captureOwner.captureVideoProjectInTransaction(write, entry.id);
  await write.done;
  const next = pendingRoots(f)[0]!;
  expect(next.revision).not.toBe(pending.revision);
  expect(next.enrollmentFailure).toBeUndefined();
  const late = db.transaction([...f.rows.keys()], 'readwrite');
  expect(await captureOwner.captureRootCheckpointInTransaction(late, pending)).toBeNull();
  await late.done;
  expect(pendingRoots(f)).toEqual([next]);
  expect(await materializeDueSyncCheckpoints(scope, authorization)).toMatchObject({ captured: 1 });
  expect(captures(f)).toMatchObject([{ change: { rows: { project: replacement } } }]);
});

it('repairs legacy complete enrollment once without recapturing an established root', async () => {
  const f = setup();
  await discoverInitialSyncRoots(scope, authorization);
  const accepted = structuredClone(captures(f));
  const row = parseSyncQueueConnection(f.table('sync_outbox').get(queueConnectionKey(scope)))!;
  f.table('sync_outbox').set(row.key, {
    ...row,
    enrollmentProgress: { authorization, revision: 7, source: 'complete', afterKey: null },
  });
  const project = createVideoProjectEntry({ id: 'newly-supported' });
  f.table('video_projects').set(project.id, project);
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
    captured: 0,
    existing: 1,
    remaining: true,
  });
  expect(progress(f)).toMatchObject({ scanVersion: 2, revision: 8 });
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({ captured: 1 });
  for (let index = 0; index < 3; index++) await discoverInitialSyncRoots(scope, authorization);
  const before = structuredClone(f.rows);
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({ remaining: false });
  expect(f.rows).toEqual(before);
  expect(captures(f)).toHaveLength(2);
  expect(captures(f)).toContainEqual(accepted[0]);
});

it.each([32, 33])(
  'captures a preexisting project with all %i saved export references',
  async (count) => {
    const f = setup();
    f.table('media_library').clear();
    const project = createVideoProjectEntry({ id: 'existing-montage' });
    f.table('video_projects').set(project.id, project);
    const exports = Array.from({ length: count }, (_, index) => {
      const id = `result-${index}`;
      const assetId = `bytes-${id}`;
      const entry = createProjectExportEntry({ id, assetId, projectId: project.id });
      const media = buildProjectExportMediaEntry(entry);
      f.table('project_exports').set(id, entry);
      f.table('media_library').set(media.id, media);
      f.table('asset_refs').set(assetId, {
        assetId,
        createdAt: 1,
        location: { kind: 'opfs', objectKey: `objects/${assetId}` },
        mimeType: entry.mimeType,
        size: entry.size,
        sha256: null,
      });
      f.table('asset_owners').set(JSON.stringify(['project-export', id, 'body']), {
        assetId,
        ownerId: id,
        ownerKind: 'project-export',
        role: 'body',
      });
      return entry;
    });
    expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
      captured: count,
      refused: 0,
    });
    expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
      captured: 1,
      refused: 0,
    });
    const capture = captures(f).find((row) => row.rootId === project.id);
    if (capture?.phase !== 'native' || capture.change.kind !== 'video-project')
      throw new Error('Missing enrolled project');
    const rows = capture.change.rows;
    expect(new Set(rows.exports)).toEqual(new Set(exports));
    expect(new Set(rows.refs.map((ref) => ref.assetId))).toEqual(
      new Set(exports.map((item) => item.assetId))
    );
    expect(new Set(rows.media.map((item) => item.id))).toEqual(
      new Set(exports.map((item) => `export:${item.id}`))
    );
    expect(pendingRoots(f)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  }
);

it('retries a saved web snapshot after its native package metadata becomes available', async () => {
  const f = setup();
  f.table('media_library').clear();
  const snapshot = createCleanupWebSnapshotRecord('snapshot');
  const media = createMediaLibraryEntry({
    id: snapshot.id,
    kind: 'web-archive',
    source: { kind: 'web-snapshot', snapshotId: snapshot.id },
    size: snapshot.size,
    mimeType: PAGE_PACKAGE_ARCHIVE_MIME_TYPE,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
  });
  f.table('media_library').set(media.id, media);
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({ refused: 1 });
  f.table('web_snapshots').set(snapshot.id, snapshot);
  for (const [assetId, role, size, mimeType] of [
    [snapshot.packageAssetId, 'package', snapshot.size, PAGE_PACKAGE_ARCHIVE_MIME_TYPE],
    [
      snapshot.screenshotAssetId,
      'screenshot',
      snapshot.screenshotSize,
      snapshot.screenshotMimeType,
    ],
  ] as const) {
    f.table('asset_refs').set(assetId, {
      assetId,
      createdAt: 1,
      location: { kind: 'opfs', objectKey: `objects/${assetId}` },
      mimeType,
      size,
      sha256: null,
    });
    f.table('asset_owners').set(JSON.stringify(['web-snapshot', snapshot.id, role]), {
      assetId,
      ownerId: snapshot.id,
      ownerKind: 'web-snapshot',
      role,
    });
  }
  expect(await materializeDueSyncCheckpoints(scope, authorization)).toMatchObject({ captured: 1 });
  expect(captures(f)).toMatchObject([
    { rootId: media.id, change: { kind: 'media', rows: { webSnapshot: snapshot } } },
  ]);
  expect(pendingRoots(f)).toEqual([]);
});

it('retains a saved root when capture returns no operation and no coverage', async () => {
  const f = setup();
  vi.spyOn(captureOwner, 'captureMediaInTransaction').mockResolvedValueOnce(null);
  expect(await discoverInitialSyncRoots(scope, authorization)).toMatchObject({
    captured: 0,
    existing: 0,
    refused: 1,
  });
  expect(pendingRoots(f)).toMatchObject([
    { rootId: mediaId, enrollmentFailure: { reason: 'capture-failed' } },
  ]);
  expect(await materializeDueSyncCheckpoints(scope, authorization)).toMatchObject({ captured: 1 });
  expect(captures(f)).toMatchObject([{ rootId: mediaId }]);
});

it('does not enqueue deleted data between the aborted freeze and the cursor commit', async () => {
  const f = setup();
  f.table('recordings').clear();
  const transaction = f.database.transaction.bind(f.database);
  let writes = 0;
  vi.spyOn(f.database, 'transaction').mockImplementation((stores, mode) => {
    if (mode === 'readwrite' && ++writes === 2) f.table('media_library').delete(mediaId);
    return transaction(stores, mode);
  });
  await discoverInitialSyncRoots(scope, authorization);
  expect(writes).toBe(2);
  expect(pendingRoots(f)).toEqual([]);
  expect(f.table('media_library').has(mediaId)).toBe(false);
  expect(progress(f)?.source).toBe('video-project');
});
