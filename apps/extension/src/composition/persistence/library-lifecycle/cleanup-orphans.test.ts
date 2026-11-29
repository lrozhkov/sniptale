vi.mock('../scenario/aggregate-mutations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scenario/aggregate-mutations')>()),
  recoverScenarioAssetPublications: vi.fn().mockResolvedValue(0),
}));
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../assets')>()),
  completePhysicalDeleteOperation: vi.fn(),
}));

vi.mock('./project-retention', () => ({
  repairTemporaryProjectLifecycles: vi.fn().mockResolvedValue(0),
}));

const persistenceMocks = vi.hoisted(() => ({
  readMediaCandidates: vi.fn(),
  listScenarioProjectEntries: vi.fn(),
  listVideoProjectEntries: vi.fn(),
  runWithIndexedDbMutation: vi.fn(),
}));

vi.mock('../projects/asset-publication', async (importOriginal) => ({
  ...(await importOriginal()),
  recoverProjectMediaPublications: vi.fn().mockResolvedValue(0),
}));
vi.mock('../recordings/asset-publication', async (importOriginal) => ({
  ...(await importOriginal()),
  recoverRecordingAssetPublications: vi.fn().mockResolvedValue(0),
}));
vi.mock('../image-aggregates/mutations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../image-aggregates/mutations')>()),
  recoverImageWorkspacePublications: vi.fn().mockResolvedValue(0),
}));

vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: persistenceMocks.runWithIndexedDbMutation,
}));
vi.mock('./project-recordings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./project-recordings')>()),
  repairLinkedRecordingLifecycles: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./draft-candidates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./draft-candidates')>()),
  async *readDraftCandidatePages() {
    yield await persistenceMocks.readMediaCandidates();
  },
}));
vi.mock('../projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../projects')>()),
  listVideoProjectEntries: persistenceMocks.listVideoProjectEntries,
}));
vi.mock('../scenario/projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scenario/projects')>()),
  listScenarioProjectEntries: persistenceMocks.listScenarioProjectEntries,
}));

import { cleanupDrafts, createLibraryLifecycle, DEFAULT_LOCAL_STORAGE_POLICY } from '.';

beforeEach(() => {
  vi.clearAllMocks();
  persistenceMocks.listScenarioProjectEntries.mockResolvedValue([]);
  persistenceMocks.listVideoProjectEntries.mockResolvedValue([]);
});

it('retains expired project-asset bytes in Trash and never schedules a library asset', async () => {
  const temporary = {
    createdAt: 1,
    duration: null,
    filename: 'orphan.png',
    height: 1,
    id: 'project-asset:orphan',
    kind: 'image',
    lifecycle: createLibraryLifecycle('temporary', 1),
    mimeType: 'image/png',
    originalFilename: 'orphan.png',
    size: 5,
    source: { kind: 'project-asset' as const, projectAssetId: 'orphan' },
    sourceFavicon: null,
    sourceTitle: null,
    sourceUrl: null,
    tags: [],
    updatedAt: 1,
    width: 1,
  };
  const deletes = vi.fn();
  persistenceMocks.readMediaCandidates.mockResolvedValue([temporary]);
  persistenceMocks.runWithIndexedDbMutation.mockImplementationOnce(async (effect) =>
    effect({
      transaction: vi.fn(() => ({
        done: Promise.resolve(),
        objectStore: vi.fn((name: string) => ({
          delete: vi.fn(async (id: string) => deletes(name, id)),
          get: vi.fn(async () =>
            name === 'project_assets'
              ? {
                  id: 'orphan',
                  assetId: 'orphan-object',
                  mimeType: 'image/png',
                  size: 5,
                  createdAt: 1,
                }
              : name === 'media_library'
                ? temporary
                : undefined
          ),
          index: vi.fn(() => ({
            count: vi.fn(async () => 0),
            getAll: vi.fn(async () => []),
            getAllKeys: vi.fn(async () => []),
          })),
          getAll: vi.fn(async () => []),
          put: vi.fn(),
        })),
      })),
    })
  );

  await expect(
    cleanupDrafts({ includeUnexpired: true, now: 2, policy: DEFAULT_LOCAL_STORAGE_POLICY })
  ).resolves.toEqual({
    movedCount: 1,
    retainedCount: 0,
    movedIds: [temporary.id],
  });
  expect(deletes).not.toHaveBeenCalled();

  persistenceMocks.readMediaCandidates.mockResolvedValue([
    { ...temporary, lifecycle: createLibraryLifecycle('library', 1) },
  ]);
  await expect(
    cleanupDrafts({ includeUnexpired: true, now: 2, policy: DEFAULT_LOCAL_STORAGE_POLICY })
  ).resolves.toEqual({ movedCount: 0, retainedCount: 0, movedIds: [] });
  expect(persistenceMocks.runWithIndexedDbMutation).toHaveBeenCalledOnce();
});

it('does not schedule one timer per permanent material during draft discovery', async () => {
  persistenceMocks.readMediaCandidates.mockResolvedValue(
    Array.from({ length: 1000 }, (_, index) => ({
      id: `saved-${index}`,
      lifecycle: createLibraryLifecycle('library', 1),
    }))
  );
  vi.useFakeTimers();
  const timer = vi.spyOn(globalThis, 'setTimeout');
  try {
    const pending = cleanupDrafts({
      policy: DEFAULT_LOCAL_STORAGE_POLICY,
      signal: new AbortController().signal,
    });
    await vi.runAllTimersAsync();
    expect(await pending).toEqual({ movedCount: 0, retainedCount: 0, movedIds: [] });
    expect(timer.mock.calls.length).toBeLessThanOrEqual(32);
  } finally {
    timer.mockRestore();
    vi.useRealTimers();
  }
});
