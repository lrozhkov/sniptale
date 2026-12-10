import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_LOCAL_STORAGE_POLICY } from '../../composition/persistence/library-lifecycle/policy';
import { StaleTrashItemError } from '../../composition/persistence/library-lifecycle/trash';
import {
  MediaAssetDeletionBlockedError,
  PrimaryMediaAssetDeleteError,
} from '../../composition/persistence/media-library/deletion-errors';
import { MediaLibraryDeleteError } from '../../composition/persistence/media-library/index.library.ts';

const mocks = vi.hoisted(() => ({
  media: vi.fn(),
  fullMedia: vi.fn(),
  prepare: vi.fn(),
  move: vi.fn(),
  restore: vi.fn(),
  quickEdits: vi.fn(),
  fullQuickEdits: vi.fn(),
  images: vi.fn(),
  fullImages: vi.fn(),
  deleteImageProject: vi.fn(),
  deleteQuickEdit: vi.fn(),
  renameQuickEdit: vi.fn(),
  videos: vi.fn(),
  fullVideos: vi.fn(),
  scenarios: vi.fn(),
  scenarioHeads: vi.fn(),
  readScenario: vi.fn(),
  exports: vi.fn(),
  deleteExport: vi.fn(),
  deleteThumbnail: vi.fn(),
  usage: vi.fn(),
  usageBatch: vi.fn(),
  guard: vi.fn(),
  lifecycleGuard: vi.fn(),
  deleteMedia: vi.fn(),
  purgeMedia: vi.fn(),
  collectableOriginals: vi.fn(),
  deleteOriginal: vi.fn(),
  deleteVideo: vi.fn(),
  deleteScenario: vi.fn(),
  publish: vi.fn(),
  storageAlert: vi.fn(),
  log: vi.fn(),
}));
vi.mock('../../composition/persistence/library-lifecycle/maintenance-log', () => ({
  createMaintenanceLog: () => ({ append: mocks.log }),
}));
vi.mock('../sync-transfer/editing-admission', () => ({
  runWithNativePublicationResources: mocks.prepare,
}));
vi.mock('../../composition/persistence/review-workspaces/summaries', () => ({
  listVideoWorkspaceSummaries: mocks.fullQuickEdits,
  listTrashedVideoWorkspaceSummaries: mocks.quickEdits,
}));
vi.mock('../../composition/persistence/image-workspaces/read', () => ({
  listImageWorkspaceProjectSummaries: mocks.fullImages,
}));
vi.mock('../../composition/persistence/image-workspaces/trash-queries', () => ({
  listTrashedImageWorkspaceProjects: mocks.images,
}));
vi.mock('../../composition/persistence/image-aggregates', () => ({
  deleteImageWorkspaceProject: mocks.deleteImageProject,
}));
vi.mock('../../composition/persistence/review-workspaces/project-commands', () => ({
  deleteVideoWorkspaceProject: mocks.deleteQuickEdit,
  renameVideoWorkspaceProject: mocks.renameQuickEdit,
}));
vi.mock('../../composition/persistence/library-lifecycle/trash', () => ({
  moveStoredItemsToTrash: mocks.move,
  restoreStoredItemsFromTrash: mocks.restore,
  runWithTrashedStoredItem: mocks.guard,
  runWithStoredItemLifecycle: mocks.lifecycleGuard,
  StaleTrashItemError: class extends Error {},
}));
vi.mock('../../composition/persistence/media-library/index', () => ({
  listMediaLibrary: mocks.fullMedia,
  listTrashedMediaLibrary: mocks.media,
  deleteMediaLibraryAsset: mocks.purgeMedia,
}));
vi.mock('../../composition/persistence/media-library/index.library.ts', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../composition/persistence/media-library/index.library.ts')
  >()),
  deleteMediaLibraryAsset: mocks.deleteOriginal,
  deleteMediaThumbnail: mocks.deleteThumbnail,
  listCollectableProjectOriginalIds: mocks.collectableOriginals,
}));
vi.mock('../../composition/persistence/projects', () => ({
  listVideoProjectEntries: mocks.fullVideos,
  listTrashedVideoProjectEntries: mocks.videos,
}));
vi.mock('../../composition/persistence/scenario/projects', () => ({
  listScenarioProjectEntries: mocks.scenarios,
  listCommittedScenarioTrashHeads: mocks.scenarioHeads,
  readCommittedScenarioProjectEntry: mocks.readScenario,
  listScenarioExportsByProject: mocks.exports,
  deleteScenarioExport: mocks.deleteExport,
}));
vi.mock('../../composition/persistence/scenario/store/public', () => ({
  deleteScenarioProjectRecord: mocks.deleteScenario,
}));
vi.mock('../../composition/persistence/media-library/usage', () => ({
  listMediaAssetProjectUsage: mocks.usage,
  listMediaAssetProjectUsageBatch: mocks.usageBatch,
}));
vi.mock('./store', () => ({ deleteMediaLibraryAssetsBatchSafely: mocks.deleteMedia }));
vi.mock('./video-projects', () => ({ purgePersistedVideoProject: mocks.deleteVideo }));
vi.mock('../../features/media-hub/events', () => ({
  publishMediaHubLibraryChanged: mocks.publish,
  publishMediaHubStorageAlert: mocks.storageAlert,
}));
import {
  cleanupLibraryTrash,
  cleanupProjectOriginals,
  moveLibraryItemsToTrash,
  restoreLibraryTrashItems,
  renameQuickEditProject,
  permanentlyDeleteTrashItem,
  permanentlyDeleteLibraryItem,
} from './trash';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prepare.mockImplementation(async (_roots, action: () => Promise<unknown>) => action());
  mocks.lifecycleGuard.mockImplementation(
    async (_target, _lifecycle, action: () => Promise<void>) => action()
  );
  mocks.media.mockResolvedValue([]);
  mocks.collectableOriginals.mockResolvedValue([]);
  mocks.quickEdits.mockResolvedValue([]);
  mocks.images.mockResolvedValue([]);
  mocks.deleteQuickEdit.mockResolvedValue('source');
  mocks.videos.mockResolvedValue([]);
  mocks.scenarios.mockResolvedValue([]);
  mocks.scenarioHeads.mockResolvedValue([]);
  mocks.readScenario.mockImplementation(async (id: string) => ({ id, workspaceRevision: 1 }));
  mocks.deleteScenario.mockResolvedValue([]);
  mocks.exports.mockResolvedValue(new Map());
  mocks.usage.mockResolvedValue([]);
  mocks.usageBatch.mockImplementation(
    async (ids: readonly string[]) => new Map(ids.map((id) => [id, []]))
  );
  mocks.guard.mockImplementation(async (_target, _timestamp, action: () => Promise<void>) =>
    action()
  );
});

