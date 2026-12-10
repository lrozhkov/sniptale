import { useCallback, useEffect, type RefObject } from 'react';
import { useFloatingEscapeLayer } from '@sniptale/ui/floating-interactions/dismissal';
import {
  isContentEventWithinElement,
  queryAllContentUiElements,
  queryContentUiElement,
} from '../../../platform/dom-host';

const PANEL_TOGGLE_SELECTOR = '[data-ui="content.toolbar.design-review-panel-button"]';
const MODAL_OVERLAY_SELECTOR = [
  '[role="alertdialog"]',
  '.sniptale-modal-backdrop',
  '[data-ui="content.design-review.inline-delete-confirmation"]',
].join(',');
const HIGHER_PRIORITY_TOOL_OVERLAY_SELECTOR = [
  '[data-ui="content.design-review.popover"]',
  '[data-ui="content.design-review.tool-panel"]',
  '[data-ui="content.design-review.move-hud"]',
  '[data-ui="content.design-review.checks"]',
].join(',');

function isComposingEscape(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

function isVisibleFloatingElement(element: Element): boolean {
  const view = element.ownerDocument.defaultView;
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (current.hasAttribute('hidden') || current.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    if (view) {
      const style = view.getComputedStyle(current);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
      }
    }
  }
  return true;
}

function hasVisibleOverlay(selector: string): boolean {
  return queryAllContentUiElements(selector).some(isVisibleFloatingElement);
}

function focusPanelToggle(): void {
  queueMicrotask(() => queryContentUiElement<HTMLButtonElement>(PANEL_TOGGLE_SELECTOR)?.focus());
}

export function useFeedbackPanelLifecycle(args: {
  filterOpen: boolean;
  filterRootRef: RefObject<HTMLDivElement | null>;
  filterTriggerRef: RefObject<HTMLButtonElement | null>;
  modalOpen?: boolean;
  onClose: () => void;
  searchOpen: boolean;
  onSearchClose: () => void;
  onFilterOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  const { filterOpen, filterRootRef, filterTriggerRef, onClose, onFilterOpenChange, open } = args;
  const { searchOpen, onSearchClose } = args;
  const escapeActive = open && !args.modalOpen;
  const closePanel = useCallback(() => {
    onFilterOpenChange(false);
    onSearchClose();
    onClose();
    focusPanelToggle();
  }, [onClose, onFilterOpenChange, onSearchClose]);

  const closeFilter = useCallback(
    (restoreFocus: boolean) => {
      onFilterOpenChange(false);
      if (restoreFocus) queueMicrotask(() => filterTriggerRef.current?.focus());
    },
    [filterTriggerRef, onFilterOpenChange]
  );

  // Register panel first, then nested search and filter layers so LIFO Escape dismisses deepest-first.
  useFloatingEscapeLayer({
    enabled: escapeActive,
    onEscape: (event) => {
      if (
        isComposingEscape(event) ||
        hasVisibleOverlay(MODAL_OVERLAY_SELECTOR) ||
        hasVisibleOverlay(HIGHER_PRIORITY_TOOL_OVERLAY_SELECTOR)
      ) {
        return 'defer';
      }
      closePanel();
      return true;
    },
  });

  useFloatingEscapeLayer({
    enabled: escapeActive && searchOpen,
    onEscape: (event) => {
      if (isComposingEscape(event) || hasVisibleOverlay(MODAL_OVERLAY_SELECTOR)) {
        return 'defer';
      }
      onSearchClose();
      return true;
    },
  });

  useFloatingEscapeLayer({
    enabled: escapeActive && filterOpen,
    onEscape: (event) => {
      if (isComposingEscape(event) || hasVisibleOverlay(MODAL_OVERLAY_SELECTOR)) {
        return 'defer';
      }
      closeFilter(true);
      return true;
    },
  });

  useEffect(() => {
    if (!open) {
      onFilterOpenChange(false);
      if (searchOpen) onSearchClose();
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (filterOpen && !isContentEventWithinElement(event, filterRootRef.current)) {
        closeFilter(false);
      }
    };
    const handleFocusIn = (event: FocusEvent) => {
      if (filterOpen && !isContentEventWithinElement(event, filterRootRef.current)) {
        closeFilter(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('focusin', handleFocusIn, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('focusin', handleFocusIn, true);
    };
  }, [closeFilter, filterOpen, filterRootRef, onFilterOpenChange, onSearchClose, open, searchOpen]);

  return { closePanel };
}
