import { TextareaField } from '../../ui/compact-inspector-controls';
import { useEffect, useRef } from 'react';
import { SquareDashed } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { VoiceInputButton } from '../../composition/voice-input/button';
import type { ReviewAnnotation } from '../../features/video/review/types';
import { ReviewButton, ReviewInterval, reviewTextButtonClassName } from './controls';
import { useReviewVoice } from './voice';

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
  const textarea = useRef<HTMLTextAreaElement>(null);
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
  useEffect(() => {
    const field = textarea.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    const end = field.value.length;
    field.setSelectionRange(end, end);
    field.scrollIntoView?.({ block: 'nearest' });
  }, [props.annotation.id]);
  useEffect(() => {
    if (!props.focusVersion) return;
    const field = textarea.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    const end = field.value.length;
    field.setSelectionRange(end, end);
  }, [props.focusVersion]);
  const { anchor } = props.annotation;
  return (
    <section
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.key === 'Process' || event.repeat) return;
        if (
          event.key === 'Escape' &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (props.busy) return;
          voice.cancel();
          props.onDiscard();
          return;
        }
        if (
          event.key === 'Enter' &&
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          !event.shiftKey
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (props.busy || !props.annotation.text.trim()) return;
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
      className="sniptale-parameter-stack rounded-[var(--sniptale-radius-sm)] border
        border-[var(--sniptale-color-border-soft)] p-3"
    >
      <ReviewInterval
        start={anchor.kind === 'point' ? anchor.time : anchor.start}
        end={anchor.kind === 'point' ? anchor.time : anchor.end}
      />
      <div className="grid min-w-0 gap-2">
        <TextareaField
          ref={textarea}
          label={translate('gallery.videoReview.commentText')}
          placeholder={translate('gallery.videoReview.commentPlaceholder')}
          title={translate('gallery.videoReview.commentRegionHint')}
          value={props.annotation.text}
          disabled={props.busy}
          rows={4}
          maxLength={100_000}
          onChange={(text) => {
            voice.cancel();
            props.onChange({ ...props.annotation, text });
          }}
          onSelect={voice.moveCaret}
          accessoryPersistent={
            voice.state.active || voice.state.pending || voice.state.errorCode !== null
          }
          accessory={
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
          }
        />
        <div className="review-composer-actions flex min-w-0 flex-wrap items-center justify-end gap-1">
          <ReviewButton
            label={translate('gallery.videoReview.discard')}
            disabled={props.busy}
            onClick={() => {
              voice.cancel();
              props.onDiscard();
            }}
          />
          <ReviewButton
            label={translate('gallery.videoReview.save')}
            primary
            disabled={props.busy || !props.annotation.text.trim()}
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
          className={reviewTextButtonClassName}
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
          role="status"
          data-ui="gallery.videoReview.commentRefusal"
          className="text-xs text-[var(--sniptale-color-text-muted)]"
        >
          {props.notice}
        </p>
      ) : null}
      {voice.state.errorCode ? (
        <p role="alert" className="text-xs text-[var(--sniptale-color-danger)]">
          {translate('gallery.videoReview.voiceError')}
        </p>
      ) : null}
    </section>
  );
}
