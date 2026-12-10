import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ProductModal, ProductModalHeader } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { getOwnedFloatingInteractionLayers } from '@sniptale/ui/floating-interactions/ownership';
import { translate } from '../../platform/i18n';
import {
  settingsEditorBackdropClassName,
  settingsEditorDialogClassName,
  settingsEditorDiscardCardClassName,
  settingsEditorDiscardOverlayClassName,
  settingsEditorHostClassName,
} from './classes';
import {
  buildSettingsDrawerAnchorStyle,
  resolveSettingsDrawerMaxWidth,
  useSettingsDrawerAnchor,
} from './drawer-anchor';
import {
  containFocusInContainers,
  isElementVisible,
  resolveFocusRoot,
  resolveInitialFocusTarget,
  restoreFocusIfAvailable,
  trapTabKeyInContainers,
} from './focus-trap';

function resolveDialogRoot(marker: HTMLElement | null): HTMLElement | null {
  if (!marker || !marker.isConnected) return null;
  return (
    marker.closest<HTMLElement>('[role="dialog"], .sniptale-settings-editor-dialog') ??
    marker.parentElement
  );
}

function hasExternalTopDialog(dialogRoot: HTMLElement | null): boolean {
  const doc = dialogRoot?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  if (!doc) return false;

  const openAlerts = [...doc.querySelectorAll<HTMLElement>('[role="alertdialog"]')];
  if (
    openAlerts.some(
      (alertDialog) =>
        isElementVisible(alertDialog) && (!dialogRoot || !dialogRoot.contains(alertDialog))
    )
  ) {
    return true;
  }

  const openNativeDialogs = [...doc.querySelectorAll<HTMLElement>('dialog[open]')];
  if (
    openNativeDialogs.some(
      (nativeDialog) =>
        isElementVisible(nativeDialog) &&
        (!dialogRoot || (!nativeDialog.contains(dialogRoot) && !dialogRoot.contains(nativeDialog)))
    )
  ) {
    return true;
  }

  const visibleDialogs = [...doc.querySelectorAll<HTMLElement>('[role="dialog"]')].filter(
    (dialog) =>
      isElementVisible(dialog) &&
      (!dialogRoot || dialog === dialogRoot || !dialog.contains(dialogRoot))
  );
  if (
    dialogRoot &&
    visibleDialogs.length > 1 &&
    visibleDialogs[visibleDialogs.length - 1] !== dialogRoot
  ) {
    return true;
  }

  return false;
}

function getDialogTrapContainers(dialogRoot: HTMLElement): {
  containers: HTMLElement[];
  focusRoot: Document | ShadowRoot;
} {
  const focusRoot = resolveFocusRoot(dialogRoot);
  const ownedLayers = getOwnedFloatingInteractionLayers(dialogRoot, focusRoot).filter(
    (layer) => layer.isConnected && isElementVisible(layer)
  );
  return {
    containers: [dialogRoot, ...ownedLayers],
    focusRoot,
  };
}

function isWithinExternalFloatingPopup(
  element: Element | null,
  containers: readonly HTMLElement[]
): boolean {
  if (!element) return false;
  if (containers.some((container) => container.contains(element))) return false;
  return Boolean(
    element.closest('[data-floating-ui-root="true"], [role="listbox"], [role="menu"]')
  );
}

function hasOpenChildPopup(dialogRoot: HTMLElement | null, target: EventTarget | null): boolean {
  if (dialogRoot?.querySelector('[aria-expanded="true"][aria-haspopup]')) {
    return true;
  }
  if (
    target instanceof Element &&
    target.closest('[data-floating-ui-root="true"], [role="listbox"], [role="menu"]')
  ) {
    return true;
  }
  if (dialogRoot) {
    const ownedLayers = getOwnedFloatingInteractionLayers(
      dialogRoot,
      resolveFocusRoot(dialogRoot)
    ).filter((layer) => layer.isConnected && isElementVisible(layer));
    if (ownedLayers.length > 0) {
      return true;
    }
  }
  return hasExternalTopDialog(dialogRoot);
}

