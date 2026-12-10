import {
  createRetryableModuleLoader,
  preloadModule,
} from '../../../../../platform/module-loader/retryable-module-loader';
import type { AiPickSubmitContext } from '.';
import type { BoundAiPendingReview } from './review-targets';

type AiPickSubmitModule = typeof import('.');

const aiPickSubmitModuleLoader = createRetryableModuleLoader<AiPickSubmitModule>(() => import('.'));

export function preloadAiPickSubmit(): Promise<void> {
  return preloadModule(aiPickSubmitModuleLoader);
}

export async function submitAiPickPromptDeferred(
  context: AiPickSubmitContext,
  prompt: string,
  selectedData?: string,
  modelId?: string | null,
  admittedRequestId?: number
) {
  const { submitAiPickPrompt } = await aiPickSubmitModuleLoader.load();
  return admittedRequestId === undefined
    ? submitAiPickPrompt(context, prompt, selectedData, modelId)
    : submitAiPickPrompt(context, prompt, selectedData, modelId, admittedRequestId);
}

export async function commitReviewedAiChangesDeferred(
  context: AiPickSubmitContext,
  review: BoundAiPendingReview,
  selectedItemIds: readonly number[],
  requestId: number
) {
  const { commitReviewedAiChanges } = await aiPickSubmitModuleLoader.load();
  return commitReviewedAiChanges(context, review, selectedItemIds, requestId);
}
