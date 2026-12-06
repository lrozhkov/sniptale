import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { queryAllContentUiElements } from '../../../../platform/dom-host';
import {
  projectClientRectToContentUi,
  resolveContentUiViewport,
} from '@sniptale/ui/floating-interactions/scale';

interface AIDrawerDockInsets {
  top: number;
  right: number;
  bottom: number;
}

interface AIDrawerRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export const AI_DRAWER_EDGE_GAP = 8;
const EDGE_GAP = AI_DRAWER_EDGE_GAP;
const TOOLBAR_GAP = 8;
const MIN_DRAWER_HEIGHT = 280;
const MIN_DRAWER_WIDTH_FOR_SIDE_SHIFT = 360;
const TOOLBAR_SELECTOR = '[data-ui="content.toolbar.root"]';

function areInsetsEqual(left: AIDrawerDockInsets, right: AIDrawerDockInsets): boolean {
  return left.top === right.top && left.right === right.right && left.bottom === right.bottom;
}

function readVisibleToolbarRects(drawerEl: HTMLElement | null, uiScale: number): AIDrawerRect[] {
  return queryAllContentUiElements<HTMLElement>(TOOLBAR_SELECTOR)
    .filter((element) => element !== drawerEl)
    .filter((element) => {
      const style = element.ownerDocument.defaultView?.getComputedStyle(element);
      return style?.visibility !== 'hidden' && style?.display !== 'none';
    })
    .map((element) => {
      const rect = element.getBoundingClientRect();
      const projected = projectClientRectToContentUi(
        { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        uiScale
      );
      return {
        left: projected.x,
        top: projected.y,
        right: projected.x + projected.width,
        bottom: projected.y + projected.height,
        width: projected.width,
        height: projected.height,
      };
    })
    .filter((rect) => rect.width > 0 && rect.height > 0);
}

/**
 * Computes safe fixed insets for the right-docked AI drawer so it never overlaps the floating
 * toolbar while keeping full height when no horizontal intersection exists.
 */
export function resolveAIDrawerDockInsets(args: {
  drawerWidth: number;
  viewportWidth: number;
  viewportHeight: number;
  toolbarRects: readonly AIDrawerRect[];
}): AIDrawerDockInsets {
  const { drawerWidth, viewportHeight, viewportWidth, toolbarRects } = args;
  let top = EDGE_GAP;
  let right = EDGE_GAP;
  let bottom = EDGE_GAP;

  if (viewportWidth <= 0 || viewportHeight <= 0) {
    return { top, right, bottom };
  }

  for (const toolbar of toolbarRects) {
    const drawerRight = viewportWidth - right;
    const drawerLeft = Math.max(EDGE_GAP, drawerRight - drawerWidth);
    const overlapsHorizontally = toolbar.left < drawerRight && toolbar.right > drawerLeft;
    if (!overlapsHorizontally) {
      continue;
    }

    const isVerticalRightToolbar =
      toolbar.height > toolbar.width && toolbar.left >= viewportWidth / 2;
    if (isVerticalRightToolbar) {
      const shiftedRight = Math.ceil(viewportWidth - toolbar.left + TOOLBAR_GAP);
      if (viewportWidth - shiftedRight - EDGE_GAP >= MIN_DRAWER_WIDTH_FOR_SIDE_SHIFT) {
        right = Math.max(right, shiftedRight);
        continue;
      }
    }

    const toolbarCenterY = (toolbar.top + toolbar.bottom) / 2;
    if (toolbarCenterY <= viewportHeight / 2) {
      const clearedTop = Math.ceil(toolbar.bottom + TOOLBAR_GAP);
      if (clearedTop > top) {
        top = clearedTop;
      }
    } else {
      const clearedBottom = Math.ceil(viewportHeight - toolbar.top + TOOLBAR_GAP);
      if (clearedBottom > bottom) {
        bottom = clearedBottom;
      }
    }
  }

  const maxInsetSum = Math.max(EDGE_GAP * 2, viewportHeight - MIN_DRAWER_HEIGHT);
  if (top + bottom > maxInsetSum) {
    if (top > EDGE_GAP && bottom === EDGE_GAP) {
      top = Math.max(EDGE_GAP, maxInsetSum - bottom);
    } else if (bottom > EDGE_GAP && top === EDGE_GAP) {
      bottom = Math.max(EDGE_GAP, maxInsetSum - top);
    } else {
      const scale = maxInsetSum / (top + bottom);
      top = Math.max(EDGE_GAP, Math.floor(top * scale));
      bottom = Math.max(EDGE_GAP, Math.floor(bottom * scale));
    }
  }

  return { top, right, bottom };
}

export function useAIDrawerDock(
  drawerRef: RefObject<HTMLElement | null>,
  drawerWidth: number,
  open: boolean,
  uiScale = 1
): AIDrawerDockInsets {
  const [insets, setInsets] = useState<AIDrawerDockInsets>({
    top: EDGE_GAP,
    right: EDGE_GAP,
    bottom: EDGE_GAP,
  });

  const syncInsets = useCallback(() => {
    const viewport = resolveContentUiViewport({
      clientWidth: window.innerWidth,
      clientHeight: window.innerHeight,
      scale: uiScale,
    });
    const toolbarRects = readVisibleToolbarRects(drawerRef.current, uiScale);
    const next = resolveAIDrawerDockInsets({
      drawerWidth,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      toolbarRects,
    });
    setInsets((current) => (areInsetsEqual(current, next) ? current : next));
  }, [drawerRef, drawerWidth, uiScale]);

  useLayoutEffect(() => {
    if (!open) return;
    syncInsets();
  }, [open, syncInsets]);

  useEffect(() => {
    if (!open) return;

    let frameId: number | null = null;
    const scheduleSync = () => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        syncInsets();
      });
    };

    const drawerEl = drawerRef.current;
    const rootNode = drawerEl?.getRootNode();
    const observerTarget =
      (typeof ShadowRoot !== 'undefined' && rootNode instanceof ShadowRoot) ||
      rootNode instanceof HTMLElement
        ? rootNode
        : document.body;
    const toolbars = queryAllContentUiElements<HTMLElement>(TOOLBAR_SELECTOR).filter(
      (element) => element !== drawerEl
    );

    const mutationObserver =
      typeof MutationObserver === 'undefined' ? null : new MutationObserver(scheduleSync);
    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleSync);

    if (observerTarget && mutationObserver) {
      mutationObserver.observe(observerTarget, { childList: true, subtree: false });
    }
    for (const toolbar of toolbars) {
      resizeObserver?.observe(toolbar);
      mutationObserver?.observe(toolbar, {
        attributes: true,
        attributeFilter: ['style', 'class', 'data-display-mode', 'data-menu-open'],
      });
      const positioner = toolbar.closest<HTMLElement>('.sniptale-toolbar-positioner');
      if (positioner) {
        mutationObserver?.observe(positioner, {
          attributes: true,
          attributeFilter: ['style', 'class', 'data-dragging'],
        });
      }
    }

    window.addEventListener('resize', scheduleSync);

    return () => {
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', scheduleSync);
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }
    };
  }, [drawerRef, open, syncInsets]);

  return insets;
}
