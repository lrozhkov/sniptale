// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createReviewSessionRuntime } from './runtime';
import { beginLocalDesignReviewClear } from './dom';
import {
  browserAnnotationSession,
  createBrowserAnnotationSession,
} from '../../parser/page-preparation/annotations/session';
import {
  pagePreparationHistory,
  type FrameSessionSnapshot,
  type PagePreparationHistoryBridge,
} from '../../parser/page-preparation/history';
import { DEFAULT_BORDER_PRESET } from '../../../features/highlighter/style/defaults';
import { deferred, pageA, pageB, lease, record, setup } from './runtime.test-support';

it('restores last accepted payload without opening writes', async () => {
  const ctx = setup();
  await ctx.runtime.open();
  expect(ctx.ports.request.mock.calls.map(([request]) => request.kind)).toEqual(['open']);
  expect(ctx.runtime.getSnapshot()).toMatchObject({
    active: true,
    panelOpen: true,
    position: { x: 60, y: 100 },
    error: false,
  });
  expect(ctx.ports.restoreMode).toHaveBeenCalledWith(
    expect.objectContaining({ tool: 'navigate', panelOpen: true })
  );
  expect(ctx.runtime.getSnapshot().records[0]!.record.comment).toBe('Accepted feedback');
  await ctx.runtime.flush();
  expect(ctx.ports.request).toHaveBeenCalledTimes(1);
});

it('isolates reused page-local annotation IDs when another page accepts feedback', async () => {
  const ctx = setup();
  await ctx.runtime.open();
  ctx.navigatePage(pageB);
  ctx.setAnnotations([record(pageB, 'Second-page feedback')]);
  ctx.runtime.changed();
  await ctx.runtime.flush();
  const entries = ctx.runtime.getSnapshot().records;
  expect(entries.map((entry) => entry.record.annotationId)).toEqual([1, 1]);
  expect(entries.map((entry) => entry.record.comment)).toEqual([
    'Accepted feedback',
    'Second-page feedback',
  ]);
  expect(new Set(entries.map((entry) => entry.id)).size).toBe(2);
  await ctx.runtime.deleteRecord(entries[0]!.id);
  expect(ctx.ports.removeTarget).not.toHaveBeenCalled();
  expect(ctx.runtime.getSnapshot().records.map((entry) => entry.record.comment)).toEqual([
    'Second-page feedback',
  ]);
  ctx.runtime.changed();
  await ctx.runtime.flush();
  expect(ctx.runtime.getSnapshot().records).toHaveLength(1);
});

it('retires previous-page DOM bindings before the next page accepts feedback', async () => {
  const ctx = setup();
  const annotations = createBrowserAnnotationSession();
  let page = pageA;
  const oldTarget = document.createElement('button');
  const newTarget = document.createElement('button');
  const runtime = createReviewSessionRuntime({
    ...ctx.ports,
    annotations,
    pageUrl: () => page,
    resolve: (item) =>
      item.evidence.pageUrl === page ? (page === pageA ? oldTarget : newTarget) : null,
  });
  await runtime.open();
  expect(annotations.getLiveTarget(1)).toBe(oldTarget);
  page = pageB;
  runtime.navigatePage();
  expect(annotations.getLiveTarget(1)).toBeNull();
  annotations.setComment({
    target: newTarget,
    evidence: record(pageB).evidence,
    comment: 'Second page',
  });
  runtime.changed();
  await runtime.flush();
  expect(annotations.getLiveTarget(annotations.getAnnotationId(newTarget)!)).toBe(newTarget);
  expect(runtime.getSnapshot().records.map((entry) => entry.record.evidence.pageUrl)).toEqual([
    pageA,
    pageB,
  ]);
  expect(runtime.getSnapshot().records.map((entry) => entry.unavailable)).toEqual([true, false]);
});

it('preserves enabled review and feedback during old-page navigation cleanup', async () => {
  const ctx = setup();
  const annotations = createBrowserAnnotationSession();
  const target = document.createElement('button');
  const runtime = createReviewSessionRuntime({ ...ctx.ports, annotations, resolve: () => target });
  await runtime.open();
  runtime.setMode(true, 'comment');
  await runtime.flush();
  annotations.setComment({
    target,
    evidence: record().evidence,
    comment: 'Review before navigation',
  });
  runtime.beginNavigation();
  annotations.resetForDocument();
  runtime.setMode(false, 'comment');
  runtime.changed();
  await runtime.flush();
  expect(JSON.parse(ctx.saved())).toMatchObject({
    enabled: true,
    tool: 'comment',
    entries: [
      expect.objectContaining({
        record: expect.objectContaining({ comment: 'Review before navigation' }),
      }),
    ],
  });
  expect(runtime.getSnapshot().active).toBe(true);
  expect(runtime.getSnapshot().records).toHaveLength(1);
});

