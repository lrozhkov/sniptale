// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest';
import { VideoMessageType } from '@sniptale/runtime-contracts/video/messages';
import { DEFAULT_VIDEO_SETTINGS } from '@sniptale/runtime-contracts/video/types/defaults';

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  prepare: vi.fn(),
  acquire: vi.fn(),
  stop: vi.fn(),
  disposeTheme: vi.fn(),
  theme: vi.fn((theme: string, root: HTMLElement) => {
    root.dataset['theme'] = theme;
  }),
  query: vi.fn(),
  openSettings: vi.fn(),
}));
vi.mock('../ui/theme', () => ({
  initializeAppTheme: (theme: string, root: HTMLElement) => {
    mocks.theme(theme, root);
    return mocks.disposeTheme;
  },
}));
vi.mock('../platform/navigation/extension-pages', () => ({
  openMediaPermissionSettingsPage: mocks.openSettings,
}));
vi.mock('../platform/runtime-messaging', () => ({
  createRuntimeMessagingTransport: () => ({ sendRuntimeMessage: mocks.send }),
}));
vi.mock('../platform/i18n', () => ({
  createTranslator: () => (key: string) => key,
  prepareTranslations: mocks.prepare,
}));

const bootstrap = {
  type: 'recording-media-permission',
  locale: 'en',
  theme: 'dark',
  request: {
    type: VideoMessageType.VIDEO_RECORDING_SURFACE_COMMAND,
    surfaceSessionId: 'surface',
    surfaceToken: 'private-token',
    capabilityEpoch: 1,
    documentGeneration: 1,
    recordingId: null,
    command: { kind: 'list-media-devices', deviceKind: 'audioinput', requestPermission: false },
  },
};
const snapshot = {
  autoFadeDelay: 0,
  surfaceSessionId: 'surface',
  documentGeneration: 1,
  lifecycle: 'ready',
  recordingId: null,
  entry: 'manual',
  toolbarRequested: true,
  capabilityEpoch: 1,
  cursorSpotlightEnabled: false,
  peerGeneration: 0,
  status: 'IDLE',
  duration: 0,
  microphoneEnabled: false,
  microphoneDeviceId: null,
  webcamEnabled: false,
  webcamDeviceId: null,
  webcamPresentation: DEFAULT_VIDEO_SETTINGS.webcamPresentation,
  errorCode: null,
};
let listeners: MockInstance<typeof window.addEventListener>;

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  document.body.replaceChildren();
  const main = document.createElement('main');
  main.hidden = true;
  const heading = document.createElement('h1');
  heading.id = 'heading';
  const status = document.createElement('p');
  status.dataset['ui'] = 'recording.media-permission.status';
  const cancel = document.createElement('button');
  cancel.dataset['ui'] = 'recording.media-permission.cancel';
  const settings = document.createElement('button');
  settings.hidden = true;
  settings.dataset['ui'] = 'recording.media-permission.settings';
  main.append(heading, status, cancel, settings);
  document.body.append(main);
  mocks.prepare.mockResolvedValue(undefined);
  mocks.send.mockResolvedValue({ success: true, snapshot });
  mocks.acquire.mockResolvedValue({ getTracks: () => [{ stop: mocks.stop }] });
  mocks.query.mockResolvedValue({ state: 'prompt' });
  mocks.openSettings.mockResolvedValue(undefined);
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: mocks.acquire },
    permissions: { query: mocks.query },
  });
  Reflect.set(document, 'permissionsPolicy', undefined);
  Reflect.set(document, 'featurePolicy', undefined);
  listeners = vi.spyOn(window, 'addEventListener');
  await import('./index');
});

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  for (const [type, listener, options] of listeners.mock.calls) {
    if (listener) window.removeEventListener(type, listener, options);
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'permissionsPolicy');
  Reflect.deleteProperty(document, 'featurePolicy');
});

function deliver(data: unknown = bootstrap, source: MessageEventSource | null = window) {
  const port = {
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
    onmessage: null as null | ((event: MessageEvent<unknown>) => void),
  };
  const event = new MessageEvent('message', { data, source });
  Object.defineProperty(event, 'ports', { value: [port] });
  window.dispatchEvent(event);
  return port;
}

