import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaLibraryEntry } from './contracts';
import type { MediaAssetProjectUsage } from './usage';

const dbMocks = vi.hoisted(() => ({
  listMediaAssetProjectUsageMock: vi.fn(async (): Promise<MediaAssetProjectUsage[]> => []),
  deleteCascadeMock: vi.fn(),
  deleteProjectAssetMock: vi.fn(),
  deleteProjectExportMock: vi.fn(),
  deleteRecordingMock: vi.fn(),
  deleteCacheMock: vi.fn(async () => ({ removedCount: 0 })),
  getMock: vi.fn(),
  initDBMock: vi.fn(),
  objectStoreGetMock: vi.fn(),
  objectStoreDeleteMock: vi.fn(),
  putMock: vi.fn(),
  listReadyJournalsMock: vi.fn(),
  readClaimsMock: vi.fn(),
  txDoneMock: vi.fn(),
}));
vi.mock('../video-preview-cache', () => ({
  deleteVideoPreviewCacheMediaRecords: dbMocks.deleteCacheMock,
}));
vi.mock('./usage', () => ({
  listMediaAssetProjectUsage: dbMocks.listMediaAssetProjectUsageMock,
}));
vi.mock('./delete-cascade.recovery', () => ({ recoverMediaSourcePublications: vi.fn() }));
vi.mock('./delete-cascade', () => ({
  deleteMediaAssetWithProjectCascade: dbMocks.deleteCascadeMock,
}));

vi.mock('../assets/opfs-store', async (importOriginal) => ({
  ...(await importOriginal()),
  readAssetReadyPublicationClaims: dbMocks.readClaimsMock,
  listReadyJournals: dbMocks.listReadyJournalsMock,
}));

vi.mock('../assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../assets')>()),
  listReadyJournals: dbMocks.listReadyJournalsMock,
}));

vi.mock('../infrastructure/indexed-db/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infrastructure/indexed-db/core')>()),
  AGGREGATE_PRESENTATIONS_STORE: 'aggregate_presentations',
  IMAGE_WORKSPACES_STORE: 'image_workspaces',
  MEDIA_LIBRARY_STORE: 'media_library',
  THUMBNAILS_STORE: 'thumbnails',
  initDB: dbMocks.initDBMock,
}));

vi.mock('../projects/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../projects/index')>()),
  deleteProjectAsset: dbMocks.deleteProjectAssetMock,
  deleteProjectExport: dbMocks.deleteProjectExportMock,
  getProjectAsset: vi.fn(),
}));

vi.mock('../recordings/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../recordings/index')>()),
  deleteRecording: dbMocks.deleteRecordingMock,
  getRecording: vi.fn(),
}));

vi.mock('../web-snapshots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../web-snapshots')>()),
  deleteWebSnapshotMediaAsset: vi.fn(),
  getWebSnapshotRecord: vi.fn(),
}));

import {
  MediaLibraryDeleteError,
  deleteMediaLibraryAsset,
  updateMediaLibraryEntry,
} from './index.library.ts';

function createMediaEntry(overrides: Partial<MediaLibraryEntry> = {}): MediaLibraryEntry {
  return {
    id: overrides.id ?? 'recording:rec-1',
    kind: overrides.kind ?? 'recording',
    source: overrides.source ?? { kind: 'recording', recordingId: 'rec-1' },
    filename: overrides.filename ?? 'rec-1.webm',
    originalFilename: overrides.originalFilename ?? 'rec-1.webm',
    createdAt: overrides.createdAt ?? 100,
    updatedAt: overrides.updatedAt ?? 100,
    size: overrides.size ?? 10,
    mimeType: overrides.mimeType ?? 'video/webm',
    width: overrides.width ?? null,
    height: overrides.height ?? null,
    duration: overrides.duration ?? null,
    sourceUrl: overrides.sourceUrl ?? null,
    sourceTitle: overrides.sourceTitle ?? null,
    sourceFavicon: overrides.sourceFavicon ?? null,
    tags: overrides.tags ?? [],
    ...(overrides.lifecycle ? { lifecycle: overrides.lifecycle } : {}),
    ...(overrides.blob === undefined ? {} : { blob: overrides.blob }),
  };
}

