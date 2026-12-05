import React from 'react';
import { bindFloatingInteractionPositionListeners } from '@sniptale/ui/floating-interactions/placement';
import { readContentUiScaleCompensation } from '@sniptale/ui/floating-interactions/scale';
import { resolveSafeVerticalBand } from './height-policy';
import { SETTINGS_POPOVER_MIN_MAX_HEIGHT } from './surface';

const MARGIN = 8;
const GAP = 10;
const INTERACTIVE_POPOVER_Z_INDEX = 2147483647;
const measuredPopoverHeights = new WeakMap<HTMLElement, number>();

export const FrameAnnotationPopoverMeasurementContext = React.createContext<(() => void) | null>(
  null
);

export type FrameAnnotationMenuDirection = 'up' | 'down' | 'left' | 'right';

/** Resolve the physical side of an anchored popover from its placed rectangle. */
export function resolveFrameAnnotationPopoverDirection(
  anchor: DOMRect,
  popover: { left: number; top: number; width: number }
): FrameAnnotationMenuDirection {
  if (popover.left >= anchor.right) return 'right';
  if (popover.left + popover.width <= anchor.left) return 'left';
  return popover.top >= anchor.bottom ? 'down' : 'up';
}

const interactiveSurfaceStyle = {
  pointerEvents: 'auto',
  zIndex: INTERACTIVE_POPOVER_Z_INDEX,
} as const;

function readDeclaredPopoverHeightCssPx(popover: HTMLElement | null): number | undefined {
  if (!popover) return undefined;
  const raw = popover.style.getPropertyValue('--sniptale-annotation-popover-height');
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function useFrameAnnotationSettingsPopoverPosition(args: {
  anchorEl: HTMLElement | null;
  height: number;
  isOpen: boolean;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  width: number;
}): React.CSSProperties {
  const onMeasured = React.useContext(FrameAnnotationPopoverMeasurementContext);
  const [, refresh] = React.useReducer((value) => value + 1, 0);
  React.useLayoutEffect(() => {
    const measuredHeight = args.popoverRef.current?.offsetHeight;
    if (!onMeasured || !args.isOpen || !args.anchorEl || !measuredHeight) return;
    if (measuredPopoverHeights.get(args.anchorEl) === measuredHeight) return;
    measuredPopoverHeights.set(args.anchorEl, measuredHeight);
    onMeasured?.();
  });
  React.useLayoutEffect(() => {
    if (!args.isOpen) return;
    const update = () => refresh();
    const cleanup = bindFloatingInteractionPositionListeners(args.anchorEl, update);
    const popoverEl = args.popoverRef.current;
    const resizeObserver =
      typeof ResizeObserver === 'undefined' || !popoverEl ? null : new ResizeObserver(update);
    if (resizeObserver && popoverEl) resizeObserver.observe(popoverEl);
    let lastDeclaredHeight = readDeclaredPopoverHeightCssPx(popoverEl);
    let lastHeightMode = popoverEl?.dataset['popoverHeightMode'];
    const mutationObserver =
      typeof MutationObserver === 'undefined' || !popoverEl
        ? null
        : new MutationObserver(() => {
            const nextDeclaredHeight = readDeclaredPopoverHeightCssPx(popoverEl);
            const nextHeightMode = popoverEl.dataset['popoverHeightMode'];
            if (nextDeclaredHeight !== lastDeclaredHeight || nextHeightMode !== lastHeightMode) {
              lastDeclaredHeight = nextDeclaredHeight;
              lastHeightMode = nextHeightMode;
              update();
            }
          });
    if (mutationObserver && popoverEl) {
      mutationObserver.observe(popoverEl, {
        attributeFilter: ['style', 'data-popover-height-mode'],
        attributes: true,
      });
    }
    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      cleanup?.();
    };
  }, [args.anchorEl, args.isOpen, args.popoverRef]);
  if (!args.isOpen) {
    return { position: 'fixed', left: 0, top: 0, visibility: 'hidden', pointerEvents: 'none' };
  }
  return resolveFrameAnnotationSettingsPopoverPosition({
    anchorEl: args.anchorEl,
    declaredHeight: readDeclaredPopoverHeightCssPx(args.popoverRef.current),
    height: args.height,
    width: args.width,
    measuredHeight: args.popoverRef.current?.offsetHeight,
  });
}

