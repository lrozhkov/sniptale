import {
  isPageStyleProperty,
  type PageStyleProperty,
} from '@sniptale/runtime-contracts/page-style';
import {
  applyPageStyleMutation,
  applyPageStyleMutationBatch,
  capturePageStyleMutationResidual,
  createPageStyleHistoryEffect,
} from '../../selection/design-review/style/mutation';
import type {
  CssDeclarationPriority,
  CssDeclarationRequest,
  PageStyleMutationBatch,
  PageStyleMutationElement,
} from '../../selection/design-review/style/types';
import {
  browserAnnotationSession,
  type BrowserAnnotationMutationFence,
  type BrowserDomAnnotationRecord,
} from '../../parser/page-preparation/annotations';
import {
  pagePreparationHistory,
  type PagePreparationHistoryDomEffect,
} from '../../parser/page-preparation/history';
import {
  resolveRecoveryLocator,
  createRecoveryLocator,
} from '../../parser/page-preparation/history/recovery-locators';
import {
  setDesignReviewTool,
  openDesignReviewTarget,
  dismissDesignReviewSelection,
} from '../../selection/design-review';
import { disableNavigationLock } from '../../selection/locker';
import { finalizeDesignReviewCommentDraft } from '../../overlay/design-review/session/comment-draft-finalization';
import {
  isPageStyleMutationElement,
  isPageStyleRestorationElement,
} from '../../selection/design-review/style/element';
import { deleteDesignReviewRecord } from '../../overlay/design-review/runtime/record';
import { flushPendingPageStyleHistory } from '../../overlay/design-review/runtime/actions';
import {
  findElementBySelector,
  findElementByCompositeSelector,
} from '../../platform/frame/selectors';
import {
  createReviewSessionRuntime,
  type DesignReviewClearRollbackResult,
  type DesignReviewClearTransaction,
} from './runtime';
import { DesignReviewSessionClient } from './client';
import { captureReviewPreview } from './preview';

/** Requires matching page and semantic evidence, including for a structural locator. */
export function resolveReviewTarget(record: BrowserDomAnnotationRecord): Element | null {
  if (record.evidence.pageUrl !== location.href) return null;
  const live = browserAnnotationSession.getLiveTarget(record.annotationId);
  const expected = [
    record.evidence.targetText,
    record.textChange?.before?.trim().slice(0, 500),
    record.textChange?.after?.trim().slice(0, 500),
  ];
  const expectedFrame =
    record.evidence.frame.kind === 'iframe'
      ? findElementBySelector(record.evidence.frame.selector)
      : null;
  if (record.evidence.frame.kind === 'iframe' && !expectedFrame) return null;
  const semantic =
    record.evidence.frame.kind === 'iframe'
      ? findElementByCompositeSelector({
          elementSelector: record.evidence.targetSelector,
          iframeSelector: record.evidence.frame.selector,
        })
      : findElementBySelector(record.evidence.targetSelector);
  const candidates = [live, semantic, resolveRecoveryLocator(record.evidence.locator)].filter(
    (candidate): candidate is Element => {
      if (!candidate?.isConnected) return false;
      if (record.evidence.frame.kind === 'top-document' && candidate.ownerDocument !== document)
        return false;
      if (
        record.evidence.frame.kind === 'iframe' &&
        candidate.ownerDocument.defaultView?.frameElement !== expectedFrame
      )
        return false;
      if (
        record.evidence.frame.kind === 'iframe' &&
        record.evidence.frame.url &&
        candidate.ownerDocument.location.href !== record.evidence.frame.url
      )
        return false;
      const text = candidate.textContent?.trim().slice(0, 500) ?? '';
      return (
        expected.includes(text) &&
        (!record.evidence.targetRole ||
          candidate.getAttribute('role') === record.evidence.targetRole)
      );
    }
  );
  const unique = new Set(candidates);
  return unique.size === 1 ? ([...unique][0] ?? null) : null;
}

let clearTransactionSequence = 0;

function normalizeDeclarationPriority(priority: string): CssDeclarationPriority {
  return priority === 'important' ? 'important' : '';
}

function createResetBatchForRecord(
  record: BrowserDomAnnotationRecord,
  target: PageStyleMutationElement
): PageStyleMutationBatch {
  return {
    declarations: record.propertyChanges
      .filter((change) => isPageStyleProperty(change.property))
      .map((change) => ({
        after: {
          priority: normalizeDeclarationPriority(change.before.priority),
          value: change.before.value,
        },
        afterPolicy: { source: 'inspector' },
        before: {
          priority: normalizeDeclarationPriority(change.after.priority),
          value: change.after.value,
        },
        beforePolicy: { source: 'inspector' },
        order: change.order,
        property: change.property as PageStyleProperty,
      })),
    target,
  };
}

