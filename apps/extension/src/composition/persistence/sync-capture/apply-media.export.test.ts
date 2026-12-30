import { initDB } from '../infrastructure/indexed-db/core';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { parseRootEnvelope } from '../../../workflows/media-hub-backup/v6/codec';
import { attempt } from '../../../workflows/sync-transfer/incoming.test-support';
import { preparePortableReplica } from '../../../workflows/sync-transfer/prepared-root';
import { hashSyncText } from '../../../workflows/sync-transfer/wire-record';
import { buildProjectExportMediaEntry } from '../media-library/entry-mapping';
import { saveVideoProject } from '../projects/index';
import {
  createProjectExportEntry,
  createVideoProjectEntryWithMediaClip,
} from '../projects/index.test-support';
import { parseVideoProjectEntry } from '../projects/read-guards';

import { collectSyncCaptureClaims } from './claims';
import { captureMediaInTransaction, captureRootCheckpointInTransaction } from './capture';
import { readCheckpointInTransaction } from './checkpoints';
import { captureRootKey } from './contracts';
import { digestCapturedMediaRows } from './freeze';
import { parseSyncCaptureRecord } from './guards';
import {
  publishPreparedReplicaJournal,
  syncReplicaPublicationAdapter,
} from './replica-publication';
import { applyPreparedVideoProjectRevision, loadProjectReplicaExport } from './apply-video-project';

import { applyCatalogDeletionNative } from './apply-deletion';
import {
  applyPreparedMediaReplica,
  loadMediaReplicaPredecessorRef,
  type ApplyPreparedMediaReplicaInput,
} from './apply-media';

import { createMediaReplicaFixture } from './test-support/apply-media';
import { workspace as reviewWorkspace } from '../review-workspaces/backup-restore.test-support';

const io = vi.hoisted(() => ({ database: vi.fn(), read: vi.fn() }));
vi.mock('../video-preview-cache', async (original) => ({
  ...(await original<typeof import('../video-preview-cache')>()),
  deleteVideoPreviewCacheMediaRecords: vi.fn(async () => ({ removedCount: 0 })),
}));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: io.database,
}));
vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  completePhysicalDeleteOperation: vi.fn().mockResolvedValue(undefined),
  recoverStandaloneAssetPublications: vi.fn(async () => 0),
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
  io.database.mockResolvedValue(fixture.database);
  return fixture;
}

function exportInput(
  input: ApplyPreparedMediaReplicaInput,
  mimeType = 'video/webm'
): ApplyPreparedMediaReplicaInput {
  const ref = { ...input.rows.ref, mimeType };
  const projectExport = createProjectExportEntry({
    id: 'standalone',
    projectId: 'absent-parent',
    assetId: ref.assetId,
    size: ref.size,
    mimeType: ref.mimeType,
  });
  const media = {
    ...input.rows.media,
    id: `export:${projectExport.id}`,
    kind: 'export' as const,
    source: {
      kind: 'project-export' as const,
      exportId: projectExport.id,
      projectId: projectExport.projectId,
    },
    mimeType: ref.mimeType,
  };
  return { ...input, rows: { media, ref, projectExport } };
}

it.each(['video/webm', 'image/png'])(
  'publishes an independent %s export without its parent project and pins its accepted original',
  async (mimeType) => {
    const f = setup();
    const input = exportInput(f.input, mimeType);
    await expect(applyPreparedMediaReplica(input)).resolves.toEqual({
      status: 'applied',
      generation: 1,
    });
    expect(f.table('project_exports').get('standalone')).toEqual(
      'projectExport' in input.rows ? input.rows.projectExport : null
    );
    expect(f.table('video_projects').has('absent-parent')).toBe(false);
    expect(
      await loadMediaReplicaPredecessorRef({
        spaceId: 'space',
        profileCreatedAt: 1,
        connectionGeneration: 3,
        mediaId: input.rows.media.id,
        expectedLocalGeneration: 1,
        expectedBasis: [input.operationId],
      })
    ).toEqual(input.rows.ref);
    const tx = (await initDB()).transaction([...f.rows.keys()], 'readwrite');
    const captured = await captureMediaInTransaction(tx, input.rows.media.id);
    await tx.done;
    expect(captured).toMatchObject({
      change: { kind: 'media', rows: { projectExport: { id: 'standalone' } } },
    });
    expect(collectSyncCaptureClaims([captured]).assetIds).toEqual(
      new Set([input.rows.ref.assetId])
    );
  }
);

