import { useDesignReviewCssDrafts } from './css-drafts';
import { useCallback, useEffect, useRef } from 'react';
import type { PageStyleDeclaration } from '@sniptale/runtime-contracts/page-style';
import type { PageStyleSelectionSnapshot } from '../../../selection/design-review/snapshot';
import {
  createPageStyleValuesFromPatch,
  readPageStyleSelectionSnapshot,
} from '../../../selection/design-review/snapshot';
import type { PageStyleDeclarationValueMap } from '../../../selection/design-review/snapshot';
import { applyPageStylePatchWithHistory, flushPendingPageStyleHistory } from '../runtime/actions';

/** Routes page-tool edits through the existing mutation/history transaction. */
export function useDesignReviewTools(
  enabled: boolean,
  selection: PageStyleSelectionSnapshot | null,
  updateValues: (values: PageStyleDeclarationValueMap) => void
) {
  const cssDrafts = useDesignReviewCssDrafts(enabled);
  const selectedTarget = useRef(selection?.element ?? null);
  selectedTarget.current = selection?.element ?? null;
  const updateValuesRef = useRef(updateValues);
  updateValuesRef.current = updateValues;
  const deferredTarget = useRef<PageStyleSelectionSnapshot['element'] | null>(null);
  const gestureCancel = useRef<(() => boolean) | null>(null);
  const cancelGesture = useCallback(() => gestureCancel.current?.() ?? false, []);
  const registerGestureCancel = useCallback((cancel: () => boolean) => {
    gestureCancel.current = cancel;
    return () => {
      if (gestureCancel.current === cancel) gestureCancel.current = null;
    };
  }, []);
  const refreshSelection = useCallback((target: PageStyleSelectionSnapshot['element']) => {
    if (selectedTarget.current !== target || !target.isConnected) return;
    const next = readPageStyleSelectionSnapshot(target);
    if (next) updateValuesRef.current(createPageStyleValuesFromPatch(next.patch));
  }, []);
  const finish = useCallback(() => {
    const target = deferredTarget.current;
    deferredTarget.current = null;
    try {
      flushPendingPageStyleHistory();
    } finally {
      if (target) refreshSelection(target);
    }
  }, [refreshSelection]);
  useEffect(() => {
    if (!enabled) cancelGesture();
  }, [enabled, cancelGesture]);
  useEffect(
    () => () => {
      cancelGesture();
      finish();
    },
    [selection?.element, cancelGesture, finish]
  );
  return {
    cssDrafts,
    cancelGesture,
    registerGestureCancel,
    apply: async (declarations: PageStyleDeclaration[], deferCommit = false) => {
      if (!enabled || !selection?.element.isConnected) throw new Error('Unavailable review target');
      const deferredMove = Boolean(
        deferCommit && declarations.length === 1 && declarations[0]?.property === 'translate'
      );
      if (deferredMove) deferredTarget.current = selection.element;
      await applyPageStylePatchWithHistory({
        element: selection.element,
        patch: { declarations },
        deferCommit,
      });
      if (!deferredMove) refreshSelection(selection.element);
    },
    finish,
  };
}
