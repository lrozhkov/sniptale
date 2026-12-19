import { expect, it, vi } from 'vitest';
import { VideoMessageType } from '@sniptale/runtime-contracts/video/messages';
import {
  isOffscreenOnlyVideoRuntimeMessage,
  resolveTrustedCameraRecorderRuntimeSenderUrl,
  resolveTrustedPopupRuntimeSenderUrl,
} from './sender-policy';

const RETIRED_CAMERA_RECORDER_URL = 'chrome-extension://test/src/camera-recorder/index.html';

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: {
    getURL: (path: string) => `chrome-extension://test/${path}`,
  },
}));

it('accepts only exact popup extension document senders', () => {
  expect(
    resolveTrustedPopupRuntimeSenderUrl({
      url: 'chrome-extension://test/apps/extension/src/popup/index.html?ignored=true',
    })
  ).toBe('chrome-extension://test/apps/extension/src/popup/index.html');
  expect(resolveTrustedPopupRuntimeSenderUrl()).toBeNull();
  expect(
    resolveTrustedPopupRuntimeSenderUrl({
      url: 'chrome-extension://test/apps/extension/src/settings/index.html',
    })
  ).toBeNull();
});

it('accepts only the moved camera recorder document and rejects retired or spoofed urls', () => {
  expect(
    resolveTrustedCameraRecorderRuntimeSenderUrl({
      url: 'chrome-extension://test/apps/extension/src/camera-recorder/index.html?recordingId=1',
    })
  ).toBe('chrome-extension://test/apps/extension/src/camera-recorder/index.html');
  expect(
    resolveTrustedCameraRecorderRuntimeSenderUrl({
      url: RETIRED_CAMERA_RECORDER_URL,
    })
  ).toBeNull();
  expect(
    resolveTrustedCameraRecorderRuntimeSenderUrl({
      url: 'chrome-extension://spoof/apps/extension/src/camera-recorder/index.html',
    })
  ).toBeNull();
  expect(
    resolveTrustedCameraRecorderRuntimeSenderUrl({
      url: 'chrome-extension://test/apps/extension/src/camera-recorder/index.html.evil',
    })
  ).toBeNull();
});

it('keeps offscreen-only runtime message ownership explicit', () => {
  expect(
    isOffscreenOnlyVideoRuntimeMessage({
      duration: 100,
      recordingId: 'recording-1',
      type: VideoMessageType.RECORDING_DURATION_UPDATED,
    })
  ).toBe(true);
  expect(
    isOffscreenOnlyVideoRuntimeMessage({
      desktopMediaRequestGeneration: 'generation-1',
      desktopMediaRequestId: 'request-1',
      label: 'Screen',
      type: VideoMessageType.DESKTOP_MEDIA_OBTAINED,
    })
  ).toBe(true);
  expect(isOffscreenOnlyVideoRuntimeMessage({ type: VideoMessageType.GET_RECORDING_STATE })).toBe(
    false
  );
});
