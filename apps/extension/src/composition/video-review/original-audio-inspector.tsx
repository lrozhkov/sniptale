import { InspectorGroupReset } from '../../ui/compact-inspector-controls/disclosure';
import { useLayoutEffect, useRef } from 'react';
import { reviewInspectorActions, ReviewInspectorSections } from './inspector-sections';
import { useSequenceGainFields } from './sequence-audio';
import { AudioLines, ChartSpline, Trash2, VolumeX } from 'lucide-react';
import { translate } from '../../platform/i18n';
import type { useReviewAudio } from './use-review-audio';
import { InspectorColumn } from '../../ui/compact-inspector-controls/layout';
import { DraftNumericRow as ReviewNumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import {
  ReviewButton,
  ReviewDetails,
  ReviewInterval,
  ReviewMixerMute,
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
  const gain = useSequenceGainFields(range?.origin === 'manual' ? range.id : undefined);
  const lastAudible = useRef<typeof range>(null);
  useLayoutEffect(() => {
    if (range && range.volume > 0) lastAudible.current = range;
    else if (lastAudible.current?.id !== range?.id) lastAudible.current = null;
  }, [range]);
  if (!range) return null;

  const gains = props.audio.sequenceAudio?.track.gains ?? [];
  const previous = gains.findLast((item) => item.id !== range.id && item.end <= range.start);
  const next = gains.find((item) => item.id !== range.id && item.start >= range.end);
  const maxVolume = range.origin && range.origin !== 'manual' ? 100 : 200;
  const isMuted = range.volume === 0;
  const volumePercent = range.volume * 100;
  const toggleMute = () =>
    props.audio.patchOriginal(range.id, {
      volume: isMuted ? Math.min(maxVolume / 100, lastAudible.current?.volume ?? 1) : 0,
    });

  return (
    <div className="min-w-0 space-y-3">
      <ReviewInterval start={range.start} end={range.end} />
      <ReviewInspectorSections
        sectionsOwnDisclosures
        beforeContent={
          (range.origin === 'take' || props.speedMuted || props.originalMuted) && (
            <div role="status" className="review-inspector-notice">
              {range.origin === 'take' && (
                <p>{translate('gallery.videoReview.textVoiceMuteLinked')}</p>
              )}
              {props.speedMuted && <p>{translate('gallery.videoReview.audioRangeSpeedHint')}</p>}
              {props.originalMuted && (
                <p>{translate('gallery.videoReview.originalAudioMutedHint')}</p>
              )}
            </div>
          )
        }
        sections={[
          {
            id: 'audio',
            label: translate('videoEditor.sidebar.inspectorGroupAudio'),
            icon: AudioLines,
            content: (
              <InspectorColumn>
                <ReviewDetails
                  level="group"
                  label={`${translate('gallery.videoReview.audioOriginal')} · ${Math.round(volumePercent)}%`}
                  preferenceId="original-audio:mixer"
                  actions={
                    <>
                      <ReviewMixerMute muted={isMuted} onToggleMute={toggleMute} />
                      {props.audio.sequenceAudio && range.origin === 'manual' && (
                        <InspectorGroupReset
                          label={translate('gallery.videoReview.sequenceGainReset')}
                          disabled={range.volume === 1}
                          onClick={() => props.audio.patchOriginal(range.id, { volume: 1 })}
                        />
                      )}
                    </>
                  }
                  initiallyOpen
                >
                  <div className="sniptale-parameter-stack">
                    <div className={isMuted ? 'min-w-0 opacity-60' : 'min-w-0'}>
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
                        value={volumePercent}
                        onChange={(value) =>
                          props.audio.patchOriginal(range.id, { volume: value / 100 })
                        }
                      />
                    </div>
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
                          min={edge === 'start' ? (previous?.end ?? 0) : range.start + 0.001}
                          max={
                            edge === 'start' ? range.end - 0.001 : (next?.start ?? props.duration)
                          }
                          onChange={(value) =>
                            props.audio.patchOriginal(range.id, { [edge]: value })
                          }
                        />
                      ))}
                    </div>
                  </ReviewDetails>
                )}
              </InspectorColumn>
            ),
          },
          ...(gain
            ? [
                {
                  id: 'gain-fades',
                  label: translate('gallery.videoReview.audioFades'),
                  icon: ChartSpline,
                  content: gain.fades,
                },
              ]
            : []),
          reviewInspectorActions(
            <>
              <ReviewButton
                label={translate('gallery.videoReview.muteAudioRange')}
                disabled={isMuted}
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
      {gain?.listen}
    </div>
  );
}
