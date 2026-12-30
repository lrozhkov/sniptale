import { beforeEach, expect, it, vi } from 'vitest';

import { DEFAULT_VIDEO_SETTINGS } from '@sniptale/runtime-contracts/video/types/defaults';
import type { NativeAppRuntimeStatus } from '../../../contracts/native-app/runtime';
import type { NativeAppInboundMessage } from '../../../contracts/native-app';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { createBackgroundOwnedRoutePreauthorization } from '../../routing-contracts/owned-route-context';
import { getBackgroundOwnedRouteInventoryEntry } from '../routing/action-kernel/owned-route-inventory';
import { createNativeHello, createNativeLease } from './service.test-support';

const mocks = vi.hoisted(() => ({
  getManifest: vi.fn(),
  getStatus: vi.fn(),
  loadVideoSettings: vi.fn(),
  hasNativeMessagingPermission: vi.fn(),
  reconnect: vi.fn(),
  render: vi.fn(),
  forgetClient: vi.fn(),
  trustClient: vi.fn(),
}));

vi.mock('./permission-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./permission-lifecycle')>()),
  hasNativeMessagingPermission: mocks.hasNativeMessagingPermission,
}));

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: {
    getManifest: mocks.getManifest,
    getURL: (path: string) => `chrome-extension://extension-id/${path}`,
  },
}));

vi.mock('../../../composition/persistence/capture-settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../composition/persistence/capture-settings')>()),
  loadVideoSettings: mocks.loadVideoSettings,
}));

