import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import { browserTabs } from '@sniptale/platform/browser/tabs';
import {
  MessageType,
  type ToolbarWorkingMode,
} from '@sniptale/runtime-contracts/messaging/message-types';
import { buildVideoEditorUrl } from '../../../platform/navigation/extension-pages/video-editor';
import { buildEditorUrl } from '../../../platform/navigation/extension-pages/editor';
import { buildScenarioEditorUrl } from '../../../platform/navigation/extension-pages/scenario-editor';
import { getPopupResponseErrorMessage } from '../../diagnostics/runtime-errors';
import { getActiveTabId } from '../tab-access';
import { getPopupRuntimeServices } from '../../runtime-services';
import type { ScreenshotCaptureConfig } from '@sniptale/runtime-contracts/capture/action';
import { openGalleryPage } from '../../../platform/navigation/extension-pages';

export type PopupPage = 'screenshots' | 'video' | 'menu' | 'tools' | 'export';

const GITHUB_REPOSITORY_URL = 'https://github.com/lrozhkov/sniptale';

export async function openScreenshotMode(workingMode?: ToolbarWorkingMode) {
  const tabId = await getActiveTabId();
  const response = await getPopupRuntimeServices().messaging.sendRuntimeMessage({
    type: MessageType.ENABLE_SCREENSHOT_MODE,
    tabId,
    ...(workingMode === undefined ? {} : { workingMode }),
  });

  if (response?.success === false) {
    throw new Error(getPopupResponseErrorMessage(response, 'popup.home.openPrepError'));
  }

  window.close();
}

export function openImageEditor() {
  void browserTabs.create({
    url: buildEditorUrl(),
  });
  window.close();
}

export function openLibrary(folder?: 'screenshot' | 'recording') {
  void openGalleryPage(folder ? { folder } : {});
  window.close();
}

export function openScenarioEditor() {
  void browserTabs.create({ url: buildScenarioEditorUrl() });
  window.close();
}

export function openDesignSystem() {
  void browserTabs.create({
    url: runtimeInfo.getURL('apps/extension/src/design-system/index.html'),
  });
  window.close();
}

export async function openVideoEditor() {
  await browserTabs.create({ url: buildVideoEditorUrl() });
  window.close();
}

export function openSettings() {
  void browserTabs.create({ url: runtimeInfo.getURL('apps/extension/src/settings/index.html') });
  window.close();
}

export function openGithubRepository() {
  void browserTabs.create({ url: GITHUB_REPOSITORY_URL });
  window.close();
}

export async function triggerQuickAction(actionId: string, _desktop = false) {
  const tabId = await getActiveTabId();
  const response = await getPopupRuntimeServices().messaging.sendRuntimeMessage({
    type: MessageType.TRIGGER_QUICK_ACTION,
    actionId,
    tabId,
  });

  if (response?.success === false) {
    throw new Error(getPopupResponseErrorMessage(response, 'popup.home.triggerQuickActionError'));
  }

  if (response?.result !== 'cancelled') window.close();
}

export async function triggerScreenshotCapture(config: ScreenshotCaptureConfig) {
  const tabId = await getActiveTabId();
  const response = await getPopupRuntimeServices().messaging.sendRuntimeMessage({
    type: MessageType.TRIGGER_SCREENSHOT_CAPTURE,
    config,
    tabId,
  });
  if (response?.success === false) {
    throw new Error(getPopupResponseErrorMessage(response, 'popup.home.captureError'));
  }
  if (response?.result !== 'cancelled') window.close();
}
