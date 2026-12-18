import {
  createChromeMock,
  ensureMediaDevices,
} from '../test/harness/browser-mocks/browser-mocks.chrome';
import { ChromeEvent, setStoredItems } from '../test/harness/browser-mocks/browser-mocks.shared';
import { attachHarnessStorageArea } from '../test/harness/browser-mocks/browser-mocks.storage';
import {
  DEFAULT_ACTIVE_TAB,
  createHarnessApiBehavior,
} from '../test/harness/browser-mocks/browser-mocks.types';

type ProdProfile = 'gallery-editor' | 'library';

/** Runtime configuration admitted by the external production dist adapter. */
export interface ProdSurfaceConfig {
  profile: ProdProfile;
  id: string | null;
  locale: 'en' | 'ru';
  theme: 'light' | 'dark' | 'system';
  manifest: Record<string, unknown> | null;
}

interface ProdSurfaceStatus {
  status: 'preparing' | 'ready' | 'error';
  profile: ProdProfile | null;
  selectedId: string | null;
  composition: { width: number; height: number } | null;
  error: string | null;
}

declare global {
  interface Window {
    __sniptaleDevSurface?: ProdSurfaceStatus;
  }
}

class ProdAdapterError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== 'string' ||
    value.length > 1024 ||
    !value ||
    [...value].some((character) => character.charCodeAt(0) < 32)
  ) {
    throw new ProdAdapterError('Production dev-surface configuration is invalid.');
  }
  return value;
}

function resolveProdProfile(value: unknown, url: URL): ProdProfile {
  const explicit = url.searchParams.get('profile') ?? url.searchParams.get('surface');
  if (explicit === 'gallery-editor' || explicit === 'library') return explicit;
  if (explicit !== null) {
    throw new ProdAdapterError(
      `Profile ${explicit} is not supported in production dist dev-surface.`
    );
  }
  if (value !== undefined && value !== null && value !== 'gallery-editor' && value !== 'library') {
    throw new ProdAdapterError(
      `Profile ${String(value)} is not supported in production dist dev-surface.`
    );
  }
  if (url.pathname === '/apps/extension/src/gallery/index.html') {
    return url.searchParams.get('mode') === 'edit' ? 'gallery-editor' : 'library';
  }
  if (value === 'gallery-editor' || value === 'library') return value;
  throw new ProdAdapterError('The requested production dev-surface profile is unsupported.');
}

/** Parse and validate server configuration before initializing browser shims or loading the app. */
export function parseProdSurfaceConfig(value: unknown, url: URL): ProdSurfaceConfig {
  if (!isRecord(value)) {
    throw new ProdAdapterError('Production dev-surface configuration is invalid.');
  }
  if (value['fixtureUrl'] !== undefined && value['fixtureUrl'] !== null) {
    throw new ProdAdapterError('Fixture import is not supported in production dist dev-surface.');
  }
  const hasLaunchSelector = url.searchParams.has('profile') || url.searchParams.has('surface');
  const profile = resolveProdProfile(value['profile'], url);
  const locale = url.searchParams.get('locale') ?? value['locale'] ?? 'en';
  const theme = url.searchParams.get('theme') ?? value['theme'] ?? 'dark';
  if (
    (locale !== 'en' && locale !== 'ru') ||
    (theme !== 'light' && theme !== 'dark' && theme !== 'system')
  ) {
    throw new ProdAdapterError('Production dev-surface locale or theme is unsupported.');
  }
  const id =
    profile === 'gallery-editor'
      ? optionalText(
          url.searchParams.get('mediaId') ??
            url.searchParams.get('id') ??
            (hasLaunchSelector ? value['id'] : null)
        )
      : null;
  const manifest = isRecord(value['manifest']) ? value['manifest'] : null;
  return { profile, id, locale, theme, manifest };
}

function getKnownRuntimeResponse(message: unknown): unknown {
  if (isRecord(message) && message['type'] === 'GET_RECORDING_STATE') {
    return {
      recordingHealth: 'healthy',
      success: true,
      state: {
        status: 'IDLE',
        duration: 0,
        countdownEndsAt: null,
        captureMode: null,
        captureSource: null,
        viewportPresetId: null,
        error: null,
      },
    };
  }
  return undefined;
}

