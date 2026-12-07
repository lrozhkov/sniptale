import { useEffect, useSyncExternalStore } from 'react';
import { translate } from '../../../../platform/i18n';
import { disableNavigationLock, enableNavigationLock } from '../../../selection/locker';
import {
  getDesignReviewModeState,
  subscribeToDesignReviewMode,
  type DesignReviewTool,
} from '../../../selection/design-review';
import { browserAnnotationSession } from '../../../parser/page-preparation/annotations';
import { pagePreparationHistory } from '../../../parser/page-preparation/history';

function getDesignReviewTool(): DesignReviewTool {
  return getDesignReviewModeState().tool;
}

function subscribeToDesignReviewFence(listener: () => void): () => void {
  const unsubscribeHistory = pagePreparationHistory.subscribe(listener);
  const unsubscribeAnnotation =
    browserAnnotationSession.subscribeDesignReviewMutationFence(listener);
  return () => {
    unsubscribeHistory();
    unsubscribeAnnotation();
  };
}

function getDesignReviewFenced(): boolean {
  return (
    pagePreparationHistory.isTransactionFenced('design-review') ||
    browserAnnotationSession.isDesignReviewMutationFenced()
  );
}

export function resolveToolbarNavigationLockMode(params: {
  designReviewMode: boolean;
  designReviewTool?: DesignReviewTool;
  designReviewHistoryFenced?: boolean;
  drawingMode: boolean;
  highlighterMode: boolean;
  quickEditMode: boolean;
  screenshotMode: boolean;
  aiPickMode: boolean;
  isCursorMode: boolean;
}): boolean | null {
  if (params.aiPickMode) {
    return true;
  }

  if (params.drawingMode) {
    return null;
  }

  if (params.designReviewMode) {
    if (params.designReviewHistoryFenced) {
      return null;
    }

    return params.designReviewTool === 'navigate' ? null : false;
  }

  if (params.highlighterMode || params.quickEditMode) {
    return false;
  }

  if (params.isCursorMode) {
    return null;
  }

  if (params.screenshotMode) {
    return false;
  }

  return null;
}

export function useToolbarManagedNavigationEffect(params: {
  aiPickMode: boolean;
  designReviewMode: boolean;
  drawingMode: boolean;
  highlighterMode: boolean;
  isCursorMode: boolean;
  quickEditMode: boolean;
  scenarioByClickActive: boolean;
  scenarioCaptureMode?: 'manual' | 'by-click';
  scenarioEnabled?: boolean;
  screenshotMode: boolean;
  setNavigationLockEnabled: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const {
    aiPickMode,
    designReviewMode,
    drawingMode,
    highlighterMode,
    isCursorMode,
    quickEditMode,
    scenarioByClickActive,
    scenarioCaptureMode,
    scenarioEnabled,
    screenshotMode,
    setNavigationLockEnabled,
  } = params;
  const designReviewTool = useSyncExternalStore(
    subscribeToDesignReviewMode,
    getDesignReviewTool,
    getDesignReviewTool
  );
  const designReviewHistoryFenced = useSyncExternalStore(
    subscribeToDesignReviewFence,
    getDesignReviewFenced,
    getDesignReviewFenced
  );
  const nextLockMode = resolveToolbarNavigationLockMode({
    designReviewMode,
    designReviewTool,
    designReviewHistoryFenced,
    drawingMode,
    highlighterMode,
    isCursorMode,
    quickEditMode,
    screenshotMode,
    aiPickMode,
  });

  useEffect(() => {
    syncToolbarManagedNavigation({
      nextLockMode,
      scenarioByClickActive,
      setNavigationLockEnabled,
    });
  }, [
    aiPickMode,
    designReviewMode,
    drawingMode,
    highlighterMode,
    isCursorMode,
    quickEditMode,
    scenarioByClickActive,
    scenarioCaptureMode,
    scenarioEnabled,
    screenshotMode,
    setNavigationLockEnabled,
    nextLockMode,
  ]);
}

function syncToolbarManagedNavigation(params: {
  nextLockMode: boolean | null;
  scenarioByClickActive: boolean;
  setNavigationLockEnabled: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  if (params.scenarioByClickActive) {
    disableNavigationLock();
    params.setNavigationLockEnabled(false);
    return;
  }

  if (params.nextLockMode === null) {
    disableNavigationLock();
    params.setNavigationLockEnabled(false);
    return;
  }

  params.setNavigationLockEnabled(true);

  enableNavigationLock(params.nextLockMode);
}

export function resolveToolbarLockPresentation(params: {
  aiPickMode: boolean;
  designReviewMode: boolean;
  drawingMode: boolean;
  highlighterMode: boolean;
  isCursorMode: boolean;
  navigationLockEnabled: boolean;
  quickEditMode: boolean;
  scenarioByClickActive: boolean;
  screenshotMode: boolean;
}) {
  const lockDisabled =
    !params.screenshotMode ||
    params.isCursorMode ||
    params.drawingMode ||
    params.designReviewMode ||
    params.highlighterMode ||
    params.quickEditMode ||
    params.aiPickMode ||
    params.scenarioByClickActive;
  const lockTitle = lockDisabled
    ? translate('content.toolbar.navigationLockManaged')
    : params.navigationLockEnabled
      ? translate('content.toolbar.navigationUnlock')
      : translate('content.toolbar.navigationLock');

  return { lockDisabled, lockTitle };
}