it('default and legacy policies never enumerate or delete trash', async () => {
  await cleanupLibraryTrash(DEFAULT_LOCAL_STORAGE_POLICY);
  await cleanupLibraryTrash({
    cleanupEnabled: true,
    defaultDestination: 'temporary',
    draftRetentionDays: 1,
    videoDraftRetentionDays: 1,
  });
  expect(mocks.media).not.toHaveBeenCalled();
  expect(mocks.guard).not.toHaveBeenCalled();
});

it('retries the unclaimed original after a committed project purge and failed first collection', async () => {
  const target = {
    kind: 'image-project' as const,
    id: 'project',
    expectedRevision: 4,
    expectedLifecycleUpdatedAt: 5,
  };
  mocks.deleteImageProject.mockResolvedValueOnce('original');
  mocks.deleteOriginal.mockRejectedValueOnce(new Error('pending publication'));
  await permanentlyDeleteLibraryItem({ target, lifecycle: { updatedAt: 5 } });
  expect(mocks.publish).toHaveBeenCalledExactlyOnceWith('delete', ['project']);

  const signal = new AbortController().signal;
  mocks.collectableOriginals.mockResolvedValueOnce(['original']);
  await cleanupProjectOriginals(signal);
  expect(mocks.collectableOriginals).toHaveBeenCalledExactlyOnceWith(signal);
  expect(mocks.deleteImageProject).toHaveBeenCalledExactlyOnceWith('project', 4, 5);
  expect(mocks.deleteOriginal.mock.calls).toEqual([
    ['original', { projectRetainedOnly: true }],
    ['original', { projectRetainedOnly: true }],
  ]);
});

it('purges only expired trash by admission time and retains referenced media', async () => {
  const originalSaveId = '11111111-1111-4111-8111-111111111111';
  mocks.media.mockResolvedValue([
    { id: 'expired', originalSaveId, lifecycle: { trashedAt: 1, updatedAt: 10 * 86_400_000 } },
    { id: 'recent', lifecycle: { trashedAt: 9 * 86_400_000 } },
    { id: 'live', lifecycle: { updatedAt: 1 } },
    { id: 'referenced', lifecycle: { trashedAt: 1 } },
  ]);
  mocks.usageBatch.mockResolvedValueOnce(
    new Map([
      ['expired', []],
      ['referenced', [{ id: 'project' }]],
    ])
  );
  await cleanupLibraryTrash(
    { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 7 },
    10 * 86_400_000
  );
  expect(mocks.usageBatch).toHaveBeenCalledExactlyOnceWith(['expired', 'referenced']);
  expect(mocks.usage).not.toHaveBeenCalled();
  expect(mocks.deleteMedia).toHaveBeenCalledExactlyOnceWith(['expired'], undefined, {
    automaticTrashAdmission: { trashedAt: 1, originalSaveId },
    onCommittedDelete: expect.any(Function),
  });
  expect(mocks.guard).toHaveBeenCalledWith(
    { kind: 'media', id: 'expired' },
    1,
    expect.any(Function)
  );
  expect(mocks.log.mock.calls).toEqual([
    [{ operation: 'trash', code: 'in-use', counts: { retained: 1 } }],
    [{ operation: 'trash', code: 'expired', counts: { deleted: 1 } }],
  ]);
});

it('selects active scenario and export candidates without reading complete scenario graphs', async () => {
  const head = { id: 'active', workspaceRevision: 1 };
  mocks.scenarioHeads.mockResolvedValueOnce([head]);
  mocks.exports.mockResolvedValueOnce(new Map([['active', [{ id: 'live-export' }]]]));

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 0 });

  expect(mocks.scenarios).not.toHaveBeenCalled();
  expect(mocks.scenarioHeads).toHaveBeenCalledOnce();
  expect(mocks.readScenario).not.toHaveBeenCalled();
  expect(mocks.deleteScenario).not.toHaveBeenCalled();
  expect(mocks.deleteExport).not.toHaveBeenCalled();
});

it('validates selected scenarios and queues projects before exports', async () => {
  mocks.scenarioHeads.mockResolvedValueOnce([
    { id: 'expired-template', workspaceRevision: 1, lifecycle: { trashedAt: 10 } },
    { id: 'active-parent-with-export', workspaceRevision: 1 },
    { id: 'active-untouched', workspaceRevision: 1 },
    { id: 'expired-with-export', workspaceRevision: 1, lifecycle: { trashedAt: 20 } },
  ]);
  mocks.exports.mockResolvedValueOnce(
    new Map([
      ['active-parent-with-export', [{ id: 'exp-1', trashState: { updatedAt: 1, trashedAt: 30 } }]],
      ['active-untouched', [{ id: 'live-exp' }]],
      ['expired-with-export', [{ id: 'exp-2', trashState: { updatedAt: 1, trashedAt: 40 } }]],
    ])
  );
  mocks.media.mockResolvedValueOnce([{ id: 'unrelated-media', lifecycle: { trashedAt: 50 } }]);
  const order: string[] = [];
  mocks.guard.mockImplementation(async (target, trashedAt, action: () => Promise<void>) => {
    order.push(`${target.kind}:${target.id}:${trashedAt}`);
    await action();
  });

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 0 });

  expect(mocks.scenarios).not.toHaveBeenCalled();
  expect(mocks.readScenario.mock.calls).toEqual([
    ['expired-template'],
    ['active-parent-with-export'],
    ['expired-with-export'],
  ]);
  expect(order).toEqual([
    'scenario-project:expired-template:10',
    'scenario-project:expired-with-export:20',
    'scenario-export:exp-1:30',
    'scenario-export:exp-2:40',
    'media:unrelated-media:50',
  ]);
});

