import { isReviewKey } from '../../features/video/review/key-animation';
import { historySelectableKey, isVisibleHistoryMarker } from './action-history-filters';
import type { ReviewKeyAnimation } from '../../features/video/project/action-feedback/key-animation';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import {
  SlidersHorizontal,
  ChevronRight,
  Clock3,
  Keyboard,
  Mouse,
  MousePointer2,
  MousePointerClick,
  Sparkles,
  X,
} from 'lucide-react';
import type { RefObject } from 'react';
import { translate, formatNumber, useAppLocale } from '../../platform/i18n';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import type { ReviewClickAnimation } from '../../features/video/review/advanced/click-animation';
import { CheckboxField } from '../../ui/compact-inspector-controls';
import {
  ReviewButton,
  reviewTextButtonClassName,
  reviewEventLabel,
  reviewTimeLabel,
} from './controls';

/** Neutral selection reuses the shared native checkbox in standalone mode. */
export function HistoryCheckbox(props: {
  label: string;
  checked: boolean;
  mixed?: boolean;
  disabled?: boolean;
  className?: string;
  onChange(checked: boolean): void;
}) {
  return (
    <CheckboxField
      standalone
      label={props.label}
      title={props.label}
      value={props.checked}
      indeterminate={props.mixed}
      disabled={props.disabled}
      className={
        props.className ? `review-history-checkbox ${props.className}` : 'review-history-checkbox'
      }
      onChange={props.onChange}
    />
  );
}

function historyRowIcon(marker: ReviewTelemetryMarker) {
  if (isVisibleHistoryMarker(marker, 'keyboard')) return Keyboard;
  if (marker.eventType === 'WHEEL' || marker.eventType === 'SCROLL') return Mouse;
  if (
    marker.eventType === 'CLICK' ||
    marker.eventType === 'DOUBLE_CLICK' ||
    marker.eventType === 'HOLD' ||
    marker.mouseButton !== undefined
  ) {
    return MousePointerClick;
  }
  return MousePointer2;
}

/** Recorded metadata leads; event type and source timing stay secondary. */
export function ReviewHistoryRow(props: {
  marker: ReviewTelemetryMarker;
  style: ReviewClickAnimation | undefined;
  keyStyle?: ReviewKeyAnimation | undefined;
  selected: boolean;
  active: boolean;
  onSelect(trigger: HTMLElement, keyboard: boolean): void;
  onCheck(checked: boolean): void;
}) {
  const { marker, style } = props;
  const locale = useAppLocale();
  const duration = marker.end - marker.start;
  const selectable = historySelectableKey(marker) !== null;
  const RowIcon = historyRowIcon(marker);
  return (
    <li
      className="review-history-row"
      data-history-item={`${marker.ref.kind}:${marker.ref.id}`}
      data-selected={props.selected || undefined}
      data-active={props.active || undefined}
    >
      <span
        className="review-list-row-lead"
        data-selectable={selectable || undefined}
        aria-hidden={!selectable || undefined}
      >
        <RowIcon size={16} aria-hidden="true" className="review-list-row-icon" />
        {selectable ? (
          <HistoryCheckbox
            label={`${translate('gallery.videoReview.historySelect')} ${reviewTimeLabel(marker.start)}`}
            checked={props.selected}
            onChange={props.onCheck}
          />
        ) : null}
      </span>
      <button
        type="button"
        className="review-history-open"
        aria-current={props.active || undefined}
        onClick={(event) => props.onSelect(event.currentTarget, event.detail === 0)}
      >
        <span className="review-history-body">
          <span className="review-history-heading">
            <span
              className={
                marker.target
                  ? 'truncate text-xs leading-4 text-[var(--sniptale-color-text-secondary)]'
                  : 'review-history-target truncate'
              }
            >
              {reviewEventLabel(marker.eventType)}
            </span>
            <span
              className={[
                'ml-auto shrink-0 text-xs leading-4 tabular-nums',
                'text-[var(--sniptale-color-text-secondary)]',
              ].join(' ')}
            >
              {reviewTimeLabel(marker.start)}
            </span>
          </span>
          {marker.target ? (
            <span className="review-history-target block truncate" title={marker.target}>
              {marker.target}
            </span>
          ) : null}
          {duration > 0 && !isReviewKey(marker) ? (
            <span
              className="review-history-meta-line tabular-nums text-[var(--sniptale-color-text-primary)]"
              title={translate('gallery.videoReview.sourceInterval')}
            >
              <Clock3 size={12} aria-hidden="true" />
              {translate('gallery.videoReview.intervalSeconds').replace(
                '{value}',
                formatNumber(duration, { maximumFractionDigits: 2 }, locale)
              )}
            </span>
          ) : null}
          {props.keyStyle?.enabled ? (
            <span className="review-history-meta-line tabular-nums text-[var(--sniptale-color-text-secondary)]">
              {translate('gallery.videoReview.keyCaption')} ·{' '}
              {formatNumber(
                Math.round((props.keyStyle.before + props.keyStyle.after) * 1000),
                {},
                locale
              )}{' '}
              {translate('gallery.videoReview.clickMilliseconds')}
            </span>
          ) : null}
          {style && style.effect !== 'off' ? (
            <span className="review-history-meta-line tabular-nums text-[var(--sniptale-color-text-secondary)]">
              <Sparkles size={12} aria-hidden="true" />
              {translate(`gallery.videoReview.click_${style.effect}`)} ·{' '}
              {formatNumber(Math.round((style.before + style.after) * 1000), {}, locale)}{' '}
              {translate('gallery.videoReview.clickMilliseconds')}
            </span>
          ) : null}
        </span>
        <ChevronRight size={16} aria-hidden="true" className="review-list-row-chevron" />
      </button>
    </li>
  );
}

