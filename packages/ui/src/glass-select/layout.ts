import type { CSSProperties, RefObject } from 'react';
import { useCallback, useLayoutEffect, useState } from 'react';

import { resolveParameterMenuLeft } from '../compact-inspector-controls/select-helpers';

export type GlassSelectPlacement = 'auto' | 'top' | 'bottom';

const VIEWPORT_PADDING = 8;
const MENU_OFFSET = 8;
const FALLBACK_MENU_HEIGHT = 200;

interface GlassSelectLayoutOptions {
  portal: boolean;
  isOpen: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  menuRef: RefObject<HTMLDivElement | null>;
  placement?: GlassSelectPlacement;
  menuWidth?: number;
  avoidTriggerOverlap?: boolean;
}

function getNextMenuPosition(
  containerRect: DOMRect,
  menuHeight: number,
  placement: GlassSelectPlacement
): 'bottom' | 'top' {
  if (placement === 'bottom') {
    return 'bottom';
  }
  if (placement === 'top') {
    return 'top';
  }
  const spaceBelow = window.innerHeight - containerRect.bottom;
  const spaceAbove = containerRect.top;
  return spaceBelow < menuHeight + MENU_OFFSET + VIEWPORT_PADDING && spaceAbove > spaceBelow
    ? 'top'
    : 'bottom';
}

function measureMenuHeight(menu: HTMLDivElement): number {
  const rectHeight = menu.getBoundingClientRect().height;
  if (Number.isFinite(rectHeight) && rectHeight > 0) {
    return rectHeight;
  }
  if (Number.isFinite(menu.offsetHeight) && menu.offsetHeight > 0) {
    return menu.offsetHeight;
  }
  return FALLBACK_MENU_HEIGHT;
}

function measureMenuWidth(menu: HTMLDivElement): number {
  const rectWidth = menu.getBoundingClientRect().width;
  if (Number.isFinite(rectWidth) && rectWidth > 0) {
    return rectWidth;
  }
  if (Number.isFinite(menu.offsetWidth) && menu.offsetWidth > 0) {
    return menu.offsetWidth;
  }
  return 0;
}

function resolveTopOffset(containerRect: DOMRect, menuHeight: number): number {
  const maxTop = window.innerHeight - menuHeight - VIEWPORT_PADDING;
  return Math.max(VIEWPORT_PADDING, Math.min(containerRect.top - menuHeight - MENU_OFFSET, maxTop));
}

function resolvePortalWidth(
  containerRect: DOMRect,
  placement: GlassSelectPlacement,
  preferredWidth: number | undefined,
  maxViewportWidth: number
): number {
  if (preferredWidth !== undefined) {
    return Math.min(preferredWidth, maxViewportWidth);
  }
  return placement === 'top'
    ? Math.min(containerRect.width, maxViewportWidth)
    : containerRect.width;
}

function preparePortalMenuForMeasurement(menu: HTMLDivElement, width: number): void {
  if (menu.style.position !== 'fixed') {
    menu.style.position = 'fixed';
  }
  if (Number.isFinite(width) && width >= 0) {
    const nextWidth = `${width}px`;
    if (menu.style.width !== nextWidth) {
      menu.style.width = nextWidth;
    }
  }
}

function useGlassSelectWindowListeners(
  isOpen: boolean,
  updateMenuLayout: () => void,
  observedMenu: RefObject<HTMLDivElement | null>,
  observedContainer: RefObject<HTMLDivElement | null>,
  observeSize: boolean
) {
  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }

    updateMenuLayout();

    const handleWindowChange = () => updateMenuLayout();
    window.addEventListener('resize', handleWindowChange);
    window.addEventListener('scroll', handleWindowChange, true);
    const observer =
      observeSize && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(updateMenuLayout)
        : null;
    if (observedMenu.current) observer?.observe(observedMenu.current);
    if (observedContainer.current) observer?.observe(observedContainer.current);

    return () => {
      window.removeEventListener('resize', handleWindowChange);
      window.removeEventListener('scroll', handleWindowChange, true);
      observer?.disconnect();
    };
  }, [isOpen, updateMenuLayout, observedMenu, observedContainer, observeSize]);
}

