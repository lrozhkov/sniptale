// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, beforeAll } from 'vitest';
import {
  loadCompositionCatalogFixture,
  prepareCompositionTranslations,
} from '../../composition/catalog-fixture.test-support';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadCompositionCatalogFixture>[0]) =>
    loadCompositionCatalogFixture(locale),
}));

beforeAll(() => prepareCompositionTranslations('gallery', 'en'));
import {
  ReviewTimelineResizeGuide,
  useReviewGestureGuide,
  useReviewResizeBoundary,
  type ReviewKeyDragDraft,
} from './timeline-resize-guide';

vi.mock('../../platform/i18n/locale/hook', () => ({ useAppLocale: () => 'en' }));

function Boundary(props: { gesture: object; time: number; before?: number; after?: number }) {
  useReviewResizeBoundary(
    props.gesture,
    props.time,
    props.before === undefined ? null : { start: 0, end: props.before },
    props.after === undefined ? null : { start: 0, end: props.after }
  );
  return null;
}

it('preserves the current boundary through stale cleanup and scroll, then resets with its source', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const viewport = document.createElement('div');
  Object.defineProperty(viewport, 'clientWidth', { value: 600 });
  const root = createRoot(host);
  const first = {};
  const second = {};
  const render = (old: boolean, current: boolean, source = 'one') =>
    act(() =>
      root.render(
        <ReviewTimelineResizeGuide
          key={source}
          hover={null}
          viewport={{ current: viewport }}
          gutter={20}
          width={1000}
          duration={10}
        >
          {old ? <Boundary key="first" gesture={first} time={2} /> : null}
          {current ? <Boundary key="second" gesture={second} time={4} /> : null}
        </ReviewTimelineResizeGuide>
      )
    );
  const guide = () => host.querySelector<HTMLElement>('[data-resizing]');
  try {
    render(true, false);
    expect(guide()?.style.left).toBe('calc(19.5px + 0.2 * (100% - 20px))');
    render(true, true);
    expect(guide()?.style.left).toBe('calc(19.5px + 0.4 * (100% - 20px))');
    render(false, true);
    expect(guide()?.style.left).toBe('calc(19.5px + 0.4 * (100% - 20px))');
    act(() => {
      viewport.scrollLeft = 450;
      viewport.dispatchEvent(new Event('scroll'));
    });
    expect(guide()).toBeNull();
    act(() => {
      viewport.scrollLeft = 300;
      viewport.dispatchEvent(new Event('scroll'));
    });
    expect(guide()?.style.left).toBe('calc(19.5px + 0.4 * (100% - 20px))');
    render(false, false, 'two');
    expect(guide()).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('updates the overlay without rendering unrelated track children', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const gesture = {};
  let renders = 0;
  function Track() {
    renders++;
    return <span>Track</span>;
  }
  function Gesture() {
    const [time, setTime] = useState(1);
    useReviewResizeBoundary(gesture, time);
    return <button onClick={() => setTime(2)}>Resize</button>;
  }
  try {
    act(() =>
      root.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={10}
        >
          <Track />
          <Gesture />
        </ReviewTimelineResizeGuide>
      )
    );
    act(() => host.querySelector('button')!.click());
    expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe(
      'calc(20% - 0.5px)'
    );
    expect(renders).toBe(1);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('shows accepted duration and signed change, including shortening and rounded zero', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const gesture = {};
  const render = (after: number | null) =>
    act(() =>
      root.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={10}
        >
          {after === null ? null : <Boundary gesture={gesture} time={4} before={2} after={after} />}
        </ReviewTimelineResizeGuide>
      )
    );
  const text = () =>
    host.querySelector('[data-ui="gallery.videoReview.resizeDuration"]')?.textContent;
  try {
    render(3.25);
    expect(text()).toContain('3.25');
    expect(text()).toContain('2.00');
    expect(text()).toContain('+1.25');
    render(1.5);
    expect(text()).toContain('−0.50');
    render(1.999);
    expect(text()).not.toContain('−');
    expect(text()).toContain('0.00');
    render(null);
    expect(text()).toBeUndefined();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('reports accepted boundary time changes once per value and clears on end or source reset', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onBoundaryTime = vi.fn();
  const first = {};
  const second = {};
  const render = (
    props: {
      source?: string;
      first?: { time: number; after: number } | null;
      second?: { time: number; after: number } | null;
    } = {}
  ) =>
    act(() =>
      root.render(
        <ReviewTimelineResizeGuide
          key={props.source ?? 'one'}
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={10}
          onBoundaryTime={onBoundaryTime}
        >
          {props.first ? (
            <Boundary
              key="first"
              gesture={first}
              time={props.first.time}
              before={2}
              after={props.first.after}
            />
          ) : null}
          {props.second ? (
            <Boundary
              key="second"
              gesture={second}
              time={props.second.time}
              before={2}
              after={props.second.after}
            />
          ) : null}
        </ReviewTimelineResizeGuide>
      )
    );
  try {
    render();
    expect(onBoundaryTime).not.toHaveBeenCalled();

    render({ first: { time: 2.5, after: 2.5 } });
    expect(onBoundaryTime.mock.calls).toEqual([[2.5]]);

    // Updating only durations without changing the accepted edge must not emit a duplicate request.
    render({ first: { time: 2.5, after: 3 } });
    expect(onBoundaryTime.mock.calls).toEqual([[2.5]]);

    // A newer gesture supersedes the old one; stale cleanup from the first gesture cannot clear it.
    render({ first: { time: 2.5, after: 3 }, second: { time: 4.25, after: 4.25 } });
    expect(onBoundaryTime.mock.calls).toEqual([[2.5], [4.25]]);
    render({ first: null, second: { time: 4.25, after: 4.25 } });
    expect(onBoundaryTime.mock.calls).toEqual([[2.5], [4.25]]);

    // Clearing the active gesture emits null once.
    render({ first: null, second: null });
    expect(onBoundaryTime.mock.calls).toEqual([[2.5], [4.25], [null]]);

    // Switching source while a resize guide is active clears on unmount without leaving stale state.
    render({ source: 'one', first: { time: 6, after: 4 } });
    expect(onBoundaryTime.mock.calls).toEqual([[2.5], [4.25], [null], [6]]);
    render({ source: 'two', first: null });
    expect(onBoundaryTime.mock.calls).toEqual([[2.5], [4.25], [null], [6], [null]]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('publishes point gesture time without duration delta and clears on null, NaN, or unmount', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onBoundaryTime = vi.fn();
  const gesture = {};
  function PointGesture({ time }: { time: number | null }) {
    useReviewGestureGuide(gesture, time);
    return null;
  }
  const render = (time: number | null, mounted = true) =>
    act(() =>
      root.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={10}
          onBoundaryTime={onBoundaryTime}
        >
          {mounted ? <PointGesture time={time} /> : null}
        </ReviewTimelineResizeGuide>
      )
    );
  try {
    render(null);
    expect(onBoundaryTime).not.toHaveBeenCalled();
    expect(host.querySelector('[data-resizing]')).toBeNull();

    render(3.5);
    expect(onBoundaryTime.mock.calls).toEqual([[3.5]]);
    expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe(
      'calc(35% - 0.5px)'
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.resizeDuration"]')).toBeNull();

    render(Number.NaN);
    expect(onBoundaryTime.mock.calls).toEqual([[3.5], [null]]);
    expect(host.querySelector('[data-resizing]')).toBeNull();

    render(6.25);
    expect(onBoundaryTime.mock.calls).toEqual([[3.5], [null], [6.25]]);
    render(6.25, false);
    expect(onBoundaryTime.mock.calls).toEqual([[3.5], [null], [6.25], [null]]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('forwards optional key-drag draft with display time and keeps resize continuity inactive', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onBoundaryTime = vi.fn();
  const onResizeBoundaryActive = vi.fn();
  const gesture = {};
  const resizeGesture = {};
  const draftA: ReviewKeyDragDraft = (advanced) => advanced;
  const draftB: ReviewKeyDragDraft = (advanced) => ({ ...advanced });
  function KeyGesture(props: {
    time: number | null;
    draft?: ReviewKeyDragDraft | null | undefined;
  }) {
    useReviewGestureGuide(gesture, props.time, props.draft);
    return null;
  }
  const render = (props: {
    keyTime?: number | null;
    draft?: ReviewKeyDragDraft | null;
    resizeTime?: number | null;
  }) =>
    act(() =>
      root.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={10}
          onBoundaryTime={onBoundaryTime}
          onResizeBoundaryActive={onResizeBoundaryActive}
        >
          {props.resizeTime != null ? (
            <Boundary gesture={resizeGesture} time={props.resizeTime} />
          ) : null}
          {props.keyTime !== undefined ? (
            <KeyGesture time={props.keyTime} draft={props.draft} />
          ) : null}
        </ReviewTimelineResizeGuide>
      )
    );
  try {
    render({ keyTime: 2.5, draft: draftA });
    expect(onBoundaryTime.mock.calls).toEqual([[2.5, draftA]]);
    expect(onResizeBoundaryActive).toHaveBeenLastCalledWith(false);

    // Updating only the draft at the same display time emits the new paired sample.
    render({ keyTime: 2.5, draft: draftB });
    expect(onBoundaryTime.mock.calls).toEqual([
      [2.5, draftA],
      [2.5, draftB],
    ]);

    render({ keyTime: null, draft: null });
    expect(onBoundaryTime.mock.calls).toEqual([[2.5, draftA], [2.5, draftB], [null]]);
    expect(onResizeBoundaryActive).toHaveBeenLastCalledWith(false);

    // Ordinary interval resize activates resize continuity while publishing time only.
    render({ resizeTime: 4 });
    expect(onBoundaryTime.mock.calls.at(-1)).toEqual([4]);
    expect(onResizeBoundaryActive).toHaveBeenLastCalledWith(true);

    render({ resizeTime: null });
    expect(onResizeBoundaryActive).toHaveBeenLastCalledWith(false);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('commits resize handoff once for the active resize gesture only', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onResizeCommit = vi.fn();
  const first = {};
  const second = {};
  const point = {};
  let commitFirst: (gesture: object | null) => void = () => {};
  let commitSecond: (gesture: object | null) => void = () => {};
  function ResizeBoundary(props: {
    gesture: object | null;
    time: number | null;
    onHandle(commit: (gesture: object | null) => void): void;
  }) {
    const commit = useReviewResizeBoundary(props.gesture, props.time);
    props.onHandle(commit);
    return null;
  }
  function PointBoundary(props: { time: number | null }) {
    useReviewGestureGuide(point, props.time);
    return null;
  }
  const render = (props: {
    first?: number | null;
    second?: number | null;
    point?: number | null;
  }) =>
    act(() =>
      root.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={10}
          onResizeCommit={onResizeCommit}
        >
          <ResizeBoundary
            gesture={props.first != null ? first : null}
            time={props.first ?? null}
            onHandle={(commit) => {
              commitFirst = commit;
            }}
          />
          <ResizeBoundary
            gesture={props.second != null ? second : null}
            time={props.second ?? null}
            onHandle={(commit) => {
              commitSecond = commit;
            }}
          />
          <PointBoundary time={props.point ?? null} />
        </ReviewTimelineResizeGuide>
      )
    );
  try {
    render({ first: 3 });
    // Stale/unrelated gesture cannot commit the active boundary.
    commitFirst(second);
    expect(onResizeCommit).not.toHaveBeenCalled();

    // Active resize gesture commits once; repeated calls are idempotent.
    commitFirst(first);
    commitFirst(first);
    expect(onResizeCommit).toHaveBeenCalledTimes(1);

    // Clearing the boundary invalidates post-clear commit calls.
    render({ first: 4 });
    render({ first: null });
    commitFirst(first);
    expect(onResizeCommit).toHaveBeenCalledTimes(1);

    // A newer resize gesture supersedes the older one.
    render({ first: 2, second: 5 });
    commitFirst(first);
    expect(onResizeCommit).toHaveBeenCalledTimes(1);
    commitSecond(second);
    expect(onResizeCommit).toHaveBeenCalledTimes(2);

    // Point gestures never admit resize handoff.
    render({ point: 6 });
    commitFirst(point);
    expect(onResizeCommit).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('defers async resize handoff until settlement and cancels on invalidation or new gesture', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onBoundaryTime = vi.fn();
  const approve = vi.fn();
  const cancelHandle = vi.fn();
  let cancelFromOwner: (() => void) | null = null;
  const onResizeCommitPending = vi.fn((onCancel: () => void) => {
    cancelFromOwner = onCancel;
    return { approve, cancel: cancelHandle };
  });
  const first = {};
  const second = {};
  let commitFirst: ReturnType<typeof useReviewResizeBoundary> = () => {};
  function ResizeBoundary(props: { gesture: object | null; time: number | null }) {
    commitFirst = useReviewResizeBoundary(props.gesture, props.time);
    return null;
  }
  const render = (gesture: object | null, time: number | null) =>
    act(() =>
      root.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={10}
          onBoundaryTime={onBoundaryTime}
          onResizeCommitPending={onResizeCommitPending}
        >
          <ResizeBoundary gesture={gesture} time={time} />
        </ReviewTimelineResizeGuide>
      )
    );
  const deferred = () => {
    let resolve!: (value: boolean) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<boolean>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  };
  try {
    // 1. Accepted async outcome holds boundary clear until resolution, then approves and clears.
    render(first, 3);
    const accepted = deferred();
    commitFirst(first, accepted.promise);
    render(null, null);
    expect(approve).not.toHaveBeenCalled();
    expect(onBoundaryTime.mock.calls).toEqual([[3]]);
    await act(async () => {
      accepted.resolve(true);
      await accepted.promise;
    });
    expect(approve).toHaveBeenCalledTimes(1);
    expect(onBoundaryTime.mock.calls).toEqual([[3], [null]]);

    // 2. False outcome cancels handle and flushes boundary clear without approving.
    onBoundaryTime.mockClear();
    approve.mockClear();
    cancelHandle.mockClear();
    render(first, 4);
    const refused = deferred();
    commitFirst(first, refused.promise);
    render(null, null);
    expect(onBoundaryTime.mock.calls).toEqual([[4]]);
    await act(async () => {
      refused.resolve(false);
      await refused.promise;
    });
    expect(approve).not.toHaveBeenCalled();
    expect(cancelHandle).toHaveBeenCalledTimes(1);
    expect(onBoundaryTime.mock.calls).toEqual([[4], [null]]);

    // 3. Rejected promise cancels handle and flushes boundary clear without approving.
    onBoundaryTime.mockClear();
    cancelHandle.mockClear();
    render(first, 5);
    const rejected = deferred();
    commitFirst(first, rejected.promise);
    render(null, null);
    await act(async () => {
      rejected.reject(new Error('save failed'));
      await rejected.promise.catch(() => {});
    });
    expect(approve).not.toHaveBeenCalled();
    expect(cancelHandle).toHaveBeenCalledTimes(1);
    expect(onBoundaryTime.mock.calls).toEqual([[5], [null]]);

    // 4. Owner cancellation flushes clear immediately and ignores late true settlement.
    onBoundaryTime.mockClear();
    approve.mockClear();
    render(first, 6);
    const late = deferred();
    commitFirst(first, late.promise);
    render(null, null);
    expect(onBoundaryTime.mock.calls).toEqual([[6]]);
    act(() => cancelFromOwner?.());
    expect(onBoundaryTime.mock.calls).toEqual([[6], [null]]);
    await act(async () => {
      late.resolve(true);
      await late.promise;
    });
    expect(approve).not.toHaveBeenCalled();

    // 5. Starting a new gesture cancels prior pending handle without clearing the new boundary.
    onBoundaryTime.mockClear();
    approve.mockClear();
    cancelHandle.mockClear();
    render(first, 7);
    const superseded = deferred();
    commitFirst(first, superseded.promise);
    render(null, null);
    render(second, 8);
    expect(cancelHandle).toHaveBeenCalledTimes(1);
    expect(onBoundaryTime.mock.calls).toEqual([[7], [8]]);
    await act(async () => {
      superseded.resolve(true);
      await superseded.promise;
    });
    expect(approve).not.toHaveBeenCalled();
    expect(onBoundaryTime.mock.calls).toEqual([[7], [8]]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