it('excludes missing or corrupt scenario graphs and their exports without blocking other roots', async () => {
  mocks.scenarioHeads.mockResolvedValueOnce([
    { id: 'missing-graph', workspaceRevision: 1, lifecycle: { trashedAt: 1 } },
    { id: 'valid-scenario', workspaceRevision: 1, lifecycle: { trashedAt: 2 } },
  ]);
  mocks.exports.mockResolvedValueOnce(
    new Map([
      ['missing-graph', [{ id: 'orphan-export', trashState: { updatedAt: 1, trashedAt: 3 } }]],
      ['valid-scenario', [{ id: 'valid-export', trashState: { updatedAt: 1, trashedAt: 4 } }]],
    ])
  );
  mocks.media.mockResolvedValueOnce([{ id: 'unrelated-media', lifecycle: { trashedAt: 5 } }]);
  mocks.readScenario.mockImplementation(async (id: string) =>
    id === 'missing-graph' ? undefined : { id, workspaceRevision: 1 }
  );

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 0 });

  expect(mocks.deleteScenario).toHaveBeenCalledExactlyOnceWith('valid-scenario');
  expect(mocks.deleteExport).toHaveBeenCalledExactlyOnceWith('valid-export');
  expect(mocks.deleteMedia).toHaveBeenCalledExactlyOnceWith(['unrelated-media'], undefined, {
    automaticTrashAdmission: { trashedAt: 5, originalSaveId: undefined },
    onCommittedDelete: expect.any(Function),
  });
});

it('isolates a targeted scenario read error so its export is preserved and other roots continue', async () => {
  mocks.scenarioHeads.mockResolvedValueOnce([
    { id: 'broken-parent', workspaceRevision: 1 },
    { id: 'healthy-parent', workspaceRevision: 1, lifecycle: { trashedAt: 2 } },
  ]);
  mocks.exports.mockResolvedValueOnce(
    new Map([
      ['broken-parent', [{ id: 'protected-export', trashState: { updatedAt: 1, trashedAt: 3 } }]],
      ['healthy-parent', [{ id: 'healthy-export', trashState: { updatedAt: 1, trashedAt: 4 } }]],
    ])
  );
  mocks.media.mockResolvedValueOnce([{ id: 'unrelated-media', lifecycle: { trashedAt: 5 } }]);
  mocks.readScenario.mockImplementation(async (id: string) => {
    if (id === 'broken-parent') throw new Error('corrupt history');
    return { id, workspaceRevision: 1 };
  });

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 1 });

  expect(mocks.deleteScenario).toHaveBeenCalledExactlyOnceWith('healthy-parent');
  expect(mocks.deleteExport).toHaveBeenCalledExactlyOnceWith('healthy-export');
  expect(mocks.deleteMedia).toHaveBeenCalledExactlyOnceWith(['unrelated-media'], undefined, {
    automaticTrashAdmission: { trashedAt: 5, originalSaveId: undefined },
    onCommittedDelete: expect.any(Function),
  });
  expect(mocks.log.mock.calls).toEqual([
    [{ operation: 'trash', code: 'expired', counts: { deleted: 3 } }],
    [{ operation: 'trash', code: 'failed', counts: { failed: 1 } }],
  ]);
});

it('keeps the captured Trash timestamp and defers exports for a changed parent', async () => {
  mocks.scenarioHeads.mockResolvedValueOnce([
    { id: 'retrashed', workspaceRevision: 1, lifecycle: { trashedAt: 100 } },
    { id: 'late-trashed-parent', workspaceRevision: 1 },
    { id: 'replaced-parent', workspaceRevision: 1 },
  ]);
  mocks.exports.mockResolvedValueOnce(
    new Map([
      ['late-trashed-parent', [{ id: 'exp-ok', trashState: { updatedAt: 1, trashedAt: 50 } }]],
      ['replaced-parent', [{ id: 'preserve-export', trashState: { updatedAt: 1, trashedAt: 60 } }]],
    ])
  );
  mocks.readScenario.mockImplementation(async (id: string) =>
    id === 'retrashed'
      ? { id, workspaceRevision: 2, lifecycle: { trashedAt: 200 } }
      : { id, workspaceRevision: id === 'replaced-parent' ? 2 : 1, lifecycle: { trashedAt: 10 } }
  );
  mocks.guard
    .mockRejectedValueOnce(new StaleTrashItemError())
    .mockImplementationOnce(async (_target, _timestamp, action: () => Promise<void>) => action());

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 0 });

  expect(mocks.guard.mock.calls).toEqual([
    [{ kind: 'scenario-project', id: 'retrashed' }, 100, expect.any(Function)],
    [{ kind: 'scenario-export', id: 'exp-ok' }, 50, expect.any(Function)],
  ]);
  expect(mocks.deleteScenario).not.toHaveBeenCalled();
  expect(mocks.deleteExport).toHaveBeenCalledExactlyOnceWith('exp-ok');
  expect(mocks.log.mock.calls).toEqual([
    [{ operation: 'trash', code: 'conflict', counts: { retained: 1 } }],
    [{ operation: 'trash', code: 'expired', counts: { deleted: 1 } }],
  ]);
});

it('stops scenario validation and cleanup when cancelled during a pending targeted scenario read', async () => {
  const abort = new AbortController();
  mocks.scenarioHeads.mockResolvedValueOnce([
    { id: 'first', workspaceRevision: 1, lifecycle: { trashedAt: 1 } },
    { id: 'second', workspaceRevision: 1, lifecycle: { trashedAt: 2 } },
  ]);
  mocks.media.mockResolvedValueOnce([{ id: 'expired-media', lifecycle: { trashedAt: 3 } }]);
  mocks.readScenario.mockImplementationOnce(async (id: string) => {
    abort.abort();
    return { id, workspaceRevision: 1 };
  });

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000,
      abort.signal
    )
  ).resolves.toEqual({ failedCount: 0 });

  expect(mocks.readScenario).toHaveBeenCalledExactlyOnceWith('first');
  expect(mocks.usageBatch).not.toHaveBeenCalled();
  expect(mocks.guard).not.toHaveBeenCalled();
  expect(mocks.deleteScenario).not.toHaveBeenCalled();
  expect(mocks.deleteMedia).not.toHaveBeenCalled();
});

