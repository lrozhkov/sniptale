import {
  POPOVER_MAX_STRETCH_HEIGHT,
  POPOVER_MIN_HEIGHT,
  POPOVER_MIN_STRETCH_GAIN,
} from './surface';

export type AnnotationToolId = 'frame' | 'callout' | 'step-badge';
export type AnnotationPopoverViewMode = 'picker' | 'manual' | 'save' | 'guard';
export type AnnotationPopoverHeightMode = 'default' | 'stretched';

export const TOOL_DEFAULT_POPOVER_HEIGHT: Record<AnnotationToolId, number> = {
  frame: 340,
  callout: 400,
  'step-badge': 360,
};

const DEFAULT_MARGIN_PX = 8;
const DEFAULT_DOCK_GAP_PX = 8;

interface SafeVerticalBand {
  topBoundPx: number;
  bottomBoundPx: number;
  availableHeightCssPx: number;
}

interface SafeHorizontalBounds {
  minLeftPx: number;
  maxRightPx: number;
}

interface HorizontalSpan {
  left: number;
  right: number;
}

export interface ResolvedPopoverHeightState {
  /** Applied CSS height in unscaled px (null for compact picker/guard views). */
  heightCssPx: number | null;
  /** Applied CSS max-height in unscaled px. */
  maxHeightCssPx: number;
  /** Default height clamped to the current safe vertical band. */
  defaultHeightCssPx: number;
  /** True when stretching yields >= POPOVER_MIN_STRETCH_GAIN above default. */
  canStretch: boolean;
  /** Effective stretched state (false if viewport shrunk to <= default + min gain). */
  isStretched: boolean;
  /** Unscaled target height when stretched. */
  stretchedHeightCssPx: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, Math.max(min, max)));
}

function horizontallyOverlaps(a: HorizontalSpan, b: HorizontalSpan): boolean {
  return a.left < b.right && a.right > b.left;
}

function isVisibleRect(rect: DOMRect): boolean {
  return rect.width > 0 && rect.height > 0;
}

function readDockRect(
  roots: ReadonlyArray<ParentNode | null | undefined>,
  selector: string
): DOMRect | null {
  for (const root of roots) {
    if (!root) continue;
    const el = root.querySelector<HTMLElement>(selector);
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (isVisibleRect(rect)) return rect;
  }
  return null;
}

function collectHorizontalToolbars(
  roots: ReadonlyArray<ParentNode | null | undefined>,
  excluded: ReadonlySet<HTMLElement | null>
): HTMLElement[] {
  const seen = new Set<HTMLElement>();
  const result: HTMLElement[] = [];
  const selector = '.sniptale-toolbar, .sniptale-glass-toolbar, .sniptale-toolbar-root';
  for (const root of roots) {
    if (!root) continue;
    for (const el of root.querySelectorAll<HTMLElement>(selector)) {
      if (seen.has(el) || excluded.has(el)) continue;
      seen.add(el);
      result.push(el);
    }
  }
  return result;
}

/**
 * Resolves the safe vertical viewport band (in viewport px) and available unscaled CSS px,
 * clearing Content toolbars (including Shadow DOM) and Image Editor floating docks when
 * horizontally overlapping.
 */
export function resolveSafeVerticalBand(input: {
  anchorEl?: HTMLElement | null | undefined;
  direction?: 'up' | 'down' | 'left' | 'right' | undefined;
  dockGapPx?: number | undefined;
  marginPx?: number | undefined;
  ownerDocument?: Document | null | undefined;
  popoverHorizontalSpan: HorizontalSpan;
  popoverTopPx?: number | undefined;
  positionedMaxHeightCssPx?: number | undefined;
  queryRoot?: ParentNode | null | undefined;
  uiScale: number;
  viewportHeight: number;
}): SafeVerticalBand {
  const uiScale = input.uiScale > 0 ? input.uiScale : 1;
  const margin = (input.marginPx ?? DEFAULT_MARGIN_PX) * uiScale;
  const gap = (input.dockGapPx ?? DEFAULT_DOCK_GAP_PX) * uiScale;
  let topBoundPx = margin;
  let bottomBoundPx = Math.max(margin, input.viewportHeight - margin);

  const mainToolbar = input.anchorEl?.closest<HTMLElement>(
    '.sniptale-toolbar, .sniptale-glass-toolbar'
  );
  if (mainToolbar) {
    const toolbarRect = mainToolbar.getBoundingClientRect();
    if (isVisibleRect(toolbarRect)) {
      if (input.direction === 'down') {
        topBoundPx = Math.max(topBoundPx, toolbarRect.bottom + gap);
      } else if (input.direction === 'up') {
        bottomBoundPx = Math.min(bottomBoundPx, toolbarRect.top - gap);
      }
    }
  }

  const doc = input.ownerDocument ?? input.anchorEl?.ownerDocument;
  const roots: Array<ParentNode | null | undefined> =
    input.queryRoot && input.queryRoot !== doc ? [input.queryRoot, doc] : [doc];

  const documentBarRect = readDockRect(roots, '[data-ui="editor.floating.document-bar"]');
  if (documentBarRect && horizontallyOverlaps(documentBarRect, input.popoverHorizontalSpan)) {
    topBoundPx = Math.max(topBoundPx, documentBarRect.bottom + gap);
  }

  const viewControlsRect = readDockRect(roots, '[data-ui="editor.floating.view-controls.stack"]');
  if (viewControlsRect && horizontallyOverlaps(viewControlsRect, input.popoverHorizontalSpan)) {
    const viewControlsMidY = viewControlsRect.top + viewControlsRect.height / 2;
    if (viewControlsMidY <= input.viewportHeight / 2) {
      topBoundPx = Math.max(topBoundPx, viewControlsRect.bottom + gap);
    } else {
      bottomBoundPx = Math.min(bottomBoundPx, viewControlsRect.top - gap);
    }
  }

  const anchorToolbarRoot = input.anchorEl?.closest<HTMLElement>('.sniptale-toolbar-root') ?? null;
  const excludedToolbars = new Set<HTMLElement | null>([mainToolbar ?? null, anchorToolbarRoot]);
  for (const toolbarEl of collectHorizontalToolbars(roots, excludedToolbars)) {
    const toolbarRect = toolbarEl.getBoundingClientRect();
    if (
      !isVisibleRect(toolbarRect) ||
      toolbarRect.width <= toolbarRect.height ||
      !horizontallyOverlaps(toolbarRect, input.popoverHorizontalSpan)
    ) {
      continue;
    }
    const referenceTop = input.popoverTopPx ?? (topBoundPx + bottomBoundPx) / 2;
    const toolbarMidY = toolbarRect.top + toolbarRect.height / 2;
    if (toolbarMidY <= referenceTop) {
      topBoundPx = Math.max(topBoundPx, toolbarRect.bottom + gap);
    } else {
      bottomBoundPx = Math.min(bottomBoundPx, toolbarRect.top - gap);
    }
  }

  if (bottomBoundPx < topBoundPx) {
    bottomBoundPx = topBoundPx;
  }

  const rawAvailableCssPx = Math.floor((bottomBoundPx - topBoundPx) / uiScale);
  const cappedAvailableCssPx =
    input.positionedMaxHeightCssPx !== undefined &&
    Number.isFinite(input.positionedMaxHeightCssPx) &&
    input.positionedMaxHeightCssPx > 0
      ? Math.min(rawAvailableCssPx, Math.floor(input.positionedMaxHeightCssPx))
      : rawAvailableCssPx;
  const availableHeightCssPx = Math.max(POPOVER_MIN_HEIGHT, cappedAvailableCssPx);

  return {
    availableHeightCssPx,
    bottomBoundPx,
    topBoundPx,
  };
}

