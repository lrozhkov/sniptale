import { useLayoutEffect } from 'react';

const beforeNavigation = 'sniptale-before-navigation';

/** A local draft stays with its mounted owner until the user applies or dismisses it. */
export function useStandaloneNavigationBlock(blocked: boolean | (() => boolean)) {
  useLayoutEffect(() => {
    if (import.meta.env.MODE !== 'standalone' || !blocked) return;
    const block = (event: Event) => {
      if (blocked === true || blocked()) event.preventDefault();
    };
    window.addEventListener(beforeNavigation, block);
    return () => window.removeEventListener(beforeNavigation, block);
  }, [blocked]);
}

export function canNavigateStandalone() {
  // A focused control can still hold a local value committed only on blur.
  if (document.activeElement?.matches('input,textarea,[contenteditable="true"]')) return false;
  return window.dispatchEvent(new Event(beforeNavigation, { cancelable: true }));
}
