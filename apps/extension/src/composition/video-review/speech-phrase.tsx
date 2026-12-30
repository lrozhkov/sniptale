import { HistoryCheckbox } from './action-history-list';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Eye,
  EyeOff,
  LocateFixed,
  Merge,
  Palette,
  Scissors,
  Trash2,
  Type,
} from 'lucide-react';
import { TextareaField } from '../../ui/compact-inspector-controls';
import { TextWithOverflowHint } from '../../ui/compact-inspector-controls/overflow-hint';
import type { ReviewSpeechPhrase } from '../../features/video/review/speech-transcript';
import { speechPieces } from '../../features/video/review/montage/material-time';
import {
  ReviewButton,
  ReviewDetails,
  reviewDeleteButtonClassName,
  reviewTextButtonClassName,
} from './controls';
import { DraftNumericRow as ReviewNumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import {
  reviewTextSplitBoundary,
  type ReviewTextFragment,
} from '../../features/video/review/text-document';
import type { useReviewText } from './use-review-text';
import { formatSpeechTime } from './speech-audition';
import { translate } from '../../platform/i18n';
import { ReviewFragmentCaptionControls } from './caption-controls';
import { ClipOwnerField } from './clip-owner-field';
import { ReviewInspectorSections } from './inspector-sections';

/** Navigation uses result intervals. The timing fields still edit the original word clock. */
export function reviewTextJumpInterval(fragment: ReviewTextFragment) {
  const ranges = fragment.materialTime
    ? speechPieces(fragment, fragment.materialTime).ranges
    : [fragment];
  return {
    available: ranges.length > 0,
    interval: ranges.length
      ? ranges
          .map(({ start, end }) => `${formatSpeechTime(start)}–${formatSpeechTime(end)}`)
          .join(' · ')
      : translate('gallery.videoReview.reportExcluded'),
  };
}

/** List navigation remains independent of the expanded phrase editor. */
function PhraseSummary({
  phrase,
  jump,
  selected,
  onSelect,
  expanded,
  batch,
  index,
  onToggle,
  onJump,
  playing,
  disabled,
}: {
  phrase: Pick<ReviewSpeechPhrase, 'start' | 'end' | 'text'>;
  jump: ReturnType<typeof reviewTextJumpInterval>;
  selected: boolean;
  onSelect(): void;
  expanded: boolean;
  batch: boolean;
  index?: number | undefined;
  onToggle?: (() => void) | undefined;
  onJump?: (() => void) | undefined;
  playing: boolean;
  disabled: boolean;
}) {
  const { interval } = jump;
  const jumpDescription = `${index === undefined ? '' : `${index + 1} · `}${interval}`;
  const content = (
    <>
      {onToggle ? (
        <ChevronDown size={14} className={`shrink-0 ${expanded ? '' : '-rotate-90'}`} />
      ) : null}
      {playing && (
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--sniptale-color-accent)]"
        />
      )}
      {!expanded && (
        <TextWithOverflowHint
          className="min-w-0 flex-1 truncate"
          text={phrase.text || translate('gallery.videoReview.speechText')}
        />
      )}
      {!onJump && (
        <>
          {index !== undefined ? (
            <span className="shrink-0 tabular-nums text-[var(--sniptale-color-text-muted)]">
              {index + 1}
            </span>
          ) : null}
          <span className="shrink-0 tabular-nums text-[var(--sniptale-color-text-muted)]">
            {interval}
          </span>
        </>
      )}
    </>
  );
  return (
    <div
      className={[
        'flex min-w-0 items-center gap-2 text-xs',
        onToggle ? '' : 'border-b border-[var(--sniptale-color-border-soft)] pb-2',
      ].join(' ')}
    >
      {batch && (
        <HistoryCheckbox
          label={translate('gallery.videoReview.speechSelectPhrase')}
          checked={selected}
          onChange={onSelect}
        />
      )}
      {onToggle ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          disabled={disabled}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {content}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2">{content}</span>
      )}
      {onJump && (
        <ReviewButton
          label={translate('gallery.videoReview.speechJump')}
          aria-description={jumpDescription}
          title={`${translate('gallery.videoReview.speechJump')} · ${jumpDescription}`}
          className={`${reviewTextButtonClassName} min-w-0 max-w-full gap-1 !px-1`}
          onClick={onJump}
          disabled={!jump.available}
        >
          {index !== undefined ? (
            <span className="shrink-0 tabular-nums text-[var(--sniptale-color-text-muted)]">
              {index + 1}
            </span>
          ) : null}
          <span className="truncate tabular-nums text-[var(--sniptale-color-text-muted)]">
            {interval}
          </span>
          <LocateFixed size={14} aria-hidden="true" />
        </ReviewButton>
      )}
    </div>
  );
}

