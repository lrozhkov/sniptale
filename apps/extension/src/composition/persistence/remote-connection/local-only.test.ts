import { initDB } from '../infrastructure/indexed-db/core';
import { createNativeCapture } from '../sync-capture/test-support/frozen-snapshot-database';
import { preparedOutgoingOperationKey } from '../sync-capture/outgoing';
import { parseRootEnvelope } from '../../../workflows/media-hub-backup/v6/codec';
import { planRetainedLibrary } from '../../../workflows/sync-transfer/retained-library';
import { readLocalOnlyCatalog } from '../../../workflows/sync-transfer/catalog-view';
import { createSyncAttempt, hashSyncText } from '../../../workflows/sync-transfer/wire-record';
import {
  queueHash,
  parseSyncQueueOperation,
  queueOperationKey,
  parseSyncQueueConnection,
  queueConnectionKey,
} from '../sync-capture/queue-model';
// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createReviewWorkspaceStoreFixture } from '../review-workspaces/store.test-support';
import { EXPECTED_STORES } from '../infrastructure/indexed-db/core.stores';
import {
  assetResidencyCopyId,
  type AssetResidencyCopy,
  type AssetResidencyTarget,
} from '../assets/residency-records';
import { digestCapturedImageRows } from '../sync-capture/image-snapshot';
import { createMediaLibraryEntry, createVideoProjectEntry } from '../projects/index.test-support';
import { captureVideoProjectInTransaction } from '../sync-capture/capture';
import { loadSyncCatalogCache, syncCatalogSnapshotDigest } from '../sync-catalog/catalog-cache';
import { createCatalogParts } from '../sync-catalog/catalog-parts';
import { reference } from '../sync-capture/test-support/freeze';
import { assertSyncLocalOnlySettled, completeSyncLocalOnly as retireProfile } from './local-only';
import { loadSyncConnection, checkSyncConnectionAdmission } from './store';
import type { SyncConnectionMetadata } from './model';
import { parseSyncCaptureRecord } from '../sync-capture/guards';
import { captureRootKey, pendingCheckpointKey } from '../sync-capture/contracts';
import { enqueueSyncQueueOperation, commandSyncQueueOperation } from '../sync-capture/queue';
const io = vi.hoisted(() => ({ db: vi.fn(), read: vi.fn() }));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: io.db,
}));
vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  readAssetFile: io.read,
}));
const connection: SyncConnectionMetadata = {
  version: 1,
  kind: 'sync-connection',
  key: 'connection',
  binding: {
    provider: 'webdav',
    rootUrl: 'https://dav.test/root/',
    accountId: 'user',
    spaceId: 'space',
    profileCreatedAt: 1,
    connectionGeneration: 1,
  },
  identity: { incarnation: '10000000-0000-4000-8000-000000000001', revision: 2 },
  phase: 'paused',
  updateNonce: null,
  credentialId: '10000000-0000-4000-8000-000000000002',
  storagePolicy: { version: 1, mode: 'on-demand' },
};
function emptyCatalog(spaceId = connection.binding.spaceId) {
  return {
    version: 1,
    key: 'active',
    spaceId,
    connectionGeneration: 1,
    profileCreatedAt: 1,
    manifests: [],
  };
}
const snapshotDigest = syncCatalogSnapshotDigest(emptyCatalog(), connection.binding)!;
function completeSyncLocalOnly(expected: SyncConnectionMetadata, digest: string) {
  return retireProfile(expected, digest, readLocalOnlyCatalog);
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('navigator', {
    locks: { request: async (_name: string, _options: unknown, work: () => unknown) => work() },
  });
  vi.stubGlobal('IDBKeyRange', {
    bound: (lower: string, upper: string, lowerOpen = false) => ({ lower, upper, lowerOpen }),
  });
  io.read.mockResolvedValue(new Blob([new Uint8Array(3)]));
});
afterEach(() => vi.unstubAllGlobals());
function fixture() {
  const data = createReviewWorkspaceStoreFixture(() => false);
  data.rows.clear();
  for (const name of EXPECTED_STORES) data.rows.set(name, new Map());
  let failClear = false;
  const db = {
    transaction(names: string[], mode: string) {
      const tx = data.database.transaction(names, mode);
      return {
        objectStore(name: string) {
          const store = tx.objectStore(name);
          return {
            ...store,
            clear: async () => {
              for (const key of await store.getAllKeys()) await store.delete(key);
              if (failClear && name === 'sync_capture')
                throw new DOMException('No space', 'QuotaExceededError');
            },
          };
        },
        abort: () => tx.abort(),
        get done() {
          return tx.done;
        },
      };
    },
  };
  io.db.mockResolvedValue(db);
  const table = (name: string) => data.rows.get(name)!;
  table('sync_catalog_cache').set('active', emptyCatalog());
  table('sync_capture').set('profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    enabled: true,
    createdAt: 1,
    spaceId: 'space',
    connectionGeneration: 1,
  });
  table('sync_connection').set('connection', structuredClone(connection));
  table('sync_connection').set('credential', {
    key: 'credential',
    encrypted: 'synthetic-opaque-envelope',
  });
  const ref = reference('original', 'image/png', 3);
  const media = createMediaLibraryEntry({
    id: 'image',
    source: { kind: 'stored-asset', assetId: ref.assetId },
    kind: 'image',
    mimeType: ref.mimeType,
    size: ref.size,
    lifecycle: { storageClass: 'temporary', savedAt: null, updatedAt: 1 },
  });
  table('asset_refs').set(ref.assetId, ref);
  table('media_library').set(media.id, media);
  table('asset_owners').set(JSON.stringify(['media-library', media.id, 'source']), {
    ownerKind: 'media-library',
    ownerId: media.id,
    role: 'source',
    assetId: ref.assetId,
  });
  table('asset_residency').set('settings', {
    version: 1,
    kind: 'settings',
    id: 'settings',
    revision: 0,
    budgetBytes: 1024,
  });
  return {
    ...data,
    table,
    db,
    media,
    ref,
    failClear: (value = true) => {
      failClear = value;
    },
  };
}
const project = createVideoProjectEntry({ name: 'Latest local edit' });
const checkpointKey = pendingCheckpointKey(captureRootKey('space', 'video-project', project.id));
async function saveProject() {
  const tx = (await initDB()).transaction(['video_projects', 'sync_capture'], 'readwrite');
  await tx.objectStore('video_projects').put(project);
  await captureVideoProjectInTransaction(tx, project.id);
  await tx.done;
}
it('refuses an edit before its default checkpoint is due', async () => {
  const f = fixture();
  await saveProject();
  const pending = parseSyncCaptureRecord(f.table('sync_capture').get(checkpointKey));
  if (pending?.kind !== 'pending-checkpoint') throw new Error('Pending edit missing.');
  expect(pending.dueAt - pending.createdAt).toBe(300_000);
  const active = { ...connection, phase: 'active' as const };
  f.table('sync_connection').set('connection', active);
  await expect(assertSyncLocalOnlySettled(active)).rejects.toMatchObject({
    code: 'pending-outgoing',
  });
  f.table('sync_connection').set('connection', connection);
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toMatchObject({
    code: 'pending-outgoing',
  });
  expect(f.table('sync_capture').get(checkpointKey)).toEqual(pending);
  expect(f.table('video_projects').get(project.id)).toEqual(project);
  expect(await loadSyncConnection()).toEqual(connection);
});
it('refuses a new pending checkpoint during physical verification', async () => {
  const f = fixture();
  io.read.mockImplementationOnce(async () => {
    await saveProject();
    return new Blob([new Uint8Array(3)]);
  });
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toMatchObject({
    code: 'pending-outgoing',
  });
  expect(f.table('sync_capture').has(checkpointKey)).toBe(true);
  expect(f.table('video_projects').get(project.id)).toEqual(project);
  expect(await loadSyncConnection()).toEqual(connection);
});
it('refuses a replaced catalog during physical verification', async () => {
  const f = fixture();
  const replacement = {
    ...emptyCatalog(),
    manifests: [{ manifestKey: 'Changes/other.json', size: 2, text: '{}' }],
  };
  io.read.mockImplementationOnce(async () => {
    f.table('sync_catalog_cache').set('active', replacement);
    return new Blob([new Uint8Array(3)]);
  });
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toMatchObject({
    code: 'local-changed',
  });
  expect(f.table('sync_catalog_cache').get('active')).toEqual(replacement);
  expect(await loadSyncConnection()).toEqual(connection);
  f.table('sync_catalog_cache').clear();
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toMatchObject({
    code: 'local-changed',
  });
  expect(f.table('sync_connection').has('credential')).toBe(true);
});
function workspaceFixture() {
  const f = fixture();
  const spaceId = '20000000-0000-4000-8000-000000000001';
  const binding = { ...connection.binding, spaceId };
  const paused = {
    ...connection,
    binding,
    workspace: {
      spaceId,
      bootstrapId: '20000000-0000-4000-8000-000000000002',
      fingerprint: 'f'.repeat(64),
    },
  };
  f.table('sync_connection').set('connection', paused);
  f.table('sync_capture').set('profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    enabled: true,
    createdAt: 1,
    spaceId,
    connectionGeneration: 1,
  });
  f.table('sync_catalog_cache').set('active', emptyCatalog(spaceId));
  const digest = syncCatalogSnapshotDigest(emptyCatalog(spaceId), binding)!;
  const active = { ...paused.identity, revision: 1 };
  const reviewing = { ...paused, phase: 'active' as const, identity: active };
  const key = queueConnectionKey(binding);
  const progress = (source: string, authorization = active, legacy = false) =>
    f.table('sync_outbox').set(key, {
      ...binding,
      version: 1,
      kind: 'queue-connection',
      key,
      revision: 1,
      paused: false,
      scheduleProgress: null,
      eventSequence: 0,
      pendingTransitions: [],
      droppedTransitions: 0,
      enrollmentProgress: {
        source,
        authorization,
        revision: 1,
        afterKey: null,
        ...(legacy ? {} : { scanVersion: 2 }),
      },
    });
  return { f, reviewing, paused, progress, digest };
}
it('requires a completed enrollment for the active workspace before revocation', async () => {
  const { f, reviewing, paused, progress, digest } = workspaceFixture();
  for (const stage of ['absent', 'media', 'stale', 'legacy']) {
    if (stage === 'media') progress('media');
    if (stage === 'stale') progress('complete', paused.identity);
    if (stage === 'legacy') progress('complete', reviewing.identity, true);
    f.table('sync_connection').set('connection', reviewing);
    await expect(assertSyncLocalOnlySettled(reviewing)).rejects.toMatchObject({
      code: 'pending-outgoing',
    });
    f.table('sync_connection').set('connection', paused);
    await expect(completeSyncLocalOnly(paused, digest)).rejects.toMatchObject({
      code: 'pending-outgoing',
    });
    expect(await loadSyncConnection()).toEqual(paused);
  }
  progress('complete');
  f.table('sync_connection').set('connection', reviewing);
  await assertSyncLocalOnlySettled(reviewing);
  f.table('sync_connection').set('connection', paused);
  await completeSyncLocalOnly(paused, digest);
  expect(await loadSyncConnection()).toBeNull();
});

