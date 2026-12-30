import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentType,
  type CSSProperties,
} from 'react';
import './inspector-section-tabs.css';

type ReviewInspectorSectionNavigationVariant = 'default' | 'track' | 'segmented';

export const ReviewInspectorSectionNavigationVariantContext = createContext<
  ReviewInspectorSectionNavigationVariant | undefined
>(undefined);
export const ReviewTrackWorkspaceVisibleContext = createContext(true);

type TrackTabLayout = 'icons' | 'labels' | 'labels-compact' | 'labels-equal';

type TabMove = { animation: Animation; delta: number };
type TabMotion = {
  base: Map<HTMLElement, number>;
  before: Map<HTMLElement, number> | null;
  animations: Map<HTMLElement, TabMove>;
};

function tabMoveOffset(move: TabMove | undefined): number {
  const progress = move?.animation.effect?.getComputedTiming().progress;
  return move && progress !== null && progress !== undefined ? move.delta * (1 - progress) : 0;
}

/** Base positions exclude the transforms owned by this navigation and its viewport origin. */
function tabBasePositions(element: HTMLElement, moves: TabMotion['animations']) {
  const origin = element.getBoundingClientRect().left;
  return new Map(
    [...element.querySelectorAll<HTMLElement>('[data-inspector-tab-motion]')].map((node) => [
      node,
      node.getBoundingClientRect().left - origin - tabMoveOffset(moves.get(node)),
    ])
  );
}

function syncSlotProperty(slot: HTMLElement, name: string, value: string | null): boolean {
  if ((value ?? '') === slot.style.getPropertyValue(name)) return false;
  if (value === null) slot.style.removeProperty(name);
  else slot.style.setProperty(name, value);
  return true;
}