async function legacyExport() {
  const f = setup();
  const body = 'source';
  const sha256 = hashSyncText(body);
  const mimeType = 'video/webm';
  const size = new Blob([body]).size;
  const ref = { ...f.input.rows.ref, mimeType, size, sha256 };
  const native = createProjectExportEntry({
    id: 'standalone',
    projectId: 'absent-parent',
    duration: 10,
    assetId: ref.assetId,
    size,
  });
  const { assetId: _assetId, mimeType: _mime, ...projectExport } = native;
  const entry = { ...buildProjectExportMediaEntry(native), workspaceRevision: 0 };
  const { filename } = entry;
  const objectId = 'original';
  const envelope = parseRootEnvelope({
    descriptor: {
      rootKind: 'media',
      rootId: entry.id,
      mediaSubtype: 'library-item',
      metadataPath: 'Metadata/root.json',
      objectCount: 1,
      totalBytes: size,
    },
    metadata: { entry, projectExport, originalObjectId: objectId },
    objects: [
      { objectId, path: `_sniptale/assets/${objectId}/${filename}`, filename, mimeType, size },
    ],
  });
  const { operation, operationText } = await attempt(
    envelope,
    f.input.operationId,
    1,
    [],
    1,
    new Map([[objectId, sha256]])
  );
  expect(operation.envelope?.metadata).not.toHaveProperty('projectExport.mimeType');
  const { spaceId, profileCreatedAt, connectionGeneration } = f.input;
  const scope = { spaceId, profileCreatedAt, connectionGeneration };
  const prepare = (verified = ref) =>
    preparePortableReplica({
      envelope: operation.envelope,
      verifiedObjects: new Map([[objectId, verified]]),
      senderDependencies: operation.dependencies,
      admission: {
        ...scope,
        operationId: operation.operationId,
        sourceDigest: hashSyncText(operationText),
        expectedLocalGeneration: 0,
        expectedBasis: [],
        expectedWorkspaceRevision: null,
        dependencies: [],
      },
    });
  return { f, scope, native, ref, operation, operationText, prepare };
}

it('rejects a mismatched MIME or size for a legacy WebM export before publication', async () => {
  const { f, ref, prepare } = await legacyExport();
  for (const invalid of [
    { ...ref, mimeType: 'video/mp4' },
    { ...ref, size: ref.size + 1 },
  ]) {
    await expect(prepare(invalid)).rejects.toThrow('Verified portable object binding');
  }
  expect(f.table('project_exports').size).toBe(0);
});

const legacyExportPaths = ['new publication', 'ready journal', 'accepted row'] as const;

async function publishLegacyExport(path: (typeof legacyExportPaths)[number]) {
  const data = await legacyExport();
  const { f, operation, scope } = data;
  const prepared = await data.prepare();
  if (prepared.kind !== 'media') throw new Error('Expected independent media');
  const { rows } = prepared.input;
  if (!('projectExport' in rows)) throw new Error('Expected an independent export');
  const { mimeType: _mime, ...projectExport } = rows.projectExport;
  const legacyRows = { ...rows, projectExport };
  const rootKey = captureRootKey(scope.spaceId, 'media', operation.rootId);
  const stateKey = JSON.stringify(['root-state', rootKey]);
  const receiptKey = JSON.stringify(['applied-operation', scope.spaceId, operation.operationId]);
  if (path === 'ready journal') {
    // Replay the already persisted payload without going through the current journal writer.
    const journal = {
      journalId: '00000000-0000-4000-8000-000000000001',
      domain: syncReplicaPublicationAdapter.domain,
      createdAt: 1,
      assetRefs: [rows.ref],
      payload: { kind: 'media', input: { ...prepared.input, rows: legacyRows } },
    };
    const original = JSON.stringify(journal);
    await publishPreparedReplicaJournal(journal);
    const accepted = structuredClone(f.rows);
    await publishPreparedReplicaJournal(journal);
    expect(f.rows).toEqual(accepted);
    expect(JSON.stringify(journal)).toBe(original);
  } else {
    await expect(applyPreparedMediaReplica(prepared.input)).resolves.toEqual({
      status: 'applied',
      generation: 1,
    });
    if (path === 'accepted row') {
      // Reconstruct the original pre-update pair of native metadata and its accepted digest.
      const state = parseSyncCaptureRecord(f.table('sync_capture').get(stateKey));
      if (state?.kind !== 'root-state') throw new Error('Missing media state');
      const nativeDigest = digestCapturedMediaRows(legacyRows);
      expect(nativeDigest).not.toBe(state.nativeDigest);
      f.table('project_exports').set(projectExport.id, projectExport);
      f.table('sync_capture').set(stateKey, { ...state, nativeDigest });
    }
  }
  const sourceRows = () => ({
    entry: f.table('project_exports').get(projectExport.id),
    media: f.table('media_library').get(operation.rootId),
    state: f.table('sync_capture').get(stateKey),
    receipt: f.table('sync_capture').get(receiptKey),
  });
  const accepted = structuredClone(sourceRows());
  expect(accepted.entry).toEqual(path === 'accepted row' ? projectExport : data.native);
  if (path === 'accepted row') expect(accepted.entry).not.toHaveProperty('mimeType');
  expect(accepted.state).toMatchObject({
    nativeDigest: digestCapturedMediaRows(path === 'accepted row' ? legacyRows : rows),
    basis: [operation.operationId],
    generation: 1,
  });
  expect(accepted.receipt).toMatchObject({
    operationId: operation.operationId,
    sourceDigest: hashSyncText(data.operationText),
    generation: 1,
  });
  return { ...data, prepared, sourceRows, acceptedSource: accepted };
}