async function catalogProject(spaceId: string, name = project.project.name, deleted = false) {
  const rootKind = 'video-project' as const;
  const rootId = project.id;
  const operationId = 'project-head';
  const operationText = JSON.stringify({
    format: 'sniptale-sync-operation',
    version: 1,
    spaceId,
    operationId,
    rootKind,
    rootId,
    kind: deleted ? 'delete' : 'edit',
    parents: [],
    dependencies: [],
    envelope: deleted
      ? null
      : parseRootEnvelope({
          descriptor: {
            rootKind,
            rootId,
            metadataPath: 'Metadata/root.json',
            objectCount: 0,
            totalBytes: 0,
          },
          metadata: {
            entry: { ...project, project: { ...project.project, name } },
            projectAssets: [],
            projectExports: [],
          },
          objects: [],
        }),
    objects: [],
  });
  return catalogHead(spaceId, rootKind, rootId, operationId, operationText);
}

async function catalogHead(
  spaceId: string,
  rootKind: 'video-project' | 'media',
  rootId: string,
  operationId: string,
  operationText: string
) {
  const rootKey = captureRootKey(spaceId, rootKind, rootId);
  const attempt = await createSyncAttempt(operationText, '20000000-0000-4000-8000-000000000003');
  const text = attempt.recordText;
  const manifest = { manifestKey: attempt.recordKey, text, size: new Blob([text]).size };
  const active = { ...emptyCatalog(spaceId), manifests: [manifest] };
  const digest = syncCatalogSnapshotDigest(active, { ...connection.binding, spaceId })!;
  const common = { version: 1, spaceId, rootKey, createdAt: 1, generation: 1 };
  const state = {
    ...common,
    kind: 'root-state',
    key: JSON.stringify(['root-state', rootKey]),
    rootKind,
    rootId,
    basis: [operationId],
  };
  const receipt = {
    ...common,
    kind: 'applied-operation',
    key: JSON.stringify(['applied-operation', spaceId, operationId]),
    operationId,
    sourceDigest: hashSyncText(operationText),
  };
  return { active, manifest, digest, state, receipt, attempt };
}