const handledEscapeEvents = new WeakSet<Event>();

export interface SettingsEditorDialogControls {
  handleEscape: () => void;
  requestClose: () => void;
}

type SettingsEditorDialogFooterPlacement = 'bottom' | 'content';

export interface SettingsEditorDialogProps {
  backdropClassName?: string;
  children: ReactNode | ((controls: SettingsEditorDialogControls) => ReactNode);
  closeDisabled?: boolean;
  closeOnBackdrop?: boolean;
  closeTitle?: string;
  controlsRef?: RefObject<SettingsEditorDialogControls | null>;
  dialogClassName?: string;
  footerPlacement?: SettingsEditorDialogFooterPlacement;
  hasUnsavedChanges?: boolean;
  headerActions?: ReactNode;
  headerCloseDisabled?: boolean;
  isOpen?: boolean;
  labelledBy?: string;
  maxHeight?: CSSProperties['maxHeight'];
  maxWidth?: CSSProperties['maxWidth'];
  onClose: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  restoreFocus?: boolean;
  role?: string;
  scrollable?: boolean;
  title?: ReactNode;
  width?: CSSProperties['width'];
}

/** Right-edge settings editor drawer that protects edited drafts during dismissal. */
export function SettingsEditorDialog({
  backdropClassName = '',
  children,
  closeDisabled = false,
  closeOnBackdrop = false,
  closeTitle,
  controlsRef,
  dialogClassName = '',
  footerPlacement = 'bottom',
  hasUnsavedChanges = false,
  headerActions,
  headerCloseDisabled,
  isOpen = true,
  labelledBy,
  maxHeight = '100dvh',
  maxWidth = 'calc(100vw - 24px)',
  onClose,
  onKeyDown,
  restoreFocus = true,
  role = 'dialog',
  scrollable = true,
  title,
  width = '520px',
}: SettingsEditorDialogProps) {
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const titleId = useId();
  const discardTitleId = useId();
  const discardMessageId = useId();
  const discardCardRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const wasConfirmingRef = useRef(false);
  const wasOpenRef = useRef(false);
  const openerRef = useRef<HTMLElement | null>(null);
  const mountMarkerRef = useRef<HTMLSpanElement | null>(null);
  const lastTabDirectionRef = useRef<'forward' | 'backward'>('forward');
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closeDisabledRef = useRef(closeDisabled);
  closeDisabledRef.current = closeDisabled;
  const hasUnsavedChangesRef = useRef(hasUnsavedChanges);
  hasUnsavedChangesRef.current = hasUnsavedChanges;
  const confirmingDiscardRef = useRef(confirmingDiscard);
  confirmingDiscardRef.current = confirmingDiscard;
  const anchor = useSettingsDrawerAnchor(isOpen, mountMarkerRef);

  // Capture the triggering element before React commits children and runs autoFocus.
  if (isOpen && !wasOpenRef.current && restoreFocus && typeof document !== 'undefined') {
    const active = document.activeElement;
    const dialogRoot = resolveDialogRoot(mountMarkerRef.current);
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      active !== document.documentElement &&
      !dialogRoot?.contains(active)
    ) {
      openerRef.current = active;
    }
  }

  useEffect(() => {
    if (!isOpen || role === 'presentation') return;
    const dialogRoot = resolveDialogRoot(mountMarkerRef.current);
    if (!dialogRoot) return;
    const previousTabIndex = dialogRoot.getAttribute('tabindex');
    dialogRoot.setAttribute('aria-modal', 'true');
    if (previousTabIndex === null) {
      dialogRoot.tabIndex = -1;
    }
    const target = resolveInitialFocusTarget(dialogRoot);
    const focusRoot = resolveFocusRoot(dialogRoot);
    if (target !== focusRoot.activeElement) {
      target.focus({ preventScroll: true });
    }
    return () => {
      dialogRoot.removeAttribute('aria-modal');
      if (previousTabIndex === null) {
        dialogRoot.removeAttribute('tabindex');
      } else {
        dialogRoot.setAttribute('tabindex', previousTabIndex);
      }
    };
  }, [isOpen, role]);

  useEffect(() => {
    if (!isOpen || !hasUnsavedChanges || closeDisabled) {
      setConfirmingDiscard(false);
      returnFocusRef.current = null;
    }
  }, [isOpen, hasUnsavedChanges, closeDisabled]);

  useEffect(() => {
    if (confirmingDiscard) {
      wasConfirmingRef.current = true;
      discardCardRef.current
        ?.querySelector<HTMLButtonElement>('[data-discard-return="true"]')
        ?.focus({ preventScroll: true });
      return;
    }
    if (wasConfirmingRef.current) {
      wasConfirmingRef.current = false;
      const previousFocus = returnFocusRef.current;
      returnFocusRef.current = null;
      if (isOpen) {
        if (!restoreFocusIfAvailable(previousFocus)) {
          const dialogRoot = resolveDialogRoot(mountMarkerRef.current);
          if (dialogRoot) {
            resolveInitialFocusTarget(dialogRoot).focus({ preventScroll: true });
          }
        }
      }
    }
  }, [confirmingDiscard, isOpen]);

  const requestClose = () => {
    if (closeDisabledRef.current) return;
    if (!hasUnsavedChangesRef.current) {
      onCloseRef.current();
      return;
    }
    if (!confirmingDiscardRef.current) {
      if (typeof document !== 'undefined') {
        const active = document.activeElement;
        const dialogRoot = resolveDialogRoot(mountMarkerRef.current);
        if (active instanceof HTMLElement && dialogRoot?.contains(active)) {
          returnFocusRef.current = active;
        }
      }
      setConfirmingDiscard(true);
    }
  };

  const handleEscape = () => {
    if (closeDisabledRef.current) return;
    if (confirmingDiscardRef.current) {
      setConfirmingDiscard(false);
      return;
    }
    const dialogRoot = resolveDialogRoot(mountMarkerRef.current);
    const activeTarget = typeof document !== 'undefined' ? document.activeElement : null;
    if (hasOpenChildPopup(dialogRoot, activeTarget)) return;
    requestClose();
  };

  const confirmDiscard = () => {
    if (closeDisabledRef.current) return;
    returnFocusRef.current = null;
    setConfirmingDiscard(false);
    onCloseRef.current();
  };

  useEffect(() => {
    if (!controlsRef) return;
    controlsRef.current = {
      handleEscape,
      requestClose,
    };
    return () => {
      controlsRef.current = null;
    };
  });

  useEffect(() => {
    if (!isOpen) return;
    const ownerDoc = mountMarkerRef.current?.ownerDocument ?? document;
    const ownerWin = ownerDoc.defaultView;
    let redirectingFocus = false;
    let pendingTabGuard = false;
    let clearTabGuardTimer: number | null = null;

    const scheduleClearTabGuard = () => {
      if (clearTabGuardTimer !== null && ownerWin) {
        ownerWin.clearTimeout(clearTabGuardTimer);
      }
      if (ownerWin) {
        clearTabGuardTimer = ownerWin.setTimeout(() => {
          pendingTabGuard = false;
          clearTabGuardTimer = null;
        }, 0);
      } else {
        pendingTabGuard = false;
      }
    };

    const handleDocumentKeyDownCapture = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing) return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;

      lastTabDirectionRef.current = event.shiftKey ? 'backward' : 'forward';
      pendingTabGuard = true;
      scheduleClearTabGuard();

      if (confirmingDiscardRef.current) {
        const discardCard = discardCardRef.current;
        if (discardCard && discardCard.isConnected) {
          trapTabKeyInContainers(event, [discardCard], discardCard, { stopPropagation: true });
        }
        return;
      }

      if (role === 'presentation') return;
      const dialogRoot = resolveDialogRoot(mountMarkerRef.current);
      if (!dialogRoot || hasExternalTopDialog(dialogRoot)) return;

      const { containers, focusRoot } = getDialogTrapContainers(dialogRoot);
      const active = focusRoot.activeElement;
      if (isWithinExternalFloatingPopup(active, containers)) {
        return;
      }

      trapTabKeyInContainers(event, containers, dialogRoot);
    };

    const handleDocumentFocusInCapture = (event: FocusEvent) => {
      if (redirectingFocus) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const shouldContainEscape = pendingTabGuard || event.relatedTarget === null;
      if (!shouldContainEscape) return;

      if (confirmingDiscardRef.current) {
        const discardCard = discardCardRef.current;
        if (discardCard && discardCard.isConnected && !discardCard.contains(target)) {
          redirectingFocus = true;
          try {
            containFocusInContainers([discardCard], discardCard, lastTabDirectionRef.current);
          } finally {
            redirectingFocus = false;
          }
        }
        return;
      }

      if (role === 'presentation') return;
      const dialogRoot = resolveDialogRoot(mountMarkerRef.current);
      if (!dialogRoot || hasExternalTopDialog(dialogRoot)) return;

      const { containers } = getDialogTrapContainers(dialogRoot);
      if (containers.some((container) => container.contains(target))) return;
      if (isWithinExternalFloatingPopup(target, containers)) return;

      redirectingFocus = true;
      try {
        containFocusInContainers(containers, dialogRoot, lastTabDirectionRef.current);
      } finally {
        redirectingFocus = false;
      }
    };

    const handleDocumentKeyDownBubble = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (role === 'presentation') return;
      if (handledEscapeEvents.has(event) || event.key !== 'Escape') {
        return;
      }
      if (closeDisabledRef.current) return;
      if (confirmingDiscardRef.current) {
        handledEscapeEvents.add(event);
        event.preventDefault();
        setConfirmingDiscard(false);
        return;
      }
      const dialogRoot = resolveDialogRoot(mountMarkerRef.current);
      if (hasOpenChildPopup(dialogRoot, event.target)) return;
      handledEscapeEvents.add(event);
      event.preventDefault();
      requestClose();
    };

    ownerDoc.addEventListener('keydown', handleDocumentKeyDownCapture, true);
    ownerDoc.addEventListener('focusin', handleDocumentFocusInCapture, true);
    ownerDoc.addEventListener('keydown', handleDocumentKeyDownBubble);
    return () => {
      if (clearTabGuardTimer !== null && ownerWin) {
        ownerWin.clearTimeout(clearTabGuardTimer);
      }
      ownerDoc.removeEventListener('keydown', handleDocumentKeyDownCapture, true);
      ownerDoc.removeEventListener('focusin', handleDocumentFocusInCapture, true);
      ownerDoc.removeEventListener('keydown', handleDocumentKeyDownBubble);
    };
  }, [isOpen, role]);

  // Keep restoreFocus cleanup after the focusin/keydown effect so focus restoration
  // never races with the capture-phase focusin escape guard during close/unmount.
  useEffect(() => {
    if (!isOpen || !restoreFocus) {
      wasOpenRef.current = false;
      return;
    }
    wasOpenRef.current = true;
    const marker = mountMarkerRef.current;
    return () => {
      if (marker && marker.isConnected) return;
      wasOpenRef.current = false;
      const opener = openerRef.current;
      openerRef.current = null;
      restoreFocusIfAvailable(opener);
    };
  }, [isOpen, restoreFocus]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (confirmingDiscard) {
      if (event.key === 'Tab') {
        if (!event.defaultPrevented) {
          const discardCard = discardCardRef.current;
          if (discardCard) {
            trapTabKeyInContainers(event, [discardCard], discardCard, { stopPropagation: true });
          }
        }
      } else if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        handledEscapeEvents.add(event.nativeEvent);
        event.preventDefault();
        event.stopPropagation();
        if (!closeDisabled) setConfirmingDiscard(false);
      }
      return;
    }
    onKeyDown?.(event);
    if (role === 'presentation' || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      if (event.defaultPrevented) {
        handledEscapeEvents.add(event.nativeEvent);
        return;
      }
      const dialogRoot = resolveDialogRoot(mountMarkerRef.current);
      if (hasOpenChildPopup(dialogRoot, event.target)) {
        return;
      }
      handledEscapeEvents.add(event.nativeEvent);
      if (!closeDisabled) {
        event.preventDefault();
        event.stopPropagation();
        requestClose();
      }
    }
  };

  if (!isOpen) {
    return null;
  }

  const resolvedDialogClassName = [settingsEditorDialogClassName, dialogClassName]
    .filter(Boolean)
    .join(' ');
  const resolvedBackdropClassName = [settingsEditorBackdropClassName, backdropClassName]
    .filter(Boolean)
    .join(' ');
  const resolvedMaxWidth = resolveSettingsDrawerMaxWidth(anchor, maxWidth);
  const resolvedMaxHeight = anchor ? `${anchor.height}px` : maxHeight;
  const anchorStyle = buildSettingsDrawerAnchorStyle(anchor, maxWidth);
  const resolvedCloseTitle = closeTitle ?? `${translate('common.actions.close')} (Escape)`;
  const hasVisibleTitle = title !== undefined && title !== null && title !== false;
  const resolvedLabelledBy =
    labelledBy ?? (role !== 'presentation' && hasVisibleTitle ? titleId : undefined);
  const resolvedHeaderTitle =
    hasVisibleTitle && resolvedLabelledBy === titleId ? <span id={titleId}>{title}</span> : title;
  const resolvedChildren =
    typeof children === 'function' ? children({ handleEscape, requestClose }) : children;

  return (
    <div
      className={settingsEditorHostClassName}
      data-ui="settings.editor-dialog.host"
      data-drawer-anchor={anchor ? 'content' : 'viewport'}
      data-footer-placement={footerPlacement}
      style={anchorStyle}
    >
      <ProductModal
        isOpen={isOpen}
        onClose={requestClose}
        closeOnBackdrop={closeOnBackdrop && !closeDisabled}
        backdropClassName={resolvedBackdropClassName}
        width={width}
        maxWidth={resolvedMaxWidth}
        maxHeight={resolvedMaxHeight}
        scrollable={scrollable}
        dialogClassName={resolvedDialogClassName}
        role={role}
        {...(resolvedLabelledBy === undefined ? {} : { labelledBy: resolvedLabelledBy })}
        onKeyDown={handleKeyDown}
      >
        {hasVisibleTitle ? (
          <ProductModalHeader
            compact
            title={resolvedHeaderTitle}
            onClose={requestClose}
            disabled={headerCloseDisabled ?? closeDisabled}
            closeTitle={resolvedCloseTitle}
            {...(headerActions === undefined ? {} : { actions: headerActions })}
          />
        ) : null}
        {resolvedChildren}
        {confirmingDiscard ? (
          <div
            className={settingsEditorDiscardOverlayClassName}
            data-ui="settings.editor-dialog.discard-confirm"
          >
            <div
              ref={discardCardRef}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={discardTitleId}
              aria-describedby={discardMessageId}
              className={settingsEditorDiscardCardClassName}
            >
              <div
                id={discardTitleId}
                className="text-[14px] leading-5 font-semibold text-[var(--sniptale-color-text-primary)]"
              >
                {translate('settings.editorDialog.discardTitle')}
              </div>
              <p
                id={discardMessageId}
                className="mt-1.5 text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]"
              >
                {translate('settings.editorDialog.discardMessage')}
              </p>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <ProductActionButton
                  type="button"
                  compact
                  tone="secondary"
                  data-discard-return="true"
                  onClick={() => setConfirmingDiscard(false)}
                >
                  {translate('settings.editorDialog.keepEditing')}
                </ProductActionButton>
                <ProductActionButton
                  type="button"
                  compact
                  tone="danger"
                  disabled={closeDisabled}
                  onClick={confirmDiscard}
                >
                  {translate('settings.editorDialog.discardAction')}
                </ProductActionButton>
              </div>
            </div>
          </div>
        ) : null}
        <span ref={mountMarkerRef} hidden aria-hidden="true" />
      </ProductModal>
    </div>
  );
}