it('preserves accepted feedback when page preparation resets without a navigation signal', async () => {
  const ctx = setup();
  const annotations = createBrowserAnnotationSession();
  const runtime = createReviewSessionRuntime({ ...ctx.ports, annotations, resolve: () => null });
  await runtime.open();
  const saved = ctx.saved();
  annotations.resetForDocument();
  runtime.changed();
  await runtime.flush();
  expect(runtime.getSnapshot().records).toEqual([
    expect.objectContaining({
      id: lease,
      record: expect.objectContaining({ comment: 'Accepted feedback' }),
    }),
  ]);
  expect(ctx.saved()).toBe(saved);
  expect(ctx.ports.request.mock.calls.map(([request]) => request.kind)).toEqual(['open']);
});

it('retains unrelated text when restored review collides with its annotation ID', async () => {
  const ctx = setup();
  const annotations = createBrowserAnnotationSession();
  const unrelatedTarget = document.createElement('p');
  const reviewTarget = document.createElement('button');
  const evidence = {
    ...record().evidence,
    locator: '#unrelated',
    targetSelector: '#unrelated',
    targetPath: 'p#unrelated',
  };
  const textChange = { before: 'Original source', after: 'Edited source' };
  const markers = [
    { id: 'source-marker', start: 0, end: 8, source: 'Original source', color: '#ff0000' },
  ];
  annotations.recordTextChange({ target: unrelatedTarget, evidence, ...textChange });
  annotations.setTextMarkers({ target: unrelatedTarget, evidence, markers });
  const original = annotations.captureSnapshot().domRecords[0]!;
  expect(original.annotationId).toBe(1);
  const runtime = createReviewSessionRuntime({
    ...ctx.ports,
    annotations,
    resolve: (item) =>
      item.evidence.targetSelector === '#unrelated' ? unrelatedTarget : reviewTarget,
  });
  await runtime.open();
  const records = annotations.captureSnapshot().domRecords;
  expect(records).toHaveLength(2);
  expect(records.find((item) => item.annotationId === 1)).toEqual(original);
  const restored = records.find((item) => item.comment === 'Accepted feedback')!;
  expect(restored.annotationId).not.toBe(1);
  expect(annotations.getLiveTarget(1)).toBe(unrelatedTarget);
  expect(annotations.getLiveTarget(restored.annotationId)).toBe(reviewTarget);
  expect(runtime.getSnapshot().records).toEqual([
    expect.objectContaining({
      id: lease,
      record: expect.objectContaining({
        annotationId: restored.annotationId,
        comment: 'Accepted feedback',
      }),
    }),
  ]);
});

it('retains same-target text fields when restoring saved review feedback', async () => {
  const ctx = setup();
  const annotations = createBrowserAnnotationSession();
  const target = document.createElement('button');
  const textChange = { before: 'Original source', after: 'Edited source' };
  const markers = [
    { id: 'source-marker', start: 0, end: 8, source: 'Original source', color: '#ff0000' },
  ];
  annotations.recordTextChange({ target, evidence: record().evidence, ...textChange });
  annotations.setTextMarkers({ target, evidence: record().evidence, markers });
  const runtime = createReviewSessionRuntime({ ...ctx.ports, annotations, resolve: () => target });
  await runtime.open();
  expect(annotations.captureSnapshot().domRecords).toEqual([
    expect.objectContaining({
      annotationId: 1,
      comment: 'Accepted feedback',
      textChange,
      textMarkers: markers,
    }),
  ]);
  expect(runtime.getSnapshot().records[0]!.id).toBe(lease);
});

