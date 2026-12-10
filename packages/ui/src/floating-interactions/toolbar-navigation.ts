import { useEffect, useRef, type RefObject } from 'react';
import { FLOATING_INPUT_MODALITY_ATTRIBUTE } from './focus-owner';
import { FLOATING_INTERACTION_ROOT_ATTRIBUTE } from './target';

export type ToolbarNavigationOrientation = 'horizontal' | 'vertical';

export interface UseToolbarKeyboardNavigationOptions {
  containerRef: RefObject<HTMLElement | null>;
  enabled?: boolean;
  orientation?: ToolbarNavigationOrientation;
  itemSelector?: string;
  loop?: boolean;
  openTriggerOnArrow?: boolean;
  onOpenTriggerMenu?: (trigger: HTMLElement, event: KeyboardEvent) => void;
}

export interface UseMenuKeyboardNavigationOptions {
  containerRef: RefObject<HTMLElement | null>;
  enabled?: boolean;
  itemSelector?: string;
  loop?: boolean;
  autoFocusFirst?: boolean;
  onTabOut?: (event: KeyboardEvent) => void;
}

const DEFAULT_TOOLBAR_ITEM_SELECTOR =
  "button:not([data-toolbar-nav='ignore']),[role='button']:not([data-toolbar-nav='ignore'])";

const DEFAULT_MENU_ITEM_SELECTOR =
  "[role='menuitem'],[role='menuitemradio'],[role='menuitemcheckbox'],button.sniptale-toolbar-menu-item";

const DEFAULT_ACTIONABLE_CONTROL_SELECTOR = [
  "button:not([disabled]):not([tabindex='-1'])",
  "input:not([disabled]):not([type='hidden']):not([tabindex='-1'])",
  "select:not([disabled]):not([tabindex='-1'])",
  "textarea:not([disabled]):not([tabindex='-1'])",
  "a[href]:not([tabindex='-1'])",
  "[tabindex]:not([tabindex='-1'])",
].join(',');

const NESTED_OVERLAY_SELECTOR = [
  "[role='menu']",
  "[role='dialog']",
  "[role='listbox']",
  `[${FLOATING_INTERACTION_ROOT_ATTRIBUTE}='true']`,
].join(',');

const NATIVE_KEYBOARD_CONTROL_SELECTOR = [
  "input:not([type='button']):not([type='submit']):not([type='reset'])",
  'textarea',
  'select',
  "[contenteditable='true']",
  "[contenteditable='']",
  "[role='spinbutton']",
  "[role='slider']",
  "[role='textbox']",
  "[role='combobox']",
].join(',');

function getActiveElementInRoot(container: HTMLElement): Element | null {
  const root = container.getRootNode();
  if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
    return root.activeElement;
  }
  return container.ownerDocument.activeElement;
}

function resolveEventElement(event: KeyboardEvent): Element | null {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  for (const entry of path) {
    if (entry instanceof Element) return entry;
  }
  return event.target instanceof Element ? event.target : null;
}

function isWithinNestedOverlay(target: Element, container: HTMLElement): boolean {
  const overlay = target.closest(NESTED_OVERLAY_SELECTOR);
  return Boolean(overlay && overlay !== container && container.contains(overlay));
}

function isNativeKeyboardControl(target: Element | null, container: HTMLElement): boolean {
  if (!target) return false;
  const control = target.closest(NATIVE_KEYBOARD_CONTROL_SELECTOR);
  return Boolean(control && container.contains(control));
}

function isItemDisabledOrHidden(element: HTMLElement, container: HTMLElement): boolean {
  if (
    (element instanceof HTMLButtonElement ||
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement) &&
    element.disabled
  ) {
    return true;
  }
  if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') {
    return true;
  }
  if (element.style.display === 'none' || element.style.visibility === 'hidden') {
    return true;
  }
  const view = element.ownerDocument.defaultView;
  if (view && typeof view.getComputedStyle === 'function') {
    const style = view.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return true;
    }
  }
  const hiddenAncestor = element.closest("[hidden],[inert],[aria-hidden='true']");
  if (hiddenAncestor && (hiddenAncestor === container || container.contains(hiddenAncestor))) {
    return true;
  }
  return isWithinNestedOverlay(element, container);
}

function getNavigableItems(container: HTMLElement, itemSelector: string): HTMLElement[] {
  const candidates = container.querySelectorAll<HTMLElement>(itemSelector);
  const items: HTMLElement[] = [];
  for (const candidate of candidates) {
    if (!isItemDisabledOrHidden(candidate, container)) {
      items.push(candidate);
    }
  }
  return items;
}

