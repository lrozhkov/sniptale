import {
  createTargetAssetDatabaseFixture,
  createPublicationReleaseFixture,
} from './retention-authority.test-support';
import type { PublishedCaptureOperation } from '../sync-capture/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installPersistenceLockManagerForTests,
  isPersistenceMutationTransitionHeld,
  runWithPersistentDataErasureBarrier,
  runWithDurableAssetLifecycleLock,
} from '../infrastructure/mutation-barrier';

const mocks = vi.hoisted(() => ({
  confirmObjectFile: vi.fn(),
  deleteObject: vi.fn(),
  initDB: vi.fn(),
  runMutation: vi.fn(),
  journals: vi.fn(),
  ready: vi.fn(),
  writing: vi.fn(),
  log: vi.fn(),
}));

vi.mock('../library-lifecycle/maintenance-log', () => ({
  createMaintenanceLog: () => ({ append: mocks.log }),
}));
vi.mock('../infrastructure/indexed-db/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: mocks.initDB,
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: mocks.runMutation,
}));
vi.mock('./opfs-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./opfs-store')>()),
  confirmAssetObjectFilePresent: mocks.confirmObjectFile,
  deleteAssetObject: mocks.deleteObject,
  listReadyJournals: mocks.journals,
  readWritingAssetIds: mocks.writing,
  readAssetReadyClaims: mocks.ready,
}));

import { readyJournalClaimsAsset } from './retention-claims';
import type { PhysicalDeleteAssetOperation } from './contracts';
import { parsePhysicalDeleteAssetOperation } from './guards';
import { createPhysicalDeleteReplayDiagnostics } from './physical-delete-diagnostics';
import { createHarness } from './opfs-store.test-support';
import {
  beginReadyClaimPublication,
  finishReadyClaimPublication,
  prepareReadyClaimIndex,
  readTargetReadyClaims,
} from './ready-claim-index';

import {
  releasePublishedOperationPins,
  appendAssetOperationCompensation,
  buildPhysicalDeleteOperation,
  completePhysicalDeleteOperation,
  completePhysicalDeleteOperations,
  retryDeferredPhysicalDeleteOperation,
  deleteOrphanAssetObjectBatch,
  createBackupRestoreOperation,
  readAssetOperation,
  transitionAssetOperation,
  abortArchiveRestoreSession,
  appendCommittedArchiveRootInTransaction,
  beginArchiveRestoreRoot,
  completeArchiveRestoreSession,
  createArchiveRestoreSession,
  listArchiveRestoreSessions,
  readArchiveRestoreSession,
} from './operations';

const operation = {
  compensations: [],
  createdAt: 1,
  kind: 'backup-restore' as const,
  obsoleteAssetIds: [],
  operationId: 'restore-1',
  status: 'pending' as const,
  updatedAt: 1,
};

const hostLocks = navigator.locks;

beforeEach(() => {
  vi.clearAllMocks();
  // Node native locks span worker threads; explicit lock cases install their own manager.
  vi.stubGlobal('navigator', {});
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000001');
  mocks.confirmObjectFile.mockResolvedValue(true);
  mocks.deleteObject.mockResolvedValue(undefined);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.ready.mockImplementation(async (ids: Iterable<string>) => {
    const journals: import('./contracts').AssetReadyJournal[] = await mocks.journals();
    return {
      valid: true,
      journals,
      assetIds: new Set(
        [...ids].filter((id) => journals.some((journal) => readyJournalClaimsAsset(journal, id)))
      ),
    };
  });
});

afterEach(() => {
  installPersistenceLockManagerForTests(null);
  vi.unstubAllGlobals();
});

function installMutationHarness(current: unknown = operation) {
  const put = vi.fn().mockResolvedValue(undefined);
  const sourceRows = vi.fn(async (_store: string): Promise<unknown[]> => []);
  const store = { get: vi.fn().mockResolvedValue(current), put };
  const db = {
    get: vi.fn(async (): Promise<unknown> => undefined),
    getAll: vi.fn(async (_store: string): Promise<unknown[]> => {
      throw new Error('Global physical retention scan forbidden');
    }),
    getAllFromIndex: vi.fn(
      async (store: string, index: string, query: string): Promise<unknown[]> => {
        if (store !== 'recording_events' || index !== 'kind' || query !== 'head')
          throw new Error('Unexpected compact history query');
        return [];
      }
    ),
    getKeyFromIndex: vi.fn(async (store: string, index: string, query: unknown) => {
      const rows = await sourceRows(store);
      const match = rows.find(
        (row) => typeof row === 'object' && row !== null && Reflect.get(row, index) === query
      );
      if (!match || typeof match !== 'object') return undefined;
      return Reflect.get(match, 'operationId') ?? Reflect.get(match, 'id');
    }),
    add: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    transaction: vi.fn((names: string[], mode: string) =>
      mode === 'readonly'
        ? createTargetAssetDatabaseFixture(sourceRows).transaction(names, 'readonly')
        : { done: Promise.resolve(), objectStore: () => store }
    ),
  };
  mocks.runMutation.mockImplementation(async (callback) => callback(db));
  return { db, put, store, sourceRows };
}