vi.mock('./service-singleton', () => ({
  getNativeAppRuntimeService: () => ({
    getStatus: mocks.getStatus,
    reconnect: mocks.reconnect,
    render: mocks.render,
    forgetClient: mocks.forgetClient,
    trustClient: mocks.trustClient,
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getManifest.mockReturnValue({
    name: 'Sniptale',
    version: '0.1.0',
    version_name: '0.1.0',
  });
  mocks.getStatus.mockResolvedValue(createStatus());
  mocks.hasNativeMessagingPermission.mockResolvedValue(true);
  mocks.loadVideoSettings.mockResolvedValue(DEFAULT_VIDEO_SETTINGS);
});

function createStatus(patch: Partial<NativeAppRuntimeStatus> = {}): NativeAppRuntimeStatus {
  return {
    appIdentity: null,
    appStatus: null,
    capabilities: null,
    connectionState: 'connected',
    controllerLease: null,
    effectiveSettings: null,
    error: null,
    hostName: 'com.sniptale.native_host',
    install: null,
    lastHeartbeatAt: null,
    lastOperationError: null,
    platform: null,
    settingsRevision: null,
    trayActions: null,
    warnings: [],
    ...patch,
  };
}

it('resolves the selected host without granting dev trust from display text', async () => {
  const { resolveNativeHostName } = await import('./host');

  expect(resolveNativeHostName('stable')).toBe('com.sniptale.native_host');
  expect(resolveNativeHostName('beta')).toBe('com.sniptale.beta.native_host');
  expect(resolveNativeHostName('dev')).toBe('com.sniptale.dev.native_host');

  mocks.getManifest.mockReturnValue({ name: 'Sniptale Beta', version: '0.1.0' });
  expect(resolveNativeHostName()).toBe('com.sniptale.native_host');

  mocks.getManifest.mockReturnValue({ name: 'Sniptale local', version_name: '0.1.0-dev' });
  expect(resolveNativeHostName()).toBe('com.sniptale.native_host');
});

it('maps native startup, disconnect, and command ids', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(36);
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const { applyNativeDisconnectError, applyNativeStartupError } = await import('./errors');
  const { createNativeCommandId, createNativeConnectionId } = await import('./ids');

  expect(applyNativeDisconnectError(createStatus(), undefined).error).toBeNull();
  expect(applyNativeDisconnectError(createStatus(), { message: 'lost' }).error).toEqual(
    expect.objectContaining({ message: 'lost', recoverable: true })
  );
  expect(applyNativeStartupError(createStatus(), 'boom').error).toEqual(
    expect.objectContaining({ message: 'Native app unavailable' })
  );
  expect(applyNativeStartupError(createStatus(), new Error('native failed')).error).toEqual(
    expect.objectContaining({ message: 'native failed' })
  );
  expect(applyNativeDisconnectError(createStatus(), {}).error).toEqual(
    expect.objectContaining({ recoverable: true })
  );
  expect(createNativeConnectionId()).toMatch(/^conn-10-/);
  expect(createNativeCommandId('ping')).toMatch(/^ping-10-/);
});

it('routes native connection queries and mutations through the runtime service', async () => {
  const sendResponse = vi.fn();
  const { routeNativeAppRuntimeMessage } = await import('./route');

  expect(
    routeNativeAppRuntimeMessage({ type: MessageType.NATIVE_APP_QUERY }, {}, sendResponse)
  ).toBe(true);
  await flushAsync();
  expect(sendResponse).toHaveBeenCalledWith(
    expect.objectContaining({
      status: expect.objectContaining({ connectionState: 'connected' }),
      success: true,
    })
  );
  expect(mocks.getStatus).toHaveBeenCalledTimes(1);

  expect(
    routeNativeAppRuntimeMessage(
      { operation: 'reconnect', type: MessageType.NATIVE_APP_MUTATION },
      {},
      sendResponse
    )
  ).toBe(true);
  await flushAsync();
  expect(mocks.reconnect).toHaveBeenCalledTimes(1);

  routeNativeAppRuntimeMessage(
    { operation: 'trust-client', clientId: 'a'.repeat(64), type: MessageType.NATIVE_APP_MUTATION },
    {},
    sendResponse
  );
  routeNativeAppRuntimeMessage(
    { operation: 'forget-client', type: MessageType.NATIVE_APP_MUTATION },
    {},
    sendResponse
  );
  await flushAsync();
  expect(mocks.trustClient).toHaveBeenCalledTimes(1);
  expect(mocks.forgetClient).toHaveBeenCalledTimes(1);
  expect(routeNativeAppRuntimeMessage({ type: 'other' }, {}, sendResponse)).toBe(false);
});

it('rejects native mutations while native app access is not granted', async () => {
  mocks.hasNativeMessagingPermission.mockResolvedValue(false);
  const sendResponse = vi.fn();
  const { routeNativeAppRuntimeMessage } = await import('./route');

  expect(
    routeNativeAppRuntimeMessage(
      { operation: 'reconnect', type: MessageType.NATIVE_APP_MUTATION },
      {},
      sendResponse
    )
  ).toBe(true);
  await flushAsync();

  expect(mocks.reconnect).not.toHaveBeenCalled();
  expect(sendResponse).toHaveBeenCalledWith({
    error: 'Native app access is required.',
    success: false,
  });
});

it('applies compatibility and native hello authority transitions', async () => {
  const { resolveNativeHandshakeFailure } = await import('./compatibility');
  const { applyNativeHelloStatus } = await import('./status-updates');
  const { applyNativeHelloAuthority } = await import('./service-hello');

  expect(resolveNativeHandshakeFailure(createNativeHello())).toBeNull();
  expect(
    resolveNativeHandshakeFailure(createNativeHello({ supportedProtocolVersions: [99] }))
  ).toBe('incompatible-protocol');
  expect(resolveNativeHandshakeFailure(createNativeHello({ minExtensionVersion: '99.0.0' }))).toBe(
    'extension-upgrade-required'
  );
  expect(applyNativeHelloStatus(createStatus(), createNativeHello()).shouldAcquireController).toBe(
    true
  );
  expect(
    applyNativeHelloAuthority({
      message: createNativeHello({ supportedProtocolVersions: [99] }),
      pendingReason: null,
      status: createStatus(),
    }).status
  ).toEqual(
    expect.objectContaining({ capabilities: null, connectionState: 'incompatible-protocol' })
  );
});

it('applies native runtime status transitions', async () => {
  const {
    applyNativeLeaseStatus,
    applyNativeOperationFailedStatus,
    clearNativeAuthorityStatus,
    clearNativeControllerStatus,
  } = await import('./status-updates');

  expect(applyNativeLeaseStatus(createStatus(), createNativeLease()).controllerLease).toEqual(
    expect.objectContaining({ controllerLeaseId: 'lease-1' })
  );
  expect(clearNativeAuthorityStatus(createStatus(), 'missing-host').connectionState).toBe(
    'missing-host'
  );
  expect(
    clearNativeAuthorityStatus(
      createStatus({ capabilities: createNativeHello().capabilities }),
      'missing-host'
    ).capabilities
  ).toBeNull();
  expect(
    clearNativeControllerStatus(createStatus({ controllerLease: createNativeLease() }))
  ).toEqual(expect.objectContaining({ controllerLease: null }));
  expect(
    clearNativeControllerStatus(createStatus({ capabilities: createNativeHello().capabilities }))
      .capabilities
  ).toBeNull();
  expect(applyNativeOperationFailedStatus(createStatus(), createPolicyDeniedMessage())).toEqual(
    expect.objectContaining({ connectionState: 'policy-denied' })
  );
});

async function flushAsync(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function createPolicyDeniedMessage(): Extract<
  NativeAppInboundMessage,
  { type: 'app.operation.failed' }
> {
  return {
    controllerLeaseId: 'lease-1',
    error: { code: 'policy-denied', recoverable: false },
    occurredAtEpochMs: 1,
    operation: 'screenshot',
    phase: 'capture',
    protocolVersion: 2,
    type: 'app.operation.failed',
  };
}

it('routes only the authorized Gallery request and never forwards raw Desktop responses', async () => {
  const { routeNativeAppRuntimeMessage } = await import('./route');
  const message = {
    type: MessageType.NATIVE_APP_RENDER,
    requestId: '12345678-1234-4234-8333-123456789abc',
    action: { op: 'resume' },
  };
  const entry = getBackgroundOwnedRouteInventoryEntry(message.type);
  if (!entry) throw new Error('Missing native route');
  const { routeContext } = createBackgroundOwnedRoutePreauthorization({
    message,
    entry,
    senderClassification: 'gallery-page',
    handle: { kind: 'background-owned-route-policy' },
  });
  const reply = vi.fn();
  expect(routeNativeAppRuntimeMessage(message, {}, reply)).toBe(false);
  expect(
    routeNativeAppRuntimeMessage(message, {}, reply, {
      ...routeContext,
      senderClassification: 'settings-page',
    })
  ).toBe(false);
  expect(
    routeNativeAppRuntimeMessage(
      { ...message, requestId: '12345678-1234-4234-8333-123456789abd' },
      {},
      reply,
      routeContext
    )
  ).toBe(false);
  expect(mocks.render).not.toHaveBeenCalled();
  mocks.render
    .mockResolvedValueOnce({ success: true })
    .mockResolvedValueOnce({ success: true, ticket: 'private' })
    .mockRejectedValueOnce(new Error('private transport exception'));
  for (const result of [
    { success: true },
    { success: false, error: 'failed' },
    { success: false, error: 'failed' },
  ]) {
    expect(routeNativeAppRuntimeMessage(message, {}, reply, routeContext)).toBe(true);
    await flushAsync();
    expect(reply).toHaveBeenLastCalledWith(result);
  }
  expect(mocks.render).toHaveBeenCalledWith(message.action);
  expect(mocks.reconnect).not.toHaveBeenCalled();
});

it('refuses server jobs with a missing Gallery document or mismatched route binding', async () => {
  const { routeNativeAppRuntimeMessage } = await import('./route');
  const message = {
    type: MessageType.RENDER_SERVER,
    requestId: crypto.randomUUID(),
    action: { op: 'render', action: { op: 'resume' } },
  };
  const entry = getBackgroundOwnedRouteInventoryEntry(message.type);
  if (!entry) throw new Error('Missing server route');
  const { routeContext } = createBackgroundOwnedRoutePreauthorization({
    message,
    entry,
    senderClassification: 'gallery-page',
    handle: { kind: 'background-owned-route-policy' },
  });
  const reply = vi.fn();
  expect(routeNativeAppRuntimeMessage(message, {}, reply, routeContext)).toBe(false);
  const sender = { documentId: 'approved' };
  expect(
    routeNativeAppRuntimeMessage(
      { ...message, requestId: crypto.randomUUID() },
      sender,
      reply,
      routeContext
    )
  ).toBe(false);
  expect(
    routeNativeAppRuntimeMessage(message, sender, reply, {
      ...routeContext,
      senderClassification: 'settings-page',
    })
  ).toBe(false);
  expect(reply).not.toHaveBeenCalled();
});
