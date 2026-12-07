import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { ArrowLeft, ChevronsDownUp, ChevronsUpDown, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { getDocumentFloatingEscapeStack } from '@sniptale/ui/floating-interactions/dismissal';
import type { FloatingFocusOwner } from '@sniptale/ui/floating-interactions/focus-owner';
import {
  FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE,
  FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE,
  getOwnedFloatingInteractionLayers,
} from '@sniptale/ui/floating-interactions/ownership';
import { ProductToolbarMenuGroupLabel } from '@sniptale/ui/product-menus/toolbar';
import type { SettingsPopoverHeightAction } from './header';
import { restoreFloatingFocus, useFloatingFocusOwner } from './hooks';

const SHEET_FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const PARENT_POPOVER_SELECTOR = '.sniptale-callout-settings-popover, .sniptale-content-popover';
const noop = () => undefined;

function getActiveElementInRoot(element: HTMLElement): Element | null {
  const root = element.getRootNode();
  if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
    return root.activeElement;
  }
  return element.ownerDocument.activeElement;
}

function getSheetFocusableElements(sheet: HTMLElement): HTMLElement[] {
  return [...sheet.querySelectorAll<HTMLElement>(SHEET_FOCUSABLE_SELECTOR)].filter((el) => {
    if (el.hidden || el.inert || el.tabIndex < 0) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    return el.closest('[hidden], [inert]') === null;
  });
}

function markObscuredParentContentInert(
  sheet: HTMLElement,
  parentPopover: HTMLElement | null
): () => void {
  const containerRoot = parentPopover ?? sheet.closest<HTMLElement>(PARENT_POPOVER_SELECTOR);
  if (!containerRoot || !containerRoot.contains(sheet)) return noop;

  const obscured: Array<{
    element: HTMLElement;
    prevAriaHidden: string | null;
    prevInert: boolean;
  }> = [];

  let current: HTMLElement | null = sheet;
  while (current && current !== containerRoot) {
    const parent: HTMLElement | null = current.parentElement;
    if (!parent) break;
    for (const child of Array.from(parent.children)) {
      if (child === current || !(child instanceof HTMLElement)) continue;
      if (child.hasAttribute(FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE)) continue;
      obscured.push({
        element: child,
        prevAriaHidden: child.getAttribute('aria-hidden'),
        prevInert: child.inert || child.hasAttribute('inert'),
      });
      child.inert = true;
      child.setAttribute('inert', '');
      child.setAttribute('aria-hidden', 'true');
    }
    current = parent;
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const item of obscured) {
      item.element.inert = item.prevInert;
      if (!item.prevInert) {
        item.element.removeAttribute('inert');
      }
      if (item.prevAriaHidden === null) {
        item.element.removeAttribute('aria-hidden');
      } else {
        item.element.setAttribute('aria-hidden', item.prevAriaHidden);
      }
    }
  };
}

type AnchoredSecondarySheetLayout = { mode: 'inline' };

interface ResolveAnchoredSecondarySheetLayoutInput {
  gap?: number;
  horizontalBounds?: { minLeft: number; maxRight: number };
  margin?: number;
  maxHeight?: number;
  minSideSpace?: number;
  parentRect: Pick<DOMRect, 'bottom' | 'height' | 'left' | 'right' | 'top' | 'width'>;
  preferredWidth?: number;
  stretched?: boolean;
  uiScale?: number;
  verticalBounds?: { minTop: number; maxBottom: number };
  viewportHeight: number;
  viewportWidth: number;
}

/**
 * Secondary editors always open in-place inside the parent annotation popover surface
 * (never as a separate floating or side-aligned card).
 */
export function resolveAnchoredSecondarySheetLayout(
  _input?: ResolveAnchoredSecondarySheetLayoutInput
): AnchoredSecondarySheetLayout {
  return { mode: 'inline' };
}

