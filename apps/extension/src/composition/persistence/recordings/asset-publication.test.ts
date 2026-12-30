import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  buildDelete: vi.fn(),
  completeDelete: vi.fn(),
  recoverStandalone: vi.fn(),
  runMutation: vi.fn(),
}));

vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: mocks.runMutation,
}));

vi.mock('../assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../assets')>()),
  buildPhysicalDeleteOperation: mocks.buildDelete,
  completePhysicalDeleteOperation: mocks.completeDelete,
  recoverStandaloneAssetPublications: mocks.recoverStandalone,
}));

import { buildRecordingMediaEntry } from '../media-library/entry-mapping';
import {
  addRecordingSetOriginal,
  publishDesktopRecording,
  publishRecordingAssetJournal,
} from './asset-publication';
import type { AssetReadyJournal } from '../assets';

const previous = {
  assetId: 'asset-old',
  createdAt: 1,
  filename: 'old.webm',
  id: 'recording-1',
  mimeType: 'video/webm',
  size: 3,
};
const entry = { ...previous, assetId: 'asset-new', filename: 'new.webm', size: 5 };
const ref = {
  assetId: 'asset-new',
  createdAt: 2,
  location: { kind: 'opfs' as const, objectKey: 'objects/asset-new' },
  mimeType: 'video/webm',
  sha256: null,
  size: 5,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.buildDelete.mockReturnValue({
    assetIds: [],
    createdAt: 2,
    kind: 'physical-delete',
    operationId: 'delete-1',
    status: 'pending',
    updatedAt: 2,
  });
  mocks.completeDelete.mockResolvedValue(undefined);
});

function journal(completion: AssetReadyJournal['payload'] extends never ? never : unknown = null) {
  return {
    assetRefs: [ref],
    createdAt: 2,
    domain: 'recording-assets',
    journalId: 'journal-1',
    payload: { completion, entries: [entry], expectedAssetIds: { 'recording-1': 'asset-old' } },
  } satisfies AssetReadyJournal;
}

it('atomically publishes refs, owner, recording mirror, completion, and delete intent', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const transaction = createTransaction(writes, Promise.resolve());
  mocks.runMutation.mockImplementation(async (operation) =>
    operation({ transaction: vi.fn(() => transaction) })
  );
  const completion = {
    primaryRecordingId: 'recording-1',
    projectId: null,
    recordingId: 'session-1',
  };

  await publishRecordingAssetJournal(journal(completion));

  expect(writes).toContainEqual(['asset_refs', 'put', ref]);
  expect(writes).toContainEqual([
    'asset_owners',
    'put',
    {
      assetId: 'asset-new',
      ownerId: 'recording-1',
      ownerKind: 'recording',
      role: 'body',
    },
  ]);
  expect(writes).toContainEqual([
    'recordings',
    'put',
    expect.objectContaining({ assetId: 'asset-new' }),
  ]);
  expect(writes).toContainEqual([
    'asset_operations',
    'put',
    expect.objectContaining({ assetIds: ['asset-old'], kind: 'physical-delete' }),
  ]);
  expect(writes).toContainEqual([
    'state_manager',
    'add',
    expect.objectContaining({ domain: 'video-recording-completion-outbox' }),
  ]);
  expect(mocks.completeDelete).toHaveBeenCalledWith(
    expect.objectContaining({ assetIds: ['asset-old'] }),
    undefined
  );
});

it('does not physically delete an old object before the IDB transaction commits', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const transactionError = new Error('commit failed');
  const transaction = createTransaction(writes, Promise.reject(transactionError));
  mocks.runMutation.mockImplementation(async (operation) =>
    operation({ transaction: vi.fn(() => transaction) })
  );

  await expect(publishRecordingAssetJournal(journal())).rejects.toBe(transactionError);
  expect(mocks.completeDelete).not.toHaveBeenCalled();
});