/**
 * Resolves horizontal viewport bounds clearing Image Editor left/right floating rails
 * so side-anchored secondary sheets never overlap them.
 */
export function resolveSafeHorizontalBounds(input: {
  dockGapPx?: number | undefined;
  marginPx?: number | undefined;
  ownerDocument?: Document | null | undefined;
  queryRoot?: ParentNode | null | undefined;
  uiScale: number;
  viewportWidth: number;
}): SafeHorizontalBounds {
  const uiScale = input.uiScale > 0 ? input.uiScale : 1;
  const margin = (input.marginPx ?? DEFAULT_MARGIN_PX) * uiScale;
  const gap = (input.dockGapPx ?? DEFAULT_DOCK_GAP_PX) * uiScale;
  let minLeftPx = margin;
  let maxRightPx = Math.max(margin, input.viewportWidth - margin);

  const roots: Array<ParentNode | null | undefined> =
    input.queryRoot && input.queryRoot !== input.ownerDocument
      ? [input.queryRoot, input.ownerDocument]
      : [input.ownerDocument];

  const leftRail = readDockRect(roots, '[data-ui="editor.floating.tool-rail"]');
  if (leftRail) {
    minLeftPx = Math.max(minLeftPx, leftRail.right + gap);
  }

  const rightStack = readDockRect(roots, '[data-ui="editor.floating.right-stack"]');
  if (rightStack) {
    maxRightPx = Math.min(maxRightPx, rightStack.left - gap);
  }

  if (maxRightPx < minLeftPx) {
    maxRightPx = minLeftPx;
  }

  return { maxRightPx, minLeftPx };
}

/**
 * Resolves the effective CSS height/max-height and stretch affordance state for an annotation popover.
 */
export function resolveAnnotationPopoverHeight(input: {
  tool: AnnotationToolId;
  viewMode: AnnotationPopoverViewMode;
  mode: AnnotationPopoverHeightMode;
  safeBand: SafeVerticalBand;
}): ResolvedPopoverHeightState {
  const defaultHeight = TOOL_DEFAULT_POPOVER_HEIGHT[input.tool];
  const available = Math.max(POPOVER_MIN_HEIGHT, input.safeBand.availableHeightCssPx);
  const defaultHeightCssPx = clamp(defaultHeight, POPOVER_MIN_HEIGHT, available);
  const stretchedHeightCssPx = clamp(
    Math.min(available, POPOVER_MAX_STRETCH_HEIGHT),
    POPOVER_MIN_HEIGHT,
    available
  );

  const canStretch =
    input.viewMode !== 'guard' &&
    stretchedHeightCssPx - defaultHeightCssPx >= POPOVER_MIN_STRETCH_GAIN;
  const isStretched = canStretch && input.mode === 'stretched';

  if (input.viewMode === 'guard') {
    return {
      canStretch: false,
      defaultHeightCssPx,
      heightCssPx: null,
      isStretched: false,
      maxHeightCssPx: defaultHeightCssPx,
      stretchedHeightCssPx,
    };
  }

  if (input.viewMode === 'picker') {
    return {
      canStretch,
      defaultHeightCssPx,
      heightCssPx: isStretched ? stretchedHeightCssPx : null,
      isStretched,
      maxHeightCssPx: isStretched ? stretchedHeightCssPx : defaultHeightCssPx,
      stretchedHeightCssPx,
    };
  }

  const resolvedHeight = isStretched ? stretchedHeightCssPx : defaultHeightCssPx;
  return {
    canStretch,
    defaultHeightCssPx,
    heightCssPx: resolvedHeight,
    isStretched,
    maxHeightCssPx: resolvedHeight,
    stretchedHeightCssPx,
  };
}
