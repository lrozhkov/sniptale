import type { ReviewBeforeAction } from './note-transitions';
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { ReviewAnchor } from '../../features/video/review/types';

type PlaneDragProps = {
  beforeAction?: ReviewBeforeAction | undefined;
  busy?: boolean | undefined;
  gutter?: number;
  duration: number;
  time: number;
  selection: ReviewAnchor;
  onSeek(time: number, snap?: boolean): void;
  onClearSelection?(): void;
  onSelect(value: ReviewAnchor): void;
  onRangeCommit?(range: ReviewAnchor): void;
  onFocusRangeCommit?: ((range: ReviewAnchor) => void) | undefined;
  onTextRangeCommit?: ((range: Extract<ReviewAnchor, { kind: 'range' }>) => void) | undefined;
  onTrackRangeCommit?: ((range: Extract<ReviewAnchor, { kind: 'range' }>) => void) | undefined;
  onFocusRangePreview?: ((range: ReviewAnchor | null) => void) | undefined;
  originalRangeTool?: boolean;
  sourceRangeTool?: boolean;
  sourceRangeKind?: 'cut' | 'speed' | undefined;
};

type PlaneCapability = 'source' | 'cut' | 'speed' | 'focus' | 'original' | 'text' | 'seek';

interface PlaneDragState {
  lane: 'source' | 'focus' | 'seek' | 'text' | 'track';
  capability: PlaneCapability;
  start: number;
  x: number;
  range: Extract<ReviewAnchor, { kind: 'range' }> | null;
  selection: ReviewAnchor;
  time: number;
  pointerId: number;
  admitted: boolean;
  ended: boolean;
  cancelled: boolean;
}

type CapturedPointerDrag = {
  admission?: { cancel(): void };
  node: HTMLElement;
  pointerId: number;
};

/** Releases pointer capture on the captured node when that pointer is still held. */
export function releaseCapturedPointerDrag(
  current: Pick<CapturedPointerDrag, 'node' | 'pointerId'> | null | undefined
): void {
  if (current?.node.hasPointerCapture(current.pointerId))
    current.node.releasePointerCapture(current.pointerId);
}

/**
 * Completes a captured-node pointer drag on pointerup:
 * stops propagation before rejecting a mismatched pointerId, clears drag before
 * releasing capture on current.node, and resets preview after release.
 */
export function releaseCapturedPointerDragOnPointerUp<
  T extends Pick<CapturedPointerDrag, 'node' | 'pointerId'>,
>(
  drag: MutableRefObject<T | null>,
  event: Pick<React.PointerEvent<HTMLElement>, 'pointerId' | 'stopPropagation'>,
  resetPreview: () => void
): T | null {
  event.stopPropagation();
  const current = drag.current;
  if (!current || current.pointerId !== event.pointerId) return null;
  drag.current = null;
  releaseCapturedPointerDrag(current);
  resetPreview();
  return current;
}

const cancelTimelineGesturesEvent = 'sniptale:cancel-review-timeline-gestures';

/** Lane control transitions cancel transient gestures before draining accepted edits. */
export function cancelReviewTimelineGestures() {
  window.dispatchEvent(new Event(cancelTimelineGesturesEvent));
}

/** Uses the existing gesture owner's cancellation, including pointer release. */
export function useReviewGestureCancellation(cancel: () => void) {
  useEffect(() => {
    window.addEventListener(cancelTimelineGesturesEvent, cancel);
    return () => window.removeEventListener(cancelTimelineGesturesEvent, cancel);
  });
}

/** Capture modifier changes even when the pointer is stationary. Cancel on blur and disposal. */
export function listenForReviewDragKeys(key: (event: KeyboardEvent) => void, cancel: () => void) {
  window.addEventListener('keydown', key, true);
  window.addEventListener('keyup', key, true);
  window.addEventListener('blur', cancel);
  return () => {
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('keyup', key, true);
    window.removeEventListener('blur', cancel);
    cancel();
  };
}

