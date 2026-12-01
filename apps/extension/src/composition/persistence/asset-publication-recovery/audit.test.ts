import {
  createRetentionDatabaseFixture,
  createTargetAssetDatabaseFixture,
} from '../assets/retention-authority.test-support';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPagePackageManifestFixture as createWebSnapshotManifest } from '../../../features/web-snapshot/manifest.test-support';

const mocks = vi.hoisted(() => ({
  deleteObject: vi.fn(),
  journals: vi.fn(),
  objectLock: vi.fn(),
  objects: vi.fn(),
  runMutation: vi.fn(),
  writing: vi.fn(),
}));

vi.mock('../assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../assets')>()),
  deleteAssetObject: mocks.deleteObject,
  listAssetObjectIds: mocks.objects,
  listReadyJournals: mocks.journals,
  listWritingAssetIds: mocks.writing,
  runWithAssetObjectLockIfAvailable: mocks.objectLock,
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: mocks.runMutation,
}));

import {
  auditDurableAssets,
  collectOrphanAssetObjects,
  collectOrphanAssetObjectsDuringIdle,
} from './audit';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deleteObject.mockResolvedValue(undefined);
  mocks.objectLock.mockImplementation(async (_assetId, effect) => effect());
  mocks.journals.mockResolvedValue([]);
  mocks.objects.mockResolvedValue(['asset-live', 'orphan', 'ready', 'writing']);
  mocks.writing.mockResolvedValue(['writing']);
  mocks.journals.mockResolvedValue([
    {
      assetRefs: [createRef('ready')],
      createdAt: 1,
      domain: 'recording-assets',
      journalId: 'journal-ready',
      payload: {},
    },
  ]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(
      createRetentionDatabaseFixture(async (store: string) => {
        if (store === 'asset_refs') return [createRef('asset-live'), createRef('asset-missing')];
        if (store === 'asset_owners') {
          return [
            { assetId: 'asset-live', ownerId: 'recording-1', ownerKind: 'recording', role: 'body' },
            {
              assetId: 'asset-missing',
              ownerId: 'recording-2',
              ownerKind: 'recording',
              role: 'body',
            },
            { assetId: 'no-ref', ownerId: 'recording-3', ownerKind: 'recording', role: 'body' },
          ];
        }
        if (store === 'recordings') {
          return [
            createRecording('recording-1', 'asset-live'),
            createRecording('recording-2', 'different-asset'),
          ];
        }
        return [];
      })
    )
  );
});

it('reports cross-domain authority drift while protecting ready and active-writing objects', async () => {
  await expect(auditDurableAssets()).resolves.toMatchObject({
    objectsWithoutAuthority: ['orphan'],
    ownersWithoutRefs: [expect.objectContaining({ assetId: 'no-ref' })],
    ownerMetadataMismatches: expect.arrayContaining([
      expect.objectContaining({ assetId: 'asset-missing' }),
      expect.objectContaining({ assetId: 'no-ref' }),
      expect.objectContaining({ assetId: 'different-asset' }),
    ]),
    refsWithoutObjects: [expect.objectContaining({ assetId: 'asset-missing' })],
  });
});

it.each([
  ['recordings', createRecording('recording-owner-missing', 'asset-domain')],
  ['project_assets', createProjectAsset('project-owner-missing', 'asset-domain')],
  ['project_exports', createProjectExport('export-owner-missing', 'asset-domain')],
  ['scenario_assets', createScenarioAsset('scenario-owner-missing', 'asset-domain')],
])('reports a required %s owner missing from an otherwise referenced asset', async (store, row) => {
  mocks.objects.mockResolvedValue(['asset-domain']);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(
      createRetentionDatabaseFixture(async (requestedStore: string) => {
        if (requestedStore === 'asset_refs') return [createRef('asset-domain')];
        if (requestedStore === store) return [row];
        return [];
      })
    )
  );

  const report = await auditDurableAssets();

  expect(report.ownerMetadataMismatches).toEqual([
    expect.objectContaining({ assetId: 'asset-domain', role: 'body' }),
  ]);
});