interface AnchoredSecondarySheetProps {
  /** Label for the back button returning to the parent popover view. */
  backLabel: string;
  children: ReactNode;
  closeLabel: string;
  dataUi?: string;
  focusOwner?: FloatingFocusOwner | null;
  /** Optional parent popover height stretch/restore action kept accessible in the sheet header. */
  heightAction?: SettingsPopoverHeightAction;
  isOpen: boolean;
  onClose: () => void;
  /** Optional notification for parent popovers tracking nested floating layers. */
  onNestedLayerChange?: ((open: boolean) => void) | undefined;
  parentPopoverRef: RefObject<HTMLElement | null>;
  portalTarget?: Element | DocumentFragment | null | undefined;
  preferredWidth?: number;
  /** Element to restore keyboard focus to when closed via Escape. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Retained for call-site compatibility; back button is always shown for in-place drill-in. */
  showBackButton?: boolean;
  title: string;
}

function useSecondarySheetFocusContainment(args: {
  focusOwner: FloatingFocusOwner | null;
  isOpen: boolean;
  parentPopoverRef: RefObject<HTMLElement | null>;
  previousFocusRef: RefObject<HTMLElement | null>;
  releaseInertRef: RefObject<() => void>;
  sheetRef: RefObject<HTMLDivElement | null>;
}) {
  const { focusOwner, isOpen, parentPopoverRef, previousFocusRef, releaseInertRef, sheetRef } =
    args;

  useLayoutEffect(() => {
    if (!isOpen) return;
    const sheetEl = sheetRef.current;
    if (!sheetEl) return;

    const activeBeforeOpen = getActiveElementInRoot(sheetEl);
    previousFocusRef.current =
      activeBeforeOpen instanceof HTMLElement && !sheetEl.contains(activeBeforeOpen)
        ? activeBeforeOpen
        : null;

    const releaseInert = markObscuredParentContentInert(sheetEl, parentPopoverRef.current);
    releaseInertRef.current = releaseInert;

    const currentActive = getActiveElementInRoot(sheetEl);
    if (!currentActive || !sheetEl.contains(currentActive)) {
      const initialTarget = getSheetFocusableElements(sheetEl)[0] ?? sheetEl;
      restoreFloatingFocus(initialTarget, focusOwner);
    }

    const ownerWindow = sheetEl.ownerDocument.defaultView ?? window;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      if (
        getOwnedFloatingInteractionLayers(sheetEl, sheetEl.getRootNode() as ParentNode).length > 0
      ) {
        return;
      }
      const focusables = getSheetFocusableElements(sheetEl);
      event.preventDefault();
      event.stopPropagation();
      if (focusables.length === 0) {
        sheetEl.focus({ preventScroll: true });
        return;
      }
      const active = getActiveElementInRoot(sheetEl);
      const currentIndex = active instanceof HTMLElement ? focusables.indexOf(active) : -1;
      const nextIndex =
        currentIndex === -1
          ? event.shiftKey
            ? focusables.length - 1
            : 0
          : (currentIndex + (event.shiftKey ? -1 : 1) + focusables.length) % focusables.length;
      focusables[nextIndex]?.focus({ preventScroll: true });
    };

    ownerWindow.addEventListener('keydown', handleKeyDown, true);
    return () => {
      ownerWindow.removeEventListener('keydown', handleKeyDown, true);
      releaseInert();
      if (releaseInertRef.current === releaseInert) {
        releaseInertRef.current = noop;
      }
    };
  }, [focusOwner, isOpen, parentPopoverRef, previousFocusRef, releaseInertRef, sheetRef]);
}

/**
 * In-place sliding secondary editor sheet inside the active annotation popover surface.
 * Retains parent popover dimensions, live state/undo, and deepest-first LIFO Escape dismissal.
 */
