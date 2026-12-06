import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFloatingSurfaceWheelContainment } from '@sniptale/ui/floating-interactions/wheel';
import { translate } from '../../../../platform/i18n';
import type { DesignReviewActions, DesignReviewViewState } from '../types';
import { DesignReviewActionMenu } from './action-menu';
import { PageStyleCommentField } from './comment';
import { useDesignReviewPopoverDrag } from './drag';
import { DesignReviewElementBar } from './element-bar';
import { describeDesignReviewElement } from './element-label';
import {
  DESIGN_REVIEW_POPOVER_VIEWPORT_GAP,
  readDesignReviewPopoverTargetRect,
  resolveDesignReviewPopoverPosition,
  useDesignReviewPopoverMetrics,
} from './position';
import { ensureContentUiMountTarget, useContentUiScale } from '../../../platform/dom-host';

const DELETE_CONFIRM_DIALOG_CLASS = [
  'sniptale-design-review-focus-layer sniptale-compact-workspace',
  '!bg-[rgb(from_var(--sniptale-color-surface-panel)_r_g_b_/_1)]',
  '[&_.sniptale-modal-header-sm]:!border-b-0 [&_.sniptale-modal-header-sm]:!bg-transparent',
  '[&_.sniptale-modal-header-sm]:!pb-2 [&_.sniptale-modal-body-sm]:!py-2',
  '[&_.sniptale-modal-footer-sm]:!border-t-0 [&_.sniptale-modal-footer-sm]:!bg-transparent',
].join(' ');

function useDesignReviewPopoverViewModel(props: {
  deleteError?: boolean;
  open: boolean;
  state: DesignReviewViewState;
}) {
  const [deleteRequested, setDeleteRequested] = useState(false);
  const popoverRef = useRef<HTMLElement | null>(null);
  const containedPopoverRef = useFloatingSurfaceWheelContainment(popoverRef);
  const previousSelectionRef = useRef<Element | null>(null);
  const selectionElement = props.state.selection?.element ?? null;
  const uiScale = useContentUiScale();
  const active = Boolean(props.open && props.state.anchor && props.state.selection);
  const metrics = useDesignReviewPopoverMetrics({
    active,
    elementRef: popoverRef,
    measurementKey: [
      props.state.selection?.domPath ?? '',
      props.state.comment.marker ?? '',
      props.deleteError ? '1' : '0',
    ].join(':'),
    uiScale,
  });
  const anchor = props.state.anchor
    ? { x: props.state.anchor.x / uiScale, y: props.state.anchor.y / uiScale }
    : null;
  const basePosition = resolveDesignReviewPopoverPosition(
    anchor ?? {
      x: DESIGN_REVIEW_POPOVER_VIEWPORT_GAP,
      y: DESIGN_REVIEW_POPOVER_VIEWPORT_GAP,
    },
    readDesignReviewPopoverTargetRect(selectionElement, uiScale),
    false,
    metrics
  );
  const drag = useDesignReviewPopoverDrag({
    active,
    basePosition,
    geometryKey: metrics?.height ?? 0,
    popoverRef,
    resetKey: selectionElement,
    uiScale,
  });

  useEffect(() => {
    if (!props.open) {
      setDeleteRequested(false);
      return;
    }
    if (previousSelectionRef.current !== selectionElement) {
      previousSelectionRef.current = selectionElement;
      setDeleteRequested(false);
    }
  }, [props.open, selectionElement]);

  return {
    basePosition,
    containedPopoverRef,
    deleteRequested,
    drag,
    setDeleteRequested,
    uiScale,
  };
}

function ElementIdentity(props: {
  marker: number | null;
  selection: NonNullable<DesignReviewViewState['selection']>;
  text: DesignReviewViewState['text'];
}) {
  const elementText = props.selection.element.textContent?.trim() || props.text.preview;
  return (
    <>
      {props.marker !== null ? (
        <span
          className={[
            'inline-flex h-5 shrink-0 items-center rounded-[4px] border px-1.5',
            'border-[color:var(--sniptale-color-border-soft)]',
            'bg-[var(--sniptale-color-surface-input)]',
            'text-[11px] font-medium leading-none tabular-nums',
            'text-[var(--sniptale-color-text-primary)]',
          ].join(' ')}
          data-ui="content.design-review.marker-badge"
          title={`${translate('content.designReview.markerNumberLabel')} #${props.marker}`}
        >
          #{props.marker}
        </span>
      ) : null}
      <span
        className={[
          'shrink-0 rounded-[4px] bg-[var(--sniptale-color-surface-input)] px-1.5 py-0.5',
          'font-mono text-[10px] font-medium leading-none text-[var(--sniptale-color-text-secondary)] outline-none',
          'focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-border-strong)]',
        ].join(' ')}
        data-ui="content.design-review.element-tag"
        tabIndex={0}
        title={describeDesignReviewElement(props.selection.tagName)}
      >
        {props.selection.tagName.toUpperCase()}
      </span>
      {elementText ? (
        <strong
          className="min-w-0 max-w-[50%] truncate text-xs font-medium"
          data-ui="content.design-review.element-text"
          title={
            props.text.modified
              ? `${elementText}\n${translate('content.designReview.textModified')}`
              : elementText
          }
        >
          {elementText}
        </strong>
      ) : null}
    </>
  );
}