/** Escape can still cancel a released overlay gesture waiting for admission. */
export function listenForOverlayDragKeys<T extends { ended: boolean }>(
  drag: MutableRefObject<T | null>,
  cancel: () => void,
  update: (current: T, event: KeyboardEvent) => void
) {
  return listenForReviewDragKeys((event) => {
    const current = drag.current;
    if (!current) return;
    if (event.key === 'Escape' && event.type === 'keydown') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (!current.ended && ['Control', 'Meta', 'Shift'].includes(event.key)) {
      update(current, event);
    }
  }, cancel);
}

/** Escape owns cancellation and pointer release for one active timeline-item drag. */
export function useReviewDragEscape<T extends CapturedPointerDrag>(
  drag: MutableRefObject<T | null>,
  resetPreview: () => void
) {
  useReviewGestureCancellation(() => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    current.admission?.cancel();
    resetPreview();
    releaseCapturedPointerDrag(current);
  });
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      const current = drag.current;
      if (event.key !== 'Escape' || !current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      drag.current = null;
      current.admission?.cancel();
      resetPreview();
      releaseCapturedPointerDrag(current);
    };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  });
}

export function reviewTimelineLaneTime(
  event: React.MouseEvent<HTMLDivElement>,
  duration: number
): number | null {
  const bounds = event.currentTarget.parentElement?.getBoundingClientRect();
  if (!bounds || !(bounds.width > 0)) return null;
  return (
    (Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)) / bounds.width) * duration
  );
}

export interface ReviewRangeDragState<
  Edge extends string = 'start' | 'end' | 'move',
  Admission extends { cancel(): void } = { cancel(): void },
> {
  admission: Admission;
  x: number;
  latestX: number;
  bypass: boolean;
  width: number;
  edge: Edge;
  range: { start: number; end: number };
  moved: boolean;
  dragIntent: ReviewTimelineDragIntent;
  node: HTMLDivElement;
  pointerId: number;
}

export function startReviewRangeDrag<Edge extends string, Admission extends { cancel(): void }>(
  drag: { set current(value: ReviewRangeDragState<Edge, Admission> | null) },
  event: React.PointerEvent<HTMLDivElement>,
  options: {
    range: { start: number; end: number };
    edge: Edge;
    admission: Admission;
    onResizeEdge(edge: 'start' | 'end'): void;
  }
): ReviewRangeDragState<Edge, Admission> {
  const { range, edge, admission, onResizeEdge } = options;
  const state: ReviewRangeDragState<Edge, Admission> = {
    admission,
    x: event.clientX,
    latestX: event.clientX,
    bypass: event.altKey,
    width: event.currentTarget.parentElement!.getBoundingClientRect().width,
    edge,
    range: { start: range.start, end: range.end },
    moved: false,
    dragIntent: createReviewTimelineDragIntent(event.clientX, edge === 'move' ? 'move' : 'resize'),
    node: event.currentTarget,
    pointerId: event.pointerId,
  };
  drag.current = state;
  if (edge === 'start') onResizeEdge('start');
  else if (edge === 'end') onResizeEdge('end');
  event.currentTarget.setPointerCapture(event.pointerId);
  return state;
}

const REVIEW_TIMELINE_DRAG_INTENT_PX = 6;
const REVIEW_TIMELINE_RESIZE_INTENT_PX = 4;
export const REVIEW_TIMELINE_DRAG_HOLD_MS = 120;

type ReviewTimelineDragIntentKind = 'move' | 'resize' | 'key';

export interface ReviewTimelineDragIntent {
  readonly kind: ReviewTimelineDragIntentKind;
  readonly downAt: number;
  anchorX: number;
  armed: boolean;
  active: boolean;
}

function reviewTimelineDragNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function createReviewTimelineDragIntent(
  clientX: number,
  kind: ReviewTimelineDragIntentKind = 'move',
  now: number = reviewTimelineDragNow()
): ReviewTimelineDragIntent {
  return {
    kind,
    downAt: now,
    anchorX: clientX,
    armed: kind === 'resize',
    active: false,
  };
}

