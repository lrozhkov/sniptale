// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  browserAnnotationSession,
  createBrowserAnnotationTargetEvidence,
} from '../../parser/page-preparation/annotations';
import { createRecoveryLocator } from '../../parser/page-preparation/history/recovery-locators';
import {
  beginLocalDesignReviewClear,
  clearLocalDesignReviewFeedback,
  createDocumentReviewSession,
  resolveReviewTarget,
} from './dom';
import {
  pagePreparationHistory,
  type FrameSessionSnapshot,
  type PagePreparationHistoryBridge,
} from '../../parser/page-preparation/history';
import { DEFAULT_BORDER_PRESET } from '../../../features/highlighter/style/defaults';
import { createReviewSessionRuntime } from './runtime';
import { emptyReviewSessionDocument } from './controller';
import {
  setDesignReviewTool,
  openDesignReviewTarget,
  dismissDesignReviewSelection,
} from '../../selection/design-review';
import { disableNavigationLock } from '../../selection/locker';
import { deleteDesignReviewRecord } from '../../overlay/design-review/runtime/record';
import { finalizeDesignReviewCommentDraft } from '../../overlay/design-review/session/comment-draft-finalization';
import { flushPendingPageStyleHistory } from '../../overlay/design-review/runtime/actions';

vi.mock('./runtime', () => ({ createReviewSessionRuntime: vi.fn() }));
vi.mock('./client', () => ({
  DesignReviewSessionClient: class {
    request = vi.fn();
    isConnected = vi.fn();
  },
}));
vi.mock('../../selection/design-review', () => ({
  setDesignReviewTool: vi.fn(() => true),
  openDesignReviewTarget: vi.fn(() => true),
  dismissDesignReviewSelection: vi.fn(),
}));
vi.mock('../../selection/locker', () => ({ disableNavigationLock: vi.fn() }));
vi.mock('../../overlay/design-review/runtime/record', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../overlay/design-review/runtime/record')>();
  return {
    ...actual,
    deleteDesignReviewRecord: vi.fn(),
  };
});
vi.mock('../../overlay/design-review/session/comment-draft-finalization', () => ({
  finalizeDesignReviewCommentDraft: vi.fn(),
}));
vi.mock('../../overlay/design-review/runtime/actions', () => ({
  flushPendingPageStyleHistory: vi.fn(),
}));

function adapter() {
  const enable = vi.fn();
  createDocumentReviewSession(enable);
  const ports = vi.mocked(createReviewSessionRuntime).mock.calls.at(-1)?.[0];
  if (!ports) throw new Error('Expected document adapter');
  return { ports, enable };
}

beforeEach(() => vi.clearAllMocks());

function target(id: string, text: string) {
  const element = document.createElement('button');
  element.id = id;
  element.textContent = text;
  Object.defineProperty(element, 'getClientRects', {
    value: () => [DOMRect.fromRect({ width: 80, height: 40 })],
  });
  document.body.append(element);
  return element;
}
function record(element: Element) {
  const evidence = createBrowserAnnotationTargetEvidence(element);
  evidence.locator = createRecoveryLocator(element);
  return {
    annotationId: 1,
    creationOrder: 1,
    comment: 'Keep this note',
    propertyChanges: [],
    evidence,
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  browserAnnotationSession.resetForDocument();
});
it('resolves a stable selector after a structural path moves', () => {
  const element = target('review', 'Review target');
  const saved = record(element);
  document.body.prepend(target('other', 'Different target'));
  expect(resolveReviewTarget(saved)).toBe(element);
});
it('refuses ambiguous semantic matches without replacing saved evidence', () => {
  const element = target('review', 'Same label');
  const saved = record(element);
  const other = target('other', 'Same label');
  document.body.prepend(other);
  expect(resolveReviewTarget(saved)).toBeNull();
  expect(saved.comment).toBe('Keep this note');
});
it('refuses another page and changed target text', () => {
  const element = target('review', 'Original label');
  const saved = record(element);
  element.textContent = 'Different label';
  expect(resolveReviewTarget(saved)).toBeNull();
  element.textContent = 'Original label';
  saved.evidence.pageUrl = 'https://unrelated.test/';
  expect(resolveReviewTarget(saved)).toBeNull();
});
it('does not resolve a missing top-document target inside another frame', () => {
  const original = target('review', 'Original label');
  const saved = record(original);
  original.remove();
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const inside = frame.contentDocument!.createElement('button');
  inside.id = 'review';
  inside.textContent = 'Original label';
  frame.contentDocument!.body.append(inside);
  expect(resolveReviewTarget(saved)).toBeNull();
});

