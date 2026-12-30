import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
const {
  usageIndex,
  publish,
  collect,
  collectOriginals,
  provenance,
  backfill,
  drafts,
  trash,
  recover,
  settings,
  log,
  cleanupProbe,
  cleanupVideoCache,
  cleanupFonts,
  readWake,
  writeWake,
} = vi.hoisted(() => ({
  cleanupProbe: vi.fn(),
  cleanupFonts: vi.fn(),
  cleanupVideoCache: vi.fn(async () => ({ removedCount: 1 })),
  log: vi.fn(),
  usageIndex: vi.fn(),
  publish: vi.fn(),
  collect: vi.fn(),
  collectOriginals: vi.fn(),
  provenance: vi.fn(),
  backfill: vi.fn(),
  drafts: vi.fn(async () => ({ movedCount: 0, retainedCount: 0, movedIds: [] })),
  trash: vi.fn(),
  recover: vi.fn(),
  settings: vi.fn(async () => ({ localStoragePolicy: {} })),
  readWake: vi.fn<() => Promise<{ nextAt: number; blockedClaim?: string } | undefined>>(),
  writeWake: vi.fn<(value: { nextAt: number; blockedClaim?: string }) => Promise<void>>(),
}));
vi.mock('../../composition/persistence/font-library/cleanup', () => ({
  cleanupRetiredFonts: cleanupFonts,
}));
vi.mock('../../composition/persistence/video-preview-cache', () => ({
  cleanupVideoPreviewCache: cleanupVideoCache,
}));
vi.mock('../../composition/persistence/library-lifecycle/gallery-maintenance-wake', () => ({
  readGalleryMaintenanceWake: readWake,
  writeGalleryMaintenanceWake: writeWake,
}));
vi.mock('../../composition/persistence/assets/resource-sessions', () => ({
  tryAssetResourceCleanup: cleanupProbe,
}));
vi.mock('../../composition/persistence/library-lifecycle/maintenance-log', () => ({
  createMaintenanceLog: () => ({ append: log }),
}));
vi.mock('../../composition/persistence/media-library/usage-index-maintenance', () => ({
  maintainProjectUsageIndex: usageIndex,
}));
vi.mock('../../composition/persistence/infrastructure/indexed-db/maintenance/provenance', () => ({
  maintainProvenanceUrls: provenance,
}));
vi.mock('../../composition/persistence/scenario/library-publication', () => ({
  backfillScenarioLibraryAssets: backfill,
}));
vi.mock('../../composition/persistence/library-lifecycle/cleanup', async (importOriginal) => ({
  DraftCleanupError: (
    await importOriginal<typeof import('../../composition/persistence/library-lifecycle/cleanup')>()
  ).DraftCleanupError,
  cleanupDrafts: drafts,
}));
vi.mock('../../composition/persistence/settings', () => ({ loadSettings: settings }));
vi.mock('../../composition/persistence/asset-publication-recovery', () => ({
  recoverPendingAssetPublications: recover,
}));
vi.mock('./trash', () => ({
  cleanupLibraryTrash: trash,
  cleanupProjectOriginals: collectOriginals,
}));
vi.mock('../../composition/persistence/asset-publication-recovery/audit', () => ({
  collectOrphanAssetObjectsDuringIdle: collect,
}));
vi.mock('../../features/media-hub/events', () => ({ publishMediaHubLibraryChanged: publish }));
import { maintainLibraryAssets } from './maintenance';
beforeAll(async () => {
  await import('../../composition/persistence/library-lifecycle/cleanup');
});
beforeEach(() => {
  cleanupProbe
    .mockReset()
    .mockImplementation(async (operation: () => Promise<unknown>) => operation());
  settings.mockResolvedValue({ localStoragePolicy: {} });
  trash.mockResolvedValue({ failedCount: 0 });
  readWake.mockReset().mockResolvedValue(undefined);
  writeWake.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('defers optional housekeeping for an open reader but still recovers publications', async () => {
  cleanupProbe.mockResolvedValue(undefined);
  await expect(maintainLibraryAssets(new AbortController().signal)).resolves.toMatchObject({
    kind: 'resource-blocked',
  });
  expect(usageIndex).not.toHaveBeenCalled();
  expect(provenance).not.toHaveBeenCalled();
  expect(backfill).not.toHaveBeenCalled();
  expect(drafts).not.toHaveBeenCalled();
  expect(trash).not.toHaveBeenCalled();
  expect(collectOriginals).not.toHaveBeenCalled();
  expect(cleanupFonts).not.toHaveBeenCalled();
  expect(collect).not.toHaveBeenCalled();
  expect(recover).toHaveBeenCalledOnce();
});

it('uses the browser-session deadline even when the next Gallery has no local state', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
  try {
    writeWake.mockImplementation(async (state) => {
      readWake.mockResolvedValue(state);
    });
    await maintainLibraryAssets(new AbortController().signal);

    expect(writeWake).toHaveBeenNthCalledWith(1, { nextAt: 301_000 });
    expect(writeWake.mock.invocationCallOrder[0]).toBeLessThan(
      usageIndex.mock.invocationCallOrder[0]!
    );
    await expect(maintainLibraryAssets(new AbortController().signal)).resolves.toEqual({
      kind: 'cooldown',
      waitMs: 300_000,
    });
    expect(usageIndex).toHaveBeenCalledOnce();

    now.mockReturnValue(301_000);
    await maintainLibraryAssets(new AbortController().signal);
    expect(usageIndex).toHaveBeenCalledTimes(2);
  } finally {
    now.mockRestore();
  }
});

it('permits a release retry only for the same shared resource deferral', async () => {
  const blockedClaim = crypto.randomUUID();
  readWake.mockResolvedValue({ nextAt: Date.now() + 60_000, blockedClaim });
  writeWake.mockImplementation(async (state) => {
    readWake.mockResolvedValue(state);
  });
  const first = await maintainLibraryAssets(new AbortController().signal, undefined, blockedClaim);
  expect(first).toMatchObject({ kind: 'settled' });
  const stale = await maintainLibraryAssets(new AbortController().signal, undefined, blockedClaim);
  expect(stale).toMatchObject({ kind: 'cooldown' });
  readWake.mockResolvedValue({ nextAt: Date.now() + 60_000, blockedClaim: crypto.randomUUID() });
  const later = await maintainLibraryAssets(new AbortController().signal, undefined, blockedClaim);
  expect(later).toMatchObject({ kind: 'cooldown' });
  expect(usageIndex).toHaveBeenCalledOnce();
});

it('does not start expensive work if the browser session reservation fails', async () => {
  writeWake.mockRejectedValueOnce(new Error('Storage refused'));
  await expect(maintainLibraryAssets(new AbortController().signal)).rejects.toThrow(
    'Storage refused'
  );
  expect(usageIndex).not.toHaveBeenCalled();
  expect(recover).not.toHaveBeenCalled();
});

it('retries unreleased project originals after publication recovery regardless of Trash policy', async () => {
  const signal = new AbortController().signal;
  const policy = { trashCleanupEnabled: false };
  settings.mockResolvedValue({ localStoragePolicy: policy });
  await maintainLibraryAssets(signal);
  expect(trash).toHaveBeenCalledWith(policy, expect.any(Number), signal);
  expect(collectOriginals).toHaveBeenCalledExactlyOnceWith(signal);
  expect(cleanupFonts).toHaveBeenCalledExactlyOnceWith(signal);
  expect(recover.mock.invocationCallOrder[0]).toBeLessThan(
    cleanupFonts.mock.invocationCallOrder[0]!
  );
  expect(recover.mock.invocationCallOrder[0]).toBeLessThan(
    collectOriginals.mock.invocationCallOrder[0]!
  );
});

it('does not queue a second Gallery pass behind the active executor', async () => {
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const busy = new Set<string>();
  const request = vi.fn(
    async (name: string, _options: unknown, action: (lock: object | null) => Promise<void>) => {
      if (busy.has(name)) return action(null);
      busy.add(name);
      try {
        return await action({});
      } finally {
        busy.delete(name);
      }
    }
  );
  vi.stubGlobal('navigator', { locks: { request } });
  usageIndex.mockImplementationOnce(async () => {
    entered();
    await held;
  });
  const first = maintainLibraryAssets(new AbortController().signal);
  await started;
  await expect(maintainLibraryAssets(new AbortController().signal)).resolves.toEqual({
    kind: 'busy',
  });
  expect(usageIndex).toHaveBeenCalledOnce();
  release();
  await first;
  expect(collect).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith(
    'sniptale:library-maintenance',
    { mode: 'exclusive', ifAvailable: true },
    expect.any(Function)
  );
});

it('defers only draft cleanup when the background worker owns the draft lock', async () => {
  const request = vi.fn(
    async (name: string, _options: unknown, action: (lock: object | null) => Promise<void>) =>
      action(name === 'sniptale:library-drafts' ? null : {})
  );
  vi.stubGlobal('navigator', { locks: { request } });

  await maintainLibraryAssets(new AbortController().signal);

  expect(usageIndex).toHaveBeenCalledOnce();
  expect(drafts).not.toHaveBeenCalled();
  expect(trash).toHaveBeenCalledOnce();
  expect(recover).toHaveBeenCalledOnce();
  expect(collect).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ operation: 'drafts', code: 'busy' }));
});
it('yields before maintenance and cancels on unmount or superseding refresh', async () => {
  vi.useFakeTimers();
  const abort = new AbortController();
  const work = maintainLibraryAssets(abort.signal);
  expect(collect).not.toHaveBeenCalled();
  abort.abort();
  await vi.advanceTimersByTimeAsync(16);
  await work;
  expect(collect).not.toHaveBeenCalled();
});
it('keeps maintenance failures advisory', async () => {
  collect.mockRejectedValueOnce(new Error('unavailable'));
  await expect(maintainLibraryAssets(new AbortController().signal)).resolves.toMatchObject({
    kind: 'settled',
  });
  expect(collect).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({ operation: 'orphans', code: 'failed' })
  );
});

