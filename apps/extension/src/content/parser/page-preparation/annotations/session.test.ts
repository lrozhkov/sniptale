// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { createBrowserAnnotationSession } from './session';
import type { BrowserAnnotationTargetEvidence, BrowserFrameAnnotationInput } from './types';

function createEvidence(selector = '#target'): BrowserAnnotationTargetEvidence {
  return {
    fileLabel: 'Target',
    frame: { kind: 'top-document' },
    locator: selector,
    nodePosition: { x: 20, y: 30 },
    pageUrl: 'https://example.test/page',
    targetPath: 'main > button',
    targetRole: 'button',
    targetSelector: selector,
    targetText: 'Target',
    viewport: { height: 720, width: 1280 },
  };
}

function createTarget(): Element {
  return document.createElement('button');
}

function createFrameInput(
  frameId: string,
  overrides: Partial<BrowserFrameAnnotationInput> = {}
): BrowserFrameAnnotationInput {
  return {
    borderPresetName: 'Review',
    frameId,
    kind: 'free',
    pageUrl: 'https://example.test/page',
    rect: { height: 80, width: 120, x: 10, y: 20 },
    viewport: { height: 720, width: 1280 },
    ...overrides,
  };
}

function createPropertyChange(args: {
  after: string;
  afterPriority?: string;
  before: string;
  beforePriority?: string;
  property?: string;
}) {
  return {
    after: { priority: args.afterPriority ?? '', value: args.after },
    before: { priority: args.beforePriority ?? '', value: args.before },
    order: 1,
    property: args.property ?? 'font-size',
  };
}