/** Resolve current toolbar placement with the last measured height when the popover is closed. */
function resolveFrameAnnotationSettingsPopoverPosition(args: {
  anchorEl: HTMLElement | null;
  declaredHeight?: number | undefined;
  height: number;
  measuredHeight?: number | undefined;
  width: number;
}): React.CSSProperties {
  if (!args.anchorEl) {
    return { position: 'fixed', left: 0, top: 0, visibility: 'hidden', pointerEvents: 'none' };
  }
  const anchor = args.anchorEl.getBoundingClientRect();
  const uiScale = readContentUiScaleCompensation(args.anchorEl);
  const margin = MARGIN * uiScale;
  // A runtime may align settings to its full toolbar edge without changing content defaults.
  const configuredGap = Number.parseFloat(
    getComputedStyle(args.anchorEl).getPropertyValue('--sniptale-settings-popover-gap')
  );
  const hasToolbarGap = Number.isFinite(configuredGap) && configuredGap >= 0;
  const gap = (hasToolbarGap ? configuredGap : GAP) * uiScale;
  const viewportWidth = window.innerWidth;
  const viewportHeight = Math.min(
    window.innerHeight,
    window.visualViewport?.height ?? window.innerHeight
  );
  const width = Math.min(args.width * uiScale, viewportWidth - margin * 2);
  const measuredHeight = args.measuredHeight || measuredPopoverHeights.get(args.anchorEl);
  const declaredHeight =
    args.declaredHeight && args.declaredHeight > 0 ? args.declaredHeight : undefined;
  const resolvedCssHeight =
    declaredHeight ?? (measuredHeight && measuredHeight > 0 ? measuredHeight : args.height);
  const height = resolvedCssHeight * uiScale;
  const mainToolbar = args.anchorEl.closest<HTMLElement>(
    hasToolbarGap
      ? '.sniptale-toolbar, .sniptale-glass-toolbar, .sniptale-toolbar-root'
      : '.sniptale-toolbar, .sniptale-glass-toolbar'
  );
  const horizontalLeft = clamp(anchor.left, margin, viewportWidth - width - margin);
  const rootNode = args.anchorEl.getRootNode();
  const safeBand = resolveSafeVerticalBand({
    anchorEl: args.anchorEl,
    marginPx: MARGIN,
    ownerDocument: args.anchorEl.ownerDocument,
    popoverHorizontalSpan: { left: horizontalLeft, right: horizontalLeft + width },
    queryRoot: rootNode instanceof ShadowRoot || rootNode instanceof Document ? rootNode : null,
    uiScale,
    viewportHeight,
  });
  if (mainToolbar) {
    const displayMode =
      mainToolbar.dataset['displayMode'] === 'vertical' ? 'vertical' : 'horizontal';
    const preferVertical =
      displayMode === 'horizontal' &&
      !mainToolbar.matches('.sniptale-toolbar, .sniptale-glass-toolbar');
    return resolveMainToolbarPosition({
      anchor,
      displayMode,
      height,
      gap,
      preferVertical,
      safeBottom: safeBand.bottomBoundPx,
      safeTop: safeBand.topBoundPx,
      toolbarGap: hasToolbarGap ? gap : 0,
      margin,
      toolbar: mainToolbar.getBoundingClientRect(),
      uiScale,
      viewportWidth,
      width,
    });
  }
  const left = horizontalLeft;
  const safeBandHeight = Math.max(0, safeBand.bottomBoundPx - safeBand.topBoundPx);
  const clampedBelow = Math.max(safeBand.topBoundPx, anchor.bottom + gap);
  const above = anchor.top - gap - height;
  const fitsBelow = clampedBelow + height <= safeBand.bottomBoundPx;
  const fitsAbove = above >= safeBand.topBoundPx;
  const maxTop = Math.max(safeBand.topBoundPx, safeBand.bottomBoundPx - height);
  const top = fitsBelow
    ? clampedBelow
    : fitsAbove
      ? Math.min(above, maxTop)
      : clamp(clampedBelow, safeBand.topBoundPx, maxTop);
  const maxHeight = resolvePopoverMaxHeight(safeBandHeight, uiScale);
  return {
    position: 'fixed',
    left,
    top,
    width,
    '--sniptale-main-toolbar-popover-max-height': `${maxHeight}px`,
    ...interactiveSurfaceStyle,
  } as React.CSSProperties;
}