function createDb() {
  return {
    get: dbMocks.getMock,
    put: dbMocks.putMock,
    transaction: vi.fn(() => ({
      done: dbMocks.txDoneMock(),
      objectStore: vi.fn((name: string) => ({
        delete: dbMocks.objectStoreDeleteMock,
        get: name === 'sync_capture' ? async () => undefined : dbMocks.objectStoreGetMock,
        put: dbMocks.putMock,
      })),
    })),
  };
}

beforeEach(() => {
  dbMocks.listReadyJournalsMock.mockResolvedValue([]);
});

function mockDeleteMediaLibraryAssetEntries() {
  dbMocks.getMock
    .mockResolvedValueOnce(
      createMediaEntry({ source: { kind: 'recording', recordingId: 'rec-1' } })
    )
    .mockResolvedValueOnce(
      createMediaEntry({
        source: {
          kind: 'project-export',
          exportId: 'exp-1',
          projectId: 'project-1',
        },
      })
    )
    .mockResolvedValueOnce(
      createMediaEntry({ source: { kind: 'project-asset', projectAssetId: 'asset-1' } })
    )
    .mockResolvedValueOnce(
      createMediaEntry({
        blob: new Blob(['png'], { type: 'image/png' }),
        id: 'screenshot',
        kind: 'screenshot',
        mimeType: 'image/png',
        source: { kind: 'screenshot' },
      })
    )
    .mockResolvedValueOnce(undefined);
}

function expectDeleteMediaLibraryAssetCleanup() {
  for (const id of ['recording', 'export', 'asset', 'screenshot']) {
    expect(dbMocks.deleteCascadeMock).toHaveBeenCalledWith(id, [], expect.any(Object), false, {
      onCommitted: expect.any(Function),
    });
  }
  expect(dbMocks.objectStoreDeleteMock).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  dbMocks.readClaimsMock
    .mockReset()
    .mockResolvedValue({ valid: true, pending: false, journals: [] });
  dbMocks.txDoneMock.mockResolvedValue(undefined);
  dbMocks.objectStoreGetMock.mockResolvedValue(undefined);
  dbMocks.initDBMock.mockResolvedValue(createDb());
});

function registerUpdateMediaLibraryEntryTests() {
  it('writes an empty metadata patch and awaits transaction completion', async () => {
    dbMocks.objectStoreGetMock.mockResolvedValue(createMediaEntry());
    const clock = vi.spyOn(Date, 'now').mockReturnValue(999);
    let complete!: () => void;
    dbMocks.txDoneMock.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        complete = resolve;
      })
    );
    let settled = false;
    const pending = updateMediaLibraryEntry('asset-1', {}).then(() => {
      settled = true;
    });
    try {
      await vi.waitFor(() => expect(dbMocks.putMock).toHaveBeenCalledOnce());
      expect(dbMocks.putMock).toHaveBeenCalledWith(expect.objectContaining({ updatedAt: 999 }));
      expect(settled).toBe(false);
      complete();
      await pending;
      expect(settled).toBe(true);
    } finally {
      complete();
      clock.mockRestore();
    }
  });
  it('updates media metadata while preserving existing tags and refresh timestamps', async () => {
    const existingEntry = createMediaEntry({
      tags: ['old'],
      sourceTitle: 'Before',
      lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 100 },
    });
    dbMocks.objectStoreGetMock.mockResolvedValue(existingEntry);
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(999);

    try {
      await updateMediaLibraryEntry('asset-1', {
        filename: 'renamed.png',
        sourceTitle: 'After',
      });
    } finally {
      dateNow.mockRestore();
    }

    expect(dbMocks.putMock).toHaveBeenCalledWith(
      expect.objectContaining({
        filename: 'renamed.png',
        sourceTitle: 'After',
        tags: ['old'],
        updatedAt: 999,
        lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 100 },
      })
    );
  });
}

function registerDeleteMediaLibraryAssetTests() {
  it('deletes media assets and routes cleanup to the owning store', async () => {
    mockDeleteMediaLibraryAssetEntries();

    await deleteMediaLibraryAsset('recording');
    await deleteMediaLibraryAsset('export');
    await deleteMediaLibraryAsset('asset');
    await deleteMediaLibraryAsset('screenshot');
    await deleteMediaLibraryAsset('missing');

    expectDeleteMediaLibraryAssetCleanup();
  });
}

