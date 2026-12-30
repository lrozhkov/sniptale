import { beforeEach, expect, it, vi } from 'vitest';
import { LocalOnlySwitchError, switchLibraryToLocalOnly } from './local-only';
import type { LocalOnlyPlan } from './retained-library';
const io = vi.hoisted(() => ({
  prepare: vi.fn(),
  refresh: vi.fn(),
  roots: vi.fn(),
  native: vi.fn(),
  detach: vi.fn(),
  reading: false,
}));
vi.mock('../../composition/persistence/assets/resource-sessions', () => ({
  runWithAssetResourceRead: async (operation: () => Promise<unknown>) => {
    io.reading = true;
    try {
      return await operation();
    } finally {
      io.reading = false;
    }
  },
}));
vi.mock('./retained-library', () => ({
  planLocalOnly: io.refresh,
  prepareRetainedLibrary: io.prepare,
  readRetainedNativeRoots: io.roots,
}));
vi.mock('./editing-admission', () => ({ ensureNativeBackupRootAvailable: io.native }));
vi.mock('../../platform/runtime-messaging/sync-product-client', () => ({
  createSyncProductClient: () => ({ switchToLocalOnly: io.detach }),
}));
const plan: LocalOnlyPlan = {
  snapshotDigest: 'a'.repeat(64),
  checkedAt: 1,
  binding: {
    provider: 'webdav',
    rootUrl: 'https://dav.test/root/',
    accountId: 'user',
    spaceId: 'space',
    profileCreatedAt: 1,
    connectionGeneration: 1,
  },
  authorization: { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 },
  missing: [],
  nativeRootCount: 2,
  remoteBytesUpperBound: 0,
};
const roots = [
  { rootKind: 'video-project', rootId: 'saved' },
  { rootKind: 'media', rootId: 'trash' },
];
beforeEach(() => {
  vi.resetAllMocks();
  io.reading = false;
  io.prepare.mockResolvedValue(undefined);
  io.refresh.mockResolvedValue({ ...plan, checkedAt: 2 });
  io.roots.mockResolvedValue(roots);
  io.native.mockResolvedValue(undefined);
  io.detach.mockResolvedValue({ kind: 'local-only', history: 'delivered' });
});
it('prepares catalog-only and every retained native backup closure under one reader before retirement', async () => {
  const events: string[] = [];
  io.prepare.mockImplementation(async () => {
    expect(io.reading).toBe(true);
    events.push('catalog');
  });
  io.native.mockImplementation(async (root) => {
    expect(io.reading).toBe(true);
    events.push(root.rootId);
  });
  io.detach.mockImplementation(async () => {
    expect(io.reading).toBe(true);
    events.push('detach');
    return { kind: 'local-only', history: 'delivered' };
  });
  io.refresh.mockImplementation(async () => {
    expect(io.reading).toBe(true);
    events.push('refresh');
    return { ...plan, checkedAt: 2 };
  });
  await switchLibraryToLocalOnly(plan);
  expect(events).toEqual(['catalog', 'saved', 'trash', 'refresh', 'detach']);
  expect(io.refresh).toHaveBeenCalledExactlyOnceWith(plan.authorization, undefined);
  expect(io.detach).toHaveBeenCalledExactlyOnceWith(plan.authorization, plan.snapshotDigest);
  expect(io.reading).toBe(false);
});
it('requests fresh confirmation when the server changes during preparation', async () => {
  const updated: LocalOnlyPlan = {
    ...plan,
    checkedAt: 2,
    snapshotDigest: 'b'.repeat(64),
    missing: [
      { rootKind: 'media', rootId: 'other', operationId: 'v2', sourceDigest: 'c'.repeat(64) },
    ],
    remoteBytesUpperBound: 512,
  };
  io.refresh.mockResolvedValueOnce(updated);
  await expect(switchLibraryToLocalOnly(plan)).resolves.toEqual({ kind: 'review', plan: updated });
  expect(io.detach).not.toHaveBeenCalled();
  io.refresh.mockResolvedValueOnce({ ...updated, missing: [], checkedAt: 3 });
  await expect(switchLibraryToLocalOnly(updated)).resolves.toEqual({
    kind: 'local-only',
    history: 'delivered',
    checkedAt: 3,
  });
  expect(io.detach).toHaveBeenCalledExactlyOnceWith(plan.authorization, updated.snapshotDigest);
});
it('refuses a new edit before sending the retirement command', async () => {
  io.refresh.mockRejectedValueOnce(new Error('pending-outgoing'));
  await expect(switchLibraryToLocalOnly(plan)).rejects.toThrow('pending-outgoing');
  expect(io.detach).not.toHaveBeenCalled();
  expect(io.reading).toBe(false);
});
it('requests new consent when the background refresh observes a later catalog', async () => {
  const revised = { ...plan, snapshotDigest: 'c'.repeat(64), checkedAt: 3 };
  io.refresh.mockResolvedValueOnce({ ...plan, checkedAt: 2 }).mockResolvedValueOnce(revised);
  io.detach.mockResolvedValueOnce({ kind: 'local-only-refused', code: 'catalog-changed' });
  await expect(switchLibraryToLocalOnly(plan)).resolves.toEqual({ kind: 'review', plan: revised });
  expect(io.refresh).toHaveBeenCalledTimes(2);
  expect(io.detach).toHaveBeenCalledExactlyOnceWith(plan.authorization, plan.snapshotDigest);
  expect(io.reading).toBe(false);
});
it('forwards cancellation during the trusted listing and ignores a late refusal', async () => {
  const abort = new AbortController();
  io.detach.mockImplementationOnce(async (_identity, _digest, signal) => {
    expect(signal).toBe(abort.signal);
    abort.abort();
    return { kind: 'local-only-refused', code: 'catalog-changed' };
  });
  await expect(switchLibraryToLocalOnly(plan, abort.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(io.refresh).toHaveBeenCalledOnce();
  expect(io.reading).toBe(false);
});
it('requires confirmation even when a changed version needs no additional bytes', async () => {
  const replacement = { ...plan, snapshotDigest: 'b'.repeat(64) };
  io.refresh.mockResolvedValueOnce(replacement);
  await expect(switchLibraryToLocalOnly(plan)).resolves.toEqual({
    kind: 'review',
    plan: replacement,
  });
  expect(io.detach).not.toHaveBeenCalled();
});
it.each(['catalog', 'native'])(
  'preserves authority after %s preparation refuses',
  async (stage) => {
    (stage === 'catalog' ? io.prepare : io.native).mockRejectedValueOnce(new Error('unavailable'));
    await expect(switchLibraryToLocalOnly(plan)).rejects.toThrow('unavailable');
    expect(io.detach).not.toHaveBeenCalled();
    expect(io.reading).toBe(false);
  }
);
it('keeps the reader until cancelled native preparation settles and never retires authority', async () => {
  let finish!: () => void;
  io.native.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    })
  );
  const abort = new AbortController();
  const operation = switchLibraryToLocalOnly(plan, abort.signal);
  const observed = expect(operation).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(io.native).toHaveBeenCalledOnce());
  abort.abort();
  expect(io.reading).toBe(true);
  expect(io.detach).not.toHaveBeenCalled();
  finish();
  await observed;
  expect(io.reading).toBe(false);
});
it('reports a committed detach even if cancellation arrives after its atomic boundary', async () => {
  const abort = new AbortController();
  io.detach.mockImplementation(async () => {
    abort.abort();
    return { kind: 'local-only', history: 'delivered' };
  });
  await expect(switchLibraryToLocalOnly(plan, abort.signal)).resolves.toEqual({
    kind: 'local-only',
    history: 'delivered',
    checkedAt: 2,
  });
});