describe('durable asset operations', () => {
  it('keeps fixture deletion independent from host lock admission failures', async () => {
    const request = vi
      .spyOn(hostLocks, 'request')
      .mockRejectedValue(new Error('unrelated host lock admission failed'));
    try {
      const { db } = installMutationHarness();
      const intent = buildPhysicalDeleteOperation(['obsolete']);
      await completePhysicalDeleteOperation(intent);
      expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('obsolete');
      expect(db.delete).toHaveBeenCalledWith('asset_operations', intent.operationId);
      expect(request).not.toHaveBeenCalled();
    } finally {
      request.mockRestore();
    }
  });
  it.each(['owner', 'ready'] as const)(
    'retains bytes adopted after their physical delete was journaled: %s',
    async (claim) => {
      const harness = installMutationHarness();
      const intent = buildPhysicalDeleteOperation(['shared']);
      if (claim === 'owner') {
        const ref = {
          assetId: 'shared',
          createdAt: 1,
          location: { kind: 'opfs', objectKey: 'objects/shared' },
          mimeType: 'image/png',
          size: 3,
          sha256: null,
        };
        harness.sourceRows.mockImplementation(async (store: string) =>
          store === 'asset_refs'
            ? [ref]
            : store === 'asset_owners'
              ? [
                  {
                    assetId: 'shared',
                    ownerKind: 'image-workspace',
                    ownerId: 'copy',
                    role: 'source',
                  },
                ]
              : []
        );
      } else
        mocks.journals.mockResolvedValue([
          {
            journalId: 'prepared-copy',
            domain: 'image-workspace',
            createdAt: 1,
            assetRefs: [{ assetId: 'shared' }],
            payload: {},
          },
        ]);
      await completePhysicalDeleteOperation(intent);
      expect(mocks.deleteObject).not.toHaveBeenCalled();
      if (claim === 'owner')
        expect(harness.db.delete).toHaveBeenCalledWith('asset_operations', intent.operationId);
      else expect(harness.db.delete).not.toHaveBeenCalled();
    }
  );
  it('retains cursor snapshot bytes adopted after physical deletion was journaled', async () => {
    const harness = installMutationHarness();
    const intent = buildPhysicalDeleteOperation(['history-file']);
    const head = {
      recordingId: 'recording-one',
      trajectoryId: 'a'.repeat(32),
      sourceRecordingId: 'canonical',
      writerGeneration: 'generation-one',
      revision: 1,
      width: 160,
      height: 90,
      retired: false,
      finalized: true,
      state: 'complete',
      totalBlocks: 1,
      totalRecords: 3,
      totalSamples: 1,
      totalBytes: 512,
      streamSha256: 'b'.repeat(64),
      activeSegment: null,
      lastObservationSeq: 0,
      lastSegmentId: 0,
      lastTimeUs: 2000,
      snapshotAssetId: 'history-file',
    };
    harness.sourceRows.mockImplementation(async (store: string) =>
      store === 'recording_cursor_trajectories' ? [head] : []
    );
    await completePhysicalDeleteOperation(intent);
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    expect(harness.db.delete).not.toHaveBeenCalled();
    head.retired = true;
    await completePhysicalDeleteOperation(intent);
    expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('history-file');
  });
  it('deduplicates physical-delete asset ids and completes deletion before removing intent', async () => {
    const harness = installMutationHarness();
    const intent = buildPhysicalDeleteOperation(['asset-1', 'asset-1', 'asset-2']);

    expect(intent.assetIds).toEqual(['asset-1', 'asset-2']);
    await completePhysicalDeleteOperation(intent);

    expect(mocks.deleteObject.mock.calls.map(([assetId]) => assetId)).toEqual([
      'asset-1',
      'asset-2',
    ]);
    expect(harness.db.delete).toHaveBeenCalledWith('asset_operations', intent.operationId);
  });

  it('creates and parses a pending backup operation', async () => {
    const harness = installMutationHarness();
    const created = await createBackupRestoreOperation();
    expect(created.status).toBe('pending');
    expect(harness.db.add).toHaveBeenCalledWith('asset_operations', created);

    mocks.initDB.mockResolvedValue({ get: vi.fn().mockResolvedValue(created) });
    await expect(readAssetOperation(created.operationId)).resolves.toEqual(created);
    mocks.initDB.mockResolvedValue({ get: vi.fn().mockResolvedValue({ invalid: true }) });
    await expect(readAssetOperation(created.operationId)).resolves.toBeUndefined();
  });

  it('appends compensation and enforces the pending transition authority', async () => {
    const harness = installMutationHarness();
    const compensation = {
      assetId: 'asset-1',
      journalId: 'journal-1',
      nextMediaId: 'recording:recording-1',
      nextOwnerId: 'recording-1',
      previousRecords: {},
    };
    await appendAssetOperationCompensation(operation.operationId, compensation);
    expect(harness.put).toHaveBeenCalledWith(
      expect.objectContaining({ compensations: [compensation] })
    );

    await transitionAssetOperation(operation.operationId, 'pending', 'committed');
    expect(harness.put).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'committed' }));

    installMutationHarness({ ...operation, status: 'aborted' });
    await expect(
      appendAssetOperationCompensation(operation.operationId, compensation)
    ).rejects.toThrow('not pending');
    await expect(
      transitionAssetOperation(operation.operationId, 'pending', 'committed')
    ).rejects.toThrow('not pending');

    installMutationHarness(null);
    await expect(
      transitionAssetOperation(operation.operationId, 'pending', 'committed')
    ).rejects.toThrow('not pending');
  });

  it('aborts a pending archive root without losing any committed identity', async () => {
    const root = 'scenario-project:one';
    const current = {
      operationId: 'restore-terminal',
      kind: 'archive-restore-session',
      strategy: 'duplicate',
      archiveFingerprint: 'c'.repeat(64),
      createdAt: 1,
      updatedAt: 2,
      status: 'pending',
      committedRoots: [root],
      currentRoot: 'media:library-item:two',
      conflictedRoots: [root],
      rootIdMap: { [root]: 'copy' },
      childIdMap: { 'scenario-asset:image': 'copy-image' },
      skippedRoots: [],
    };
    const { put } = installMutationHarness(current);
    const aborted = await abortArchiveRestoreSession(current.operationId);
    expect(put).toHaveBeenCalledExactlyOnceWith(aborted);
    mocks.initDB.mockResolvedValue({ get: vi.fn().mockResolvedValue(aborted) });
    expect(await readArchiveRestoreSession(current.operationId)).toEqual({
      ...current,
      status: 'aborted',
      currentRoot: null,
      updatedAt: aborted.updatedAt,
    });
    installMutationHarness(aborted);
    await expect(
      beginArchiveRestoreRoot(current.operationId, current.currentRoot)
    ).rejects.toThrow();
  });

  it('persists immutable archive identity and checkpoints a root in the caller transaction', async () => {
    const harness = installMutationHarness();
    await expect(
      createArchiveRestoreSession({ archiveFingerprint: 'invalid', strategy: 'duplicate' })
    ).rejects.toThrow('fingerprint is invalid');
    const created = await createArchiveRestoreSession({
      archiveFingerprint: 'a'.repeat(64),
      strategy: 'duplicate',
    });
    expect(harness.db.add).toHaveBeenCalledWith('asset_operations', created);
    expect(created).toMatchObject({ currentRoot: null, status: 'pending', strategy: 'duplicate' });

    const session = { ...created, currentRoot: 'media:library-item:one' };
    const store = {
      get: vi.fn().mockResolvedValue(session),
      put: vi.fn().mockResolvedValue(undefined),
    };
    await appendCommittedArchiveRootInTransaction(store, session.operationId, {
      rootKey: 'media:library-item:one',
      targetRootId: 'media-copy',
      childIds: { 'scenario-asset:image': 'image-copy' },
    });
    expect(store.put).toHaveBeenCalledWith(
      expect.objectContaining({
        committedRoots: ['media:library-item:one'],
        childIdMap: { 'scenario-asset:image': 'image-copy' },
        conflictedRoots: [],
        currentRoot: null,
        rootIdMap: { 'media:library-item:one': 'media-copy' },
        skippedRoots: [],
        strategy: 'duplicate',
      })
    );

    store.get = vi.fn().mockResolvedValue({
      ...session,
      childIdMap: { 'scenario-asset:image': 'first-image-copy' },
      currentRoot: 'scenario-project:two',
    });
    await expect(
      appendCommittedArchiveRootInTransaction(store, session.operationId, {
        rootKey: 'scenario-project:two',
        targetRootId: 'scenario-copy',
        childIds: { 'scenario-asset:image': 'second-image-copy' },
      })
    ).rejects.toThrow('already mapped');

    store.get = vi.fn().mockResolvedValue(session);
    await appendCommittedArchiveRootInTransaction(store, session.operationId, {
      rootKey: 'media:library-item:one',
      targetRootId: 'media-existing',
      imported: false,
      conflicted: true,
    });
    expect(store.put).toHaveBeenLastCalledWith(
      expect.objectContaining({
        conflictedRoots: ['media:library-item:one'],
        skippedRoots: ['media:library-item:one'],
      })
    );
  });

  it('enforces archive root and terminal session transitions', async () => {
    const session = {
      archiveFingerprint: 'b'.repeat(64),
      childIdMap: {},
      committedRoots: [],
      conflictedRoots: [],
      createdAt: 1,
      currentRoot: null,
      kind: 'archive-restore-session' as const,
      operationId: 'restore-v6',
      rootIdMap: {},
      skippedRoots: [],
      status: 'pending' as const,
      strategy: 'replace' as const,
      updatedAt: 1,
    };
    const harness = installMutationHarness(session);
    await expect(
      beginArchiveRestoreRoot(session.operationId, 'video-project:one')
    ).resolves.toMatchObject({
      currentRoot: 'video-project:one',
    });
    expect(harness.put).toHaveBeenCalled();

    installMutationHarness(session);
    await expect(completeArchiveRestoreSession(session.operationId)).resolves.toMatchObject({
      status: 'completed',
    });
    installMutationHarness(session);
    await expect(abortArchiveRestoreSession(session.operationId)).resolves.toMatchObject({
      status: 'aborted',
    });

    mocks.initDB.mockResolvedValue({
      get: vi.fn().mockResolvedValue(session),
      getAll: vi.fn().mockResolvedValue([session, operation, { malformed: true }]),
    });
    await expect(readArchiveRestoreSession(session.operationId)).resolves.toEqual(session);
    await expect(listArchiveRestoreSessions()).resolves.toEqual([session]);
  });
});

it.each(['obsolete', 'receipt'] as const)(
  'retains bytes needed by unresolved legacy rollback: %s',
  async (claim) => {
    const harness = installMutationHarness();
    const backup = {
      ...operation,
      obsoleteAssetIds: claim === 'obsolete' ? ['rollback-byte'] : [],
      compensations:
        claim === 'receipt'
          ? [
              {
                assetId: 'new-byte',
                journalId: 'legacy-ready',
                nextMediaId: 'legacy',
                nextOwnerId: 'legacy',
                previousRecords: { assetRefEntry: { assetId: 'rollback-byte' } },
              },
            ]
          : [],
    };
    harness.sourceRows.mockImplementation(async (store) =>
      store === 'asset_operations' ? [backup] : []
    );
    const intent = buildPhysicalDeleteOperation(['rollback-byte']);
    await completePhysicalDeleteOperation(intent);
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    expect(harness.db.delete).not.toHaveBeenCalled();
  }
);

it('defers physical deletion when durable operation authority is invalid', async () => {
  const harness = installMutationHarness();
  harness.sourceRows.mockImplementation(async (store) =>
    store === 'asset_operations'
      ? [{ kind: 'backup-restore', obsoleteAssetIds: ['rollback-byte'] }]
      : []
  );
  const intent = buildPhysicalDeleteOperation(['rollback-byte']);
  await completePhysicalDeleteOperation(intent);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(harness.db.delete).not.toHaveBeenCalled();
});

it.each(['recording', 'invalid-source'] as const)(
  'retains physical intent when durable %s metadata remains without refs and owners',
  async (kind) => {
    const harness = installMutationHarness();
    const intent = buildPhysicalDeleteOperation(['shared']);
    harness.sourceRows.mockImplementation(async (store: string) =>
      store === 'recordings'
        ? [
            kind === 'recording'
              ? {
                  id: 'survivor',
                  assetId: 'shared',
                  createdAt: 1,
                  filename: 'r.webm',
                  mimeType: 'video/webm',
                  size: 3,
                }
              : { id: 'invalid', invalid: true },
          ]
        : []
    );
    await completePhysicalDeleteOperation(intent);
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    expect(harness.db.delete).not.toHaveBeenCalled();
  }
);

it('reads retention once for an entire physical-delete operation', async () => {
  const { db } = installMutationHarness();
  await completePhysicalDeleteOperation(
    buildPhysicalDeleteOperation(Array.from({ length: 32 }, (_, i) => `asset-${i}`))
  );
  expect(db.getAll).not.toHaveBeenCalled();
  expect(mocks.deleteObject).toHaveBeenCalledTimes(32);
});

it('continues with healthy files and later intents after one physical delete refuses', async () => {
  const { db } = installMutationHarness();
  const intents = [['a'], ['b', 'c'], ['d']].map((assetIds) => ({
    ...buildPhysicalDeleteOperation(assetIds),
    operationId: `delete-${assetIds[0]}`,
  }));
  mocks.deleteObject.mockImplementation(async (id: string) => {
    if (id === 'b') throw new Error('storage failure');
  });
  const diagnostics = createPhysicalDeleteReplayDiagnostics(performance.now());
  diagnostics.inventory(intents);
  await expect(completePhysicalDeleteOperations(intents, undefined, diagnostics)).rejects.toThrow(
    'storage failure'
  );
  diagnostics.appendDetails(mocks.log);
  expect(mocks.log).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'delete-failed', counts: { deleted: 1, failed: 1 } })
  );
  expect(db.getAll).not.toHaveBeenCalled();
  expect(db.delete.mock.calls).toEqual([
    ['asset_operations', 'delete-a'],
    ['asset_operations', 'delete-d'],
  ]);
  expect(mocks.deleteObject.mock.calls).toEqual([['a'], ['b'], ['c'], ['d']]);
  expect(diagnostics.summary(true)).toMatchObject({
    code: 'failed',
    counts: { intents: 3, candidates: 4, deleted: 3, retained: 0, absent: 0, failed: 1 },
  });

  mocks.deleteObject.mockResolvedValue(undefined);
  await expect(completePhysicalDeleteOperations([intents[1]!])).resolves.toBe('checked');
  expect(db.delete).toHaveBeenLastCalledWith('asset_operations', 'delete-b');
});

