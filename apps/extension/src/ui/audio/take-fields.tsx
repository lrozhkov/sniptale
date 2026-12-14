import type { ComponentProps, ReactNode } from 'react';
import type { AudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import { AudioProcessingFields } from './processing-fields';
import type { QuickEditAudioClip } from '../../features/video/review/advanced/types';
import { getAudioFadeLimitSeconds } from '../../features/video/audio/fades';
import { translate } from '../../platform/i18n';
import type { AudioMixMode } from '../../features/video/project/types/layout';
import { SegmentedRow, SelectField } from '../compact-inspector-controls';
import { DraftNumericRow } from '../compact-inspector-controls/numeric-preview';

export function AudioMixModeRow(props: {
  label: string;
  mode: AudioMixMode;
  disabled: boolean;
  onChange(mode: AudioMixMode): void;
}) {
  return (
    <SegmentedRow<AudioMixMode>
      columns={3}
      showOptionLabels
      ariaLabel={props.label}
      value={props.mode}
      options={[
        {
          value: 'mix',
          disabled: props.disabled,
          label: translate('gallery.videoReview.audioMixNormal'),
        },
        {
          value: 'mute',
          disabled: props.disabled,
          label: translate('gallery.videoReview.audioMixMute'),
        },
        {
          value: 'solo',
          disabled: props.disabled,
          label: translate('gallery.videoReview.audioMixSolo'),
        },
      ]}
      onChange={props.onChange}
    />
  );
}

interface TakeFieldProps {
  clip: QuickEditAudioClip;
  disabled: boolean;
  presetControls?: ReactNode;
  renderAdd?: ComponentProps<typeof AudioProcessingFields>['renderAdd'];
  createDefaultProcessing?(): AudioProcessing | null | undefined;
  onPatch(patch: Partial<Omit<QuickEditAudioClip, 'id' | 'assetId'>>): void;
}

const tempoPresets = ['0.5', '0.75', '1', '1.5', '2', '4'].map((value) => ({
  value,
  label: `${value}×`,
}));

/** Authored take parameters share bounds and numeric draft behavior across editors. */
export function AudioTakeLevelFields(
  props: TakeFieldProps & { showTempo?: boolean; tempoChoices?: boolean; showProcessing?: boolean }
) {
  const tempo = props.clip.tempo ?? 1;
  const preset = tempoPresets.find((option) => option.value === String(tempo));
  return (
    <>
      {props.showTempo && (
        <DraftNumericRow
          label={translate('gallery.videoReview.voiceoverTempo')}
          unit="x"
          min={0.25}
          max={4}
          step={0.05}
          precision={2}
          value={tempo}
          disabled={props.disabled}
          onChange={(tempo) => props.onPatch({ tempo })}
        />
      )}
      {props.showTempo && props.tempoChoices ? (
        <SelectField
          label={translate('gallery.videoReview.voiceoverTempoPreset')}
          value={preset?.value ?? ''}
          placeholder={`${tempo}×`}
          options={tempoPresets}
          disabled={props.disabled}
          onChange={(value) => props.onPatch({ tempo: Number(value) })}
        />
      ) : null}
      <DraftNumericRow
        label={translate('gallery.videoReview.audioClipVolume')}
        rangePresentation="field"
        unit="%"
        min={0}
        max={200}
        step={1}
        value={props.clip.volume * 100}
        disabled={props.disabled}
        onChange={(value) => props.onPatch({ volume: value / 100 })}
      />
      {props.showProcessing !== false ? <AudioTakeProcessingFields {...props} /> : null}
    </>
  );
}

/** Processing can occupy a dedicated inspector section while legacy consumers retain combined fields. */
export function AudioTakeProcessingFields(props: TakeFieldProps) {
  return (
    <>
      {props.presetControls}
      <AudioProcessingFields
        key={props.clip.id}
        value={props.clip.audioProcessing}
        createDefaultProcessing={props.createDefaultProcessing}
        disabled={props.disabled}
        {...(props.renderAdd ? { renderAdd: props.renderAdd } : {})}
        onChange={(audioProcessing) =>
          props.onPatch({
            audioProcessing: audioProcessing ?? { version: 1, bypassed: true, effects: [] },
          })
        }
      />
    </>
  );
}

/** Fade durations remain in the native sample clock. */
export function AudioTakeFadeFields(props: TakeFieldProps) {
  return (
    <>
      {(['fadeIn', 'fadeOut'] as const).map((key) => (
        <DraftNumericRow
          key={key}
          label={translate(
            key === 'fadeIn'
              ? 'gallery.videoReview.audioFadeIn'
              : 'gallery.videoReview.audioFadeOut'
          )}
          unit="s"
          min={0}
          max={getAudioFadeLimitSeconds(props.clip.duration)}
          step={0.1}
          precision={2}
          value={props.clip[key]}
          disabled={props.disabled}
          onChange={(value) => props.onPatch({ [key]: value })}
        />
      ))}
    </>
  );
}
