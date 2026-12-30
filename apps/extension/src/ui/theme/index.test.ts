// @vitest-environment jsdom

import { locks } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { THEME_PREFERENCE_CHANGE_EVENT } from '@sniptale/ui/branding';

const { browserStorageMocks } = vi.hoisted(() => ({
  browserStorageMocks: {
    canObserveChanges: vi.fn(),
    get: vi.fn(),
    isAvailable: vi.fn(),
    set: vi.fn(),
    subscribeToChanges: vi.fn(),
  },
}));

vi.mock('../../composition/persistence/infrastructure/browser-storage', async (importOriginal) => ({
  ...(await importOriginal()),
  browserStorage: {
    canObserveChanges: browserStorageMocks.canObserveChanges,
    local: {
      get: browserStorageMocks.get,
      isAvailable: browserStorageMocks.isAvailable,
      set: browserStorageMocks.set,
    },
    subscribeToChanges: browserStorageMocks.subscribeToChanges,
  },
}));

type StorageChangeListener = (
  changes: Record<string, { newValue?: unknown }>,
  areaName: chrome.storage.AreaName
) => void;

const THEME_STORAGE_KEY = 'sniptale-theme-preference';
const PALETTE_KEY = 'sniptale-interface-palettes';
const PALETTE_PAINT_KEY = 'sniptale-palette-paint-hint';

function installMatchMedia(matches = false) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const mediaQuery = {
    addEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener);
    }),
    dispatchChange(nextMatches: boolean) {
      mediaQuery.matches = nextMatches;
      const event = { matches: nextMatches } as MediaQueryListEvent;
      listeners.forEach((listener) => listener(event));
    },
    matches,
    media: '(prefers-color-scheme: dark)',
    removeEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener);
    }),
  };

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => mediaQuery),
  });

  return mediaQuery;
}

function createSerializedLockManager() {
  const queues = new Map<string, Promise<void>>();
  return {
    request<T>(
      name: string,
      _options: { mode: 'exclusive' | 'shared' },
      operation: () => T | Promise<T>
    ): Promise<T> {
      const execution = (queues.get(name) ?? Promise.resolve()).then(operation);
      queues.set(
        name,
        execution.then(
          () => undefined,
          () => undefined
        )
      );
      return execution;
    },
  };
}

function resetThemeMocks() {
  browserStorageMocks.canObserveChanges.mockReset();
  browserStorageMocks.get.mockReset();
  browserStorageMocks.isAvailable.mockReset();
  browserStorageMocks.set.mockReset();
  browserStorageMocks.subscribeToChanges.mockReset();
  browserStorageMocks.isAvailable.mockReturnValue(false);
  browserStorageMocks.canObserveChanges.mockReturnValue(false);
  browserStorageMocks.get.mockResolvedValue({});
  browserStorageMocks.set.mockResolvedValue(undefined);
  browserStorageMocks.subscribeToChanges.mockReturnValue(() => undefined);
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.body.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
  document.body.style.colorScheme = '';
}

async function importThemeModule() {
  vi.resetModules();
  return import('./index');
}

beforeEach(() => {
  resetThemeMocks();
  installMatchMedia(false);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('theme local storage fallback', () => {
  it('reads localStorage preferences and applies them to the default theme targets', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    const theme = await importThemeModule();
    const dispose = theme.initializeExtensionPageTheme();
    await Promise.resolve();
    await Promise.resolve();

    expect(theme.getStoredThemePreference()).toBe('dark');
    expect(theme.resolveAppTheme('system')).toBe('light');
    await vi.waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });
    expect(document.body.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.body.style.colorScheme).toBe('dark');

    dispose();
  });
});

