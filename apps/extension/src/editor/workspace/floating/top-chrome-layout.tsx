import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useEditorEmbedContext } from '../../application/embed-context/context';
import {
  resolveEditorTopChromeLayout,
  type EditorTopChromeLayoutResult,
} from './top-chrome-geometry';

const DEFAULT_ESTIMATED_DOC_ACTIONS_DELTA_PX = 126;
const DEFAULT_ESTIMATED_VIEW_CONTROLS_DELTA_PX = 84;
const NARROW_FALLBACK_WIDTH_PX = 1024;
const WIDE_TOP_HISTORY_FALLBACK_WIDTH_PX = 1700;

interface EditorTopChromeLayoutState extends EditorTopChromeLayoutResult {
  viewToolbarWidth: number;
}

const EditorTopChromeLayoutContext = createContext<EditorTopChromeLayoutState | null>(null);

function createInitialTopChromeLayout(standalone: boolean): EditorTopChromeLayoutState {
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
  const narrow = viewportWidth > 0 && viewportWidth < NARROW_FALLBACK_WIDTH_PX;
  return {
    compactDocActions: standalone && narrow,
    compactViewControls: narrow,
    historyPlacement: viewportWidth >= WIDE_TOP_HISTORY_FALLBACK_WIDTH_PX ? 'top' : 'bottom-left',
    toolRailPlacement: 'centered',
    toolRailLeftPx: null,
    toolRailTopPx: null,
    toolRailScrollX: false,
    titleAvailablePx: 0,
    viewToolbarWidth: 0,
  };
}

function isSameTopChromeLayout(
  a: EditorTopChromeLayoutState,
  b: EditorTopChromeLayoutState
): boolean {
  return (
    a.compactDocActions === b.compactDocActions &&
    a.compactViewControls === b.compactViewControls &&
    a.historyPlacement === b.historyPlacement &&
    a.toolRailPlacement === b.toolRailPlacement &&
    a.toolRailLeftPx === b.toolRailLeftPx &&
    a.toolRailTopPx === b.toolRailTopPx &&
    a.toolRailScrollX === b.toolRailScrollX &&
    a.titleAvailablePx === b.titleAvailablePx &&
    a.viewToolbarWidth === b.viewToolbarWidth
  );
}

