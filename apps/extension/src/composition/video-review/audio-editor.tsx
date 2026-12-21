import { analyzeBeatWindow } from '../../workflows/video-review/waveform';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import { BeatFields } from '../../ui/audio/beat-fields';
import { beatTimeAt } from '../../features/video/audio/rhythm';
import { projectReviewVoiceover } from '../../features/video/review/voiceover-edits';
import { SelectField } from '../../ui/compact-inspector-controls';
import { InspectorTimingBindingField } from './inspector-timing-binding-field';
import { useAudioPresets } from '../audio-preset-resources/use-audio-presets';
import { ReviewAudioPresetControls, renderReviewAudioEffectAdd } from './audio-preset-drawer';
import {
  AudioGainFields,
  AudioTakeLevelFields,
  AudioTakeFadeFields,
  AudioTakeProcessingFields,
} from '../../ui/audio/take-fields';
import {
  reviewInspectorActions,
  ReviewInspectorSections,
  ReviewInspectorColumns,
  type ReviewInspectorSection,
} from './inspector-sections';
import { musicGainPoints } from '../../features/video/review/advanced/effective';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import { useContext, useState } from 'react';
import { ReviewIntervalMap } from './interval-timing';
import {
  reviewVoiceoverPlaybackDuration,
  reviewVoiceoverRange,
} from '../../features/video/review/voiceover-edits';
import { reviewVisualAnchorSourceRange } from '../../features/video/review/visual-anchor';
import { translate } from '../../platform/i18n';
import type { QuickEditAudioClip } from '../../features/video/review/advanced/types';
import { Trash2, AudioLines, Waves, VolumeX, SlidersHorizontal } from 'lucide-react';
import {
  reviewSelectFieldClassName,
  ReviewInterval,
  ReviewButton,
  reviewDeleteButtonClassName,
  reviewTextButtonClassName,
} from './controls';
import type { useReviewAudio } from './use-review-audio';

function AudioTimingField({
  lane,
  id,
  busy,
  binding,
  onChange,
}: {
  lane: 'music' | 'voiceover' | undefined;
  id: string;
  busy: boolean;
  binding: 'timeline' | 'recording';
  onChange: (value: 'timeline' | 'recording') => void;
}) {
  return (
    <InspectorTimingBindingField
      kind={lane}
      itemId={id}
      disabled={busy}
      value={binding}
      onChange={onChange}
    />
  );
}