describe('theme browser storage hydration', () => {
  it('does not read or mirror an extension-page paint hint from the shared initializer', async () => {
    let releaseStorage!: (value: Record<string, unknown>) => void;
    browserStorageMocks.isAvailable.mockReturnValue(true);
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    installMatchMedia(true);
    browserStorageMocks.get.mockReturnValue(
      new Promise((resolve) => {
        releaseStorage = resolve;
      })
    );

    const theme = await importThemeModule();
    const dispose = theme.initializeAppTheme();

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    releaseStorage({ [THEME_STORAGE_KEY]: 'dark' });
    await vi.waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    });
    dispose();
  });

  it('uses the synchronous paint hint while browser storage hydrates in the background', async () => {
    let releaseStorage!: (value: Record<string, unknown>) => void;
    browserStorageMocks.isAvailable.mockReturnValue(true);
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    installMatchMedia(true);
    browserStorageMocks.get.mockReturnValue(
      new Promise((resolve) => {
        releaseStorage = resolve;
      })
    );

    const theme = await importThemeModule();
    const dispose = theme.initializeExtensionPageTheme();

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    releaseStorage({ [THEME_STORAGE_KEY]: 'dark' });

    await vi.waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    });
    dispose();
  });

  it('hydrates from browser storage, persists updates, and emits theme change events', async () => {
    let storageChangeListener: StorageChangeListener = () => undefined;
    browserStorageMocks.isAvailable.mockReturnValue(true);
    browserStorageMocks.canObserveChanges.mockReturnValue(true);
    browserStorageMocks.get.mockResolvedValue({
      [THEME_STORAGE_KEY]: 'dark',
    });
    browserStorageMocks.subscribeToChanges.mockImplementation((listener) => {
      storageChangeListener = listener as StorageChangeListener;
      return () => undefined;
    });

    const eventSpy = vi.fn();
    window.addEventListener(THEME_PREFERENCE_CHANGE_EVENT, eventSpy);

    const theme = await importThemeModule();
    const dispose = theme.initializeExtensionPageTheme('light');
    await Promise.resolve();
    await Promise.resolve();

    expect(browserStorageMocks.get).toHaveBeenCalledWith([THEME_STORAGE_KEY, PALETTE_KEY]);
    expect(browserStorageMocks.subscribeToChanges).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });

    browserStorageMocks.get.mockResolvedValue({ [THEME_STORAGE_KEY]: 'light' });
    await expect(theme.setAppThemePreference('light')).resolves.toBe('light');
    expect(browserStorageMocks.set).toHaveBeenCalledWith(
      { [THEME_STORAGE_KEY]: 'light' },
      expect.anything()
    );
    expect(eventSpy).toHaveBeenCalled();

    browserStorageMocks.get.mockResolvedValue({ [THEME_STORAGE_KEY]: 'dark' });
    storageChangeListener(
      {
        [THEME_STORAGE_KEY]: { newValue: 'dark' },
      },
      'local'
    );

    await vi.waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });

    dispose();
    window.removeEventListener(THEME_PREFERENCE_CHANGE_EVENT, eventSpy);
  });

  it('drops a stale paint hint when authoritative storage is absent', async () => {
    browserStorageMocks.isAvailable.mockReturnValue(true);
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    installMatchMedia(true);
    browserStorageMocks.get.mockResolvedValue({});

    const theme = await importThemeModule();
    const dispose = theme.initializeExtensionPageTheme();

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    await vi.waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    });
    dispose();
  });

  it('does not recreate a paint hint queued behind privacy erasure', async () => {
    browserStorageMocks.isAvailable.mockReturnValue(true);
    let authoritativeTheme: Record<string, unknown> = {
      [THEME_STORAGE_KEY]: 'light',
    };
    browserStorageMocks.get.mockImplementation(async () => authoritativeTheme);
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    vi.resetModules();
    const { reconcileThemePaintHint } = await import('./preference-service');
    const { installPersistenceLockManagerForTests, runWithPersistentDataErasureBarrier } =
      await import('../../composition/persistence/infrastructure/mutation-barrier');
    installPersistenceLockManagerForTests(createSerializedLockManager());
    let releaseErasure!: () => void;
    let markErasureEntered!: () => void;
    const erasureEntered = new Promise<void>((resolve) => {
      markErasureEntered = resolve;
    });
    const erasureGate = new Promise<void>((resolve) => {
      releaseErasure = resolve;
    });

    const erasure = runWithPersistentDataErasureBarrier(async () => {
      authoritativeTheme = {};
      window.localStorage.removeItem(THEME_STORAGE_KEY);
      markErasureEntered();
      await erasureGate;
    });
    await erasureEntered;
    const reconciliation = reconcileThemePaintHint();
    releaseErasure();
    await Promise.all([erasure, reconciliation]);

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    installPersistenceLockManagerForTests(null);
  });
});