export function hasReviewTimelineDragIntent(
  startX: number,
  clientX: number,
  kind: ReviewTimelineDragIntentKind = 'move'
): boolean {
  const threshold =
    kind === 'resize' ? REVIEW_TIMELINE_RESIZE_INTENT_PX : REVIEW_TIMELINE_DRAG_INTENT_PX;
  return Math.abs(clientX - startX) >= threshold;
}

/**
 * Shared intent gate for timeline item/key moves and dedicated resize handles.
 * Body/key drags require holding for REVIEW_TIMELINE_DRAG_HOLD_MS before measuring
 * REVIEW_TIMELINE_DRAG_INTENT_PX; pre-arm motion rebases anchorX to prevent jump on activation.
 */
export function advanceReviewTimelineDragIntent(
  intent: ReviewTimelineDragIntent,
  clientX: number,
  now: number = reviewTimelineDragNow()
): boolean {
  if (intent.active) return true;
  if (!intent.armed) {
    if (now - intent.downAt < REVIEW_TIMELINE_DRAG_HOLD_MS) {
      intent.anchorX = clientX;
      return false;
    }
    intent.armed = true;
  }
  if (hasReviewTimelineDragIntent(intent.anchorX, clientX, intent.kind)) {
    intent.active = true;
  }
  return intent.active;
}

export function updateReviewRangeDrag<
  T extends {
    width: number;
    x: number;
    moved: boolean;
    dragIntent?: ReviewTimelineDragIntent;
  },
>(
  current: T | null,
  clientX: number,
  intent: ReviewTimelineDragIntentKind = 'move',
  now: number = reviewTimelineDragNow()
): boolean {
  if (!current || current.width <= 0) return false;
  if (current.moved) return true;
  const gate = (current.dragIntent ??= createReviewTimelineDragIntent(current.x, intent, now));
  const wasArmed = gate.armed;
  const active = advanceReviewTimelineDragIntent(gate, clientX, now);
  if (!gate.armed && !wasArmed) {
    current.x = gate.anchorX;
  }
  current.moved = active;
  return current.moved;
}

export function advanceReviewRangeDrag<
  T extends {
    pointerId: number;
    edge: string;
    width: number;
    x: number;
    moved: boolean;
    dragIntent?: ReviewTimelineDragIntent;
  },
>(
  drag: MutableRefObject<T | null>,
  event: React.PointerEvent<HTMLDivElement>,
  onActivate: (current: T) => void
): T | null {
  const current = drag.current;
  if (!current || current.pointerId !== event.pointerId) return null;
  const wasMoved = current.moved;
  if (!updateReviewRangeDrag(current, event.clientX, current.edge === 'move' ? 'move' : 'resize'))
    return null;
  if (!wasMoved) onActivate(current);
  return current;
}

export function cancelReviewRangeDrag<
  T extends { admission?: { cancel(): void }; pointerId: number },
>(
  drag: MutableRefObject<T | null>,
  event: Pick<React.PointerEvent<HTMLElement>, 'pointerId'>,
  reset: () => void
): boolean {
  const current = drag.current;
  if (!current || current.pointerId !== event.pointerId) return false;
  drag.current = null;
  current.admission?.cancel();
  reset();
  return true;
}

export function flushReviewRangeDrag<
  T extends { pointerId: number; moved: boolean; latestX: number; bypass: boolean },
>(
  drag: MutableRefObject<T | null>,
  event: Pick<React.PointerEvent<HTMLDivElement>, 'pointerId' | 'clientX' | 'altKey'>,
  applyMove: (current: T, clientX: number, bypass: boolean, emitSnap: boolean) => void
): void {
  const pending = drag.current;
  if (pending && pending.pointerId === event.pointerId && pending.moved) {
    if (event.clientX !== pending.latestX || event.altKey !== pending.bypass) {
      applyMove(pending, event.clientX, event.altKey, false);
    }
  }
}

