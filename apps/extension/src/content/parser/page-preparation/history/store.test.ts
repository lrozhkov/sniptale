// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { createPagePreparationHistoryStore } from './store';
import { captureDomStateMap, createDomMutationBatch, hydrateFrameSessionSnapshot } from '.';
import type { FrameSessionSnapshot, PagePreparationSessionSnapshot } from './types';
import { DEFAULT_BORDER_PRESET } from '../../../../features/highlighter/style/defaults';

function createFrameSnapshot(label: string): FrameSessionSnapshot {
  return {
    frames: [
      {
        height: 40,
        id: `frame-${label}`,
        linkedElementSelector: `#${label}`,
        width: 80,
        x: label.charCodeAt(0),
        y: 10,
      } as FrameSessionSnapshot['frames'][number],
    ],
    globalEffectMode: 'border',
    globalStepBadgeSettings: { autoMode: true },
    sessionBorderPreset: DEFAULT_BORDER_PRESET,
    sessionBlurSettings: { amount: 8, blurType: 'gaussian', showBorder: true },
    sessionCalloutStyle: null,
    sessionFocusSettings: { opacity: 0.5, showBorder: false },
    sessionStepBadgeTemplate: null,
    stepBadgeOrder: [[`frame-${label}`, 0]],
  };
}

function createSnapshot(label: string): PagePreparationSessionSnapshot {
  return {
    annotations: {
      domRecords: [],
      frameOrders: [],
      nextAnnotationId: 1,
      nextMarkerNumber: 1,
      nextCreationOrder: 1,
      schemaVersion: 1,
    },
    frameSession: createFrameSnapshot(label),
  };
}

function cloneSnapshot(snapshot: PagePreparationSessionSnapshot): PagePreparationSessionSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as PagePreparationSessionSnapshot;
}

function getRequiredValue<T>(value: T | null | undefined, label: string): T {
  expect(value, label).toBeDefined();
  return value as T;
}

function createSnapshotBridge(initialSnapshot = createSnapshot('a')) {
  let current = initialSnapshot;
  const store = createPagePreparationHistoryStore();

  store.registerBridge({
    applySnapshot: (snapshot) => {
      current = cloneSnapshot(snapshot);
    },
    captureSnapshot: () => cloneSnapshot(current),
  });

  return {
    getCurrentSnapshot: () => current,
    setCurrentSnapshot: (snapshot: PagePreparationSessionSnapshot) => {
      current = cloneSnapshot(snapshot);
    },
    store,
  };
}

function verifyCommitUndoRedoOrder() {
  const bridge = createSnapshotBridge();
  const snapshotA = cloneSnapshot(bridge.getCurrentSnapshot());
  const snapshotB = createSnapshot('b');
  const snapshotC = createSnapshot('c');
  const snapshotD = createSnapshot('d');

  bridge.setCurrentSnapshot(snapshotB);
  bridge.store.commitEntry({ after: snapshotB, before: snapshotA });
  bridge.setCurrentSnapshot(snapshotC);
  bridge.store.commitEntry({ after: snapshotC, before: snapshotB });

  expect(bridge.store.getState()).toMatchObject({ canRedo: false, canUndo: true });

  bridge.store.undo();
  expect(bridge.getCurrentSnapshot().frameSession.frames[0]?.id).toBe('frame-b');
  expect(bridge.store.getState()).toMatchObject({ canRedo: true, canUndo: true });

  bridge.store.redo();
  expect(bridge.getCurrentSnapshot().frameSession.frames[0]?.id).toBe('frame-c');

  bridge.store.undo();
  bridge.setCurrentSnapshot(snapshotD);
  bridge.store.commitEntry({ after: snapshotD, before: snapshotB });

  expect(bridge.store.getState()).toMatchObject({ canRedo: false, canUndo: true });

  bridge.store.redo();
  expect(bridge.getCurrentSnapshot().frameSession.frames[0]?.id).toBe('frame-d');
}

function verifyApplyGuard() {
  const store = createPagePreparationHistoryStore();
  let current = createSnapshot('a');

  store.registerBridge({
    applySnapshot: (snapshot) => {
      current = cloneSnapshot(snapshot);
      store.commitEntry({
        after: createSnapshot('ignored-after'),
        before: createSnapshot('ignored-before'),
      });
    },
    captureSnapshot: () => cloneSnapshot(current),
  });

  const snapshotA = cloneSnapshot(current);
  const snapshotB = createSnapshot('b');

  current = cloneSnapshot(snapshotB);
  store.commitEntry({ after: snapshotB, before: snapshotA });
  store.undo();

  expect(current.frameSession.frames[0]?.id).toBe('frame-a');
  expect(store.getState()).toMatchObject({ canRedo: true, canUndo: false });

  store.redo();
  expect(current.frameSession.frames[0]?.id).toBe('frame-b');
  expect(store.getState()).toMatchObject({ canRedo: false, canUndo: true });
}

