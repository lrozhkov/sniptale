import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import type { AiPickSourceResolver } from '../runtime/mode.types';
import type { AiSubmitRequestGate } from './submit/gate';
import type { AiReviewView } from './submit/review';

export type AiPickPreviousQuickEditSubmode = 'block-selection' | 'direct-text' | null;

export interface UseAiPickControllerParams {
  aiPickSource?: AiPickSourceResolver | undefined;
  aiPickMode: boolean;
  preloadAIModal: () => Promise<void>;
  quickEditDocumentMode?: boolean;
  quickEditMode?: boolean;
  restoreQuickEditSubmode?: (submode: Exclude<AiPickPreviousQuickEditSubmode, null>) => void;
  setAiPickMode: (enabled: boolean) => void;
  setHighlighterMode: (enabled: boolean) => void;
  setQuickEditDocumentMode: (enabled: boolean) => void;
  setQuickEditMode: (enabled: boolean) => void;
}

export type AiPickFailure = { phase: 'request' | 'apply'; message: string };

export interface UseAiPickControllerResult {
  handleAiPickContentStart: () => void;
  handleCancelAIPrompt: () => void;
  handleCloseAIModal: () => void;
  handleDisableAiPickMode: () => void;
  handleEnableAiPickMode: () => void;
  handleSubmitAIPrompt: (
    prompt: string,
    selectedData?: string,
    modelId?: string | null
  ) => Promise<void>;
  isAILoading: boolean;
  isAIModalOpen: boolean;
  treeData: ParsedDOMTree | null;
  pendingReview?: AiReviewView | null;
  failure?: AiPickFailure | null;
  handleDiscardAiReview?: () => void;
  handleApplyAiReview?: (itemIds: readonly number[]) => Promise<void>;
}

export type AiPickControllerContext = UseAiPickControllerParams & {
  beginAiPickEnableSession: () => number;
  cancelActiveAiRequest: () => void;
  completeAiPickApply?: () => void;
  consumePreviousQuickEditSubmode?: () => AiPickPreviousQuickEditSubmode;
  invalidateAiPickEnableSession: () => void;
  isCurrentAiPickEnableSession: (epoch: number) => boolean;
  isAILoading: boolean;
  requestGate: AiSubmitRequestGate;
  resumeAiPickMode?: () => void;
  setIsAIModalOpen: (value: boolean) => void;
  setIsAILoading: (value: boolean) => void;
  setPreviousQuickEditSubmode?: (submode: AiPickPreviousQuickEditSubmode) => void;
  setTreeData: (tree: ParsedDOMTree | null) => void;
  treeData: ParsedDOMTree | null;
};