it.each(['audioinput', 'videoinput'] as const)(
  'wires only the authorized %s source and retains it until cancellation',
  async (deviceKind) => {
    const port = deliver({
      ...bootstrap,
      request: { ...bootstrap.request, command: { ...bootstrap.request.command, deviceKind } },
    });
    await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith({ status: 'granted' }));
    expect(port.postMessage).toHaveBeenCalledWith({ status: 'ready' });
    expect(mocks.send).toHaveBeenCalledOnce();
    expect(mocks.acquire).toHaveBeenCalledExactlyOnceWith({
      audio: deviceKind === 'audioinput',
      video: deviceKind === 'videoinput',
    });
    expect(mocks.theme).toHaveBeenCalledExactlyOnceWith('dark', document.documentElement);
    expect(document.documentElement.dataset['theme']).toBe('dark');
    expect(document.querySelector('main')!.hidden).toBe(false);
    expect(document.querySelector('h1')!.textContent).toContain(
      deviceKind === 'audioinput' ? 'Microphone' : 'Camera'
    );
    expect(mocks.stop).not.toHaveBeenCalled();
    port.onmessage?.(new MessageEvent('message', { data: { type: 'other' } }));
    expect(mocks.stop).not.toHaveBeenCalled();
    deliver();
    expect(mocks.send).toHaveBeenCalledOnce();
    port.onmessage?.(new MessageEvent('message', { data: { type: 'cancel' } }));
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(port.postMessage).toHaveBeenLastCalledWith({ status: 'cancelled' });
    window.dispatchEvent(new Event('unload'));
    window.dispatchEvent(new Event('pagehide'));
    expect(mocks.disposeTheme).toHaveBeenCalledOnce();
    expect(port.close).toHaveBeenCalledOnce();
  }
);

it('ignores foreign, malformed, and portless bootstrap messages', () => {
  deliver(bootstrap, null);
  deliver({ ...bootstrap, theme: 'invalid' });
  window.dispatchEvent(new MessageEvent('message', { data: bootstrap, source: window }));
  expect(mocks.theme).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});

it.each(['main', '#heading', 'p', 'button'])(
  'fails closed without required UI node %s',
  (selector) => {
    document.querySelector(selector)!.remove();
    const port = deliver();
    expect(port.close).toHaveBeenCalledOnce();
    expect(mocks.send).not.toHaveBeenCalled();
  }
);

it('reports rejected authority without requesting a device and lets the user dismiss it', async () => {
  mocks.send.mockResolvedValue({ success: false });
  const port = deliver();
  await vi.waitFor(() =>
    expect(port.postMessage).toHaveBeenCalledWith({ status: 'failed', reason: 'unauthorized' })
  );
  expect(document.querySelector('[role="alert"]')!.textContent).toContain('PermissionUnauthorized');
  expect(mocks.acquire).not.toHaveBeenCalled();
  const button = document.querySelector('button')!;
  expect(button.getAttribute('aria-label')).toBe('common.actions.close');
  button.click();
  expect(port.postMessage).toHaveBeenLastCalledWith({ status: 'cancelled' });
});

it.each([
  {
    error: new DOMException('Denied', 'NotAllowedError'),
    reason: 'denied',
    copy: 'PermissionDenied',
  },
  { error: new Error('Device missing'), reason: 'unavailable', copy: 'PermissionFailed' },
])('presents acquisition failure $reason', async ({ error, reason, copy }) => {
  mocks.acquire.mockRejectedValue(error);
  const port = deliver();
  await vi.waitFor(() =>
    expect(port.postMessage).toHaveBeenCalledWith({ status: 'failed', reason })
  );
  expect(document.querySelector('[role="alert"]')!.textContent).toContain(copy);
});

it('honors a restrictive host feature policy', async () => {
  const allowsFeature = vi.fn(() => false);
  Reflect.set(document, 'featurePolicy', { allowsFeature });
  const port = deliver();
  await vi.waitFor(() =>
    expect(port.postMessage).toHaveBeenCalledWith({ status: 'failed', reason: 'policy' })
  );
  expect(allowsFeature).toHaveBeenCalledWith('microphone');
  expect(mocks.acquire).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')!.textContent).toContain('PermissionPolicy');
  expect(
    document.querySelector<HTMLButtonElement>('[data-ui="recording.media-permission.settings"]')!
      .hidden
  ).toBe(true);
});

