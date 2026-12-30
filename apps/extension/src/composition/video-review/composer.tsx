import { CompactTextarea } from '../../ui/compact-inspector-controls/primitives';
import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { Check, SquareDashed, X } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { VoiceInputButton } from '../voice-input/button';
import type { ReviewAnnotation, ReviewNoteContext } from '../../features/video/review/types';
import {
  ReviewButton,
  ReviewInterval,
  reviewTextButtonClassName,
  reviewTimeLabel,
} from './controls';
import { useReviewVoice } from './voice';

function reviewNoteAnchorText(anchor: ReviewNoteContext): string {
  if (anchor.kind === 'project') return translate('gallery.videoReview.generalNote');
  if (anchor.kind === 'element') return translate('gallery.videoReview.elementNote');
  return anchor.kind === 'point'
    ? reviewTimeLabel(anchor.time)
    : `${reviewTimeLabel(anchor.start)}–${reviewTimeLabel(anchor.end)}`;
}

function syncTextareaHeight(field: HTMLTextAreaElement): void {
  const scroller =
    typeof field.closest === 'function'
      ? field.closest<HTMLElement>('.review-inspector-scroll')
      : null;
  const previousScrollerTop = scroller?.scrollTop ?? 0;
  const previousFieldTop = field.scrollTop;
  field.style.height = '0px';
  const measured = field.scrollHeight;
  if (measured <= 0) {
    field.style.height = '';
  } else {
    const computed = typeof getComputedStyle === 'function' ? getComputedStyle(field) : null;
    const minHeight = computed ? Number.parseFloat(computed.minHeight) : Number.NaN;
    const maxHeight = computed ? Number.parseFloat(computed.maxHeight) : Number.NaN;
    let nextHeight = measured;
    if (Number.isFinite(minHeight) && minHeight > 0) {
      nextHeight = Math.max(nextHeight, minHeight);
    }
    if (Number.isFinite(maxHeight) && maxHeight > 0) {
      nextHeight = Math.min(nextHeight, maxHeight);
    }
    field.style.height = `${nextHeight}px`;
  }
  if (field.scrollTop !== previousFieldTop) field.scrollTop = previousFieldTop;
  if (scroller && scroller.scrollTop !== previousScrollerTop) {
    scroller.scrollTop = previousScrollerTop;
  }
}