export function finishReviewRangeDrag<T extends { pointerId?: number }>(
  drag: MutableRefObject<T | null>,
  event: React.PointerEvent<HTMLDivElement>,
  reset: () => void
): T | null {
  const current = drag.current;
  if (!current || (current.pointerId !== undefined && current.pointerId !== event.pointerId))
    return null;
  drag.current = null;
  reset();
  if (event.currentTarget.hasPointerCapture(event.pointerId))
    event.currentTarget.releasePointerCapture(event.pointerId);
  return current;
}

export function reviewRangeDragHandle(event: React.PointerEvent<HTMLDivElement>) {
  event.stopPropagation();
  const target = event.target;
  return target instanceof Element
    ? target.closest('[data-edge]')?.getAttribute('data-edge')
    : null;
}

export const planeTimeFromBounds = (
  bounds: Pick<DOMRectReadOnly, 'left' | 'width'>,
  clientX: number,
  duration: number,
  gutter: number
) =>
  Math.max(
    0,
    Math.min(
      duration,
      ((clientX - bounds.left - gutter) / Math.max(1, bounds.width - gutter)) * duration
    )
  );

const planeTime = (event: React.PointerEvent<HTMLDivElement>, duration: number, gutter: number) =>
  planeTimeFromBounds(event.currentTarget.getBoundingClientRect(), event.clientX, duration, gutter);

/** The same hit zones drive both the gesture and its cursor/hover preview. */
export function reviewPlaneLane(
  target: EventTarget | null,
  focusEnabled: boolean,
  originalEnabled: boolean,
  sourceEnabled = false,
  annotationEnabled = false
):
  | 'source'
  | 'focus'
  | 'seek'
  | 'original'
  | 'item'
  | 'control'
  | 'gap'
  | 'ruler'
  | 'annotation'
  | 'text'
  | 'track' {
  if (!(target instanceof Element)) return 'gap';
  if (target.closest('[data-ui="gallery.videoReview.ruler"]')) return 'ruler';
  if (focusEnabled && target.closest('[data-ui="gallery.videoReview.editBlock"]')) return 'seek';
  if (target.closest('button,[data-ui="gallery.videoReview.trackHeader"]')) return 'control';
  if (target.closest('[data-ui="gallery.videoReview.editBlock"],[data-audio-id],[role="button"]'))
    return 'item';
  if (target.closest('[data-dragging="true"],[data-ui="gallery.videoReview.sourceStyleBlock"]'))
    return 'item';
  const audio = target.closest('[data-ui="gallery.videoReview.audioLane"]');
  if (audio)
    return audio.hasAttribute('data-original-audio-lane')
      ? originalEnabled
        ? 'original'
        : 'seek'
      : 'track';
  if (
    target.closest(
      [
        '[data-review-track="composition"]',
        '[data-review-detail="position"]',
        '[data-review-detail="style"]',
        '[data-review-track="keyboard"]',
        '[data-review-track="mouse"]',
        '[data-review-track="cursorMotion"]',
        '[data-ui="gallery.videoReview.webcamTrack"]',
      ].join(',')
    )
  )
    return 'seek';
  if (target.closest('[data-ui="gallery.videoReview.zoomLane"]'))
    return focusEnabled ? 'focus' : 'seek';
  if (target.closest('[data-ui="gallery.videoReview.annotationEffectsLane"]'))
    return annotationEnabled ? 'annotation' : 'seek';
  if (target.closest('[data-ui="gallery.videoReview.textTrack"]')) return 'text';
  if (target.closest('[data-ui="gallery.videoReview.sourceLane"]'))
    return sourceEnabled && !focusEnabled && !originalEnabled ? 'source' : 'seek';
  return 'gap';
}

type PlanePreviewSnapshot = {
  source: Extract<ReviewAnchor, { kind: 'range' }> | null;
  track: Extract<ReviewAnchor, { kind: 'range' }> | null;
};

const EMPTY_PLANE_PREVIEW: PlanePreviewSnapshot = { source: null, track: null };

