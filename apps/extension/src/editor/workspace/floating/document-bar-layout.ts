import { useEffect, useRef, useState } from 'react';
import { useEditorTopChromeLayout } from './top-chrome-layout';

const MIN_READABLE_TITLE_WIDTH = 72;
const COMPACT_ACTIONS_HYSTERESIS = 24;
const NARROW_VIEWPORT_FALLBACK_WIDTH = 1024;

/** Keeps the document caption readable and overflows save commands into the menu when crowded. */
export function useDocumentBarLayout(enabled: boolean) {
  const topChrome = useEditorTopChromeLayout();
  const managedByTopChrome = topChrome !== null;
  const root = useRef<HTMLDivElement>(null);
  const initialCompact =
    enabled &&
    typeof window !== 'undefined' &&
    window.innerWidth > 0 &&
    window.innerWidth < NARROW_VIEWPORT_FALLBACK_WIDTH;
  const [compactActions, setCompactActions] = useState(initialCompact);
  const compactRef = useRef(initialCompact);
  const expandedFixedWidthRef = useRef(0);

  useEffect(() => {
    if (managedByTopChrome) {
      return undefined;
    }
    const bar = root.current;
    if (!enabled || !bar) {
      if (compactRef.current) {
        compactRef.current = false;
        setCompactActions(false);
      }
      return;
    }

    let frame: number | null = null;
    const measure = () => {
      frame = null;
      if (bar.querySelector('input')) return;
      const tools = document.querySelector<HTMLElement>('[data-ui="editor.floating.tool-rail"]');
      const title = bar.querySelector<HTMLElement>(
        '[data-ui="editor.floating.document-bar.title"]'
      )?.parentElement;
      const bounds = bar.getBoundingClientRect();

      if (tools && title) {
        const toolsRect = tools.getBoundingClientRect();
        const titleWidth = title.getBoundingClientRect().width;
        const fixedWidth = bounds.width - titleWidth;
        const freeWidth = toolsRect.left - bounds.left - fixedWidth - 8;
        const available = `${Math.max(0, Math.floor(freeWidth))}px`;
        if (bar.style.getPropertyValue('--editor-title-available') !== available)
          bar.style.setProperty('--editor-title-available', available);

        if (toolsRect.width > 0 && bounds.width > 0) {
          let nextCompact = compactRef.current;
          if (!compactRef.current) {
            expandedFixedWidthRef.current = fixedWidth;
            if (freeWidth < MIN_READABLE_TITLE_WIDTH) {
              nextCompact = true;
            }
          } else {
            const expandedFreeWidth =
              toolsRect.left -
              bounds.left -
              Math.max(expandedFixedWidthRef.current, fixedWidth) -
              8;
            if (expandedFreeWidth >= MIN_READABLE_TITLE_WIDTH + COMPACT_ACTIONS_HYSTERESIS) {
              nextCompact = false;
            }
          }
          if (nextCompact !== compactRef.current) {
            compactRef.current = nextCompact;
            setCompactActions(nextCompact);
          }
          return;
        }
      }

      const narrowViewport =
        typeof window !== 'undefined' &&
        window.innerWidth > 0 &&
        window.innerWidth < NARROW_VIEWPORT_FALLBACK_WIDTH;
      if (narrowViewport !== compactRef.current) {
        compactRef.current = narrowViewport;
        setCompactActions(narrowViewport);
      }
    };

    const request = () => {
      if (frame === null) frame = requestAnimationFrame(measure);
    };
    const tools = document.querySelector<HTMLElement>('[data-ui="editor.floating.tool-rail"]');
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(request);
    observer?.observe(bar);
    if (tools) observer?.observe(tools);
    window.addEventListener('resize', request);
    request();
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', request);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [enabled, managedByTopChrome]);

  return {
    compactActions: managedByTopChrome ? enabled && topChrome.compactDocActions : compactActions,
    rootRef: root,
  };
}
