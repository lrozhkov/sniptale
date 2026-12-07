export const TOP_CHROME_EDGE_MARGIN_PX = 12;
export const TOP_CHROME_BAR_GAP_PX = 8;
const TOP_CHROME_HISTORY_GAP_PX = 12;
const TOP_CHROME_MIN_READABLE_TITLE_PX = 72;
const TOP_CHROME_MIN_SINGLE_ROW_TITLE_PX = 28;
const TOP_CHROME_HYSTERESIS_PX = 16;

interface EditorTopChromeLayoutPrevious {
  compactDocActions: boolean;
  compactViewControls: boolean;
  toolRailSecondRow: boolean;
  historyDockedBottom?: boolean | undefined;
}

interface EditorTopChromeLayoutInput {
  viewportWidth: number;
  edgeInsetRight: number;
  standalone: boolean;
  docExpandedFixedWidth: number;
  docCompactFixedWidth: number;
  toolRailWidth: number;
  historyTopWidth: number;
  topRowHeight: number;
  viewExpandedWidth: number;
  viewCompactWidth: number;
  previous?: EditorTopChromeLayoutPrevious | undefined;
}

export interface EditorTopChromeLayoutResult {
  compactDocActions: boolean;
  compactViewControls: boolean;
  historyPlacement: 'top' | 'bottom-left';
  toolRailPlacement: 'centered' | 'shifted' | 'second-row';
  toolRailLeftPx: number | null;
  toolRailTopPx: number | null;
  toolRailScrollX: boolean;
  titleAvailablePx: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Resolves non-overlapping top floating chrome geometry from measured intrinsic bar widths.
 * Uses hysteresis on expansion transitions so compacting never oscillates.
 */
export function resolveEditorTopChromeLayout(
  input: EditorTopChromeLayoutInput
): EditorTopChromeLayoutResult {
  const viewportWidth = Math.max(0, input.viewportWidth);
  const leftEdge = TOP_CHROME_EDGE_MARGIN_PX;
  const rightEdge = Math.max(
    leftEdge,
    viewportWidth - TOP_CHROME_EDGE_MARGIN_PX - Math.max(0, input.edgeInsetRight)
  );
  const innerWidth = Math.max(0, rightEdge - leftEdge);
  const toolRailWidth = Math.max(0, input.toolRailWidth);
  const historyTopWidth = Math.max(0, input.historyTopWidth);
  const docExpandedFixed = Math.max(0, input.docExpandedFixedWidth);
  const docCompactFixed = Math.max(0, input.docCompactFixedWidth);
  const viewExpanded = Math.max(0, input.viewExpandedWidth);
  const viewCompact = Math.max(0, input.viewCompactWidth);
  const prev = input.previous;

  const centerX = viewportWidth / 2;
  const idealToolsLeft = centerX - toolRailWidth / 2;
  const idealToolsRight = centerX + toolRailWidth / 2;
  const idealCenterRight =
    historyTopWidth > 0
      ? idealToolsRight + TOP_CHROME_HISTORY_GAP_PX + historyTopWidth
      : idealToolsRight;

  const docExpandedMin = input.standalone
    ? docExpandedFixed + TOP_CHROME_MIN_READABLE_TITLE_PX
    : docExpandedFixed;
  const docExpandMargin =
    prev?.compactDocActions || prev?.toolRailSecondRow ? TOP_CHROME_HYSTERESIS_PX : 0;
  const viewExpandMargin =
    prev?.compactViewControls || prev?.toolRailSecondRow ? TOP_CHROME_HYSTERESIS_PX : 0;
  const historyExpandMargin = prev?.historyDockedBottom ? TOP_CHROME_HYSTERESIS_PX : 0;
  const singleRowExpandMargin = prev?.toolRailSecondRow ? TOP_CHROME_HYSTERESIS_PX : 0;

  // 1. Desktop centered layout: all bars expanded, tool rail strictly centered, history on top when it fits.
  const leftFreeCentered = idealToolsLeft - leftEdge - TOP_CHROME_BAR_GAP_PX;
  const rightFreeCentered = rightEdge - idealCenterRight - TOP_CHROME_BAR_GAP_PX;
  if (
    leftFreeCentered >= docExpandedMin + docExpandMargin &&
    rightFreeCentered >= viewExpanded + Math.max(viewExpandMargin, historyExpandMargin)
  ) {
    return {
      compactDocActions: false,
      compactViewControls: false,
      historyPlacement: historyTopWidth > 0 ? 'top' : 'bottom-left',
      toolRailPlacement: 'centered',
      toolRailLeftPx: null,
      toolRailTopPx: null,
      toolRailScrollX: false,
      titleAvailablePx: Math.max(0, Math.floor(leftFreeCentered - docExpandedFixed)),
    };
  }

  // 2. Single row: expand bars, dock history bottom-left and shift the rail if needed.
  const expandedRequired =
    docExpandedMin +
    TOP_CHROME_BAR_GAP_PX +
    toolRailWidth +
    TOP_CHROME_BAR_GAP_PX +
    viewExpanded +
    Math.max(docExpandMargin, viewExpandMargin);
  if (expandedRequired <= innerWidth) {
    const minLeft = leftEdge + docExpandedMin + TOP_CHROME_BAR_GAP_PX;
    const maxLeft = rightEdge - viewExpanded - TOP_CHROME_BAR_GAP_PX - toolRailWidth;
    const clampedLeft = Math.round(clamp(idealToolsLeft, minLeft, maxLeft));
    const centered = Math.abs(clampedLeft - idealToolsLeft) <= 1;
    const activeToolsLeft = centered ? idealToolsLeft : clampedLeft;
    return {
      compactDocActions: false,
      compactViewControls: false,
      historyPlacement: 'bottom-left',
      toolRailPlacement: centered ? 'centered' : 'shifted',
      toolRailLeftPx: centered ? null : clampedLeft,
      toolRailTopPx: null,
      toolRailScrollX: false,
      titleAvailablePx: Math.max(
        0,
        Math.floor(activeToolsLeft - leftEdge - TOP_CHROME_BAR_GAP_PX - docExpandedFixed)
      ),
    };
  }

  // 3. Single row: compact document bar (save actions in menu), view controls still expanded.
  if (input.standalone) {
    const docCompactReadableMin = docCompactFixed + TOP_CHROME_MIN_READABLE_TITLE_PX;
    const compactDocRequired =
      docCompactReadableMin +
      TOP_CHROME_BAR_GAP_PX +
      toolRailWidth +
      TOP_CHROME_BAR_GAP_PX +
      viewExpanded +
      viewExpandMargin;
    if (compactDocRequired <= innerWidth) {
      const minLeft = leftEdge + docCompactReadableMin + TOP_CHROME_BAR_GAP_PX;
      const maxLeft = rightEdge - viewExpanded - TOP_CHROME_BAR_GAP_PX - toolRailWidth;
      const clampedLeft = Math.round(clamp(idealToolsLeft, minLeft, maxLeft));
      const centered = Math.abs(clampedLeft - idealToolsLeft) <= 1;
      const activeToolsLeft = centered ? idealToolsLeft : clampedLeft;
      return {
        compactDocActions: true,
        compactViewControls: false,
        historyPlacement: 'bottom-left',
        toolRailPlacement: centered ? 'centered' : 'shifted',
        toolRailLeftPx: centered ? null : clampedLeft,
        toolRailTopPx: null,
        toolRailScrollX: false,
        titleAvailablePx: Math.max(
          0,
          Math.floor(activeToolsLeft - leftEdge - TOP_CHROME_BAR_GAP_PX - docCompactFixed)
        ),
      };
    }
  }

  // 4. Single row: both document bar and view controls compact, tool rail shifted into free region (e.g. 1024px).
  const activeDocFixed = input.standalone ? docCompactFixed : docExpandedFixed;
  const docCompactSingleRowMin = input.standalone
    ? docCompactFixed + TOP_CHROME_MIN_SINGLE_ROW_TITLE_PX
    : docExpandedFixed;
  const bothCompactRequired =
    docCompactSingleRowMin +
    TOP_CHROME_BAR_GAP_PX +
    toolRailWidth +
    TOP_CHROME_BAR_GAP_PX +
    viewCompact +
    singleRowExpandMargin;
  if (bothCompactRequired <= innerWidth) {
    const minLeft = leftEdge + docCompactSingleRowMin + TOP_CHROME_BAR_GAP_PX;
    const maxLeft = rightEdge - viewCompact - TOP_CHROME_BAR_GAP_PX - toolRailWidth;
    const clampedLeft = Math.round(clamp(idealToolsLeft, minLeft, maxLeft));
    const centered = Math.abs(clampedLeft - idealToolsLeft) <= 1;
    const activeToolsLeft = centered ? idealToolsLeft : clampedLeft;
    return {
      compactDocActions: input.standalone,
      compactViewControls: true,
      historyPlacement: 'bottom-left',
      toolRailPlacement: centered ? 'centered' : 'shifted',
      toolRailLeftPx: centered ? null : clampedLeft,
      toolRailTopPx: null,
      toolRailScrollX: false,
      titleAvailablePx: Math.max(
        0,
        Math.floor(activeToolsLeft - leftEdge - TOP_CHROME_BAR_GAP_PX - activeDocFixed)
      ),
    };
  }

  // 5. Second top row fallback when total width genuinely cannot fit on one row.
  const row1Height = Math.max(44, Math.ceil(input.topRowHeight));
  const row1TitleAvailable = Math.max(
    0,
    Math.floor(rightEdge - viewCompact - TOP_CHROME_BAR_GAP_PX - leftEdge - activeDocFixed)
  );
  return {
    compactDocActions: input.standalone,
    compactViewControls: true,
    historyPlacement: 'bottom-left',
    toolRailPlacement: 'second-row',
    toolRailLeftPx: null,
    toolRailTopPx: TOP_CHROME_EDGE_MARGIN_PX + row1Height + TOP_CHROME_BAR_GAP_PX,
    toolRailScrollX: toolRailWidth > innerWidth,
    titleAvailablePx: row1TitleAvailable,
  };
}