it('audits package and screenshot ownership for a web snapshot independently', async () => {
  mocks.objects.mockResolvedValue(['package-asset', 'screenshot-asset']);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(
      createRetentionDatabaseFixture(async (store: string) => {
        if (store === 'asset_refs') {
          return [createRef('package-asset'), createRef('screenshot-asset')];
        }
        if (store === 'asset_owners') {
          return [
            {
              assetId: 'package-asset',
              ownerId: 'snapshot-1',
              ownerKind: 'web-snapshot',
              role: 'package',
            },
          ];
        }
        if (store === 'web_snapshots') return [createWebSnapshot()];
        return [];
      })
    )
  );

  const report = await auditDurableAssets();

  expect(report.ownerMetadataMismatches).toEqual([
    expect.objectContaining({
      assetId: 'screenshot-asset',
      ownerKind: 'web-snapshot',
      role: 'screenshot',
    }),
  ]);
});

it('reports only the missing owner when domains share an immutable asset', async () => {
  mocks.objects.mockResolvedValue(['asset-shared']);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(
      createRetentionDatabaseFixture(async (store: string) => {
        if (store === 'asset_refs') return [createRef('asset-shared')];
        if (store === 'asset_owners') {
          return [
            {
              assetId: 'asset-shared',
              ownerId: 'project-shared',
              ownerKind: 'project-asset',
              role: 'body',
            },
          ];
        }
        if (store === 'recordings') return [createRecording('recording-shared', 'asset-shared')];
        if (store === 'project_assets')
          return [createProjectAsset('project-shared', 'asset-shared')];
        return [];
      })
    )
  );

  const report = await auditDurableAssets();

  expect(report.ownerMetadataMismatches).toEqual([
    expect.objectContaining({ ownerId: 'recording-shared', ownerKind: 'recording' }),
  ]);
});

it('deletes only objects with no ref, ready journal, or writing marker', async () => {
  await collectOrphanAssetObjects();

  expect(mocks.deleteObject).toHaveBeenCalledOnce();
  expect(mocks.deleteObject).toHaveBeenCalledWith('orphan');
});