it('stops later housekeeping stages after cancellation during a slow pass', async () => {
  const abort = new AbortController();
  provenance.mockImplementationOnce(async () => {
    abort.abort();
  });
  await maintainLibraryAssets(abort.signal);
  expect(backfill).not.toHaveBeenCalled();
  expect(drafts).not.toHaveBeenCalled();
  expect(trash).not.toHaveBeenCalled();
  expect(recover).not.toHaveBeenCalled();
});

it('does not apply guessed retention when settings are unavailable', async () => {
  settings.mockRejectedValue(new Error('unavailable'));
  await maintainLibraryAssets(new AbortController().signal);
  expect(drafts).not.toHaveBeenCalled();
  expect(trash).not.toHaveBeenCalled();
  expect(collect).not.toHaveBeenCalled();
});

it.each(['reported', 'thrown'] as const)(
  'reports %s Trash failures separately from snapshot loading',
  async (failure) => {
    const report = vi.fn();
    if (failure === 'reported') trash.mockResolvedValueOnce({ failedCount: 1 });
    else trash.mockRejectedValueOnce(new Error('delete failed'));
    await maintainLibraryAssets(new AbortController().signal, report);
    expect(report).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'trash', code: 'failed' })
    );
    expect(log).not.toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'trash', code: 'completed' })
    );
    expect(collect).toHaveBeenCalledOnce();
  }
);

