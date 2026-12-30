import { reserveNativeIngestionErasureExclusion } from '../../capture/native-app/lifecycle-gate';
import {
  renderRequestSchema,
  type RenderOffer,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { isControllerIdentity } from '../../../contracts/native-app/parser-status';
import type { NativeRenderChannel } from './render-session';
import type { NativeRenderAction } from '../../../contracts/native-app/render';
import type { NativeIngestionOutboundMessage } from '../../capture/native-app/ingestion-types';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createNativeAppRuntimeService } from './service';
import handshake from './fixtures/native-handshake-v1.json';
import {
  createNativeHello,
  createNativeLease,
  createNativeTestPort,
  installChromeRuntimeInfo,
  waitForNativePost,
} from './service.test-support';
import { createNativeStorage } from './service-storage.test-support';
import { installPersistenceLockManagerForTests } from '../../../composition/persistence/infrastructure/mutation-barrier';
import { buildBrowserStorageErasurePlan } from '../../../composition/persistence/privacy-erasure/inventory';
import { createBrowserStorageParticipant } from '../../../composition/persistence/privacy-erasure/browser-storage-participant';
import { nativeSettingsFixture } from '../../../contracts/native-app/settings.test-support';

const mocks = vi.hoisted(() => ({
  interruptNativeRender: vi.fn(),
  revokeNativeRender: vi.fn(async () => undefined),
  runNativeRender: vi.fn(
    async (_action: NativeRenderAction, _channel: NativeRenderChannel | null) => ({
      success: true,
    })
  ),
  resume: vi.fn(async () => []),
  ingest: vi.fn<(...args: unknown[]) => Promise<NativeIngestionOutboundMessage[]>>(async () => []),
}));
vi.mock('./render-job', () => ({
  interruptNativeRender: mocks.interruptNativeRender,
  revokeNativeRender: mocks.revokeNativeRender,
  runNativeRender: mocks.runNativeRender,
}));
vi.mock('../../capture/native-app/persistence/staging', async (original) => ({
  ...(await original<typeof import('../../capture/native-app/persistence/staging')>()),
  cleanupStaleNativeTransferSessions: vi.fn(async () => []),
}));
vi.mock('../../capture/native-app/controller', () => ({
  createNativeAppIngestionController: () => ({
    resumePendingTransfers: mocks.resume,
    resumePendingHistoryTransfers: vi.fn(async () => []),
    handleScreenshotStart: mocks.ingest,
  }),
}));

const services: ReturnType<typeof createNativeAppRuntimeService>[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  installChromeRuntimeInfo();
});
afterEach(() => {
  services.forEach((service) => service.disconnectForPermissionRevocation());
  services.length = 0;
  vi.useRealTimers();
});

function setup(storage = createNativeStorage({}, false)) {
  const port = createNativeTestPort();
  const connectNative = vi.fn(() => port);
  const service = createNativeAppRuntimeService({ connectNative, storage });
  services.push(service);
  service.connect();
  return { port, service, storage, connectNative };
}
async function hello(ctx: ReturnType<typeof setup>, message = createNativeHello()) {
  ctx.port.emitMessage(message);
  // Drain the storage adapter and service continuations without scheduling a timer.
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
}
async function selected(
  ctx: ReturnType<typeof setup>,
  message = createNativeHello(),
  controllerLeaseId = 'lease-1'
) {
  await hello(ctx, message);
  const request = await waitForNativePost(ctx.port, 'extension.controller.acquire');
  if (!isControllerIdentity(request)) throw new Error('Missing connection identity');
  const { browserFamily, connectionId, extensionId, profileKey } = request;
  const controller = { browserFamily, connectionId, extensionId, profileKey };
  ctx.port.emitMessage(createNativeLease({ controller, controllerLeaseId }));
  return controller;
}

it('requires explicit trust before registration or media authority', async () => {
  const ctx = setup();
  await hello(ctx);
  expect((await ctx.service.getStatus()).connectionState).toBe('trust-required');
  expect(ctx.port.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.controller.acquire' })
  );
  ctx.port.emitMessage(createNativeLease());
  expect((await ctx.service.getStatus()).controllerLease).toBeNull();
  expect(mocks.resume).not.toHaveBeenCalled();
  await ctx.service.trustClient('a'.repeat(64));
  await waitForNativePost(ctx.port, 'extension.controller.acquire');
  expect(ctx.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({
      'sniptale.nativeApp.trustedClient': expect.objectContaining({ clientId: 'a'.repeat(64) }),
    }),
    expect.anything()
  );
});

