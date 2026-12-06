import { useEffect, useRef, type RefObject } from 'react';
import { getOwnedFloatingInteractionLayers, isEventWithinOwnedFloatingScope } from './ownership';
import type { FloatingFocusOwner } from './focus-owner';

export type FloatingEscapeResult = boolean | 'defer' | void;

export interface FloatingEscapeEntry {
  onEscape: (event: KeyboardEvent) => FloatingEscapeResult;
}

export interface FloatingEscapeStack {
  push: (entry: FloatingEscapeEntry) => () => void;
  size: () => number;
}

// Some IMEs send the terminating key without setting isComposing/keyCode.
const composingFloatingInputs = new WeakSet<EventTarget>();

/** Call from an owned input's composition start/end (and blur) handlers. */
export function setFloatingInputComposing(input: HTMLInputElement, composing: boolean): void {
  if (composing) composingFloatingInputs.add(input);
  else composingFloatingInputs.delete(input);
}

/** Shared by capture-phase dismissal and the input's own keyboard navigation. */
export function isFloatingCompositionKey(event?: KeyboardEvent): boolean {
  if (!event) return false;
  if (event.isComposing || event.keyCode === 229) return true;
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  return path.some((target) => target !== null && composingFloatingInputs.has(target));
}

/** Per-surface LIFO Escape stack so nested floating layers dismiss deepest-first. */
export function createFloatingEscapeStack(targetWindow?: Window | null): FloatingEscapeStack {
  const stack: FloatingEscapeEntry[] = [];
  let listeningWindow: Window | null = null;

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || stack.length === 0 || isFloatingCompositionKey(event)) return;
    if (isEditableSpinbuttonEscape(event)) return;
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      const entry = stack[index];
      if (!entry) continue;
      const handled = entry.onEscape(event);
      if (handled === false) continue;
      if (handled === 'defer') return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      return;
    }
  };

  const syncListener = () => {
    const ownerWindow = targetWindow ?? (typeof window === 'undefined' ? null : window);
    if (stack.length > 0 && !listeningWindow && ownerWindow) {
      ownerWindow.addEventListener('keydown', handleKeyDown, { capture: true });
      listeningWindow = ownerWindow;
    } else if (stack.length === 0 && listeningWindow) {
      listeningWindow.removeEventListener('keydown', handleKeyDown, { capture: true });
      listeningWindow = null;
    }
  };

  return {
    push(entry) {
      stack.push(entry);
      syncListener();
      return () => {
        const index = stack.lastIndexOf(entry);
        if (index !== -1) stack.splice(index, 1);
        syncListener();
      };
    },
    size() {
      return stack.length;
    },
  };
}

const documentEscapeStacks = new WeakMap<Document, FloatingEscapeStack>();

/** Returns the default per-document LIFO Escape stack (no cross-document global singleton). */
export function getDocumentFloatingEscapeStack(ownerDocument: Document): FloatingEscapeStack {
  let stack = documentEscapeStacks.get(ownerDocument);
  if (!stack) {
    stack = createFloatingEscapeStack(ownerDocument.defaultView);
    documentEscapeStacks.set(ownerDocument, stack);
  }
  return stack;
}

/** Preserve Escape handling for active compact numeric spinbutton editors. */
function isEditableSpinbuttonEscape(event: KeyboardEvent): boolean {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  return path.some(
    (target) =>
      target instanceof HTMLInputElement &&
      target.type === 'text' &&
      target.getAttribute('role') === 'spinbutton' &&
      Boolean(target.closest('.sniptale-inspector-numeric'))
  );
}

export interface UseFloatingLayerDismissalArgs {
  anchorEl?: HTMLElement | null;
  closeOnEscape?: boolean;
  closeOnOutside?: boolean;
  escapeStack?: FloatingEscapeStack | null;
  extraOwnedElements?: readonly (Element | null | undefined)[];
  focusOwner?: FloatingFocusOwner | null;
  isOpen: boolean;
  listenerDelayMs?: number;
  onClose: () => void;
  restoreFocusOnEscape?: boolean;
  shouldDeferEscape?: () => boolean;
  shouldIgnoreOutsideEvent?: (event: PointerEvent | MouseEvent) => boolean;
  surfaceRef: RefObject<HTMLElement | null>;
}

export interface UseFloatingEscapeLayerArgs {
  enabled: boolean;
  escapeStack?: FloatingEscapeStack | null;
  onEscape: (event: KeyboardEvent) => FloatingEscapeResult;
  ownerDocument?: Document | null;
}

/** Registers a single Escape handler on the shared per-document LIFO Escape stack. */
export function useFloatingEscapeLayer(args: UseFloatingEscapeLayerArgs): void {
  const { enabled, escapeStack = null, onEscape, ownerDocument } = args;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!enabled) return;
    const targetDocument = ownerDocument ?? (typeof document === 'undefined' ? null : document);
    if (!targetDocument) return;
    const stack = escapeStack ?? getDocumentFloatingEscapeStack(targetDocument);
    return stack.push({
      onEscape: (event) => onEscapeRef.current(event),
    });
  }, [enabled, escapeStack, ownerDocument]);
}

