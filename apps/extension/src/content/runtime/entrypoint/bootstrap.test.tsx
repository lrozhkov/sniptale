// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { CONTENT_ROOT_ID } from '@sniptale/ui/branding';
import { disposeExistingContentRuntime } from './lifecycle';
import { resolvePortalTheme } from '@sniptale/ui/theme/safe-portal';

const {
  createRootMock,
  installContentInterfaceFontsMock,
  initializeTopLevelContentRuntimeMock,
  installContentUiActivationBridgeMock,
  activationBridgeCleanupMock,
  logTopLevelContentScriptLoadMock,
  rootUnmountMock,
  runtimeCleanupMock,
  sendRuntimeMessageMock,
} = vi.hoisted(() => ({
  createRootMock: vi.fn(),
  installContentInterfaceFontsMock: vi.fn(),
  initializeTopLevelContentRuntimeMock: vi.fn(),
  installContentUiActivationBridgeMock: vi.fn(),
  activationBridgeCleanupMock: vi.fn(),
  logTopLevelContentScriptLoadMock: vi.fn(),
  rootUnmountMock: vi.fn(),
  runtimeCleanupMock: vi.fn(),
  sendRuntimeMessageMock: vi.fn(),
}));

const CONTENT_RUNTIME_MARKER_ATTRIBUTE = 'data-sniptale-content-runtime';
const CONTENT_RUNTIME_MARKER_VERSION = 'dynamic-dev';
const originalShowPopoverDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'showPopover'
);

vi.mock('react-dom/client', () => ({
  createRoot: createRootMock,
}));

vi.mock('../../overlay/app/view', () => ({
  App: () => null,
}));

vi.mock('../bootstrap', () => ({
  ContentRuntimeCleanup: undefined,
  initializeTopLevelContentRuntime: initializeTopLevelContentRuntimeMock,
}));

vi.mock('../../application/runtime-services/services', () => ({
  getContentRuntimeServices: () => ({
    messaging: { sendRuntimeMessage: sendRuntimeMessageMock },
  }),
}));

vi.mock('../ui-activation-bridge', () => ({
  installContentUiActivationBridge: installContentUiActivationBridgeMock,
}));

vi.mock('../../public/preparation-surface/styles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../public/preparation-surface/styles')>()),
  installContentInterfaceFonts: installContentInterfaceFontsMock,
  createContentEntrypointStyles: () => `
:host {
  all: initial;
  position: fixed;
}
`,
}));

vi.mock('./diagnostics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./diagnostics')>()),
  logTopLevelContentScriptLoad: logTopLevelContentScriptLoadMock,
}));

let mediaQuery: ReturnType<typeof installMatchMedia>;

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

