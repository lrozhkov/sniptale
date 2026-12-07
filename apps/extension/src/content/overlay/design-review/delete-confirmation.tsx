import { useId, useLayoutEffect, useRef } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useFloatingEscapeLayer } from '@sniptale/ui/floating-interactions/dismissal';
import { translate } from '../../../platform/i18n';
import { isTrustedDomEvent } from '../../platform/trusted-events';
import { isBridgedMouseEvent } from '../../platform/trusted-events/synthetic-mouse';
import { getActiveContentFocusOwner } from '../toolbar/state/menu-focus';

export function restoreFeedbackFocus(element: HTMLElement | null) {
  const focusOwner = getActiveContentFocusOwner();
  if (focusOwner) focusOwner.restoreFocus(element);
  else element?.focus({ preventScroll: true });
}

/** A bounded, non-modal confirmation owned by the specific feedback action. */
export function InlineFeedbackDeleteConfirmation(props: {
  marker?: number | undefined;
  compact?: boolean;
  disabled?: boolean;
  onCancel(): void;
  onConfirm(): void;
}) {
  const labelId = useId();
  const descriptionId = useId();
  const groupRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    restoreFeedbackFocus(
      groupRef.current?.querySelector<HTMLButtonElement>(
        '[data-ui="content.design-review.inline-delete-cancel"]'
      ) ?? null
    );
  }, []);
  useFloatingEscapeLayer({
    enabled: true,
    onEscape: () => {
      props.onCancel();
      return true;
    },
  });
  const label =
    props.marker === undefined
      ? translate('content.designReview.deleteConfirmTitle')
      : translate('content.designReview.deleteConfirmMarker').replace(
          '{number}',
          String(props.marker)
        );
  return (
    <div
      ref={groupRef}
      data-ui="content.design-review.inline-delete-confirmation"
      role="group"
      aria-labelledby={labelId}
      aria-describedby={descriptionId}
      className={[
        'min-w-0 rounded-[6px] px-2 text-xs',
        props.compact ? 'flex w-full items-center gap-1' : 'grid gap-1.5 px-3 pb-2.5',
      ].join(' ')}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="min-w-0 flex-1">
        <p id={labelId} className="font-medium text-[var(--sniptale-color-text-primary)]">
          {label}
        </p>
        <p
          id={descriptionId}
          className={
            props.compact ? 'sr-only' : 'text-[var(--sniptale-color-text-secondary)] leading-4'
          }
        >
          {translate('content.designReview.deleteConfirmBody')}
        </p>
      </div>
      <div className="flex shrink-0 justify-end gap-1">
        <ProductActionButton
          compact
          tone="secondary"
          data-ui="content.design-review.inline-delete-cancel"
          onClick={props.onCancel}
        >
          {translate('content.designReview.cancel')}
        </ProductActionButton>
        <ProductActionButton
          compact
          tone="danger"
          disabled={props.disabled}
          data-ui="content.design-review.inline-delete-confirm"
          onClick={(event) => {
            if (isTrustedDomEvent(event.nativeEvent) || isBridgedMouseEvent(event.nativeEvent))
              props.onConfirm();
          }}
        >
          {translate('content.designReview.delete')}
        </ProductActionButton>
      </div>
    </div>
  );
}