it('replays a committed publication with the exact completion outbox idempotently', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const completion = {
    primaryRecordingId: 'recording-1',
    projectId: null,
    recordingId: 'session-1',
  };
  const transaction = createTransaction(writes, Promise.resolve(), completionOutbox(completion));
  mocks.runMutation.mockImplementation(async (operation) =>
    operation({ transaction: vi.fn(() => transaction) })
  );

  await publishRecordingAssetJournal(journal(completion));

  expect(writes).not.toContainEqual(['state_manager', 'add', expect.anything()]);
});

it('rejects replay when a different completion is already pending', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const completion = {
    primaryRecordingId: 'recording-1',
    projectId: null,
    recordingId: 'session-1',
  };
  const transaction = createTransaction(
    writes,
    Promise.resolve(),
    completionOutbox({ ...completion, recordingId: 'other-session' })
  );
  mocks.runMutation.mockImplementation(async (operation) =>
    operation({ transaction: vi.fn(() => transaction) })
  );

  await expect(publishRecordingAssetJournal(journal(completion))).rejects.toThrow(
    'different video recording completion'
  );
  expect(transaction.abort).toHaveBeenCalledOnce();
  expect(writes).toEqual([]);
  expect(mocks.completeDelete).not.toHaveBeenCalled();
});

function completionOutbox(completion: {
  primaryRecordingId: string;
  projectId: string | null;
  recordingId: string;
}) {
  return {
    domain: 'video-recording-completion-outbox',
    key: 'pending',
    updatedAtEpochMs: 1,
    value: { ...completion, version: 1 },
  };
}

it('preserves an adopted recording identity instead of replacing its source bytes', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const transaction = createTransaction(writes, Promise.resolve());
  const objectStore = transaction.objectStore;
  transaction.objectStore = (name: string) => ({
    ...objectStore(name),
    getAll: vi.fn(async () =>
      name === 'scenario_assets'
        ? [
            {
              id: 'scenario-child',
              galleryAssetId: 'recording:recording-1',
              borrowedMediaId: 'recording:recording-1',
            },
          ]
        : []
    ),
  });
  mocks.runMutation.mockImplementation(async (operation) =>
    operation({ transaction: () => transaction })
  );
  await expect(publishRecordingAssetJournal(journal())).rejects.toThrow();
  expect(transaction.abort).toHaveBeenCalledOnce();
  expect(writes).toEqual([]);
  expect(mocks.completeDelete).not.toHaveBeenCalled();
});

it('refuses an ungrouped recording before a recording set can add any rows', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const tx = createTransaction(writes, Promise.resolve());
  await expect(
    addRecordingSetOriginal(
      tx as unknown as Parameters<typeof addRecordingSetOriginal>[0],
      entry,
      ref,
      'publication'
    )
  ).rejects.toThrow('Invalid recording set original');
  expect(writes).toEqual([]);
});

function createTransaction(
  writes: Array<[string, 'add' | 'delete' | 'put', unknown]>,
  done: Promise<unknown>,
  stateManagerValue?: unknown,
  mediaValue?: unknown
) {
  return {
    durability: 'strict' as const,
    done,
    abort: vi.fn(() => writes.splice(0)),
    objectStore(name: string) {
      return {
        add: vi.fn(async (value: unknown) => writes.push([name, 'add', value])),
        delete: vi.fn(async (value: unknown) => writes.push([name, 'delete', value])),
        get: vi
          .fn()
          .mockResolvedValue(
            name === 'recordings'
              ? previous
              : name === 'state_manager'
                ? stateManagerValue
                : name === 'media_library'
                  ? mediaValue
                  : undefined
          ),
        getAll: vi.fn(async (): Promise<unknown[]> => []),
        index: vi.fn(() => ({
          count: vi.fn().mockResolvedValue(0),
          getAll: vi.fn(async (): Promise<unknown[]> => []),
        })),
        put: vi.fn(async (value: unknown) => writes.push([name, 'put', value])),
      };
    },
  };
}