it('protects a prepared Page Package output while its job journal is ready', async () => {
  mocks.objects.mockResolvedValue(['page-package-output']);
  mocks.writing.mockResolvedValue([]);
  mocks.journals.mockResolvedValue([
    {
      assetRefs: [createRef('page-package-output')],
      createdAt: 1,
      domain: 'page-package-job-temp',
      journalId: 'page-package-output-journal',
      payload: {
        downloadOperationId: 'download-operation',
        filename: 'page-package.zip',
        jobId: 'job',
        kind: 'download-output',
      },
    },
  ]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(createRetentionDatabaseFixture(async () => []))
  );

  await collectOrphanAssetObjects();

  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('revalidates IDB authority after acquiring the object lock', async () => {
  let snapshotCount = 0;
  mocks.objects.mockResolvedValue(['published-during-collection']);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) => {
    snapshotCount += 1;
    return effect(
      createRetentionDatabaseFixture(async (store: string) => {
        if (store === 'asset_refs' && snapshotCount > 1)
          return [createRef('published-during-collection')];
        return [];
      })
    );
  });

  await collectOrphanAssetObjects();

  expect(mocks.objectLock).toHaveBeenCalledWith(
    'published-during-collection',
    expect.any(Function)
  );
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('protects rollback bytes recorded by a replace operation during collector revalidation', async () => {
  let snapshotCount = 0;
  mocks.objects.mockResolvedValue(['rollback-object']);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) => {
    snapshotCount += 1;
    return effect(
      createRetentionDatabaseFixture(async (store: string) => {
        if (store === 'asset_operations' && snapshotCount > 1) {
          return [
            {
              compensations: [],
              createdAt: 1,
              kind: 'backup-restore',
              obsoleteAssetIds: ['rollback-object'],
              operationId: 'replace-operation',
              status: 'pending',
              updatedAt: 1,
            },
          ];
        }
        return [];
      })
    );
  });

  await collectOrphanAssetObjects();

  expect(mocks.objectLock).toHaveBeenCalledWith('rollback-object', expect.any(Function));
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('fails closed when persisted asset authority cannot be parsed', async () => {
  mocks.objects.mockResolvedValue(['unknown-object']);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(
      createRetentionDatabaseFixture(async (store: string) =>
        store === 'asset_refs' ? [{ invalid: true }] : []
      )
    )
  );

  await expect(collectOrphanAssetObjects()).resolves.toMatchObject({ authorityValid: false });
  expect(mocks.objectLock).not.toHaveBeenCalled();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('reports embedded binary metadata across nested editor document values', async () => {
  const deeplyNested: Record<string, unknown> = {};
  let cursor = deeplyNested;
  for (let depth = 0; depth < 66; depth += 1) {
    const child: Record<string, unknown> = {};
    cursor['child'] = child;
    cursor = child;
  }
  mocks.objects.mockResolvedValue([]);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(
      createRetentionDatabaseFixture(async (store: string) => {
        if (store === 'image_workspaces') {
          return [
            { document: { source: 'data:image/png;base64,AAAA' } },
            { document: ['blob:https://example.com/object', new Blob(['binary'])] },
            deeplyNested,
          ];
        }
        return [];
      })
    )
  );

  const report = await auditDurableAssets();

  expect(report.embeddedBinaryMetadata).toEqual(
    expect.arrayContaining([
      expect.stringContaining('.document.source'),
      expect.stringContaining('.document[0]'),
      expect.stringContaining('.document[1]'),
    ])
  );
});

it('fails closed when operation and editor-document rows are invalid', async () => {
  mocks.objects.mockResolvedValue([]);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(
      createRetentionDatabaseFixture(async (store: string) =>
        store === 'asset_operations' || store === 'image_workspaces' ? [{ invalid: true }] : []
      )
    )
  );

  await expect(auditDurableAssets()).resolves.toMatchObject({ authorityValid: false });
});

function createRef(assetId: string) {
  return {
    assetId,
    createdAt: 1,
    location: { kind: 'opfs' as const, objectKey: `objects/${assetId}` },
    mimeType: 'video/webm',
    sha256: null,
    size: 3,
  };
}

function createRecording(id: string, assetId: string) {
  return {
    assetId,
    createdAt: 1,
    filename: `${id}.webm`,
    id,
    mimeType: 'video/webm',
    size: 3,
  };
}

function createWebSnapshot() {
  return {
    createdAt: 1,
    id: 'snapshot-1',
    manifest: createWebSnapshotManifest({
      id: 'snapshot-1',
      source: { faviconUrl: null, title: 'Page', url: 'https://example.com/' },
    }),
    packageAssetId: 'package-asset',
    screenshotAssetId: 'screenshot-asset',
    screenshotMimeType: 'image/png',
    screenshotSize: 3,
    size: 3,
    updatedAt: 2,
  };
}

function createProjectAsset(id: string, assetId: string) {
  return {
    assetId,
    createdAt: 1,
    id,
    mimeType: 'video/webm',
    size: 3,
  };
}

function createProjectExport(id: string, assetId: string) {
  return {
    assetId,
    createdAt: 1,
    duration: 1,
    filename: `${id}.webm`,
    fps: 30,
    height: 100,
    id,
    mimeType: 'video/webm',
    projectId: 'project-1',
    size: 3,
    width: 100,
  };
}

function createScenarioAsset(id: string, assetId: string) {
  return {
    assetId,
    createdAt: 1,
    galleryAssetId: null,
    height: 1,
    id,
    mimeType: 'image/png',
    projectId: 'scenario-project',
    size: 3,
    width: 1,
  };
}

it('recognizes immutable HTML catalogue bodies as their own required graph edge', async () => {
  const ref = { ...createRef('html-body'), mimeType: 'text/html', size: 4 };
  const row = {
    id: 'saved',
    projectId: 'project',
    format: 'html',
    filename: 'saved.html',
    createdAt: 1,
    size: 4,
    html: { mode: 'tour', assetId: ref.assetId },
  };
  const owner = {
    assetId: ref.assetId,
    ownerId: row.id,
    ownerKind: 'scenario-export',
    role: 'body',
  };
  mocks.objects.mockResolvedValue([ref.assetId]);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(
      createRetentionDatabaseFixture(async (name: string) =>
        name === 'asset_refs'
          ? [ref]
          : name === 'asset_owners'
            ? [owner]
            : name === 'scenario_exports'
              ? [row]
              : []
      )
    )
  );
  const report = await auditDurableAssets();
  expect(report.authorityValid).toBe(true);
  expect(report.ownerMetadataMismatches).toEqual([]);
  expect(report.objectsWithoutAuthority).toEqual([]);
});

