import { SceneFit } from './project-structure';
import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type HTMLAttributes,
} from 'react';
import {
  ReviewPlaybackPresentationClockContext,
  REVIEW_PLAYBACK_UI_INTERVAL_MS,
} from './playback-presentation-clock';
import type { ReviewPlaybackRange } from './playback-range';
import type { ReviewBeforeAction } from './note-transitions';
import type { ReviewEdit } from '../../features/video/review/types';
import { reviewTimelineNavigationBounds } from './track-projection';

/** Slider and timeline gestures use the same bounded logarithmic zoom steps. */
export function reviewWheelZoom(
  value: number,
  event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>
) {
  const delta = event.deltaY || event.deltaX;
  if (!Number.isFinite(delta) || delta === 0) return null;
  const pixels = delta * (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 100 : 1);
  const step = Math.sign(pixels) * Math.max(0.1, Math.min(5, Math.abs(pixels) / 20));
  const current = Math.log2(value) * 25;
  const next = Math.max(0, Math.min(100, Math.round((current - step) * 10) / 10));
  return 2 ** (next / 25);
}

/** Time coordinates use only the independently clipped right viewport. */
export function useReviewTimelineGeometry() {
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(0, node.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { viewport, gutter: 0, width };
}

export function timelineDragScroll(node: HTMLElement, clientX: number) {
  const workspace = node.closest<HTMLElement>('[data-review-workspace]');
  const viewport = workspace?.parentElement;
  if (!workspace || !viewport) return;
  const start = viewport.scrollLeft;
  return {
    workspace,
    viewport,
    start,
    clientX,
    released: false,
    offset: () => viewport.scrollLeft - start,
  };
}

/** Scroll the viewport without stretching the time plane used to measure a captured drag. */
export function useTimelineDragScroll(
  scroll: ReturnType<typeof timelineDragScroll>,
  update: () => void
) {
  const refresh = useEffectEvent(update);
  useLayoutEffect(() => {
    if (!scroll) return;
    const { workspace, viewport, start } = scroll;
    const limit = Math.max(0, workspace.offsetWidth - viewport.clientWidth);
    let frame = 0;
    let previous = performance.now();
    let fraction = 0;
    let extra = 0;
    const step = (now: number) => {
      if (scroll.released || !workspace.isConnected) return;
      const elapsed = Math.max(0, Math.min(50, now - previous));
      previous = now;
      const width = viewport.clientWidth;
      const edge = Math.min(64, width / 5);
      if (edge > 0) {
        const x = scroll.clientX - viewport.getBoundingClientRect().left;
        const distance = x < edge ? x - edge : Math.max(0, x - width + edge);
        const pressure = Math.max(-1, Math.min(1, distance / edge));
        // Quadratic acceleration gives fine control at the inner edge and a steady maximum.
        fraction += (pressure * Math.abs(pressure) * Math.min(800, width * 0.8) * elapsed) / 1000;
        const pixels = Math.trunc(fraction);
        fraction -= pixels;
        if (pixels) {
          const left = viewport.scrollLeft;
          const next = Math.max(0, left + pixels);
          if (next > limit + extra) {
            extra = Math.ceil(next - limit + width / 4);
            workspace.style.setProperty('--review-extension', extra + 'px');
          }
          viewport.scrollLeft = next;
          if (viewport.scrollLeft !== left) refresh();
        }
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      workspace.style.removeProperty('--review-extension');
      if (!scroll.released) viewport.scrollLeft = start;
    };
  }, [scroll]);
}

/** Commits admitted zoom requests after the ruler has adopted its new scale. */
export function useReviewTimelineNavigation(
  props: {
    extended?: boolean;
    duration: number;
    time: number;
    playing: boolean;
    navigationRevision?: number | undefined;
    sourceId?: string | undefined;
    playbackRange?: ReviewPlaybackRange | null | undefined;
    edits?: readonly ReviewEdit[];
    zoomAnchor?: number | null | undefined;
    beforeAction?: ReviewBeforeAction | undefined;
    onSeek(time: number, snap?: boolean): void;
  },
  { viewport, gutter, width }: ReturnType<typeof useReviewTimelineGeometry>
) {
  const [scale, setScale] = useState({ value: 1, duration: props.duration });
  // Fit tracks the whole edit. Manual zoom keeps seconds per pixel as the edit grows.
  const zoom =
    props.extended && scale.value > 1 && scale.duration > 0
      ? Math.max(1, Math.min(16, (scale.value * props.duration) / scale.duration))
      : scale.value;
  const wheelTarget = useRef<HTMLElement>(null);
  const zoomTarget = useRef<number | null>(null);
  const fit = useContext(SceneFit);
  const lastFit = useRef(fit);
  const lastNavigationRevision = useRef(props.navigationRevision);
  const follow = useReviewPlaybackFollow(props, viewport, width, zoom);
  const { suspend } = follow;
  const navigation = useMemo(
    () => reviewTimelineNavigationBounds(props.duration, props.edits ?? []),
    [props.duration, props.edits]
  );
  useLayoutEffect(() => {
    if (fit && fit !== lastFit.current && viewport.current) {
      lastFit.current = fit;
      const visible = props.extended ? viewport.current.clientWidth || width : width;
      const scale = Math.max(
        1,
        Math.min(
          16,
          ((visible / Math.max(1, width)) * props.duration) / Math.max(0.05, fit.end - fit.start)
        )
      );
      const center = (fit.start + fit.end) / 2;
      if (scale !== zoom) {
        zoomTarget.current = center;
        setScale({ value: scale, duration: props.duration });
      } else
        viewport.current.scrollLeft = Math.max(
          0,
          (center / Math.max(0.05, props.duration)) * width * zoom - visible / 2
        );
      return;
    }
    const requestedSeek = props.navigationRevision !== lastNavigationRevision.current;
    lastNavigationRevision.current = props.navigationRevision;
    const target = zoomTarget.current;
    zoomTarget.current = null;
    if (props.extended && zoom === 1) return;
    if (target !== null && viewport.current && props.duration > 0) {
      const visible = props.extended ? viewport.current.clientWidth || width : width;
      const left = (target / props.duration) * width * zoom - visible / 2;
      viewport.current.scrollLeft = Math.max(0, Math.min(width * (zoom - 1), left));
      return;
    }
    if (
      (requestedSeek || (!props.playing && !follow.suspended.current)) &&
      (props.time === navigation.start || props.time === navigation.end)
    )
      revealBoundary(viewport.current, props.time, navigation, props.duration, gutter, width, zoom);
  }, [
    fit,
    props.time,
    props.playing,
    props.navigationRevision,
    navigation,
    props.duration,
    zoom,
    gutter,
    width,
    viewport,
    follow.suspended,
    props.extended,
  ]);
  const navigate = (target: number) => {
    (props.beforeAction ?? ((action) => action()))(() => {
      suspend();
      props.onSeek(target, false);
      revealBoundary(viewport.current, target, navigation, props.duration, gutter, width, zoom);
    });
  };
  const { beforeAction, zoomAnchor, time } = props;
  const clock = useContext(ReviewPlaybackPresentationClockContext);
  const onZoom = useCallback(
    (value: number) =>
      (beforeAction ?? ((action) => action()))(() => {
        if (value === zoom && !(props.extended && value === 1)) return;
        const fit = props.extended && value === 1;
        if (fit && viewport.current) viewport.current.scrollLeft = 0;
        suspend();
        zoomTarget.current = fit ? null : (zoomAnchor ?? clock?.read() ?? time);
        setScale({ value, duration: props.duration });
      }),
    [beforeAction, zoomAnchor, clock, time, zoom, suspend, props.duration, props.extended, viewport]
  );
  useEffect(() => {
    const node = wheelTarget.current;
    if (!node) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      const next = reviewWheelZoom(zoom, event);
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      if (next !== zoom) onZoom(next);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [zoom, onZoom]);
  return { zoom, navigation, navigate, onZoom, wheelTarget, follow };
}

/** Existing playback updates move the viewport; user navigation owns it until the next Play. */
function useReviewPlaybackFollow(
  props: {
    extended?: boolean;
    playing: boolean;
    time: number;
    duration: number;
    sourceId?: string | undefined;
    navigationRevision?: number | undefined;
    playbackRange?: ReviewPlaybackRange | null | undefined;
  },
  viewport: RefObject<HTMLDivElement | null>,
  width: number,
  zoom: number
) {
  const clock = useContext(ReviewPlaybackPresentationClockContext);
  const suspended = useRef(false);
  const previous = useRef({
    playing: false,
    sourceId: props.sourceId,
    navigationRevision: props.navigationRevision,
  });
  const position = useRef({ left: 0 });
  const suspend = useCallback(() => {
    suspended.current = true;
  }, []);
  const onScroll = () => {
    const left = viewport.current?.scrollLeft ?? 0;
    if (Math.abs(left - position.current.left) > 1) suspend();
    position.current.left = left;
  };
  const updateFollow = useCallback(
    (time: number) => {
      const node = viewport.current;
      if (
        !node ||
        !props.playing ||
        props.playbackRange ||
        suspended.current ||
        zoom <= 1 ||
        width <= 0 ||
        props.duration <= 0 ||
        !Number.isFinite(props.duration) ||
        !Number.isFinite(time) ||
        document.visibilityState === 'hidden'
      )
        return;
      const x = (time / props.duration) * width * zoom;
      const visible = props.extended ? node.clientWidth || width : width;
      if (x >= position.current.left && x < position.current.left + visible * 0.95) return;
      const target = x - visible * 0.1;
      node.scrollLeft = Math.max(0, Math.min(width * (zoom - 1), target));
      position.current.left = node.scrollLeft;
    },
    [props.playing, props.playbackRange, props.duration, props.extended, viewport, zoom, width]
  );
  useLayoutEffect(() => {
    const start =
      props.playing && (!previous.current.playing || previous.current.sourceId !== props.sourceId);
    const navigated = props.navigationRevision !== previous.current.navigationRevision;
    previous.current = {
      playing: props.playing,
      sourceId: props.sourceId,
      navigationRevision: props.navigationRevision,
    };
    if (start) suspended.current = false;
    if (navigated) suspended.current = true;
    const node = viewport.current;
    // Play accepts the current viewport, including a paused zoom's deferred scroll event.
    if (start && node && !props.playbackRange) position.current.left = node.scrollLeft;
    updateFollow(clock?.read() ?? props.time);
  }, [
    props.playing,
    props.sourceId,
    props.navigationRevision,
    props.time,
    props.duration,
    props.playbackRange,
    viewport,
    width,
    zoom,
    clock,
    updateFollow,
  ]);
  useLayoutEffect(() => {
    if (!clock || !props.playing) return;
    let previous = -Infinity;
    return clock.subscribe(() => {
      const now = performance.now();
      if (now - previous < REVIEW_PLAYBACK_UI_INTERVAL_MS) return;
      previous = now;
      updateFollow(clock.read());
    });
  }, [clock, props.playing, updateFollow]);
  const interaction: HTMLAttributes<HTMLDivElement> = {
    onPointerDownCapture(event) {
      if (
        event.target instanceof Node &&
        event.currentTarget.contains(event.target) &&
        event.target !== event.currentTarget
      )
        suspend();
    },
    onWheelCapture(event) {
      if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
      if (!event.ctrlKey && (event.deltaX !== 0 || (event.shiftKey && event.deltaY !== 0)))
        suspend();
    },
    onKeyDownCapture(event) {
      if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
      if (
        !['Tab', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(event.key) &&
        (event.target !== event.currentTarget ||
          event.key === 'ArrowLeft' ||
          event.key === 'ArrowRight')
      )
        suspend();
    },
  };
  return { suspended, suspend, onScroll, interaction };
}

function revealBoundary(
  node: HTMLDivElement | null,
  target: number,
  navigation: { start: number; end: number },
  duration: number,
  gutter: number,
  width: number,
  zoom: number
) {
  if (!node || duration <= 0) return;
  const x = gutter + (target / duration) * width * zoom;
  if (x < node.scrollLeft + 16 || x > node.scrollLeft + node.clientWidth - 24)
    node.scrollLeft = target === navigation.start ? 0 : Math.max(0, x - node.clientWidth + 24);
}

/** Tool activation reveals its lane through the existing vertical viewport, preserving horizontal position. */
export function useReviewToolLaneNavigation(
  viewport: RefObject<HTMLDivElement | null>,
  tools: { focus: boolean; original: boolean; source: boolean; annotation?: boolean }
) {
  const active = tools.focus
    ? 'focus'
    : tools.original
      ? 'original'
      : tools.source
        ? 'source'
        : tools.annotation
          ? 'annotation'
          : null;
  useEffect(() => {
    if (!active || !viewport.current) return;
    const selectors = {
      annotation: '[data-ui="gallery.videoReview.annotationEffectsLane"]',
      focus: '[data-ui="gallery.videoReview.zoomLane"]',
      original: '[data-original-audio-lane]',
      source: '[data-ui="gallery.videoReview.sourceLane"]',
    };
    const lane = viewport.current.querySelector<HTMLElement>(selectors[active]);
    if (!lane) return;
    const bounds = viewport.current.getBoundingClientRect();
    const rect = lane.getBoundingClientRect();
    const ruler = viewport.current.querySelector('[data-ui="gallery.videoReview.rulerRow"]');
    const visibleTop = bounds.top + (ruler?.getBoundingClientRect().height ?? 0);
    if (rect.top < visibleTop || rect.bottom > bounds.bottom)
      viewport.current.scrollTop += rect.top - visibleTop - 4;
  }, [active, viewport]);
  return active;
}