function createAggregateRecoveryHistoryEffect(
  effects: readonly PagePreparationHistoryDomEffect[]
): PagePreparationHistoryDomEffect {
  if (effects.length === 1) return effects[0]!;
  return {
    targets: effects.flatMap((effect) => effect.targets ?? []),
    hasChanges: effects.some((effect) => effect.hasChanges),
    recoveryOnly: true,
    apply: (direction) => {
      if (direction !== 'undo') {
        return { failures: ['recovery-redo-disabled'], success: false };
      }
      const failures: string[] = [];
      const remaining: PagePreparationHistoryDomEffect[] = [];
      for (const effect of effects) {
        const result = effect.apply('undo');
        if (!result.success) {
          for (const failure of result.failures) {
            if (!failures.includes(failure)) failures.push(failure);
          }
          if (result.recovery) {
            remaining.push(result.recovery.effect);
          } else {
            remaining.push(effect);
          }
        }
      }
      if (remaining.length === 0 && failures.length === 0) {
        return { failures: [], success: true };
      }
      return {
        failures: failures.length > 0 ? failures : ['recovery-failed'],
        ...(remaining.length > 0
          ? { recovery: { effect: createAggregateRecoveryHistoryEffect(remaining) } }
          : {}),
        success: false,
      };
    },
  };
}

function createBatchPageStyleHistoryEffect(
  batches: readonly PageStyleMutationBatch[]
): PagePreparationHistoryDomEffect | null {
  if (batches.length === 0) return null;
  if (batches.length === 1) return createPageStyleHistoryEffect(batches[0]!);
  const items = batches.map((batch) => ({
    batch,
    effect: createPageStyleHistoryEffect(batch),
  }));
  return {
    targets: batches.map((batch) => batch.target),
    hasChanges: items.some((item) => item.effect.hasChanges),
    apply: (direction) => {
      const ordered = direction === 'undo' ? [...items].reverse() : items;
      const applied: Array<{
        batch: PageStyleMutationBatch;
        effect: PagePreparationHistoryDomEffect;
      }> = [];
      const sourceSide = direction === 'undo' ? 'after' : 'before';
      for (const item of ordered) {
        const result = item.effect.apply(direction);
        if (!result.success) {
          const failures = [...result.failures];
          const residualEffects: PagePreparationHistoryDomEffect[] = [];
          if (result.recovery) {
            residualEffects.push(result.recovery.effect);
          }
          const inverse = direction === 'undo' ? 'redo' : 'undo';
          for (const done of [...applied].reverse()) {
            const compensation = done.effect.apply(inverse);
            if (!compensation.success) {
              if (!failures.includes('rollback-failed')) {
                failures.push('rollback-failed');
              }
              for (const failure of compensation.failures) {
                if (!failures.includes(failure)) failures.push(failure);
              }
              if (compensation.recovery) {
                residualEffects.push(compensation.recovery.effect);
              } else {
                const residual = capturePageStyleMutationResidual(done.batch, sourceSide);
                if (residual.declarations.length > 0) {
                  residualEffects.push(
                    createPageStyleHistoryEffect(residual, { recoveryOnly: true })
                  );
                }
              }
            }
          }
          return {
            failures,
            ...(residualEffects.length > 0
              ? { recovery: { effect: createAggregateRecoveryHistoryEffect(residualEffects) } }
              : {}),
            success: false,
          };
        }
        applied.push(item);
      }
      return { failures: [], success: true };
    },
  };
}

function captureClearResidualBatch(batch: PageStyleMutationBatch): PageStyleMutationBatch {
  if (!batch.target.isConnected) {
    return { declarations: [], target: batch.target };
  }
  const residual = capturePageStyleMutationResidual(batch, 'before');
  if (residual.declarations.length === 0) return residual;
  const expectedAfterByProperty = new Map(
    batch.declarations.map((delta) => [delta.property, delta.after])
  );
  return {
    target: residual.target,
    declarations: residual.declarations.filter((delta) => {
      const clearAfter = expectedAfterByProperty.get(delta.property);
      return (
        clearAfter !== undefined &&
        delta.after.value === clearAfter.value &&
        delta.after.priority === clearAfter.priority
      );
    }),
  };
}

/**
 * Prepares and applies local CSS/annotation clear inside an open exclusive history
 * transaction and design-review mutation fence. Callers must `commit()` after
 * persistence ack, `rollback()` on pre-ack failure, or `abandon()` if the page/history
 * epoch was invalidated after ack.
 */
