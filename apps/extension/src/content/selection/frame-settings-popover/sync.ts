import { isComposedEventWithinElement } from '@sniptale/ui/dom-events';
import { useEffect } from 'react';
import type { RefObject } from 'react';
import {
  getContentEventTargetElement,
  isContentEventWithinAnyElement,
  queryAllContentUiElements,
} from '../../platform/dom-host';
import { getOwnedFloatingInteractionLayers } from '@sniptale/ui/floating-interactions/ownership';
import { addHighlighterModeChangedListener } from '../../platform/page-context/mode-events';
import { usePopoverOutsideClose } from '../../../composition/frame-annotation-controls/popover/hooks';

function isClickInsideAnyToolbar(event: MouseEvent) {
  const targetEl = getContentEventTargetElement(event);
  if (!targetEl) {
    return false;
  }

  if (targetEl.closest('.sniptale-action-toolbar')) {
    return true;
  }

  return isContentEventWithinAnyElement(
    event,
    queryAllContentUiElements('.sniptale-action-toolbar')
  );
}

function isFramePopoverInteraction(event: MouseEvent) {
  const popovers = queryAllContentUiElements('.sniptale-frame-settings-popover');
  const ownedLayers = popovers.flatMap((popover) =>
    getOwnedFloatingInteractionLayers(popover, popover.getRootNode() as ParentNode)
  );
  return isContentEventWithinAnyElement(event, [...popovers, ...ownedLayers]);
}

export function useFrameSettingsPopoverOutsideClose(args: {
  anchorEl?: HTMLElement | null;
  isOpen: boolean;
  onClose: () => void;
  popoverRef: RefObject<HTMLDivElement | null>;
}) {
  usePopoverOutsideClose({
    ...args,
    shouldIgnoreOutsideEvent: (event) =>
      isComposedEventWithinElement(event, args.anchorEl ?? null) ||
      isClickInsideAnyToolbar(event) ||
      isFramePopoverInteraction(event),
  });
}

export function useFrameSettingsPopoverModeClose(args: { isOpen: boolean; onClose: () => void }) {
  const { isOpen, onClose } = args;

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    return addHighlighterModeChangedListener(({ enabled }) => {
      if (!enabled) {
        onClose();
      }
    });
  }, [isOpen, onClose]);
}

/** Kept as a no-op compatibility export; distance-based auto-close is intentionally removed. */
export function useFrameSettingsPopoverDistanceClose(_args: {
  isOpen: boolean;
  onClose: () => void;
  popoverRef: RefObject<HTMLDivElement | null>;
}) {
  // Intentionally disabled: moving the pointer away from the popover must not dismiss it.
}