function expectContentHostBaseStyles(host: HTMLElement | null): void {
  expect(host).toBeTruthy();
  expect(host?.getAttribute('data-theme')).toBe('light');
  expect(host?.getAttribute('style')).toContain('opacity: 1;');
  expect(host?.getAttribute('style')).toContain('transform: none;');
  expect(host?.getAttribute('style')).toContain('pointer-events: none;');
  expect(host?.style.width).toBe('0px');
  expect(host?.style.height).toBe('0px');
  expect(host?.getAttribute('style')).toContain('overflow: visible;');
  expect(host?.getAttribute('style')).not.toContain('all:');
  expect(host?.getAttribute('style')).not.toContain('color-scheme:');
  expect(host?.style.colorScheme).toBe('');
  for (const mode of ['light', 'dark']) {
    const input = '--sniptale-palette-' + mode + '-accent';
    expect(host?.style.getPropertyValue(input)).toMatch(/^#[0-9a-f]{6}$/i);
    expect(document.documentElement.style.getPropertyValue(input)).toBe('');
  }
}

function expectContentShadowStyles(shadowRoot: ShadowRoot | null | undefined): void {
  expect(shadowRoot).toBeTruthy();

  const styleTag = shadowRoot?.querySelector('style');
  expect(styleTag?.textContent).toContain(':host {');
  expect(styleTag?.textContent).toContain('all: initial;');
  expect(styleTag?.textContent).toContain('position: fixed;');
}

beforeEach(() => {
  vi.clearAllMocks();
  installContentInterfaceFontsMock.mockResolvedValue(undefined);
  Reflect.deleteProperty(globalThis, '__sniptaleContentRuntimeCleanup');
  createRootMock.mockReturnValue({ render: vi.fn(), unmount: rootUnmountMock });
  initializeTopLevelContentRuntimeMock.mockReturnValue(runtimeCleanupMock);
  installContentUiActivationBridgeMock.mockReturnValue(activationBridgeCleanupMock);
  sendRuntimeMessageMock.mockResolvedValue({ success: true, pageZoom: 1 });
  document.documentElement.removeAttribute('data-theme');
  document.body.removeAttribute('data-theme');
  document.documentElement.style.colorScheme = '';
  document.body.style.colorScheme = '';
  document.head.replaceChildren();
  document.body.replaceChildren();
  window.localStorage.clear();
  mediaQuery = installMatchMedia(false);
});

afterEach(() => {
  disposeExistingContentRuntime();
  document.head.replaceChildren();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  if (originalShowPopoverDescriptor) {
    Object.defineProperty(HTMLElement.prototype, 'showPopover', originalShowPopoverDescriptor);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
  }
});

it('keeps the content host theme-owned without adding giant inline host styles', async () => {
  const { initializeTopLevelContentEntry } = await import('./bootstrap');
  const pageStyle = document.createElement('style');
  pageStyle.textContent = 'div { opacity: 0.8; transform: scale(0.98); }';
  document.head.append(pageStyle);

  initializeTopLevelContentEntry();

  const host = document.getElementById(CONTENT_ROOT_ID);
  const shadowRoot = host?.shadowRoot;
  expect(host?.getAttribute(CONTENT_RUNTIME_MARKER_ATTRIBUTE)).toBe(CONTENT_RUNTIME_MARKER_VERSION);
  expectContentHostBaseStyles(host);
  expectContentShadowStyles(shadowRoot);

  const portalProbe = document.createElement('span');
  shadowRoot?.append(portalProbe);
  expect(resolvePortalTheme(portalProbe)).toBe('light');

  mediaQuery.dispatchChange(true);
  expect(host?.getAttribute('data-theme')).toBe('dark');
  expect(host?.getAttribute('style')).not.toContain('all:');
  expect(resolvePortalTheme(portalProbe)).toBe('dark');

  expect(createRootMock).toHaveBeenCalledTimes(1);
  expect(installContentUiActivationBridgeMock).toHaveBeenCalledWith(shadowRoot);
  expect(initializeTopLevelContentRuntimeMock).toHaveBeenCalledTimes(1);
  expect(logTopLevelContentScriptLoadMock).toHaveBeenCalledTimes(1);
});

it('promotes the content host above late host-page modal backdrops', async () => {
  const showPopover = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'showPopover', {
    configurable: true,
    value: showPopover,
  });
  const { initializeTopLevelContentEntry } = await import('./bootstrap');

  initializeTopLevelContentEntry();

  const host = document.getElementById(CONTENT_ROOT_ID);
  expect(host?.getAttribute('popover')).toBe('manual');
  expect(showPopover).toHaveBeenCalledOnce();
  expect(showPopover.mock.instances[0]).toBe(host);
});

it('keeps the content host mounted when top-layer promotion fails', async () => {
  Object.defineProperty(HTMLElement.prototype, 'showPopover', {
    configurable: true,
    value: vi.fn(() => {
      throw new DOMException('Popover is unavailable', 'NotSupportedError');
    }),
  });
  const dialog = document.createElement('dialog');
  dialog.setAttribute('open', '');
  vi.spyOn(dialog, 'matches').mockReturnValue(true);
  document.body.append(dialog);
  const { initializeTopLevelContentEntry } = await import('./bootstrap');

  expect(() => initializeTopLevelContentEntry()).not.toThrow();

  const host = document.getElementById(CONTENT_ROOT_ID);
  expect(host?.parentElement).toBe(dialog);
  expect(host).toBeTruthy();
  expect(host?.hasAttribute('popover')).toBe(false);
  expect(createRootMock).toHaveBeenCalledOnce();
});

it('ignores repeated initialization when the content host already exists', async () => {
  const { initializeTopLevelContentEntry } = await import('./bootstrap');

  initializeTopLevelContentEntry();
  initializeTopLevelContentEntry();

  expect(document.querySelectorAll(`#${CONTENT_ROOT_ID}`)).toHaveLength(1);
  expect(createRootMock).toHaveBeenCalledTimes(1);
  expect(installContentUiActivationBridgeMock).toHaveBeenCalledTimes(1);
  expect(initializeTopLevelContentRuntimeMock).toHaveBeenCalledTimes(1);
});