it('reports one outcome per candidate when two physical-delete intents share retained bytes', async () => {
  const { db } = installMutationHarness();
  const intents = ['first', 'second'].map((operationId) => ({
    ...buildPhysicalDeleteOperation(['shared']),
    operationId,
  }));
  const diagnostics = createPhysicalDeleteReplayDiagnostics(performance.now());
  expect(diagnostics.summary(false)).toBeUndefined();
  diagnostics.inventory(intents);
  mocks.ready.mockResolvedValue({
    valid: false,
    assetIds: new Set(),
    journals: [],
    invalidReason: 'opfs-incomplete-ready-index',
  });

  await completePhysicalDeleteOperations(intents, undefined, diagnostics);

  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(db.delete).not.toHaveBeenCalled();
  expect(diagnostics.summary(false)).toMatchObject({
    code: 'replay-blocked',
    invalidReason: 'opfs-incomplete-ready-index',
    counts: { intents: 2, candidates: 1, deleted: 0, retained: 1, absent: 0, failed: 0 },
  });
});

it('preserves a completed shared deletion in the summary when a later intent fails', async () => {
  const { db } = installMutationHarness();
  const intents = ['first', 'second'].map((operationId) => ({
    ...buildPhysicalDeleteOperation(['shared']),
    operationId,
  }));
  mocks.deleteObject.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('I/O error'));
  const diagnostics = createPhysicalDeleteReplayDiagnostics(performance.now());
  diagnostics.inventory(intents);

  await expect(completePhysicalDeleteOperations(intents, undefined, diagnostics)).rejects.toThrow(
    'I/O error'
  );
  expect(db.delete.mock.calls).toEqual([['asset_operations', 'first']]);
  expect(diagnostics.summary(true)).toMatchObject({
    code: 'failed',
    counts: { intents: 2, candidates: 1, deleted: 1 },
  });
  diagnostics.appendDetails(mocks.log);
  expect(mocks.log).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'delete-failed', counts: { deleted: 0, failed: 1 } })
  );
});

it('reports a corrupt selected OPFS manifest and preserves the original refusal and intent', async () => {
  const { db } = installMutationHarness();
  const opfs = createHarness();
  const origin = await opfs.options.getOriginRoot();
  const root = await origin.getDirectoryHandle('sniptale-assets', { create: true });
  const ready = await root.getDirectoryHandle('ready', { create: true });
  await prepareReadyClaimIndex(root, ready);
  await beginReadyClaimPublication(
    root,
    {
      journalId: 'prepared',
      domain: 'image-workspace',
      createdAt: 1,
      assetRefs: [],
      payload: { refs: [{ assetId: 'shared' }] },
    },
    false
  );
  await finishReadyClaimPublication(root);
  const index = await root.getDirectoryHandle('ready-claims-v1');
  const manifests = await index.getDirectoryHandle('journals');
  for await (const [, handle] of manifests.entries()) {
    const writer = await (handle as FileSystemFileHandle).createWritable();
    await writer.write('{}');
    await writer.close();
  }
  mocks.ready.mockImplementation((ids: Iterable<string>) =>
    readTargetReadyClaims(root, ready, ids)
  );
  const intent = buildPhysicalDeleteOperation(['shared']);
  const diagnostics = createPhysicalDeleteReplayDiagnostics(performance.now());
  diagnostics.inventory([intent]);

  await expect(completePhysicalDeleteOperations([intent], undefined, diagnostics)).rejects.toThrow(
    'Invalid ready claim manifest binding.'
  );
  expect(diagnostics.summary(true)).toMatchObject({
    code: 'failed',
    invalidReason: 'opfs-inconsistent-ready-claim',
  });
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(db.delete).not.toHaveBeenCalled();
});

