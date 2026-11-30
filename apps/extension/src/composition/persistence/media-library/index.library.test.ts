import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setImmediate } from 'node:timers/promises';
import type { MediaLibraryEntry, MediaThumbnailEntry } from './contracts';
import type { ProjectAssetEntry, ProjectExportEntry } from '../projects/contracts';
import type { RecordingEntry } from '../recordings/contracts';
import { createVideoProject } from '../projects/index.test-support';
import { createLibraryLifecycle } from '../library-lifecycle/contracts';

const dbMocks = vi.hoisted(() => ({
  backfillScenarioLibraryAssetsMock: vi.fn(async () => 0),
  deleteProjectAssetMock: vi.fn(),
  deleteProjectExportMock: vi.fn(),
  deleteRecordingMock: vi.fn(),
  getAllKeysMock: vi.fn(),
  getAllMock: vi.fn(),
  getMock: vi.fn(),
  getProjectAssetMock: vi.fn(),
  getProjectExportMock: vi.fn(),
  getRecordingMock: vi.fn(),
  initDBMock: vi.fn(),
  listAllProjectExportsMock: vi.fn(),
  listProjectAssetsMock: vi.fn(),
  listVideoProjectReadResultsMock: vi.fn(),
  listMediaAssetProjectUsageMock: vi.fn(async () => []),
  listRecordingsMock: vi.fn(),
  objectStoreDeleteMock: vi.fn(),
  putMock: vi.fn(),
  txDeleteMock: vi.fn(),
  txPutMock: vi.fn(),
}));
vi.mock('../scenario/library-publication', () => ({
  backfillScenarioLibraryAssets: dbMocks.backfillScenarioLibraryAssetsMock,
}));
vi.mock('./usage', () => ({
  listMediaAssetProjectUsage: dbMocks.listMediaAssetProjectUsageMock,
}));
vi.mock('../infrastructure/indexed-db/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infrastructure/indexed-db/core')>()),
  MEDIA_LIBRARY_STORE: 'media_library',
  THUMBNAILS_STORE: 'thumbnails',
  initDB: dbMocks.initDBMock,
}));
vi.mock('../projects/index', async (importOriginal) => ({
  ...(await importOriginal()),
  deleteProjectAsset: dbMocks.deleteProjectAssetMock,
  deleteProjectExport: dbMocks.deleteProjectExportMock,
  getProjectAsset: dbMocks.getProjectAssetMock,
  getProjectExport: dbMocks.getProjectExportMock,
  listAllProjectExports: dbMocks.listAllProjectExportsMock,
  listProjectAssets: dbMocks.listProjectAssetsMock,
  listVideoProjectReadResults: dbMocks.listVideoProjectReadResultsMock,
}));
vi.mock('../recordings/index', async (importOriginal) => ({
  ...(await importOriginal()),
  deleteRecording: dbMocks.deleteRecordingMock,
  getRecording: dbMocks.getRecordingMock,
  listRecordings: dbMocks.listRecordingsMock,
}));
vi.mock('../web-snapshots', async (importOriginal) => ({
  ...(await importOriginal()),
  deleteWebSnapshotMediaAsset: vi.fn(),
  getWebSnapshotRecord: vi.fn(),
}));
function createRecording(id: string): RecordingEntry {
  return {
    assetId: `asset-${id}`,
    id,
    file: new File([id], `${id}.webm`, { type: 'video/webm' }),
    filename: `${id}.webm`,
    createdAt: id === 'rec-1' ? 100 : 200,
    mimeType: 'video/webm',
    size: 10,
  };
}
function createProjectExport(id: string, assetId: string): ProjectExportEntry {
  return {
    assetId,
    id,
    projectId: 'project-1',
    filename: `${id}.webm`,
    createdAt: 300,
    size: 12,
    duration: 40,
    width: 1920,
    height: 1080,
    fps: 30,
  };
}
function createProjectAsset(
  id: string,
  filename = `${id}.png`
): ProjectAssetEntry & { filename: string } {
  return {
    assetId: `object-${id}`,
    id,
    mimeType: 'image/png',
    createdAt: 400,
    size: 8,
    filename,
  };
}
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
function createThumbnail(assetId: string): MediaThumbnailEntry {
  return {
    assetId,
    blob: new Blob([assetId], { type: 'image/png' }),
    createdAt: 1,
    updatedAt: 1,
    width: 120,
    height: 90,
  };
}
function createDb() {
  return {
    get: dbMocks.getMock,
    getAll: dbMocks.getAllMock,
    getAllKeys: dbMocks.getAllKeysMock,
    put: dbMocks.putMock,
    transaction: vi.fn(() => ({
      done: Promise.resolve(),
      objectStore: vi.fn((storeName: string) => ({
        getAll: dbMocks.getAllMock,
        delete: storeName === 'thumbnails' ? dbMocks.objectStoreDeleteMock : dbMocks.txDeleteMock,
        put: dbMocks.txPutMock,
      })),
    })),
  };
}
function resetMediaLibraryDbMocks() {
  vi.clearAllMocks();
  dbMocks.initDBMock.mockResolvedValue(createDb());
  dbMocks.listRecordingsMock.mockResolvedValue([]);
  dbMocks.listAllProjectExportsMock.mockResolvedValue([]);
  dbMocks.listProjectAssetsMock.mockResolvedValue([]);
  dbMocks.listVideoProjectReadResultsMock.mockResolvedValue([]);
}
async function importMediaLibraryModule() {
  vi.resetModules();
  return import('./index.library.ts');
}

