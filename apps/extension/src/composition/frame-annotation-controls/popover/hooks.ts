import {
  Fragment,
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from 'react';

import { getDocumentFloatingEscapeStack } from '@sniptale/ui/floating-interactions/dismissal';
import {
  FLOATING_FOCUS_RESTORATION_ATTRIBUTE,
  FLOATING_INPUT_MODALITY_ATTRIBUTE,
  createFloatingFocusOwner,
  type FloatingFocusOwner,
  type FloatingFocusRestoreOptions,
} from '@sniptale/ui/floating-interactions/focus-owner';
import { getOwnedFloatingInteractionLayers } from '@sniptale/ui/floating-interactions/ownership';

const FloatingFocusOwnerContext = createContext<FloatingFocusOwner | null>(null);

export function FloatingFocusOwnerProvider(props: {
  children: ReactNode;
  focusOwner: FloatingFocusOwner | null;
}) {
  return createElement(
    FloatingFocusOwnerContext.Provider,
    { value: props.focusOwner },
    props.children
  );
}

export function useFloatingFocusOwner(): FloatingFocusOwner | null {
  return useContext(FloatingFocusOwnerContext);
}

function DocumentFloatingFocusOwnerRoot(props: { children?: ReactNode }) {
  const focusOwner = useMemo(
    () =>
      createFloatingFocusOwner({
        getModalityRoot: () => (typeof document === 'undefined' ? null : document.documentElement),
      }),
    []
  );
  useEffect(() => focusOwner.bind(), [focusOwner]);
  return createElement(FloatingFocusOwnerContext.Provider, { value: focusOwner }, props.children);
}

/**
 * Provides one document-level focus/modality owner for a page shell and its portaled overlays.
 * Nested consumers reuse an existing ancestor owner without double-binding listeners.
 */
export function DocumentFloatingFocusOwnerScope(props: { children: ReactNode }) {
  const existingOwner = useFloatingFocusOwner();
  if (existingOwner) {
    return createElement(Fragment, null, props.children);
  }
  return createElement(DocumentFloatingFocusOwnerRoot, null, props.children);
}

function isPointerModalityActive(target: HTMLElement): boolean {
  const nearest = target.closest(`[${FLOATING_INPUT_MODALITY_ATTRIBUTE}]`);
  if (nearest) {
    return nearest.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE) === 'pointer';
  }
  const root = target.getRootNode();
  if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
    const hostModality = root.host?.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE);
    if (hostModality) return hostModality === 'pointer';
  }
  return (
    target.ownerDocument.documentElement?.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE) ===
    'pointer'
  );
}

export function restoreFloatingFocus(
  target: HTMLElement | null,
  focusOwner: FloatingFocusOwner | null,
  options?: FloatingFocusRestoreOptions
): boolean {
  if (!target?.isConnected) return false;
  if (focusOwner) {
    return focusOwner.restoreFocus(target, options);
  }
  if (target instanceof HTMLButtonElement && target.disabled) return false;
  const pointerMode =
    options?.mode === 'pointer' || (options?.mode === undefined && isPointerModalityActive(target));
  if (pointerMode) {
    const clear = () => {
      target.removeAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE);
      target.removeEventListener('blur', clear);
      target.removeEventListener('keydown', clear);
    };
    target.setAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE, 'pointer');
    target.focus({ preventScroll: options?.preventScroll ?? true });
    target.addEventListener('blur', clear);
    target.addEventListener('keydown', clear);
    return true;
  }
  target.removeAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE);
  target.focus({ preventScroll: options?.preventScroll ?? true });
  return true;
}

function isEventWithinAnyElement(event: Event, elements: Element[]): boolean {
  const path = event.composedPath();
  return elements.some(
    (element) =>
      path.includes(element) || (event.target instanceof Node && element.contains(event.target))
  );
}

interface PopoverSyncHookProps {
  isOpen: boolean;
  listenerDelayMs?: number;
  onClose: () => void;
  popoverRef: React.RefObject<HTMLDivElement | null>;
}

interface PopoverOutsideCloseProps extends PopoverSyncHookProps {
  shouldIgnoreOutsideEvent?: (event: MouseEvent) => boolean;
}

interface PopoverDistanceCloseProps extends PopoverSyncHookProps {
  autoCloseDistance?: number;
  checkThrottleMs?: number;
  shouldIgnoreEvent?: (event: MouseEvent) => boolean;
}