it('restores installation trust after runtime restart without another confirmation', async () => {
  const first = setup();
  await hello(first);
  await first.service.trustClient('a'.repeat(64));
  first.service.disconnectForPermissionRevocation();
  const restarted = setup(first.storage);
  await hello(restarted, createNativeHello({ appInstanceId: 'new-runtime-instance' }));
  await waitForNativePost(restarted.port, 'extension.controller.acquire');
  expect((await restarted.service.getStatus()).connectionState).toBe('connected');
});

it('requires new consent for a changed installation and rejects a stale consent action', async () => {
  const ctx = setup(createNativeStorage());
  await hello(
    ctx,
    createNativeHello({ appIdentity: { clientId: 'b'.repeat(64), trustVersion: 1 } })
  );
  await expect(ctx.service.trustClient('a'.repeat(64))).rejects.toThrow('identity changed');
  expect((await ctx.service.getStatus()).connectionState).toBe('trust-required');
  expect(ctx.storage.local.set).not.toHaveBeenCalled();
});

it('forgets the installation pin and requires confirmation after reconnect', async () => {
  const ctx = setup(createNativeStorage());
  await hello(ctx);
  await ctx.service.forgetClient();
  const restarted = setup(ctx.storage);
  await hello(restarted);
  expect((await restarted.service.getStatus()).connectionState).toBe('trust-required');
});

it('fails closed after a trust read failure', async () => {
  const storage = createNativeStorage();
  storage.local.get.mockRejectedValue(new Error('storage unavailable'));
  const ctx = setup(storage);
  await hello(ctx);
  expect((await ctx.service.getStatus()).connectionState).toBe('error');
  expect(ctx.port.disconnect).toHaveBeenCalledOnce();
});

it('preserves the consent state and permits retry after a trust write failure', async () => {
  const ctx = setup();
  await hello(ctx);
  ctx.storage.local.set.mockRejectedValueOnce(new Error('write refused'));
  await expect(ctx.service.trustClient('a'.repeat(64))).rejects.toThrow('write refused');
  expect((await ctx.service.getStatus()).controllerLease).toBeNull();
  await ctx.service.trustClient('a'.repeat(64));
  await waitForNativePost(ctx.port, 'extension.controller.acquire');
});

it('accepts Desktop settings only on the selected lease and never pushes extension settings', async () => {
  const ctx = setup(createNativeStorage());
  await selected(ctx);
  const warnings = [
    {
      code: 'deferred-evaluation',
      field: 'video.effectiveQuality',
      message: 'recording quality evaluation is deferred until source geometry is known',
    },
  ];
  const snapshot = {
    type: 'app.settings.accepted',
    protocolVersion: 2,
    controllerLeaseId: 'lease-1',
    revision: 'desktop-revision',
    schemaVersion: 1,
    acceptedAtEpochMs: Date.now(),
    effectiveSettings: {
      screenshots: nativeSettingsFixture.screenshots,
      video: nativeSettingsFixture.video,
      warnings,
    },
    warnings,
  };
  ctx.port.emitMessage(snapshot);
  expect(await ctx.service.getStatus()).toMatchObject({
    connectionState: 'connected',
    settingsRevision: 'desktop-revision',
    warnings,
    effectiveSettings: { warnings },
  });
  expect(ctx.port.disconnect).not.toHaveBeenCalled();
  ctx.port.emitMessage({ ...snapshot, controllerLeaseId: 'stale', revision: 'stale-revision' });
  expect((await ctx.service.getStatus()).settingsRevision).toBe('desktop-revision');
  expect(ctx.port.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.settings.sync' })
  );
  ctx.port.emitMessage({ ...snapshot, schemaVersion: 2 });
  expect(await ctx.service.getStatus()).toMatchObject({
    connectionState: 'error',
    controllerLease: null,
    settingsRevision: null,
  });
});

it('revokes ingestion authority when Desktop selects another browser', async () => {
  const ctx = setup(createNativeStorage());
  await selected(ctx);
  const lease = (await ctx.service.getStatus()).controllerLease;
  if (!lease) throw new Error('Missing selected lease');
  ctx.port.emitMessage({ ...lease, status: 'rejected', selectionStatus: 'available' });
  expect((await ctx.service.getStatus()).connectionState).toBe('controlled-by-other-profile');
  expect(mocks.resume).toHaveBeenCalledTimes(1);
});