function createPlanePreviewSource() {
  let current: PlanePreviewSnapshot = EMPTY_PLANE_PREVIEW;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    readSource: () => current.source,
    readTrack: () => current.track,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish(next: PlanePreviewSnapshot) {
      if (current.source === next.source && current.track === next.track) return;
      current = next.source === null && next.track === null ? EMPTY_PLANE_PREVIEW : next;
      for (const listener of listeners) listener();
    },
  };
}

export type ReviewTimelinePlanePreviewSource = ReturnType<typeof createPlanePreviewSource>;

/** Plane interaction state: seek, range dragging, and Escape restore; render stays separate. */
export function useReviewTimelinePlaneDrag(props: PlaneDragProps) {
  const plane = useRef<HTMLDivElement>(null);
  const gap = useRef<{ pointerId: number; time: number } | null>(null);
  const drag = useRef<PlaneDragState | null>(null);
  const [previewSource] = useState(createPlanePreviewSource);
  const publishPreview = useCallback(
    (current: PlaneDragState | null) => {
      if (!current?.range) {
        previewSource.publish(EMPTY_PLANE_PREVIEW);
        return;
      }
      if (current.lane === 'source') {
        previewSource.publish({ source: current.range, track: null });
      } else if (current.lane === 'text' || current.lane === 'track') {
        previewSource.publish({ source: null, track: current.range });
      } else {
        previewSource.publish(EMPTY_PLANE_PREVIEW);
      }
    },
    [previewSource]
  );
  const commitRange = (current: PlaneDragState) => {
    if (!current.range) return;
    if (current.lane === 'focus') {
      props.onFocusRangePreview?.(null);
      props.onFocusRangeCommit?.(current.range);
    } else {
      props.onSelect(current.range);
      if (current.lane === 'text' && current.capability === 'text')
        props.onTextRangeCommit?.(current.range);
      else if (current.lane === 'text' || current.lane === 'track')
        props.onTrackRangeCommit?.(current.range);
      else props.onRangeCommit?.(current.range);
    }
  };
  const restore = (current: PlaneDragState) => {
    current.cancelled = true;
    publishPreview(null);
    if (current.lane === 'focus') props.onFocusRangePreview?.(null);
    if (!current.admitted) return;
    props.onSeek(current.time, false);
    props.onSelect(current.selection);
  };
  const capability: PlaneCapability = props.onTextRangeCommit
    ? 'text'
    : props.onFocusRangeCommit
      ? 'focus'
      : props.originalRangeTool
        ? 'original'
        : props.sourceRangeTool
          ? (props.sourceRangeKind ?? 'source')
          : 'seek';
  const lifetime = useReviewPlaneDragLifetime({
    plane,
    drag,
    restore,
    clearPreview: () => publishPreview(null),
    capability,
  });
  return {
    plane,
    previewSource,
    get sourcePreview() {
      return previewSource.readSource();
    },
    get trackPreview() {
      return previewSource.readTrack();
    },
    activeLane: () => drag.current?.lane,
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      gap.current = null;
      const gutter = props.gutter ?? 0;
      const hit = reviewPlaneLane(
        event.target,
        !!props.onFocusRangeCommit,
        !!props.originalRangeTool,
        !!props.sourceRangeTool
      );
      if (
        hit === 'ruler' ||
        hit === 'control' ||
        hit === 'item' ||
        hit === 'original' ||
        hit === 'annotation'
      )
        return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left + gutter) return;
      const time = planeTimeFromBounds(bounds, event.clientX, props.duration, gutter);
      if (hit === 'gap') {
        if (
          props.busy ||
          event.defaultPrevented ||
          event.clientX > bounds.right ||
          !(event.target instanceof Element) ||
          !event.currentTarget.contains(event.target) ||
          event.target.closest(
            '[data-ui="gallery.videoReview.rulerRow"],' +
              '[role="slider"]:not([data-ui="gallery.videoReview.timePlane"]),input,select,textarea'
          )
        )
          return;
        gap.current = { pointerId: event.pointerId, time };
        return;
      }
      if (props.busy) {
        (props.beforeAction ?? ((action) => action()))(() => props.onSeek(time, false));
        return;
      }
      const lane = hit;
      const current: PlaneDragState = {
        lane,
        capability,
        start: time,
        x: event.clientX,
        range: null,
        selection: props.selection,
        time: props.time,
        pointerId: event.pointerId,
        admitted: false,
        ended: false,
        cancelled: false,
      };
      drag.current = current;
      publishPreview(null);
      event.currentTarget.setPointerCapture(event.pointerId);
      (props.beforeAction ?? ((action) => action()))(() => {
        if (!lifetime.canAdmit(current)) return;
        current.admitted = true;
        props.onClearSelection?.();
        props.onSeek(time);
        if (current.range) {
          if (lane === 'focus') props.onFocusRangePreview?.(current.range);
          else if (!current.ended) publishPreview(current);
        } else if (
          lane !== 'source' ||
          props.selection.kind !== 'range' ||
          time < props.selection.start ||
          time > props.selection.end
        )
          props.onSelect({ kind: 'point', time });
        if (current.ended) commitRange(current);
      });
    },
    onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
      const current = drag.current;
      if (
        !current ||
        event.pointerId !== current.pointerId ||
        current.lane === 'seek' ||
        Math.abs(event.clientX - current.x) < 4
      )
        return;
      const time = planeTime(event, props.duration, props.gutter ?? 0);
      current.range = {
        kind: 'range',
        start: Math.min(current.start, time),
        end: Math.max(current.start, time),
      };
      if (current.admitted) {
        if (current.lane === 'focus') props.onFocusRangePreview?.(current.range);
        else publishPreview(current);
      }
    },
    onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
      const pending = gap.current;
      if (pending && pending.pointerId === event.pointerId) {
        gap.current = null;
        if (!props.busy && !event.defaultPrevented)
          (props.beforeAction ?? ((action) => action()))(() => props.onSeek(pending.time, false));
        return;
      }
      const current = drag.current;
      if (!current || event.pointerId !== current.pointerId) return;
      drag.current = null;
      publishPreview(null);
      current.ended = true;
      if (event.currentTarget.hasPointerCapture(event.pointerId))
        event.currentTarget.releasePointerCapture(event.pointerId);
      if (current.admitted) commitRange(current);
    },
    onPointerCancel: () => {
      gap.current = null;
      const current = drag.current;
      drag.current = null;
      if (current) {
        lifetime.release(current);
        restore(current);
      }
    },
  };
}