it.each(['screenshot', 'stored-asset'] as const)(
  'verifies the %s original against its checked catalog head without a recovery copy',
  async (kind) => {
    const { f, paused, progress } = workspaceFixture();
    progress('complete');
    const { spaceId } = paused.binding;
    const rootId = f.media.id;
    const operationId = 'image-op';
    const media = {
      ...f.media,
      filename: 'original.png',
      workspaceRevision: 7,
      lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 1 },
    };
    const files = ['preview', 'original', 'thumbnail'];
    const envelope = parseRootEnvelope({
      descriptor: {
        rootKind: 'media',
        rootId,
        mediaSubtype: 'library-item',
        metadataPath: 'Metadata/root.json',
        objectCount: 3,
        totalBytes: 9,
      },
      metadata: {
        entry: { ...media, source: { kind } },
        originalObjectId: 'original',
        presentation: {
          entry: {
            aggregateId: rootId,
            aggregateKind: 'image',
            presentationRevision: 7,
            updatedAt: 1,
          },
          thumbnailObjectId: 'thumbnail',
          previewObjectId: 'preview',
        },
      },
      objects: files.map((objectId) => ({
        objectId,
        path: `_sniptale/assets/${objectId}/${objectId}.png`,
        filename: `${objectId}.png`,
        mimeType: media.mimeType,
        size: 3,
      })),
    });
    const operationText = JSON.stringify({
      format: 'sniptale-sync-operation',
      version: 1,
      spaceId,
      operationId,
      rootKind: 'media',
      rootId,
      kind: 'edit',
      parents: [],
      dependencies: [],
      envelope,
      objects: [
        { objectId: 'preview', sha256: hashSyncText('prv') },
        { objectId: 'original', sha256: hashSyncText('raw') },
        { objectId: 'thumbnail', sha256: hashSyncText('thm') },
      ],
    });
    const head = await catalogHead(spaceId, 'media', rootId, operationId, operationText);
    f.table('sync_catalog_cache').set('active', head.active);
    f.table('sync_capture').set(head.state.key, head.state);
    f.table('sync_capture').set(head.receipt.key, head.receipt);
    if (kind === 'screenshot') {
      f.table('asset_refs').clear();
      f.table('asset_owners').clear();
    }
    const install = (text: string) => {
      const blob = new Blob([text], { type: media.mimeType });
      if (kind === 'screenshot')
        f.table('media_library').set(rootId, { ...media, source: { kind }, blob });
      else {
        f.table('media_library').set(rootId, media);
        io.read.mockResolvedValue(blob);
      }
    };
    install('prv');
    const before = structuredClone(f.rows);
    await expect(completeSyncLocalOnly(paused, head.digest)).rejects.toMatchObject({
      code: 'missing-bytes',
    });
    expect(f.rows).toEqual(before);
    install('raw');
    await completeSyncLocalOnly(paused, head.digest);
    expect(await loadSyncConnection()).toBeNull();
    expect(f.table('media_library').has(rootId)).toBe(true);
  }
);