function registerDeleteMediaLibraryAssetFailureTests() {
  it('refuses to delete a source still referenced by a project', async () => {
    dbMocks.getMock.mockResolvedValue(createMediaEntry());
    dbMocks.listMediaAssetProjectUsageMock.mockResolvedValueOnce([
      { id: 'project-1', kind: 'video', name: 'Video', primary: false },
    ]);

    await expect(deleteMediaLibraryAsset('recording')).rejects.toMatchObject({
      assetId: 'recording',
      stage: 'linked-source-cleanup',
    });
    expect(dbMocks.deleteRecordingMock).not.toHaveBeenCalled();
    expect(dbMocks.objectStoreDeleteMock).not.toHaveBeenCalled();
  });

  it('preserves media rows when source cleanup fails', async () => {
    const sourceError = new Error('recording delete failed');
    dbMocks.getMock.mockResolvedValue(
      createMediaEntry({ source: { kind: 'recording', recordingId: 'rec-1' } })
    );
    dbMocks.deleteCascadeMock.mockRejectedValueOnce(sourceError);

    try {
      await deleteMediaLibraryAsset('recording');
      throw new Error('deleteMediaLibraryAsset should have failed');
    } catch (error) {
      expect(error).toBeInstanceOf(MediaLibraryDeleteError);
      expect(error).toMatchObject({
        assetId: 'recording',
        cause: sourceError,
        stage: 'linked-source-cleanup',
      });
    }

    expect(dbMocks.objectStoreDeleteMock).not.toHaveBeenCalled();
  });

  it('does not run a second media-row deletion after atomic cascade failure', async () => {
    const transactionError = new Error('transaction failed');
    dbMocks.getMock.mockResolvedValue(
      createMediaEntry({ source: { kind: 'project-asset', projectAssetId: 'asset-1' } })
    );
    dbMocks.deleteCascadeMock.mockRejectedValueOnce(transactionError);

    try {
      await deleteMediaLibraryAsset('asset');
      throw new Error('deleteMediaLibraryAsset should have failed');
    } catch (error) {
      expect(error).toBeInstanceOf(MediaLibraryDeleteError);
      expect(error).toMatchObject({
        assetId: 'asset',
        cause: transactionError,
        stage: 'linked-source-cleanup',
      });
    }

    expect(dbMocks.objectStoreDeleteMock).not.toHaveBeenCalled();
  });
}

describe('media-library-db.library mutations', () => {
  registerUpdateMediaLibraryEntryTests();
  registerDeleteMediaLibraryAssetTests();
  registerDeleteMediaLibraryAssetFailureTests();
});

it('refuses permanent deletion while an image workspace publication still owns pending bytes', async () => {
  dbMocks.getMock.mockResolvedValueOnce(undefined);
  dbMocks.readClaimsMock.mockResolvedValueOnce({ valid: true, pending: true, journals: [] });
  await expect(deleteMediaLibraryAsset('pending-image')).rejects.toMatchObject({
    assetId: 'pending-image',
    stage: 'linked-source-cleanup',
    cause: expect.objectContaining({ reason: 'pending-publication' }),
  });
  expect(dbMocks.deleteCascadeMock).not.toHaveBeenCalled();
  expect(dbMocks.objectStoreDeleteMock).not.toHaveBeenCalled();
});

it('reports logical deletion on the exact commit boundary and preserves a late refusal', async () => {
  const entry = createMediaEntry({
    lifecycle: { storageClass: 'library', savedAt: 100, updatedAt: 200, trashedAt: 200 },
  });
  const physicalRefusal = new Error('OPFS unavailable');
  dbMocks.getMock.mockResolvedValue(entry);
  dbMocks.deleteCascadeMock.mockImplementationOnce(
    async (_id, _usage, _permit, _retained, options) => {
      options.onCommitted();
      throw physicalRefusal;
    }
  );

  await expect(
    deleteMediaLibraryAsset(entry.id, {
      automaticTrashAdmission: { trashedAt: 200, originalSaveId: undefined },
    })
  ).rejects.toMatchObject({
    assetId: entry.id,
    cause: physicalRefusal,
    logicalDeleteCommitted: true,
  });
  expect(dbMocks.deleteCascadeMock).toHaveBeenCalledExactlyOnceWith(
    entry.id,
    [],
    expect.any(Object),
    false,
    {
      automaticTrashAdmission: { trashedAt: 200, originalSaveId: undefined },
      onCommitted: expect.any(Function),
    }
  );

  dbMocks.getMock.mockResolvedValue(undefined);
  await expect(deleteMediaLibraryAsset(entry.id)).resolves.toBe(false);
  await expect(
    deleteMediaLibraryAsset(entry.id, {
      automaticTrashAdmission: { trashedAt: 200, originalSaveId: undefined },
    })
  ).rejects.toMatchObject({
    logicalDeleteCommitted: false,
    cause: expect.objectContaining({ name: 'StaleMediaAssetDeletePreviewError' }),
  });
  expect(dbMocks.deleteCascadeMock).toHaveBeenCalledOnce();
});

