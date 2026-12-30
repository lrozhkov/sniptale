import { afterEach, describe, expect, it, vi } from 'vitest';
import { setImmediate } from 'node:timers/promises';

const {
  readRemoteCardsMock,
  createGalleryItemsMock,
  getStorageEstimateInfoMock,
  readMediaLibraryCatalogMock,
  listVideoProjectsMock,
  listScenarioExportRecordsByProjectMock,
  listCommittedScenarioCatalogueMock,
  loadSettingsMock,
  listAggregatePresentationsMock,
  listImageWorkspaceProjectSummariesMock,
  backfillScenarioLibraryAssetsMock,
  cleanupDraftsMock,
  repairTemporaryProjectLifecyclesMock,
} = vi.hoisted(() => ({
  readRemoteCardsMock: vi.fn(),
  createGalleryItemsMock: vi.fn(),
  getStorageEstimateInfoMock: vi.fn(),
  readMediaLibraryCatalogMock: vi.fn(),
  listVideoProjectsMock: vi.fn(),
  listScenarioExportRecordsByProjectMock: vi.fn().mockResolvedValue(new Map()),
  listCommittedScenarioCatalogueMock: vi.fn(),
  loadSettingsMock: vi.fn(),
  listAggregatePresentationsMock: vi.fn().mockResolvedValue([]),
  listImageWorkspaceProjectSummariesMock: vi.fn().mockResolvedValue([]),
  backfillScenarioLibraryAssetsMock: vi.fn().mockResolvedValue(0),
  cleanupDraftsMock: vi.fn().mockResolvedValue({ deletedCount: 0, deletedIds: [] }),
  repairTemporaryProjectLifecyclesMock: vi.fn().mockResolvedValue(0),
}));

vi.mock('../../workflows/sync-transfer/catalog-view', () => ({
  readPersistedSyncCatalogCards: readRemoteCardsMock,
}));
afterEach(() => vi.unstubAllGlobals());

vi.mock('../../composition/persistence/review-workspaces/summaries', () => ({
  listVideoWorkspaceSummaries: vi.fn().mockResolvedValue([]),
}));

vi.mock('../../composition/persistence/image-workspaces/read', () => ({
  listImageWorkspaceProjectSummaries: listImageWorkspaceProjectSummariesMock,
}));

vi.mock('../../composition/persistence/library-lifecycle/project-retention', () => ({
  repairTemporaryProjectLifecycles: repairTemporaryProjectLifecyclesMock,
}));

vi.mock('../../composition/persistence/library-lifecycle/cleanup', () => ({
  cleanupDrafts: cleanupDraftsMock,
}));

vi.mock('../../composition/persistence/scenario/library-publication', () => ({
  backfillScenarioLibraryAssets: backfillScenarioLibraryAssetsMock,
}));

vi.mock('../../composition/persistence/aggregate-presentations', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../composition/persistence/aggregate-presentations')
  >()),
  listAggregatePresentations: listAggregatePresentationsMock,
}));

vi.mock('../../composition/persistence/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/settings')>()),
  loadSettings: loadSettingsMock,
}));

vi.mock('../../composition/persistence/media-library/index.library.ts', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../composition/persistence/media-library/index.library.ts')
  >()),
  readMediaLibraryCatalog: readMediaLibraryCatalogMock,
}));

vi.mock('../../composition/persistence/projects/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/projects/index')>()),
  listVideoProjects: listVideoProjectsMock,
}));

vi.mock(
  '../../composition/persistence/scenario/store/project-records/exports',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../composition/persistence/scenario/store/project-records/exports')
    >()),
    listScenarioExportRecordsByProject: listScenarioExportRecordsByProjectMock,
  })
);

vi.mock('../../composition/persistence/scenario/projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/scenario/projects')>()),
  listCommittedScenarioCatalogue: listCommittedScenarioCatalogueMock,
}));

vi.mock('../../features/media-hub/storage-capacity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/media-hub/storage-capacity')>()),
  getStorageEstimateInfo: getStorageEstimateInfoMock,
}));

vi.mock('./items', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./items')>()),
  createGalleryItems: createGalleryItemsMock,
}));

import { loadGalleryLibrarySnapshot } from './snapshot';

