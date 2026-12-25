import {
  useCallback,
  useEffect,
  useRef,
  type RefObject,
  type SetStateAction,
  type Dispatch,
} from 'react';

function activeElementFor(node: Node | null) {
  const root = node?.getRootNode();
  return root instanceof ShadowRoot ? root.activeElement : document.activeElement;
}

/** Keeps a portaled menu reachable while the pointer crosses the anchor-to-menu gap. */
export function useGuideMenuHover(
  enabled: boolean,
  disabled: boolean,
  menuRef: RefObject<HTMLDivElement | null>,
  setOpen: Dispatch<SetStateAction<boolean>>,
  delayedOpen = false
) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const enter = () => {
    if (!enabled || disabled) return;
    cancel();
    if (delayedOpen) timer.current = setTimeout(() => setOpen(true), 180);
    else setOpen(true);
  };
  const leave = () => {
    if (!enabled) return;
    cancel();
    if (!menuRef.current) return;
    timer.current = setTimeout(() => {
      const menu = menuRef.current;
      const active = activeElementFor(menu);
      if (active instanceof Node && menu?.contains(active)) return;
      setOpen(false);
    }, 180);
  };
  useEffect(() => cancel, [cancel, enabled, disabled, delayedOpen]);
  return { enter, leave, cancel };
}