it('discards a Trash failure that completes after maintenance cancellation', async () => {
  const abort = new AbortController();
  const report = vi.fn();
  trash.mockImplementationOnce(async () => {
    abort.abort();
    throw new Error('late failure');
  });
  await maintainLibraryAssets(abort.signal, report);
  expect(report).not.toHaveBeenCalled();
  expect(collect).not.toHaveBeenCalled();
});

it('refreshes advisory relationships after background indexing completes', async () => {
  usageIndex.mockResolvedValueOnce(true);
  await maintainLibraryAssets(new AbortController().signal);
  expect(publish).toHaveBeenCalledWith('sync', []);
});

it('retains unverified data after project retention maintenance fails', async () => {
  drafts.mockRejectedValueOnce(new Error('legacy graph unavailable'));
  await expect(maintainLibraryAssets(new AbortController().signal)).resolves.toMatchObject({
    kind: 'settled',
  });
  expect(trash).not.toHaveBeenCalled();
  expect(collect).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({ operation: 'drafts', code: 'failed' })
  );
});

it('publishes committed draft moves after partial failure and stops later destructive phases', async () => {
  const { DraftCleanupError } =
    await import('../../composition/persistence/library-lifecycle/cleanup');
  drafts.mockRejectedValueOnce(
    new DraftCleanupError(
      { movedCount: 1, movedIds: ['saved'], retainedCount: 1 },
      new Error('quota')
    )
  );
  await maintainLibraryAssets(new AbortController().signal);
  expect(publish).toHaveBeenCalledWith('cleanup', ['saved']);
  expect(trash).not.toHaveBeenCalled();
  expect(recover).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({
      operation: 'drafts',
      code: 'failed',
      counts: { moved: 1, retained: 1, failed: 1 },
    })
  );
});

it('runs the existing video cache expiry owner during ordinary Gallery maintenance', async () => {
  await maintainLibraryAssets(new AbortController().signal);
  expect(cleanupVideoCache).toHaveBeenCalledOnce();
});