it('refuses the first review digest until the remote project is materialized locally', async () => {
  const { f, reviewing, paused, progress } = workspaceFixture();
  for (const name of ['asset_refs', 'asset_owners', 'media_library']) f.table(name).clear();
  progress('complete');
  const remote = await catalogProject(paused.binding.spaceId);
  f.table('sync_catalog_cache').set('active', remote.active);
  f.table('sync_connection').set('connection', reviewing);
  await assertSyncLocalOnlySettled(reviewing);
  const plan = await planRetainedLibrary();
  if (!plan) throw new Error('Review unavailable.');
  expect(plan.authorization).toEqual(reviewing.identity);
  expect(plan.nativeRootCount).toBe(0);
  expect(plan.missing).toEqual([
    {
      rootKind: 'video-project',
      rootId: project.id,
      operationId: remote.receipt.operationId,
      sourceDigest: remote.receipt.sourceDigest,
    },
  ]);
  // The coordinator already revoked the reviewed authorization and stopped the executor.
  f.table('sync_connection').set('connection', paused);
  const before = structuredClone(f.rows);
  await expect(completeSyncLocalOnly(paused, plan.snapshotDigest)).rejects.toMatchObject({
    code: 'local-changed',
  });
  expect(f.rows).toEqual(before);
  f.table('video_projects').set(project.id, project);
  f.table('sync_capture').set(remote.state.key, remote.state);
  f.table('sync_capture').set(remote.receipt.key, remote.receipt);
  await completeSyncLocalOnly(paused, plan.snapshotDigest);
  expect(await loadSyncConnection()).toBeNull();
  expect(f.table('video_projects').get(project.id)).toEqual(project);
});

it('rechecks the native project and its exact receipt in the final retirement transaction', async () => {
  const remote = await catalogProject('space');
  for (const change of ['remove', 'recreate', 'digest', 'basis']) {
    const f = fixture();
    f.table('sync_catalog_cache').set('active', remote.active);
    f.table('video_projects').set(project.id, project);
    f.table('sync_capture').set(remote.state.key, remote.state);
    f.table('sync_capture').set(remote.receipt.key, remote.receipt);
    const transaction = f.db.transaction;
    let updated = false;
    vi.spyOn(f.db, 'transaction').mockImplementation((names, mode) => {
      if (mode === 'readwrite' && names.includes('sync_catalog_cache')) {
        updated = true;
        if (change === 'remove') f.table('video_projects').delete(project.id);
        if (change === 'recreate') {
          f.table('video_projects').set(
            project.id,
            createVideoProjectEntry({ id: project.id, name: 'Restored' })
          );
          f.table('sync_capture').set(remote.state.key, { ...remote.state, generation: 2 });
        }
        if (change === 'digest')
          f.table('sync_capture').set(remote.receipt.key, {
            ...remote.receipt,
            sourceDigest: 'a'.repeat(64),
          });
        if (change === 'basis')
          f.table('sync_capture').set(remote.state.key, {
            ...remote.state,
            basis: [...remote.state.basis, 'other'],
          });
      }
      return transaction(names, mode);
    });
    await expect(completeSyncLocalOnly(connection, remote.digest)).rejects.toMatchObject({
      code: 'local-changed',
    });
    expect(updated).toBe(true);
    expect(await loadSyncConnection()).toEqual(connection);
    expect(f.table('sync_connection').has('credential')).toBe(true);
    expect(f.table('sync_catalog_cache').get('active')).toEqual(remote.active);
    expect(f.table('video_projects').has(project.id)).toBe(change !== 'remove');
    if (change === 'recreate')
      expect(f.table('sync_capture').get(remote.state.key)).toMatchObject({ generation: 2 });
  }
});

it('binds local retirement to the exact published bytes even for the same operation id', async () => {
  const f = fixture();
  const original = await catalogProject('space');
  const changed = await catalogProject('space', 'Different content');
  const { state, receipt, attempt } = original;
  const native = createNativeCapture({
    version: 1,
    kind: 'sync-operation',
    key: 'local-project',
    createdAt: 1,
    spaceId: 'space',
    rootKind: state.rootKind,
    rootId: state.rootId,
    rootKey: state.rootKey,
    generation: 1,
    connectionGeneration: 1,
    operationId: receipt.operationId,
    basis: [],
    origin: 'local-edit',
    publicationId: null,
    change: {
      kind: 'video-project',
      rows: { project, assets: [], exports: [], media: [], refs: [] },
    },
  });
  const { change: _change, ...header } = native;
  const published = {
    ...header,
    phase: 'published',
    objects: [],
    publication: {
      kind: 'verified',
      acceptedAt: 1,
      preparedSha256: receipt.sourceDigest,
      recordKey: attempt.recordKey,
      attemptId: attempt.attemptId,
      recordSha256: attempt.recordSha256,
    },
  };
  const key = preparedOutgoingOperationKey('space', receipt.operationId);
  f.table('sync_outbox').set(key, {
    kind: 'operation-locator',
    key,
    captureKey: published.key,
    operationId: published.operationId,
    spaceId: 'space',
    sourceSha256: published.sourceSha256,
    connectionGeneration: 1,
    profileCreatedAt: 1,
  });
  f.table('sync_capture').set(published.key, published);
  f.table('sync_capture').set(state.key, state);
  f.table('video_projects').set(project.id, project);
  f.table('sync_catalog_cache').set('active', changed.active);
  const before = structuredClone(f.rows);
  await expect(planRetainedLibrary()).rejects.toThrow('revision-changed');
  await expect(completeSyncLocalOnly(connection, changed.digest)).rejects.toMatchObject({
    code: 'local-changed',
  });
  expect(f.rows).toEqual(before);
  f.table('sync_catalog_cache').set('active', original.active);
  await expect(planRetainedLibrary()).resolves.toMatchObject({ missing: [] });
  await completeSyncLocalOnly(connection, original.digest);
  expect(await loadSyncConnection()).toBeNull();
  expect(f.table('video_projects').get(project.id)).toEqual(project);
});

