import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getMediaThumbnail: vi.fn(),
  listAggregatePresentations: vi.fn(),
  listCommittedScenarioTrashHeads: vi.fn(),
  recoverAndListStoredImageWorkspaces: vi.fn(),
  listStoredImageWorkspaces: vi.fn(),
  listMediaLibrary: vi.fn(),
  listScenarioAssets: vi.fn(),
  listScenarioExportsByProject: vi.fn(),
  listScenarioProjectEntries: vi.fn(),
  listStoredScenarioStepEditorDocuments: vi.fn(),
  listVideoProjectEntries: vi.fn(),
  readCommittedScenarioProjectEntry: vi.fn(),
  runMutation: vi.fn(),
}));

vi.mock('../aggregate-presentations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../aggregate-presentations')>()),
  listAggregatePresentations: mocks.listAggregatePresentations,
}));
vi.mock('../image-workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../image-workspaces')>()),
  recoverAndListStoredImageWorkspaces: mocks.recoverAndListStoredImageWorkspaces,
  listStoredImageWorkspaces: mocks.listStoredImageWorkspaces,
}));
vi.mock('../media-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../media-library')>()),
  getMediaThumbnail: mocks.getMediaThumbnail,
  listMediaLibrary: mocks.listMediaLibrary,
}));
vi.mock('../projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../projects')>()),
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
vi.mock('../infrastructure/indexed-db/mutation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infrastructure/indexed-db/mutation')>()),
  runWithIndexedDbMutation: mocks.runMutation,
}));

import { getLibraryStorageUsage, getLibraryTrashStorageBytes } from './usage';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listAggregatePresentations.mockResolvedValue([]);
  mocks.listCommittedScenarioTrashHeads.mockResolvedValue([]);
  mocks.getMediaThumbnail.mockResolvedValue(undefined);
  mocks.recoverAndListStoredImageWorkspaces.mockResolvedValue([]);
  mocks.listStoredImageWorkspaces.mockResolvedValue([]);
  mocks.listStoredScenarioStepEditorDocuments.mockResolvedValue([]);
  mocks.listScenarioProjectEntries.mockResolvedValue([]);
  mocks.listScenarioAssets.mockResolvedValue([]);
  mocks.listScenarioExportsByProject.mockResolvedValue(new Map());
  mocks.listVideoProjectEntries.mockResolvedValue([]);
  mocks.readCommittedScenarioProjectEntry.mockResolvedValue(undefined);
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

    mocks.listScenarioProjectEntries.mockClear();
    mocks.listCommittedScenarioTrashHeads.mockClear();
    mocks.listScenarioExportsByProject.mockClear();
    mocks.readCommittedScenarioProjectEntry.mockClear();
    mocks.listScenarioAssets.mockClear();
    mocks.listStoredScenarioStepEditorDocuments.mockClear();
    mocks.getMediaThumbnail.mockClear();
    await expect(getLibraryTrashStorageBytes()).resolves.toBe(
      (parentTrashed ? projectBytes : 0) + (exportTrashed ? 20 : 0)
    );
    expect(mocks.listScenarioProjectEntries).not.toHaveBeenCalled();
    expect(mocks.listCommittedScenarioTrashHeads).toHaveBeenCalledOnce();
    expect(mocks.listScenarioExportsByProject).toHaveBeenCalledExactlyOnceWith(['scenario']);
    if (parentTrashed || exportTrashed) {
      expect(mocks.readCommittedScenarioProjectEntry).toHaveBeenCalledExactlyOnceWith('scenario');
    } else {
      expect(mocks.readCommittedScenarioProjectEntry).not.toHaveBeenCalled();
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
  mocks.listMediaLibrary.mockResolvedValue([
    {
      id: 'image',
      size: imageBytes,
      hasThumbnail: true,
      source: { kind: 'screenshot' },
      lifecycle: { storageClass: 'library', trashedAt: 0 },
    },
    {
      id: 'active',
      size: assetBytes,
      hasThumbnail: true,
      source: { kind: 'stored-asset', assetId: 'shared' },
    },
  ]);
  mocks.recoverAndListStoredImageWorkspaces.mockResolvedValue([workspace]);
  mocks.listStoredImageWorkspaces.mockResolvedValue([workspace]);
  mocks.getMediaThumbnail.mockImplementation(async (id: string) =>
    id === 'image' ? { blob: new Blob([new Uint8Array(11)]) } : undefined
  );
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getAll: vi.fn(async (store: string) =>
        store === 'asset_refs' ? [createRef('shared', assetBytes)] : []
      ),
    })
  );
  const retained =
    imageBytes + assetBytes + 11 + new TextEncoder().encode(JSON.stringify(workspace)).byteLength;
  await expect(getLibraryStorageUsage()).resolves.toEqual({
    draftsBytes: 0,
    libraryBytes: retained,
    totalBytes: retained,
    trashBytes: retained,
  });
  mocks.getMediaThumbnail.mockClear();
  mocks.recoverAndListStoredImageWorkspaces.mockClear();
  await expect(getLibraryTrashStorageBytes()).resolves.toBe(retained);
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
  mocks.listAggregatePresentations.mockResolvedValue([
    {
      aggregateId: 'active-unrelated',
      aggregateKind: 'scenario',
      previewBlob: new Blob(['ignored']),
      thumbnailBlob: new Blob(['ignored']),
    },
    {
      aggregateId: 'active-parent',
      aggregateKind: 'scenario',
      previewBlob: new Blob(['ignored']),
      thumbnailBlob: new Blob(['ignored']),
    },
    {
      aggregateId: 'trashed-parent',
      aggregateKind: 'scenario',
      previewBlob: new Blob(['prev']),
      thumbnailBlob: new Blob(['thumb']),
    },
  ]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getAll: vi.fn(async (storeName: string) =>
        storeName === 'asset_refs' ? [createRef('shared-asset', 17)] : []
      ),
    })
  );

  const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const expectedTrashBytes =
    jsonBytes(trashedProject) + 17 + jsonBytes(stepDocument) + 3 + 13 + 7 + 4 + 5;

  await expect(getLibraryTrashStorageBytes()).resolves.toBe(expectedTrashBytes);
  expect(mocks.listScenarioProjectEntries).not.toHaveBeenCalled();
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