function hasActiveOwnedFloatingLayers(surface: HTMLElement | null): boolean {
  if (!surface) return false;
  const root = surface.getRootNode() as ParentNode;
  return getOwnedFloatingInteractionLayers(surface, root).length > 0;
}

function resolveOutsideEventTargets(
  ownerDocument: Document,
  surface: HTMLElement | null,
  anchorEl: HTMLElement | null
): EventTarget[] {
  const targets = new Set<EventTarget>([ownerDocument]);
  for (const element of [surface, anchorEl]) {
    const root = element?.getRootNode();
    if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
      targets.add(root);
    }
  }
  return [...targets];
}

function isPointerOrMouseEvent(event: Event): event is PointerEvent | MouseEvent {
  if (typeof PointerEvent !== 'undefined' && event instanceof PointerEvent) return true;
  return typeof MouseEvent !== 'undefined' && event instanceof MouseEvent;
}

function restoreEscapeFocus(
  anchorEl: HTMLElement | null,
  focusOwner: FloatingFocusOwner | null
): void {
  if (!anchorEl?.isConnected) return;
  if (focusOwner) {
    focusOwner.restoreFocus(anchorEl);
    return;
  }
  if (anchorEl instanceof HTMLButtonElement && anchorEl.disabled) return;
  anchorEl.focus({ preventScroll: true });
}

/**
 * Unified outside-pointer + Escape dismissal for floating popovers and menus.
 * Intentionally excludes cursor-distance closing and respects nested owned floating layers.
 */
export function useFloatingLayerDismissal(args: UseFloatingLayerDismissalArgs): void {
  const {
    anchorEl = null,
    closeOnEscape = true,
    closeOnOutside = true,
    escapeStack = null,
    extraOwnedElements,
    focusOwner = null,
    isOpen,
    listenerDelayMs = 0,
    onClose,
    restoreFocusOnEscape = true,
    shouldDeferEscape,
    shouldIgnoreOutsideEvent,
    surfaceRef,
  } = args;

  const latestRef = useRef({
    anchorEl,
    extraOwnedElements,
    focusOwner,
    onClose,
    restoreFocusOnEscape,
    shouldDeferEscape,
    shouldIgnoreOutsideEvent,
  });
  latestRef.current = {
    anchorEl,
    extraOwnedElements,
    focusOwner,
    onClose,
    restoreFocusOnEscape,
    shouldDeferEscape,
    shouldIgnoreOutsideEvent,
  };

  useEffect(() => {
    if (!isOpen || !closeOnOutside) return;
    const ownerDocument =
      surfaceRef.current?.ownerDocument ??
      anchorEl?.ownerDocument ??
      (typeof document === 'undefined' ? null : document);
    if (!ownerDocument) return;

    let closed = false;
    const handleOutside = (event: Event) => {
      if (closed || !isPointerOrMouseEvent(event)) return;
      const latest = latestRef.current;
      if (latest.shouldIgnoreOutsideEvent?.(event)) return;
      const extraRoots = [latest.anchorEl, ...(latest.extraOwnedElements ?? [])];
      if (isEventWithinOwnedFloatingScope(event, surfaceRef.current, extraRoots)) return;
      closed = true;
      latest.onClose();
    };

    const targets = resolveOutsideEventTargets(ownerDocument, surfaceRef.current, anchorEl);
    const bind = () => {
      for (const target of targets) {
        target.addEventListener('pointerdown', handleOutside, true);
        target.addEventListener('mousedown', handleOutside, true);
      }
    };
    const unbind = () => {
      for (const target of targets) {
        target.removeEventListener('pointerdown', handleOutside, true);
        target.removeEventListener('mousedown', handleOutside, true);
      }
    };

    if (listenerDelayMs > 0) {
      const ownerWindow = ownerDocument.defaultView ?? window;
      const timer = ownerWindow.setTimeout(bind, listenerDelayMs);
      return () => {
        ownerWindow.clearTimeout(timer);
        unbind();
      };
    }

    bind();
    return unbind;
  }, [anchorEl, closeOnOutside, isOpen, listenerDelayMs, surfaceRef]);

  useEffect(() => {
    if (!isOpen || !closeOnEscape) return;
    const ownerDocument =
      surfaceRef.current?.ownerDocument ??
      anchorEl?.ownerDocument ??
      (typeof document === 'undefined' ? null : document);
    if (!ownerDocument) return;

    const stack = escapeStack ?? getDocumentFloatingEscapeStack(ownerDocument);
    return stack.push({
      onEscape: () => {
        const latest = latestRef.current;
        if (latest.shouldDeferEscape?.() || hasActiveOwnedFloatingLayers(surfaceRef.current)) {
          return 'defer';
        }
        latest.onClose();
        if (latest.restoreFocusOnEscape) {
          restoreEscapeFocus(latest.anchorEl, latest.focusOwner);
        }
        return true;
      },
    });
  }, [anchorEl, closeOnEscape, escapeStack, isOpen, surfaceRef]);
}