function resolveMainToolbarPosition(input: {
  anchor: DOMRect;
  displayMode: 'horizontal' | 'vertical';
  height: number;
  gap: number;
  preferVertical: boolean;
  safeBottom: number;
  safeTop: number;
  toolbarGap: number;
  margin: number;
  toolbar: DOMRect;
  uiScale: number;
  viewportWidth: number;
  width: number;
}): React.CSSProperties {
  const horizontalLeft = clamp(
    input.anchor.left,
    input.margin,
    input.viewportWidth - input.width - input.margin
  );
  const verticalTop = clamp(
    input.anchor.top,
    input.safeTop,
    Math.max(input.safeTop, input.safeBottom - input.height)
  );
  const downTop = Math.max(
    input.safeTop,
    input.toolbar.bottom + input.toolbarGap,
    input.anchor.bottom + input.gap
  );
  const upBottomEdge = Math.min(
    input.safeBottom,
    input.toolbar.top - input.toolbarGap,
    input.anchor.top - input.gap
  );
  const candidates = {
    down: {
      kind: 'down' as const,
      left: horizontalLeft,
      top: downTop,
      availableHeight: Math.max(0, input.safeBottom - downTop),
    },
    up: {
      kind: 'up' as const,
      left: horizontalLeft,
      top: upBottomEdge - input.height,
      availableHeight: Math.max(0, upBottomEdge - input.safeTop),
    },
    right: {
      kind: 'right' as const,
      left: Math.max(input.toolbar.right + input.toolbarGap, input.anchor.right + input.gap),
      top: verticalTop,
      availableHeight: Math.max(0, input.safeBottom - input.safeTop),
    },
    left: {
      kind: 'left' as const,
      left:
        Math.min(input.toolbar.left - input.toolbarGap, input.anchor.left - input.gap) -
        input.width,
      top: verticalTop,
      availableHeight: Math.max(0, input.safeBottom - input.safeTop),
    },
  };
  const ordered =
    input.displayMode === 'vertical'
      ? [candidates.right, candidates.left, candidates.down, candidates.up]
      : input.preferVertical
        ? [candidates.down, candidates.up]
        : [candidates.down, candidates.up, candidates.right, candidates.left];
  const exactFit = ordered.find(
    (candidate) =>
      candidate.left >= input.margin &&
      candidate.top >= input.safeTop &&
      candidate.left + input.width <= input.viewportWidth - input.margin &&
      candidate.top + input.height <= input.safeBottom
  );
  const position =
    exactFit ??
    resolveClampedFallbackCandidate({
      height: input.height,
      margin: input.margin,
      ordered,
      safeBottom: input.safeBottom,
      safeTop: input.safeTop,
      upBottomEdge,
      viewportWidth: input.viewportWidth,
      width: input.width,
    });
  const maxHeight = resolvePopoverMaxHeight(position.availableHeight, input.uiScale);
  return {
    position: 'fixed',
    left: position.left,
    top: position.top,
    width: input.width,
    '--sniptale-main-toolbar-popover-max-height': `${maxHeight}px`,
    ...interactiveSurfaceStyle,
  } as React.CSSProperties;
}

function resolveClampedFallbackCandidate(input: {
  height: number;
  margin: number;
  ordered: ReadonlyArray<{
    availableHeight: number;
    kind: 'down' | 'up' | 'left' | 'right';
    left: number;
    top: number;
  }>;
  safeBottom: number;
  safeTop: number;
  upBottomEdge: number;
  viewportWidth: number;
  width: number;
}): { availableHeight: number; left: number; top: number } {
  const horizontalFits = input.ordered.filter(
    (candidate) =>
      candidate.left >= input.margin &&
      candidate.left + input.width <= input.viewportWidth - input.margin
  );
  const pool = horizontalFits.length > 0 ? horizontalFits : input.ordered;
  let best = pool[0]!;
  for (const candidate of pool) {
    if (candidate.availableHeight > best.availableHeight) {
      best = candidate;
    }
  }
  const left = clamp(
    best.left,
    input.margin,
    Math.max(input.margin, input.viewportWidth - input.width - input.margin)
  );
  const clampedHeight = Math.min(input.height, Math.max(0, best.availableHeight));
  if (best.kind === 'up') {
    const top = Math.max(input.safeTop, input.upBottomEdge - clampedHeight);
    return {
      availableHeight: Math.max(0, input.upBottomEdge - top),
      left,
      top,
    };
  }
  if (best.kind === 'down') {
    const top = clamp(best.top, input.safeTop, Math.max(input.safeTop, input.safeBottom));
    return {
      availableHeight: Math.max(0, input.safeBottom - top),
      left,
      top,
    };
  }
  const top = clamp(
    best.top,
    input.safeTop,
    Math.max(input.safeTop, input.safeBottom - clampedHeight)
  );
  return {
    availableHeight: Math.max(0, input.safeBottom - input.safeTop),
    left,
    top,
  };
}

function resolvePopoverMaxHeight(availableHeight: number, uiScale: number): number {
  const scale = uiScale > 0 ? uiScale : 1;
  return Math.max(SETTINGS_POPOVER_MIN_MAX_HEIGHT, Math.floor(availableHeight / scale));
}

/** Predict a visible settings-popover side with the owner's current placement and measured size. */
export function resolveFrameAnnotationSettingsPopoverDirection(args: {
  anchorEl: HTMLElement | null;
  height: number;
  width: number;
}) {
  if (!args.anchorEl) return undefined;
  const style = resolveFrameAnnotationSettingsPopoverPosition(args);
  const height =
    (measuredPopoverHeights.get(args.anchorEl) ?? args.height) *
    readContentUiScaleCompensation(args.anchorEl);
  if (
    typeof style.left !== 'number' ||
    typeof style.top !== 'number' ||
    typeof style.width !== 'number' ||
    style.left < 0 ||
    style.top < 0 ||
    style.left + style.width > window.innerWidth ||
    style.top + height > window.innerHeight
  )
    return undefined;
  return resolveFrameAnnotationPopoverDirection(args.anchorEl.getBoundingClientRect(), {
    left: style.left,
    top: style.top,
    width: style.width,
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}