it('rejects v1 and malformed installation identity without registering a target', async () => {
  for (const patch of [
    { protocolVersion: 1 },
    { settingsAuthority: 'extension' },
    { appIdentity: { clientId: '../untrusted', trustVersion: 1 } },
  ]) {
    const ctx = setup(createNativeStorage());
    ctx.port.emitMessage({ ...createNativeHello(), ...patch });
    expect((await ctx.service.getStatus()).connectionState).toBe(
      'protocolVersion' in patch ? 'incompatible-protocol' : 'error'
    );
    expect(ctx.port.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'extension.controller.acquire' })
    );
  }
});

function screenshot() {
  return {
    type: 'app.screenshot.start',
    protocolVersion: 2,
    controllerLeaseId: 'lease-1',
    captureId: 'capture-1',
    mode: 'screen',
    filename: 'capture.png',
    mimeType: 'image/png',
    totalBytes: 1,
    width: 1,
    height: 1,
    chunkCount: 1,
    sha256: 'a'.repeat(64),
    openEditor: false,
    capturedAtEpochMs: Date.now(),
  };
}

it('does not post a delayed transfer response to a new connection', async () => {
  const ctx = setup(createNativeStorage());
  await selected(ctx);
  let finish!: (responses: NativeIngestionOutboundMessage[]) => void;
  mocks.ingest.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  ctx.port.emitMessage(screenshot());
  expect(mocks.ingest).toHaveBeenCalledOnce();
  const nextPort = createNativeTestPort();
  ctx.connectNative.mockReturnValue(nextPort);
  await ctx.service.reconnect();
  await selected({ ...ctx, port: nextPort });
  finish([
    {
      type: 'extension.screenshot.ack',
      protocolVersion: 2,
      controllerLeaseId: 'lease-1',
      captureId: 'capture-1',
      assetId: 'capture-1',
      receipt: { durable: true, sha256: 'a'.repeat(64), totalBytes: 1 },
    },
  ]);
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  expect(nextPort.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.screenshot.ack' })
  );
});

it('refuses ingestion after the selected lease expires', async () => {
  const ctx = setup(createNativeStorage());
  await selected(ctx);
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 60_001);
  ctx.port.emitMessage(screenshot());
  expect(mocks.ingest).not.toHaveBeenCalled();
});

it('ignores a delayed trust read from a disconnected port', async () => {
  const storage = createNativeStorage();
  const values = await storage.local.get();
  let finish!: (values: Record<string, unknown>) => void;
  storage.local.get.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const ctx = setup(storage);
  await hello(ctx);
  const nextPort = createNativeTestPort();
  ctx.connectNative.mockReturnValue(nextPort);
  await ctx.service.reconnect();
  await hello({ ...ctx, port: nextPort });
  await waitForNativePost(nextPort, 'extension.controller.acquire');
  finish(values);
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  expect(ctx.port.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.controller.acquire' })
  );
});

it('reconnects after an unexpected Desktop exit with automatic intent', async () => {
  const ctx = setup(createNativeStorage());
  await selected(ctx);
  vi.useFakeTimers();
  const nextPort = createNativeTestPort();
  ctx.connectNative.mockReturnValue(nextPort);
  ctx.port.emitDisconnect();
  expect((await ctx.service.getStatus()).connectionState).toBe('reconnecting');
  await vi.advanceTimersByTimeAsync(1000);
  expect(ctx.connectNative).toHaveBeenCalledTimes(2);
  expect(nextPort.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.hello', connectionIntent: 'automatic' })
  );
});

it('stops automatic reconnect after the bounded attempt budget', async () => {
  const ctx = setup(createNativeStorage());
  vi.useFakeTimers();
  let current = ctx.port;
  ctx.connectNative.mockImplementation(() => {
    current = createNativeTestPort();
    return current;
  });
  current.emitDisconnect();
  for (const delay of [1000, 2000, 5000, 10_000, 30_000]) {
    await vi.advanceTimersByTimeAsync(delay);
    current.emitDisconnect();
  }
  expect(ctx.connectNative).toHaveBeenCalledTimes(6);
  expect(await ctx.service.getStatus()).toEqual(
    expect.objectContaining({
      connectionState: 'error',
      error: expect.objectContaining({ message: 'Native app reconnect attempts exhausted' }),
    })
  );
  await vi.advanceTimersByTimeAsync(120_000);
  expect(ctx.connectNative).toHaveBeenCalledTimes(6);
});