describe('loadGalleryLibrarySnapshot', () => {
  it('skips a retired refresh waiting to start behind a direct local-only snapshot', async () => {
    vi.clearAllMocks();
    const heldMedia = Promise.withResolvers<{ mediaItems: []; thumbnailIds: Set<string> }>();
    const emptyMedia = { mediaItems: [] as [], thumbnailIds: new Set<string>() };
    readMediaLibraryCatalogMock
      .mockResolvedValue(emptyMedia)
      .mockReturnValueOnce(heldMedia.promise);
    listVideoProjectsMock.mockResolvedValue([]);
    listCommittedScenarioCatalogueMock.mockResolvedValue([]);
    readRemoteCardsMock.mockResolvedValue([]);
    createGalleryItemsMock.mockReturnValue([]);
    loadSettingsMock.mockResolvedValue(null);
    getStorageEstimateInfoMock.mockResolvedValue(null);

    const direct = loadGalleryLibrarySnapshot({ includeRemote: false });
    await vi.waitFor(() => expect(readMediaLibraryCatalogMock).toHaveBeenCalledTimes(1));
    const controller = new AbortController();
    const pending = loadGalleryLibrarySnapshot({ signal: controller.signal });
    const retired = pending.catch((error: unknown) => error);
    controller.abort();
    const active = loadGalleryLibrarySnapshot();
    heldMedia.resolve(emptyMedia);
    try {
      await Promise.all([direct, active]);
      await expect(retired).resolves.toBe(controller.signal.reason);
      expect(readMediaLibraryCatalogMock).toHaveBeenCalledTimes(2);
      expect(readRemoteCardsMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.clearAllMocks();
    }
  });

  it('drains a failed catalog read before admitting a direct local-only snapshot', async () => {
    vi.clearAllMocks();
    const heldMedia = Promise.withResolvers<{ mediaItems: []; thumbnailIds: Set<string> }>();
    const video = Promise.withResolvers<[]>();
    const emptyMedia = { mediaItems: [] as [], thumbnailIds: new Set<string>() };
    const error = new Error('Catalog read failed');
    readMediaLibraryCatalogMock
      .mockResolvedValue(emptyMedia)
      .mockReturnValueOnce(heldMedia.promise);
    listVideoProjectsMock.mockResolvedValue([]).mockReturnValueOnce(video.promise);
    listCommittedScenarioCatalogueMock.mockResolvedValue([]);
    readRemoteCardsMock.mockResolvedValue([]);
    createGalleryItemsMock.mockReturnValue([]);
    loadSettingsMock.mockResolvedValue(null);
    getStorageEstimateInfoMock.mockResolvedValue(null);

    const failed = vi.fn();
    const first = loadGalleryLibrarySnapshot().catch(failed);
    await vi.waitFor(() => expect(listVideoProjectsMock).toHaveBeenCalledTimes(1));
    const localOnly = loadGalleryLibrarySnapshot({ includeRemote: false });
    video.reject(error);
    try {
      await setImmediate();
      expect(failed).not.toHaveBeenCalled();
      expect(readMediaLibraryCatalogMock).toHaveBeenCalledTimes(1);
      heldMedia.resolve(emptyMedia);
      await first;
      await expect(localOnly).resolves.toMatchObject({ nextItems: [] });
      expect(failed).toHaveBeenCalledExactlyOnceWith(error);
      expect(readRemoteCardsMock).toHaveBeenCalledTimes(1);
      expect(readMediaLibraryCatalogMock).toHaveBeenCalledTimes(2);
    } finally {
      heldMedia.resolve(emptyMedia);
      await Promise.all([first, localOnly]);
      vi.clearAllMocks();
    }
  });

  it('loads committed gallery items without global repair or cleanup', async () => {
    const mediaItems = [{ id: 'asset-1' }];
    const scenarioProjects = [
      { id: 'project-1', name: 'Scenario', createdAt: 1, updatedAt: 2 },
      { id: 'project-2', name: 'Other', createdAt: 3, updatedAt: 4 },
    ];
    const scenarioExports = [
      { id: 'export-1', projectId: 'project-1' },
      { id: 'export-2', projectId: 'project-2' },
    ];
    const videoProjects = [{ id: 'video-project-1', name: 'Video', createdAt: 3, updatedAt: 4 }];
    const thumbnailIds = new Set(['asset-1', 'scenario-export:export-1']);
    const nextItems = [{ id: 'asset-1' }, { id: 'scenario:project-1' }];
    const estimate = { quota: 20, usage: 10 };

    readMediaLibraryCatalogMock.mockResolvedValue({ mediaItems, thumbnailIds });
    listVideoProjectsMock.mockResolvedValue(videoProjects);
    listCommittedScenarioCatalogueMock.mockResolvedValue(scenarioProjects);
    listScenarioExportRecordsByProjectMock.mockImplementation(
      async (ids: string[]) =>
        new Map(ids.map((id) => [id, scenarioExports.filter((entry) => entry.projectId === id)]))
    );
    getStorageEstimateInfoMock.mockResolvedValue(estimate);
    createGalleryItemsMock.mockReturnValue(nextItems);
    loadSettingsMock.mockResolvedValue({
      localStoragePolicy: {
        cleanupEnabled: true,
        defaultDestination: 'temporary',
        draftRetentionDays: 30,
        videoDraftRetentionDays: 7,
      },
    });

    const snapshot = await loadGalleryLibrarySnapshot();
    expect(snapshot.nextItems).toEqual(nextItems);
    await expect(snapshot.estimate).resolves.toEqual(estimate);
    expect(repairTemporaryProjectLifecyclesMock).not.toHaveBeenCalled();
    expect(backfillScenarioLibraryAssetsMock).not.toHaveBeenCalled();
    expect(cleanupDraftsMock).not.toHaveBeenCalled();
    expect(readMediaLibraryCatalogMock).toHaveBeenCalledTimes(1);
    expect(listVideoProjectsMock).toHaveBeenCalledTimes(1);
    expect(listCommittedScenarioCatalogueMock).toHaveBeenCalledExactlyOnceWith();
    expect(listScenarioExportRecordsByProjectMock).toHaveBeenCalledExactlyOnceWith([
      'project-1',
      'project-2',
    ]);
    expect(getStorageEstimateInfoMock).toHaveBeenCalledTimes(1);
    expect(createGalleryItemsMock).toHaveBeenCalledWith({
      mediaItems,
      imageProjects: [],
      presentations: [],
      quickEditProjects: [],
      scenarioExportsByProjectId: new Map([
        ['project-1', [scenarioExports[0]]],
        ['project-2', [scenarioExports[1]]],
      ]),
      scenarioProjects,
      thumbnailIds,
      videoProjects,
    });
  });

  it('retries a failed Scenario export catalogue through the same snapshot queue', async () => {
    const failure = new DOMException('Export catalogue failed', 'UnknownError');
    listCommittedScenarioCatalogueMock.mockResolvedValueOnce([{ id: 'project-1' }]);
    listScenarioExportRecordsByProjectMock.mockRejectedValueOnce(failure);
    const failed = loadGalleryLibrarySnapshot();
    const retried = loadGalleryLibrarySnapshot({ includeRemote: false });
    await expect(failed).rejects.toBe(failure);
    await expect(retried).resolves.toHaveProperty('nextItems');
  });

  it('forwards the snapshot signal to the Image project catalogue and settles the queue on abort', async () => {
    vi.clearAllMocks();
    const emptyMedia = { mediaItems: [] as [], thumbnailIds: new Set<string>() };
    readMediaLibraryCatalogMock.mockResolvedValue(emptyMedia);
    listVideoProjectsMock.mockResolvedValue([]);
    listCommittedScenarioCatalogueMock.mockResolvedValue([]);
    readRemoteCardsMock.mockResolvedValue([]);
    createGalleryItemsMock.mockReturnValue([]);
    loadSettingsMock.mockResolvedValue(null);
    getStorageEstimateInfoMock.mockResolvedValue(null);

    const controller = new AbortController();
    const abortError = new DOMException('Aborted', 'AbortError');
    listImageWorkspaceProjectSummariesMock.mockImplementationOnce(
      async (options?: { signal?: AbortSignal }) => {
        expect(options?.signal).toBe(controller.signal);
        controller.abort(abortError);
        throw controller.signal.reason;
      }
    );

    const cancelled = loadGalleryLibrarySnapshot({
      includeRemote: false,
      signal: controller.signal,
    });
    const next = loadGalleryLibrarySnapshot({ includeRemote: false });

    await expect(cancelled).rejects.toBe(abortError);
    await expect(next).resolves.toMatchObject({ nextItems: [] });
    expect(listImageWorkspaceProjectSummariesMock).toHaveBeenCalledTimes(2);
    expect(listImageWorkspaceProjectSummariesMock).toHaveBeenNthCalledWith(1, {
      signal: controller.signal,
    });
    expect(listImageWorkspaceProjectSummariesMock).toHaveBeenNthCalledWith(2, undefined);
    expect(createGalleryItemsMock).toHaveBeenCalledTimes(1);
  });

  it('computes separate expiration dates for ordinary and recording drafts', async () => {
    readMediaLibraryCatalogMock.mockResolvedValue({ mediaItems: [], thumbnailIds: new Set() });
    listVideoProjectsMock.mockResolvedValue([]);
    listCommittedScenarioCatalogueMock.mockResolvedValue([]);
    getStorageEstimateInfoMock.mockResolvedValue({ quota: 100, usage: 20 });
    loadSettingsMock.mockResolvedValue({
      localStoragePolicy: {
        cleanupEnabled: true,
        defaultDestination: 'temporary',
        draftRetentionDays: 30,
        videoDraftRetentionDays: 7,
      },
    });
    createGalleryItemsMock.mockReturnValue([
      {
        id: 'image-1',
        lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 1_000 },
        source: { kind: 'screenshot' },
        type: 'media',
      },
      {
        id: 'video-1',
        lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 2_000 },
        source: { kind: 'recording', recordingId: 'recording-1' },
        type: 'media',
      },
      {
        id: 'library-1',
        lifecycle: { savedAt: 3_000, storageClass: 'library', updatedAt: 3_000 },
        source: { kind: 'screenshot' },
        type: 'media',
      },
    ]);

    const result = await loadGalleryLibrarySnapshot();
    expect(result.nextItems).toEqual([
      expect.objectContaining({ expiresAt: 1_000 + 30 * 24 * 60 * 60 * 1_000 }),
      expect.objectContaining({ expiresAt: 2_000 + 7 * 24 * 60 * 60 * 1_000 }),
      expect.objectContaining({ id: 'library-1' }),
    ]);
  });

  it('does not delete drafts under default retention when settings cannot be read', async () => {
    cleanupDraftsMock.mockClear();
    repairTemporaryProjectLifecyclesMock.mockClear();
    loadSettingsMock.mockRejectedValueOnce(new Error('settings unavailable'));
    readMediaLibraryCatalogMock.mockResolvedValue({ mediaItems: [], thumbnailIds: new Set() });
    listVideoProjectsMock.mockResolvedValue([]);
    listCommittedScenarioCatalogueMock.mockResolvedValue([]);
    getStorageEstimateInfoMock.mockResolvedValue({ quota: 100, usage: 20 });
    createGalleryItemsMock.mockReturnValue([]);

    await expect(loadGalleryLibrarySnapshot()).resolves.toMatchObject({ nextItems: [] });
    expect(repairTemporaryProjectLifecyclesMock).not.toHaveBeenCalled();
    expect(cleanupDraftsMock).not.toHaveBeenCalled();
  });

  it('lists committed projects independently of unavailable lifecycle maintenance', async () => {
    listVideoProjectsMock.mockClear();
    repairTemporaryProjectLifecyclesMock.mockRejectedValueOnce(new Error('repair unavailable'));
    await expect(loadGalleryLibrarySnapshot()).resolves.toHaveProperty('nextItems');
    expect(listVideoProjectsMock).toHaveBeenCalled();
  });

  it('still shows library items when draft maintenance is blocked by an image journal', async () => {
    const mediaItems = [{ id: 'image-1' }];
    const nextItems = [{ id: 'image-1' }];
    loadSettingsMock.mockResolvedValueOnce({
      localStoragePolicy: {
        cleanupEnabled: true,
        defaultDestination: 'temporary',
        draftRetentionDays: 30,
        videoDraftRetentionDays: 7,
      },
    });
    cleanupDraftsMock.mockRejectedValueOnce(new Error('image journal collision'));
    readMediaLibraryCatalogMock.mockResolvedValue({ mediaItems, thumbnailIds: new Set() });
    listVideoProjectsMock.mockResolvedValue([]);
    listCommittedScenarioCatalogueMock.mockResolvedValue([]);
    getStorageEstimateInfoMock.mockResolvedValue({ quota: 100, usage: 20 });
    createGalleryItemsMock.mockReturnValue(nextItems);

    await expect(loadGalleryLibrarySnapshot()).resolves.toMatchObject({ nextItems });
    expect(readMediaLibraryCatalogMock).toHaveBeenCalledWith({ includeProjectRetained: true });
  });
});

