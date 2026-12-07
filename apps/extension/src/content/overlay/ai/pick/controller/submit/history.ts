import type { AIEditChange, ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import {
  applyResolvedAiChanges,
  collectResolvedAiHistoryTargets,
  resolveAiChanges,
  type ResolvedAiChange,
} from '../../runtime/dom-apply/apply/resolved';
import {
  canReplayDomHistoryMarkupLosslessly,
  captureDomStateMap,
  createDomMutationBatch,
  pagePreparationHistory,
} from '../../../../../parser/page-preparation/history';

import { createAiApplyCompensation } from './history-compensation';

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
  const historyTransactionKey = `ai-apply:${crypto.randomUUID()}`;
  const resolved = boundTargets ?? resolveAiChanges(treeData, changes);
  const targets = collectResolvedAiHistoryTargets(resolved);
  if (!pagePreparationHistory.beginTransaction(historyTransactionKey, null, 'content-editing')) {
    throw new Error('AI apply history transaction was refused');
  }

  let compensation: ReturnType<typeof createAiApplyCompensation> | null = null;
  try {
    const beforeStates = captureDomStateMap(targets);
    compensation = createAiApplyCompensation(targets);
    let result: ReturnType<typeof applyResolvedAiChanges>;
    try {
      result = applyResolvedAiChanges(resolved);
    } finally {
      compensation.finish();
    }
    const batch = createDomMutationBatch(targets, beforeStates);
    // Only actual changed HTML needs replay admission. A skipped complex cell or
    // unchanged field must not prevent an independent safe replacement.
    if (
      batch.patches.some(
        ({ before, after }) =>
          before.html !== after.html &&
          (!canReplayDomHistoryMarkupLosslessly(before.html) ||
            !canReplayDomHistoryMarkupLosslessly(after.html))
      )
    ) {
      throw new Error('AI apply contains markup that history cannot restore losslessly');
    }
    if (!pagePreparationHistory.commitTransaction(historyTransactionKey, batch)) {
      throw new Error('AI apply history commit was refused');
    }

    return {
      ...result,
      targets,
    } satisfies AiHistoryApplyResult;
  } catch (error) {
    const restored = compensation?.rollback() ?? true;
    pagePreparationHistory.cancelTransaction(historyTransactionKey);
    if (!restored) throw new Error('AI apply compensation was incomplete', { cause: error });
    throw error;
  }
}
