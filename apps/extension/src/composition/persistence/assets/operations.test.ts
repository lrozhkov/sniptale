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
  deleteAssetObject: mocks.deleteObject,
  listReadyJournals: mocks.journals,
  readWritingAssetIds: mocks.writing,
  readAssetReadyClaims: mocks.ready,
}));

import { readyJournalClaimsAsset } from './retention-claims';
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
  expect(mocks.runMutation).toHaveBeenCalledOnce();
});