function installLegacyMediaLibrarySourceMocks() {
  const recordingA = createRecording('rec-1');
  const recordingB = createRecording('rec-2');
  const projectExport = createProjectExport('exp-1', 'rec-2');
  const projectAsset = createProjectAsset('asset-1', 'custom-name.png');
  const unreferencedAsset = createProjectAsset('asset-2');
  const missingLegacyMirror = createProjectAsset('asset-3');
  dbMocks.listRecordingsMock.mockResolvedValue([recordingA, recordingB]);
  dbMocks.listAllProjectExportsMock.mockResolvedValue([projectExport]);
  dbMocks.listProjectAssetsMock.mockResolvedValue([
    projectAsset,
    unreferencedAsset,
    missingLegacyMirror,
  ]);
  dbMocks.getAllMock.mockResolvedValueOnce([
    createMediaEntry({
      id: 'recording:rec-1',
      filename: 'renamed.webm',
      originalFilename: 'rec-1.webm',
    }),
    createMediaEntry({
      id: 'export:stale-export',
      kind: 'export',
      source: {
        kind: 'project-export',
        exportId: 'stale-export',
        projectId: 'project-1',
      },
    }),
    createMediaEntry({
      id: 'project-asset:asset-1',
      lifecycle: createLibraryLifecycle('library', 410),
      source: { kind: 'project-asset', projectAssetId: 'asset-1' },
    }),
    createMediaEntry({
      id: 'project-asset:asset-2',
      lifecycle: createLibraryLifecycle('library', 420),
      source: { kind: 'project-asset', projectAssetId: 'asset-2' },
    }),
  ]);
}

function expectLegacyMediaLibrarySyncWrites() {
  expect(dbMocks.txDeleteMock).not.toHaveBeenCalledWith('export:stale-export');
  expect(dbMocks.txPutMock).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'recording:rec-1', filename: 'renamed.webm' })
  );
  expect(dbMocks.txPutMock).toHaveBeenCalledWith(
    expect.objectContaining({
      id: 'export:exp-1',
      source: {
        kind: 'project-export',
        exportId: 'exp-1',
        projectId: 'project-1',
      },
    })
  );
  expect(dbMocks.txPutMock).toHaveBeenCalledWith(
    expect.objectContaining({
      id: 'project-asset:asset-1',
      filename: 'custom-name.png',
      lifecycle: createLibraryLifecycle('library', 410),
    })
  );
  expect(dbMocks.txPutMock).toHaveBeenCalledWith(
    expect.objectContaining({
      id: 'project-asset:asset-2',
      lifecycle: createLibraryLifecycle('library', 420),
    })
  );
  expect(dbMocks.txPutMock).not.toHaveBeenCalledWith(
    expect.objectContaining({
      id: 'project-asset:asset-3',
      lifecycle: createLibraryLifecycle('library', 400),
    })
  );
}

