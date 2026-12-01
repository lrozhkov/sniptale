import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getAggregatePresentation: vi.fn(),
  getMediaThumbnail: vi.fn(),
  initDB: vi.fn(),
  listAggregatePresentations: vi.fn(),
  listCommittedScenarioTrashHeads: vi.fn(),
  recoverAndListStoredImageWorkspaces: vi.fn(),
  listStoredImageWorkspaces: vi.fn(),
  listMediaLibrary: vi.fn(),
  listTrashedMediaLibrary: vi.fn(),
  listScenarioAssets: vi.fn(),
  listScenarioExportsByProject: vi.fn(),
  listScenarioProjectEntries: vi.fn(),
  listStoredScenarioStepEditorDocuments: vi.fn(),
  listTrashedVideoProjectEntries: vi.fn(),
  listVideoProjectEntries: vi.fn(),
  readCommittedScenarioProjectEntry: vi.fn(),
  readStoredImageWorkspace: vi.fn(),
  runMutation: vi.fn(),
}));

vi.mock('../aggregate-presentations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../aggregate-presentations')>()),
  getAggregatePresentation: mocks.getAggregatePresentation,
  listAggregatePresentations: mocks.listAggregatePresentations,
}));
vi.mock('../image-workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../image-workspaces')>()),
  recoverAndListStoredImageWorkspaces: mocks.recoverAndListStoredImageWorkspaces,
  listStoredImageWorkspaces: mocks.listStoredImageWorkspaces,
}));
vi.mock('../image-workspaces/read', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../image-workspaces/read')>()),
  readStoredImageWorkspace: mocks.readStoredImageWorkspace,
}));
vi.mock('../media-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../media-library')>()),
  getMediaThumbnail: mocks.getMediaThumbnail,
  listMediaLibrary: mocks.listMediaLibrary,
  listTrashedMediaLibrary: mocks.listTrashedMediaLibrary,
}));
vi.mock('../projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../projects')>()),
  listTrashedVideoProjectEntries: mocks.listTrashedVideoProjectEntries,
  listVideoProjectEntries: mocks.listVideoProjectEntries,
}));
vi.mock('../scenario/projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scenario/projects')>()),
  listCommittedScenarioTrashHeads: mocks.listCommittedScenarioTrashHeads,
  listScenarioAssets: mocks.listScenarioAssets,
  listScenarioExportsByProject: mocks.listScenarioExportsByProject,
  listScenarioProjectEntries: mocks.listScenarioProjectEntries,
  readCommittedScenarioProjectEntry: mocks.readCommittedScenarioProjectEntry,
}));
vi.mock('../scenario/editor-documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scenario/editor-documents')>()),
  listStoredScenarioStepEditorDocuments: mocks.listStoredScenarioStepEditorDocuments,
}));
vi.mock('../infrastructure/indexed-db/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: mocks.initDB,
}));
vi.mock('../infrastructure/indexed-db/mutation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infrastructure/indexed-db/mutation')>()),
  runWithIndexedDbMutation: mocks.runMutation,
}));

import { getLibraryStorageUsage, getLibraryTrashStorageBytes } from './usage';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.initDB.mockImplementation(async () => createTargetedAssetDb({}).db);
  mocks.getAggregatePresentation.mockResolvedValue(undefined);
  mocks.listAggregatePresentations.mockResolvedValue([]);
  mocks.listCommittedScenarioTrashHeads.mockResolvedValue([]);
  mocks.getMediaThumbnail.mockResolvedValue(undefined);
  mocks.recoverAndListStoredImageWorkspaces.mockResolvedValue([]);
  mocks.listStoredImageWorkspaces.mockResolvedValue([]);
  mocks.listStoredScenarioStepEditorDocuments.mockResolvedValue([]);
  mocks.listScenarioProjectEntries.mockResolvedValue([]);
  mocks.listScenarioAssets.mockResolvedValue([]);
  mocks.listScenarioExportsByProject.mockResolvedValue(new Map());
  mocks.listTrashedMediaLibrary.mockResolvedValue([]);
  mocks.listTrashedVideoProjectEntries.mockResolvedValue([]);
  mocks.listVideoProjectEntries.mockResolvedValue([]);
  mocks.readCommittedScenarioProjectEntry.mockResolvedValue(undefined);
  mocks.readStoredImageWorkspace.mockResolvedValue(undefined);
});

it.each([
  {
    ownerId: 'recording-usage',
    ownerKind: 'recording',
    source: { kind: 'recording', recordingId: 'recording-usage' },
  },
  {
    ownerId: 'export-usage',
    ownerKind: 'project-export',
    source: { exportId: 'export-usage', kind: 'project-export' },
  },
  {
    ownerId: 'project-asset-usage',
    ownerKind: 'project-asset',
    source: { kind: 'project-asset', projectAssetId: 'project-asset-usage' },
  },
])('uses AssetRef size as the authority for $ownerKind usage', async (fixture) => {
  mocks.listMediaLibrary.mockResolvedValue([
    {
      id: `media:${fixture.ownerId}`,
      size: 999,
      source: fixture.source,
    },
  ]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getAll: vi.fn(async (storeName: string) => {
        if (storeName === 'asset_refs') return [createRef('recording-asset', 17)];
        if (storeName === 'asset_owners') {
          return [
            {
              assetId: 'recording-asset',
              ownerId: fixture.ownerId,
              ownerKind: fixture.ownerKind,
              role: 'body',
            },
          ];
        }
        return [];
      }),
    })
  );

  await expect(getLibraryStorageUsage()).resolves.toEqual({
    draftsBytes: 0,
    libraryBytes: 17,
    trashBytes: 0,
    totalBytes: 17,
  });
});

it('does not fall back to stale media size when durable authority is missing', async () => {
  mocks.listMediaLibrary.mockResolvedValue([
    {
      id: 'recording:missing-authority',
      size: 999,
      source: { kind: 'recording', recordingId: 'missing-authority' },
    },
  ]);
  mocks.runMutation.mockImplementation(async (effect) => effect({ getAll: vi.fn(async () => []) }));

  await expect(getLibraryStorageUsage()).resolves.toEqual({
    draftsBytes: 0,
    libraryBytes: 0,
    trashBytes: 0,
    totalBytes: 0,
  });
});

it('counts one immutable file once when library identities share its physical ref', async () => {
  mocks.listMediaLibrary.mockResolvedValue([
    { id: 'recording:one', size: 99, source: { kind: 'recording', recordingId: 'one' } },
    { id: 'scenario-asset:one', size: 99, source: { kind: 'stored-asset', assetId: 'shared' } },
  ]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getAll: vi.fn(async (storeName: string) => {
        if (storeName === 'asset_refs') return [createRef('shared', 17)];
        if (storeName === 'asset_owners')
          return [
            { assetId: 'shared', ownerId: 'one', ownerKind: 'recording', role: 'body' },
            {
              assetId: 'shared',
              ownerId: 'scenario-asset:one',
              ownerKind: 'media-library',
              role: 'source',
            },
          ];
        return [];
      }),
    })
  );
  await expect(getLibraryStorageUsage()).resolves.toEqual({
    draftsBytes: 0,
    libraryBytes: 17,
    trashBytes: 0,
    totalBytes: 17,
  });
});

it('counts both durable package and screenshot bytes for a web snapshot', async () => {
  mocks.listMediaLibrary.mockResolvedValue([
    {
      id: 'snapshot-1',
      size: 999,
      source: { kind: 'web-snapshot', snapshotId: 'snapshot-1' },
    },
  ]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getAll: vi.fn(async (storeName: string) => {
        if (storeName === 'asset_refs') {
          return [createRef('package-asset', 17), createRef('screenshot-asset', 23)];
        }
        if (storeName === 'asset_owners') {
          return [
            {
              assetId: 'package-asset',
              ownerId: 'snapshot-1',
              ownerKind: 'web-snapshot',
              role: 'package',
            },
            {
              assetId: 'screenshot-asset',
              ownerId: 'snapshot-1',
              ownerKind: 'web-snapshot',
              role: 'screenshot',
            },
          ];
        }
        return [];
      }),
    })
  );

  await expect(getLibraryStorageUsage()).resolves.toEqual({
    draftsBytes: 0,
    libraryBytes: 40,
    trashBytes: 0,
    totalBytes: 40,
  });
});

it('counts only declared web snapshot refs and preserves bounded legacy media sizes', async () => {
  mocks.listMediaLibrary.mockResolvedValue([
    {
      id: 'snapshot-1',
      size: 999,
      source: { kind: 'web-snapshot', snapshotId: 'snapshot-1' },
    },
    { id: 'legacy-screenshot', size: 11, source: { kind: 'screenshot' } },
  ]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getAll: vi.fn(async (storeName: string) => {
        if (storeName === 'asset_refs') return [createRef('package-asset', 17)];
        if (storeName === 'asset_owners') {
          return [
            {
              assetId: 'package-asset',
              ownerId: 'snapshot-1',
              ownerKind: 'web-snapshot',
              role: 'package',
            },
          ];
        }
        return [];
      }),
    })
  );

  await expect(getLibraryStorageUsage()).resolves.toEqual({
    draftsBytes: 0,
    libraryBytes: 28,
    trashBytes: 0,
    totalBytes: 28,
  });
});

