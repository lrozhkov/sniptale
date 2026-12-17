import {
  useEffect,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type PointerEvent,
  type RefObject,
} from 'react';
import { nearestReviewBoundary } from '../../features/video/review/cuts';
import { reviewTimeLabel } from './controls';
import { planeTimeFromBounds, reviewPlaneLane } from './timeline-drag';

type HoverLane =
  | 'annotation'
  | 'source'
  | 'focus'
  | 'original'
  | 'seek'
  | 'ruler'
  | 'text'
  | 'track';
type Hover = {
  time: number;
  x: number;
  ratio?: number | undefined;
  snapped: boolean;
  lane: HoverLane;
  pointerX?: number;
  pointerY?: number;
};
export type ReviewTimelineHoverReleaseSample = {
  time: number;
  hover: Hover | null;
};
function createHoverSource() {
  let current: Hover | null = null;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish(next: Hover | null) {
      if (current === next) return;
      current = next;
      for (const listener of listeners) listener();
    },
  };
}
type HoverSource = ReturnType<typeof createHoverSource>;
const readEmptyHover = () => null;
const subscribeEmptyHover = () => () => {};
export type ReviewPlacementHints = Partial<
  Record<'source' | 'focus' | 'original', string | undefined>
>;
type HoverOptions = {
  plane?: RefObject<HTMLDivElement | null> | undefined;
  viewport?: RefObject<HTMLDivElement | null> | undefined;
  onPreview?: ((time: number | null) => void) | undefined;
  placementHints?: ReviewPlacementHints | undefined;
  busy: boolean;
  duration: number;
  gutter: number;
  width: number;
  zoom: number;
  annotationEnabled?: boolean;
  focusEnabled: boolean;
  originalEnabled: boolean;
  sourceRangeTool: boolean;
  snapRangePreview: boolean;
  boundaries: readonly number[] | undefined;
};

// The visible time stroke and the browser hotspot both use x=4. SVG stays sharp at device scale.
const cursorSvg = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">',
  '<path d="M4 2v28" stroke="#fff" stroke-width="4"/>',
  '<path d="M4 2v28" stroke="#17212b" stroke-width="2"/>',
  '<path d="M15 9h12M21 3v12" stroke="#fff" stroke-width="4" stroke-linecap="round"/>',
  '<path d="M15 9h12M21 3v12" stroke="#17212b" stroke-width="2" stroke-linecap="round"/>',
  '</svg>',
].join('');
const rangeCursor = `url("data:image/svg+xml,${encodeURIComponent(cursorSvg)}") 4 16, cell`;

function hoverPresentation(
  lane: HoverLane | null,
  busy: boolean,
  placementHints: ReviewPlacementHints | undefined
) {
  const reason =
    lane && (lane === 'source' || lane === 'focus' || lane === 'original')
      ? placementHints?.[lane]
      : undefined;
  const cursor = reason
    ? 'crosshair'
    : !busy && lane && lane !== 'seek' && lane !== 'text' && lane !== 'track'
      ? rangeCursor
      : 'default';
  return { reason, cursor };
}

function applyPlaneHoverPresentation(
  node: HTMLDivElement | null,
  lane: HoverLane | null,
  presentation: ReturnType<typeof hoverPresentation>
) {
  if (!node) return;
  // Cursor is inherited. Ruler gestures must not invalidate every track in the time plane.
  const planeCursor = lane === 'ruler' ? 'default' : presentation.cursor;
  if (node.style.cursor !== planeCursor) node.style.cursor = planeCursor;
  const ruler = node.querySelector<HTMLElement>('[data-ui="gallery.videoReview.ruler"]');
  const rulerCursor = lane === 'ruler' ? presentation.cursor : '';
  if (ruler && ruler.style.cursor !== rulerCursor) ruler.style.cursor = rulerCursor;
  if (presentation.reason) {
    if (node.getAttribute('title') !== presentation.reason)
      node.setAttribute('title', presentation.reason);
  } else if (node.hasAttribute('title')) {
    node.removeAttribute('title');
  }
}

