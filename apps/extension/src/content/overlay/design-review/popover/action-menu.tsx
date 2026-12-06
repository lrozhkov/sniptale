import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { BrowserDesignReviewAction } from '../../../parser/page-preparation/annotations';
import { translate } from '../../../../platform/i18n';
import { DESIGN_REVIEW_ACTIONS, getDesignReviewActionTone } from '../action-catalog';

export function DesignReviewActionMenu(props: {
  action: BrowserDesignReviewAction;
  onSelect: (action: BrowserDesignReviewAction) => void;
}) {
  return (
    <div
      className="flex min-w-0 items-center gap-0.5"
      data-ui="content.design-review.action-switch"
      role="group"
      aria-label={translate('content.designReview.actionLabel')}
    >
      {DESIGN_REVIEW_ACTIONS.map((option) => {
        const Icon = option.icon;
        const selected = option.action === props.action;
        const label = translate(option.labelKey);
        return (
          <ProductActionButton
            compact
            tone="toggle"
            active={selected}
            key={option.action}
            type="button"
            aria-label={label}
            aria-pressed={selected}
            title={selected ? undefined : label}
            className={[
              'inline-flex h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center gap-1',
              'rounded-[4px] border border-transparent px-1.5 text-[12px] leading-[16px] font-medium',
              'text-[var(--sniptale-color-text-secondary)]',
              'hover:bg-[var(--sniptale-color-surface-input)]',
              'active:bg-[var(--sniptale-color-surface-hover)]',
              'focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-border-strong)]',
              selected ? 'bg-[var(--sniptale-color-surface-input)]' : '',
            ].join(' ')}
            onClick={() => props.onSelect(option.action)}
          >
            <Icon
              aria-hidden="true"
              className={selected ? getDesignReviewActionTone(option.action) : ''}
              size={14}
            />
            {selected ? (
              <span className="whitespace-nowrap text-[var(--sniptale-color-text-primary)]">
                {label}
              </span>
            ) : null}
          </ProductActionButton>
        );
      })}
    </div>
  );
}
