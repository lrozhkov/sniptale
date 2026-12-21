import { isComposedEventWithinElement } from '@sniptale/ui/dom-events';
import type { RefObject } from 'react';

/** Captures outside presses and Escape while a portaled timeline menu is open. */
export function watchReviewTimelineMenu(
  root: RefObject<HTMLElement | null>,
  menu: RefObject<HTMLElement | null>,
  close: (restoreFocus: boolean) => void,
  navigate: (event: KeyboardEvent) => void
) {
  const pointer = (event: PointerEvent) => {
    if (
      !isComposedEventWithinElement(event, root.current) &&
      !isComposedEventWithinElement(event, menu.current)
    ) {
      close(false);
    }
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else {
      navigate(event);
    }
  };
  document.addEventListener('pointerdown', pointer, true);
  document.addEventListener('keydown', key, true);
  return () => {
    document.removeEventListener('pointerdown', pointer, true);
    document.removeEventListener('keydown', key, true);
  };
}