it.each(Object.entries(handshake.failures))(
  'restores handshake refusal across workers and retries explicitly: %s',
  async (code, failure) => {
    vi.useFakeTimers();
    const ctx = setup();
    ctx.port.emitMessage(failure);
    expect(await ctx.service.getStatus()).toMatchObject({
      connectionState: code,
      controllerLease: null,
      appIdentity: null,
    });
    expect(ctx.port.disconnect).toHaveBeenCalledOnce();
    ctx.port.emitDisconnect();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(ctx.connectNative).toHaveBeenCalledOnce();
    expect(ctx.port.postMessage).toHaveBeenCalledOnce();
    expect(ctx.storage.local.get).not.toHaveBeenCalled();
    const port = createNativeTestPort();
    const restarted = createNativeAppRuntimeService({
      storage: ctx.storage,
      connectNative: () => port,
    });
    services.push(restarted);
    expect((await restarted.getStatus()).connectionState).toBe(code);
    expect(await restarted.canAutoConnect()).toBe(false);
    await restarted.reconnect();
    expect(await restarted.canAutoConnect()).toBe(true);
    expect(port.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'extension.hello', connectionIntent: 'user-requested' })
    );
    port.emitMessage(createNativeHello());
    expect((await restarted.getStatus()).connectionState).toBe('trust-required');
  }
);

it('sends only hello while waiting for the first compatible response', async () => {
  vi.useFakeTimers();
  const ctx = setup();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(ctx.port.postMessage).toHaveBeenCalledOnce();
});

it('allows only a narrow handshake refusal before hello and ignores work from a pending peer', async () => {
  const ctx = setup();
  const failure = handshake.failures['incompatible-protocol'];
  for (const other of [
    { ...failure, operation: 'transfer' },
    { ...failure, phase: 'transfer-channel' },
    { ...failure, controllerLeaseId: 'stale' },
    { ...failure, operationId: 'unexpected' },
    { ...failure, payload: 'unexpected' },
    { ...failure, error: { ...failure.error, extra: true } },
    { ...failure, error: { ...failure.error, recoverable: true } },
    { ...failure, error: { ...failure.error, code: 'storage-failed' } },
    screenshot(),
    createNativeLease(),
  ]) {
    ctx.port.emitMessage(other);
    expect((await ctx.service.getStatus()).connectionState).toBe('connecting');
  }
  await hello(ctx);
  ctx.port.emitMessage(failure);
  expect((await ctx.service.getStatus()).connectionState).toBe('trust-required');
  expect(ctx.storage.session.set).not.toHaveBeenCalled();
  expect(mocks.ingest).not.toHaveBeenCalled();
  expect(ctx.port.postMessage).toHaveBeenCalledOnce();
});

