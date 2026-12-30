import { beforeEach, expect, it, vi } from 'vitest';

import type { NativeAppRuntimeStatus } from '../../../contracts/native-app/runtime';
import { NATIVE_RECORDING_SETS_V1 } from '@sniptale/runtime-contracts/native-app/platform-types';
import {
  parseNativeAppInboundMessage,
  type NativeAppInboundMessage,
} from '../../../contracts/native-app';
import type { NativeAppIngestionController } from '../../capture/native-app/controller';
import type { NativeIngestionOutboundMessage } from '../../capture/native-app/ingestion-types';
import {
  createNativeHello,
  createNativeInstallState,
  createNativeLease,
} from './service.test-support';
import { dispatchNativeRuntimeMessage } from './service-message-dispatch';

const mocks = vi.hoisted(() => ({ openLegacySettingsPage: vi.fn() }));

vi.mock('../../../platform/navigation/extension-pages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/navigation/extension-pages')>()),
  openLegacySettingsPage: mocks.openLegacySettingsPage,
}));

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: {
    getManifest: () => ({ version: '0.1.0' }),
    getURL: (path: string) => `chrome-extension://extension-id/${path}`,
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.openLegacySettingsPage.mockResolvedValue(undefined);
  Object.assign(globalThis, { chrome: { runtime: { id: 'extension-id' } } });
});

it('dispatches hello and accepted leases through authority state transitions', async () => {
  const ctx = createContext({ pendingReason: 'user-requested-takeover' });

  dispatchNativeRuntimeMessage(ctx, createNativeHello());
  expect(ctx.setHandshakeAccepted).toHaveBeenCalledWith(true);
  expect(ctx.acquire).toHaveBeenCalledWith('user-requested-takeover');

  dispatchNativeRuntimeMessage(ctx, createNativeLease());
  await Promise.resolve();
  expect(ctx.acceptLeaseGeneration).toHaveBeenCalledOnce();
  expect(ctx.ingestion.resumePendingTransfers).toHaveBeenCalledWith('lease-1');
  expect(ctx.post).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.recording.ack' })
  );
});

it('dispatches settings, pong, open-settings, and early statuses', () => {
  const ctx = createContext();

  dispatchNativeRuntimeMessage(ctx, createSettingsAccepted('stale-revision'));
  expect(ctx.setStatus).toHaveBeenCalledWith(
    expect.objectContaining({ settingsRevision: 'stale-revision' })
  );

  dispatchNativeRuntimeMessage(ctx, createSettingsAccepted('settings-revision-1'));
  expect(ctx.setStatus).toHaveBeenCalledWith(
    expect.objectContaining({ settingsRevision: 'settings-revision-1' })
  );

  dispatchNativeRuntimeMessage(ctx, createPong());
  dispatchNativeRuntimeMessage(ctx, createOpenSettingsRequest());
  dispatchNativeRuntimeMessage(ctx, createRecordingProgress());

  expect(mocks.openLegacySettingsPage).toHaveBeenCalledWith('native-app');
});

it('rejects stale lease-owned control messages before side effects', () => {
  const ctx = createContext();

  dispatchNativeRuntimeMessage(ctx, {
    ...createSettingsAccepted('settings-1'),
    controllerLeaseId: 'stale',
  });
  dispatchNativeRuntimeMessage(ctx, { ...createOpenSettingsRequest(), controllerLeaseId: 'stale' });
  dispatchNativeRuntimeMessage(ctx, createTrayActionRequest('stale'));

  expect(ctx.warn).toHaveBeenCalledWith('Stale settings');
  expect(ctx.warn).toHaveBeenCalledWith('Stale open-settings');
  expect(ctx.warn).toHaveBeenCalledWith('Stale tray action');
  expect(mocks.openLegacySettingsPage).not.toHaveBeenCalled();
});

it('routes set messages to their own receiver only under the current lease', () => {
  const receiveRecordingSet = vi.fn();
  const ownsLease = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  const ctx = { ...createContext(), receiveRecordingSet, ownsLease };
  const message = {
    type: 'app.recording.set.withdraw',
    protocolVersion: 2,
    controllerLeaseId: 'active',
    deliveryId: '1'.repeat(32),
    revision: 1,
    manifestSha256: '2'.repeat(64),
    acceptId: null,
  } as const;
  dispatchNativeRuntimeMessage(ctx, message);
  expect(receiveRecordingSet).not.toHaveBeenCalled();
  dispatchNativeRuntimeMessage(ctx, message);
  expect(receiveRecordingSet).toHaveBeenCalledWith(message);
});

