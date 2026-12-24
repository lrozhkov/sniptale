import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ContentPopoverAdapter } from '@sniptale/ui/content-popover-adapter';
import { useFloatingLayerDismissal } from '@sniptale/ui/floating-interactions/dismissal';
import { isEventWithinOwnedFloatingScope } from '@sniptale/ui/floating-interactions/ownership';
import { ProductDropdownDivider } from '@sniptale/ui/product-menus/dropdown';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  restoreFloatingFocus,
  useFloatingFocusOwner,
} from '../../../composition/frame-annotation-controls/popover/hooks';
import { useFloatingPositionRefresh } from './position-refresh';

function useAnchoredPopoverPosition(anchorEl: HTMLElement | null, width: number): CSSProperties {
  useFloatingPositionRefresh(anchorEl);
  if (!anchorEl) {
    return { left: 0, pointerEvents: 'none', position: 'fixed', top: 0, visibility: 'hidden' };
  }
  const margin = 12;
  const gap = 6;
  const resolvedWidth = Math.min(width, window.innerWidth - margin * 2);
  const anchor = anchorEl.getBoundingClientRect();
  const toolbarBottom = anchorEl.closest('.sniptale-toolbar-root')?.getBoundingClientRect().bottom;
  const left = Math.max(
    margin,
    Math.min(
      anchor.left + anchor.width / 2 - resolvedWidth / 2,
      window.innerWidth - resolvedWidth - margin
    )
  );
  const above = anchor.top > window.innerHeight / 2;
  return {
    left,
    position: 'fixed',
    top: above ? anchor.top - gap : Math.max(anchor.bottom, toolbarBottom ?? anchor.bottom) + gap,
    ...(above ? { transform: 'translateY(-100%)' } : {}),
    width: resolvedWidth,
    zIndex: 2147483647,
  };
}

export function useAnchoredDialogLifecycle(args: {
  anchorEl: HTMLElement | null;
  initialFocusSelector: string;
  onClose: () => void;
  popoverRef: React.RefObject<HTMLDivElement | null>;
}) {
  const { anchorEl, initialFocusSelector, popoverRef } = args;
  const focusOwner = useFloatingFocusOwner();
  const onCloseRef = useRef(args.onClose);
  onCloseRef.current = args.onClose;
  const closedByOutsideRef = useRef(false);

  useFloatingLayerDismissal({
    anchorEl,
    closeOnEscape: true,
    closeOnOutside: true,
    focusOwner,
    isOpen: true,
    onClose: () => onCloseRef.current(),
    restoreFocusOnEscape: true,
    shouldIgnoreOutsideEvent: (event) => {
      if (!isEventWithinOwnedFloatingScope(event, popoverRef.current, [anchorEl])) {
        closedByOutsideRef.current = true;
      }
      return false;
    },
    surfaceRef: popoverRef,
  });

  useEffect(() => {
    closedByOutsideRef.current = false;
    const ownerDocument = anchorEl?.ownerDocument ?? document;
    const initialTarget = popoverRef.current?.querySelector<HTMLElement>(initialFocusSelector);
    if (initialTarget) {
      restoreFloatingFocus(initialTarget, focusOwner);
    }
    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !popoverRef.current) return;
      const focusableSelector = [
        'button:not([disabled])',
        'input:not([disabled])',
        'select:not([disabled])',
        'textarea:not([disabled])',
        '[tabindex]:not([tabindex="-1"])',
      ].join(', ');
      const focusable = [
        ...popoverRef.current.querySelectorAll<HTMLElement>(focusableSelector),
      ].filter((element) => !element.hasAttribute('hidden'));
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && ownerDocument.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && ownerDocument.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    ownerDocument.addEventListener('keydown', trapTab);
    return () => {
      ownerDocument.removeEventListener('keydown', trapTab);
      if (!closedByOutsideRef.current && anchorEl?.isConnected) {
        restoreFloatingFocus(anchorEl, focusOwner);
      }
    };
  }, [anchorEl, focusOwner, initialFocusSelector, popoverRef]);
}

