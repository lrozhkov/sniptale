import { useEffect, useRef, useState, type RefObject } from 'react';

const INACTIVITY_MS = 2000;

function safeMatches(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
}

/** One fullscreen activity session; media time updates do not extend its inactivity deadline. */
function bindControlsActivity(
  container: HTMLElement,
  controls: HTMLElement,
  setVisible: (visible: boolean) => void,
  initialKeyboard = false
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hovering = safeMatches(controls, ':hover');
  let gesture = false;
  let keyboard = initialKeyboard;
  let blurringForHide = false;
  let live = true;
  const isControlsNode = (target: EventTarget | null): boolean => {
    if (!(target instanceof Node)) return false;
    if (controls.contains(target)) return true;
    const element = target instanceof Element ? target : target.parentElement;
    const floating = element?.closest('[data-floating-ui-root="true"]');
    return Boolean(floating && container.contains(floating));
  };
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const pinned = () => {
    const focused = document.activeElement;
    return (
      hovering ||
      gesture ||
      controls.querySelector('[aria-expanded="true"]') !== null ||
      (isControlsNode(focused) &&
        (keyboard || (focused instanceof Element && safeMatches(focused, ':focus-visible'))))
    );
  };
  const reveal = () => {
    if (!live) return;
    clear();
    setVisible(true);
    if (pinned()) return;
    timer = setTimeout(() => {
      timer = null;
      if (pinned()) return;
      const focused = document.activeElement;
      // Mouse-focused seek previews follow their existing blur owner when the panel disappears.
      if (focused instanceof HTMLElement && controls.contains(focused)) {
        blurringForHide = true;
        try {
          focused.blur();
        } finally {
          blurringForHide = false;
        }
      }
      clear();
      setVisible(false);
    }, INACTIVITY_MS);
  };
  const onMove = (event: PointerEvent) => {
    hovering = isControlsNode(event.target);
    reveal();
  };
  const onDown = (event: PointerEvent) => {
    keyboard = false;
    hovering = isControlsNode(event.target);
    gesture = hovering;
    reveal();
  };
  const onKey = () => {
    keyboard = true;
    reveal();
  };
  const onRelease = () => {
    if (!gesture) return;
    gesture = false;
    reveal();
  };
  const onLeave = () => {
    hovering = false;
    reveal();
  };
  const onFocusOut = (event: FocusEvent) => {
    if (blurringForHide) return;
    if (!isControlsNode(event.relatedTarget)) queueMicrotask(reveal);
  };
  const observer = new MutationObserver(reveal);
  observer.observe(controls, {
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-expanded'],
  });
  container.addEventListener('pointermove', onMove, true);
  container.addEventListener('pointerdown', onDown, true);
  container.addEventListener('pointerleave', onLeave);
  container.addEventListener('keydown', onKey, true);
  container.addEventListener('focusin', reveal);
  container.addEventListener('focusout', onFocusOut);
  window.addEventListener('pointerup', onRelease);
  window.addEventListener('pointercancel', onRelease);
  reveal();
  return () => {
    live = false;
    clear();
    observer.disconnect();
    container.removeEventListener('pointermove', onMove, true);
    container.removeEventListener('pointerdown', onDown, true);
    container.removeEventListener('pointerleave', onLeave);
    container.removeEventListener('keydown', onKey, true);
    container.removeEventListener('focusin', reveal);
    container.removeEventListener('focusout', onFocusOut);
    window.removeEventListener('pointerup', onRelease);
    window.removeEventListener('pointercancel', onRelease);
  };
}

/** Visibility is transient and resets with its source, fullscreen activation and transport availability. */
export function useVideoControlsVisibility({
  container,
  src,
  fullscreen,
  canHide,
  initialKeyboard = false,
}: {
  container: RefObject<HTMLDivElement | null>;
  src: string;
  fullscreen: boolean;
  canHide: boolean;
  initialKeyboard?: boolean;
}) {
  const controls = useRef<HTMLDivElement>(null);
  const keyboard = useRef(initialKeyboard);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const onKey = () => {
      keyboard.current = true;
    };
    const onDown = () => {
      keyboard.current = false;
    };
    node.addEventListener('keydown', onKey, true);
    node.addEventListener('pointerdown', onDown, true);
    return () => {
      node.removeEventListener('keydown', onKey, true);
      node.removeEventListener('pointerdown', onDown, true);
    };
  }, [container]);
  useEffect(() => {
    setVisible(true);
    if (!fullscreen || !canHide || !container.current || !controls.current) return;
    return bindControlsActivity(container.current, controls.current, setVisible, keyboard.current);
  }, [container, src, fullscreen, canHide]);
  return { controls, visible: !fullscreen || !canHide || visible };
}