it('shares a preliminary project-usage snapshot across expired media', async () => {
  const ids = ['first', 'second', 'third'];
  mocks.media.mockResolvedValue(ids.map((id) => ({ id, lifecycle: { trashedAt: 1 } })));
  mocks.usageBatch.mockResolvedValueOnce(new Map(ids.map((id) => [id, []])));

  await cleanupLibraryTrash(
    { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
    2 * 86_400_000
  );

  expect(mocks.usageBatch).toHaveBeenCalledExactlyOnceWith(ids);
  expect(mocks.usage).not.toHaveBeenCalled();
  expect(mocks.deleteMedia).toHaveBeenCalledTimes(ids.length);
});

it('reads bounded media usage batches after deleting expired projects and before the next batch', async () => {
  const ids = Array.from({ length: 35 }, (_, index) => `media-${index + 1}`);
  mocks.scenarioHeads.mockResolvedValue([
    { id: 'expired-project', workspaceRevision: 1, lifecycle: { trashedAt: 1 } },
  ]);
  mocks.media.mockResolvedValue(ids.map((id) => ({ id, lifecycle: { trashedAt: 1 } })));
  let deleteCountAtSecondBatch = -1;
  mocks.usageBatch.mockImplementation(async (batchIds: readonly string[]) => {
    if (mocks.usageBatch.mock.calls.length === 2) {
      deleteCountAtSecondBatch = mocks.deleteMedia.mock.calls.length;
    }
    return new Map(batchIds.map((id) => [id, []]));
  });

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 0 });

  expect(mocks.deleteScenario).toHaveBeenCalledBefore(mocks.usageBatch);
  expect(mocks.usageBatch.mock.calls).toEqual([[ids.slice(0, 32)], [ids.slice(32)]]);
  expect(deleteCountAtSecondBatch).toBe(32);
  expect(mocks.usage).not.toHaveBeenCalled();
  expect(mocks.deleteMedia).toHaveBeenCalledTimes(35);
});

it('falls back to per-id usage checks only for a failed batch and isolates failing local IDs', async () => {
  const firstBatchIds = [
    'good-1',
    'bad-id',
    'in-use-id',
    ...Array.from({ length: 29 }, (_, index) => `good-${index + 2}`),
  ];
  const secondBatchIds = ['next-1', 'next-2'];
  const allIds = [...firstBatchIds, ...secondBatchIds];
  mocks.media.mockResolvedValue(allIds.map((id) => ({ id, lifecycle: { trashedAt: 1 } })));
  mocks.usageBatch
    .mockRejectedValueOnce(new Error('batch transaction aborted'))
    .mockResolvedValueOnce(new Map(secondBatchIds.map((id) => [id, []])));
  mocks.usage.mockImplementation(async (id: string) => {
    if (id === 'bad-id') throw new Error('corrupt index');
    if (id === 'in-use-id') return [{ id: 'project' }];
    return [];
  });

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 1 });

  expect(mocks.usageBatch.mock.calls).toEqual([[firstBatchIds], [secondBatchIds]]);
  expect(mocks.usage.mock.calls).toEqual(firstBatchIds.map((id) => [id]));
  const deletedMediaIds = mocks.deleteMedia.mock.calls.map(([batch]) => batch[0]);
  expect(deletedMediaIds).not.toContain('bad-id');
  expect(deletedMediaIds).not.toContain('in-use-id');
  expect(deletedMediaIds).toHaveLength(allIds.length - 2);
  expect(mocks.log.mock.calls).toEqual([
    [{ operation: 'trash', code: 'in-use', counts: { retained: 1 } }],
    [{ operation: 'trash', code: 'expired', counts: { deleted: allIds.length - 2 } }],
    [{ operation: 'trash', code: 'failed', counts: { failed: 1 } }],
  ]);
});

it('treats an incomplete prefetched usage map as untrustworthy and falls back per ID', async () => {
  mocks.media.mockResolvedValue([
    { id: 'present', lifecycle: { trashedAt: 1 } },
    { id: 'missing', lifecycle: { trashedAt: 1 } },
  ]);
  mocks.usageBatch.mockResolvedValueOnce(new Map([['present', []]]));
  mocks.usage.mockImplementation(async (id: string) =>
    id === 'missing' ? [{ id: 'project' }] : []
  );

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 0 });

  expect(mocks.usageBatch).toHaveBeenCalledExactlyOnceWith(['present', 'missing']);
  expect(mocks.usage.mock.calls).toEqual([['present'], ['missing']]);
  expect(mocks.deleteMedia).toHaveBeenCalledExactlyOnceWith(['present'], undefined, {
    automaticTrashAdmission: { trashedAt: 1, originalSaveId: undefined },
    onCommittedDelete: expect.any(Function),
  });
  expect(mocks.log.mock.calls).toEqual([
    [{ operation: 'trash', code: 'in-use', counts: { retained: 1 } }],
    [{ operation: 'trash', code: 'expired', counts: { deleted: 1 } }],
  ]);
});