it('keeps the first IndexedDB issue when the subsequent OPFS read fails', async () => {
  const { db, sourceRows } = installMutationHarness();
  sourceRows.mockImplementation(async (store) =>
    store === 'recording_events' ? [{ snapshotAssetId: 'shared' }] : []
  );
  const failure = new Error('OPFS unavailable');
  mocks.ready.mockRejectedValueOnce(failure);
  const intent = buildPhysicalDeleteOperation(['shared']);
  const diagnostics = createPhysicalDeleteReplayDiagnostics(performance.now());
  diagnostics.inventory([intent]);

  await expect(completePhysicalDeleteOperations([intent], undefined, diagnostics)).rejects.toBe(
    failure
  );
  expect(diagnostics.summary(true)).toMatchObject({
    code: 'failed',
    invalidReason: 'idb-invalid-row',
    invalidStore: 'recording_events',
  });
  expect(db.delete).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('does not scan for an empty replay batch', async () => {
  const { db } = installMutationHarness();
  await completePhysicalDeleteOperations([]);
  expect(db.getAll).not.toHaveBeenCalled();
  expect(db.delete).not.toHaveBeenCalled();
});

it('reuses replay authority only up to the next private or vector release', async () => {
  const before = buildPhysicalDeleteOperation(['before']);
  const privateRelease: PhysicalDeleteAssetOperation = {
    ...buildPhysicalDeleteOperation([]),
    privateSources: [{ projectAssetId: 'removed-private', expectedAssetId: 'private-bytes' }],
  };
  const vectorRelease: PhysicalDeleteAssetOperation = {
    ...buildPhysicalDeleteOperation(['vector-pending']),
    vectorDefinitions: [
      { definitionId: 'a'.repeat(64), expectedAssetId: 'removed-vector', incarnation: 'first' },
    ],
  };
  const operations = [
    before,
    privateRelease,
    buildPhysicalDeleteOperation(['after-private']),
    buildPhysicalDeleteOperation(['with-after-private']),
    vectorRelease,
    buildPhysicalDeleteOperation(['after-vector']),
  ].map((entry, index) => ({ ...entry, operationId: `replay-${index}` }));
  const stored = new Map(operations.map((entry) => [entry.operationId, entry]));
  const { store } = installMutationHarness();
  store.get.mockImplementation(async (key: string) => stored.get(key));
  store.put.mockImplementation(async (entry: PhysicalDeleteAssetOperation) => {
    stored.set(entry.operationId, entry);
  });

  await expect(completePhysicalDeleteOperations(operations)).resolves.toBe('checked');

  expect(mocks.ready.mock.calls.map(([ids]) => [...ids])).toEqual([
    ['before'],
    ['private-bytes'],
    ['private-bytes', 'after-private', 'with-after-private'],
    ['removed-vector'],
    ['vector-pending', 'after-vector'],
  ]);
  expect(mocks.deleteObject.mock.calls).toEqual([
    ['before'],
    ['private-bytes'],
    ['after-private'],
    ['with-after-private'],
    ['vector-pending'],
    ['after-vector'],
  ]);
});

it('keeps busy logical-only retirement without scanning Library during an editor save', async () => {
  const { db } = installMutationHarness();
  const request = vi.fn(
    async (name: string, _options: unknown, action: (lock: unknown) => Promise<unknown>) =>
      action(name === 'sniptale:assets:resource-readers' ? null : {})
  );
  vi.stubGlobal('navigator', { locks: { request } });
  try {
    await completePhysicalDeleteOperation({
      ...buildPhysicalDeleteOperation([]),
      privateSources: [{ projectAssetId: 'held', expectedAssetId: 'bytes' }],
    });
    expect(db.getAll).not.toHaveBeenCalled();
    expect(db.delete).not.toHaveBeenCalled();
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('retains physical-delete intent without scanning while an editor is open, then retries', async () => {
  const { db } = installMutationHarness();
  let readerOpen = true;
  const request = vi.fn(
    async (name: string, _options: unknown, action: (lock: unknown) => Promise<unknown>) =>
      action(name === 'sniptale:assets:resource-readers' && readerOpen ? null : {})
  );
  vi.stubGlobal('navigator', { locks: { request } });
  const intent = buildPhysicalDeleteOperation(['obsolete']);
  try {
    await completePhysicalDeleteOperation(intent);
    expect(db.getAll).not.toHaveBeenCalled();
    expect(db.delete).not.toHaveBeenCalled();
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    readerOpen = false;
    await completePhysicalDeleteOperation(intent);
    expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('obsolete');
    expect(db.delete).toHaveBeenCalledWith('asset_operations', intent.operationId);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps projected targets pending while completing unrelated intents in the same batch', async () => {
  const { db, sourceRows } = installMutationHarness();
  sourceRows.mockImplementation(async (store: string) =>
    store === 'recordings'
      ? [
          {
            id: 'retained',
            assetId: 'protected',
            createdAt: 1,
            filename: 'r.webm',
            mimeType: 'video/webm',
            size: 1,
          },
        ]
      : []
  );
  await completePhysicalDeleteOperations(
    ['protected', 'unowned'].map((id) => ({
      ...buildPhysicalDeleteOperation([id]),
      operationId: `delete-${id}`,
    }))
  );
  expect(db.getAll).not.toHaveBeenCalled();
  expect(mocks.deleteObject.mock.calls).toEqual([['unowned']]);
  expect(db.delete.mock.calls).toEqual([['asset_operations', 'delete-unowned']]);
  expect(mocks.log).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'referenced', counts: { retained: 1 } })
  );
});

it.each(['complete', 'writing', 'cancel-before', 'cancel-after-intent'] as const)(
  'keeps orphan batch intent and physical effects ordered: %s',
  async (mode) => {
    const { db } = installMutationHarness();
    const controller = new AbortController();
    const put = vi.fn(async () => {
      if (mode === 'cancel-after-intent') controller.abort();
    });
    mocks.runMutation.mockImplementation(async (callback) => callback({ ...db, put }));
    if (mode === 'writing') mocks.writing.mockResolvedValue(['orphan']);
    if (mode === 'cancel-before') controller.abort();
    await runWithDurableAssetLifecycleLock((permit) =>
      deleteOrphanAssetObjectBatch(['orphan'], controller.signal, permit)
    );
    expect(put).toHaveBeenCalledTimes(
      mode === 'complete' || mode === 'cancel-after-intent' ? 1 : 0
    );
    expect(mocks.deleteObject).toHaveBeenCalledTimes(mode === 'complete' ? 1 : 0);
    expect(db.delete).toHaveBeenCalledTimes(mode === 'complete' ? 1 : 0);
  }
);

function publicationReleaseFixture() {
  const fixture = createPublicationReleaseFixture();
  mocks.initDB.mockResolvedValue(fixture.database);
  mocks.runMutation.mockImplementation(async (callback) => callback(fixture.database));
  return fixture;
}

it('verifies remote bytes before ownerless pin retirement and canonical deletion', async () => {
  const f = publicationReleaseFixture();
  const verify = vi.fn(async () => {
    expect(f.table('sync_capture').get(f.publication.key)).toEqual(f.publication);
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  });
  const released = await releasePublishedOperationPins(f.publication, f.authorization, verify);
  expect(verify).toHaveBeenCalledExactlyOnceWith(f.publication.objects[0]);
  expect(released.released).toEqual([f.ref.assetId]);
  expect(f.table('sync_capture').get(f.publication.key)).toMatchObject({
    phase: 'published',
    objects: [{ pinned: false, ref: f.ref }],
  });
  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith(f.ref.assetId);
});

it('retires shared publication pins independently and retains bytes until the last claim leaves', async () => {
  const f = publicationReleaseFixture();
  const other: PublishedCaptureOperation = {
    ...f.publication,
    key: 'second',
    operationId: 'second',
    generation: 2,
  };
  f.table('sync_capture').set(other.key, other);
  const first = await releasePublishedOperationPins(
    f.publication,
    f.authorization,
    async () => undefined
  );
  expect(first.released).toEqual([f.ref.assetId]);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(f.table('asset_operations').size).toBe(1);
  await releasePublishedOperationPins(other, f.authorization, async () => undefined);
  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith(f.ref.assetId);
});

it.each(['remote', 'native-owner', 'rollback', 'recreated', 'revoked'])(
  'preserves pins and bytes when publication release is refused by %s',
  async (kind) => {
    const f = publicationReleaseFixture();
    if (kind === 'native-owner') {
      f.table('asset_refs').set(f.ref.assetId, f.ref);
      f.table('asset_owners').set('native', {
        ownerKind: 'project-asset',
        ownerId: 'native',
        role: 'body',
        assetId: f.ref.assetId,
      });
    }
    if (kind === 'rollback')
      f.table('asset_operations').set('restore', {
        ...operation,
        operationId: 'restore',
        obsoleteAssetIds: [f.ref.assetId],
      });
    const verify = async () => {
      if (kind === 'remote') throw new Error('Remote digest mismatch.');
      if (kind === 'recreated')
        f.table('sync_capture').set(f.publication.key, {
          ...f.publication,
          sourceSha256: 'e'.repeat(64),
        });
      if (kind === 'revoked') f.table('sync_connection').delete('connection');
    };
    if (kind === 'native-owner' || kind === 'rollback')
      expect(
        (await releasePublishedOperationPins(f.publication, f.authorization, verify)).released
      ).toEqual([]);
    else
      await expect(
        releasePublishedOperationPins(f.publication, f.authorization, verify)
      ).rejects.toThrow();
    expect(f.table('sync_capture').get(f.publication.key)).toMatchObject({
      objects: [{ pinned: true }],
    });
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  }
);

it('preserves publication pins when cancellation arrives after remote verification and before commit', async () => {
  const f = publicationReleaseFixture();
  const controller = new AbortController();
  await expect(
    releasePublishedOperationPins(
      f.publication,
      f.authorization,
      async () => {
        controller.abort();
      },
      controller.signal
    )
  ).rejects.toThrow();
  expect(f.table('sync_capture').get(f.publication.key)).toEqual(f.publication);
  expect(f.table('asset_operations').size).toBe(0);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('rolls pin removal back when delete-intent admission fails and permits exact retry', async () => {
  const f = publicationReleaseFixture();
  f.refuseIntent(true);
  await expect(
    releasePublishedOperationPins(f.publication, f.authorization, async () => undefined)
  ).rejects.toThrow('No space');
  expect(f.table('sync_capture').get(f.publication.key)).toEqual(f.publication);
  expect(f.table('asset_operations').size).toBe(0);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  f.refuseIntent(false);
  expect(
    (await releasePublishedOperationPins(f.publication, f.authorization, async () => undefined))
      .released
  ).toEqual([f.ref.assetId]);
});

it('retains the durable delete intent after physical deletion fails', async () => {
  const f = publicationReleaseFixture();
  mocks.deleteObject.mockRejectedValueOnce(new Error('Physical deletion failed.'));
  await expect(
    releasePublishedOperationPins(f.publication, f.authorization, async () => undefined)
  ).rejects.toThrow('Physical deletion failed');
  expect(f.table('sync_capture').get(f.publication.key)).toMatchObject({
    objects: [{ pinned: false }],
  });
  expect(f.table('asset_operations').size).toBe(1);
  const intent = [...f.table('asset_operations').values()][0];
  expect(intent).toMatchObject({ kind: 'physical-delete', assetIds: [f.ref.assetId] });
});

it('preserves pins while an editor resource reader prevents cleanup', async () => {
  const f = publicationReleaseFixture();
  installPersistenceLockManagerForTests({
    request: async (_name, _options, operation) => operation({}),
  });
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        _name: unknown,
        _options: unknown,
        operation: (lock: null) => Promise<unknown>
      ) => operation(null),
    },
  });
  const verify = vi.fn(async () => undefined);
  expect(
    (await releasePublishedOperationPins(f.publication, f.authorization, verify)).released
  ).toEqual([]);
  expect(verify).not.toHaveBeenCalled();
  expect(f.table('sync_capture').get(f.publication.key)).toEqual(f.publication);
  expect(f.table('asset_operations').size).toBe(0);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('keeps privacy erasure outside published pin retirement until physical cleanup finishes', async () => {
  const f = publicationReleaseFixture();
  let erasure: Promise<void> | undefined;
  mocks.deleteObject.mockImplementationOnce(async () => {
    expect(isPersistenceMutationTransitionHeld()).toBe(true);
    erasure = runWithPersistentDataErasureBarrier(async () => {
      expect(f.table('asset_operations').size).toBe(0);
      f.table('sync_capture').clear();
    });
  });
  await releasePublishedOperationPins(f.publication, f.authorization, async () => undefined);
  expect(erasure).toBeDefined();
  await erasure;
  expect(f.table('sync_capture').size).toBe(0);
  expect(isPersistenceMutationTransitionHeld()).toBe(false);
});

it('keeps bytes and intent while the ready claim index is incomplete', async () => {
  const harness = installMutationHarness();
  mocks.ready.mockResolvedValueOnce({ valid: false, assetIds: new Set(), journals: [] });
  await completePhysicalDeleteOperation(buildPhysicalDeleteOperation(['uncertain']));
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(harness.db.delete).not.toHaveBeenCalled();
  expect(harness.db.getAll).not.toHaveBeenCalled();
});

it('rechecks reader protection when an editor opens after the advisory precheck', async () => {
  const f = publicationReleaseFixture();
  let busy = false;
  installPersistenceLockManagerForTests({
    request: async (_name, _options, operation) => operation({}),
  });
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        _name: string,
        _options: unknown,
        action: (lock: object | null) => Promise<unknown>
      ) => action(busy ? null : {}),
    },
  });
  const verify = vi.fn(async () => {
    busy = true;
  });
  expect(
    (await releasePublishedOperationPins(f.publication, f.authorization, verify)).released
  ).toEqual([]);
  expect(verify).toHaveBeenCalledOnce();
  expect(f.table('sync_capture').get(f.publication.key)).toEqual(f.publication);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

function ownedOriginalAndPreviewFixture() {
  const f = publicationReleaseFixture();
  const originalRef = { ...f.ref, size: 304 };
  const preview = {
    ...f.publication.objects[0]!,
    objectId: 'preview',
    filename: 'preview.png',
    remoteKey: 'Files/published/preview.png',
    sha256: 'e'.repeat(64),
    ref: {
      ...f.ref,
      assetId: 'preview-output',
      size: 1500,
      sha256: 'e'.repeat(64),
      location: { kind: 'opfs' as const, objectKey: 'objects/preview-output' },
    },
  };
  const publication: PublishedCaptureOperation = {
    ...f.publication,
    objects: [{ ...f.publication.objects[0]!, ref: originalRef }, preview],
  };
  const owner = {
    ownerKind: 'project-asset',
    ownerId: 'native-original',
    role: 'body',
    assetId: originalRef.assetId,
  };
  f.table('asset_refs').set(originalRef.assetId, originalRef);
  f.table('asset_owners').set('native-original', owner);
  f.table('sync_capture').set(publication.key, publication);
  return { ...f, publication, originalRef, preview, owner };
}
it('verifies only ownerless publication outputs without downloading a retained native original', async () => {
  const f = ownedOriginalAndPreviewFixture();
  const verify = vi.fn(async () => undefined);
  const result = await releasePublishedOperationPins(f.publication, f.authorization, verify);
  expect(verify).toHaveBeenCalledExactlyOnceWith(f.preview);
  expect(result.released).toEqual([f.preview.ref.assetId]);
  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith(f.preview.ref.assetId);
  expect(f.table('asset_refs').get(f.originalRef.assetId)).toEqual(f.originalRef);
  expect(f.table('asset_owners').get('native-original')).toEqual(f.owner);
  expect(f.table('sync_capture').get(f.publication.key)).toMatchObject({
    objects: [
      { ref: f.originalRef, pinned: true },
      { ref: f.preview.ref, pinned: false },
    ],
  });
});

it(
  'keeps an initially retained original pinned when its native claims disappear ' +
    'during output verification until the next pass',
  async () => {
    const f = ownedOriginalAndPreviewFixture();
    const verify = vi.fn(async () => {
      f.table('asset_refs').delete(f.originalRef.assetId);
      f.table('asset_owners').delete('native-original');
    });
    const first = await releasePublishedOperationPins(f.publication, f.authorization, verify);
    expect(verify).toHaveBeenCalledExactlyOnceWith(f.preview);
    expect(first.released).toEqual([f.preview.ref.assetId]);
    expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith(f.preview.ref.assetId);
    expect(f.table('sync_capture').get(f.publication.key)).toMatchObject({
      objects: [
        { ref: f.originalRef, pinned: true },
        { ref: f.preview.ref, pinned: false },
      ],
    });
    verify.mockClear();
    const next = await releasePublishedOperationPins(
      f.table('sync_capture').get(f.publication.key),
      f.authorization,
      verify
    );
    expect(verify).toHaveBeenCalledExactlyOnceWith(f.publication.objects[0]);
    expect(next.released).toEqual([f.originalRef.assetId]);
    expect(mocks.deleteObject.mock.calls).toEqual([
      [f.preview.ref.assetId],
      [f.originalRef.assetId],
    ]);
  }
);
it('retains a preverified output when a new native owner appears during remote verification', async () => {
  const f = ownedOriginalAndPreviewFixture();
  const adopted = {
    ownerKind: 'project-asset',
    ownerId: 'adopted-preview',
    role: 'body',
    assetId: f.preview.ref.assetId,
  };
  const verify = vi.fn(async () => {
    f.table('asset_refs').set(f.preview.ref.assetId, f.preview.ref);
    f.table('asset_owners').set('adopted-preview', adopted);
  });
  const result = await releasePublishedOperationPins(f.publication, f.authorization, verify);
  expect(verify).toHaveBeenCalledExactlyOnceWith(f.preview);
  expect(result).toEqual({ released: [], intent: null });
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(f.table('asset_operations').size).toBe(0);
  expect(f.table('sync_capture').get(f.publication.key)).toEqual(f.publication);
  expect(f.table('asset_refs').get(f.preview.ref.assetId)).toEqual(f.preview.ref);
  expect(f.table('asset_owners').get('adopted-preview')).toEqual(adopted);
});
it('refuses uncertain native retention authority before any remote verification GET', async () => {
  const f = ownedOriginalAndPreviewFixture();
  f.table('project_assets').set('unknown-reference', {
    id: 'unknown-reference',
    assetId: f.preview.ref.assetId,
  });
  const before = structuredClone(f.rows);
  const verify = vi.fn(async () => undefined);
  await expect(
    releasePublishedOperationPins(f.publication, f.authorization, verify)
  ).rejects.toThrow('Invalid asset retention authority');
  expect(verify).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(f.rows).toEqual(before);
});

it('refuses fresh global retention uncertainty before OPFS commit checks', async () => {
  const f = ownedOriginalAndPreviewFixture();
  const unknown = { id: 'unknown-reference', assetId: f.preview.ref.assetId };
  const verify = vi.fn(async () => {
    f.table('project_assets').set(unknown.id, unknown);
  });
  mocks.ready.mockRejectedValue(new Error('OPFS unavailable'));

  await expect(
    releasePublishedOperationPins(f.publication, f.authorization, verify)
  ).rejects.toThrow('Invalid asset retention authority.');
  expect(verify).toHaveBeenCalledExactlyOnceWith(f.preview);
  expect(mocks.ready).not.toHaveBeenCalled();
  expect(mocks.writing).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(f.table('asset_operations').size).toBe(0);
  expect(f.table('sync_capture').get(f.publication.key)).toEqual(f.publication);
});

it('does not inspect orphan writing markers after global retention refusal', async () => {
  const { db, sourceRows } = installMutationHarness();
  sourceRows.mockImplementation(async (store) =>
    store === 'recordings' ? [{ id: 'uncertain', invalid: true }] : []
  );
  mocks.writing.mockRejectedValue(new Error('OPFS unavailable'));
  await runWithDurableAssetLifecycleLock((permit) =>
    deleteOrphanAssetObjectBatch(['orphan'], new AbortController().signal, permit)
  );
  expect(mocks.writing).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(db.transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Array), 'readonly');
  expect(mocks.runMutation).toHaveBeenCalledTimes(2);
});

