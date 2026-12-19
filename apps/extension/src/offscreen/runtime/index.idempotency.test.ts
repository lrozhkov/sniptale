import { beforeEach, expect, it, vi } from 'vitest';

const { browserRuntimeSubscribeToMessagesMock, requestDesktopMediaMock } = vi.hoisted(() => ({
  browserRuntimeSubscribeToMessagesMock: vi.fn(),
  requestDesktopMediaMock: vi.fn(),
}));

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  browserRuntime: {
    subscribeToMessages: browserRuntimeSubscribeToMessagesMock,
  },
}));

vi.mock('@sniptale/platform/observability/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/observability/logger')>()),
  createLogger: () => ({ debug: vi.fn() }),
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
  stopRecording: vi.fn(),
  updateRecordingSettings: vi.fn(),
  updateViewportCrop: vi.fn(),
}));

import { attachOffscreenCommandCapability } from '@sniptale/platform/security/offscreen-command-capability';
import { attachRuntimeMessageFreshness } from '@sniptale/platform/security/runtime-message-freshness';
import { VideoMessageType } from '@sniptale/runtime-contracts/video/messages';
import { CaptureMode } from '@sniptale/runtime-contracts/video/types/types';

type SubscriptionListener = (
  message: unknown,
  sender?: chrome.runtime.MessageSender,
  sendResponse?: (response?: unknown) => void
) => unknown;
type SendResponse = (response?: unknown) => void;

const trustedBackgroundSender = {
  id: 'sniptale-extension',
  url: 'chrome-extension://sniptale-extension/service-worker-loader.js',
} as chrome.runtime.MessageSender;

let freshnessNonce = 0;

function createDeferred() {
  let rejectPromise: ((error: unknown) => void) | undefined;
  let resolvePromise: (() => void) | undefined;
  const promise = new Promise<void>((resolve, reject) => {
    rejectPromise = reject;
    resolvePromise = resolve;
  });
  return {
    promise,
    reject: (error: unknown) => rejectPromise?.(error),
    resolve: () => resolvePromise?.(),
  };
}

function createDesktopMediaCommand() {
  return attachOffscreenCommandCapability({
    type: VideoMessageType.GET_DESKTOP_MEDIA,
    captureMode: CaptureMode.TAB,
    desktopMediaRequestGeneration: 'generation-1',
    desktopMediaRequestId: 'request-idempotent',
  });
}

function emitCommand(
  listener: SubscriptionListener,
  command: ReturnType<typeof createDesktopMediaCommand>,
  sendResponse: SendResponse
): unknown {
  freshnessNonce += 1;
  return listener(
    attachRuntimeMessageFreshness(command, {
      issuedAtEpochMs: Date.now(),
      nonce: `offscreen-idempotency-${freshnessNonce}`,
    }),
    trustedBackgroundSender,
    sendResponse
  );
}

async function captureSubscriptionListener(): Promise<SubscriptionListener> {
  let listener: SubscriptionListener | undefined;
  browserRuntimeSubscribeToMessagesMock.mockImplementation((callback: SubscriptionListener) => {
    listener = callback;
    return vi.fn();
  });

  const { registerOffscreenRuntimeMessageListener } = await import('./index');
  registerOffscreenRuntimeMessageListener();

  if (!listener) {
    throw new Error('Expected offscreen runtime subscription listener');
  }

  return listener;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  freshnessNonce = 0;
});

it('opens one desktop media prompt for duplicate requests', async () => {
  const listener = await captureSubscriptionListener();
  const command = createDesktopMediaCommand();
  const sendResponse = vi.fn<SendResponse>();
  const started = createDeferred();
  requestDesktopMediaMock.mockReturnValueOnce(started.promise);

  expect(emitCommand(listener, command, sendResponse)).toBe(true);
  expect(emitCommand(listener, command, sendResponse)).toBe(true);
  started.resolve();
  await vi.waitFor(() => {
    expect(requestDesktopMediaMock).toHaveBeenCalledTimes(1);
    expect(sendResponse).toHaveBeenCalledTimes(2);
  });
  expect(sendResponse.mock.calls).toEqual([
    [{ success: true, result: 'accepted' }],
    [{ success: true, result: 'accepted' }],
  ]);
}, 10_000);

it('returns the original failure to an in-flight duplicate desktop media command', async () => {
  const listener = await captureSubscriptionListener();
  const command = createDesktopMediaCommand();
  const sendResponse = vi.fn<SendResponse>();
  const started = createDeferred();
  requestDesktopMediaMock.mockReturnValueOnce(started.promise);

  emitCommand(listener, command, sendResponse);
  expect(emitCommand(listener, command, sendResponse)).toBe(true);
  started.reject(new Error('desktop media failed'));
  await vi.waitFor(() => {
    expect(requestDesktopMediaMock).toHaveBeenCalledTimes(1);
    expect(sendResponse).toHaveBeenCalledTimes(2);
  });
  expect(sendResponse.mock.calls).toEqual([
    [{ success: false, error: 'desktop media failed' }],
    [{ success: false, error: 'desktop media failed' }],
  ]);
});

it('retries desktop media after a failure within one capability generation', async () => {
  const listener = await captureSubscriptionListener();
  const command = createDesktopMediaCommand();
  const firstResponse = vi.fn<SendResponse>();
  requestDesktopMediaMock.mockRejectedValueOnce(new Error('first failed'));

  emitCommand(listener, command, firstResponse);
  await vi.waitFor(() => {
    expect(firstResponse).toHaveBeenCalledWith({ success: false, error: 'first failed' });
  });

  const retryResponse = vi.fn<SendResponse>();
  requestDesktopMediaMock.mockResolvedValueOnce(undefined);
  expect(emitCommand(listener, command, retryResponse)).toBe(true);
  await vi.waitFor(() => {
    expect(requestDesktopMediaMock).toHaveBeenCalledTimes(2);
    expect(retryResponse).toHaveBeenCalledWith({ success: true, result: 'accepted' });
  });
});
