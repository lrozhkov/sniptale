// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  browserTabsCreateMock: vi.fn(),
  captureDesktopScreenshotFrameMock: vi.fn(),
  chooseDesktopScreenshotSourceMock: vi.fn(),
  getActiveTabIdMock: vi.fn(async () => 42),
  getUrlMock: vi.fn((relativePath: string) => `chrome-extension://test/${relativePath}`),
  sendRuntimeMessageMock: vi.fn(),
  translateMock: vi.fn((key: string) => `t:${key}`),
}));

vi.mock('../../../platform/media-utils/desktop-screenshot-frame', () => ({
  captureDesktopScreenshotFrame: mocks.captureDesktopScreenshotFrameMock,
}));

vi.mock('../../../platform/media-utils/desktop-capture-source-picker', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../platform/media-utils/desktop-capture-source-picker')
  >()),
  chooseDesktopScreenshotSource: mocks.chooseDesktopScreenshotSourceMock,
}));

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: {
    getURL: mocks.getUrlMock,
  },
}));

vi.mock('@sniptale/platform/browser/tabs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/tabs')>()),
  browserTabs: {
    create: mocks.browserTabsCreateMock,
  },
}));

vi.mock('../../../platform/navigation/extension-pages/editor', () => ({
  buildEditorUrl: () => 'editor://root',
}));

vi.mock('../../../platform/navigation/extension-pages/scenario-editor', () => ({
  buildScenarioEditorUrl: () => 'scenario-editor://root',
}));

vi.mock('../../../platform/i18n/popup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n/popup')>()),
  translate: mocks.translateMock,
}));

vi.mock('../../../platform/runtime-messaging', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/runtime-messaging')>()),
  sendRuntimeMessage: mocks.sendRuntimeMessageMock,
}));

vi.mock('../tab-access', () => ({
  getActiveTabId: mocks.getActiveTabIdMock,
}));

import {
  openDesignSystem,
  openLibrary,
  openGithubRepository,
  openImageEditor,
  openScenarioEditor,
  openScreenshotMode,
  openSettings,
  openVideoEditor,
  triggerQuickAction,
  triggerScreenshotCapture,
} from './actions';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { installPopupRuntimeMessagingMock } from '../runtime/services.test-support';

function resetPopupUtilsMocks() {
  mocks.browserTabsCreateMock.mockReset();
  mocks.chooseDesktopScreenshotSourceMock.mockReset();
  mocks.captureDesktopScreenshotFrameMock.mockReset();
  mocks.getActiveTabIdMock.mockClear();
  mocks.getUrlMock.mockClear();
  mocks.sendRuntimeMessageMock.mockReset();
  mocks.translateMock.mockClear();
  installPopupRuntimeMessagingMock(mocks.sendRuntimeMessageMock);
  vi.restoreAllMocks();
  vi.stubGlobal('close', vi.fn());
}

async function verifiesPopupOwnedDesktopSelection() {
  mocks.sendRuntimeMessageMock.mockResolvedValue({ success: true, result: 'accepted' });
  const config = {
    screenshotMode: 'desktop' as const,
    viewportPresetId: null,
    delay: 3 as const,
    afterCapture: 'download_default' as const,
    imageFormat: null,
    imageQuality: null,
    exitAfterCapture: false,
  };
  await triggerQuickAction('desktop-action', true);
  await triggerScreenshotCapture(config);
  expect(mocks.sendRuntimeMessageMock).toHaveBeenNthCalledWith(1, {
    type: MessageType.TRIGGER_QUICK_ACTION,
    actionId: 'desktop-action',
    tabId: 42,
  });
  expect(mocks.sendRuntimeMessageMock).toHaveBeenNthCalledWith(2, {
    type: MessageType.TRIGGER_SCREENSHOT_CAPTURE,
    config,
    tabId: 42,
  });
  expect(mocks.chooseDesktopScreenshotSourceMock).not.toHaveBeenCalled();
  expect(mocks.captureDesktopScreenshotFrameMock).not.toHaveBeenCalled();
}

async function verifiesDesktopSelectionCancellationAndFailure() {
  mocks.sendRuntimeMessageMock.mockResolvedValueOnce({ success: true, result: 'cancelled' });
  await triggerQuickAction('desktop-action', true);
  expect(window.close).not.toHaveBeenCalled();
  mocks.sendRuntimeMessageMock.mockResolvedValueOnce({ success: false, error: 'picker failed' });
  await expect(triggerQuickAction('desktop-action', true)).rejects.toThrow();
  expect(window.close).not.toHaveBeenCalled();
  mocks.sendRuntimeMessageMock.mockResolvedValueOnce({ success: true, result: 'accepted' });
  await triggerQuickAction('desktop-action', true);
  expect(window.close).toHaveBeenCalledOnce();
}

async function verifiesDesktopFrameFailureCancelsPreparation() {
  let finish: ((value: unknown) => void) | undefined;
  mocks.sendRuntimeMessageMock.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const pending = triggerQuickAction('desktop-action', true);
  await vi.waitFor(() =>
    expect(mocks.sendRuntimeMessageMock).toHaveBeenCalledWith({
      type: MessageType.TRIGGER_QUICK_ACTION,
      actionId: 'desktop-action',
      tabId: 42,
    })
  );
  window.close();
  finish?.({ success: true, result: 'accepted' });
  await pending;
  expect(mocks.sendRuntimeMessageMock).toHaveBeenCalledOnce();
  expect(mocks.captureDesktopScreenshotFrameMock).not.toHaveBeenCalled();
}

