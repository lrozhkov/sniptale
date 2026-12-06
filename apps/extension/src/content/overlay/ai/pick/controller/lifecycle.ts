import { clearAllSniptaleIds } from '../../../../platform/frame';
import { disableAiPickModeIfLoaded } from '../runtime/lazy';
import { exitAiPickModeAndRestorePreviousQuickEdit, restorePreviousQuickEditSubmode } from './mode';
import type { AiPickControllerContext } from './types';

type AiPickControllerResetContext = Pick<
  AiPickControllerContext,
  | 'cancelActiveAiRequest'
  | 'invalidateAiPickEnableSession'
  | 'setIsAILoading'
  | 'setIsAIModalOpen'
  | 'setTreeData'
> &
  Partial<
    Pick<
      AiPickControllerContext,
      | 'aiPickMode'
      | 'consumePreviousQuickEditSubmode'
      | 'restoreQuickEditSubmode'
      | 'setAiPickMode'
      | 'setQuickEditDocumentMode'
      | 'setQuickEditMode'
    >
  >;

export function resetAiPickControllerAfterHistoryApply(context: AiPickControllerResetContext) {
  context.invalidateAiPickEnableSession();
  clearAllSniptaleIds();
  context.cancelActiveAiRequest();
  context.setIsAILoading(false);
  context.setIsAIModalOpen(false);
  context.setTreeData(null);
  if (context.aiPickMode) {
    context.setAiPickMode?.(false);
    disableAiPickModeIfLoaded();
    restorePreviousQuickEditSubmode(context);
  }
}

export function handleCloseAIModal(context: AiPickControllerContext) {
  exitAiPickModeAndRestorePreviousQuickEdit(context, {
    cancelRequest: true,
    restoreFocus: true,
  });
}

export function handleCompleteAiPickApply(context: AiPickControllerContext) {
  exitAiPickModeAndRestorePreviousQuickEdit(context, {
    cancelRequest: false,
    restoreFocus: true,
  });
}