it('retires connection, credentials and protocol stores while preserving every native row and file', async () => {
  const f = fixture();
  const native = ['media_library', 'asset_refs', 'asset_owners'];
  const before = native.map((name) => structuredClone([...f.table(name)]));
  await completeSyncLocalOnly(connection, snapshotDigest);
  expect(await loadSyncConnection()).toBeNull();
  expect(f.table('sync_connection').size).toBe(0);
  expect(f.table('sync_capture').size).toBe(0);
  expect(f.table('sync_outbox').size).toBe(0);
  expect(native.map((name) => [...f.table(name)])).toEqual(before);
  expect(f.table('asset_residency').has('settings')).toBe(true);
  expect(io.read).toHaveBeenCalledExactlyOnceWith(f.ref, f.ref.assetId);
  const tx = (await initDB()).transaction(['sync_capture', 'sync_connection'], 'readonly');
  await expect(
    checkSyncConnectionAdmission(tx, connection.binding, connection.identity)
  ).rejects.toThrow();
});
it('checks every archived body after file verification before retiring the connection', async () => {
  const f = fixture();
  const { manifest: deletion } = await catalogProject('space', undefined, true);
  const manifest = { ...deletion, text: '', body: new Blob([deletion.text]) };
  const scope = { spaceId: 'space', connectionGeneration: 1, profileCreatedAt: 1 };
  const archive = await createCatalogParts(scope, 'active', [manifest]);
  if (!archive) throw new Error('Expected archive');
  const active = { ...scope, version: 2, key: 'active', checkedAt: 1, archive };
  f.table('sync_catalog_cache').set('active', active);
  const reviewed = await loadSyncCatalogCache('space', 1);
  const digest = reviewed?.snapshotDigest;
  if (!digest) throw new Error('Expected verified archive');
  io.read.mockImplementationOnce(async () => {
    const changed = structuredClone(active);
    changed.archive.parts[0]!.body = new Blob(['x'.repeat(manifest.size)]);
    f.table('sync_catalog_cache').set('active', changed);
    return new Blob([new Uint8Array(3)]);
  });
  await expect(completeSyncLocalOnly(connection, digest)).rejects.toMatchObject({
    code: 'local-changed',
  });
  expect(await loadSyncConnection()).toEqual(connection);
  expect(f.table('sync_connection').has('credential')).toBe(true);
  expect(f.table('asset_refs').has(f.ref.assetId)).toBe(true);
  f.table('sync_catalog_cache').set('active', active);
  f.table('sync_catalog_cache').set('draft', {
    ...scope,
    version: 2,
    key: 'draft',
    checkedAt: 1,
    archive: await createCatalogParts(scope, 'draft', [manifest]),
  });
  await completeSyncLocalOnly(connection, digest);
  expect(f.table('sync_catalog_cache').size).toBe(0);
});

it('refuses missing originals without discarding their recovery authority', async () => {
  const f = fixture();
  io.read.mockRejectedValueOnce(new DOMException('Absent', 'NotFoundError'));
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toMatchObject({
    code: 'missing-bytes',
  });
  expect(await loadSyncConnection()).toEqual(connection);
  expect(f.table('sync_connection').has('credential')).toBe(true);
});

function recoveryCopy(
  binding: SyncConnectionMetadata['binding'],
  target: AssetResidencyTarget,
  sha256 = hashSyncText('abc')
): AssetResidencyCopy {
  return {
    version: 1,
    kind: 'copy',
    id: assetResidencyCopyId(target),
    revision: 3,
    phase: 'resident',
    operationId: 'original-restore',
    target,
    remote: { binding, key: 'Originals/attempt/image.png', sha256 },
    lastUsedAt: 1,
  };
}

it.each(['reference', 'recovery copy'])(
  'refuses same-size OPFS corruption against the %s digest and retries after repair',
  async (source) => {
    const { f, paused, progress, digest } = workspaceFixture();
    progress('complete');
    const prefix = 'a'.repeat(64 * 1024);
    const sha256 = hashSyncText(prefix + 'b');
    const damaged = new Blob([prefix, 'c']);
    const wholeRead = vi.spyOn(damaged, 'arrayBuffer');
    const ref = {
      ...f.ref,
      size: damaged.size,
      sha256: source === 'reference' ? sha256 : null,
    };
    f.table('asset_refs').set(ref.assetId, ref);
    f.table('media_library').set(f.media.id, { ...f.media, size: ref.size });
    const copy = recoveryCopy(paused.binding, { kind: 'opfs', ref }, sha256);
    if (source === 'recovery copy') f.table('asset_residency').set(copy.id, copy);
    const before = structuredClone(f.rows);
    io.read.mockResolvedValueOnce(damaged);
    await expect(completeSyncLocalOnly(paused, digest)).rejects.toMatchObject({
      code: 'missing-bytes',
    });
    expect(wholeRead).not.toHaveBeenCalled();
    expect(f.rows).toEqual(before);
    io.read.mockResolvedValueOnce(new Blob([prefix, 'b']));
    await completeSyncLocalOnly(paused, digest);
    expect(await loadSyncConnection()).toBeNull();
    expect(f.table('asset_residency').has(copy.id)).toBe(false);
    expect(f.table('asset_refs').get(ref.assetId)).toEqual(ref);
  }
);