export function beginLocalDesignReviewClear(): DesignReviewClearTransaction {
  finalizeDesignReviewCommentDraft();
  flushPendingPageStyleHistory();

  if (pagePreparationHistory.isApplying()) {
    throw new Error('Design Review clear is unavailable while history is applying');
  }
  if (
    pagePreparationHistory.isTransactionFenced() ||
    browserAnnotationSession.isDesignReviewMutationFenced()
  ) {
    throw new Error('Design Review clear is already pending');
  }

  const snapshot = browserAnnotationSession.captureSnapshot();
  const reviewRecords = snapshot.domRecords.filter(
    (record) =>
      Boolean(record.comment || record.designReview?.action || record.propertyChanges.length > 0) ||
      record.markerNumber !== undefined
  );
  if (reviewRecords.length === 0 && snapshot.nextMarkerNumber === 1) {
    dismissDesignReviewSelection();
    const fence = browserAnnotationSession.acquireDesignReviewMutationFence();
    let noopSettled = false;
    const releaseNoop = () => {
      if (noopSettled) return;
      noopSettled = true;
      fence?.release();
    };
    return {
      abandon: releaseNoop,
      commit: releaseNoop,
      rollback(): DesignReviewClearRollbackResult {
        releaseNoop();
        return { cssFailures: [], sessionRolledBack: true };
      },
    };
  }

  const resetBatches: PageStyleMutationBatch[] = [];
  for (const record of reviewRecords) {
    if (record.propertyChanges.length === 0) continue;
    const target = browserAnnotationSession.getLiveTarget(record.annotationId);
    if (!target?.isConnected || !isPageStyleRestorationElement(target)) continue;
    const batch = createResetBatchForRecord(record, target);
    if (batch.declarations.length > 0) {
      resetBatches.push(batch);
    }
  }

  const rollbackPoint = browserAnnotationSession.captureFailedMutationRollbackPoint();
  clearTransactionSequence += 1;
  const transactionId = `design-review-clear:${Date.now()}:${clearTransactionSequence}`;
  const hasHistoryTransaction = pagePreparationHistory.beginTransaction(
    transactionId,
    null,
    'design-review',
    { exclusive: true }
  );
  let historyInvalidated = false;
  let unsubscribeHistoryClear: (() => void) | null = hasHistoryTransaction
    ? pagePreparationHistory.subscribeToClear(() => {
        historyInvalidated = true;
      })
    : null;
  let annotationFence: BrowserAnnotationMutationFence | null = null;

  const cleanupLifecycle = (): void => {
    unsubscribeHistoryClear?.();
    unsubscribeHistoryClear = null;
    annotationFence?.release();
    annotationFence = null;
  };

  const appliedBatches: PageStyleMutationBatch[] = [];
  let settled = false;
  const performRollback = (
    failedBatch?: PageStyleMutationBatch
  ): DesignReviewClearRollbackResult => {
    cleanupLifecycle();
    if (hasHistoryTransaction && !historyInvalidated) {
      pagePreparationHistory.cancelTransaction(transactionId);
    }
    const cssFailures: string[] = [];
    const residualEffects: PagePreparationHistoryDomEffect[] = [];
    if (failedBatch) {
      const residual = captureClearResidualBatch(failedBatch);
      if (residual.declarations.length > 0) {
        residualEffects.push(createPageStyleHistoryEffect(residual, { recoveryOnly: true }));
      }
    }
    for (const batch of [...appliedBatches].reverse()) {
      const styleRollback = applyPageStyleMutationBatch(batch, 'undo');
      if (!styleRollback.success) {
        cssFailures.push(
          ...styleRollback.failures.map((failure) => `CSS compensation: ${failure}`)
        );
        const residual = captureClearResidualBatch(batch);
        if (residual.declarations.length > 0) {
          residualEffects.push(createPageStyleHistoryEffect(residual, { recoveryOnly: true }));
        }
      }
    }
    const sessionRolledBack = browserAnnotationSession.rollbackFailedMutation(rollbackPoint);
    if (residualEffects.length > 0 && hasHistoryTransaction && !historyInvalidated) {
      const recoveryEffect = createAggregateRecoveryHistoryEffect(residualEffects);
      pagePreparationHistory.commitEntry({
        domEffect: recoveryEffect,
        scope: 'design-review',
      });
    }
    return { cssFailures, sessionRolledBack };
  };

  let failedBatch: PageStyleMutationBatch | undefined;
  try {
    for (const batch of resetBatches) {
      const result = applyPageStyleMutationBatch(batch, 'redo');
      if (!result.success) {
        failedBatch = batch;
        throw new Error(`Design Review clear failed: ${result.failures.join(', ')}`);
      }
      appliedBatches.push(batch);
    }

    browserAnnotationSession.clearAllDesignReview();
    if (hasHistoryTransaction && !pagePreparationHistory.stageTransaction(transactionId)) {
      throw new Error('Design Review clear history transaction could not be staged');
    }
    annotationFence = browserAnnotationSession.acquireDesignReviewMutationFence();
  } catch (error) {
    settled = true;
    const rollback = performRollback(failedBatch);
    const failures = [...rollback.cssFailures];
    if (!rollback.sessionRolledBack) {
      failures.push('Design Review session compensation was refused');
    }
    if (failures.length > 0) {
      throw new Error(`Design Review clear rollback failed: ${failures.join(', ')}`, {
        cause: error,
      });
    }
    throw error;
  }

  dismissDesignReviewSelection();

  return {
    abandon() {
      if (settled) return;
      settled = true;
      const wasInvalidated = historyInvalidated;
      cleanupLifecycle();
      if (hasHistoryTransaction && !wasInvalidated) {
        pagePreparationHistory.cancelTransaction(transactionId);
      }
    },
    commit() {
      if (settled) return;
      if (hasHistoryTransaction && !historyInvalidated) {
        const effect = createBatchPageStyleHistoryEffect(appliedBatches);
        if (!pagePreparationHistory.commitTransaction(transactionId, null, effect)) {
          throw new Error('Design Review clear history transaction could not be committed');
        }
      }
      settled = true;
      cleanupLifecycle();
    },
    rollback(): DesignReviewClearRollbackResult {
      if (settled) {
        return { cssFailures: [], sessionRolledBack: true };
      }
      settled = true;
      return performRollback();
    },
  };
}