it('stops between bounded usage batches on cancellation without opening fallback checks', async () => {
  const { deleteMediaLibraryAssetsBatchSafely } =
    await vi.importActual<typeof import('./store')>('./store');
  const ids = Array.from({ length: 34 }, (_, index) => `media-${index + 1}`);
  const abort = new AbortController();
  mocks.media.mockResolvedValue(ids.map((id) => ({ id, lifecycle: { trashedAt: 1 } })));
  mocks.usageBatch
    .mockResolvedValueOnce(new Map(ids.slice(0, 32).map((id) => [id, []])))
    .mockImplementationOnce(async () => {
      abort.abort();
      throw new Error('aborted during second batch');
    });
  for (let index = 0; index < 32; index += 1) {
    mocks.deleteMedia.mockImplementationOnce(deleteMediaLibraryAssetsBatchSafely);
    mocks.purgeMedia.mockResolvedValueOnce(true);
  }

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000,
      abort.signal
    )
  ).resolves.toEqual({ failedCount: 0 });

  expect(mocks.usageBatch.mock.calls).toEqual([[ids.slice(0, 32)], [ids.slice(32)]]);
  expect(mocks.usage).not.toHaveBeenCalled();
  expect(mocks.purgeMedia).toHaveBeenCalledTimes(32);
  expect(mocks.publish.mock.calls).toEqual([['delete', ids.slice(0, 32)]]);
});

it('retains media linked after preliminary batch prefetch through owner revalidation', async () => {
  const { deleteMediaLibraryAssetsBatchSafely } =
    await vi.importActual<typeof import('./store')>('./store');
  const ids = ['late-linked', 'independent'];
  mocks.media.mockResolvedValue(ids.map((id) => ({ id, lifecycle: { trashedAt: 1 } })));
  mocks.usageBatch.mockResolvedValueOnce(new Map(ids.map((id) => [id, []])));
  mocks.deleteMedia
    .mockImplementationOnce(deleteMediaLibraryAssetsBatchSafely)
    .mockImplementationOnce(deleteMediaLibraryAssetsBatchSafely);
  mocks.purgeMedia
    .mockRejectedValueOnce(
      new MediaLibraryDeleteError(
        'late-linked',
        'linked-source-cleanup',
        new PrimaryMediaAssetDeleteError()
      )
    )
    .mockResolvedValueOnce(true);

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 0 });

  expect(mocks.usageBatch).toHaveBeenCalledExactlyOnceWith(ids);
  expect(mocks.usage).not.toHaveBeenCalled();
  expect(mocks.purgeMedia.mock.calls).toEqual([
    ['late-linked', { automaticTrashAdmission: { trashedAt: 1, originalSaveId: undefined } }],
    ['independent', { automaticTrashAdmission: { trashedAt: 1, originalSaveId: undefined } }],
  ]);
  expect(mocks.publish.mock.calls).toEqual([['delete', ['independent']]]);
  expect(mocks.log.mock.calls).toEqual([
    [{ operation: 'trash', code: 'in-use', counts: { retained: 1 } }],
    [{ operation: 'trash', code: 'expired', counts: { deleted: 1 } }],
  ]);
});

it('publishes row events only for committed media-only lifecycle commands', async () => {
  const media = { kind: 'media' as const, id: 'file' };
  const project = { kind: 'scenario-project' as const, id: 'project' };
  await moveLibraryItemsToTrash([media]);
  await restoreLibraryTrashItems([media, project]);
  expect(mocks.publish.mock.calls).toEqual([
    ['update', ['file'], 'media-lifecycle'],
    ['update', ['file', 'project'], undefined],
  ]);
});

it('revalidates trash admission before invoking any destructive owner', async () => {
  mocks.guard.mockRejectedValueOnce(new Error('restored'));
  await expect(
    permanentlyDeleteTrashItem({ target: { kind: 'video-project', id: 'v' }, trashedAt: 1 })
  ).rejects.toThrow('restored');
  expect(mocks.deleteVideo).not.toHaveBeenCalled();
});

it('continues after a failed purge and reports retained failures', async () => {
  mocks.scenarioHeads.mockResolvedValue([
    { id: 'a', workspaceRevision: 1, lifecycle: { trashedAt: 1 } },
    { id: 'b', workspaceRevision: 1, lifecycle: { trashedAt: 1 } },
  ]);
  mocks.deleteScenario.mockRejectedValueOnce(new Error('storage'));
  expect(
    await cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).toEqual({ failedCount: 1 });
  expect(mocks.deleteScenario).toHaveBeenCalledTimes(2);
});

it('always preserves independent exports during manual or automatic parent purge', async () => {
  await permanentlyDeleteTrashItem({
    target: { kind: 'video-project', id: 'parent' },
    trashedAt: 1,
  });
  expect(mocks.deleteVideo).toHaveBeenCalledWith('parent', {
    preserveExports: true,
    releaseUnclaimedOriginal: true,
  });
});

it('deletes confirmed active roots through their canonical owners without a trash transition', async () => {
  const lifecycle = { updatedAt: 1 };
  await permanentlyDeleteLibraryItem({ target: { kind: 'scenario-project', id: 's' }, lifecycle });
  await permanentlyDeleteLibraryItem({ target: { kind: 'video-project', id: 'v' }, lifecycle });
  await permanentlyDeleteLibraryItem({ target: { kind: 'media', id: 'm' }, lifecycle }, []);
  expect(mocks.deleteScenario).toHaveBeenCalledExactlyOnceWith('s');
  expect(mocks.deleteVideo).toHaveBeenCalledExactlyOnceWith('v', {
    preserveExports: true,
    releaseUnclaimedOriginal: true,
  });
  expect(mocks.deleteMedia).toHaveBeenCalledExactlyOnceWith(['m'], new Map([['m', []]]));
  expect(mocks.lifecycleGuard).toHaveBeenCalledTimes(3);
  expect(mocks.guard).not.toHaveBeenCalled();
  expect(mocks.publish.mock.calls).toEqual([
    ['delete', ['s']],
    ['delete', ['v']],
  ]);
});

it('attempts collection only for committed scenario sources', async () => {
  const target = { kind: 'scenario-project' as const, id: 's' };
  mocks.deleteScenario.mockResolvedValueOnce(['released-original']);

  await permanentlyDeleteTrashItem({ target, trashedAt: 10 });

  expect(mocks.deleteOriginal).toHaveBeenCalledExactlyOnceWith('released-original', {
    projectRetainedOnly: true,
  });
  expect(mocks.deleteScenario).toHaveBeenCalledBefore(mocks.deleteOriginal);
  expect(mocks.collectableOriginals).not.toHaveBeenCalled();
});