describe('browser annotation session live identity', () => {
  it('groups text, property, and comment evidence by the same Element identity', () => {
    const session = createBrowserAnnotationSession();
    const evidence = createEvidence();
    const target = createTarget();

    session.recordTextChange({ after: 'New', before: 'Old', evidence, target });
    session.recordPropertyChanges({
      changes: [createPropertyChange({ after: '24px', before: '16px' })],
      evidence,
      target,
    });
    expect(session.setComment({ comment: 'Prominent', evidence, target })).toBe(1);

    expect(session.captureSnapshot().domRecords).toEqual([
      expect.objectContaining({
        annotationId: 1,
        comment: 'Prominent',
        markerNumber: 1,
        propertyChanges: [createPropertyChange({ after: '24px', before: '16px' })],
        textChange: { after: 'New', before: 'Old' },
      }),
    ]);
    expect(session.getAnnotationId(target)).toBe(1);
    expect(session.getLiveTarget(1)).toBe(target);
  });

  it('publishes multiple text inputs as one rollback-capable session mutation', () => {
    const session = createBrowserAnnotationSession();
    const listener = vi.fn();
    const first = createTarget();
    const second = createTarget();
    const rollbackPoint = session.captureFailedMutationRollbackPoint();
    session.subscribe(listener);

    session.recordTextChanges([
      {
        after: 'First after',
        before: 'First before',
        evidence: createEvidence('#first'),
        target: first,
      },
      {
        after: 'Second after',
        before: 'Second before',
        evidence: createEvidence('#second'),
        target: second,
      },
    ]);

    expect(listener).toHaveBeenCalledOnce();
    expect(session.captureSnapshot().domRecords).toHaveLength(2);
    expect(session.rollbackFailedMutation(rollbackPoint)).toBe(true);
    expect(session.captureSnapshot().domRecords).toEqual([]);
  });

  it('does not rebind a detached annotation to an SPA replacement with the same selector', () => {
    const session = createBrowserAnnotationSession();
    const evidence = createEvidence('#same');
    const original = createTarget();
    const replacement = createTarget();

    session.setComment({ comment: 'Original', evidence, target: original });
    session.setComment({ comment: 'Replacement', evidence, target: replacement });

    expect(session.captureSnapshot().domRecords).toEqual([
      expect.objectContaining({ annotationId: 1, comment: 'Original' }),
      expect.objectContaining({ annotationId: 2, comment: 'Replacement' }),
    ]);
    expect(session.getLiveTarget(1)).toBe(original);
    expect(session.getLiveTarget(2)).toBe(replacement);
  });

  it('keeps the original value and priority baseline and removes returned evidence', () => {
    const session = createBrowserAnnotationSession();
    const evidence = createEvidence();
    const target = createTarget();

    session.recordPropertyChanges({
      changes: [
        createPropertyChange({
          after: '18px',
          before: '16px',
          beforePriority: 'important',
        }),
      ],
      evidence,
      target,
    });
    session.recordPropertyChanges({
      changes: [createPropertyChange({ after: '20px', before: '18px' })],
      evidence,
      target,
    });

    expect(session.captureSnapshot().domRecords[0]?.propertyChanges[0]).toEqual(
      createPropertyChange({
        after: '20px',
        before: '16px',
        beforePriority: 'important',
      })
    );

    session.recordPropertyChanges({
      changes: [
        createPropertyChange({
          after: '16px',
          afterPriority: 'important',
          before: '20px',
        }),
      ],
      evidence,
      target,
    });
    expect(session.captureSnapshot().domRecords).toEqual([]);
    expect(session.getAnnotationId(target)).toBeNull();
  });

  it('keeps the marker number when an empty record is removed and re-added', () => {
    const session = createBrowserAnnotationSession();
    const evidence = createEvidence();
    const target = createTarget();

    expect(session.setComment({ comment: 'First', evidence, target })).toBe(1);
    expect(session.setComment({ comment: '', evidence, target })).toBeNull();
    expect(session.setComment({ comment: 'Again', evidence, target })).toBe(1);

    expect(session.captureSnapshot().domRecords).toEqual([
      expect.objectContaining({ annotationId: 2, markerNumber: 1 }),
    ]);
  });

  it('removes only comment evidence while text and style keep the DOM annotation alive', () => {
    const session = createBrowserAnnotationSession();
    const evidence = createEvidence();
    const target = createTarget();
    session.recordTextChange({ after: 'New', before: 'Old', evidence, target });
    session.recordPropertyChanges({
      changes: [createPropertyChange({ after: '24px', before: '16px' })],
      evidence,
      target,
    });
    session.setComment({ comment: 'Temporary', evidence, target });

    session.setComment({ comment: '', evidence, target });

    expect(session.captureSnapshot().domRecords).toEqual([
      expect.objectContaining({
        propertyChanges: [createPropertyChange({ after: '24px', before: '16px' })],
        textChange: { after: 'New', before: 'Old' },
      }),
    ]);
    expect(session.captureSnapshot().domRecords[0]).not.toHaveProperty('comment');
    expect(session.captureSnapshot().domRecords[0]).toHaveProperty('markerNumber', 1);
    expect(session.getAnnotationId(target)).toBe(1);
  });

  it('restores the original live target and identifiers through snapshot undo/redo', () => {
    const session = createBrowserAnnotationSession();
    const evidence = createEvidence();
    const target = createTarget();

    session.setComment({ comment: 'First', evidence, target });
    const withComment = session.captureSnapshot();
    session.setComment({ comment: '', evidence, target });
    const withoutComment = session.captureSnapshot();

    session.applySnapshot(withComment);
    expect(session.getAnnotationId(target)).toBe(1);
    expect(session.captureSnapshot().domRecords[0]).toMatchObject({
      annotationId: 1,
      markerNumber: 1,
    });

    session.applySnapshot(withoutComment);
    expect(session.getAnnotationId(target)).toBeNull();
    session.setComment({ comment: 'New', evidence, target });
    expect(session.captureSnapshot().domRecords[0]).toMatchObject({
      annotationId: 2,
      markerNumber: 1,
    });
  });

  it('restores allocators only for the exact failed synchronous mutation', () => {
    const session = createBrowserAnnotationSession();
    const evidence = createEvidence();
    const target = createTarget();
    const rollbackPoint = session.captureFailedMutationRollbackPoint();

    expect(session.setComment({ comment: 'Failed', evidence, target })).toBe(1);
    expect(session.rollbackFailedMutation(rollbackPoint)).toBe(true);
    expect(session.captureSnapshot()).toMatchObject({
      domRecords: [],
      nextAnnotationId: 1,
      nextMarkerNumber: 1,
      nextCreationOrder: 1,
    });
    expect(session.setComment({ comment: 'Retry', evidence, target })).toBe(1);
  });

  it('refuses a failed-mutation rollback after an intervening session mutation', () => {
    const session = createBrowserAnnotationSession();
    const evidence = createEvidence();
    const rollbackPoint = session.captureFailedMutationRollbackPoint();
    const first = createTarget();
    const second = createTarget();

    session.setComment({ comment: 'First', evidence, target: first });
    session.setComment({ comment: 'Second', evidence, target: second });

    expect(session.rollbackFailedMutation(rollbackPoint)).toBe(false);
    expect(session.captureSnapshot().domRecords).toEqual([
      expect.objectContaining({ comment: 'First', markerNumber: 1 }),
      expect.objectContaining({ comment: 'Second', markerNumber: 2 }),
    ]);
  });

  it('keeps detached evidence exportable without throwing', () => {
    const session = createBrowserAnnotationSession();
    const target = createTarget();
    session.setComment({ comment: 'Detached', evidence: createEvidence(), target });

    expect(() => session.captureSnapshot()).not.toThrow();
    expect(session.captureSnapshot().domRecords[0]?.comment).toBe('Detached');
  });
});

