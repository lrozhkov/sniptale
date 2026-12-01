import { runWithDurableAssetLifecycleLock } from '../infrastructure/mutation-barrier';
import {
  createDbHarness,
  createRef,
  createWebSnapshotCompensation,
  getAssetPublicationRecoveryMocks,
} from './index.test-support';
import { createMediaLibraryEntry } from '../projects/index.test-support';
import { afterEach, expect, it, vi } from 'vitest';

import { completePhysicalDeleteOperations } from '../assets/operations';
import { recoverAssetPublications, recoverPendingAssetPublications } from './index';
import type {
  ArchiveRestoreSession,
  AssetOperation,
  AssetPublicationAdapter,
  PhysicalDeleteAssetOperation,
} from '../assets';

const mocks = getAssetPublicationRecoveryMocks();
const publishLibraryChange = vi.hoisted(() => vi.fn());
vi.mock('../../../features/media-hub/events', () => ({
  publishMediaHubLibraryChanged: publishLibraryChange,
}));
const offscreenDisconnects = new Set<() => void>();
let captureTime = Date.now();
afterEach(() => {
  for (const disconnect of offscreenDisconnects) disconnect();
  offscreenDisconnects.clear();
  publishLibraryChange.mockReset();
});

it('announces general Gallery journal and native recording recovery as one update', async () => {
  const harness = createDbHarness([]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  mocks.recoverStandalone.mockImplementation(
    async (adapters: readonly AssetPublicationAdapter[]) => {
      const callbacks = new Set(adapters.map((adapter) => adapter.onRecovered));
      expect(callbacks.size).toBe(1);
      const [notify] = callbacks;
      expect(notify).toBeTypeOf('function');
      notify?.();
      return 2;
    }
  );
  mocks.recoverNative.mockImplementation(async () => {
    expect(publishLibraryChange).not.toHaveBeenCalled();
    return 1;
  });

  await expect(recoverPendingAssetPublications(new AbortController().signal)).resolves.toBe(3);
  expect(publishLibraryChange).toHaveBeenCalledExactlyOnceWith('sync', []);
});

it('announces Scenario replay from general startup without a Gallery signal', async () => {
  const { recoverStandaloneAssetPublications } = await import('../assets/recovery');
  const { scenarioAssetPublicationAdapter } = await import('../scenario/aggregate-mutations');
  const published = Promise.withResolvers<void>();
  const publish = vi
    .spyOn(scenarioAssetPublicationAdapter, 'publish')
    .mockReturnValueOnce(published.promise);
  const harness = createDbHarness([]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  mocks.recoverStandalone.mockImplementation(recoverStandaloneAssetPublications);
  mocks.journals.mockResolvedValue([
    {
      assetRefs: [],
      createdAt: 1,
      domain: scenarioAssetPublicationAdapter.domain,
      journalId: 'scenario-ready',
      payload: {},
    },
  ]);

  try {
    const recovery = recoverPendingAssetPublications();
    expect(publishLibraryChange).not.toHaveBeenCalled();
    published.resolve();
    await expect(recovery).resolves.toBe(1);
    expect(publish).toHaveBeenCalledOnce();
    expect(publishLibraryChange).toHaveBeenCalledExactlyOnceWith('sync', []);
  } finally {
    publish.mockRestore();
  }
});

function captureOffscreenMaintenance() {
  // The recovery owner keeps the same rate window across Port reconnections.
  captureTime += 1000;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(captureTime);
  const postMessage = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: {
      connect: () => ({
        postMessage,
        disconnect: vi.fn(),
        onDisconnect: {
          addListener: (listener: () => void) => offscreenDisconnects.add(listener),
          removeListener: (listener: () => void) => offscreenDisconnects.delete(listener),
        },
      }),
    },
  });
  return { postMessage, clock };
}

it('retries durable physical deletes and reports time spent in each physical replay phase', async () => {
  const { postMessage, clock: windowClock } = captureOffscreenMaintenance();
  const operation: PhysicalDeleteAssetOperation = {
    assetIds: ['orphan-1'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'delete-1',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([operation]);
  let clock = 100;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        name: string,
        _options: unknown,
        action: (lock: object) => Promise<unknown>
      ) => {
        if (name.endsWith(':durable-assets')) clock += 5;
        return action({});
      },
    },
  });
  mocks.selectedObjects.mockImplementation(async (ids: Iterable<string>) => {
    clock += 11;
    return { present: [...ids], unavailable: [], refusals: {} };
  });
  mocks.readyClaims.mockImplementation(async () => {
    clock += 13;
    return { valid: true, assetIds: new Set(), journals: [] };
  });
  mocks.deleteObject.mockImplementation(async () => {
    clock += 17;
  });
  mocks.runMutation.mockImplementation(async (callback) => {
    clock += 7;
    return callback(harness.db);
  });

  try {
    await recoverAssetPublications();
  } finally {
    now.mockRestore();
    windowClock.mockRestore();
  }

  expect(mocks.deleteObject).toHaveBeenCalledWith('orphan-1');
  expect(harness.get('asset_operations', operation.operationId)).toBeUndefined();
  expect(mocks.recoverStandalone).toHaveBeenCalledOnce();
  expect(postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'maintenance',
      input: expect.objectContaining({
        operation: 'physical-delete',
        code: 'deleted',
        counts: expect.objectContaining({ deleted: 1 }),
      }),
    })
  );
  const batches = postMessage.mock.calls
    .map(([message]) => message.input)
    .filter((input) => input.code === 'replayed');
  expect(batches).toEqual([
    expect.objectContaining({
      operation: 'physical-delete',
      lockWaitMs: 5,
      lockHoldMs: 62,
      idbMs: 21,
      opfsMs: 41,
      counts: { intents: 1, candidates: 1, deleted: 1, retained: 0, absent: 0, failed: 0 },
    }),
  ]);
});

it('preserves offscreen summary admission for a large replay and its immediate retry', async () => {
  const { postMessage, clock } = captureOffscreenMaintenance();
  const operations: PhysicalDeleteAssetOperation[] = Array.from({ length: 64 }, (_, index) => ({
    assetIds: [`missing-${index}`],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: `delete-${index}`,
    status: 'pending',
    updatedAt: 1,
  }));
  const retry = { ...operations[0]!, assetIds: ['present'], operationId: 'retry' };
  operations.push(retry);
  const harness = createDbHarness(operations);
  mocks.selectedObjects.mockResolvedValue({
    present: ['present'],
    unavailable: [],
    refusals: {},
  });
  const failure = new Error('OPFS removal failed');
  mocks.deleteObject.mockRejectedValueOnce(failure);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  try {
    await expect(recoverPendingAssetPublications()).rejects.toBe(failure);
    expect(harness.get('asset_operations', retry.operationId)).toEqual(retry);
    await recoverPendingAssetPublications();
  } finally {
    clock.mockRestore();
  }
  const inputs = postMessage.mock.calls.map(([message]) => message.input);
  expect(inputs[0]).toMatchObject({
    code: 'failed',
    counts: { intents: 65, candidates: 65, absent: 64, failed: 1 },
  });
  expect(inputs[32]).toMatchObject({ code: 'replayed', counts: { intents: 1, deleted: 1 } });
  expect(inputs[31]).toMatchObject({ code: 'delete-failed' });
  expect(inputs).toHaveLength(33);
  for (const operation of operations)
    expect(harness.get('asset_operations', operation.operationId)).toBeUndefined();
});