it('rejects stale active confirmation before any resource release or deletion publication', async () => {
  mocks.lifecycleGuard.mockRejectedValueOnce(new Error('lifecycle changed'));
  await expect(
    permanentlyDeleteLibraryItem({
      target: { kind: 'media', id: 'm' },
      lifecycle: { updatedAt: 1 },
    })
  ).rejects.toThrow('lifecycle changed');
  expect(mocks.deleteMedia).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
});

it('propagates deletion failure without publishing a successful root deletion', async () => {
  mocks.deleteScenario.mockRejectedValueOnce(new Error('storage failed'));
  await expect(
    permanentlyDeleteLibraryItem({
      target: { kind: 'scenario-project', id: 's' },
      lifecycle: { updatedAt: 1 },
    })
  ).rejects.toThrow('storage failed');
  expect(mocks.publish).not.toHaveBeenCalled();
});

it('deletes only the confirmed export catalogue and thumbnail', async () => {
  await permanentlyDeleteLibraryItem({
    target: { kind: 'scenario-export', id: 'selected' },
    lifecycle: { updatedAt: 1 },
  });
  expect(mocks.deleteExport).toHaveBeenCalledExactlyOnceWith('selected');
  expect(mocks.deleteThumbnail).toHaveBeenCalledExactlyOnceWith('scenario-export:selected');
  expect(mocks.deleteScenario).not.toHaveBeenCalled();
  expect(mocks.deleteVideo).not.toHaveBeenCalled();
  expect(mocks.deleteMedia).not.toHaveBeenCalled();
});

it('cleans only expired independent export markers while leaving active sibling catalogues intact', async () => {
  mocks.scenarioHeads.mockResolvedValue([
    { id: 'parent', workspaceRevision: 1 },
    { id: 'second-parent', workspaceRevision: 1 },
  ]);
  mocks.exports.mockResolvedValue(
    new Map([
      ['parent', [{ id: 'expired', trashState: { updatedAt: 1, trashedAt: 1 } }, { id: 'active' }]],
      [
        'second-parent',
        [{ id: 'recent', trashState: { updatedAt: 2, trashedAt: 2 * 86_400_000 } }],
      ],
    ])
  );
  await cleanupLibraryTrash(
    { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
    2 * 86_400_000
  );
  expect(mocks.exports).toHaveBeenCalledExactlyOnceWith(['parent', 'second-parent']);
  expect(mocks.readScenario).toHaveBeenCalledExactlyOnceWith('parent');
  expect(mocks.deleteExport).toHaveBeenCalledExactlyOnceWith('expired');
  expect(mocks.deleteScenario).not.toHaveBeenCalled();
});

it('cancels automatic deletion after a pending usage check resolves', async () => {
  const abort = new AbortController();
  mocks.media.mockResolvedValue([{ id: 'expired', lifecycle: { trashedAt: 1 } }]);
  mocks.usageBatch.mockImplementationOnce(async () => {
    abort.abort();
    return new Map([['expired', []]]);
  });
  await cleanupLibraryTrash(
    { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 7 },
    10 * 86_400_000,
    abort.signal
  );
  expect(mocks.usage).not.toHaveBeenCalled();
  expect(mocks.guard).not.toHaveBeenCalled();
  expect(mocks.deleteMedia).not.toHaveBeenCalled();
});

it('reports typed refusals through the guarded Trash purge and deletes unrelated expired entries', async () => {
  const ids = ['disk-unreadable', 'publishing', 'busy', 'held', 'unexpected', 'unrelated'];
  mocks.media.mockResolvedValue(ids.map((id) => ({ id, lifecycle: { trashedAt: 1 } })));
  const { deleteMediaLibraryAssetsBatchSafely } =
    await vi.importActual<typeof import('./store')>('./store');
  for (const _id of ids)
    mocks.deleteMedia.mockImplementationOnce(deleteMediaLibraryAssetsBatchSafely);
  mocks.purgeMedia
    .mockRejectedValueOnce(
      new MediaLibraryDeleteError(
        'disk-unreadable',
        'linked-source-cleanup',
        new MediaAssetDeletionBlockedError('invalid-graph', 'video-project')
      )
    )
    .mockRejectedValueOnce(
      new MediaLibraryDeleteError(
        'publishing',
        'linked-source-cleanup',
        new MediaAssetDeletionBlockedError('pending-publication')
      )
    )
    .mockRejectedValueOnce(
      new MediaLibraryDeleteError(
        'busy',
        'linked-source-cleanup',
        new MediaAssetDeletionBlockedError('scenario-busy')
      )
    )
    .mockRejectedValueOnce(
      new MediaLibraryDeleteError(
        'held',
        'linked-source-cleanup',
        new MediaAssetDeletionBlockedError('retained-history')
      )
    )
    .mockRejectedValueOnce(
      new MediaLibraryDeleteError('unexpected', 'linked-source-cleanup', new Error('private text'))
    )
    .mockResolvedValueOnce(true);

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 1 });
  expect(mocks.purgeMedia.mock.calls).toEqual(
    ids.map((id) => [id, { automaticTrashAdmission: { trashedAt: 1, originalSaveId: undefined } }])
  );
  expect(mocks.publish).toHaveBeenCalledExactlyOnceWith('delete', ['unrelated']);
  expect(mocks.storageAlert).not.toHaveBeenCalled();
  expect(mocks.log.mock.calls).toEqual([
    [{ operation: 'trash', code: 'invalid', counts: { retained: 1 } }],
    [{ operation: 'trash', code: 'publication', counts: { retained: 1 } }],
    [{ operation: 'trash', code: 'busy', counts: { retained: 1 } }],
    [{ operation: 'trash', code: 'in-use', counts: { retained: 1 } }],
    [{ operation: 'trash', code: 'expired', counts: { deleted: 1 } }],
    [{ operation: 'trash', code: 'failed', counts: { failed: 1 } }],
  ]);
});

