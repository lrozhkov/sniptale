import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import { translate } from '../../../../../platform/i18n';
import { addPagePreparationHistoryAppliedListener } from '../../../../parser/page-preparation/history';
import { clearAllSniptaleIds } from '../../../../platform/frame';
import { disableAiPickModeIfLoaded } from '../runtime/lazy';
import { createAiPickControllerRuntimeContext, createCancelAiPromptHandler } from './context';
import { handleCloseAIModal, resetAiPickControllerAfterHistoryApply } from './lifecycle';
import { handleAiPickContentStart, handleDisableAiPickMode, handleEnableAiPickMode } from './mode';
import { createAiSubmitRequestGate } from './submit/gate';
import { commitReviewedAiChangesDeferred, submitAiPickPromptDeferred } from './submit/lazy';
import type { BoundAiPendingReview } from './submit/review-targets';
import type {
  AiPickControllerContext,
  AiPickFailure,
  AiPickPreviousQuickEditSubmode,
  UseAiPickControllerParams,
  UseAiPickControllerResult,
} from './types';

function useAiPickControllerState() {
  const [isAIModalOpen, setIsAIModalOpen] = useState(false);
  const [isAILoading, setIsAILoading] = useState(false);
  const [treeData, setTreeData] = useState<ParsedDOMTree | null>(null);
  const requestGateRef = useRef(createAiSubmitRequestGate());
  const enableSessionRef = useRef({ enabled: false, epoch: 0 });
  const previousQuickEditSubmodeRef = useRef<AiPickPreviousQuickEditSubmode>(null);
  const beginAiPickEnableSession = useCallback(() => {
    const epoch = enableSessionRef.current.epoch + 1;
    enableSessionRef.current = { enabled: true, epoch };
    return epoch;
  }, []);
  const invalidateAiPickEnableSession = useCallback(() => {
    enableSessionRef.current = {
      enabled: false,
      epoch: enableSessionRef.current.epoch + 1,
    };
  }, []);
  const isCurrentAiPickEnableSession = useCallback((epoch: number) => {
    return enableSessionRef.current.enabled && enableSessionRef.current.epoch === epoch;
  }, []);
  const setPreviousQuickEditSubmode = useCallback((submode: AiPickPreviousQuickEditSubmode) => {
    previousQuickEditSubmodeRef.current = submode;
  }, []);
  const consumePreviousQuickEditSubmode = useCallback((): AiPickPreviousQuickEditSubmode => {
    const previous = previousQuickEditSubmodeRef.current;
    previousQuickEditSubmodeRef.current = null;
    return previous;
  }, []);

  return {
    beginAiPickEnableSession,
    consumePreviousQuickEditSubmode,
    isAILoading,
    isAIModalOpen,
    invalidateAiPickEnableSession,
    isCurrentAiPickEnableSession,
    requestGate: requestGateRef.current,
    setIsAILoading,
    setIsAIModalOpen,
    setPreviousQuickEditSubmode,
    setTreeData,
    treeData,
  };
}

function useAiPickHistoryResetEffect(contextRef: RefObject<AiPickControllerContext>) {
  useEffect(() => {
    return addPagePreparationHistoryAppliedListener(() => {
      if (contextRef.current) {
        resetAiPickControllerAfterHistoryApply(contextRef.current);
      }
    });
  }, [contextRef]);
}

function useAiPickRuntimeContext(
  params: UseAiPickControllerParams,
  aiState: ReturnType<typeof useAiPickControllerState>,
  cancelActiveAiRequest: () => void
) {
  const context = createAiPickControllerRuntimeContext({
    aiPickSource: params.aiPickSource,
    aiPickMode: params.aiPickMode,
    aiState,
    cancelActiveAiRequest,
    preloadAIModal: params.preloadAIModal,
    ...(params.quickEditDocumentMode === undefined
      ? {}
      : { quickEditDocumentMode: params.quickEditDocumentMode }),
    ...(params.quickEditMode === undefined ? {} : { quickEditMode: params.quickEditMode }),
    ...(params.restoreQuickEditSubmode
      ? { restoreQuickEditSubmode: params.restoreQuickEditSubmode }
      : {}),
    setAiPickMode: params.setAiPickMode,
    setHighlighterMode: params.setHighlighterMode,
    setQuickEditDocumentMode: params.setQuickEditDocumentMode,
    setQuickEditMode: params.setQuickEditMode,
  });
  const contextRef = useRef(context);
  contextRef.current = context;
  const wasAiPickModeRef = useRef(params.aiPickMode);
  const {
    consumePreviousQuickEditSubmode,
    invalidateAiPickEnableSession,
    setIsAILoading,
    setIsAIModalOpen,
    setTreeData,
  } = aiState;

  useAiPickHistoryResetEffect(contextRef);

  useEffect(() => {
    const wasActive = wasAiPickModeRef.current;
    wasAiPickModeRef.current = params.aiPickMode;
    if (!params.aiPickMode) {
      invalidateAiPickEnableSession();
      if (wasActive) {
        consumePreviousQuickEditSubmode();
        cancelActiveAiRequest();
        clearAllSniptaleIds();
        setIsAILoading(false);
        setIsAIModalOpen(false);
        setTreeData(null);
        disableAiPickModeIfLoaded();
      }
    }
  }, [
    params.aiPickMode,
    invalidateAiPickEnableSession,
    consumePreviousQuickEditSubmode,
    cancelActiveAiRequest,
    setIsAILoading,
    setIsAIModalOpen,
    setTreeData,
  ]);

  return context;
}

