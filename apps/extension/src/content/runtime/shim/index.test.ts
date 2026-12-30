// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { normalizePageLaunchPreferences } from '../../../contracts/page-launch';
const mocks = vi.hoisted(() => ({
  full: vi.fn(() => false),
  release: vi.fn(),
  wake: vi.fn(),
  load: vi.fn(),
  actions: vi.fn(),
  view: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  hotkeys: vi.fn(),
  subscribe: vi.fn(),
  open: vi.fn(),
  trigger: vi.fn(),
  save: vi.fn(),
  dispose: vi.fn(),
  update: vi.fn(),
}));
vi.mock('@sniptale/platform/browser/content-runtime-shim', () => ({
  contentRuntimeShimBrowser: {
    canObserveStorageChanges: () => true,
    subscribeToStorageChanges: mocks.subscribe,
  },
}));
vi.mock('./preferences', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./preferences')>()),
  createShimPreferencesLoader: () => mocks.load,
}));
vi.mock('./launcher', () => ({ createShimLauncher: mocks.view }));
vi.mock('../entrypoint/markers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../entrypoint/markers')>()),
  isFullContentRuntimeMounted: mocks.full,
  requestFullContentRuntimeRelease: mocks.release,
}));
vi.mock('./quick-actions', () => ({
  loadShimQuickActions: mocks.actions,
  shimQuickActionStorage: { canObserveChanges: () => false },
}));
vi.mock('./transport/wakeup', () => ({ wakeContentRuntimeFromShim: mocks.wake }));
vi.mock('./transport/launcher', () => ({
  openPageToolbarFromShim: mocks.open,
  savePageCornerFromShim: mocks.save,
}));
vi.mock('./transport/quick-action', () => ({ triggerQuickActionFromShim: mocks.trigger }));
vi.mock('../../platform/trusted-events', () => ({ isTrustedKeyboardEvent: () => true }));
vi.mock('../../platform/quick-action-hotkeys', () => ({
  createQuickActionHotkeyRuntime: mocks.hotkeys,
}));
type ShimGlobal = typeof globalThis & { __sniptaleContentRuntimeShimCleanup?: () => void };
const runtime = globalThis as ShimGlobal;
async function flush() {
  for (let index = 0; index < 8; index++) await Promise.resolve();
}
async function mutation() {
  document.body.append(document.createElement('span'));
  await flush();
}
function presentation() {
  return {
    preferences: { ...normalizePageLaunchPreferences(undefined), enabled: true },
    locale: 'en',
    theme: 'light',
  };
}
beforeEach(() => {
  runtime.__sniptaleContentRuntimeShimCleanup?.();
  vi.resetModules();
  vi.clearAllMocks();
  mocks.full.mockReturnValue(false);
  mocks.release.mockResolvedValue(false);
  mocks.wake.mockResolvedValue({ success: true });
  mocks.load.mockResolvedValue(presentation());
  mocks.actions.mockResolvedValue([]);
  mocks.subscribe.mockReturnValue(vi.fn());
  mocks.view.mockReturnValue({ dispose: mocks.dispose, update: mocks.update });
  mocks.hotkeys.mockReturnValue({ start: mocks.start, stop: mocks.stop });
  mocks.open.mockResolvedValue(undefined);
});
afterEach(() => {
  runtime.__sniptaleContentRuntimeShimCleanup?.();
  document.body.replaceChildren();
});
it('waits for passive wakeup before showing launcher and gives restored full runtime priority', async () => {
  let wake!: () => void;
  mocks.wake.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        wake = resolve;
      })
  );
  await import('.');
  await flush();
  expect(mocks.view).not.toHaveBeenCalled();
  mocks.full.mockReturnValue(true);
  wake();
  await flush();
  expect(mocks.view).not.toHaveBeenCalled();
  expect(mocks.start).not.toHaveBeenCalled();
});
it('restarts one shim owner only after full cleanup without repeating passive wakeup', async () => {
  await import('.');
  await flush();
  expect(mocks.start).toHaveBeenCalledOnce();
  expect(mocks.view).toHaveBeenCalledOnce();
  mocks.full.mockReturnValue(true);
  await mutation();
  expect(mocks.dispose).toHaveBeenCalledOnce();
  expect(mocks.stop).toHaveBeenCalledOnce();
  mocks.full.mockReturnValue(false);
  await mutation();
  expect(mocks.hotkeys).toHaveBeenCalledTimes(2);
  expect(mocks.view).toHaveBeenCalledTimes(2);
  expect(mocks.wake).toHaveBeenCalledOnce();
  await mutation();
  expect(mocks.view).toHaveBeenCalledTimes(2);
});
it('observes handback even when initialized with an existing full runtime', async () => {
  mocks.full.mockReturnValue(true);
  await import('.');
  await flush();
  expect(mocks.wake).not.toHaveBeenCalled();
  expect(mocks.view).not.toHaveBeenCalled();
  mocks.full.mockReturnValue(false);
  await mutation();
  expect(mocks.view).toHaveBeenCalledOnce();
});
it('coalesces opening and returns one retryable launcher after supported post-injection failure', async () => {
  await import('.');
  await flush();
  let refuse!: (reason: Error) => void;
  mocks.open.mockImplementationOnce(
    () =>
      new Promise<void>((_, reject) => {
        refuse = reject;
      })
  );
  const options = mocks.view.mock.calls[0]![0];
  const first = options.open();
  const duplicate = options.open();
  mocks.full.mockReturnValue(true);
  await mutation();
  expect(mocks.dispose).toHaveBeenCalledOnce();
  mocks.release.mockImplementationOnce(async () => {
    mocks.full.mockReturnValue(false);
    await mutation();
    return true;
  });
  refuse(new Error('Native rollback completed'));
  await expect(first).rejects.toThrow('Native rollback');
  await duplicate;
  expect(mocks.open).toHaveBeenCalledOnce();
  expect(mocks.release).toHaveBeenCalledOnce();
  expect(mocks.view).toHaveBeenCalledTimes(2);
  expect(mocks.view.mock.calls[1]![0].failed).toBe(true);
  await mocks.view.mock.calls[1]![0].open();
  expect(mocks.open).toHaveBeenCalledTimes(2);
});
it('discards a late read after reinjection and never writes defaults while opening', async () => {
  let old!: (value: ReturnType<typeof presentation>) => void;
  mocks.load.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        old = resolve;
      })
  );
  await import('.');
  runtime.__sniptaleContentRuntimeShimCleanup?.();
  old(presentation());
  await flush();
  expect(mocks.view).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});