function readNumericCssProperty(
  style: CSSStyleDeclaration,
  name: string,
  fallback: number
): number {
  const raw = style.getPropertyValue(name).trim();
  if (raw === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function sameBooleanList(prev: readonly boolean[], next: readonly boolean[]): boolean {
  return prev.length === next.length && prev.every((value, index) => value === next[index]);
}

const EMPTY_CLIPPED: readonly boolean[] = [];

/** Reports whether the selected track tab hides its caption or clips it in the rendered DOM. */
function measureTrackActiveLabelClipped(
  element: HTMLElement,
  id: string,
  value: string,
  items: readonly { id: string }[],
  layout: TrackTabLayout,
  fallbackClipped: readonly boolean[] | null,
  allowDomRead = true
): boolean {
  if (layout === 'icons') return true;
  const activeIndex = items.findIndex((item) => item.id === value);
  if (activeIndex < 0) return false;
  if (!allowDomRead) return fallbackClipped?.[activeIndex] ?? true;
  const activeButton = [...element.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (button) => button.id === `${id}-${value}-tab`
  );
  const labelNode = activeButton?.querySelector<HTMLElement>('.review-inspector-tab-label');
  if (labelNode && (labelNode.scrollWidth > 0 || labelNode.clientWidth > 0)) {
    return labelNode.clientWidth === 0 || labelNode.scrollWidth > labelNode.clientWidth;
  }
  return fallbackClipped?.[activeIndex] ?? true;
}

/** Horizontal section navigation shared by track and scenario inspectors. */
export function InspectorSectionTabs({
  Button,
  disabled,
  dataUi,
  id,
  value,
  items,
  onChange,
  label,
  variant,
  onActiveLabelClippedChange,
  requireFullTrackLabels = true,
}: {
  Button: ComponentType<ButtonHTMLAttributes<HTMLButtonElement> & { label: string }>;
  dataUi?: string;
  disabled?: boolean | undefined;
  id: string;
  value: string;
  items: readonly { id: string; label: string; icon: ComponentType<{ size?: number }> }[];
  onChange(value: string): void;
  label: string;
  variant?: ReviewInspectorSectionNavigationVariant | undefined;
  requireFullTrackLabels?: boolean;
  onActiveLabelClippedChange?: ((clipped: boolean) => void) | undefined;
}) {
  const inheritedVariant = useContext(ReviewInspectorSectionNavigationVariantContext);
  const resolvedVariant: ReviewInspectorSectionNavigationVariant =
    variant ?? inheritedVariant ?? 'default';
  const isDefault = resolvedVariant === 'default';
  const isTrack = resolvedVariant === 'track';
  const isSegmented = resolvedVariant === 'segmented';
  const trackWorkspaceVisible = useContext(ReviewTrackWorkspaceVisibleContext);
  const navigation = useRef<HTMLDivElement>(null);
  const [expandedLabels, setExpandedLabels] = useState(false);
  const [trackLayout, setTrackLayout] = useState<TrackTabLayout>(() =>
    items.length === 2 ? 'labels-equal' : items.length <= 4 ? 'labels' : 'icons'
  );
  const [trackClipped, setTrackClipped] = useState<readonly boolean[]>(EMPTY_CLIPPED);
  const [focusRevision, setFocusRevision] = useState(0);
  const pendingFocus = useRef<string | null>(null);
  const motion = useRef<TabMotion>({ base: new Map(), before: null, animations: new Map() });
  const committedValue = useRef(value);
  const trackLayoutRef = useRef<TrackTabLayout>(trackLayout);
  const trackFitClipped = useRef<boolean[] | null>(null);
  const measureContextRef = useRef<CanvasRenderingContext2D | null | undefined>(undefined);
  const textMetricsCache = useRef<{
    font: string;
    itemsKey: string;
    labelsKey: string;
    widths: readonly number[];
  } | null>(null);
  const activeTrackState = useRef({
    id,
    value,
    items,
    onActiveLabelClippedChange,
  });
  useLayoutEffect(() => {
    activeTrackState.current = {
      id,
      value,
      items,
      onActiveLabelClippedChange,
    };
  });
  const itemsKey = JSON.stringify(items.map((item) => item.id));
  const labelsKey = JSON.stringify(items.map((item) => item.label));

  useLayoutEffect(() => {
    const element = navigation.current;
    if (!element || isSegmented || (isTrack && !trackWorkspaceVisible)) return;
    const labels = activeTrackState.current.items.map((item) => item.label);
    const getMeasureContext = (): CanvasRenderingContext2D | null => {
      if (measureContextRef.current === undefined) {
        measureContextRef.current = document.createElement('canvas').getContext('2d');
      }
      return measureContextRef.current;
    };
    const measureLabelWidths = (font: string): readonly number[] => {
      const cached = textMetricsCache.current;
      if (
        cached &&
        cached.font === font &&
        cached.itemsKey === itemsKey &&
        cached.labelsKey === labelsKey
      ) {
        return cached.widths;
      }
      const canvas = getMeasureContext();
      if (canvas) canvas.font = font;
      const widths = labels.map((text) =>
        Math.ceil(canvas ? canvas.measureText(text).width : text.length * 7)
      );
      textMetricsCache.current = { font, itemsKey, labelsKey, widths };
      return widths;
    };
    const fitDefault = () => {
      if (!getMeasureContext()) return;
      const availableWidth = element.clientWidth;
      if (!availableWidth) return;
      const sampleLabel = element.querySelector('.review-inspector-tab-label');
      if (!sampleLabel) return;
      const textWidths = measureLabelWidths(getComputedStyle(sampleLabel).font);
      const widths = textWidths.map((textWidth) => Math.max(88, textWidth + 36));
      const slots = element.querySelectorAll<HTMLElement>('[data-inspector-tab-motion]');
      slots.forEach((slot, index) =>
        syncSlotProperty(slot, '--review-tab-caption-width', `${widths[index]}px`)
      );
      setExpandedLabels(
        widths.reduce((sum, width) => sum + width, 0) + (widths.length - 1) * 2 <= availableWidth
      );
    };
    const fitTrack = () => {
      const count = labels.length;
      if (count === 0) return;
      const slots = element.querySelectorAll<HTMLElement>('[data-inspector-tab-motion]');
      const availableWidth = element.clientWidth;
      if (!availableWidth) return;
      const commitTrackFit = (
        nextLayout: TrackTabLayout,
        fallbackClipped: boolean[] | null,
        widths: readonly number[] | null
      ) => {
        let wroteWidths = false;
        slots.forEach((slot, index) => {
          const width = widths?.[index];
          if (
            syncSlotProperty(slot, '--review-tab-width', width === undefined ? null : `${width}px`)
          ) {
            wroteWidths = true;
          }
        });
        const layoutChanged = nextLayout !== trackLayoutRef.current;
        trackLayoutRef.current = nextLayout;
        trackFitClipped.current = fallbackClipped;
        setTrackLayout(nextLayout);
        const nextClipped = fallbackClipped?.some(Boolean) ? fallbackClipped : EMPTY_CLIPPED;
        setTrackClipped((prev) => (sameBooleanList(prev, nextClipped) ? prev : nextClipped));
        const {
          id: currentId,
          value: currentValue,
          items: currentItems,
          onActiveLabelClippedChange: reportClipped,
        } = activeTrackState.current;
        if (reportClipped) {
          reportClipped(
            measureTrackActiveLabelClipped(
              element,
              currentId,
              currentValue,
              currentItems,
              nextLayout,
              fallbackClipped,
              !wroteWidths && !layoutChanged
            )
          );
        }
      };
      // Frameless track band: 0px band chrome and 4px gaps between items.
      // Surfaces with custom track chrome can override via CSS custom properties.
      const tabStyle = getComputedStyle(element);
      const bandChrome = readNumericCssProperty(tabStyle, '--sniptale-tab-band-chrome', 0);
      const tabGap = readNumericCssProperty(tabStyle, '--sniptale-tab-gap', 4);
      const innerWidth = availableWidth - bandChrome - Math.max(0, count - 1) * tabGap;
      const sampleLabel = element.querySelector('.review-inspector-tab-label');
      const labelStyle = sampleLabel ? getComputedStyle(sampleLabel) : null;
      const font = labelStyle
        ? `500 ${labelStyle.fontSize} ${labelStyle.fontFamily}`
        : '500 12px sans-serif';
      // 14px glyph + 4px gap + 14px horizontal padding + 2px subpixel buffer = 34px chrome.
      // Surfaces with custom tab padding can override via --sniptale-tab-item-chrome.
      const tabChrome = readNumericCssProperty(tabStyle, '--sniptale-tab-item-chrome', 34);
      const textWidths = measureLabelWidths(font);
      const naturalWidths = textWidths.map((textWidth) => textWidth + tabChrome);
      const totalNatural = naturalWidths.reduce((sum, width) => sum + width, 0);
      // Consumers that opt into truncation still need a usable minimum hit area.
      const minTabWidth = count <= 4 ? 52 : 68;
      const minRequired = requireFullTrackLabels
        ? totalNatural
        : naturalWidths.reduce((sum, width) => sum + Math.min(width, minTabWidth), 0);
      if (innerWidth < totalNatural) {
        // 14px glyph + 4px gap + 6px horizontal padding = 24px chrome.
        const compactLabelChrome = readNumericCssProperty(
          tabStyle,
          '--sniptale-tab-compact-chrome',
          24
        );
        const compactLabelWidths = textWidths.map((textWidth) => textWidth + compactLabelChrome);
        const totalCompactLabels = compactLabelWidths.reduce((sum, width) => sum + width, 0);
        if (totalCompactLabels <= innerWidth) {
          commitTrackFit(
            'labels-compact',
            labels.map(() => false),
            compactLabelWidths
          );
          return;
        }
      }
      if (innerWidth < minRequired) {
        commitTrackFit(
          'icons',
          labels.map(() => true),
          null
        );
        return;
      }
      if (totalNatural <= innerWidth) {
        const equalWidth = innerWidth / count;
        if (
          count === 2 &&
          availableWidth < 400 &&
          (!requireFullTrackLabels || naturalWidths.every((width) => width <= equalWidth))
        ) {
          commitTrackFit(
            'labels-equal',
            naturalWidths.map((natural) => natural > equalWidth),
            null
          );
          return;
        }
        commitTrackFit(
          'labels',
          labels.map(() => false),
          naturalWidths
        );
        return;
      }
      // Short labels keep their full natural width; longer labels share the remaining width equally.
      const assigned = new Array<number>(count).fill(0);
      const remainingIndices = new Set<number>(naturalWidths.map((_, index) => index));
      let remainingWidth = innerWidth;
      let settled = false;
      while (!settled && remainingIndices.size > 0) {
        settled = true;
        const share = remainingWidth / remainingIndices.size;
        for (const index of [...remainingIndices]) {
          if (naturalWidths[index]! <= share) {
            assigned[index] = naturalWidths[index]!;
            remainingWidth -= assigned[index]!;
            remainingIndices.delete(index);
            settled = false;
          }
        }
      }
      if (remainingIndices.size > 0) {
        const countLeft = remainingIndices.size;
        const baseShare = Math.floor(remainingWidth / countLeft);
        let extra = Math.max(0, Math.floor(remainingWidth) - baseShare * countLeft);
        for (const index of remainingIndices) {
          assigned[index] = baseShare + (extra > 0 ? 1 : 0);
          if (extra > 0) extra -= 1;
        }
      }
      commitTrackFit(
        'labels',
        naturalWidths.map((natural, index) => assigned[index]! < natural),
        assigned
      );
    };
    const fit = isTrack ? fitTrack : fitDefault;
    fit();
    const refresh = () => {
      fit();
      if (isDefault) {
        if (motion.current.base.size > 0) {
          motion.current.base = tabBasePositions(element, motion.current.animations);
        } else {
          motion.current.before = null;
        }
      }
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refresh);
    observer?.observe(element);
    let disposed = false;
    const fonts = document.fonts;
    if (fonts && fonts.status !== 'loaded') {
      void fonts.ready.then(() => {
        if (!disposed) {
          textMetricsCache.current = null;
          refresh();
        }
      });
    }
    return () => {
      disposed = true;
      observer?.disconnect();
    };
  }, [
    resolvedVariant,
    isDefault,
    isTrack,
    isSegmented,
    trackWorkspaceVisible,
    requireFullTrackLabels,
    labelsKey,
    itemsKey,
  ]);

  useLayoutEffect(() => {
    if (!isTrack || !trackWorkspaceVisible) return;
    const element = navigation.current;
    if (!element) return;
    const { items: currentItems, onActiveLabelClippedChange: reportClipped } =
      activeTrackState.current;
    if (!reportClipped) return;
    reportClipped(
      measureTrackActiveLabelClipped(
        element,
        id,
        value,
        currentItems,
        trackLayoutRef.current,
        trackFitClipped.current,
        committedValue.current !== value
      )
    );
  }, [isTrack, trackWorkspaceVisible, trackLayout, value, itemsKey, labelsKey, id]);

  useLayoutEffect(() => {
    committedValue.current = value;
    if (!isDefault) return;
    const before = motion.current.before;
    motion.current.before = null;
    if (!before && motion.current.base.size === 0) return;
    const element = navigation.current;
    const base = element
      ? tabBasePositions(element, motion.current.animations)
      : new Map<HTMLElement, number>();
    motion.current.base = base;
    if (
      !before ||
      items.length > 8 ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    )
      return;
    const moves: { node: HTMLElement; delta: number }[] = [];
    for (const [node, left] of base) {
      if (node.dataset['active'] === 'true') continue;
      const previous = before.get(node);
      if (previous === undefined || typeof node.animate !== 'function') continue;
      const delta = previous - left;
      if (Math.abs(delta) < 0.25) continue;
      moves.push({ node, delta });
    }
    for (const { node, delta } of moves) {
      const animation = node.animate(
        [{ transform: `translateX(${delta}px)` }, { transform: 'translateX(0)' }],
        { duration: 100, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
      motion.current.animations.set(node, { animation, delta });
    }
  }, [isDefault, value, items.length, itemsKey, labelsKey, expandedLabels]);

  useLayoutEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (target === null || target !== value) return;
    const button = [
      ...(navigation.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []),
    ].find((button) => button.id === `${id}-${target}-tab`);
    if (!button) return;
    if (button.ownerDocument.activeElement !== button) button.focus({ preventScroll: true });
    const row = navigation.current;
    if (isTrack && row) {
      const viewport = row.getBoundingClientRect();
      const bounds = button.getBoundingClientRect();
      if (bounds.left < viewport.left) row.scrollLeft -= viewport.left - bounds.left;
      if (bounds.right > viewport.right) row.scrollLeft += bounds.right - viewport.right;
    }
  }, [value, itemsKey, id, focusRevision, isTrack]);

  useEffect(
    () => () => {
      for (const { animation } of motion.current.animations.values()) animation.cancel();
      motion.current.animations.clear();
      motion.current.base.clear();
      motion.current.before = null;
      pendingFocus.current = null;
      measureContextRef.current = undefined;
      textMetricsCache.current = null;
    },
    []
  );

  const choose = (next: string) => {
    if (next === value) return;
    if (isDefault && motion.current.base.size === 0) {
      const canAnimate =
        items.length <= 8 && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      onChange(next);
      if (
        canAnimate &&
        navigation.current &&
        committedValue.current === value &&
        motion.current.base.size === 0
      ) {
        motion.current.before = tabBasePositions(navigation.current, motion.current.animations);
      }
      return;
    }
    if (isDefault) {
      // Native progress includes the owned easing; command capture needs no layout read.
      motion.current.before = new Map(
        [...motion.current.base].map(([node, left]) => [
          node,
          left + tabMoveOffset(motion.current.animations.get(node)),
        ])
      );
      for (const { animation } of motion.current.animations.values()) animation.cancel();
      motion.current.animations.clear();
    }
    onChange(next);
  };

  if (items.length <= 1) return null;
  const tabCountStyle =
    isTrack || isSegmented ? ({ '--review-tab-count': items.length } as CSSProperties) : undefined;
  return (
    <div
      className={
        isSegmented
          ? 'mb-2 min-w-0 max-w-full shrink-0'
          : `mb-2 min-w-0 max-w-full shrink-0 overflow-x-clip
        border-b border-[var(--sniptale-color-border-soft)] pb-2`
      }
      data-ui={dataUi}
      data-variant={resolvedVariant}
    >
      <div
        ref={navigation}
        role="tablist"
        aria-label={label}
        className="review-inspector-tabs"
        style={tabCountStyle}
        data-variant={resolvedVariant}
        data-track-layout={isTrack ? trackLayout : undefined}
        data-expanded-labels={isDefault && expandedLabels ? 'true' : undefined}
        data-multirow={isDefault && items.length > 8 ? 'true' : undefined}
        onKeyDown={(event) => {
          if (disabled || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          const index = items.findIndex((item) => item.id === value);
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? items.length - 1
                : (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
          const target = items[next]!.id;
          const button =
            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next];
          if (target === value && button === button?.ownerDocument.activeElement) return;
          pendingFocus.current = target;
          setFocusRevision((revision) => revision + 1);
          choose(target);
        }}
      >
        {items.map(({ id: sectionId, label, icon: Glyph }, index) => {
          const labelHidden =
            (isTrack && trackLayout === 'icons') ||
            (isDefault && !expandedLabels && value !== sectionId);
          const labelClipped = isTrack && Boolean(trackClipped[index]);
          return (
            <span
              key={sectionId}
              role="presentation"
              className="review-inspector-tab-motion"
              data-active={value === sectionId ? 'true' : undefined}
              data-inspector-tab-motion={sectionId}
            >
              <Button
                id={`${id}-${sectionId}-tab`}
                role="tab"
                disabled={disabled}
                aria-selected={value === sectionId}
                aria-controls={`${id}-${sectionId}`}
                tabIndex={value === sectionId ? 0 : -1}
                label={label}
                title={labelHidden || labelClipped ? label : undefined}
                onClick={() => choose(sectionId)}
                className="review-inspector-tab"
              >
                <Glyph
                  size={isDefault || (isTrack && trackLayout === 'icons') ? 15 : 14}
                  aria-hidden="true"
                />
                <span aria-hidden="true" className="review-inspector-tab-label">
                  {label}
                </span>
              </Button>
            </span>
          );
        })}
      </div>
    </div>
  );
}