it('preserves the native refusal code and releases the preparation reader', async () => {
  io.detach.mockResolvedValue({ kind: 'local-only-refused', code: 'pending-outgoing' });
  await expect(switchLibraryToLocalOnly(plan)).rejects.toMatchObject({
    name: 'Error',
    code: 'pending-outgoing',
  });
  await expect(switchLibraryToLocalOnly(plan)).rejects.toBeInstanceOf(LocalOnlySwitchError);
  expect(io.reading).toBe(false);
});

it('refuses an unexpected runtime result without retaining the reader', async () => {
  io.detach.mockResolvedValue({ kind: 'accepted', requestId: 'unexpected' });
  await expect(switchLibraryToLocalOnly(plan)).rejects.toThrow('Local-only transition refused');
  expect(io.reading).toBe(false);
});

it('reports an incomplete history after a successful native detach', async () => {
  io.detach.mockResolvedValue({ kind: 'local-only', history: 'incomplete' });
  await expect(switchLibraryToLocalOnly(plan)).resolves.toEqual({
    kind: 'local-only',
    history: 'incomplete',
    checkedAt: 2,
  });
  expect(io.detach).toHaveBeenCalledExactlyOnceWith(plan.authorization, plan.snapshotDigest);
  expect(io.reading).toBe(false);
});

it('retains broad all-retained preparation for local-only including draft and Trash roots', async () => {
  const retained = [...roots, { rootKind: 'scenario-project', rootId: 'temporary-draft' }];
  io.roots.mockResolvedValueOnce(retained);
  await switchLibraryToLocalOnly(plan);
  expect(io.prepare).toHaveBeenCalledExactlyOnceWith(plan, undefined);
  expect(io.native.mock.calls.map(([root]) => root)).toEqual(retained);
  expect(io.detach).toHaveBeenCalledExactlyOnceWith(plan.authorization, plan.snapshotDigest);
});