it('announces a committed removal once and continues after physical cleanup fails', async () => {
  const ids = ['committed-opfs-fail', 'unrelated'];
  mocks.media.mockResolvedValue(ids.map((id) => ({ id, lifecycle: { trashedAt: 1 } })));
  const { deleteMediaLibraryAssetsBatchSafely } =
    await vi.importActual<typeof import('./store')>('./store');
  for (const _id of ids)
    mocks.deleteMedia.mockImplementationOnce(deleteMediaLibraryAssetsBatchSafely);
  mocks.purgeMedia
    .mockRejectedValueOnce(
      new MediaLibraryDeleteError(
        'committed-opfs-fail',
        'linked-source-cleanup',
        new Error('OPFS unavailable'),
        true
      )
    )
    .mockResolvedValueOnce(true);

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 1 });
  expect(mocks.publish.mock.calls).toEqual([['delete', ['committed-opfs-fail', 'unrelated']]]);
  expect(mocks.log.mock.calls).toEqual([
    [{ operation: 'trash', code: 'expired', counts: { deleted: 1 } }],
    [{ operation: 'trash', code: 'failed', counts: { failed: 1 } }],
  ]);
});

it('publishes accumulated committed removals once when automatic cleanup is aborted mid-pass', async () => {
  const { deleteMediaLibraryAssetsBatchSafely } =
    await vi.importActual<typeof import('./store')>('./store');
  const abort = new AbortController();
  mocks.media.mockResolvedValue([
    { id: 'media-1', lifecycle: { trashedAt: 1 } },
    { id: 'media-2', lifecycle: { trashedAt: 1 } },
  ]);
  mocks.deleteMedia.mockImplementationOnce(deleteMediaLibraryAssetsBatchSafely);
  mocks.purgeMedia.mockImplementationOnce(async () => {
    abort.abort();
    return true;
  });

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000,
      abort.signal
    )
  ).resolves.toEqual({ failedCount: 0 });
  expect(mocks.usageBatch).toHaveBeenCalledExactlyOnceWith(['media-1', 'media-2']);
  expect(mocks.usage).not.toHaveBeenCalled();
  expect(mocks.purgeMedia).toHaveBeenCalledExactlyOnceWith('media-1', {
    automaticTrashAdmission: { trashedAt: 1, originalSaveId: undefined },
  });
  expect(mocks.publish.mock.calls).toEqual([['delete', ['media-1']]]);
  expect(mocks.log.mock.calls).toEqual([
    [{ operation: 'trash', code: 'expired', counts: { deleted: 1 } }],
  ]);
});

it('publishes bounded intermediate batches during long automatic media cleanup passes', async () => {
  const { deleteMediaLibraryAssetsBatchSafely } =
    await vi.importActual<typeof import('./store')>('./store');
  const ids = Array.from({ length: 35 }, (_, index) => `media-${index + 1}`);
  mocks.media.mockResolvedValue(ids.map((id) => ({ id, lifecycle: { trashedAt: 1 } })));
  for (const [index] of ids.entries()) {
    mocks.deleteMedia.mockImplementationOnce(deleteMediaLibraryAssetsBatchSafely);
    mocks.purgeMedia.mockImplementationOnce(async () => {
      if (index === 32) expect(mocks.publish.mock.calls).toEqual([['delete', ids.slice(0, 32)]]);
      return true;
    });
  }

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 0 });
  expect(mocks.publish.mock.calls).toEqual([
    ['delete', ids.slice(0, 32)],
    ['delete', ids.slice(32)],
  ]);
});

it('retains restored or transiently blocked expired media without delete events and deletes on retry', async () => {
  const { deleteMediaLibraryAssetsBatchSafely } =
    await vi.importActual<typeof import('./store')>('./store');
  mocks.media.mockResolvedValueOnce([
    { id: 'restored', lifecycle: { trashedAt: 1 } },
    { id: 'transient', lifecycle: { trashedAt: 1 } },
  ]);
  mocks.guard
    .mockRejectedValueOnce(new StaleTrashItemError())
    .mockImplementationOnce(async (_target, _timestamp, action: () => Promise<void>) => action());
  mocks.deleteMedia.mockImplementationOnce(deleteMediaLibraryAssetsBatchSafely);
  mocks.purgeMedia.mockRejectedValueOnce(
    new MediaLibraryDeleteError(
      'transient',
      'linked-source-cleanup',
      new MediaAssetDeletionBlockedError('pending-publication')
    )
  );

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 0 });
  expect(mocks.purgeMedia).toHaveBeenCalledExactlyOnceWith('transient', {
    automaticTrashAdmission: { trashedAt: 1, originalSaveId: undefined },
  });
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.log.mock.calls).toEqual([
    [{ operation: 'trash', code: 'conflict', counts: { retained: 1 } }],
    [{ operation: 'trash', code: 'publication', counts: { retained: 1 } }],
  ]);

  mocks.media.mockResolvedValueOnce([{ id: 'transient', lifecycle: { trashedAt: 1 } }]);
  mocks.deleteMedia.mockImplementationOnce(deleteMediaLibraryAssetsBatchSafely);
  mocks.purgeMedia.mockResolvedValueOnce(true);
  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).resolves.toEqual({ failedCount: 0 });
  expect(mocks.publish).toHaveBeenCalledExactlyOnceWith('delete', ['transient']);
});

it('announces confirmed manual media deletion once', async () => {
  const { deleteMediaLibraryAssetsBatchSafely } =
    await vi.importActual<typeof import('./store')>('./store');
  mocks.deleteMedia.mockImplementationOnce(deleteMediaLibraryAssetsBatchSafely);
  mocks.purgeMedia.mockResolvedValueOnce(true);

  await permanentlyDeleteTrashItem({ target: { kind: 'media', id: 'manual' }, trashedAt: 1 }, []);

  expect(mocks.purgeMedia).toHaveBeenCalledExactlyOnceWith('manual', { expectedUsage: [] });
  expect(mocks.publish).toHaveBeenCalledExactlyOnceWith('delete', ['manual']);
});

