import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type KeyboardEventHandler,
  type ReactNode,
} from 'react';
import { ProductModal, ProductModalBody, ProductModalHeader } from '@sniptale/ui/product-modal';
import { translate } from '../../../platform/i18n';

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), ' +
  'textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

interface GalleryModalFrameProps {
  title: ReactNode;
  description: string;
  maxWidth: string;
  panelClassName?: string;
  onClose: () => void;
  closeDisabled?: boolean;
  labelledBy?: string;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  children: ReactNode;
}

function resolveFocusReturnTarget(): HTMLElement | null {
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active !== document.body &&
    !active.closest('[role="menu"]')
  ) {
    return active;
  }
  return document.querySelector<HTMLElement>('[data-ui="gallery.header.storage"] > button');
}

export function GalleryModalFrame(props: GalleryModalFrameProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fallbackTitleId = useId();
  const titleId = props.labelledBy ?? fallbackTitleId;
  const closeLabel = translate('common.actions.close');

  useEffect(() => {
    const closeButton =
      containerRef.current?.querySelector<HTMLButtonElement>('.sniptale-modal-close');
    if (closeButton) {
      closeButton.setAttribute('aria-label', closeLabel);
    }
  }, [closeLabel]);

  useEffect(() => {
    const dialog = containerRef.current?.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const focusReturn = resolveFocusReturnTarget();
    dialog.setAttribute('aria-modal', 'true');
    dialog.tabIndex = -1;
    if (!dialog.contains(document.activeElement)) {
      const body = dialog.querySelector<HTMLElement>('.sniptale-modal-body-sm');
      const initialTarget =
        body?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ??
        dialog.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ??
        dialog;
      initialTarget.focus({ preventScroll: true });
    }
    return () => {
      const active = document.activeElement;
      const focusStillInsideOrLost = !active || active === document.body || dialog.contains(active);
      if (focusStillInsideOrLost && focusReturn?.isConnected) {
        focusReturn.focus({ preventScroll: true });
      }
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    props.onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') {
      if (event.nativeEvent.isComposing || event.repeat || props.closeDisabled) return;
      event.preventDefault();
      event.stopPropagation();
      props.onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
    );
    const first = controls[0];
    const last = controls.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  };

  return (
    <div ref={containerRef} style={{ display: 'contents' }}>
      <ProductModal
        onClose={props.onClose}
        closeOnBackdrop={!props.closeDisabled}
        labelledBy={titleId}
        onKeyDown={handleKeyDown}
        maxWidth={`min(${props.maxWidth}, 95vw)`}
        maxHeight="calc(100dvh - 32px)"
        scrollable
        dialogClassName={[
          'sniptale-compact-workspace gallery-library-modal flex min-h-0 flex-col overflow-hidden',
          props.panelClassName,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <ProductModalHeader
          compact
          title={props.labelledBy ? props.title : <span id={titleId}>{props.title}</span>}
          onClose={props.onClose}
          disabled={Boolean(props.closeDisabled)}
          closeTitle={closeLabel}
        />
        <ProductModalBody
          compact
          className="sniptale-modal-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain !gap-0 !pt-0 !pb-0"
        >
          <p className="text-[13px] leading-5 font-normal text-[var(--sniptale-color-text-secondary)]">
            {props.description}
          </p>
          {props.children}
        </ProductModalBody>
      </ProductModal>
    </div>
  );
}
