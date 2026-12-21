import { ClipOwnerField } from './clip-owner-field';
import { createContext, useContext, useMemo, useState } from 'react';
import { Headphones, Mic, Music, RotateCcw, Scissors, Square, Trash2 } from 'lucide-react';
import { sameReviewValue } from '../../features/video/review/history-value';
import { translate } from '../../platform/i18n';
import { audioClipFields } from '../../features/video/review/advanced/types';
import { reviewTrackEnabled } from '../../features/video/review/advanced/track-controls';
import { MAX_AUDIO_FADE_SECONDS } from '../../features/video/audio/fades';
import type { SoundEdit } from '../../features/video/review/montage/audio';
import { clipEnd, spanDuration } from '../../features/video/review/montage/clock';
import type {
  SequenceClip,
  SequenceSound,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import { SelectField, ToggleField } from '../../ui/compact-inspector-controls';
import { DraftNumericRow as NumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import {
  ReviewButton,
  reviewDeleteButtonClassName,
  reviewTextButtonClassName,
  reviewTimeLabel,
  reviewTimelineItemTone,
} from './controls';
import { SequenceControlsContext, type Controls } from './sequence-controls';
import {
  sequenceAudioTrack,
  type SequenceAudition,
  type SequenceAuditionTarget,
} from './use-sequence-audio';
import { useSequenceExecution } from './use-sequence';
import { useSequenceWaveform } from './sequence-waveform';
import { ReviewAudioWaveform } from './audio-waveform';
import { reviewTrackMetrics } from './track-row';

function SequenceListen({
  target,
  disabled,
}: {
  target: SequenceAuditionTarget;
  disabled: boolean;
}) {
  const audition = useContext(SequenceSoundSelection)?.audition;
  if (!audition) return null;
  const active = sameReviewValue(target, audition.target);
  const label = translate(
    active
      ? 'gallery.videoReview.sequenceSoundStop'
      : target.mode === 'before'
        ? 'gallery.videoReview.sequenceGainBefore'
        : target.mode === 'after'
          ? 'gallery.videoReview.sequenceGainAfter'
          : 'gallery.videoReview.sequenceSoundSolo'
  );
  const Icon = active ? Square : Headphones;
  return (
    <ReviewButton
      className={reviewTextButtonClassName}
      label={label}
      disabled={disabled && !active}
      data-review-listen={target.mode}
      onClick={() => audition.toggle(target)}
    >
      <Icon size={14} aria-hidden />
      {label}
    </ReviewButton>
  );
}

export function SequenceClipSound({
  controls,
  track,
  clip,
}: {
  controls: Controls;
  track: SequenceTrack;
  clip: SequenceClip;
}) {
  const selection = useContext(SequenceSoundSelection);
  const [failed, setFailed] = useState(false);
  if (!controls.sequence.sources.find((source) => source.id === clip.sourceId)?.hasAudio)
    return <span className="text-xs">{translate('gallery.videoReview.sequenceNoAudio')}</span>;
  if (clip.audio?.detached)
    return (
      <span className="text-xs">{translate('gallery.videoReview.sequenceSoundDetached')}</span>
    );
  const target = { trackId: track.id, clipId: clip.id };
  const limits =
    controls.resource.session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks;
  const disabled = controls.blocked || track.locked || !!limits?.originalAudio;
  const patch = (change: { volume?: number | null; offset?: number; muted?: boolean }) =>
    controls.apply({ kind: 'clip-audio', ...target, patch: change });
  const detach = (lane: SequenceSound['lane']) => {
    setFailed(false);
    controls.apply({ kind: 'detach', ...target, lane }, () => {
      const { session } = controls.resource;
      const current = session.getSnapshot();
      const sound = current.document.sequence?.sounds.at(-1);
      if (!sound || sound.lane !== lane) return;
      if (reviewTrackEnabled(current.snapshot.workspace.advanced.ui, lane)) selection?.open(sound);
      else
        void session.setTrackControl(lane, { enabled: true }).then(
          () => selection?.open(sound),
          () => setFailed(true)
        );
    });
  };
  return (
    <div data-ui="gallery.videoReview.sequenceClipSound" className="sniptale-parameter-stack">
      {track.audio.muted && (
        <span className="text-xs" role="status">
          {translate('gallery.videoReview.sequenceSoundTrackMuted')}
        </span>
      )}
      <ToggleField
        presentation="segments"
        label={translate('gallery.videoReview.audioOriginal')}
        disabled={disabled}
        value={!clip.audio?.muted}
        onChange={(enabled) => patch({ muted: !enabled })}
      />
      <NumberRow
        label={translate('gallery.videoReview.sequenceSoundOffset')}
        unit="s"
        min={-audioClipFields.sourceOffset.max}
        max={audioClipFields.sourceOffset.max}
        disabled={disabled}
        value={clip.audio?.offset ?? 0}
        step={0.01}
        precision={3}
        onChange={(offset) => patch({ offset })}
      />
      <NumberRow
        label={translate('gallery.videoReview.sequenceSoundLevel')}
        unit="%"
        min={0}
        max={200}
        disabled={disabled}
        value={(clip.audio?.volume ?? track.audio.volume) * 100}
        step={1}
        precision={0}
        onChange={(volume) => patch({ volume: volume / 100 })}
      />
      <SequenceListen
        disabled={controls.blocked || track.audio.muted || !!clip.audio?.muted}
        target={{ mode: 'track', id: track.id, start: clip.start, end: clipEnd(clip) }}
      />
      {clip.audio?.volume !== undefined && (
        <ReviewButton
          className={reviewTextButtonClassName}
          label={translate('gallery.videoReview.sequenceSoundInherit')}
          disabled={disabled}
          onClick={() => patch({ volume: null })}
        >
          <RotateCcw size={14} aria-hidden />
          {translate('gallery.videoReview.sequenceSoundInherit')}
        </ReviewButton>
      )}
      <div
        role="group"
        aria-label={translate('gallery.videoReview.sequenceDetach')}
        className="space-y-1"
      >
        <div className="text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate('gallery.videoReview.sequenceDetach')}
        </div>
        <div className="grid grid-cols-2 gap-1">
          {(['voiceover', 'music'] as const).map((lane) => {
            const label = translate(
              lane === 'voiceover'
                ? 'gallery.videoReview.sequenceSoundVoice'
                : 'gallery.videoReview.sequenceSoundMusic'
            );
            const Icon = lane === 'voiceover' ? Mic : Music;
            return (
              <ReviewButton
                key={lane}
                label={label}
                data-review-detach={lane}
                disabled={disabled || !!limits?.[lane]}
                className={reviewTextButtonClassName}
                onClick={() => detach(lane)}
              >
                <Icon size={14} aria-hidden />
                {translate(
                  lane === 'voiceover'
                    ? 'gallery.videoReview.audioVoiceover'
                    : 'gallery.videoReview.audioMusic'
                )}
              </ReviewButton>
            );
          })}
        </div>
      </div>
      {failed && <span role="alert">{translate('gallery.videoReview.sequenceFailed')}</span>}
    </div>
  );
}

export function SequenceGainFields({ id }: { id: string }) {
  const controls = useContext(SequenceControlsContext);
  const track = controls && sequenceAudioTrack(controls.sequence, controls.focus.trackId);
  const item = track?.gains.find((gain) => gain.id === id);
  if (!controls || !track || !item) return null;
  const disabled = controls.blocked || track.locked || item.volume === 0;
  return (
    <>
      {(['fadeIn', 'fadeOut'] as const).map((edge) => (
        <NumberRow
          key={edge}
          unit="s"
          step={0.01}
          precision={3}
          min={0}
          max={Math.min(MAX_AUDIO_FADE_SECONDS, item.end - item.start)}
          label={translate(
            edge === 'fadeIn'
              ? 'gallery.videoReview.sequenceGainIn'
              : 'gallery.videoReview.sequenceGainOut'
          )}
          value={item[edge]}
          disabled={disabled}
          onChange={(value) =>
            controls.apply({
              kind: 'gain',
              trackId: track.id,
              gain: { ...item, [edge]: value },
            })
          }
        />
      ))}
      <div className="flex flex-wrap gap-1">
        {(['before', 'after'] as const).map((mode) => (
          <SequenceListen
            key={mode}
            disabled={controls.blocked || track.audio.muted}
            target={{ mode, id: track.id, gainId: id, start: item.start, end: item.end }}
          />
        ))}
      </div>
    </>
  );
}

export const SequenceSoundSelection = createContext<{
  id?: string | undefined;
  audition?: SequenceAudition;
  open(sound: SequenceSound): void;
} | null>(null);

export function useSequenceSounds(lane?: SequenceSound['lane']) {
  const sequence = useSequenceExecution()?.sequence;
  return useMemo(
    () => sequence?.sounds.filter((sound) => !lane || sound.lane === lane) ?? [],
    [sequence, lane]
  );
}

function soundName(sound: SequenceSound, controls: Controls) {
  const index = controls.sequence.sources.findIndex((source) => source.id === sound.sourceId);
  const source = controls.sequence.sources[index];
  const stem =
    source?.recording?.role === 'microphone'
      ? translate('gallery.videoReview.sequenceSoundMic')
      : translate('gallery.videoReview.sequenceSoundFrom').replace(
          '{source}',
          translate('gallery.videoReview.sequenceClip').replace('{number}', String(index + 1))
        );
  return stem + ' · ' + reviewTimeLabel(sound.start) + '–' + reviewTimeLabel(clipEnd(sound));
}

/** Detached recordings use their own file clock in the existing voiceover or music lane. */
export function SequenceSoundBlock({
  sound,
  compact,
  row,
  muted,
}: {
  sound: SequenceSound;
  compact?: boolean | undefined;
  row: number;
  muted: boolean;
}) {
  const selected = useContext(SequenceSoundSelection);
  const controls = useContext(SequenceControlsContext);
  const duration = spanDuration(sound);
  const waveform = useSequenceWaveform(sound, duration);
  if (!controls || !selected || !(controls.duration > 0)) return null;
  const metrics = reviewTrackMetrics(compact);
  const display = controls.display;
  const left = display?.resultToDisplay(sound.start) ?? sound.start;
  const right = display?.resultToDisplay(clipEnd(sound), 'end') ?? clipEnd(sound);
  const width = display?.duration ?? controls.duration;
  const label = soundName(sound, controls);
  const active = selected.id === sound.id;
  return (
    <button
      type="button"
      className={reviewTimelineItemTone(active) + ' absolute z-[5] overflow-hidden rounded border'}
      disabled={controls.blocked}
      aria-label={label}
      title={label}
      aria-pressed={active}
      data-review-sound={sound.id}
      style={{
        left: (100 * left) / width + '%',
        width: (100 * (right - left)) / width + '%',
        top: row * metrics.step + metrics.inset,
        height: metrics.body,
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        selected.open(sound);
      }}
    >
      <ReviewAudioWaveform
        waveform={waveform}
        timelineStart={sound.start}
        duration={duration}
        muted={muted || sound.audio.muted}
        volume={1}
        gainAt={waveform?.levelAt}
      />
    </button>
  );
}

/** All numeric edits address one placement. Trimming uses result time, including shared holds. */
export function SequenceSoundInspector({ lane }: { lane: SequenceSound['lane'] }) {
  const controls = useContext(SequenceControlsContext);
  const selection = useContext(SequenceSoundSelection);
  const sounds = useSequenceSounds(lane);
  const sound = sounds.find((item) => item.id === selection?.id) ?? sounds[0];
  const [cut, setCut] = useState<{ sound: SequenceSound; time: number }>();
  if (!controls || !selection || !sound) return null;
  const { start, audio } = sound;
  const end = clipEnd(sound);
  const min = audioClipFields.duration.min;
  const at =
    cut?.sound === sound
      ? cut.time
      : controls.time >= start + min && controls.time <= end - min
        ? controls.time
        : (start + end) / 2;
  const locked =
    controls.resource.session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks?.[lane];
  const disabled = controls.blocked || !!locked;
  function edit(value: SoundEdit) {
    if (!disabled && sound) controls?.apply({ kind: 'sound', soundId: sound.id, edit: value });
  }
  const settings = (volume: number, muted: boolean) =>
    edit({
      kind: 'settings',
      audio: {
        volume,
        muted,
        ...(audio.audioProcessing ? { audioProcessing: audio.audioProcessing } : {}),
      },
    });
  return (
    <div data-ui="gallery.videoReview.independentSound" className="sniptale-parameter-stack">
      <ClipOwnerField kind="sound" itemId={sound.id} disabled={disabled} />
      <SelectField
        label={translate(
          lane === 'music' ? 'gallery.videoReview.audioMusic' : 'gallery.videoReview.audioVoiceover'
        )}
        value={sound.id}
        options={sounds.map((item) => ({ value: item.id, label: soundName(item, controls) }))}
        onChange={(id) => {
          const item = sounds.find((entry) => entry.id === id);
          if (item) selection.open(item);
        }}
      />
      <ToggleField
        presentation="segments"
        label={translate('gallery.videoReview.audioEnabled')}
        disabled={disabled}
        value={!audio.muted}
        onChange={(on) => settings(audio.volume, !on)}
      />
      <SequenceListen
        disabled={controls.blocked || audio.muted}
        target={{ mode: 'sound', id: sound.id, start, end }}
      />
      <NumberRow
        label={translate('gallery.videoReview.sequenceSoundLevel')}
        unit="%"
        step={1}
        value={audio.volume * 100}
        min={0}
        max={200}
        disabled={disabled}
        onChange={(volume) => settings(volume / 100, volume === 0)}
      />
      <NumberRow
        label={translate('gallery.videoReview.sequenceMove')}
        unit="s"
        step={0.01}
        precision={3}
        value={start}
        min={0}
        max={Math.max(controls.duration, audioClipFields.duration.max)}
        disabled={disabled}
        onChange={(time) => edit({ kind: 'move', time })}
      />
      {end - start > 2 * min && (
        <>
          <NumberRow
            label={translate('gallery.videoReview.sequenceSoundTrimStart')}
            unit="s"
            step={0.01}
            precision={3}
            value={start}
            min={start}
            max={end - min}
            disabled={disabled}
            onChange={(time) => {
              if (time > start) edit({ kind: 'trim-start', time });
            }}
          />
          <NumberRow
            label={translate('gallery.videoReview.sequenceSoundTrimEnd')}
            unit="s"
            step={0.01}
            precision={3}
            value={end}
            min={start + min}
            max={end}
            disabled={disabled}
            onChange={(time) => {
              if (time < end) edit({ kind: 'trim-end', time });
            }}
          />
          <NumberRow
            label={translate('gallery.videoReview.sequenceSoundSplit')}
            unit="s"
            step={0.01}
            precision={3}
            value={at}
            min={start + min}
            max={end - min}
            disabled={disabled}
            onChange={(time) => setCut({ sound, time })}
          />
          <ReviewButton
            className={reviewTextButtonClassName}
            label={translate('gallery.videoReview.sequenceSoundSplit')}
            data-ui="gallery.videoReview.sequenceSoundSplit"
            disabled={disabled}
            onClick={() => edit({ kind: 'split', time: at })}
          >
            <Scissors size={14} aria-hidden />
            {translate('gallery.videoReview.sequenceSoundSplit')}
          </ReviewButton>
        </>
      )}
      <ReviewButton
        className={reviewDeleteButtonClassName}
        label={translate('gallery.videoReview.sequenceSoundRemove')}
        disabled={disabled}
        onClick={() => edit({ kind: 'remove' })}
      >
        <Trash2 size={14} aria-hidden />
        {translate('gallery.videoReview.sequenceSoundRemove')}
      </ReviewButton>
      {controls.failed && (
        <span role="alert">{translate('gallery.videoReview.sequenceFailed')}</span>
      )}
    </div>
  );
}