async function verifySyncLegacyMediaLibraryFlow() {
  installLegacyMediaLibrarySourceMocks();
  dbMocks.listVideoProjectReadResultsMock.mockResolvedValue([
    { status: 'notFound' },
    { project: createVideoProject(), status: 'ready' },
  ]);

  const { syncLegacyMediaLibrary } = await importMediaLibraryModule();
  await syncLegacyMediaLibrary();

  expectLegacyMediaLibrarySyncWrites();
  expect(dbMocks.txDeleteMock).not.toHaveBeenCalledWith('export:stale-export');
  expect(dbMocks.objectStoreDeleteMock).not.toHaveBeenCalledWith('export:stale-export');
  expect(dbMocks.txDeleteMock).not.toHaveBeenCalledWith('project-asset:asset-1');
  expect(dbMocks.txDeleteMock).not.toHaveBeenCalledWith('project-asset:asset-2');
}

async function verifyListMediaLibraryFlow() {
  const olderEntry = createMediaEntry({ id: 'recording:older', createdAt: 100, updatedAt: 100 });
  const newerEntry = createMediaEntry({
    id: 'recording:newer',
    createdAt: 200,
    updatedAt: 200,
    blob: new Blob(['raw']),
  });
  const retained = {
    ...createMediaEntry({ id: 'recording:retained', createdAt: 300, updatedAt: 300 }),
    savedIndependently: false,
  };

  dbMocks.getAllMock.mockResolvedValue([olderEntry, newerEntry, retained]);
  dbMocks.getAllKeysMock.mockResolvedValue([createThumbnail('recording:newer').assetId]);

  const { listMediaLibrary, readMediaLibraryCatalog } = await importMediaLibraryModule();
  await expect(listMediaLibrary()).resolves.toEqual([
    expect.objectContaining({ id: 'recording:newer', hasThumbnail: true }),
    expect.objectContaining({ id: 'recording:older', hasThumbnail: false }),
  ]);
  await expect(listMediaLibrary({ includeProjectRetained: true })).resolves.toEqual([
    expect.objectContaining({ id: retained.id, savedIndependently: false }),
    expect.objectContaining({ id: newerEntry.id }),
    expect.objectContaining({ id: olderEntry.id }),
  ]);
  dbMocks.getAllKeysMock.mockClear();
  dbMocks.getAllKeysMock.mockResolvedValue([newerEntry.id, 'scenario-export:outside-media']);
  await expect(readMediaLibraryCatalog()).resolves.toEqual({
    mediaItems: [
      expect.objectContaining({ id: newerEntry.id, hasThumbnail: true }),
      expect.objectContaining({ id: olderEntry.id, hasThumbnail: false }),
    ],
    thumbnailIds: new Set([newerEntry.id, 'scenario-export:outside-media']),
  });
  expect(dbMocks.getAllKeysMock).toHaveBeenCalledExactlyOnceWith('thumbnails');
  [
    dbMocks.listRecordingsMock,
    dbMocks.listAllProjectExportsMock,
    dbMocks.listProjectAssetsMock,
  ].forEach((mock) => expect(mock).not.toHaveBeenCalled());
}

async function verifyGetMediaAssetBlobFlow() {
  const { getMediaAssetBlob } = await importMediaLibraryModule();
  const screenshotBlob = new Blob(['screenshot'], { type: 'image/png' });
  const recordingBlob = new Blob(['recording'], { type: 'video/webm' });
  const projectAssetBlob = new Blob(['asset'], { type: 'image/png' });

  dbMocks.getMock
    .mockResolvedValueOnce(
      createMediaEntry({ source: { kind: 'screenshot' }, blob: screenshotBlob })
    )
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
      createMediaEntry({ source: { kind: 'project-asset', projectAssetId: 'asset-missing' } })
    )
    .mockResolvedValueOnce(
      createMediaEntry({ source: { kind: 'project-asset', projectAssetId: 'asset-unavailable' } })
    )
    .mockResolvedValueOnce(undefined);
  dbMocks.getRecordingMock.mockResolvedValueOnce({ file: recordingBlob });
  dbMocks.getProjectExportMock.mockResolvedValueOnce({ file: recordingBlob });
  dbMocks.getProjectAssetMock.mockResolvedValueOnce({
    entry: { file: projectAssetBlob },
    status: 'ready',
  });
  dbMocks.getProjectAssetMock.mockResolvedValueOnce({ status: 'not-found' }).mockResolvedValueOnce({
    reason: 'asset-file-unavailable',
    status: 'unavailable',
  });

  await expect(getMediaAssetBlob('screenshot')).resolves.toBe(screenshotBlob);
  await expect(getMediaAssetBlob('recording')).resolves.toBe(recordingBlob);
  await expect(getMediaAssetBlob('export')).resolves.toBe(recordingBlob);
  await expect(getMediaAssetBlob('asset')).resolves.toBe(projectAssetBlob);
  await expect(getMediaAssetBlob('asset-missing')).resolves.toBeUndefined();
  await expect(getMediaAssetBlob('asset-unavailable')).rejects.toThrow(
    'Project asset asset-unavailable unavailable.'
  );
  await expect(getMediaAssetBlob('missing')).resolves.toBeUndefined();
}