function inlineRecoveryFixture(bytes: string) {
  const { f, paused, progress, digest } = workspaceFixture();
  progress('complete');
  const blob = new Blob([bytes], { type: 'image/png' });
  const media = createMediaLibraryEntry({
    id: 'screenshot',
    source: { kind: 'screenshot' },
    kind: 'screenshot',
    workspaceRevision: 0,
    size: blob.size,
    blob,
  });
  const { spaceId } = paused.binding;
  const rootKey = captureRootKey(spaceId, 'media', media.id);
  const state = {
    version: 1,
    kind: 'root-state',
    key: JSON.stringify(['root-state', rootKey]),
    createdAt: 1,
    spaceId,
    rootKind: 'media',
    rootId: media.id,
    rootKey,
    generation: 1,
    basis: ['accepted'],
    nativeRevision: 0,
    nativeDigest: digestCapturedImageRows({ media, workspace: null, presentation: null, refs: [] }),
  };
  const copy = recoveryCopy(paused.binding, {
    kind: 'inline-image',
    mediaId: media.id,
    createdAt: media.createdAt,
    workspaceRevision: state.nativeRevision,
    rootGeneration: state.generation,
    nativeDigest: state.nativeDigest,
    size: media.size,
    mimeType: media.mimeType,
    blobType: blob.type,
  });
  f.table('media_library').set(media.id, media);
  f.table('sync_capture').set(state.key, state);
  f.table('asset_residency').set(copy.id, copy);
  return { f, paused, digest, media, state, copy };
}

it('keeps recovery authority for a same-size inline substitution until the original returns', async () => {
  const { f, paused, digest, media, copy } = inlineRecoveryFixture('abc');
  for (const type of [media.mimeType, '']) {
    f.table('media_library').set(media.id, { ...media, blob: new Blob(['bad'], { type }) });
    const before = structuredClone(f.rows);
    await expect(completeSyncLocalOnly(paused, digest)).rejects.toMatchObject({
      code: 'missing-bytes',
    });
    expect(f.rows).toEqual(before);
  }
  const repaired = { ...media, blob: new Blob(['abc'], { type: media.mimeType }) };
  f.table('media_library').set(media.id, repaired);
  await completeSyncLocalOnly(paused, digest);
  expect(await loadSyncConnection()).toBeNull();
  expect(f.table('asset_residency').has(copy.id)).toBe(false);
  expect(f.table('media_library').get(media.id)).toEqual(repaired);
});

it('refuses a rebound recovery copy during physical verification even for the same digest', async () => {
  const { f, paused, progress, digest } = workspaceFixture();
  progress('complete');
  const copy = recoveryCopy(paused.binding, { kind: 'opfs', ref: f.ref });
  f.table('asset_residency').set(copy.id, copy);
  for (const remote of [
    { ...copy.remote, key: 'Originals/other/image.png' },
    { ...copy.remote, binding: { ...paused.binding, accountId: 'other' } },
  ]) {
    const replacement = { ...copy, remote };
    const before = structuredClone(f.rows);
    before.get('asset_residency')!.set(copy.id, replacement);
    io.read.mockImplementationOnce(async () => {
      f.table('asset_residency').set(copy.id, replacement);
      return new Blob(['abc']);
    });
    await expect(completeSyncLocalOnly(paused, digest)).rejects.toMatchObject({
      code: 'local-changed',
    });
    expect(f.rows).toEqual(before);
  }
  io.read.mockResolvedValueOnce(new Blob(['abc']));
  await completeSyncLocalOnly(paused, digest);
  expect(await loadSyncConnection()).toBeNull();
});

it('rechecks the inline generation before retiring its recovery copy', async () => {
  const { f, paused, digest, state, copy } = inlineRecoveryFixture('abc');
  io.read.mockImplementationOnce(async () => {
    f.table('sync_capture').set(state.key, { ...state, generation: 2 });
    return new Blob([new Uint8Array(3)]);
  });
  await expect(completeSyncLocalOnly(paused, digest)).rejects.toMatchObject({
    code: 'local-changed',
  });
  expect(await loadSyncConnection()).toEqual(paused);
  expect(f.table('asset_residency').get(copy.id)).toEqual(copy);
});

it.each(['binding', 'reference'])(
  'ignores stale inline and OPFS recovery digests after replacement of the %s',
  async (change) => {
    const { f, paused, digest, state } = inlineRecoveryFixture('new');
    f.table('sync_capture').set(state.key, { ...state, generation: 2 });
    const binding = change === 'binding' ? { ...paused.binding, accountId: 'old' } : paused.binding;
    const ref = change === 'reference' ? { ...f.ref, createdAt: 2 } : f.ref;
    const copy = recoveryCopy(binding, { kind: 'opfs', ref });
    f.table('asset_residency').set(copy.id, copy);
    await completeSyncLocalOnly(paused, digest);
    expect(await loadSyncConnection()).toBeNull();
    expect(f.table('asset_refs').get(f.ref.assetId)).toEqual(f.ref);
  }
);

it('refuses a new native file reference committed during physical verification', async () => {
  const f = fixture();
  io.read.mockImplementationOnce(async () => {
    f.table('asset_refs').set('late', reference('late', 'image/png', 3));
    return new Blob([new Uint8Array(3)]);
  });
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toMatchObject({
    code: 'local-changed',
  });
  expect(await loadSyncConnection()).toEqual(connection);
  expect(f.table('asset_refs').has('late')).toBe(true);
});
it('refuses an unloaded inline source introduced after the first snapshot', async () => {
  const f = fixture();
  io.read.mockImplementationOnce(async () => {
    f.table('media_library').set(
      'late-inline',
      createMediaLibraryEntry({
        id: 'late-inline',
        kind: 'screenshot',
        source: { kind: 'screenshot' },
        mimeType: 'image/png',
        size: 3,
      })
    );
    return new Blob([new Uint8Array(3)]);
  });
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toMatchObject({
    code: 'missing-bytes',
  });
  expect(await loadSyncConnection()).toEqual(connection);
});
it('rolls back credentials, profile and queue together when a final mutation fails, then retries', async () => {
  const f = fixture();
  f.failClear();
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toMatchObject({
    name: 'QuotaExceededError',
  });
  expect(await loadSyncConnection()).toEqual(connection);
  expect(f.table('sync_capture').has('profile')).toBe(true);
  expect(f.table('sync_connection').has('credential')).toBe(true);
  f.failClear(false);
  await completeSyncLocalOnly(connection, snapshotDigest);
  expect(await loadSyncConnection()).toBeNull();
});
it('refuses a changed connection after bytes were checked', async () => {
  const f = fixture();
  io.read.mockImplementationOnce(async () => {
    f.table('sync_connection').set('connection', {
      ...connection,
      identity: { ...connection.identity, revision: 3 },
    });
    return new Blob([new Uint8Array(3)]);
  });
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toThrow('refused');
  expect(f.table('sync_connection').has('credential')).toBe(true);
  expect(f.table('sync_capture').has('profile')).toBe(true);
});