it.each(['owner', 'source'] as const)(
  'preserves bytes whose %s remains after its ref disappeared',
  async (authority) => {
    mocks.objects.mockResolvedValue(['retained']);
    mocks.journals.mockResolvedValue([]);
    mocks.writing.mockResolvedValue([]);
    mocks.runMutation.mockImplementation(async (callback) =>
      callback(
        createRetentionDatabaseFixture(async (store: string) => {
          if (authority === 'owner' && store === 'asset_owners')
            return [{ assetId: 'retained', ownerId: 'r', ownerKind: 'recording', role: 'body' }];
          if (authority === 'source' && store === 'recordings')
            return [createRecording('r', 'retained')];
          return [];
        })
      )
    );
    await collectOrphanAssetObjects();
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  }
);

it('projects stored Library source ownership independently of project resources', async () => {
  const { createMediaLibraryEntry } = await import('../projects/index.test-support');
  const material = createMediaLibraryEntry({
    id: 'independent-image',
    source: { kind: 'stored-asset', assetId: 'retained' },
  });
  mocks.objects.mockResolvedValue(['retained']);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (callback) =>
    callback(
      createRetentionDatabaseFixture(async (store: string) =>
        store === 'media_library' ? [material] : []
      )
    )
  );
  const report = await collectOrphanAssetObjects();
  expect(report.objectsWithoutAuthority).toEqual([]);
  expect(report.ownerMetadataMismatches).toContainEqual({
    assetId: 'retained',
    ownerKind: 'media-library',
    ownerId: material.id,
    role: 'source',
  });
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it.each([
  ['image-workspace', { refs: [createRef('pending-shared')] }],
  ['scenario-project', { children: { assetPuts: [{ assetId: 'pending-shared' }] } }],
  [
    'scenario-project',
    { children: { editorDocumentPuts: [{ assetRefs: [createRef('pending-shared')] }] } },
  ],
])(
  'protects pending shared refs in the %s publication payload before an owner is committed',
  async (domain, payload) => {
    mocks.objects.mockResolvedValue(['pending-shared']);
    mocks.writing.mockResolvedValue([]);
    mocks.journals.mockResolvedValue([
      { assetRefs: [], createdAt: 1, domain, journalId: 'pending', payload },
    ]);
    await collectOrphanAssetObjects();
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  }
);

it('preserves old objects named only by unresolved compensation records', async () => {
  mocks.objects.mockResolvedValue(['rollback-byte']);
  mocks.journals.mockResolvedValue([]);
  mocks.writing.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(
      createRetentionDatabaseFixture(async (store: string) =>
        store === 'asset_operations'
          ? [
              {
                kind: 'backup-restore',
                status: 'pending',
                operationId: 'legacy',
                createdAt: 1,
                updatedAt: 1,
                obsoleteAssetIds: [],
                compensations: [
                  {
                    assetId: 'new-byte',
                    journalId: 'legacy-ready',
                    nextMediaId: 'legacy',
                    nextOwnerId: 'legacy',
                    previousRecords: { assetRefEntries: [createRef('rollback-byte')] },
                  },
                ],
              },
            ]
          : []
      )
    )
  );
  await collectOrphanAssetObjects();
  expect(mocks.deleteObject).not.toHaveBeenCalled();
});