it('reports initial inventory failure without guessing queue counts', async () => {
  const { postMessage, clock } = captureOffscreenMaintenance();
  const failure = new Error('IndexedDB unavailable');
  mocks.runMutation.mockRejectedValueOnce(failure);
  try {
    await expect(recoverPendingAssetPublications()).rejects.toBe(failure);
  } finally {
    clock.mockRestore();
  }
  const summary = postMessage.mock.calls
    .map(([message]) => message.input)
    .find((input) => input?.code === 'failed');
  expect(summary).toMatchObject({ code: 'failed', idbMs: expect.any(Number) });
  expect(summary).not.toHaveProperty('counts');
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('aborts and compensates a crashed restore before removing its uncommitted object', async () => {
  const previousRecording = {
    assetId: 'asset-old',
    createdAt: 1,
    filename: 'old.webm',
    id: 'recording-1',
    mimeType: 'video/webm',
    size: 3,
  };
  const previousRef = {
    assetId: 'asset-old',
    createdAt: 1,
    location: { kind: 'opfs' as const, objectKey: 'objects/asset-old' },
    mimeType: 'video/webm',
    sha256: null,
    size: 3,
  };
  const previousOwner = {
    assetId: 'asset-old',
    ownerId: 'recording-1',
    ownerKind: 'recording',
    role: 'body',
  };
  const operation: AssetOperation = {
    compensations: [
      {
        assetId: 'asset-new',
        journalId: 'journal-1',
        nextMediaId: 'recording:recording-1',
        nextOwnerId: 'recording-1',
        previousRecords: {
          assetOwnerEntry: previousOwner,
          assetRefEntry: previousRef,
          recordingEntry: previousRecording,
        },
      },
    ],
    createdAt: 1,
    kind: 'backup-restore',
    obsoleteAssetIds: ['asset-old'],
    operationId: 'restore-1',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([operation]);
  harness.put('recordings', 'recording-1', { ...previousRecording, assetId: 'asset-new' });
  harness.put('asset_refs', 'asset-new', createRef('asset-new'));
  harness.put('asset_owners', ['recording', 'recording-1', 'body'], {
    ...previousOwner,
    assetId: 'asset-new',
  });
  mocks.journals.mockResolvedValue([
    {
      assetRefs: [{ ...previousRef, assetId: 'asset-new' }],
      createdAt: 1,
      domain: 'recording-assets',
      journalId: 'journal-1',
      operationId: 'restore-1',
      payload: {},
    },
  ]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await recoverAssetPublications();

  expect(harness.get('recordings', 'recording-1')).toEqual(previousRecording);
  expect(harness.get('asset_refs', 'asset-old')).toEqual(previousRef);
  expect(harness.get('asset_refs', 'asset-new')).toBeUndefined();
  expect(harness.get('asset_operations', 'restore-1')).toBeUndefined();
  expect(mocks.completePhysicalDelete).toHaveBeenCalledWith(
    expect.objectContaining({ assetIds: ['asset-new'] }),
    expect.any(Object),
    { verifyObjectTypeBeforeDelete: true }
  );
  expect(mocks.deleteObject).not.toHaveBeenCalledWith('asset-old');
  expect(mocks.deleteJournal).toHaveBeenCalledWith('journal-1');
});

it.each([false, true])(
  'reconciles a crashed project asset restore, retained by an image project: %s',
  async (retained) => {
    const previousProjectAsset = {
      assetId: 'asset-old',
      createdAt: 1,
      id: 'project-asset-1',
      mimeType: 'image/png',
      size: 3,
    };
    const previousMedia = createMediaLibraryEntry({
      id: 'project-asset:project-asset-1',
      filename: 'old.png',
      source: { kind: 'project-asset', projectAssetId: 'project-asset-1' },
    });
    const previousThumbnail = { id: 'project-asset:project-asset-1', blob: new Blob(['old']) };
    const previousRef = {
      assetId: 'asset-old',
      createdAt: 1,
      location: { kind: 'opfs' as const, objectKey: 'objects/asset-old' },
      mimeType: 'image/png',
      sha256: null,
      size: 3,
    };
    const previousOwner = {
      assetId: 'asset-old',
      ownerId: 'project-asset-1',
      ownerKind: 'project-asset',
      role: 'body',
    };
    const operation: AssetOperation = {
      compensations: [
        {
          assetId: 'asset-new',
          journalId: 'journal-project-asset',
          nextMediaId: 'project-asset:project-asset-1',
          nextOwnerId: 'project-asset-1',
          nextProjectAssetId: 'project-asset-1',
          ownerKind: 'project-asset',
          ownerRole: 'body',
          previousRecords: {
            assetOwnerEntry: previousOwner,
            assetRefEntry: previousRef,
            mediaLibraryEntry: previousMedia,
            projectAssetEntry: previousProjectAsset,
            thumbnailEntry: previousThumbnail,
          },
        },
      ],
      createdAt: 1,
      kind: 'backup-restore',
      obsoleteAssetIds: ['asset-old'],
      operationId: 'restore-project-asset',
      status: 'pending',
      updatedAt: 1,
    };
    const harness = createDbHarness([operation]);
    harness.put('project_assets', 'project-asset-1', {
      ...previousProjectAsset,
      assetId: 'asset-new',
    });
    harness.put('media_library', previousMedia.id, { ...previousMedia, filename: 'new.png' });
    harness.put('thumbnails', previousThumbnail.id, {
      id: previousThumbnail.id,
      blob: new Blob(['new']),
    });
    harness.put('asset_refs', 'asset-new', createRef('asset-new'));
    harness.put('asset_owners', ['project-asset', 'project-asset-1', 'body'], {
      ...previousOwner,
      assetId: 'asset-new',
    });
    if (retained)
      harness.put('image_workspaces', 'consumer', {
        aggregateId: 'consumer',
        sourceMediaId: previousMedia.id,
      });
    mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

    await recoverAssetPublications();

    if (retained) {
      expect(harness.get('media_library', previousMedia.id)).toMatchObject({ filename: 'new.png' });
      expect(harness.get('asset_refs', 'asset-new')).toBeDefined();
      expect(harness.get('asset_operations', operation.operationId)).toMatchObject({
        compensations: operation.compensations,
        status: 'aborted',
      });
      expect(mocks.completePhysicalDelete).not.toHaveBeenCalled();
      return;
    }

    expect(harness.get('project_assets', 'project-asset-1')).toEqual(previousProjectAsset);
    expect(harness.get('media_library', previousMedia.id)).toEqual(previousMedia);
    expect(harness.get('thumbnails', previousThumbnail.id)).toEqual(previousThumbnail);
    expect(harness.get('asset_refs', 'asset-old')).toEqual(previousRef);
    expect(harness.get('asset_refs', 'asset-new')).toBeUndefined();
    expect(mocks.completePhysicalDelete).toHaveBeenCalledWith(
      expect.objectContaining({ assetIds: ['asset-new'] }),
      expect.any(Object),
      { verifyObjectTypeBeforeDelete: true }
    );
    expect(mocks.deleteObject).not.toHaveBeenCalledWith('asset-old');
    expect(mocks.deleteJournal).toHaveBeenCalledWith('journal-project-asset');
  }
);

it('restores both previous web snapshot assets after a crashed restore root', async () => {
  const previousWebSnapshot = {
    createdAt: 1,
    id: 'snapshot-1',
    manifest: {},
    packageAssetId: 'package-old',
    screenshotAssetId: 'screenshot-old',
    screenshotMimeType: 'image/png',
    screenshotSize: 4,
    size: 5,
    updatedAt: 1,
  };
  const previousMedia = { id: 'snapshot-1', filename: 'old.zip' };
  const previousThumbnail = { assetId: 'snapshot-1', blob: new Blob(['old']) };
  const previousRefs = [createRef('package-old'), createRef('screenshot-old')];
  const previousOwners = [
    {
      assetId: 'package-old',
      ownerId: 'snapshot-1',
      ownerKind: 'web-snapshot',
      role: 'package',
    },
    {
      assetId: 'screenshot-old',
      ownerId: 'snapshot-1',
      ownerKind: 'web-snapshot',
      role: 'screenshot',
    },
  ];
  const previousRecords = {
    assetOwnerEntries: previousOwners,
    assetRefEntries: previousRefs,
    mediaLibraryEntry: previousMedia,
    thumbnailEntry: previousThumbnail,
    webSnapshotEntry: previousWebSnapshot,
  };
  const operation: AssetOperation = {
    compensations: [
      createWebSnapshotCompensation('package-new', 'package', previousRecords),
      createWebSnapshotCompensation('screenshot-new', 'screenshot', previousRecords),
    ],
    createdAt: 1,
    kind: 'backup-restore',
    obsoleteAssetIds: ['package-old', 'screenshot-old'],
    operationId: 'restore-web-snapshot',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([operation]);
  harness.put('web_snapshots', 'snapshot-1', {
    ...previousWebSnapshot,
    packageAssetId: 'package-new',
    screenshotAssetId: 'screenshot-new',
  });
  harness.put('asset_refs', 'package-new', createRef('package-new'));
  harness.put('asset_refs', 'screenshot-new', createRef('screenshot-new'));
  harness.put('asset_owners', ['web-snapshot', 'snapshot-1', 'package'], {
    ...previousOwners[0],
    assetId: 'package-new',
  });
  harness.put('asset_owners', ['web-snapshot', 'snapshot-1', 'screenshot'], {
    ...previousOwners[1],
    assetId: 'screenshot-new',
  });
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await recoverAssetPublications();

  expect(harness.get('web_snapshots', 'snapshot-1')).toEqual(previousWebSnapshot);
  expect(harness.get('asset_refs', 'package-old')).toEqual(previousRefs[0]);
  expect(harness.get('asset_refs', 'screenshot-old')).toEqual(previousRefs[1]);
  expect(harness.get('asset_refs', 'package-new')).toBeUndefined();
  expect(harness.get('asset_refs', 'screenshot-new')).toBeUndefined();
  expect(mocks.completePhysicalDelete).toHaveBeenCalledWith(
    expect.objectContaining({
      assetIds: expect.arrayContaining(['package-new', 'screenshot-new']),
    }),
    expect.any(Object),
    { verifyObjectTypeBeforeDelete: true }
  );
});

it('finishes journals and obsolete objects for a committed restore', async () => {
  const operation: AssetOperation = {
    compensations: [],
    createdAt: 1,
    kind: 'backup-restore',
    obsoleteAssetIds: ['asset-old'],
    operationId: 'restore-committed',
    status: 'committed',
    updatedAt: 2,
  };
  const harness = createDbHarness([operation]);
  mocks.journals.mockResolvedValue([
    {
      assetRefs: [],
      createdAt: 1,
      domain: 'recording-assets',
      journalId: 'journal-committed',
      operationId: 'restore-committed',
      payload: {},
    },
  ]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await recoverAssetPublications();

  expect(mocks.deleteJournal).toHaveBeenCalledWith('journal-committed');
  expect(mocks.completePhysicalDelete).toHaveBeenCalledWith(
    expect.objectContaining({ assetIds: expect.arrayContaining(['asset-old']) }),
    expect.any(Object),
    { verifyObjectTypeBeforeDelete: true }
  );
  expect(harness.get('asset_operations', 'restore-committed')).toBeUndefined();
});

it('keeps a crashed archive session resumable while removing only its uncommitted root', async () => {
  const session: ArchiveRestoreSession = {
    archiveFingerprint: 'a'.repeat(64),
    childIdMap: {},
    committedRoots: [],
    conflictedRoots: [],
    createdAt: 1,
    currentRoot: 'media:library-item:one',
    kind: 'archive-restore-session',
    operationId: 'archive-restore',
    rootIdMap: {},
    skippedRoots: [],
    status: 'pending',
    strategy: 'duplicate',
    updatedAt: 2,
  };
  const harness = createDbHarness([session]);
  mocks.journals.mockResolvedValue([
    {
      assetRefs: [createRef('uncommitted-object')],
      createdAt: 1,
      domain: 'archive-restore-root',
      journalId: 'archive-journal',
      operationId: session.operationId,
      payload: { rootKey: session.currentRoot },
    },
  ]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await recoverAssetPublications();

  expect(mocks.completePhysicalDelete).toHaveBeenCalledWith(
    expect.objectContaining({ assetIds: expect.arrayContaining(['uncommitted-object']) }),
    expect.any(Object),
    { verifyObjectTypeBeforeDelete: true }
  );
  expect(mocks.retireCursorStages).toHaveBeenCalledExactlyOnceWith('archive-journal');
  expect(mocks.retireCursorStages.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.deleteJournal.mock.invocationCallOrder[0]!
  );
  expect(mocks.deleteJournal).toHaveBeenCalledWith('archive-journal');
  expect(harness.get('asset_operations', session.operationId)).toMatchObject({
    currentRoot: null,
    status: 'pending',
  });
});

it('never deletes a referenced object while cleaning a committed multi-object archive journal', async () => {
  const rootKey = 'media:library-item:one';
  const session: ArchiveRestoreSession = {
    archiveFingerprint: 'b'.repeat(64),
    childIdMap: {},
    committedRoots: [rootKey],
    conflictedRoots: [],
    createdAt: 1,
    currentRoot: null,
    kind: 'archive-restore-session',
    operationId: 'archive-committed-root',
    rootIdMap: { [rootKey]: 'one' },
    skippedRoots: [],
    status: 'pending',
    strategy: 'replace',
    updatedAt: 2,
  };
  const harness = createDbHarness([session]);
  harness.put('asset_refs', 'retained-object', createRef('retained-object'));
  mocks.journals.mockResolvedValue([
    {
      assetRefs: [createRef('temporary-object'), createRef('retained-object')],
      createdAt: 1,
      domain: 'archive-restore-root',
      journalId: 'committed-journal',
      operationId: session.operationId,
      payload: { rootKey },
    },
  ]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await recoverAssetPublications();

  expect(mocks.completePhysicalDelete).toHaveBeenCalledWith(
    expect.objectContaining({ assetIds: expect.arrayContaining(['temporary-object']) }),
    expect.any(Object),
    { verifyObjectTypeBeforeDelete: true }
  );
  expect(mocks.deleteObject).not.toHaveBeenCalledWith('retained-object');
  expect(mocks.deleteJournal).toHaveBeenCalledWith('committed-journal');
});

it.each(['additional-owner', 'changed-source', 'scenario-consumer'] as const)(
  'preserves a legacy compensation receipt after its source was adopted: %s',
  async (adoption) => {
    const compensation = {
      assetId: 'adopted',
      journalId: 'receipt',
      nextMediaId: 'recording:source',
      nextOwnerId: 'source',
      previousRecords: {},
    };
    const operation: AssetOperation = {
      compensations: [compensation],
      createdAt: 1,
      updatedAt: 1,
      kind: 'backup-restore',
      status: 'aborted',
      operationId: 'legacy',
      obsoleteAssetIds: [],
    };
    const harness = createDbHarness([operation]);
    const source = {
      id: 'source',
      assetId: adoption === 'changed-source' ? 'later-version' : 'adopted',
      filename: 'recording.webm',
      createdAt: 1,
      mimeType: 'video/webm',
      size: 3,
    };
    harness.put('recordings', 'source', source);
    harness.put('asset_refs', 'adopted', createRef('adopted'));
    harness.put('asset_owners', ['recording', 'source', 'body'], {
      assetId: 'adopted',
      ownerKind: 'recording',
      ownerId: 'source',
      role: 'body',
    });
    if (adoption === 'additional-owner')
      harness.put('asset_owners', ['image-workspace', 'other', 'source'], {
        assetId: 'adopted',
        ownerKind: 'image-workspace',
        ownerId: 'other',
        role: 'source',
      });
    if (adoption === 'scenario-consumer')
      harness.put('scenario_assets', 'child', {
        id: 'child',
        galleryAssetId: 'recording:source',
        borrowedMediaId: 'recording:source',
      });
    mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
    await recoverAssetPublications();
    expect(harness.get('recordings', 'source')).toEqual(source);
    expect(harness.get('asset_operations', 'legacy')).toEqual(operation);
    expect(harness.get('asset_refs', 'adopted')).toBeDefined();
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  }
);

it('retains a committed legacy delete receipt while obsolete bytes still have an owner', async () => {
  const operation: AssetOperation = {
    compensations: [],
    createdAt: 1,
    updatedAt: 1,
    kind: 'backup-restore',
    status: 'committed',
    operationId: 'committed-shared',
    obsoleteAssetIds: ['shared'],
  };
  const harness = createDbHarness([operation]);
  harness.put('asset_owners', ['image-workspace', 'other', 'source'], {
    assetId: 'shared',
    ownerKind: 'image-workspace',
    ownerId: 'other',
    role: 'source',
  });
  harness.put('asset_refs', 'shared', createRef('shared'));
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  await recoverAssetPublications();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(harness.get('asset_operations', operation.operationId)).toBeUndefined();
  expect(mocks.completePhysicalDelete).toHaveBeenCalledWith(
    expect.objectContaining({ assetIds: ['shared'] }),
    expect.any(Object),
    { verifyObjectTypeBeforeDelete: true }
  );
});

it('preserves every object in an ambiguous multi-object legacy journal', async () => {
  const harness = createDbHarness([]);
  harness.put('asset_owners', ['recording', 'adopted', 'body'], {
    assetId: 'second',
    ownerId: 'adopted',
    ownerKind: 'recording',
    role: 'body',
  });
  mocks.journals.mockResolvedValue([
    {
      assetRefs: [createRef('first'), createRef('second')],
      createdAt: 1,
      domain: 'legacy',
      journalId: 'ambiguous',
      operationId: 'missing-operation',
      payload: {},
    },
  ]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  await recoverAssetPublications();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(mocks.deleteJournal).not.toHaveBeenCalledWith('ambiguous');
});

it('preserves a legacy compensation receipt with an invalid previous byte owner', async () => {
  const receipt = {
    assetId: 'new',
    journalId: 'legacy-ready',
    nextMediaId: 'recording:r',
    nextOwnerId: 'r',
    previousRecords: {
      assetOwnerEntries: [
        { ownerId: 'other', ownerKind: 'recording', role: 'body', assetId: 'foreign' },
      ],
    },
  };
  const operation: AssetOperation = {
    kind: 'backup-restore',
    status: 'aborted',
    createdAt: 1,
    updatedAt: 1,
    operationId: 'invalid-receipt',
    obsoleteAssetIds: [],
    compensations: [receipt],
  };
  const harness = createDbHarness([operation]);
  harness.put('recordings', 'r', {
    id: 'r',
    assetId: 'new',
    createdAt: 1,
    filename: 'r.webm',
    mimeType: 'video/webm',
    size: 3,
  });
  harness.put('asset_refs', 'new', createRef('new'));
  harness.put('asset_owners', ['recording', 'r', 'body'], {
    ownerKind: 'recording',
    ownerId: 'r',
    role: 'body',
    assetId: 'new',
  });
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  await recoverAssetPublications();
  expect(harness.get('recordings', 'r')).toMatchObject({ assetId: 'new' });
  expect(harness.get('asset_operations', operation.operationId)).toMatchObject({
    compensations: [receipt],
  });
  expect(harness.get('asset_owners', ['recording', 'other', 'body'])).toBeUndefined();
});

it('replays pending publications without discovering or collecting orphan objects', async () => {
  const { recoverPendingAssetPublications } = await import('./index');
  const harness = createDbHarness([]);
  mocks.runMutation.mockImplementation(async (effect) => effect(harness.db));
  await recoverPendingAssetPublications();
  expect(mocks.recoverStandalone).toHaveBeenCalled();
  expect(mocks.objects).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('validates the retention graph once for multiple pending physical-delete records', async () => {
  const operations: PhysicalDeleteAssetOperation[] = Array.from({ length: 7 }, (_, index) => ({
    assetIds: [`orphan-${index}`],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: `delete-${index}`,
    status: 'pending',
    updatedAt: 1,
  }));
  const harness = createDbHarness(operations);
  mocks.objects.mockResolvedValue(operations.flatMap((operation) => operation.assetIds));
  const reads = vi.spyOn(harness.db, 'getAll');
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  const actual =
    await vi.importActual<typeof import('../assets/operations')>('../assets/operations');
  mocks.completePhysicalDelete.mockImplementation(actual.completePhysicalDeleteOperation);

  await recoverPendingAssetPublications();

  expect(reads.mock.calls.filter(([store]) => store === 'image_workspaces')).toHaveLength(1);
  expect(mocks.deleteObject).toHaveBeenCalledTimes(7);
  for (const operation of operations)
    expect(harness.get('asset_operations', operation.operationId)).toBeUndefined();
});

it('settles absent physical targets without validating unrelated malformed documents', async () => {
  const operation: PhysicalDeleteAssetOperation = {
    assetIds: ['already-gone'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'stale-delete',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([operation]);
  harness.put('image_workspaces', 'unrelated-invalid', { invalid: true });
  const reads = vi.spyOn(harness.db, 'getAll');
  mocks.selectedObjects.mockResolvedValueOnce({ present: [], unavailable: [], refusals: {} });
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await recoverPendingAssetPublications();

  expect(harness.get('asset_operations', operation.operationId)).toBeUndefined();
  expect(reads.mock.calls.filter(([store]) => store === 'image_workspaces')).toHaveLength(0);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('preserves intent when object enumeration fails instead of assuming absence', async () => {
  const { postMessage, clock } = captureOffscreenMaintenance();
  const operation: PhysicalDeleteAssetOperation = {
    assetIds: ['unknown'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'uncertain-delete',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([operation]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  mocks.selectedObjects.mockRejectedValueOnce(new Error('OPFS unavailable'));
  try {
    await expect(recoverPendingAssetPublications()).rejects.toThrow('OPFS unavailable');
  } finally {
    clock.mockRestore();
  }
  expect(harness.get('asset_operations', operation.operationId)).toEqual(operation);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'maintenance',
      input: expect.objectContaining({
        operation: 'physical-delete',
        code: 'failed',
        counts: { intents: 1, candidates: 1, deleted: 0, retained: 0, absent: 0, failed: 0 },
      }),
    })
  );
});

it('backs off only physical replay after global refusal and lets explicit recovery clear it', async () => {
  const operation: PhysicalDeleteAssetOperation = {
    assetIds: ['orphan'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'refused-delete',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([operation]);
  harness.put('image_workspaces', 'unrelated-invalid', { invalid: true });
  let present = true;
  mocks.selectedObjects.mockImplementation(async () => ({
    present: present ? operation.assetIds : [],
    unavailable: [],
    refusals: {},
  }));
  mocks.deleteObject.mockImplementation(async () => {
    present = false;
  });
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  let time = 100;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => time);
  try {
    await recoverPendingAssetPublications();
    let permittedPasses = 1;
    for (const delay of [30_000, 60_000, 120_000, 240_000, 300_000, 300_000]) {
      time += delay - 1;
      await recoverPendingAssetPublications();
      expect(mocks.selectedObjects).toHaveBeenCalledTimes(permittedPasses);
      time++;
      await recoverPendingAssetPublications();
      expect(mocks.selectedObjects).toHaveBeenCalledTimes(++permittedPasses);
    }
    expect(mocks.recoverStandalone).toHaveBeenCalledTimes(13);
    expect(mocks.recoverNative).toHaveBeenCalledTimes(13);
    expect(mocks.readyClaims).not.toHaveBeenCalled();
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    expect(harness.get('asset_operations', operation.operationId)).toEqual(operation);

    await harness.db.delete('image_workspaces', 'unrelated-invalid');
    await recoverPendingAssetPublications();
    expect(mocks.selectedObjects).toHaveBeenCalledTimes(permittedPasses);
    mocks.selectedObjects.mockRejectedValueOnce(new Error('OPFS unavailable'));
    await expect(recoverAssetPublications()).rejects.toThrow('OPFS unavailable');
    await recoverPendingAssetPublications();
    expect(mocks.selectedObjects).toHaveBeenCalledTimes(permittedPasses + 1);
    await recoverAssetPublications();
    expect(mocks.readyClaims).toHaveBeenCalledOnce();
    expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('orphan');
    expect(harness.get('asset_operations', operation.operationId)).toBeUndefined();

    await harness.db.put('asset_operations', { ...operation });
    present = true;
    const attempts = mocks.selectedObjects.mock.calls.length;
    await recoverPendingAssetPublications();
    expect(mocks.selectedObjects).toHaveBeenCalledTimes(attempts + 1);
    expect(harness.get('asset_operations', operation.operationId)).toBeUndefined();
  } finally {
    now.mockRestore();
  }
});

it('retries local retention refusal without waiting for the global retry deadline', async () => {
  const operation: PhysicalDeleteAssetOperation = {
    assetIds: ['orphan'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'local-refused-delete',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([operation]);
  harness.put('recording_events', 'invalid-head', { snapshotAssetId: 'orphan' });
  mocks.objects.mockResolvedValue(operation.assetIds);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await recoverPendingAssetPublications();
  expect(harness.get('asset_operations', operation.operationId)).toEqual(operation);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  await harness.db.delete('recording_events', 'invalid-head');
  await recoverPendingAssetPublications();
  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('orphan');
  expect(harness.get('asset_operations', operation.operationId)).toBeUndefined();
});

it.each([
  { privateSources: [{ projectAssetId: 'private', expectedAssetId: 'bytes' }] },
  {
    vectorDefinitions: [
      { definitionId: 'a'.repeat(64), incarnation: 'old', expectedAssetId: 'bytes' },
    ],
  },
])(
  'retains logical-only intent when objects are absent and authority is ambiguous: %j',
  async (logical) => {
    const operation: PhysicalDeleteAssetOperation = {
      assetIds: [],
      createdAt: 1,
      kind: 'physical-delete',
      operationId: 'logical-pending',
      status: 'pending',
      updatedAt: 1,
      ...logical,
    };
    const harness = createDbHarness([operation]);
    harness.put('image_workspaces', 'unrelated-invalid', { invalid: true });
    mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
    await recoverAssetPublications();
    expect(harness.get('asset_operations', operation.operationId)).toEqual(operation);
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  }
);

it('reports logical holds through Gallery replay and leaves their stored intents untouched', async () => {
  const operation: PhysicalDeleteAssetOperation = {
    assetIds: [],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'private-held',
    privateSources: [{ projectAssetId: 'private', expectedAssetId: 'private-bytes' }],
    status: 'pending',
    updatedAt: 1,
  };
  const definitionId = 'a'.repeat(64);
  const vector: PhysicalDeleteAssetOperation = {
    assetIds: [],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'vector-held',
    vectorDefinitions: [{ definitionId, incarnation: 'current', expectedAssetId: 'vector-bytes' }],
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([operation, vector]);
  const ref = createRef('private-bytes');
  harness.put('project_assets', 'private', {
    id: 'private',
    assetId: ref.assetId,
    mimeType: ref.mimeType,
    size: ref.size,
    createdAt: 1,
  });
  harness.put(
    'media_library',
    'project-asset:private',
    createMediaLibraryEntry({
      id: 'project-asset:private',
      source: { kind: 'project-asset', projectAssetId: 'private' },
    })
  );
  const backing = {
    key: `definition:${definitionId}`,
    kind: 'definition',
    definitionId,
    assetId: 'vector-bytes',
    incarnation: 'current',
    retained: true,
  };
  harness.put('editor_vector_library', backing.key, backing);
  for (const [ownerKind, ownerId, assetId] of [
    ['project-asset', 'private', 'private-bytes'],
    ['editor-vector-definition', definitionId, 'vector-bytes'],
  ] as const) {
    harness.put('asset_refs', assetId, createRef(assetId));
    harness.put('asset_owners', [ownerKind, ownerId, 'body'], {
      ownerKind,
      ownerId,
      role: 'body',
      assetId,
    });
  }
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  const { postMessage, clock } = captureOffscreenMaintenance();
  try {
    await recoverPendingAssetPublications(new AbortController().signal);
    await recoverPendingAssetPublications(new AbortController().signal);

    const summaries = postMessage.mock.calls
      .map(([message]) => message.input)
      .filter((input) => input?.code === 'replayed');
    expect(summaries.map((summary) => summary.counts)).toEqual([
      { intents: 2, candidates: 2, retained: 2, deleted: 0, absent: 0, failed: 0 },
      { intents: 2, candidates: 2, retained: 2, deleted: 0, absent: 0, failed: 0 },
    ]);
    expect(harness.get('asset_operations', operation.operationId)).toEqual(operation);
    expect(harness.get('asset_operations', vector.operationId)).toEqual(vector);
    expect(mocks.deleteObject).not.toHaveBeenCalled();

    harness.put('editor_vector_library', backing.key, { ...backing, retained: false });
    mocks.selectedObjects.mockResolvedValueOnce({
      present: ['vector-bytes'],
      unavailable: ['private-bytes'],
    });
    await recoverPendingAssetPublications(new AbortController().signal);

    const lastSummary = postMessage.mock.calls
      .map(([message]) => message.input)
      .filter((input) => input?.code === 'replayed')
      .at(-1);
    expect(lastSummary?.counts).toEqual({
      intents: 2,
      candidates: 2,
      retained: 0,
      deleted: 1,
      absent: 0,
      failed: 1,
    });
    expect(harness.get('asset_operations', operation.operationId)).toEqual(operation);
    expect(harness.get('asset_operations', vector.operationId)).toBeUndefined();
    expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('vector-bytes');
  } finally {
    clock.mockRestore();
  }
});

it('selects the registered replica adapter and continues after a deferred replica', async () => {
  const { recoverStandaloneAssetPublications } = await import('../assets/recovery');
  const { recordingAssetPublicationAdapter } = await import('../recordings/asset-publication');
  const harness = createDbHarness([]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  mocks.recoverStandalone.mockImplementation(recoverStandaloneAssetPublications);
  const failedReplica = {
    assetRefs: [],
    createdAt: 1,
    domain: 'sync-replica',
    journalId: 'retained-replica',
    payload: { kind: 'media', input: null },
  };
  const recording = {
    assetRefs: [],
    createdAt: 1,
    domain: 'recording-assets',
    journalId: 'recording',
    payload: {},
  };
  mocks.journals.mockResolvedValue([failedReplica, recording]);
  await expect(recoverPendingAssetPublications()).resolves.toBe(1);
  expect(recordingAssetPublicationAdapter.publish).toHaveBeenCalledWith(
    recording,
    expect.anything(),
    expect.anything()
  );
  expect(mocks.deleteJournal.mock.calls).toEqual([['recording']]);
});

it('retries a Montage ready journal through startup recovery after publication failure', async () => {
  const { recoverStandaloneAssetPublications } = await import('../assets/recovery');
  const { videoProjectWorkspacePublicationAdapter } = await import('../projects/workspace-commit');
  const harness = createDbHarness([]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  mocks.recoverStandalone.mockImplementation(recoverStandaloneAssetPublications);
  const journal = {
    assetRefs: [],
    createdAt: 1,
    domain: videoProjectWorkspacePublicationAdapter.domain,
    journalId: 'montage-ready',
    payload: {},
  };
  mocks.journals.mockResolvedValue([journal]);
  const publish = vi.spyOn(videoProjectWorkspacePublicationAdapter, 'publish');
  publish.mockRejectedValueOnce(new Error('Native publication failed')).mockResolvedValueOnce();
  try {
    await expect(recoverPendingAssetPublications()).rejects.toThrow('Native publication failed');
    expect(mocks.deleteJournal).not.toHaveBeenCalled();
    await expect(recoverPendingAssetPublications()).resolves.toBe(1);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenLastCalledWith(journal, expect.anything(), expect.anything());
    expect(mocks.deleteJournal.mock.calls).toEqual([['montage-ready']]);
  } finally {
    publish.mockRestore();
  }
});

it('queries only each discovered object for writing-cleanup admission', async () => {
  const harness = createDbHarness([]);
  mocks.runMutation.mockImplementation(async (effect) => effect(harness.db));
  mocks.physicalAuthority.mockResolvedValue((id: string) =>
    id === 'retained' ? 'adopted' : 'unowned'
  );
  mocks.collectWriting.mockImplementationOnce(
    async (_options, isRetained: (id: string) => Promise<boolean>, lifecyclePermit: unknown) => {
      expect(lifecyclePermit).toBeDefined();
      expect(mocks.physicalAuthority).not.toHaveBeenCalled();
      expect(await isRetained('retained')).toBe(true);
      expect(await isRetained('abandoned')).toBe(false);
      return 0;
    }
  );
  await recoverPendingAssetPublications();
  expect(mocks.physicalAuthority).toHaveBeenCalledTimes(2);
});

it.each(['cursor', 'events'] as const)(
  'preserves an interrupted archive journal if private %s cleanup cannot commit',
  async (format) => {
    const session: ArchiveRestoreSession = {
      archiveFingerprint: 'a'.repeat(64),
      childIdMap: {},
      committedRoots: [],
      conflictedRoots: [],
      createdAt: 1,
      currentRoot: 'media:library-item:one',
      kind: 'archive-restore-session',
      operationId: 'archive-restore',
      rootIdMap: {},
      skippedRoots: [],
      status: 'pending',
      strategy: 'duplicate',
      updatedAt: 2,
    };
    const harness = createDbHarness([session]);
    mocks.journals.mockResolvedValue([
      {
        assetRefs: [createRef('uncommitted-object')],
        createdAt: 1,
        domain: 'archive-restore-root',
        journalId: 'archive-journal',
        operationId: session.operationId,
        payload: { rootKey: session.currentRoot },
      },
    ]);
    mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
    const cleanup = format === 'cursor' ? mocks.retireCursorStages : mocks.retireEventStages;
    cleanup.mockRejectedValueOnce(new Error('Private history cleanup refused'));
    await expect(recoverAssetPublications()).rejects.toThrow('Private history cleanup refused');
    expect(mocks.deleteJournal).not.toHaveBeenCalled();
    expect(mocks.completePhysicalDelete).not.toHaveBeenCalled();
    expect(harness.get('asset_operations', session.operationId)).toMatchObject({
      currentRoot: session.currentRoot,
      status: 'pending',
    });
  }
);

it('recovers accepted Native parents after standalone journals on the interactive recovery path', async () => {
  const harness = createDbHarness([]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  mocks.recoverStandalone.mockResolvedValue(2);
  mocks.recoverNative.mockResolvedValue(1);
  await expect(recoverPendingAssetPublications()).resolves.toBe(3);
  expect(mocks.recoverNative).toHaveBeenCalledOnce();
  expect(mocks.recoverStandalone.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.recoverNative.mock.invocationCallOrder[0]!
  );
});
it.each(['invalid', 'mismatch'] as const)(
  'preserves writing evidence for %s native authority',
  async (state) => {
    mocks.physicalAuthority.mockResolvedValue(() => state);
    mocks.collectWriting.mockImplementationOnce(
      async (_options, isRetained: (id: string) => Promise<boolean | null>) => {
        expect(await isRetained('uncertain')).toBeNull();
        return 0;
      }
    );
    await recoverPendingAssetPublications();
  }
);

it('bounds one Gallery hold even when a stored intent has more than one portion of objects', async () => {
  const original: PhysicalDeleteAssetOperation = {
    assetIds: Array.from({ length: 69 }, (_, index) => `part-${index}`),
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'legacy-large-operation',
    status: 'pending',
    updatedAt: 1,
  };
  const backup: AssetOperation = {
    compensations: [],
    createdAt: 1,
    kind: 'backup-restore',
    obsoleteAssetIds: ['backup-obsolete'],
    operationId: 'backup-after-gallery-cancel',
    status: 'committed',
    updatedAt: 1,
  };
  let lifecycleHeld = false;
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        name: string,
        _options: unknown,
        action: (lock: object) => Promise<unknown>
      ) => {
        if (!name.endsWith(':durable-assets')) return action({});
        lifecycleHeld = true;
        try {
          return await action({});
        } finally {
          lifecycleHeld = false;
        }
      },
    },
  });
  const fullIds = original.assetIds;
  const protectedRow = {
    ...original,
    assetIds: new Proxy(fullIds, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/u.test(key)) expect(lifecycleHeld).toBe(false);
        return Reflect.get(target, key, receiver);
      },
    }),
  };
  const harness = createDbHarness([protectedRow, backup], (value) => {
    if (value['operationId'] === original.operationId) expect(lifecycleHeld).toBe(false);
    return false;
  });
  mocks.objects.mockResolvedValue(original.assetIds);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  const controller = new AbortController();
  mocks.deleteObject.mockImplementation(async () => controller.abort());

  await recoverPendingAssetPublications(controller.signal);

  expect(mocks.objects).not.toHaveBeenCalled();
  expect(mocks.selectedObjects).toHaveBeenCalledOnce();
  expect(mocks.deleteObject).toHaveBeenCalledTimes(32);
  expect(harness.get('asset_operations', original.operationId)).toMatchObject({
    assetIds: original.assetIds.slice(64),
  });

  expect(harness.get('asset_operations', backup.operationId)).toEqual(backup);
  expect(mocks.completePhysicalDelete).not.toHaveBeenCalled();
  expect(mocks.recoverStandalone).not.toHaveBeenCalled();
  expect(mocks.recoverNative).not.toHaveBeenCalled();
  const persisted = await harness.db.getAll('asset_operations');
  expect(persisted).toContainEqual(
    expect.objectContaining({ kind: 'physical-delete', assetIds: original.assetIds.slice(32, 64) })
  );

  mocks.deleteObject.mockResolvedValue(undefined);
  await recoverPendingAssetPublications(new AbortController().signal);
  expect(mocks.deleteObject).toHaveBeenCalledTimes(70);
  expect(await harness.db.getAll('asset_operations')).toEqual([]);
  expect(harness.get('asset_operations', backup.operationId)).toBeUndefined();
});

it('reads 23 Gallery deletion intents in two bounded transactions', async () => {
  const intents: PhysicalDeleteAssetOperation[] = Array.from({ length: 23 }, (_, index) => ({
    assetIds: [`bytes-${index}`],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: `intent-${index}`,
    status: 'pending',
    updatedAt: 1,
  }));
  const harness = createDbHarness(intents);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await recoverPendingAssetPublications(new AbortController().signal);

  const transactions = harness.db.transaction.mock.calls.filter(
    ([stores, mode]) => stores === 'asset_operations' && mode === 'readonly'
  );
  // Two bounded physical portions and one status read for publication recovery.
  expect(transactions).toHaveLength(3);
  expect(mocks.selectedObjects.mock.calls.map(([ids]) => ids.length)).toEqual([16, 7]);
  expect(mocks.deleteObject).toHaveBeenCalledTimes(23);
});

it('does not replay a partial Gallery portion after a queued intent read fails', async () => {
  const intents: PhysicalDeleteAssetOperation[] = ['first', 'second'].map((id) => ({
    assetIds: [id],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: id,
    status: 'pending',
    updatedAt: 1,
  }));
  const harness = createDbHarness(intents);
  const get = harness.db.get;
  vi.spyOn(harness.db, 'get')
    .mockImplementationOnce(get)
    .mockRejectedValueOnce(new Error('Intent read failed'));
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await expect(recoverPendingAssetPublications(new AbortController().signal)).rejects.toThrow(
    'Intent read failed'
  );
  expect(mocks.selectedObjects).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(await harness.db.getAll('asset_operations')).toEqual(intents);

  await recoverPendingAssetPublications(new AbortController().signal);
  expect(mocks.deleteObject.mock.calls).toEqual([['first'], ['second']]);
  expect(await harness.db.getAll('asset_operations')).toEqual([]);
});

it('lets a foreground writer adopt an object before the next Gallery deletion portion', async () => {
  const operations: PhysicalDeleteAssetOperation[] = Array.from({ length: 18 }, (_, index) => ({
    assetIds: [`target-${index}`],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: `delete-${index}`,
    status: 'pending',
    updatedAt: 1,
  }));
  const harness = createDbHarness(operations);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  let lifecycleQueue: Promise<unknown> = Promise.resolve();
  vi.stubGlobal('navigator', {
    locks: {
      request: (name: string, _options: unknown, action: (lock: object) => Promise<unknown>) => {
        if (!name.endsWith(':durable-assets')) return action({});
        const work = lifecycleQueue.then(() => action({}));
        lifecycleQueue = work.catch(() => undefined);
        return work;
      },
    },
  });
  const adopted = 'target-16';
  const removed = operations[17]!;
  let foreground: Promise<void> | undefined;
  mocks.selectedObjects.mockImplementation(async (assetIds: string[]) => {
    foreground ??= runWithDurableAssetLifecycleLock(async () => {
      harness.put('asset_refs', adopted, createRef(adopted));
      harness.put('asset_owners', ['image-workspace', 'foreground', 'source'], {
        assetId: adopted,
        ownerKind: 'image-workspace',
        ownerId: 'foreground',
        role: 'source',
      });
      await harness.db.delete('asset_operations', removed.operationId);
    });
    return { present: assetIds, unavailable: [] };
  });
  await recoverPendingAssetPublications(new AbortController().signal);
  await foreground;

  expect(mocks.selectedObjects.mock.calls[0]?.[0]).toHaveLength(16);
  expect(mocks.deleteObject).toHaveBeenCalledTimes(16);
  expect(mocks.selectedObjects.mock.calls[1]?.[0]).toEqual([adopted]);
  expect(mocks.deleteObject).not.toHaveBeenCalledWith(adopted);
  expect(mocks.deleteObject).not.toHaveBeenCalledWith('target-17');
  expect(harness.get('asset_refs', adopted)).toEqual(createRef(adopted));
});

it('retains the original Gallery deletion intent when its durable partition fails', async () => {
  const original: PhysicalDeleteAssetOperation = {
    assetIds: Array.from({ length: 33 }, (_, index) => `partition-${index}`),
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'partition-with-retry',
    status: 'pending',
    updatedAt: 1,
  };
  const refuse = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
  const harness = createDbHarness([original], refuse);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await expect(recoverPendingAssetPublications(new AbortController().signal)).rejects.toThrow(
    'Partition update failed'
  );
  expect(await harness.db.getAll('asset_operations')).toEqual([original]);
  expect(mocks.deleteObject).not.toHaveBeenCalled();

  await recoverPendingAssetPublications(new AbortController().signal);
  expect(mocks.deleteObject).toHaveBeenCalledTimes(original.assetIds.length);
  expect(await harness.db.getAll('asset_operations')).toEqual([]);
});

it('re-reads an oversized Gallery intent after the foreground settles its original key', async () => {
  const operation: PhysicalDeleteAssetOperation = {
    assetIds: Array.from({ length: 33 }, (_, index) => `foreground-object-${index}`),
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'foreground-completes-large',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([operation]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  let foregroundQueued = false;
  const get = harness.db.get;
  vi.spyOn(harness.db, 'get').mockImplementation(async (store, key) => {
    if (store === 'asset_operations' && key === operation.operationId) foregroundQueued = true;
    return get(store, key);
  });
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        name: string,
        _options: unknown,
        action: (lock: object) => Promise<unknown>
      ) => {
        const outcome = await action({});
        if (name.endsWith(':durable-assets') && foregroundQueued) {
          foregroundQueued = false;
          await completePhysicalDeleteOperations([operation]);
        }
        return outcome;
      },
    },
  });

  await recoverPendingAssetPublications(new AbortController().signal);

  expect(mocks.deleteObject).toHaveBeenCalledTimes(33);
  expect(mocks.selectedObjects).not.toHaveBeenCalled();
  expect(await harness.db.getAll('asset_operations')).toEqual([]);
});

it('checks the remaining Gallery budget before parsing the next candidate array', async () => {
  const createOperation = (id: string, size: number): PhysicalDeleteAssetOperation => ({
    assetIds: Array.from({ length: size }, (_, index) => `${id}-${index}`),
    createdAt: 1,
    kind: 'physical-delete',
    operationId: id,
    status: 'pending',
    updatedAt: 1,
  });
  const first = createOperation('first', 31);
  const second = createOperation('second', 32);
  const harness = createDbHarness([first, second]);
  const get = harness.db.get;
  vi.spyOn(harness.db, 'get').mockImplementation(async (store, key) => {
    const row = await get(store, key);
    if (row !== second) return row;
    return {
      ...second,
      assetIds: new Proxy(second.assetIds, {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/u.test(key))
            expect(mocks.deleteObject).toHaveBeenCalledTimes(31);
          return Reflect.get(target, key, receiver);
        },
      }),
    };
  });
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await recoverPendingAssetPublications(new AbortController().signal);

  expect(mocks.selectedObjects.mock.calls.map(([assets]) => assets.length)).toEqual([31, 32]);
  expect(mocks.deleteObject).toHaveBeenCalledTimes(63);
});

it('leaves an oversized malformed intent intact instead of authorizing its valid prefix', async () => {
  const malformed = {
    assetIds: [...Array.from({ length: 32 }, (_, index) => `untrusted-${index}`), null],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'malformed-large-intent',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([]);
  harness.put('asset_operations', malformed.operationId, malformed);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  await recoverPendingAssetPublications(new AbortController().signal);

  expect(mocks.selectedObjects).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(await harness.db.getAll('asset_operations')).toEqual([malformed]);
});

it('replays healthy Gallery objects when one selected object cannot be inspected', async () => {
  const mixed: PhysicalDeleteAssetOperation = {
    assetIds: ['healthy-first', 'unavailable', 'healthy-third'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'mixed-object-probes',
    status: 'pending',
    updatedAt: 1,
  };
  const sibling = { ...mixed, assetIds: ['healthy-sibling'], operationId: 'other-intent' };
  const harness = createDbHarness([mixed, sibling]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  const present = new Set([...mixed.assetIds, ...sibling.assetIds]);
  let denied = true;
  mocks.selectedObjects.mockImplementation(async (assetIds: string[]) => ({
    present: assetIds.filter((id) => present.has(id) && (!denied || id !== 'unavailable')),
    unavailable: denied && assetIds.includes('unavailable') ? ['unavailable'] : [],
  }));
  mocks.deleteObject.mockImplementation(async (id: string) => {
    present.delete(id);
  });

  await recoverPendingAssetPublications(new AbortController().signal);

  expect(mocks.deleteObject.mock.calls.flat()).toEqual([
    'healthy-first',
    'healthy-third',
    'healthy-sibling',
  ]);
  expect([...present]).toEqual(['unavailable']);
  expect(harness.get('asset_operations', mixed.operationId)).toEqual(mixed);
  expect(harness.get('asset_operations', sibling.operationId)).toBeUndefined();
  expect(mocks.recoverStandalone).toHaveBeenCalledOnce();

  denied = false;
  await recoverPendingAssetPublications(new AbortController().signal);
  expect(mocks.deleteObject).toHaveBeenLastCalledWith('unavailable');
  expect(await harness.db.getAll('asset_operations')).toEqual([]);
});

it('retains an unavailable object that is discovered through a private source receipt', async () => {
  const causal: PhysicalDeleteAssetOperation = {
    assetIds: [],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'causal-unavailable',
    privateSources: [{ projectAssetId: 'already-retired', expectedAssetId: 'unavailable' }],
    status: 'pending',
    updatedAt: 1,
  };
  const sibling = {
    ...causal,
    assetIds: ['available'],
    operationId: 'causal-sibling',
    privateSources: [],
  };
  const harness = createDbHarness([causal, sibling]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  mocks.selectedObjects.mockImplementationOnce(async (assetIds: string[]) => ({
    present: assetIds.filter((id) => id !== 'unavailable'),
    unavailable: assetIds.filter((id) => id === 'unavailable'),
  }));

  await recoverPendingAssetPublications(new AbortController().signal);

  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('available');
  expect(harness.get('asset_operations', causal.operationId)).toMatchObject({
    assetIds: ['unavailable'],
    privateSources: [],
  });
  expect(harness.get('asset_operations', sibling.operationId)).toBeUndefined();

  await recoverPendingAssetPublications(new AbortController().signal);
  expect(mocks.deleteObject).toHaveBeenLastCalledWith('unavailable');
  expect(await harness.db.getAll('asset_operations')).toEqual([]);
});

it('stops Gallery deletion portions after the first global refusal and resumes after repair', async () => {
  const operations: PhysicalDeleteAssetOperation[] = Array.from({ length: 17 }, (_, index) => ({
    assetIds: [`refused-${index}`],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: `gallery-refused-${index}`,
    status: 'pending',
    updatedAt: 1,
  }));
  const harness = createDbHarness(operations);
  harness.put('image_workspaces', 'unrelated-invalid', { invalid: true });
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  const now = vi.spyOn(performance, 'now').mockReturnValue(100);
  try {
    await recoverPendingAssetPublications(new AbortController().signal);
    await recoverPendingAssetPublications(new AbortController().signal);
    expect(mocks.selectedObjects).toHaveBeenCalledOnce();
    expect(mocks.selectedObjects.mock.calls[0]?.[0]).toHaveLength(16);
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    expect(await harness.db.getAll('asset_operations')).toEqual(operations);

    await harness.db.delete('image_workspaces', 'unrelated-invalid');
    now.mockReturnValue(30_101);
    mocks.selectedObjects.mockRejectedValueOnce(new Error('OPFS unavailable'));
    await expect(recoverPendingAssetPublications(new AbortController().signal)).rejects.toThrow(
      'OPFS unavailable'
    );
    expect(await harness.db.getAll('asset_operations')).toEqual(operations);
    expect(mocks.deleteObject).not.toHaveBeenCalled();

    await recoverPendingAssetPublications(new AbortController().signal);
    expect(mocks.selectedObjects).toHaveBeenCalledTimes(4);
    expect(mocks.deleteObject).toHaveBeenCalledTimes(17);
    expect(await harness.db.getAll('asset_operations')).toEqual([]);
  } finally {
    now.mockRestore();
  }
});

it('defers physical probes while Web Snapshot quarantine persists and still recovers publications', async () => {
  const operation: PhysicalDeleteAssetOperation = {
    assetIds: ['unowned'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'waiting-delete',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([operation]);
  const readQueue = vi.spyOn(harness.db, 'getAllKeysFromIndex');
  mocks.runMutation.mockImplementation(async (run) => run(harness.db));
  mocks.repairSnapshotReferences.mockResolvedValueOnce(true);

  await recoverPendingAssetPublications(new AbortController().signal);

  expect(readQueue).not.toHaveBeenCalled();
  expect(mocks.selectedObjects).not.toHaveBeenCalled();
  expect(mocks.collectWriting).not.toHaveBeenCalled();
  expect(mocks.recoverStandalone).toHaveBeenCalledOnce();
  expect(harness.get('asset_operations', operation.operationId)).toEqual(operation);

  await recoverPendingAssetPublications(new AbortController().signal);

  expect(readQueue).toHaveBeenCalledOnce();
  expect(mocks.selectedObjects).toHaveBeenCalledWith(['unowned']);
  expect(mocks.deleteObject).toHaveBeenCalledWith('unowned');
  expect(harness.get('asset_operations', operation.operationId)).toBeUndefined();
});

async function throwTargetedRemoveRefusal(assetId: string, error: unknown): Promise<never> {
  const { createHarness } = await import('../assets/opfs-store.test-support');
  const actualOpfs =
    await vi.importActual<typeof import('../assets/opfs-store')>('../assets/opfs-store');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });
  vi.spyOn(objectsDir, 'removeEntry').mockRejectedValueOnce(error);
  await actualOpfs.deleteAssetObject(assetId, opfs.options);
  throw new Error('Expected targeted removeEntry refusal.');
}

it('preserves one physical-delete intent after interrupted abandoned journal cancellation', async () => {
  const assetId = 'abandoned-cancellation-target';
  const journal = {
    assetRefs: [createRef(assetId)],
    createdAt: 1,
    domain: 'recording-assets',
    journalId: 'abandoned-cancellation-journal',
    operationId: 'missing-backup-operation',
    payload: {},
  };
  const harness = createDbHarness([]);
  mocks.runMutation.mockImplementation(async (run) => run(harness.db));
  mocks.journals.mockResolvedValue([journal]);
  mocks.readyClaims.mockResolvedValue({
    valid: true,
    journals: [journal],
    assetIds: new Set([assetId]),
  });
  mocks.deleteJournal.mockRejectedValueOnce(
    new DOMException('Journal unlink refused', 'NotAllowedError')
  );
  mocks.deleteJournal.mockImplementationOnce(async () => {
    mocks.journals.mockResolvedValue([]);
    mocks.readyClaims.mockResolvedValue({ valid: true, journals: [], assetIds: new Set() });
  });
  mocks.deleteObject.mockImplementation((id: string) =>
    throwTargetedRemoveRefusal(id, new DOMException('Target removal refused', 'NotAllowedError'))
  );
  const recover = () => recoverPendingAssetPublications(new AbortController().signal);
  const listIntents = () => harness.db.getAll('asset_operations');

  await expect(recover()).rejects.toThrow('Journal unlink refused');
  const original = await listIntents();
  expect(original).toHaveLength(1);
  expect(original[0]).toMatchObject({ status: 'pending', assetIds: [assetId] });
  expect(mocks.deleteObject).not.toHaveBeenCalled();

  await recover();
  expect(await listIntents()).toEqual(original);
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  await recover();
  expect(await listIntents()).toEqual([
    expect.objectContaining({
      ...(original[0] as object),
      status: 'deferred',
      updatedAt: expect.any(Number),
    }),
  ]);
  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith(assetId);

  mocks.selectedObjects.mockClear();
  await recover();
  expect(mocks.selectedObjects).not.toHaveBeenCalled();
  expect(mocks.deleteObject).toHaveBeenCalledTimes(1);
});

it('isolates terminal physical-delete refusals across passes and completes on explicit retry', async () => {
  const { postMessage, clock } = captureOffscreenMaintenance();
  const operations: PhysicalDeleteAssetOperation[] = Array.from({ length: 18 }, (_, index) => ({
    assetIds: [index === 1 ? 'bad-file' : `ok-${index}`],
    createdAt: 100 + index,
    kind: 'physical-delete',
    operationId: `delete-${index}`,
    status: 'pending',
    updatedAt: 100 + index,
  }));
  const harness = createDbHarness(operations);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  const present = new Set(operations.flatMap((op) => op.assetIds));
  mocks.objects.mockImplementation(async () => [...present]);
  mocks.deleteObject.mockImplementation(async (id: string) => {
    if (id === 'bad-file')
      await throwTargetedRemoveRefusal(id, new DOMException('Access denied', 'NotAllowedError'));
    present.delete(id);
  });

  try {
    await recoverPendingAssetPublications(new AbortController().signal);

    expect(mocks.deleteObject).toHaveBeenCalledTimes(18);
    expect(mocks.recoverStandalone).toHaveBeenCalledOnce();
    expect(harness.get('asset_operations', 'delete-1')).toMatchObject({
      operationId: 'delete-1',
      kind: 'physical-delete',
      status: 'deferred',
      createdAt: 101,
      assetIds: ['bad-file'],
      refusal: { reason: 'access-denied', recordedAt: expect.any(Number) },
    });
    expect(await harness.db.getAll('asset_operations')).toHaveLength(1);
    const firstPassLogs = postMessage.mock.calls.map(([message]) => message);
    expect(firstPassLogs).toContainEqual(
      expect.objectContaining({
        input: expect.objectContaining({
          operation: 'physical-delete',
          code: 'delete-failed',
          counts: { deleted: 0, failed: 1 },
        }),
      })
    );

    mocks.selectedObjects.mockClear();
    mocks.deleteObject.mockClear();
    mocks.recoverStandalone.mockClear();
    postMessage.mockClear();

    // Subsequent automatic Gallery pass, offscreen pass, and ordinary backup-restore recovery
    // all skip the deferred intent completely.
    await recoverPendingAssetPublications(new AbortController().signal);
    await recoverPendingAssetPublications();
    await recoverAssetPublications();

    expect(mocks.selectedObjects).not.toHaveBeenCalled();
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
    expect(mocks.recoverStandalone).toHaveBeenCalledTimes(3);
    expect(harness.get('asset_operations', 'delete-1')).toMatchObject({
      operationId: 'delete-1',
      status: 'deferred',
    });

    // Targeted explicit retry deletes the object and settles the intent once access is restored.
    const { retryDeferredPhysicalDeleteOperation } = await import('../assets/operations');
    mocks.deleteObject.mockImplementation(async (id: string) => {
      present.delete(id);
    });
    await expect(retryDeferredPhysicalDeleteOperation('delete-1')).resolves.toBe('checked');

    expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('bad-file');
    expect(await harness.db.getAll('asset_operations')).toEqual([]);
  } finally {
    clock.mockRestore();
  }
});

it('skips deferred intents in ordinary backup recovery and protects restored bytes on targeted retry', async () => {
  const deferred: PhysicalDeleteAssetOperation = {
    assetIds: ['restored-asset'],
    createdAt: 10,
    kind: 'physical-delete',
    operationId: 'deferred-restored',
    refusal: { reason: 'access-denied', recordedAt: 20 },
    status: 'deferred',
    updatedAt: 20,
  };
  const harness = createDbHarness([deferred]);
  harness.put('asset_refs', 'restored-asset', createRef('restored-asset'));
  harness.put('asset_owners', ['image-workspace', 'restored-project', 'source'], {
    assetId: 'restored-asset',
    ownerKind: 'image-workspace',
    ownerId: 'restored-project',
    role: 'source',
  });
  mocks.objects.mockResolvedValue(['restored-asset']);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  // Ordinary backup recovery leaves deferred intents untouched.
  await recoverAssetPublications();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(harness.get('asset_operations', deferred.operationId)).toEqual(deferred);

  // Targeted explicit retry rechecks fresh authority, preserves restored bytes, and settles the stale intent.
  const { retryDeferredPhysicalDeleteOperation } = await import('../assets/operations');
  await expect(retryDeferredPhysicalDeleteOperation(deferred.operationId)).resolves.toBe('checked');

  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(harness.get('asset_refs', 'restored-asset')).toEqual(createRef('restored-asset'));
  expect(harness.get('asset_operations', deferred.operationId)).toBeUndefined();
});

it('isolates OPFS directory probe TypeMismatchError in pass 1 with zero probes in pass 2', async () => {
  const dirOp: PhysicalDeleteAssetOperation = {
    assetIds: ['mismatched-dir'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'dir-op',
    status: 'pending',
    updatedAt: 1,
  };
  const pass1FileOp: PhysicalDeleteAssetOperation = {
    assetIds: ['healthy-file-1'],
    createdAt: 2,
    kind: 'physical-delete',
    operationId: 'file-op-1',
    status: 'pending',
    updatedAt: 2,
  };
  const harness = createDbHarness([dirOp, pass1FileOp]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  const probeCalls: string[][] = [];
  mocks.selectedObjects.mockImplementation(async (ids: Iterable<string>) => {
    const requested = [...ids];
    probeCalls.push(requested);
    const present = requested.filter((id) => id !== 'mismatched-dir');
    const unavailable = requested.filter((id) => id === 'mismatched-dir');
    return {
      present,
      unavailable,
      refusals: unavailable.length ? { 'mismatched-dir': 'invalid-target' as const } : {},
    };
  });

  await recoverPendingAssetPublications(new AbortController().signal);

  expect(probeCalls).toEqual([['mismatched-dir', 'healthy-file-1']]);
  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('healthy-file-1');
  expect(harness.get('asset_operations', 'file-op-1')).toBeUndefined();
  expect(harness.get('asset_operations', 'dir-op')).toMatchObject({
    operationId: 'dir-op',
    status: 'deferred',
    assetIds: ['mismatched-dir'],
    refusal: { reason: 'invalid-target', recordedAt: expect.any(Number) },
  });

  // Pass 2 (distinct Gallery session): new unrelated file is deleted, mismatched dir is never probed or deleted.
  const pass2FileOp: PhysicalDeleteAssetOperation = {
    assetIds: ['healthy-file-2'],
    createdAt: 3,
    kind: 'physical-delete',
    operationId: 'file-op-2',
    status: 'pending',
    updatedAt: 3,
  };
  await harness.db.put('asset_operations', pass2FileOp as unknown as Record<string, unknown>);
  probeCalls.length = 0;
  mocks.deleteObject.mockClear();

  await recoverPendingAssetPublications(new AbortController().signal);

  expect(probeCalls).toEqual([['healthy-file-2']]);
  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('healthy-file-2');
  expect(harness.get('asset_operations', 'file-op-2')).toBeUndefined();
  expect(harness.get('asset_operations', 'dir-op')).toMatchObject({
    operationId: 'dir-op',
    status: 'deferred',
  });
});

it('attempts removeEntry once in pass 1, zero in orphan pass, and zero in pass 2 after NotAllowedError', async () => {
  const { initDB } = await import('../infrastructure/indexed-db/core');
  const { collectOrphanAssetObjectsDuringIdle } = await import('./audit');
  const refusedOp: PhysicalDeleteAssetOperation = {
    assetIds: ['not-allowed-file'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'not-allowed-op',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([refusedOp]);
  vi.mocked(initDB).mockResolvedValue(harness.db as unknown as Awaited<ReturnType<typeof initDB>>);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  mocks.objects.mockResolvedValue(['not-allowed-file']);
  mocks.deleteObject.mockImplementation((id: string) =>
    throwTargetedRemoveRefusal(id, new DOMException('Permission denied', 'NotAllowedError'))
  );

  // Tab 1: automatic replay attempts removeEntry once, isolates to deferred; idle orphan pass skips it.
  await recoverPendingAssetPublications(new AbortController().signal);
  await collectOrphanAssetObjectsDuringIdle(new AbortController().signal);

  expect(mocks.deleteObject).toHaveBeenCalledTimes(1);
  expect(mocks.deleteObject).toHaveBeenCalledWith('not-allowed-file');
  expect(harness.get('asset_operations', 'not-allowed-op')).toMatchObject({
    operationId: 'not-allowed-op',
    status: 'deferred',
    assetIds: ['not-allowed-file'],
    refusal: { reason: 'access-denied', recordedAt: expect.any(Number) },
  });

  // Tab 2: neither automatic replay nor idle orphan pass attempts removeEntry again.
  mocks.selectedObjects.mockClear();
  mocks.deleteObject.mockClear();
  await recoverPendingAssetPublications(new AbortController().signal);
  await collectOrphanAssetObjectsDuringIdle(new AbortController().signal);

  expect(mocks.selectedObjects).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('keeps unclassified probe errors pending and fail-closed across automatic passes', async () => {
  const transientOp: PhysicalDeleteAssetOperation = {
    assetIds: ['transient-probe-file'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'transient-probe-op',
    status: 'pending',
    updatedAt: 1,
  };
  const harness = createDbHarness([transientOp]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  mocks.selectedObjects.mockResolvedValueOnce({
    present: [],
    unavailable: ['transient-probe-file'],
    refusals: {},
  });

  await recoverPendingAssetPublications(new AbortController().signal);

  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(harness.get('asset_operations', transientOp.operationId)).toEqual(transientOp);
});

it('keeps transient, busy, global-refusal, and cancelled physical deletes pending for automatic retry', async () => {
  const createPending = (operationId: string, assetId: string): PhysicalDeleteAssetOperation => ({
    assetIds: [assetId],
    createdAt: 1,
    kind: 'physical-delete',
    operationId,
    status: 'pending',
    updatedAt: 1,
  });

  // 1. Transient IO error stays pending and retries automatically.
  const transient = createPending('transient-op', 'transient-file');
  const transientHarness = createDbHarness([transient]);
  mocks.runMutation.mockImplementation(async (callback) => callback(transientHarness.db));
  mocks.deleteObject.mockRejectedValueOnce(new DOMException('IO busy', 'NotReadableError'));

  await expect(recoverPendingAssetPublications(new AbortController().signal)).rejects.toMatchObject(
    { name: 'NotReadableError' }
  );
  expect(transientHarness.get('asset_operations', transient.operationId)).toEqual(transient);

  mocks.deleteObject.mockResolvedValueOnce(undefined);
  await recoverPendingAssetPublications(new AbortController().signal);
  expect(transientHarness.get('asset_operations', transient.operationId)).toBeUndefined();

  // 2. AbortError / cancelled signal stays pending.
  const cancelled = createPending('cancel-op', 'cancel-file');
  const cancelHarness = createDbHarness([cancelled]);
  mocks.runMutation.mockImplementation(async (callback) => callback(cancelHarness.db));
  const controller = new AbortController();
  mocks.deleteObject.mockImplementationOnce(async () => {
    controller.abort();
    throw new DOMException('Aborted', 'AbortError');
  });

  await expect(recoverPendingAssetPublications(controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(cancelHarness.get('asset_operations', cancelled.operationId)).toEqual(cancelled);

  // 3. Global authority refusal stays pending (never isolated as deferred).
  const globalOp = createPending('global-op', 'global-file');
  const globalHarness = createDbHarness([globalOp]);
  globalHarness.put('image_workspaces', 'corrupt-row', { invalid: true });
  mocks.runMutation.mockImplementation(async (callback) => callback(globalHarness.db));
  const now = vi.spyOn(performance, 'now').mockReturnValue(500_000);
  try {
    await recoverPendingAssetPublications(new AbortController().signal);
    expect(globalHarness.get('asset_operations', globalOp.operationId)).toEqual(globalOp);
    await globalHarness.db.delete('image_workspaces', 'corrupt-row');
    await recoverAssetPublications();
  } finally {
    now.mockRestore();
  }
});

it('keeps automatic physical-delete retry cost independent of deferred intent count', async () => {
  const measurePass = async (deferredCount: number) => {
    const deferred: PhysicalDeleteAssetOperation[] = Array.from(
      { length: deferredCount },
      (_, index) => ({
        assetIds: [`refused-${index}`],
        createdAt: 1,
        kind: 'physical-delete',
        operationId: `deferred-${index}`,
        refusal: { reason: 'modification-refused', recordedAt: 2 },
        status: 'deferred',
        updatedAt: 2,
      })
    );
    const eligible: PhysicalDeleteAssetOperation = {
      assetIds: ['eligible-file'],
      createdAt: 3,
      kind: 'physical-delete',
      operationId: 'eligible-op',
      status: 'pending',
      updatedAt: 3,
    };
    const harness = createDbHarness([...deferred, eligible]);
    const indexQueries = vi.spyOn(harness.db, 'getAllKeysFromIndex');
    const rowGets = vi.spyOn(harness.db, 'get');
    mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
    mocks.selectedObjects.mockClear();
    mocks.deleteObject.mockClear();
    mocks.deleteObject.mockResolvedValue(undefined);

    await recoverPendingAssetPublications(new AbortController().signal);

    expect(harness.get('asset_operations', eligible.operationId)).toBeUndefined();
    expect(harness.readOperationStatus.mock.calls).toEqual([
      ['aborted'],
      ['committed'],
      ['completed'],
      ['pending'],
    ]);
    expect(await harness.db.getAll('asset_operations')).toHaveLength(deferredCount);
    return {
      indexQueries: indexQueries.mock.calls.length,
      operationRowGets: rowGets.mock.calls.filter(([store]) => store === 'asset_operations').length,
      opfsProbes: mocks.selectedObjects.mock.calls.length,
      probedIds: mocks.selectedObjects.mock.calls.flatMap(([ids]) => [...ids]),
      deletes: mocks.deleteObject.mock.calls.length,
    };
  };

  const withOneDeferred = await measurePass(1);
  const withSixtyFourDeferred = await measurePass(64);

  expect(withOneDeferred).toEqual({
    indexQueries: 1,
    operationRowGets: 1,
    opfsProbes: 1,
    probedIds: ['eligible-file'],
    deletes: 1,
  });
  expect(withSixtyFourDeferred).toEqual(withOneDeferred);
});

it('isolates OPFS directory in offscreen recovery before Gallery and leaves it deferred in backup', async () => {
  const { createHarness } = await import('../assets/opfs-store.test-support');
  const actualOpfs =
    await vi.importActual<typeof import('../assets/opfs-store')>('../assets/opfs-store');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });
  const nestedDir = await objectsDir.getDirectoryHandle('dir-target', { create: true });
  const sentinel = await nestedDir.getFileHandle('sentinel.txt', { create: true });
  const sentinelStream = await sentinel.createWritable();
  await sentinelStream.write('keep-me');
  await sentinelStream.close();
  const healthyFile = await objectsDir.getFileHandle('healthy-file', { create: true });
  const healthyStream = await healthyFile.createWritable();
  await healthyStream.write('delete-me');
  await healthyStream.close();

  const originalGetFileHandle = objectsDir.getFileHandle.bind(objectsDir);
  vi.spyOn(objectsDir, 'getFileHandle').mockImplementation(async (name, options) => {
    const existing = (
      objectsDir as unknown as { entriesByName: Map<string, { kind: string }> }
    ).entriesByName.get(name);
    if (existing?.kind === 'directory')
      throw new DOMException('Type mismatch', 'TypeMismatchError');
    return originalGetFileHandle(name, options);
  });
  const removeEntrySpy = vi.spyOn(objectsDir, 'removeEntry');
  mocks.selectedObjects.mockImplementation((ids: Iterable<string>) =>
    actualOpfs.probeAssetObjectIds(ids, opfs.options)
  );
  mocks.objects.mockImplementation(() => actualOpfs.listAssetObjectIds(opfs.options));
  mocks.deleteObject.mockImplementation((id: string) =>
    actualOpfs.deleteAssetObject(id, opfs.options)
  );

  const dirOp: PhysicalDeleteAssetOperation = {
    assetIds: ['dir-target'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'offscreen-dir-op',
    status: 'pending',
    updatedAt: 1,
  };
  const absentOp: PhysicalDeleteAssetOperation = {
    assetIds: ['absent-target'],
    createdAt: 2,
    kind: 'physical-delete',
    operationId: 'offscreen-absent-op',
    status: 'pending',
    updatedAt: 2,
  };
  const healthyOp: PhysicalDeleteAssetOperation = {
    assetIds: ['healthy-file'],
    createdAt: 3,
    kind: 'physical-delete',
    operationId: 'offscreen-healthy-op',
    status: 'pending',
    updatedAt: 3,
  };
  const harness = createDbHarness([dirOp, absentOp, healthyOp]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  // Pass 1: offscreen automatic recovery runs BEFORE Gallery.
  await recoverPendingAssetPublications();

  expect(harness.get('asset_operations', dirOp.operationId)).toMatchObject({
    operationId: dirOp.operationId,
    status: 'deferred',
    assetIds: ['dir-target'],
    refusal: { reason: 'invalid-target', recordedAt: expect.any(Number) },
  });
  expect(harness.get('asset_operations', absentOp.operationId)).toBeUndefined();
  expect(harness.get('asset_operations', healthyOp.operationId)).toBeUndefined();
  expect(removeEntrySpy).not.toHaveBeenCalledWith('dir-target', expect.anything());
  expect(await (await (await nestedDir.getFileHandle('sentinel.txt')).getFile()).text()).toBe(
    'keep-me'
  );
  await expect(objectsDir.getFileHandle('healthy-file')).rejects.toMatchObject({
    name: 'NotFoundError',
  });

  // Pass 2: Gallery automatic recovery performs zero probes and zero deletes for the deferred intent.
  mocks.selectedObjects.mockClear();
  mocks.deleteObject.mockClear();
  await recoverPendingAssetPublications(new AbortController().signal);
  expect(mocks.selectedObjects).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(harness.get('asset_operations', dirOp.operationId)).toMatchObject({ status: 'deferred' });

  // Pass 3: ordinary backup-restore recovery leaves already deferred intents untouched.
  mocks.selectedObjects.mockClear();
  mocks.deleteObject.mockClear();
  await recoverAssetPublications();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
  expect(harness.get('asset_operations', dirOp.operationId)).toMatchObject({ status: 'deferred' });
  expect(await (await (await nestedDir.getFileHandle('sentinel.txt')).getFile()).text()).toBe(
    'keep-me'
  );
});

it('settles absent IDs atomically during refusal isolation and skips probing on next pass', async () => {
  const singleReasonOp: PhysicalDeleteAssetOperation = {
    assetIds: ['absent-1', 'refused-dir'],
    createdAt: 10,
    kind: 'physical-delete',
    operationId: 'mixed-absent-refused',
    status: 'pending',
    updatedAt: 10,
  };
  const multiReasonOp: PhysicalDeleteAssetOperation = {
    assetIds: ['absent-2', 'refused-dir-2', 'refused-file-2'],
    createdAt: 20,
    kind: 'physical-delete',
    operationId: 'multi-absent-refused',
    status: 'pending',
    updatedAt: 20,
  };
  const harness = createDbHarness([singleReasonOp, multiReasonOp]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  mocks.selectedObjects.mockResolvedValue({
    present: ['refused-file-2'],
    unavailable: ['refused-dir', 'refused-dir-2'],
    refusals: { 'refused-dir': 'invalid-target', 'refused-dir-2': 'invalid-target' },
  });
  const actualOpfs =
    await vi.importActual<typeof import('../assets/opfs-store')>('../assets/opfs-store');
  const { createHarness } = await import('../assets/opfs-store.test-support');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });
  await objectsDir.getFileHandle('refused-file-2', { create: true });
  vi.spyOn(objectsDir, 'removeEntry').mockImplementation(async (name: string) => {
    if (name === 'refused-file-2') throw new DOMException('Denied', 'NotAllowedError');
  });
  mocks.deleteObject.mockImplementation((id: string) =>
    actualOpfs.deleteAssetObject(id, opfs.options)
  );

  await recoverPendingAssetPublications(new AbortController().signal);

  const allOps = (await harness.db.getAll('asset_operations')) as PhysicalDeleteAssetOperation[];
  expect(allOps.filter((op) => op.status === 'pending')).toEqual([]);
  expect(harness.get('asset_operations', 'mixed-absent-refused')).toMatchObject({
    operationId: 'mixed-absent-refused',
    status: 'deferred',
    assetIds: ['refused-dir'],
    refusal: { reason: 'invalid-target', recordedAt: expect.any(Number) },
  });
  expect(allOps).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        operationId: 'mixed-absent-refused',
        status: 'deferred',
        assetIds: ['refused-dir'],
        refusal: { reason: 'invalid-target', recordedAt: expect.any(Number) },
      }),
      expect.objectContaining({
        operationId: 'multi-absent-refused',
        status: 'deferred',
        assetIds: ['refused-dir-2'],
        refusal: { reason: 'invalid-target', recordedAt: expect.any(Number) },
      }),
      expect.objectContaining({
        status: 'deferred',
        assetIds: ['refused-file-2'],
        refusal: { reason: 'access-denied', recordedAt: expect.any(Number) },
      }),
    ])
  );

  // Next pass performs zero probes and zero deletes.
  mocks.selectedObjects.mockClear();
  mocks.deleteObject.mockClear();
  await recoverPendingAssetPublications(new AbortController().signal);
  expect(mocks.selectedObjects).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('routes obsolete, compensation, and abandoned journals through typed automatic replay', async () => {
  const actualOpfs =
    await vi.importActual<typeof import('../assets/opfs-store')>('../assets/opfs-store');
  const actualOps =
    await vi.importActual<typeof import('../assets/operations')>('../assets/operations');
  const { createHarness } = await import('../assets/opfs-store.test-support');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });

  // Wrong-kind empty directories must NEVER be removed.
  await objectsDir.getDirectoryHandle('obsolete-dir', { create: true });
  await objectsDir.getDirectoryHandle('comp-dir', { create: true });
  await objectsDir.getDirectoryHandle('legacy-dir', { create: true });
  // Denied regular files throw NotAllowedError on removeEntry.
  for (const id of [
    'obsolete-denied',
    'obsolete-healthy',
    'comp-denied',
    'archive-denied',
    'legacy-healthy',
  ]) {
    const file = await objectsDir.getFileHandle(id, { create: true });
    const stream = await file.createWritable();
    await stream.write(`bytes-${id}`);
    await stream.close();
  }

  const originalGetFileHandle = objectsDir.getFileHandle.bind(objectsDir);
  vi.spyOn(objectsDir, 'getFileHandle').mockImplementation(async (name, options) => {
    const existing = (
      objectsDir as unknown as { entriesByName: Map<string, { kind: string }> }
    ).entriesByName.get(name);
    if (existing?.kind === 'directory') {
      throw new DOMException('Type mismatch', 'TypeMismatchError');
    }
    return originalGetFileHandle(name, options);
  });
  const originalRemoveEntry = objectsDir.removeEntry.bind(objectsDir);
  const removeSpy = vi.spyOn(objectsDir, 'removeEntry').mockImplementation(async (name, opts) => {
    if (name === 'obsolete-denied' || name === 'comp-denied' || name === 'archive-denied') {
      throw new DOMException('Access denied', 'NotAllowedError');
    }
    return originalRemoveEntry(name, opts);
  });

  mocks.selectedObjects.mockImplementation((ids: Iterable<string>) =>
    actualOpfs.probeAssetObjectIds(ids, opfs.options)
  );
  mocks.confirmObjectFile.mockImplementation((id: string) =>
    actualOpfs.confirmAssetObjectFilePresent(id, opfs.options)
  );
  mocks.deleteObject.mockImplementation((id: string) =>
    actualOpfs.deleteAssetObject(id, opfs.options)
  );
  mocks.completePhysicalDelete.mockImplementation(actualOps.completePhysicalDeleteOperation);

  const committedOp: AssetOperation = {
    compensations: [],
    createdAt: 1,
    kind: 'backup-restore',
    obsoleteAssetIds: ['obsolete-dir', 'obsolete-denied', 'obsolete-healthy'],
    operationId: 'committed-restore',
    status: 'committed',
    updatedAt: 1,
  };
  const abortedOp: AssetOperation = {
    compensations: [
      {
        assetId: 'comp-denied',
        journalId: 'journal-comp-denied',
        nextMediaId: 'recording:rec-comp-1',
        nextOwnerId: 'rec-comp-1',
        previousRecords: {},
      },
      {
        assetId: 'comp-dir',
        journalId: 'journal-comp-dir',
        nextMediaId: 'recording:rec-comp-2',
        nextOwnerId: 'rec-comp-2',
        previousRecords: {},
      },
    ],
    createdAt: 2,
    kind: 'backup-restore',
    obsoleteAssetIds: [],
    operationId: 'aborted-restore',
    status: 'aborted',
    updatedAt: 2,
  };
  const archiveSession: ArchiveRestoreSession = {
    archiveFingerprint: 'b'.repeat(64),
    childIdMap: {},
    committedRoots: [],
    conflictedRoots: [],
    createdAt: 3,
    currentRoot: 'media:library-item:one',
    kind: 'archive-restore-session',
    operationId: 'archive-session-1',
    rootIdMap: {},
    skippedRoots: [],
    status: 'pending',
    strategy: 'duplicate',
    updatedAt: 3,
  };
  const harness = createDbHarness([committedOp, abortedOp, archiveSession]);
  for (const [recId, assetId] of [
    ['rec-comp-1', 'comp-denied'],
    ['rec-comp-2', 'comp-dir'],
  ] as const) {
    harness.put('recordings', recId, { id: recId, assetId, createdAt: 1, duration: 1, title: 'r' });
    harness.put(
      'media_library',
      `recording:${recId}`,
      createMediaLibraryEntry({
        id: `recording:${recId}`,
        filename: `${recId}.webm`,
        source: { kind: 'recording', recordingId: recId },
      })
    );
    harness.put('asset_refs', assetId, createRef(assetId));
    harness.put('asset_owners', ['recording', recId, 'body'], {
      assetId,
      ownerId: recId,
      ownerKind: 'recording',
      role: 'body',
    });
  }
  mocks.journals.mockResolvedValue([
    {
      assetRefs: [createRef('archive-denied')],
      createdAt: 3,
      domain: 'archive-restore-root',
      journalId: 'archive-journal-1',
      operationId: archiveSession.operationId,
      payload: { rootKey: archiveSession.currentRoot },
    },
    {
      assetRefs: [createRef('legacy-dir'), createRef('legacy-healthy')],
      createdAt: 4,
      domain: 'recording-assets',
      journalId: 'legacy-journal-1',
      operationId: 'missing-legacy-op',
      payload: {},
    },
  ]);
  mocks.recoverStandalone.mockResolvedValue(1);
  mocks.recoverNative.mockResolvedValue(1);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  // Pass 1: isolate refusals, delete healthy files, preserve dirs, and run later stages.
  await expect(recoverPendingAssetPublications(new AbortController().signal)).resolves.toBe(2);

  expect(mocks.recoverStandalone).toHaveBeenCalledOnce();
  expect(mocks.recoverNative).toHaveBeenCalledOnce();
  // Healthy files deleted in the same pass.
  await expect(objectsDir.getFileHandle('obsolete-healthy')).rejects.toMatchObject({
    name: 'NotFoundError',
  });
  await expect(objectsDir.getFileHandle('legacy-healthy')).rejects.toMatchObject({
    name: 'NotFoundError',
  });
  // Wrong-kind empty directories preserved and never passed to removeEntry.
  for (const dirId of ['obsolete-dir', 'comp-dir', 'legacy-dir']) {
    expect(removeSpy).not.toHaveBeenCalledWith(dirId, expect.anything());
    await expect(objectsDir.getDirectoryHandle(dirId)).resolves.toBeDefined();
  }
  // All refused targets isolated as deferred; zero pending physical deletes remain.
  const storedOps = (await harness.db.getAll('asset_operations')).filter(
    (op): op is PhysicalDeleteAssetOperation =>
      typeof op === 'object' && op !== null && Reflect.get(op, 'kind') === 'physical-delete'
  );
  expect(storedOps.filter((op) => op.status === 'pending')).toEqual([]);
  const deferredByAsset = new Map<string, string>();
  for (const op of storedOps) {
    if (op.status === 'deferred' && op.refusal) {
      for (const id of op.assetIds) deferredByAsset.set(id, op.refusal.reason);
    }
  }
  expect(deferredByAsset.get('obsolete-dir')).toBe('invalid-target');
  expect(deferredByAsset.get('comp-dir')).toBe('invalid-target');
  expect(deferredByAsset.get('legacy-dir')).toBe('invalid-target');
  expect(deferredByAsset.get('obsolete-denied')).toBe('access-denied');
  expect(deferredByAsset.get('comp-denied')).toBe('access-denied');
  expect(deferredByAsset.get('archive-denied')).toBe('access-denied');

  // Pass 2: zero probes and zero removeEntry calls for isolated intents.
  mocks.journals.mockResolvedValue([]);
  mocks.selectedObjects.mockClear();
  removeSpy.mockClear();
  await expect(recoverPendingAssetPublications(new AbortController().signal)).resolves.toBe(2);
  expect(mocks.selectedObjects).not.toHaveBeenCalled();
  expect(removeSpy).not.toHaveBeenCalled();
});

it('handles stale writing markers with pending intents and standalone markers safely', async () => {
  const actualOpfs =
    await vi.importActual<typeof import('../assets/opfs-store')>('../assets/opfs-store');
  const actualOps =
    await vi.importActual<typeof import('../assets/operations')>('../assets/operations');
  const { createHarness } = await import('../assets/opfs-store.test-support');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });
  const writingDir = await root.getDirectoryHandle('writing', { create: true });

  for (const id of ['stale-denied', 'stale-healthy']) {
    const file = await objectsDir.getFileHandle(id, { create: true });
    const stream = await file.createWritable();
    await stream.write(`bytes-${id}`);
    await stream.close();
  }
  await objectsDir.getDirectoryHandle('stale-dir', { create: true });
  for (const id of ['stale-denied', 'stale-dir', 'stale-healthy']) {
    const marker = await writingDir.getFileHandle(id, { create: true });
    const stream = await marker.createWritable();
    await stream.write('{}');
    await stream.close();
  }

  const originalGetFileHandle = objectsDir.getFileHandle.bind(objectsDir);
  vi.spyOn(objectsDir, 'getFileHandle').mockImplementation(async (name, options) => {
    const existing = (
      objectsDir as unknown as { entriesByName: Map<string, { kind: string }> }
    ).entriesByName.get(name);
    if (existing?.kind === 'directory') {
      throw new DOMException('Type mismatch', 'TypeMismatchError');
    }
    return originalGetFileHandle(name, options);
  });
  const originalRemoveEntry = objectsDir.removeEntry.bind(objectsDir);
  const removeSpy = vi.spyOn(objectsDir, 'removeEntry').mockImplementation(async (name, opts) => {
    if (name === 'stale-denied') {
      throw new DOMException('Access denied', 'NotAllowedError');
    }
    return originalRemoveEntry(name, opts);
  });

  mocks.selectedObjects.mockImplementation((ids: Iterable<string>) =>
    actualOpfs.probeAssetObjectIds(ids, opfs.options)
  );
  mocks.confirmObjectFile.mockImplementation((id: string) =>
    actualOpfs.confirmAssetObjectFilePresent(id, opfs.options)
  );
  mocks.deleteObject.mockImplementation((id: string) =>
    actualOpfs.deleteAssetObject(id, opfs.options)
  );
  mocks.physicalAuthority.mockImplementation(actualOps.readPhysicalDeleteAuthority);
  mocks.collectWriting.mockImplementation(
    (
      _options: unknown,
      isRetained: (assetId: string) => Promise<boolean | null>,
      lifecyclePermit: Parameters<typeof actualOpfs.collectQuiescentWritingObjects>[2],
      hooks?: Parameters<typeof actualOpfs.collectQuiescentWritingObjects>[3]
    ) => actualOpfs.collectQuiescentWritingObjects(opfs.options, isRetained, lifecyclePermit, hooks)
  );

  const pendingDeniedOp: PhysicalDeleteAssetOperation = {
    assetIds: ['stale-denied'],
    createdAt: 10,
    kind: 'physical-delete',
    operationId: 'pending-stale-denied',
    status: 'pending',
    updatedAt: 10,
  };
  const harness = createDbHarness([pendingDeniedOp]);
  const getAllFromIndexSpy = vi.spyOn(harness.db, 'getAllFromIndex');
  mocks.recoverStandalone.mockResolvedValue(1);
  mocks.recoverNative.mockResolvedValue(1);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  // Pass 1: stale marker + pending denied intent + standalone wrong-kind dir + healthy stale marker.
  await expect(recoverPendingAssetPublications(new AbortController().signal)).resolves.toBe(2);

  expect(mocks.recoverStandalone).toHaveBeenCalledOnce();
  expect(mocks.recoverNative).toHaveBeenCalledOnce();
  expect(removeSpy.mock.calls.filter(([name]) => name === 'stale-denied')).toHaveLength(1);
  expect(removeSpy).not.toHaveBeenCalledWith('stale-dir', expect.anything());
  await expect(objectsDir.getDirectoryHandle('stale-dir')).resolves.toBeDefined();
  await expect(objectsDir.getFileHandle('stale-healthy')).rejects.toMatchObject({
    name: 'NotFoundError',
  });
  // All three stale writing markers are retired after terminal settlement / deferral.
  for (const id of ['stale-denied', 'stale-dir', 'stale-healthy']) {
    await expect(writingDir.getFileHandle(id)).rejects.toMatchObject({ name: 'NotFoundError' });
  }
  // Pending intent was preserved with its original operationId and transitioned to deferred.
  expect(harness.get('asset_operations', 'pending-stale-denied')).toMatchObject({
    operationId: 'pending-stale-denied',
    status: 'deferred',
    assetIds: ['stale-denied'],
    refusal: { reason: 'access-denied', recordedAt: expect.any(Number) },
  });
  // Standalone stale wrong-kind dir was also isolated as deferred.
  const allOps = (await harness.db.getAll('asset_operations')) as PhysicalDeleteAssetOperation[];
  expect(allOps).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        status: 'deferred',
        assetIds: ['stale-dir'],
        refusal: { reason: 'invalid-target', recordedAt: expect.any(Number) },
      }),
    ])
  );
  // Never scans all deferred rows.
  expect(getAllFromIndexSpy).not.toHaveBeenCalledWith('asset_operations', 'status', 'deferred');

  // Pass 2: zero probes and zero removeEntry calls.
  mocks.selectedObjects.mockClear();
  removeSpy.mockClear();
  await expect(recoverPendingAssetPublications(new AbortController().signal)).resolves.toBe(2);
  expect(mocks.selectedObjects).not.toHaveBeenCalled();
  expect(removeSpy).not.toHaveBeenCalled();
});

it('defers superseded standalone publication refusals while recovering a neighbor', async () => {
  const actualOpfs =
    await vi.importActual<typeof import('../assets/opfs-store')>('../assets/opfs-store');
  const actualOps =
    await vi.importActual<typeof import('../assets/operations')>('../assets/operations');
  const { recoverStandaloneAssetPublications } = await import('../assets/recovery');
  const { SupersededAssetPublicationError } = await import('../assets/publication');
  const { recordingAssetPublicationAdapter } = await import('../recordings/asset-publication');
  const { createHarness } = await import('../assets/opfs-store.test-support');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });

  await objectsDir.getDirectoryHandle('superseded-dir', { create: true });
  for (const id of ['superseded-denied', 'neighbor-asset']) {
    const file = await objectsDir.getFileHandle(id, { create: true });
    const stream = await file.createWritable();
    await stream.write(`bytes-${id}`);
    await stream.close();
  }

  const originalGetFileHandle = objectsDir.getFileHandle.bind(objectsDir);
  vi.spyOn(objectsDir, 'getFileHandle').mockImplementation(async (name, options) => {
    const existing = (
      objectsDir as unknown as { entriesByName: Map<string, { kind: string }> }
    ).entriesByName.get(name);
    if (existing?.kind === 'directory') {
      throw new DOMException('Type mismatch', 'TypeMismatchError');
    }
    return originalGetFileHandle(name, options);
  });
  const originalRemoveEntry = objectsDir.removeEntry.bind(objectsDir);
  const removeSpy = vi.spyOn(objectsDir, 'removeEntry').mockImplementation(async (name, opts) => {
    if (name === 'superseded-denied') {
      throw new DOMException('Access denied', 'NotAllowedError');
    }
    return originalRemoveEntry(name, opts);
  });

  mocks.selectedObjects.mockImplementation((ids: Iterable<string>) =>
    actualOpfs.probeAssetObjectIds(ids, opfs.options)
  );
  mocks.confirmObjectFile.mockImplementation((id: string) =>
    actualOpfs.confirmAssetObjectFilePresent(id, opfs.options)
  );
  mocks.deleteObject.mockImplementation((id: string) =>
    actualOpfs.deleteAssetObject(id, opfs.options)
  );
  mocks.completePhysicalDelete.mockImplementation(actualOps.completePhysicalDeleteOperation);
  mocks.recoverStandalone.mockImplementation(recoverStandaloneAssetPublications);

  const harness = createDbHarness([]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));
  mocks.journals.mockResolvedValue([
    {
      assetRefs: [createRef('superseded-dir'), createRef('superseded-denied')],
      createdAt: 1,
      domain: recordingAssetPublicationAdapter.domain,
      journalId: 'standalone-superseded',
      payload: {},
    },
    {
      assetRefs: [createRef('neighbor-asset')],
      createdAt: 2,
      domain: recordingAssetPublicationAdapter.domain,
      journalId: 'standalone-neighbor',
      payload: {},
    },
  ]);

  const publish = vi
    .spyOn(recordingAssetPublicationAdapter, 'publish')
    .mockRejectedValueOnce(new SupersededAssetPublicationError())
    .mockResolvedValueOnce(undefined);

  try {
    await expect(recoverPendingAssetPublications(new AbortController().signal)).resolves.toBe(2);

    expect(publish).toHaveBeenCalledTimes(2);
    expect(mocks.deleteJournal).toHaveBeenCalledWith('standalone-superseded');
    expect(mocks.deleteJournal).toHaveBeenCalledWith('standalone-neighbor');
    expect(publishLibraryChange).toHaveBeenCalledExactlyOnceWith('sync', []);

    expect(removeSpy).not.toHaveBeenCalledWith('superseded-dir', expect.anything());
    await expect(objectsDir.getDirectoryHandle('superseded-dir')).resolves.toBeDefined();
    const deniedFile = await (await objectsDir.getFileHandle('superseded-denied')).getFile();
    await expect(deniedFile.text()).resolves.toBe('bytes-superseded-denied');
    const neighborFile = await (await objectsDir.getFileHandle('neighbor-asset')).getFile();
    await expect(neighborFile.text()).resolves.toBe('bytes-neighbor-asset');

    const storedOps = (await harness.db.getAll('asset_operations')).filter(
      (op): op is PhysicalDeleteAssetOperation =>
        typeof op === 'object' && op !== null && Reflect.get(op, 'kind') === 'physical-delete'
    );
    expect(storedOps.filter((op) => op.status === 'pending')).toEqual([]);
    const deferredByAsset = new Map<string, string>();
    for (const op of storedOps) {
      if (op.status === 'deferred' && op.refusal) {
        for (const id of op.assetIds) deferredByAsset.set(id, op.refusal.reason);
      }
    }
    expect(deferredByAsset.get('superseded-dir')).toBe('invalid-target');
    expect(deferredByAsset.get('superseded-denied')).toBe('access-denied');

    // Pass 2: zero probes and zero removeEntry calls for deferred targets.
    mocks.journals.mockResolvedValue([]);
    mocks.selectedObjects.mockClear();
    removeSpy.mockClear();
    await expect(recoverPendingAssetPublications(new AbortController().signal)).resolves.toBe(0);
    expect(mocks.selectedObjects).not.toHaveBeenCalled();
    expect(removeSpy).not.toHaveBeenCalled();
  } finally {
    publish.mockRestore();
  }
});

it('retires deferred writing marker before retention graph and OPFS object probe', async () => {
  const actualOpfs =
    await vi.importActual<typeof import('../assets/opfs-store')>('../assets/opfs-store');
  const actualOps =
    await vi.importActual<typeof import('../assets/operations')>('../assets/operations');
  const { createHarness } = await import('../assets/opfs-store.test-support');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });
  const writingDir = await root.getDirectoryHandle('writing', { create: true });

  const file = await objectsDir.getFileHandle('deferred-marker-asset', { create: true });
  const fileStream = await file.createWritable();
  await fileStream.write('keep-deferred-bytes');
  await fileStream.close();
  const marker = await writingDir.getFileHandle('deferred-marker-asset', { create: true });
  const markerStream = await marker.createWritable();
  await markerStream.write('{}');
  await markerStream.close();

  const objectProbeSpy = vi.spyOn(objectsDir, 'getFileHandle');
  const objectRemoveSpy = vi.spyOn(objectsDir, 'removeEntry');
  mocks.selectedObjects.mockImplementation((ids: Iterable<string>) =>
    actualOpfs.probeAssetObjectIds(ids, opfs.options)
  );
  mocks.confirmObjectFile.mockImplementation((id: string) =>
    actualOpfs.confirmAssetObjectFilePresent(id, opfs.options)
  );
  mocks.deleteObject.mockImplementation((id: string) =>
    actualOpfs.deleteAssetObject(id, opfs.options)
  );
  mocks.physicalAuthority.mockImplementation(actualOps.readPhysicalDeleteAuthority);
  mocks.collectWriting.mockImplementation(
    (
      _options: unknown,
      isRetained: (assetId: string) => Promise<boolean | null>,
      lifecyclePermit: Parameters<typeof actualOpfs.collectQuiescentWritingObjects>[2],
      hooks?: Parameters<typeof actualOpfs.collectQuiescentWritingObjects>[3]
    ) => actualOpfs.collectQuiescentWritingObjects(opfs.options, isRetained, lifecyclePermit, hooks)
  );

  const deferredOp: PhysicalDeleteAssetOperation = {
    assetIds: ['deferred-marker-asset'],
    createdAt: 10,
    kind: 'physical-delete',
    operationId: 'persisted-deferred-op',
    refusal: { reason: 'access-denied', recordedAt: 20 },
    status: 'deferred',
    updatedAt: 20,
  };
  const harness = createDbHarness([deferredOp]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  // Cancelled pass performs no marker retirement or cleanup.
  const aborted = new AbortController();
  aborted.abort();
  await recoverPendingAssetPublications(aborted.signal);
  await expect(writingDir.getFileHandle('deferred-marker-asset')).resolves.toBeDefined();

  mocks.physicalAuthority.mockClear();
  mocks.selectedObjects.mockClear();
  objectProbeSpy.mockClear();
  objectRemoveSpy.mockClear();

  await recoverPendingAssetPublications(new AbortController().signal);

  expect(mocks.physicalAuthority).not.toHaveBeenCalled();
  expect(mocks.selectedObjects).not.toHaveBeenCalled();
  expect(objectProbeSpy).not.toHaveBeenCalled();
  expect(objectRemoveSpy).not.toHaveBeenCalled();
  await expect(writingDir.getFileHandle('deferred-marker-asset')).rejects.toMatchObject({
    name: 'NotFoundError',
  });
  const kept = await (await objectsDir.getFileHandle('deferred-marker-asset')).getFile();
  await expect(kept.text()).resolves.toBe('keep-deferred-bytes');
});

it('keeps one pending intent across busy writing cleanup passes until reader release', async () => {
  const actualOpfs =
    await vi.importActual<typeof import('../assets/opfs-store')>('../assets/opfs-store');
  const actualOps =
    await vi.importActual<typeof import('../assets/operations')>('../assets/operations');
  const resourceSessions = await import('../assets/resource-sessions');
  const { createHarness } = await import('../assets/opfs-store.test-support');
  const opfs = createHarness();
  const root = await opfs.root.getDirectoryHandle(actualOpfs.ASSET_ROOT_DIRECTORY_NAME, {
    create: true,
  });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });
  const writingDir = await root.getDirectoryHandle('writing', { create: true });

  for (const id of ['busy-healthy', 'busy-refused', 'busy-second-healthy']) {
    const file = await objectsDir.getFileHandle(id, { create: true });
    const stream = await file.createWritable();
    await stream.write(`bytes-${id}`);
    await stream.close();
    const marker = await writingDir.getFileHandle(id, { create: true });
    const markerStream = await marker.createWritable();
    await markerStream.write('{}');
    await markerStream.close();
  }

  const originalRemoveEntry = objectsDir.removeEntry.bind(objectsDir);
  const removeSpy = vi.spyOn(objectsDir, 'removeEntry').mockImplementation(async (name, opts) => {
    if (name === 'busy-refused') {
      throw new DOMException('Access denied', 'NotAllowedError');
    }
    return originalRemoveEntry(name, opts);
  });

  mocks.selectedObjects.mockImplementation((ids: Iterable<string>) =>
    actualOpfs.probeAssetObjectIds(ids, opfs.options)
  );
  mocks.confirmObjectFile.mockImplementation((id: string) =>
    actualOpfs.confirmAssetObjectFilePresent(id, opfs.options)
  );
  mocks.deleteObject.mockImplementation((id: string) =>
    actualOpfs.deleteAssetObject(id, opfs.options)
  );
  mocks.physicalAuthority.mockImplementation(actualOps.readPhysicalDeleteAuthority);
  mocks.collectWriting.mockImplementation(
    (
      _options: unknown,
      isRetained: (assetId: string) => Promise<boolean | null>,
      lifecyclePermit: Parameters<typeof actualOpfs.collectQuiescentWritingObjects>[2],
      hooks?: Parameters<typeof actualOpfs.collectQuiescentWritingObjects>[3]
    ) => actualOpfs.collectQuiescentWritingObjects(opfs.options, isRetained, lifecyclePermit, hooks)
  );

  let readerHeld = true;
  const gateSpy = vi
    .spyOn(resourceSessions, 'tryAssetResourceCleanup')
    .mockImplementation(async (operation) => (readerHeld ? undefined : operation()));

  const harness = createDbHarness([]);
  mocks.runMutation.mockImplementation(async (callback) => callback(harness.db));

  try {
    // Busy pass 1: creates one pending row per unowned writing object.
    await recoverPendingAssetPublications(new AbortController().signal);
    const pass1Ops = (await harness.db.getAll(
      'asset_operations'
    )) as PhysicalDeleteAssetOperation[];
    const pass1Healthy = pass1Ops.filter((op) => op.assetIds.includes('busy-healthy'));
    const pass1Refused = pass1Ops.filter((op) => op.assetIds.includes('busy-refused'));
    expect(pass1Healthy).toHaveLength(1);
    expect(pass1Refused).toHaveLength(1);
    expect(pass1Healthy[0]?.status).toBe('pending');
    expect(pass1Refused[0]?.status).toBe('pending');
    expect(pass1Ops).toHaveLength(3);
    expect(
      harness.readOperationStatus.mock.calls.filter(([status]) => status === 'pending')
    ).toHaveLength(2);
    expect(removeSpy).not.toHaveBeenCalled();

    // Busy pass 2: does not create duplicate pending rows.
    await recoverPendingAssetPublications(new AbortController().signal);
    const pass2Ops = (await harness.db.getAll(
      'asset_operations'
    )) as PhysicalDeleteAssetOperation[];
    expect(pass2Ops.filter((op) => op.assetIds.includes('busy-healthy'))).toHaveLength(1);
    expect(pass2Ops.filter((op) => op.assetIds.includes('busy-refused'))).toHaveLength(1);
    expect(pass2Ops.map((op) => op.operationId).sort()).toEqual(
      pass1Ops.map((op) => op.operationId).sort()
    );
    expect(
      harness.readOperationStatus.mock.calls.filter(([status]) => status === 'pending')
    ).toHaveLength(3);
    expect(removeSpy).not.toHaveBeenCalled();

    // Release reader gate: one remove for healthy, one terminal deferral for refused.
    readerHeld = false;
    await recoverPendingAssetPublications(new AbortController().signal);
    expect(removeSpy.mock.calls.filter(([name]) => name === 'busy-healthy')).toHaveLength(1);
    expect(removeSpy.mock.calls.filter(([name]) => name === 'busy-second-healthy')).toHaveLength(1);
    expect(removeSpy.mock.calls.filter(([name]) => name === 'busy-refused')).toHaveLength(1);
    await expect(writingDir.getFileHandle('busy-healthy')).rejects.toMatchObject({
      name: 'NotFoundError',
    });
    await expect(writingDir.getFileHandle('busy-refused')).rejects.toMatchObject({
      name: 'NotFoundError',
    });
    const finalOps = (await harness.db.getAll(
      'asset_operations'
    )) as PhysicalDeleteAssetOperation[];
    expect(finalOps.filter((op) => op.status === 'pending')).toEqual([]);
    expect(finalOps).toEqual([
      expect.objectContaining({
        operationId: pass1Refused[0]?.operationId,
        status: 'deferred',
        assetIds: ['busy-refused'],
        refusal: { reason: 'access-denied', recordedAt: expect.any(Number) },
      }),
    ]);
  } finally {
    gateSpy.mockRestore();
  }
});