it('keeps S3 state on a stale review and clears upload records on verified disconnection', async () => {
  const { f, paused, progress, digest } = workspaceFixture();
  const location = {
    endpoint: 'https://store.example.test',
    region: 'us-west-2',
    bucket: 'library',
    addressing: 'path' as const,
  };
  const binding = {
    ...paused.binding,
    provider: 's3' as const,
    s3: location,
    rootUrl: 'https://store.example.test/library/selected/',
    accountId: 's3',
  };
  const selected = { ...paused, binding };
  const changed = {
    ...paused,
    binding: { ...binding, s3: { ...location, region: 'us-east-1' } },
  };
  progress('complete');
  f.table('sync_connection').set('connection', selected);
  const part = { key: 's3-part:synthetic' };
  f.table('sync_connection').set(part.key, part);
  io.read.mockImplementationOnce(async () => {
    f.table('sync_connection').set('connection', changed);
    return new Blob([new Uint8Array(3)]);
  });
  await expect(completeSyncLocalOnly(selected, digest)).rejects.toThrow('refused');
  expect(await loadSyncConnection()).toEqual(changed);
  expect(f.table('sync_connection').has('credential')).toBe(true);
  expect(f.table('sync_connection').get(part.key)).toEqual(part);
  await completeSyncLocalOnly(changed, digest);
  expect(f.table('sync_connection').size).toBe(0);
  expect(f.table('media_library').get(f.media.id)).toEqual(f.media);
  expect(f.table('asset_refs').get(f.ref.assetId)).toEqual(f.ref);
});

it('preserves a recreated connection with the same binding and revision', async () => {
  const f = fixture();
  const replacement = {
    ...connection,
    identity: { ...connection.identity, incarnation: '20000000-0000-4000-8000-000000000001' },
  };
  io.read.mockImplementationOnce(async () => {
    f.table('sync_connection').set('connection', replacement);
    return new Blob([new Uint8Array(3)]);
  });
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toThrow('refused');
  expect(await loadSyncConnection()).toEqual(replacement);
  expect(f.table('sync_catalog_cache').get('active')).toEqual(emptyCatalog());
  expect(f.table('sync_connection').has('credential')).toBe(true);
});