export function AnchoredSecondarySheet(props: AnchoredSecondarySheetProps) {
  const {
    backLabel,
    children,
    closeLabel,
    dataUi = 'shared.annotation-secondary-sheet',
    focusOwner,
    heightAction,
    isOpen,
    onClose,
    onNestedLayerChange,
    parentPopoverRef,
    returnFocusRef,
    title,
  } = props;

  const contextFocusOwner = useFloatingFocusOwner();
  const resolvedFocusOwner = focusOwner ?? contextFocusOwner;
  const sheetOwnerId = useId();
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const releaseInertRef = useRef<() => void>(noop);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const dismissSheet = useCallback(() => {
    releaseInertRef.current();
    onCloseRef.current();
    const returnFocusEl = returnFocusRef?.current ?? previousFocusRef.current;
    if (returnFocusEl?.isConnected) {
      restoreFloatingFocus(returnFocusEl, resolvedFocusOwner);
    }
  }, [resolvedFocusOwner, returnFocusRef]);

  useEffect(() => {
    if (!isOpen) return;
    onNestedLayerChange?.(true);
    return () => {
      onNestedLayerChange?.(false);
    };
  }, [isOpen, onNestedLayerChange]);

  useSecondarySheetFocusContainment({
    focusOwner: resolvedFocusOwner,
    isOpen,
    parentPopoverRef,
    previousFocusRef,
    releaseInertRef,
    sheetRef,
  });

  useEffect(() => {
    if (!isOpen) return;
    const ownerDocument =
      sheetRef.current?.ownerDocument ??
      parentPopoverRef.current?.ownerDocument ??
      (typeof document === 'undefined' ? null : document);
    if (!ownerDocument) return;

    const stack = getDocumentFloatingEscapeStack(ownerDocument);
    return stack.push({
      onEscape: () => {
        const sheetEl = sheetRef.current;
        if (
          sheetEl &&
          getOwnedFloatingInteractionLayers(sheetEl, sheetEl.getRootNode() as ParentNode).length > 0
        ) {
          return 'defer';
        }
        dismissSheet();
        return true;
      },
    });
  }, [dismissSheet, isOpen, parentPopoverRef]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      ref={sheetRef}
      aria-label={title}
      aria-modal="true"
      className="sniptale-annotation-secondary-sheet sniptale-annotation-secondary-sheet--inline"
      data-sheet-mode="inline"
      data-ui={dataUi}
      role="dialog"
      tabIndex={-1}
      {...{ [FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE]: sheetOwnerId }}
    >
      <div
        className="sniptale-settings-popover-header sniptale-annotation-secondary-sheet-header"
        data-ui={`${dataUi}.header`}
      >
        <div className="sniptale-settings-popover-heading">
          <ContentToolbarButton
            aria-label={backLabel}
            className="sniptale-settings-popover-icon-action sniptale-settings-popover-back-action"
            data-settings-action="secondary-sheet-back"
            onClick={dismissSheet}
            size="compact"
            title={backLabel}
            tone="utility"
            type="button"
          >
            <ArrowLeft aria-hidden="true" size={16} />
          </ContentToolbarButton>
          <ProductToolbarMenuGroupLabel>
            <span>{title}</span>
          </ProductToolbarMenuGroupLabel>
        </div>
        <div className="sniptale-settings-popover-header-actions">
          {heightAction?.canStretch ? (
            <ContentToolbarButton
              aria-label={
                heightAction.isStretched ? heightAction.restoreLabel : heightAction.expandLabel
              }
              aria-pressed={heightAction.isStretched}
              className="sniptale-settings-popover-icon-action sniptale-settings-popover-height-action"
              data-settings-action="toggle-height"
              onClick={heightAction.onToggle}
              size="compact"
              title={
                heightAction.isStretched ? heightAction.restoreLabel : heightAction.expandLabel
              }
              tone="utility"
              type="button"
            >
              {heightAction.isStretched ? (
                <ChevronsDownUp aria-hidden="true" size={16} />
              ) : (
                <ChevronsUpDown aria-hidden="true" size={16} />
              )}
            </ContentToolbarButton>
          ) : null}
          <ContentToolbarButton
            aria-label={closeLabel}
            className="sniptale-dismiss-button sniptale-settings-popover-icon-action"
            data-settings-action="secondary-sheet-close"
            onClick={dismissSheet}
            size="compact"
            title={closeLabel}
            tone="utility"
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </ContentToolbarButton>
        </div>
      </div>
      <div
        className="sniptale-popover-scroll-body sniptale-annotation-secondary-sheet-body"
        data-annotation-scroll-owner="true"
        data-ui={`${dataUi}.body`}
      >
        {children}
      </div>
    </div>
  );
}