async function verifiesExtensionPageNavigation() {
  openImageEditor();
  openScenarioEditor();
  openLibrary();
  openDesignSystem();
  await openVideoEditor();
  openSettings();
  openGithubRepository();

  expect(mocks.browserTabsCreateMock).toHaveBeenCalledWith({ url: 'editor://root' });
  expect(mocks.browserTabsCreateMock).toHaveBeenCalledWith({
    url: 'scenario-editor://root',
  });
  expect(mocks.browserTabsCreateMock).toHaveBeenCalledWith({
    url: 'chrome-extension://test/apps/extension/src/gallery/index.html',
  });
  expect(mocks.browserTabsCreateMock).toHaveBeenCalledWith({
    url: 'chrome-extension://test/apps/extension/src/design-system/index.html',
  });
  expect(mocks.browserTabsCreateMock).toHaveBeenCalledWith({
    url: 'chrome-extension://test/apps/extension/src/video-editor/index.html',
  });
  expect(mocks.browserTabsCreateMock).toHaveBeenCalledWith({
    url: 'chrome-extension://test/apps/extension/src/settings/index.html',
  });
  expect(mocks.browserTabsCreateMock).toHaveBeenCalledWith({
    url: 'https://github.com/lrozhkov/sniptale',
  });
  expect(window.close).toHaveBeenCalledTimes(7);
}

async function verifiesRuntimeMessaging() {
  mocks.sendRuntimeMessageMock.mockResolvedValueOnce({ success: true });
  mocks.sendRuntimeMessageMock.mockResolvedValueOnce({ success: true });
  mocks.sendRuntimeMessageMock.mockResolvedValueOnce({ success: true });

  await openScreenshotMode();
  await triggerQuickAction('action-1');
  const config = {
    screenshotMode: 'visible' as const,
    viewportPresetId: null,
    delay: null,
    afterCapture: 'download_default' as const,
    imageFormat: null,
    imageQuality: null,
    exitAfterCapture: false,
  };
  await triggerScreenshotCapture(config);

  expect(mocks.sendRuntimeMessageMock).toHaveBeenNthCalledWith(1, {
    type: MessageType.ENABLE_SCREENSHOT_MODE,
    tabId: 42,
  });
  expect(mocks.sendRuntimeMessageMock).toHaveBeenNthCalledWith(2, {
    type: MessageType.TRIGGER_QUICK_ACTION,
    actionId: 'action-1',
    tabId: 42,
  });
  expect(mocks.sendRuntimeMessageMock).toHaveBeenNthCalledWith(3, {
    type: MessageType.TRIGGER_SCREENSHOT_CAPTURE,
    config,
    tabId: 42,
  });
  expect(window.close).toHaveBeenCalledTimes(3);
}

async function verifiesRuntimeErrors() {
  const closeSpy = vi.spyOn(window, 'close');

  mocks.sendRuntimeMessageMock.mockResolvedValueOnce({
    success: false,
    error: 'explicit failure',
  });
  await expect(openScreenshotMode()).rejects.toThrow('t:common.errors.unexpectedDetail');
  expect(closeSpy).not.toHaveBeenCalled();

  mocks.sendRuntimeMessageMock.mockResolvedValueOnce({ success: false });
  await expect(triggerQuickAction('action-2')).rejects.toThrow('t:common.errors.unexpectedDetail');
  expect(closeSpy).not.toHaveBeenCalled();
}

async function verifiesToolbarWorkingModeSelection() {
  mocks.sendRuntimeMessageMock.mockResolvedValueOnce({ success: true });

  await openScreenshotMode('drawing');

  expect(mocks.sendRuntimeMessageMock).toHaveBeenCalledWith({
    type: MessageType.ENABLE_SCREENSHOT_MODE,
    tabId: 42,
    workingMode: 'drawing',
  });
  expect(window.close).toHaveBeenCalledOnce();
}

async function verifiesStaleRuntimeErrors() {
  mocks.sendRuntimeMessageMock.mockResolvedValueOnce({
    success: false,
    error: 'Could not establish connection. Receiving end does not exist.',
  });
  await expect(openScreenshotMode()).rejects.toThrow('t:popup.common.stalePageRuntimeHint');

  mocks.sendRuntimeMessageMock.mockResolvedValueOnce({
    success: false,
    error: 'Could not establish connection. Receiving end does not exist.',
  });
  await expect(triggerQuickAction('action-2')).rejects.toThrow(
    't:popup.common.stalePageRuntimeHint'
  );
}

function runPopupUtilsSuite() {
  beforeEach(resetPopupUtilsMocks);

  it('opens extension pages and closes the popup window', verifiesExtensionPageNavigation);
  it(
    'starts screenshot mode and quick actions through runtime messaging',
    verifiesRuntimeMessaging
  );
  it('surfaces explicit and translated popup runtime errors', verifiesRuntimeErrors);
  it(
    'delegates both desktop capture entries without popup media ownership',
    verifiesPopupOwnedDesktopSelection
  );
  it(
    'keeps the popup open when desktop selection is cancelled or fails',
    verifiesDesktopSelectionCancellationAndFailure
  );
  it(
    'requires no popup continuation to deliver the captured image',
    verifiesDesktopFrameFailureCancelsPreparation
  );
  it('opens tools with an explicit working mode', verifiesToolbarWorkingModeSelection);
  it('normalizes stale popup runtime errors into a refresh hint', verifiesStaleRuntimeErrors);
}

describe('popup navigation actions', runPopupUtilsSuite);

it('keeps the popup available when opening the video editor fails', async () => {
  mocks.browserTabsCreateMock.mockRejectedValueOnce(new Error('refused'));
  await expect(openVideoEditor()).rejects.toThrow('refused');
  expect(window.close).not.toHaveBeenCalled();
});