function installChromeShim(
  manifest: Record<string, unknown> | null,
  storageSeed: Record<string, string>
): void {
  const existingChrome = (window as typeof window & { chrome?: typeof chrome }).chrome;
  if (existingChrome?.runtime?.id && typeof existingChrome.runtime.getManifest === 'function') {
    return;
  }

  const runtimeOnMessage = new ChromeEvent<[unknown, unknown?, ((response?: unknown) => void)?]>();
  const tabsOnActivated = new ChromeEvent<[unknown]>();
  const tabsOnUpdated = new ChromeEvent<[number, unknown, unknown]>();
  const permissionsOnAdded = new ChromeEvent<[unknown]>();
  const permissionsOnRemoved = new ChromeEvent<[unknown]>();
  const apiBehavior = createHarnessApiBehavior({ runtimeFallback: 'typed-success' });
  let nextTabId = 2;

  const chromeMock = createChromeMock({
    runtimeOnMessage,
    tabsOnActivated,
    tabsOnUpdated,
    permissionsOnAdded,
    permissionsOnRemoved,
    controller: {
      getActiveTab: () => ({ ...DEFAULT_ACTIVE_TAB }),
      handleRuntimeSendMessage: async (message: unknown) => {
        const known = getKnownRuntimeResponse(message);
        return known !== undefined ? known : { success: true };
      },
      handleTabCreate: async (createProperties: chrome.tabs.CreateProperties) =>
        ({
          id: nextTabId++,
          url: createProperties.url ?? '',
        }) as chrome.tabs.Tab,
    },
    getBehavior: () => apiBehavior,
  });

  if (manifest) {
    Object.defineProperty(chromeMock.runtime, 'getManifest', {
      configurable: true,
      value: () => structuredClone(manifest),
    });
  }

  attachHarnessStorageArea(chromeMock.storage.local, 'local', chromeMock.storage.onChanged);
  attachHarnessStorageArea(chromeMock.storage.sync, 'sync', chromeMock.storage.onChanged);
  setStoredItems(storageSeed);

  if (!existingChrome) {
    Object.defineProperty(window, 'chrome', {
      configurable: true,
      value: chromeMock,
    });
    return;
  }

  for (const [key, value] of Object.entries(chromeMock)) {
    Object.defineProperty(existingChrome, key, {
      configurable: true,
      value,
    });
  }
}

/** Establish minimal Chrome shims and locale/theme preferences without touching IndexedDB or native FS APIs. */
export function installProdBrowserAdapters(config: ProdSurfaceConfig): void {
  const storageSeed: Record<string, string> = {
    'sniptale-locale-preference': config.locale,
    'sniptale-theme-preference': config.theme,
  };
  for (const [key, value] of Object.entries(storageSeed)) {
    localStorage.setItem(key, value);
  }
  document.documentElement.lang = config.locale;
  document.documentElement.dataset['locale'] = config.locale;
  const resolvedTheme =
    config.theme === 'system'
      ? matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : config.theme;
  document.documentElement.dataset['theme'] = resolvedTheme;
  document.documentElement.style.colorScheme = resolvedTheme;

  ensureMediaDevices(() => createHarnessApiBehavior({ runtimeFallback: 'typed-success' }));
  installChromeShim(config.manifest, storageSeed);
}

/** Align Gallery query parameters with the requested profile and consume one-shot launch selectors. */
export function applyProdSurfacePageState(config: ProdSurfaceConfig): void {
  const url = new URL(location.href);
  for (const parameter of ['profile', 'surface', 'id']) {
    url.searchParams.delete(parameter);
  }
  if (config.profile === 'gallery-editor') {
    if (config.id) {
      url.searchParams.set('mediaId', config.id);
      url.searchParams.set('mode', 'edit');
    } else if (url.searchParams.has('mediaId') || url.searchParams.has('recordingId')) {
      url.searchParams.set('mode', 'edit');
    }
  } else {
    for (const parameter of ['mode', 'mediaId', 'recordingId']) {
      url.searchParams.delete(parameter);
    }
  }
  if (url.href !== location.href) {
    history.replaceState(history.state, '', url);
  }
}

function resolveEntryUrl(): string {
  const script = document.querySelector<HTMLScriptElement>(
    'script[type="module"][data-sniptale-entry]'
  );
  const entry = script?.dataset['sniptaleEntry'] ?? '';
  if (
    !entry.startsWith('/assets/') ||
    !entry.endsWith('.js') ||
    entry.includes('..') ||
    entry.includes('/harness-assets/')
  ) {
    throw new ProdAdapterError('Production entry module path is invalid.');
  }
  return entry;
}

/** Prepare browser shims and dynamically import the unmodified production Gallery entrypoint. */
export async function startProdDevSurface(): Promise<void> {
  const status: ProdSurfaceStatus = {
    status: 'preparing',
    profile: null,
    selectedId: null,
    composition: null,
    error: null,
  };
  window.__sniptaleDevSurface = status;
  try {
    const entryUrl = resolveEntryUrl();
    const url = new URL(location.href);
    const requested = url.searchParams.get('profile') ?? url.searchParams.get('surface');
    const configQuery = requested
      ? `?profile=${encodeURIComponent(requested)}`
      : `?page=${encodeURIComponent(`${url.pathname}${url.search}`)}`;
    const response = await fetch(`/__dev_surface/config${configQuery}`);
    if (!response.ok) {
      throw new ProdAdapterError('Production dev-surface configuration is unavailable.');
    }
    const payload: unknown = await response.json();
    const config = parseProdSurfaceConfig(payload, url);
    status.profile = config.profile;
    installProdBrowserAdapters(config);
    applyProdSurfacePageState(config);
    await import(entryUrl);
    status.selectedId = config.id;
    status.status = 'ready';
  } catch (error) {
    console.error('[dev-surface:dist] Preparation failed:', error);
    status.status = 'error';
    status.error =
      error instanceof ProdAdapterError
        ? error.message
        : 'Production dev-surface preparation failed. Existing local data remains available.';
  }
}

if (
  typeof document !== 'undefined' &&
  document.querySelector('script[type="module"][data-sniptale-entry]') !== null
) {
  void startProdDevSurface();
}