it('reconciles live browserAnnotationSession marker collisions and allocator floor without publish loops', async () => {
  const ctx = setup();
  const annotations = createBrowserAnnotationSession();
  let page = pageA;
  const targetA = document.createElement('button');
  const targetB = document.createElement('button');
  let runtime!: ReturnType<typeof createReviewSessionRuntime>;
  const unsubscribe = annotations.subscribe(() => {
    runtime.changed();
  });
  try {
    runtime = createReviewSessionRuntime({
      ...ctx.ports,
      annotations,
      pageUrl: () => page,
      resolve: (item) =>
        item.evidence.pageUrl === page ? (page === pageA ? targetA : targetB) : null,
    });
    await runtime.open();
    // Ensure page A entry has markerNumber 1.
    annotations.setComment({
      target: targetA,
      evidence: record(pageA).evidence,
      comment: 'Page A #1',
    });
    await runtime.flush();
    expect(runtime.getSnapshot().records[0]?.record.markerNumber).toBe(1);

    // Navigate to page B and simulate a colliding local markerNumber 1 (e.g., before floor or legacy state).
    page = pageB;
    runtime.navigatePage();
    const publishSpy = vi.fn();
    const unsubSpy = annotations.subscribe(publishSpy);
    try {
      // Force floor back to 1 to simulate a legacy/stale allocator producing marker 1 on page B.
      annotations.setMarkerNumberFloor(1);
      annotations.setComment({
        target: targetB,
        evidence: {
          ...record(pageB).evidence,
          locator: '#page-b',
          targetSelector: 'button#page-b',
        },
        comment: 'Colliding on page B',
      });
      await runtime.flush();

      // Both persisted controller AND live browserAnnotationSession must agree on renumbered marker #2.
      expect(runtime.getSnapshot().records.map((entry) => entry.record.markerNumber)).toEqual([
        1, 2,
      ]);
      expect(annotations.captureSnapshot().domRecords[0]?.markerNumber).toBe(2);
      expect(annotations.captureSnapshot().nextMarkerNumber).toBe(3);
      // Exactly 2 publishes: 1 from setComment + 1 from collision reconciliation (no loop).
      expect(publishSpy).toHaveBeenCalledTimes(2);

      // Next edit without collision produces only 1 publish (no redundant applySnapshot).
      publishSpy.mockClear();
      annotations.setComment({
        target: targetB,
        evidence: {
          ...record(pageB).evidence,
          locator: '#page-b',
          targetSelector: 'button#page-b',
        },
        comment: 'Edited without collision',
      });
      await runtime.flush();
      expect(publishSpy).toHaveBeenCalledTimes(1);
    } finally {
      unsubSpy();
    }
  } finally {
    unsubscribe();
  }
});

