import { translate } from '../../../../../../platform/i18n';
import { createUserFacingErrorMessage } from '../../../../../../platform/i18n/user-facing-error';
import { createLogger } from '@sniptale/platform/observability/logger';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { isAITextRequestFailureCode } from '../../../../../../contracts/ai/text-request-failure';
import { applyAiResponseChanges } from './apply';
import { canSubmitAiPickPrompt } from './preconditions';
import { requestAiResponse } from './request';
import { createAiPendingReview, selectAiReviewedChanges } from './review';
import {
  bindAiPendingReview,
  captureAiReviewSelection,
  getBoundReviewedChanges,
  type BoundAiPendingReview,
} from './review-targets';
import type { AiPickFailure, AiPickControllerContext } from '../types';

const logger = createLogger({ namespace: 'ContentAiPickSubmit' });

export type AiPickSubmitContext = Pick<
  AiPickControllerContext,
  | 'completeAiPickApply'
  | 'isAILoading'
  | 'requestGate'
  | 'setIsAILoading'
  | 'setIsAIModalOpen'
  | 'setTreeData'
  | 'treeData'
> &
  Partial<Pick<AiPickControllerContext, 'invalidateAiPickEnableSession' | 'setAiPickMode'>> & {
    stageReview: (review: BoundAiPendingReview) => void;
    /** Present while the drawer owns persistent, inline failure feedback. */
    setFailure?: (failure: AiPickFailure) => void;
  };

function validateAiPickSubmission(
  context: AiPickSubmitContext,
  prompt: string,
  modelId?: string | null
): string | null {
  const trimmedPrompt = prompt.trim();
  if (!trimmedPrompt) {
    return translate('content.toolbar.aiPromptRequired');
  }

  if (canSubmitAiPickPrompt({ isLoading: context.isAILoading, prompt, selectedModelId: modelId })) {
    return null;
  }

  if (context.isAILoading) {
    return '';
  }

  return translate('background.runtime.llmModelMissing');
}

function resolveAiPickRequestPayload(args: {
  modelId?: string | null;
  prompt: string;
  selectedData?: string;
  treeData: NonNullable<AiPickSubmitContext['treeData']>;
}) {
  const jsonData = args.selectedData;
  if (!jsonData) {
    throw new Error(translate('content.toolbar.aiNoData'));
  }

  return {
    cleanedRequest: {
      prompt: args.prompt,
      jsonData,
      ...(args.modelId == null ? {} : { modelId: args.modelId }),
    },
    jsonData,
  };
}

function logAiPickSubmission(args: {
  jsonData: string;
  modelId?: string | null;
  prompt: string;
  selectedData?: string;
}): void {
  logger.debug('Submitting AI pick prompt', {
    hasSelectedData: Boolean(args.selectedData),
    jsonLength: args.jsonData.length,
    modelId: args.modelId,
    promptLength: args.prompt.length,
  });
}

async function requestAndStageAiPickChanges(args: {
  context: AiPickSubmitContext;
  modelId?: string | null;
  prompt: string;
  requestId: number;
  selectedData?: string;
  treeData: NonNullable<AiPickSubmitContext['treeData']>;
}): Promise<void> {
  const { cleanedRequest, jsonData } = resolveAiPickRequestPayload({
    prompt: args.prompt,
    treeData: args.treeData,
    ...(args.modelId === undefined ? {} : { modelId: args.modelId }),
    ...(args.selectedData === undefined ? {} : { selectedData: args.selectedData }),
  });
  logAiPickSubmission({
    jsonData,
    prompt: args.prompt,
    ...(args.modelId === undefined ? {} : { modelId: args.modelId }),
    ...(args.selectedData === undefined ? {} : { selectedData: args.selectedData }),
  });
  const selection = captureAiReviewSelection(args.treeData, jsonData);
  const parsedResponse = await requestAiResponse(cleanedRequest);
  if (!args.context.requestGate.isCurrent(args.requestId)) {
    return;
  }

  args.context.stageReview(
    bindAiPendingReview(createAiPendingReview(args.treeData, jsonData, parsedResponse), selection)
  );
}

export async function commitReviewedAiChanges(
  context: AiPickSubmitContext,
  review: BoundAiPendingReview,
  selectedItemIds: readonly number[],
  requestId: number
): Promise<boolean> {
  try {
    if (!context.requestGate.isCurrent(requestId) || context.treeData !== review.treeData)
      return false;
    const changes = selectAiReviewedChanges(review, selectedItemIds);
    if (changes.length === 0) return false;
    const resolved = getBoundReviewedChanges(review, selectedItemIds);
    const applied = applyAiResponseChanges(
      { changes, errors: [] },
      review.treeData,
      context,
      requestId,
      resolved
    );
    if (!applied)
      context.setFailure?.({ phase: 'apply', message: translate('aiModal.reviewApplyFailed') });
    return Boolean(applied);
  } catch (error) {
    if (context.requestGate.isCurrent(requestId)) {
      const message = describeAiSubmissionError(error);
      if (context.setFailure) {
        context.setFailure({ phase: 'apply', message: translate('aiModal.reviewApplyFailed') });
      } else showToast(message, 'error');
    }
    return false;
  } finally {
    if (context.requestGate.finish(requestId)) context.setIsAILoading(false);
  }
}

export async function submitAiPickPrompt(
  context: AiPickSubmitContext,
  prompt: string,
  selectedData?: string,
  modelId?: string | null,
  admittedRequestId?: number
) {
  if (admittedRequestId !== undefined && !context.requestGate.isCurrent(admittedRequestId)) return;
  const validationMessage = validateAiPickSubmission(context, prompt, modelId);
  if (validationMessage !== null) {
    if (validationMessage) {
      reportRequestFailure(context, validationMessage, 'warning');
    }
    return;
  }

  const trimmedPrompt = prompt.trim();
  const { treeData } = context;
  if (!treeData) {
    reportRequestFailure(context, translate('content.toolbar.aiNoData'), 'error');
    return;
  }

  const requestId = admittedRequestId ?? context.requestGate.begin();
  context.setIsAILoading(true);
  try {
    await requestAndStageAiPickChanges({
      context,
      prompt: trimmedPrompt,
      requestId,
      treeData,
      ...(modelId === undefined ? {} : { modelId }),
      ...(selectedData === undefined ? {} : { selectedData }),
    });
  } catch (error) {
    if (context.requestGate.isCurrent(requestId)) {
      reportRequestFailure(context, describeAiSubmissionError(error), 'error');
    }
  } finally {
    if (context.requestGate.finish(requestId)) {
      context.setIsAILoading(false);
    }
  }
}

function reportRequestFailure(
  context: AiPickSubmitContext,
  message: string,
  tone: 'warning' | 'error'
) {
  if (context.setFailure) context.setFailure({ phase: 'request', message });
  else showToast(message, tone);
}

function describeAiSubmissionError(error: unknown): string {
  if (error instanceof Error && isAITextRequestFailureCode(error.message)) {
    const message = translate(
      error.message === 'context-window-exceeded'
        ? 'background.runtime.llmContextWindowExceeded'
        : 'background.runtime.llmResponseTruncated'
    );
    return message;
  }
  logger.error('AI prompt submission failed', error);
  const message = createUserFacingErrorMessage({
    cause: error,
    detail: 'externalService',
    summaryKey: 'content.toolbar.aiErrorPrefix',
  });
  return message;
}