it('returns library items while the storage estimate remains pending', async () => {
  getStorageEstimateInfoMock.mockReturnValueOnce(new Promise(() => undefined));
  const snapshot = await loadGalleryLibrarySnapshot();
  expect(snapshot.nextItems).toBeDefined();
});

it('loads one remote display snapshot and preserves native items when the remote cache fails', async () => {
  vi.stubGlobal('__SNIPTALE_SECURITY_E2E__', true);
  createGalleryItemsMock.mockReturnValue([]);
  listCommittedScenarioCatalogueMock.mockResolvedValue([]);
  readRemoteCardsMock.mockResolvedValueOnce([
    {
      source: 'remote',
      label: 'Remote',
      tags: [],
      kind: 'image',
      mimeType: 'image/png',
      size: 10,
      createdAt: 1,
      updatedAt: 2,
      conflict: false,
      unavailable: false,
      deleted: false,
      selection: {
        rootKind: 'media',
        rootId: 'remote',
        operationId: 'operation',
        sourceDigest: 'a'.repeat(64),
      },
    },
  ]);
  const snapshot = await loadGalleryLibrarySnapshot();
  expect(snapshot.nextItems).toHaveLength(1);
  expect(snapshot.nextItems[0]?.type).toBe('remote-root');
  expect(readRemoteCardsMock).toHaveBeenCalledWith(expect.any(Function));
  const previous = snapshot.nextItems;
  readRemoteCardsMock.mockImplementationOnce(async (unavailable: (at: number) => void) => {
    unavailable(123);
    return previous.map((item) => (item.type === 'remote-root' ? item.remote : null));
  });
  await expect(loadGalleryLibrarySnapshot()).resolves.toMatchObject({
    nextItems: previous,
    remoteUnavailable: true,
    remoteCheckedAt: 123,
  });
  readRemoteCardsMock.mockRejectedValueOnce(new Error('cache failure'));
  await expect(loadGalleryLibrarySnapshot()).resolves.toMatchObject({
    nextItems: [],
    remoteUnavailable: true,
  });
});