it('rolls back clear atomically on persistence refusal without spurious history or losing prior undo', async () => {
  const frameSession: FrameSessionSnapshot = {
    frames: [],
    globalEffectMode: 'border',
    globalStepBadgeSettings: { autoMode: true },
    sessionBorderPreset: DEFAULT_BORDER_PRESET,
    sessionBlurSettings: { amount: 8, blurType: 'gaussian', showBorder: true },
    sessionCalloutStyle: null,
    sessionFocusSettings: { opacity: 0.5, showBorder: false },
    sessionStepBadgeTemplate: null,
    stepBadgeOrder: [],
  };
  const bridge: PagePreparationHistoryBridge = {
    applySnapshot: (snapshot) => browserAnnotationSession.applySnapshot(snapshot.annotations),
    captureSnapshot: () => ({
      annotations: browserAnnotationSession.captureSnapshot(),
      frameSession,
    }),
  };
  const target = document.createElement('button');
  target.id = 'atomic-clear';
  target.textContent = 'Continue';
  target.style.setProperty('color', 'red', '');
  document.body.append(target);
  pagePreparationHistory.clear();
  pagePreparationHistory.registerBridge(bridge);
  browserAnnotationSession.resetForDocument();

  try {
    const ctx = setup();
    let rejectClear = true;
    const baseRequest = ctx.ports.request;
    const runtime = createReviewSessionRuntime({
      ...ctx.ports,
      annotations: browserAnnotationSession,
      resolve: (item) => (item.evidence.pageUrl === pageA ? target : null),
      clearTargets: async () => beginLocalDesignReviewClear(),
      request: vi.fn(async (message) => {
        if (message.kind === 'clear' && rejectClear) {
          throw new Error('Background refused clear');
        }
        return baseRequest(message);
      }),
    });
    await runtime.open();

    // Author a CSS + comment edit inside a prior history transaction.
    pagePreparationHistory.beginTransaction('prior-style-edit', null, 'design-review');
    target.style.setProperty('color', 'blue', '');
    browserAnnotationSession.recordPropertyChanges({
      target,
      evidence: record(pageA).evidence,
      changes: [
        {
          property: 'color',
          order: 1,
          before: { value: 'red', priority: '' },
          after: { value: 'blue', priority: '' },
        },
      ],
    });
    browserAnnotationSession.setComment({
      target,
      evidence: record(pageA).evidence,
      comment: 'Styled feedback',
    });
    pagePreparationHistory.commitTransaction('prior-style-edit');
    runtime.changed();
    await runtime.flush();

    // Persistence refuses clear -> CSS, annotations, and controller roll back cleanly; no spurious history entry.
    await expect(runtime.clear()).rejects.toThrow('Background refused clear');
    expect(target.style.color).toBe('blue');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(1);
    expect(runtime.getSnapshot().records).toHaveLength(1);
    expect(pagePreparationHistory.hasOpenTransactions('design-review')).toBe(false);
    expect(pagePreparationHistory.getState('page-editing')).toMatchObject({
      canUndo: true,
      canRedo: false,
    });

    // Previous Undo history is completely intact (undoes prior-style-edit, not a stale clear).
    pagePreparationHistory.undo('page-editing');
    expect(browserAnnotationSession.captureSnapshot().domRecords[0]?.comment).toBe(
      'Accepted feedback'
    );
    pagePreparationHistory.redo('page-editing');
    expect(browserAnnotationSession.captureSnapshot().domRecords[0]?.comment).toBe(
      'Styled feedback'
    );

    // When persistence accepts clear, history commits after ack and Undo restores CSS + annotations.
    rejectClear = false;
    await runtime.clear();
    expect(target.style.color).toBe('red');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toEqual([]);
    expect(runtime.getSnapshot().records).toEqual([]);
    pagePreparationHistory.undo('page-editing');
    expect(target.style.color).toBe('blue');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(1);
  } finally {
    pagePreparationHistory.clear();
    pagePreparationHistory.unregisterBridge(bridge);
    browserAnnotationSession.resetForDocument();
    document.body.replaceChildren();
  }
});