it('skips deferred physical-delete objects via bounded ROW_REFERENCE_INDEX lookup', async () => {
  const { initDB } = await import('../infrastructure/indexed-db/core');
  const { ROW_REFERENCE_INDEX } = await import('../infrastructure/indexed-db/row-index-contract');
  const { projectRowReferenceKeys } = await import('../assets/retention-index-projection');

  const measureIdleLookup = async (deferredCount: number) => {
    const deferredOps = Array.from({ length: deferredCount }, (_, index) => ({
      assetIds: [`refused-orphan-${index}`],
      createdAt: 1,
      kind: 'physical-delete',
      operationId: `deferred-orphan-op-${index}`,
      refusal: { reason: 'access-denied', recordedAt: 2 },
      status: 'deferred',
      updatedAt: 2,
    }));
    const indexKeys = new Map<string, string>();
    for (const op of deferredOps) {
      for (const refKey of projectRowReferenceKeys('asset_operations', op)) {
        indexKeys.set(refKey, op.operationId);
      }
    }
    const getAllFromIndex = vi.fn(async () => {
      throw new Error('Full status=deferred scan is forbidden');
    });
    const getKey = vi.fn(async (query: string) => indexKeys.get(query));
    const transaction = vi.fn((names: string[], mode: string) => {
      expect(names).toEqual(['asset_operations']);
      expect(mode).toBe('readonly');
      return {
        done: Promise.resolve(),
        abort: vi.fn(),
        objectStore: (storeName: string) => {
          expect(storeName).toBe('asset_operations');
          return {
            index: (indexName: string) => {
              expect(indexName).toBe(ROW_REFERENCE_INDEX);
              return { getKey };
            },
          };
        },
      };
    });
    const core = await import('../infrastructure/indexed-db/core');
    vi.spyOn(core, 'initDB').mockResolvedValueOnce({
      getAllKeys: vi.fn(async () => []),
      getAllFromIndex,
      getKeyFromIndex: vi.fn(async (store: string, index: string, query: unknown) =>
        store === 'asset_operations' && index === 'status' && query === 'deferred'
          ? deferredOps[0]?.operationId
          : undefined
      ),
      transaction,
    } as unknown as Awaited<ReturnType<typeof initDB>>);
    mocks.objects.mockResolvedValue(['refused-orphan-0']);
    mocks.writing.mockResolvedValue([]);
    mocks.journals.mockResolvedValue([]);
    mocks.objectLock.mockClear();
    mocks.deleteObject.mockClear();

    await collectOrphanAssetObjectsDuringIdle(new AbortController().signal);

    expect(getAllFromIndex).not.toHaveBeenCalled();
    expect(mocks.objectLock).not.toHaveBeenCalled();
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    return {
      indexLookups: getKey.mock.calls.length,
      transactions: transaction.mock.calls.length,
    };
  };

  const withOneDeferred = await measureIdleLookup(1);
  const withSixtyFourDeferred = await measureIdleLookup(64);
  expect(withOneDeferred).toEqual({ indexLookups: 1, transactions: 1 });
  expect(withSixtyFourDeferred).toEqual(withOneDeferred);
});