it('merges only an exactly materialized remote root with its existing native Library item', async () => {
  vi.stubGlobal('__SNIPTALE_SECURITY_E2E__', true);
  const local = { type: 'media', id: 'local-root', entityId: 'root', filename: 'Shared title' };
  const card = {
    source: 'remote',
    label: 'Shared title',
    tags: [],
    kind: 'image',
    mimeType: 'image/png',
    size: 10,
    createdAt: 1,
    updatedAt: 2,
    conflict: false,
    unavailable: false,
    deleted: false,
    materialized: true,
    selection: {
      rootKind: 'media',
      rootId: 'root',
      operationId: 'operation',
      sourceDigest: 'a'.repeat(64),
    },
  };
  createGalleryItemsMock.mockReturnValue([local]);
  listCommittedScenarioCatalogueMock.mockResolvedValue([]);
  readRemoteCardsMock.mockResolvedValueOnce([card]);
  expect((await loadGalleryLibrarySnapshot()).nextItems).toEqual([local]);

  readRemoteCardsMock.mockResolvedValueOnce([{ ...card, materialized: undefined }]);
  expect((await loadGalleryLibrarySnapshot()).nextItems).toHaveLength(2);

  readRemoteCardsMock.mockResolvedValueOnce([
    { ...card, selection: { ...card.selection, rootKind: 'video-review' } },
  ]);
  expect((await loadGalleryLibrarySnapshot()).nextItems).toHaveLength(2);

  createGalleryItemsMock.mockReturnValue([]);
  readRemoteCardsMock.mockResolvedValueOnce([card]);
  expect((await loadGalleryLibrarySnapshot()).nextItems).toHaveLength(1);
});