it('fences same-node edits during pending clear across reject, ack, and other pages', async () => {
  const frameSession: FrameSessionSnapshot = {
    frames: [],
    globalEffectMode: 'border',
    globalStepBadgeSettings: { autoMode: true },
    sessionBorderPreset: DEFAULT_BORDER_PRESET,
    sessionBlurSettings: { amount: 8, blurType: 'gaussian', showBorder: true },
    sessionCalloutStyle: null,
    sessionFocusSettings: { opacity: 0.5, showBorder: false },
    sessionStepBadgeTemplate: null,
    stepBadgeOrder: [],
  };
  const bridge: PagePreparationHistoryBridge = {
    applySnapshot: (snapshot) => browserAnnotationSession.applySnapshot(snapshot.annotations),
    captureSnapshot: () => ({
      annotations: browserAnnotationSession.captureSnapshot(),
      frameSession,
    }),
  };
  const target = document.createElement('button');
  target.id = 'same-node-clear';
  target.textContent = 'Continue';
  target.style.setProperty('color', 'red', '');
  document.body.append(target);
  pagePreparationHistory.clear();
  pagePreparationHistory.registerBridge(bridge);
  browserAnnotationSession.resetForDocument();

  let page = pageA;
  let clearStarted = deferred<void>();
  let clearGate = deferred<void>();
  let shouldRejectClear = true;
  const ctx = setup();
  const baseRequest = ctx.ports.request;
  let runtime!: ReturnType<typeof createReviewSessionRuntime>;
  const unsubscribe = browserAnnotationSession.subscribe(() => {
    runtime.changed();
  });

  try {
    runtime = createReviewSessionRuntime({
      ...ctx.ports,
      annotations: browserAnnotationSession,
      pageUrl: () => page,
      resolve: (item) => (item.evidence.pageUrl === pageA && page === pageA ? target : null),
      clearTargets: async () => beginLocalDesignReviewClear(),
      request: vi.fn(async (message) => {
        if (message.kind === 'clear') {
          clearStarted.resolve();
          await clearGate.promise;
          if (shouldRejectClear) throw new Error('Clear refused');
        }
        return baseRequest(message);
      }),
    });
    await runtime.open();

    // Add a second-page entry so we verify other-page entries are preserved on clear rejection.
    page = pageB;
    runtime.navigatePage();
    const otherTarget = document.createElement('button');
    browserAnnotationSession.setComment({
      target: otherTarget,
      evidence: {
        ...record(pageB).evidence,
        locator: '#other-page',
        targetSelector: 'button#other-page',
      },
      comment: 'Other page note',
    });
    await runtime.flush();
    expect(runtime.getSnapshot().records).toHaveLength(2);

    // Return to page A and author a real CSS + comment edit inside a prior history transaction.
    page = pageA;
    runtime.navigatePage();
    pagePreparationHistory.beginTransaction('prior-same-node', null, 'design-review');
    target.style.setProperty('color', 'blue', '');
    browserAnnotationSession.recordPropertyChanges({
      target,
      evidence: record(pageA).evidence,
      changes: [
        {
          property: 'color',
          order: 1,
          before: { value: 'red', priority: '' },
          after: { value: 'blue', priority: '' },
        },
      ],
    });
    browserAnnotationSession.setComment({
      target,
      evidence: record(pageA).evidence,
      comment: 'Styled note',
    });
    pagePreparationHistory.commitTransaction('prior-same-node');
    await runtime.flush();

    // Scenario 1: Clear is pending and REJECTS; same-node mutations are fenced,
    // no duplicates are created, and CSS, other-page entries, and undo stay intact.
    const failingClear = runtime.clear();
    await clearStarted.promise;
    expect(runtime.isDestructiveMutationPending()).toBe(true);
    expect(runtime.getSnapshot()).toMatchObject({
      destructiveMutationPending: true,
      pending: true,
    });
    expect(browserAnnotationSession.isDesignReviewMutationFenced()).toBe(true);
    expect(pagePreparationHistory.isTransactionFenced('design-review')).toBe(true);
    expect(() =>
      browserAnnotationSession.setComment({
        target,
        evidence: record(pageA).evidence,
        comment: 'Same-node edit during pending clear',
      })
    ).toThrow('Design Review mutations are fenced while a destructive clear is pending');
    expect(() =>
      browserAnnotationSession.recordPropertyChanges({
        target,
        evidence: record(pageA).evidence,
        changes: [
          {
            property: 'color',
            order: 1,
            before: { value: 'red', priority: '' },
            after: { value: 'green', priority: '' },
          },
        ],
      })
    ).toThrow('Design Review mutations are fenced while a destructive clear is pending');
    expect(pagePreparationHistory.beginTransaction('blocked-edit', null, 'design-review')).toBe(
      false
    );
    expect(await runtime.openRecord(lease)).toBe(false);

    clearGate.resolve();
    await expect(failingClear).rejects.toThrow('Clear refused');
    expect(runtime.isDestructiveMutationPending()).toBe(false);
    expect(runtime.getSnapshot().destructiveMutationPending).toBe(false);
    expect(browserAnnotationSession.isDesignReviewMutationFenced()).toBe(false);
    expect(pagePreparationHistory.isTransactionFenced()).toBe(false);
    expect(target.style.color).toBe('blue');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(1);
    expect(browserAnnotationSession.captureSnapshot().domRecords[0]?.comment).toBe('Styled note');
    expect(runtime.getSnapshot().records.map((entry) => entry.record.comment)).toEqual([
      'Styled note',
      'Other page note',
    ]);

    // Prior Undo remains intact after rejected clear.
    pagePreparationHistory.undo('page-editing');
    expect(browserAnnotationSession.captureSnapshot().domRecords[0]?.comment).toBe(
      'Accepted feedback'
    );
    pagePreparationHistory.redo('page-editing');
    expect(browserAnnotationSession.captureSnapshot().domRecords[0]?.comment).toBe('Styled note');

    // Scenario 2: Clear is pending and ACKS; undo chronology is preserved
    // and subsequent same-node edits create no duplicates.
    clearStarted = deferred<void>();
    clearGate = deferred<void>();
    shouldRejectClear = false;
    const ackedClear = runtime.clear();
    await clearStarted.promise;
    expect(runtime.isDestructiveMutationPending()).toBe(true);
    expect(browserAnnotationSession.isDesignReviewMutationFenced()).toBe(true);
    clearGate.resolve();
    await ackedClear;

    expect(runtime.isDestructiveMutationPending()).toBe(false);
    expect(browserAnnotationSession.isDesignReviewMutationFenced()).toBe(false);
    expect(target.style.color).toBe('red');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toEqual([]);
    expect(runtime.getSnapshot().records).toEqual([]);

    // Undo restores cleared CSS + comment cleanly.
    pagePreparationHistory.undo('page-editing');
    expect(target.style.color).toBe('blue');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(1);
    pagePreparationHistory.redo('page-editing');
    expect(target.style.color).toBe('red');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toEqual([]);

    // Authoring on the same node after clear settles produces exactly one record with no duplicates.
    browserAnnotationSession.setComment({
      target,
      evidence: record(pageA).evidence,
      comment: 'Fresh comment after clear',
    });
    await runtime.flush();
    expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(1);
    expect(runtime.getSnapshot().records).toHaveLength(1);
    expect(runtime.getSnapshot().records[0]?.record.comment).toBe('Fresh comment after clear');
  } finally {
    unsubscribe();
    pagePreparationHistory.clear();
    pagePreparationHistory.unregisterBridge(bridge);
    browserAnnotationSession.resetForDocument();
    document.body.replaceChildren();
  }
});

