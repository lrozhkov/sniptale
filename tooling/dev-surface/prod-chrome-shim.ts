import { createChromeMock } from '../test/harness/browser-mocks/browser-mocks.chrome';
import { ChromeEvent, setStoredItems } from '../test/harness/browser-mocks/browser-mocks.shared';
import { attachHarnessStorageArea } from '../test/harness/browser-mocks/browser-mocks.storage';
import {
  DEFAULT_ACTIVE_TAB,
  createHarnessApiBehavior,
} from '../test/harness/browser-mocks/browser-mocks.types';

export interface ProdChromeShimOptions {
  manifest: Record<string, unknown> | null;
  resolveRuntimeResponse?: (message: unknown) => unknown;
  storageSeed?: Record<string, string>;
}

/** Install a minimal Chrome extension API shim when no real extension runtime is present. */
export function installProdChromeShim(options: ProdChromeShimOptions): void {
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
        const response = options.resolveRuntimeResponse?.(message);
        return response !== undefined ? response : { success: true };
      },
      handleTabCreate: async (createProperties: chrome.tabs.CreateProperties) =>
        ({
          id: nextTabId++,
          url: createProperties.url ?? '',
        }) as chrome.tabs.Tab,
    },
    getBehavior: () => apiBehavior,
  });

  if (options.manifest) {
    const manifest = options.manifest;
    Object.defineProperty(chromeMock.runtime, 'getManifest', {
      configurable: true,
      value: () => structuredClone(manifest),
    });
  }

  attachHarnessStorageArea(chromeMock.storage.local, 'local', chromeMock.storage.onChanged);
  attachHarnessStorageArea(chromeMock.storage.sync, 'sync', chromeMock.storage.onChanged);
  if (options.storageSeed) {
    setStoredItems(options.storageSeed);
  }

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
