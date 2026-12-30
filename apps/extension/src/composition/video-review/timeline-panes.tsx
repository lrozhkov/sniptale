import { StructureOpen } from './project-structure';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { observeReviewRemovalMotion } from './timeline-removal-motion';
import './track-row.css';

type Row = { body: HTMLDivElement; header: HTMLDivElement; ruler: boolean };
type Registry = { register(row: Row): () => void };
const PaneContext = createContext<Registry | null>(null);

/** A track keeps one body and portals only its existing controls into the label pane. */
export function useReviewTrackHeader(visible: boolean, ruler: boolean) {
  const registry = useContext(PaneContext);
  const body = useRef<HTMLDivElement>(null);
  const [header] = useState(() => document.createElement('div'));
  useLayoutEffect(() => {
    if (!registry || !visible || !body.current) return;
    return registry.register({ body: body.current, header, ruler });
  }, [registry, visible, ruler, header]);
  return { body, header: registry ? header : null };
}

/** Coordinates disposable DOM geometry and native scrollbars; tracks retain all edit state. */
export function ReviewTimelinePanes(props: {
  viewport: RefObject<HTMLDivElement | null>;
  busy: boolean | undefined;
  compactWidth?: boolean | undefined;
  children: ReactNode;
}) {
  const dismissStructure = useContext(StructureOpen);
  const shell = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const pinnedHeaders = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const rows = useRef(new Set<Row>());
  const refresh = useRef(() => {});
  const mirrored = useRef({ labels: null as number | null, time: null as number | null });
  useLayoutEffect(() => {
    const viewport = props.viewport.current;
    if (viewport) return observeReviewRemovalMotion(viewport);
  }, [props.viewport]);
  const sync = useCallback(
    (source: 'labels' | 'time') => {
      const left = labels.current;
      const right = props.viewport.current;
      if (!left || !right) return;
      const origin = source === 'labels' ? left : right;
      const target = source === 'labels' ? right : left;
      const destination = source === 'labels' ? 'time' : 'labels';
      const expected = mirrored.current[source];
      mirrored.current[source] = null;
      if (expected === origin.scrollTop || target.scrollTop === origin.scrollTop) return;
      target.scrollTop = origin.scrollTop;
      mirrored.current[destination] = target.scrollTop;
    },
    [props.viewport]
  );
  const registry = useMemo<Registry>(
    () => ({
      register(row) {
        rows.current.add(row);
        refresh.current();
        return () => {
          rows.current.delete(row);
          row.header.remove();
          refresh.current();
        };
      },
    }),
    []
  );
  useLayoutEffect(() => {
    const root = shell.current;
    const left = labels.current;
    const right = props.viewport.current;
    const list = content.current;
    const fixed = controls.current;
    const pinned = pinnedHeaders.current;
    if (!root || !left || !right || !list || !fixed || !pinned) return;
    const plane = right.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]');
    if (!plane) return;
    const observation = observeReviewPaneLayout(
      { root, left, right, list, fixed, pinned, plane },
      rows.current,
      (value) => {
        mirrored.current = value;
      }
    );
    refresh.current = observation.refresh;
    return () => {
      refresh.current = () => {};
      observation.disconnect();
      mirrored.current = { labels: null, time: null };
    };
  }, [props.viewport]);
  useLayoutEffect(() => {
    refresh.current();
  }, [props.compactWidth]);
  useLayoutEffect(() => {
    const node = props.viewport.current;
    if (!node) return;
    const onScroll = () => sync('time');
    node.addEventListener('scroll', onScroll);
    return () => node.removeEventListener('scroll', onScroll);
  }, [props.viewport, sync]);
  return (
    <PaneContext.Provider value={registry}>
      <div
        ref={shell}
        data-ui="gallery.videoReview.timelinePanes"
        onClickCapture={(event) => {
          if (!(event.target instanceof Element)) return;
          // A centred disclosure moves to the first row when roles expand. Synchronise
          // before the resize observer clamps the labels to the time pane's scroll offset.
          const disclosure = event.target.closest(
            '[data-review-header-bar] [data-review-disclosure][aria-expanded="false"]'
          );
          const header = disclosure?.closest('[data-review-header-track]');
          const list = labels.current;
          if (header && list) {
            const top =
              list.getBoundingClientRect().top +
              (Number.parseFloat(getComputedStyle(list).scrollPaddingBlockStart) || 0);
            if (header.getBoundingClientRect().top < top) {
              header.scrollIntoView({ block: 'start', inline: 'nearest' });
              sync('labels');
            }
          }
          if (!dismissStructure) return;
          if (
            event.target.closest(
              '[data-ui="gallery.videoReview.rulerRow"],[data-review-header-ruler]'
            )
          )
            return;
          if (event.target.closest('[data-review-track],[data-review-header-track]'))
            dismissStructure(null);
        }}
        data-review-track-list-compact={props.compactWidth ? 'true' : undefined}
        className="grid min-h-0 min-w-0 flex-1
          grid-cols-[var(--review-label-width,192px)_minmax(0,1fr)] overflow-hidden"
      >
        <div
          className={`flex min-h-0 min-w-0 flex-col overflow-hidden border-r
            border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)]
            [&_[data-ui="gallery.videoReview.trackHeader"]]:border-r-0`}
          style={{ paddingBottom: 'var(--review-scrollbar-height,0px)' }}
        >
          <div
            ref={labels}
            data-ui="gallery.videoReview.trackListViewport"
            onScroll={() => sync('labels')}
            inert={props.busy}
            className="sniptale-scroll-compact min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
          >
            <div
              ref={controls}
              className="review-pinned-surface review-fixed-controls z-40 overflow-hidden"
            />
            <div
              ref={pinnedHeaders}
              data-review-track-group="pinned"
              className="review-pinned-surface sticky z-30"
            />
            <div ref={content} data-review-track-group="scrolling" className="relative isolate" />
          </div>
        </div>
        {props.children}
      </div>
    </PaneContext.Provider>
  );
}