function captured() {
  const capture = createNativeCapture({
    version: 1,
    kind: 'sync-operation',
    key: '["change","pending"]',
    createdAt: 1,
    spaceId: 'space',
    connectionGeneration: 1,
    rootKind: 'media',
    rootId: 'root',
    rootKey: captureRootKey('space', 'media', 'root'),
    generation: 1,
    operationId: 'pending',
    basis: [],
    origin: 'local-edit',
    publicationId: null,
    change: { kind: 'tombstone' },
  });
  expect(parseSyncCaptureRecord(capture)).not.toBeNull();
  return capture;
}
it('refuses a saved operation before the scheduler creates its queue row', async () => {
  const f = fixture();
  const capture = captured();
  f.table('sync_capture').set(capture.key, capture);
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toMatchObject({
    code: 'pending-outgoing',
  });
  expect(f.table('sync_capture').get(capture.key)).toEqual(capture);
  expect(await loadSyncConnection()).toEqual(connection);
});
it.each(['queued', 'unknown', 'cancelled'] as const)(
  'handles a %s outgoing operation without silently redirecting it',
  async (mode) => {
    const f = fixture();
    const capture = captured();
    f.table('sync_capture').set(capture.key, capture);
    const queued = await enqueueSyncQueueOperation(capture);
    if (mode === 'cancelled')
      await commandSyncQueueOperation(
        connection.binding,
        capture.operationId,
        queued.revision,
        'cancel'
      );
    if (mode === 'unknown') {
      const key = queueOperationKey(connection.binding, capture.operationId);
      const row = f.table('sync_outbox').get(key);
      if (typeof row !== 'object' || row === null) throw new Error('Queue fixture missing.');
      f.table('sync_outbox').set(key, {
        ...row,
        status: 'interrupted',
        stage: 'writing',
        outcome: 'unknown',
        writeStarted: true,
        failureCode: 'interrupted',
      });
    }
    if (mode === 'cancelled') {
      await completeSyncLocalOnly(connection, snapshotDigest);
      expect(await loadSyncConnection()).toBeNull();
      expect(f.table('asset_refs').has(f.ref.assetId)).toBe(true);
    } else {
      await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toMatchObject({
        code: 'pending-outgoing',
      });
      expect(await loadSyncConnection()).toEqual(connection);
      expect(f.table('sync_capture').has(capture.key)).toBe(true);
    }
  }
);
function compactPublication(native: ReturnType<typeof createNativeCapture>) {
  const { change: _change, ...header } = native;
  return {
    ...header,
    phase: 'published',
    objects: [],
    publication: {
      kind: 'verified',
      acceptedAt: 3,
      preparedSha256: 'a'.repeat(64),
      attemptId: '10000000-0000-4000-8000-000000000001',
      recordKey: 'Changes/committed.json',
      recordSha256: 'b'.repeat(64),
    },
  };
}
it('verifies a published reference without a stored hash before clearing the profile', async () => {
  const f = fixture();
  const media = {
    ...f.media,
    workspaceRevision: 0,
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 1 },
  };
  f.table('media_library').set(media.id, media);
  const native = createNativeCapture({
    ...captured(),
    rootId: media.id,
    rootKey: captureRootKey('space', 'media', media.id),
    change: {
      kind: 'image',
      rows: { media, originalRef: f.ref, refs: [], workspace: null, presentation: null },
    },
  });
  const published = {
    ...compactPublication(native),
    objects: [
      {
        objectId: 'original',
        ref: f.ref,
        filename: media.filename,
        remoteKey: 'Originals/attempt/image.png',
        sha256: hashSyncText('raw'),
        pinned: false,
      },
    ],
  };
  const previous = {
    ...published,
    operationId: 'earlier',
    key: '["change","earlier"]',
    objects: [
      {
        ...published.objects[0]!,
        ref: { ...f.ref, createdAt: f.ref.createdAt - 1 },
        sha256: hashSyncText('old'),
      },
    ],
  };
  expect(parseSyncCaptureRecord(previous)).not.toBeNull();
  f.table('sync_capture').set(previous.key, previous);
  expect(parseSyncCaptureRecord(published)).not.toBeNull();
  f.table('sync_capture').set(published.key, published);
  const before = structuredClone(f.rows);
  io.read.mockResolvedValueOnce(new Blob(['bad']));
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toMatchObject({
    code: 'missing-bytes',
  });
  expect(f.rows).toEqual(before);
  io.read.mockResolvedValueOnce(new Blob(['raw']));
  await completeSyncLocalOnly(connection, snapshotDigest);
  expect(await loadSyncConnection()).toBeNull();
  expect(f.table('asset_refs').get(f.ref.assetId)).toEqual(f.ref);
});
it('retires completed compact publication facts without removing native originals', async () => {
  const f = fixture();
  const published = compactPublication(captured());
  expect(parseSyncCaptureRecord(published)).not.toBeNull();
  f.table('sync_capture').set(published.key, published);
  await completeSyncLocalOnly(connection, snapshotDigest);
  expect(f.table('asset_refs').get(f.ref.assetId)).toEqual(f.ref);
  expect(f.table('sync_capture').size).toBe(0);
});
it('a new connection cannot make an old identity admissible after retirement', async () => {
  const f = fixture();
  await completeSyncLocalOnly(connection, snapshotDigest);
  const replacement = {
    ...connection,
    phase: 'active',
    identity: { incarnation: '20000000-0000-4000-8000-000000000001', revision: 1 },
    binding: { ...connection.binding, spaceId: 'replacement', profileCreatedAt: 5 },
  };
  f.table('sync_connection').set('connection', replacement);
  f.table('sync_capture').set('profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    enabled: true,
    spaceId: 'replacement',
    createdAt: 5,
    connectionGeneration: 1,
  });
  const tx = (await initDB()).transaction(['sync_capture', 'sync_connection'], 'readonly');
  await expect(
    checkSyncConnectionAdmission(tx, connection.binding, connection.identity)
  ).rejects.toThrow();
  expect(await checkSyncConnectionAdmission(tx, replacement.binding, replacement.identity)).toEqual(
    replacement
  );
});

it.each(['delivered', 'late-transition'] as const)(
  'reports exact final history progress: %s',
  async (mode) => {
    const f = fixture();
    const capture = captured();
    f.table('sync_capture').set(capture.key, capture);
    const queued = await enqueueSyncQueueOperation(capture);
    const cancelled = await commandSyncQueueOperation(
      connection.binding,
      capture.operationId,
      queued.revision,
      'cancel'
    );
    const parsed = parseSyncQueueOperation(cancelled);
    if (!parsed) throw new Error('Queue fixture is invalid.');
    const queueConnection = parseSyncQueueConnection(
      f.table('sync_outbox').get(queueConnectionKey(connection.binding))
    );
    if (!queueConnection) throw new Error('Connection history fixture is invalid.');
    const connectionRef = queueHash(queueConnection.key);
    const connectionCursorKey = JSON.stringify(['queue-history-delivery-v1', connectionRef]);
    f.table('sync_outbox').set(connectionCursorKey, {
      version: 1,
      kind: 'queue-history-delivery',
      key: connectionCursorKey,
      sourceRef: connectionRef,
      deliveredSequence: queueConnection.eventSequence,
    });
    const sourceRef = queueHash(queueOperationKey(connection.binding, capture.operationId));
    const key = JSON.stringify(['queue-history-delivery-v1', sourceRef]);
    f.table('sync_outbox').set(key, {
      version: 1,
      kind: 'queue-history-delivery',
      key,
      sourceRef,
      deliveredSequence: mode === 'delivered' ? parsed.eventSequence : queued.eventSequence,
    });
    await expect(completeSyncLocalOnly(connection, snapshotDigest)).resolves.toBe(
      mode === 'delivered' ? 'delivered' : 'incomplete'
    );
    expect(await loadSyncConnection()).toBeNull();
    expect(f.table('asset_refs').has(f.ref.assetId)).toBe(true);
  }
);

it('keeps the connection while folder changes are pending', async () => {
  const f = fixture();
  f.table('library_folder_state').set('sending', { key: 'sending', kind: 'sending' });
  await expect(completeSyncLocalOnly(connection, snapshotDigest)).rejects.toThrow();
  expect(f.table('sync_connection').get('connection')).toEqual(connection);
  expect(f.table('sync_connection').has('credential')).toBe(true);
});