it('replays exact style endpoints and text as plain text, and is idempotent', () => {
  const element = target('replay', 'Before');
  element.style.setProperty('color', 'red', 'important');
  const saved = {
    ...record(element),
    propertyChanges: [
      {
        property: 'color',
        before: { value: 'red', priority: 'important' },
        after: { value: 'blue', priority: '' },
        order: 1,
      },
    ],
    textChange: { before: 'Before', after: '<img src=x onerror=alert(1)>' },
  };
  const { ports } = adapter();
  ports.restoreTarget?.(saved, element);
  expect(element.style.color).toBe('blue');
  expect(element.style.getPropertyPriority('color')).toBe('');
  expect(element.textContent).toBe(saved.textChange.after);
  expect(element.childElementCount).toBe(0);
  ports.restoreTarget?.(saved, element);
  expect(element.textContent).toBe(saved.textChange.after);
});
it('preserves page edits and rejects unsupported or unsafe declarations before text replay', () => {
  const element = target('safe', 'Before');
  const saved = {
    ...record(element),
    propertyChanges: [
      {
        property: 'color',
        before: { value: 'red', priority: '' },
        after: { value: 'blue', priority: '' },
        order: 1,
      },
    ],
    textChange: { before: 'Before', after: 'After' },
  };
  const { ports } = adapter();
  element.style.color = 'green';
  ports.restoreTarget?.(saved, element);
  expect(element.style.color).toBe('green');
  expect(element.textContent).toBe('Before');
  saved.propertyChanges[0]!.property = 'background-image';
  ports.restoreTarget?.(saved, element);
  expect(element.textContent).toBe('Before');
  saved.propertyChanges[0]!.property = 'color';
  saved.propertyChanges[0]!.before.value = 'green';
  saved.propertyChanges[0]!.after.value = 'url(https://example.test/private)';
  ports.restoreTarget?.(saved, element);
  expect(element.style.color).toBe('green');
  expect(element.textContent).toBe('Before');
});
it('preserves nested markup, changed text, and ineligible targets', () => {
  const element = target('nested', 'Before');
  const saved = { ...record(element), textChange: { before: 'Before', after: 'After' } };
  const { ports } = adapter();
  const child = document.createElement('span');
  child.textContent = 'Before';
  element.replaceChildren(child);
  ports.restoreTarget?.(saved, element);
  expect(element.firstElementChild).toBe(child);
  element.replaceChildren('Page edited');
  ports.restoreTarget?.(saved, element);
  expect(element.textContent).toBe('Page edited');
  element.remove();
  element.textContent = 'Before';
  ports.restoreTarget?.(saved, element);
  expect(element.textContent).toBe('Before');
});
it('refreshes connected locators in snapshots without changing disconnected evidence', () => {
  const element = target('old', 'Before');
  const detached = target('gone', 'Gone');
  browserAnnotationSession.setComment({
    target: element,
    evidence: record(element).evidence,
    comment: 'First',
  });
  browserAnnotationSession.setComment({
    target: detached,
    evidence: record(detached).evidence,
    comment: 'Second',
  });
  detached.remove();
  element.id = 'new';
  const { ports } = adapter();
  const snapshot = ports.annotations.captureSnapshot();
  expect(snapshot.domRecords[0]?.evidence.locator).toBe(createRecoveryLocator(element));
  expect(snapshot.domRecords[1]?.comment).toBe('Second');
});
it('opens feedback only after selecting the comment tool and restores navigation authority', () => {
  const element = target('open', 'Open');
  const { ports, enable } = adapter();
  expect(ports.openTarget(element)).toBe(true);
  expect(openDesignReviewTarget).toHaveBeenCalledWith(element, 'feedback');
  vi.mocked(setDesignReviewTool).mockReturnValueOnce(false);
  expect(ports.openTarget(element)).toBe(false);
  expect(openDesignReviewTarget).toHaveBeenCalledTimes(1);
  ports.restoreMode({ ...emptyReviewSessionDocument(), enabled: true, tool: 'navigate' });
  expect(enable).toHaveBeenCalledWith(true);
  expect(disableNavigationLock).toHaveBeenCalledTimes(1);
  ports.restoreMode(emptyReviewSessionDocument());
  expect(enable).toHaveBeenLastCalledWith(false);
  expect(disableNavigationLock).toHaveBeenCalledTimes(1);
});
it('removes only eligible live targets and finalizes pending edits before atomic clearing', async () => {
  const element = target('live', 'Live');
  const detached = target('detached', 'Detached');
  browserAnnotationSession.setComment({
    target: element,
    evidence: record(element).evidence,
    comment: 'Live',
  });
  browserAnnotationSession.setComment({
    target: detached,
    evidence: record(detached).evidence,
    comment: 'Gone',
  });
  detached.remove();
  const { ports } = adapter();
  ports.removeTarget(detached);
  expect(deleteDesignReviewRecord).not.toHaveBeenCalled();
  expect(dismissDesignReviewSelection).toHaveBeenCalledTimes(1);
  ports.removeTarget(element);
  expect(deleteDesignReviewRecord).toHaveBeenCalledWith(element);
  vi.mocked(deleteDesignReviewRecord).mockClear();

  const published = vi.fn();
  const unsubscribe = browserAnnotationSession.subscribe(published);
  try {
    await ports.clearTargets();
  } finally {
    unsubscribe();
  }

  expect(deleteDesignReviewRecord).not.toHaveBeenCalled();
  expect(published).toHaveBeenCalledTimes(1);
  expect(browserAnnotationSession.captureSnapshot().domRecords).toEqual([]);
  expect(browserAnnotationSession.captureSnapshot().nextMarkerNumber).toBe(1);
  expect(finalizeDesignReviewCommentDraft).toHaveBeenCalledTimes(1);
  expect(flushPendingPageStyleHistory).toHaveBeenCalledTimes(1);
  expect(vi.mocked(finalizeDesignReviewCommentDraft).mock.invocationCallOrder[0]).toBeLessThan(
    published.mock.invocationCallOrder[0]!
  );
  expect(vi.mocked(flushPendingPageStyleHistory).mock.invocationCallOrder[0]).toBeLessThan(
    published.mock.invocationCallOrder[0]!
  );
  expect(dismissDesignReviewSelection).toHaveBeenCalledTimes(3);
});