const mediaLibraryDbCases = [
  [
    'syncs legacy media library entries across recordings, exports, and assets',
    verifySyncLegacyMediaLibraryFlow,
  ],
  [
    'lists media library items with thumbnail state and newest-first ordering',
    verifyListMediaLibraryFlow,
  ],
  [
    'resolves media blobs for screenshots, recordings, exports, and project assets',
    verifyGetMediaAssetBlobFlow,
  ],
] as const;

describe('media-library-db.library', () => {
  beforeEach(resetMediaLibraryDbMocks);
  mediaLibraryDbCases.forEach(([title, testCase]) => it(title, testCase));

  it('forwards diagnostic reads to recording, export and project asset source owners', async () => {
    const { getMediaAssetBlob } = await importMediaLibraryModule();
    dbMocks.getMock
      .mockResolvedValueOnce(createMediaEntry({ source: { kind: 'recording', recordingId: 'r' } }))
      .mockResolvedValueOnce(
        createMediaEntry({ source: { kind: 'project-export', exportId: 'e', projectId: 'p' } })
      )
      .mockResolvedValueOnce(
        createMediaEntry({ source: { kind: 'project-asset', projectAssetId: 'a' } })
      );
    const failure = new Error('Object size mismatch');
    dbMocks.getRecordingMock.mockRejectedValueOnce(failure);
    dbMocks.getProjectExportMock.mockRejectedValueOnce(failure);
    dbMocks.getProjectAssetMock.mockRejectedValueOnce(failure);
    const diagnostics = { throwOnUnreadable: true };

    await expect(getMediaAssetBlob('recording', diagnostics)).rejects.toBe(failure);
    await expect(getMediaAssetBlob('export', diagnostics)).rejects.toBe(failure);
    await expect(getMediaAssetBlob('project-asset', diagnostics)).rejects.toBe(failure);
    expect(dbMocks.getRecordingMock).toHaveBeenCalledWith('r', diagnostics);
    expect(dbMocks.getProjectExportMock).toHaveBeenCalledWith('e', diagnostics);
    expect(dbMocks.getProjectAssetMock).toHaveBeenCalledWith('a', diagnostics);
  });

  it('diagnoses an invalid selected media row while treating an absent row as missing', async () => {
    const { getMediaAssetBlob } = await importMediaLibraryModule();
    const options = { throwOnUnreadable: true };
    dbMocks.getMock.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ id: 'image' });
    await expect(getMediaAssetBlob('image', options)).resolves.toBeUndefined();
    await expect(getMediaAssetBlob('image', options)).rejects.toThrow('Media metadata is invalid.');
  });

  it('does not classify an invalid stored asset reference as missing in a diagnostic read', async () => {
    const { getMediaAssetBlob } = await importMediaLibraryModule();
    dbMocks.getMock
      .mockResolvedValueOnce(createMediaEntry({ source: { kind: 'stored-asset', assetId: 'png' } }))
      .mockResolvedValueOnce({ assetId: 'png' });
    await expect(getMediaAssetBlob('image', { throwOnUnreadable: true })).rejects.toThrow(
      'Media asset reference is invalid.'
    );
  });

  it('waits for the thumbnail key request after the media request fails', async () => {
    const { readMediaLibraryCatalog } = await importMediaLibraryModule();
    const thumbnails = Promise.withResolvers<string[]>();
    const error = new Error('Media read failed');
    dbMocks.getAllMock.mockRejectedValueOnce(error);
    dbMocks.getAllKeysMock.mockReturnValueOnce(thumbnails.promise);

    const failed = vi.fn();
    const result = readMediaLibraryCatalog().catch(failed);
    await setImmediate();
    try {
      expect(dbMocks.getAllKeysMock).toHaveBeenCalled();
      expect(failed).not.toHaveBeenCalled();
    } finally {
      thumbnails.resolve([]);
      await result;
    }
    expect(failed).toHaveBeenCalledExactlyOnceWith(error);
  });
});