describe('theme system preference reactions', () => {
  it('updates only for system preference on media query and storage fallback events', async () => {
    const mediaQuery = installMatchMedia(false);
    const theme = await importThemeModule();
    const target = document.createElement('div');
    document.body.append(target);
    const closePage = theme.initializeExtensionPageTheme();
    const dispose = theme.initializeAppTheme('system', target);

    expect(target.getAttribute('data-theme')).toBe('light');

    mediaQuery.dispatchChange(true);
    expect(target.getAttribute('data-theme')).toBe('dark');

    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: THEME_STORAGE_KEY,
      })
    );
    expect(target.getAttribute('data-theme')).toBe('light');

    dispose();
    closePage();
  });
});

describe('theme inline color scheme policy', () => {
  it('can skip inline color-scheme while still updating the theme attribute', async () => {
    const mediaQuery = installMatchMedia(false);
    const theme = await importThemeModule();
    const target = document.createElement('div');
    document.body.append(target);
    const closePage = theme.initializeExtensionPageTheme();

    const dispose = theme.initializeAppTheme('system', target, {
      applyColorSchemeInline: false,
    });

    expect(target.getAttribute('data-theme')).toBe('light');
    expect(target.style.colorScheme).toBe('');

    mediaQuery.dispatchChange(true);
    expect(target.getAttribute('data-theme')).toBe('dark');
    expect(target.style.colorScheme).toBe('');

    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: THEME_STORAGE_KEY,
      })
    );
    expect(target.getAttribute('data-theme')).toBe('light');
    expect(target.style.colorScheme).toBe('');

    dispose();
    closePage();
  });
});

function paletteValue(selected: 'nature' | 'warm', revision = 0) {
  return {
    generation: '0fe493e3-71a7-4e51-95be-ddf1401106d4',
    revision,
    palettes: {
      schemaVersion: 1,
      light: { selected: 'neutral', overrides: {} },
      dark: { selected, overrides: {} },
    },
  };
}

it('keeps the standard page palette through hydration, system changes and replacement', async () => {
  const media = installMatchMedia(false);
  const initial = Promise.withResolvers<Record<string, unknown>>();
  browserStorageMocks.isAvailable.mockReturnValue(true);
  browserStorageMocks.get.mockReturnValue(initial.promise);
  const theme = await importThemeModule();
  const closePage = theme.initializeExtensionPageTheme();
  const host = document.createElement('div');
  const closeHost = theme.initializeAppTheme('system', host);
  const root = document.documentElement;
  const darkAccent = '--sniptale-palette-dark-accent';
  const lightAccent = '--sniptale-palette-light-accent';
  const attributes = vi.spyOn(root, 'setAttribute');
  const exit = theme.showStandardPagePalette();
  const exitSecond = theme.showStandardPagePalette();
  try {
    expect(attributes).not.toHaveBeenCalledWith('data-theme', expect.anything());
    expect(root.style.getPropertyValue(lightAccent)).toBe('#4D49C5');
    expect(root.style.getPropertyValue(darkAccent)).toBe('#B4B2FF');
    initial.resolve({ [THEME_STORAGE_KEY]: 'system', [PALETTE_KEY]: paletteValue('nature') });
    await vi.waitFor(() => expect(theme.getAppThemeSnapshot().hydrated).toBe(true));
    exit();
    media.dispatchChange(true);
    expect(root.dataset['theme']).toBe('dark');
    expect(document.body.dataset['theme']).toBe('dark');
    expect(host.style.getPropertyValue(darkAccent)).toBe('#74E2C1');
    expect(root.style.getPropertyValue(darkAccent)).toBe('#B4B2FF');
    const updated = { [THEME_STORAGE_KEY]: 'system', [PALETTE_KEY]: paletteValue('warm', 1) };
    browserStorageMocks.get.mockResolvedValue(updated);
    await theme.refreshAppTheme();
    const saved = theme.getAppThemeSnapshot();
    expect(saved.colors.dark.accent).toBe('#FFB387');
    expect(root.style.getPropertyValue(darkAccent)).toBe('#B4B2FF');
    const hint = localStorage.getItem(PALETTE_PAINT_KEY);
    attributes.mockClear();
    exit();
    expect(root.style.getPropertyValue(darkAccent)).toBe('#B4B2FF');
    exitSecond();
    expect(attributes).not.toHaveBeenCalledWith('data-theme', expect.anything());
    expect(root.style.getPropertyValue(darkAccent)).toBe('#FFB387');
    expect(root.style.getPropertyValue(lightAccent)).toBe('#30343B');
    expect(theme.getAppThemeSnapshot()).toBe(saved);
    expect(localStorage.getItem(PALETTE_PAINT_KEY)).toBe(hint);
    expect(browserStorageMocks.set).not.toHaveBeenCalled();
  } finally {
    exit();
    exitSecond();
    closeHost();
    closePage();
    host.remove();
  }
});