it('keeps set messages off the single recording path when no set receiver is available', async () => {
  const ctx = createContext();
  const host = createNativeHello();
  const lease = createNativeLease();
  ctx.setStatus({
    ...ctx.getStatus(),
    capabilities: { ...host.capabilities, recordingSets: NATIVE_RECORDING_SETS_V1 },
    controllerLease: lease,
  });
  ctx.setStatus.mockClear();

  const key = '1'.repeat(32);
  const identity = {
    protocolVersion: 2,
    controllerLeaseId: lease.controllerLeaseId,
    deliveryId: '2'.repeat(32),
    revision: 1,
    manifestSha256: '3'.repeat(64),
    acceptId: '4'.repeat(32),
  };
  const display = {
    key,
    role: 'window',
    width: 320,
    height: 240,
    fpsNum: 24,
    fpsDen: 1,
    fileDurationUs: 1_000_000,
    audio: 'none',
    totalBytes: 1,
    chunkCount: 1,
    sha256: 'a'.repeat(64),
    runs: [[0, 1_000_000, 0, 1_000_000]],
    audioRuns: [],
  };
  const manifestJson = JSON.stringify({
    version: 1,
    deliveryId: identity.deliveryId,
    revision: 1,
    primaryKey: key,
    durationUs: 1_000_000,
    chunkBytes: 524288,
    openEditor: true,
    members: [display, { ...display, key: '5'.repeat(32) }],
    cursor: null,
    events: null,
  });
  const part = {
    requestId: '6'.repeat(32),
    chunkIndex: 0,
    chunkByteOffset: 0,
    chunkRawBytes: 1,
    chunkSha256: display.sha256,
    base64: 'YQ==',
  };
  const message = {
    ...part,
    type: 'app.recording.events.chunk',
    protocolVersion: 2,
    controllerLeaseId: lease.controllerLeaseId,
    recordingId: 'recording-' + '7'.repeat(64),
    eventStreamId: '8'.repeat(32),
    sequence: 0,
    blockBytes: 1,
    blockSha256: display.sha256,
    chunkCount: 1,
  };
  for (const body of [
    { type: 'app.recording.set.offer', acceptId: null, manifestJson },
    { type: 'app.recording.set.offer', manifestJson },
    { type: 'app.recording.set.chunk', key, ...part },
    { type: 'app.recording.set.history', key, message },
    { type: 'app.recording.set.withdraw' },
  ]) {
    const parsed = parseNativeAppInboundMessage({ ...identity, ...body });
    if (!parsed.ok) throw new Error(parsed.error);
    dispatchNativeRuntimeMessage(ctx, parsed.value);
  }
  await Promise.resolve();
  for (const operation of Object.values(ctx.ingestion)) expect(operation).not.toHaveBeenCalled();
  expect(ctx.post).not.toHaveBeenCalled();
  expect(ctx.setStatus).not.toHaveBeenCalled();
  expect(ctx.acquire).not.toHaveBeenCalled();
  expect(mocks.openLegacySettingsPage).not.toHaveBeenCalled();
});

it('dispatches media messages through ingestion and posts async responses', async () => {
  const ctx = createContext();
  vi.mocked(ctx.ingestion.handleRecordingChunk).mockResolvedValueOnce([createRecordingAck()]);

  dispatchNativeRuntimeMessage(ctx, createRecordingChunk());
  await Promise.resolve();

  expect(ctx.ingestion.handleRecordingChunk).toHaveBeenCalledWith(
    expect.objectContaining({ recordingId: 'recording-1' })
  );
  expect(ctx.post).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'extension.recording.ack' })
  );
});

it('covers invocation, heartbeat, command, tray, and recording control guards', async () => {
  const ctx = createContext({ consumeInvocation: false, handshakeAccepted: false });
  dispatchNativeRuntimeMessage(ctx, createPong());
  dispatchNativeRuntimeMessage(ctx, createOpenSettingsRequest());
  dispatchNativeRuntimeMessage(ctx, createCommandAccepted('lease-1'));
  expect(ctx.warn).toHaveBeenCalledWith('Early pong');
  expect(ctx.warn).toHaveBeenCalledWith('Early status');
  expect(mocks.openLegacySettingsPage).not.toHaveBeenCalled();

  const active = createContext();
  dispatchNativeRuntimeMessage(active, createTrayActionRequest('lease-1'));
  dispatchNativeRuntimeMessage(active, createCommandAccepted('stale'));
  await Promise.resolve();
  expect(active.warn).toHaveBeenCalledWith('Stale command accepted');
});