/** Text and voice share one field; recovery stays silent and Save creates one history step. */
export function ReviewComposer(props: {
  annotation: ReviewAnnotation;
  busy: boolean;
  focusVersion?: number | undefined;
  notice?: string | null | undefined;
  onChange(value: ReviewAnnotation): void;
  onSave(): void;
  onDiscard(): void;
  onLeave?(): void;
}) {
  const composer = useRef<HTMLElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const noticeId = useId();
  const hasNotice = !!props.notice;
  const voice = useReviewVoice({
    annotation: props.annotation,
    textarea,
    onText: (text) => {
      if (!props.busy) props.onChange({ ...props.annotation, text });
    },
  });
  const cancelVoice = useRef(voice.cancel);
  cancelVoice.current = voice.cancel;
  useEffect(() => {
    if (props.busy) cancelVoice.current();
  }, [props.busy]);
  useLayoutEffect(() => {
    const field = textarea.current;
    if (!field) return;
    syncTextareaHeight(field);
  }, [props.annotation.id, props.annotation.text]);
  useEffect(() => {
    const owner = composer.current;
    if (!owner || typeof ResizeObserver === 'undefined') return;
    let lastWidth = owner.getBoundingClientRect().width;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      const nextWidth =
        entry?.contentBoxSize?.[0]?.inlineSize ??
        entry?.contentRect?.width ??
        owner.getBoundingClientRect().width;
      if (Math.abs(nextWidth - lastWidth) < 0.5) return;
      lastWidth = nextWidth;
      if (nextWidth <= 0) return;
      const field = textarea.current;
      if (field) syncTextareaHeight(field);
    });
    observer.observe(owner);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const field = textarea.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    const end = field.value.length;
    field.setSelectionRange(end, end);
    field.scrollIntoView?.({ block: 'nearest' });
  }, [props.annotation.id]);
  useEffect(() => {
    if (!props.focusVersion || !hasNotice) return;
    const field = textarea.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    const end = field.value.length;
    field.setSelectionRange(end, end);
    composer.current?.scrollIntoView?.({ block: 'nearest' });
  }, [props.focusVersion, hasNotice]);
  const { anchor } = props.annotation;
  const timedAnchor = anchor.kind === 'point' || anchor.kind === 'range';
  const dictating = voice.state.active || voice.state.pending;
  const voicePersistent = dictating || voice.state.errorCode !== null;
  const fieldLabel = translate('gallery.videoReview.commentText');
  return (
    <section
      ref={composer}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.key === 'Process') return;
        if (
          event.key === 'Escape' &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey
        ) {
          if (event.repeat) return;
          event.preventDefault();
          event.stopPropagation();
          if (props.busy) return;
          voice.cancel();
          props.onDiscard();
          return;
        }
        const inTextarea = event.target === textarea.current;
        if (
          inTextarea &&
          event.key === 'Enter' &&
          event.shiftKey &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey
        ) {
          event.stopPropagation();
          return;
        }
        const submitFromTextarea =
          inTextarea &&
          event.key === 'Enter' &&
          !event.shiftKey &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey;
        const submitWithModifier =
          event.key === 'Enter' &&
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          !event.shiftKey;
        if (submitFromTextarea || submitWithModifier) {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat || dictating || props.busy || !props.annotation.text.trim()) return;
          voice.cancel();
          props.onSave();
        }
      }}
      onBlur={(event) => {
        const target = event.relatedTarget;
        if (!(target instanceof Element) || event.currentTarget.contains(target)) return;
        if (target.closest('[data-ui="gallery.videoReview.stage"], [data-review-panel-resize]'))
          return;
        voice.cancel();
        props.onLeave?.();
      }}
      data-ui="gallery.videoReview.commentComposer"
      className="review-composer"
    >
      {timedAnchor && (
        <ReviewInterval
          start={anchor.kind === 'point' ? anchor.time : anchor.start}
          end={anchor.kind === 'point' ? anchor.time : anchor.end}
        />
      )}
      <div className="review-note-header">
        <div className="review-note-anchor min-w-0">
          <span
            className={
              timedAnchor
                ? 'review-note-timestamp-static text-xs tabular-nums'
                : 'review-note-anchor-label'
            }
          >
            {reviewNoteAnchorText(anchor)}
          </span>
        </div>
      </div>
      <CompactTextarea
        ref={textarea}
        aria-label={fieldLabel}
        aria-invalid={hasNotice || undefined}
        aria-describedby={hasNotice ? noticeId : undefined}
        placeholder={translate('gallery.videoReview.commentPlaceholder')}
        title={translate('gallery.videoReview.commentRegionHint')}
        value={props.annotation.text}
        disabled={props.busy}
        rows={1}
        maxLength={100_000}
        className="review-note-editor"
        onChange={(event) => {
          voice.cancel();
          props.onChange({ ...props.annotation, text: event.currentTarget.value });
        }}
        onSelect={voice.moveCaret}
      />
      <div className="review-composer-footer">
        <div className="review-composer-tools">
          <div
            className="sniptale-textarea-accessory"
            data-persistent={voicePersistent || undefined}
          >
            <VoiceInputButton
              dataUi="gallery.videoReview.voice"
              disabled={props.busy}
              state={voice.state}
              labels={{
                start: translate('gallery.videoReview.voiceStart'),
                stop: translate('gallery.videoReview.voiceStop'),
                error: translate('gallery.videoReview.voiceError'),
              }}
              onStart={voice.start}
              onStop={voice.stop}
              onCancel={voice.cancel}
            />
          </div>
        </div>
        <div className="review-composer-actions flex min-w-0 flex-wrap items-center justify-end gap-1">
          {voice.state.pending && (
            <span role="status">{translate('settings.voiceInput.phaseProcessingAsr')}</span>
          )}
          <ReviewButton
            leadingIcon={X}
            label={translate('gallery.videoReview.discard')}
            disabled={props.busy}
            onClick={() => {
              voice.cancel();
              props.onDiscard();
            }}
          />
          <ReviewButton
            leadingIcon={Check}
            label={translate('gallery.videoReview.save')}
            primary
            disabled={props.busy || dictating || !props.annotation.text.trim()}
            onClick={() => {
              voice.cancel();
              props.onSave();
            }}
          />
        </div>
      </div>
      {props.annotation.region ? (
        <ReviewButton
          label={translate('gallery.videoReview.removeRegion')}
          disabled={props.busy}
          className={`${reviewTextButtonClassName} mt-2`}
          onClick={() => {
            const { region: _region, ...annotation } = props.annotation;
            props.onChange(annotation);
          }}
        >
          <SquareDashed size={14} />
          <span>{translate('gallery.videoReview.removeRegion')}</span>
        </ReviewButton>
      ) : null}
      {props.notice ? (
        <p
          id={noticeId}
          role="status"
          data-ui="gallery.videoReview.commentRefusal"
          className="mt-2 text-xs text-[var(--sniptale-color-text-muted)]"
        >
          {props.notice}
        </p>
      ) : null}
      {voice.state.errorCode ? (
        <p role="alert" className="mt-2 text-xs text-[var(--sniptale-color-danger)]">
          {translate('gallery.videoReview.voiceError')}
        </p>
      ) : null}
    </section>
  );
}
