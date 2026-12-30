import { type Mock, vi } from 'vitest';

type ListenerStub = {
  addListener: Mock;
  removeListener: Mock;
};

type StorageAreaStub = {
  get: Mock;
  remove: Mock;
  set: Mock;
};

type ChromeStub = {
  downloads: {
    download: Mock;
    onChanged: ListenerStub;
    search: Mock;
  };
  offscreen: {
    closeDocument: Mock;
    createDocument: Mock;
  };
  permissions: {
    contains: Mock;
    onAdded: ListenerStub;
    onRemoved: ListenerStub;
    remove: Mock;
    request: Mock;
  };
  runtime: {
    connect: Mock;
    getPlatformInfo: Mock;
    getContexts: Mock;
    getManifest: Mock<() => { name: string; version: string }>;
    getURL: Mock<(path: string) => string>;
    lastError: { message?: string } | undefined;
    onConnect: ListenerStub;
    onInstalled: ListenerStub;
    onMessage: ListenerStub;
  };
  storage: {
    local: StorageAreaStub;
    onChanged: ListenerStub;
    session: StorageAreaStub;
    sync: StorageAreaStub;
  };
  tabCapture: {
    getMediaStreamId: Mock;
  };
};

function createListenerStub() {
  return { addListener: vi.fn(), removeListener: vi.fn() };
}

function createStorageAreaStub() {
  return { get: vi.fn(), remove: vi.fn(), set: vi.fn() };
}

function createChromeStubRuntime() {
  return {
    connect: vi.fn(),
    getPlatformInfo: vi.fn(),
    getContexts: vi.fn(),
    getManifest: vi.fn(() => ({ name: 'Sniptale', version: '0.0.0-test' })),
    getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
    lastError: undefined as { message?: string } | undefined,
    onConnect: createListenerStub(),
    onInstalled: createListenerStub(),
    onMessage: createListenerStub(),
  };
}

function createChromeStubStorage() {
  return {
    local: createStorageAreaStub(),
    onChanged: createListenerStub(),
    session: createStorageAreaStub(),
    sync: createStorageAreaStub(),
  };
}

function createChromeStubDownloads() {
  return {
    download: vi.fn(),
    onChanged: createListenerStub(),
    search: vi.fn(),
  };
}

function createChromeStubOffscreen() {
  return { closeDocument: vi.fn(), createDocument: vi.fn() };
}

function createChromeStubPermissions() {
  return {
    contains: vi.fn(),
    onAdded: createListenerStub(),
    onRemoved: createListenerStub(),
    remove: vi.fn(),
    request: vi.fn(),
  };
}

function createChromeStubTabCapture() {
  return { getMediaStreamId: vi.fn() };
}

type ChromeStubWithContextMenus = ReturnType<typeof createChromeStub> & {
  contextMenus: {
    create: ReturnType<typeof vi.fn>;
    refresh: ReturnType<typeof vi.fn>;
    removeAll: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    onClicked: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
    onShown: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
  };
};

export function createChromeStub(): ChromeStub {
  return {
    downloads: createChromeStubDownloads(),
    offscreen: createChromeStubOffscreen(),
    permissions: createChromeStubPermissions(),
    runtime: createChromeStubRuntime(),
    storage: createChromeStubStorage(),
    tabCapture: createChromeStubTabCapture(),
  };
}

export function createChromeStubWithContextMenus(): ChromeStubWithContextMenus {
  const chromeStub = createChromeStub() as ChromeStubWithContextMenus;
  chromeStub.contextMenus = {
    create: vi.fn((_options: unknown, callback?: () => void) => {
      callback?.();
      return 'menu-id';
    }),
    refresh: vi.fn((callback: () => void) => callback()),
    removeAll: vi.fn((callback: () => void) => callback()),
    update: vi.fn((_id: string, _options: unknown, callback: () => void) => callback()),
    onClicked: { addListener: vi.fn(), removeListener: vi.fn() },
    onShown: { addListener: vi.fn(), removeListener: vi.fn() },
  };
  return chromeStub;
}
