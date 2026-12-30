import { beforeEach, expect, it, vi } from 'vitest';

const pinSessionMocks = vi.hoisted(() => ({
  retireSimplifySessionsForTab: vi.fn(),
  clearAnnotationForkSessionForTab: vi.fn(),
  clearRecentCaptureEditorAssetCapabilitiesForTab: vi.fn(),
  clearPinnedToolbarOperationState: vi.fn(),
  clearPinToTabSessionStorageState: vi.fn(),
}));

vi.mock('../action-kernel/owned-route-handlers', () => ({
  retireSimplifySessionsForTab: pinSessionMocks.retireSimplifySessionsForTab,
}));

vi.mock('../../../capture/editor/recent-asset-capability', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../capture/editor/recent-asset-capability')>()),
  clearRecentCaptureEditorAssetCapabilitiesForTab:
    pinSessionMocks.clearRecentCaptureEditorAssetCapabilitiesForTab,
}));

vi.mock('../../../annotation-fork-session/route', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../annotation-fork-session/route')>()),
  clearAnnotationForkSessionForTab: pinSessionMocks.clearAnnotationForkSessionForTab,
}));

vi.mock(
  '../../../../composition/persistence/content-pin-session/index',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../../composition/persistence/content-pin-session/index')
    >()),
    clearPinToTabSessionStorageState: pinSessionMocks.clearPinToTabSessionStorageState,
  })
);

vi.mock('../../../page-access/pinned-toolbar-operation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../page-access/pinned-toolbar-operation')>()),
  clearPinnedToolbarOperationState: pinSessionMocks.clearPinnedToolbarOperationState,
}));

import {
  createModeState,
  cleanupScreenshotModeAfterTabClose,
  flushMicrotasks,
  handleTabClose,
  handleRegionSelectionNavigationStart,
  removedListenerRef,
} from '../../../../../../../tooling/test/support/background-runtime-wiring.test-support';
import { registerTabLifecycleListeners } from './tab-lifecycle';

const logger = {
  log: vi.fn(),
  warn: vi.fn(),
};

beforeEach(() => {
  pinSessionMocks.clearPinToTabSessionStorageState.mockResolvedValue(undefined);
  pinSessionMocks.clearAnnotationForkSessionForTab.mockResolvedValue(undefined);
});

it('restores screenshot ownership before clearing mode state on tab removal', async () => {
  const state = createModeState();

  registerTabLifecycleListeners(state, logger);
  removedListenerRef.current?.(7);
  expect(pinSessionMocks.retireSimplifySessionsForTab).toHaveBeenCalledWith(7);
  expect(handleRegionSelectionNavigationStart).toHaveBeenCalledWith(7);
  await vi.waitFor(() => expect(logger.log).toHaveBeenCalledWith('Tab closed, state cleared', 7));

  expect(cleanupScreenshotModeAfterTabClose).toHaveBeenCalledWith(
    7,
    state.screenshotModeState,
    state.viewportState,
    state.viewportOwnerState,
    state.webSnapshotViewerPorts
  );
  expect(state.screenshotModeState.has(7)).toBe(false);
  expect(state.highlighterModeState.has(7)).toBe(false);
  expect(state.quickEditModeState.has(7)).toBe(false);
  expect(state.viewportState.has(7)).toBe(false);
  expect(handleTabClose).toHaveBeenCalledWith(7);
  expect(pinSessionMocks.clearRecentCaptureEditorAssetCapabilitiesForTab).toHaveBeenCalledWith(7);
  expect(pinSessionMocks.clearPinnedToolbarOperationState).toHaveBeenCalledWith(7);
  expect(pinSessionMocks.clearPinToTabSessionStorageState).toHaveBeenCalledWith(7);
  expect(pinSessionMocks.clearAnnotationForkSessionForTab).toHaveBeenCalledWith(7);
});

