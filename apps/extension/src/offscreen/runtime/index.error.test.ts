import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  browserRuntimeSubscribeToMessagesMock,
  loggerDebugMock,
  parseOffscreenRuntimeMessageMock,
  recordingContextMock,
  requestDesktopMediaMock,
  sendRuntimeMessageMock,
  stopRecordingMock,
} = vi.hoisted(() => ({
  browserRuntimeSubscribeToMessagesMock: vi.fn(),
  loggerDebugMock: vi.fn(),
  parseOffscreenRuntimeMessageMock: vi.fn(),
  recordingContextMock: { currentRecordingId: null as string | null },
  requestDesktopMediaMock: vi.fn(),
  sendRuntimeMessageMock: vi.fn(),
  stopRecordingMock: vi.fn(),
}));

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  browserRuntime: {
    subscribeToMessages: browserRuntimeSubscribeToMessagesMock,
  },
  runtimeInfo: {
    getURL: (path: string) => `chrome-extension://test/${path}`,
  },
}));

vi.mock('../../contracts/messaging/parsers/boundary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../contracts/messaging/parsers/boundary')>()),
  parseOffscreenRuntimeMessage: parseOffscreenRuntimeMessageMock,
}));

vi.mock('@sniptale/platform/observability/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/observability/logger')>()),
  createLogger: () => ({
    debug: loggerDebugMock,
  }),
}));

vi.mock('../../platform/runtime-messaging/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/runtime-messaging/index')>()),
  sendRuntimeMessage: sendRuntimeMessageMock,
}));

vi.mock('../recording/setup/desktop-media', () => ({
  consumeDesktopStream: vi.fn(),
  consumeDesktopStreams: vi.fn(),
  detachCachedPreview: vi.fn(),
  disposeMultiSourceDesktopMedia: vi.fn(),
  requestDesktopMedia: requestDesktopMediaMock,
}));

vi.mock('../recording/controller', () => ({
  activateViewportOutput: vi.fn(),
  pauseRecording: vi.fn(),
  resumeRecording: vi.fn(),
  setViewportDrawState: vi.fn(),
  startRecording: vi.fn(),
  stopRecording: stopRecordingMock,
  updateRecordingSettings: vi.fn(),
  updateViewportCrop: vi.fn(),
}));

vi.mock('../recording/context', () => ({
  RecordingStopOutcome: undefined,
  recordingContext: recordingContextMock,
}));

import { CaptureMode } from '@sniptale/runtime-contracts/video/types/types';
import { VideoMessageType } from '@sniptale/runtime-contracts/video/messages';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { attachOffscreenCommandCapability } from '@sniptale/platform/security/offscreen-command-capability';
import { attachRuntimeMessageFreshness } from '@sniptale/platform/security/runtime-message-freshness';
import { registerOffscreenRuntimeMessageListener } from './index';

type SubscriptionListener = (
  message: unknown,
  sender?: chrome.runtime.MessageSender,
  sendResponse?: (response?: unknown) => void
) => unknown;
const trustedBackgroundSender = {
  id: 'sniptale-extension',
  url: 'chrome-extension://sniptale-extension/service-worker-loader.js',
} as chrome.runtime.MessageSender;
let freshnessNonceSequence = 0;

function emitTrustedRuntimeMessage(
  listener: SubscriptionListener,
  message: { type: string } & Record<string, unknown>
): unknown {
  freshnessNonceSequence += 1;
  return listener(
    attachRuntimeMessageFreshness(attachOffscreenCommandCapability(message), {
      issuedAtEpochMs: Date.now(),
      nonce: `offscreen-error-nonce-${freshnessNonceSequence}`,
    }),
    trustedBackgroundSender
  );
}

async function flushRuntimeRouting() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

async function captureSubscriptionListener(): Promise<SubscriptionListener> {
  let listener: SubscriptionListener | undefined;
  browserRuntimeSubscribeToMessagesMock.mockImplementation((callback: SubscriptionListener) => {
    listener = callback;
    return vi.fn();
  });

  registerOffscreenRuntimeMessageListener();

  if (!listener) {
    throw new Error('Expected offscreen runtime subscription listener');
  }

  return listener;
}

