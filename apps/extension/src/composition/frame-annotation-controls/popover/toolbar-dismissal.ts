import type { RefObject } from 'react';
import { useFloatingLayerDismissal } from '@sniptale/ui/floating-interactions/dismissal';
import type { FloatingFocusOwner } from '@sniptale/ui/floating-interactions/focus-owner';
import { useFloatingFocusOwner } from './hooks';

export function useToolbarSettingsPopoverDismissal(args: {
  anchorEl: HTMLElement | null;
  enabled: boolean;
  focusOwner?: FloatingFocusOwner | null;
  onClose: () => void;
  popoverRef: RefObject<HTMLDivElement | null>;
}) {
  const contextFocusOwner = useFloatingFocusOwner();
  useFloatingLayerDismissal({
    anchorEl: args.anchorEl,
    focusOwner: args.focusOwner ?? contextFocusOwner,
    isOpen: args.enabled,
    onClose: args.onClose,
    surfaceRef: args.popoverRef,
  });
}
