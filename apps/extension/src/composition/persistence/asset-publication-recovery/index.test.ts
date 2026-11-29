import {
  createDbHarness,
  createRef,
  createWebSnapshotCompensation,
  getAssetPublicationRecoveryMocks,
} from './index.test-support';
import { createRetentionDatabaseFixture } from '../assets/retention-authority.test-support';
import { createMediaLibraryEntry } from '../projects/index.test-support';
import { afterEach, expect, it, vi } from 'vitest';

import { recoverAssetPublications, recoverPendingAssetPublications } from './index';
import type {
  ArchiveRestoreSession,
  AssetOperation,
  PhysicalDeleteAssetOperation,
} from '../assets';

const mocks = getAssetPublicationRecoveryMocks();
const offscreenDisconnects = new Set<() => void>();
let captureTime = Date.now();
afterEach(() => {
  for (const disconnect of offscreenDisconnects) disconnect();
  offscreenDisconnects.clear();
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
  mocks.objects.mockImplementation(async () => {
    clock += 11;
    return operation.assetIds;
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
  expect(postMessage).toHaveBeenCalledWith(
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
  mocks.objects.mockResolvedValue(['present']);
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
  expect(inputs).toHaveLength(34);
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
    expect.any(Object)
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
      expect.any(Object)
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
    expect.any(Object)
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
    expect.any(Object)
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
    expect.any(Object)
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
    expect.any(Object)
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
    expect.any(Object)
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
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(createRetentionDatabaseFixture(async () => []))
  );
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
  mocks.objects.mockRejectedValueOnce(new Error('OPFS unavailable'));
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
  mocks.objects.mockImplementation(async () => (present ? operation.assetIds : []));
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
      expect(mocks.objects).toHaveBeenCalledTimes(permittedPasses);
      time++;
      await recoverPendingAssetPublications();
      expect(mocks.objects).toHaveBeenCalledTimes(++permittedPasses);
    }
    expect(mocks.recoverStandalone).toHaveBeenCalledTimes(13);
    expect(mocks.recoverNative).toHaveBeenCalledTimes(13);
    expect(mocks.readyClaims).not.toHaveBeenCalled();
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    expect(harness.get('asset_operations', operation.operationId)).toEqual(operation);

    await harness.db.delete('image_workspaces', 'unrelated-invalid');
    await recoverPendingAssetPublications();
    expect(mocks.objects).toHaveBeenCalledTimes(permittedPasses);
    mocks.objects.mockRejectedValueOnce(new Error('OPFS unavailable'));
    await expect(recoverAssetPublications()).rejects.toThrow('OPFS unavailable');
    await recoverPendingAssetPublications();
    expect(mocks.objects).toHaveBeenCalledTimes(permittedPasses + 1);
    await recoverAssetPublications();
    expect(mocks.readyClaims).toHaveBeenCalledOnce();
    expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('orphan');
    expect(harness.get('asset_operations', operation.operationId)).toBeUndefined();

    await harness.db.put('asset_operations', { ...operation });
    present = true;
    const attempts = mocks.objects.mock.calls.length;
    await recoverPendingAssetPublications();
    expect(mocks.objects).toHaveBeenCalledTimes(attempts + 1);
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
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(createRetentionDatabaseFixture(async () => []))
  );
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