it('accounts for temporary aggregate graphs, thumbnails, and presentation ownership', async () => {
  const workspace = {
    aggregateId: 'image-1',
    document: {
      assets: [
        { assetId: 'workspace-asset', role: 'source' },
        { assetId: 'workspace-asset', role: 'canvas' },
      ],
    },
  };
  const videoProject = {
    id: 'video-1',
    lifecycle: { storageClass: 'temporary' },
    project: { title: 'Video' },
  };
  const scenarioProject = {
    id: 'scenario-1',
    lifecycle: { storageClass: 'temporary' },
    project: { title: 'Scenario' },
  };
  const stepDocument = {
    document: { assets: [{ assetId: 'step-asset' }, { assetId: 'step-asset' }] },
    stepId: 'step-1',
  };
  mocks.listMediaLibrary.mockResolvedValue([
    {
      hasThumbnail: true,
      id: 'image-1',
      lifecycle: { storageClass: 'temporary', trashedAt: 0 },
      size: -10,
      source: { kind: 'screenshot' },
    },
  ]);
  mocks.recoverAndListStoredImageWorkspaces.mockResolvedValue([workspace]);
  mocks.listVideoProjectEntries.mockResolvedValue([videoProject]);
  mocks.listScenarioProjectEntries.mockResolvedValue([scenarioProject]);
  mocks.listScenarioAssets.mockResolvedValue([{ assetId: 'scenario-asset' }]);
  mocks.listScenarioExportsByProject.mockResolvedValue(
    new Map([['scenario-1', [{ id: 'export-1', size: 13 }]]])
  );
  mocks.listStoredScenarioStepEditorDocuments.mockResolvedValue([stepDocument]);
  mocks.getMediaThumbnail.mockImplementation(async (id: string) => {
    const sizes: Record<string, number> = {
      'image-1': 2,
      'scenario-export:export-1': 7,
      'scenario:scenario-1': 5,
      'video-project:video-1': 3,
    };
    const size = sizes[id];
    return size === undefined ? undefined : { blob: new Blob([new Uint8Array(size)]) };
  });
  mocks.listAggregatePresentations.mockResolvedValue([
    {
      aggregateId: 'image-1',
      aggregateKind: 'image',
      previewBlob: new Blob(['preview']),
      thumbnailBlob: new Blob(['thumb']),
    },
    {
      aggregateId: 'scenario-1',
      aggregateKind: 'scenario',
      previewBlob: null,
      thumbnailBlob: new Blob(['s']),
    },
    {
      aggregateId: 'video-1',
      aggregateKind: 'video',
      previewBlob: null,
      thumbnailBlob: new Blob(['v']),
    },
    {
      aggregateId: 'missing',
      aggregateKind: 'video',
      previewBlob: new Blob(['ignored']),
      thumbnailBlob: new Blob(['ignored']),
    },
  ]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getAll: vi.fn(async (storeName: string) =>
        storeName === 'asset_refs'
          ? [
              createRef('workspace-asset', 11),
              createRef('scenario-asset', 17),
              createRef('step-asset', 19),
            ]
          : []
      ),
    })
  );
  const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const expected =
    2 +
    jsonBytes(workspace) +
    11 +
    jsonBytes(videoProject.project) +
    3 +
    jsonBytes(scenarioProject.project) +
    17 +
    jsonBytes(stepDocument) +
    19 +
    5 +
    13 +
    7 +
    5 +
    7 +
    1 +
    1;

  await expect(getLibraryStorageUsage()).resolves.toEqual({
    draftsBytes: expected,
    libraryBytes: 0,
    trashBytes: 2 + jsonBytes(workspace) + 11 + 5 + 7,
    totalBytes: expected,
  });
});

it('counts a shared asset in Trash after an active root regardless of media order', async () => {
  const active = {
    id: 'active',
    lifecycle: { storageClass: 'library' },
    size: 999,
    source: { kind: 'stored-asset', assetId: 'shared' },
  };
  const trashed = {
    id: 'trashed',
    lifecycle: { storageClass: 'temporary', trashedAt: 0 },
    size: 999,
    source: { kind: 'stored-asset', assetId: 'shared' },
  };
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getAll: vi.fn(async (storeName: string) =>
        storeName === 'asset_refs' ? [createRef('shared', 17)] : []
      ),
    })
  );

  for (const entries of [
    [active, trashed],
    [trashed, active],
  ]) {
    mocks.listMediaLibrary.mockResolvedValue(entries);
    await expect(getLibraryStorageUsage()).resolves.toEqual({
      draftsBytes: entries[0] === active ? 0 : 17,
      libraryBytes: entries[0] === active ? 17 : 0,
      trashBytes: 17,
      totalBytes: 17,
    });
  }
});

it('deduplicates an asset shared by two trashed roots within Trash', async () => {
  mocks.listMediaLibrary.mockResolvedValue([
    {
      id: 'one',
      lifecycle: { storageClass: 'library', trashedAt: 1 },
      size: 999,
      source: { kind: 'stored-asset', assetId: 'shared' },
    },
    {
      id: 'two',
      lifecycle: { storageClass: 'library', trashedAt: 2 },
      size: 999,
      source: { kind: 'stored-asset', assetId: 'shared' },
    },
  ]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getAll: vi.fn(async (storeName: string) =>
        storeName === 'asset_refs' ? [createRef('shared', 17)] : []
      ),
    })
  );

  await expect(getLibraryStorageUsage()).resolves.toEqual({
    draftsBytes: 0,
    libraryBytes: 17,
    trashBytes: 17,
    totalBytes: 17,
  });
});

it('charges scenario and video retained graphs to their own trashed roots', async () => {
  const scenario = {
    id: 'scenario-1',
    lifecycle: { storageClass: 'temporary', trashedAt: 0 },
    project: { title: 'Scenario' },
  };
  const video = {
    id: 'video-1',
    lifecycle: { storageClass: 'library', trashedAt: 2 },
    project: { title: 'Video' },
  };
  const stepDocument = { document: { assets: [{ assetId: 'step-asset' }] }, stepId: 'step-1' };
  mocks.listMediaLibrary.mockResolvedValue([
    {
      id: 'published-export',
      lifecycle: { storageClass: 'library' },
      size: 9,
      source: { kind: 'screenshot' },
    },
  ]);
  mocks.listScenarioProjectEntries.mockResolvedValue([scenario]);
  mocks.listVideoProjectEntries.mockResolvedValue([video]);
  mocks.listScenarioAssets.mockResolvedValue([{ assetId: 'scenario-asset' }]);
  mocks.listScenarioExportsByProject.mockResolvedValue(
    new Map([['scenario-1', [{ id: 'export-1', size: 13 }]]])
  );
  mocks.listStoredScenarioStepEditorDocuments.mockResolvedValue([stepDocument]);
  mocks.getMediaThumbnail.mockImplementation(async (id: string) => {
    const sizes: Record<string, number> = {
      'scenario:scenario-1': 3,
      'scenario-export:export-1': 5,
      'video-project:video-1': 7,
    };
    return sizes[id] === undefined ? undefined : { blob: new Blob([new Uint8Array(sizes[id])]) };
  });
  mocks.listAggregatePresentations.mockResolvedValue([
    {
      aggregateId: 'scenario-1',
      aggregateKind: 'scenario',
      previewBlob: new Blob(['preview']),
      thumbnailBlob: new Blob(['thumb']),
    },
    {
      aggregateId: 'video-1',
      aggregateKind: 'video',
      previewBlob: null,
      thumbnailBlob: new Blob(['v']),
    },
  ]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getAll: vi.fn(async (storeName: string) =>
        storeName === 'asset_refs'
          ? [createRef('scenario-asset', 17), createRef('step-asset', 19)]
          : []
      ),
    })
  );
  const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const retained =
    jsonBytes(scenario.project) +
    jsonBytes(video.project) +
    jsonBytes(stepDocument) +
    17 +
    19 +
    13 +
    3 +
    5 +
    7 +
    5 +
    7 +
    1;

  await expect(getLibraryStorageUsage()).resolves.toEqual({
    draftsBytes:
      jsonBytes(scenario.project) + jsonBytes(stepDocument) + 17 + 19 + 13 + 3 + 5 + 5 + 7,
    libraryBytes: jsonBytes(video.project) + 7 + 1 + 9,
    trashBytes: retained - 13 - 5,
    totalBytes: retained + 9,
  });
});

it('uses the non-recovering workspace read for a Gallery usage request', async () => {
  mocks.listMediaLibrary.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) => effect({ getAll: vi.fn(async () => []) }));
  await expect(getLibraryStorageUsage({ recoverImageWorkspaces: false })).resolves.toEqual({
    draftsBytes: 0,
    libraryBytes: 0,
    trashBytes: 0,
    totalBytes: 0,
  });
  expect(mocks.listStoredImageWorkspaces).toHaveBeenCalledOnce();
  expect(mocks.recoverAndListStoredImageWorkspaces).not.toHaveBeenCalled();
});

function createRef(assetId: string, size: number) {
  return {
    assetId,
    createdAt: 1,
    location: { kind: 'opfs' as const, objectKey: `objects/${assetId}` },
    mimeType: 'video/webm',
    sha256: null,
    size,
  };
}

