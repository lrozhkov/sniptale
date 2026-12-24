import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

function placeMenu(menu: HTMLElement, trigger: HTMLElement) {
  const box = trigger.getBoundingClientRect();
  const gap = 6;
  const below = window.innerHeight - box.bottom - gap;
  const above = box.top - gap;
  const height = menu.offsetHeight;
  const flip = below < height && above > below;
  menu.style.left = `${Math.max(gap, box.right - menu.offsetWidth)}px`;
  menu.style.top = `${flip ? Math.max(gap, above - height) : box.bottom + gap}px`;
  menu.style.maxHeight = `${Math.max(0, (flip ? above : below) - gap)}px`;
}

export function useSettingsCollectionActionMenuInteraction(props: {
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const { onOpenChange, open } = props;

  const change = useRef(onOpenChange);
  useLayoutEffect(() => {
    change.current = onOpenChange;
  }, [onOpenChange]);

  function closeAndRestoreFocus() {
    change.current(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    const menu = rootRef.current?.querySelector<HTMLElement>('[role="menu"]');
    const trigger = triggerRef.current;
    if (!open || !menu || !trigger) return;
    if (menu.isConnected && typeof menu.showPopover === 'function') {
      menu.popover = 'manual';
      menu.showPopover();
    }
    placeMenu(menu, trigger);
    (menu.querySelector<HTMLElement>('button:enabled') ?? menu).focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      closeAndRestoreFocus();
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeAndRestoreFocus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    document.addEventListener('scroll', outside, true);
    window.addEventListener('resize', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', outside);
      if (menu.isConnected) menu.hidePopover?.();
    };
  }, [open]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const { key } = event;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')
    );
    const index = items.findIndex((item) => item === document.activeElement);
    const next = index + (key === 'ArrowDown' ? 1 : -1);
    items.at(key === 'Home' ? 0 : key === 'End' ? -1 : next % items.length)?.focus();
  }

  return {
    closeAndRestoreFocus,
    rootRef,
    triggerRef,
    onKeyDown,
    onBlur(event: React.FocusEvent<HTMLDivElement>) {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
        return;
      change.current(false);
    },
  };
}