async function throwTargetedRemoveRefusal(assetId: string, error: unknown): Promise<never> {
  const actualOpfs = await vi.importActual<typeof import('./opfs-store')>('./opfs-store');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });
  vi.spyOn(objectsDir, 'removeEntry').mockRejectedValueOnce(error);
  await actualOpfs.deleteAssetObject(assetId, opfs.options);
  throw new Error('Expected targeted removeEntry refusal.');
}

it('does not resurrect an intent removed concurrently before terminal refusal isolation', async () => {
  const intent = buildPhysicalDeleteOperation(['refused-asset']);
  const { put, store } = installMutationHarness(undefined);
  mocks.deleteObject.mockImplementationOnce((id: string) =>
    throwTargetedRemoveRefusal(id, new DOMException('Denied', 'NotAllowedError'))
  );

  await expect(
    completePhysicalDeleteOperations([intent], undefined, undefined, undefined, {
      isolateRefusals: true,
    })
  ).resolves.toBe('checked');

  expect(store.get).toHaveBeenCalledWith(intent.operationId);
  expect(put).not.toHaveBeenCalled();
});

it('splits only terminal-refused assets from a mixed pending intent and keeps remaining pending work', async () => {
  const intent = {
    ...buildPhysicalDeleteOperation(['ok-asset', 'refused-asset', 'retained-asset']),
    operationId: 'mixed-intent',
  };
  const stored = new Map<string, unknown>([[intent.operationId, intent]]);
  const store = {
    get: vi.fn(async (id: string) => stored.get(id)),
    put: vi.fn(async (value: { operationId: string }) => {
      stored.set(value.operationId, value);
    }),
    add: vi.fn(async (value: { operationId: string }) => {
      stored.set(value.operationId, value);
    }),
  };
  const harness = installMutationHarness();
  harness.db.transaction.mockImplementation((names: string[], mode: string) =>
    mode === 'readonly'
      ? createTargetAssetDatabaseFixture(harness.sourceRows).transaction(names, 'readonly')
      : { done: Promise.resolve(), abort: vi.fn(), objectStore: () => store }
  );
  mocks.journals.mockResolvedValue([
    {
      journalId: 'pending-pub',
      domain: 'image-workspace',
      createdAt: 1,
      assetRefs: [{ assetId: 'retained-asset' }],
      payload: {},
    },
  ]);
  mocks.deleteObject.mockImplementation(async (id: string) => {
    if (id === 'refused-asset')
      await throwTargetedRemoveRefusal(id, new DOMException('Invalid entry', 'TypeMismatchError'));
  });

  await expect(
    completePhysicalDeleteOperations([intent], undefined, undefined, undefined, {
      isolateRefusals: true,
    })
  ).resolves.toBe('checked');

  expect(stored.get('mixed-intent')).toMatchObject({
    operationId: 'mixed-intent',
    status: 'pending',
    assetIds: ['retained-asset'],
  });
  const deferredRecords = [...stored.values()].filter(
    (row) => typeof row === 'object' && row !== null && Reflect.get(row, 'status') === 'deferred'
  );
  expect(deferredRecords).toEqual([
    expect.objectContaining({
      kind: 'physical-delete',
      status: 'deferred',
      createdAt: intent.createdAt,
      assetIds: ['refused-asset'],
      refusal: { reason: 'invalid-target', recordedAt: expect.any(Number) },
    }),
  ]);
});

it('rechecks fresh authority when a deferred asset identity is recreated or explicitly retried', async () => {
  const deferred = {
    assetIds: ['recreated-id'],
    createdAt: 1,
    kind: 'physical-delete' as const,
    operationId: 'deferred-recreated',
    refusal: { reason: 'modification-refused' as const, recordedAt: 2 },
    status: 'deferred' as const,
    updatedAt: 2,
  };
  const harness = installMutationHarness();
  harness.db.get.mockResolvedValue(deferred);
  const ref = {
    assetId: 'recreated-id',
    createdAt: 5,
    location: { kind: 'opfs', objectKey: 'objects/recreated-id' },
    mimeType: 'image/png',
    size: 4,
    sha256: null,
  };
  harness.sourceRows.mockImplementation(async (store: string) =>
    store === 'asset_refs'
      ? [ref]
      : store === 'asset_owners'
        ? [
            {
              assetId: 'recreated-id',
              ownerKind: 'image-workspace',
              ownerId: 'new-owner',
              role: 'source',
            },
          ]
        : []
  );

  // Recreated identity is protected and settles the stale deferred intent without deleting bytes.
  await expect(retryDeferredPhysicalDeleteOperation(deferred.operationId)).resolves.toBe('checked');
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(harness.db.delete).toHaveBeenCalledWith('asset_operations', deferred.operationId);

  // When unowned and access is still refused, explicit retry propagates the refusal and keeps the intent.
  harness.db.delete.mockClear();
  harness.sourceRows.mockResolvedValue([]);
  mocks.deleteObject.mockRejectedValueOnce(new DOMException('Still denied', 'SecurityError'));
  await expect(retryDeferredPhysicalDeleteOperation(deferred.operationId)).rejects.toMatchObject({
    name: 'SecurityError',
  });
  expect(harness.db.delete).not.toHaveBeenCalled();

  // Once access is restored, explicit retry deletes the object and removes the deferred intent.
  mocks.deleteObject.mockResolvedValueOnce(undefined);
  await expect(retryDeferredPhysicalDeleteOperation(deferred.operationId)).resolves.toBe('checked');
  expect(mocks.deleteObject).toHaveBeenLastCalledWith('recreated-id');
  expect(harness.db.delete).toHaveBeenCalledWith('asset_operations', deferred.operationId);
});