function createTargetedAssetDb(options: {
  owners?: Array<Record<string, unknown>>;
  refs?: Array<Record<string, unknown>>;
  onOwnerGet?: (key: [string, string, string]) => Promise<unknown> | unknown;
  onRefGet?: (assetId: string) => Promise<unknown> | unknown;
  transactionDone?: () => Promise<unknown>;
}) {
  const ownersByKey = new Map<string, unknown>();
  for (const owner of options.owners ?? []) {
    const parts = [owner['ownerKind'], owner['ownerId'], owner['role']];
    ownersByKey.set(parts.map(String).join('\u0000'), owner);
  }
  const refsById = new Map<string, unknown>();
  for (const ref of options.refs ?? []) {
    refsById.set(String(ref['assetId']), ref);
  }

  const ownerGet = vi.fn(async (key: [string, string, string]) => {
    if (options.onOwnerGet) return options.onOwnerGet(key);
    return ownersByKey.get(`${key[0]}\u0000${key[1]}\u0000${key[2]}`);
  });
  const refGet = vi.fn(async (assetId: string) => {
    if (options.onRefGet) return options.onRefGet(assetId);
    return refsById.get(assetId);
  });
  const ownerGetAll = vi.fn(async () => {
    throw new Error('Unexpected bulk getAll on asset_owners');
  });
  const refGetAll = vi.fn(async () => {
    throw new Error('Unexpected bulk getAll on asset_refs');
  });

  const transaction = vi.fn((storeNames: string[], mode: string) => {
    expect(mode).toBe('readonly');
    expect(storeNames).toEqual(['asset_owners', 'asset_refs']);
    const listeners = new Map<string, Set<() => void>>();
    const done = options.transactionDone ? options.transactionDone() : Promise.resolve();
    void done.then(
      () => {
        for (const listener of listeners.get('complete') ?? []) listener();
      },
      () => {
        for (const listener of listeners.get('abort') ?? []) listener();
      }
    );
    return {
      done,
      addEventListener: (event: string, listener: () => void) => {
        const set = listeners.get(event) ?? new Set();
        set.add(listener);
        listeners.set(event, set);
      },
      removeEventListener: (event: string, listener: () => void) => {
        listeners.get(event)?.delete(listener);
      },
      objectStore: (storeName: string) => {
        if (storeName === 'asset_owners') return { get: ownerGet, getAll: ownerGetAll };
        if (storeName === 'asset_refs') return { get: refGet, getAll: refGetAll };
        throw new Error(`Unexpected object store: ${storeName}`);
      },
    };
  });

  const db = {
    getAll: vi.fn(async () => {
      throw new Error('Unexpected db.getAll');
    }),
    transaction,
  };

  return { db, ownerGet, ownerGetAll, refGet, refGetAll, transaction };
}

it.each([
  { parentTrashed: false, exportTrashed: true },
  { parentTrashed: true, exportTrashed: false },
  { parentTrashed: true, exportTrashed: true },
  { parentTrashed: false, exportTrashed: false },
])(
  'charges export body and thumbnail by their own Trash marker ($parentTrashed/$exportTrashed)',
  async ({ parentTrashed, exportTrashed }) => {
    const project = { title: 'Scenario' };
    const projectBytes = new TextEncoder().encode(JSON.stringify(project)).byteLength;
    const lifecycle = {
      storageClass: 'temporary' as const,
      ...(parentTrashed ? { trashedAt: 0 } : {}),
    };
    const scenarioEntry = { id: 'scenario', project, lifecycle };
    mocks.listMediaLibrary.mockResolvedValue([]);
    mocks.listScenarioProjectEntries.mockResolvedValue([scenarioEntry]);
    mocks.listCommittedScenarioTrashHeads.mockResolvedValue([
      { id: 'scenario', updatedAt: 1, workspaceRevision: 1, lifecycle },
    ]);
    mocks.readCommittedScenarioProjectEntry.mockImplementation(async (id: string) =>
      id === 'scenario' ? scenarioEntry : undefined
    );
    mocks.listScenarioExportsByProject.mockResolvedValue(
      new Map([
        [
          'scenario',
          [
            {
              id: 'export',
              size: 13,
              ...(exportTrashed ? { trashState: { updatedAt: 1, trashedAt: 0 } } : {}),
            },
          ],
        ],
      ])
    );
    mocks.getMediaThumbnail.mockImplementation(async (id: string) =>
      id === 'scenario-export:export' ? { blob: new Blob([new Uint8Array(7)]) } : undefined
    );
    mocks.runMutation.mockImplementation(async (effect) =>
      effect({ getAll: vi.fn(async () => []) })
    );
    await expect(getLibraryStorageUsage()).resolves.toEqual({
      draftsBytes: projectBytes + 20,
      libraryBytes: 0,
      totalBytes: projectBytes + 20,
      trashBytes: (parentTrashed ? projectBytes : 0) + (exportTrashed ? 20 : 0),
    });

    mocks.listMediaLibrary.mockClear();
    mocks.listVideoProjectEntries.mockClear();
    mocks.listScenarioProjectEntries.mockClear();
    mocks.listCommittedScenarioTrashHeads.mockClear();
    mocks.listScenarioExportsByProject.mockClear();
    mocks.readCommittedScenarioProjectEntry.mockClear();
    mocks.listScenarioAssets.mockClear();
    mocks.listStoredScenarioStepEditorDocuments.mockClear();
    mocks.getMediaThumbnail.mockClear();
    mocks.listStoredImageWorkspaces.mockClear();
    mocks.recoverAndListStoredImageWorkspaces.mockClear();
    mocks.listAggregatePresentations.mockClear();
    mocks.readStoredImageWorkspace.mockClear();
    mocks.getAggregatePresentation.mockClear();
    await expect(getLibraryTrashStorageBytes()).resolves.toBe(
      (parentTrashed ? projectBytes : 0) + (exportTrashed ? 20 : 0)
    );
    expect(mocks.listMediaLibrary).not.toHaveBeenCalled();
    expect(mocks.listVideoProjectEntries).not.toHaveBeenCalled();
    expect(mocks.listTrashedMediaLibrary).toHaveBeenCalledExactlyOnceWith({
      includeProjectRetained: true,
    });
    expect(mocks.listTrashedVideoProjectEntries).toHaveBeenCalledExactlyOnceWith({});
    expect(mocks.listScenarioProjectEntries).not.toHaveBeenCalled();
    expect(mocks.listStoredImageWorkspaces).not.toHaveBeenCalled();
    expect(mocks.recoverAndListStoredImageWorkspaces).not.toHaveBeenCalled();
    expect(mocks.listAggregatePresentations).not.toHaveBeenCalled();
    expect(mocks.readStoredImageWorkspace).not.toHaveBeenCalled();
    expect(mocks.listCommittedScenarioTrashHeads).toHaveBeenCalledOnce();
    expect(mocks.listScenarioExportsByProject).toHaveBeenCalledExactlyOnceWith(['scenario']);
    if (parentTrashed || exportTrashed) {
      expect(mocks.readCommittedScenarioProjectEntry).toHaveBeenCalledExactlyOnceWith('scenario');
    } else {
      expect(mocks.readCommittedScenarioProjectEntry).not.toHaveBeenCalled();
    }
    if (parentTrashed) {
      expect(mocks.getAggregatePresentation).toHaveBeenCalledExactlyOnceWith({
        kind: 'scenario',
        id: 'scenario',
      });
    } else {
      expect(mocks.getAggregatePresentation).not.toHaveBeenCalled();
    }
    expect(mocks.listScenarioAssets).toHaveBeenCalledTimes(parentTrashed ? 1 : 0);
    expect(mocks.listStoredScenarioStepEditorDocuments).toHaveBeenCalledTimes(
      parentTrashed ? 1 : 0
    );
    expect(mocks.getMediaThumbnail.mock.calls.flat()).toEqual([
      ...(parentTrashed ? ['scenario:scenario'] : []),
      ...(exportTrashed ? ['scenario-export:export'] : []),
    ]);
  }
);

it('includes a 1.5 MB image and 2 MB retained resource once alongside workspace metadata and thumbnails', async () => {
  const imageBytes = 1.5 * 1024 * 1024;
  const assetBytes = 2 * 1024 * 1024;
  const workspace = {
    aggregateId: 'image',
    document: {
      assets: [
        { assetId: 'shared', role: 'source' },
        { assetId: 'shared', role: 'canvas' },
      ],
    },
  };
  const trashedImage = {
    id: 'image',
    size: imageBytes,
    hasThumbnail: true,
    source: { kind: 'screenshot' },
    lifecycle: { storageClass: 'library', trashedAt: 0 },
  };
  mocks.listMediaLibrary.mockResolvedValue([
    trashedImage,
    {
      id: 'active',
      size: assetBytes,
      hasThumbnail: true,
      source: { kind: 'stored-asset', assetId: 'shared' },
    },
  ]);
  mocks.listTrashedMediaLibrary.mockResolvedValue([trashedImage]);
  mocks.recoverAndListStoredImageWorkspaces.mockResolvedValue([workspace]);
  mocks.listStoredImageWorkspaces.mockResolvedValue([workspace]);
  mocks.readStoredImageWorkspace.mockImplementation(async (id: string) =>
    id === 'image' ? workspace : undefined
  );
  mocks.getMediaThumbnail.mockImplementation(async (id: string) =>
    id === 'image' ? { blob: new Blob([new Uint8Array(11)]) } : undefined
  );
  const getAll = vi.fn(async (store: string) =>
    store === 'asset_refs' ? [createRef('shared', assetBytes)] : []
  );
  mocks.runMutation.mockImplementation(async (effect) => effect({ getAll }));
  const retained =
    imageBytes + assetBytes + 11 + new TextEncoder().encode(JSON.stringify(workspace)).byteLength;
  await expect(getLibraryStorageUsage()).resolves.toEqual({
    draftsBytes: 0,
    libraryBytes: retained,
    totalBytes: retained,
    trashBytes: retained,
  });
  mocks.listMediaLibrary.mockClear();
  mocks.listVideoProjectEntries.mockClear();
  mocks.getMediaThumbnail.mockClear();
  mocks.listStoredImageWorkspaces.mockClear();
  mocks.listAggregatePresentations.mockClear();
  mocks.recoverAndListStoredImageWorkspaces.mockClear();
  mocks.readStoredImageWorkspace.mockClear();
  mocks.getAggregatePresentation.mockClear();
  getAll.mockClear();
  const targeted = createTargetedAssetDb({ refs: [createRef('shared', assetBytes)] });
  mocks.initDB.mockResolvedValueOnce(targeted.db);
  await expect(getLibraryTrashStorageBytes()).resolves.toBe(retained);
  expect(mocks.listMediaLibrary).not.toHaveBeenCalled();
  expect(mocks.listVideoProjectEntries).not.toHaveBeenCalled();
  expect(mocks.listTrashedMediaLibrary).toHaveBeenCalledExactlyOnceWith({
    includeProjectRetained: true,
  });
  expect(mocks.listTrashedVideoProjectEntries).toHaveBeenCalledExactlyOnceWith({});
  expect(mocks.listStoredImageWorkspaces).not.toHaveBeenCalled();
  expect(mocks.listAggregatePresentations).not.toHaveBeenCalled();
  expect(mocks.readStoredImageWorkspace).toHaveBeenCalledExactlyOnceWith('image', {
    reportInvalid: false,
  });
  expect(mocks.getAggregatePresentation).toHaveBeenCalledExactlyOnceWith({
    kind: 'image',
    id: 'image',
  });
  expect(getAll).not.toHaveBeenCalled();
  expect(targeted.ownerGet).not.toHaveBeenCalled();
  expect(targeted.refGet).toHaveBeenCalledExactlyOnceWith('shared');
  expect(mocks.getMediaThumbnail).toHaveBeenCalledExactlyOnceWith('image');
  expect(mocks.recoverAndListStoredImageWorkspaces).not.toHaveBeenCalled();
});