/** Hover is advisory; pointer gestures keep their own capture and commit owner. */
export function useReviewTimelineHover(options: HoverOptions) {
  const [source] = useState(createHoverSource);
  const [lane, setLane] = useState<HoverLane | null>(null);
  const presentationConfig = useRef({
    plane: options.plane,
    busy: options.busy,
    placementHints: options.placementHints,
  });
  presentationConfig.current = {
    plane: options.plane,
    busy: options.busy,
    placementHints: options.placementHints,
  };
  useLayoutEffect(() => {
    const plane = options.plane?.current ?? null;
    if (!plane) return;
    const activeLane = source.read()?.lane ?? null;
    applyPlaneHoverPresentation(
      plane,
      activeLane,
      hoverPresentation(activeLane, options.busy, options.placementHints)
    );
  }, [source, options.plane, options.busy, options.placementHints]);
  const publish = useCallback(
    (next: Hover | null) => {
      const previousLane = source.read()?.lane ?? null;
      source.publish(next);
      const nextLane = next?.lane ?? null;
      const config = presentationConfig.current;
      if (config.plane) {
        if (previousLane !== nextLane)
          applyPlaneHoverPresentation(
            config.plane.current,
            nextLane,
            hoverPresentation(nextLane, config.busy, config.placementHints)
          );
        return;
      }
      if (previousLane !== nextLane) setLane(nextLane);
    },
    [source]
  );
  const onPreviewRef = useRef(options.onPreview);
  onPreviewRef.current = options.onPreview;
  const previewActive = useRef(false);
  const emitPreview = useCallback((time: number | null) => {
    if (time === null) {
      if (!previewActive.current) return;
      previewActive.current = false;
      onPreviewRef.current?.(null);
      return;
    }
    previewActive.current = true;
    onPreviewRef.current?.(time);
  }, []);
  const clear = useCallback(() => {
    publish(null);
    emitPreview(null);
  }, [emitPreview, publish]);
  useEffect(
    () => clear(),
    [
      clear,
      options.zoom,
      options.gutter,
      options.width,
      options.busy,
      options.annotationEnabled,
      options.focusEnabled,
      options.originalEnabled,
      options.sourceRangeTool,
    ]
  );
  const move = (event: PointerEvent<HTMLDivElement>, activeLane?: HoverLane) => {
    if (event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
    if (options.busy || (event.buttons !== 0 && !activeLane)) {
      clear();
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    if (x < options.gutter || x > bounds.width) {
      clear();
      return;
    }
    if (
      event.target instanceof Element &&
      event.target.closest(
        '[data-ui="gallery.videoReview.webcamTrack"],[data-ui="gallery.videoReview.historyTrack"]'
      )
    ) {
      publish(null);
      emitPreview(
        event.buttons === 0
          ? planeTimeFromBounds(bounds, event.clientX, options.duration, options.gutter)
          : null
      );
      return;
    }
    const hit =
      activeLane ??
      reviewPlaneLane(
        event.target,
        options.focusEnabled,
        options.originalEnabled,
        options.sourceRangeTool,
        options.annotationEnabled
      );
    if (hit === 'item' || hit === 'control') {
      publish(null);
      emitPreview(
        event.buttons === 0
          ? planeTimeFromBounds(bounds, event.clientX, options.duration, options.gutter)
          : null
      );
      return;
    }
    const lane = hit === 'gap' ? 'seek' : hit;
    const pointerTime = planeTimeFromBounds(
      bounds,
      event.clientX,
      options.duration,
      options.gutter
    );
    const time =
      lane === 'source' && options.snapRangePreview && options.boundaries?.length
        ? nearestReviewBoundary(pointerTime, options.boundaries)
        : pointerTime;
    publish({
      time,
      pointerX: x,
      pointerY: event.clientY - bounds.top,
      x:
        time === pointerTime
          ? x
          : options.gutter + (time / options.duration) * (bounds.width - options.gutter),
      snapped: time !== pointerTime,
      lane,
    });
    emitPreview(event.buttons === 0 ? time : null);
  };
  const sampleRelease = (
    event: PointerEvent<HTMLDivElement>
  ): ReviewTimelineHoverReleaseSample | null => {
    if (options.busy) return null;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    if (x < options.gutter || x > bounds.width || y < 0 || y > bounds.height) return null;
    const viewport = options.viewport?.current;
    if (viewport) {
      const vp = viewport.getBoundingClientRect();
      if (
        vp.width > 0 &&
        vp.height > 0 &&
        (event.clientX < vp.left ||
          event.clientX > vp.right ||
          event.clientY < vp.top ||
          event.clientY > vp.bottom)
      )
        return null;
    }
    const target =
      typeof document.elementFromPoint === 'function'
        ? (document.elementFromPoint(event.clientX, event.clientY) ?? event.target)
        : event.target;
    const effectiveTarget =
      target instanceof Node && event.currentTarget.contains(target) ? target : event.target;
    if (effectiveTarget instanceof Element && effectiveTarget.closest('[data-playback-range-edge]'))
      return null;
    const pointerTime = planeTimeFromBounds(
      bounds,
      event.clientX,
      options.duration,
      options.gutter
    );
    if (
      effectiveTarget instanceof Element &&
      effectiveTarget.closest(
        '[data-ui="gallery.videoReview.webcamTrack"],[data-ui="gallery.videoReview.historyTrack"]'
      )
    )
      return { time: pointerTime, hover: null };
    const hit = reviewPlaneLane(
      effectiveTarget,
      options.focusEnabled,
      options.originalEnabled,
      options.sourceRangeTool,
      options.annotationEnabled
    );
    if (hit === 'item' || hit === 'control') return { time: pointerTime, hover: null };
    const lane = hit === 'gap' ? 'seek' : hit;
    const time =
      lane === 'source' && options.snapRangePreview && options.boundaries?.length
        ? nearestReviewBoundary(pointerTime, options.boundaries)
        : pointerTime;
    return {
      time,
      hover: {
        time,
        pointerX: x,
        pointerY: y,
        x:
          time === pointerTime
            ? x
            : options.gutter + (time / options.duration) * (bounds.width - options.gutter),
        snapped: time !== pointerTime,
        lane,
      },
    };
  };
  const applyRelease = useCallback(
    (sample: ReviewTimelineHoverReleaseSample): number => {
      publish(sample.hover);
      previewActive.current = true;
      return sample.time;
    },
    [publish]
  );
  const presentation = hoverPresentation(lane, options.busy, options.placementHints);
  return {
    reason: presentation.reason,
    move,
    sampleRelease,
    applyRelease,
    clear,
    cursor: presentation.cursor,
    source,
  };
}

/** Preview marker stays above the sticky ruler (z-40) and never captures input. */
export function ReviewTimelineHoverGuide(props: {
  hover?: Hover | null;
  hoverSource?: HoverSource | undefined;
  resizing?: boolean;
  label?: ReactNode;
  viewport: RefObject<HTMLDivElement | null>;
  gutter: number;
  width: number;
}) {
  // Only the marker subscribes to coordinates; lanes keep their committed render.
  const liveHover = useSyncExternalStore(
    props.hoverSource?.subscribe ?? subscribeEmptyHover,
    props.hoverSource?.read ?? readEmptyHover
  );
  const hover = props.hoverSource ? liveHover : (props.hover ?? null);
  const scrollLeft = hover ? (props.viewport.current?.scrollLeft ?? 0) : 0;
  const viewportRight = hover
    ? scrollLeft + (props.viewport.current?.clientWidth ?? props.gutter + props.width)
    : 0;
  const active = !!hover && hover.x >= scrollLeft + props.gutter && hover.x <= viewportRight;
  const label = useRef<HTMLSpanElement>(null);
  const [labelWidth, setLabelWidth] = useState(70);
  const [labelHeight, setLabelHeight] = useState(18);
  const presented = useRef<{
    left: string | number;
    offset: number;
    content: ReactNode;
  }>({ left: 0, offset: 4, content: reviewTimeLabel(0) });
  useEffect(() => {
    const node = label.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    // ResizeObserver delivers the already computed border box.
    const observer = new ResizeObserver(([entry]) => {
      const size = entry?.borderBoxSize[0];
      if (!size) return;
      setLabelWidth(size.inlineSize);
      setLabelHeight(size.blockSize);
    });
    observer.observe(node, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);
  if (hover && active) {
    const leftLimit = scrollLeft + props.gutter - hover.x;
    const rightLimit = viewportRight - hover.x - labelWidth;
    const clamp = (offset: number) => Math.max(leftLimit, Math.min(offset, rightLimit));
    let labelOffset = clamp(4);
    const pointerX = (hover.pointerX ?? hover.x) - hover.x;
    const pointerY =
      hover.pointerY === undefined
        ? Infinity
        : hover.pointerY - (props.viewport.current?.scrollTop ?? 0);
    if (
      pointerY >= -16 &&
      pointerY < labelHeight + 16 &&
      pointerX + 28 > labelOffset &&
      pointerX - 4 < labelOffset + labelWidth
    ) {
      const left = clamp(-labelWidth - 8);
      labelOffset = left + labelWidth <= pointerX - 8 ? left : clamp(pointerX + 32);
    }
    const left =
      hover.ratio !== undefined
        ? props.gutter > 0
          ? `calc(${props.gutter}px + (100% - ${props.gutter}px) * ${hover.ratio} - 0.5px)`
          : `calc(${hover.ratio * 100}% - 0.5px)`
        : hover.x;
    presented.current = {
      left,
      offset: labelOffset,
      content: props.label ?? reviewTimeLabel(hover.time),
    };
  }
  // Preserve the marker's DOM and measured label between gestures. Adding/removing it
  // forces broad structural-selector style invalidation in a dense timeline.
  const current = presented.current;
  return (
    <div
      data-ui={active ? 'gallery.videoReview.hoverTime' : undefined}
      data-resizing={active && props.resizing ? 'true' : undefined}
      aria-hidden="true"
      data-snapped={active && hover?.snapped ? 'true' : undefined}
      className="pointer-events-none absolute bottom-2 top-0 z-[41] w-px
        bg-[color:color-mix(in_srgb,var(--sniptale-color-text-primary)_60%,transparent)]"
      style={{ left: current.left, visibility: active ? undefined : 'hidden' }}
    >
      <span
        ref={label}
        className="sticky top-0 block w-max whitespace-nowrap rounded bg-[var(--sniptale-color-surface-panel)]
          px-1 text-[11px] text-[var(--sniptale-color-text-primary)] shadow-sm"
        style={{
          transform: `translateX(${current.offset}px)`,
        }}
      >
        {active || typeof current.content === 'string' ? current.content : reviewTimeLabel(0)}
      </span>
    </div>
  );
}