it('replaces a same-build host that belongs to an invalidated extension context', async () => {
  const { initializeTopLevelContentEntry } = await import('./bootstrap');
  const staleHost = document.createElement('div');
  staleHost.id = CONTENT_ROOT_ID;
  staleHost.setAttribute(CONTENT_RUNTIME_MARKER_ATTRIBUTE, CONTENT_RUNTIME_MARKER_VERSION);
  document.body.append(staleHost);

  initializeTopLevelContentEntry();

  const currentHost = document.getElementById(CONTENT_ROOT_ID);
  expect(currentHost).not.toBe(staleHost);
  expect(currentHost?.getAttribute(CONTENT_RUNTIME_MARKER_ATTRIBUTE)).toBe(
    CONTENT_RUNTIME_MARKER_VERSION
  );
  expect(createRootMock).toHaveBeenCalledOnce();
  expect(initializeTopLevelContentRuntimeMock).toHaveBeenCalledOnce();
});

it('resynchronizes page zoom after viewport emulation changes the content viewport', async () => {
  const { initializeTopLevelContentEntry } = await import('./bootstrap');
  initializeTopLevelContentEntry();
  await vi.waitFor(() => expect(sendRuntimeMessageMock).toHaveBeenCalledTimes(1));
  const callsBeforeResize = sendRuntimeMessageMock.mock.calls.length;

  window.dispatchEvent(new Event('resize'));

  await vi.waitFor(() =>
    expect(sendRuntimeMessageMock.mock.calls.length).toBeGreaterThan(callsBeforeResize)
  );
});

it('replaces an unmarked content host from an outdated runtime', async () => {
  const { initializeTopLevelContentEntry } = await import('./bootstrap');
  const oldHost = document.createElement('div');
  oldHost.id = CONTENT_ROOT_ID;
  document.body.append(oldHost);

  initializeTopLevelContentEntry();

  const nextHost = document.getElementById(CONTENT_ROOT_ID);
  expect(nextHost).not.toBe(oldHost);
  expect(nextHost?.getAttribute(CONTENT_RUNTIME_MARKER_ATTRIBUTE)).toBe(
    CONTENT_RUNTIME_MARKER_VERSION
  );
  expect(createRootMock).toHaveBeenCalledTimes(1);
  expect(initializeTopLevelContentRuntimeMock).toHaveBeenCalledTimes(1);
});

it('replaces a content host from a previous injected runtime build', async () => {
  const { initializeTopLevelContentEntry } = await import('./bootstrap');
  initializeTopLevelContentEntry();
  const oldHost = document.getElementById(CONTENT_ROOT_ID);
  oldHost?.setAttribute(CONTENT_RUNTIME_MARKER_ATTRIBUTE, 'dynamic-old-build');

  initializeTopLevelContentEntry();

  const nextHost = document.getElementById(CONTENT_ROOT_ID);
  expect(nextHost).not.toBe(oldHost);
  expect(nextHost?.getAttribute(CONTENT_RUNTIME_MARKER_ATTRIBUTE)).toBe(
    CONTENT_RUNTIME_MARKER_VERSION
  );
  expect(runtimeCleanupMock).toHaveBeenCalledTimes(1);
  expect(activationBridgeCleanupMock).toHaveBeenCalledTimes(1);
  mediaQuery.dispatchChange(true);
  expect(oldHost?.getAttribute('data-theme')).toBe('light');
  expect(nextHost?.getAttribute('data-theme')).toBe('dark');
  expect(rootUnmountMock).toHaveBeenCalledTimes(1);
  expect(createRootMock).toHaveBeenCalledTimes(2);
  expect(initializeTopLevelContentRuntimeMock).toHaveBeenCalledTimes(2);
});

it('continues reinjection when the previous runtime cleanup throws', async () => {
  const { initializeTopLevelContentEntry } = await import('./bootstrap');
  initializeTopLevelContentEntry();
  const oldHost = document.getElementById(CONTENT_ROOT_ID);
  oldHost?.setAttribute(CONTENT_RUNTIME_MARKER_ATTRIBUTE, 'dynamic-old-build');
  runtimeCleanupMock.mockImplementationOnce(() => {
    throw new Error('old cleanup failed');
  });

  expect(() => initializeTopLevelContentEntry()).not.toThrow();

  const nextHost = document.getElementById(CONTENT_ROOT_ID);
  expect(nextHost).not.toBe(oldHost);
  expect(runtimeCleanupMock).toHaveBeenCalledTimes(1);
  expect(rootUnmountMock).toHaveBeenCalledTimes(1);
  expect(createRootMock).toHaveBeenCalledTimes(2);
  expect(initializeTopLevelContentRuntimeMock).toHaveBeenCalledTimes(2);
});

