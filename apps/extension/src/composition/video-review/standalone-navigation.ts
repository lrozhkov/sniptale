import { useLayoutEffect } from 'react';

const changed = 'sniptale-navigation-changed';
const beforeNavigation = 'sniptale-before-navigation';

/** A local draft stays with its mounted owner until the user applies or dismisses it. */
export function useStandaloneNavigationBlock(blocked: boolean | (() => boolean)) {
  useLayoutEffect(() => {
    if (import.meta.env.MODE !== 'standalone' || !blocked) return;
    const block = (event: Event) => {
      if (blocked === true || blocked()) event.preventDefault();
    };
    window.addEventListener(beforeNavigation, block);
    window.dispatchEvent(new Event(changed));
    return () => {
      window.removeEventListener(beforeNavigation, block);
      window.dispatchEvent(new Event(changed));
    };
  }, [blocked]);
}

export function canNavigateStandalone() {
  // A focused control can still hold a local value committed only on blur.
  if (document.activeElement?.matches('input,textarea,[contenteditable="true"]')) return false;
  return window.dispatchEvent(new Event(beforeNavigation, { cancelable: true }));
}

/** Coalesce hook cleanup and setup so a render never briefly releases an active veto. */
export function observeNavigation(mark: (blocked: boolean) => void) {
  let previous = false;
  let pending = false;
  let live = true;
  function publish(force = false) {
    if (!live) return;
    const blocked = !canNavigateStandalone();
    if (force || previous !== blocked) mark(blocked);
    previous = blocked;
  }
  const resume = () => publish(true);
  function schedule() {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      publish();
    });
  }
  const events = [changed, 'focusin', 'focusout', 'input'];
  for (const event of events) window.addEventListener(event, schedule, true);
  window.addEventListener('sniptale-project-resumed', resume);
  publish();
  return () => {
    live = false;
    for (const event of events) window.removeEventListener(event, schedule, true);
    window.removeEventListener('sniptale-project-resumed', resume);
    if (previous) mark(false);
  };
}