it('loads the authorized server catalogue without consulting a local library', async () => {
  const read = vi.fn().mockResolvedValue({ estimate: null, nextItems: [{ id: 'one' }] });
  vi.stubGlobal('sniptaleConnectedGallery', { read });
  const result = await loadGalleryLibrarySnapshot();
  expect(read).toHaveBeenCalledWith({ kind: 'library' });
  expect(result.nextItems).toEqual([{ id: 'one' }]);
  expect(await result.estimate).toBeNull();
});

it.each([true, false])(
  'keeps delete/edit choices in the Gallery with deletion first = %s',
  async (first) => {
    readMediaLibraryCatalogMock.mockResolvedValue({ mediaItems: [], thumbnailIds: new Set() });
    listVideoProjectsMock.mockResolvedValue([]);
    listCommittedScenarioCatalogueMock.mockResolvedValue([]);
    getStorageEstimateInfoMock.mockResolvedValue(null);
    loadSettingsMock.mockResolvedValue(null);
    createGalleryItemsMock.mockReturnValue([]);
    const selection = {
      rootKind: 'media',
      rootId: 'original',
      operationId: 'edit',
      sourceDigest: 'a'.repeat(64),
    };
    const edit = { selection, label: 'Edit', deleted: false };
    const deletion = {
      selection: { ...selection, operationId: 'delete' },
      label: 'Deletion',
      deleted: true,
    };
    const versions = first ? [deletion, edit] : [edit, deletion];
    const conflict = {
      source: 'remote',
      label: 'Edit',
      kind: 'image',
      tags: [],
      size: 12,
      mimeType: 'image/png',
      createdAt: 1,
      updatedAt: 2,
      conflict: true,
      unavailable: false,
      deleted: true,
      selection,
      versions,
    };
    readRemoteCardsMock.mockResolvedValueOnce([conflict, { ...conflict, conflict: false }]);
    const { nextItems } = await loadGalleryLibrarySnapshot();
    expect(nextItems).toMatchObject([
      { type: 'remote-root', remote: { conflict: true, versions } },
    ]);
  }
);