function readPinnedOffsets(rows: readonly Row[]) {
  const offsets = new Map<Row, { top: number; gap: number }>();
  let height = 0;
  for (const row of rows) {
    if (!row.body.hasAttribute('data-review-track-pinned')) continue;
    const gap = Number.parseFloat(getComputedStyle(row.body).marginTop) || 0;
    offsets.set(row, { top: height + gap, gap });
    height += gap + row.body.getBoundingClientRect().height;
  }
  return { offsets, height };
}

function measureHeaderWidth(header: HTMLElement, compactWidth: boolean) {
  const actions = header.querySelector<HTMLElement>('[data-track-controls]');
  if (header.querySelector('[data-ui="gallery.videoReview.trackListWidth"]')) {
    const count = header.querySelectorAll(
      '[data-ui="gallery.videoReview.trackControls"] button'
    ).length;
    // Allow room for the width toggle separator and the common command menu.
    return Math.max(compactWidth ? 94 : 129, 22 + 27 * count);
  }
  const settings = header.querySelectorAll<HTMLElement>(
    '[data-review-disclosure],[role=switch], .review-track-reorder, ' +
      '.review-track-pin, [data-review-row-visibility], [data-review-track-locked]'
  );
  const controlsWidth = [...settings].reduce(
    (width, control) => width + control.offsetWidth + 4,
    0
  );
  const label = compactWidth ? null : header.querySelector<HTMLElement>('[data-track-label]');
  // Include the actual disclosure, nesting and icon insets. The slot flexes
  // with the pane, so the difference stays constant as the pane grows.
  const slot = label?.parentElement;
  if (label && slot?.clientWidth && header.offsetWidth)
    return header.offsetWidth - slot.clientWidth + label.scrollWidth + 1;
  return (
    (header.hasAttribute('data-review-header-detail') ? 24 : 0) +
    (label?.scrollWidth ?? 0) +
    (actions?.scrollWidth ?? 0) +
    controlsWidth +
    44
  );
}

function syncObservedTargets(
  resize: ResizeObserver,
  observed: Set<Element>,
  targets: Iterable<Element>
) {
  const next = new Set(targets);
  for (const node of observed) {
    if (next.has(node)) continue;
    resize.unobserve(node);
    observed.delete(node);
  }
  for (const node of next) {
    if (observed.has(node)) continue;
    resize.observe(node);
    observed.add(node);
  }
}

function setStylePropertyIfChanged(node: HTMLElement, property: string, value: string) {
  if (node.style.getPropertyValue(property) !== value) node.style.setProperty(property, value);
}

function setInlineStyleIfChanged(
  style: CSSStyleDeclaration,
  property: 'height' | 'top' | 'scrollPaddingBlockStart' | 'position' | 'insetInline',
  value: string
) {
  if (style[property] !== value) style[property] = value;
}

