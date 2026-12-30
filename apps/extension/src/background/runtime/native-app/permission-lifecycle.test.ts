import { beforeEach, expect, it, vi } from 'vitest';
import type { NativeAppRuntimeService } from './service-types';

const mocks = vi.hoisted(() => ({
  addedListener: null as ((permissions: chrome.permissions.Permissions) => void) | null,
  contains: vi.fn(),
  revoke: vi.fn(async (_covers: (origin?: string) => boolean) => undefined),
  removedListener: null as ((permissions: chrome.permissions.Permissions) => void) | null,
}));

vi.mock('./render-server', () => ({ renderServer: { permissionRemoved: mocks.revoke } }));
vi.mock('@sniptale/platform/browser/permissions', () => ({
  browserPermissions: {
    contains: mocks.contains,
    subscribeToAdded: (listener: (permissions: chrome.permissions.Permissions) => void) => {
      mocks.addedListener = listener;
      return vi.fn();
    },
    subscribeToRemoved: (listener: (permissions: chrome.permissions.Permissions) => void) => {
      mocks.removedListener = listener;
      return vi.fn();
    },
  },
}));

import { initializeNativeAppPermissionLifecycle } from './permission-lifecycle';

function createService(): NativeAppRuntimeService {
  return {
    canAutoConnect: vi.fn(async () => true),
    connect: vi.fn(),
    disconnectForPermissionRevocation: vi.fn(),
    render: vi.fn(),
    revokeRenderPermission: vi.fn(),
    getStatus: vi.fn(),
    quiesceForPrivacyErasure: vi.fn(),
    reconnect: vi.fn(),
    trustClient: vi.fn(),
    forgetClient: vi.fn(),
  };
}

async function flushAsync(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
}

beforeEach(() => {
  mocks.addedListener = null;
  mocks.removedListener = null;
  mocks.contains.mockReset();
});

it('connects only after native access is granted and disconnects after removal', async () => {
  const service = createService();
  mocks.contains.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  initializeNativeAppPermissionLifecycle(service);
  await flushAsync();

  expect(service.connect).not.toHaveBeenCalled();
  expect(service.disconnectForPermissionRevocation).toHaveBeenCalledOnce();
  expect(service.revokeRenderPermission).not.toHaveBeenCalled();

  mocks.addedListener?.({ permissions: ['nativeMessaging'] });
  await flushAsync();
  expect(service.connect).toHaveBeenCalledOnce();

  mocks.removedListener?.({ permissions: ['nativeMessaging'] });
  await flushAsync();
  expect(service.disconnectForPermissionRevocation).toHaveBeenCalledTimes(2);
  expect(service.revokeRenderPermission).toHaveBeenCalledOnce();
});

it('ignores unrelated permission events', async () => {
  const service = createService();
  mocks.contains.mockResolvedValue(true);
  initializeNativeAppPermissionLifecycle(service);
  await flushAsync();

  mocks.removedListener?.({ permissions: ['downloads'] });
  await flushAsync();

  expect(mocks.contains).toHaveBeenCalledOnce();
  expect(service.disconnectForPermissionRevocation).not.toHaveBeenCalled();
});

it('preserves an intentional exit when the background runtime restarts', async () => {
  const service = createService();
  vi.mocked(service.canAutoConnect).mockResolvedValue(false);
  mocks.contains.mockResolvedValue(true);
  initializeNativeAppPermissionLifecycle(service);
  await flushAsync();
  expect(service.connect).not.toHaveBeenCalled();
});

it('does not disconnect an explicit connection after a delayed paused startup read', async () => {
  const service = createService();
  let finish!: (paused: boolean) => void;
  vi.mocked(service.canAutoConnect).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  mocks.contains.mockResolvedValue(true);
  initializeNativeAppPermissionLifecycle(service);
  await flushAsync();
  service.connect();
  finish(false);
  await flushAsync();
  expect(service.disconnectForPermissionRevocation).not.toHaveBeenCalled();
});

it('revocation blocks immediate regrant and same-owner restart', async () => {
  const service = createService();
  let grant!: (value: boolean) => void;
  mocks.contains.mockReturnValueOnce(
    new Promise<boolean>((resolve) => {
      grant = resolve;
    })
  );
  mocks.contains.mockResolvedValue(true);
  const stop = initializeNativeAppPermissionLifecycle(service);
  mocks.removedListener?.({ permissions: ['nativeMessaging'] });
  expect(service.disconnectForPermissionRevocation).toHaveBeenCalledOnce();
  expect(service.revokeRenderPermission).toHaveBeenCalledOnce();
  mocks.addedListener?.({ permissions: ['nativeMessaging'] });
  grant(true);
  await flushAsync();
  expect(service.connect).toHaveBeenCalledOnce();
  expect(service.disconnectForPermissionRevocation).toHaveBeenCalledBefore(
    vi.mocked(service.connect)
  );
  expect(service.render).not.toHaveBeenCalled();
  stop();
  mocks.removedListener?.({ permissions: ['nativeMessaging'] });
  expect(service.disconnectForPermissionRevocation).toHaveBeenCalledOnce();
});

it('withdraws render authority synchronously on narrow or covering origin removal', async () => {
  const service = createService();
  mocks.contains.mockResolvedValue(true);
  const stop = initializeNativeAppPermissionLifecycle(service);
  await flushAsync();
  for (const origin of [
    'https://127.0.0.1/*',
    'http://127.0.0.10/*',
    'http://127.0.0.1.example.org/*',
    'http://example.org/*',
  ])
    mocks.removedListener?.({ origins: [origin] });
  expect(service.revokeRenderPermission).not.toHaveBeenCalled();
  const affected = ['http://127.0.0.1/*', '*://127.0.0.1/*', 'http://*/*', '*://*/*', '<all_urls>'];
  for (const [index, origin] of affected.entries()) {
    mocks.removedListener?.({ origins: [origin] });
    expect(service.revokeRenderPermission).toHaveBeenCalledTimes(index + 1);
    mocks.addedListener?.({ origins: [origin] });
  }
  expect(service.disconnectForPermissionRevocation).not.toHaveBeenCalled();
  expect(service.connect).toHaveBeenCalledOnce();
  expect(service.render).not.toHaveBeenCalled();
  expect(mocks.contains).toHaveBeenCalledOnce();
  stop();
});

it('withdraws local server trust on loopback removal but keeps it on native-only changes', async () => {
  mocks.contains.mockResolvedValue(false);
  const close = initializeNativeAppPermissionLifecycle(createService());
  await flushAsync();
  mocks.revoke.mockClear();
  mocks.removedListener?.({ permissions: ['nativeMessaging'] });
  expect(mocks.revoke).not.toHaveBeenCalled();
  mocks.removedListener?.({ origins: ['http://127.0.0.1/*'] });
  expect(mocks.revoke).toHaveBeenCalledOnce();
  const local = mocks.revoke.mock.calls[0]![0];
  expect(local()).toBe(true);
  expect(local('https://127.0.0.1')).toBe(false);
  for (const [pattern, applies] of [
    ['https://render.example.org/*', true],
    ['https://*.example.org/*', true],
    ['*://render.example.org/*', true],
    ['https://*/*', true],
    ['<all_urls>', true],
    ['http://render.example.org/*', false],
    ['https://example.org/*', false],
    ['https://*.ample.org/*', false],
    ['https://other.example.org/*', false],
  ] as const) {
    mocks.removedListener?.({ origins: [pattern] });
    expect(mocks.revoke.mock.calls.at(-1)![0]('https://render.example.org:8443')).toBe(applies);
  }
  close();
});
