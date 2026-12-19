import type { RefObject } from 'react';
import { useGlassSelectDismiss } from './dismiss';
import { useGlassSelectLayout, type GlassSelectPlacement } from './layout';

interface GlassSelectOverlayOptions {
  portal: boolean;
  isOpen: boolean;
  setIsOpen: (value: boolean | ((current: boolean) => boolean)) => void;
  containerRef: RefObject<HTMLDivElement | null>;
  menuRef: RefObject<HTMLDivElement | null>;
  placement?: GlassSelectPlacement;
  menuWidth?: number;
  onEscapeDismiss?: () => void;
}

export function useGlassSelectOverlay({
  portal,
  isOpen,
  setIsOpen,
  containerRef,
  menuRef,
  placement,
  menuWidth,
  onEscapeDismiss,
}: GlassSelectOverlayOptions) {
  useGlassSelectDismiss({
    isOpen,
    setIsOpen: (value) => setIsOpen(value),
    containerRef,
    menuRef,
    ...(onEscapeDismiss === undefined ? {} : { onEscapeDismiss }),
  });

  const { menuPosition, portalStyle } = useGlassSelectLayout({
    portal,
    isOpen,
    containerRef,
    menuRef,
    ...(placement === undefined ? {} : { placement }),
    ...(menuWidth === undefined ? {} : { menuWidth }),
  });

  return {
    menuPosition,
    portalStyle,
  };
}