/** Capture lifetime owns cancellation and admission after delayed note completion. */
function useReviewPlaneDragLifetime(props: {
  plane: MutableRefObject<HTMLDivElement | null>;
  drag: MutableRefObject<PlaneDragState | null>;
  capability: PlaneCapability;
  restore(current: PlaneDragState): void;
  clearPreview(): void;
}) {
  const { plane, drag, restore, clearPreview } = props;
  const mounted = useRef(true);
  const capability = useRef(props.capability);
  capability.current = props.capability;
  const clear = useRef(clearPreview);
  clear.current = clearPreview;
  const canAdmit = useCallback(
    (current: PlaneDragState) =>
      mounted.current &&
      !current.cancelled &&
      (current.lane === 'seek' || current.capability === capability.current),
    []
  );
  const release = useCallback(
    (current: PlaneDragState) => {
      if (plane.current?.hasPointerCapture(current.pointerId))
        plane.current.releasePointerCapture(current.pointerId);
    },
    [plane]
  );
  const cancel = () => {
    const current = drag.current;
    drag.current = null;
    if (!current) return;
    release(current);
    restore(current);
  };
  useReviewGestureCancellation(cancel);
  useEffect(() => {
    const current = drag.current;
    if (current && !canAdmit(current)) cancel();
  });
  const dispose = useCallback(() => {
    mounted.current = false;
    const current = drag.current;
    drag.current = null;
    clear.current();
    if (current) {
      current.cancelled = true;
      release(current);
    }
  }, [drag, release]);
  useEffect(() => {
    mounted.current = true;
    return dispose;
  }, [dispose]);
  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  });
  return { canAdmit, release };
}
