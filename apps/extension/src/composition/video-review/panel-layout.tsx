import './panel-layout.css';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  WORKSPACE_INSPECTOR_MIN_WIDTH,
  workspaceInspectorMaxWidth,
} from '../../ui/workspace-panel-dimensions';
import { translate } from '../../platform/i18n';

type Panel = 'inspector' | 'timeline';
type Preferences = Record<Panel, number | null>;
type Drag = {
  panel: Panel;
  pointer: number;
  target: HTMLDivElement;
  coordinate: number;
  size: number;
  previous: number | null;
};

type PanelResize = {
  panel: Panel;
  size: number;
  min: number;
  max: number;
  onPointerDown(event: PointerEvent<HTMLDivElement>): void;
  onPointerMove(event: PointerEvent<HTMLDivElement>): void;
  onPointerUp(event: PointerEvent<HTMLDivElement>): void;
  onPointerCancel(): void;
  onLostPointerCapture(): void;
  onKeyDown(event: KeyboardEvent<HTMLDivElement>): void;
  onDoubleClick(): void;
};

/** Axis-aware key policy; undefined means consume without changing this panel. */
function panelKeySize(panel: Panel, key: string, size: number, min: number, max: number) {
  const sizes: Partial<Record<string, number | null>> = {
    Enter: null,
    Home: min,
    End: max,
    [panel === 'inspector' ? 'ArrowLeft' : 'ArrowUp']: size + 24,
    [panel === 'inspector' ? 'ArrowRight' : 'ArrowDown']: size - 24,
  };
  return Object.hasOwn(sizes, key) ? sizes[key] : undefined;
}

const resizeKeys: readonly string[] = [
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'Enter',
  ' ',
];

const BASE_TIMELINE_MIN = 120;
const PREVIEW_MIN_HEIGHT = 220;
const TIMELINE_BORDER_HEIGHT = 1;
const TIMELINE_RULER_HEIGHT = 28;
const TIMELINE_TRACK_MIN = 24;
const BASE_MIN: Record<Panel, number> = {
  inspector: 320,
  timeline: BASE_TIMELINE_MIN,
};

