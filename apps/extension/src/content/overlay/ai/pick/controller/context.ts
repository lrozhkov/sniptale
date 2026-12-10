import { handleCompleteAiPickApply } from './lifecycle';
import { handleResumeAiPickMode } from './mode';
import type { AiPickControllerContext, UseAiPickControllerParams } from './types';

type AiPickControllerStateSnapshot = Pick<
  AiPickControllerContext,
  | 'beginAiPickEnableSession'
  | 'consumePreviousQuickEditSubmode'
  | 'isAILoading'
  | 'invalidateAiPickEnableSession'
  | 'isCurrentAiPickEnableSession'
  | 'requestGate'
  | 'setIsAIModalOpen'
  | 'setIsAILoading'
  | 'setPreviousQuickEditSubmode'
  | 'setTreeData'
  | 'treeData'
>;

type AiPickControllerRuntimeArgs = UseAiPickControllerParams &
  AiPickControllerStateSnapshot & {
    cancelActiveAiRequest: () => void;
  };

type AiPickControllerRuntimeContextArgs = {
  aiPickSource?: UseAiPickControllerParams['aiPickSource'];
  aiPickMode: boolean;
  aiState: AiPickControllerStateSnapshot;
  cancelActiveAiRequest: () => void;
  preloadAIModal: UseAiPickControllerParams['preloadAIModal'];
  quickEditDocumentMode?: boolean;
  quickEditMode?: boolean;
  restoreQuickEditSubmode?: UseAiPickControllerParams['restoreQuickEditSubmode'];
  setAiPickMode: (enabled: boolean) => void;
  setHighlighterMode: (enabled: boolean) => void;
  setQuickEditDocumentMode: (enabled: boolean) => void;
  setQuickEditMode: (enabled: boolean) => void;
};

function createAiPickControllerRuntimeArgs(
  args: AiPickControllerRuntimeContextArgs
): AiPickControllerRuntimeArgs {
  return {
    aiPickMode: args.aiPickMode,
    aiPickSource: args.aiPickSource,
    beginAiPickEnableSession: args.aiState.beginAiPickEnableSession,
    cancelActiveAiRequest: args.cancelActiveAiRequest,
    ...(args.aiState.consumePreviousQuickEditSubmode
      ? { consumePreviousQuickEditSubmode: args.aiState.consumePreviousQuickEditSubmode }
      : {}),
    invalidateAiPickEnableSession: args.aiState.invalidateAiPickEnableSession,
    isCurrentAiPickEnableSession: args.aiState.isCurrentAiPickEnableSession,
    isAILoading: args.aiState.isAILoading,
    preloadAIModal: args.preloadAIModal,
    ...(args.quickEditDocumentMode === undefined
      ? {}
      : { quickEditDocumentMode: args.quickEditDocumentMode }),
    ...(args.quickEditMode === undefined ? {} : { quickEditMode: args.quickEditMode }),
    requestGate: args.aiState.requestGate,
    ...(args.restoreQuickEditSubmode
      ? { restoreQuickEditSubmode: args.restoreQuickEditSubmode }
      : {}),
    setAiPickMode: args.setAiPickMode,
    setHighlighterMode: args.setHighlighterMode,
    ...(args.aiState.setPreviousQuickEditSubmode
      ? { setPreviousQuickEditSubmode: args.aiState.setPreviousQuickEditSubmode }
      : {}),
    setQuickEditDocumentMode: args.setQuickEditDocumentMode,
    setQuickEditMode: args.setQuickEditMode,
    setIsAIModalOpen: args.aiState.setIsAIModalOpen,
    setIsAILoading: args.aiState.setIsAILoading,
    setTreeData: args.aiState.setTreeData,
    treeData: args.aiState.treeData,
  };
}

function createAiPickControllerContext(
  args: AiPickControllerRuntimeArgs & {
    completeAiPickApply: () => void;
    resumeAiPickMode: () => void;
  }
): AiPickControllerContext {
  return {
    ...args,
  };
}

export function createCancelAiPromptHandler(args: {
  cancelActiveAiRequest: () => void;
  setIsAILoading: (value: boolean) => void;
}) {
  return () => {
    args.cancelActiveAiRequest();
    args.setIsAILoading(false);
  };
}

function createResumeAiPickModeHandler(args: AiPickControllerRuntimeArgs) {
  return () =>
    handleResumeAiPickMode({
      ...args,
      resumeAiPickMode: () => {},
    });
}

function createCompleteAiPickApplyHandler(args: AiPickControllerRuntimeArgs) {
  return () =>
    handleCompleteAiPickApply({
      ...args,
      completeAiPickApply: () => {},
      resumeAiPickMode: () => {},
    });
}

export function createAiPickControllerRuntimeContext(
  args: AiPickControllerRuntimeContextArgs
): AiPickControllerContext {
  const runtimeArgs = createAiPickControllerRuntimeArgs(args);
  const completeAiPickApply = createCompleteAiPickApplyHandler(runtimeArgs);
  const resumeAiPickMode = createResumeAiPickModeHandler(runtimeArgs);

  return createAiPickControllerContext({
    ...runtimeArgs,
    completeAiPickApply,
    resumeAiPickMode,
  });
}