it('purges an expired quick-edit project through its owner before considering the source', async () => {
  mocks.quickEdits.mockResolvedValue([
    { aggregateId: 'source', revision: 4, lifecycle: { trashedAt: 1 } },
  ]);
  await cleanupLibraryTrash(
    { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
    2 * 86_400_000
  );
  expect(mocks.deleteQuickEdit).toHaveBeenCalledExactlyOnceWith('source', 4);
  expect(mocks.deleteOriginal).toHaveBeenCalledExactlyOnceWith('source', {
    projectRetainedOnly: true,
  });
  expect(mocks.deleteMedia).not.toHaveBeenCalled();
  expect(mocks.deleteVideo).not.toHaveBeenCalled();
  expect(mocks.publish).toHaveBeenCalledWith('delete', ['source']);
});

it('prepares Trash roots before lifecycle writes and preserves them on refusal until retry', async () => {
  const targets = [
    { kind: 'media' as const, id: 'image' },
    { kind: 'quick-edit-project' as const, id: 'review', expectedRevision: 2 },
  ];
  mocks.prepare.mockRejectedValueOnce(new Error('temporary refusal'));
  await expect(moveLibraryItemsToTrash(targets)).rejects.toThrow('temporary refusal');
  expect(mocks.move).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
  await moveLibraryItemsToTrash(targets);
  expect(mocks.prepare).toHaveBeenLastCalledWith(
    [
      { rootKind: 'media', rootId: 'image' },
      { rootKind: 'video-review', rootId: 'review' },
    ],
    expect.any(Function)
  );
  expect(mocks.move).toHaveBeenCalledExactlyOnceWith(targets);
  await restoreLibraryTrashItems(targets);
  expect(mocks.restore).toHaveBeenCalledExactlyOnceWith(targets);
});
it('retains the revisioned Quick Edit writer behind publication admission', async () => {
  mocks.prepare.mockRejectedValueOnce(new Error('offline'));
  await expect(renameQuickEditProject('review', 3, 'New name')).rejects.toThrow('offline');
  expect(mocks.renameQuickEdit).not.toHaveBeenCalled();
  await renameQuickEditProject('review', 3, 'New name');
  expect(mocks.renameQuickEdit).toHaveBeenCalledExactlyOnceWith('review', 3, 'New name');
});

it('routes auto-cleanup through indexed Trash readers with exact cutoff and signal without full scans', async () => {
  const abort = new AbortController();
  const now = 10 * 86_400_000;
  const cutoff = now - 7 * 86_400_000;
  mocks.media.mockResolvedValueOnce([
    { id: 'media-zero', originalSaveId: 'save-0', lifecycle: { trashedAt: 0 } },
    { id: 'media-cutoff', lifecycle: { trashedAt: cutoff } },
  ]);
  mocks.videos.mockResolvedValueOnce([{ id: 'video-cutoff', lifecycle: { trashedAt: cutoff } }]);
  mocks.quickEdits.mockResolvedValueOnce([
    { aggregateId: 'qe-zero', revision: 2, lifecycle: { trashedAt: 0 } },
  ]);
  mocks.images.mockResolvedValueOnce([
    {
      aggregateId: 'img-cutoff',
      revision: 3,
      lifecycle: { updatedAt: 55, trashedAt: cutoff },
    },
  ]);
  mocks.deleteImageProject.mockResolvedValueOnce('img-source');

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 7 },
      now,
      abort.signal
    )
  ).resolves.toEqual({ failedCount: 0 });

  expect(mocks.fullMedia).not.toHaveBeenCalled();
  expect(mocks.fullVideos).not.toHaveBeenCalled();
  expect(mocks.fullQuickEdits).not.toHaveBeenCalled();
  expect(mocks.fullImages).not.toHaveBeenCalled();
  expect(mocks.scenarios).not.toHaveBeenCalled();

  expect(mocks.media).toHaveBeenCalledExactlyOnceWith({
    includeProjectRetained: true,
    includeThumbnailPresence: false,
    maxTrashedAt: cutoff,
    signal: abort.signal,
  });
  expect(mocks.videos).toHaveBeenCalledExactlyOnceWith({
    maxTrashedAt: cutoff,
    signal: abort.signal,
  });
  expect(mocks.quickEdits).toHaveBeenCalledExactlyOnceWith({
    maxTrashedAt: cutoff,
    signal: abort.signal,
  });
  expect(mocks.images).toHaveBeenCalledExactlyOnceWith({
    maxTrashedAt: cutoff,
    signal: abort.signal,
  });

  expect(mocks.deleteVideo).toHaveBeenCalledExactlyOnceWith('video-cutoff', {
    preserveExports: true,
    releaseUnclaimedOriginal: true,
  });
  expect(mocks.deleteQuickEdit).toHaveBeenCalledExactlyOnceWith('qe-zero', 2);
  expect(mocks.deleteImageProject).toHaveBeenCalledExactlyOnceWith('img-cutoff', 3, 55);
  expect(mocks.deleteMedia.mock.calls).toEqual([
    [
      ['media-zero'],
      undefined,
      {
        automaticTrashAdmission: { trashedAt: 0, originalSaveId: 'save-0' },
        onCommittedDelete: expect.any(Function),
      },
    ],
    [
      ['media-cutoff'],
      undefined,
      {
        automaticTrashAdmission: { trashedAt: cutoff, originalSaveId: undefined },
        onCommittedDelete: expect.any(Function),
      },
    ],
  ]);
});

it('handles cancellation during initial indexed Trash reads cleanly while propagating real read errors', async () => {
  const abort = new AbortController();
  mocks.media.mockImplementationOnce(async () => {
    abort.abort();
    throw new DOMException('Aborted', 'AbortError');
  });

  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000,
      abort.signal
    )
  ).resolves.toEqual({ failedCount: 0 });
  expect(mocks.guard).not.toHaveBeenCalled();

  mocks.videos.mockRejectedValueOnce(new Error('IndexedDB trashedAt read failed'));
  await expect(
    cleanupLibraryTrash(
      { ...DEFAULT_LOCAL_STORAGE_POLICY, trashCleanupEnabled: true, trashRetentionDays: 1 },
      2 * 86_400_000
    )
  ).rejects.toThrow('IndexedDB trashedAt read failed');
});