it('serializes refusal and manual retry even with a delayed session write', async () => {
  // The usual port fixture runs operations immediately. Model the exclusive Web Lock here.
  let queue = Promise.resolve();
  installPersistenceLockManagerForTests({
    request: (_name, options, operation) => {
      expect(options.mode).toBe('exclusive');
      const next = queue.then(() => operation());
      queue = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
  });
  const ctx = setup();
  const write = ctx.storage.session.set.getMockImplementation()!;
  let release!: () => void;
  const started = new Promise<void>((ready) => {
    ctx.storage.session.set.mockImplementationOnce(async (items) => {
      ready();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await write(items);
    });
  });
  ctx.port.emitMessage(handshake.failures['app-upgrade-required']);
  await started;
  expect(await ctx.service.canAutoConnect()).toBe(false);
  ctx.service.connect();
  expect(ctx.connectNative).toHaveBeenCalledOnce();
  const retry = ctx.service.reconnect();
  release();
  await retry;
  expect(await ctx.storage.session.get()).toEqual({});
  expect(await ctx.service.canAutoConnect()).toBe(true);
  expect(ctx.connectNative).toHaveBeenCalledTimes(2);
});

it('does not turn a cancelled or failed retry into an automatic connection pause', async () => {
  const ctx = setup();
  const retry = ctx.service.reconnect();
  ctx.service.connect();
  ctx.service.disconnectForPermissionRevocation();
  await retry;
  expect(ctx.connectNative).toHaveBeenCalledOnce();
  expect(await ctx.service.canAutoConnect()).toBe(true);
  ctx.storage.session.remove.mockRejectedValueOnce(Error('unavailable'));
  await expect(ctx.service.reconnect()).rejects.toThrow('unavailable');
  ctx.storage.session.get.mockRejectedValueOnce(Error('unavailable'));
  expect((await ctx.service.getStatus()).connectionState).toBe('not-connected');
  expect(await ctx.service.canAutoConnect()).toBe(true);
  ctx.service.connect();
  expect(ctx.connectNative).toHaveBeenCalledTimes(2);
});

it('ignores stale refusals on a replacement port', async () => {
  const ctx = setup();
  const port = createNativeTestPort();
  ctx.connectNative.mockReturnValue(port);
  await ctx.service.reconnect();
  ctx.port.emitMessage(handshake.failures['extension-upgrade-required']);
  ctx.port.emitDisconnect();
  await hello({ ...ctx, port });
  expect((await ctx.service.getStatus()).connectionState).toBe('trust-required');
  expect(await ctx.service.canAutoConnect()).toBe(true);
});

it('does not pause on a forged version number or a late refusal after registration', async () => {
  const malformed = setup();
  malformed.port.emitMessage({ type: 'app.hello', protocolVersion: 999 });
  expect((await malformed.service.getStatus()).connectionState).toBe('error');
  expect(await malformed.service.canAutoConnect()).toBe(true);
  const ctx = setup(createNativeStorage());
  await selected(ctx);
  ctx.port.emitMessage(handshake.failures['incompatible-protocol']);
  expect((await ctx.service.getStatus()).connectionState).toBe('connected');
  expect(await ctx.service.canAutoConnect()).toBe(true);
});

it('does not reopen automatically after a refusal if session storage fails', async () => {
  const ctx = setup();
  ctx.storage.session.set.mockRejectedValueOnce(Error('unavailable'));
  ctx.port.emitMessage(handshake.failures['incompatible-settings']);
  expect(await ctx.service.canAutoConnect()).toBe(false);
  expect((await ctx.service.getStatus()).connectionState).toBe('incompatible-settings');
  await ctx.service.reconnect();
  expect(await ctx.service.canAutoConnect()).toBe(true);
});

it('preserves deliberate Quit across MV3 restart and resumes only after an explicit connection action', async () => {
  const ctx = setup(createNativeStorage());
  await selected(ctx);
  vi.useFakeTimers();
  ctx.port.emitMessage({ type: 'app.connection.closed', protocolVersion: 2, reason: 'user-quit' });
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  ctx.port.emitDisconnect();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(ctx.connectNative).toHaveBeenCalledTimes(1);
  const restarted = createNativeAppRuntimeService({
    storage: ctx.storage,
    connectNative: ctx.connectNative,
  });
  services.push(restarted);
  expect(await restarted.canAutoConnect()).toBe(false);
  await restarted.reconnect();
  expect(await restarted.canAutoConnect()).toBe(true);
  expect(ctx.port.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.hello', connectionIntent: 'user-requested' })
  );
});

it('processes a trusted Quit delivered before the installation pin read completes', async () => {
  const ctx = setup(createNativeStorage());
  ctx.port.emitMessage(createNativeHello());
  ctx.port.emitMessage({ type: 'app.connection.closed', protocolVersion: 2, reason: 'user-quit' });
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  expect(ctx.port.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.controller.acquire' })
  );
  expect(await ctx.service.canAutoConnect()).toBe(false);
});

it('bounds registration after trust while allowing an explicit destination decision', async () => {
  const ctx = setup(createNativeStorage());
  vi.useFakeTimers();
  await hello(ctx);
  await vi.advanceTimersByTimeAsync(15_000);
  expect((await ctx.service.getStatus()).connectionState).toBe('error');
  expect(ctx.port.disconnect).toHaveBeenCalledOnce();
});

it('recovers when a heartbeat races a disconnected native port', async () => {
  vi.useFakeTimers();
  const ctx = setup(createNativeStorage());
  await selected(ctx);
  ctx.port.postMessage.mockImplementation(() => {
    throw new Error('Disconnected native port');
  });
  await vi.advanceTimersByTimeAsync(15_000);
  expect((await ctx.service.getStatus()).connectionState).toBe('reconnecting');
});

it('preserves trusted Quit when the bridge closes before the pin read resolves', async () => {
  vi.useFakeTimers();
  const storage = createNativeStorage();
  const read = storage.local.get;
  const originalRead = read.getMockImplementation()!;
  let resolveRead!: (values: Record<string, unknown>) => void;
  read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveRead = resolve;
      })
  );
  const ctx = setup(storage);
  ctx.port.emitMessage(createNativeHello());
  ctx.port.emitMessage({ type: 'app.connection.closed', protocolVersion: 2, reason: 'user-quit' });
  ctx.port.emitDisconnect();
  await vi.advanceTimersByTimeAsync(2000);
  expect(ctx.connectNative).toHaveBeenCalledTimes(1);
  resolveRead(await originalRead('sniptale.nativeApp.trustedClient'));
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  expect(await ctx.service.canAutoConnect()).toBe(false);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(ctx.connectNative).toHaveBeenCalledTimes(1);
  expect(ctx.port.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.controller.acquire' })
  );
});