function verifyGroupedDomMutationReplay() {
  const bridge = createSnapshotBridge();
  const target = document.createElement('div');
  target.id = 'history-target';
  target.textContent = 'before';
  document.body.append(target);

  bridge.store.beginTransaction('ai-batch');
  const beforeStates = captureDomStateMap([target]);

  target.textContent = 'after';
  bridge.setCurrentSnapshot(createSnapshot('b'));
  bridge.store.commitTransaction('ai-batch', createDomMutationBatch([target], beforeStates));

  expect(target.textContent).toBe('after');

  bridge.store.undo();
  expect(target.textContent).toBe('before');

  bridge.store.redo();
  expect(target.textContent).toBe('after');
}

function verifyDetachedOverlayFallback() {
  const snapshot = createSnapshot('x');
  const firstFrame = getRequiredValue(snapshot.frameSession.frames[0], 'snapshot frame');
  snapshot.frameSession.frames[0] = {
    ...firstFrame,
    linkedElementSelector: '#missing-element',
  };

  const querySelector = vi.spyOn(document, 'querySelector');
  const querySelectorAll = vi.spyOn(document, 'querySelectorAll');
  const hydrated = hydrateFrameSessionSnapshot(snapshot.frameSession);

  expect(hydrated.frames).toHaveLength(1);
  expect(hydrated.frames[0]?.id).toBe('frame-x');
  expect(hydrated.frames[0]?.linkedElementSelector).toBe('#missing-element');
  expect(querySelector).not.toHaveBeenCalled();
  expect(querySelectorAll).not.toHaveBeenCalled();
}

function verifyEquivalentSnapshotCommitIsSkipped() {
  const bridge = createSnapshotBridge();
  const snapshot = cloneSnapshot(bridge.getCurrentSnapshot());

  bridge.store.commitEntry({
    after: cloneSnapshot(snapshot),
    before: cloneSnapshot(snapshot),
  });

  expect(bridge.store.getState()).toMatchObject({ canRedo: false, canUndo: false });
}

function verifyInterleavedDeferredCommitUndoRedoTimeline() {
  const bridge = createSnapshotBridge();
  const snapshotA = cloneSnapshot(bridge.getCurrentSnapshot());
  const snapshotB = createSnapshot('b');
  const snapshotC = createSnapshot('c');
  const snapshotD = createSnapshot('d');

  bridge.store.beginTransaction('outer');
  bridge.setCurrentSnapshot(snapshotB);
  const deferredCommitId = bridge.store.beginDeferredCommit();

  expect(deferredCommitId).not.toBeNull();

  bridge.setCurrentSnapshot(snapshotC);
  bridge.store.commitTransaction('outer');
  bridge.setCurrentSnapshot(snapshotD);
  bridge.store.finalizeDeferredCommit(deferredCommitId!);

  expect(bridge.store.hasOpenTransactions()).toBe(false);
  expect(bridge.store.getState()).toMatchObject({ canRedo: false, canUndo: true });

  bridge.store.undo();
  expect(bridge.getCurrentSnapshot().frameSession.frames[0]?.id).toBe('frame-b');

  bridge.store.undo();
  expect(bridge.getCurrentSnapshot().frameSession.frames[0]?.id).toBe(
    snapshotA.frameSession.frames[0]?.id
  );

  bridge.store.redo();
  expect(bridge.getCurrentSnapshot().frameSession.frames[0]?.id).toBe('frame-c');

  bridge.store.redo();
  expect(bridge.getCurrentSnapshot().frameSession.frames[0]?.id).toBe('frame-d');

  bridge.store.undo();
  expect(bridge.getCurrentSnapshot().frameSession.frames[0]?.id).toBe('frame-b');

  bridge.store.redo();
  expect(bridge.getCurrentSnapshot().frameSession.frames[0]?.id).toBe('frame-d');
}