describe('Design Review annotation state', () => {
  it('restarts markers at 1 after net-zero edits without reserving deleted nodes', () => {
    const session = createBrowserAnnotationSession();
    const target = createTarget();
    const evidence = createEvidence();
    for (let index = 0; index < 4; index++) {
      session.recordPropertyChanges({
        target,
        evidence,
        changes: [createPropertyChange({ property: 'font-weight', before: '400', after: '700' })],
      });
      expect(session.captureSnapshot().domRecords[0]?.markerNumber).toBe(1);
      session.recordPropertyChanges({
        target,
        evidence,
        changes: [createPropertyChange({ property: 'font-weight', before: '700', after: '400' })],
      });
      expect(session.captureSnapshot().domRecords).toEqual([]);
    }
    expect(session.setComment({ target: createTarget(), evidence, comment: 'Other' })).toBe(1);
    expect(session.setComment({ target, evidence, comment: 'Same element' })).toBe(2);
  });

  it('keeps markers stable on delete, does not reserve nodes, and resets at 1 when empty', () => {
    const session = createBrowserAnnotationSession();
    const targets = Array.from({ length: 50 }, () => createTarget());
    targets.forEach((target, index) => {
      const marker = session.setComment({
        target,
        evidence: createEvidence(`#item-${index + 1}`),
        comment: `Comment ${index + 1}`,
      });
      expect(marker).toBe(index + 1);
    });

    // Delete #25 from the middle: all other numbers remain stable.
    session.clearDesignReview(targets[24]!);
    const afterDelete = session.captureSnapshot().domRecords.map((record) => record.markerNumber);
    expect(afterDelete).toHaveLength(49);
    expect(afterDelete).not.toContain(25);
    expect(afterDelete[0]).toBe(1);
    expect(afterDelete[23]).toBe(24);
    expect(afterDelete[24]).toBe(26);
    expect(afterDelete[48]).toBe(50);

    // Re-commenting on the deleted DOM node allocates #51 instead of reclaiming #25.
    expect(
      session.setComment({
        target: targets[24]!,
        evidence: createEvidence('#item-25'),
        comment: 'Re-commented',
      })
    ).toBe(51);

    // Deleting every review record one by one resets numbering to 1 when empty.
    for (const target of targets) {
      session.clearDesignReview(target);
    }
    expect(session.captureSnapshot().domRecords).toEqual([]);
    expect(session.captureSnapshot().nextMarkerNumber).toBe(1);
    expect(
      session.setComment({
        target: targets[0]!,
        evidence: createEvidence('#item-1'),
        comment: 'Fresh start',
      })
    ).toBe(1);
  });

  it('respects multi-page marker floor when the current page becomes empty', () => {
    const session = createBrowserAnnotationSession();
    const target = createTarget();
    session.setMarkerNumberFloor(4);
    expect(session.setComment({ target, evidence: createEvidence('#b1'), comment: 'Page B' })).toBe(
      4
    );
    session.clearDesignReview(target);
    expect(session.captureSnapshot().nextMarkerNumber).toBe(4);
    expect(
      session.setComment({ target, evidence: createEvidence('#b1'), comment: 'Page B again' })
    ).toBe(4);
  });

  it('clears 50 review records in one atomic publish while preserving frames, non-review text, and rollback', () => {
    const session = createBrowserAnnotationSession();
    const sharedTarget = createTarget();
    const pureTextTarget = createTarget();
    const targets = Array.from({ length: 49 }, () => createTarget());

    session.syncFrames([createFrameInput('frame-keep')]);
    session.recordTextChange({
      target: pureTextTarget,
      evidence: createEvidence('#pure-text'),
      before: 'Original',
      after: 'Edited',
    });
    session.recordTextChange({
      target: sharedTarget,
      evidence: createEvidence('#shared'),
      before: 'Before',
      after: 'After',
    });
    session.setComment({
      target: sharedTarget,
      evidence: createEvidence('#shared'),
      comment: 'Shared comment',
    });
    targets.forEach((target, index) => {
      session.setComment({
        target,
        evidence: createEvidence(`#review-${index + 2}`),
        comment: `Review ${index + 2}`,
      });
    });

    const beforeClear = session.captureSnapshot();
    const rollbackPoint = session.captureFailedMutationRollbackPoint();
    const listener = vi.fn();
    session.subscribe(listener);

    expect(session.clearAllDesignReview()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    const afterClear = session.captureSnapshot();
    expect(afterClear.nextMarkerNumber).toBe(1);
    expect(afterClear.nextAnnotationId).toBe(beforeClear.nextAnnotationId);
    expect(afterClear.frameOrders).toHaveLength(1);
    expect(afterClear.frameOrders[0]?.frameId).toBe('frame-keep');
    expect(afterClear.domRecords).toHaveLength(2);
    expect(afterClear.domRecords.every((record) => record.comment === undefined)).toBe(true);
    expect(afterClear.domRecords.every((record) => record.markerNumber === undefined)).toBe(true);
    expect(afterClear.domRecords.map((record) => record.textChange?.after)).toEqual([
      'Edited',
      'After',
    ]);

    // Calling clearAllDesignReview again when already clean is a no-op with 0 publishes.
    expect(session.clearAllDesignReview()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);

    // Failed-mutation rollback restores all 50 review records and marker counter atomically.
    expect(session.rollbackFailedMutation(rollbackPoint)).toBe(true);
    expect(session.captureSnapshot().domRecords).toHaveLength(51);
    expect(session.captureSnapshot().nextMarkerNumber).toBe(51);
  });

  it('keeps markers through Undo/Redo and review removal, but resets them for a new document', () => {
    const session = createBrowserAnnotationSession();
    const target = createTarget();
    const evidence = createEvidence();
    session.setComment({ target, evidence, comment: 'First' });
    const active = session.captureSnapshot();
    session.clearDesignReview(target);
    const removed = session.captureSnapshot();
    session.applySnapshot(active);
    session.applySnapshot(removed);
    expect(session.setComment({ target, evidence, comment: 'Restored' })).toBe(1);
    session.resetForDocument();
    expect(session.setComment({ target: createTarget(), evidence, comment: 'New document' })).toBe(
      1
    );
    expect(session.setComment({ target, evidence, comment: 'Old target, new session' })).toBe(2);
  });

  it('discards a failed mutation marker reservation before another target claims that number', () => {
    const session = createBrowserAnnotationSession();
    const target = createTarget();
    const evidence = createEvidence();
    const point = session.captureFailedMutationRollbackPoint();
    session.setComment({ target, evidence, comment: 'Failed' });
    expect(session.rollbackFailedMutation(point)).toBe(true);
    expect(session.setComment({ target: createTarget(), evidence, comment: 'Other' })).toBe(1);
    expect(session.setComment({ target, evidence, comment: 'Retry' })).toBe(2);
  });

  it('stores action metadata and clears only review-owned evidence', () => {
    const session = createBrowserAnnotationSession();
    const evidence = createEvidence();
    const target = createTarget();

    session.recordTextChange({ after: 'New', before: 'Old', evidence, target });
    session.recordPropertyChanges({
      changes: [createPropertyChange({ after: '24px', before: '16px' })],
      evidence,
      target,
    });
    session.setComment({ comment: 'Fix this', evidence, target });
    session.setDesignReviewAction({ action: 'fix', evidence, target });

    expect(session.captureSnapshot().domRecords[0]).toMatchObject({
      comment: 'Fix this',
      designReview: { action: 'fix' },
      markerNumber: 1,
      propertyChanges: [createPropertyChange({ after: '24px', before: '16px' })],
      textChange: { after: 'New', before: 'Old' },
    });

    session.clearDesignReview(target);

    expect(session.captureSnapshot().domRecords).toEqual([
      expect.objectContaining({
        propertyChanges: [],
        textChange: { after: 'New', before: 'Old' },
      }),
    ]);
    expect(session.captureSnapshot().domRecords[0]).not.toHaveProperty('comment');
    expect(session.captureSnapshot().domRecords[0]).not.toHaveProperty('designReview');
    expect(session.captureSnapshot().domRecords[0]).not.toHaveProperty('markerNumber');
  });

  it('allocates one marker for action-only and property-only feedback', () => {
    const session = createBrowserAnnotationSession();
    const evidence = createEvidence();
    const actionTarget = createTarget();
    const propertyTarget = createTarget();

    session.setDesignReviewAction({ action: 'verify', evidence, target: actionTarget });
    session.recordPropertyChanges({
      changes: [createPropertyChange({ after: '24px', before: '16px' })],
      evidence,
      target: propertyTarget,
    });

    expect(session.captureSnapshot().domRecords).toEqual([
      expect.objectContaining({ designReview: { action: 'verify' }, markerNumber: 1 }),
      expect.objectContaining({ markerNumber: 2, propertyChanges: [expect.any(Object)] }),
    ]);
  });

  it('notifies fence listeners only on boolean fence transitions without bumping revision or DOM listeners', () => {
    const session = createBrowserAnnotationSession();
    const domListener = vi.fn();
    const fenceListener = vi.fn();
    session.subscribe(domListener);
    const unsubscribe = session.subscribeDesignReviewMutationFence(fenceListener);
    const firstFence = session.acquireDesignReviewMutationFence();
    expect(firstFence).not.toBeNull();
    expect(session.acquireDesignReviewMutationFence()).toBeNull();
    expect(fenceListener).toHaveBeenCalledTimes(1);
    firstFence?.release();
    firstFence?.release();
    const secondFence = session.acquireDesignReviewMutationFence();
    firstFence?.release();
    expect(session.isDesignReviewMutationFenced()).toBe(true);
    expect(fenceListener).toHaveBeenCalledTimes(3);
    expect(domListener).not.toHaveBeenCalled();
    expect(session.getState().revision).toBe(0);
    session.resetForDocument();
    session.resetForDocument();
    secondFence?.release();
    expect(session.isDesignReviewMutationFenced()).toBe(false);
    expect(fenceListener).toHaveBeenCalledTimes(4);
    unsubscribe();
    session.acquireDesignReviewMutationFence()?.release();
    expect(fenceListener).toHaveBeenCalledTimes(4);
  });
});

describe('browser annotation session lifecycle', () => {
  it('keeps historical frame evidence when the current command did not change that frame', () => {
    const session = createBrowserAnnotationSession();
    const captured = createFrameInput('frame-1');
    const liveDrift = createFrameInput('frame-1', {
      rect: { height: 80, width: 120, x: 50, y: 20 },
    });

    session.syncFrames([captured]);
    session.syncFrames([liveDrift], []);

    expect(session.captureSnapshot().frameOrders).toEqual([
      expect.objectContaining({ frameId: 'frame-1', rect: captured.rect }),
    ]);

    session.syncFrames([], []);
    expect(session.captureSnapshot().frameOrders).toEqual([]);
  });

  it('tracks frame order and replaces only factual comment, preset, locator, and geometry evidence', () => {
    const session = createBrowserAnnotationSession();
    const listener = vi.fn();
    const first = createFrameInput('frame-1');
    const second = createFrameInput('frame-2', { comment: 'Original' });
    session.subscribe(listener);

    session.syncFrames([first, second]);
    session.syncFrames([first, second]);
    const updatedSecond = createFrameInput('frame-2', {
      kind: 'linked',
      linkedElementSelector: '#replacement',
      rect: { height: 140, width: 220, x: 30, y: 40 },
    });
    delete updatedSecond.borderPresetName;
    session.syncFrames([updatedSecond, createFrameInput('frame-3')]);

    expect(session.captureSnapshot().frameOrders).toEqual([
      {
        ...updatedSecond,
        creationOrder: 2,
        frameName: 'Frame 2',
      },
      {
        ...createFrameInput('frame-3'),
        creationOrder: 3,
        frameName: 'Frame 3',
      },
    ]);
    expect(session.captureSnapshot().frameOrders[0]).not.toHaveProperty('comment');
    expect(session.captureSnapshot().frameOrders[0]).not.toHaveProperty('borderPresetName');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('publishes real mutations, isolates evidence, and resets the document session', () => {
    const session = createBrowserAnnotationSession();
    const listener = vi.fn();
    const evidence = createEvidence();
    const target = createTarget();
    session.subscribe(listener);

    session.recordTextChange({ after: 'Same', before: 'Same', evidence, target });
    expect(listener).not.toHaveBeenCalled();
    session.setComment({ comment: 'Comment', evidence, target });
    evidence.nodePosition.x = 900;
    expect(session.captureSnapshot().domRecords[0]?.evidence.nodePosition.x).toBe(20);

    session.resetForDocument();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(session.captureSnapshot()).toMatchObject({
      domRecords: [],
      frameOrders: [],
      nextAnnotationId: 1,
      nextMarkerNumber: 1,
      nextCreationOrder: 1,
    });
  });

  it('commits mutations even when one subscriber fails', () => {
    const session = createBrowserAnnotationSession();
    const followingListener = vi.fn();
    session.subscribe(() => {
      throw new Error('listener failed');
    });
    session.subscribe(followingListener);

    expect(() =>
      session.setComment({
        comment: 'Committed',
        evidence: createEvidence(),
        target: createTarget(),
      })
    ).not.toThrow();
    expect(followingListener).toHaveBeenCalledOnce();
  });
});

it('rebinds restored comments and text to the new document without merging an unrelated target', () => {
  const source = createBrowserAnnotationSession();
  const oldTarget = createTarget();
  source.recordTextChange({
    after: 'New',
    before: 'Old',
    evidence: createEvidence(),
    target: oldTarget,
  });
  source.setComment({ comment: 'Keep this note', evidence: createEvidence(), target: oldTarget });
  const restored = createBrowserAnnotationSession();
  restored.applySnapshot(source.captureSnapshot());
  const newTarget = createTarget();
  restored.rebindTargets(() => newTarget);
  expect(restored.getAnnotationId(newTarget)).toBe(1);
  expect(restored.getAnnotationId(oldTarget)).toBeNull();
  restored.setComment({ comment: 'Updated', evidence: createEvidence(), target: newTarget });
  expect(restored.captureSnapshot().domRecords).toHaveLength(1);
  expect(restored.captureSnapshot().domRecords[0]).toMatchObject({
    annotationId: 1,
    markerNumber: 1,
    comment: 'Updated',
    textChange: { before: 'Old', after: 'New' },
  });
});

it('publishes a multi-target marker edit once and keeps the existing rollback revision guard', () => {
  const session = createBrowserAnnotationSession();
  const first = createTarget();
  const second = createTarget();
  const rollback = session.captureFailedMutationRollbackPoint();
  const changed = vi.fn();
  session.subscribe(changed);
  session.setTextMarkerGroups(
    [first, second].map((target, index) => ({
      target,
      evidence: createEvidence(),
      markers: [{ id: String(index), source: 'Text', start: 0, end: 4, color: '#ff0000' }],
    }))
  );
  expect(changed).toHaveBeenCalledOnce();
  expect(session.captureSnapshot().domRecords).toHaveLength(2);
  expect(session.rollbackFailedMutation(rollback)).toBe(true);
  expect(session.captureSnapshot().domRecords).toEqual([]);
  const stale = session.captureFailedMutationRollbackPoint();
  session.setTextMarkers({
    target: first,
    evidence: createEvidence(),
    markers: [{ id: 'new', source: 'Text', start: 0, end: 4, color: '#000000' }],
  });
  session.setComment({ target: first, evidence: createEvidence(), comment: 'Keep unrelated edit' });
  expect(session.rollbackFailedMutation(stale)).toBe(false);
  expect(session.captureSnapshot().domRecords[0]?.comment).toBe('Keep unrelated edit');
});
