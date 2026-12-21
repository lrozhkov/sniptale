import { useState } from 'react';
import { EditorIconButton } from '@sniptale/ui/editor-chrome';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import {
  audioGainAt,
  firstGainPointAfter,
  MAX_AUDIO_GAIN_POINTS,
  type AudioGainPoint,
} from '../../features/video/audio/source-envelope';
import type { ComponentProps, ReactNode } from 'react';
import type { AudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import { AudioProcessingFields } from './processing-fields';
import {
  audioClipFields,
  type QuickEditAudioClip,
} from '../../features/video/review/advanced/types';
import { audioFadeField, getAudioFadeLimitSeconds } from '../../features/video/audio/fades';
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
  const tempo = props.clip.tempo ?? audioClipFields.tempo.initial;
  const preset = tempoPresets.find((option) => option.value === String(tempo));
  return (
    <>
      {props.showTempo && (
        <DraftNumericRow
          label={translate('gallery.videoReview.voiceoverTempo')}
          unit="x"
          min={audioClipFields.tempo.min}
          max={audioClipFields.tempo.max}
          step={audioClipFields.tempo.step}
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
        min={audioClipFields.volume.min * 100}
        max={audioClipFields.volume.max * 100}
        step={audioClipFields.volume.step * 100}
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
    <AudioFadeFields
      duration={props.clip.duration}
      fades={props.clip}
      disabled={props.disabled}
      change={(key, value) => props.onPatch({ [key]: value })}
    />
  );
}

export function AudioFadeFields(props: {
  duration: number;
  fades: { fadeIn?: number; fadeOut?: number } | undefined;
  disabled: boolean;
  change(key: 'fadeIn' | 'fadeOut', seconds: number): void;
}) {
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
          min={audioFadeField.min}
          max={getAudioFadeLimitSeconds(props.duration)}
          step={audioFadeField.step}
          precision={3}
          value={Math.min(props.duration, props.fades?.[key] ?? 0)}
          disabled={props.disabled}
          onChange={(value) => props.change(key, value)}
        />
      ))}
    </>
  );
}