/** Focuses the first navigable menu item inside `container`, returning it if found. */
export function focusFirstMenuItem(
  container: HTMLElement | null,
  itemSelector = DEFAULT_MENU_ITEM_SELECTOR
): HTMLElement | null {
  if (!container) return null;
  const first = getNavigableItems(container, itemSelector)[0] ?? null;
  first?.focus({ preventScroll: true });
  return first;
}

/** Returns enabled, visible actionable controls owned directly by `container`. */
function getActionableControls(
  container: HTMLElement,
  selector = DEFAULT_ACTIONABLE_CONTROL_SELECTOR
): HTMLElement[] {
  return getNavigableItems(container, selector);
}

/** Focuses the first visible menu item or actionable control inside `container`. */
export function focusFirstActionableControl(
  container: HTMLElement | null,
  selector = DEFAULT_ACTIONABLE_CONTROL_SELECTOR
): HTMLElement | null {
  if (!container) return null;
  const menuItem = focusFirstMenuItem(container);
  if (menuItem) return menuItem;
  const first = getActionableControls(container, selector)[0] ?? null;
  first?.focus({ preventScroll: true });
  return first;
}

/** Returns true when keyboard input modality is active on the nearest modality root. */
export function isKeyboardInputModalityActive(element: Element | null): boolean {
  if (!element) return false;
  const nearest = element.closest(`[${FLOATING_INPUT_MODALITY_ATTRIBUTE}]`);
  if (nearest) {
    return nearest.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE) === 'keyboard';
  }
  const root = element.getRootNode();
  if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
    const hostModality = root.host?.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE);
    if (hostModality) return hostModality === 'keyboard';
  }
  return (
    element.ownerDocument.documentElement?.getAttribute(FLOATING_INPUT_MODALITY_ATTRIBUTE) ===
    'keyboard'
  );
}

/** Prevents pointer mousedown from stealing focus while keeping click and Enter/Space activation intact. */
export function preventPointerFocusOnMouseDown(event: Pick<MouseEvent, 'preventDefault'>): void {
  event.preventDefault();
}

function resolveNextIndex(current: number, delta: number, length: number, loop: boolean): number {
  if (length === 0) return -1;
  if (current === -1) return delta >= 0 ? 0 : length - 1;
  const next = current + delta;
  if (loop) return (next + length) % length;
  return Math.max(0, Math.min(length - 1, next));
}

function resolveNavigableKeydownTarget(
  event: KeyboardEvent,
  container: HTMLElement
): Element | null {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return null;
  const target = resolveEventElement(event);
  if (!target || isWithinNestedOverlay(target, container)) return null;
  if (isNativeKeyboardControl(target, container)) return null;
  return target;
}

function resolveNavigableItemContext(
  container: HTMLElement,
  itemSelector: string,
  target: Element
): { currentIndex: number; items: HTMLElement[] } | null {
  const items = getNavigableItems(container, itemSelector);
  if (items.length === 0) return null;
  const activeElement = getActiveElementInRoot(container);
  const currentIndex = items.findIndex(
    (item) => item === activeElement || item === target || item.contains(target)
  );
  return { currentIndex, items };
}

function resolveDirectionalItemIndex(
  key: string,
  currentIndex: number,
  itemCount: number,
  loop: boolean,
  nextKey: string,
  prevKey: string
): number {
  if (key === nextKey) return resolveNextIndex(currentIndex, 1, itemCount, loop);
  if (key === prevKey) return resolveNextIndex(currentIndex, -1, itemCount, loop);
  if (key === 'Home') return 0;
  if (key === 'End') return itemCount - 1;
  return -1;
}

function applyRovingTabIndex(items: HTMLElement[], activeItem: HTMLElement | null): void {
  if (items.length === 0) return;
  const resolvedActive =
    (activeItem && items.includes(activeItem) ? activeItem : null) ??
    items.find(
      (item) =>
        item.getAttribute('aria-pressed') === 'true' || item.getAttribute('data-active') === 'true'
    ) ??
    items[0] ??
    null;

  for (const item of items) {
    const targetTabIndex = item === resolvedActive ? 0 : -1;
    if (item.tabIndex !== targetTabIndex) {
      item.tabIndex = targetTabIndex;
    }
  }
}

/**
 * Headless roving-tabindex navigation for `role="toolbar"` containers.
 * Preserves native `Tab`/`Shift+Tab` between toolbars and native `Enter`/`Space` activation.
 */