function createContext(
  patch: {
    consumeInvocation?: boolean;
    handshakeAccepted?: boolean;
    pendingReason?: 'user-requested-takeover';
  } = {}
) {
  let status = createStatus();
  const ctx = {
    acceptLeaseGeneration: vi.fn(),
    acquire: vi.fn(),
    clearPendingReason: vi.fn(),
    consumeInvocation: vi.fn(() => patch.consumeInvocation ?? true),
    getConnectionId: () => 'conn-1',
    getHandshakeAccepted: () => patch.handshakeAccepted ?? true,
    getPendingReason: () => patch.pendingReason ?? null,
    getStatus: () => status,
    ingestion: createIngestion(),
    notePong: vi.fn(),
    ownsLease: ({ controllerLeaseId }: { controllerLeaseId: string }) =>
      controllerLeaseId === 'lease-1',
    post: vi.fn(),
    setHandshakeAccepted: vi.fn(),
    setStatus: vi.fn((next: NativeAppRuntimeStatus) => {
      status = next;
    }),

    warn: vi.fn(),
  };
  return ctx;
}

function createIngestion(): NativeAppIngestionController {
  return {
    handleHistory: vi.fn(async () => []),
    resumePendingHistoryTransfers: vi.fn(async () => []),
    handleRecordingChunk: vi.fn(async () => []),
    handleRecordingStarted: vi.fn(async () => []),
    handleRecordingStopped: vi.fn(async () => []),
    handleScreenshotChunk: vi.fn(async () => []),
    handleScreenshotCommit: vi.fn(async () => []),
    handleScreenshotStart: vi.fn(async () => []),
    resumePendingTransfers: vi.fn(async () => [createRecordingAck()]),
  };
}

function createRecordingAck(): NativeIngestionOutboundMessage {
  return {
    controllerLeaseId: 'lease-1',
    protocolVersion: 2,
    recordingId: 'recording-1',
    type: 'extension.recording.ack',
    receipt: { durable: true, sha256: 'a'.repeat(64), totalBytes: 1 },
  };
}

function createStatus(): NativeAppRuntimeStatus {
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
    trayActions: {
      actions: [
        { enabled: true, id: 'open-settings', kind: 'open-settings', label: 'Open settings' },
      ],
      revision: 'tray-1',
    },
    warnings: [],
  };
}

function createSettingsAccepted(
  revision: string
): Extract<NativeAppInboundMessage, { type: 'app.settings.accepted' }> {
  return {
    acceptedAtEpochMs: 1,
    controllerLeaseId: 'lease-1',
    effectiveSettings: {
      screenshots: { includeCursor: true },
      video: {
        advanced: {
          audioBitrateKbps: 128,
          audioSourceMode: 'system',
          frameRate: 30,
          includeCursorInVideo: true,
          maxDurationMinutes: 120,
          preferHardwareEncoder: true,
          videoBitrateMbpsOverride: null,
        },
        codec: {
          audioCodec: 'aac',
          container: 'mp4',
          hardwareAcceleration: 'prefer',
          videoCodec: 'h264',
        },
        enabled: true,
        telemetry: {
          collectClicks: true,
          collectCursor: true,
          collectKeyEvents: false,
          collectStaticSignals: true,
          collectTypingSpans: true,
        },
      },
      warnings: [],
    },
    protocolVersion: 2,
    revision,
    schemaVersion: 1,
    type: 'app.settings.accepted',
    warnings: [],
  };
}

function createPong() {
  return {
    appStatus: {
      connectedBrowser: true,
      install: createNativeInstallState(),
      lastError: null,
      recording: null,
      settingsRevision: null,
    },
    nonce: 'nonce-1',
    protocolVersion: 2,
    sentAtEpochMs: 1,
    type: 'app.pong',
  } as const;
}

function createOpenSettingsRequest() {
  return {
    controllerLeaseId: 'lease-1',
    invocationId: 'open-1',
    protocolVersion: 2,
    requestedAtEpochMs: 1,
    section: 'native-app',
    type: 'app.openSettings.requested',
  } as const;
}

function createRecordingProgress() {
  return {
    bytesWritten: 3,
    controllerLeaseId: 'lease-1',
    durationMs: 10,
    protocolVersion: 2,
    recordingId: 'recording-1',
    status: 'recording',
    type: 'app.recording.progress',
  } as const;
}

function createCommandAccepted(controllerLeaseId: string) {
  return {
    acceptedAtEpochMs: 1,
    commandId: 'command-1',
    controllerLeaseId,
    operation: 'screenshot',
    protocolVersion: 2,
    type: 'app.command.accepted',
  } as const;
}

function createTrayActionRequest(controllerLeaseId: string) {
  return {
    actionId: 'open-settings',
    controllerLeaseId,
    invocationId: 'tray-1',
    protocolVersion: 2,
    requestedAtEpochMs: 1,
    type: 'app.tray.actionRequested',
  } as const;
}

function createRecordingChunk() {
  return {
    base64: 'AQID',
    chunkByteOffset: 0,
    chunkIndex: 0,
    chunkRawBytes: 3,
    chunkSha256: '0'.repeat(64),
    controllerLeaseId: 'lease-1',
    protocolVersion: 2,
    recordingId: 'recording-1',
    type: 'app.recording.chunk',
  } as const;
}
