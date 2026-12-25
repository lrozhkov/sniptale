import type { FocusEvent, KeyboardEvent, MouseEvent } from 'react';

function getGuideMenuButtons(menu: HTMLElement | null): HTMLButtonElement[] {
  return [...(menu?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
}

/** Moves keyboard focus to the first or last enabled button inside a portaled guide menu. */
export function focusGuideMenuEdge(menu: HTMLElement | null, edge: 'first' | 'last'): void {
  const buttons = getGuideMenuButtons(menu);
  const target = edge === 'last' ? buttons.at(-1) : buttons[0];
  target?.focus({ preventScroll: true });
}

/** Closes a portaled menu when focus leaves both its anchor container and menu surface. */
export function handleGuideMenuBlur(
  event: FocusEvent,
  container: HTMLElement | null,
  menu: HTMLElement | null,
  onClose: () => void,
  isOpen = true
): void {
  if (!isOpen) return;
  const next = event.relatedTarget;
  if (next instanceof Node && (container?.contains(next) || menu?.contains(next))) return;
  onClose();
}

/** Keeps focus from leaving the menu when clicking non-button chrome inside it. */
export function handleGuideMenuMouseDown(event: MouseEvent): void {
  if (event.target instanceof Element && !event.target.closest('button:not(:disabled)')) {
    event.preventDefault();
  }
}

/** Handles Escape, Tab, Home, End, and arrow roving inside a portaled guide menu. */
export function handleGuideMenuKeyDown(
  event: KeyboardEvent,
  options: {
    menu: HTMLElement | null;
    orientation: 'vertical' | 'both';
    matchCurrent?: 'activeElement' | 'target';
    focusOptions?: FocusOptions;
    onEscape: () => void;
    onTab: () => void;
  }
): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    options.onEscape();
    return;
  }
  if (event.key === 'Tab') {
    if (options.menu) options.menu.hidden = true;
    options.onTab();
    return;
  }
  const buttons = getGuideMenuButtons(options.menu);
  if (!buttons.length) return;
  if (event.key === 'Home') {
    event.preventDefault();
    event.stopPropagation();
    buttons[0]?.focus(options.focusOptions);
    return;
  }
  if (event.key === 'End') {
    event.preventDefault();
    event.stopPropagation();
    buttons.at(-1)?.focus(options.focusOptions);
    return;
  }
  const forward =
    event.key === 'ArrowDown' || (options.orientation === 'both' && event.key === 'ArrowRight');
  const backward =
    event.key === 'ArrowUp' || (options.orientation === 'both' && event.key === 'ArrowLeft');
  if (!forward && !backward) return;
  event.preventDefault();
  event.stopPropagation();
  const active = options.matchCurrent === 'target' ? event.target : document.activeElement;
  const current = buttons.findIndex((button) => button === active);
  const next =
    current === -1
      ? forward
        ? 0
        : buttons.length - 1
      : (current + (forward ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.focus(options.focusOptions);
}
