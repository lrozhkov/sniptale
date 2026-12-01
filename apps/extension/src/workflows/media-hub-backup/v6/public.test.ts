vi.mock('../../sync-transfer/editing-admission', () => ({
  ensureNativeBackupRootAvailable: io.prepare,
}));
import { beforeEach, expect, it, vi } from 'vitest';
const io = vi.hoisted(() => ({
  prepare: vi.fn(),
  needsPreparation: vi.fn(),
  active: false,
  inventory: vi.fn(),
  write: vi.fn(),
  abort: vi.fn(),
  backfill: vi.fn(),
  recover: vi.fn(),
  pick: vi.fn(),
}));
vi.mock('../../../composition/persistence/scenario/library-publication', () => ({
  backfillScenarioLibraryAssets: io.backfill,
}));
vi.mock('../../../composition/persistence/asset-publication-recovery', () => ({
  recoverAssetPublications: io.recover,
}));
vi.mock('../../../composition/archive-transfer', () => ({
  createDirectFileSink: io.pick,
}));
vi.mock('./inventory', () => ({ buildMediaHubBackupExportPlanFromLibraryV6: io.inventory }));
vi.mock('./export', () => ({ exportMediaHubBackupV6: io.write }));
vi.mock('../../../composition/persistence/scenario/resource-sessions', () => ({
  runWithScenarioResourceRead: async (operation: () => Promise<unknown>) => {
    io.active = true;
    try {
      return await operation();
    } finally {
      io.active = false;
    }
  },
}));
vi.mock('../../sync-transfer/native-residency', () => ({
  needsNativeEditingPreparation: io.needsPreparation,
}));
import {
  exportMediaHubBackup,
  exportScenarioProjectPackage,
  exportVideoProjectPackage,
  inspectLocalMediaHubBackup,
} from './public';
beforeEach(() => {
  vi.clearAllMocks();
  io.active = false;
  io.needsPreparation.mockResolvedValue(false);
  io.abort.mockResolvedValue(undefined);
  io.pick.mockImplementation(async () => ({ abort: io.abort }));
  io.inventory.mockImplementation(async () => {
    expect(io.active).toBe(true);
    return {};
  });
  io.write.mockImplementation(async () => {
    expect(io.active).toBe(true);
  });
});
it('protects physical scenario objects from inventory through completion of archive writing', async () => {
  await exportMediaHubBackup();
  expect(io.inventory).toHaveBeenCalledOnce();
  expect(io.backfill).toHaveBeenCalledOnce();
  expect(io.backfill.mock.invocationCallOrder[0]).toBeLessThan(
    io.inventory.mock.invocationCallOrder[0]!
  );
  expect(io.write).toHaveBeenCalledOnce();
  expect(io.active).toBe(false);
  expect(io.abort).not.toHaveBeenCalled();
});

it('reports screenshot omissions in the Library summary and only after a successful write', async () => {
  const plan = {
    omittedRootCount: 2,
    roots: [],
    manifest: {
      totals: {
        bytes: 100,
        rootsByProfile: { libraryItems: 1, scenarioProjects: 0, videoProjects: 0 },
      },
    },
  };
  io.inventory.mockResolvedValue(plan);
  await expect(inspectLocalMediaHubBackup()).resolves.toMatchObject({
    omittedRootCount: 2,
    assetCount: 1,
  });
  expect(io.recover).not.toHaveBeenCalled();
  const onOmittedRoots = vi.fn();
  io.write.mockRejectedValueOnce(new Error('Write refused'));
  await expect(exportMediaHubBackup({}, { onOmittedRoots })).rejects.toThrow('Write refused');
  expect(onOmittedRoots).not.toHaveBeenCalled();
  await exportMediaHubBackup({}, { onOmittedRoots });
  expect(onOmittedRoots).toHaveBeenCalledExactlyOnceWith(2);
  expect(io.write.mock.invocationCallOrder.at(-1)).toBeLessThan(
    onOmittedRoots.mock.invocationCallOrder[0]!
  );
});

it('defers borrowed Scenario validation to admitted roots only for Library backup', async () => {
  io.backfill.mockImplementation(async (options?: { validateBorrowedSources: boolean }) => {
    if (options?.validateBorrowedSources !== false) throw new Error('Unrelated borrowed source');
  });
  io.inventory.mockResolvedValue({
    roots: [],
    manifest: { totals: { bytes: 0, rootsByProfile: {} } },
  });
  try {
    await expect(inspectLocalMediaHubBackup()).resolves.toBeDefined();
    await expect(exportMediaHubBackup({}, { onOmittedRoots: vi.fn() })).resolves.toBeUndefined();
    expect(
      io.inventory.mock.calls.every(([, admission]) => admission.allowPartialLibraryBackup)
    ).toBe(true);
    await expect(
      exportMediaHubBackup({}, { requirePreparedNative: true, onOmittedRoots: vi.fn() })
    ).rejects.toThrow('Unrelated borrowed source');
    await expect(
      exportMediaHubBackup({}, { requireSelected: true, onOmittedRoots: vi.fn() })
    ).rejects.toThrow('Unrelated borrowed source');
    await expect(
      exportScenarioProjectPackage('direct-scenario', { onOmittedRoots: vi.fn() })
    ).rejects.toThrow('Unrelated borrowed source');
    expect(io.write).toHaveBeenCalledOnce();
  } finally {
    io.backfill.mockReset();
  }
});