it('does not let more than 32 deferred objects hide the next healthy orphan during idle discovery', async () => {
  const { initDB } = await import('../infrastructure/indexed-db/core');
  const { ROW_REFERENCE_INDEX } = await import('../infrastructure/indexed-db/row-index-contract');
  const { projectRowReferenceKeys } = await import('../assets/retention-index-projection');

  const deferredIds = Array.from(
    { length: 40 },
    (_, index) => `deferred-${String(index).padStart(2, '0')}`
  );
  const deferredOps = deferredIds.map((assetId, index) => ({
    assetIds: [assetId],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: `deferred-op-${index}`,
    refusal: { reason: 'access-denied', recordedAt: 2 },
    status: 'deferred',
    updatedAt: 2,
  }));
  const indexKeys = new Map<string, string>();
  for (const op of deferredOps) {
    for (const refKey of projectRowReferenceKeys('asset_operations', op)) {
      indexKeys.set(refKey, op.operationId);
    }
  }
  const core = await import('../infrastructure/indexed-db/core');
  vi.spyOn(core, 'initDB').mockResolvedValueOnce({
    getAllKeys: vi.fn(async () => []),
    getKeyFromIndex: vi.fn(async (store: string, index: string, query: unknown) =>
      store === 'asset_operations' && index === 'status' && query === 'deferred'
        ? deferredOps[0]?.operationId
        : undefined
    ),
    transaction: vi.fn(() => ({
      done: Promise.resolve(),
      abort: vi.fn(),
      objectStore: () => ({
        index: (indexName: string) => {
          expect(indexName).toBe(ROW_REFERENCE_INDEX);
          return { getKey: async (query: string) => indexKeys.get(query) };
        },
      }),
    })),
  } as unknown as Awaited<ReturnType<typeof initDB>>);
  mocks.objects.mockResolvedValue([...deferredIds, 'healthy-orphan-after-40']);
  mocks.writing.mockResolvedValue([]);
  mocks.journals.mockResolvedValue([]);
  const lockedIds: string[] = [];
  mocks.objectLock.mockImplementation(async (assetId: string, effect: () => Promise<void>) => {
    lockedIds.push(assetId);
    await effect();
  });
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getKeyFromIndex: vi.fn(async (store: string, index: string, query: unknown) =>
        store === 'asset_operations' && index === 'status' && query === 'deferred'
          ? deferredOps[0]?.operationId
          : undefined
      ),
      put: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
      transaction: vi.fn((names: string[], mode: string) => {
        if (mode === 'readonly' && names.length === 1 && names[0] === 'asset_operations') {
          return {
            done: Promise.resolve(),
            abort: vi.fn(),
            objectStore: () => ({
              index: () => ({ getKey: async (query: string) => indexKeys.get(query) }),
            }),
          };
        }
        return createRetentionDatabaseFixture(async () => []).transaction(names);
      }),
    })
  );

  await collectOrphanAssetObjectsDuringIdle(new AbortController().signal).catch(() => undefined);

  expect(lockedIds).toEqual(['healthy-orphan-after-40']);
});