it('does not start obsolete storage reads when cancelled before admission', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(getLibraryStorageUsage({ signal: controller.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(mocks.listMediaLibrary).not.toHaveBeenCalled();
});

it('stops accounting after cancellation during the initial read', async () => {
  const controller = new AbortController();
  mocks.listMediaLibrary.mockImplementation(async () => {
    controller.abort();
    return [];
  });
  await expect(getLibraryStorageUsage({ signal: controller.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
});

it('counts Scenario exports for multiple parents through one catalogue read', async () => {
  const project = { title: 'Scenario' };
  const projectBytes = new TextEncoder().encode(JSON.stringify(project)).byteLength;
  mocks.listMediaLibrary.mockResolvedValue([]);
  mocks.listScenarioProjectEntries.mockResolvedValue([
    { id: 'draft', project, lifecycle: { storageClass: 'temporary' } },
    { id: 'saved', project, lifecycle: { storageClass: 'library' } },
  ]);
  mocks.listScenarioExportsByProject.mockResolvedValue(
    new Map([
      ['draft', [{ id: 'draft-export', size: 8 }]],
      ['saved', [{ id: 'saved-export', size: 13, trashState: { updatedAt: 2, trashedAt: 2 } }]],
    ])
  );
  mocks.runMutation.mockImplementation(async (effect) => effect({ getAll: vi.fn(async () => []) }));

  await expect(getLibraryStorageUsage()).resolves.toEqual({
    draftsBytes: projectBytes + 8,
    libraryBytes: projectBytes + 13,
    totalBytes: 2 * projectBytes + 21,
    trashBytes: 13,
  });
  expect(mocks.listScenarioExportsByProject).toHaveBeenCalledExactlyOnceWith(['draft', 'saved']);
});

it('skips full graph reads for active unrelated Scenario roots when measuring Trash', async () => {
  const trashedProject = { title: 'Trashed Scenario' };
  const activeParentProject = { title: 'Active Parent' };
  const stepDocument = { document: { assets: [{ assetId: 'shared-asset' }] }, stepId: 'step-1' };
  mocks.listMediaLibrary.mockResolvedValue([]);
  mocks.listCommittedScenarioTrashHeads.mockResolvedValue([
    {
      id: 'active-unrelated',
      updatedAt: 3,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'library' },
    },
    {
      id: 'active-parent',
      updatedAt: 2,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'temporary' },
    },
    {
      id: 'trashed-parent',
      updatedAt: 1,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'temporary', trashedAt: 1 },
    },
  ]);
  mocks.listScenarioExportsByProject.mockResolvedValue(
    new Map([
      ['active-unrelated', [{ id: 'active-export-1', size: 100 }]],
      [
        'active-parent',
        [
          { id: 'active-export-2', size: 200 },
          { id: 'trashed-export', size: 13, trashState: { updatedAt: 2, trashedAt: 2 } },
        ],
      ],
      ['trashed-parent', [{ id: 'active-export-3', size: 300 }]],
    ])
  );
  mocks.readCommittedScenarioProjectEntry.mockImplementation(async (id: string) => {
    if (id === 'active-parent') {
      return {
        id: 'active-parent',
        project: activeParentProject,
        lifecycle: { storageClass: 'temporary' },
      };
    }
    if (id === 'trashed-parent') {
      return {
        id: 'trashed-parent',
        project: trashedProject,
        lifecycle: { storageClass: 'temporary', trashedAt: 1 },
      };
    }
    return undefined;
  });
  mocks.listScenarioAssets.mockResolvedValue([{ assetId: 'shared-asset' }]);
  mocks.listStoredScenarioStepEditorDocuments.mockResolvedValue([stepDocument]);
  mocks.getMediaThumbnail.mockImplementation(async (id: string) => {
    const sizes: Record<string, number> = {
      'scenario:trashed-parent': 3,
      'scenario-export:trashed-export': 7,
    };
    return sizes[id] === undefined ? undefined : { blob: new Blob([new Uint8Array(sizes[id])]) };
  });
  const presentationsByKey = new Map([
    [
      'scenario:active-unrelated',
      {
        aggregateId: 'active-unrelated',
        aggregateKind: 'scenario',
        previewBlob: new Blob(['ignored']),
        thumbnailBlob: new Blob(['ignored']),
      },
    ],
    [
      'scenario:active-parent',
      {
        aggregateId: 'active-parent',
        aggregateKind: 'scenario',
        previewBlob: new Blob(['ignored']),
        thumbnailBlob: new Blob(['ignored']),
      },
    ],
    [
      'scenario:trashed-parent',
      {
        aggregateId: 'trashed-parent',
        aggregateKind: 'scenario',
        previewBlob: new Blob(['prev']),
        thumbnailBlob: new Blob(['thumb']),
      },
    ],
  ]);
  mocks.getAggregatePresentation.mockImplementation(async (ref: { kind: string; id: string }) =>
    presentationsByKey.get(`${ref.kind}:${ref.id}`)
  );
  const targeted = createTargetedAssetDb({ refs: [createRef('shared-asset', 17)] });
  mocks.initDB.mockResolvedValueOnce(targeted.db);

  const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const expectedTrashBytes =
    jsonBytes(trashedProject) + 17 + jsonBytes(stepDocument) + 3 + 13 + 7 + 4 + 5;

  await expect(getLibraryTrashStorageBytes()).resolves.toBe(expectedTrashBytes);
  expect(mocks.listMediaLibrary).not.toHaveBeenCalled();
  expect(mocks.listVideoProjectEntries).not.toHaveBeenCalled();
  expect(mocks.listTrashedMediaLibrary).toHaveBeenCalledExactlyOnceWith({
    includeProjectRetained: true,
  });
  expect(mocks.listTrashedVideoProjectEntries).toHaveBeenCalledExactlyOnceWith({});
  expect(mocks.runMutation).not.toHaveBeenCalled();
  expect(targeted.refGet).toHaveBeenCalledExactlyOnceWith('shared-asset');
  expect(mocks.listScenarioProjectEntries).not.toHaveBeenCalled();
  expect(mocks.listStoredImageWorkspaces).not.toHaveBeenCalled();
  expect(mocks.listAggregatePresentations).not.toHaveBeenCalled();
  expect(mocks.readStoredImageWorkspace).not.toHaveBeenCalled();
  expect(mocks.getAggregatePresentation).toHaveBeenCalledExactlyOnceWith({
    kind: 'scenario',
    id: 'trashed-parent',
  });
  expect(mocks.listCommittedScenarioTrashHeads).toHaveBeenCalledOnce();
  expect(mocks.listScenarioExportsByProject).toHaveBeenCalledExactlyOnceWith([
    'active-unrelated',
    'active-parent',
    'trashed-parent',
  ]);
  expect(mocks.readCommittedScenarioProjectEntry.mock.calls).toEqual([
    ['active-parent'],
    ['trashed-parent'],
  ]);
  expect(mocks.listScenarioAssets).toHaveBeenCalledExactlyOnceWith('trashed-parent');
  expect(mocks.listStoredScenarioStepEditorDocuments).toHaveBeenCalledExactlyOnceWith(
    'trashed-parent'
  );
});

it('excludes trashed exports when their parent Scenario is missing or corrupted', async () => {
  mocks.listMediaLibrary.mockResolvedValue([]);
  mocks.listCommittedScenarioTrashHeads.mockResolvedValue([
    { id: 'missing-parent', updatedAt: 1, workspaceRevision: 1 },
  ]);
  mocks.listScenarioExportsByProject.mockResolvedValue(
    new Map([
      [
        'missing-parent',
        [{ id: 'orphan-export', size: 13, trashState: { updatedAt: 1, trashedAt: 1 } }],
      ],
    ])
  );
  mocks.readCommittedScenarioProjectEntry.mockResolvedValue(undefined);
  mocks.runMutation.mockImplementation(async (effect) => effect({ getAll: vi.fn(async () => []) }));

  await expect(getLibraryTrashStorageBytes()).resolves.toBe(0);
  expect(mocks.readCommittedScenarioProjectEntry).toHaveBeenCalledExactlyOnceWith('missing-parent');
  expect(mocks.getMediaThumbnail).not.toHaveBeenCalled();
  expect(mocks.getAggregatePresentation).not.toHaveBeenCalled();
  expect(mocks.listAggregatePresentations).not.toHaveBeenCalled();
});

it('reflects a Trash marker cleared before the targeted Scenario read', async () => {
  mocks.listMediaLibrary.mockResolvedValue([]);
  mocks.listCommittedScenarioTrashHeads.mockResolvedValue([
    {
      id: 'restored',
      updatedAt: 1,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
  ]);
  mocks.listScenarioExportsByProject.mockResolvedValue(new Map([['restored', []]]));
  mocks.readCommittedScenarioProjectEntry.mockResolvedValue({
    id: 'restored',
    project: { title: 'Restored' },
    lifecycle: { storageClass: 'library' },
  });
  mocks.runMutation.mockImplementation(async (effect) => effect({ getAll: vi.fn(async () => []) }));

  await expect(getLibraryTrashStorageBytes()).resolves.toBe(0);
  expect(mocks.readCommittedScenarioProjectEntry).toHaveBeenCalledExactlyOnceWith('restored');
  expect(mocks.listScenarioAssets).not.toHaveBeenCalled();
  expect(mocks.listStoredScenarioStepEditorDocuments).not.toHaveBeenCalled();
  expect(mocks.getMediaThumbnail).not.toHaveBeenCalled();
  expect(mocks.getAggregatePresentation).not.toHaveBeenCalled();
  expect(mocks.listAggregatePresentations).not.toHaveBeenCalled();
});

it('rejects Trash measurement when a targeted Scenario read fails', async () => {
  mocks.listMediaLibrary.mockResolvedValue([]);
  mocks.listCommittedScenarioTrashHeads.mockResolvedValue([
    {
      id: 'broken',
      updatedAt: 1,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
  ]);
  mocks.listScenarioExportsByProject.mockResolvedValue(new Map([['broken', []]]));
  mocks.readCommittedScenarioProjectEntry.mockRejectedValue(new Error('IndexedDB read failed'));
  mocks.runMutation.mockImplementation(async (effect) => effect({ getAll: vi.fn(async () => []) }));

  await expect(getLibraryTrashStorageBytes()).rejects.toThrow('IndexedDB read failed');
});

it('stops further Trash scenario reads after AbortSignal cancellation', async () => {
  mocks.listMediaLibrary.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) => effect({ getAll: vi.fn(async () => []) }));

  const headsAbort = new AbortController();
  mocks.listCommittedScenarioTrashHeads.mockImplementationOnce(async () => {
    headsAbort.abort();
    return [
      {
        id: 'first',
        updatedAt: 2,
        workspaceRevision: 1,
        lifecycle: { storageClass: 'library', trashedAt: 1 },
      },
    ];
  });
  await expect(getLibraryTrashStorageBytes({ signal: headsAbort.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(mocks.listScenarioExportsByProject).not.toHaveBeenCalled();
  expect(mocks.readCommittedScenarioProjectEntry).not.toHaveBeenCalled();

  const exportsAbort = new AbortController();
  mocks.listCommittedScenarioTrashHeads.mockResolvedValue([
    {
      id: 'first',
      updatedAt: 2,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
    {
      id: 'second',
      updatedAt: 1,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
  ]);
  mocks.listScenarioExportsByProject.mockImplementationOnce(async () => {
    exportsAbort.abort();
    return new Map([
      ['first', []],
      ['second', []],
    ]);
  });
  await expect(getLibraryTrashStorageBytes({ signal: exportsAbort.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(mocks.readCommittedScenarioProjectEntry).not.toHaveBeenCalled();

  const targetedAbort = new AbortController();
  mocks.listScenarioExportsByProject.mockResolvedValue(
    new Map([
      ['first', []],
      ['second', []],
    ])
  );
  mocks.readCommittedScenarioProjectEntry.mockImplementationOnce(async (id: string) => {
    targetedAbort.abort();
    return {
      id,
      project: { title: 'First' },
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    };
  });
  await expect(getLibraryTrashStorageBytes({ signal: targetedAbort.signal })).rejects.toMatchObject(
    {
      name: 'AbortError',
    }
  );
  expect(mocks.readCommittedScenarioProjectEntry).toHaveBeenCalledExactlyOnceWith('first');
  expect(mocks.listScenarioAssets).not.toHaveBeenCalled();
  expect(mocks.listStoredScenarioStepEditorDocuments).not.toHaveBeenCalled();
  expect(mocks.getMediaThumbnail).not.toHaveBeenCalled();
});

it('measures exact Trash bytes across all owner kinds and roots via targeted deduplicated lookups', async () => {
  const workspace = {
    aggregateId: 'trashed-screenshot',
    document: {
      assets: [
        { assetId: 'asset-shared', role: 'source' },
        { assetId: 'asset-workspace', role: 'canvas' },
      ],
    },
  };
  const trashedScenario = {
    id: 'scenario-trashed',
    project: { title: 'Trashed Scenario' },
    lifecycle: { storageClass: 'temporary' as const, trashedAt: 5 },
  };
  const stepDocument = {
    document: { assets: [{ assetId: 'asset-step' }, { assetId: 'asset-shared' }] },
    stepId: 'step-1',
  };
  const activeMedia = [
    {
      id: 'active-recording',
      size: 999,
      source: { kind: 'recording', recordingId: 'active-rec' },
      lifecycle: { storageClass: 'library' },
    },
    {
      id: 'active-snapshot',
      size: 999,
      source: { kind: 'web-snapshot', snapshotId: 'active-snap' },
      lifecycle: { storageClass: 'library' },
    },
    {
      id: 'active-stored',
      size: 999,
      source: { kind: 'stored-asset', assetId: 'asset-active-only' },
      lifecycle: { storageClass: 'library' },
    },
  ];
  const trashedMedia = [
    {
      id: 'trashed-recording-1',
      size: 999,
      source: { kind: 'recording', recordingId: 'rec-1' },
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
    {
      id: 'trashed-recording-duplicate-owner',
      size: 999,
      source: { kind: 'recording', recordingId: 'rec-1' },
      lifecycle: { storageClass: 'library', trashedAt: 2 },
    },
    {
      id: 'trashed-export',
      size: 999,
      source: { kind: 'project-export', exportId: 'exp-1' },
      lifecycle: { storageClass: 'library', trashedAt: 3 },
    },
    {
      id: 'trashed-project-asset',
      size: 999,
      source: { kind: 'project-asset', projectAssetId: 'pa-1' },
      lifecycle: { storageClass: 'library', trashedAt: 4 },
    },
    {
      id: 'trashed-snapshot',
      size: 999,
      source: { kind: 'web-snapshot', snapshotId: 'snap-1' },
      lifecycle: { storageClass: 'library', trashedAt: 5 },
    },
    {
      id: 'trashed-stored-shared',
      size: 999,
      source: { kind: 'stored-asset', assetId: 'asset-shared' },
      lifecycle: { storageClass: 'temporary', trashedAt: 6 },
    },
    {
      id: 'trashed-stored-direct',
      size: 999,
      source: { kind: 'stored-asset', assetId: 'asset-direct' },
      lifecycle: { storageClass: 'library', trashedAt: 7 },
    },
    {
      id: 'trashed-screenshot',
      size: 19,
      source: { kind: 'screenshot' },
      lifecycle: { storageClass: 'library', trashedAt: 8 },
    },
  ];
  mocks.listMediaLibrary.mockResolvedValue([...activeMedia, ...trashedMedia]);
  mocks.listTrashedMediaLibrary.mockResolvedValue(trashedMedia);
  mocks.listStoredImageWorkspaces.mockResolvedValue([workspace]);
  mocks.recoverAndListStoredImageWorkspaces.mockResolvedValue([workspace]);
  mocks.readStoredImageWorkspace.mockImplementation(async (id: string) =>
    id === 'trashed-screenshot' ? workspace : undefined
  );
  mocks.listCommittedScenarioTrashHeads.mockResolvedValue([
    {
      id: 'scenario-trashed',
      updatedAt: 1,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'temporary', trashedAt: 5 },
    },
  ]);
  mocks.listScenarioProjectEntries.mockResolvedValue([trashedScenario]);
  mocks.listScenarioExportsByProject.mockResolvedValue(new Map([['scenario-trashed', []]]));
  mocks.readCommittedScenarioProjectEntry.mockResolvedValue(trashedScenario);
  mocks.listScenarioAssets.mockResolvedValue([
    { assetId: 'asset-shared' },
    { assetId: 'asset-scenario' },
  ]);
  mocks.listStoredScenarioStepEditorDocuments.mockResolvedValue([stepDocument]);

  const owners = [
    { assetId: 'asset-active-only', ownerKind: 'recording', ownerId: 'active-rec', role: 'body' },
    {
      assetId: 'asset-active-only',
      ownerKind: 'web-snapshot',
      ownerId: 'active-snap',
      role: 'package',
    },
    { assetId: 'asset-shared', ownerKind: 'recording', ownerId: 'rec-1', role: 'body' },
    { assetId: 'asset-export', ownerKind: 'project-export', ownerId: 'exp-1', role: 'body' },
    { assetId: 'asset-shared', ownerKind: 'project-asset', ownerId: 'pa-1', role: 'body' },
    {
      assetId: 'asset-snap-pkg',
      ownerKind: 'web-snapshot',
      ownerId: 'snap-1',
      role: 'package',
    },
    {
      assetId: 'asset-snap-shot',
      ownerKind: 'web-snapshot',
      ownerId: 'snap-1',
      role: 'screenshot',
    },
  ];
  const refs = [
    createRef('asset-active-only', 1000),
    createRef('asset-shared', 11),
    createRef('asset-export', 13),
    createRef('asset-snap-pkg', 17),
    createRef('asset-snap-shot', 23),
    createRef('asset-direct', 29),
    createRef('asset-workspace', 31),
    createRef('asset-scenario', 37),
    createRef('asset-step', 41),
  ];

  const targeted = createTargetedAssetDb({ owners, refs });
  mocks.initDB.mockResolvedValueOnce(targeted.db);

  const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const expectedTrashBytes =
    19 +
    jsonBytes(workspace) +
    jsonBytes(trashedScenario.project) +
    jsonBytes(stepDocument) +
    11 +
    13 +
    17 +
    23 +
    29 +
    31 +
    37 +
    41;

  await expect(getLibraryTrashStorageBytes()).resolves.toBe(expectedTrashBytes);
  expect(mocks.listMediaLibrary).not.toHaveBeenCalled();
  expect(mocks.listVideoProjectEntries).not.toHaveBeenCalled();
  expect(mocks.listTrashedMediaLibrary).toHaveBeenCalledExactlyOnceWith({
    includeProjectRetained: true,
  });
  expect(mocks.listTrashedVideoProjectEntries).toHaveBeenCalledExactlyOnceWith({});
  expect(mocks.runMutation).not.toHaveBeenCalled();
  expect(mocks.listStoredImageWorkspaces).not.toHaveBeenCalled();
  expect(mocks.recoverAndListStoredImageWorkspaces).not.toHaveBeenCalled();
  expect(mocks.listAggregatePresentations).not.toHaveBeenCalled();
  expect(targeted.db.getAll).not.toHaveBeenCalled();
  expect(targeted.ownerGetAll).not.toHaveBeenCalled();
  expect(targeted.refGetAll).not.toHaveBeenCalled();
  expect(targeted.transaction).toHaveBeenCalledOnce();
  expect(targeted.ownerGet.mock.calls.map(([key]) => key)).toEqual([
    ['recording', 'rec-1', 'body'],
    ['project-export', 'exp-1', 'body'],
    ['project-asset', 'pa-1', 'body'],
    ['web-snapshot', 'snap-1', 'package'],
    ['web-snapshot', 'snap-1', 'screenshot'],
  ]);
  expect(new Set(targeted.refGet.mock.calls.map(([id]) => id))).toEqual(
    new Set([
      'asset-shared',
      'asset-export',
      'asset-snap-pkg',
      'asset-snap-shot',
      'asset-direct',
      'asset-workspace',
      'asset-scenario',
      'asset-step',
    ])
  );
  expect(targeted.refGet).toHaveBeenCalledTimes(8);

  mocks.runMutation.mockImplementationOnce(async (effect) =>
    effect({
      getAll: vi.fn(async (storeName: string) =>
        storeName === 'asset_refs' ? refs : storeName === 'asset_owners' ? owners : []
      ),
    })
  );
  const fullUsage = await getLibraryStorageUsage();
  expect(fullUsage.trashBytes).toBe(expectedTrashBytes);
});

it('treats missing and malformed owner or ref records as zero without dropping valid Trash links', async () => {
  mocks.listTrashedMediaLibrary.mockResolvedValue([
    {
      id: 'missing-owner',
      size: 999,
      source: { kind: 'recording', recordingId: 'rec-missing' },
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
    {
      id: 'invalid-owner',
      size: 999,
      source: { kind: 'project-export', exportId: 'exp-invalid' },
      lifecycle: { storageClass: 'library', trashedAt: 2 },
    },
    {
      id: 'partial-snapshot',
      size: 999,
      source: { kind: 'web-snapshot', snapshotId: 'snap-partial' },
      lifecycle: { storageClass: 'library', trashedAt: 3 },
    },
    {
      id: 'missing-ref',
      size: 999,
      source: { kind: 'stored-asset', assetId: 'asset-missing-ref' },
      lifecycle: { storageClass: 'library', trashedAt: 4 },
    },
    {
      id: 'invalid-ref',
      size: 999,
      source: { kind: 'stored-asset', assetId: 'asset-invalid-ref' },
      lifecycle: { storageClass: 'library', trashedAt: 5 },
    },
  ]);
  const owners = [
    { assetId: 123, ownerKind: 'project-export', ownerId: 'exp-invalid', role: 'body' },
    {
      assetId: 'asset-valid',
      ownerKind: 'web-snapshot',
      ownerId: 'snap-partial',
      role: 'package',
    },
  ];
  const refs = [
    createRef('asset-valid', 29),
    { assetId: 'asset-invalid-ref', size: 'not-a-number' },
  ];
  const targeted = createTargetedAssetDb({ owners, refs });
  mocks.initDB.mockResolvedValueOnce(targeted.db);

  await expect(getLibraryTrashStorageBytes()).resolves.toBe(29);
  expect(targeted.transaction).toHaveBeenCalledOnce();
  expect(new Set(targeted.refGet.mock.calls.map(([id]) => id))).toEqual(
    new Set(['asset-missing-ref', 'asset-invalid-ref', 'asset-valid'])
  );
});

it('preserves the no-read fast path when Trash has no physical asset links', async () => {
  mocks.listTrashedMediaLibrary.mockResolvedValue([
    {
      id: 'active-recording',
      size: 999,
      source: { kind: 'recording', recordingId: 'rec-active' },
      lifecycle: { storageClass: 'library' },
    },
    {
      id: 'trashed-legacy',
      size: 13,
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
    {
      id: 'trashed-screenshot',
      size: 11,
      source: { kind: 'screenshot' },
      lifecycle: { storageClass: 'library', trashedAt: 2 },
    },
  ]);

  await expect(getLibraryTrashStorageBytes()).resolves.toBe(24);
  expect(mocks.initDB).not.toHaveBeenCalled();
  expect(mocks.runMutation).not.toHaveBeenCalled();
});

it('bounds concurrent owner and ref lookups inside a single readonly transaction', async () => {
  const count = 24;
  mocks.listTrashedMediaLibrary.mockResolvedValue(
    Array.from({ length: count }, (_, index) => ({
      id: `trashed-rec-${index}`,
      size: 999,
      source: { kind: 'recording', recordingId: `rec-${index}` },
      lifecycle: { storageClass: 'library', trashedAt: index + 1 },
    }))
  );
  let inFlight = 0;
  let maxInFlight = 0;
  const targeted = createTargetedAssetDb({
    onOwnerGet: async (key) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return { assetId: `asset-${key[1]}`, ownerKind: key[0], ownerId: key[1], role: key[2] };
    },
    onRefGet: async (assetId) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return createRef(assetId, 10);
    },
  });
  mocks.initDB.mockResolvedValueOnce(targeted.db);

  await expect(getLibraryTrashStorageBytes()).resolves.toBe(count * 10);
  expect(targeted.transaction).toHaveBeenCalledOnce();
  expect(targeted.ownerGet).toHaveBeenCalledTimes(count);
  expect(targeted.refGet).toHaveBeenCalledTimes(count);
  expect(maxInFlight).toBeGreaterThan(1);
  expect(maxInFlight).toBeLessThanOrEqual(16);
});

it('rejects Trash measurement on real IndexedDB lookup errors and succeeds on retry', async () => {
  mocks.listTrashedMediaLibrary.mockResolvedValue([
    {
      id: 'trashed-rec',
      size: 999,
      source: { kind: 'recording', recordingId: 'rec-1' },
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
  ]);

  const ownerFailureDb = createTargetedAssetDb({
    onOwnerGet: async () => {
      throw new Error('IndexedDB owner read failed');
    },
  });
  mocks.initDB.mockResolvedValueOnce(ownerFailureDb.db);
  await expect(getLibraryTrashStorageBytes()).rejects.toThrow('IndexedDB owner read failed');
  expect(ownerFailureDb.refGet).not.toHaveBeenCalled();

  const refFailureDb = createTargetedAssetDb({
    owners: [{ assetId: 'asset-1', ownerKind: 'recording', ownerId: 'rec-1', role: 'body' }],
    onRefGet: async () => {
      throw new Error('IndexedDB ref read failed');
    },
  });
  mocks.initDB.mockResolvedValueOnce(refFailureDb.db);
  await expect(getLibraryTrashStorageBytes()).rejects.toThrow('IndexedDB ref read failed');

  const retryDb = createTargetedAssetDb({
    owners: [{ assetId: 'asset-1', ownerKind: 'recording', ownerId: 'rec-1', role: 'body' }],
    refs: [createRef('asset-1', 42)],
  });
  mocks.initDB.mockResolvedValueOnce(retryDb.db);
  await expect(getLibraryTrashStorageBytes()).resolves.toBe(42);
});

it('stops targeted Trash asset lookups on AbortSignal cancellation without partial results', async () => {
  const initAbort = new AbortController();
  mocks.listTrashedMediaLibrary.mockResolvedValue([
    {
      id: 'trashed-stored',
      size: 999,
      source: { kind: 'stored-asset', assetId: 'asset-1' },
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
  ]);
  const initDb = createTargetedAssetDb({ refs: [createRef('asset-1', 17)] });
  mocks.initDB.mockImplementationOnce(async () => {
    initAbort.abort();
    return initDb.db;
  });
  await expect(getLibraryTrashStorageBytes({ signal: initAbort.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(initDb.transaction).not.toHaveBeenCalled();

  const ownerAbort = new AbortController();
  mocks.listTrashedMediaLibrary.mockResolvedValue(
    Array.from({ length: 20 }, (_, index) => ({
      id: `trashed-rec-${index}`,
      size: 999,
      source: { kind: 'recording', recordingId: `rec-${index}` },
      lifecycle: { storageClass: 'library', trashedAt: index + 1 },
    }))
  );
  const ownerAbortDb = createTargetedAssetDb({
    onOwnerGet: async (key) => {
      ownerAbort.abort();
      await Promise.resolve();
      return { assetId: `asset-${key[1]}`, ownerKind: key[0], ownerId: key[1], role: key[2] };
    },
  });
  mocks.initDB.mockResolvedValueOnce(ownerAbortDb.db);
  await expect(getLibraryTrashStorageBytes({ signal: ownerAbort.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(ownerAbortDb.ownerGet.mock.calls.length).toBeLessThan(20);
  expect(ownerAbortDb.refGet).not.toHaveBeenCalled();

  const refAbort = new AbortController();
  mocks.listTrashedMediaLibrary.mockResolvedValue(
    Array.from({ length: 20 }, (_, index) => ({
      id: `trashed-stored-${index}`,
      size: 999,
      source: { kind: 'stored-asset', assetId: `asset-${index}` },
      lifecycle: { storageClass: 'library', trashedAt: index + 1 },
    }))
  );
  const refAbortDb = createTargetedAssetDb({
    onRefGet: async (assetId) => {
      refAbort.abort();
      await Promise.resolve();
      return createRef(assetId, 10);
    },
  });
  mocks.initDB.mockResolvedValueOnce(refAbortDb.db);
  await expect(getLibraryTrashStorageBytes({ signal: refAbort.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(refAbortDb.refGet.mock.calls.length).toBeLessThan(20);
});

it('reads exact workspace and presentation keys across Trash root kinds', async () => {
  const activeWorkspace = {
    aggregateId: 'active-image',
    document: { assets: [{ assetId: 'asset-active', role: 'source' }] },
  };
  const legacyWorkspace = {
    aggregateId: 'legacy-image',
    document: { assets: [{ assetId: 'asset-image', role: 'source' }] },
  };
  const activeVideo = {
    id: 'active-video',
    lifecycle: { storageClass: 'library' as const },
    project: { title: 'Active Montage' },
  };
  const trashedVideo = {
    id: 'trashed-video',
    lifecycle: { storageClass: 'temporary' as const, trashedAt: 2 },
    project: { title: 'Trashed Montage' },
  };
  const activeScenario = {
    id: 'active-scenario',
    lifecycle: { storageClass: 'library' as const },
    project: { title: 'Active Scenario' },
  };
  const trashedScenario = {
    id: 'trashed-scenario',
    lifecycle: { storageClass: 'temporary' as const, trashedAt: 3 },
    project: { title: 'Trashed Scenario' },
  };
  const allPresentations = [
    {
      aggregateId: 'active-image',
      aggregateKind: 'image' as const,
      previewBlob: new Blob([new Uint8Array(200)]),
      thumbnailBlob: new Blob([new Uint8Array(100)]),
    },
    {
      aggregateId: 'legacy-image',
      aggregateKind: 'image' as const,
      previewBlob: new Blob([new Uint8Array(7)]),
      thumbnailBlob: new Blob([new Uint8Array(5)]),
    },
    {
      aggregateId: 'active-video',
      aggregateKind: 'video-project' as const,
      thumbnailBlob: new Blob([new Uint8Array(100)]),
    },
    {
      aggregateId: 'trashed-video',
      aggregateKind: 'video-project' as const,
      previewBlob: new Blob([new Uint8Array(17)]),
      thumbnailBlob: new Blob([new Uint8Array(11)]),
    },
    {
      aggregateId: 'active-scenario',
      aggregateKind: 'scenario' as const,
      previewBlob: new Blob([new Uint8Array(200)]),
      thumbnailBlob: new Blob([new Uint8Array(100)]),
    },
    {
      aggregateId: 'trashed-scenario',
      aggregateKind: 'scenario' as const,
      thumbnailBlob: new Blob([new Uint8Array(23)]),
    },
  ];
  const presentationsByKey = new Map(
    allPresentations.map((entry) => [`${entry.aggregateKind}:${entry.aggregateId}`, entry])
  );

  const activeImage = {
    id: 'active-image',
    size: 500,
    source: { kind: 'screenshot' },
    lifecycle: { storageClass: 'library' },
  };
  const legacyImage = {
    id: 'legacy-image',
    size: 19,
    source: { kind: 'screenshot' },
    lifecycle: { storageClass: 'library', trashedAt: 1 },
  };
  mocks.listMediaLibrary.mockResolvedValue([activeImage, legacyImage]);
  mocks.listTrashedMediaLibrary.mockResolvedValue([legacyImage]);
  mocks.listVideoProjectEntries.mockResolvedValue([activeVideo, trashedVideo]);
  mocks.listTrashedVideoProjectEntries.mockResolvedValue([trashedVideo]);
  mocks.listCommittedScenarioTrashHeads.mockResolvedValue([
    {
      id: 'active-scenario',
      updatedAt: 2,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'library' },
    },
    {
      id: 'trashed-scenario',
      updatedAt: 1,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'temporary', trashedAt: 3 },
    },
  ]);
  mocks.listScenarioProjectEntries.mockResolvedValue([activeScenario, trashedScenario]);
  mocks.listScenarioExportsByProject.mockResolvedValue(
    new Map([
      ['active-scenario', [{ id: 'exp-1', size: 13, trashState: { updatedAt: 1, trashedAt: 1 } }]],
      ['trashed-scenario', []],
    ])
  );
  mocks.readCommittedScenarioProjectEntry.mockImplementation(async (id: string) =>
    id === 'active-scenario'
      ? activeScenario
      : id === 'trashed-scenario'
        ? trashedScenario
        : undefined
  );
  mocks.readStoredImageWorkspace.mockImplementation(async (id: string) =>
    id === 'legacy-image' ? legacyWorkspace : id === 'active-image' ? activeWorkspace : undefined
  );
  mocks.getAggregatePresentation.mockImplementation(async (ref: { kind: string; id: string }) =>
    presentationsByKey.get(`${ref.kind}:${ref.id}`)
  );
  mocks.recoverAndListStoredImageWorkspaces.mockResolvedValue([activeWorkspace, legacyWorkspace]);
  mocks.listAggregatePresentations.mockResolvedValue(allPresentations);

  const refs = [createRef('asset-active', 999), createRef('asset-image', 29)];
  const targeted = createTargetedAssetDb({ refs });
  mocks.initDB.mockResolvedValueOnce(targeted.db);

  const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const expectedTrashBytes =
    19 +
    jsonBytes(legacyWorkspace) +
    29 +
    jsonBytes(trashedVideo.project) +
    jsonBytes(trashedScenario.project) +
    13 +
    5 +
    7 +
    11 +
    17 +
    23;

  await expect(getLibraryTrashStorageBytes()).resolves.toBe(expectedTrashBytes);
  expect(mocks.listMediaLibrary).not.toHaveBeenCalled();
  expect(mocks.listVideoProjectEntries).not.toHaveBeenCalled();
  expect(mocks.listTrashedMediaLibrary).toHaveBeenCalledExactlyOnceWith({
    includeProjectRetained: true,
  });
  expect(mocks.listTrashedVideoProjectEntries).toHaveBeenCalledExactlyOnceWith({});
  expect(mocks.listStoredImageWorkspaces).not.toHaveBeenCalled();
  expect(mocks.recoverAndListStoredImageWorkspaces).not.toHaveBeenCalled();
  expect(mocks.listAggregatePresentations).not.toHaveBeenCalled();
  expect(mocks.readStoredImageWorkspace.mock.calls).toEqual([
    ['legacy-image', { reportInvalid: false }],
  ]);
  expect(mocks.getAggregatePresentation.mock.calls.map(([ref]) => ref)).toEqual([
    { kind: 'image', id: 'legacy-image' },
    { kind: 'video-project', id: 'trashed-video' },
    { kind: 'scenario', id: 'trashed-scenario' },
  ]);

  mocks.runMutation.mockImplementationOnce(async (effect) =>
    effect({
      getAll: vi.fn(async (storeName: string) => (storeName === 'asset_refs' ? refs : [])),
    })
  );
  const fullUsage = await getLibraryStorageUsage();
  expect(fullUsage.trashBytes).toBe(expectedTrashBytes);
});

it('distinguishes identical raw IDs across image, video-project, and scenario presentation kinds', async () => {
  const sharedVideo = {
    id: 'shared-id',
    lifecycle: { storageClass: 'library' as const, trashedAt: 2 },
    project: { title: 'V' },
  };
  const sharedScenario = {
    id: 'shared-id',
    lifecycle: { storageClass: 'library' as const, trashedAt: 3 },
    project: { title: 'S' },
  };
  const activeMixedScenario = {
    id: 'mixed-id',
    lifecycle: { storageClass: 'library' as const },
    project: { title: 'Active S' },
  };
  const presentationsByKey = new Map([
    [
      'image:shared-id',
      {
        aggregateId: 'shared-id',
        aggregateKind: 'image',
        thumbnailBlob: new Blob([new Uint8Array(3)]),
      },
    ],
    [
      'video-project:shared-id',
      {
        aggregateId: 'shared-id',
        aggregateKind: 'video-project',
        thumbnailBlob: new Blob([new Uint8Array(5)]),
      },
    ],
    [
      'scenario:shared-id',
      {
        aggregateId: 'shared-id',
        aggregateKind: 'scenario',
        thumbnailBlob: new Blob([new Uint8Array(7)]),
      },
    ],
    [
      'image:mixed-id',
      {
        aggregateId: 'mixed-id',
        aggregateKind: 'image',
        thumbnailBlob: new Blob([new Uint8Array(11)]),
      },
    ],
    [
      'scenario:mixed-id',
      {
        aggregateId: 'mixed-id',
        aggregateKind: 'scenario',
        thumbnailBlob: new Blob([new Uint8Array(100)]),
      },
    ],
  ]);

  mocks.listTrashedMediaLibrary.mockResolvedValue([
    {
      id: 'shared-id',
      size: 10,
      source: { kind: 'screenshot' },
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
    {
      id: 'mixed-id',
      size: 4,
      source: { kind: 'screenshot' },
      lifecycle: { storageClass: 'library', trashedAt: 4 },
    },
  ]);
  mocks.listTrashedVideoProjectEntries.mockResolvedValue([sharedVideo]);
  mocks.listCommittedScenarioTrashHeads.mockResolvedValue([
    {
      id: 'shared-id',
      updatedAt: 2,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'library', trashedAt: 3 },
    },
    {
      id: 'mixed-id',
      updatedAt: 1,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'library' },
    },
  ]);
  mocks.listScenarioExportsByProject.mockResolvedValue(
    new Map([
      ['shared-id', []],
      ['mixed-id', [{ id: 'exp-mixed', size: 6, trashState: { updatedAt: 1, trashedAt: 1 } }]],
    ])
  );
  mocks.readCommittedScenarioProjectEntry.mockImplementation(async (id: string) =>
    id === 'shared-id' ? sharedScenario : id === 'mixed-id' ? activeMixedScenario : undefined
  );
  mocks.getAggregatePresentation.mockImplementation(async (ref: { kind: string; id: string }) =>
    presentationsByKey.get(`${ref.kind}:${ref.id}`)
  );

  const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const expectedTrashBytes =
    10 +
    4 +
    jsonBytes(sharedVideo.project) +
    jsonBytes(sharedScenario.project) +
    6 +
    3 +
    5 +
    7 +
    11;

  await expect(getLibraryTrashStorageBytes()).resolves.toBe(expectedTrashBytes);
  expect(mocks.getAggregatePresentation.mock.calls.map(([ref]) => ref)).toEqual([
    { kind: 'image', id: 'shared-id' },
    { kind: 'image', id: 'mixed-id' },
    { kind: 'video-project', id: 'shared-id' },
    { kind: 'scenario', id: 'shared-id' },
  ]);
});

it('skips unavailable workspaces and presentations while counting valid Trash bytes', async () => {
  const validWorkspace = { aggregateId: 'valid-image', document: { assets: [] } };
  const videoProject = { title: 'V' };
  mocks.listTrashedMediaLibrary.mockResolvedValue([
    {
      id: 'missing-ws',
      size: 5,
      source: { kind: 'screenshot' },
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
    {
      id: 'mismatched-ws',
      size: 5,
      source: { kind: 'screenshot' },
      lifecycle: { storageClass: 'library', trashedAt: 2 },
    },
    {
      id: 'valid-image',
      size: 5,
      source: { kind: 'screenshot' },
      lifecycle: { storageClass: 'library', trashedAt: 3 },
    },
  ]);
  mocks.listTrashedVideoProjectEntries.mockResolvedValue([
    {
      id: 'missing-pres',
      project: videoProject,
      lifecycle: { storageClass: 'library', trashedAt: 4 },
    },
    {
      id: 'mismatched-pres',
      project: videoProject,
      lifecycle: { storageClass: 'library', trashedAt: 5 },
    },
  ]);
  mocks.readStoredImageWorkspace.mockImplementation(async (id: string) => {
    if (id === 'mismatched-ws') return { aggregateId: 'other-id', document: { assets: [] } };
    if (id === 'valid-image') return validWorkspace;
    return undefined;
  });
  mocks.getAggregatePresentation.mockImplementation(async (ref: { kind: string; id: string }) => {
    if (ref.kind === 'image' && ref.id === 'mismatched-ws') {
      return {
        aggregateId: 'other-id',
        aggregateKind: 'image',
        thumbnailBlob: new Blob([new Uint8Array(50)]),
      };
    }
    if (ref.kind === 'image' && ref.id === 'valid-image') {
      return {
        aggregateId: 'valid-image',
        aggregateKind: 'image',
        thumbnailBlob: new Blob([new Uint8Array(9)]),
      };
    }
    if (ref.kind === 'video-project' && ref.id === 'mismatched-pres') {
      return {
        aggregateId: 'mismatched-pres',
        aggregateKind: 'image',
        thumbnailBlob: new Blob([new Uint8Array(60)]),
      };
    }
    return undefined;
  });

  const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  await expect(getLibraryTrashStorageBytes()).resolves.toBe(
    15 + jsonBytes(validWorkspace) + 2 * jsonBytes(videoProject) + 9
  );
});

it('bounds concurrent targeted image workspace and presentation reads', async () => {
  const count = 18;
  mocks.listTrashedMediaLibrary.mockResolvedValue(
    Array.from({ length: count }, (_, index) => ({
      id: `img-${index}`,
      size: 0,
      source: { kind: 'screenshot' },
      lifecycle: { storageClass: 'library', trashedAt: index + 1 },
    }))
  );
  let wsInFlight = 0;
  let wsMaxInFlight = 0;
  let presInFlight = 0;
  let presMaxInFlight = 0;
  const workspaces = Array.from({ length: count }, (_, index) => ({
    aggregateId: `img-${index}`,
    document: { assets: [] },
  }));
  const workspacesById = new Map(workspaces.map((ws) => [ws.aggregateId, ws]));
  mocks.readStoredImageWorkspace.mockImplementation(async (id: string) => {
    wsInFlight += 1;
    wsMaxInFlight = Math.max(wsMaxInFlight, wsInFlight);
    await Promise.resolve();
    wsInFlight -= 1;
    return workspacesById.get(id);
  });
  mocks.getAggregatePresentation.mockImplementation(async (ref: { kind: string; id: string }) => {
    presInFlight += 1;
    presMaxInFlight = Math.max(presMaxInFlight, presInFlight);
    await Promise.resolve();
    presInFlight -= 1;
    return {
      aggregateId: ref.id,
      aggregateKind: ref.kind,
      thumbnailBlob: new Blob([new Uint8Array(10)]),
    };
  });

  const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const expected = workspaces.reduce((sum, ws) => sum + jsonBytes(ws) + 10, 0);
  await expect(getLibraryTrashStorageBytes()).resolves.toBe(expected);
  expect(mocks.readStoredImageWorkspace).toHaveBeenCalledTimes(count);
  expect(mocks.getAggregatePresentation).toHaveBeenCalledTimes(count);
  expect(wsMaxInFlight).toBeGreaterThan(1);
  expect(wsMaxInFlight).toBeLessThanOrEqual(8);
  expect(presMaxInFlight).toBeGreaterThan(1);
  expect(presMaxInFlight).toBeLessThanOrEqual(8);
});

it('rejects Trash measurement on targeted workspace or presentation read errors and succeeds on retry', async () => {
  const workspace = { aggregateId: 'img-1', document: { assets: [] } };
  mocks.listTrashedMediaLibrary.mockResolvedValue([
    {
      id: 'img-1',
      size: 7,
      source: { kind: 'screenshot' },
      lifecycle: { storageClass: 'library', trashedAt: 1 },
    },
  ]);

  mocks.readStoredImageWorkspace.mockRejectedValueOnce(new Error('Workspace read failed'));
  await expect(getLibraryTrashStorageBytes()).rejects.toThrow('Workspace read failed');
  expect(mocks.getAggregatePresentation).not.toHaveBeenCalled();
  expect(mocks.initDB).not.toHaveBeenCalled();

  mocks.readStoredImageWorkspace.mockResolvedValueOnce(undefined);
  mocks.getAggregatePresentation.mockRejectedValueOnce(new Error('Presentation read failed'));
  await expect(getLibraryTrashStorageBytes()).rejects.toThrow('Presentation read failed');
  expect(mocks.initDB).not.toHaveBeenCalled();

  mocks.readStoredImageWorkspace.mockResolvedValueOnce(workspace);
  mocks.getAggregatePresentation.mockResolvedValueOnce({
    aggregateId: 'img-1',
    aggregateKind: 'image',
    thumbnailBlob: new Blob([new Uint8Array(5)]),
  });
  const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  await expect(getLibraryTrashStorageBytes()).resolves.toBe(7 + jsonBytes(workspace) + 5);
});

it('stops targeted image workspace and presentation batches on AbortSignal cancellation', async () => {
  const count = 18;
  mocks.listTrashedMediaLibrary.mockResolvedValue(
    Array.from({ length: count }, (_, index) => ({
      id: `img-${index}`,
      size: 0,
      source: { kind: 'stored-asset', assetId: 'asset-1' },
      lifecycle: { storageClass: 'library', trashedAt: index + 1 },
    }))
  );

  const wsAbort = new AbortController();
  mocks.readStoredImageWorkspace.mockImplementation(async (id: string) => {
    wsAbort.abort();
    await Promise.resolve();
    return { aggregateId: id, document: { assets: [] } };
  });
  await expect(getLibraryTrashStorageBytes({ signal: wsAbort.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(mocks.listTrashedMediaLibrary).toHaveBeenCalledWith({
    includeProjectRetained: true,
    signal: wsAbort.signal,
  });
  expect(mocks.listTrashedVideoProjectEntries).toHaveBeenCalledWith({
    signal: wsAbort.signal,
  });
  expect(mocks.listMediaLibrary).not.toHaveBeenCalled();
  expect(mocks.listVideoProjectEntries).not.toHaveBeenCalled();
  expect(mocks.readStoredImageWorkspace.mock.calls.length).toBeLessThan(count);
  expect(mocks.readStoredImageWorkspace).toHaveBeenCalledWith('img-0', {
    reportInvalid: false,
    signal: wsAbort.signal,
  });
  expect(mocks.getAggregatePresentation).not.toHaveBeenCalled();
  expect(mocks.initDB).not.toHaveBeenCalled();

  mocks.readStoredImageWorkspace.mockClear();
  mocks.readStoredImageWorkspace.mockResolvedValue(undefined);
  const presAbort = new AbortController();
  mocks.getAggregatePresentation.mockImplementation(async (ref: { kind: string; id: string }) => {
    presAbort.abort();
    await Promise.resolve();
    return {
      aggregateId: ref.id,
      aggregateKind: ref.kind,
      thumbnailBlob: new Blob([new Uint8Array(5)]),
    };
  });
  await expect(getLibraryTrashStorageBytes({ signal: presAbort.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(mocks.getAggregatePresentation.mock.calls.length).toBeLessThan(count);
  expect(mocks.getAggregatePresentation).toHaveBeenCalledWith(
    { kind: 'image', id: 'img-0' },
    { signal: presAbort.signal }
  );
  expect(mocks.initDB).not.toHaveBeenCalled();
});
