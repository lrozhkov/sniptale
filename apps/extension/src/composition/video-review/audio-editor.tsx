import { analyzeBeatWindow } from '../../workflows/video-review/waveform';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import { BeatFields } from '../../ui/audio/beat-fields';
import { beatTimeAt } from '../../features/video/audio/rhythm';
import { projectReviewVoiceover } from '../../features/video/review/voiceover-edits';
import { SelectField } from '../../ui/compact-inspector-controls';
import { DraftNumericRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { InspectorTimingBindingField } from './inspector-timing-binding-field';
import { useAudioPresets } from '../audio-preset-resources/use-audio-presets';
import { EnhanceSpeech } from './speech-enhancement';
import { ReviewAudioPresetControls, renderReviewAudioEffectAdd } from './audio-preset-drawer';
import { AudioFadeEnvelope } from './sequence-audio';
import {
  AudioGainFields,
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
import {
  audioClipFields,
  type QuickEditAdvancedState,
  type QuickEditAudioClip,
} from '../../features/video/review/advanced/types';
import { useContext, useRef, useState } from 'react';
import { ReviewIntervalMap } from './interval-timing';
import {
  reviewVoiceoverPlaybackDuration,
  reviewVoiceoverRange,
} from '../../features/video/review/voiceover-edits';
import { reviewVisualAnchorSourceRange } from '../../features/video/review/visual-anchor';
import { translate } from '../../platform/i18n';
import { Trash2, AudioLines, Waves, VolumeX, SlidersHorizontal, Activity } from 'lucide-react';
import {
  reviewSelectFieldClassName,
  ReviewDetails,
  ReviewInterval,
  ReviewButton,
  ReviewMixerMute,
  reviewDeleteButtonClassName,
  reviewTextButtonClassName,
} from './controls';
import type { useReviewAudio } from './use-review-audio';

const tempoPresets = ['0.5', '0.75', '1', '1.5', '2', '4'].map((value) => ({
  value,
  label: `${value}×`,
}));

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

function MusicDuckingPreview(props: { clip: QuickEditAudioClip }) {
  const basePct = props.clip.muted ? 0 : Math.max(0, Math.min(200, props.clip.volume * 100));
  const minGain = props.clip.gainPoints?.length
    ? Math.min(...props.clip.gainPoints.map((point) => point.gain))
    : 0.25;
  const duckedPct = Math.max(0, Math.min(200, basePct * minGain));
  const rows = [
    { label: translate('gallery.videoReview.audioMusic'), amount: basePct },
    {
      label: translate(
        props.clip.gainPoints?.length
          ? 'gallery.videoReview.gainMinimum'
          : 'gallery.videoReview.gainDuck'
      ),
      amount: duckedPct,
    },
  ];
  return (
    <div
      data-ui="gallery.videoReview.duckingLevels"
      className={[
        'grid grid-cols-[max-content_minmax(0,1fr)_38px] items-center gap-x-2 gap-y-1',
        'rounded-[var(--sniptale-editor-radius,6px)] bg-[var(--sniptale-color-field)]',
        'px-2.5 py-2 text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]',
      ].join(' ')}
    >
      {rows.map((row) => {
        const fillPct = Math.max(0, Math.min(100, row.amount / 2));
        return (
          <div key={row.label} className="contents">
            <span className="truncate">{row.label}</span>
            <span
              aria-hidden="true"
              className="block h-1.5 w-full rounded-[2px]"
              style={{
                background: [
                  'linear-gradient(to right,',
                  `var(--sniptale-color-accent) ${fillPct}%,`,
                  `var(--sniptale-color-border-soft) ${fillPct}%)`,
                ].join(' '),
              }}
            />
            <output className="text-right">{Math.round(row.amount)}%</output>
          </div>
        );
      })}
    </div>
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
  const beatSelection = useState(0);
  const gainSelection = useState(0);
  const lastVolumeRef = useRef(props.clip.volume > 0 ? props.clip.volume : 1);
  if (props.clip.volume > 0) lastVolumeRef.current = props.clip.volume;
  const ownerKey = JSON.stringify(['gallery-take', props.clip.id, props.clip.assetId]);
  const presets = useAudioPresets(ownerKey, props.clip.audioProcessing);
  const map = useContext(ReviewIntervalMap);
  const { assetId, sourceOffset, duration } = props.clip;
  const heldPlacement = props.clip.freezePlacement;
  const range = heldPlacement
    ? reviewVisualAnchorSourceRange(heldPlacement)
    : reviewVoiceoverRange(props.clip);
  const audition = { asset: assetId, start: () => sourceOffset, end: sourceOffset + duration };
  const isMuted = props.clip.muted || props.clip.volume === 0;
  const volumePercent = props.clip.volume * 100;
  const tempo = props.clip.tempo ?? audioClipFields.tempo.initial;
  const tempoPreset = tempoPresets.find((option) => option.value === String(tempo));

  const toggleMute = () => {
    props.onPatch({
      muted: !isMuted,
      ...(props.clip.volume === 0 ? { volume: lastVolumeRef.current } : {}),
    });
  };

  const beatsLabel = translate('gallery.videoReview.beats');
  const gainLabel = translate('gallery.videoReview.gainCurve');
  const sections = [
    {
      id: 'audio',
      label: translate('videoEditor.sidebar.inspectorGroupAudio'),
      icon: AudioLines,
      content: (
        <ReviewInspectorColumns>
          <ReviewDetails
            level="group"
            label={translate('videoEditor.sidebar.audioClipLabel')}
            summary={`${Math.round(volumePercent)}%`}
            preferenceId="audio:mixer"
            actions={
              <ReviewMixerMute muted={isMuted} disabled={props.busy} onToggleMute={toggleMute} />
            }
            initiallyOpen
          >
            <div className="sniptale-parameter-stack">
              <div className={isMuted ? 'min-w-0 opacity-60' : 'min-w-0'}>
                <DraftNumericRow
                  label={translate('gallery.videoReview.audioClipVolume')}
                  rangePresentation="field"
                  scrubMin={audioClipFields.volume.min * 100}
                  scrubMax={audioClipFields.volume.max * 100}
                  scrubStep={audioClipFields.volume.step * 100}
                  unit="%"
                  min={audioClipFields.volume.min * 100}
                  max={audioClipFields.volume.max * 100}
                  step={audioClipFields.volume.step * 100}
                  value={volumePercent}
                  disabled={props.busy}
                  onChange={(value) =>
                    props.onPatch({
                      volume: value / 100,
                      ...(value > 0 && props.clip.muted ? { muted: false } : {}),
                    })
                  }
                />
              </div>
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
              <AudioTimingField
                lane={props.lane}
                id={props.clip.id}
                busy={props.busy}
                binding={props.clip.binding ?? 'recording'}
                onChange={(binding) => props.onPatch({ binding })}
              />
            </div>
          </ReviewDetails>
          {props.lane === 'voiceover' && (
            <ReviewDetails
              level="group"
              label={translate('gallery.preview.player.speed')}
              summary={`${tempo}×`}
              preferenceId="audio:tempo"
              initiallyOpen
            >
              <div className="sniptale-parameter-stack">
                <DraftNumericRow
                  label={translate('gallery.videoReview.voiceoverTempo')}
                  rangePresentation="field"
                  scrubMin={audioClipFields.tempo.min}
                  scrubMax={audioClipFields.tempo.max}
                  scrubStep={audioClipFields.tempo.step}
                  unit="x"
                  min={audioClipFields.tempo.min}
                  max={audioClipFields.tempo.max}
                  step={audioClipFields.tempo.step}
                  precision={2}
                  value={tempo}
                  disabled={props.busy}
                  onChange={(nextTempo) => props.onPatch({ tempo: nextTempo })}
                />
                <SelectField
                  className={reviewSelectFieldClassName}
                  label={translate('gallery.videoReview.voiceoverTempoPreset')}
                  value={tempoPreset?.value ?? ''}
                  placeholder={`${tempo}×`}
                  options={tempoPresets}
                  disabled={props.busy}
                  onChange={(value) => props.onPatch({ tempo: Number(value) })}
                />
              </div>
            </ReviewDetails>
          )}
        </ReviewInspectorColumns>
      ),
    },
    {
      id: 'audio-fades',
      label: translate('gallery.videoReview.audioFades'),
      icon: Waves,
      content: (
        <ReviewInspectorColumns>
          <ReviewDetails
            level="group"
            label={translate('gallery.videoReview.audioFades')}
            preferenceId="audio:fades"
            initiallyOpen
          >
            <div className="sniptale-parameter-stack">
              <AudioFadeEnvelope
                duration={props.clip.duration}
                fadeIn={props.clip.fadeIn ?? 0}
                fadeOut={props.clip.fadeOut ?? 0}
                disabled={props.busy}
                onChange={(edge, seconds) => props.onPatch({ [edge]: seconds })}
              />
              <AudioTakeFadeFields
                clip={props.clip}
                disabled={props.busy}
                onPatch={props.onPatch}
              />
            </div>
          </ReviewDetails>
        </ReviewInspectorColumns>
      ),
    },
    {
      id: 'audio-effects',
      label: translate('audioProcessing.title'),
      icon: SlidersHorizontal,
      content: (
        <AudioTakeProcessingFields
          clip={props.clip}
          disabled={props.busy}
          onPatch={props.onPatch}
          createDefaultProcessing={presets.createDefaultProcessing}
          renderAdd={(controls) =>
            renderReviewAudioEffectAdd(controls, audition, props.clip.audioProcessing)
          }
          renderGroup={(actions, fields) => (
            <ReviewInspectorColumns>
              <ReviewDetails
                level="group"
                label={translate('audioProcessing.title')}
                preferenceId="audio:effects"
                actions={actions}
                initiallyOpen
              >
                {props.lane === 'voiceover' && (
                  <EnhanceSpeech
                    scope={{ kind: 'voiceover', id: props.clip.id }}
                    clip={props.clip}
                    disabled={props.busy}
                  />
                )}
                <ReviewAudioPresetControls
                  key={ownerKey}
                  {...presets}
                  audition={audition}
                  hasValue={!!props.clip.audioProcessing}
                  disabled={props.busy}
                  onApply={(audioProcessing) => props.onPatch({ audioProcessing })}
                />
                {fields}
              </ReviewDetails>
            </ReviewInspectorColumns>
          )}
        />
      ),
    },
    {
      id: 'animation',
      label: `${beatsLabel} · ${gainLabel}`,
      icon: Activity,
      content: (
        <ReviewInspectorColumns>
          <ReviewDetails
            level="group"
            label={`${beatsLabel} · ${props.clip.beatMarkers?.length ?? 0}`}
            preferenceId="audio:beats"
            initiallyOpen
          >
            <BeatFields
              key={ownerKey + '-beats'}
              selection={beatSelection}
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
          </ReviewDetails>
          <ReviewDetails
            level="group"
            label={`${gainLabel} · ${props.clip.gainPoints?.length ?? 0}`}
            preferenceId="audio:gain"
            initiallyOpen
          >
            <div className="sniptale-parameter-stack">
              {props.advanced &&
                props.lane === 'music' &&
                (props.clip.role ?? 'music') === 'music' && (
                  <MusicDuckingPreview clip={props.clip} />
                )}
              <AudioGainFields
                key={ownerKey}
                selection={gainSelection}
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
                      <Waves size={15} aria-hidden="true" />
                      {translate('gallery.videoReview.gainDuck')}
                    </ReviewButton>
                    {notice && (
                      <p role="status" className="review-inspector-notice">
                        {notice}
                      </p>
                    )}
                  </>
                )}
            </div>
          </ReviewDetails>
        </ReviewInspectorColumns>
      ),
    },
  ];
  const actions = reviewInspectorActions(
    <>
      <ReviewButton
        label={translate('gallery.videoReview.audioClipMute')}
        disabled={props.busy || isMuted}
        className={`${reviewTextButtonClassName} !w-full justify-start`}
        onClick={toggleMute}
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
        secondColumnFrom="audio-effects"
        sections={[
          ...sections.map((section) => ({ ...section, allContent: section.content })),
          ...(props.recognition ? [props.recognition] : []),
          actions,
        ]}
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
      busy={props.busy || !!props.advanced?.ui?.lockedTracks?.[selected.lane]}
      onPatch={(patch) => void props.audio.patchClip(selected.lane, selected.clip.id, patch)}
      onDelete={() => void props.audio.removeClip(selected.lane, selected.clip.id)}
    />
  );
}