export function useAiPickController({
  aiPickSource,
  aiPickMode,
  preloadAIModal,
  quickEditDocumentMode,
  quickEditMode,
  restoreQuickEditSubmode,
  setAiPickMode,
  setHighlighterMode,
  setQuickEditDocumentMode,
  setQuickEditMode,
}: UseAiPickControllerParams): UseAiPickControllerResult {
  const aiState = useAiPickControllerState();
  const [failure, setFailure] = useState<AiPickFailure | null>(null);
  const [pendingReview, setPendingReview] = useState<BoundAiPendingReview | null>(null);
  const pendingReviewRef = useRef<BoundAiPendingReview | null>(null);
  const stageReview = useCallback((review: BoundAiPendingReview | null) => {
    pendingReviewRef.current = review;
    setPendingReview(review);
  }, []);
  const cancelActiveAiRequest = useCallback(() => {
    aiState.requestGate.cancel();
    stageReview(null);
    setFailure(null);
  }, [aiState.requestGate, stageReview]);
  const context = useAiPickRuntimeContext(
    {
      aiPickSource,
      aiPickMode,
      preloadAIModal,
      ...(quickEditDocumentMode === undefined ? {} : { quickEditDocumentMode }),
      ...(quickEditMode === undefined ? {} : { quickEditMode }),
      ...(restoreQuickEditSubmode ? { restoreQuickEditSubmode } : {}),
      setAiPickMode,
      setHighlighterMode,
      setQuickEditDocumentMode,
      setQuickEditMode,
    },
    aiState,
    cancelActiveAiRequest
  );

  const handleDisableAiPickModeAction = () => handleDisableAiPickMode(context);
  const handleAiPickContentStartAction = () => handleAiPickContentStart(context);
  const handleEnableAiPickModeAction = () => handleEnableAiPickMode(context);
  const handleCancelAIPromptAction = createCancelAiPromptHandler({
    cancelActiveAiRequest: () => {
      aiState.requestGate.cancel();
      setFailure(null);
    },
    setIsAILoading: aiState.setIsAILoading,
  });
  const handleCloseAIModalAction = () => handleCloseAIModal(context);
  const submitContext = {
    ...context,
    stageReview,
    ...(aiState.isAIModalOpen ? { setFailure } : {}),
  };
  const handleSubmitAIPrompt = async (
    prompt: string,
    selectedData?: string,
    modelId?: string | null
  ) => {
    if (pendingReviewRef.current || aiState.requestGate.hasActive()) return;
    const requestId = aiState.requestGate.begin();
    setFailure(null);
    aiState.setIsAILoading(true);
    try {
      await submitAiPickPromptDeferred(submitContext, prompt, selectedData, modelId, requestId);
    } catch {
      if (aiState.requestGate.isCurrent(requestId))
        setFailure({ phase: 'request', message: translate('common.errors.externalServiceDetail') });
    } finally {
      if (aiState.requestGate.finish(requestId)) aiState.setIsAILoading(false);
    }
  };
  const handleApplyAiReview = async (itemIds: readonly number[]) => {
    const review = pendingReviewRef.current;
    if (!review || review.treeData !== aiState.treeData || aiState.requestGate.hasActive()) return;
    if (!review.view.items.some((item) => itemIds.includes(item.id))) return;
    const requestId = aiState.requestGate.begin();
    setFailure(null);
    aiState.setIsAILoading(true);
    try {
      const applied = await commitReviewedAiChangesDeferred(
        submitContext,
        review,
        itemIds,
        requestId
      );
      if (applied && pendingReviewRef.current === review) stageReview(null);
    } catch {
      if (aiState.requestGate.isCurrent(requestId)) {
        setFailure({ phase: 'apply', message: translate('common.errors.saveFailed') });
      }
    } finally {
      if (aiState.requestGate.finish(requestId)) aiState.setIsAILoading(false);
    }
  };

  return {
    handleAiPickContentStart: handleAiPickContentStartAction,
    handleCancelAIPrompt: handleCancelAIPromptAction,
    handleCloseAIModal: handleCloseAIModalAction,
    handleDisableAiPickMode: handleDisableAiPickModeAction,
    handleEnableAiPickMode: handleEnableAiPickModeAction,
    handleSubmitAIPrompt,
    handleApplyAiReview,
    handleDiscardAiReview: () => {
      if (aiState.requestGate.hasActive()) return;
      stageReview(null);
      setFailure(null);
    },
    failure,
    pendingReview: pendingReview?.view ?? null,
    isAILoading: aiState.isAILoading,
    isAIModalOpen: aiState.isAIModalOpen,
    treeData: aiState.treeData,
  };
}
