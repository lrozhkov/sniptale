import { beforeEach, expect, it, vi } from 'vitest';

const {
  browserRuntimeSubscribeToMessagesMock,
  logOffscreenDebugErrorMock,
  loggerDebugMock,
  parseOffscreenRuntimeMessageMock,
  sendRuntimeMessageBestEffortMock,
  startRecordingMock,
} = vi.hoisted(() => ({
  browserRuntimeSubscribeToMessagesMock: vi.fn(),
  logOffscreenDebugErrorMock: vi.fn(),
  loggerDebugMock: vi.fn(),
  parseOffscreenRuntimeMessageMock: vi.fn(),
  sendRuntimeMessageBestEffortMock: vi.fn(),
  startRecordingMock: vi.fn(),
}));

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  browserRuntime: {
    subscribeToMessages: browserRuntimeSubscribeToMessagesMock,
  },
}));

vi.mock('../../contracts/messaging/parsers/boundary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../contracts/messaging/parsers/boundary')>()),
  parseOffscreenRuntimeMessage: parseOffscreenRuntimeMessageMock,
}));

vi.mock('../runtime-messaging/best-effort', () => ({
  logOffscreenDebugError: logOffscreenDebugErrorMock,
  sendRuntimeMessageBestEffort: sendRuntimeMessageBestEffortMock,
  stringifyOffscreenError: vi.fn(),
}));

vi.mock('@sniptale/platform/observability/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/observability/logger')>()),
  createLogger: () => ({
    debug: loggerDebugMock,
  }),
}));

vi.mock('../recording/setup/desktop-media', () => ({
  consumeDesktopStream: vi.fn(),
  consumeDesktopStreams: vi.fn(),
  detachCachedPreview: vi.fn(),
  disposeMultiSourceDesktopMedia: vi.fn(),
  requestDesktopMedia: vi.fn(),
}));

vi.mock('../recording/controller', () => ({
  activateViewportOutput: vi.fn(),
  pauseRecording: vi.fn(),
  resumeRecording: vi.fn(),
  setViewportDrawState: vi.fn(),
  startRecording: startRecordingMock,
  stopRecording: vi.fn(),
  updateRecordingSettings: vi.fn(),
  updateViewportCrop: vi.fn(),
}));

import { CaptureMode } from '@sniptale/runtime-contracts/video/types/types';
import { VideoMessageType } from '@sniptale/runtime-contracts/video/messages';
import { attachOffscreenCommandCapability } from '@sniptale/platform/security/offscreen-command-capability';
import { attachRuntimeMessageFreshness } from '@sniptale/platform/security/runtime-message-freshness';
import { DEFAULT_VIDEO_SETTINGS } from '@sniptale/runtime-contracts/video/types/defaults';

type SubscriptionListener = (
  message: unknown,
  sender?: chrome.runtime.MessageSender,
  sendResponse?: (response?: unknown) => void
) => unknown;
const trustedBackgroundSender = {
  id: 'sniptale-extension',
  url: 'chrome-extension://sniptale-extension/service-worker-loader.js',
} as chrome.runtime.MessageSender;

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

async function flushRuntimeRouting() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  startRecordingMock.mockResolvedValue(undefined);
});

const legacySettings = {
  width: 1280,
  height: 720,
  fps: 30,
  format: 'MP4',
  quality: 'MEDIUM',
  resolution: 'SOURCE',
  mp4VideoCodec: 'AVC',
  downloadAfterExport: true,
};

it.each([
  {
    type: 'OFFSCREEN_START_PROJECT_EXPORT',
    settings: legacySettings,
    jobId: 'retired',
    input: {
      jobId: 'retired',
      projectId: 'montage',
      contentSha256: 'sha256:' + 'a'.repeat(64),
      retainedByteLength: 1024,
    },
  },
  { type: 'OFFSCREEN_CANCEL_PROJECT_EXPORT', jobId: 'retired' },
  { type: 'OFFSCREEN_GET_PROJECT_EXPORT_CAPABILITIES', settings: legacySettings },
])('ignores retired $type before parsing even on a signed retry', async (request) => {
  const listener = await captureSubscriptionListener();
  const sendResponse = vi.fn();
  const command = attachOffscreenCommandCapability(request);
  for (const nonce of ['retired-first', 'retired-retry']) {
    const message = attachRuntimeMessageFreshness(command, { issuedAtEpochMs: Date.now(), nonce });
    expect(listener(message, trustedBackgroundSender, sendResponse)).toBeUndefined();
  }
  await flushRuntimeRouting();
  expect(parseOffscreenRuntimeMessageMock).not.toHaveBeenCalled();
  expect(sendResponse).not.toHaveBeenCalled();
  expect(sendRuntimeMessageBestEffortMock).not.toHaveBeenCalled();
  expect(startRecordingMock).not.toHaveBeenCalled();
});

it('keeps start-recording failures local after logging them', async () => {
  const listener = await captureSubscriptionListener();
  const { markRecordingStartErrorReported } = await import('../recording/start/error-reporting');
  parseOffscreenRuntimeMessageMock.mockImplementation((message: unknown) => message);
  const reportedError = markRecordingStartErrorReported(new Error('recording-failed'));
  startRecordingMock.mockRejectedValueOnce(reportedError);

  const command = attachOffscreenCommandCapability({
    type: VideoMessageType.OFFSCREEN_START_RECORDING,
    streamId: 'stream-1',
    settings: DEFAULT_VIDEO_SETTINGS,
    captureMode: CaptureMode.TAB,
    generation: 1,
    recordingId: 'recording-1',
    streamInstanceId: 'stream-instance-1',
  });
  listener(attachRuntimeMessageFreshness(command), trustedBackgroundSender);
  await flushRuntimeRouting();

  expect(logOffscreenDebugErrorMock).toHaveBeenCalledWith(
    expect.any(Object),
    'Offscreen runtime start message failed after local reporting',
    expect.objectContaining({
      message: 'recording-failed',
    }),
    expect.objectContaining({
      type: VideoMessageType.OFFSCREEN_START_RECORDING,
    })
  );
  expect(sendRuntimeMessageBestEffortMock).not.toHaveBeenCalled();
});
