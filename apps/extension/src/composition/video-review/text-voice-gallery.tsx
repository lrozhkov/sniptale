import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, FolderOpen } from 'lucide-react';
import { audioLibraryRestrictionLabel, useAudioLibraryAudition } from '../audio-library/audition';
import type { AudioLibrarySelectionValue } from '../audio-library/selection';
import { UnsupportedAudioFileError } from '../../workflows/video-review/audio-import';
import { translate } from '../../platform/i18n';
import { ReviewAudioLibraryDrawer } from './audio-library-drawer';
import type { useReviewTextVoiceOperation } from './use-text-voice';
import '../../ui/preset-drawer/preset-drawer.css';
import './voiceover-inspector.css';

function describeAudioSelectionError(cause: unknown) {
  if (cause instanceof UnsupportedAudioFileError) {
    return translate(
      cause.reason === 'size'
        ? 'gallery.videoReview.musicTooLarge'
        : 'gallery.videoReview.musicUnsupported'
    );
  }
  if (cause instanceof Error && cause.message === 'duration') {
    return translate('gallery.videoReview.textVoiceAudioTooLong');
  }
  if (cause instanceof Error && cause.message === 'stale') {
    return translate('gallery.videoReview.speechChanged');
  }
  return undefined;
}

/** Gallery keeps its preparation, audition, and nested-drawer return authority around the audio drawer. */
export function ReviewTextVoiceGallery(props: {
  operation: ReturnType<typeof useReviewTextVoiceOperation>;
  disabled?: boolean | undefined;
  hasTake?: boolean | undefined;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pendingTriggerFocus = useRef(false);
  const [open, setOpen] = useState(false);
  const audition = useAudioLibraryAudition();
  const lifetime = useRef({ mounted: true, sessionGeneration: 0 });
  useEffect(() => {
    const owner = lifetime.current;
    owner.mounted = true;
    return () => {
      owner.mounted = false;
      owner.sessionGeneration += 1;
    };
  }, []);

  const triggerDisabled = Boolean(props.disabled || props.operation.running);

  useLayoutEffect(() => {
    if (open || triggerDisabled || !pendingTriggerFocus.current) return;
    pendingTriggerFocus.current = false;
    const button = triggerRef.current;
    if (!button || !button.isConnected || button.disabled || button.closest('[inert]')) return;
    const doc = button.ownerDocument;
    const active = doc.activeElement;
    const parentBack = button
      .closest('.review-detail-drawer')
      ?.querySelector<HTMLButtonElement>('.review-detail-back');
    if (!active || active === doc.body || active === parentBack) {
      button.focus({ preventScroll: true });
    }
  }, [open, triggerDisabled]);

  const close = () => {
    const owner = lifetime.current;
    owner.sessionGeneration += 1;
    audition.stop();
    audition.clear();
    props.operation.cancel();
    props.operation.clearError();
    if (owner.mounted) setOpen(false);
  };

  const choose = async (selection: AudioLibrarySelectionValue) => {
    const owner = lifetime.current;
    const sessionGeneration = owner.sessionGeneration;
    const captured = audition.capture(selection);
    audition.stop();
    const pending = props.operation.prepareLocal(captured);
    if (!pending) throw new Error('busy');
    await pending;
    if (!owner.mounted || sessionGeneration !== owner.sessionGeneration) return;
    audition.clear();
    setOpen(false);
  };

  const label = translate(
    props.hasTake
      ? 'gallery.videoReview.textVoiceReplaceAudio'
      : 'gallery.videoReview.textVoiceChooseAudio'
  );
  const hint = translate('gallery.videoReview.textVoiceAudioSourceHint');

  return (
    <div
      data-ui="gallery.videoReview.textVoiceGallery"
      className="review-text-voice-gallery min-w-0"
    >
      <button
        ref={triggerRef}
        type="button"
        className="review-preset-trigger review-text-voice-gallery-trigger"
        aria-label={label}
        title={label}
        disabled={triggerDisabled}
        onClick={() => {
          pendingTriggerFocus.current = false;
          lifetime.current.sessionGeneration += 1;
          setOpen(true);
        }}
      >
        <FolderOpen size={16} aria-hidden="true" />
        <span className="review-text-voice-gallery-caption">
          <span className="review-text-voice-gallery-title">{label}</span>
          <span className="review-text-voice-gallery-hint">{hint}</span>
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      {open && (
        <ReviewAudioLibraryDrawer
          nested
          restoreOnRemoval
          label={translate('gallery.videoReview.textVoiceAudioGallery')}
          anchor={triggerRef.current}
          restoreFocus={() => {
            const button = triggerRef.current;
            if (button && button.isConnected && !button.disabled) {
              pendingTriggerFocus.current = false;
              return button;
            }
            pendingTriggerFocus.current = true;
            return (
              button
                ?.closest('.review-detail-drawer')
                ?.querySelector<HTMLButtonElement>('.review-detail-back') ?? null
            );
          }}
          onClose={close}
          onSelect={(id) => choose({ kind: 'library', id })}
          onUpload={(file) => choose({ kind: 'file', file })}
          describeSelectionError={describeAudioSelectionError}
          getPreviewAudio={audition.getPreviewAudio}
          onPreview={audition.audition}
          onStopPreview={audition.stop}
          {...audition.playback}
          unavailable={audioLibraryRestrictionLabel}
        />
      )}
    </div>
  );
}
