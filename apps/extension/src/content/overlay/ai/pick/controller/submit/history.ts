import type { AIEditChange, ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import {
  applyResolvedAiChanges,
  collectResolvedAiHistoryTargets,
  resolveAiChanges,
  type ResolvedAiChange,
} from '../../runtime/dom-apply/apply/resolved';
import {
  captureDomStateMap,
  createDomMutationBatch,
  pagePreparationHistory,
} from '../../../../../parser/page-preparation/history';

interface AiHistoryApplyResult {
  appliedCount: number;
  notFoundCount: number;
  targets: Element[];
}

export function applyAiChangesWithHistory(
  treeData: ParsedDOMTree,
  changes: AIEditChange[],
  boundTargets?: Array<ResolvedAiChange | null>
) {
  const historyTransactionKey = `ai-apply:${Date.now()}`;
  const resolved = boundTargets ?? resolveAiChanges(treeData, changes);
  const targets = collectResolvedAiHistoryTargets(resolved);
  const beforeStates = captureDomStateMap(targets);

  pagePreparationHistory.beginTransaction(historyTransactionKey, null, 'content-editing');
  try {
    const result = applyResolvedAiChanges(resolved);
    pagePreparationHistory.commitTransaction(
      historyTransactionKey,
      createDomMutationBatch(targets, beforeStates)
    );

    return {
      ...result,
      targets,
    } satisfies AiHistoryApplyResult;
  } catch (error) {
    pagePreparationHistory.cancelTransaction(historyTransactionKey);
    throw error;
  }
}