/** Mounted-editor preferences; effective bounds never overwrite the user's requested sizes. */
export function useReviewPanelLayout(enabled: boolean, ready = true) {
  const container = useRef<HTMLDivElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [preferences, setPreferences] = useState<Preferences>({ inspector: null, timeline: null });
  const [frame, setFrame] = useState({
    width: 1254,
    height: 536,
    timeline: 140,
    toolbar: 0,
    speed: 0,
    scrollbar: 0,
  });
  const timelineMax = Math.max(BASE_TIMELINE_MIN, frame.height - PREVIEW_MIN_HEIGHT);
  const timelineFloor =
    frame.toolbar > 0
      ? frame.toolbar +
        TIMELINE_BORDER_HEIGHT +
        TIMELINE_RULER_HEIGHT +
        TIMELINE_TRACK_MIN +
        frame.scrollbar
      : BASE_TIMELINE_MIN;
  const bounds = {
    inspector: {
      min: WORKSPACE_INSPECTOR_MIN_WIDTH,
      max: workspaceInspectorMaxWidth(frame.width, 512),
    },
    timeline: {
      min: Math.min(timelineMax, Math.max(BASE_TIMELINE_MIN + frame.speed, timelineFloor)),
      max: timelineMax,
    },
  };
  const clamp = (panel: Panel, value: number) =>
    Math.round(Math.max(bounds[panel].min, Math.min(bounds[panel].max, value)));
  const inspectorWidth = enabled ? clamp('inspector', preferences.inspector ?? 330) : 320;
  const timelineHeight =
    enabled && preferences.timeline !== null ? clamp('timeline', preferences.timeline) : null;
  const current = useRef({ enabled, preferences, bounds });
  current.current = { enabled, preferences, bounds };
  const finish = useCallback((restore: boolean) => {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    if (restore) setPreferences((value) => ({ ...value, [active.panel]: active.previous }));
    if (active.target.hasPointerCapture(active.pointer))
      active.target.releasePointerCapture(active.pointer);
  }, []);
  useEffect(() => {
    if (!enabled) finish(true);
  }, [enabled, finish]);
  // Mode switches can replace the workspace without unmounting this hook.
  const attachContainer = useCallback(
    (node: HTMLDivElement | null) => {
      container.current = node;
      if (!node || !ready) return;
      let observedToolbar: HTMLElement | null = null;
      let observedViewport: HTMLElement | null = null;
      const measure = () => {
        if (container.current !== node || !node.clientWidth || !node.clientHeight) return;
        const style = getComputedStyle(node);
        const toolbar =
          timeline.current?.querySelector<HTMLElement>(
            '[data-ui="gallery.videoReview.timelineChrome"]'
          ) ?? null;
        if (toolbar !== observedToolbar) {
          if (observedToolbar) observer.unobserve?.(observedToolbar);
          observedToolbar = toolbar;
          if (observedToolbar) observer.observe(observedToolbar);
        }
        const viewport =
          timeline.current?.querySelector<HTMLElement>(
            '[data-ui="gallery.videoReview.timelineViewport"]'
          ) ?? null;
        if (viewport !== observedViewport) {
          if (observedViewport) observer.unobserve?.(observedViewport);
          observedViewport = viewport;
          if (observedViewport) observer.observe(observedViewport);
        }
        const next = {
          width:
            node.clientWidth -
            parseFloat(style.paddingLeft || '0') -
            parseFloat(style.paddingRight || '0') -
            (parseFloat(style.columnGap) || 0),
          height:
            node.clientHeight -
            parseFloat(style.paddingTop || '0') -
            parseFloat(style.paddingBottom || '0') -
            (parseFloat(style.rowGap) || 0),
          timeline: timeline.current?.getBoundingClientRect().height ?? 140,
          toolbar: toolbar ? Math.ceil(toolbar.getBoundingClientRect().height) : 0,
          speed: Math.ceil(
            toolbar?.querySelector('[data-ui="key-speed-graph"]')?.getBoundingClientRect().height ??
              0
          ),
          scrollbar: viewport
            ? Math.max(0, Math.ceil(viewport.offsetHeight - viewport.clientHeight))
            : 0,
        };
        // The inspector can stay memoized while the other row changes height.
        const height = next.height - next.timeline + 'px';
        if (node.style.getPropertyValue('--review-preview-height') !== height)
          node.style.setProperty('--review-preview-height', height);
        setFrame((old) =>
          old.width === next.width &&
          old.height === next.height &&
          old.timeline === next.timeline &&
          old.toolbar === next.toolbar &&
          old.speed === next.speed &&
          old.scrollbar === next.scrollbar
            ? old
            : next
        );
      };
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      if (timeline.current) observer.observe(timeline.current);
      measure();
      const cancel = () => finish(true);
      window.addEventListener('blur', cancel);
      return () => {
        container.current = null;
        observer.disconnect();
        window.removeEventListener('blur', cancel);
        finish(false);
      };
    },
    [finish, ready]
  );
  const update = (
    panel: Panel,
    value: number | null,
    floor = current.current.bounds[panel].min
  ) => {
    if (!current.current.enabled) return;
    const { max } = current.current.bounds[panel];
    const next = value === null ? null : Math.round(Math.max(floor, Math.min(max, value)));
    setPreferences((old) => (old[panel] === next ? old : { ...old, [panel]: next }));
  };
  const resize = (panel: Panel): PanelResize => {
    const size =
      panel === 'inspector'
        ? inspectorWidth
        : (timelineHeight ?? clamp('timeline', frame.timeline));
    const reset = () => {
      finish(false);
      update(panel, null);
    };
    return {
      panel,
      size,
      ...bounds[panel],
      onDoubleClick: reset,
      onPointerDown: (event) => {
        if (event.button !== 0 || !current.current.enabled) return;
        event.preventDefault();
        event.stopPropagation();
        finish(true);
        event.currentTarget.focus({ preventScroll: true });
        drag.current = {
          panel,
          pointer: event.pointerId,
          target: event.currentTarget,
          coordinate: panel === 'inspector' ? event.clientX : event.clientY,
          size,
          previous: current.current.preferences[panel],
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove: (event) => {
        const active = drag.current;
        if (!active || active.pointer !== event.pointerId) return;
        const coordinate = active.panel === 'inspector' ? event.clientX : event.clientY;
        const { min, max } = current.current.bounds[active.panel];
        const next = Math.round(
          Math.max(min, Math.min(max, active.size + active.coordinate - coordinate))
        );
        if (next === Math.round(active.size)) {
          setPreferences((old) =>
            old[active.panel] === active.previous
              ? old
              : { ...old, [active.panel]: active.previous }
          );
          return;
        }
        update(active.panel, next);
      },
      onPointerUp: (event) => {
        if (drag.current?.pointer !== event.pointerId) return;
        finish(false);
        const handle = event.currentTarget;
        // The separator owns Escape during drag. The editor owns playback after release.
        if (document.activeElement === handle)
          handle.closest('dialog')?.focus({ preventScroll: true });
      },
      onPointerCancel: () => finish(true),
      onLostPointerCapture: () => finish(true),
      onKeyDown: (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === 'Escape') {
          if (drag.current) {
            event.preventDefault();
            event.stopPropagation();
            finish(true);
          }
          return;
        }
        if (!resizeKeys.includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        finish(false);
        const min = event.key === 'Home' ? BASE_MIN[panel] : bounds[panel].min;
        const value = panelKeySize(panel, event.key, size, min, bounds[panel].max);
        if (value === undefined) return;
        const directional = event.key.startsWith('Arrow');
        if (directional && value !== null && clamp(panel, value) === Math.round(size)) return;
        update(panel, value, min);
      },
    };
  };
  return {
    container,
    attachContainer,
    timeline,
    inspectorWidth,
    timelineHeight,
    inspector: resize('inspector'),
    timelineResize: resize('timeline'),
  };
}

/** Native separator keyboard semantics with a hit target over the existing panel seam. */
export function ReviewPanelResizeHandle({ resize }: { resize: PanelResize }) {
  const { panel, size, min, max, ...events } = resize;
  return (
    <div
      {...events}
      data-review-panel-resize={panel}
      data-ui={`gallery.videoReview.resize${panel === 'inspector' ? 'Inspector' : 'Timeline'}`}
      role="separator"
      aria-label={translate(
        panel === 'inspector'
          ? 'videoEditor.sidebar.resizeInspector'
          : 'gallery.videoReview.resizeTimeline'
      )}
      aria-orientation={panel === 'inspector' ? 'vertical' : 'horizontal'}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(size)}
      title={translate('gallery.videoReview.resizePanelHint')}
      tabIndex={0}
      className="review-panel-resize absolute touch-none"
    >
      <span aria-hidden="true" />
    </div>
  );
}
