// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  resolveAnnotationPopoverHeight,
  resolveSafeHorizontalBounds,
  resolveSafeVerticalBand,
  TOOL_DEFAULT_POPOVER_HEIGHT,
} from './height-policy';
import { POPOVER_MAX_STRETCH_HEIGHT, POPOVER_MIN_HEIGHT } from './surface';

function createDockElement(
  doc: Document,
  attrs: { className?: string; dataUi?: string },
  rect: { left: number; top: number; width: number; height: number }
): HTMLElement {
  const el = doc.createElement('div');
  if (attrs.className) el.className = attrs.className;
  if (attrs.dataUi) el.setAttribute('data-ui', attrs.dataUi);
  el.getBoundingClientRect = () =>
    ({
      bottom: rect.top + rect.height,
      height: rect.height,
      left: rect.left,
      right: rect.left + rect.width,
      toJSON: () => ({}),
      top: rect.top,
      width: rect.width,
      x: rect.left,
      y: rect.top,
    }) as DOMRect;
  doc.body.appendChild(el);
  return el;
}

describe('annotation popover height policy', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('provides distinct optimal manual default heights per tool', () => {
    expect(TOOL_DEFAULT_POPOVER_HEIGHT).toEqual({
      callout: 400,
      frame: 340,
      'step-badge': 360,
    });
    const safeBand = { availableHeightCssPx: 800, bottomBoundPx: 808, topBoundPx: 8 };

    expect(
      resolveAnnotationPopoverHeight({
        mode: 'default',
        safeBand,
        tool: 'frame',
        viewMode: 'manual',
      })
    ).toMatchObject({
      canStretch: true,
      heightCssPx: 340,
      isStretched: false,
      maxHeightCssPx: 340,
      stretchedHeightCssPx: POPOVER_MAX_STRETCH_HEIGHT,
    });

    expect(
      resolveAnnotationPopoverHeight({
        mode: 'default',
        safeBand,
        tool: 'callout',
        viewMode: 'manual',
      })
    ).toMatchObject({
      heightCssPx: 400,
      maxHeightCssPx: 400,
    });

    expect(
      resolveAnnotationPopoverHeight({
        mode: 'default',
        safeBand,
        tool: 'step-badge',
        viewMode: 'manual',
      })
    ).toMatchObject({
      heightCssPx: 360,
      maxHeightCssPx: 360,
    });
  });

  it('keeps picker compact when default, expands picker when stretched, and keeps guards compact', () => {
    const safeBand = { availableHeightCssPx: 760, bottomBoundPx: 768, topBoundPx: 8 };

    expect(
      resolveAnnotationPopoverHeight({
        mode: 'default',
        safeBand,
        tool: 'callout',
        viewMode: 'picker',
      })
    ).toMatchObject({
      canStretch: true,
      heightCssPx: null,
      isStretched: false,
      maxHeightCssPx: 400,
    });

    expect(
      resolveAnnotationPopoverHeight({
        mode: 'stretched',
        safeBand,
        tool: 'callout',
        viewMode: 'picker',
      })
    ).toMatchObject({
      canStretch: true,
      heightCssPx: POPOVER_MAX_STRETCH_HEIGHT,
      isStretched: true,
      maxHeightCssPx: POPOVER_MAX_STRETCH_HEIGHT,
    });

    expect(
      resolveAnnotationPopoverHeight({
        mode: 'stretched',
        safeBand,
        tool: 'callout',
        viewMode: 'guard',
      })
    ).toMatchObject({
      canStretch: false,
      heightCssPx: null,
      isStretched: false,
      maxHeightCssPx: 400,
    });
  });

  it('hides stretch affordance when available gain is below POPOVER_MIN_STRETCH_GAIN', () => {
    const tightBand = { availableHeightCssPx: 430, bottomBoundPx: 438, topBoundPx: 8 };
    expect(
      resolveAnnotationPopoverHeight({
        mode: 'stretched',
        safeBand: tightBand,
        tool: 'callout',
        viewMode: 'manual',
      })
    ).toMatchObject({
      canStretch: false,
      heightCssPx: 400,
      isStretched: false,
    });
  });

  it('respects Image Editor docks and uiScale when computing safe vertical and horizontal bands', () => {
    createDockElement(
      document,
      { dataUi: 'editor.floating.document-bar' },
      { height: 48, left: 0, top: 8, width: 1280 }
    );
    createDockElement(
      document,
      { dataUi: 'editor.floating.view-controls.stack' },
      { height: 44, left: 200, top: 660, width: 500 }
    );
    createDockElement(
      document,
      { dataUi: 'editor.floating.tool-rail' },
      { height: 400, left: 8, top: 100, width: 56 }
    );
    createDockElement(
      document,
      { dataUi: 'editor.floating.right-stack' },
      { height: 500, left: 1040, top: 80, width: 232 }
    );

    const band = resolveSafeVerticalBand({
      ownerDocument: document,
      popoverHorizontalSpan: { left: 250, right: 650 },
      uiScale: 1,
      viewportHeight: 720,
    });
    expect(band.topBoundPx).toBe(64);
    expect(band.bottomBoundPx).toBe(652);
    expect(band.availableHeightCssPx).toBe(588);

    const scaledBand = resolveSafeVerticalBand({
      ownerDocument: document,
      popoverHorizontalSpan: { left: 250, right: 650 },
      uiScale: 2,
      viewportHeight: 720,
    });
    expect(scaledBand.availableHeightCssPx).toBe(
      Math.max(POPOVER_MIN_HEIGHT, Math.floor((644 - 72) / 2))
    );

    const horiz = resolveSafeHorizontalBounds({
      ownerDocument: document,
      uiScale: 1,
      viewportWidth: 1280,
    });
    expect(horiz).toEqual({ maxRightPx: 1032, minLeftPx: 72 });
  });

  it('scopes stable scrollbar gutter to annotation surfaces and Shadow DOM secondary sheet', () => {
    const popoverCss = readFileSync(
      resolve(
        process.cwd(),
        'apps/extension/src/composition/frame-annotation-controls/popover/styles.css'
      ),
      'utf8'
    );
    const effectsCss = readFileSync(
      resolve(process.cwd(), 'apps/extension/src/content/public/preparation-surface/effects.css'),
      'utf8'
    );
    const presetEditorCss = readFileSync(
      resolve(process.cwd(), 'apps/extension/src/ui/highlighter-preset-editor/preset-editor.css'),
      'utf8'
    );

    expect(popoverCss).toContain('scrollbar-gutter: stable;');
    expect(popoverCss).toContain('position: sticky;');
    expect(popoverCss).toContain('--sniptale-annotation-popover-height');
    expect(popoverCss).toContain('var(--sniptale-main-toolbar-popover-max-height');
    expect(effectsCss).toContain('.sniptale-annotation-secondary-sheet');
    expect(presetEditorCss).toContain('.sniptale-highlighter-preset-editor-dialog');
    expect(presetEditorCss).toContain('scrollbar-gutter: stable;');
  });

  it('clears Shadow DOM top-docked content toolbar at 1280x720 so stretch stays inside viewport', () => {
    const shadowHost = document.createElement('div');
    document.body.appendChild(shadowHost);
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    const toolbar = document.createElement('div');
    toolbar.className = 'sniptale-toolbar sniptale-glass-toolbar';
    toolbar.getBoundingClientRect = () =>
      ({
        bottom: 49,
        height: 41,
        left: 300,
        right: 980,
        toJSON: () => ({}),
        top: 8,
        width: 680,
        x: 300,
        y: 8,
      }) as DOMRect;
    shadowRoot.appendChild(toolbar);

    const band = resolveSafeVerticalBand({
      ownerDocument: document,
      popoverHorizontalSpan: { left: 505, right: 905 },
      popoverTopPx: 59,
      positionedMaxHeightCssPx: 653,
      queryRoot: shadowRoot,
      uiScale: 1,
      viewportHeight: 720,
    });
    expect(band.topBoundPx).toBe(57);
    expect(band.bottomBoundPx).toBe(712);
    expect(band.availableHeightCssPx).toBe(653);

    const stretched = resolveAnnotationPopoverHeight({
      mode: 'stretched',
      safeBand: band,
      tool: 'frame',
      viewMode: 'manual',
    });
    expect(stretched.isStretched).toBe(true);
    expect(stretched.heightCssPx).toBe(653);
    expect(59 + stretched.heightCssPx!).toBeLessThanOrEqual(712);
  });

  it('treats top-right Image Editor view-controls stack as a top dock at 1280x720', () => {
    createDockElement(
      document,
      { dataUi: 'editor.floating.view-controls.stack' },
      { height: 52, left: 908, top: 12, width: 360 }
    );

    const band = resolveSafeVerticalBand({
      ownerDocument: document,
      popoverHorizontalSpan: { left: 871, right: 1271 },
      uiScale: 1,
      viewportHeight: 720,
    });

    expect(band.topBoundPx).toBe(72);
    expect(band.bottomBoundPx).toBe(712);
    expect(band.availableHeightCssPx).toBe(640);

    expect(
      resolveAnnotationPopoverHeight({
        mode: 'default',
        safeBand: band,
        tool: 'frame',
        viewMode: 'manual',
      })
    ).toMatchObject({ canStretch: true, heightCssPx: 340, stretchedHeightCssPx: 640 });

    expect(
      resolveAnnotationPopoverHeight({
        mode: 'default',
        safeBand: band,
        tool: 'callout',
        viewMode: 'manual',
      })
    ).toMatchObject({ canStretch: true, heightCssPx: 400, stretchedHeightCssPx: 640 });

    expect(
      resolveAnnotationPopoverHeight({
        mode: 'default',
        safeBand: band,
        tool: 'step-badge',
        viewMode: 'manual',
      })
    ).toMatchObject({ canStretch: true, heightCssPx: 360, stretchedHeightCssPx: 640 });
  });
});