it.each(legacyExportPaths)(
  'recaptures an edited project linked to a legacy WebM export without changing its operation (%s)',
  async (path) => {
    const {
      f,
      scope,
      native,
      ref,
      operation,
      operationText,
      prepared,
      sourceRows,
      acceptedSource,
    } = await publishLegacyExport(path);
    expect(f.table('video_projects').has(native.projectId)).toBe(false);
    const retained = await loadProjectReplicaExport({
      ...scope,
      projectId: native.projectId,
      exportId: native.id,
    });
    expect(retained).toMatchObject({ entry: native, ref });

    const entry = createVideoProjectEntryWithMediaClip({ id: 'linked-project' });
    const asset = entry.project.assets[0]!;
    asset.source = { kind: 'library-asset', mediaId: operation.rootId };
    asset.metadata.size = ref.size;
    const basis = [operation.operationId];
    const projectOp = 'linked-project-op';
    await applyPreparedVideoProjectRevision({
      ...scope,
      root: { entry, assets: [] },
      operationId: projectOp,
      sourceDigest: hashSyncText(JSON.stringify(entry)),
      expectedLocalGeneration: 0,
      expectedBasis: [],
      expectedWorkspaceRevision: null,
      dependencies: [
        { entry: prepared.input.rows.media, ref, expectedGeneration: 1, expectedBasis: basis },
      ],
    });
    const accepted = parseVideoProjectEntry(f.table('video_projects').get(entry.id));
    if (!accepted) throw new Error('Expected a linked project');
    const edited = await saveVideoProject(
      { ...accepted.project, name: 'Edited project' },
      {
        expectedProject: accepted.project,
        expectedWorkspaceRevision: accepted.workspaceRevision ?? 0,
      }
    );
    const tx = (await initDB()).transaction([...f.rows.keys()], 'readwrite');
    const root = { rootKind: 'video-project' as const, rootId: entry.id };
    const pending = await readCheckpointInTransaction(tx, scope, root);
    if (!pending) throw new Error('Missing checkpoint for the edited project');
    const captured = await captureRootCheckpointInTransaction(tx, pending, { force: true });
    await tx.done;
    expect(captured).toMatchObject({
      ...root,
      basis: [projectOp],
      generation: 2,
      change: {
        kind: 'video-project',
        rows: {
          project: {
            project: { name: 'Edited project' },
            workspaceRevision: edited.workspaceRevision,
          },
          sourceExports: [native],
          refs: [ref],
          mediaDependencies: [{ mediaId: operation.rootId, generation: 1, basis }],
        },
      },
    });
    expect(JSON.stringify(operation)).toBe(operationText);
    expect(sourceRows()).toEqual(acceptedSource);
    if (path === 'accepted row') expect(sourceRows().entry).not.toHaveProperty('mimeType');
  }
);

