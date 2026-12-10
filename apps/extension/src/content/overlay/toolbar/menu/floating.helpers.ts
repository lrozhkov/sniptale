import { useEffect, type CSSProperties, type RefObject } from 'react';
import { isContentEventWithinElement } from '../../../platform/dom-host';
import type { ContentToolbarDisplayMode } from '../../../../contracts/settings';
import type { ProductToolbarMenuPlacement } from '@sniptale/ui/product-menus/toolbar';
import {
  projectClientRectToContentUi,
  readContentUiScaleCompensation,
  resolveContentUiViewport,
} from '@sniptale/ui/floating-interactions/scale';
import { useFloatingEscapeLayer } from '@sniptale/ui/floating-interactions/dismissal';
import { getActiveContentFocusOwner } from '../state/menu-focus';
import { getOwnedFloatingInteractionLayers } from '@sniptale/ui/floating-interactions/ownership';
import {
  resolveToolbarSurfacePlacement,
  TOOLBAR_SURFACE_GAP_PX,
} from '@sniptale/ui/floating-interactions/placement';

const TOOLBAR_MENU_GAP_PX = 10;
export const TOOLBAR_MENU_SHELL_GAP_PX = TOOLBAR_SURFACE_GAP_PX;
export const TOOLBAR_DRAWING_MENU_PADDING_PX = 8;
export const TOOLBAR_PRIMARY_MENU_Z_INDEX = 2147483647;
export const TOOLBAR_SECONDARY_MENU_Z_INDEX = 2147483646;
export const TOOLBAR_MENU_POINTER_DISMISS_DISTANCE_PX = 250;
export const TOOLBAR_MENU_VIEWPORT_MARGIN_PX = 8;

function clampValue(value: number, min: number, max: number) {
  if (max < min) {
    return min;
  }

  return Math.min(Math.max(value, min), max);
}

function isMenuEventWithinRefs(event: Event, refs: Array<RefObject<HTMLElement | null>>) {
  return refs.some((ref) =>
    [ref.current, ...getMenuOwnedLayers(ref)].some((element) =>
      isContentEventWithinElement(event, element)
    )
  );
}

function getMenuOwnedLayers(ref: RefObject<HTMLElement | null>) {
  const element = ref.current;
  if (!element) return [];
  const root = element.getRootNode();
  return getOwnedFloatingInteractionLayers(
    element,
    root instanceof ShadowRoot ? root : element.ownerDocument
  );
}

export function getPointerDistanceFromRect(event: MouseEvent, rect: DOMRect): number {
  const closestX = Math.max(rect.left, Math.min(event.clientX, rect.right));
  const closestY = Math.max(rect.top, Math.min(event.clientY, rect.bottom));
  return Math.hypot(event.clientX - closestX, event.clientY - closestY);
}

function getFloatingMenuSurface(menuRef: RefObject<HTMLElement | null>): HTMLElement | null {
  const menu = menuRef.current;
  if (!menu) return null;
  return menu.matches('.sniptale-popover-menu')
    ? menu
    : menu.querySelector<HTMLElement>('.sniptale-popover-menu');
}

export function resolveToolbarMenuPlacement(
  displayMode: ContentToolbarDisplayMode,
  placement: 'up' | 'down'
): ProductToolbarMenuPlacement {
  return displayMode === 'vertical' ? 'side' : placement;
}

export function resolveToolbarFloatingMenuStyle(params: {
  anchorEl: HTMLElement | null;
  displayMode?: ContentToolbarDisplayMode;
  menuHeight?: number;
  menuWidth: number;
  placement: 'up' | 'down';
  preferredAlign?: 'start' | 'end';
  /** Preferred vertical-mode offset in content UI pixels, clamped to the viewport. */
  preferredTop?: number;
  viewportRightInset?: number;
}): CSSProperties | null {
  const {
    anchorEl,
    displayMode = 'horizontal',
    menuHeight = 280,
    menuWidth,
    placement,
    preferredAlign = 'start',
    preferredTop = 0,
    viewportRightInset = 0,
  } = params;

  if (!anchorEl) {
    return null;
  }

  if (
    displayMode === 'vertical' &&
    anchorEl.closest(
      '.sniptale-toolbar[data-video-recording="true"], .sniptale-toolbar[data-page-controls="true"]'
    )
  ) {
    return resolveToolbarDrawingMenuStyle({
      anchorEl,
      displayMode,
      menuHeight,
      menuWidth,
      placement,
    });
  }

  const uiScale = readContentUiScaleCompensation(anchorEl);
  const clientRect = anchorEl.getBoundingClientRect();
  const anchorRect = projectClientRectToContentUi(
    { x: clientRect.left, y: clientRect.top, width: clientRect.width, height: clientRect.height },
    uiScale
  );
  const viewport = resolveContentUiViewport({
    clientHeight: window.innerHeight,
    clientWidth: window.innerWidth,
    scale: uiScale,
  });

  if (displayMode === 'vertical') {
    return resolveVerticalToolbarFloatingMenuStyle({
      anchorRect,
      menuHeight,
      menuWidth,
      preferredTop,
      viewportRightInset,
      viewport,
    });
  }

  return resolveHorizontalToolbarFloatingMenuStyle({
    anchorRect,
    menuWidth,
    placement,
    preferredAlign,
    viewportRightInset,
    viewport,
  });
}