it('preserves Trash admission when a ready recording journal is replayed after a restart', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const media = {
    ...buildRecordingMediaEntry(entry),
    lifecycle: {
      storageClass: 'temporary',
      savedAt: null,
      updatedAt: 1,
      trashedAt: 100,
    },
  };
  const transaction = createTransaction(writes, Promise.resolve(), undefined, media);
  mocks.runMutation.mockImplementation(async (operation) =>
    operation({ transaction: () => transaction })
  );
  await publishRecordingAssetJournal(journal());
  expect(writes).toContainEqual([
    'media_library',
    'put',
    expect.objectContaining({ lifecycle: media.lifecycle }),
  ]);
});

it('rejects a journal whose expected recording source has been replaced', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const transaction = createTransaction(writes, Promise.resolve());
  const getStore = transaction.objectStore;
  transaction.objectStore = (name: string) => ({
    ...getStore(name),
    get: vi.fn(async () =>
      name === 'recordings' ? { ...previous, assetId: 'later-source' } : undefined
    ),
  });
  mocks.runMutation.mockImplementation(async (operation) =>
    operation({ transaction: () => transaction })
  );
  const stale = journal();
  stale.payload = { ...stale.payload, expectedAssetIds: { 'recording-1': 'asset-old' } };
  await expect(publishRecordingAssetJournal(stale)).rejects.toThrow();
  expect(writes).toEqual([]);
});

it('does not republish metadata or recreate a consumed completion on an exact recording replay', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const transaction = createTransaction(writes, Promise.resolve());
  const getStore = transaction.objectStore;
  transaction.objectStore = (name: string) => ({
    ...getStore(name),
    get: vi.fn(async () => (name === 'recordings' ? entry : undefined)),
  });
  mocks.runMutation.mockImplementation(async (callback) =>
    callback({ transaction: () => transaction })
  );
  await publishRecordingAssetJournal(
    journal({ primaryRecordingId: entry.id, projectId: null, recordingId: 'session' })
  );
  expect(writes).toEqual([]);
});

it('rejects a retained own review before recording replacement or outbox writes', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const transaction = createTransaction(writes, Promise.resolve());
  const objectStore = transaction.objectStore;
  const review = { aggregateId: buildRecordingMediaEntry(previous).id };
  transaction.objectStore = (name) => {
    const store = objectStore(name);
    if (name === 'video_workspaces') {
      store.get.mockResolvedValue(review);
      store.getAll.mockResolvedValue([review]);
    }
    return store;
  };
  mocks.runMutation.mockImplementation(async (operation) =>
    operation({ transaction: () => transaction })
  );
  await expect(
    publishRecordingAssetJournal(
      journal({
        primaryRecordingId: entry.id,
        projectId: null,
        recordingId: 'session-1',
      })
    )
  ).rejects.toThrow();
  expect(writes).toEqual([]);
  expect(mocks.completeDelete).not.toHaveBeenCalled();
});

it.each(['missing-source', 'new-incarnation', 'new-epoch', 'unbound-target'])(
  'refuses recovery publication after %s before writing canonical effects',
  async (reason) => {
    const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
    const tx = createTransaction(writes, Promise.resolve());
    const objectStore = tx.objectStore;
    tx.objectStore = (name: string) => ({
      ...objectStore(name),
      get: vi.fn(async (key: unknown) => {
        if (name !== 'recording_recovery_sessions') return objectStore(name).get(key);
        if (key === '@epoch')
          return { id: '@epoch', token: reason === 'new-epoch' ? 'replaced' : 'epoch' };
        if (reason === 'missing-source') return undefined;
        return {
          id: 'source',
          recoveryId: reason === 'unbound-target' ? 'different' : 'recording-1',
          incarnation: reason === 'new-incarnation' ? 'new' : 'incarnation',
          epoch: 'epoch',
          filename: 'clip.webm',
          mimeType: 'video/webm',
          createdAt: 1,
          size: 3,
          blockCount: 1,
          complete: true,
          published: false,
        };
      }),
    });
    mocks.runMutation.mockImplementation(async (operation) => operation({ transaction: () => tx }));
    const base = journal();
    const candidate = {
      ...base,
      payload: {
        ...base.payload,
        recoverySources: {
          'recording-1': { id: 'source', incarnation: 'incarnation', epoch: 'epoch' },
        },
      },
    };
    await expect(publishRecordingAssetJournal(candidate)).rejects.toThrow('superseded');
    expect(writes).toEqual([]);
    expect(tx.abort).toHaveBeenCalledOnce();
  }
);

