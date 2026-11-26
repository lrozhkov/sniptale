import { ChevronRight, FolderOpen } from 'lucide-react';
import { AudioLibrarySelection } from '../../composition/audio-library/selection';
import { UnsupportedAudioFileError } from '../../workflows/video-review/audio-import';
import { translate } from '../../platform/i18n';
import type { useReviewTextVoiceOperation } from './use-text-voice';
import './preset-drawer.css';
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

/** Gallery keeps its preparation and cancellation authority around the shared audio picker. */
export function ReviewTextVoiceGallery(props: {
  operation: ReturnType<typeof useReviewTextVoiceOperation>;
  disabled?: boolean | undefined;
  hasTake?: boolean | undefined;
}) {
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
      <AudioLibrarySelection
        onSelect={props.operation.prepareLocal}
        onClose={() => {
          props.operation.cancel();
          props.operation.clearError();
        }}
        describeSelectionError={describeAudioSelectionError}
        trigger={(open) => (
          <button
            type="button"
            className="review-preset-trigger review-text-voice-gallery-trigger"
            aria-label={label}
            title={label}
            disabled={props.disabled || props.operation.running}
            onClick={open}
          >
            <FolderOpen size={16} aria-hidden="true" />
            <span className="review-text-voice-gallery-caption">
              <span className="review-text-voice-gallery-title">{label}</span>
              <span className="review-text-voice-gallery-hint">{hint}</span>
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        )}
      />
    </div>
  );
}