it('clears editing and Scenario once after failed screenshot recovery and reports each failure', async () => {
  const state = createModeState();
  state.highlighterModeState.set(9, true);
  state.quickEditModeState.set(9, true);
  const videoError = new Error('recording failed');
  const screenshotError = new Error('window unavailable');
  const scenarioError = new Error('session write failed');
  handleTabClose.mockRejectedValueOnce(videoError);
  cleanupScreenshotModeAfterTabClose.mockRejectedValueOnce(screenshotError);
  vi.mocked(state.scenarioSessionService.clearTab).mockRejectedValueOnce(scenarioError);

  registerTabLifecycleListeners(state, logger);
  removedListenerRef.current?.(7);
  await flushMicrotasks();

  await vi.waitFor(() =>
    expect(state.scenarioSessionService.clearTab).toHaveBeenCalledExactlyOnceWith(7)
  );
  expect(state.highlighterModeState).toEqual(new Map([[9, true]]));
  expect(state.quickEditModeState).toEqual(new Map([[9, true]]));
  expect(state.screenshotModeState.get(7)).toBe(true);
  expect(state.viewportOwnerState.get(7)).toBe('capture-surface');
  expect(state.viewportState.has(7)).toBe(true);
  await vi.waitFor(() =>
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to clear Scenario state after tab close',
      scenarioError
    )
  );
  expect(logger.warn).toHaveBeenCalledWith('Failed to stop recording after tab close', videoError);
  expect(logger.warn).toHaveBeenCalledWith(
    'Failed to restore screenshot state after tab close',
    screenshotError
  );
  expect(logger.log).not.toHaveBeenCalled();
});

it('reports successful tab cleanup only after all independent steps finish', async () => {
  const state = createModeState();
  const screenshot = Promise.withResolvers<void>();
  const pin = Promise.withResolvers<void>();
  cleanupScreenshotModeAfterTabClose.mockReturnValueOnce(screenshot.promise);
  pinSessionMocks.clearPinToTabSessionStorageState.mockReturnValueOnce(pin.promise);

  registerTabLifecycleListeners(state, logger);
  removedListenerRef.current?.(7);
  await flushMicrotasks();
  expect(logger.log).not.toHaveBeenCalled();
  expect(state.scenarioSessionService.clearTab).not.toHaveBeenCalled();

  screenshot.resolve();
  await vi.waitFor(() => expect(state.scenarioSessionService.clearTab).toHaveBeenCalledOnce());
  expect(logger.log).not.toHaveBeenCalled();
  pin.resolve();
  await vi.waitFor(() =>
    expect(logger.log).toHaveBeenCalledExactlyOnceWith('Tab closed, state cleared', 7)
  );
});

it('logs pin-to-tab session cleanup failures without blocking tab close handling', async () => {
  const state = createModeState();
  const cleanupError = new Error('session unavailable');
  pinSessionMocks.clearPinToTabSessionStorageState.mockRejectedValue(cleanupError);

  registerTabLifecycleListeners(state, logger);
  removedListenerRef.current?.(7);
  await flushMicrotasks();

  expect(handleTabClose).toHaveBeenCalledWith(7);
  expect(logger.warn).toHaveBeenCalledWith(
    'Failed to clear pin-to-tab state after tab close',
    cleanupError
  );
});

it('waits for video closed-tab cleanup before unwinding screenshot owners', async () => {
  const state = createModeState();
  let resolveVideoCleanup!: () => void;
  handleTabClose.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      resolveVideoCleanup = resolve;
    })
  );

  registerTabLifecycleListeners(state, logger);
  removedListenerRef.current?.(7);
  await flushMicrotasks();
  expect(cleanupScreenshotModeAfterTabClose).not.toHaveBeenCalled();

  resolveVideoCleanup();
  await flushMicrotasks();
  expect(cleanupScreenshotModeAfterTabClose).toHaveBeenCalledWith(
    7,
    state.screenshotModeState,
    state.viewportState,
    state.viewportOwnerState,
    state.webSnapshotViewerPorts
  );
});
