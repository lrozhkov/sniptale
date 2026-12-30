import { retireSimplifySessionsForTab } from '../action-kernel/owned-route-handlers';
import { browserTabs } from '@sniptale/platform/browser/tabs';
import { clearPinToTabSessionStorageState } from '../../../../composition/persistence/content-pin-session/index';
import { clearAnnotationForkSessionForTab } from '../../../annotation-fork-session/route';
import { clearPinnedToolbarOperationState } from '../../../page-access/pinned-toolbar-operation';
import { clearBackgroundRuntimeTabState } from '../../../application/runtime-state';
import { handleRegionSelectionNavigationStart, handleTabClose } from '../../../media/lifecycle';
import { cleanupScreenshotModeAfterTabClose } from '../../tab-mode-router-screenshot';
import type { BackgroundModeState, RuntimeWiringLogger } from './shared';
import { clearRecentCaptureEditorAssetCapabilitiesForTab } from '../../../capture/editor/recent-asset-capability';

async function finishTabCleanup(
  state: BackgroundModeState,
  tabId: number,
  logger: RuntimeWiringLogger
): Promise<void> {
  let failed = false;

  async function attempt(message: string, cleanup: () => Promise<void>): Promise<boolean> {
    try {
      await cleanup();
      return true;
    } catch (error) {
      failed = true;
      logger.warn(message, error);
      return false;
    }
  }

  async function releaseTabState() {
    await attempt('Failed to stop recording after tab close', () => handleTabClose(tabId));
    const released = await attempt('Failed to restore screenshot state after tab close', () =>
      cleanupScreenshotModeAfterTabClose(
        tabId,
        state.screenshotModeState,
        state.viewportState,
        state.viewportOwnerState,
        state.webSnapshotViewerPorts
      )
    );
    await attempt('Failed to clear Scenario state after tab close', () =>
      clearBackgroundRuntimeTabState(state, tabId, released)
    );
  }

  await Promise.all([
    releaseTabState(),
    attempt('Failed to clear pin-to-tab state after tab close', () =>
      clearPinToTabSessionStorageState(tabId)
    ),
    attempt('Failed to clear annotation fork drafts after tab close', () =>
      clearAnnotationForkSessionForTab(tabId)
    ),
  ]);
  if (!failed) logger.log('Tab closed, state cleared', tabId);
}

export function registerTabLifecycleListeners(
  state: BackgroundModeState,
  logger: RuntimeWiringLogger
): void {
  browserTabs.subscribeToRemoved((tabId) => {
    retireSimplifySessionsForTab(tabId);
    handleRegionSelectionNavigationStart(tabId);
    clearRecentCaptureEditorAssetCapabilitiesForTab(tabId);
    clearPinnedToolbarOperationState(tabId);
    void finishTabCleanup(state, tabId, logger).catch((error) => {
      logger.warn('Unexpected tab cleanup failure', error);
    });
  });
}