it('admits only valid sanitized deferred physical-delete intents and rejects malformed rows', () => {
  const validDeferred = {
    assetIds: ['refused-1'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'op-deferred',
    refusal: { reason: 'access-denied', recordedAt: 2 },
    status: 'deferred',
    updatedAt: 2,
  };
  expect(parsePhysicalDeleteAssetOperation(validDeferred)).toEqual(validDeferred);
  expect(parsePhysicalDeleteAssetOperation({ ...validDeferred, status: 'pending' })).toBeNull();
  expect(parsePhysicalDeleteAssetOperation({ ...validDeferred, refusal: undefined })).toBeNull();
  expect(
    parsePhysicalDeleteAssetOperation({
      ...validDeferred,
      refusal: { reason: 'access-denied', recordedAt: 2, rawMessage: 'leaked path' },
    })
  ).toBeNull();
  expect(
    parsePhysicalDeleteAssetOperation({
      ...validDeferred,
      refusal: { reason: 'unknown', recordedAt: 2 },
    })
  ).toBeNull();
  expect(parsePhysicalDeleteAssetOperation({ ...validDeferred, assetIds: [] })).toBeNull();
  expect(
    parsePhysicalDeleteAssetOperation({
      ...validDeferred,
      privateSources: [{ projectAssetId: 'p1', expectedAssetId: 'refused-1' }],
    })
  ).toBeNull();
});

it('records distinct sanitized refusal reasons per refused asset ID within one operation', async () => {
  let idCounter = 10;
  vi.spyOn(crypto, 'randomUUID').mockImplementation(
    () => `00000000-0000-4000-8000-${String(++idCounter).padStart(12, '0')}`
  );
  const intent = {
    ...buildPhysicalDeleteOperation(['dir-asset', 'denied-asset', 'mod-asset']),
    operationId: 'multi-reason-intent',
  };
  const stored = new Map<string, unknown>([[intent.operationId, intent]]);
  const store = {
    get: vi.fn(async (id: string) => stored.get(id)),
    put: vi.fn(async (value: { operationId: string }) => {
      stored.set(value.operationId, value);
    }),
    add: vi.fn(async (value: { operationId: string }) => {
      stored.set(value.operationId, value);
    }),
  };
  const harness = installMutationHarness(intent);
  harness.db.transaction.mockImplementation((names: string[], mode: string) =>
    mode === 'readonly'
      ? createTargetAssetDatabaseFixture(harness.sourceRows).transaction(names, 'readonly')
      : { done: Promise.resolve(), abort: vi.fn(), objectStore: () => store }
  );
  mocks.deleteObject.mockImplementation(async (id: string) => {
    if (id === 'denied-asset')
      await throwTargetedRemoveRefusal(id, new DOMException('Access denied', 'NotAllowedError'));
    if (id === 'mod-asset')
      await throwTargetedRemoveRefusal(
        id,
        new DOMException('Locked', 'NoModificationAllowedError')
      );
  });

  await expect(
    completePhysicalDeleteOperations([intent], undefined, undefined, new Set(['dir-asset']), {
      isolateRefusals: true,
      unavailableRefusals: new Map([['dir-asset', 'invalid-target']]),
    })
  ).resolves.toBe('checked');

  // Directory target was never passed to deleteAssetObject.
  expect(mocks.deleteObject).not.toHaveBeenCalledWith('dir-asset');
  const deferredRows = [...stored.values()].filter(
    (
      row
    ): row is {
      operationId: string;
      status: string;
      assetIds: string[];
      refusal: { reason: string };
    } => typeof row === 'object' && row !== null && Reflect.get(row, 'status') === 'deferred'
  );
  expect(deferredRows).toHaveLength(3);
  expect(deferredRows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        operationId: 'multi-reason-intent',
        assetIds: ['dir-asset'],
        refusal: { reason: 'invalid-target', recordedAt: expect.any(Number) },
      }),
      expect.objectContaining({
        assetIds: ['denied-asset'],
        refusal: { reason: 'access-denied', recordedAt: expect.any(Number) },
      }),
      expect.objectContaining({
        assetIds: ['mod-asset'],
        refusal: { reason: 'modification-refused', recordedAt: expect.any(Number) },
      }),
    ])
  );
});

it('does not defer unfinished private-source release when a probe refusal occurs on another asset', async () => {
  const intent = {
    ...buildPhysicalDeleteOperation(['dir-asset']),
    operationId: 'causal-intent',
    privateSources: [{ projectAssetId: 'priv-1', expectedAssetId: 'priv-asset' }],
  };
  const stored = new Map<string, unknown>([[intent.operationId, intent]]);
  const store = {
    get: vi.fn(async (id: string) => stored.get(id)),
    put: vi.fn(async (value: { operationId: string }) => {
      stored.set(value.operationId, value);
    }),
    add: vi.fn(async (value: { operationId: string }) => {
      stored.set(value.operationId, value);
    }),
  };
  const privateAssetRow = {
    id: 'priv-1',
    assetId: 'priv-asset',
    createdAt: 1,
    mimeType: 'image/png',
    size: 3,
  };
  const harness = installMutationHarness(intent);
  harness.sourceRows.mockImplementation(async (name: string) =>
    name === 'project_assets' ? [privateAssetRow] : []
  );
  mocks.journals.mockResolvedValue([
    {
      journalId: 'pending-priv-journal',
      domain: 'project-asset',
      createdAt: 1,
      assetRefs: [{ assetId: 'priv-asset' }],
      payload: {},
    },
  ]);
  const projectAssetStore = {
    get: vi.fn(async (id: string) => (id === 'priv-1' ? privateAssetRow : undefined)),
    put: vi.fn(async () => undefined),
  };
  harness.db.transaction.mockImplementation((names: string[], mode: string) =>
    mode === 'readonly'
      ? createTargetAssetDatabaseFixture(harness.sourceRows).transaction(names, 'readonly')
      : {
          done: Promise.resolve(),
          abort: vi.fn(),
          objectStore: (storeName?: string) =>
            storeName === 'project_assets' ? projectAssetStore : store,
        }
  );

  await expect(
    completePhysicalDeleteOperations([intent], undefined, undefined, new Set(['dir-asset']), {
      isolateRefusals: true,
      unavailableRefusals: new Map([['dir-asset', 'invalid-target']]),
    })
  ).resolves.toBe('checked');

  expect(mocks.deleteObject).not.toHaveBeenCalled();
  // Original intent stays pending for the unreleased privateSource.
  expect(stored.get('causal-intent')).toMatchObject({
    operationId: 'causal-intent',
    status: 'pending',
    assetIds: [],
    privateSources: [{ projectAssetId: 'priv-1', expectedAssetId: 'priv-asset' }],
  });
  const deferredRows = [...stored.values()].filter(
    (row) => typeof row === 'object' && row !== null && Reflect.get(row, 'status') === 'deferred'
  );
  expect(deferredRows).toEqual([
    expect.objectContaining({
      status: 'deferred',
      assetIds: ['dir-asset'],
      refusal: { reason: 'invalid-target', recordedAt: expect.any(Number) },
    }),
  ]);
});

it('rechecks deferred physical-delete status under lifecycle authority before deleting an orphan batch', async () => {
  const deferredOp = {
    assetIds: ['already-deferred-orphan'],
    createdAt: 1,
    kind: 'physical-delete' as const,
    operationId: 'deferred-before-lock',
    refusal: { reason: 'access-denied' as const, recordedAt: 2 },
    status: 'deferred' as const,
    updatedAt: 2,
  };
  const { db, sourceRows } = installMutationHarness();
  sourceRows.mockImplementation(async (store: string) =>
    store === 'asset_operations' ? [deferredOp] : []
  );
  const put = vi.fn(async () => undefined);
  mocks.runMutation.mockImplementation(async (callback) => callback({ ...db, put }));

  await runWithDurableAssetLifecycleLock((permit) =>
    deleteOrphanAssetObjectBatch(
      ['already-deferred-orphan', 'fresh-orphan'],
      new AbortController().signal,
      permit
    )
  );

  expect(put).toHaveBeenCalledOnce();
  expect(put).toHaveBeenCalledWith(
    'asset_operations',
    expect.objectContaining({ assetIds: ['fresh-orphan'] })
  );
  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('fresh-orphan');
  expect(mocks.ready).toHaveBeenCalledExactlyOnceWith(new Set(['fresh-orphan']), expect.anything());
  expect(mocks.writing).toHaveBeenCalledExactlyOnceWith(['fresh-orphan']);
});