function isPopoverInteraction(event: MouseEvent, popover: HTMLElement | null): boolean {
  if (!popover) return false;
  const ownedLayers = getOwnedFloatingInteractionLayers(
    popover,
    popover.getRootNode() as ParentNode
  );
  return isEventWithinAnyElement(event, [popover, ...ownedLayers]);
}

export function usePopoverEscapeClose(
  props: Pick<PopoverSyncHookProps, 'isOpen' | 'onClose'> & {
    anchorEl?: HTMLElement | null;
    deferWhenBlocked?: boolean;
    focusOwner?: FloatingFocusOwner | null;
    popoverRef?: React.RefObject<HTMLDivElement | null>;
    restoreFocus?: boolean;
  }
) {
  const {
    anchorEl,
    deferWhenBlocked = false,
    focusOwner,
    isOpen,
    onClose,
    popoverRef,
    restoreFocus = true,
  } = props;
  const contextFocusOwner = useFloatingFocusOwner();
  const resolvedFocusOwner = focusOwner ?? contextFocusOwner;
  useEffect(() => {
    if (!isOpen && !deferWhenBlocked) return;
    const ownerDocument =
      popoverRef?.current?.ownerDocument ??
      anchorEl?.ownerDocument ??
      (typeof document === 'undefined' ? null : document);
    if (!ownerDocument) return;

    const stack = getDocumentFloatingEscapeStack(ownerDocument);
    return stack.push({
      onEscape: () => {
        if (!isOpen) return 'defer';
        const popover = popoverRef?.current;
        if (
          popover &&
          getOwnedFloatingInteractionLayers(popover, popover.getRootNode() as ParentNode).length > 0
        ) {
          return 'defer';
        }
        onClose();
        if (restoreFocus && anchorEl?.isConnected) {
          restoreFloatingFocus(anchorEl, resolvedFocusOwner);
        }
        return true;
      },
    });
  }, [anchorEl, deferWhenBlocked, isOpen, onClose, popoverRef, resolvedFocusOwner, restoreFocus]);
}

function getPointerDistanceFromElement(event: MouseEvent, element: HTMLElement): number {
  const rect = element.getBoundingClientRect();
  const closestX = Math.max(rect.left, Math.min(event.clientX, rect.right));
  const closestY = Math.max(rect.top, Math.min(event.clientY, rect.bottom));
  const dx = event.clientX - closestX;
  const dy = event.clientY - closestY;
  return Math.sqrt(dx * dx + dy * dy);
}

export function usePopoverOutsideClose(props: PopoverOutsideCloseProps) {
  const { isOpen, listenerDelayMs = 150, onClose, popoverRef, shouldIgnoreOutsideEvent } = props;

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleClickOutside = (event: MouseEvent) => {
      if (shouldIgnoreOutsideEvent?.(event)) {
        return;
      }

      if (!isPopoverInteraction(event, popoverRef.current)) {
        onClose();
      }
    };

    const timer = window.setTimeout(() => {
      document.addEventListener('mousedown', handleClickOutside);
    }, listenerDelayMs);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, listenerDelayMs, onClose, popoverRef, shouldIgnoreOutsideEvent]);
}

export function usePopoverDistanceClose(props: PopoverDistanceCloseProps) {
  const {
    autoCloseDistance = 200,
    checkThrottleMs = 200,
    isOpen,
    listenerDelayMs = 300,
    onClose,
    popoverRef,
    shouldIgnoreEvent,
  } = props;

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    let lastCheckTime = 0;

    const handleMouseMove = (event: MouseEvent) => {
      if (shouldIgnoreEvent?.(event) || isPopoverInteraction(event, popoverRef.current)) {
        return;
      }
      const now = Date.now();
      if (now - lastCheckTime < checkThrottleMs) {
        return;
      }
      lastCheckTime = now;

      const popoverElement = popoverRef.current;
      if (!popoverElement) {
        return;
      }

      if (getPointerDistanceFromElement(event, popoverElement) > autoCloseDistance) {
        onClose();
      }
    };

    const timer = window.setTimeout(() => {
      document.addEventListener('mousemove', handleMouseMove);
    }, listenerDelayMs);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousemove', handleMouseMove);
    };
  }, [
    autoCloseDistance,
    checkThrottleMs,
    isOpen,
    listenerDelayMs,
    onClose,
    popoverRef,
    shouldIgnoreEvent,
  ]);
}
