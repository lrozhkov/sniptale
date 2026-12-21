import { afterEach, describe, expect, it, vi } from 'vitest';

import { browserRuntime } from './runtime';
import { createChromeStub } from './test-fixtures';

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, 'chrome');
});

function installChromeGlobal(chromeStub: unknown) {
  Object.defineProperty(globalThis, 'chrome', {
    configurable: true,
    value: chromeStub,
    writable: true,
  });
}

describe('browser runtime adapter', () => {
  it('keeps extension resources bound to the installed runtime', () => {
    installChromeGlobal(createChromeStub());
    expect(browserRuntime.getURL('icons/logo.png')).toBe('chrome-extension://test/icons/logo.png');
    expect(browserRuntime.getVersion()).toBe('0.0.0-test');
  });

  it('loads standalone resources from the local origin without extension access', () => {
    vi.stubGlobal('__SNIPTALE_EDITOR_VERSION__', '1.2.3');
    vi.stubGlobal('location', new URL('http://127.0.0.1:41419/gallery/index.html'));
    expect(browserRuntime.getURL('')).toBe('http://127.0.0.1:41419/');
    expect(browserRuntime.getURL('fonts/text.woff2')).toBe(
      'http://127.0.0.1:41419/fonts/text.woff2'
    );
    expect(browserRuntime.getVersion()).toBe('1.2.3');
    for (const path of ['//example.org/file', 'https://other.invalid/', 'data:text/plain,foo'])
      expect(() => browserRuntime.getURL(path)).toThrow('Invalid editor resource URL');
  });

  it('forwards runtime port connections to chrome.runtime', () => {
    const chromeStub = createChromeStub();
    const port = { disconnect: vi.fn(), name: 'viewer-port' };
    chromeStub.runtime.connect.mockReturnValue(port);
    installChromeGlobal(chromeStub);

    expect(browserRuntime.connect({ name: 'viewer-port' })).toBe(port);
    expect(chromeStub.runtime.connect).toHaveBeenCalledWith({ name: 'viewer-port' });
  });

  it('returns deterministic unsubscribe for install listeners', () => {
    const chromeStub = createChromeStub();
    installChromeGlobal(chromeStub);

    const listener = vi.fn();
    const unsubscribe = browserRuntime.subscribeToInstalled(listener);
    unsubscribe();

    expect(chromeStub.runtime.onInstalled.addListener).toHaveBeenCalledWith(listener);
    expect(chromeStub.runtime.onInstalled.removeListener).toHaveBeenCalledWith(listener);
  });
});

it('retains the installed extension context, platform and listener lifecycle', async () => {
  const stub = createChromeStub();
  const platform = { os: 'linux', arch: 'x86-64' };
  stub.runtime.getPlatformInfo.mockResolvedValue(platform);
  stub.runtime.getContexts.mockResolvedValue([]);
  installChromeGlobal(stub);
  expect(browserRuntime.getManifest().version).toBe(browserRuntime.getVersion());
  expect(await browserRuntime.getPlatformInfo()).toEqual(platform);
  expect(await browserRuntime.getContexts({})).toEqual([]);
  const listener = vi.fn();
  const stopMessages = browserRuntime.subscribeToMessages(listener);
  const stopConnections = browserRuntime.subscribeToConnections(listener);
  stopConnections();
  stopMessages();
  for (const event of [stub.runtime.onMessage, stub.runtime.onConnect]) {
    expect(event.addListener).toHaveBeenCalledWith(listener);
    expect(event.removeListener).toHaveBeenCalledWith(listener);
  }
  stub.runtime.lastError = { message: 'unavailable' };
  expect(browserRuntime.getLastError()).toBe(stub.runtime.lastError);
});
