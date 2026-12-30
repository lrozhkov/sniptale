import { runInNewContext } from 'node:vm';
import { locks } from 'node:worker_threads';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultInterfacePalette } from '../../contracts/settings/interface-palette';
import { SECRET_PROTECTION_WRITER_LOCK } from './secret-protection/constants';
import { paletteAcceptance, type PaletteEdit } from '../../contracts/settings/palette-change';
import {
  bindPaletteDraft,
  changeInterfacePalette,
  createPaletteRecord,
  decodeInterfacePalette,
  hasPaletteDraft,
  INTERFACE_PALETTE_KEY,
  onPaletteStartupSettled,
  PALETTE_IMPORT_SESSION_KEY,
  prepareInterfacePaletteEdit,
  preparePaletteImport,
  readInterfacePalette,
  readInterfacePaletteEdit,
  readPaletteImportIdentity,
  takePaletteDraft,
  type PaletteDraft,
} from './interface-palette';
import {
  installPersistenceLockManagerForTests,
  isActivePersistenceMutationPermit,
  runWithExclusivePersistenceMutationPermit,
  runWithPersistenceMutationPermit,
  runWithPersistentDataErasureBarrier,
} from './infrastructure/mutation-barrier';

const storage = vi.hoisted(() => ({
  local: { get: vi.fn(), set: vi.fn() },
  session: { get: vi.fn(), set: vi.fn() },
}));
vi.mock('./infrastructure/browser-storage', () => ({ browserStorage: storage }));

