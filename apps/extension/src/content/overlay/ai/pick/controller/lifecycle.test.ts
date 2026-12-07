import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  handleCloseAIModal,
  handleCompleteAiPickApply,
  resetAiPickControllerAfterHistoryApply,
} from './lifecycle';
import { createAiSubmitRequestGate } from './submit/gate';

const {
  clearAllSniptaleIdsMock,
  disableAiPickModeMock,
  exitAiPickModeAndRestorePreviousQuickEditMock,
  restorePreviousQuickEditSubmodeMock,
} = vi.hoisted(() => ({
  clearAllSniptaleIdsMock: vi.fn(),
  disableAiPickModeMock: vi.fn(),
  exitAiPickModeAndRestorePreviousQuickEditMock: vi.fn(),
  restorePreviousQuickEditSubmodeMock: vi.fn(),
}));

vi.mock('../../../../platform/frame', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/frame')>()),
  clearAllSniptaleIds: clearAllSniptaleIdsMock,
}));

vi.mock('../runtime/lazy', () => ({
  disableAiPickModeIfLoaded: disableAiPickModeMock,
}));

vi.mock('./mode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./mode')>()),
  exitAiPickModeAndRestorePreviousQuickEdit: exitAiPickModeAndRestorePreviousQuickEditMock,
  restorePreviousQuickEditSubmode: restorePreviousQuickEditSubmodeMock,
}));

beforeEach(() => {
  vi.clearAllMocks();
});

function createResetContext(overrides: { aiPickMode?: boolean } = {}) {
  return {
    aiPickMode: overrides.aiPickMode ?? false,
    cancelActiveAiRequest: vi.fn(),
    invalidateAiPickEnableSession: vi.fn(),
    setAiPickMode: vi.fn(),
    setIsAILoading: vi.fn(),
    setIsAIModalOpen: vi.fn(),
    setTreeData: vi.fn(),
  };
}

function createCloseContext() {
  return {
    aiPickMode: true,
    beginAiPickEnableSession: vi.fn(() => 1),
    cancelActiveAiRequest: vi.fn(),
    invalidateAiPickEnableSession: vi.fn(),
    isCurrentAiPickEnableSession: vi.fn(() => true),
    isAILoading: false,
    preloadAIModal: vi.fn(async () => undefined),
    requestGate: createAiSubmitRequestGate(),
    setAiPickMode: vi.fn(),
    setHighlighterMode: vi.fn(),
    setQuickEditDocumentMode: vi.fn(),
    setQuickEditMode: vi.fn(),
    setIsAILoading: vi.fn(),
    setIsAIModalOpen: vi.fn(),
    setTreeData: vi.fn(),
    treeData: null,
  };
}

describe('ai-pick-controller-lifecycle', () => {
  it('resets loading and modal state after history applies without touching inactive aiPickMode', () => {
    const context = createResetContext({ aiPickMode: false });

    resetAiPickControllerAfterHistoryApply(context);

    expect(context.invalidateAiPickEnableSession).toHaveBeenCalledTimes(1);
    expect(clearAllSniptaleIdsMock).toHaveBeenCalledTimes(1);
    expect(context.cancelActiveAiRequest).toHaveBeenCalledTimes(1);
    expect(context.setIsAILoading).toHaveBeenCalledWith(false);
    expect(context.setIsAIModalOpen).toHaveBeenCalledWith(false);
    expect(context.setTreeData).toHaveBeenCalledWith(null);
    expect(context.setAiPickMode).not.toHaveBeenCalled();
    expect(disableAiPickModeMock).not.toHaveBeenCalled();
    expect(restorePreviousQuickEditSubmodeMock).not.toHaveBeenCalled();
  });

  it('also exits active aiPickMode and restores quick-edit when history applies during ai mode', () => {
    const context = createResetContext({ aiPickMode: true });

    resetAiPickControllerAfterHistoryApply(context);

    expect(context.setAiPickMode).toHaveBeenCalledWith(false);
    expect(disableAiPickModeMock).toHaveBeenCalledTimes(1);
    expect(restorePreviousQuickEditSubmodeMock).toHaveBeenCalledWith(context);
  });

  it('closes the ai modal by exiting ai-pick, cancelling pending requests, and restoring focus', () => {
    const context = createCloseContext();

    handleCloseAIModal(context);

    expect(exitAiPickModeAndRestorePreviousQuickEditMock).toHaveBeenCalledWith(context, {
      cancelRequest: true,
      restoreFocus: true,
    });
  });

  it('completes ai-pick apply by exiting ai-pick and restoring focus without cancelling the finishing request', () => {
    const context = createCloseContext();

    handleCompleteAiPickApply(context);

    expect(exitAiPickModeAndRestorePreviousQuickEditMock).toHaveBeenCalledWith(context, {
      cancelRequest: false,
      restoreFocus: true,
    });
  });
});