it('defers initialization until document body exists', async () => {
  const { initializeTopLevelContentEntry } = await import('./bootstrap');
  const originalBody = document.body;
  document.documentElement.removeChild(originalBody);

  try {
    initializeTopLevelContentEntry();

    expect(createRootMock).not.toHaveBeenCalled();
    expect(initializeTopLevelContentRuntimeMock).not.toHaveBeenCalled();

    const nextBody = document.createElement('body');
    document.documentElement.appendChild(nextBody);
    await new Promise((resolve) => window.setTimeout(resolve, 0));

    expect(document.getElementById(CONTENT_ROOT_ID)).toBeTruthy();
    expect(createRootMock).toHaveBeenCalledTimes(1);
    expect(initializeTopLevelContentRuntimeMock).toHaveBeenCalledTimes(1);
  } finally {
    if (!document.body) {
      document.documentElement.appendChild(originalBody);
    }
  }
});

it('starts without waiting for fonts and retries failed installation on same-version reinjection', async () => {
  let reject!: (reason: Error) => void;
  installContentInterfaceFontsMock.mockImplementationOnce((root: ShadowRoot) => {
    expect(root.host.isConnected).toBe(true);
    return new Promise<void>((_resolve, onReject) => {
      reject = onReject;
    });
  });
  const { initializeTopLevelContentEntry } = await import('./bootstrap');
  initializeTopLevelContentEntry();
  const root = document.getElementById(CONTENT_ROOT_ID)?.shadowRoot;
  expect(installContentInterfaceFontsMock).toHaveBeenCalledWith(root);
  expect(createRootMock).toHaveBeenCalledOnce();
  expect(initializeTopLevelContentRuntimeMock).toHaveBeenCalledOnce();
  reject(new Error('font unavailable'));
  await Promise.resolve();
  initializeTopLevelContentEntry();
  expect(installContentInterfaceFontsMock).toHaveBeenCalledTimes(2);
  expect(installContentInterfaceFontsMock).toHaveBeenLastCalledWith(root);
  expect(createRootMock).toHaveBeenCalledOnce();
});

it('keeps the live content host interactive inside a page modal and restores it after close', async () => {
  const { initializeTopLevelContentEntry } = await import('./bootstrap');
  const { resolveContentShadowRoot } = await import('../../platform/dom-host');
  initializeTopLevelContentEntry();
  const host = document.getElementById(CONTENT_ROOT_ID)!;
  const shadow = host.shadowRoot;
  const dialog = document.createElement('dialog');
  dialog.tabIndex = -1;
  const matches = dialog.matches.bind(dialog);
  vi.spyOn(dialog, 'matches').mockImplementation((selector) =>
    selector === ':modal' ? dialog.open : matches(selector)
  );
  document.body.append(dialog);
  dialog.setAttribute('open', '');
  dialog.focus();

  await vi.waitFor(() => expect(host.parentElement).toBe(dialog));
  expect(resolveContentShadowRoot()).toBe(shadow);
  dialog.removeAttribute('open');
  await vi.waitFor(() => expect(host.parentElement).toBe(document.body));
  expect(resolveContentShadowRoot()).toBe(shadow);
});

it('restores the registered host when its containing modal is removed', async () => {
  const { initializeTopLevelContentEntry } = await import('./bootstrap');
  const { resolveContentShadowRoot } = await import('../../platform/dom-host');
  const dialog = document.createElement('dialog');
  dialog.setAttribute('open', '');
  vi.spyOn(dialog, 'matches').mockReturnValue(true);
  document.body.append(dialog);
  initializeTopLevelContentEntry();
  const host = document.getElementById(CONTENT_ROOT_ID)!;
  const shadow = host.shadowRoot;
  expect(host.parentElement).toBe(dialog);
  dialog.remove();
  await vi.waitFor(() => expect(host.parentElement).toBe(document.body));
  expect(resolveContentShadowRoot()).toBe(shadow);
});

it('does not authorize an external host move through modal placement', async () => {
  const { initializeTopLevelContentEntry } = await import('./bootstrap');
  const { resolveContentShadowRoot } = await import('../../platform/dom-host');
  initializeTopLevelContentEntry();
  const host = document.getElementById(CONTENT_ROOT_ID)!;
  const parent = document.createElement('div');
  document.body.append(parent);
  parent.append(host);
  expect(resolveContentShadowRoot()).toBeNull();
});