it.each<MediaLibraryEntry['source']>([
  { kind: 'screenshot' },
  { kind: 'project-export', exportId: 'exp-1', projectId: 'project-1' },
  { kind: 'web-snapshot', snapshotId: 'snapshot-1' },
])('routes confirmed linked $kind media through the shared project cascade', async (source) => {
  const usage: MediaAssetProjectUsage[] = [
    { id: 'scenario', kind: 'scenario', name: 'Guide', primary: false },
  ];
  dbMocks.getMock.mockResolvedValue(createMediaEntry({ id: 'linked', source }));
  dbMocks.listMediaAssetProjectUsageMock.mockResolvedValueOnce(usage);
  await deleteMediaLibraryAsset('linked', { expectedUsage: usage });
  expect(dbMocks.deleteCascadeMock).toHaveBeenCalledWith(
    'linked',
    usage,
    expect.any(Object),
    false,
    { confirmedLibraryDeletion: true, onCommitted: expect.any(Function) }
  );
});

it('collects an unclaimed project original and retains a manual save or another project', async () => {
  const original = createMediaEntry({
    id: 'original',
    kind: 'image',
    source: { kind: 'screenshot' },
  });
  const retained = { ...original, savedIndependently: false };
  dbMocks.getMock
    .mockResolvedValueOnce({ ...retained, savedIndependently: true })
    .mockResolvedValue(retained);
  dbMocks.listMediaAssetProjectUsageMock.mockResolvedValueOnce([
    { id: 'remaining-project', kind: 'image', name: 'Remaining project', primary: true },
  ]);

  await deleteMediaLibraryAsset(original.id, { projectRetainedOnly: true });
  await deleteMediaLibraryAsset(original.id, { projectRetainedOnly: true });
  expect(dbMocks.deleteCascadeMock).not.toHaveBeenCalled();

  await deleteMediaLibraryAsset(original.id, { projectRetainedOnly: true });
  expect(dbMocks.deleteCascadeMock).toHaveBeenCalledExactlyOnceWith(
    original.id,
    [],
    expect.any(Object),
    true,
    { onCommitted: expect.any(Function) }
  );
});

it('retains the last project original until its first publication journal clears', async () => {
  const original = {
    ...createMediaEntry({ id: 'local-original', kind: 'image', source: { kind: 'screenshot' } }),
    savedIndependently: false,
  };
  const journal = {
    domain: 'image-workspace',
    payload: { aggregateId: 'local-project', newOriginal: { mediaId: original.id } },
  };
  dbMocks.getMock.mockResolvedValue(original);
  dbMocks.readClaimsMock.mockResolvedValueOnce({
    valid: true,
    pending: false,
    journals: [journal],
  });
  const options = { projectRetainedOnly: true };

  await expect(deleteMediaLibraryAsset(original.id, options)).rejects.toMatchObject({
    cause: expect.objectContaining({ reason: 'pending-publication' }),
  });
  expect(dbMocks.deleteCascadeMock).not.toHaveBeenCalled();
  dbMocks.readClaimsMock.mockResolvedValueOnce({ valid: true, pending: false, journals: [] });
  await deleteMediaLibraryAsset(original.id, options);
  expect(dbMocks.deleteCascadeMock).toHaveBeenCalledExactlyOnceWith(
    original.id,
    [],
    expect.any(Object),
    true,
    { onCommitted: expect.any(Function) }
  );
});