it('latest storage reload wins over an older completed read', async () => {
  await import('.');
  await flush();
  let old!: (value: ReturnType<typeof presentation>) => void;
  mocks.load.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        old = resolve;
      })
  );
  const changed = mocks.subscribe.mock.calls[0]![0];
  changed({ sniptale_settings: {} }, 'sync');
  const newest = presentation();
  newest.preferences.corner = 'top-left';
  mocks.load.mockResolvedValue(newest);
  changed({ sniptale_settings: {} }, 'sync');
  await flush();
  old(presentation());
  await flush();
  expect(mocks.update.mock.calls.at(-1)![0].presentation.preferences.corner).toBe('top-left');
});

it('keeps the full runtime after quick-action startup until its capture owner completes', async () => {
  await import('.');
  await flush();
  let finish!: () => void;
  mocks.trigger.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  const command = mocks.view.mock.calls[0]![0].trigger({
    id: 'capture',
    status: true,
    hotkey: null,
  });
  mocks.full.mockReturnValue(true);
  await mutation();
  expect(mocks.release).not.toHaveBeenCalled();
  finish();
  await command;
  expect(mocks.release).not.toHaveBeenCalled();
  expect(mocks.full()).toBe(true);
  expect(mocks.view).toHaveBeenCalledOnce();
});
it('returns a retryable group after failed quick action rollback', async () => {
  await import('.');
  await flush();
  mocks.trigger.mockImplementationOnce(async () => {
    mocks.full.mockReturnValue(true);
    await mutation();
    throw new Error('capture refused');
  });
  mocks.release.mockImplementationOnce(async () => {
    mocks.full.mockReturnValue(false);
    return true;
  });
  await expect(
    mocks.view.mock.calls[0]![0].trigger({ id: 'capture', status: true, hotkey: null })
  ).rejects.toThrow('capture refused');
  expect(mocks.release).toHaveBeenCalledOnce();
  expect(mocks.view).toHaveBeenCalledTimes(2);
  expect(mocks.view.mock.calls[1]![0].failed).toBe(true);
});