function verifyHostElementAttributesAreRestored() {
  const bridge = createSnapshotBridge();
  const target = document.createElement('div');
  target.id = 'history-attributes-target';
  target.className = 'before';
  target.setAttribute('title', 'Before');
  target.textContent = 'before';
  document.body.append(target);

  bridge.store.beginTransaction('attribute-batch');
  const beforeStates = captureDomStateMap([target]);

  target.className = 'after';
  target.setAttribute('title', 'After');
  target.textContent = 'after';
  bridge.setCurrentSnapshot(createSnapshot('b'));
  bridge.store.commitTransaction('attribute-batch', createDomMutationBatch([target], beforeStates));

  bridge.store.undo();
  expect(target.className).toBe('before');
  expect(target.getAttribute('title')).toBe('Before');

  bridge.store.redo();
  expect(target.className).toBe('after');
  expect(target.getAttribute('title')).toBe('After');
}

function verifyUndoRollbackOnSnapshotFailure() {
  const bridge = createSnapshotBridge();
  const target = document.createElement('div');
  target.id = 'history-rollback-target';
  target.textContent = 'before';
  document.body.append(target);

  bridge.store.beginTransaction('rollback-batch');
  const beforeStates = captureDomStateMap([target]);

  target.textContent = 'after';
  bridge.setCurrentSnapshot(createSnapshot('b'));
  bridge.store.commitTransaction('rollback-batch', createDomMutationBatch([target], beforeStates));

  let applyCount = 0;
  bridge.store.registerBridge({
    applySnapshot: (snapshot) => {
      applyCount += 1;
      bridge.setCurrentSnapshot(snapshot);
      if (applyCount === 1) {
        throw new Error('bridge failed');
      }
    },
    captureSnapshot: () => cloneSnapshot(bridge.getCurrentSnapshot()),
  });

  bridge.store.undo();

  expect(target.textContent).toBe('after');
  expect(applyCount).toBe(2);
  expect(bridge.getCurrentSnapshot().frameSession.frames[0]?.id).toBe('frame-b');
  expect(bridge.store.getState()).toMatchObject({ canRedo: false, canUndo: true });
}

function verifyUndoSkipsMissingDomTargets() {
  const bridge = createSnapshotBridge();
  const target = document.createElement('div');
  target.id = 'history-missing-target';
  target.textContent = 'before';
  document.body.append(target);

  bridge.store.beginTransaction('missing-target-batch');
  const beforeStates = captureDomStateMap([target]);

  target.textContent = 'after';
  bridge.setCurrentSnapshot(createSnapshot('b'));
  bridge.store.commitTransaction(
    'missing-target-batch',
    createDomMutationBatch([target], beforeStates)
  );

  target.remove();
  bridge.store.undo();

  expect(bridge.store.getState()).toMatchObject({ canRedo: false, canUndo: true });
}