export function useGlassSelectLayout({
  portal,
  isOpen,
  containerRef,
  menuRef,
  placement = 'auto',
  avoidTriggerOverlap = false,
  menuWidth,
}: GlassSelectLayoutOptions) {
  const preferredWidth =
    menuWidth !== undefined && Number.isFinite(menuWidth) && menuWidth > 0 ? menuWidth : undefined;
  const [menuPosition, setMenuPosition] = useState<'bottom' | 'top'>(
    placement === 'top' ? 'top' : 'bottom'
  );
  const [portalStyle, setPortalStyle] = useState<CSSProperties>({});

  const updatePortalStyle = useCallback(
    (
      containerRect: DOMRect,
      width: number,
      maxViewportWidth: number,
      menuHeight: number,
      measuredMenuWidth: number,
      parameterLeft: number | undefined,
      nextPosition: 'bottom' | 'top'
    ) => {
      if (!portal) {
        return;
      }

      const shouldClampHorizontal =
        parameterLeft !== undefined || preferredWidth !== undefined || placement === 'top';
      const horizontalExtent = Math.min(Math.max(width, measuredMenuWidth), maxViewportWidth);
      let left = shouldClampHorizontal
        ? Math.max(
            VIEWPORT_PADDING,
            Math.min(
              parameterLeft ?? containerRect.left,
              window.innerWidth - horizontalExtent - VIEWPORT_PADDING
            )
          )
        : containerRect.left;
      let top =
        placement === 'bottom'
          ? containerRect.bottom + MENU_OFFSET
          : nextPosition === 'top'
            ? resolveTopOffset(containerRect, menuHeight)
            : Math.min(
                window.innerHeight - menuHeight - VIEWPORT_PADDING,
                containerRect.bottom + MENU_OFFSET
              );

      // If the menu cannot fit above or below, keep its trigger reachable beside it.
      if (
        avoidTriggerOverlap &&
        top < containerRect.bottom &&
        top + menuHeight > containerRect.top
      ) {
        const rightSide = containerRect.right + MENU_OFFSET;
        const leftSide = containerRect.left - MENU_OFFSET - horizontalExtent;
        if (rightSide + horizontalExtent <= window.innerWidth - VIEWPORT_PADDING) left = rightSide;
        else if (leftSide >= VIEWPORT_PADDING) left = leftSide;
        top = Math.max(
          VIEWPORT_PADDING,
          Math.min(containerRect.top, window.innerHeight - menuHeight - VIEWPORT_PADDING)
        );
      }

      const nextStyle: CSSProperties = {
        position: 'fixed',
        left,
        top,
        width,
        zIndex: 80,
      };
      if (avoidTriggerOverlap) {
        const x = Math.max(0, Math.min(width, containerRect.left + containerRect.width / 2 - left));
        const y = Math.max(
          0,
          Math.min(menuHeight, containerRect.top + containerRect.height / 2 - top)
        );
        nextStyle.transformOrigin = `${x}px ${y}px`;
      }
      setPortalStyle((current) =>
        current.position === nextStyle.position &&
        current.left === nextStyle.left &&
        current.top === nextStyle.top &&
        current.width === nextStyle.width &&
        current.transformOrigin === nextStyle.transformOrigin &&
        current.zIndex === nextStyle.zIndex
          ? current
          : nextStyle
      );
    },
    [avoidTriggerOverlap, placement, portal, preferredWidth]
  );

  const updateMenuLayout = useCallback(() => {
    if (!containerRef.current || !menuRef.current) {
      return;
    }

    const containerRect = containerRef.current.getBoundingClientRect();
    const maxViewportWidth = Math.max(0, window.innerWidth - VIEWPORT_PADDING * 2);
    const parameterLeft =
      portal && preferredWidth === undefined
        ? resolveParameterMenuLeft(
            containerRef.current.closest('[data-compact-select-menu-bounds]'),
            containerRect
          )
        : undefined;
    const width = resolvePortalWidth(
      containerRect,
      placement,
      parameterLeft === undefined ? preferredWidth : containerRect.right - parameterLeft,
      maxViewportWidth
    );

    if (portal) {
      preparePortalMenuForMeasurement(menuRef.current, width);
    }

    const menuHeight = measureMenuHeight(menuRef.current);
    const measuredMenuWidth = measureMenuWidth(menuRef.current);
    const nextPosition = getNextMenuPosition(containerRect, menuHeight, placement);

    setMenuPosition(nextPosition);
    updatePortalStyle(
      containerRect,
      width,
      maxViewportWidth,
      menuHeight,
      measuredMenuWidth,
      parameterLeft,
      nextPosition
    );
  }, [containerRef, menuRef, placement, portal, preferredWidth, updatePortalStyle]);

  useGlassSelectWindowListeners(isOpen, updateMenuLayout, menuRef, containerRef, portal);

  return {
    menuPosition,
    portalStyle,
  };
}