/** Measures actual row boxes and scrollbar budgets within one mounted pane lifetime. */
function observeReviewPaneLayout(
  {
    root,
    left,
    right,
    list,
    fixed,
    pinned,
    plane,
  }: Record<'root' | 'left' | 'right' | 'list' | 'fixed' | 'pinned' | 'plane', HTMLElement>,
  rows: Set<Row>,
  onClamp: (value: { labels: number; time: number }) => void
) {
  // Keep the ruler in the plane's event tree, but outside its vertical scroll transform.
  let ruler: HTMLElement | null = null;
  const alignRuler = (scrollLeft: number) => {
    if (ruler) setStylePropertyIfChanged(ruler, 'translate', `${-scrollLeft}px`);
  };
  const onScroll = () => alignRuler(right.scrollLeft);
  right.addEventListener('scroll', onScroll);
  let normalLabelWidth = 0;
  const measure = () => {
    const compact = root.hasAttribute('data-review-track-list-compact');
    const ordered = [...rows].sort((a, b) =>
      a.body.compareDocumentPosition(b.body) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    );
    const rulerBody = ordered.find((row) => row.ruler)?.body;
    const rulerHeight = rulerBody?.getBoundingClientRect().height ?? 0;
    // A source switch replaces the ruler while keeping the scrolling panes mounted.
    const rulerWindow = rulerBody?.closest<HTMLElement>('.review-ruler-window');
    ruler =
      rulerWindow?.querySelector<HTMLElement>('[data-ui="gallery.videoReview.rulerRow"]') ?? null;
    const planeRect = plane.getBoundingClientRect();
    const stack = readPinnedOffsets(ordered);
    const firstScrolling = ordered.find((row) => !row.ruler && !stack.offsets.has(row));
    const available = Math.max(0, right.clientHeight - rulerHeight);
    const reserve = Math.min(
      available / 2,
      firstScrolling?.body.getBoundingClientRect().height ?? 0
    );
    // A tall stack can scroll up under the ruler, leaving room to reach the unpinned lanes.
    const stickyTop = Math.min(rulerHeight, right.clientHeight - reserve - stack.height);
    const positions = new Map<HTMLElement, number>();
    let natural = compact ? 72 : 120;
    let hasAddControl = false;
    const placements = ordered.map((row) => {
      const offset = stack.offsets.get(row);
      const parent = row.ruler ? fixed : offset ? pinned : list;
      const position = positions.get(parent) ?? 0;
      positions.set(parent, position + 1);
      const rect = row.body.getBoundingClientRect();
      const top = offset ? offset.top : rect.top - planeRect.top - rulerHeight - stack.height;
      if (!compact && row.header.querySelector('[data-ui="gallery.videoReview.trackControlsAdd"]'))
        hasAddControl = true;
      natural = Math.max(natural, measureHeaderWidth(row.header, compact));
      return { row, parent, position, top: row.ruler ? 0 : top, height: rect.height, offset };
    });
    const timeWidth = right.clientWidth;
    const scrollLeft = right.scrollLeft;
    const labelViewportWidth = left.clientWidth;
    const scrollbarHeight = Math.max(0, right.offsetHeight - right.clientHeight);
    const scrollbar = Math.max(0, left.offsetWidth - left.clientWidth);
    const maxPaneWidth = root.clientWidth * 0.4 || 260;
    const labelWidth = Math.min(
      maxPaneWidth,
      Math.max(normalLabelWidth, Math.ceil(natural + scrollbar))
    );
    const controlsFloor =
      !compact && hasAddControl ? Math.min(maxPaneWidth, Math.ceil(157 + scrollbar)) : 0;
    const width = compact
      ? Math.min(maxPaneWidth, Math.ceil(natural + scrollbar + 1))
      : Math.max(labelWidth, controlsFloor);
    const atStart = right.scrollTop === 0 && left.scrollTop === 0;
    // Read all row geometry before changing any row or pane layout.
    if (rulerWindow && ruler) {
      setStylePropertyIfChanged(plane, 'padding-top', `${rulerHeight}px`);
      // The sticky inset already clears the ruler. Keep the flow gap outside the scrollport padding.
      setStylePropertyIfChanged(pinned, 'margin-top', `${rulerHeight}px`);
      setStylePropertyIfChanged(fixed, 'width', `${labelViewportWidth}px`);
      setStylePropertyIfChanged(rulerWindow, 'width', `${timeWidth}px`);
      setStylePropertyIfChanged(ruler, 'width', `${planeRect.width}px`);
      alignRuler(scrollLeft);
    }
    setInlineStyleIfChanged(fixed.style, 'height', `${rulerHeight}px`);
    setInlineStyleIfChanged(pinned.style, 'height', `${stack.height}px`);
    setInlineStyleIfChanged(pinned.style, 'top', `${stickyTop}px`);
    // Keyboard focus must clear the same pinned tracks in both panes.
    const inset = `${Math.max(rulerHeight, stickyTop + stack.height)}px`;
    setStylePropertyIfChanged(list, '--review-header-inset', inset);
    setInlineStyleIfChanged(left.style, 'scrollPaddingBlockStart', inset);
    setInlineStyleIfChanged(right.style, 'scrollPaddingBlockStart', inset);
    setInlineStyleIfChanged(
      list.style,
      'height',
      `${Math.max(0, planeRect.height - rulerHeight - stack.height)}px`
    );
    setStylePropertyIfChanged(root, '--review-scrollbar-height', `${scrollbarHeight}px`);
    const focused = document.activeElement;
    for (const { row, parent, position, top, height, offset } of placements) {
      if (parent.children[position] !== row.header)
        parent.insertBefore(row.header, parent.children[position] ?? null);
      setInlineStyleIfChanged(row.header.style, 'position', 'absolute');
      setInlineStyleIfChanged(row.header.style, 'insetInline', '0');
      setInlineStyleIfChanged(row.header.style, 'top', `${top}px`);
      setInlineStyleIfChanged(row.header.style, 'height', `${height}px`);
      if (offset) {
        setStylePropertyIfChanged(
          row.body,
          '--review-pinned-track-top',
          `${stickyTop + offset.top}px`
        );
        setStylePropertyIfChanged(row.body, '--review-pinned-track-gap', `${offset.gap}px`);
      }
    }
    if (
      document.activeElement === document.body &&
      focused instanceof HTMLElement &&
      left.contains(focused)
    )
      focused.focus({ preventScroll: true });
    // Temporary row controls do not set the normal width after settings close.
    if (!compact && !left.querySelector('[data-review-row-visibility]'))
      normalLabelWidth = labelWidth;
    setStylePropertyIfChanged(root, '--review-label-width', `${width}px`);
    // Zero is valid for any height. Avoid a second forced layout on expansion.
    if (atStart) {
      onClamp({ labels: 0, time: 0 });
      return;
    }
    const top = Math.max(
      0,
      Math.min(
        right.scrollTop,
        right.scrollHeight - right.clientHeight,
        left.scrollHeight - left.clientHeight
      )
    );
    left.scrollTop = right.scrollTop = top;
    onClamp({ labels: left.scrollTop, time: right.scrollTop });
  };
  const resize = new ResizeObserver(measure);
  const observed = new Set<Element>();
  // A commit can register or remove many rows. Read the final DOM once before paint.
  let pending = false;
  const observe = () => {
    pending = false;
    measure();
    syncObservedTargets(resize, observed, [
      root,
      left,
      right,
      plane,
      ...[...rows].map((row) => row.body),
      ...root.querySelectorAll('[data-track-label], [data-track-controls]'),
    ]);
  };
  const schedule = () => {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      if (pending) observe();
    });
  };
  // Only drag state affects the whole plane. A :has() on the plane invalidates
  // every lane even when an unrelated button or label is inserted.
  const key = '[data-keyframe-dragging]';
  const drag = [
    '[data-review-dragging="true"]',
    '[data-review-drag-projection]:not([data-review-drag-projection="linked"])',
    '[data-review-placement]',
  ].join(',');
  const trigger = key + ',' + drag;
  const syncDrag = () => {
    plane.toggleAttribute('data-drag-key', !!plane.querySelector(key));
    plane.toggleAttribute('data-drag-active', !!plane.querySelector(drag));
  };
  const dragObserver = new MutationObserver((records) => {
    const changed = records.some(
      (record) =>
        record.type === 'attributes' ||
        [...record.addedNodes, ...record.removedNodes].some(
          (node) =>
            node instanceof Element && (node.matches(trigger) || node.querySelector(trigger))
        )
    );
    if (changed) syncDrag();
  });
  dragObserver.observe(plane, {
    subtree: true,
    childList: true,
    attributeFilter: [
      'data-keyframe-dragging',
      'data-review-dragging',
      'data-review-drag-projection',
      'data-review-placement',
    ],
  });
  syncDrag();
  const mutation = new MutationObserver((records) => {
    const geometryChanged = records.some((record) => {
      if (record.type === 'attributes' || left.contains(record.target)) return true;
      return [...record.addedNodes, ...record.removedNodes].some(
        (node) =>
          node instanceof Element &&
          [...rows].some((row) => node === row.body || node.contains(row.body))
      );
    });
    // Lane size changes are covered by ResizeObserver; playback text does not move headers.
    if (geometryChanged) schedule();
  });
  for (const node of [fixed, pinned, list])
    mutation.observe(node, { childList: true, subtree: true, characterData: true });
  mutation.observe(plane, {
    childList: true,
    subtree: true,
    attributeFilter: ['data-review-track-pinned'],
  });
  observe();
  return {
    refresh: schedule,
    disconnect() {
      pending = false;
      observed.clear();
      right.removeEventListener('scroll', onScroll);
      resize.disconnect();
      mutation.disconnect();
      dragObserver.disconnect();
    },
  };
}
