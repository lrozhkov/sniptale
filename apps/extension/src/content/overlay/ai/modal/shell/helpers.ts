import type React from 'react';
import { isTrustedDomEvent } from '../../../../platform/trusted-events';
import { isBridgedMouseEvent } from '../../../../platform/trusted-events/synthetic-mouse';

import type { AIModalProps } from './types';
import { createAllowlistedAiEditablePayload } from '../../pick/controller/submit/payload';
import { canSubmitAiPickPrompt } from '../../pick/controller/submit/preconditions';
import type { useAIModalState } from '../session';

/** Returns true only when selectedData contains at least one valid editable field or table row. */
function hasValidSelectedEditableData(selectedData: string): boolean {
  return (
    selectedData.trim().length > 0 && createAllowlistedAiEditablePayload(selectedData) !== null
  );
}

export function createAIModalSubmitHandler(
  onSubmit: AIModalProps['onSubmit'],
  isLoading: boolean | undefined,
  prompt: string,
  selectedData: ReturnType<typeof useAIModalState>['selectedData'],
  selectedModelId: string | null
) {
  return () => {
    const submitGuardArgs = {
      prompt,
      selectedModelId,
      ...(isLoading === undefined ? {} : { isLoading }),
    };
    if (!canSubmitAiPickPrompt(submitGuardArgs) || !hasValidSelectedEditableData(selectedData)) {
      return;
    }

    const trimmedPrompt = prompt.trim();
    onSubmit(trimmedPrompt, selectedData, selectedModelId);
  };
}

export function createAIModalKeyDownHandler(props: {
  canSubmit: boolean;
  handleSubmit: () => void;
}) {
  return (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      if (!isTrustedDomEvent(event.nativeEvent)) return;
      event.preventDefault();
      if (props.canSubmit) {
        props.handleSubmit();
      }
    }
  };
}

export function getAIModalFooterProps(
  handleSubmit: () => void,
  isLoading: boolean | undefined,
  onClose: () => void,
  state: ReturnType<typeof useAIModalState>,
  onCancelLoading?: () => void
) {
  const submitGuardArgs = {
    prompt: state.prompt,
    selectedModelId: state.selectedModelId,
    isLoading: Boolean(isLoading) || state.modelSelection.selectionPending,
  };
  const hasSelectedData = hasValidSelectedEditableData(state.selectedData);

  return {
    availableModels: state.availableModels,
    disabledSubmit: !canSubmitAiPickPrompt(submitGuardArgs) || !hasSelectedData,
    hasSelectedData,
    isLoading: isLoading ?? false,
    onClose,
    onSelectModel: state.handleModelSelect,
    onSubmit: handleSubmit,
    providers: state.providers,
    selectedData: state.selectedData,
    selectedModelId: state.selectedModelId,
    totalTokens: state.totalTokens,
    modelSelection: state.modelSelection,
    ...(onCancelLoading === undefined ? {} : { onCancelLoading }),
  };
}

/** Admits native input and the existing synchronous private mouse bridge. */
export function requireTrustedAIModalInteraction(event: React.SyntheticEvent): boolean {
  if (isTrustedDomEvent(event.nativeEvent) || isBridgedMouseEvent(event.nativeEvent)) return true;
  event.preventDefault();
  event.stopPropagation();
  return false;
}

const AI_CONTEXT_NEAR_RATIO = 0.8;

type AIContextUsageStatus = 'unknown' | 'neutral' | 'near' | 'exceeds';

export interface AIContextUsage {
  estimatedTokens: number;
  contextWindow: number | null;
  status: AIContextUsageStatus;
}

/** Formats token counts compactly (e.g. 12, 1.5k, 128k, 1M) while keeping small counts exact. */
export function formatCompactTokenCount(tokens: number): string {
  const safe = Number.isFinite(tokens) && tokens > 0 ? Math.round(tokens) : 0;
  if (safe >= 999_500) {
    const millions =
      safe >= 10_000_000 ? Math.round(safe / 1_000_000) : Math.round(safe / 100_000) / 10;
    return `${millions}M`;
  }
  if (safe >= 1_000) {
    const thousands = safe >= 10_000 ? Math.round(safe / 1_000) : Math.round(safe / 100) / 10;
    return `${thousands}k`;
  }
  return String(safe);
}

/** Compares a rough token estimate against a genuine catalog context window when known. */
export function getAIContextUsage(
  estimatedTokens: number,
  contextWindow?: number | null
): AIContextUsage {
  const safeEstimated =
    Number.isFinite(estimatedTokens) && estimatedTokens > 0 ? Math.round(estimatedTokens) : 0;
  const safeLimit =
    typeof contextWindow === 'number' && Number.isFinite(contextWindow) && contextWindow > 0
      ? Math.round(contextWindow)
      : null;
  if (safeLimit === null) {
    return { estimatedTokens: safeEstimated, contextWindow: null, status: 'unknown' };
  }
  if (safeEstimated >= safeLimit) {
    return { estimatedTokens: safeEstimated, contextWindow: safeLimit, status: 'exceeds' };
  }
  if (safeEstimated >= safeLimit * AI_CONTEXT_NEAR_RATIO) {
    return { estimatedTokens: safeEstimated, contextWindow: safeLimit, status: 'near' };
  }
  return { estimatedTokens: safeEstimated, contextWindow: safeLimit, status: 'neutral' };
}

export function formatAIContextUsageLabel(usage: AIContextUsage, tokensSuffix: string): string {
  const estimated = formatCompactTokenCount(usage.estimatedTokens);
  if (usage.contextWindow === null) {
    return `~${estimated} ${tokensSuffix}`;
  }
  return `~${estimated} / ${formatCompactTokenCount(usage.contextWindow)} ${tokensSuffix}`;
}