export type ReviewTextSelection = {
  start: number;
  end: number;
};

// Stepping keeps the focused field mounted. Only the same phrase can restore a split position.
function PhraseTextarea({
  fragmentId,
  textarea,
  selection,
  documentView,
  ...props
}: React.ComponentPropsWithoutRef<typeof TextareaField> & {
  fragmentId: string;
  textarea: React.RefObject<HTMLTextAreaElement | null>;
  selection: ReviewTextSelection | undefined;
  documentView: boolean;
}) {
  const previousFragment = useRef<string | null>(null);
  useLayoutEffect(() => {
    const field = textarea.current;
    if (!field || previousFragment.current === fragmentId) return;
    const first = previousFragment.current === null;
    previousFragment.current = fragmentId;
    if (first && !selection) return;
    const max = field.value.length;
    const start = Math.min(Math.max(0, selection?.start ?? 0), max);
    const end = Math.min(Math.max(start, selection?.end ?? start), max);
    if (field.selectionStart !== start || field.selectionEnd !== end) {
      field.setSelectionRange(start, end);
    }
  }, [fragmentId, selection, textarea]);
  useLayoutEffect(() => {
    const field = textarea.current;
    const scroll = field?.closest<HTMLElement>('.review-inspector-scroll');
    if (!field || !scroll || documentView) return;
    // Chromium sizes the field from its own content. Only its external height budget
    // depends on inspector geometry, not the current keystroke or scrollHeight.
    let frame = 0;
    const resize = () => {
      const rect = field.getBoundingClientRect();
      const bottom = scroll.getBoundingClientRect().bottom;
      const contentBottom = scroll.lastElementChild?.getBoundingClientRect().bottom ?? rect.bottom;
      const budget = Math.max(
        128,
        bottom - rect.top - Math.max(0, contentBottom - rect.bottom) - 12
      );
      field.style.maxHeight = `${budget}px`;
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    };
    resize();
    field.style.setProperty('field-sizing', 'content');
    field.style.minHeight = '128px';
    field.style.overflowY = 'auto';
    const observer = new ResizeObserver(schedule);
    observer.observe(scroll);
    window.addEventListener('resize', schedule);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      field.style.removeProperty('field-sizing');
      field.style.removeProperty('min-height');
      field.style.removeProperty('max-height');
      field.style.removeProperty('overflow-y');
    };
  }, [documentView, textarea]);
  return <TextareaField {...props} ref={textarea} />;
}

