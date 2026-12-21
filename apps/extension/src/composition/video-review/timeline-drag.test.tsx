// @vitest-environment jsdom
import { act, Profiler, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  REVIEW_TIMELINE_DRAG_HOLD_MS,
  advanceReviewRangeDrag,
  advanceReviewTimelineDragIntent,
  cancelReviewRangeDrag,
  createReviewTimelineDragIntent,
  hasReviewTimelineDragIntent,
  releaseCapturedPointerDrag,
  releaseCapturedPointerDragOnPointerUp,
  startReviewRangeDrag,
  updateReviewRangeDrag,
  reviewPlaneLane,
  useReviewTimelinePlaneDrag,
  type ReviewRangeDragState,
} from './timeline-drag';
import { useReviewNoteTransitions } from './note-transitions';

it.each(['position', 'style', 'composition'])(
  'seeks empty %s rows without stealing marker and grip gestures',
  (detail) => {
    const lane = document.createElement('div');
    if (detail === 'composition') lane.dataset['reviewTrack'] = detail;
    else lane.dataset['reviewDetail'] = detail;
    const blank = lane.appendChild(document.createElement('div'));
    const button = blank.appendChild(document.createElement('button'));
    expect(reviewPlaneLane(blank, false, false, true)).toBe('seek');
    expect(reviewPlaneLane(blank, true, true)).toBe('seek');
    expect(reviewPlaneLane(button, false, false, true)).toBe('control');
    const gap = document.createElement('div');
    expect(reviewPlaneLane(gap, false, false, true)).toBe('gap');
  }
);

