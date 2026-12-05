import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useFloatingEscapeLayer } from '@sniptale/ui/floating-interactions/dismissal';
import type { FloatingFocusOwner } from '@sniptale/ui/floating-interactions/focus-owner';
import { getContentEventTargetElement, resolveContentShadowRoot } from '../../../platform/dom-host';
import {
  createToolbarMenuFocusOwner,
  focusOpenContentMenu,
  getContentFocusEventTargets,
  resolveExpandedContentToolbarTrigger,
  resolveOpenContentMenuSurface,
} from './menu-focus';

export type ToolbarPopoverMenu =
  | 'quick-actions'
  | 'auto-blur'
  | 'annotations-export'
  | 'capture'
  | 'full-page'
  | 'visible-page'
  | 'frame-style'
  | 'future-callout'
  | 'future-step-badge'
  | 'mode'
  | 'recording-auto-hide'
  | 'recording-camera'
  | 'recording-microphone'
  | 'recording-quality'
  | 'recording-spotlight'
  | 'reset-confirm'
  | 'settings'
  | 'timer'
  | 'viewport';
export type ToolbarCapturePopoverMenu = Extract<
  ToolbarPopoverMenu,
  'capture' | 'timer' | 'viewport'
>;

export interface ToolbarMenuState {
  activeMenuType: ToolbarPopoverMenu | null;
  focusOwner: FloatingFocusOwner;
  showCaptureMenu: boolean;
  showTimerMenu: boolean;
  viewportMenuOpen: boolean;
  closeMenu: (menu: ToolbarPopoverMenu) => void;
  closeMenus: (except?: ToolbarPopoverMenu | null) => void;
  setActiveMenuType: (menu: ToolbarPopoverMenu | null) => void;
  setShowCaptureMenu: (next: boolean) => void;
  setShowTimerMenu: (next: boolean) => void;
  setViewportMenuOpen: (next: boolean) => void;
  toggleMenu: (menu: ToolbarPopoverMenu) => void;
}

interface UseToolbarMenuStateOptions {
  enabled?: boolean;
}

export function useToolbarMenuState(options?: UseToolbarMenuStateOptions): ToolbarMenuState {
  const enabled = options?.enabled ?? true;
  const [activeMenuType, setMenuState] = useState<ToolbarPopoverMenu | null>(null);
  const activeMenuTypeRef = useRef(activeMenuType);
  const focusOwnerRef = useRef<FloatingFocusOwner | null>(null);
  if (!focusOwnerRef.current) focusOwnerRef.current = createToolbarMenuFocusOwner();
  const focusOwner = focusOwnerRef.current;
  const pendingRestore = useRef<ReturnType<typeof focusOwner.snapshot>>(null);
  const pendingFallbackTrigger = useRef<HTMLButtonElement | null>(null);
  const previousMenuRef = useRef<ToolbarPopoverMenu | null>(null);

  const setActiveMenuType = useCallback(
    (next: ToolbarPopoverMenu | null) => {
      activeMenuTypeRef.current = next;
      focusOwner.setActiveLayer(next);
      setMenuState(next);
    },
    [focusOwner]
  );

  useEffect(() => (enabled ? focusOwner.bind() : undefined), [enabled, focusOwner]);

  useEffect(() => {
    const previousMenu = previousMenuRef.current;
    previousMenuRef.current = activeMenuType;
    if (
      !enabled ||
      !activeMenuType ||
      activeMenuType === previousMenu ||
      !focusOwner.isKeyboardNavigation()
    ) {
      return;
    }
    if (focusOpenContentMenu()) return;
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
    const frameId = window.requestAnimationFrame(() => {
      if (activeMenuTypeRef.current === activeMenuType && focusOwner.isKeyboardNavigation()) {
        focusOpenContentMenu();
      }
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [activeMenuType, enabled, focusOwner]);

  useEffect(() => {
    if (!enabled || !activeMenuType) return;
    const targets = getContentFocusEventTargets();
    const onKeyDown = (event: Event) => {
      if (
        !(event instanceof KeyboardEvent) ||
        event.defaultPrevented ||
        event.key !== 'Tab' ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      const trigger = focusOwner.snapshot()?.trigger ?? resolveExpandedContentToolbarTrigger();
      if (!trigger) return;
      const shadowRoot = resolveContentShadowRoot();
      const activeElement = shadowRoot?.activeElement ?? document.activeElement;
      const targetButton =
        getContentEventTargetElement(event)?.closest<HTMLButtonElement>('button.sniptale-btn');
      if (activeElement !== trigger && targetButton !== trigger) return;
      const surface = resolveOpenContentMenuSurface();
      if (!surface || surface.contains(trigger)) return;
      if (focusOpenContentMenu()) {
        event.preventDefault();
      }
    };
    for (const target of targets) {
      target.addEventListener('keydown', onKeyDown, true);
    }
    return () => {
      for (const target of targets) {
        target.removeEventListener('keydown', onKeyDown, true);
      }
    };
  }, [activeMenuType, enabled, focusOwner]);

  useLayoutEffect(() => {
    const snapshot = pendingRestore.current;
    const fallbackTrigger = pendingFallbackTrigger.current;
    pendingRestore.current = null;
    pendingFallbackTrigger.current = null;
    if (snapshot) {
      focusOwner.restore(snapshot);
    } else if (fallbackTrigger) {
      focusOwner.restoreFocus(fallbackTrigger);
    }
  });

  useFloatingEscapeLayer({
    enabled,
    onEscape: () => {
      const menu = activeMenuTypeRef.current;
      if (menu === null) {
        return false;
      }

      const snapshot = focusOwner.snapshot();
      const fallbackTrigger = snapshot ? null : resolveExpandedContentToolbarTrigger();
      setActiveMenuType(null);
      pendingRestore.current = snapshot;
      pendingFallbackTrigger.current = fallbackTrigger;
      return true;
    },
  });

  const closeMenu = useCallback(
    (menu: ToolbarPopoverMenu) => {
      if (activeMenuTypeRef.current === menu) setActiveMenuType(null);
    },
    [setActiveMenuType]
  );
  const closeMenus = useCallback(
    (except: ToolbarPopoverMenu | null = null) => {
      setActiveMenuType(except);
    },
    [setActiveMenuType]
  );
  const toggleMenu = useCallback(
    (menu: ToolbarPopoverMenu) => {
      setActiveMenuType(activeMenuTypeRef.current === menu ? null : menu);
    },
    [setActiveMenuType]
  );
  const setShowCaptureMenu = useCallback(
    (next: boolean) => {
      if (next || activeMenuTypeRef.current === 'capture')
        setActiveMenuType(next ? 'capture' : null);
    },
    [setActiveMenuType]
  );
  const setShowTimerMenu = useCallback(
    (next: boolean) => {
      if (next || activeMenuTypeRef.current === 'timer') setActiveMenuType(next ? 'timer' : null);
    },
    [setActiveMenuType]
  );
  const setViewportMenuOpen = useCallback(
    (next: boolean) => {
      if (next || activeMenuTypeRef.current === 'viewport')
        setActiveMenuType(next ? 'viewport' : null);
    },
    [setActiveMenuType]
  );

  return {
    activeMenuType,
    focusOwner,
    showCaptureMenu: activeMenuType === 'capture',
    showTimerMenu: activeMenuType === 'timer',
    viewportMenuOpen: activeMenuType === 'viewport',
    closeMenu,
    closeMenus,
    setActiveMenuType,
    setShowCaptureMenu,
    setShowTimerMenu,
    setViewportMenuOpen,
    toggleMenu,
  };
}