it('late hydration and same-mode changes', async () => {
  const media = installMatchMedia(false);
  const old = Promise.withResolvers<Record<string, unknown>>();
  const stop = vi.fn();
  let signal!: StorageChangeListener;
  browserStorageMocks.isAvailable.mockReturnValue(true);
  browserStorageMocks.canObserveChanges.mockReturnValue(true);
  browserStorageMocks.subscribeToChanges.mockImplementation((listener: StorageChangeListener) => {
    signal = listener;
    return stop;
  });
  const storage = {
    [THEME_STORAGE_KEY]: 'dark',
    [PALETTE_KEY]: paletteValue('nature'),
  };
  browserStorageMocks.get.mockReturnValueOnce(old.promise).mockImplementation(async () => storage);

  const theme = await importThemeModule();
  const host = document.createElement('div');
  const style = vi.spyOn(host.style, 'setProperty');
  const accent = () => host.style.getPropertyValue('--sniptale-palette-dark-accent');
  const seen: string[] = [];
  const unsubscribe = theme.subscribeAppTheme(() => seen.push(accent()));
  const first = theme.initializeAppTheme('system', host, { applyColorSchemeInline: false });
  const dispose = theme.initializeAppTheme('system', host, { applyColorSchemeInline: false });
  first();
  expect(theme.getAppThemeSnapshot().hydrated).toBe(false);
  expect(browserStorageMocks.subscribeToChanges).toHaveBeenCalledOnce();
  expect(media.addEventListener).toHaveBeenCalledOnce();

  const changed = () => signal({ [PALETTE_KEY]: { newValue: 'signal-only' } }, 'local');
  changed();
  await vi.waitFor(() => expect(seen).toEqual(['#74E2C1']));
  const accepted = theme.getAppThemeSnapshot();
  old.resolve({ [THEME_STORAGE_KEY]: 'light' });
  await old.promise;
  await Promise.resolve();
  expect(theme.getAppThemeSnapshot()).toBe(accepted);
  expect(host.dataset['theme']).toBe('dark');
  expect(host.style.colorScheme).toBe('');
  // jsdom omits priority for custom properties. Assert what is sent to the browser.
  expect(style).toHaveBeenCalledWith('--sniptale-palette-dark-accent', '#74E2C1', 'important');
  expect(host.style.getPropertyValue('--sniptale-palette-light-accent')).toBe('#30343B');

  storage[PALETTE_KEY] = paletteValue('warm', 1);
  changed();
  await vi.waitFor(() => expect(seen).toEqual(['#74E2C1', '#FFB387']));
  expect(host.dataset['theme']).toBe('dark');
  expect(theme.getAppThemeSnapshot().changeId).toBeGreaterThan(accepted.changeId);
  await theme.refreshAppTheme();
  media.dispatchChange(true);
  expect(seen).toHaveLength(2);

  storage[THEME_STORAGE_KEY] = 'system';
  signal({ [THEME_STORAGE_KEY]: {} }, 'local');
  await vi.waitFor(() => expect(theme.getStoredThemePreference()).toBe('system'));
  media.dispatchChange(false);
  expect(theme.getAppThemeSnapshot().theme).toBe('light');
  expect(host.dataset['theme']).toBe('light');
  expect(document.documentElement.dataset['theme']).toBeUndefined();
  expect(browserStorageMocks.set).not.toHaveBeenCalled();
  expect(localStorage.getItem(PALETTE_PAINT_KEY)).toBeNull();

  const pending = Promise.withResolvers<Record<string, unknown>>();
  browserStorageMocks.get.mockReturnValueOnce(pending.promise);
  const refresh = theme.refreshAppTheme();
  dispose();
  unsubscribe();
  expect(stop).toHaveBeenCalledOnce();
  expect(media.removeEventListener).toHaveBeenCalledOnce();
  const closed = theme.getAppThemeSnapshot();
  pending.resolve({ [THEME_STORAGE_KEY]: 'dark' });
  await refresh;
  expect(theme.getAppThemeSnapshot()).toBe(closed);
  expect(host.dataset['theme']).toBe('light');
  expect(accent()).toBe('#FFB387');
});