/** One graph for the retained file range, including points beyond a trimmed edge. */
export function AudioGainFields(props: {
  points: AudioGainPoint[] | undefined;
  start: number;
  end: number;
  disabled: boolean;
  onChange(points: AudioGainPoint[]): void;
}) {
  const { points = [], disabled, onChange } = props;
  const [selected, select] = useState(0);
  const index = Math.min(selected, Math.max(0, points.length - 1));
  const point = points[index];
  const start = Math.min(props.start, points[0]?.at ?? props.start);
  const end = Math.max(props.end, points.at(-1)?.at ?? props.end);
  const width = Math.max(0.001, end - start);
  const x = (t: number) => (100 * (t - start)) / width;
  const y = (gain: number) => 100 * (1 - gain);
  const coordinates = points.map((p) => x(p.at) + ',' + y(p.gain)).join(' ');
  const lower = points[index - 1],
    upper = points[index + 1];
  const min = lower ? Math.min(point!.at, lower.at + 0.001) : start;
  const max = upper ? Math.max(point!.at, upper.at - 0.001) : end;
  const left = point?.at ?? start;
  const right = upper?.at ?? end;
  const pending =
    points.length === 0
      ? start
      : right - left >= 0.002
        ? (right + left) / 2
        : left - (lower?.at ?? start) >= 0.002
          ? (left + (lower?.at ?? start)) / 2
          : undefined;
  const update = (patch: Partial<AudioGainPoint>) =>
    onChange(points.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  const title = translate('gallery.videoReview.gainCurve');
  return (
    <div data-ui="audio.gain-curve" className="min-w-0 space-y-1">
      <div className="flex items-center gap-1">
        <span className="mr-auto text-xs">{title}</span>
        {point && (
          <>
            <EditorIconButton
              variant="utility"
              disabled={disabled || !lower}
              title={translate('gallery.videoReview.gainPrevious')}
              onClick={() => select(index - 1)}
            >
              <ChevronLeft size={15} />
            </EditorIconButton>
            <span className="text-xs tabular-nums">
              {index + 1}/{points.length}
            </span>
            <EditorIconButton
              variant="utility"
              disabled={disabled || !upper}
              title={translate('gallery.videoReview.gainNext')}
              onClick={() => select(index + 1)}
            >
              <ChevronRight size={15} />
            </EditorIconButton>
          </>
        )}
        <EditorIconButton
          title={translate('gallery.videoReview.gainAdd')}
          variant="utility"
          disabled={disabled || pending === undefined || points.length >= MAX_AUDIO_GAIN_POINTS}
          onClick={() => {
            if (pending === undefined) return;
            const at = firstGainPointAfter(points, pending);
            onChange([
              ...points.slice(0, at),
              { at: pending, gain: audioGainAt(points, pending) },
              ...points.slice(at),
            ]);
            select(at);
          }}
        >
          <Plus size={15} />
        </EditorIconButton>
        {point && (
          <EditorIconButton
            title={translate('gallery.videoReview.gainRemove')}
            variant="utility"
            danger
            disabled={disabled}
            onClick={() => {
              onChange(points.filter((_, i) => i !== index));
              select(Math.max(0, index - 1));
            }}
          >
            <Trash2 size={15} />
          </EditorIconButton>
        )}
      </div>
      {point && (
        <>
          <button
            type="button"
            disabled={disabled}
            aria-label={title}
            className={[
              'block h-14 w-full cursor-crosshair rounded border',
              'border-[color:var(--sniptale-color-border-soft)]',
              'bg-[color:var(--sniptale-color-surface-canvas)] p-2',
            ].join(' ')}
            onClick={(event) => {
              const rect = event.currentTarget.firstElementChild!.getBoundingClientRect();
              const t = start + (width * (event.clientX - rect.left)) / rect.width;
              const next = firstGainPointAfter(points, t);
              select(
                next === 0
                  ? 0
                  : next === points.length || t - points[next - 1]!.at <= points[next]!.at - t
                    ? next - 1
                    : next
              );
            }}
          >
            <svg width="100%" height="100%" aria-hidden="true" className="overflow-visible">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="overflow-visible">
                <polygon
                  points={
                    '0,100 0,' +
                    y(points[0]!.gain) +
                    ' ' +
                    coordinates +
                    ' 100,' +
                    y(points.at(-1)!.gain) +
                    ' 100,100'
                  }
                  fill="currentColor"
                  opacity=".08"
                />
                <polyline
                  points={
                    '0,' + y(points[0]!.gain) + ' ' + coordinates + ' 100,' + y(points.at(-1)!.gain)
                  }
                  stroke="currentColor"
                  opacity=".65"
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                  fill="none"
                />
              </svg>
              {points.length <= 128 &&
                points.map((p) => (
                  <circle
                    key={p.at}
                    cx={x(p.at) + '%'}
                    cy={y(p.gain) + '%'}
                    r="2"
                    fill="currentColor"
                  />
                ))}
              <circle
                cx={x(point.at) + '%'}
                cy={y(point.gain) + '%'}
                r="4"
                fill="currentColor"
                stroke="var(--sniptale-color-surface-canvas)"
                strokeWidth="1.5"
              />
            </svg>
          </button>
          <DraftNumericRow
            key={'time' + index}
            label={translate('gallery.videoReview.gainTime')}
            value={point.at}
            min={min}
            max={max}
            step={0.01}
            unit="s"
            precision={2}
            disabled={disabled || min >= max}
            onChange={(at) => update({ at })}
          />
          <DraftNumericRow
            key={'level' + index}
            label={translate('gallery.videoReview.gainLevel')}
            value={point.gain * 100}
            min={0}
            max={100}
            step={1}
            unit="%"
            disabled={disabled}
            onChange={(gain) => update({ gain: gain / 100 })}
          />
        </>
      )}
    </div>
  );
}
