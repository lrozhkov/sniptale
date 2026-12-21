import type { ClipResizePreview } from '../../workflows/video-review/sequence-frames';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { translate, formatNumber, useAppLocale } from '../../platform/i18n';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import { ReviewTimelineHoverGuide } from './timeline-hover';

/** Short-lived pure patch over current authored state for advisory key-drag preview only. */
export type ReviewKeyDragDraft = (advanced: QuickEditAdvancedState) => QuickEditAdvancedState;

export type ReviewBoundaryDraft = ReviewKeyDragDraft | ClipResizePreview;

/** One key-drop continuity receipt; instruments report exact acceptance or rejection. */
export type ReviewKeyDropHandle = {
  accept(resultTime: number): void;
  reject(): void;
};

const NOOP_KEY_DROP: ReviewKeyDropHandle = {
  accept() {},
  reject() {},
};

/** Scoped pending handoff receipt for async resize commits. */
export type ReviewResizeCommitHandle = {
  approve(): void;
  cancel(): void;
};

type ResizeCommitOutcome = boolean | void | Promise<boolean | void>;

function isPromiseLike(value: unknown): value is PromiseLike<boolean | void> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

type Range = { start: number; end: number };
type Durations = { before: number; after: number };
type BoundaryKind = 'resize' | 'gesture';
type Boundary = {
  gesture: object;
  time: number;
  kind: BoundaryKind;
  durations?: Durations | undefined;
  draft?: ReviewBoundaryDraft | undefined;
};
type PublishBoundary = (
  gesture: object,
  time: number | null,
  durations?: Durations,
  kind?: BoundaryKind,
  draft?: ReviewBoundaryDraft
) => void;
type CommitResizeBoundary = <T extends ResizeCommitOutcome = void>(
  gesture: object | null,
  outcome?: T | (() => T)
) => T | undefined;
const BoundaryContext = createContext<PublishBoundary>(() => {});
const ResizeCommitContext = createContext<CommitResizeBoundary>((_gesture, outcome) =>
  typeof outcome === 'function' ? outcome() : outcome
);
const KeyDropContext = createContext<() => ReviewKeyDropHandle>(() => NOOP_KEY_DROP);