it('marks a restored source saved only in the successful canonical publication transaction', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const tx = createTransaction(writes, Promise.resolve());
  const objectStore = tx.objectStore;
  tx.objectStore = (name: string) => ({
    ...objectStore(name),
    get: vi.fn(async (key: unknown) => {
      if (name !== 'recording_recovery_sessions') return objectStore(name).get(key);
      if (key === '@epoch') return { id: '@epoch', token: 'epoch' };
      return {
        id: 'source',
        recoveryId: 'recording-1',
        incarnation: 'incarnation',
        epoch: 'epoch',
        filename: 'clip.webm',
        mimeType: 'video/webm',
        createdAt: 1,
        size: 3,
        blockCount: 1,
        complete: false,
        published: false,
      };
    }),
  });
  mocks.runMutation.mockImplementation(async (operation) => operation({ transaction: () => tx }));
  const base = journal();
  await publishRecordingAssetJournal({
    ...base,
    payload: {
      ...base.payload,
      recoverySources: {
        'recording-1': { id: 'source', incarnation: 'incarnation', epoch: 'epoch' },
      },
    },
  });
  expect(writes).toContainEqual([
    'recording_recovery_sessions',
    'put',
    expect.objectContaining({ id: 'source', published: true }),
  ]);
});

it('refuses an existing recording even if its asset matches a prepared Desktop result', async () => {
  const writes: Array<[string, 'add' | 'delete' | 'put', unknown]> = [];
  const tx = createTransaction(writes, Promise.resolve());
  const transaction = vi.fn(() => tx);
  mocks.runMutation.mockImplementation(async (operation) => operation({ transaction }));
  const markPublished = vi.fn(async () => undefined);
  const lifecycle = { storageClass: 'library', savedAt: 1, updatedAt: 1 } as const;
  const mimeType = 'video/mp4';
  await expect(
    publishDesktopRecording(
      { ...previous, lifecycle, mimeType },
      {
        ...ref,
        assetId: previous.assetId,
        size: previous.size,
        location: { kind: 'opfs', objectKey: 'objects/asset-old' },
        mimeType,
      },
      { provider: 'desktop', publicationId: 'live-confirmation', markPublished }
    )
  ).rejects.toThrow('already in use');
  expect(transaction).toHaveBeenCalledWith(
    expect.arrayContaining([
      'video_review_identities',
      'state_manager',
      'media_library',
      'recordings',
    ]),
    'readwrite',
    { durability: 'strict' }
  );
  expect(tx.abort).toHaveBeenCalledOnce();
  expect(markPublished).not.toHaveBeenCalled();
  expect(writes).toEqual([]);
  expect(mocks.completeDelete).not.toHaveBeenCalled();
});

it('refuses a delivery whose container belongs to the other provider', async () => {
  const lifecycle = { storageClass: 'library', savedAt: 1, updatedAt: 1 } as const;
  const markPublished = vi.fn(async () => undefined);
  for (const provider of ['desktop', 'server'] as const) {
    const mimeType = provider === 'desktop' ? 'video/webm' : 'video/mp4';
    await expect(
      publishDesktopRecording(
        { ...entry, lifecycle, mimeType },
        { ...ref, mimeType },
        { provider, publicationId: 'refused', markPublished }
      )
    ).rejects.toThrow('Invalid Desktop recording');
  }
  expect(markPublished).not.toHaveBeenCalled();
});

it('does not publish WebM under server MP4 authority', async () => {
  const mimeType = 'video/webm';
  const markPublished = vi.fn();
  const lifecycle = { storageClass: 'library', savedAt: 1, updatedAt: 1 } as const;
  await expect(
    publishDesktopRecording(
      { ...entry, lifecycle, mimeType },
      { ...ref, mimeType },
      { provider: 'server', mp4: true, publicationId: 'mp4', markPublished }
    )
  ).rejects.toThrow('Invalid Desktop recording');
  expect(markPublished).not.toHaveBeenCalled();
});
