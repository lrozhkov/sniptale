import { translate } from '../../../../../platform/i18n';
import { queryContentUiElement } from '../../../../platform/dom-host';
import { clearAllSniptaleIds } from '../../../../platform/frame';
import { createLogger } from '@sniptale/platform/observability/logger';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { markSelectedInTree } from '../runtime/dom-apply/marking';
import {
  disableAiPickModeIfLoaded,
  enableAiPickModeDeferred,
  preloadAiPickRuntime,
} from '../runtime/lazy';
import { disableHighlighterMode } from '../../../../selection/highlighter';
import {
  disableQuickEditDocumentMode,
  disableQuickEditMode,
  enableQuickEditDocumentMode,
  enableQuickEditMode,
  isQuickEditDocumentModeEnabled,
} from '../../../../selection/quick-edit';
import { preloadAiPickSubmit } from './submit/lazy';
import type { AiPickControllerContext, AiPickPreviousQuickEditSubmode } from './types';

const AI_TOOLBAR_TRIGGER_SELECTOR = '[data-ui="content.toolbar.page-editing-mode.ai"]';

const logger = createLogger({ namespace: 'ContentAiPick' });

function warmAIModal(context: Pick<AiPickControllerContext, 'preloadAIModal'>): void {
  context.preloadAIModal().catch((error) => {
    logger.warn('Failed to preload AI modal chunk', error);
  });
}

function warmAiPickRuntime(): void {
  preloadAiPickRuntime().catch((error) => {
    logger.warn('Failed to preload AI pick runtime chunk', error);
  });
}

function warmAiPickSubmit(): void {
  preloadAiPickSubmit().catch((error) => {
    logger.warn('Failed to preload AI submit chunk', error);
  });
}

function focusAiToolbarTrigger(): void {
  if (typeof document === 'undefined') {
    return;
  }

  const trigger = queryContentUiElement<HTMLButtonElement>(AI_TOOLBAR_TRIGGER_SELECTOR);
  if (trigger && !trigger.disabled) {
    trigger.focus();
  }
}

export function restorePreviousQuickEditSubmode(
  context: Partial<
    Pick<
      AiPickControllerContext,
      | 'consumePreviousQuickEditSubmode'
      | 'restoreQuickEditSubmode'
      | 'setQuickEditDocumentMode'
      | 'setQuickEditMode'
    >
  >
): void {
  const previousSubmode = context.consumePreviousQuickEditSubmode?.() ?? null;
  if (!previousSubmode) {
    return;
  }

  if (context.restoreQuickEditSubmode) {
    context.restoreQuickEditSubmode(previousSubmode);
    return;
  }

  enableQuickEditMode();
  context.setQuickEditMode?.(true);
  if (previousSubmode === 'direct-text') {
    try {
      enableQuickEditDocumentMode();
    } catch (error) {
      logger.error('Failed to restore quick edit document mode', error);
    }
    context.setQuickEditDocumentMode?.(isQuickEditDocumentModeEnabled());
    return;
  }

  context.setQuickEditDocumentMode?.(false);
}

export function exitAiPickModeAndRestorePreviousQuickEdit(
  context: AiPickControllerContext,
  options?: { cancelRequest?: boolean; restoreFocus?: boolean }
): void {
  context.invalidateAiPickEnableSession();
  clearAllSniptaleIds();
  if (options?.cancelRequest !== false) {
    context.cancelActiveAiRequest();
  }
  context.setIsAILoading(false);
  context.setIsAIModalOpen(false);
  context.setTreeData(null);
  context.setAiPickMode(false);
  disableAiPickModeIfLoaded();
  restorePreviousQuickEditSubmode(context);
  if (options?.restoreFocus) {
    focusAiToolbarTrigger();
  }
}

function resumeAiPickSelectionRuntime(context: AiPickControllerContext, openTable = false) {
  const enableEpoch = context.beginAiPickEnableSession();
  const handleSelected = (
    tree: Parameters<typeof markSelectedInTree>[0],
    selectedIds: Set<string>
  ) => {
    if (!context.isCurrentAiPickEnableSession(enableEpoch)) {
      return;
    }

    logger.log('AI pick selected ids', selectedIds.size);
    const markedTree = markSelectedInTree(tree, selectedIds);
    disableAiPickModeIfLoaded();
    context.setTreeData(markedTree);
    warmAiPickSubmit();
    context.setIsAIModalOpen(true);
  };
  const enablePromise = enableAiPickModeDeferred(handleSelected, {
    openTable,
    ...(context.aiPickSource ? { source: context.aiPickSource } : {}),
  });

  return enablePromise.catch((error) => {
    if (!context.isCurrentAiPickEnableSession(enableEpoch)) {
      return;
    }

    logger.error('Failed to enable AI pick mode', error);
    exitAiPickModeAndRestorePreviousQuickEdit(context, {
      cancelRequest: false,
      restoreFocus: false,
    });
    showToast(translate('content.toolbar.aiNoData'), 'error');
  });
}

export function handleDisableAiPickMode(context: AiPickControllerContext) {
  context.consumePreviousQuickEditSubmode?.();
  if (context.aiPickMode) {
    context.invalidateAiPickEnableSession();
    clearAllSniptaleIds();
    context.cancelActiveAiRequest();
    context.setIsAILoading(false);
    context.setIsAIModalOpen(false);
    context.setTreeData(null);
    context.setAiPickMode(false);
    disableAiPickModeIfLoaded();
  }
}

export function handleAiPickContentStart(context: AiPickControllerContext) {
  if (context.aiPickMode) {
    exitAiPickModeAndRestorePreviousQuickEdit(context, {
      cancelRequest: true,
      restoreFocus: false,
    });
    return;
  }

  handleEnableAiPickMode(context);
}

export function handleEnableAiPickMode(context: AiPickControllerContext) {
  warmAIModal(context);
  warmAiPickRuntime();
  disableHighlighterMode();
  context.setHighlighterMode(false);
  disableQuickEditDocumentMode();
  const previousSubmode: AiPickPreviousQuickEditSubmode = context.quickEditMode
    ? context.quickEditDocumentMode
      ? 'direct-text'
      : 'block-selection'
    : null;
  context.setPreviousQuickEditSubmode?.(previousSubmode);
  disableQuickEditMode();
  context.setQuickEditDocumentMode(false);
  context.setQuickEditMode(false);
  context.setAiPickMode(true);
  logger.log('Disabled highlighter and quick edit modes before enabling AI');

  void resumeAiPickSelectionRuntime(context, true);
}

export function handleResumeAiPickMode(context: AiPickControllerContext) {
  if (!context.aiPickMode) {
    return;
  }

  void resumeAiPickSelectionRuntime(context, false);
}