it('keeps connected native backups strict even with a Library omission callback', async () => {
  await exportMediaHubBackup({}, { requirePreparedNative: true, onOmittedRoots: vi.fn() });
  expect(io.inventory).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      allowPartialLibraryBackup: false,
    })
  );
});
it('refuses a direct Montage package when its selected root has retired', async () => {
  io.inventory.mockImplementationOnce(async (_options, admission) => {
    if (admission.requireSelected)
      throw new Error('A selected backup item is missing or excluded.');
    return {};
  });
  await expect(exportVideoProjectPackage('retired')).rejects.toThrow('selected backup item');
  expect(io.write).not.toHaveBeenCalled();
  expect(io.abort).toHaveBeenCalledOnce();
});

it('releases backup protection and aborts the sink on a failed writer', async () => {
  io.write.mockImplementationOnce(async () => {
    expect(io.active).toBe(true);
    throw new Error('cancelled');
  });
  io.abort.mockResolvedValue(undefined);
  await expect(exportMediaHubBackup()).rejects.toThrow('cancelled');
  expect(io.active).toBe(false);
  expect(io.abort).toHaveBeenCalledOnce();
});

it('aborts without writing when the agreed snapshot is refused, then permits a fresh retry', async () => {
  io.inventory.mockRejectedValueOnce(new Error('Video review changed'));
  io.abort.mockResolvedValue(undefined);
  await expect(exportMediaHubBackup({}, { requireSelected: true })).rejects.toThrow('changed');
  expect(io.write).not.toHaveBeenCalled();
  expect(io.abort).toHaveBeenCalledOnce();
  await exportMediaHubBackup({}, { requireSelected: true });
  expect(io.write).toHaveBeenCalledOnce();
});

it('holds source protection while the file picker waits and through sink abort', async () => {
  io.pick.mockImplementationOnce(async () => {
    expect(io.active).toBe(true);
    return {
      abort: async () => {
        expect(io.active).toBe(true);
      },
    };
  });
  io.write.mockRejectedValueOnce(new Error('write refused'));
  await expect(exportMediaHubBackup()).rejects.toThrow('write refused');
  expect(io.active).toBe(false);
  io.pick.mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'));
  await expect(exportMediaHubBackup()).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.active).toBe(false);
});

it('supplies root preparation under the existing archive reader only in the admitted sync build', async () => {
  vi.stubGlobal('__SNIPTALE_SECURITY_E2E__', true);
  const signal = new AbortController().signal;
  const root = { rootKind: 'video-project', rootId: 'selected' };
  io.prepare.mockImplementation(async () => {
    expect(io.active).toBe(true);
  });
  io.inventory.mockImplementationOnce(async (_options, admission) => {
    expect(io.active).toBe(true);
    await admission.prepareRoot(root);
    return {};
  });
  try {
    await exportMediaHubBackup({}, { signal });
  } finally {
    vi.unstubAllGlobals();
  }
  expect(io.prepare).toHaveBeenCalledExactlyOnceWith(root, signal);
  expect(io.write).toHaveBeenCalledOnce();
});
it('aborts the archive without writing when selected native preparation fails', async () => {
  vi.stubGlobal('__SNIPTALE_SECURITY_E2E__', true);
  io.prepare.mockRejectedValueOnce(new Error('Native dependency unavailable'));
  io.inventory.mockImplementationOnce(async (_options, admission) => {
    await admission.prepareRoot({ rootKind: 'media', rootId: 'selected' });
    return {};
  });
  try {
    await expect(exportMediaHubBackup()).rejects.toThrow('Native dependency unavailable');
  } finally {
    vi.unstubAllGlobals();
  }
  expect(io.write).not.toHaveBeenCalled();
  expect(io.abort).toHaveBeenCalledOnce();
});

it('uses only readonly native readiness after batch preparation and never starts per-root IPC', async () => {
  const root = { rootKind: 'media', rootId: 'selected' };
  const signal = new AbortController().signal;
  io.inventory.mockImplementationOnce(async (_options, admission) => {
    await admission.prepareRoot(root);
    return {};
  });
  await exportMediaHubBackup({}, { requirePreparedNative: true, signal });
  expect(io.needsPreparation).toHaveBeenCalledExactlyOnceWith(root, 'backup');
  expect(io.prepare).not.toHaveBeenCalled();
  expect(io.write).toHaveBeenCalledOnce();
});

it('aborts the archive if a prepared resource became missing instead of downloading it again', async () => {
  io.needsPreparation.mockResolvedValueOnce(true);
  io.inventory.mockImplementationOnce(async (_options, admission) => {
    await admission.prepareRoot({ rootKind: 'scenario-project', rootId: 'changed' });
    return {};
  });
  await expect(exportMediaHubBackup({}, { requirePreparedNative: true })).rejects.toThrow(
    'Native backup resources are unavailable.'
  );
  expect(io.prepare).not.toHaveBeenCalled();
  expect(io.write).not.toHaveBeenCalled();
  expect(io.abort).toHaveBeenCalledOnce();
});

it('honors cancellation during readonly readiness without a second preparation or archive write', async () => {
  const abort = new AbortController();
  let enter!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  let finish!: (missing: boolean) => void;
  io.needsPreparation.mockImplementationOnce(() => {
    enter();
    return new Promise<boolean>((resolve) => {
      finish = resolve;
    });
  });
  io.inventory.mockImplementationOnce(async (_options, admission) => {
    await admission.prepareRoot({ rootKind: 'media', rootId: 'selected' });
    return {};
  });
  const exporting = exportMediaHubBackup({}, { requirePreparedNative: true, signal: abort.signal });
  await entered;
  abort.abort();
  finish(false);
  await expect(exporting).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.prepare).not.toHaveBeenCalled();
  expect(io.write).not.toHaveBeenCalled();
  expect(io.abort).toHaveBeenCalledOnce();
});