/** Standalone text uses the same phrase row and form controls without an audio controller. */
export function ReviewTextPhrase(props: {
  fragment: ReviewTextFragment;
  documentView?: boolean;
  /** Selected inspector uses categories; document and speech cards retain their default layout. */
  inspector?: boolean;
  visible?: boolean;
  next?: ReviewTextFragment | 'filtered' | undefined;
  editor: Pick<
    ReturnType<typeof useReviewText>,
    | 'change'
    | 'split'
    | 'splitAtPlayhead'
    | 'merge'
    | 'remove'
    | 'playhead'
    | 'captions'
    | 'endTyping'
  > & { error?: ReturnType<typeof useReviewText>['error'] };
  expanded: boolean;
  selected?: boolean;
  batch?: boolean;
  index?: number;
  busy: boolean;
  limit: number;
  focus?: boolean | undefined;
  focusRevision?: number | undefined;
  textSelection?: ReviewTextSelection | undefined;
  onTextSelectionChange?: ((selection: ReviewTextSelection) => void) | undefined;
  onToggle?(): void;
  onSelect?(): void;
  onJump(): void;
  actions?: React.ReactNode;
  operations?: React.ReactNode;
}) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [localSelection, setLocalSelection] = useState<ReviewTextSelection & { id: string }>();
  const fragment = props.fragment;
  const mergeTarget = props.next === 'filtered' ? undefined : props.next;
  const selection = props.onTextSelectionChange
    ? props.textSelection
    : localSelection?.id === fragment.id
      ? localSelection
      : undefined;
  const caret = Math.min(Math.max(0, selection?.start ?? 0), fragment.text.length);
  const playhead = props.editor.playhead(fragment);
  const boundary = reviewTextSplitBoundary(fragment, caret);
  const canSplit =
    caret > 0 &&
    caret < fragment.text.length &&
    (!!boundary || (playhead > fragment.start && playhead < fragment.end));
  useEffect(() => {
    if (props.focus && props.expanded) {
      textarea.current?.focus({ preventScroll: true });
      textarea.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [props.focus, props.expanded, props.focusRevision]);
  if (props.visible === false && !props.expanded) return null;
  const jump = reviewTextJumpInterval(fragment);
  const { interval } = jump;
  const Visibility = fragment.showInVideo ? Eye : EyeOff;
  const text = (
    <>
      <PhraseTextarea
        fragmentId={fragment.id}
        textarea={textarea}
        selection={selection}
        documentView={!!props.documentView}
        rows={6}
        maxLength={16000}
        label={translate('gallery.videoReview.speechText')}
        value={fragment.text}
        disabled={props.busy}
        onChange={(text) => props.editor.change(fragment.id, { text })}
        onBlur={() => props.editor.endTyping()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') props.editor.endTyping();
        }}
        onSelect={() => {
          const start = textarea.current?.selectionStart ?? 0;
          const end = textarea.current?.selectionEnd ?? start;
          if (props.onTextSelectionChange) {
            props.onTextSelectionChange({ start, end });
          } else {
            setLocalSelection({ id: fragment.id, start, end });
          }
        }}
      />
      <div className="review-text-phrase-toolbar">
        <ReviewButton
          label={translate('gallery.videoReview.textFragmentSplit')}
          className={`${reviewTextButtonClassName} !w-8 !px-0`}
          disabled={props.busy || !canSplit}
          title={
            canSplit
              ? translate('gallery.videoReview.textFragmentSplit')
              : translate('gallery.videoReview.textFragmentSplitHint')
          }
          onClick={() =>
            boundary
              ? props.editor.split(fragment.id, caret)
              : props.editor.splitAtPlayhead(fragment.id, caret)
          }
        >
          <Scissors size={14} />
        </ReviewButton>
        {props.next && (
          <ReviewButton
            label={translate('gallery.videoReview.textFragmentMerge')}
            className={`${reviewTextButtonClassName} !w-8 !px-0`}
            disabled={props.busy || !mergeTarget}
            onClick={() => {
              if (mergeTarget) props.editor.merge(fragment.id, mergeTarget.id);
            }}
          >
            <Merge size={14} />
          </ReviewButton>
        )}
        {props.documentView && !props.inspector && (
          <ReviewButton
            label={translate('gallery.videoReview.speechJump')}
            aria-description={interval}
            title={`${translate('gallery.videoReview.speechJump')} · ${interval}`}
            className={`${reviewTextButtonClassName} min-w-0 max-w-full !px-1.5 gap-1 tabular-nums`}
            disabled={props.busy || !jump.available}
            onClick={props.onJump}
          >
            <LocateFixed size={13} aria-hidden="true" />
            <span className="truncate">{interval}</span>
          </ReviewButton>
        )}
        {props.actions}
        <ReviewButton
          label={translate(
            fragment.showInVideo
              ? 'gallery.videoReview.hideFromVideo'
              : 'gallery.videoReview.showInVideo'
          )}
          className={`${reviewTextButtonClassName} !w-8 !px-0`}
          disabled={props.busy}
          onClick={() => props.editor.change(fragment.id, { showInVideo: !fragment.showInVideo })}
        >
          <Visibility size={14} aria-hidden="true" />
        </ReviewButton>
        <ReviewButton
          label={translate('gallery.videoReview.textFragmentDelete')}
          className={`${reviewDeleteButtonClassName} ml-auto !w-8 !px-0`}
          disabled={props.busy}
          onClick={() => props.editor.remove([fragment.id])}
        >
          <Trash2 size={14} />
        </ReviewButton>
      </div>
      {props.inspector && (
        <ClipOwnerField kind="caption" itemId={fragment.id} disabled={props.busy} />
      )}
      {props.next === 'filtered' && (
        <p role="status" className="review-text-form-note">
          {translate('gallery.videoReview.textFragmentMergeFiltered')}
        </p>
      )}
      {props.operations}
    </>
  );
  const trackHidden =
    (props.documentView || props.inspector) &&
    fragment.showInVideo &&
    !props.editor.captions.enabled;
  const appearance = (
    <>
      {trackHidden && (
        <p role="status" className="review-text-form-note">
          {translate('gallery.videoReview.textFragmentCaptionsOff')}
        </p>
      )}
      <ReviewFragmentCaptionControls
        presentation={props.inspector ? 'inline' : 'disclosure'}
        fragment={fragment}
        settings={props.editor.captions}
        disabled={props.busy}
        onChange={(patch) => props.editor.change(fragment.id, patch)}
      />
    </>
  );
  return (
    <article
      className={[
        'min-w-0 space-y-2 py-2',
        props.onToggle ? 'border-t border-[var(--sniptale-color-border-soft)]' : '',
      ].join(' ')}
      data-ui="gallery.videoReview.textPhrase"
      data-text-id={fragment.id}
    >
      {!props.documentView && !props.inspector && (
        <PhraseSummary
          phrase={fragment}
          jump={jump}
          selected={props.selected ?? false}
          onSelect={props.onSelect ?? (() => undefined)}
          expanded={props.expanded}
          batch={props.batch ?? false}
          index={props.index}
          onToggle={props.onToggle}
          onJump={props.onJump}
          playing={playhead >= fragment.start && playhead < fragment.end}
          disabled={props.busy}
        />
      )}
      {props.expanded && (
        <>
          {props.inspector && props.editor.error && (
            <p role="alert" className="review-text-form-alert">
              {translate(
                props.editor.error === 'alignment'
                  ? 'gallery.videoReview.textFragmentSplitHint'
                  : 'gallery.videoReview.textFragmentInvalid'
              )}
            </p>
          )}
          {props.inspector ? (
            <ReviewInspectorSections
              sections={[
                {
                  id: 'content',
                  label: translate('videoEditor.effectsLibrary.objectText'),
                  icon: Type,
                  content: text,
                },
                {
                  id: 'appearance',
                  label: translate('videoEditor.effectsLibrary.objectAppearance'),
                  icon: Palette,
                  content: appearance,
                },
              ]}
            />
          ) : (
            <>
              {text}
              {appearance}
            </>
          )}
          {!props.inspector && (
            <ReviewDetails
              preferenceId="group:text-timing"
              label={translate('gallery.videoReview.intervalBounds')}
            >
              <ReviewNumberRow
                label={translate('gallery.videoReview.textFragmentStart')}
                unit="s"
                value={fragment.start}
                min={0}
                max={fragment.end - 0.01}
                step={0.01}
                precision={2}
                disabled={props.busy}
                onChange={(start) => props.editor.change(fragment.id, { start })}
              />
              <ReviewNumberRow
                label={translate('gallery.videoReview.textFragmentEnd')}
                unit="s"
                value={fragment.end}
                min={fragment.start + 0.01}
                max={props.limit}
                step={0.01}
                precision={2}
                disabled={props.busy}
                onChange={(end) => props.editor.change(fragment.id, { end })}
              />
            </ReviewDetails>
          )}
        </>
      )}
    </article>
  );
}
