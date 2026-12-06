import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Square } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../../../../platform/i18n';
import type { AiReviewItem, AiReviewView } from '../../pick/controller/submit/review';
import { requireTrustedAIModalInteraction } from './helpers';

interface AIModalReviewPanelProps {
  isLoading: boolean;
  onApply?: (itemIds: readonly number[]) => void | Promise<void>;
  onCancelLoading?: () => void;
  onDiscard?: () => void;
  review: AiReviewView;
}

export function AIModalReviewPanel({
  isLoading,
  onApply,
  onCancelLoading,
  onDiscard,
  review,
}: AIModalReviewPanelProps) {
  const headingId = useId();
  const panelRef = useRef<HTMLElement | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(
    () => new Set(review.items.map((item) => item.id))
  );

  useEffect(() => {
    setSelectedIds(new Set(review.items.map((item) => item.id)));
    panelRef.current?.focus();
  }, [review]);

  const orderedSelectedIds = useMemo(
    () => review.items.filter((item) => selectedIds.has(item.id)).map((item) => item.id),
    [review.items, selectedIds]
  );
  const totalCount = review.items.length;
  const selectedCount = orderedSelectedIds.length;
  const allSelected = totalCount > 0 && selectedCount === totalCount;

  const toggleItem = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const selectAll = () => {
    setSelectedIds(new Set(review.items.map((item) => item.id)));
  };

  const clearAll = () => {
    setSelectedIds(new Set());
  };

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-labelledby={headingId}
      className="sniptale-ai-drawer-review"
      data-ui="content.ai-drawer.review"
    >
      <div
        className="sniptale-ai-drawer-review-body sniptale-modal-scroll"
        data-ui="content.ai-drawer.review-body"
      >
        <div className="sniptale-ai-drawer-review-heading">
          <h2 id={headingId} className="sniptale-ai-drawer-review-title">
            {translate('aiModal.reviewTitle')}
          </h2>
          {totalCount > 0 ? (
            <p className="sniptale-ai-drawer-review-subtitle">
              {translate('aiModal.reviewSubtitle')}
            </p>
          ) : null}
        </div>

        {review.issueCount > 0 ? (
          <div
            className="sniptale-ai-drawer-review-issues"
            data-ui="content.ai-drawer.review-issues"
            role="status"
          >
            <AlertTriangle
              size={14}
              aria-hidden="true"
              className="sniptale-ai-drawer-review-issues-icon"
            />
            <span>
              {translate('aiModal.reviewIssuesNotice').replace(
                '{count}',
                String(review.issueCount)
              )}
            </span>
          </div>
        ) : null}

        {totalCount === 0 ? (
          <div className="sniptale-ai-drawer-empty" data-ui="content.ai-drawer.review-empty">
            <div className="sniptale-ai-drawer-empty-title">
              {translate('aiModal.reviewEmptyTitle')}
            </div>
            <p className="sniptale-ai-drawer-empty-hint">{translate('aiModal.reviewEmptyHint')}</p>
          </div>
        ) : (
          <>
            <div
              className="sniptale-ai-drawer-review-toolbar"
              data-ui="content.ai-drawer.review-toolbar"
            >
              <span
                className="sniptale-ai-drawer-review-count"
                data-ui="content.ai-drawer.review-count"
              >
                {translate('aiModal.reviewSelectedCount')
                  .replace('{selected}', String(selectedCount))
                  .replace('{total}', String(totalCount))}
              </span>
              <div className="sniptale-ai-drawer-review-bulk-actions">
                <button
                  type="button"
                  className="sniptale-ctrl-btn"
                  data-ui="content.ai-drawer.review-select-all"
                  disabled={isLoading || allSelected}
                  onClick={selectAll}
                >
                  {translate('aiModal.selectAllButton')}
                </button>
                <button
                  type="button"
                  className="sniptale-ctrl-btn"
                  data-ui="content.ai-drawer.review-select-none"
                  disabled={isLoading || selectedCount === 0}
                  onClick={clearAll}
                >
                  {translate('aiModal.clearSelectionButton')}
                </button>
              </div>
            </div>

            <ul className="sniptale-ai-drawer-review-list" data-ui="content.ai-drawer.review-list">
              {review.items.map((item) => (
                <AIModalReviewRow
                  key={item.id}
                  item={item}
                  checked={selectedIds.has(item.id)}
                  disabled={isLoading}
                  onToggle={toggleItem}
                />
              ))}
            </ul>
          </>
        )}
      </div>

      <footer
        className="sniptale-ai-drawer-footer sniptale-ai-drawer-review-footer"
        data-ui="content.ai-drawer.review-footer"
      >
        <div className="sniptale-ai-modal-footer-actions">
          <ProductActionButton
            data-ui="content.ai-drawer.review-back"
            disabled={isLoading || !onDiscard}
            onClick={() => onDiscard?.()}
            tone="secondary"
          >
            {translate('aiModal.reviewBackButton')}
          </ProductActionButton>
          {isLoading ? (
            <ProductActionButton
              data-ui="content.ai-drawer.stop"
              disabled={!onCancelLoading}
              tone="secondary"
              {...(onCancelLoading === undefined ? {} : { onClick: onCancelLoading })}
            >
              <Square aria-hidden="true" size={13} />
              {translate('aiModal.waitingCancelButton')}
            </ProductActionButton>
          ) : (
            <ProductActionButton
              data-ui="content.ai-drawer.review-apply"
              disabled={selectedCount === 0 || !onApply}
              onClick={(event) => {
                if (requireTrustedAIModalInteraction(event)) {
                  void onApply?.(orderedSelectedIds);
                }
              }}
              tone="primary"
            >
              {translate('aiModal.reviewApplyButton').replace('{count}', String(selectedCount))}
            </ProductActionButton>
          )}
        </div>
      </footer>
    </section>
  );
}

function AIModalReviewRow({
  checked,
  disabled,
  item,
  onToggle,
}: {
  checked: boolean;
  disabled: boolean;
  item: AiReviewItem;
  onToggle: (id: number) => void;
}) {
  const emptyValue = translate('aiModal.reviewEmptyValue');
  const beforeLabel = translate('aiModal.reviewBeforeLabel');
  const afterLabel = translate('aiModal.reviewAfterLabel');

  return (
    <li className="sniptale-ai-drawer-review-item" data-ui="content.ai-drawer.review-item">
      <label className="sniptale-ai-drawer-review-item-label-row">
        <input
          type="checkbox"
          className="sniptale-ai-drawer-review-checkbox"
          checked={checked}
          disabled={disabled}
          aria-label={translate('aiModal.reviewSelectItem').replace('{label}', item.label)}
          onChange={() => onToggle(item.id)}
        />
        <span className="sniptale-ai-drawer-review-item-content">
          <span className="sniptale-ai-drawer-review-item-name">{item.label}</span>
          <span className="sniptale-ai-drawer-review-diff">
            <span
              className="sniptale-ai-drawer-review-value sniptale-ai-drawer-review-before"
              data-empty={item.before === '' ? 'true' : undefined}
            >
              <span className="sr-only">{beforeLabel}: </span>
              {item.before === '' ? emptyValue : item.before}
            </span>
            <span className="sniptale-ai-drawer-review-arrow" aria-hidden="true">
              →
            </span>
            <span
              className="sniptale-ai-drawer-review-value sniptale-ai-drawer-review-after"
              data-empty={item.after === '' ? 'true' : undefined}
            >
              <span className="sr-only">{afterLabel}: </span>
              {item.after === '' ? emptyValue : item.after}
            </span>
          </span>
        </span>
      </label>
    </li>
  );
}