describe('pagePreparationHistory store', () => {
  it('notifies the registered runtime when history identity is retired', () => {
    const store = createPagePreparationHistoryStore();
    const onHistoryCleared = vi.fn();
    store.registerBridge({
      applySnapshot: vi.fn(),
      captureSnapshot: () => createSnapshot('a'),
      onHistoryCleared,
    });

    store.clear();

    expect(onHistoryCleared).toHaveBeenCalledTimes(1);
  });

  it('notifies owner-scoped clear subscribers until they unsubscribe', () => {
    const store = createPagePreparationHistoryStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribeToClear(listener);

    store.clear();
    unsubscribe();
    store.clear();

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('retires frame identities that become unreachable on a divergent redo branch', () => {
    const store = createPagePreparationHistoryStore();
    let current = createSnapshot('a');
    const onHistoryReachabilityChanged = vi.fn();
    store.registerBridge({
      applySnapshot: (snapshot) => {
        current = cloneSnapshot(snapshot);
      },
      captureSnapshot: () => cloneSnapshot(current),
      onHistoryReachabilityChanged,
    });
    const snapshotA = cloneSnapshot(current);
    const snapshotB = createSnapshot('b');
    current = snapshotB;
    store.commitEntry({ before: snapshotA, after: snapshotB });
    store.undo();

    expect(onHistoryReachabilityChanged).toHaveBeenLastCalledWith(['frame-a', 'frame-b']);

    const snapshotC = createSnapshot('c');
    current = snapshotC;
    store.commitEntry({ before: snapshotA, after: snapshotC });

    expect(onHistoryReachabilityChanged).toHaveBeenLastCalledWith(['frame-a', 'frame-c']);
  });

  it('keeps identities reachable from open boundaries and past or future snapshots', () => {
    const store = createPagePreparationHistoryStore();
    let current = createSnapshot('a');
    const onHistoryReachabilityChanged = vi.fn();
    store.registerBridge({
      applySnapshot: (snapshot) => {
        current = cloneSnapshot(snapshot);
      },
      captureSnapshot: () => cloneSnapshot(current),
      onHistoryReachabilityChanged,
    });
    store.beginTransaction('edit');
    current = createSnapshot('b');
    const deferredId = store.beginDeferredCommit();
    current = createSnapshot('c');

    store.cancelDeferredCommit(deferredId!);

    expect(onHistoryReachabilityChanged).toHaveBeenLastCalledWith(['frame-a', 'frame-c']);
    store.commitTransaction('edit');
    store.undo();
    expect(onHistoryReachabilityChanged).toHaveBeenLastCalledWith(['frame-a', 'frame-c']);
  });
  it('tracks commit, undo, redo, and clears redo after a new branch', verifyCommitUndoRedoOrder);
  it('detects changed open snapshots and flushes deferred frame work once', () => {
    const bridge = createSnapshotBridge();
    expect(bridge.store.hasPendingSnapshotChanges()).toBe(false);
    const id = bridge.store.beginDeferredCommit();
    expect(bridge.store.hasPendingSnapshotChanges()).toBe(false);
    bridge.setCurrentSnapshot(createSnapshot('b'));
    expect(bridge.store.hasPendingSnapshotChanges()).toBe(true);
    bridge.store.flushDeferredCommits();
    expect(bridge.store.getState().canUndo).toBe(true);
    expect(bridge.store.hasPendingSnapshotChanges()).toBe(false);
    bridge.store.finalizeDeferredCommit(id!);
    bridge.store.undo();
    expect(bridge.getCurrentSnapshot().frameSession.frames[0]?.id).toBe('frame-a');
    expect(bridge.store.getState().canUndo).toBe(false);
  });
  it('distinguishes an unchanged open editor from an applied pending edit', () => {
    const bridge = createSnapshotBridge();
    bridge.store.beginTransaction('design-review');
    expect(bridge.store.hasPendingSnapshotChanges()).toBe(false);
    bridge.setCurrentSnapshot(createSnapshot('b'));
    expect(bridge.store.hasPendingSnapshotChanges()).toBe(true);
    bridge.store.commitTransaction('design-review');
    expect(bridge.store.hasPendingSnapshotChanges()).toBe(false);
    expect(bridge.store.getState().canUndo).toBe(true);
  });
  it('does not record nested commits while an undo or redo apply is in progress', verifyApplyGuard);
  it(
    'groups DOM mutations into a single transaction and replays them on undo and redo',
    verifyGroupedDomMutationReplay
  );
  it(
    'restores frames as detached overlays when linked element locators are missing',
    verifyDetachedOverlayFallback
  );
  it(
    'skips no-op commits when equivalent snapshots are provided by value rather than reference',
    verifyEquivalentSnapshotCommitIsSkipped
  );
  it(
    'replays deferred commits and transaction entries in a stable undo redo timeline',
    verifyInterleavedDeferredCommitUndoRedoTimeline
  );
  it(
    'restores host element attributes during grouped DOM history replay',
    verifyHostElementAttributesAreRestored
  );
  it(
    'rolls back DOM history changes when snapshot restoration fails',
    verifyUndoRollbackOnSnapshotFailure
  );
  it(
    'keeps undo state stable when DOM history targets are missing',
    verifyUndoSkipsMissingDomTargets
  );
  it('stages a transaction snapshot before later mutations and preserves prior undo on cancel', () => {
    const createDesignReviewSnapshot = (
      comment: string | null
    ): PagePreparationSessionSnapshot => ({
      annotations: {
        domRecords:
          comment === null
            ? []
            : [
                {
                  annotationId: 1,
                  creationOrder: 1,
                  comment,
                  markerNumber: 1,
                  propertyChanges: [],
                  evidence: {
                    fileLabel: 'browser:button',
                    frame: { kind: 'top-document' },
                    locator: '#review-target',
                    nodePosition: { x: 10, y: 20 },
                    pageUrl: 'https://example.test/review',
                    targetPath: 'button#review-target',
                    targetSelector: 'button#review-target',
                    targetText: 'Continue',
                    viewport: { width: 1280, height: 720 },
                  },
                },
              ],
        frameOrders: [],
        nextAnnotationId: comment === null ? 1 : 2,
        nextMarkerNumber: comment === null ? 1 : 2,
        nextCreationOrder: comment === null ? 1 : 2,
        schemaVersion: 1,
      },
      frameSession: createFrameSnapshot('a'),
    });

    const snapshotA = createDesignReviewSnapshot('Comment A');
    const snapshotB = createDesignReviewSnapshot('Comment B');
    const snapshotC = createDesignReviewSnapshot(null);
    const snapshotD = createDesignReviewSnapshot('Comment D');
    const bridge = createSnapshotBridge(snapshotA);

    bridge.setCurrentSnapshot(snapshotB);
    expect(
      bridge.store.commitEntry({ after: snapshotB, before: snapshotA, scope: 'design-review' })
    ).toBe(true);
    expect(bridge.store.getState('page-editing')).toMatchObject({ canUndo: true, canRedo: false });

    // Cancel after staging leaves prior undo entry intact without adding a spurious entry.
    expect(bridge.store.beginTransaction('clear-cancel', null, 'design-review')).toBe(true);
    bridge.setCurrentSnapshot(snapshotC);
    expect(bridge.store.stageTransaction('clear-cancel')).toBe(true);
    bridge.store.cancelTransaction('clear-cancel');
    bridge.setCurrentSnapshot(snapshotB);
    expect(bridge.store.getState('page-editing')).toMatchObject({ canUndo: true, canRedo: false });
    bridge.store.undo('page-editing');
    expect(bridge.getCurrentSnapshot().annotations.domRecords[0]?.comment).toBe('Comment A');
    bridge.store.redo('page-editing');
    expect(bridge.getCurrentSnapshot().annotations.domRecords[0]?.comment).toBe('Comment B');

    // Commit after staging uses the staged snapshot rather than a later intervening mutation.
    expect(bridge.store.beginTransaction('clear-commit', null, 'design-review')).toBe(true);
    bridge.setCurrentSnapshot(snapshotC);
    expect(bridge.store.stageTransaction('clear-commit')).toBe(true);
    bridge.setCurrentSnapshot(snapshotD);
    expect(bridge.store.commitTransaction('clear-commit')).toBe(true);

    bridge.store.undo('page-editing');
    expect(bridge.getCurrentSnapshot().annotations.domRecords[0]?.comment).toBe('Comment B');
    bridge.store.redo('page-editing');
    expect(bridge.getCurrentSnapshot().annotations.domRecords).toEqual([]);
  });

  it('fences concurrent history mutations during exclusive transactions until settle/clear', () => {
    const bridge = createSnapshotBridge();
    const snapshotA = cloneSnapshot(bridge.getCurrentSnapshot());
    const snapshotB = createSnapshot('b');

    expect(
      bridge.store.beginTransaction('exclusive-clear', null, 'design-review', { exclusive: true })
    ).toBe(true);
    expect(bridge.store.isTransactionFenced()).toBe(true);
    expect(bridge.store.isTransactionFenced('design-review')).toBe(true);
    expect(bridge.store.isTransactionFenced('annotation')).toBe(false);

    // Concurrent transactions, deferred commits, and direct entries are blocked while fenced.
    expect(bridge.store.beginTransaction('concurrent', null, 'design-review')).toBe(false);
    expect(bridge.store.beginTransaction('concurrent-frame', null, 'annotation')).toBe(false);
    expect(bridge.store.beginDeferredCommit('annotation')).toBeNull();
    expect(bridge.store.commitEntry({ after: snapshotB, before: snapshotA })).toBe(false);
    expect(bridge.store.resetScope('design-review')).toBe(false);

    // Cancelling releases the fence.
    bridge.store.cancelTransaction('exclusive-clear');
    expect(bridge.store.isTransactionFenced()).toBe(false);
    expect(bridge.store.beginTransaction('after-cancel', null, 'design-review')).toBe(true);
    bridge.store.cancelTransaction('after-cancel');

    // Clear (e.g. SPA navigation reset) also releases an active exclusive fence.
    expect(
      bridge.store.beginTransaction('exclusive-nav', null, 'design-review', { exclusive: true })
    ).toBe(true);
    expect(bridge.store.isTransactionFenced()).toBe(true);
    bridge.store.clear();
    expect(bridge.store.isTransactionFenced()).toBe(false);
    expect(bridge.store.stageTransaction('exclusive-nav')).toBe(false);
    expect(bridge.store.commitTransaction('exclusive-nav')).toBe(false);
    expect(bridge.store.beginTransaction('post-nav', null, 'design-review')).toBe(true);
    bridge.store.cancelTransaction('post-nav');
  });
});