it('does not resurrect cleared doc when history invalidates or commit fails post-ack', async () => {
  const frameSession: FrameSessionSnapshot = {
    frames: [],
    globalEffectMode: 'border',
    globalStepBadgeSettings: { autoMode: true },
    sessionBorderPreset: DEFAULT_BORDER_PRESET,
    sessionBlurSettings: { amount: 8, blurType: 'gaussian', showBorder: true },
    sessionCalloutStyle: null,
    sessionFocusSettings: { opacity: 0.5, showBorder: false },
    sessionStepBadgeTemplate: null,
    stepBadgeOrder: [],
  };
  const bridge: PagePreparationHistoryBridge = {
    applySnapshot: (snapshot) => browserAnnotationSession.applySnapshot(snapshot.annotations),
    captureSnapshot: () => ({
      annotations: browserAnnotationSession.captureSnapshot(),
      frameSession,
    }),
  };
  const target = document.createElement('button');
  target.id = 'ack-nav-clear';
  target.textContent = 'Continue';
  target.style.setProperty('color', 'blue', '');
  document.body.append(target);
  pagePreparationHistory.clear();
  pagePreparationHistory.registerBridge(bridge);
  browserAnnotationSession.resetForDocument();

  try {
    // Part A: SPA navigation resets native history while clear persistence is in flight, then persistence ACKs.
    const ctx = setup();
    let page = pageA;
    const clearStarted = deferred<void>();
    const clearGate = deferred<void>();
    const baseRequest = ctx.ports.request;
    const runtime = createReviewSessionRuntime({
      ...ctx.ports,
      annotations: browserAnnotationSession,
      pageUrl: () => page,
      resolve: (item) => (item.evidence.pageUrl === pageA && page === pageA ? target : null),
      clearTargets: async () => beginLocalDesignReviewClear(),
      request: vi.fn(async (message) => {
        if (message.kind === 'clear') {
          clearStarted.resolve();
          await clearGate.promise;
        }
        return baseRequest(message);
      }),
    });
    await runtime.open();
    browserAnnotationSession.recordPropertyChanges({
      target,
      evidence: record(pageA).evidence,
      changes: [
        {
          property: 'color',
          order: 1,
          before: { value: 'red', priority: '' },
          after: { value: 'blue', priority: '' },
        },
      ],
    });
    runtime.changed();
    await runtime.flush();

    const clearPromise = runtime.clear();
    await clearStarted.promise;

    // Simulate SPA navigation resetting native history & annotation session before ack arrives.
    page = pageB;
    pagePreparationHistory.clear();
    browserAnnotationSession.resetForDocument();
    runtime.navigatePage();

    clearGate.resolve();
    await expect(clearPromise).resolves.toBeUndefined();

    // Server-cleared document must stay cleared; local history is abandoned without stale entries.
    expect(runtime.getSnapshot().records).toEqual([]);
    expect(JSON.parse(ctx.saved()).entries).toEqual([]);
    expect(pagePreparationHistory.hasOpenTransactions()).toBe(false);
    expect(pagePreparationHistory.getState('page-editing')).toMatchObject({
      canUndo: false,
      canRedo: false,
    });
    expect(runtime.isDestructiveMutationPending()).toBe(false);
    expect(browserAnnotationSession.isDesignReviewMutationFenced()).toBe(false);

    // Part B: Even if localTransaction.commit() throws after ack, runtime never resurrects remote-cleared data.
    const ctxB = setup();
    const abandon = vi.fn();
    const rollback = vi.fn(() => ({ cssFailures: [], sessionRolledBack: true }));
    const runtimeB = createReviewSessionRuntime({
      ...ctxB.ports,
      clearTargets: async () => ({
        abandon,
        commit() {
          throw new Error('History transaction disappeared after ack');
        },
        rollback,
      }),
    });
    await runtimeB.open();
    await expect(runtimeB.clear()).resolves.toBeUndefined();
    expect(abandon).toHaveBeenCalledTimes(1);
    expect(rollback).not.toHaveBeenCalled();
    expect(runtimeB.getSnapshot().records).toEqual([]);
    expect(JSON.parse(ctxB.saved()).entries).toEqual([]);
  } finally {
    pagePreparationHistory.clear();
    pagePreparationHistory.unregisterBridge(bridge);
    browserAnnotationSession.resetForDocument();
    document.body.replaceChildren();
  }
});