/** Keep the full batch scope visible when a filter hides selected rows. */
export function HistorySelectionSummary({ count, hidden }: { count: number; hidden: number }) {
  const locale = useAppLocale();
  return (
    <span className="min-w-0 text-xs leading-4 tabular-nums text-[var(--sniptale-color-text-secondary)]">
      {translate('gallery.videoReview.historySelected')}: {formatNumber(count, {}, locale)}
      {hidden
        ? ` · ${translate('gallery.videoReview.historyHiddenSelected')}: ${formatNumber(hidden, {}, locale)}`
        : ''}
    </span>
  );
}

/** Matching-click selection commands stay visually separate from both event rows and settings. */
export function HistorySelection(props: {
  count: number;
  hidden: number;
  matching: number;
  checked: number;
  navigationRef: RefObject<HTMLDivElement | null>;
  onToggle(checked: boolean): void;
  onClear(): void;
  onConfigure(): void;
}) {
  return (
    <div className="review-history-selection" data-empty={!props.count || undefined}>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <HistoryCheckbox
          label={translate('gallery.videoReview.historySelectAll')}
          checked={props.matching > 0 && props.checked === props.matching}
          mixed={props.checked > 0 && props.checked < props.matching}
          disabled={!props.matching}
          onChange={props.onToggle}
        />
        <HistorySelectionSummary count={props.count} hidden={props.hidden} />
        {props.count ? (
          <ContentToolbarButton
            type="button"
            tone="utility"
            size="compact"
            className="ml-auto shrink-0"
            aria-label={translate('gallery.videoReview.historyClear')}
            title={translate('gallery.videoReview.historyClear')}
            onClick={props.onClear}
          >
            <X size={14} aria-hidden="true" />
          </ContentToolbarButton>
        ) : null}
      </div>
      <div ref={props.navigationRef}>
        <ReviewButton
          leadingIcon={SlidersHorizontal}
          label={translate('gallery.videoReview.historyConfigure')}
          className={reviewTextButtonClassName}
          disabled={!props.count}
          onClick={props.onConfigure}
        />
      </div>
    </div>
  );
}