/** One disposable visual owner; track owners retain capture, constraints and commit authority. */
export function ReviewTimelineResizeGuide(
  props: Parameters<typeof ReviewTimelineHoverGuide>[0] & {
    duration: number;
    plane?: RefObject<HTMLDivElement | null> | undefined;
    onBoundaryTime?: ((time: number | null, draft?: ReviewBoundaryDraft) => void) | undefined;
    onResizeBoundaryActive?: ((active: boolean) => void) | undefined;
    onResizeCommit?: (() => void) | undefined;
    onResizeCommitPending?: ((onCancel: () => void) => ReviewResizeCommitHandle | null) | undefined;
    onResizeCommitScope?: ((active: boolean) => void) | undefined;
    onKeyDropBegin?: (() => ReviewKeyDropHandle) | undefined;
    children: ReactNode;
  }
) {
  const {
    plane,
    onBoundaryTime,
    onResizeBoundaryActive,
    onResizeCommit,
    onResizeCommitPending,
    onResizeCommitScope,
    onKeyDropBegin,
    children,
    ...guideProps
  } = props;
  const [boundary, setBoundary] = useState<Boundary | null>(null);
  const boundaryRef = useRef<Boundary | null>(null);
  boundaryRef.current = boundary;
  const [, refreshScroll] = useState(0);
  const activeResizeGesture = useRef<object | null>(null);
  const pendingResizeCommit = useRef<{ token: object; cancel(): void } | null>(null);
  const publish = useCallback<PublishBoundary>(
    (gesture, time, durations, kind = 'resize', draft) => {
      if (time === null) {
        if (activeResizeGesture.current === gesture) activeResizeGesture.current = null;
      } else {
        pendingResizeCommit.current?.cancel();
        activeResizeGesture.current = kind === 'resize' ? gesture : null;
      }
      setBoundary((current) =>
        time === null
          ? current?.gesture === gesture
            ? null
            : current
          : current?.gesture === gesture &&
              current.time === time &&
              current.kind === kind &&
              current.durations?.before === durations?.before &&
              current.durations?.after === durations?.after &&
              current.draft === draft
            ? current
            : { gesture, time, kind, durations, draft }
      );
    },
    []
  );
  const active = boundary !== null;
  const resizeActive = boundary?.kind === 'resize';
  const boundaryTime = boundary?.time ?? null;
  const boundaryDraft = boundary?.draft;
  const latestOnBoundaryTime = useRef(onBoundaryTime);
  latestOnBoundaryTime.current = onBoundaryTime;
  const latestOnResizeBoundaryActive = useRef(onResizeBoundaryActive);
  latestOnResizeBoundaryActive.current = onResizeBoundaryActive;
  const latestOnResizeCommit = useRef(onResizeCommit);
  latestOnResizeCommit.current = onResizeCommit;
  const latestOnResizeCommitPending = useRef(onResizeCommitPending);
  latestOnResizeCommitPending.current = onResizeCommitPending;
  const latestOnResizeCommitScope = useRef(onResizeCommitScope);
  latestOnResizeCommitScope.current = onResizeCommitScope;
  const latestOnKeyDropBegin = useRef(onKeyDropBegin);
  latestOnKeyDropBegin.current = onKeyDropBegin;
  const reported = useRef<{
    callback: ((time: number | null, draft?: ReviewBoundaryDraft) => void) | undefined;
    time: number | null;
    draft: ReviewBoundaryDraft | undefined;
  }>({ callback: undefined, time: null, draft: undefined });
  const flushDeferredBoundaryClear = useCallback(() => {
    if (boundaryRef.current !== null || reported.current.time === null) return;
    const callback = reported.current.callback;
    reported.current = { callback, time: null, draft: undefined };
    callback?.(null);
  }, []);
  const commitResize = useCallback<CommitResizeBoundary>(
    <T extends ResizeCommitOutcome = void>(
      gesture: object | null,
      outcome?: T | (() => T)
    ): T | undefined => {
      const matched = Boolean(gesture && activeResizeGesture.current === gesture);
      let resolved: T | undefined;
      if (typeof outcome === 'function') {
        if (!matched) return outcome();
        latestOnResizeCommitScope.current?.(true);
        try {
          resolved = outcome();
        } finally {
          latestOnResizeCommitScope.current?.(false);
        }
      } else {
        if (!matched) return outcome;
        resolved = outcome;
      }
      activeResizeGesture.current = null;
      if (resolved === false) return resolved;
      if (!isPromiseLike(resolved)) {
        latestOnResizeCommit.current?.();
        return resolved;
      }
      const pendingCommit = latestOnResizeCommitPending.current;
      if (!pendingCommit) return resolved;
      const token = {};
      let settled = false;
      const cancelFromOwner = () => {
        if (settled || pendingResizeCommit.current?.token !== token) return;
        settled = true;
        pendingResizeCommit.current = null;
        flushDeferredBoundaryClear();
      };
      const handle = pendingCommit(cancelFromOwner);
      if (!handle) return resolved;
      pendingResizeCommit.current = {
        token,
        cancel() {
          if (settled || pendingResizeCommit.current?.token !== token) return;
          settled = true;
          pendingResizeCommit.current = null;
          handle.cancel();
        },
      };
      const settle = (accepted: boolean) => {
        if (settled || pendingResizeCommit.current?.token !== token) return;
        settled = true;
        pendingResizeCommit.current = null;
        if (accepted) handle.approve();
        else handle.cancel();
        flushDeferredBoundaryClear();
      };
      resolved.then(
        (result) => settle(result !== false),
        () => settle(false)
      );
      return resolved;
    },
    [flushDeferredBoundaryClear]
  );
  const beginKeyDrop = useCallback(
    (): ReviewKeyDropHandle => latestOnKeyDropBegin.current?.() ?? NOOP_KEY_DROP,
    []
  );
  useLayoutEffect(() => {
    onResizeBoundaryActive?.(resizeActive);
  }, [resizeActive, onResizeBoundaryActive]);
  useLayoutEffect(
    () => () => {
      activeResizeGesture.current = null;
      pendingResizeCommit.current?.cancel();
      latestOnResizeBoundaryActive.current?.(false);
    },
    []
  );
  useLayoutEffect(() => {
    if (!onBoundaryTime) {
      if (reported.current.time !== null) {
        const previous = reported.current.callback;
        reported.current = { callback: undefined, time: null, draft: undefined };
        previous?.(null);
      } else {
        reported.current.callback = undefined;
      }
      return;
    }
    if (boundaryTime === null && pendingResizeCommit.current) {
      reported.current.callback = onBoundaryTime;
      return;
    }
    if (
      reported.current.time === boundaryTime &&
      reported.current.draft === boundaryDraft &&
      reported.current.callback === onBoundaryTime
    )
      return;
    if (reported.current.time === null && boundaryTime === null) {
      reported.current.callback = onBoundaryTime;
      return;
    }
    reported.current = { callback: onBoundaryTime, time: boundaryTime, draft: boundaryDraft };
    if (boundaryTime === null) onBoundaryTime(null);
    else if (boundaryDraft) onBoundaryTime(boundaryTime, boundaryDraft);
    else onBoundaryTime(boundaryTime);
  }, [boundaryTime, boundaryDraft, onBoundaryTime]);
  useLayoutEffect(
    () => () => {
      if (reported.current.time === null) return;
      reported.current = { callback: undefined, time: null, draft: undefined };
      latestOnBoundaryTime.current?.(null);
    },
    []
  );
  useEffect(() => {
    const viewport = guideProps.viewport.current;
    if (!active || !viewport) return;
    const refresh = () => refreshScroll((value) => value + 1);
    viewport.addEventListener('scroll', refresh);
    return () => viewport.removeEventListener('scroll', refresh);
  }, [active, guideProps.viewport]);
  const planeWidth = boundary ? plane?.current?.clientWidth : undefined;
  const trackWidth =
    planeWidth && planeWidth > guideProps.gutter
      ? planeWidth - guideProps.gutter
      : guideProps.width;
  const boundaryRatio = boundary
    ? Math.max(0, boundary.time / Math.max(0.001, guideProps.duration))
    : 0;
  return (
    <KeyDropContext value={beginKeyDrop}>
      <ResizeCommitContext value={commitResize}>
        <BoundaryContext value={publish}>
          {children}
          <ReviewTimelineHoverGuide
            {...guideProps}
            resizing={active}
            hoverSource={active ? undefined : guideProps.hoverSource}
            label={boundary?.durations ? <ResizeDuration {...boundary.durations} /> : undefined}
            hover={
              boundary
                ? {
                    time: boundary.time,
                    ratio: boundaryRatio,
                    x: guideProps.gutter + boundaryRatio * trackWidth,
                    snapped: false,
                    lane: 'seek',
                  }
                : (guideProps.hover ?? null)
            }
          />
        </BoundaryContext>
      </ResizeCommitContext>
    </KeyDropContext>
  );
}