export function EditorAnchoredConfirmPopover(props: {
  anchorEl: HTMLElement | null;
  cancelText: ReactNode;
  confirmText: ReactNode;
  dataUi: string;
  message: ReactNode;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
  title: ReactNode;
}) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const style = useAnchoredPopoverPosition(props.anchorEl, 320);
  useAnchoredDialogLifecycle({
    anchorEl: props.anchorEl,
    initialFocusSelector: '[data-cancel-action="true"]',
    onClose: props.onCancel,
    popoverRef,
  });

  const confirm = async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    try {
      await props.onConfirm();
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  return (
    <ContentPopoverAdapter
      anchorEl={props.anchorEl}
      className="sniptale-compact-workspace sniptale-image-workspace
        sniptale-content-popover--compact !rounded-[4px] !w-[320px]"
      dataUi={props.dataUi}
      isOpen
      popoverRef={popoverRef}
      style={style}
    >
      <div role="alertdialog" aria-labelledby={`${props.dataUi}.title`} className="space-y-3 p-2">
        <div>
          <div
            id={`${props.dataUi}.title`}
            className="text-sm font-semibold text-[var(--sniptale-color-text-primary)]"
          >
            {props.title}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--sniptale-color-text-muted)]">
            {props.message}
          </p>
        </div>
        <div className="flex justify-end gap-2">
          <ProductActionButton
            compact
            tone="secondary"
            data-cancel-action="true"
            disabled={pending}
            onClick={props.onCancel}
          >
            {props.cancelText}
          </ProductActionButton>
          <ProductActionButton
            compact
            tone="danger"
            disabled={pending}
            onClick={() => void confirm()}
            data-confirm-action="true"
          >
            {props.confirmText}
          </ProductActionButton>
        </div>
      </div>
    </ContentPopoverAdapter>
  );
}

export function EditorAnchoredHistoryChoices(props: {
  anchorEl: HTMLElement | null;
  canReturnToStart: boolean;
  dataUi: string;
  onClose: () => void;
  onRestoreOriginal: () => void;
  onReturnToStart: () => void;
  restoreDescription: string;
  restoreLabel: string;
  returnDescription: string;
  returnLabel: string;
  title: string;
}) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const style = useAnchoredPopoverPosition(props.anchorEl, 320);
  useAnchoredDialogLifecycle({
    anchorEl: props.anchorEl,
    initialFocusSelector: props.canReturnToStart
      ? '[data-history-start="true"]'
      : '[data-history-original="true"]',
    onClose: props.onClose,
    popoverRef,
  });
  const rowClass = [
    'w-full cursor-pointer rounded-[4px] px-2 py-2 text-left',
    'hover:bg-[var(--sniptale-color-surface-hover)]',
    'focus-visible:outline focus-visible:outline-2',
    'focus-visible:outline-[var(--sniptale-color-focus-ring)]',
    'data-[focus-restoration=pointer]:!outline-none',
    'disabled:cursor-not-allowed disabled:opacity-50',
  ].join(' ');
  return (
    <ContentPopoverAdapter
      anchorEl={props.anchorEl}
      className="sniptale-compact-workspace sniptale-image-workspace
        sniptale-content-popover--compact !rounded-[4px] !w-[320px]"
      dataUi={props.dataUi}
      isOpen
      popoverRef={popoverRef}
      style={style}
    >
      <div role="dialog" aria-labelledby={`${props.dataUi}.title`} className="p-1">
        <div
          id={`${props.dataUi}.title`}
          className="px-3 py-2 text-sm font-semibold text-[var(--sniptale-color-text-primary)]"
        >
          {props.title}
        </div>
        <ProductActionButton
          compact
          tone="secondary"
          className={`${rowClass} !h-auto !justify-start !whitespace-normal`}
          data-command-layout="multiline"
          data-history-start="true"
          disabled={!props.canReturnToStart}
          onClick={props.onReturnToStart}
        >
          <span className="block text-left">
            <span className="block text-[13px] text-[var(--sniptale-color-text-primary)]">
              {props.returnLabel}
            </span>
            <span className="mt-0.5 block text-xs leading-relaxed text-[var(--sniptale-color-text-muted)]">
              {props.returnDescription}
            </span>
          </span>
        </ProductActionButton>
        <ProductDropdownDivider />
        <ProductActionButton
          compact
          tone="secondary"
          className={`${rowClass} !h-auto !justify-start !whitespace-normal`}
          data-command-layout="multiline"
          data-history-original="true"
          onClick={props.onRestoreOriginal}
        >
          <span className="block text-left">
            <span className="block text-[13px] text-[var(--sniptale-color-danger)]">
              {props.restoreLabel}
            </span>
            <span className="mt-0.5 block text-xs leading-relaxed text-[var(--sniptale-color-text-muted)]">
              {props.restoreDescription}
            </span>
          </span>
        </ProductActionButton>
      </div>
    </ContentPopoverAdapter>
  );
}

export function EditorAnchoredAlert(props: {
  anchorEl: HTMLElement | null;
  children: ReactNode;
  dataUi: string;
}) {
  return (
    <ContentPopoverAdapter
      anchorEl={props.anchorEl}
      className="sniptale-compact-workspace sniptale-image-workspace
        sniptale-content-popover--compact !rounded-[4px] !w-[min(300px,calc(100vw-24px))]"
      dataUi={props.dataUi}
      isOpen
      style={useAnchoredPopoverPosition(props.anchorEl, 300)}
    >
      <div role="alert" className="p-1 text-xs leading-relaxed text-[var(--sniptale-color-danger)]">
        {props.children}
      </div>
    </ContentPopoverAdapter>
  );
}