it('clears 50 local review comments in 1 publish, restores CSS, and preserves frames and non-review text', () => {
  const styledTargets = Array.from({ length: 50 }, (_, index) => {
    const element = target(`review-${index + 1}`, `Item ${index + 1}`);
    element.style.setProperty('color', 'blue', '');
    const evidence = record(element).evidence;
    browserAnnotationSession.recordPropertyChanges({
      target: element,
      evidence,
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
      target: element,
      evidence,
      comment: `Feedback ${index + 1}`,
    });
    return element;
  });
  const textOnly = target('text-only', 'Edited');
  browserAnnotationSession.recordTextChange({
    target: textOnly,
    evidence: record(textOnly).evidence,
    before: 'Original',
    after: 'Edited',
  });
  browserAnnotationSession.syncFrames([
    {
      frameId: 'frame-1',
      kind: 'free',
      pageUrl: location.href,
      rect: { x: 10, y: 20, width: 100, height: 60 },
      viewport: { width: 1280, height: 720 },
    },
  ]);

  const listener = vi.fn();
  const unsubscribe = browserAnnotationSession.subscribe(listener);
  try {
    clearLocalDesignReviewFeedback();
  } finally {
    unsubscribe();
  }

  expect(listener).toHaveBeenCalledTimes(1);
  expect(styledTargets.every((element) => element.style.color === 'red')).toBe(true);
  const snapshot = browserAnnotationSession.captureSnapshot();
  expect(snapshot.nextMarkerNumber).toBe(1);
  expect(snapshot.frameOrders).toHaveLength(1);
  expect(snapshot.frameOrders[0]?.frameId).toBe('frame-1');
  expect(snapshot.domRecords).toHaveLength(1);
  expect(snapshot.domRecords[0]?.textChange).toEqual({ before: 'Original', after: 'Edited' });
});

