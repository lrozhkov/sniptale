import { useCallback, useRef, type AriaAttributes, type AriaRole, type ForwardedRef } from 'react';
import {
  useToolbarKeyboardNavigation,
  type ToolbarNavigationOrientation,
  type UseToolbarKeyboardNavigationOptions,
} from './toolbar-navigation';

export type ToolbarSurfaceKeyboardNavigationOptions = Omit<
  UseToolbarKeyboardNavigationOptions,
  'containerRef' | 'enabled'
>;

export function useToolbarSurfaceKeyboardNavigation({
  ariaOrientation,
  keyboardNavigation = false,
  ref,
  role,
}: {
  ariaOrientation?: AriaAttributes['aria-orientation'];
  keyboardNavigation?: boolean | ToolbarSurfaceKeyboardNavigationOptions | undefined;
  ref: ForwardedRef<HTMLDivElement>;
  role?: AriaRole | undefined;
}) {
  const nodeRef = useRef<HTMLDivElement | null>(null);
  const setNode = useCallback(
    (node: HTMLDivElement | null) => {
      nodeRef.current = node;
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref]
  );

  const keyboardConfig = typeof keyboardNavigation === 'object' ? keyboardNavigation : null;
  const keyboardEnabled = Boolean(keyboardNavigation);
  const resolvedOrientation: ToolbarNavigationOrientation =
    keyboardConfig?.orientation ?? (ariaOrientation === 'vertical' ? 'vertical' : 'horizontal');

  useToolbarKeyboardNavigation({
    containerRef: nodeRef,
    enabled: keyboardEnabled,
    orientation: resolvedOrientation,
    ...(keyboardConfig?.itemSelector === undefined
      ? {}
      : { itemSelector: keyboardConfig.itemSelector }),
    ...(keyboardConfig?.loop === undefined ? {} : { loop: keyboardConfig.loop }),
    ...(keyboardConfig?.openTriggerOnArrow === undefined
      ? {}
      : { openTriggerOnArrow: keyboardConfig.openTriggerOnArrow }),
    ...(keyboardConfig?.onOpenTriggerMenu === undefined
      ? {}
      : { onOpenTriggerMenu: keyboardConfig.onOpenTriggerMenu }),
  });

  return {
    ariaOrientation: ariaOrientation ?? (keyboardEnabled ? resolvedOrientation : undefined),
    role: role ?? (keyboardEnabled ? 'toolbar' : undefined),
    setNode,
  };
}