it('skips deferred physical-delete objects during collectOrphanAssetObjects', async () => {
  const deferredOp = {
    assetIds: ['deferred-orphan'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'deferred-op',
    refusal: { reason: 'access-denied', recordedAt: 2 },
    status: 'deferred',
    updatedAt: 2,
  };
  mocks.objects.mockResolvedValue(['deferred-orphan', 'healthy-orphan']);
  mocks.writing.mockResolvedValue([]);
  mocks.journals.mockResolvedValue([]);
  mocks.runMutation.mockImplementation(async (effect) =>
    effect(
      createRetentionDatabaseFixture(async (store: string) =>
        store === 'asset_operations' ? [deferredOp] : []
      )
    )
  );

  await collectOrphanAssetObjects();

  expect(mocks.objectLock).toHaveBeenCalledTimes(1);
  expect(mocks.objectLock).toHaveBeenCalledWith('healthy-orphan', expect.any(Function));
  expect(mocks.deleteObject).toHaveBeenCalledExactlyOnceWith('healthy-orphan');
});

it('skips pending physical-delete objects during idle discovery and deletes healthy neighbor', async () => {
  const { initDB } = await import('../infrastructure/indexed-db/core');
  const { ROW_REFERENCE_INDEX } = await import('../infrastructure/indexed-db/row-index-contract');
  const { projectRowReferenceKeys } = await import('../assets/retention-index-projection');

  const indexedPendingOp = {
    assetIds: ['transient-indexed'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'pending-indexed-op',
    status: 'pending',
    updatedAt: 1,
  };
  const legacyPendingOp = {
    assetIds: ['transient-legacy'],
    createdAt: 1,
    kind: 'physical-delete',
    operationId: 'pending-legacy-op',
    status: 'pending',
    updatedAt: 1,
  };
  const pendingRows = [indexedPendingOp, legacyPendingOp];
  // Simulate preexisting legacy row: only indexedPendingOp has ROW_REFERENCE_INDEX keys.
  const indexKeys = new Map<string, string>();
  for (const refKey of projectRowReferenceKeys('asset_operations', indexedPendingOp)) {
    indexKeys.set(refKey, indexedPendingOp.operationId);
  }
  const makeReadonlyTx = () => ({
    done: Promise.resolve(),
    abort: vi.fn(),
    objectStore: () => ({
      index: (indexName: string) =>
        indexName === ROW_REFERENCE_INDEX
          ? { getKey: async (query: string) => indexKeys.get(query) }
          : {
              getAll: async (query: string) => (query === 'pending' ? pendingRows : []),
              getKey: async (query: string) =>
                query === 'pending' ? indexedPendingOp.operationId : undefined,
            },
    }),
  });
  const core = await import('../infrastructure/indexed-db/core');
  vi.spyOn(core, 'initDB').mockResolvedValueOnce({
    getAllKeys: vi.fn(async () => []),
    getKeyFromIndex: vi.fn(async (store: string, index: string, query: unknown) =>
      store === 'asset_operations' && index === 'status' && query === 'pending'
        ? indexedPendingOp.operationId
        : undefined
    ),
    transaction: vi.fn(makeReadonlyTx),
  } as unknown as Awaited<ReturnType<typeof initDB>>);

  mocks.objects.mockResolvedValue(['transient-indexed', 'transient-legacy', 'healthy-neighbor']);
  mocks.writing.mockResolvedValue([]);
  mocks.journals.mockResolvedValue([]);
  const lockedIds: string[] = [];
  mocks.objectLock.mockImplementation(async (assetId: string, effect: () => Promise<void>) => {
    lockedIds.push(assetId);
    await effect();
  });
  const createdOps: Array<{ operationId: string; assetIds: string[]; status: string }> = [];
  const deletedOpIds: string[] = [];
  const { createHarness } = await import('../assets/opfs-store.test-support');
  const { prepareAssetReadyClaimIndex } = await import('../assets/opfs-store');
  const opfs = createHarness();
  await prepareAssetReadyClaimIndex(undefined, opfs.options);
  const root = await opfs.root.getDirectoryHandle('sniptale-assets', { create: true });
  const objectsDir = await root.getDirectoryHandle('objects', { create: true });
  for (const id of ['transient-indexed', 'transient-legacy', 'healthy-neighbor']) {
    const file = await objectsDir.getFileHandle(id, { create: true });
    const stream = await file.createWritable();
    await stream.write(`bytes-${id}`);
    await stream.close();
  }
  const originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { getDirectory: async () => opfs.root },
  });
  mocks.runMutation.mockImplementation(async (effect) =>
    effect({
      getKeyFromIndex: vi.fn(async (store: string, index: string, query: unknown) =>
        store === 'asset_operations' && index === 'status' && query === 'pending'
          ? indexedPendingOp.operationId
          : undefined
      ),
      put: vi.fn(async (_store: string, value: unknown) => {
        createdOps.push(value as { operationId: string; assetIds: string[]; status: string });
      }),
      delete: vi.fn(async (_store: string, id: string) => {
        deletedOpIds.push(id);
      }),
      transaction: vi.fn((names: string[], mode: string) => {
        if (mode === 'readonly' && names.length === 1 && names[0] === 'asset_operations') {
          return makeReadonlyTx();
        }
        return createTargetAssetDatabaseFixture(async () => []).transaction(names, 'readonly');
      }),
    })
  );

  try {
    await collectOrphanAssetObjectsDuringIdle(new AbortController().signal);
  } finally {
    if (originalStorage) Object.defineProperty(navigator, 'storage', originalStorage);
    else Reflect.deleteProperty(navigator, 'storage');
  }

  expect(lockedIds).toEqual(['healthy-neighbor']);
  expect(createdOps).toEqual([
    expect.objectContaining({
      kind: 'physical-delete',
      status: 'pending',
      assetIds: ['healthy-neighbor'],
    }),
  ]);
  expect(deletedOpIds).toEqual([createdOps[0]?.operationId]);
  await expect(objectsDir.getFileHandle('healthy-neighbor')).rejects.toMatchObject({
    name: 'NotFoundError',
  });
  await expect(objectsDir.getFileHandle('transient-indexed')).resolves.toBeDefined();
  await expect(objectsDir.getFileHandle('transient-legacy')).resolves.toBeDefined();
});