it('rolls back all CSS and session state without partial loss when local clear fails mid-batch', () => {
  const first = target('first', 'First');
  const second = target('second', 'Second');
  first.style.setProperty('color', 'blue', '');
  second.style.setProperty('color', 'green', '');
  browserAnnotationSession.recordPropertyChanges({
    target: first,
    evidence: record(first).evidence,
    changes: [
      {
        property: 'color',
        order: 1,
        before: { value: 'red', priority: '' },
        after: { value: 'blue', priority: '' },
      },
    ],
  });
  browserAnnotationSession.recordPropertyChanges({
    target: second,
    evidence: record(second).evidence,
    changes: [
      {
        property: 'color',
        order: 1,
        before: { value: 'red', priority: '' },
        after: { value: 'blue', priority: '' },
      },
    ],
  });

  const listener = vi.fn();
  const unsubscribe = browserAnnotationSession.subscribe(listener);
  try {
    expect(() => clearLocalDesignReviewFeedback()).toThrow('stale-target-state');
  } finally {
    unsubscribe();
  }

  expect(first.style.color).toBe('blue');
  expect(second.style.color).toBe('green');
  expect(listener).not.toHaveBeenCalled();
  expect(
    browserAnnotationSession.captureSnapshot().domRecords.map((item) => item.markerNumber)
  ).toEqual([1, 2]);
});

