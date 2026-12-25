import { useRef } from 'react';
import { reviewInspectorActions, ReviewInspectorSections } from './inspector-sections';
import { SequenceGainFields } from './sequence-audio';
import { AudioLines, RotateCcw, Trash2, VolumeX } from 'lucide-react';
import { translate } from '../../platform/i18n';
import type { useReviewAudio } from './use-review-audio';
import { DraftNumericRow as ReviewNumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import {
  ReviewButton,
  ReviewDetails,
  ReviewInterval,
  ReviewMuteVolumeRow,
  reviewDeleteButtonClassName,
  reviewTextButtonClassName,
} from './controls';

/** Manual source gain is independent from the speed edit's linked mute. */
export function ReviewOriginalAudioInspector(props: {
  audio: Pick<
    ReturnType<typeof useReviewAudio>,
    'selectedOriginal' | 'patchOriginal' | 'removeOriginal' | 'sequenceAudio'
  >;
  duration: number;
  speedMuted: boolean;
  originalMuted?: boolean;
}) {
  const range = props.audio.selectedOriginal;
  const lastVolumeRef = useRef(1);
  if (range && range.volume > 0) lastVolumeRef.current = range.volume;
  if (!range) return null;

  const maxVolume = range.origin && range.origin !== 'manual' ? 100 : 200;
  const isMuted = range.volume === 0;
  const toggleMute = () => {
    if (isMuted) {
      props.audio.patchOriginal(range.id, {
        volume: Math.min(maxVolume / 100, lastVolumeRef.current || 1),
      });
    } else {
      lastVolumeRef.current = range.volume;
      props.audio.patchOriginal(range.id, { volume: 0 });
    }
  };

  return (
    <div className="min-w-0 space-y-3">
      <ReviewInterval start={range.start} end={range.end} />
      <ReviewInspectorSections
        sections={[
          {
            id: 'audio',
            label: translate('videoEditor.sidebar.inspectorGroupAudio'),
            icon: AudioLines,
            content: (
              <div className="min-w-0">
                <ReviewDetails
                  level="group"
                  label={translate('gallery.videoReview.audioOriginal')}
                  preferenceId="original-audio:mixer"
                  initiallyOpen
                >
                  <div className="sniptale-parameter-stack">
                    <ReviewMuteVolumeRow muted={isMuted} onToggleMute={toggleMute}>
                      <ReviewNumberRow
                        label={translate('gallery.videoReview.volume')}
                        rangePresentation="field"
                        scrubMin={0}
                        scrubMax={maxVolume}
                        scrubStep={1}
                        unit="%"
                        min={0}
                        max={maxVolume}
                        step={1}
                        precision={0}
                        value={range.volume * 100}
                        onChange={(value) =>
                          props.audio.patchOriginal(range.id, { volume: value / 100 })
                        }
                      />
                    </ReviewMuteVolumeRow>
                    {range.origin === 'take' && (
                      <p className="px-2 text-xs text-[var(--sniptale-color-text-muted)]">
                        {translate('gallery.videoReview.textVoiceMuteLinked')}
                      </p>
                    )}
                    {props.speedMuted ? (
                      <p className="px-2 text-xs text-[var(--sniptale-color-text-muted)]">
                        {translate('gallery.videoReview.audioRangeSpeedHint')}
                      </p>
                    ) : null}
                    {props.originalMuted ? (
                      <p role="status" className="review-inspector-notice">
                        {translate('gallery.videoReview.originalAudioMutedHint')}
                      </p>
                    ) : null}
                    {props.audio.sequenceAudio && range.origin === 'manual' && (
                      <ReviewButton
                        label={translate('gallery.videoReview.sequenceGainReset')}
                        className={`${reviewTextButtonClassName} !w-full justify-start`}
                        disabled={range.volume === 1}
                        onClick={() => props.audio.patchOriginal(range.id, { volume: 1 })}
                      >
                        <RotateCcw size={14} aria-hidden="true" />
                        <span>{translate('gallery.videoReview.sequenceGainReset')}</span>
                      </ReviewButton>
                    )}
                  </div>
                </ReviewDetails>
                {props.audio.sequenceAudio && range.origin === 'manual' && (
                  <ReviewDetails
                    level="group"
                    label={translate('gallery.videoReview.interval')}
                    preferenceId="original-audio:interval"
                    initiallyOpen
                  >
                    <div className="sniptale-parameter-stack">
                      {(['start', 'end'] as const).map((edge) => (
                        <ReviewNumberRow
                          key={edge}
                          stepperPlacement="sides"
                          value={range[edge]}
                          label={translate(
                            edge === 'start'
                              ? 'gallery.videoReview.rangeStart'
                              : 'gallery.videoReview.rangeEnd'
                          )}
                          unit="s"
                          precision={3}
                          step={0.01}
                          min={edge === 'start' ? 0 : range.start + 0.001}
                          max={edge === 'start' ? range.end - 0.001 : props.duration}
                          onChange={(value) =>
                            props.audio.patchOriginal(range.id, { [edge]: value })
                          }
                        />
                      ))}
                    </div>
                  </ReviewDetails>
                )}
                {range.origin === 'manual' && <SequenceGainFields id={range.id} />}
              </div>
            ),
          },
          reviewInspectorActions(
            <>
              <ReviewButton
                label={translate('gallery.videoReview.muteAudioRange')}
                className={`${reviewTextButtonClassName} !w-full justify-start`}
                onClick={() => props.audio.patchOriginal(range.id, { volume: 0 })}
              >
                <VolumeX size={15} aria-hidden="true" />
                <span>{translate('gallery.videoReview.muteAudioRange')}</span>
              </ReviewButton>
              <ReviewButton
                selectionAction="delete"
                label={translate('gallery.videoReview.removeEdit')}
                className={`${reviewDeleteButtonClassName} !w-full justify-start`}
                onClick={() => props.audio.removeOriginal(range.id)}
              >
                <Trash2 size={15} aria-hidden="true" />
                <span>{translate('gallery.videoReview.removeEdit')}</span>
              </ReviewButton>
            </>
          ),
        ]}
      />
    </div>
  );
}