it.each(['audioinput', 'videoinput'] as const)(
  'opens extension permission settings only after blocked %s recovery is clicked',
  async (deviceKind) => {
    mocks.acquire.mockRejectedValue(new DOMException('Blocked', 'NotAllowedError'));
    mocks.query.mockResolvedValue({ state: 'denied' });
    deliver({
      ...bootstrap,
      request: { ...bootstrap.request, command: { ...bootstrap.request.command, deviceKind } },
    });
    const settings = document.querySelector<HTMLButtonElement>(
      '[data-ui="recording.media-permission.settings"]'
    )!;
    await vi.waitFor(() => expect(settings.hidden).toBe(false));
    expect(mocks.query).toHaveBeenCalledWith({
      name: deviceKind === 'audioinput' ? 'microphone' : 'camera',
    });
    expect(mocks.openSettings).not.toHaveBeenCalled();
    settings.click();
    await vi.waitFor(() =>
      expect(mocks.openSettings).toHaveBeenCalledExactlyOnceWith(
        deviceKind === 'audioinput' ? 'microphone' : 'camera',
        'extension'
      )
    );
  }
);

it('keeps recovery retryable when Chrome settings cannot open', async () => {
  mocks.acquire.mockRejectedValue(new DOMException('Blocked', 'NotAllowedError'));
  mocks.query.mockResolvedValue({ state: 'denied' });
  mocks.openSettings.mockRejectedValueOnce(new Error('Unavailable'));
  deliver();
  const settings = document.querySelector<HTMLButtonElement>(
    '[data-ui="recording.media-permission.settings"]'
  )!;
  await vi.waitFor(() => expect(settings.hidden).toBe(false));
  settings.click();
  await vi.waitFor(() =>
    expect(document.querySelector('[role="alert"]')!.textContent).toContain(
      'PermissionSettingsFailed'
    )
  );
  expect(settings.disabled).toBe(false);
  settings.click();
  await vi.waitFor(() => expect(mocks.openSettings).toHaveBeenCalledTimes(2));
});

it.each(['prompt', 'query-failed'])('does not offer blocked recovery for %s', async (state) => {
  mocks.acquire.mockRejectedValue(new DOMException('Dismissed', 'NotAllowedError'));
  if (state === 'query-failed') mocks.query.mockRejectedValue(new Error('Unavailable'));
  const port = deliver();
  await vi.waitFor(() =>
    expect(port.postMessage).toHaveBeenCalledWith({ status: 'failed', reason: 'denied' })
  );
  expect(
    document.querySelector<HTMLButtonElement>('[data-ui="recording.media-permission.settings"]')!
      .hidden
  ).toBe(true);
  expect(mocks.openSettings).not.toHaveBeenCalled();
});

it('does not reveal stale recovery UI after disposal during a permission query', async () => {
  let resolve!: (value: { state: string }) => void;
  mocks.acquire.mockRejectedValue(new DOMException('Blocked', 'NotAllowedError'));
  mocks.query.mockReturnValue(
    new Promise((accept) => {
      resolve = accept;
    })
  );
  deliver();
  await vi.waitFor(() => expect(mocks.query).toHaveBeenCalled());
  window.dispatchEvent(new Event('pagehide'));
  resolve({ state: 'denied' });
  await Promise.resolve();
  expect(
    document.querySelector<HTMLButtonElement>('[data-ui="recording.media-permission.settings"]')!
      .hidden
  ).toBe(true);
});

it('tolerates an unavailable policy API while keeping native acquisition authoritative', async () => {
  Reflect.set(document, 'permissionsPolicy', { allowsFeature: 'unavailable' });
  const port = deliver();
  await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith({ status: 'granted' }));
  window.dispatchEvent(new Event('pagehide'));
  expect(mocks.stop).toHaveBeenCalledOnce();
  expect(port.close).toHaveBeenCalledOnce();
});

it('accepts cancellation while catalogs are pending without acquiring a device', async () => {
  let complete!: () => void;
  mocks.prepare.mockReturnValue(
    new Promise<void>((resolve) => {
      complete = resolve;
    })
  );
  const port = deliver();
  expect(mocks.prepare).toHaveBeenCalledWith('media-permission', 'en');
  expect(mocks.send).not.toHaveBeenCalled();
  expect(document.querySelector('main')!.hidden).toBe(true);
  port.onmessage?.(new MessageEvent('message', { data: { type: 'cancel' } }));
  expect(port.postMessage).toHaveBeenLastCalledWith({ status: 'cancelled' });
  complete();
  await Promise.resolve();
  expect(mocks.send).not.toHaveBeenCalled();
  expect(mocks.acquire).not.toHaveBeenCalled();
});

it('reports unavailable catalogs without starting permission acquisition', async () => {
  mocks.prepare.mockRejectedValue(new Error('Unavailable catalog'));
  const port = deliver();
  await Promise.resolve();
  expect(port.postMessage).toHaveBeenCalledWith({ status: 'failed', reason: 'unavailable' });
  expect(port.close).toHaveBeenCalledOnce();
  expect(mocks.acquire).not.toHaveBeenCalled();
});