it('retains source drawing across pending note completion and pointerup', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  let finish!: () => void;
  let admit!: () => void;
  let defer = true;
  const seek = vi.fn();
  const select = vi.fn();
  const commit = vi.fn();
  const clear = vi.fn();
  let handlers!: ReturnType<typeof useReviewTimelinePlaneDrag>;
  function Harness() {
    const transitions = useReviewNoteTransitions({
      isNew: () => defer,
      finishNew: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      onFailure: vi.fn(),
    });
    handlers = useReviewTimelinePlaneDrag({
      busy: transitions.pending,
      duration: 10,
      time: 0,
      selection: { kind: 'point', time: 0 },
      beforeAction: (action) => {
        admit = action;
        if (defer) transitions.beforeAction(action);
      },
      onSeek: seek,
      onSelect: select,
      onRangeCommit: commit,
      sourceRangeTool: true,
      onClearSelection: clear,
    });
    return (
      <div ref={handlers.plane}>
        <div data-ui="gallery.videoReview.sourceLane" />
      </div>
    );
  }
  try {
    act(() => root.render(<Harness />));
    const plane = host.firstElementChild! as HTMLDivElement;
    Object.assign(plane, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
      getBoundingClientRect: () => new DOMRect(0, 0, 100, 40),
    });
    const event = (x: number) =>
      ({
        button: 0,
        pointerId: 1,
        clientX: x,
        target: plane.firstElementChild,
        currentTarget: plane,
      }) as unknown as PointerEvent<HTMLDivElement>;
    act(() => {
      handlers.onPointerDown(event(20));
    });
    act(() => {
      handlers.onPointerMove(event(60));
      handlers.onPointerUp(event(60));
    });
    expect(seek).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    await act(async () => finish());
    defer = false;
    expect(clear).toHaveBeenCalledOnce();
    expect(seek).toHaveBeenCalledWith(2);
    expect(select).toHaveBeenCalledWith({ kind: 'range', start: 2, end: 6 });
    expect(commit).toHaveBeenCalledWith({ kind: 'range', start: 2, end: 6 });
    act(() => {
      handlers.onPointerDown(event(20));
      handlers.onPointerMove(event(40));
      handlers.onPointerCancel();
      admit();
    });
    expect(commit).toHaveBeenCalledOnce();
    act(() => {
      handlers.onPointerDown(event(20));
      handlers.onPointerMove(event(60));
      handlers.onPointerUp(event(60));
      root.unmount();
      admit();
    });
    expect(commit).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('does not commit or publish parent selection on every pointermove during a timeline range drag', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const commits = vi.fn();
  const seek = vi.fn();
  const select = vi.fn();
  const commit = vi.fn();
  const clear = vi.fn();
  let handlers!: ReturnType<typeof useReviewTimelinePlaneDrag>;
  function Harness() {
    handlers = useReviewTimelinePlaneDrag({
      busy: false,
      duration: 10,
      time: 0,
      selection: { kind: 'point', time: 0 },
      onSeek: seek,
      onSelect: select,
      onRangeCommit: commit,
      sourceRangeTool: true,
      onClearSelection: clear,
    });
    return (
      <div ref={handlers.plane}>
        <div data-ui="gallery.videoReview.sourceLane" />
      </div>
    );
  }
  try {
    act(() =>
      root.render(
        <Profiler id="timeline-range-drag" onRender={commits}>
          <Harness />
        </Profiler>
      )
    );
    const plane = host.firstElementChild! as HTMLDivElement;
    Object.assign(plane, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
      getBoundingClientRect: () => new DOMRect(0, 0, 100, 40),
    });
    const event = (x: number) =>
      ({
        button: 0,
        pointerId: 1,
        clientX: x,
        target: plane.firstElementChild,
        currentTarget: plane,
      }) as unknown as PointerEvent<HTMLDivElement>;

    act(() => {
      handlers.onPointerDown(event(20));
    });
    commits.mockClear();
    select.mockClear();

    // Baseline before fix: each pointermove calls setSourcePreview (+1 commit)
    // and props.onSelect (+1 parent selection update).
    for (const x of [30, 40, 50, 60, 70, 80]) {
      act(() => {
        handlers.onPointerMove(event(x));
      });
    }
    const moveCommits = commits.mock.calls.length;
    const moveSelectCalls = select.mock.calls.length;

    act(() => {
      handlers.onPointerUp(event(80));
    });
    expect(commit).toHaveBeenCalledExactlyOnceWith({ kind: 'range', start: 2, end: 8 });
    expect(moveSelectCalls).toBe(0);
    expect(moveCommits).toBeLessThanOrEqual(1);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('publishes live source range preview imperatively and restores cleanly on Escape and pointercancel', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const commits = vi.fn();
  const seek = vi.fn();
  const select = vi.fn();
  const commit = vi.fn();
  const clear = vi.fn();
  const initialSelection = { kind: 'point' as const, time: 1 };
  let handlers!: ReturnType<typeof useReviewTimelinePlaneDrag>;
  function Harness() {
    handlers = useReviewTimelinePlaneDrag({
      busy: false,
      duration: 10,
      time: 1,
      selection: initialSelection,
      onSeek: seek,
      onSelect: select,
      onRangeCommit: commit,
      sourceRangeTool: true,
      onClearSelection: clear,
    });
    return (
      <div ref={handlers.plane}>
        <div data-ui="gallery.videoReview.sourceLane" />
      </div>
    );
  }
  try {
    act(() =>
      root.render(
        <Profiler id="timeline-range-cancel" onRender={commits}>
          <Harness />
        </Profiler>
      )
    );
    const plane = host.firstElementChild! as HTMLDivElement;
    const releasePointerCapture = vi.fn();
    Object.assign(plane, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture,
      getBoundingClientRect: () => new DOMRect(0, 0, 100, 40),
    });
    const event = (x: number) =>
      ({
        button: 0,
        pointerId: 1,
        clientX: x,
        target: plane.firstElementChild,
        currentTarget: plane,
      }) as unknown as PointerEvent<HTMLDivElement>;

    const previewNotifications = vi.fn();
    const unsubscribe = handlers.previewSource.subscribe(previewNotifications);

    for (const cancelKind of ['escape', 'pointercancel'] as const) {
      commit.mockClear();
      select.mockClear();
      seek.mockClear();
      releasePointerCapture.mockClear();
      previewNotifications.mockClear();

      act(() => {
        handlers.onPointerDown(event(20));
      });
      commits.mockClear();
      select.mockClear();

      act(() => {
        handlers.onPointerMove(event(40));
        handlers.onPointerMove(event(60));
      });
      expect(handlers.previewSource.readSource()).toEqual({ kind: 'range', start: 2, end: 6 });
      expect(previewNotifications).toHaveBeenCalledTimes(2);
      expect(commits).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();

      act(() => {
        if (cancelKind === 'escape') {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        } else {
          handlers.onPointerCancel();
        }
      });
      expect(handlers.previewSource.readSource()).toBeNull();
      expect(releasePointerCapture).toHaveBeenCalledWith(1);
      expect(seek).toHaveBeenLastCalledWith(1, false);
      expect(select).toHaveBeenLastCalledWith(initialSelection);

      act(() => {
        handlers.onPointerUp(event(60));
      });
      expect(commit).not.toHaveBeenCalled();
    }

    select.mockClear();
    commit.mockClear();
    act(() => {
      handlers.onPointerDown(event(20));
      handlers.onPointerMove(event(70));
    });
    expect(handlers.previewSource.readSource()).toEqual({ kind: 'range', start: 2, end: 7 });
    act(() => {
      handlers.onPointerUp(event(70));
    });
    expect(handlers.previewSource.readSource()).toBeNull();
    expect(select).toHaveBeenLastCalledWith({ kind: 'range', start: 2, end: 7 });
    expect(commit).toHaveBeenCalledExactlyOnceWith({ kind: 'range', start: 2, end: 7 });
    unsubscribe();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('requires the hold window and 6px post-arm motion for body/key moves while rebasing pre-arm drift', () => {
  const drag = {
    x: 200,
    width: 1000,
    moved: false,
    dragIntent: createReviewTimelineDragIntent(200, 'move', 1000),
  };
  // Quick swipe-click with large lateral travel before hold expires must not activate drag.
  expect(updateReviewRangeDrag(drag, 240, 'move', 1000 + REVIEW_TIMELINE_DRAG_HOLD_MS - 1)).toBe(
    false
  );
  expect(drag.moved).toBe(false);
  expect(drag.x).toBe(240);

  // Hold expires without 6px post-arm motion: still inactive (no timer-only activation).
  expect(updateReviewRangeDrag(drag, 245, 'move', 1000 + REVIEW_TIMELINE_DRAG_HOLD_MS)).toBe(false);
  expect(drag.moved).toBe(false);
  expect(drag.x).toBe(240);

  // Intentional 6px movement after arming activates from the rebased anchor without jumping.
  expect(updateReviewRangeDrag(drag, 246, 'move', 1000 + REVIEW_TIMELINE_DRAG_HOLD_MS + 10)).toBe(
    true
  );
  expect(drag.moved).toBe(true);
  expect(drag.x).toBe(240);
  expect(updateReviewRangeDrag(drag, 241, 'move', 1000 + REVIEW_TIMELINE_DRAG_HOLD_MS + 20)).toBe(
    true
  );
  expect(drag.moved).toBe(true);
});

it('uses 6px inclusive after hold for move/key intent and immediate 4px inclusive for dedicated resize intent', () => {
  expect(hasReviewTimelineDragIntent(200, 195, 'move')).toBe(false);
  expect(hasReviewTimelineDragIntent(200, 194, 'move')).toBe(true);
  expect(hasReviewTimelineDragIntent(200, 205, 'key')).toBe(false);
  expect(hasReviewTimelineDragIntent(200, 206, 'key')).toBe(true);
  expect(hasReviewTimelineDragIntent(200, 197, 'resize')).toBe(false);
  expect(hasReviewTimelineDragIntent(200, 196, 'resize')).toBe(true);

  const keyIntent = createReviewTimelineDragIntent(200, 'key', 500);
  expect(advanceReviewTimelineDragIntent(keyIntent, 250, 560)).toBe(false);
  expect(keyIntent.armed).toBe(false);
  expect(keyIntent.anchorX).toBe(250);
  expect(advanceReviewTimelineDragIntent(keyIntent, 255, 500 + REVIEW_TIMELINE_DRAG_HOLD_MS)).toBe(
    false
  );
  expect(keyIntent.armed).toBe(true);
  expect(advanceReviewTimelineDragIntent(keyIntent, 256, 500 + REVIEW_TIMELINE_DRAG_HOLD_MS)).toBe(
    true
  );

  const resize = {
    x: 200,
    width: 1000,
    moved: false,
    dragIntent: createReviewTimelineDragIntent(200, 'resize', 1000),
  };
  expect(updateReviewRangeDrag(resize, 197, 'resize', 1000)).toBe(false);
  expect(resize.moved).toBe(false);
  expect(updateReviewRangeDrag(resize, 196, 'resize', 1000)).toBe(true);
  expect(resize.moved).toBe(true);
  expect(updateReviewRangeDrag(resize, 199, 'resize', 1000)).toBe(true);
  expect(resize.moved).toBe(true);
});

it('releases captured-node pointer drags in order and stops propagation before rejecting mismatched pointerId', () => {
  const order: string[] = [];
  const capturedNode = document.createElement('button');
  const otherTarget = document.createElement('div');
  let captured = true;
  Object.assign(capturedNode, {
    hasPointerCapture: vi.fn((id: number) => {
      order.push(`has:${id}:drag=${drag.current === null ? 'null' : 'active'}`);
      return captured;
    }),
    releasePointerCapture: vi.fn((id: number) => {
      order.push(`release:${id}:drag=${drag.current === null ? 'null' : 'active'}`);
      captured = false;
    }),
  });
  Object.assign(otherTarget, {
    hasPointerCapture: vi.fn(() => true),
    releasePointerCapture: vi.fn(),
  });
  const state = { node: capturedNode, pointerId: 7 };
  const drag: { current: typeof state | null } = { current: state };
  const resetPreview = vi.fn(() => order.push('resetPreview'));
  const stopMismatch = vi.fn(() => order.push('stop:mismatch'));

  const rejected = releaseCapturedPointerDragOnPointerUp(
    drag,
    {
      pointerId: 99,
      stopPropagation: stopMismatch,
      currentTarget: otherTarget,
    } as unknown as PointerEvent<HTMLElement>,
    resetPreview
  );
  expect(rejected).toBeNull();
  expect(stopMismatch).toHaveBeenCalledOnce();
  expect(drag.current).toBe(state);
  expect(capturedNode.hasPointerCapture).not.toHaveBeenCalled();
  expect(capturedNode.releasePointerCapture).not.toHaveBeenCalled();
  expect(resetPreview).not.toHaveBeenCalled();

  const stopMatch = vi.fn(() => order.push('stop:match'));
  const finished = releaseCapturedPointerDragOnPointerUp(
    drag,
    {
      pointerId: 7,
      stopPropagation: stopMatch,
      currentTarget: otherTarget,
    } as unknown as PointerEvent<HTMLElement>,
    resetPreview
  );
  expect(finished).toBe(state);
  expect(drag.current).toBeNull();
  expect(otherTarget.hasPointerCapture).not.toHaveBeenCalled();
  expect(otherTarget.releasePointerCapture).not.toHaveBeenCalled();
  expect(order).toEqual([
    'stop:mismatch',
    'stop:match',
    'has:7:drag=null',
    'release:7:drag=null',
    'resetPreview',
  ]);

  // Without active capture, skips releasePointerCapture while still clearing drag and resetting preview.
  order.length = 0;
  drag.current = state;
  const releasedWithoutCapture = releaseCapturedPointerDragOnPointerUp(
    drag,
    {
      pointerId: 7,
      stopPropagation: () => order.push('stop:uncaptured'),
    },
    resetPreview
  );
  expect(releasedWithoutCapture).toBe(state);
  expect(drag.current).toBeNull();
  expect(order).toEqual(['stop:uncaptured', 'has:7:drag=null', 'resetPreview']);

  // Direct release helper ignores nullish drags safely.
  expect(() => releaseCapturedPointerDrag(null)).not.toThrow();
  expect(() => releaseCapturedPointerDrag(undefined)).not.toThrow();
});

it('starts, advances, and cancels range drags with resize-edge timing and pointerId filtering', () => {
  const order: string[] = [];
  const lane = document.createElement('div');
  const block = lane.appendChild(document.createElement('div'));
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 40));
  const setPointerCapture = vi.fn((id: number) =>
    order.push(`capture:${id}:active=${drag.current !== null}`)
  );
  Object.assign(block, { setPointerCapture });
  const drag: {
    current: ReviewRangeDragState<'start' | 'end' | 'move', { cancel(): void }> | null;
  } = { current: null };
  const admission = {
    cancel: vi.fn(() => order.push(`admission:active=${drag.current !== null}`)),
  };
  const onResizeEdge = vi.fn((edge: 'start' | 'end') =>
    order.push(`resizeEdge:${edge}:active=${drag.current !== null}`)
  );
  const pointerEvent = (clientX: number, pointerId: number) =>
    ({
      clientX,
      altKey: false,
      pointerId,
      currentTarget: block,
    }) as unknown as PointerEvent<HTMLDivElement>;

  startReviewRangeDrag(drag, pointerEvent(200, 3), {
    range: { start: 2, end: 4 },
    edge: 'start',
    admission,
    onResizeEdge,
  });
  expect(order).toEqual(['resizeEdge:start:active=true', 'capture:3:active=true']);

  const onActivate = vi.fn();
  // Mismatched pointerId and sub-threshold motion do not activate.
  expect(advanceReviewRangeDrag(drag, pointerEvent(210, 9), onActivate)).toBeNull();
  expect(advanceReviewRangeDrag(drag, pointerEvent(203, 3), onActivate)).toBeNull();
  expect(onActivate).not.toHaveBeenCalled();
  // Resize activates at 4px inclusive once, then stays active without re-firing onActivate.
  expect(advanceReviewRangeDrag(drag, pointerEvent(204, 3), onActivate)).toBe(drag.current);
  expect(advanceReviewRangeDrag(drag, pointerEvent(220, 3), onActivate)).toBe(drag.current);
  expect(onActivate).toHaveBeenCalledOnce();

  // Mismatched pointerId cancel is ignored; matching pointerId clears drag, cancels admission, resets.
  const reset = vi.fn(() => order.push('reset'));
  order.length = 0;
  expect(cancelReviewRangeDrag(drag, { pointerId: 9 }, reset)).toBe(false);
  expect(drag.current).not.toBeNull();
  expect(cancelReviewRangeDrag(drag, { pointerId: 3 }, reset)).toBe(true);
  expect(drag.current).toBeNull();
  expect(order).toEqual(['admission:active=false', 'reset']);

  // Move gesture does not fire onResizeEdge on start.
  onResizeEdge.mockClear();
  startReviewRangeDrag(drag, pointerEvent(200, 4), {
    range: { start: 2, end: 4 },
    edge: 'move',
    admission,
    onResizeEdge,
  });
  expect(onResizeEdge).not.toHaveBeenCalled();
});