export function useToolbarKeyboardNavigation(options: UseToolbarKeyboardNavigationOptions): void {
  const {
    containerRef,
    enabled = true,
    orientation = 'horizontal',
    itemSelector = DEFAULT_TOOLBAR_ITEM_SELECTOR,
    loop = true,
    openTriggerOnArrow = true,
    onOpenTriggerMenu,
  } = options;

  const activeItemRef = useRef<HTMLElement | null>(null);
  const latestRef = useRef({
    itemSelector,
    loop,
    onOpenTriggerMenu,
    openTriggerOnArrow,
    orientation,
  });
  latestRef.current = {
    itemSelector,
    loop,
    onOpenTriggerMenu,
    openTriggerOnArrow,
    orientation,
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) return;

    const syncTabStops = () => {
      const items = getNavigableItems(container, latestRef.current.itemSelector);
      const activeElement = getActiveElementInRoot(container);
      const focusedItem =
        activeElement instanceof HTMLElement && items.includes(activeElement)
          ? activeElement
          : null;
      if (focusedItem) {
        activeItemRef.current = focusedItem;
      }
      applyRovingTabIndex(items, activeItemRef.current);
    };

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const items = getNavigableItems(container, latestRef.current.itemSelector);
      const matched = items.find((item) => item === target || item.contains(target)) ?? null;
      if (!matched) return;
      activeItemRef.current = matched;
      applyRovingTabIndex(items, matched);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const target = resolveNavigableKeydownTarget(event, container);
      if (!target) return;

      const latest = latestRef.current;
      const context = resolveNavigableItemContext(container, latest.itemSelector, target);
      if (!context) return;
      const { currentIndex, items } = context;
      const currentItem = currentIndex >= 0 ? items[currentIndex] : null;

      const isHorizontal = latest.orientation === 'horizontal';
      const nextKey = isHorizontal ? 'ArrowRight' : 'ArrowDown';
      const prevKey = isHorizontal ? 'ArrowLeft' : 'ArrowUp';
      const openMenuKey = isHorizontal ? 'ArrowDown' : 'ArrowRight';

      if (
        latest.openTriggerOnArrow &&
        event.key === openMenuKey &&
        currentItem &&
        currentItem.hasAttribute('aria-haspopup') &&
        currentItem.getAttribute('aria-expanded') !== 'true'
      ) {
        event.preventDefault();
        if (latest.onOpenTriggerMenu) {
          latest.onOpenTriggerMenu(currentItem, event);
        } else {
          currentItem.click();
        }
        return;
      }

      const targetIndex = resolveDirectionalItemIndex(
        event.key,
        currentIndex,
        items.length,
        latest.loop,
        nextKey,
        prevKey
      );
      const nextItem = targetIndex >= 0 ? items[targetIndex] : undefined;
      if (!nextItem) return;
      event.preventDefault();
      activeItemRef.current = nextItem;
      applyRovingTabIndex(items, nextItem);
      nextItem.focus({ preventScroll: true });
    };

    syncTabStops();
    container.addEventListener('focusin', onFocusIn);
    container.addEventListener('keydown', onKeyDown);

    const observer =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            syncTabStops();
          });
    observer?.observe(container, {
      attributes: true,
      attributeFilter: ['disabled', 'hidden', 'inert', 'aria-hidden'],
      childList: true,
      subtree: true,
    });

    return () => {
      container.removeEventListener('focusin', onFocusIn);
      container.removeEventListener('keydown', onKeyDown);
      observer?.disconnect();
    };
  }, [containerRef, enabled]);
}

/**
 * Headless vertical keyboard navigation (`ArrowDown`/`ArrowUp`/`Home`/`End`) for toolbar menus.
 * Preserves native `Enter`/`Space` button activation and yields to editable controls.
 */
export function useMenuKeyboardNavigation(options: UseMenuKeyboardNavigationOptions): void {
  const {
    containerRef,
    enabled = true,
    itemSelector = DEFAULT_MENU_ITEM_SELECTOR,
    loop = true,
    autoFocusFirst = false,
    onTabOut,
  } = options;

  const latestRef = useRef({ itemSelector, loop, onTabOut });
  latestRef.current = { itemSelector, loop, onTabOut };

  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) return;

    if (autoFocusFirst) {
      focusFirstMenuItem(container, latestRef.current.itemSelector);
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const target = resolveNavigableKeydownTarget(event, container);
      if (!target) return;

      if (event.key === 'Tab') {
        latestRef.current.onTabOut?.(event);
        return;
      }

      const latest = latestRef.current;
      const context = resolveNavigableItemContext(container, latest.itemSelector, target);
      if (!context) return;

      const targetIndex = resolveDirectionalItemIndex(
        event.key,
        context.currentIndex,
        context.items.length,
        latest.loop,
        'ArrowDown',
        'ArrowUp'
      );
      const nextItem = targetIndex >= 0 ? context.items[targetIndex] : undefined;
      if (!nextItem) return;
      event.preventDefault();
      nextItem.focus({ preventScroll: true });
    };

    container.addEventListener('keydown', onKeyDown);
    return () => {
      container.removeEventListener('keydown', onKeyDown);
    };
  }, [autoFocusFirst, containerRef, enabled]);
}