it('persists a deferred Move once at the committed annotation notification boundary', async () => {
  const ctx = setup();
  const annotations = createBrowserAnnotationSession();
  const target = document.createElement('button');
  document.body.append(target);
  const runtime = createReviewSessionRuntime({ ...ctx.ports, annotations, resolve: () => target });
  const unsubscribe = annotations.subscribe(runtime.changed);
  try {
    await runtime.open();
    await runtime.flush();
    ctx.ports.request.mockClear();
    const evidence = record(pageA).evidence;
    const sample = (before: string, after: string) =>
      annotations.recordPropertyChanges(
        {
          target,
          evidence,
          changes: [
            {
              property: 'translate',
              order: 1,
              before: { value: before, priority: '' },
              after: { value: after, priority: '' },
            },
          ],
        },
        { deferNotification: true }
      );
    sample('', '10px 2px');
    sample('10px 2px', '20px 4px');
    expect(annotations.captureSnapshot().domRecords[0]?.propertyChanges[0]?.after.value).toBe(
      '20px 4px'
    );
    expect(ctx.ports.request).not.toHaveBeenCalled();
    expect(runtime.getSnapshot().records[0]?.record.propertyChanges).toEqual([]);
    annotations.flushDeferredPropertyChangeNotifications();
    await runtime.flush();
    expect(
      ctx.ports.request.mock.calls.filter(([request]) => request.kind === 'save')
    ).toHaveLength(1);
    expect(runtime.getSnapshot().records[0]?.record.propertyChanges[0]?.after.value).toBe(
      '20px 4px'
    );
    expect(ctx.saved()).toContain('20px 4px');
  } finally {
    unsubscribe();
    runtime.dispose();
    target.remove();
  }
});

it('retains accepted deferred Move state if a concurrent clear command is rejected', async () => {
  const ctx = setup();
  const annotations = createBrowserAnnotationSession();
  const target = document.createElement('button');
  document.body.append(target);
  const runtime = createReviewSessionRuntime({ ...ctx.ports, annotations, resolve: () => target });
  const unsubscribe = annotations.subscribe(runtime.changed);
  try {
    await runtime.open();
    const request = ctx.ports.request.getMockImplementation()!;
    ctx.ports.request.mockImplementation(async (message) => {
      if (message.kind === 'clear') throw new Error('Clear rejected');
      return request(message);
    });
    annotations.recordPropertyChanges(
      {
        target,
        evidence: record(pageA).evidence,
        changes: [
          {
            property: 'translate',
            order: 1,
            before: { value: '', priority: '' },
            after: { value: '20px 4px', priority: '' },
          },
        ],
      },
      { deferNotification: true }
    );
    expect(runtime.getSnapshot().records[0]?.record.propertyChanges).toEqual([]);
    await expect(runtime.clear()).rejects.toThrow('Clear rejected');
    expect(runtime.getSnapshot().records[0]?.record.propertyChanges[0]?.after.value).toBe(
      '20px 4px'
    );
    expect(annotations.captureSnapshot().domRecords[0]?.propertyChanges[0]?.after.value).toBe(
      '20px 4px'
    );
  } finally {
    unsubscribe();
    runtime.dispose();
    target.remove();
  }
});