export function resolveToolbarDrawingMenuStyle(params: {
  anchorEl: HTMLElement | null;
  displayMode?: ContentToolbarDisplayMode;
  menuWidth: number;
  menuHeight: number;
  placement: 'up' | 'down';
  surfaceInset?: number;
}): CSSProperties | null {
  const anchor = params.anchorEl;
  const toolbar = anchor?.closest<HTMLElement>('.sniptale-toolbar, .sniptale-selection-toolbar');
  if (!anchor || !toolbar) return resolveToolbarFloatingMenuStyle(params);
  const scale = readContentUiScaleCompensation(anchor);
  const anchorRect = projectClientRectToContentUi(anchor.getBoundingClientRect(), scale);
  const toolbarRect = projectClientRectToContentUi(toolbar.getBoundingClientRect(), scale);
  const viewport = resolveContentUiViewport({
    // Fixed right/bottom offsets use the layout viewport, which excludes classic scrollbars.
    clientWidth: Math.min(
      window.innerWidth,
      document.documentElement.clientWidth || window.innerWidth
    ),
    clientHeight: Math.min(
      window.innerHeight,
      document.documentElement.clientHeight || window.innerHeight
    ),
    scale,
  });
  const position = resolveToolbarSurfacePlacement({
    anchor: anchorRect,
    toolbar: toolbarRect,
    viewport,
    width: params.menuWidth,
    height: params.menuHeight,
    placement: params.displayMode === 'vertical' ? 'side' : params.placement,
    surfaceInset: params.surfaceInset ?? 0,
  });
  const toLeft = params.displayMode === 'vertical' && position.left < toolbarRect.x;
  if (
    params.displayMode === 'vertical' &&
    (toolbar.dataset['videoRecording'] === 'true' || toolbar.dataset['pageControls'] === 'true')
  ) {
    return {
      ...position,
      position: 'fixed',
      left: toLeft ? 'auto' : position.left,
      right: toLeft
        ? viewport.width - position.left - Math.min(params.menuWidth, position.maxWidth)
        : 'auto',
      bottom: 'auto',
      overflowY: 'auto',
    };
  }
  const above = params.displayMode !== 'vertical' && params.placement === 'up';
  return {
    ...position,
    left: toLeft ? 'auto' : position.left - anchorRect.x,
    right: toLeft
      ? anchorRect.x +
        anchorRect.width -
        position.left -
        Math.min(params.menuWidth, position.maxWidth)
      : 'auto',
    top: above ? 'auto' : position.top - anchorRect.y,
    bottom: above
      ? anchorRect.y +
        anchorRect.height -
        position.top -
        Math.min(params.menuHeight, position.maxHeight)
      : 'auto',
    overflowY: 'auto',
  };
}

function resolveHorizontalToolbarFloatingMenuStyle(args: {
  anchorRect: { x: number; y: number; width: number; height: number };
  menuWidth: number;
  placement: 'up' | 'down';
  preferredAlign: 'start' | 'end';
  viewportRightInset: number;
  viewport: { width: number; height: number };
}): CSSProperties {
  const minLeft = TOOLBAR_MENU_VIEWPORT_MARGIN_PX - args.anchorRect.x;
  const maxLeft =
    args.viewport.width -
    args.viewportRightInset -
    TOOLBAR_MENU_VIEWPORT_MARGIN_PX -
    args.anchorRect.x -
    args.menuWidth;
  const defaultLeft = args.preferredAlign === 'end' ? args.anchorRect.width - args.menuWidth : 0;
  const left = clampValue(defaultLeft, minLeft, maxLeft);

  if (args.placement === 'up') {
    return {
      bottom: `calc(100% + ${TOOLBAR_MENU_GAP_PX}px)`,
      left,
      top: 'auto',
    };
  }

  return {
    left,
    top: `calc(100% + ${TOOLBAR_MENU_GAP_PX}px)`,
  };
}