export function EditorTopChromeLayoutProvider(props: {
  children: ReactNode;
  edgeInsetRight: number;
  hasImage: boolean;
}) {
  const standalone = useEditorEmbedContext().mode !== 'scenario';
  const [layout, setLayout] = useState<EditorTopChromeLayoutState>(() =>
    createInitialTopChromeLayout(standalone)
  );
  const stateRef = useRef(layout);
  stateRef.current = layout;

  const docExpandedFixedRef = useRef(0);
  const docCompactFixedRef = useRef(0);
  const viewExpandedRef = useRef(0);
  const viewCompactRef = useRef(0);
  const historyWidthRef = useRef(0);

  useLayoutEffect(() => {
    if (!props.hasImage) {
      return undefined;
    }

    let frame: number | null = null;

    const measure = () => {
      frame = null;
      const docBar = document.querySelector<HTMLElement>(
        '[data-ui="editor.floating.document-bar"]'
      );
      const toolRail = document.querySelector<HTMLElement>('[data-ui="editor.floating.tool-rail"]');
      const historyRail = document.querySelector<HTMLElement>(
        '[data-ui="editor.floating.tool-rail.history"]'
      );
      const viewToolbar = document.querySelector<HTMLElement>(
        '[data-ui="editor.floating.view-controls"]'
      );

      const viewportWidth = typeof window === 'undefined' ? 0 : window.innerWidth;
      const docRect = docBar?.getBoundingClientRect();
      const toolRect = toolRail?.getBoundingClientRect();
      const viewRect = viewToolbar?.getBoundingClientRect();
      const historyRect = historyRail?.getBoundingClientRect();
      const current = stateRef.current;

      const viewToolbarWidth = viewRect ? Math.round(viewRect.width) : current.viewToolbarWidth;
      const renamingTitle = Boolean(docBar?.querySelector('input'));

      if (docBar && docRect && docRect.width > 0 && !renamingTitle) {
        const titleContainer = docBar.querySelector<HTMLElement>(
          '[data-ui="editor.floating.document-bar.title"]'
        )?.parentElement;
        const titleWidth = titleContainer ? titleContainer.getBoundingClientRect().width : 0;
        const fixedWidth = Math.max(0, docRect.width - titleWidth);
        if (!current.compactDocActions) {
          docExpandedFixedRef.current = fixedWidth;
          if (docCompactFixedRef.current === 0) {
            docCompactFixedRef.current = Math.max(
              48,
              fixedWidth - DEFAULT_ESTIMATED_DOC_ACTIONS_DELTA_PX
            );
          }
        } else {
          docCompactFixedRef.current = fixedWidth;
          if (docExpandedFixedRef.current === 0) {
            docExpandedFixedRef.current = fixedWidth + DEFAULT_ESTIMATED_DOC_ACTIONS_DELTA_PX;
          }
        }
      }

      if (viewRect && viewRect.width > 0) {
        if (!current.compactViewControls) {
          viewExpandedRef.current = viewRect.width;
          if (viewCompactRef.current === 0) {
            viewCompactRef.current = Math.max(
              180,
              viewRect.width - DEFAULT_ESTIMATED_VIEW_CONTROLS_DELTA_PX
            );
          }
        } else {
          viewCompactRef.current = viewRect.width;
          if (viewExpandedRef.current === 0) {
            viewExpandedRef.current = viewRect.width + DEFAULT_ESTIMATED_VIEW_CONTROLS_DELTA_PX;
          }
        }
      }

      if (!toolRail || !toolRect || toolRect.width <= 0 || viewportWidth <= 0) {
        if (viewToolbarWidth !== current.viewToolbarWidth) {
          const next = { ...current, viewToolbarWidth };
          stateRef.current = next;
          setLayout(next);
        }
        return;
      }

      if (historyRect && historyRect.width > 0) {
        historyWidthRef.current = historyRect.width;
      }
      const historyTopWidth = historyWidthRef.current;
      const toolBorderX = Math.max(0, toolRect.width - toolRail.clientWidth);
      const toolIntrinsicWidth = Math.max(
        toolRect.width,
        toolRail.scrollWidth > 0 ? toolRail.scrollWidth + toolBorderX : 0
      );
      const topRowHeight = Math.max(docRect?.height ?? 0, viewRect?.height ?? 0, 44);

      const resolved = resolveEditorTopChromeLayout({
        viewportWidth,
        edgeInsetRight: props.edgeInsetRight,
        standalone,
        docExpandedFixedWidth: docExpandedFixedRef.current,
        docCompactFixedWidth: docCompactFixedRef.current,
        toolRailWidth: toolIntrinsicWidth,
        historyTopWidth,
        topRowHeight,
        viewExpandedWidth: viewExpandedRef.current || viewToolbarWidth,
        viewCompactWidth: viewCompactRef.current || viewToolbarWidth,
        previous: {
          compactDocActions: current.compactDocActions,
          compactViewControls: current.compactViewControls,
          toolRailSecondRow: current.toolRailPlacement === 'second-row',
          historyDockedBottom: current.historyPlacement === 'bottom-left',
        },
      });

      if (docBar && !renamingTitle) {
        const available = `${Math.max(0, resolved.titleAvailablePx)}px`;
        if (docBar.style.getPropertyValue('--editor-title-available') !== available) {
          docBar.style.setProperty('--editor-title-available', available);
        }
      }

      const next: EditorTopChromeLayoutState = {
        ...resolved,
        viewToolbarWidth,
      };
      if (!isSameTopChromeLayout(current, next)) {
        stateRef.current = next;
        setLayout(next);
      }
    };

    const schedule = () => {
      if (frame === null) {
        frame = requestAnimationFrame(measure);
      }
    };

    measure();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', schedule);
      return () => {
        window.removeEventListener('resize', schedule);
        if (frame !== null) cancelAnimationFrame(frame);
      };
    }

    const observer = new ResizeObserver(schedule);
    for (const selector of [
      '[data-ui="editor.floating.document-bar"]',
      '[data-ui="editor.floating.tool-rail"]',
      '[data-ui="editor.floating.tool-rail.history"]',
      '[data-ui="editor.floating.view-controls"]',
    ]) {
      const element = document.querySelector<HTMLElement>(selector);
      if (element) observer.observe(element);
    }
    window.addEventListener('resize', schedule);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [props.edgeInsetRight, props.hasImage, standalone]);

  return (
    <EditorTopChromeLayoutContext.Provider value={layout}>
      {props.children}
    </EditorTopChromeLayoutContext.Provider>
  );
}

export function useEditorTopChromeLayout(): EditorTopChromeLayoutState | null {
  return useContext(EditorTopChromeLayoutContext);
}
