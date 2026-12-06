import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { ContentToolbarDivider } from '@sniptale/ui/content-toolbar';
import { FloatingChromeToolbar, floatingChromeClassNames } from '@sniptale/ui/floating-chrome';
import { useFloatingLayerDismissal } from '@sniptale/ui/floating-interactions/dismissal';
import { useFloatingFocusOwner } from '../../../composition/frame-annotation-controls/popover/hooks';
import { useEditorStore } from '../../state/useEditorStore';
import type { EditorToolbarContentProps } from '../toolbar/types';
import type { EditorFloatingDocumentController } from './document-bar';
import { ViewSettingsControls, type ViewPopoverId } from './view-controls-parts';
import { ViewZoomControls } from './view-controls-zoom';
import { useEditorTopChromeLayout } from './top-chrome-layout';

const VIEW_CONTROLS_STACK_CLASS_NAME = floatingChromeClassNames(
  [
    'absolute right-[calc(0.75rem+var(--editor-floating-edge-right,0px))] top-3 z-50 flex',
    'max-w-[calc(100vw-1.5rem-var(--editor-floating-edge-right,0px))]',
  ].join(' '),
  'flex-col items-end gap-3',
  'overflow-visible'
);

const VIEW_CONTROLS_CLASS_NAME = floatingChromeClassNames(
  'relative max-w-[calc(100vw-1.5rem-var(--editor-floating-edge-right,0px))] overflow-visible'
);

function useDismissViewPopover(
  activePopover: ViewPopoverId | null,
  closeAny: () => void,
  closeTransient: () => void
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const focusOwner = useFloatingFocusOwner();
  const anchorEl = activePopover
    ? (rootRef.current?.querySelector<HTMLButtonElement>(
        `[data-ui="editor.floating.view-controls.${activePopover}"]`
      ) ?? null)
    : null;

  useFloatingLayerDismissal({
    anchorEl,
    closeOnEscape: true,
    closeOnOutside: activePopover !== 'map',
    focusOwner,
    isOpen: activePopover !== null,
    onClose: () => {
      if (activePopover === 'map') {
        closeAny();
      } else {
        closeTransient();
      }
    },
    surfaceRef: rootRef,
  });

  return rootRef;
}

function useMeasuredToolbarWidth() {
  const topChrome = useEditorTopChromeLayout();
  const managedByTopChrome = topChrome !== null;
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [toolbarWidth, setToolbarWidth] = useState(0);
  const [compactViewControls, setCompactViewControls] = useState(false);
  const expandedWidthRef = useRef(0);
  const compactRef = useRef(false);

  useLayoutEffect(() => {
    if (managedByTopChrome) {
      return undefined;
    }
    const toolbar = toolbarRef.current;
    if (!toolbar) {
      return undefined;
    }

    const updateToolbarLayout = () => {
      const toolbarRect = toolbar.getBoundingClientRect();
      setToolbarWidth(Math.round(toolbarRect.width));

      const toolRail = document.querySelector<HTMLElement>('[data-ui="editor.floating.tool-rail"]');
      const toolRailRect = toolRail?.getBoundingClientRect();
      const historyRail = document.querySelector<HTMLElement>(
        '[data-ui="editor.floating.tool-rail.history"]'
      );
      const historyRect = historyRail?.getBoundingClientRect();
      let nextCompact = compactRef.current;

      if (toolRailRect && toolRailRect.width > 0 && toolbarRect.width > 0) {
        const rightObstacle =
          historyRect &&
          historyRect.width > 0 &&
          historyRect.top < toolbarRect.bottom &&
          historyRect.bottom > toolbarRect.top
            ? Math.max(toolRailRect.right, historyRect.right)
            : toolRailRect.right;
        const visibleRight =
          typeof window !== 'undefined' && window.innerWidth > 0
            ? Math.min(toolbarRect.right, window.innerWidth - 12)
            : toolbarRect.right;
        const availableRight = visibleRight - rightObstacle - 8;
        if (!compactRef.current) {
          expandedWidthRef.current = toolbarRect.width;
          if (availableRight < toolbarRect.width) {
            nextCompact = true;
          }
        } else {
          const neededWidth = Math.max(expandedWidthRef.current, toolbarRect.width + 84);
          if (availableRight >= neededWidth + 16) {
            nextCompact = false;
          }
        }
      } else {
        nextCompact =
          typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 1024;
      }

      if (nextCompact !== compactRef.current) {
        compactRef.current = nextCompact;
        setCompactViewControls(nextCompact);
      }
    };
    updateToolbarLayout();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateToolbarLayout);
      return () => window.removeEventListener('resize', updateToolbarLayout);
    }

    const resizeObserver = new ResizeObserver(updateToolbarLayout);
    resizeObserver.observe(toolbar);
    const toolRail = document.querySelector<HTMLElement>('[data-ui="editor.floating.tool-rail"]');
    if (toolRail) {
      resizeObserver.observe(toolRail);
    }
    window.addEventListener('resize', updateToolbarLayout);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', updateToolbarLayout);
    };
  }, [managedByTopChrome]);

  return {
    compactViewControls: managedByTopChrome ? topChrome.compactViewControls : compactViewControls,
    toolbarRef,
    toolbarWidth: managedByTopChrome ? topChrome.viewToolbarWidth : toolbarWidth,
  };
}

export function EditorFloatingViewControls(
  props: EditorToolbarContentProps & { documentController: EditorFloatingDocumentController }
) {
  const [activePopover, setActivePopover] = useState<ViewPopoverId | null>(null);
  const magnetEnabled = useEditorStore((state) => state.workspace.magnetEnabled);
  const showOutsideCanvas = useEditorStore((state) => state.showOutsideCanvas);
  const setShowOutsideCanvas = useEditorStore((state) => state.setShowOutsideCanvas);
  const updateWorkspace = useEditorStore((state) => state.updateWorkspace);
  const { compactViewControls, toolbarRef, toolbarWidth } = useMeasuredToolbarWidth();
  const rootRef = useDismissViewPopover(
    activePopover,
    () => setActivePopover(null),
    () => setActivePopover((current) => (current === 'map' ? current : null))
  );
  const togglePopover = (id: ViewPopoverId) =>
    setActivePopover((current) => (current === id ? null : id));

  return (
    <div
      ref={rootRef}
      data-ui="editor.floating.view-controls.stack"
      className={VIEW_CONTROLS_STACK_CLASS_NAME}
    >
      <FloatingChromeToolbar
        ref={toolbarRef}
        dataUi="editor.floating.view-controls"
        className={VIEW_CONTROLS_CLASS_NAME}
        keyboardNavigation
        style={
          {
            '--editor-view-toolbar-width':
              toolbarWidth > 0 ? `${toolbarWidth}px` : 'min(18rem,calc(100vw-1.5rem))',
          } as CSSProperties
        }
      >
        <ViewSettingsControls
          activePopover={activePopover}
          compactViewControls={compactViewControls}
          documentController={props.documentController}
          gridEnabled={props.gridEnabled}
          hasImage={props.hasImage}
          mapWidth={toolbarWidth}
          magnetEnabled={magnetEnabled}
          showOutsideCanvas={showOutsideCanvas}
          onToggle={togglePopover}
          onToggleMagnet={() => updateWorkspace({ magnetEnabled: !magnetEnabled })}
          onToggleShowOutsideCanvas={() => setShowOutsideCanvas(!showOutsideCanvas)}
        />
        <ContentToolbarDivider />
        <ViewZoomControls hasImage={props.hasImage} zoomPercent={props.zoomPercent} />
      </FloatingChromeToolbar>
    </div>
  );
}