it.each(['fallback', 'web locks'])(
  'serializes popup mode with a palette edit and refuses it during erasure (%s)',
  async (backend) => {
    const theme = await importThemeModule();
    const { changeInterfacePalette } =
      await import('../../composition/persistence/interface-palette');
    const {
      installPersistenceLockManagerForTests,
      isActivePersistenceMutationPermit,
      runWithPersistentDataErasureBarrier,
    } = await import('../../composition/persistence/infrastructure/mutation-barrier');
    if (backend === 'web locks') {
      const prefix = crypto.randomUUID() + ':';
      installPersistenceLockManagerForTests({
        async request(name, options, operation) {
          return locks.request(prefix + name, options, operation);
        },
      });
      onTestFinished(() => installPersistenceLockManagerForTests(null));
    } else {
      vi.stubGlobal('navigator', {});
      onTestFinished(() => {
        vi.unstubAllGlobals();
      });
    }
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const initial = paletteValue('nature');
    const storage: Record<string, unknown> = { [PALETTE_KEY]: initial };
    browserStorageMocks.isAvailable.mockReturnValue(true);
    browserStorageMocks.get.mockImplementation(async () => ({ ...storage }));
    browserStorageMocks.set.mockImplementation(
      async (values: Record<string, unknown>, permit: unknown) => {
        expect(isActivePersistenceMutationPermit(permit)).toBe(true);
        if (PALETTE_KEY in values) {
          started.resolve();
          await finish.promise;
        }
        Object.assign(storage, values);
      }
    );

    const expected = { generation: initial.generation, revision: initial.revision };
    const edit = changeInterfacePalette(expected, {
      action: 'apply',
      mode: 'dark',
      family: 'warm',
      overrides: {},
    });
    await started.promise;
    const mode = theme.setAppThemePreference('dark');
    expect(browserStorageMocks.set).toHaveBeenCalledOnce();
    finish.resolve();
    expect(await edit).toMatchObject({ status: 'ready' });
    await expect(mode).resolves.toBe('dark');
    const saved = paletteValue('warm', 1);
    saved.palettes.schemaVersion = 2;
    expect(storage).toEqual({
      [THEME_STORAGE_KEY]: 'dark',
      [PALETTE_KEY]: saved,
    });

    await runWithPersistentDataErasureBarrier(async () => {
      delete storage[THEME_STORAGE_KEY];
      delete storage[PALETTE_KEY];
      localStorage.clear();
      await expect(theme.setAppThemePreference('light')).rejects.toThrow('busy');
    });
    expect(storage).toEqual({});
    expect(localStorage.length).toBe(0);
    await expect(theme.setAppThemePreference('light')).resolves.toBe('light');
    expect(storage).toEqual({ [THEME_STORAGE_KEY]: 'light' });

    const failure = new Error('erase failed');
    let caught: unknown;
    try {
      await runWithPersistentDataErasureBarrier(async () => {
        await expect(theme.setAppThemePreference('dark')).rejects.toThrow('busy');
        throw failure;
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(failure);
    expect(storage).toEqual({ [THEME_STORAGE_KEY]: 'light' });
    await expect(theme.setAppThemePreference('dark')).resolves.toBe('dark');
    expect(storage).toEqual({ [THEME_STORAGE_KEY]: 'dark' });
    expect(browserStorageMocks.set).toHaveBeenCalledTimes(4);
  }
);
