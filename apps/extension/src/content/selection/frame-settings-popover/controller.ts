import type {
  AppliedBorderSettings,
  BlurSettings,
  FocusSettings,
} from '../../../features/highlighter/contracts';
import { useRef } from 'react';
import { useFloatingEscapeLayer } from '@sniptale/ui/floating-interactions/dismissal';
import { getOwnedFloatingInteractionLayers } from '@sniptale/ui/floating-interactions/ownership';
import { getActiveContentFocusOwner } from '../../overlay/toolbar/state/menu-focus';
import { useContentPortalTheme } from '../interactive-frame/layout/portal';
import {
  useFrameSettingsPopoverDistanceClose,
  useFrameSettingsPopoverModeClose,
  useFrameSettingsPopoverOutsideClose,
} from './sync';
import { useFrameSettingsPopoverState } from './state';
import { usePopoverInteractionDismissal } from '../../../composition/frame-annotation-controls/popover/interaction-dismissal';

export function useFrameSettingsPopoverController(args: {
  anchorEl: HTMLElement | null;
  blurSettings?: BlurSettings;
  borderSettings?: AppliedBorderSettings;
  focusSettings?: FocusSettings;
  frameId: string;
  isOpen: boolean;
  onApplyToFrame: (settings: {
    borderSettings?: AppliedBorderSettings;
    blurSettings?: BlurSettings;
    focusSettings?: FocusSettings;
  }) => void;
  onClose: () => void;
  scope?: 'frame' | 'session';
}) {
  const portalTheme = useContentPortalTheme(args.anchorEl);
  const state = useFrameSettingsPopoverState({
    frameId: args.frameId,
    isOpen: args.isOpen,
    onApplyToFrame: args.onApplyToFrame,
    scope: args.scope ?? 'frame',
    ...(args.blurSettings === undefined ? {} : { blurSettings: args.blurSettings }),
    ...(args.borderSettings === undefined ? {} : { borderSettings: args.borderSettings }),
    ...(args.focusSettings === undefined ? {} : { focusSettings: args.focusSettings }),
  });
  const dismissal = usePopoverInteractionDismissal({
    blocked: state.catalog.editor.isOpen,
    isOpen: args.isOpen,
  });
  const popoverRef = useRef<HTMLDivElement>(null);

  useFrameSettingsPopoverOutsideClose({
    anchorEl: args.anchorEl,
    isOpen: dismissal.isDismissalEnabled,
    onClose: args.onClose,
    popoverRef,
  });
  useFrameSettingsPopoverModeClose({ isOpen: args.isOpen, onClose: args.onClose });
  useFrameSettingsPopoverDistanceClose({
    isOpen: dismissal.isDismissalEnabled && (args.scope ?? 'frame') === 'session',
    onClose: args.onClose,
    popoverRef,
  });
  useFloatingEscapeLayer({
    enabled: args.isOpen,
    ownerDocument: popoverRef.current?.ownerDocument ?? args.anchorEl?.ownerDocument ?? null,
    onEscape: () => {
      if (!dismissal.isDismissalEnabled) return 'defer';
      const popover = popoverRef.current;
      if (
        popover &&
        getOwnedFloatingInteractionLayers(popover, popover.getRootNode() as ParentNode).length > 0
      ) {
        return 'defer';
      }
      const focusOwner = getActiveContentFocusOwner();
      const snapshot = focusOwner?.snapshot() ?? null;
      args.onClose();
      if (focusOwner) {
        if (snapshot && snapshot.trigger === args.anchorEl) {
          focusOwner.restoreFocus(args.anchorEl, {
            mode: snapshot.keyboard ? 'keyboard' : 'pointer',
          });
        } else {
          focusOwner.restoreFocus(args.anchorEl);
        }
      } else if (args.anchorEl?.isConnected) {
        args.anchorEl.focus({ preventScroll: true });
      }
      return true;
    },
  });

  return {
    catalog: state.catalog,
    handlers: state.handlers,
    settings: state.settings,
    surface: {
      onFloatingInteractionChange: dismissal.onFloatingInteractionChange,
      popoverRef,
      portalTheme,
    },
  };
}