it('merges a matching Scenario receipt without hiding an older version or another family', async () => {
  readMediaLibraryCatalogMock.mockResolvedValue({ mediaItems: [], thumbnailIds: new Set() });
  listVideoProjectsMock.mockResolvedValue([]);
  listCommittedScenarioCatalogueMock.mockResolvedValue([]);
  getStorageEstimateInfoMock.mockResolvedValue(null);
  loadSettingsMock.mockResolvedValue(null);
  const local = { id: 'scenario:guide', type: 'scenario', entityId: 'guide' };
  const selection = {
    rootKind: 'scenario-project',
    rootId: 'guide',
    operationId: 'saved',
    sourceDigest: 'a'.repeat(64),
  };
  const card = {
    selection,
    label: 'Guide',
    tags: [],
    kind: 'scenario',
    deleted: false,
    materialized: true,
  };
  createGalleryItemsMock.mockReturnValue([local]);
  readRemoteCardsMock.mockResolvedValueOnce([
    card,
    { ...card, materialized: undefined, selection: { ...selection, operationId: 'older' } },
    { ...card, selection: { ...selection, rootKind: 'media' } },
  ]);
  expect((await loadGalleryLibrarySnapshot()).nextItems).toMatchObject([
    local,
    { remote: { selection: { operationId: 'older' } } },
    { remote: { selection: { rootKind: 'media' } } },
  ]);
});

it('merges a committed child export independently of its project and another export', async () => {
  readMediaLibraryCatalogMock.mockResolvedValue({ mediaItems: [], thumbnailIds: new Set() });
  listVideoProjectsMock.mockResolvedValue([]);
  listCommittedScenarioCatalogueMock.mockResolvedValue([]);
  getStorageEstimateInfoMock.mockResolvedValue(null);
  loadSettingsMock.mockResolvedValue(null);
  const project = { id: 'scenario:guide', type: 'scenario', entityId: 'guide' };
  const child = {
    id: 'scenario-export:a',
    type: 'scenario-export',
    entityId: 'a',
    project: { id: 'guide' },
  };
  const card = {
    source: 'remote',
    kind: 'scenario',
    mimeType: 'text/html',
    label: 'Saved',
    tags: [],
    createdAt: 1,
    updatedAt: 1,
    size: 12,
    materialized: true,
    unavailable: false,
    deleted: false,
    conflict: false,
    selection: {
      rootKind: 'scenario-project',
      rootId: 'guide',
      operationId: 'saved',
      sourceDigest: 'a'.repeat(64),
    },
  };
  createGalleryItemsMock.mockReturnValue([project, child]);
  readRemoteCardsMock.mockResolvedValueOnce([
    card,
    ...['a', 'b'].map((id) => ({
      ...card,
      scenarioExport: { id, format: 'html', projectId: 'guide' },
    })),
  ]);
  expect((await loadGalleryLibrarySnapshot()).nextItems).toMatchObject([
    project,
    child,
    { remote: { scenarioExport: { id: 'b' } } },
  ]);
});