function resolveVerticalToolbarFloatingMenuStyle(args: {
  preferredTop: number;
  anchorRect: { x: number; y: number; width: number; height: number };
  menuHeight: number;
  menuWidth: number;
  viewportRightInset: number;
  viewport: { width: number; height: number };
}): CSSProperties {
  const spaceRight =
    args.viewport.width -
    args.viewportRightInset -
    (args.anchorRect.x + args.anchorRect.width) -
    TOOLBAR_MENU_VIEWPORT_MARGIN_PX;
  const spaceLeft = args.anchorRect.x - TOOLBAR_MENU_VIEWPORT_MARGIN_PX;
  const top = resolveVerticalToolbarFloatingMenuTop(
    args.anchorRect,
    args.menuHeight,
    args.viewport.height,
    args.preferredTop
  );

  if (spaceRight >= args.menuWidth || spaceRight >= spaceLeft) {
    return {
      left: `calc(100% + ${TOOLBAR_MENU_GAP_PX}px)`,
      top,
    };
  }

  return {
    left: 'auto',
    right: `calc(100% + ${TOOLBAR_MENU_GAP_PX}px)`,
    top,
  };
}

function resolveVerticalToolbarFloatingMenuTop(
  anchorRect: { y: number },
  menuHeight: number,
  viewportHeight: number,
  preferredTop: number
): number {
  const minTop = TOOLBAR_MENU_VIEWPORT_MARGIN_PX - anchorRect.y;
  const maxTop = viewportHeight - TOOLBAR_MENU_VIEWPORT_MARGIN_PX - anchorRect.y - menuHeight;

  return clampValue(preferredTop, minTop, maxTop);
}

function bindToolbarFloatingMenuDismissalHandlers(handlers: {
  handleFocusIn: (event: FocusEvent) => void;
  handlePointerDown: (event: PointerEvent) => void;
  handlePointerMove?: ((event: MouseEvent) => void) | undefined;
  handleViewportChange: () => void;
}): () => void {
  document.addEventListener('pointerdown', handlers.handlePointerDown, true);
  if (handlers.handlePointerMove) {
    document.addEventListener('mousemove', handlers.handlePointerMove);
  }
  document.addEventListener('focusin', handlers.handleFocusIn, true);
  window.addEventListener('resize', handlers.handleViewportChange);
  window.addEventListener('scroll', handlers.handleViewportChange, true);

  return () => {
    document.removeEventListener('pointerdown', handlers.handlePointerDown, true);
    if (handlers.handlePointerMove) {
      document.removeEventListener('mousemove', handlers.handlePointerMove);
    }
    document.removeEventListener('focusin', handlers.handleFocusIn, true);
    window.removeEventListener('resize', handlers.handleViewportChange);
    window.removeEventListener('scroll', handlers.handleViewportChange, true);
  };
}

export function useToolbarFloatingMenuDismissal(params: {
  closeOnFarPointer?: boolean;
  open: boolean;
  triggerRef: RefObject<HTMLElement | null>;
  menuRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onEscapeClose?: (() => void) | undefined;
  onFarPointerClose?: (() => void) | undefined;
}) {
  const {
    closeOnFarPointer = false,
    open,
    triggerRef,
    menuRef,
    onClose,
    onEscapeClose,
    onFarPointerClose,
  } = params;

  useFloatingEscapeLayer({
    enabled: open,
    ownerDocument: menuRef.current?.ownerDocument ?? triggerRef.current?.ownerDocument ?? null,
    onEscape: () => {
      if (getMenuOwnedLayers(menuRef).length > 0) {
        return 'defer';
      }
      const focusOwner = getActiveContentFocusOwner();
      const snapshot = focusOwner?.snapshot() ?? null;
      (onEscapeClose ?? onClose)();
      if (snapshot && focusOwner) {
        focusOwner.restore(snapshot);
      } else if (!onEscapeClose && triggerRef.current instanceof HTMLButtonElement) {
        if (focusOwner) {
          focusOwner.restoreFocus(triggerRef.current);
        } else if (triggerRef.current.isConnected && !triggerRef.current.disabled) {
          triggerRef.current.focus({ preventScroll: true });
        }
      }
      return true;
    },
  });

  useEffect(() => {
    if (!open) {
      return;
    }

    const refs = [triggerRef, menuRef];

    const handlePointerDown = (event: PointerEvent) => {
      if (!isMenuEventWithinRefs(event, refs)) {
        onClose();
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (!isMenuEventWithinRefs(event, refs)) {
        onClose();
      }
    };

    const handleViewportChange = () => {
      onClose();
    };

    const handlePointerMove = closeOnFarPointer
      ? (event: MouseEvent) => {
          if (isMenuEventWithinRefs(event, refs)) return;
          const surface = getFloatingMenuSurface(menuRef);
          if (
            surface &&
            getPointerDistanceFromRect(event, surface.getBoundingClientRect()) >
              TOOLBAR_MENU_POINTER_DISMISS_DISTANCE_PX * readContentUiScaleCompensation(surface)
          ) {
            (onFarPointerClose ?? onClose)();
          }
        }
      : undefined;

    return bindToolbarFloatingMenuDismissalHandlers({
      handleFocusIn,
      handlePointerDown,
      handlePointerMove,
      handleViewportChange,
    });
  }, [closeOnFarPointer, menuRef, onClose, onFarPointerClose, open, triggerRef]);
}