it('does not let a delayed Quit decision override a newer explicit reconnect', async () => {
  const storage = createNativeStorage();
  const originalRead = storage.local.get.getMockImplementation()!;
  let resolveRead!: (values: Record<string, unknown>) => void;
  storage.local.get.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveRead = resolve;
      })
  );
  const ctx = setup(storage);
  ctx.port.emitMessage(createNativeHello());
  ctx.port.emitMessage({ type: 'app.connection.closed', protocolVersion: 2, reason: 'user-quit' });
  ctx.port.emitDisconnect();
  await ctx.service.reconnect();
  resolveRead(await originalRead('sniptale.nativeApp.trustedClient'));
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  expect(await ctx.service.canAutoConnect()).toBe(true);
  expect(ctx.connectNative).toHaveBeenCalledTimes(2);
});

it('requires fresh consent after native trust is removed by privacy participants', async () => {
  const ctx = setup(createNativeStorage());
  await selected(ctx);
  ctx.service.quiesceForPrivacyErasure();
  const plan = buildBrowserStorageErasurePlan({
    includeAiProviderSecrets: false,
    preservePreferences: true,
  });
  for (const name of ['local', 'session'] as const) {
    const participant = createBrowserStorageParticipant({
      area: ctx.storage[name],
      id: `browser-storage:${name}`,
      keys: plan[name],
      prefixes: [],
      severity: 'required',
    });
    await participant.erase();
    expect((await participant.verifyEmpty()).status).toBe('verified-empty');
  }
  ctx.port.postMessage.mockClear();
  await ctx.service.reconnect();
  await hello(ctx);
  expect((await ctx.service.getStatus()).connectionState).toBe('trust-required');
  expect(ctx.port.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.controller.acquire' })
  );
});

it('does not accept an unknown installation Quit after physical closure', async () => {
  vi.useFakeTimers();
  const ctx = setup();
  ctx.port.emitMessage(createNativeHello());
  ctx.port.emitMessage({ type: 'app.connection.closed', protocolVersion: 2, reason: 'user-quit' });
  ctx.port.emitDisconnect();
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  expect(await ctx.service.canAutoConnect()).toBe(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(ctx.connectNative).toHaveBeenCalledTimes(2);
});

const offer: RenderOffer = {
  protocol: 'render-jobs-v1',
  engine: 'sniptale-1',
  recipeVersion: 1,
  maxBytes: 16 * 1024 * 1024,
  maxChunkBytes: 1024 * 1024,
  features: ['background'],
  resume: true,
  profiles: [
    {
      profileId: 'avc-mf',
      encoder: 'media-foundation',
      control: 'vbr',
      video: 'avc',
      audio: 'aac',
      container: 'mp4',
      maxWidth: 160,
      maxHeight: 90,
      maxFps: 30,
    },
  ],
};

function renderHello() {
  const message = createNativeHello();
  message.capabilities.renderJobs = offer;
  return message;
}

async function currentChannel(ctx: ReturnType<typeof setup>) {
  await ctx.service.render({ op: 'resume' });
  const channel = mocks.runNativeRender.mock.lastCall?.[1];
  if (!channel) throw new Error('Expected selected render channel');
  return channel;
}

it('does not launch Desktop or send capabilities without a trusted selected offer', async () => {
  const connectNative = vi.fn(() => createNativeTestPort());
  const dormant = createNativeAppRuntimeService({ connectNative });
  services.push(dormant);
  for (const op of ['check', 'resume'] as const) {
    await dormant.render({ op });
    expect(mocks.runNativeRender).toHaveBeenLastCalledWith({ op }, null);
  }
  expect(connectNative).not.toHaveBeenCalled();

  const untrusted = setup();
  await hello(untrusted, renderHello());
  const old = setup(createNativeStorage());
  await selected(old);
  const unsupported = setup(createNativeStorage());
  const linux = renderHello();
  linux.platform.kind = 'linux';
  linux.install.platform.kind = 'linux';
  await selected(unsupported, linux);
  const registering = setup(createNativeStorage());
  await hello(registering, renderHello());
  await waitForNativePost(registering.port, 'extension.controller.acquire');
  const other = setup(createNativeStorage());
  const controller = await selected(other, renderHello());
  other.port.emitMessage(
    createNativeLease({ controller: { ...controller, profileKey: 'profile:other' } })
  );
  for (const ctx of [untrusted, old, unsupported, registering, other]) {
    const result = await ctx.service.render({ op: 'check' });
    if (ctx === old) expect(result).toEqual({ success: false, error: 'unsupported' });
    expect(mocks.runNativeRender).toHaveBeenLastCalledWith({ op: 'check' }, null);
    expect(ctx.port.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'extension.render.request' })
    );
  }
});