it('keeps independent export generations through refusal, parallel successors, delete and recreation', async () => {
  const f = setup();
  const input = exportInput(f.input);
  f.failReceipt();
  const initial = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(input)).rejects.toThrow();
  expect(f.rows).toEqual(initial);
  f.allowWrites();
  await applyPreparedMediaReplica(input);
  const next = {
    ...input,
    operationId: 'export-next',
    expectedLocalGeneration: 1,
    expectedBasis: [input.operationId],
  };
  let release!: () => void;
  io.database.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve(f.database);
      })
  );
  const competing = applyPreparedMediaReplica({ ...next, operationId: 'competing-export' });
  await applyPreparedMediaReplica(next);
  const before = structuredClone(f.rows);
  release();
  await expect(competing).rejects.toThrow();
  expect(f.rows).toEqual(before);
  await applyCatalogDeletionNative({
    rootKind: 'media',
    rootId: input.rows.media.id,
    operationId: 'delete-export',
    sourceDigest: 'd'.repeat(64),
    spaceId: 'space',
    profileCreatedAt: 1,
    connectionGeneration: 3,
    expectedLocalGeneration: 2,
    expectedBasis: ['export-next'],
    expectedWorkspaceRevision: null,
  });
  await applyPreparedMediaReplica({
    ...input,
    operationId: 'recreate-export',
    expectedLocalGeneration: 3,
    expectedBasis: ['delete-export'],
  });
  const recreated = structuredClone(f.rows);
  await expect(
    applyPreparedMediaReplica({ ...next, operationId: 'late-export' })
  ).rejects.toThrow();
  expect(f.rows).toEqual(recreated);
  await expect(applyPreparedMediaReplica(input)).resolves.toMatchObject({
    status: 'duplicate',
    generation: 1,
  });
});

it('refuses a tombstone for an absent Library row while its native export still owns the original', async () => {
  const f = setup();
  const input = exportInput(f.input);
  if (!('projectExport' in input.rows)) throw new Error('Missing export fixture');
  const exported = input.rows.projectExport;
  f.table('project_exports').set(exported.id, exported);
  f.table('asset_refs').set(input.rows.ref.assetId, input.rows.ref);
  const owner = {
    ownerKind: 'project-export',
    ownerId: exported.id,
    role: 'body',
    assetId: exported.assetId,
  };
  f.table('asset_owners').set(JSON.stringify([owner.ownerKind, owner.ownerId, owner.role]), owner);
  const before = structuredClone(f.rows);
  await expect(
    applyCatalogDeletionNative({
      rootKind: 'media',
      rootId: input.rows.media.id,
      operationId: 'unseen-export-deletion',
      sourceDigest: 'e'.repeat(64),
      spaceId: input.spaceId,
      profileCreatedAt: input.profileCreatedAt,
      connectionGeneration: input.connectionGeneration,
      expectedLocalGeneration: 0,
      expectedBasis: [],
      expectedWorkspaceRevision: null,
    })
  ).rejects.toThrow();
  expect(f.rows).toEqual(before);
});

function retainedExport() {
  const f = setup();
  const input = exportInput(f.input);
  if (!('projectExport' in input.rows)) throw new Error('Expected export.');
  const authorization = { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 };
  input.authorization = authorization;
  const binding = {
    provider: 'webdav',
    rootUrl: 'https://dav.example.test/root/',
    accountId: 'alice',
    spaceId: input.spaceId,
    profileCreatedAt: input.profileCreatedAt,
    connectionGeneration: input.connectionGeneration,
  };
  f.table('sync_connection').set('connection', {
    version: 1,
    kind: 'sync-connection',
    key: 'connection',
    binding,
    identity: authorization,
    phase: 'active',
    updateNonce: null,
    credentialId: '10000000-0000-4000-8000-000000000002',
  });
  f.table('project_exports').set(input.rows.projectExport.id, input.rows.projectExport);
  f.table('asset_refs').set(input.rows.ref.assetId, input.rows.ref);
  f.table('asset_owners').set(
    JSON.stringify(['project-export', input.rows.projectExport.id, 'body']),
    {
      assetId: input.rows.ref.assetId,
      ownerKind: 'project-export',
      ownerId: input.rows.projectExport.id,
      role: 'body',
    }
  );
  const copyId = JSON.stringify(['copy', 'opfs', input.rows.ref.assetId]);
  f.table('asset_residency').set(copyId, {
    version: 1,
    kind: 'copy',
    id: copyId,
    revision: 1,
    operationId: 'parent-project-operation',
    phase: 'unloaded',
    target: { kind: 'opfs', ref: input.rows.ref },
    remote: { binding, key: 'Files/project/export.webm', sha256: input.rows.ref.sha256 },
    lastUsedAt: 1,
  });
  return {
    ...f,
    input,
    copyId,
    lookup: {
      ...input,
      mediaId: input.rows.media.id,
      exportSource: {
        projectId: input.rows.projectExport.projectId,
        createdAt: input.rows.projectExport.createdAt,
        sha256: input.rows.ref.sha256!,
      },
    },
  };
}

