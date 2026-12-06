import { describe, expect, it } from 'vitest';
import {
  resolveEditorTopChromeLayout,
  TOP_CHROME_BAR_GAP_PX,
  TOP_CHROME_EDGE_MARGIN_PX,
} from './top-chrome-geometry';

const TYPICAL_BARS = {
  edgeInsetRight: 0,
  standalone: true,
  docExpandedFixedWidth: 190,
  docCompactFixedWidth: 60,
  toolRailWidth: 620,
  historyTopWidth: 0,
  topRowHeight: 46,
  viewExpandedWidth: 315,
  viewCompactWidth: 231,
} as const;

describe('resolveEditorTopChromeLayout', () => {
  it('preserves centered expanded desktop layout at 1904px and 1440px', () => {
    const wide = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 1904,
      historyTopWidth: 180,
    });
    expect(wide.compactDocActions).toBe(false);
    expect(wide.compactViewControls).toBe(false);
    expect(wide.historyPlacement).toBe('top');
    expect(wide.toolRailPlacement).toBe('centered');
    expect(wide.toolRailLeftPx).toBeNull();
    expect(wide.toolRailTopPx).toBeNull();

    const mid = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 1440,
    });
    expect(mid.compactDocActions).toBe(false);
    expect(mid.compactViewControls).toBe(false);
    expect(mid.historyPlacement).toBe('bottom-left');
    expect(mid.toolRailPlacement).toBe('centered');
  });

  it('docks history to bottom-left at 1640px and 1680px without forcing second-row overlap', () => {
    for (const viewportWidth of [1640, 1680]) {
      const result = resolveEditorTopChromeLayout({
        ...TYPICAL_BARS,
        viewportWidth,
        // Actual editor viewport reserves a 10px right inset for the canvas scrollbar.
        edgeInsetRight: 10,
        historyTopWidth: 180,
      });
      expect(result.compactDocActions).toBe(false);
      expect(result.compactViewControls).toBe(false);
      expect(result.historyPlacement).toBe('bottom-left');
      expect(result.toolRailPlacement).toBe('centered');
      expect(result.toolRailTopPx).toBeNull();

      const stabilized = resolveEditorTopChromeLayout({
        ...TYPICAL_BARS,
        viewportWidth,
        // Actual editor viewport reserves a 10px right inset for the canvas scrollbar.
        edgeInsetRight: 10,
        historyTopWidth: 180,
        previous: {
          compactDocActions: result.compactDocActions,
          compactViewControls: result.compactViewControls,
          toolRailSecondRow: result.toolRailPlacement === 'second-row',
          historyDockedBottom: result.historyPlacement === 'bottom-left',
        },
      });
      expect(stabilized).toEqual(result);
    }
  });

  it('keeps history on top when the same 1680px viewport has enough right space', () => {
    const result = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 1680,
      historyTopWidth: 180,
    });
    expect(result.historyPlacement).toBe('top');
    expect(result.toolRailPlacement).toBe('centered');
    expect(result.compactViewControls).toBe(false);
  });

  it('keeps narrow second-row tool rail horizontally scrollable without oscillation', () => {
    const narrow = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 560,
      historyTopWidth: 180,
    });
    expect(narrow.toolRailPlacement).toBe('second-row');
    expect(narrow.toolRailScrollX).toBe(true);
    expect(narrow.historyPlacement).toBe('bottom-left');

    const stabilized = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 560,
      historyTopWidth: 180,
      previous: {
        compactDocActions: narrow.compactDocActions,
        compactViewControls: narrow.compactViewControls,
        toolRailSecondRow: true,
        historyDockedBottom: true,
      },
    });
    expect(stabilized).toEqual(narrow);
  });

  it('preserves expanded desktop controls at 1280px without overlapping right controls', () => {
    const result = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 1280,
    });
    expect(result.compactDocActions).toBe(false);
    expect(result.compactViewControls).toBe(false);
    expect(result.toolRailPlacement).not.toBe('second-row');
    const toolsLeft = result.toolRailLeftPx ?? (1280 - TYPICAL_BARS.toolRailWidth) / 2;
    const toolsRight = toolsLeft + TYPICAL_BARS.toolRailWidth;
    const viewLeft = 1280 - TOP_CHROME_EDGE_MARGIN_PX - TYPICAL_BARS.viewExpandedWidth;
    expect(toolsRight + TOP_CHROME_BAR_GAP_PX).toBeLessThanOrEqual(viewLeft + 1);
    expect(
      TOP_CHROME_EDGE_MARGIN_PX +
        TYPICAL_BARS.docExpandedFixedWidth +
        result.titleAvailablePx +
        TOP_CHROME_BAR_GAP_PX
    ).toBeLessThanOrEqual(toolsLeft + 1);
  });

  it('shifts center rail into the free region at 1024px with zero overlap and no clipping', () => {
    const result = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 1024,
    });
    expect(result.compactDocActions).toBe(true);
    expect(result.compactViewControls).toBe(true);
    expect(result.toolRailPlacement).toBe('shifted');
    expect(result.toolRailLeftPx).not.toBeNull();
    expect(result.toolRailTopPx).toBeNull();

    const toolsLeft = result.toolRailLeftPx!;
    const toolsRight = toolsLeft + TYPICAL_BARS.toolRailWidth;
    const viewLeft = 1024 - TOP_CHROME_EDGE_MARGIN_PX - TYPICAL_BARS.viewCompactWidth;
    const docRight =
      TOP_CHROME_EDGE_MARGIN_PX + TYPICAL_BARS.docCompactFixedWidth + result.titleAvailablePx;

    expect(docRight).toBeLessThanOrEqual(toolsLeft - TOP_CHROME_BAR_GAP_PX + 1);
    expect(toolsRight).toBeLessThanOrEqual(viewLeft - TOP_CHROME_BAR_GAP_PX + 1);
    expect(result.titleAvailablePx).toBeGreaterThanOrEqual(72);

    // Re-running with previous compact state does not oscillate.
    const stabilized = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 1024,
      previous: {
        compactDocActions: result.compactDocActions,
        compactViewControls: result.compactViewControls,
        toolRailSecondRow: false,
      },
    });
    expect(stabilized).toEqual(result);
  });

  it('also fits 1024px without overlap when promote button widens compact document bar', () => {
    const result = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      docCompactFixedWidth: 98,
      viewportWidth: 1024,
    });
    expect(result.compactDocActions).toBe(true);
    expect(result.compactViewControls).toBe(true);
    expect(result.toolRailPlacement).toBe('shifted');
    const toolsLeft = result.toolRailLeftPx!;
    const toolsRight = toolsLeft + TYPICAL_BARS.toolRailWidth;
    const viewLeft = 1024 - TOP_CHROME_EDGE_MARGIN_PX - TYPICAL_BARS.viewCompactWidth;
    const docRight = TOP_CHROME_EDGE_MARGIN_PX + 98 + result.titleAvailablePx;
    expect(docRight).toBeLessThanOrEqual(toolsLeft - TOP_CHROME_BAR_GAP_PX + 1);
    expect(toolsRight).toBeLessThanOrEqual(viewLeft - TOP_CHROME_BAR_GAP_PX + 1);
  });

  it('moves tool rail to a second top row when total width cannot fit on one row', () => {
    const result = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 880,
    });
    expect(result.compactDocActions).toBe(true);
    expect(result.compactViewControls).toBe(true);
    expect(result.toolRailPlacement).toBe('second-row');
    expect(result.toolRailTopPx).toBe(
      TOP_CHROME_EDGE_MARGIN_PX + TYPICAL_BARS.topRowHeight + TOP_CHROME_BAR_GAP_PX
    );
    expect(result.toolRailScrollX).toBe(false);
    expect(result.titleAvailablePx).toBeGreaterThan(200);
  });

  it('does not oscillate around the expansion boundary thanks to hysteresis', () => {
    const compacted = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 1024,
    });
    expect(compacted.compactViewControls).toBe(true);

    // Slightly above single-row expanded-view threshold but within hysteresis stays compact.
    const barelyWider = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 1110,
      previous: {
        compactDocActions: compacted.compactDocActions,
        compactViewControls: compacted.compactViewControls,
        toolRailSecondRow: false,
      },
    });
    expect(barelyWider.compactViewControls).toBe(true);

    // Clearly wider viewport cleanly expands back.
    const desktop = resolveEditorTopChromeLayout({
      ...TYPICAL_BARS,
      viewportWidth: 1280,
      previous: {
        compactDocActions: compacted.compactDocActions,
        compactViewControls: compacted.compactViewControls,
        toolRailSecondRow: false,
      },
    });
    expect(desktop.compactDocActions).toBe(false);
    expect(desktop.compactViewControls).toBe(false);
  });
});
