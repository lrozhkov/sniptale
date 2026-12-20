// @vitest-environment jsdom
import { act, Profiler, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  REVIEW_TIMELINE_DRAG_HOLD_MS,
  advanceReviewTimelineDragIntent,
  createReviewTimelineDragIntent,
  hasReviewTimelineDragIntent,
  updateReviewRangeDrag,
  reviewPlaneLane,
  useReviewTimelinePlaneDrag,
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