it('skips retention and writing probes when all orphan candidates were deferred before lock', async () => {
  const deferredOp = {
    assetIds: ['deferred-only'],
    createdAt: 1,
    kind: 'physical-delete' as const,
    operationId: 'deferred-before-lifecycle',
    refusal: { reason: 'access-denied' as const, recordedAt: 2 },
    status: 'deferred' as const,
    updatedAt: 2,
  };
  const { db, sourceRows } = installMutationHarness();
  sourceRows.mockImplementation(async (store: string) =>
    store === 'asset_operations' ? [deferredOp] : []
  );

  await runWithDurableAssetLifecycleLock((permit) =>
    deleteOrphanAssetObjectBatch(['deferred-only'], new AbortController().signal, permit)
  );

  expect(db.transaction).not.toHaveBeenCalledWith(
    expect.arrayContaining(['recordings']),
    'readonly'
  );
  expect(mocks.ready).not.toHaveBeenCalled();
  expect(mocks.writing).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('preserves empty dirs on targeted retry, settles absent/adopted, and deletes verified files', async () => {
  const actualOpfs = await vi.importActual<typeof import('./opfs-store')>('./opfs-store');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });
  await objectsDir.getDirectoryHandle('empty-dir', { create: true });
  const adoptedFile = await objectsDir.getFileHandle('adopted-file', { create: true });
  const adoptedStream = await adoptedFile.createWritable();
  await adoptedStream.write('adopted-bytes');
  await adoptedStream.close();
  const realFile = await objectsDir.getFileHandle('real-file', { create: true });
  const realStream = await realFile.createWritable();
  await realStream.write('delete-bytes');
  await realStream.close();

  const originalGetFileHandle = objectsDir.getFileHandle.bind(objectsDir);
  const getFileSpy = vi
    .spyOn(objectsDir, 'getFileHandle')
    .mockImplementation(async (name, options) => {
      const existing = (
        objectsDir as unknown as { entriesByName: Map<string, { kind: string }> }
      ).entriesByName.get(name);
      if (existing?.kind === 'directory')
        throw new DOMException('Type mismatch', 'TypeMismatchError');
      return originalGetFileHandle(name, options);
    });
  const removeSpy = vi.spyOn(objectsDir, 'removeEntry');
  mocks.confirmObjectFile.mockImplementation((id: string) =>
    actualOpfs.confirmAssetObjectFilePresent(id, opfs.options)
  );
  mocks.deleteObject.mockImplementation((id: string) =>
    actualOpfs.deleteAssetObject(id, opfs.options)
  );

  const stored = new Map<string, unknown>([
    [
      'op-empty-dir',
      {
        assetIds: ['empty-dir'],
        createdAt: 1,
        kind: 'physical-delete',
        operationId: 'op-empty-dir',
        refusal: { reason: 'invalid-target', recordedAt: 2 },
        status: 'deferred',
        updatedAt: 2,
      },
    ],
    [
      'op-adopted',
      {
        assetIds: ['adopted-file'],
        createdAt: 1,
        kind: 'physical-delete',
        operationId: 'op-adopted',
        refusal: { reason: 'access-denied', recordedAt: 2 },
        status: 'deferred',
        updatedAt: 2,
      },
    ],
    [
      'op-absent',
      {
        assetIds: ['absent-file'],
        createdAt: 1,
        kind: 'physical-delete',
        operationId: 'op-absent',
        refusal: { reason: 'access-denied', recordedAt: 2 },
        status: 'deferred',
        updatedAt: 2,
      },
    ],
    [
      'op-real-file',
      {
        assetIds: ['real-file'],
        createdAt: 1,
        kind: 'physical-delete',
        operationId: 'op-real-file',
        refusal: { reason: 'access-denied', recordedAt: 2 },
        status: 'deferred',
        updatedAt: 2,
      },
    ],
  ]);
  const harness = installMutationHarness();
  harness.db.get.mockImplementation(async (...args: unknown[]) =>
    typeof args[1] === 'string' ? stored.get(args[1]) : undefined
  );
  harness.db.delete.mockImplementation(async (_store: string, id: string) => {
    stored.delete(id);
  });

  // 1. Wrong-kind: empty directory must NOT be deleted and must reject with TypeMismatchError.
  await expect(retryDeferredPhysicalDeleteOperation('op-empty-dir')).rejects.toMatchObject({
    name: 'TypeMismatchError',
  });
  expect(removeSpy).not.toHaveBeenCalledWith('empty-dir', expect.anything());
  await expect(objectsDir.getDirectoryHandle('empty-dir')).resolves.toBeDefined();
  expect(stored.has('op-empty-dir')).toBe(true);

  // 2. Inactive / missing intent ID: closes cleanly without OPFS calls.
  getFileSpy.mockClear();
  removeSpy.mockClear();
  await expect(retryDeferredPhysicalDeleteOperation('missing-op')).resolves.toBe('checked');
  expect(getFileSpy).not.toHaveBeenCalled();
  expect(removeSpy).not.toHaveBeenCalled();

  // 3. Adopted by fresh keys: closes stale intent without touching OPFS and preserves bytes.
  harness.sourceRows.mockImplementation(async (storeName: string) =>
    storeName === 'asset_refs'
      ? [
          {
            assetId: 'adopted-file',
            createdAt: 1,
            location: { kind: 'opfs', objectKey: 'objects/adopted-file' },
            mimeType: 'application/octet-stream',
            sha256: null,
            size: 13,
          },
        ]
      : storeName === 'asset_owners'
        ? [
            {
              assetId: 'adopted-file',
              ownerKind: 'recording',
              ownerId: 'rec-1',
              role: 'body',
            },
          ]
        : []
  );
  await expect(retryDeferredPhysicalDeleteOperation('op-adopted')).resolves.toBe('checked');
  expect(getFileSpy).not.toHaveBeenCalled();
  expect(removeSpy).not.toHaveBeenCalled();
  expect(stored.has('op-adopted')).toBe(false);
  expect(await (await (await objectsDir.getFileHandle('adopted-file')).getFile()).text()).toBe(
    'adopted-bytes'
  );

  // 4. Absent file: confirmed absent via typed lookup, settles intent without removeEntry.
  harness.sourceRows.mockResolvedValue([]);
  getFileSpy.mockClear();
  removeSpy.mockClear();
  await expect(retryDeferredPhysicalDeleteOperation('op-absent')).resolves.toBe('checked');
  expect(removeSpy).not.toHaveBeenCalled();
  expect(stored.has('op-absent')).toBe(false);

  // 5. Real file: verified as file, physically deleted, and intent settled.
  getFileSpy.mockClear();
  removeSpy.mockClear();
  await expect(retryDeferredPhysicalDeleteOperation('op-real-file')).resolves.toBe('checked');
  expect(removeSpy).toHaveBeenCalledWith('real-file', { recursive: false });
  expect(stored.has('op-real-file')).toBe(false);
  await expect(objectsDir.getFileHandle('real-file')).rejects.toMatchObject({
    name: 'NotFoundError',
  });
});

it('keeps intent pending on shared OPFS lookup failure and deletes on healthy retry', async () => {
  const actualOpfs = await vi.importActual<typeof import('./opfs-store')>('./opfs-store');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });
  const file = await objectsDir.getFileHandle('shared-fail-asset', { create: true });
  const writable = await file.createWritable();
  await writable.write('bytes');
  await writable.close();

  const intent = {
    ...buildPhysicalDeleteOperation(['shared-fail-asset']),
    operationId: 'shared-lookup-op',
  };
  const stored = new Map<string, unknown>([[intent.operationId, intent]]);
  const store = {
    get: vi.fn(async (id: string) => stored.get(id)),
    put: vi.fn(async (value: { operationId: string }) => {
      stored.set(value.operationId, value);
    }),
    add: vi.fn(async (value: { operationId: string }) => {
      stored.set(value.operationId, value);
    }),
  };
  const harness = installMutationHarness(intent);
  harness.db.delete.mockImplementation(async (_store: string, id: string) => {
    stored.delete(id);
  });
  harness.db.transaction.mockImplementation((names: string[], mode: string) =>
    mode === 'readonly'
      ? createTargetAssetDatabaseFixture(harness.sourceRows).transaction(names, 'readonly')
      : { done: Promise.resolve(), abort: vi.fn(), objectStore: () => store }
  );

  // First pass: shared origin/objects directory lookup fails with NotAllowedError.
  const sharedError = new DOMException('Shared objects dir denied', 'NotAllowedError');
  let failSharedLookup = true;
  mocks.deleteObject.mockImplementation((id: string) =>
    actualOpfs.deleteAssetObject(id, {
      ...opfs.options,
      getOriginRoot: failSharedLookup
        ? async () => {
            throw sharedError;
          }
        : opfs.options.getOriginRoot,
    })
  );

  await expect(
    completePhysicalDeleteOperations([intent], undefined, undefined, undefined, {
      isolateRefusals: true,
    })
  ).rejects.toBe(sharedError);
  expect(stored.get(intent.operationId)).toEqual(intent);

  // Second pass: healthy OPFS lookup succeeds and deletes the object and intent.
  failSharedLookup = false;
  await expect(
    completePhysicalDeleteOperations([intent], undefined, undefined, undefined, {
      isolateRefusals: true,
    })
  ).resolves.toBe('checked');
  expect(stored.has(intent.operationId)).toBe(false);
  await expect(objectsDir.getFileHandle('shared-fail-asset')).rejects.toMatchObject({
    name: 'NotFoundError',
  });
});