it('leaves Ctrl+A to the private search after marker substitution until the full owner releases', async () => {
  const markers =
    await vi.importActual<typeof import('../entrypoint/markers')>('../entrypoint/markers');
  const lifecycle = await import('../entrypoint/lifecycle');
  const { createQuickActionHotkeyRuntime } = await vi.importActual<
    typeof import('../../platform/quick-action-hotkeys')
  >('../../platform/quick-action-hotkeys');
  mocks.full.mockImplementation(markers.isFullContentRuntimeMounted);
  mocks.hotkeys.mockImplementation(createQuickActionHotkeyRuntime);
  const action = {
    id: 'capture',
    status: true,
    hotkey: { key: 'a', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false },
  };
  mocks.actions.mockResolvedValue([action]);
  const host = document.body.appendChild(document.createElement('div'));
  host.id = markers.CONTENT_RUNTIME_HOST_ID;
  host.setAttribute(markers.CONTENT_RUNTIME_MARKER_ATTRIBUTE, 'active');
  const menu = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('div'));
  const input = menu.attachShadow({ mode: 'closed' }).appendChild(document.createElement('input'));
  lifecycle.registerContentRuntimeCleanup(() => host.remove());
  const selectAll = () =>
    new KeyboardEvent('keydown', {
      key: 'a',
      ctrlKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
  try {
    await import('.');
    await flush();
    expect(mocks.hotkeys).not.toHaveBeenCalled();
    const duplicate = document.createElement('div');
    duplicate.id = host.id;
    document.body.prepend(duplicate);
    host.removeAttribute(markers.CONTENT_RUNTIME_MARKER_ATTRIBUTE);
    await flush();
    expect(mocks.hotkeys).toHaveBeenCalledOnce();
    input.focus();
    expect(input.dispatchEvent(selectAll())).toBe(true);
    await flush();
    expect(mocks.trigger).not.toHaveBeenCalled();
    markers.installContentRuntimeReleaseGuard(async () => true);
    expect(await markers.requestFullContentRuntimeRelease()).toBe(true);
    await flush();
    expect(window.dispatchEvent(selectAll())).toBe(false);
    await flush();
    expect(mocks.trigger).toHaveBeenCalledExactlyOnceWith(action);
  } finally {
    lifecycle.disposeExistingContentRuntime();
  }
});

it('reuses the live launcher and pending action read for accepted palette changes and removal', async () => {
  const unsubscribe = vi.fn();
  mocks.subscribe.mockReturnValue(unsubscribe);
  await import('.');
  await flush();
  const changed = mocks.subscribe.mock.calls[0]![0];
  const palette = 'sniptale-interface-palettes';
  changed({ [palette]: {} }, 'sync');
  changed({ unrelated: {} }, 'local');
  changed({ 'sniptale-interface-palettes-import-session': {} }, 'session');
  expect(mocks.load).toHaveBeenCalledOnce();

  const pending = Promise.withResolvers<unknown[]>();
  mocks.actions.mockReturnValueOnce(pending.promise);
  changed({ sniptale_quick_actions: {} }, 'local');
  const current = { ...presentation(), colors: { light: { panel: '#FFFCF8' } } };
  mocks.load.mockResolvedValueOnce(current);
  changed({ [palette]: { newValue: 'signal only' } }, 'local');
  const accepted = [{ id: 'updated', status: true, hotkey: null }];
  pending.resolve(accepted);
  await flush();
  expect(mocks.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ presentation: current, actions: accepted })
  );

  const reset = presentation();
  mocks.load.mockResolvedValueOnce(reset);
  changed({ [palette]: { oldValue: 'removed' } }, 'local');
  await flush();
  expect(mocks.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ presentation: reset, actions: accepted })
  );
  expect(mocks.actions).toHaveBeenCalledTimes(2);
  expect(mocks.view).toHaveBeenCalledOnce();
  expect(mocks.dispose).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();

  const loads = mocks.load.mock.calls.length;
  runtime.__sniptaleContentRuntimeShimCleanup?.();
  changed({ 'sniptale-theme-preference': {} }, 'local');
  expect(mocks.load).toHaveBeenCalledTimes(loads);
  expect(mocks.dispose).toHaveBeenCalledOnce();
  expect(unsubscribe).toHaveBeenCalledOnce();
});