/** Editor for the selected audio clip: level, fades, and the delete action. */
export function ReviewAudioClipEditor(props: {
  clip: QuickEditAudioClip;
  busy: boolean;
  lane?: 'voiceover' | 'music';
  playing?: boolean | undefined;
  resultTime?: number | undefined;
  advanced?: QuickEditAdvancedState | undefined;
  recognition?: ReviewInspectorSection;
  onPatch(patch: Partial<Omit<QuickEditAudioClip, 'id' | 'assetId'>>): void;
  onDelete(): void;
}) {
  const [notice, setNotice] = useState('');
  const ownerKey = JSON.stringify(['gallery-take', props.clip.id, props.clip.assetId]);
  const presets = useAudioPresets(ownerKey, props.clip.audioProcessing);
  const map = useContext(ReviewIntervalMap);
  const { assetId, sourceOffset, duration } = props.clip;
  const heldPlacement = props.clip.freezePlacement;
  const range = heldPlacement
    ? reviewVisualAnchorSourceRange(heldPlacement)
    : reviewVoiceoverRange(props.clip);
  const audition = { asset: assetId, start: () => sourceOffset, end: sourceOffset + duration };
  const sections = [
    {
      id: 'audio',
      label: translate('videoEditor.sidebar.inspectorGroupAudio'),
      icon: AudioLines,
      content: (
        <>
          <ReviewInspectorColumns>
            <AudioTimingField
              lane={props.lane}
              id={props.clip.id}
              busy={props.busy}
              binding={props.clip.binding ?? 'recording'}
              onChange={(binding) => props.onPatch({ binding })}
            />
            {props.lane === 'music' && (
              <SelectField
                className={reviewSelectFieldClassName}
                label={translate('gallery.videoReview.audioRole')}
                disabled={props.busy}
                value={props.clip.role ?? 'music'}
                options={[
                  { value: 'music', label: translate('gallery.videoReview.audioMusic') },
                  { value: 'sfx', label: translate('gallery.videoReview.audioSfx') },
                  { value: 'ambience', label: translate('gallery.videoReview.audioAmbience') },
                ]}
                onChange={(role) => props.onPatch({ role })}
              />
            )}
            <AudioTakeLevelFields
              clip={props.clip}
              disabled={props.busy}
              showTempo={props.lane === 'voiceover'}
              tempoChoices
              showProcessing={false}
              onPatch={props.onPatch}
            />
          </ReviewInspectorColumns>
        </>
      ),
    },
    {
      id: 'audio-fades',
      label: translate('gallery.videoReview.audioFades'),
      icon: Waves,
      content: (
        <ReviewInspectorColumns>
          <AudioTakeFadeFields clip={props.clip} disabled={props.busy} onPatch={props.onPatch} />
        </ReviewInspectorColumns>
      ),
    },
    {
      id: 'audio-effects',
      label: translate('audioProcessing.title'),
      icon: SlidersHorizontal,
      content: (
        <ReviewInspectorColumns>
          <AudioTakeProcessingFields
            clip={props.clip}
            disabled={props.busy}
            onPatch={props.onPatch}
            createDefaultProcessing={presets.createDefaultProcessing}
            renderAdd={(controls) =>
              renderReviewAudioEffectAdd(controls, audition, props.clip.audioProcessing)
            }
            presetControls={
              <ReviewAudioPresetControls
                key={ownerKey}
                {...presets}
                audition={audition}
                hasValue={!!props.clip.audioProcessing}
                disabled={props.busy}
                onApply={(audioProcessing) => props.onPatch({ audioProcessing })}
              />
            }
          />
        </ReviewInspectorColumns>
      ),
    },
    {
      id: 'animation',
      label: translate('gallery.videoReview.audioClipVolume'),
      icon: SlidersHorizontal,
      content: (
        <ReviewInspectorColumns>
          <BeatFields
            key={ownerKey + '-beats'}
            analyze={
              props.lane === 'music' && !props.playing && !props.busy
                ? async (start, end, signal) => {
                    const file = await resolveReviewAssetBytes(assetId);
                    if (!file) throw Error('asset-missing');
                    return analyzeBeatWindow(file, start, end, signal);
                  }
                : undefined
            }
            markers={props.clip.beatMarkers}
            position={beatTimeAt(
              projectReviewVoiceover(
                [props.clip],
                props.advanced?.audioTimeline ?? props.advanced?.audio.voiceoverSegments ?? map,
                props.lane === 'music' ? 'fill' : 'continue'
              ),
              props.resultTime
            )}
            start={sourceOffset}
            end={sourceOffset + duration}
            disabled={props.busy}
            onChange={(beatMarkers) => props.onPatch({ beatMarkers })}
          />
          <div className="min-w-0 space-y-1">
            <AudioGainFields
              key={ownerKey}
              points={props.clip.gainPoints}
              start={props.clip.sourceOffset}
              end={props.clip.sourceOffset + props.clip.duration}
              disabled={props.busy}
              onChange={(gainPoints) => {
                setNotice('');
                props.onPatch({ gainPoints });
              }}
            />
            {props.advanced &&
              props.lane === 'music' &&
              (props.clip.role ?? 'music') === 'music' &&
              !props.clip.gainPoints?.length && (
                <>
                  <ReviewButton
                    className={reviewTextButtonClassName + ' !w-full'}
                    label={translate('gallery.videoReview.gainDuck')}
                    disabled={props.busy || props.clip.muted || !props.clip.volume}
                    onClick={() => {
                      if (!props.advanced) return;
                      let gainPoints;
                      try {
                        gainPoints = musicGainPoints(props.advanced, props.clip.id, {
                          underVoice: 0.25,
                          resultEnd: map
                            ? (map.at(-1)?.resultEnd ?? 0)
                            : props.clip.timelineStart + props.clip.duration,
                        });
                      } catch (error) {
                        if (!(error instanceof Error) || error.message !== 'too-many-gain-points')
                          throw error;
                        setNotice(translate('gallery.videoReview.gainTooMany'));
                        return;
                      }
                      setNotice(
                        gainPoints.length ? '' : translate('gallery.videoReview.gainNoVoice')
                      );
                      if (gainPoints.length) props.onPatch({ gainPoints });
                    }}
                  >
                    <Waves size={15} />
                    {translate('gallery.videoReview.gainDuck')}
                  </ReviewButton>
                  {notice && (
                    <p role="status" className="text-xs">
                      {notice}
                    </p>
                  )}
                </>
              )}
          </div>
        </ReviewInspectorColumns>
      ),
    },
  ];
  const actions = reviewInspectorActions(
    <>
      <ReviewButton
        label={translate('gallery.videoReview.audioClipMute')}
        disabled={props.busy || props.clip.volume === 0}
        className={`${reviewTextButtonClassName} !w-full justify-start`}
        onClick={() => props.onPatch({ volume: 0 })}
      >
        <VolumeX size={15} aria-hidden="true" />
        <span>{translate('gallery.videoReview.audioClipMute')}</span>
      </ReviewButton>
      <ReviewButton
        selectionAction="delete"
        label={translate('gallery.videoReview.audioClipDelete')}
        disabled={props.busy}
        className={`${reviewDeleteButtonClassName} !w-full justify-start`}
        onClick={props.onDelete}
      >
        <Trash2 size={15} aria-hidden="true" />
        <span>{translate('gallery.videoReview.audioClipDelete')}</span>
      </ReviewButton>
    </>
  );
  return (
    <div data-ui="gallery.videoReview.audioInspector" className="min-w-0 space-y-3">
      <ReviewInterval
        timeBasis={heldPlacement || props.clip.sourceAnchor ? 'source' : 'result'}
        duration={duration}
        resultDuration={reviewVoiceoverPlaybackDuration(
          props.clip,
          heldPlacement || props.lane === 'voiceover' ? map : undefined
        )}
        start={range.start}
        end={range.end}
      />
      <ReviewInspectorSections
        sections={[...sections, ...(props.recognition ? [props.recognition] : []), actions]}
      />
    </div>
  );
}

/** Inspector wrapper bound to the audio hook's current selection. */
export function ReviewAudioInspectorSection(props: {
  audio: Pick<ReturnType<typeof useReviewAudio>, 'selected' | 'patchClip' | 'removeClip'>;
  busy: boolean;
  playing?: boolean | undefined;
  resultTime?: number | undefined;
  advanced?: QuickEditAdvancedState | undefined;
  recognition?: ReviewInspectorSection;
}) {
  const selected = props.audio.selected;
  if (!selected) return null;
  return (
    <ReviewAudioClipEditor
      {...(props.recognition ? { recognition: props.recognition } : {})}
      key={selected.clip.id}
      advanced={props.advanced}
      playing={props.playing}
      resultTime={props.resultTime}
      clip={selected.clip}
      lane={selected.lane}
      busy={props.busy}
      onPatch={(patch) => void props.audio.patchClip(selected.lane, selected.clip.id, patch)}
      onDelete={() => void props.audio.removeClip(selected.lane, selected.clip.id)}
    />
  );
}
