import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ensureContentUiMountTarget } from '../../../platform/dom-host';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { translate } from '../../../../platform/i18n';
import { FeedbackPanelFooter } from './footer';
import { clearLocalDesignReviewRecords } from './items';
import type {
  ReviewSessionRuntime,
  ReviewSessionState,
} from '../../../application/design-review-session/runtime';

const CONFIRM_DIALOG_CLASS_NAME = [
  'sniptale-design-review-focus-layer sniptale-compact-workspace',
  '!bg-[rgb(from_var(--sniptale-color-surface-panel)_r_g_b_/_1)]',
  '[&_.sniptale-modal-header-sm]:!border-b-0 [&_.sniptale-modal-header-sm]:!bg-transparent',
  '[&_.sniptale-modal-header-sm]:!pb-2 [&_.sniptale-modal-body-sm]:!py-2',
  '[&_.sniptale-modal-footer-sm]:!border-t-0 [&_.sniptale-modal-footer-sm]:!bg-transparent',
].join(' ');

/** Session commands share the panel's single confirmation and dismissal state. */
export function SessionFeedbackActions(props: {
  runtime: ReviewSessionRuntime | null;
  session: ReviewSessionState | null;
  confirmClear: boolean;
  onConfirmClearChange: (open: boolean) => void;
  children: ReactNode;
  recordCount: number;
}) {
  const { runtime, session, confirmClear, onConfirmClearChange, children } = props;
  const [clearPending, setClearPending] = useState(false);
  const [clearError, setClearError] = useState<'local' | 'session' | null>(null);
  const clearInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const hasRuntimeSession = Boolean(runtime && session?.active);
  const isClearPending = Boolean(
    clearPending || session?.pending || session?.destructiveMutationPending
  );
  const showError = Boolean(session?.error || clearError !== null);
  const canClear = hasRuntimeSession || props.recordCount > 0;

  const handleConfirmClear = () => {
    if (clearInFlightRef.current || isClearPending) return;
    onConfirmClearChange(false);
    if (!hasRuntimeSession || !runtime) {
      try {
        clearLocalDesignReviewRecords();
        if (mountedRef.current) setClearError(null);
      } catch {
        if (mountedRef.current) setClearError('local');
      }
      return;
    }
    clearInFlightRef.current = true;
    setClearPending(true);
    setClearError(null);
    void runtime
      .clear()
      .then(
        () => {
          if (mountedRef.current) setClearError(null);
        },
        () => {
          if (mountedRef.current) setClearError('session');
        }
      )
      .finally(() => {
        clearInFlightRef.current = false;
        if (mountedRef.current) setClearPending(false);
      });
  };

  return (
    <>
      {showError ? (
        <div role="status" className="flex items-center gap-2 px-4 py-2 text-xs leading-4">
          <span className="flex-1">{translate('content.designReview.sessionSaveFailed')}</span>
          <ContentToolbarButton
            disabled={isClearPending}
            onClick={() => {
              if (clearError === 'local' && !session?.error) {
                if (!clearInFlightRef.current && !isClearPending && canClear) {
                  onConfirmClearChange(true);
                } else if (!canClear) {
                  setClearError(null);
                }
                return;
              }
              setClearError(null);
              void runtime?.retry().catch(() => {
                if (mountedRef.current) setClearError('session');
              });
            }}
          >
            {translate('content.designReview.sessionRetry')}
          </ContentToolbarButton>
        </div>
      ) : isClearPending ? (
        <div
          role="status"
          className="px-4 py-2 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]"
        >
          {translate('content.designReview.sessionSavePending')}
        </div>
      ) : null}
      {session?.available && session.records.length === 0 ? (
        <div className="flex justify-center px-4 py-3">
          <ContentToolbarButton
            dataUi="content.design-review.feedback-resume"
            className="sniptale-feedback-resume-button"
            disabled={isClearPending}
            onClick={() => void runtime?.resume().catch(() => undefined)}
          >
            {translate('content.designReview.sessionResume')}
          </ContentToolbarButton>
        </div>
      ) : null}
      {children}
      <FeedbackPanelFooter
        runtime={runtime}
        session={session}
        recordCount={props.recordCount}
        clearPending={isClearPending}
        {...(canClear
          ? {
              onClear: () => {
                if (!clearInFlightRef.current && !isClearPending) {
                  onConfirmClearChange(true);
                }
              },
            }
          : {})}
      />
      {confirmClear
        ? createPortal(
            <ProductConfirmDialog
              isOpen
              title={translate('content.designReview.panelClearAll')}
              message={
                props.recordCount > 0
                  ? `${translate('content.designReview.panelClearConfirm')} (${props.recordCount})`
                  : translate('content.designReview.panelClearConfirm')
              }
              confirmText={translate('content.designReview.panelClearAll')}
              cancelText={translate('common.actions.cancel')}
              confirmDisabled={isClearPending}
              onCancel={() => onConfirmClearChange(false)}
              onConfirm={handleConfirmClear}
              dialogClassName={CONFIRM_DIALOG_CLASS_NAME}
              backdropClassName="!z-[2147483648]"
            />,
            ensureContentUiMountTarget()
          )
        : null}
    </>
  );
}