let local: Record<string, unknown>;
let session: Record<string, unknown>;
beforeEach(() => {
  vi.stubGlobal('chrome', undefined);
  vi.stubGlobal('navigator', {});
  installPersistenceLockManagerForTests(null);
  vi.resetAllMocks();
  local = {};
  session = {};
  for (const [area, data] of [
    [storage.local, local],
    [storage.session, session],
  ] as const) {
    area.get.mockImplementation(async () => ({ ...data }));
    area.set.mockImplementation(async (values: Record<string, unknown>, permit: unknown) => {
      expect(isActivePersistenceMutationPermit(permit)).toBe(true);
      Object.assign(data, values);
    });
  }
});
afterEach(() => {
  installPersistenceLockManagerForTests(null);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const light = {
  action: 'apply',
  mode: 'light',
  family: 'neutral',
  overrides: {},
} as const;
const lightProfile = { selected: light.family, overrides: {} };
const dark = {
  action: 'apply',
  mode: 'dark',
  family: 'nature',
  overrides: { accent: '#8deec2' },
} as const;
const warning = { ...light, overrides: { secondary: '#737373' } };
const undo = { ...light, action: 'undo', selected: 'sniptale' } as const;

async function openDraft() {
  const draft = await prepareInterfacePaletteEdit();
  if (draft.status !== 'ready') throw new Error(draft.status);
  return draft;
}

function confirmWarning(draft: Awaited<ReturnType<typeof openDraft>>, edit: PaletteEdit) {
  const contrastAcceptance = paletteAcceptance(draft.version, draft.palettes[edit.mode], edit);
  if (!contrastAcceptance) throw Error('Expected a warning');
  return { ...edit, contrastAcceptance };
}

// Use browser-compatible concurrent readers instead of the serial in-memory fallback.
function useConcurrentLocks() {
  const prefix = crypto.randomUUID() + ':';
  installPersistenceLockManagerForTests({
    async request(name, options, operation) {
      return locks.request(prefix + name, options, operation);
    },
  });
  return prefix;
}

it('waits for the startup writer before testing palette readiness and cancels without a late action', async () => {
  vi.stubGlobal('navigator', { locks });
  const ready = Promise.withResolvers<void>();
  const cancelled = vi.fn();
  const settle = vi.fn(() => ready.resolve());
  await locks.request(SECRET_PROTECTION_WRITER_LOCK, { mode: 'exclusive' }, async () => {
    const cancel = onPaletteStartupSettled(cancelled);
    onPaletteStartupSettled(settle);
    await vi.waitFor(async () => {
      const { pending = [] } = await locks.query();
      expect(pending.filter((item) => item.name === SECRET_PROTECTION_WRITER_LOCK)).toHaveLength(2);
    });
    cancel();
    expect(settle).not.toHaveBeenCalled();
  });
  await ready.promise;
  expect(cancelled).not.toHaveBeenCalled();
  expect(settle).toHaveBeenCalledOnce();
  expect(storage.local.set).not.toHaveBeenCalled();
  expect(storage.session.set).not.toHaveBeenCalled();
});

it('waits before offering an edit or import and never carries an action across erasure', async () => {
  useConcurrentLocks();
  const ready = Promise.withResolvers<void>();
  const cancelled = vi.fn();
  const settle = vi.fn(() => ready.resolve());
  await runWithPersistentDataErasureBarrier(async () => {
    onPaletteStartupSettled(cancelled)();
    onPaletteStartupSettled(settle);
    expect(await prepareInterfacePaletteEdit()).toEqual({ status: 'busy' });
    expect(await preparePaletteImport()).toBeNull();
    expect(settle).not.toHaveBeenCalled();
  });
  await ready.promise;
  expect(settle).toHaveBeenCalledOnce();
  expect(cancelled).not.toHaveBeenCalled();
  expect(storage.local.set).not.toHaveBeenCalled();
  expect(storage.session.set).not.toHaveBeenCalled();
  expect((await prepareInterfacePaletteEdit()).status).toBe('ready');
});

it('removes pending readiness probes while erasure still holds the barrier', async () => {
  const prefix = crypto.randomUUID() + ':';
  const queued = Promise.withResolvers<{
    signal?: AbortSignal | undefined;
    request: Promise<unknown>;
  }>();
  const entered = vi.fn();
  installPersistenceLockManagerForTests({
    request(name, options, operation) {
      if (options.mode === 'exclusive' || name === SECRET_PROTECTION_WRITER_LOCK)
        return locks.request(prefix + name, options, operation);
      const request = locks.request(prefix + name, options, (lock) => {
        entered();
        return operation(lock);
      });
      queued.resolve({ signal: options.signal, request });
      return request;
    },
  });
  const notify = vi.fn();
  await runWithPersistentDataErasureBarrier(async () => {
    const cancel = onPaletteStartupSettled(notify);
    const { signal, request } = await queued.promise;
    expect(signal?.aborted).toBe(false);
    cancel();
    // Node keeps cancelled entries in query() until release. Verify rejection before release.
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(notify).not.toHaveBeenCalled();
  });
  expect(entered).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
  expect(storage.local.set).not.toHaveBeenCalled();
  expect(storage.session.set).not.toHaveBeenCalled();
});

it('ends the initial wait once without admitting a write on timeout or unavailable storage', async () => {
  const release = Promise.withResolvers<void>();
  const finish = vi.fn();
  vi.useFakeTimers();
  try {
    installPersistenceLockManagerForTests({
      async request(_name, _options, operation) {
        await release.promise;
        return operation({});
      },
    });
    onPaletteStartupSettled(finish);
    await vi.advanceTimersByTimeAsync(3000);
    expect(finish).toHaveBeenCalledOnce();
    release.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(finish).toHaveBeenCalledOnce();
    installPersistenceLockManagerForTests(null);
    vi.stubGlobal('chrome', {});
    onPaletteStartupSettled(finish);
    await vi.advanceTimersByTimeAsync(0);
    expect(finish).toHaveBeenCalledTimes(2);
    expect(storage.local.set).not.toHaveBeenCalled();
    expect(storage.session.set).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('waits for ordinary startup on open but never crosses a queued erasure', async () => {
  useConcurrentLocks();
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const startup = runWithExclusivePersistenceMutationPermit(() => {
    entered.resolve();
    return release.promise;
  });
  await entered.promise;
  const opening = prepareInterfacePaletteEdit();
  const erasure = runWithPersistentDataErasureBarrier(async () => {
    delete local[INTERFACE_PALETTE_KEY];
  });
  try {
    expect(await prepareInterfacePaletteEdit()).toEqual({ status: 'busy' });
    expect(storage.local.set).not.toHaveBeenCalled();
  } finally {
    release.resolve();
    await startup;
    await erasure;
  }
  expect(await opening).toMatchObject({ status: 'ready' });
  expect(storage.local.set).toHaveBeenCalledOnce();
  expect(local).toEqual({});
});

it('cancels a stalled opening without a late profile after erasure', async () => {
  const prefix = useConcurrentLocks();
  const controller = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
  try {
    await runWithExclusivePersistenceMutationPermit(async () => {
      const opening = prepareInterfacePaletteEdit();
      await vi.waitFor(async () => {
        const { pending } = await locks.query();
        expect(pending?.some((item) => item.name?.startsWith(prefix))).toBe(true);
      });
      controller.abort();
      expect(await opening).toEqual({ status: 'busy' });
    });
  } finally {
    timeout.mockRestore();
  }
  await runWithPersistentDataErasureBarrier(async () => {
    expect(local).toEqual({});
  });
  expect(storage.local.set).not.toHaveBeenCalled();
});

it('admits palette edits alongside readers but refuses erasure and competing writers', async () => {
  useConcurrentLocks();
  const draft = await runWithPersistenceMutationPermit(async () => {
    const current = await openDraft();
    expect(await changeInterfacePalette(current.version, dark)).toMatchObject({ status: 'ready' });
    return current;
  });
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<boolean>();
  const writing = prepareInterfacePaletteEdit(() => {
    held.resolve();
    return release.promise;
  });
  await held.promise;
  try {
    expect(await changeInterfacePalette(draft.version, light)).toEqual({ status: 'busy' });
  } finally {
    release.resolve(true);
    await writing;
  }
  await runWithPersistentDataErasureBarrier(async () => {
    expect(await prepareInterfacePaletteEdit()).toEqual({ status: 'busy' });
    expect(await changeInterfacePalette(draft.version, light)).toEqual({ status: 'busy' });
  });
  expect(await changeInterfacePalette(draft.version, light)).toEqual({ status: 'conflict' });
  expect(storage.local.set).toHaveBeenCalledTimes(2);
});

it('keeps the original bases on a sibling write without migrating during opening', async () => {
  const original = {
    generation: crypto.randomUUID(),
    revision: 6,
    palettes: {
      schemaVersion: 1,
      light: { selected: 'sniptale', overrides: {} },
      dark: {
        selected: 'nature',
        overrides: { nature: { accent: '#8DEEC2' }, warm: { panel: '#2A2522' } },
      },
    },
  };
  local[INTERFACE_PALETTE_KEY] = structuredClone(original);
  const first = await openDraft();
  const stale = await openDraft();
  expect(local[INTERFACE_PALETTE_KEY]).toEqual(original);
  expect(storage.local.set).not.toHaveBeenCalled();
  const edited = {
    selected: 'nature',
    overrides: {
      nature: { accent: '#8DEEC2', legacy: true },
      warm: { panel: '#2A2522', legacy: true },
    },
  };
  expect(first.palettes.dark).toEqual(edited);
  const saved = await changeInterfacePalette(first.version, light);
  expect(saved).toEqual({
    status: 'ready',
    version: { generation: original.generation, revision: 7 },
    palettes: { schemaVersion: 2, light: lightProfile, dark: edited },
  });
  expect(await changeInterfacePalette(stale.version, dark)).toEqual({ status: 'conflict' });
  expect(await openDraft()).toEqual(saved);
  expect(storage.local.set).toHaveBeenCalledOnce();
});

it('parallel settings drafts', async () => {
  useConcurrentLocks();
  const first = await openDraft();
  const second = await openDraft();
  expect(second).toEqual(first);
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  storage.local.set.mockImplementationOnce(
    async (values: Record<string, unknown>, permit: unknown) => {
      expect(isActivePersistenceMutationPermit(permit)).toBe(true);
      started.resolve();
      await finish.promise;
      Object.assign(local, values);
    }
  );
  const writing = changeInterfacePalette(first.version, light);
  await started.promise;
  const popup = runWithPersistenceMutationPermit((permit) =>
    storage.local.set({ 'sniptale-theme-preference': 'dark' }, permit)
  );
  expect(await changeInterfacePalette(first.version, light)).toEqual({ status: 'busy' });
  finish.resolve();
  expect(await writing).toMatchObject({ status: 'ready', version: { revision: 1 } });
  await popup;
  expect(await changeInterfacePalette(second.version, dark)).toEqual({ status: 'conflict' });
  const fresh = await openDraft();
  expect(fresh.palettes.light.selected).toBe('neutral');
  expect(await changeInterfacePalette(fresh.version, dark)).toMatchObject({
    status: 'ready',
    version: { generation: first.version.generation, revision: 2 },
    palettes: {
      light: lightProfile,
      dark: { selected: 'nature', overrides: { nature: { accent: '#8DEEC2' } } },
    },
  });
  expect(local['sniptale-theme-preference']).toBe('dark');
});

it('serializes opening and concurrent saves', async () => {
  useConcurrentLocks();
  const reading = Promise.withResolvers<void>();
  const open = Promise.withResolvers<boolean>();
  const first = prepareInterfacePaletteEdit(() => {
    reading.resolve();
    return open.promise;
  });
  await Promise.race([reading.promise, first]);
  try {
    expect(await prepareInterfacePaletteEdit()).toEqual({ status: 'busy' });
  } finally {
    open.resolve(true);
  }
  const initial = await first;
  const draft = await openDraft();
  expect(draft).toEqual(initial);
  expect(storage.local.set).toHaveBeenCalledOnce();
  const started = Promise.withResolvers<void>();
  const save = Promise.withResolvers<boolean>();
  const version = { ...draft.version };
  const command = confirmWarning(draft, structuredClone(warning));
  const pending = changeInterfacePalette(version, command, () => {
    started.resolve();
    return save.promise;
  });
  // Mutating any caller-owned input after dispatch must not change this operation.
  version.revision++;
  command.overrides.secondary = '#FFFFFF';
  command.contrastAcceptance.overrides.neutral!.secondary = '#FFFFFF';
  await Promise.race([started.promise, pending]);
  const other = confirmWarning(draft, warning);
  try {
    expect(await changeInterfacePalette(draft.version, other)).toEqual({ status: 'busy' });
  } finally {
    save.resolve(true);
  }
  const saved = await pending;
  expect(saved).toMatchObject({
    status: 'ready',
    version: { generation: draft.version.generation, revision: 1 },
    palettes: { light: { overrides: { neutral: warning.overrides } } },
  });
  expect(await changeInterfacePalette(draft.version, other)).toEqual({ status: 'conflict' });
  const fresh = await openDraft();
  expect(fresh).toEqual(saved);
  expect(await changeInterfacePalette(fresh.version, other)).toEqual({ status: 'invalid' });
  expect(storage.local.set).toHaveBeenCalledTimes(2);
  const revised = confirmWarning(fresh, {
    ...warning,
    overrides: { ...warning.overrides, border: '#AABBCC' },
  });
  expect(await changeInterfacePalette(fresh.version, revised)).toMatchObject({
    status: 'ready',
    version: { generation: fresh.version.generation, revision: 2 },
  });
});

it('rejects delayed apply and undo after removal', async () => {
  useConcurrentLocks();
  await changeInterfacePalette((await openDraft()).version, light);
  const draft = await openDraft();
  const apply = confirmWarning(draft, warning);
  const blocked = async (status: 'busy' | 'conflict') => {
    for (const change of [apply, undo])
      expect(await changeInterfacePalette(draft.version, change)).toEqual({ status });
  };
  await runWithPersistentDataErasureBarrier(() => blocked('busy'));
  expect(await readInterfacePaletteEdit()).toEqual(draft);
  await runWithPersistentDataErasureBarrier(async () => {
    delete local[INTERFACE_PALETTE_KEY];
    await blocked('busy');
  });
  await blocked('conflict');
  expect(local).toEqual({});
  await runWithExclusivePersistenceMutationPermit(async () => {
    local[INTERFACE_PALETTE_KEY] = createPaletteRecord(defaultInterfacePalette());
    await blocked('busy');
  });
  await blocked('conflict');
  expect((await openDraft()).palettes).toEqual(defaultInterfacePalette());
  expect(storage.local.set).toHaveBeenCalledTimes(2);
});

it('rejects a recreated palette with identical colors', async () => {
  await changeInterfacePalette((await openDraft()).version, light);
  const draft = await openDraft();
  const identity = await readPaletteImportIdentity();
  const restore = { ...undo, overrides: warning.overrides };
  const commands = [confirmWarning(draft, warning), confirmWarning(draft, restore)];
  delete local[INTERFACE_PALETTE_KEY];
  const recreated = { ...createPaletteRecord(draft.palettes), revision: draft.version.revision };
  local[INTERFACE_PALETTE_KEY] = recreated;
  const fresh = await openDraft();
  expect(fresh.palettes).toEqual(draft.palettes);
  expect(fresh.version.generation).not.toBe(draft.version.generation);
  expect(await readPaletteImportIdentity()).not.toBe(identity);
  for (const command of commands) {
    expect(await changeInterfacePalette(draft.version, command)).toEqual({ status: 'conflict' });
    expect(await changeInterfacePalette(fresh.version, command)).toEqual({ status: 'invalid' });
  }
  expect(local[INTERFACE_PALETTE_KEY]).toBe(recreated);
  expect(storage.local.set).toHaveBeenCalledTimes(2);
});

it('reconciles an uncertain change before retry', async () => {
  const palettes = defaultInterfacePalette();
  const legacy = { accent: '#2A765A', legacy: true } as const;
  palettes.light.overrides = { nature: legacy, warm: warning.overrides };
  palettes.dark.selected = 'warm';
  local[INTERFACE_PALETTE_KEY] = createPaletteRecord(palettes);
  const draft = await openDraft();
  expect(
    await changeInterfacePalette(draft.version, {
      ...light,
      family: 'nature',
      overrides: { accent: '#17654C' },
    })
  ).toMatchObject({ status: 'ready' });
  const current = await openDraft();
  const restore = { ...undo, family: 'nature', overrides: legacy } as const;
  const command = confirmWarning(current, restore);
  expect(await changeInterfacePalette(current.version, restore)).toEqual({ status: 'invalid' });
  const altered = { ...command, overrides: { ...legacy, border: '#DDDDDD' } };
  expect(await changeInterfacePalette(current.version, altered)).toEqual({ status: 'invalid' });
  expect(await changeInterfacePalette(current.version, command, async () => false)).toEqual({
    status: 'unavailable',
  });
  expect(await readInterfacePaletteEdit()).toEqual(current);
  expect(storage.local.set).toHaveBeenCalledOnce();
  storage.local.set.mockImplementationOnce(
    async (values: Record<string, unknown>, permit: unknown) => {
      expect(isActivePersistenceMutationPermit(permit)).toBe(true);
      Object.assign(local, values);
      storage.local.get.mockRejectedValueOnce(Error('read'));
      throw Error('lost reply');
    }
  );
  const retry = confirmWarning(current, restore);
  expect(await changeInterfacePalette(current.version, retry)).toEqual({ status: 'uncertain' });
  const version = { generation: draft.version.generation, revision: 2 };
  expect(await readInterfacePaletteEdit()).toEqual({ status: 'ready', version, palettes });
  expect(local[INTERFACE_PALETTE_KEY]).toEqual({ ...version, palettes });
  expect(await changeInterfacePalette(current.version, retry)).toEqual({ status: 'conflict' });
  expect(storage.local.set).toHaveBeenCalledTimes(2);
});

it('first edit races with erasure', async () => {
  useConcurrentLocks();
  expect(await readInterfacePalette()).toEqual({
    status: 'missing',
    palettes: defaultInterfacePalette(),
  });
  expect(await readPaletteImportIdentity()).toBeNull();
  expect(local).toEqual({});
  expect(session).toEqual({});
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  storage.local.get.mockImplementationOnce(async () => {
    entered.resolve();
    await release.promise;
    return {};
  });
  const opening = openDraft();
  await entered.promise;
  expect(await prepareInterfacePaletteEdit()).toEqual({ status: 'busy' });
  const erase = runWithPersistentDataErasureBarrier(async () => {
    delete local[INTERFACE_PALETTE_KEY];
    expect(await prepareInterfacePaletteEdit()).toEqual({ status: 'busy' });
    expect(await preparePaletteImport()).toBeNull();
  });
  release.resolve();
  const first = await opening;
  await erase;
  expect(local).toEqual({});
  expect(session).toEqual({});
  expect(await changeInterfacePalette(first.version, dark)).toEqual({ status: 'conflict' });
  const next = await openDraft();
  expect(next.version.generation).not.toBe(first.version.generation);
  expect(await openDraft()).toEqual(next);
});

it('shares one import marker until erasure without creating a local profile', async () => {
  const [token, other] = await Promise.all([preparePaletteImport(), preparePaletteImport()]);
  expect(token).toBe(other);
  expect(token).toMatch(/^missing:/);
  expect(await preparePaletteImport()).toBe(token);
  expect(await readPaletteImportIdentity()).toBe(token);
  expect(storage.session.set).toHaveBeenCalledTimes(1);
  expect(local).toEqual({});
  expect(Object.keys(session)).toEqual([PALETTE_IMPORT_SESSION_KEY]);
  session[PALETTE_IMPORT_SESSION_KEY] = 'invalid';
  expect(await readPaletteImportIdentity()).toBeNull();
  expect(await preparePaletteImport()).toBeNull();
  expect(storage.session.set).toHaveBeenCalledTimes(1);
  delete session[PALETTE_IMPORT_SESSION_KEY];
  expect(await readPaletteImportIdentity()).toBeNull();
  expect(storage.session.set).toHaveBeenCalledTimes(1);
  storage.session.set.mockRejectedValueOnce(new Error('quota'));
  expect(await preparePaletteImport()).toBeNull();
  storage.session.get.mockRejectedValueOnce(new Error('read'));
  expect(await preparePaletteImport()).toBeNull();
  expect(session).toEqual({});
  expect(await preparePaletteImport()).not.toBe(token);
});

it('drains delayed and concurrent import preparations before erasure without recreating the marker', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  storage.session.set.mockImplementationOnce(
    async (values: Record<string, unknown>, permit: unknown) => {
      entered.resolve();
      await release.promise;
      expect(isActivePersistenceMutationPermit(permit)).toBe(true);
      Object.assign(session, values);
    }
  );
  const first = preparePaletteImport();
  await entered.promise;
  const second = preparePaletteImport();
  const erasure = runWithPersistentDataErasureBarrier(async () => {
    expect(session[PALETTE_IMPORT_SESSION_KEY]).toEqual(expect.any(String));
    delete session[PALETTE_IMPORT_SESSION_KEY];
    expect(await preparePaletteImport()).toBeNull();
    expect(await prepareInterfacePaletteEdit()).toEqual({ status: 'busy' });
  });
  release.resolve();
  const [a, b] = await Promise.all([first, second]);
  expect(a).toMatch(/^missing:/);
  expect(b).toEqual(a);
  await erasure;
  expect(await readPaletteImportIdentity()).toBeNull();
  expect(session).toEqual({});
  expect(local).toEqual({});
  expect(storage.session.set).toHaveBeenCalledTimes(1);
  const retry = await preparePaletteImport();
  expect(retry).toMatch(/^missing:/);
  expect(retry).not.toEqual(a);
});

it('serializes edits with the import marker without queuing drafts', async () => {
  const requests: { name: string; mode: string; immediate: boolean }[] = [];
  const cancellable: string[] = [];
  installPersistenceLockManagerForTests({
    async request(name, options, operation) {
      if (options.signal instanceof AbortSignal) cancellable.push(name);
      requests.push({ name, mode: options.mode, immediate: options.ifAvailable === true });
      return operation({});
    },
  });
  await preparePaletteImport();
  const draft = await openDraft();
  await changeInterfacePalette(draft.version, dark);
  const root = 'sniptale:persistence:privacy-erasure';
  expect(cancellable).toEqual([root]);
  expect(requests).toEqual([
    { name: root, mode: 'shared', immediate: true },
    { name: root + ':interface-palette-import', mode: 'exclusive', immediate: false },
    { name: root + ':transition', mode: 'shared', immediate: true },
    { name: root, mode: 'shared', immediate: false },
    { name: root + ':interface-palette-import', mode: 'exclusive', immediate: true },
    { name: root, mode: 'shared', immediate: true },
    { name: root + ':interface-palette-import', mode: 'exclusive', immediate: true },
  ]);
});

it('rejects deleted restored and recreated generations', async () => {
  const first = await openDraft();
  delete local[INTERFACE_PALETTE_KEY];
  expect(await changeInterfacePalette(first.version, light)).toEqual({ status: 'conflict' });
  local[INTERFACE_PALETTE_KEY] = createPaletteRecord(first.palettes);
  expect(await changeInterfacePalette(first.version, light)).toEqual({ status: 'conflict' });
  const restored = await openDraft();
  const reset = await changeInterfacePalette(restored.version, { action: 'reset' });
  expect(reset).toMatchObject({
    status: 'ready',
    version: { revision: 0 },
    palettes: defaultInterfacePalette(),
  });
  expect(await changeInterfacePalette(restored.version, light)).toEqual({ status: 'conflict' });
  await changeInterfacePalette((await openDraft()).version, dark);
  await changeInterfacePalette((await openDraft()).version, light);
  const cleared = await changeInterfacePalette((await openDraft()).version, {
    ...light,
    family: 'sniptale',
  });
  expect(cleared).toMatchObject({
    status: 'ready',
    palettes: { light: defaultInterfacePalette().light, dark: { selected: 'nature' } },
  });
});

it('retry after denial and uncertain result', async () => {
  vi.stubGlobal('chrome', {});
  expect(await prepareInterfacePaletteEdit()).toEqual({ status: 'unavailable' });
  expect(await preparePaletteImport()).toBeNull();
  vi.stubGlobal('chrome', undefined);
  storage.local.get.mockRejectedValueOnce(new Error('read'));
  expect(await prepareInterfacePaletteEdit()).toEqual({ status: 'unavailable' });
  expect(local).toEqual({});
  const draft = await openDraft();
  storage.local.set.mockRejectedValueOnce(new Error('quota'));
  expect(await changeInterfacePalette(draft.version, dark)).toEqual({ status: 'unavailable' });
  expect(await openDraft()).toEqual(draft);
  storage.local.set.mockImplementationOnce(async (values: Record<string, unknown>) => {
    Object.assign(local, values);
    throw new Error('lost reply');
  });
  expect(await changeInterfacePalette(draft.version, dark)).toMatchObject({
    status: 'ready',
    version: { revision: 1 },
  });
  expect(await changeInterfacePalette(draft.version, dark)).toEqual({ status: 'conflict' });
  const current = await openDraft();
  storage.local.set.mockImplementationOnce(async (values: Record<string, unknown>) => {
    Object.assign(local, values);
    storage.local.get.mockRejectedValueOnce(new Error('read'));
    throw new Error('lost reply');
  });
  expect(await changeInterfacePalette(current.version, light)).toEqual({ status: 'uncertain' });
  expect((await openDraft()).palettes.light).toEqual(lightProfile);
  expect(await changeInterfacePalette(current.version, light)).toEqual({ status: 'conflict' });
});

it('protects invalid data and displays only supported healthy profiles', async () => {
  const stored = createPaletteRecord(defaultInterfacePalette());
  const expected = { generation: stored.generation, revision: stored.revision };
  stored.palettes.dark.selected = 'warm';
  const corrupt = { ...stored, palettes: { ...stored.palettes, light: {} } };
  expect(decodeInterfacePalette(corrupt)).toMatchObject({
    status: 'invalid',
    palettes: { light: defaultInterfacePalette().light, dark: stored.palettes.dark },
  });
  for (const raw of [
    null,
    corrupt,
    { ...stored, generation: 'unknown' },
    { ...stored, revision: -1 },
    { ...stored, revision: 0.5 },
    { ...stored, extra: 1 },
    { ...stored, palettes: { ...stored.palettes, schemaVersion: 3 } },
  ]) {
    local[INTERFACE_PALETTE_KEY] = raw;
    expect(await prepareInterfacePaletteEdit()).toEqual({ status: 'invalid' });
    expect(await changeInterfacePalette(expected, light)).toEqual({ status: 'invalid' });
    expect(await preparePaletteImport()).toBeNull();
    expect(local[INTERFACE_PALETTE_KEY]).toBe(raw);
  }
  local[INTERFACE_PALETTE_KEY] = stored;
  expect(await changeInterfacePalette(stored, light)).toEqual({ status: 'invalid' });
  expect(
    await changeInterfacePalette(expected, { ...light, overrides: { accent: '#FFFFFF' } })
  ).toEqual({ status: 'invalid' });
  expect(
    await changeInterfacePalette(expected, { ...light, overrides: { accent: '#123' } })
  ).toEqual({ status: 'invalid' });
  const overflow = { ...expected, revision: Number.MAX_SAFE_INTEGER };
  local[INTERFACE_PALETTE_KEY] = { ...overflow, palettes: stored.palettes };
  expect(await changeInterfacePalette(overflow, light)).toEqual({ status: 'invalid' });
  expect(storage.local.set).not.toHaveBeenCalled();
  expect(storage.session.set).not.toHaveBeenCalled();
});

it('refuses late preparation and save after the server loses permission', async () => {
  useConcurrentLocks();
  expect(await readInterfacePaletteEdit()).toEqual({ status: 'conflict' });
  expect(local).toEqual({});
  const denied = async () => false;
  expect(await prepareInterfacePaletteEdit(denied)).toEqual({ status: 'unavailable' });
  expect(local).toEqual({});
  const draft = await openDraft();
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<boolean>();
  const write = changeInterfacePalette(draft.version, dark, () => {
    started.resolve();
    return resume.promise;
  });
  await started.promise;
  expect(await changeInterfacePalette(draft.version, light)).toEqual({ status: 'busy' });
  resume.resolve(false);
  expect(await write).toEqual({ status: 'unavailable' });
  expect(await readInterfacePaletteEdit()).toEqual(draft);
  expect(storage.local.set).toHaveBeenCalledOnce();
  delete local[INTERFACE_PALETTE_KEY];
  expect(await readInterfacePaletteEdit()).toEqual({ status: 'conflict' });
  expect(local).toEqual({});
  local[INTERFACE_PALETTE_KEY] = {};
  expect(await readInterfacePaletteEdit()).toEqual({ status: 'invalid' });
  storage.local.get.mockRejectedValueOnce(Error('denied'));
  expect(await readInterfacePaletteEdit()).toEqual({ status: 'unavailable' });
});

it('routes connected edits before local admission and checks private replies without replay', async () => {
  const draft = await openDraft();
  vi.clearAllMocks();
  vi.stubEnv('MODE', 'standalone');
  const configure = vi.fn().mockResolvedValue(draft);
  vi.stubGlobal('sniptaleConnectedGallery', { configure });
  expect(await prepareInterfacePaletteEdit()).toEqual(draft);
  configure.mockRejectedValueOnce(Error('disconnected'));
  expect(await changeInterfacePalette(draft.version, dark)).toEqual({ status: 'uncertain' });
  expect(await readInterfacePaletteEdit()).toEqual(draft);
  expect(configure.mock.calls).toEqual([
    [{ action: 'palette-prepare', schemaVersion: 2 }],
    [
      {
        action: 'palette-change',
        schemaVersion: 2,
        expected: draft.version,
        change: { ...dark, overrides: { accent: '#8DEEC2' } },
      },
    ],
    [{ action: 'palette-read', schemaVersion: 2 }],
  ]);
  configure.mockResolvedValueOnce({ ...draft, version: { generation: 'bad', revision: 1 } });
  expect(await readInterfacePaletteEdit()).toEqual({ status: 'unavailable' });
  configure.mockResolvedValueOnce({ ...draft, palettes: { invalid: true } });
  expect(await changeInterfacePalette(draft.version, light)).toEqual({ status: 'uncertain' });
  configure.mockResolvedValueOnce({ ...draft, version: { ...draft.version, extra: true } });
  expect(await readInterfacePaletteEdit()).toEqual({ status: 'unavailable' });
  configure.mockResolvedValueOnce({ ...draft, contrastAcceptance: true });
  expect(await changeInterfacePalette(draft.version, undo)).toEqual({ status: 'uncertain' });
  configure.mockResolvedValueOnce({ status: 'unavailable', palettes: draft.palettes });
  expect(await changeInterfacePalette(draft.version, undo)).toEqual({ status: 'uncertain' });
  for (const status of ['conflict', 'busy', 'invalid', 'unavailable', 'uncertain']) {
    configure.mockResolvedValueOnce({ status });
    expect(await changeInterfacePalette(draft.version, light)).toEqual({ status });
  }
  configure.mockRejectedValueOnce(Error('denied'));
  expect(await prepareInterfacePaletteEdit()).toEqual({ status: 'unavailable' });
  expect(storage.local.get).not.toHaveBeenCalled();
  expect(storage.local.set).not.toHaveBeenCalled();
});

it('hands off one bounded pair and one unfinished HEX only in connected Settings', async () => {
  const { version } = await openDraft();
  const value: PaletteDraft = {
    version,
    family: 'nature',
    mode: 'dark',
    overrides: { accent: '#8DEEC2', legacy: true },
    input: { field: 'focus', value: '#1e' },
  };
  expect(hasPaletteDraft()).toBe(false);
  expect(takePaletteDraft()).toBeNull();
  bindPaletteDraft(() => value)();
  vi.stubEnv('MODE', 'standalone');
  let reader: (() => unknown) | undefined;
  let copy: unknown;
  const paletteDraft = {
    bind(read: () => unknown) {
      reader = read;
      return () => {
        reader = undefined;
      };
    },
    has: () => !!copy,
    take: () => {
      const current = copy;
      copy = undefined;
      return current;
    },
  };
  vi.stubGlobal('sniptaleConnectedGallery', { paletteDraft });
  const stop = bindPaletteDraft(() => ({
    ...value,
    contrastAcceptance: { action: 'apply' },
    previous: defaultInterfacePalette().dark,
  }));
  // The replacement Settings frame receives an object from a different JavaScript realm.
  copy = runInNewContext('JSON.parse(serialized)', { serialized: JSON.stringify(reader?.()) });
  expect(copy).toEqual(value);
  stop();
  expect(reader).toBeUndefined();
  expect(hasPaletteDraft()).toBe(true);
  expect(takePaletteDraft()).toEqual(value);
  expect(takePaletteDraft()).toBeNull();
  expect(hasPaletteDraft()).toBe(false);
  copy = { ...value, input: { field: 'focus', value: '#12345678' }, reset: true };
  expect(takePaletteDraft()).toEqual({
    version,
    mode: 'dark',
    family: 'nature',
    overrides: value.overrides,
    reset: true,
  });
  for (const changed of [
    { mode: 'auto' },
    { family: 'unknown' },
    { version: null },
    { overrides: { accent: '#fff' } },
    { overrides: { legacy: true } },
    { family: 'sniptale', overrides: value.overrides },
  ]) {
    copy = { ...value, ...changed };
    expect(takePaletteDraft()).toBeNull();
  }
});