it.each([
  { domain: 'image-workspace', payload: { aggregateId: 'missing' } },
  {
    domain: 'image-workspace',
    payload: { aggregateId: 'local-project', newOriginal: { mediaId: 'missing' } },
  },
  { domain: 'sync-replica', payload: { kind: 'image', input: { media: { id: 'missing' } } } },
])('checks selected pending $domain claims when the Library root is missing', async (journal) => {
  dbMocks.getMock.mockResolvedValueOnce(undefined);
  dbMocks.readClaimsMock.mockResolvedValueOnce({
    valid: true,
    pending: false,
    journals: [journal],
  });
  await expect(deleteMediaLibraryAsset('missing')).rejects.toMatchObject({
    cause: expect.objectContaining({ reason: 'pending-publication' }),
  });
  expect(dbMocks.readClaimsMock).toHaveBeenCalledWith({ id: 'missing' }, expect.any(Object));
  expect(dbMocks.deleteCascadeMock).not.toHaveBeenCalled();
  expect(dbMocks.listReadyJournalsMock).not.toHaveBeenCalled();
});

it('passes the exact current source to claim lookup and excludes unrelated publications', async () => {
  const entry = createMediaEntry({ id: 'recording:rec-1' });
  dbMocks.getMock.mockResolvedValueOnce(entry);
  dbMocks.listMediaAssetProjectUsageMock.mockResolvedValueOnce([]);
  dbMocks.readClaimsMock.mockResolvedValueOnce({
    valid: true,
    pending: false,
    journals: [{ domain: 'image-workspace', payload: { aggregateId: 'unrelated' } }],
  });
  await deleteMediaLibraryAsset(entry.id);
  expect(dbMocks.readClaimsMock).toHaveBeenCalledWith(
    expect.objectContaining({ id: entry.id, source: entry.source }),
    expect.any(Object)
  );
  expect(dbMocks.deleteCascadeMock).toHaveBeenCalledWith(entry.id, [], expect.any(Object), false, {
    onCommitted: expect.any(Function),
  });
  expect(dbMocks.listReadyJournalsMock).not.toHaveBeenCalled();
});

it('refuses invalid claim bindings without mutating the Library root', async () => {
  dbMocks.getMock.mockResolvedValueOnce(createMediaEntry());
  dbMocks.readClaimsMock.mockResolvedValueOnce({ valid: false, pending: false, journals: [] });
  await expect(deleteMediaLibraryAsset('recording:rec-1')).rejects.toMatchObject({
    cause: expect.objectContaining({ reason: 'pending-publication' }),
  });
  expect(dbMocks.deleteCascadeMock).not.toHaveBeenCalled();
  expect(dbMocks.objectStoreDeleteMock).not.toHaveBeenCalled();
});

it('removes recording-bound cached pixels before committing permanent deletion', async () => {
  const entry = createMediaEntry();
  dbMocks.getMock.mockResolvedValue(entry);
  await deleteMediaLibraryAsset(entry.id);
  expect(dbMocks.deleteCacheMock).toHaveBeenCalledWith(entry.id);
  expect(dbMocks.deleteCacheMock.mock.invocationCallOrder[0]).toBeLessThan(
    dbMocks.deleteCascadeMock.mock.invocationCallOrder[0]!
  );
});

it('keeps the source if its cached exported pixels cannot be erased, then permits retry', async () => {
  const entry = createMediaEntry();
  dbMocks.getMock.mockResolvedValue(entry);
  dbMocks.deleteCacheMock.mockRejectedValueOnce(new Error('cache unavailable'));
  await expect(deleteMediaLibraryAsset(entry.id)).rejects.toMatchObject({
    stage: 'linked-source-cleanup',
  });
  expect(dbMocks.deleteCascadeMock).not.toHaveBeenCalled();
  await deleteMediaLibraryAsset(entry.id);
  expect(dbMocks.deleteCascadeMock).toHaveBeenCalledOnce();
});

it('erases checkpoint dependencies before confirmed purge of an auxiliary image in another review', async () => {
  const entry = createMediaEntry({
    id: 'project-asset:watermark',
    kind: 'image',
    mimeType: 'image/png',
    source: { kind: 'project-asset', projectAssetId: 'watermark' },
  });
  const usage = [
    { id: 'recording:quick-project:review', kind: 'review' as const, name: 'Edit', primary: false },
  ];
  dbMocks.getMock.mockResolvedValue(entry);
  dbMocks.listMediaAssetProjectUsageMock.mockResolvedValue(usage);
  await deleteMediaLibraryAsset(entry.id, { expectedUsage: usage });
  expect(dbMocks.deleteCacheMock).toHaveBeenCalledWith(entry.id);
  expect(dbMocks.deleteCacheMock.mock.invocationCallOrder[0]).toBeLessThan(
    dbMocks.deleteCascadeMock.mock.invocationCallOrder[0]!
  );
});
