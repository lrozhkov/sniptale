import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { formatNumber, translate, useAppLocale } from '../../platform/i18n';
import { TextareaField, ToggleField } from '../../ui/compact-inspector-controls';
import { DraftNumericRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { DIRECT_VOICE_TAKE_LIMIT } from '../../workflows/video-review/direct-voice';
import { ReviewButton, ReviewDetails } from './controls';
import { ReviewConfirmation } from './review-dialog';
import { ReviewDetailDrawerFooter } from './preset-drawer';
import { useStandaloneNavigationBlock } from './standalone-navigation';
import { TextVoiceResults, TextVoiceSettings, TextVoiceStatus } from './text-voice-panel';
import { useDirectVoice } from './use-direct-voice';
import type { ReviewTextVoiceAccess } from './use-text-voice';
import type { useReviewVoiceoverRecording } from './voiceover-recording';

type Props = {
  access: ReviewTextVoiceAccess;
  voiceover: Pick<
    ReturnType<typeof useReviewVoiceoverRecording>,
    'opener' | 'close' | 'requestClose'
  >;
  placement: { at: number; end: number; duration: number };
  onApplied(clipId: string, textId?: string): void;
};

export function AiVoiceoverPanel({ access, voiceover, placement, onApplied }: Props) {
  const { duration } = placement;
  const [at, setAt] = useState(placement.at);
  const [end, setEnd] = useState(placement.end);
  const [subtitles, setSubtitles] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const locale = useAppLocale();
  const seconds = (value: number) => formatNumber(value, { maximumFractionDigits: 3 }, locale);
  const draft = useDirectVoice(access, { at, end, subtitles });
  const { text, count, operation, ordered, pending, disabled, complete, long, capacity, overrun } =
    draft;
  const autosaveEnabled = access.session.getSnapshot().autosaveEnabled;
  const changed = !!text.trim() || !!ordered.length;
  useStandaloneNavigationBlock(changed || disabled);
  const close = () => {
    if (operation.running) {
      operation.cancel();
      return;
    }
    if (pending) return;
    if (changed) setConfirm(true);
    else voiceover.close();
  };
  useLayoutEffect(() => {
    const owner = voiceover.requestClose;
    owner.current = close;
    return () => {
      owner.current = null;
    };
  });
  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const trigger = voiceover.opener.current;
    return () => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [voiceover.opener]);
  const finished = useRef(false);
  useEffect(() => {
    if (
      finished.current ||
      operation.running ||
      !complete ||
      !ordered.every((t) => operation.accepted.includes(t.clipId))
    )
      return;
    finished.current = true;
    onApplied(ordered[0]!.clipId, subtitles ? ordered[0]!.textSnapshot.textId : undefined);
  }, [operation, complete, ordered, onApplied, subtitles]);
  const available = translate('gallery.videoReview.aiVoiceoverAvailable').replace(
    '{time}',
    seconds(Math.max(0, end - at))
  );
  const insufficient = overrun;
  const issue =
    count > DIRECT_VOICE_TAKE_LIMIT
      ? translate('gallery.videoReview.aiVoiceoverLimit')
      : long >= 0
        ? translate('gallery.videoReview.aiVoiceoverSplit').replace('{line}', String(long + 1))
        : insufficient > 1e-9
          ? translate('gallery.videoReview.aiVoiceoverShort').replace(
              '{time}',
              seconds(Math.ceil(insufficient * 1000) / 1000)
            )
          : !capacity
            ? translate('gallery.videoReview.aiVoiceoverCapacity')
            : null;
  return (
    <section
      className="review-text-form review-text-form-grid py-2"
      data-ui="gallery.videoReview.aiVoiceover"
      onKeyDown={(event) => {
        if (confirm) return;
        event.stopPropagation();
        if (
          event.key === 'Escape' &&
          !event.nativeEvent.isComposing &&
          !event.defaultPrevented &&
          !event.repeat
        ) {
          event.preventDefault();
          close();
        }
      }}
    >
      <TextareaField
        ref={field}
        label={translate('gallery.videoReview.aiVoiceoverText')}
        disabled={disabled}
        rows={4}
        minHeightClassName="min-h-24"
        value={text}
        onChange={draft.change}
        aria-invalid={long >= 0 || count > DIRECT_VOICE_TAKE_LIMIT}
      />
      <div>
        <p className="review-text-form-note">{translate('gallery.videoReview.aiVoiceoverHint')}</p>
        <p className="review-text-form-note tabular-nums">
          {translate('gallery.videoReview.aiVoiceoverCount')
            .replace('{count}', String(count))
            .replace('{requests}', String(count - ordered.length))}
        </p>
      </div>
      <div className="sniptale-parameter-stack min-w-0">
        <ReviewDetails
          preferenceId="ai-voiceover-interval"
          label={`${translate('gallery.videoReview.interval')} · ${available}`}
        >
          <DraftNumericRow
            label={translate('gallery.videoReview.aiVoiceoverStart')}
            value={at}
            unit="s"
            min={0}
            max={duration}
            precision={3}
            step={0.001}
            disabled={disabled}
            onChange={setAt}
          />
          <DraftNumericRow
            label={translate('gallery.videoReview.aiVoiceoverEnd')}
            value={end}
            unit="s"
            min={0}
            max={duration}
            precision={3}
            step={0.001}
            disabled={disabled}
            onChange={setEnd}
          />
        </ReviewDetails>
        <ToggleField
          label={translate('gallery.videoReview.aiVoiceoverSubtitles')}
          value={subtitles}
          disabled={disabled}
          onChange={setSubtitles}
        />
        {(access.sourceAudioAvailable?.() || operation.muteSource) && (
          <ToggleField
            label={translate('gallery.videoReview.textVoiceMuteSource')}
            value={operation.muteSource}
            disabled={disabled}
            onChange={operation.setMuteSource}
          />
        )}
      </div>
      {issue && (
        <p role="alert" className="review-text-form-alert">
          {issue}
        </p>
      )}
      {!autosaveEnabled && operation.remaining > 0 && (
        <p className="review-text-form-note">
          {translate('gallery.videoReview.textVoiceSaveDisclosure')}
        </p>
      )}
      <TextVoiceSettings
        active
        direct
        count={count}
        operation={operation}
        disabled={pending}
        canGenerate={draft.canGenerate}
        autosaveEnabled={autosaveEnabled}
        onIdleEscape={close}
      />
      <TextVoiceStatus operation={operation} source="ai" />
      {pending && !operation.running && (
        <p role="alert" className="review-text-form-alert">
          {translate('gallery.videoReview.aiVoiceoverPending')}
        </p>
      )}
      <TextVoiceResults source="ai" operation={{ ...operation, previews: ordered }} batchOnly />
      {!!ordered.length && (
        <p className="review-text-form-note tabular-nums">
          {translate('gallery.videoReview.aiVoiceoverDuration').replace(
            '{time}',
            seconds(draft.total)
          )}
        </p>
      )}
      {complete && (
        <ReviewDetailDrawerFooter>
          <ReviewButton
            primary
            label={translate('gallery.videoReview.speechApply')}
            leadingIcon={Check}
            className="review-text-footer-command"
            disabled={operation.running || (!pending && !!issue)}
            onClick={() => operation.apply(ordered)}
          >
            {translate('gallery.videoReview.speechApply')}
          </ReviewButton>
        </ReviewDetailDrawerFooter>
      )}
      {confirm && (
        <ReviewConfirmation
          title={translate('gallery.videoReview.aiVoiceoverClose')}
          cancel={() => setConfirm(false)}
        >
          <ProductModalBody compact>
            {translate('gallery.videoReview.aiVoiceoverDiscard')}
          </ProductModalBody>
          <ProductModalFooter compact>
            <ProductActionButton compact tone="secondary" onClick={() => setConfirm(false)}>
              {translate('gallery.videoReview.resetCancel')}
            </ProductActionButton>
            <ProductActionButton compact tone="primary" onClick={voiceover.close}>
              {translate('gallery.videoReview.aiVoiceoverConfirm')}
            </ProductActionButton>
          </ProductModalFooter>
        </ReviewConfirmation>
      )}
    </section>
  );
}