function resetOffscreenRuntimeErrorMocks() {
  vi.clearAllMocks();
  requestDesktopMediaMock.mockResolvedValue(undefined);
  recordingContextMock.currentRecordingId = null;
  sendRuntimeMessageMock.mockResolvedValue(undefined);
}

async function verifiesRejectedRuntimeHandlersBecomeTypedOffscreenErrors() {
  const listener = await captureSubscriptionListener();
  parseOffscreenRuntimeMessageMock.mockImplementation((message: unknown) => message);
  recordingContextMock.currentRecordingId = 'rec-1';
  stopRecordingMock.mockRejectedValueOnce(new Error('stop timed out'));

  emitTrustedRuntimeMessage(listener, {
    type: 'OFFSCREEN_STOP_RECORDING',
  });
  await flushRuntimeRouting();

  expect(loggerDebugMock).toHaveBeenCalledWith(
    'Offscreen runtime message failed',
    expect.objectContaining({
      errorMessage: 'stop timed out',
      type: 'OFFSCREEN_STOP_RECORDING',
    })
  );
  expect(sendRuntimeMessageMock).toHaveBeenCalledWith({
    type: 'OFFSCREEN_ERROR',
    error: 'stop timed out',
    phase: 'stop',
    recordingId: 'rec-1',
  });
}

async function verifiesRuntimePhaseErrorsBecomeTypedOffscreenErrors() {
  const listener = await captureSubscriptionListener();
  parseOffscreenRuntimeMessageMock.mockImplementation((message: unknown) => message);
  requestDesktopMediaMock.mockRejectedValueOnce(new Error('desktop denied'));

  emitTrustedRuntimeMessage(listener, {
    type: VideoMessageType.GET_DESKTOP_MEDIA,
    captureMode: CaptureMode.TAB,
    desktopMediaRequestGeneration: 'generation-1',
    desktopMediaRequestId: 'request-1',
  });
  await flushRuntimeRouting();

  expect(sendRuntimeMessageMock).toHaveBeenCalledWith({
    type: VideoMessageType.OFFSCREEN_ERROR,
    error: 'desktop denied',
    phase: 'runtime',
  });

  emitTrustedRuntimeMessage(listener, {
    type: MessageType.OFFSCREEN_PRIVACY_ERASURE_PAGE_STORAGE,
    operation: 'verify',
    preservePreferences: false,
  });
  await flushRuntimeRouting();
  expect(loggerDebugMock).toHaveBeenCalledWith(
    'Offscreen page storage privacy erasure failed',
    expect.objectContaining({
      errorMessage: expect.any(String),
      type: MessageType.OFFSCREEN_PRIVACY_ERASURE_PAGE_STORAGE,
    })
  );
}

async function verifiesUnknownRuntimeFailuresAreStringifiedBeforeNotification() {
  const listener = await captureSubscriptionListener();
  parseOffscreenRuntimeMessageMock.mockImplementation((message: unknown) => message);
  requestDesktopMediaMock.mockRejectedValueOnce({ reason: 'blocked' });

  emitTrustedRuntimeMessage(listener, {
    type: VideoMessageType.GET_DESKTOP_MEDIA,
    captureMode: CaptureMode.TAB,
    desktopMediaRequestGeneration: 'generation-1',
    desktopMediaRequestId: 'request-1',
  });
  await flushRuntimeRouting();

  expect(sendRuntimeMessageMock).toHaveBeenCalledWith({
    type: VideoMessageType.OFFSCREEN_ERROR,
    error: '[object Object]',
    phase: 'runtime',
  });
}

describe('offscreen-runtime error paths', () => {
  beforeEach(resetOffscreenRuntimeErrorMocks);

  it('reports runtime-phase errors', verifiesRuntimePhaseErrorsBecomeTypedOffscreenErrors);
  it('reports rejected async handlers', verifiesRejectedRuntimeHandlersBecomeTypedOffscreenErrors);
  it(
    'stringifies unknown runtime failures before notifying the main runtime',
    verifiesUnknownRuntimeFailuresAreStringifiedBeforeNotification
  );
});