/**
 * Atomically clears all design-review feedback on the current document in one
 * history transaction and one annotation-session publish, restoring CSS on live
 * targets while preserving frames and non-review annotations. Also serves as
 * the local fallback when no background review session runtime is active.
 */
export function clearLocalDesignReviewFeedback(): void {
  const transaction = beginLocalDesignReviewClear();
  try {
    transaction.commit();
  } catch (error) {
    const rollback = transaction.rollback();
    const failures = [...rollback.cssFailures];
    if (!rollback.sessionRolledBack) {
      failures.push('Design Review session compensation was refused');
    }
    if (failures.length > 0) {
      throw new Error(`Design Review clear rollback failed: ${failures.join(', ')}`, {
        cause: error,
      });
    }
    throw error;
  }
}

/** Composes native page effects with one document-bound review client. */
export function createDocumentReviewSession(enableReview: (enabled: boolean) => void) {
  const client = new DesignReviewSessionClient();
  const review = createReviewSessionRuntime({
    request: (message) => client.request(message),
    connected: client.isConnected,
    annotations: {
      ...browserAnnotationSession,
      captureSnapshot() {
        const snapshot = browserAnnotationSession.captureSnapshot();
        for (const record of snapshot.domRecords) {
          const target = browserAnnotationSession.getLiveTarget(record.annotationId);
          if (target?.isConnected) record.evidence.locator = createRecoveryLocator(target);
        }
        return snapshot;
      },
    },
    pageUrl: () => location.href,
    pageTitle: () => document.title.slice(0, 2048),
    resolve: resolveReviewTarget,
    openTarget: (target) =>
      setDesignReviewTool('comment') && openDesignReviewTarget(target, 'feedback'),
    navigate: (url) => location.assign(url),
    restoreTarget: (record, target) => {
      if (!isPageStyleMutationElement(target)) return;
      const declarations: CssDeclarationRequest[] = [];
      for (const change of record.propertyChanges) {
        if (!isPageStyleProperty(change.property)) return;
        const value = target.style.getPropertyValue(change.property);
        const priority = target.style.getPropertyPriority(change.property);
        if (value === change.after.value && priority === change.after.priority) continue;
        if (value !== change.before.value || priority !== change.before.priority) return;
        declarations.push({
          property: change.property,
          value: change.after.value,
          priority: change.after.priority,
          source: 'inspector',
        });
      }
      if (
        declarations.length &&
        applyPageStyleMutation({ target, declarations }).status !== 'applied'
      )
        return;
      if (
        record.textChange &&
        target.childElementCount === 0 &&
        target.textContent === record.textChange.before
      )
        target.textContent = record.textChange.after;
    },
    removeTarget: (target) => {
      if (isPageStyleRestorationElement(target)) deleteDesignReviewRecord(target);
      dismissDesignReviewSelection();
    },
    clearTargets: async () => beginLocalDesignReviewClear(),
    capture: (entry, source) => captureReviewPreview(entry, source, resolveReviewTarget),
    restoreMode: (value) => {
      enableReview(value.enabled);
      if (!value.enabled) return;
      setDesignReviewTool(value.tool);
      if (value.tool === 'navigate') disableNavigationLock();
    },
  });
  return { review, client };
}