function createEmptyFrameSession(): FrameSessionSnapshot {
  return {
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
}

function registerAnnotationHistoryBridge(): PagePreparationHistoryBridge {
  const frameSession = createEmptyFrameSession();
  const bridge: PagePreparationHistoryBridge = {
    applySnapshot: (snapshot) => browserAnnotationSession.applySnapshot(snapshot.annotations),
    captureSnapshot: () => ({
      annotations: browserAnnotationSession.captureSnapshot(),
      frameSession,
    }),
  };
  pagePreparationHistory.registerBridge(bridge);
  return bridge;
}

it('keeps local clear history uncommitted until commit and preserves prior undo on rollback', () => {
  const bridge = registerAnnotationHistoryBridge();
  try {
    const element = target('atomic', 'Atomic');
    element.style.setProperty('color', 'red', '');

    pagePreparationHistory.beginTransaction('prior-edit', null, 'design-review');
    element.style.setProperty('color', 'blue', '');
    browserAnnotationSession.recordPropertyChanges({
      target: element,
      evidence: record(element).evidence,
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
      target: element,
      evidence: record(element).evidence,
      comment: 'Prior comment',
    });
    pagePreparationHistory.commitTransaction('prior-edit');
    expect(pagePreparationHistory.getState('page-editing').canUndo).toBe(true);

    // Begin clear transaction: local CSS and annotations are cleared, but history is still open.
    const tx = beginLocalDesignReviewClear();
    expect(element.style.color).toBe('red');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toEqual([]);
    expect(pagePreparationHistory.hasOpenTransactions('design-review')).toBe(true);

    // Rollback (simulating persistence refusal): restores CSS + annotations and preserves prior Undo.
    const rollback = tx.rollback();
    expect(rollback).toEqual({ cssFailures: [], sessionRolledBack: true });
    expect(element.style.color).toBe('blue');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(1);
    expect(pagePreparationHistory.hasOpenTransactions('design-review')).toBe(false);
    expect(pagePreparationHistory.getState('page-editing').canUndo).toBe(true);

    // Prior Undo entry still cleanly undoes the prior edit (not a spurious clear).
    pagePreparationHistory.undo('page-editing');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toEqual([]);
    pagePreparationHistory.redo('page-editing');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(1);

    // Now begin and commit clear (simulating persistence ack): Undo restores both CSS and comment.
    const committed = beginLocalDesignReviewClear();
    committed.commit();
    expect(element.style.color).toBe('red');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toEqual([]);
    pagePreparationHistory.undo('page-editing');
    expect(element.style.color).toBe('blue');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(1);
  } finally {
    pagePreparationHistory.clear();
    pagePreparationHistory.unregisterBridge(bridge);
  }
});

it('retains factual recovery metadata when multi-target CSS undo compensation fails', () => {
  const bridge = registerAnnotationHistoryBridge();
  try {
    const first = target('agg-first', 'First');
    const second = target('agg-second', 'Second');
    first.style.setProperty('color', 'blue', '');
    second.style.setProperty('color', 'blue', '');
    browserAnnotationSession.recordPropertyChanges({
      target: first,
      evidence: record(first).evidence,
      changes: [
        {
          property: 'color',
          order: 1,
          before: { value: 'red', priority: '' },
          after: { value: 'blue', priority: '' },
        },
      ],
    });
    browserAnnotationSession.recordPropertyChanges({
      target: second,
      evidence: record(second).evidence,
      changes: [
        {
          property: 'color',
          order: 1,
          before: { value: 'red', priority: '' },
          after: { value: 'blue', priority: '' },
        },
      ],
    });

    clearLocalDesignReviewFeedback();
    expect(first.style.color).toBe('red');
    expect(second.style.color).toBe('red');

    // Make first target stale so undo fails after second target has already been undone to 'blue'.
    first.style.setProperty('color', 'green', '');
    // Intercept second target's style.setProperty during compensation (redo back to 'red')
    // to force compensation failure.
    const originalSetProperty = second.style.setProperty.bind(second.style);
    const spy = vi
      .spyOn(second.style, 'setProperty')
      .mockImplementation((prop, value, priority) => {
        if (value === 'red') {
          throw new Error('compensation blocked');
        }
        return originalSetProperty(prop, value, priority);
      });

    pagePreparationHistory.undo('page-editing');
    spy.mockRestore();

    // Second target remains at 'blue' (factual residual) and history records a recovery-only entry (redo blocked).
    expect(second.style.color).toBe('blue');
    expect(pagePreparationHistory.getState('page-editing')).toMatchObject({
      canUndo: true,
      canRedo: false,
    });

    // Undoing the factual recovery entry restores second target back to 'red'.
    pagePreparationHistory.undo('page-editing');
    expect(second.style.color).toBe('red');
  } finally {
    pagePreparationHistory.clear();
    pagePreparationHistory.unregisterBridge(bridge);
  }
});

it('retains recoveryOnly effects on failed local clear compensation without overwriting host CSS', () => {
  const bridge = registerAnnotationHistoryBridge();
  try {
    const first = target('comp-first', 'First');
    const second = target('comp-second', 'Second');
    first.style.setProperty('color', 'blue', '');
    second.style.setProperty('color', 'blue', '');
    browserAnnotationSession.recordPropertyChanges({
      target: first,
      evidence: record(first).evidence,
      changes: [
        {
          property: 'color',
          order: 1,
          before: { value: 'red', priority: '' },
          after: { value: 'blue', priority: '' },
        },
      ],
    });
    browserAnnotationSession.recordPropertyChanges({
      target: second,
      evidence: record(second).evidence,
      changes: [
        {
          property: 'color',
          order: 1,
          before: { value: 'red', priority: '' },
          after: { value: 'blue', priority: '' },
        },
      ],
    });

    const tx = beginLocalDesignReviewClear();
    expect(first.style.color).toBe('red');
    expect(second.style.color).toBe('red');

    // Host page overwrites second target's CSS while clear is pending; first target's compensation throws.
    second.style.setProperty('color', 'green', '');
    const originalSetProperty = first.style.setProperty.bind(first.style);
    const spy = vi.spyOn(first.style, 'setProperty').mockImplementation((prop, value, priority) => {
      if (value === 'blue') {
        throw new Error('compensation blocked');
      }
      return originalSetProperty(prop, value, priority);
    });

    const rollback = tx.rollback();
    spy.mockRestore();

    expect(rollback.sessionRolledBack).toBe(true);
    expect(rollback.cssFailures).toContain('CSS compensation: mutation-failed');
    expect(rollback.cssFailures).toContain('CSS compensation: stale-target-state');
    expect(first.style.color).toBe('red');
    expect(second.style.color).toBe('green');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(2);
    expect(pagePreparationHistory.getState('page-editing')).toMatchObject({
      canUndo: true,
      canRedo: false,
    });

    // Undoing the retained recoveryOnly entry restores first target to 'blue'
    // and never overwrites host CSS on second target.
    pagePreparationHistory.undo('page-editing');
    expect(first.style.color).toBe('blue');
    expect(second.style.color).toBe('green');
  } finally {
    pagePreparationHistory.clear();
    pagePreparationHistory.unregisterBridge(bridge);
  }
});

it('rolls back pre-request when stageTransaction fails and fences mutations until settle or nav reset', () => {
  const bridge = registerAnnotationHistoryBridge();
  try {
    const element = target('fenced', 'Fenced');
    element.style.setProperty('color', 'blue', '');
    browserAnnotationSession.recordPropertyChanges({
      target: element,
      evidence: record(element).evidence,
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
      target: element,
      evidence: record(element).evidence,
      comment: 'Initial note',
    });

    // Pre-request stageTransaction failure rolls back CSS, annotations, and releases fences.
    const stageSpy = vi
      .spyOn(pagePreparationHistory, 'stageTransaction')
      .mockReturnValueOnce(false);
    expect(() => beginLocalDesignReviewClear()).toThrow(
      'Design Review clear history transaction could not be staged'
    );
    stageSpy.mockRestore();
    expect(element.style.color).toBe('blue');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(1);
    expect(browserAnnotationSession.isDesignReviewMutationFenced()).toBe(false);
    expect(pagePreparationHistory.isTransactionFenced()).toBe(false);

    // While clear transaction is pending, design-review mutations and new history transactions are fenced.
    const tx = beginLocalDesignReviewClear();
    expect(browserAnnotationSession.isDesignReviewMutationFenced()).toBe(true);
    expect(pagePreparationHistory.isTransactionFenced('design-review')).toBe(true);
    expect(() =>
      browserAnnotationSession.setComment({
        target: element,
        evidence: record(element).evidence,
        comment: 'Blocked during clear',
      })
    ).toThrow('Design Review mutations are fenced while a destructive clear is pending');
    expect(() =>
      browserAnnotationSession.recordPropertyChanges({
        target: element,
        evidence: record(element).evidence,
        changes: [
          {
            property: 'color',
            order: 1,
            before: { value: 'red', priority: '' },
            after: { value: 'purple', priority: '' },
          },
        ],
      })
    ).toThrow('Design Review mutations are fenced while a destructive clear is pending');
    expect(pagePreparationHistory.beginTransaction('concurrent', null, 'design-review')).toBe(
      false
    );

    // SPA navigation reset (history.clear + resetForDocument) releases fences
    // and lets post-ack commit abandon gracefully.
    pagePreparationHistory.clear();
    browserAnnotationSession.resetForDocument();
    expect(browserAnnotationSession.isDesignReviewMutationFenced()).toBe(false);
    expect(pagePreparationHistory.isTransactionFenced()).toBe(false);
    expect(() => tx.commit()).not.toThrow();
    expect(pagePreparationHistory.getState('page-editing')).toMatchObject({
      canUndo: false,
      canRedo: false,
    });
  } finally {
    pagePreparationHistory.clear();
    pagePreparationHistory.unregisterBridge(bridge);
  }
});
