import { Check, SkipBack } from 'lucide-react';
import { useMemo } from 'react';
import type { ReviewHistoryMove, ReviewOperation } from '../../features/video/review/types';
import { formatNumber, translate, useAppLocale } from '../../platform/i18n';
import { TextWithOverflowHint } from '../../ui/compact-inspector-controls/overflow-hint';
import { ReviewButton } from './controls';
import { ReviewResetControl } from './reset-control';
import { reviewEditHistoryTitle } from './edit-history-labels';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import './action-history.css';

/** Shows the retained session history, including the steps available to Redo. */
export function ReviewEditHistory(props: {
  operations: readonly ReviewOperation[];
  cursor: number;
  busy: boolean;
  autosaveEnabled: boolean;
  onSeek(move: ReviewHistoryMove): Promise<unknown>;
  onStart(): Promise<unknown>;
  sequence?: ReviewSequence | undefined;
  onReset(sourceId?: string): Promise<unknown>;
}) {
  const locale = useAppLocale();
  const entries = useMemo(
    () =>
      props.operations.toReversed().map((operation, offset) => ({
        id: operation.id,
        index: props.operations.length - offset,
        title: reviewEditHistoryTitle(operation, locale),
        detail:
          operation.target === 'sourceAudio'
            ? formatNumber(
                operation.after.muted ? 0 : operation.after.volume,
                { style: 'percent', maximumFractionDigits: 2 },
                locale
              )
            : undefined,
      })),
    [locale, props.operations]
  );
  const atStart = props.cursor === 0;
  const startLabel = translate(
    atStart ? 'gallery.videoReview.editHistoryStart' : 'gallery.videoReview.historyStart'
  );
  return (
    <section
      data-ui="gallery.videoReview.editHistory"
      className="review-edit-history flex min-h-full flex-col"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--sniptale-color-border-soft)] pb-2">
        <ReviewButton
          label={startLabel}
          className={[
            'min-w-0 !border-transparent',
            '!bg-[color-mix(in_srgb,var(--sniptale-color-accent)_12%,transparent)]',
            '!text-[var(--sniptale-color-accent)]',
            'enabled:hover:!bg-[color-mix(in_srgb,var(--sniptale-color-accent)_18%,transparent)]',
            '[&>span]:gap-2',
            atStart && !props.busy ? 'disabled:!opacity-100' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          disabled={props.busy || atStart}
          onClick={() => void props.onStart()}
        >
          {atStart ? (
            <Check size={16} aria-hidden="true" />
          ) : (
            <SkipBack size={16} aria-hidden="true" />
          )}
          <span className="truncate">{startLabel}</span>
        </ReviewButton>
        <span
          aria-live="polite"
          className="shrink-0 text-xs leading-4 tabular-nums text-[var(--sniptale-color-text-secondary)]"
        >
          {formatNumber(props.cursor, {}, locale)} /{' '}
          {formatNumber(props.operations.length, {}, locale)}
        </span>
      </div>
      <ol reversed aria-label={translate('gallery.videoReview.editHistoryTitle')}>
        {entries.map((entry) => (
          <ReviewEditHistoryRow
            key={entry.id}
            index={entry.index}
            cursor={props.cursor}
            detail={entry.detail}
            disabled={props.busy}
            onClick={() => void props.onSeek({ entryId: entry.id })}
          >
            {entry.title}
          </ReviewEditHistoryRow>
        ))}
        <ReviewEditHistoryRow
          index={0}
          cursor={props.cursor}
          disabled={props.busy}
          onClick={() => void props.onStart()}
        >
          {translate('gallery.videoReview.editHistoryStart')}
        </ReviewEditHistoryRow>
      </ol>
      <div
        className={[
          'review-edit-history-actions mt-auto border-t border-[var(--sniptale-color-border-soft)]',
          '!border-b-0 pt-2 !pb-0',
        ].join(' ')}
      >
        <ReviewResetControl
          busy={props.busy}
          cursor={props.cursor}
          autosaveEnabled={props.autosaveEnabled}
          onStart={props.onStart}
          onReset={props.onReset}
          sequence={props.sequence}
        />
      </div>
    </section>
  );
}

function ReviewEditHistoryRow(props: {
  index: number;
  cursor: number;
  children: string;
  detail?: string | undefined;
  disabled: boolean;
  onClick(): void;
}) {
  const locale = useAppLocale();
  const current = props.index === props.cursor;
  const undone = props.index > props.cursor;
  return (
    <li
      className={`review-history-row !min-h-9 !border-transparent !p-0 ${
        current ? '!bg-[color-mix(in_srgb,var(--sniptale-color-accent)_12%,transparent)]' : ''
      }`}
      data-history-step={props.index}
      data-active={current || undefined}
      data-undone={undone || undefined}
      aria-current={current ? 'step' : undefined}
    >
      <button
        type="button"
        className={[
          'review-edit-history-row !grid min-h-9 grid-cols-[16px_minmax(0,1fr)_16px]',
          'items-center gap-2 !bg-transparent',
          current
            ? 'text-[var(--sniptale-color-accent)]'
            : undone
              ? 'text-[var(--sniptale-color-text-secondary)]'
              : 'text-[var(--sniptale-color-text-primary)]',
        ].join(' ')}
        disabled={props.disabled}
        onClick={current ? undefined : props.onClick}
      >
        <span
          aria-hidden="true"
          className={`text-center text-xs leading-4 tabular-nums ${
            current ? 'text-inherit' : 'text-[var(--sniptale-color-text-secondary)]'
          }`}
        >
          {formatNumber(props.index, {}, locale)}
        </span>
        <span className="review-history-heading leading-[18px]">
          <TextWithOverflowHint className="block truncate" text={props.children} />
          {props.detail ? (
            <span
              className={`review-edit-history-status ml-auto shrink-0 tabular-nums ${
                current ? '!text-inherit' : ''
              }`}
            >
              {props.detail}
            </span>
          ) : null}
        </span>
        {current || undone ? (
          <span className={`review-edit-history-status sr-only ${current ? '!text-inherit' : ''}`}>
            {translate(
              current
                ? 'gallery.videoReview.editHistoryCurrent'
                : 'gallery.videoReview.editHistoryUndone'
            )}
          </span>
        ) : null}
        <span
          aria-hidden="true"
          className="inline-flex h-4 w-4 shrink-0 items-center justify-center"
        >
          {current ? (
            <Check size={16} className="text-[var(--sniptale-color-accent)]" />
          ) : (
            <span
              className={
                undone
                  ? 'h-[7px] w-[7px] rounded-full border border-[var(--sniptale-color-text-secondary)]'
                  : 'h-[7px] w-[7px] rounded-full bg-[var(--sniptale-color-text-secondary)]'
              }
            />
          )}
        </span>
      </button>
    </li>
  );
}