it('binds recovery to the acquired owner across automatic connection and port changes', async () => {
  const first = setup(createNativeStorage());
  await selected(first, renderHello());
  const initial = await currentChannel(first);
  const pending = initial.request({ op: 'capabilities' });
  const original = renderRequestSchema.parse(first.port.postMessage.mock.lastCall?.[0]);
  first.port.emitDisconnect();
  expect(initial.signal.aborted).toBe(true);
  await expect(pending).rejects.toThrow('offline');
  expect(mocks.interruptNativeRender).toHaveBeenCalledOnce();
  expect(mocks.revokeNativeRender).not.toHaveBeenCalled();

  const restarted = setup(first.storage);
  const controller = await selected(restarted, renderHello());
  expect(restarted.port.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.hello', connectionIntent: 'automatic' })
  );
  const current = await currentChannel(restarted);
  expect(current.owner).toBe(initial.owner);
  expect(current.offer).toEqual(offer);
  const jobId = '12345678-1234-4234-8333-123456789abc';
  const status = current.request({ op: 'status', jobId });
  const request = renderRequestSchema.parse(restarted.port.postMessage.mock.lastCall?.[0]);
  expect(request.connectionId).toBe(controller.connectionId);
  expect(request.connectionId).not.toBe(original.connectionId);
  const reply = {
    type: 'app.render.reply',
    protocol: 'render-jobs-v1',
    protocolVersion: 2,
    connectionId: request.connectionId,
    requestId: request.requestId,
    reply: { op: 'error', code: 'denied', retryable: false },
  };
  first.port.emitMessage(reply);
  restarted.port.emitMessage({ ...reply, connectionId: original.connectionId });
  const accepted = {
    op: 'state',
    state: { phase: 'running', jobId, sequence: 3, progressPermille: 530 },
  };
  restarted.port.emitMessage({ ...reply, reply: accepted });
  await expect(status).resolves.toEqual(accepted);
  const another = setup(
    createNativeStorage({ 'sniptale.nativeApp.controllerProfileKey': 'profile:other' })
  );
  await selected(another, renderHello());
  expect((await currentChannel(another)).owner).not.toEqual(initial.owner);
});

it.each(['lease', 'hello', 'profile', 'quit', 'forget', 'native', 'origin'] as const)(
  'invalidates pending render replies immediately on %s and scopes withdrawal',
  async (event) => {
    const ctx = setup(createNativeStorage());
    const controller = await selected(ctx, renderHello());
    const channel = await currentChannel(ctx);
    const pending = channel.request({ op: 'capabilities' });
    const waiting = expect(pending).rejects.toThrow('offline');
    switch (event) {
      case 'lease':
        ctx.port.emitMessage(createNativeLease({ controller, controllerLeaseId: 'changed' }));
        break;
      case 'hello':
        ctx.port.emitMessage(createNativeHello());
        break;
      case 'profile':
        ctx.port.emitMessage(
          createNativeLease({ controller: { ...controller, profileKey: 'other' } })
        );
        break;
      case 'quit':
        ctx.port.emitMessage({
          type: 'app.connection.closed',
          protocolVersion: 2,
          reason: 'user-quit',
        });
        break;
      case 'forget':
        await ctx.service.forgetClient();
        break;
      case 'native':
        ctx.service.disconnectForPermissionRevocation();
        ctx.service.revokeRenderPermission();
        break;
      case 'origin':
        ctx.service.revokeRenderPermission();
        expect(ctx.port.disconnect).not.toHaveBeenCalled();
        break;
    }
    expect(channel.signal.aborted).toBe(true);
    expect(mocks.interruptNativeRender).toHaveBeenCalledOnce();
    expect(mocks.revokeNativeRender).toHaveBeenCalledTimes(
      ['quit', 'forget', 'native', 'origin'].includes(event) ? 1 : 0
    );
    await waiting;
  }
);