it('protects the retained export and Review if the child lifetime changes before enrollment', async () => {
  const f = retainedExport();
  const { rows } = f.input;
  if (!('projectExport' in rows)) throw new Error('Missing export.');
  const review = {
    ...reviewWorkspace,
    aggregateId: rows.media.id,
    sourceAssetId: rows.ref.assetId,
  };
  f.table('video_workspaces').set(review.aggregateId, review);
  expect(await loadMediaReplicaPredecessorRef(f.lookup)).toEqual(rows.ref);
  const journal = {
    domain: syncReplicaPublicationAdapter.domain,
    createdAt: 1,
    journalId: 'independent-export',
    assetRefs: [rows.ref],
    payload: { kind: 'media', input: structuredClone(f.input) },
  };
  const id = rows.projectExport.id;
  const newer = { ...rows.projectExport, createdAt: rows.projectExport.createdAt + 1 };
  f.table('project_exports').set(id, newer);
  const before = structuredClone(f.rows);
  await expect(loadMediaReplicaPredecessorRef(f.lookup)).rejects.toThrow();
  await expect(applyPreparedMediaReplica(f.input)).rejects.toThrow();
  await expect(syncReplicaPublicationAdapter.publish(journal)).rejects.toMatchObject({
    name: 'SupersededAssetPublicationError',
  });
  expect(f.rows).toEqual(before);
  expect(f.table('media_library').has(rows.media.id)).toBe(false);
  const correct = {
    ...f.input,
    operationId: 'accepted-generation',
    sourceDigest: 'f'.repeat(64),
    rows: { ...rows, projectExport: newer },
  };
  await expect(applyPreparedMediaReplica(correct)).resolves.toMatchObject({ status: 'applied' });
  expect(f.table('video_workspaces').get(review.aggregateId)).toEqual(review);
  expect(f.table('project_exports').get(id)).toEqual(newer);
  expect(f.table('asset_refs').get(rows.ref.assetId)).toEqual(rows.ref);
});

it('enrolls a project-retained export under the same original identity and replays its receipt', async () => {
  const f = retainedExport();
  expect(await loadMediaReplicaPredecessorRef(f.lookup)).toEqual(f.input.rows.ref);
  const sidecar = { retained: true };
  f.table('thumbnails').set(f.input.rows.media.id, sidecar);
  f.failReceipt();
  const before = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(f.input)).rejects.toThrow();
  expect(f.rows).toEqual(before);
  f.allowWrites();
  await expect(applyPreparedMediaReplica(f.input)).resolves.toMatchObject({
    status: 'applied',
    generation: 1,
  });
  expect(f.table('asset_refs').size).toBe(1);
  expect(f.table('asset_refs').get(f.input.rows.ref.assetId)).toEqual(f.input.rows.ref);
  expect(f.table('thumbnails').get(f.input.rows.media.id)).toEqual(sidecar);
  const committed = structuredClone(f.rows);
  await expect(applyPreparedMediaReplica(f.input)).resolves.toMatchObject({ status: 'duplicate' });
  expect(f.rows).toEqual(committed);
});

it.each(['owner', 'ref', 'copy', 'tombstone', 'replacement-ref'] as const)(
  'refuses changed retained-export %s between lookup and independent publication',
  async (change) => {
    const f = retainedExport();
    expect(await loadMediaReplicaPredecessorRef(f.lookup)).toEqual(f.input.rows.ref);
    if (change === 'owner' && 'projectExport' in f.input.rows)
      f.table('asset_owners').delete(
        JSON.stringify(['project-export', f.input.rows.projectExport.id, 'body'])
      );
    if (change === 'ref')
      f.table('asset_refs').set(f.input.rows.ref.assetId, { ...f.input.rows.ref, createdAt: 2 });
    if (change === 'copy') f.table('asset_residency').delete(f.copyId);
    if (change === 'replacement-ref')
      f.input.rows.ref = {
        ...f.input.rows.ref,
        assetId: 'replacement',
        location: { kind: 'opfs', objectKey: 'objects/replacement' },
      };
    if (change === 'tombstone') {
      const rootKey = JSON.stringify([f.input.spaceId, 'media', f.input.rows.media.id]);
      const key = JSON.stringify(['root-state', rootKey]);
      f.table('sync_capture').set(key, {
        version: 1,
        kind: 'root-state',
        key,
        createdAt: 1,
        spaceId: f.input.spaceId,
        rootKind: 'media',
        rootId: f.input.rows.media.id,
        rootKey,
        generation: 1,
        basis: ['deleted-export'],
        deleted: true,
      });
    }
    const before = structuredClone(f.rows);
    await expect(applyPreparedMediaReplica(f.input)).rejects.toThrow();
    expect(f.rows).toEqual(before);
  }
);