export function DesignReviewPopover(props: {
  actions: DesignReviewActions;
  deleteError?: boolean;
  onOpenInspect?: () => void;
  open: boolean;
  state: DesignReviewViewState;
}) {
  const view = useDesignReviewPopoverViewModel(props);

  if (!props.open || !props.state.anchor || !props.state.selection) {
    return null;
  }

  const handleOpenInspect = () => {
    view.setDeleteRequested(false);
    if (props.onOpenInspect) {
      props.onOpenInspect();
    } else {
      props.actions.setSettingsOpen(true);
    }
  };

  return (
    <>
      <aside
        ref={view.containedPopoverRef}
        data-ui="content.design-review.popover"
        className={[
          'sniptale-design-review-chrome sniptale-compact-workspace',
          'pointer-events-auto fixed z-[2147483646] cursor-default overflow-visible',
          'rounded-[8px] border',
          'border-[color:var(--sniptale-color-border-soft)]',
          'bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-text-primary)]',
        ].join(' ')}
        style={{
          backgroundColor: 'rgb(from var(--sniptale-color-surface-panel) r g b / 1)',
          left: view.drag.position.left * view.uiScale,
          top: view.drag.position.top * view.uiScale,
          width: view.basePosition.width,
          maxHeight: 'calc(var(--sniptale-content-ui-viewport-height) - 24px)',
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className="grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)] overflow-visible"
          data-ui="content.design-review.popover-layout"
          style={{ maxHeight: view.basePosition.maxHeight }}
        >
          <header
            className={[
              'flex h-9 shrink-0 items-center gap-1.5 rounded-t-[8px] border-b border-transparent',
              'bg-[var(--sniptale-color-surface-input)]/25 pl-3 pr-1.5',
            ].join(' ')}
          >
            <div
              className={[
                'flex min-w-0 flex-1 touch-none items-center gap-1.5 self-stretch',
                'cursor-grab active:cursor-grabbing',
              ].join(' ')}
              data-ui="content.design-review.popover-drag-handle"
              title={translate('content.designReview.movePopover')}
              onPointerDown={view.drag.onPointerDown}
              onPointerMove={view.drag.onPointerMove}
              onPointerUp={view.drag.onPointerUp}
              onPointerCancel={view.drag.onPointerUp}
            >
              <ElementIdentity
                marker={props.state.comment.marker}
                selection={props.state.selection}
                text={props.state.text}
              />
            </div>
            <ContentToolbarButton
              tone="close"
              type="button"
              className={[
                'sniptale-dismiss-button',
                'inline-flex !h-6 !min-h-6 !w-6 !min-w-6 shrink-0 !p-0',
                'cursor-pointer items-center justify-center !rounded-[5px] [&_svg]:!size-3.5',
                'focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-border-strong)]',
              ].join(' ')}
              aria-label={translate('content.designReview.close')}
              title={translate('content.designReview.close')}
              onClick={props.actions.close}
            >
              <X size={14} />
            </ContentToolbarButton>
          </header>
          <div
            className="relative z-20 min-w-0 p-3 pb-2.5"
            data-ui="content.design-review.comment-layer"
          >
            <PageStyleCommentField
              actions={{
                ...props.actions.comment,
                close: props.actions.close,
                voice: props.actions.voice,
              }}
              disabled={false}
              footer={
                <DesignReviewActionMenu
                  action={props.state.action}
                  onSelect={props.actions.selectAction}
                />
              }
              state={props.state.comment}
              voice={props.state.voice}
            />
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain">
            {props.deleteError ? (
              <p
                className="px-3 pb-1 text-xs leading-4 text-[var(--sniptale-color-danger)]"
                data-ui="content.design-review.delete-error"
                role="alert"
              >
                {translate('content.designReview.sessionSaveFailed')}
              </p>
            ) : null}
            <DesignReviewElementBar
              deleteRequested={view.deleteRequested}
              hasFeedback={props.state.comment.marker !== null}
              onCopyElement={props.actions.copyElement}
              onCopyPath={() => void props.actions.copyPath()}
              onNavigateElement={props.actions.navigateElement}
              onEditText={props.actions.text.edit}
              onResetText={props.actions.text.reset}
              text={props.state.text}
              onDeleteRequest={() => view.setDeleteRequested((requested) => !requested)}
              onOpenInspect={handleOpenInspect}
              selection={props.state.selection}
              navigation={props.state.treeNavigation}
            />
          </div>
        </div>
      </aside>
      {view.deleteRequested
        ? createPortal(
            <ProductConfirmDialog
              isOpen
              title={translate('content.designReview.deleteConfirmTitle')}
              message={translate('content.designReview.deleteConfirmBody')}
              confirmText={translate('content.designReview.delete')}
              cancelText={translate('content.designReview.cancel')}
              onCancel={() => view.setDeleteRequested(false)}
              onConfirm={() => {
                view.setDeleteRequested(false);
                props.actions.delete();
              }}
              dialogClassName={DELETE_CONFIRM_DIALOG_CLASS}
              backdropClassName="!z-[2147483648]"
            />,
            ensureContentUiMountTarget()
          )
        : null}
    </>
  );
}