it('interrupts active render during erasure and refuses new leases until the reserve drains', async () => {
  const ctx = setup(createNativeStorage());
  const controller = await selected(ctx, renderHello());
  const channel = await currentChannel(ctx);
  const pending = channel.request({
    op: 'grant',
    jobId: '12345678-1234-4234-8333-123456789abc',
    direction: 'download',
    sha256: 'a'.repeat(64),
    offset: 0,
    length: 64,
  });
  const exclusion = reserveNativeIngestionErasureExclusion();
  try {
    expect(channel.signal.aborted).toBe(true);
    expect(mocks.interruptNativeRender).toHaveBeenCalledOnce();
    await expect(pending).rejects.toThrow('offline');
    ctx.port.emitMessage(createNativeLease({ controller, controllerLeaseId: 'during' }));
    await ctx.service.render({ op: 'check' });
    expect(mocks.runNativeRender).toHaveBeenLastCalledWith({ op: 'check' }, null);
  } finally {
    exclusion.release();
  }
  await ctx.service.render({ op: 'check' });
  expect(mocks.runNativeRender).toHaveBeenLastCalledWith({ op: 'check' }, null);
  ctx.port.emitMessage(createNativeLease({ controller, controllerLeaseId: 'after' }));
  expect((await currentChannel(ctx)).signal.aborted).toBe(false);
});

it('requires a new lease after repeated hello even if an old lease races profile loading', async () => {
  const ctx = setup(createNativeStorage());
  const controller = await selected(ctx, renderHello());
  const old = await currentChannel(ctx);
  const original = ctx.storage.local.get.getMockImplementation()!;
  const trusted = await original('sniptale.nativeApp.trustedClient');
  const profile = await original('sniptale.nativeApp.controllerProfileKey');
  let finish!: (data: Record<string, unknown>) => void;
  ctx.storage.local.get.mockResolvedValueOnce(trusted).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  await hello(ctx, renderHello());
  expect(old.signal.aborted).toBe(true);
  ctx.port.emitMessage(createNativeLease({ controller }));
  finish(profile);
  const next = await waitForNativePost(ctx.port, 'extension.controller.acquire', 2);
  if (!isControllerIdentity(next)) throw new Error('Missing replacement identity');
  expect(next.connectionId).not.toBe(controller.connectionId);
  ctx.port.emitMessage(createNativeLease({ controller }));
  expect((await ctx.service.getStatus()).controllerLease).toBeNull();
  expect(mocks.resume).toHaveBeenCalledOnce();
  await ctx.service.render({ op: 'check' });
  expect(mocks.runNativeRender).toHaveBeenLastCalledWith({ op: 'check' }, null);
  ctx.port.emitMessage(createNativeLease({ controller: next, controllerLeaseId: 'fresh' }));
  expect((await currentChannel(ctx)).owner).toBe(old.owner);
});

it('invalidates the active lease, heartbeat and late durable ACK on an incompatible repeat hello', async () => {
  vi.useFakeTimers();
  const ctx = setup(createNativeStorage());
  const { oldAck, rejectCase } = handshake.repeatHello;
  const controller = await selected(ctx, renderHello(), oldAck.controllerLeaseId);
  const channel = await currentChannel(ctx);
  const sample = handshake.helloCases.find((item) => item.id === rejectCase);
  expect(sample?.expect).toBe('app-upgrade-required');
  const lease = createNativeLease({ controller, controllerLeaseId: oldAck.controllerLeaseId });
  let finish!: (responses: NativeIngestionOutboundMessage[]) => void;
  mocks.ingest.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  ctx.port.emitMessage({ ...screenshot(), controllerLeaseId: oldAck.controllerLeaseId });
  expect(mocks.ingest).toHaveBeenCalledOnce();
  ctx.port.postMessage.mockClear();
  expect(channel.signal.aborted).toBe(false);
  const message = createNativeHello();
  ctx.port.emitMessage({ ...message, install: { ...message.install, appVersion: '0.0.9' } });
  ctx.port.emitMessage(lease);
  ctx.port.emitMessage(screenshot());
  finish([
    { ...oldAck, type: 'extension.screenshot.ack', receipt: { ...oldAck.receipt, durable: true } },
  ]);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(ctx.port.postMessage).not.toHaveBeenCalled();
  expect(ctx.port.disconnect).toHaveBeenCalledOnce();
  expect(channel.signal.aborted).toBe(true);
  expect(mocks.ingest).toHaveBeenCalledOnce();
  expect(await ctx.service.canAutoConnect()).toBe(false);
  expect(await ctx.service.getStatus()).toMatchObject({
    connectionState: sample?.expect,
    controllerLease: null,
    capabilities: null,
    appIdentity: null,
  });
});
