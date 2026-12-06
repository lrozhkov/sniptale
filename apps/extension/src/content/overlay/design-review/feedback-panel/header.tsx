import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { Search, X } from 'lucide-react';
import type { ComponentProps, PointerEventHandler, RefObject } from 'react';
import { FeedbackCollectionIcon } from '../icons';
import { translate } from '../../../../platform/i18n';
import { FeedbackPanelSearch } from './controls';
import { FeedbackFilter } from './filter';

export function FeedbackPanelHeader(props: {
  count: number;
  visibleCount?: number;
  onClose: () => void;
  searchOpen: boolean;
  searchTriggerRef: RefObject<HTMLButtonElement | null>;
  onSearchOpen: () => void;
  onSearchClose: () => void;
  onQueryChange: (query: string) => void;
  query: string;
  filterProps: ComponentProps<typeof FeedbackFilter>;
  onPointerDown: PointerEventHandler<HTMLElement>;
  onPointerMove: PointerEventHandler<HTMLElement>;
  onPointerUp: PointerEventHandler<HTMLElement>;
  onPointerCancel: PointerEventHandler<HTMLElement>;
  onLostPointerCapture: PointerEventHandler<HTMLElement>;
}) {
  const showFilteredCount = props.visibleCount !== undefined && props.visibleCount !== props.count;

  return (
    <header
      className={[
        'flex h-10 shrink-0 cursor-default items-center gap-1 rounded-t-[8px] px-2.5',
        'border-b border-solid border-[color:var(--sniptale-color-border-soft)]',
        'bg-[var(--sniptale-color-surface-input)]/25',
      ].join(' ')}
    >
      {props.searchOpen ? (
        <div
          className="flex min-w-0 flex-1 cursor-default items-center gap-1"
          data-ui="content.design-review.feedback-search-controls"
        >
          <FeedbackPanelSearch
            query={props.query}
            onQueryChange={props.onQueryChange}
            onClose={props.onSearchClose}
          />
        </div>
      ) : (
        <>
          <div
            className="flex min-w-0 flex-1 touch-none cursor-grab items-center active:cursor-grabbing"
            data-ui="content.design-review.feedback-panel-drag-handle"
            onPointerDown={props.onPointerDown}
            onPointerMove={props.onPointerMove}
            onPointerUp={props.onPointerUp}
            onPointerCancel={props.onPointerCancel}
            onLostPointerCapture={props.onLostPointerCapture}
          >
            <FeedbackCollectionIcon size={16} />
            <span
              className={[
                'ml-1.5 truncate text-[13px] leading-5 font-medium',
                'text-[var(--sniptale-color-text-primary)]',
              ].join(' ')}
            >
              {translate('content.designReview.panelTitle')}
            </span>
            <span
              data-ui="content.design-review.feedback-count"
              className={[
                'ml-1.5 inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center',
                'rounded-full bg-[var(--sniptale-color-surface-input)] px-1.5',
                'text-[11px] font-medium leading-none tabular-nums text-[var(--sniptale-color-text-secondary)]',
              ].join(' ')}
            >
              {showFilteredCount ? `${props.visibleCount} / ${props.count}` : props.count}
            </span>
          </div>
          <div
            className="sniptale-feedback-header-actions flex shrink-0 cursor-default items-center gap-1"
            data-ui="content.design-review.feedback-header-actions"
          >
            <ContentToolbarButton
              ref={props.searchTriggerRef}
              type="button"
              className="sniptale-feedback-icon-button"
              aria-label={translate('content.designReview.panelSearch')}
              title={translate('content.designReview.panelSearch')}
              onClick={props.onSearchOpen}
            >
              <Search size={16} />
            </ContentToolbarButton>
            <FeedbackFilter {...props.filterProps} />
            <ContentToolbarButton
              tone="close"
              type="button"
              className="sniptale-dismiss-button sniptale-feedback-icon-button"
              aria-label={translate('content.designReview.panelClose')}
              title={translate('content.designReview.panelClose')}
              onClick={props.onClose}
            >
              <X size={16} />
            </ContentToolbarButton>
          </div>
        </>
      )}
    </header>
  );
}
