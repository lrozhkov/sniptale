import type { ReactNode } from 'react';
import { Check, ChevronRight, Play, RefreshCw, SkipForward, Square } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { TextWithOverflowHint } from '../../ui/compact-inspector-controls/overflow-hint';
import { PanelSection, SegmentedRow } from '../../ui/compact-inspector-controls';
import { ReviewButton, reviewIconButtonClassName } from './controls';
import { ReviewInspectorDetailDrawer } from './preset-drawer';

export function AudioComparisonTrigger({
  label,
  icon,
  disabled,
  onOpen,
}: {
  label: string;
  icon: ReactNode;
  disabled: boolean;
  onOpen(): void;
}) {
  return (
    <button
      type="button"
      className="review-preset-trigger"
      aria-label={label}
      disabled={disabled}
      onClick={onOpen}
    >
      {icon}
      <TextWithOverflowHint className="review-preset-trigger-value" text={label} />
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

export function AudioComparisonDrawer({
  title,
  parentTitle,
  dataUi,
  restoreFocus,
  cancel,
  apply,
  disabled,
  retry,
  children,
}: {
  title: string;
  parentTitle?: string;
  dataUi: string;
  restoreFocus(): HTMLElement | null;
  cancel(): void;
  apply?: (() => void) | undefined;
  disabled: boolean;
  retry?: (() => void) | undefined;
  children: ReactNode;
}) {
  const dismiss = translate('gallery.videoReview.enhanceSpeechCancel');
  const label = apply
    ? translate('gallery.videoReview.enhanceSpeechApply')
    : translate('gallery.videoReview.enhanceSpeechRetry');
  return (
    <ReviewInspectorDetailDrawer
      title={title}
      parentTitle={parentTitle}
      dataUi={dataUi}
      backLabel={translate('gallery.videoReview.historyButtonBack')}
      restoreOnRemoval
      restoreFocus={restoreFocus}
      onBack={cancel}
      onRelease={cancel}
      footer={
        <>
          <ReviewButton label={dismiss} onClick={cancel} />
          {(apply || retry) && (
            <ReviewButton
              label={label}
              leadingIcon={apply ? Check : RefreshCw}
              className="review-preset-footer-apply"
              disabled={disabled}
              onClick={apply ?? retry}
            />
          )}
        </>
      }
    >
      <div className="sniptale-inspector-fields sniptale-parameter-stack min-w-0">{children}</div>
    </ReviewInspectorDetailDrawer>
  );
}

export function AudioComparisonPlayer<T extends 'before' | 'after' | 'raw'>({
  label,
  playing,
  disabled,
  play,
  variant,
  select,
  options,
  next,
  excerpt,
}: {
  label: string;
  playing: boolean;
  disabled: boolean;
  play(): void;
  variant: T;
  select(next: T): void;
  options: { value: T; label: string }[];
  next?: (() => void) | undefined;
  excerpt?: { interval: string; controls: ReactNode };
}) {
  const Icon = playing ? Square : Play;
  const name = playing ? translate('gallery.videoReview.enhanceSpeechStop') : label;
  const compare = translate('gallery.videoReview.enhanceSpeechCompare');
  const playback = (
    <ReviewButton
      label={name}
      className={reviewIconButtonClassName}
      onClick={play}
      disabled={!playing && disabled}
    >
      <Icon size={16} aria-hidden="true" />
    </ReviewButton>
  );
  const advance = next && (
    <ReviewButton
      className={reviewIconButtonClassName}
      label={translate('gallery.videoReview.enhanceSpeechNext')}
      disabled={disabled}
      onClick={next}
    >
      <SkipForward size={16} aria-hidden="true" />
    </ReviewButton>
  );
  const variants = (
    <SegmentedRow<T>
      ariaLabel={compare}
      columns={options.length === 3 ? 3 : 2}
      value={variant}
      onChange={select}
      options={disabled && excerpt ? options.map((option) => ({ ...option, disabled })) : options}
    />
  );
  if (excerpt) {
    return (
      <PanelSection
        aria-label={compare}
        className="!max-w-full"
        label={
          <span className="flex min-w-0 items-center gap-1 tabular-nums">
            {playback}
            <span className="min-w-0 [overflow-wrap:anywhere]">{excerpt.interval}</span>
          </span>
        }
        value={advance}
      >
        <div className="sniptale-parameter-stack">
          {variants}
          {excerpt.controls}
        </div>
      </PanelSection>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1">
      {playback}
      <div className="min-w-0 flex-1">{variants}</div>
      {advance}
    </div>
  );
}