it('does not commit deferred when aborted during isolation lock, get, or commit', async () => {
  const actualOpfs = await vi.importActual<typeof import('./opfs-store')>('./opfs-store');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });
  await objectsDir.getFileHandle('healthy-sibling', { create: true });
  await objectsDir.getFileHandle('refused-sibling', { create: true });
  vi.spyOn(objectsDir, 'removeEntry').mockImplementation(async (name: string) => {
    if (name === 'refused-sibling') throw new DOMException('Denied', 'NotAllowedError');
    opfs.root.entriesByName.get(actualOpfs.ASSET_ROOT_DIRECTORY_NAME);
    (objectsDir as unknown as { entriesByName: Map<string, unknown> }).entriesByName.delete(name);
  });
  mocks.deleteObject.mockImplementation((id: string) =>
    actualOpfs.deleteAssetObject(id, opfs.options)
  );

  const intent = {
    ...buildPhysicalDeleteOperation(['healthy-sibling', 'refused-sibling']),
    operationId: 'abort-isolation-op',
  };
  const stored = new Map<string, unknown>([[intent.operationId, intent]]);

  const runAbortStage = async (stage: 'admission' | 'store-get' | 'commit') => {
    const controller = new AbortController();
    const harness = installMutationHarness(intent);
    let mutationCalls = 0;
    let putCalls = 0;
    let txAborted = false;

    mocks.runMutation.mockImplementation(async (callback) => {
      mutationCalls += 1;
      // Call 1 is readPhysicalDeleteAuthority; Call 2 is isolatePhysicalDeleteRefusal.
      if (stage === 'admission' && mutationCalls === 2) {
        controller.abort();
      }
      return callback(harness.db);
    });

    harness.db.transaction.mockImplementation((names: string[], mode: string) => {
      if (mode === 'readonly') {
        return createTargetAssetDatabaseFixture(harness.sourceRows).transaction(names, 'readonly');
      }
      const pending = new Map(stored);
      let resolveDone!: () => void;
      let rejectDone!: (err: unknown) => void;
      const donePromise = new Promise<void>((resolve, reject) => {
        resolveDone = resolve;
        rejectDone = reject;
      });
      const tx = {
        abort: vi.fn(() => {
          txAborted = true;
          rejectDone(new DOMException('Transaction aborted', 'AbortError'));
        }),
        get done() {
          if (stage === 'commit' && !txAborted) {
            queueMicrotask(() => {
              controller.abort();
              if (!txAborted) {
                stored.clear();
                for (const [k, v] of pending) stored.set(k, v);
                resolveDone();
              }
            });
            return donePromise;
          }
          if (!txAborted) {
            stored.clear();
            for (const [k, v] of pending) stored.set(k, v);
            resolveDone();
          }
          return donePromise;
        },
        objectStore: () => ({
          get: vi.fn(async (id: string) => {
            if (stage === 'store-get') controller.abort();
            return pending.get(id);
          }),
          put: vi.fn(async (value: { operationId: string }) => {
            putCalls += 1;
            pending.set(value.operationId, value);
          }),
          add: vi.fn(async (value: { operationId: string }) => {
            putCalls += 1;
            pending.set(value.operationId, value);
          }),
        }),
      };
      return tx;
    });

    await expect(
      completePhysicalDeleteOperations([intent], undefined, undefined, undefined, {
        isolateRefusals: true,
        signal: controller.signal,
      })
    ).resolves.toBe('busy');

    expect(stored.get(intent.operationId)).toEqual(intent);
    if (stage === 'admission') expect(putCalls).toBe(0);
    if (stage === 'store-get') {
      expect(putCalls).toBe(0);
      expect(txAborted).toBe(true);
    }
    if (stage === 'commit') expect(txAborted).toBe(true);
  };

  await runAbortStage('admission');
  // healthy-sibling was already removed from OPFS on the first pass!
  await expect(objectsDir.getFileHandle('healthy-sibling')).rejects.toMatchObject({
    name: 'NotFoundError',
  });
  await runAbortStage('store-get');
  await runAbortStage('commit');

  // Final healthy unaborted pass settles safely even though healthy-sibling is already absent.
  const finalHarness = installMutationHarness(intent);
  finalHarness.db.transaction.mockImplementation((names: string[], mode: string) => {
    if (mode === 'readonly') {
      return createTargetAssetDatabaseFixture(finalHarness.sourceRows).transaction(
        names,
        'readonly'
      );
    }
    return {
      done: Promise.resolve(),
      abort: vi.fn(),
      objectStore: () => ({
        get: vi.fn(async (id: string) => stored.get(id)),
        put: vi.fn(async (value: { operationId: string }) => {
          stored.set(value.operationId, value);
        }),
        add: vi.fn(async (value: { operationId: string }) => {
          stored.set(value.operationId, value);
        }),
      }),
    };
  });
  await expect(
    completePhysicalDeleteOperations(
      [{ ...intent, assetIds: ['refused-sibling'] }],
      undefined,
      undefined,
      undefined,
      {
        absentAssetIdsByOperation: new Map([[intent.operationId, ['healthy-sibling']]]),
        isolateRefusals: true,
      }
    )
  ).resolves.toBe('checked');
  expect(stored.get(intent.operationId)).toMatchObject({
    operationId: intent.operationId,
    status: 'deferred',
    assetIds: ['refused-sibling'],
    refusal: { reason: 'access-denied', recordedAt: expect.any(Number) },
  });
});

it('scopes absent-ID settlement per intent and skips concurrently modified rows', async () => {
  const opA = {
    ...buildPhysicalDeleteOperation(['shared-id', 'refused-a']),
    operationId: 'op-a',
    createdAt: 10,
    updatedAt: 10,
  };
  const opB = {
    ...buildPhysicalDeleteOperation(['shared-id', 'refused-b']),
    operationId: 'op-b',
    createdAt: 10,
    updatedAt: 10,
  };
  const opModified = {
    ...buildPhysicalDeleteOperation(['refused-mod']),
    operationId: 'op-mod',
    createdAt: 10,
    updatedAt: 10,
  };
  const modifiedVersion = {
    ...opModified,
    assetIds: ['refused-mod', 'newly-added'],
    updatedAt: 99,
  };
  const stored = new Map<string, unknown>([
    [opA.operationId, opA],
    [opB.operationId, opB],
    [opModified.operationId, modifiedVersion],
  ]);
  const harness = installMutationHarness();
  harness.db.transaction.mockImplementation((names: string[], mode: string) =>
    mode === 'readonly'
      ? createTargetAssetDatabaseFixture(harness.sourceRows).transaction(names, 'readonly')
      : {
          done: Promise.resolve(),
          abort: vi.fn(),
          objectStore: () => ({
            get: vi.fn(async (id: string) => stored.get(id)),
            put: vi.fn(async (value: { operationId: string }) => {
              stored.set(value.operationId, value);
            }),
            add: vi.fn(async (value: { operationId: string }) => {
              stored.set(value.operationId, value);
            }),
          }),
        }
  );

  await expect(
    completePhysicalDeleteOperations(
      [{ ...opA, assetIds: ['refused-a'] }, { ...opB, assetIds: ['refused-b'] }, opModified],
      undefined,
      undefined,
      new Set(['refused-a', 'refused-b', 'refused-mod']),
      {
        absentAssetIdsByOperation: new Map([[opA.operationId, ['shared-id']]]),
        isolateRefusals: true,
        unavailableRefusals: new Map([
          ['refused-a', 'invalid-target'],
          ['refused-b', 'invalid-target'],
          ['refused-mod', 'invalid-target'],
        ]),
      }
    )
  ).resolves.toBe('checked');

  // opA had 'shared-id' confirmed absent for opA -> transitioned in place.
  expect(stored.get(opA.operationId)).toMatchObject({
    operationId: opA.operationId,
    status: 'deferred',
    assetIds: ['refused-a'],
    refusal: { reason: 'invalid-target', recordedAt: expect.any(Number) },
  });
  // opB did NOT have 'shared-id' confirmed absent -> 'shared-id' stays pending on opB.
  expect(stored.get(opB.operationId)).toMatchObject({
    operationId: opB.operationId,
    status: 'pending',
    assetIds: ['shared-id'],
  });
  // opModified was modified concurrently (updatedAt 99 !== 10) -> untouched.
  expect(stored.get(opModified.operationId)).toEqual(modifiedVersion);
});

it('ignores pending and harmless IDs in retryDeferredPhysicalDeleteOperation', async () => {
  const pendingOp: PhysicalDeleteAssetOperation = {
    assetIds: ['pending-asset'],
    createdAt: 10,
    kind: 'physical-delete',
    operationId: 'pending-op-id',
    privateSources: [{ projectAssetId: 'pa-1', expectedAssetId: 'priv-1' }],
    status: 'pending',
    updatedAt: 10,
    vectorDefinitions: [
      {
        definitionId: 'a'.repeat(64),
        expectedAssetId: 'vec-1',
        incarnation: 'inc-1',
      },
    ],
  };
  const stored = new Map<string, unknown>([[pendingOp.operationId, pendingOp]]);
  const harness = installMutationHarness();
  harness.db.get.mockImplementation(async (...args: unknown[]) =>
    typeof args[1] === 'string' ? stored.get(args[1]) : undefined
  );
  harness.db.delete.mockImplementation(async (_store: string, id: string) => {
    stored.delete(id);
  });

  await expect(retryDeferredPhysicalDeleteOperation('pending-op-id')).resolves.toBe('checked');
  await expect(retryDeferredPhysicalDeleteOperation('harmless-unknown-id')).resolves.toBe(
    'checked'
  );

  expect(mocks.confirmObjectFile).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(harness.db.delete).not.toHaveBeenCalled();
  expect(stored.get('pending-op-id')).toEqual(pendingOp);
});

it('skips indexed and preexisting legacy pending intents in deleteOrphanAssetObjectBatch', async () => {
  const { ROW_REFERENCE_INDEX } = await import('../infrastructure/indexed-db/row-index-contract');
  const { projectRowReferenceKeys } = await import('./retention-index-projection');
  const indexedPending: PhysicalDeleteAssetOperation = {
    assetIds: ['pending-indexed'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'op-indexed',
    status: 'pending',
    updatedAt: 1,
  };
  const legacyPending: PhysicalDeleteAssetOperation = {
    assetIds: ['pending-legacy'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'op-legacy',
    status: 'pending',
    updatedAt: 1,
  };
  const indexedKeys = new Map<string, string>();
  for (const key of projectRowReferenceKeys('asset_operations', indexedPending)) {
    indexedKeys.set(key, indexedPending.operationId);
  }
  const harness = installMutationHarness();
  harness.sourceRows.mockImplementation(async (store: string) =>
    store === 'asset_operations' ? [indexedPending, legacyPending] : []
  );
  harness.db.transaction.mockImplementation((names: string[], mode: string) => {
    if (mode === 'readonly' && names.length === 1 && names[0] === 'asset_operations') {
      return {
        done: Promise.resolve(),
        abort: vi.fn(),
        objectStore: () => ({
          get: async () => undefined,
          index: (indexName: string) =>
            indexName === ROW_REFERENCE_INDEX
              ? {
                  getAll: async () => [],
                  getKey: async (query: IDBValidKey) =>
                    typeof query === 'string' ? indexedKeys.get(query) : undefined,
                }
              : {
                  getAll: async (query: IDBValidKey) =>
                    query === 'pending' ? [indexedPending, legacyPending] : [],
                  getKey: async (query: IDBValidKey) =>
                    query === 'pending' ? indexedPending.operationId : undefined,
                },
        }),
      };
    }
    return createTargetAssetDatabaseFixture(harness.sourceRows).transaction(names, 'readonly');
  });
  const put = vi.fn(async () => undefined);
  mocks.runMutation.mockImplementation(async (callback) => callback({ ...harness.db, put }));

  await runWithDurableAssetLifecycleLock((permit) =>
    deleteOrphanAssetObjectBatch(
      ['pending-indexed', 'pending-legacy', 'healthy-sibling'],
      new AbortController().signal,
      permit
    )
  );

  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('healthy-sibling');
  expect(put).toHaveBeenCalledExactlyOnceWith(
    'asset_operations',
    expect.objectContaining({
      kind: 'physical-delete',
      status: 'pending',
      assetIds: ['healthy-sibling'],
    })
  );
});
