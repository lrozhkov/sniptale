import { clearAllSniptaleIds } from '../../../../../platform/frame';
import { translate } from '../../../../../../platform/i18n';
import { createLogger } from '@sniptale/platform/observability/logger';
import type { AIEditChange, ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { flashAppliedAiTargets } from '../../runtime/dom-apply/highlight';
import type { ResolvedAiChange } from '../../runtime/dom-apply/apply/resolved';
import { applyAiChangesWithHistory } from './history';
import type { AiPickControllerContext, AiPickFailure } from '../types';

const logger = createLogger({ namespace: 'ContentAiPickSubmit' });

type AiPickApplyContext = Pick<
  AiPickControllerContext,
  'completeAiPickApply' | 'requestGate' | 'setIsAIModalOpen' | 'setTreeData'
> &
  Partial<Pick<AiPickControllerContext, 'invalidateAiPickEnableSession' | 'setAiPickMode'>> & {
    setFailure?: (failure: AiPickFailure) => void;
  };

function showAiParseErrors(errors: string[]) {
  if (errors.length === 0) {
    return;
  }

  showToast(`${translate('content.toolbar.aiParseErrorsPrefix')} ${errors.join('; ')}`, 'warning');
}

function showAiNoChangesInfo() {
  showToast(translate('content.toolbar.aiNoChanges'), 'info');
}

function showAiApplyToast(appliedCount: number, notFoundCount: number) {
  if (notFoundCount > 0) {
    showToast(
      [
        translate('content.toolbar.aiAppliedWithMissingPrefix'),
        appliedCount,
        translate('content.toolbar.aiAppliedWithMissingMiddle'),
        notFoundCount,
      ].join(''),
      'warning'
    );
    return;
  }

  showToast(
    [
      translate('content.toolbar.aiAppliedSuccessPrefix'),
      appliedCount,
      translate('content.toolbar.aiAppliedSuccessSuffix'),
    ].join(''),
    'success'
  );
}

function collectConnectedTargets(targets: Element[]) {
  return targets.filter((target, index, allTargets) => {
    return target.isConnected && allTargets.indexOf(target) === index;
  });
}

export function applyAiResponseChanges(
  parsedResponse: { changes: AIEditChange[]; errors: string[] },
  treeData: ParsedDOMTree,
  context: AiPickApplyContext,
  requestId: number,
  boundTargets?: Array<ResolvedAiChange | null>
) {
  if (!context.requestGate.isCurrent(requestId)) return false;
  const { changes, errors } = parsedResponse;
  logger.debug('Parsed AI response', {
    changeCount: changes.length,
    parseErrorCount: errors.length,
  });

  if (errors.length > 0) {
    logger.warn('AI response contains parse errors', {
      parseErrorCount: errors.length,
    });
    showAiParseErrors(errors);
  }
  if (changes.length === 0) {
    showAiNoChangesInfo();
    return false;
  }

  const { appliedCount, notFoundCount, targets } = boundTargets
    ? applyAiChangesWithHistory(treeData, changes, boundTargets)
    : applyAiChangesWithHistory(treeData, changes);
  logger.debug('AI pick apply history result', {
    appliedCount,
    historyTargetsCount: targets.length,
    notFoundCount,
  });
  if (appliedCount === 0) {
    if (!context.setFailure) showAiApplyToast(appliedCount, notFoundCount);
    return false;
  }
  const highlightTargets = collectConnectedTargets(targets);
  clearAllSniptaleIds();
  if (context.completeAiPickApply) {
    context.completeAiPickApply();
  } else {
    context.invalidateAiPickEnableSession?.();
    context.setIsAIModalOpen(false);
    context.setTreeData(null);
    context.setAiPickMode?.(false);
  }
  showAiApplyToast(appliedCount, notFoundCount);
  if (highlightTargets.length > 0) {
    try {
      flashAppliedAiTargets(highlightTargets);
    } catch {
      logger.warn('Could not highlight applied AI changes');
    }
  }
  return true;
}