/** Publish the accepted source edge; stale cleanup cannot remove another gesture's guide. */
export function useReviewResizeBoundary(
  gesture: object | null,
  time: number | null,
  original?: Range | null,
  current?: Range | null,
  draft?: ReviewBoundaryDraft
) {
  const before = original ? original.end - original.start : undefined;
  const after = current ? current.end - current.start : undefined;
  const publish = useContext(BoundaryContext);
  const commit = useContext(ResizeCommitContext);
  useLayoutEffect(() => {
    if (!gesture || time === null || !Number.isFinite(time)) return;
    publish(
      gesture,
      time,
      before !== undefined && after !== undefined ? { before, after } : undefined,
      'resize',
      draft
    );
    return () => publish(gesture, null);
  }, [gesture, time, before, after, draft, publish]);
  return commit;
}

/** Publish an accepted display time and optional pure draft patch for a point gesture. */
export function useReviewGestureGuide(
  gesture: object | null,
  time: number | null,
  draft?: ReviewKeyDragDraft | null
) {
  const publish = useContext(BoundaryContext);
  const beginKeyDrop = useContext(KeyDropContext);
  const activeDraft = draft ?? undefined;
  useLayoutEffect(() => {
    if (!gesture || time === null || !Number.isFinite(time)) return;
    publish(gesture, time, undefined, 'gesture', activeDraft);
    return () => publish(gesture, null);
  }, [gesture, time, activeDraft, publish]);
  return beginKeyDrop;
}

function ResizeDuration({ before, after }: Durations) {
  const locale = useAppLocale();
  const initial = Math.round(Math.max(0, before) * 100);
  const current = Math.round(Math.max(0, after) * 100);
  const delta = current - initial;
  const seconds = (value: number) =>
    translate('gallery.videoReview.resizeSeconds', locale).replace(
      '{value}',
      formatNumber(value / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, locale)
    );
  return (
    <span data-ui="gallery.videoReview.resizeDuration" className="block py-1 tabular-nums">
      <span className="block font-semibold">
        {translate('gallery.videoReview.resizeDuration', locale).replace(
          '{duration}',
          seconds(current)
        )}
      </span>
      <span className="block text-[var(--sniptale-color-text-secondary)]">
        {translate('gallery.videoReview.resizeBefore', locale).replace(
          '{duration}',
          seconds(initial)
        )}
        {' · '}
        {delta > 0 ? '+' : delta < 0 ? '−' : ''}
        {seconds(Math.abs(delta))}
      </span>
    </span>
  );
}
