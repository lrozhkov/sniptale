import { useRef, useState } from 'react';
import { EditorIconButton } from '@sniptale/ui/editor-chrome';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import {
  audioGainAt,
  firstGainPointAfter,
  MAX_AUDIO_GAIN_POINTS,
  type AudioGainPoint,
} from '../../features/video/audio/source-envelope';
import type { ComponentProps } from 'react';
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
      label={translate('gallery.videoReview.styleFamilyMode')}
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
  renderGroup?: ComponentProps<typeof AudioProcessingFields>['renderGroup'];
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
    <AudioProcessingFields
      key={props.clip.id}
      value={props.clip.audioProcessing}
      createDefaultProcessing={props.createDefaultProcessing}
      disabled={props.disabled}
      {...(props.renderGroup ? { renderGroup: props.renderGroup } : {})}
      {...(props.renderAdd ? { renderAdd: props.renderAdd } : {})}
      onChange={(audioProcessing) =>
        props.onPatch({
          audioProcessing: audioProcessing ?? { version: 1, bypassed: true, effects: [] },
        })
      }
    />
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
  selection?: readonly [number, (index: number) => void];
  points: AudioGainPoint[] | undefined;
  start: number;
  end: number;
  disabled: boolean;
  onChange(points: AudioGainPoint[]): void;
}) {
  const { points: saved = [], disabled, onChange } = props;
  const localSelection = useState(0);
  const [selected, select] = props.selection ?? localSelection;
  const drag = useRef<{
    id: number;
    index: number;
    source: AudioGainPoint[];
    top: number;
    height: number;
  } | null>(null);
  const [preview, setPreview] = useState<{
    source: AudioGainPoint[];
    values: AudioGainPoint[];
  } | null>(null);
  const points = preview?.source === saved && !disabled ? preview.values : saved;
  const cancelDrag = () => {
    drag.current = null;
    setPreview(null);
  };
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
      <div className="flex items-center justify-end gap-1">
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
          className={point ? '' : '!w-auto gap-1 px-2'}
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
          {!point && <span>{translate('gallery.videoReview.gainAdd')}</span>}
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
              'block h-14 w-full touch-none cursor-crosshair rounded border',
              'border-[color:var(--sniptale-color-border-soft)]',
              'bg-[color:var(--sniptale-color-surface-canvas)] p-2',
            ].join(' ')}
            onPointerDown={(event) => {
              if (disabled || event.button !== 0 || drag.current) return;
              const rect = event.currentTarget.firstElementChild!.getBoundingClientRect();
              if (!rect.width || !rect.height) return;
              const t = start + (width * (event.clientX - rect.left)) / rect.width;
              const next = firstGainPointAfter(saved, t);
              const nearest =
                next === 0
                  ? 0
                  : next === saved.length || t - saved[next - 1]!.at <= saved[next]!.at - t
                    ? next - 1
                    : next;
              select(nearest);
              drag.current = {
                id: event.pointerId,
                source: saved,
                index: nearest,
                top: rect.top,
                height: rect.height,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const g = drag.current;
              if (g?.id !== event.pointerId) return;
              if (disabled || g.source !== saved) return cancelDrag();
              const gain = Math.max(
                0,
                Math.min(1, Math.round(100 * (1 - (event.clientY - g.top) / g.height)) / 100)
              );
              setPreview({
                source: saved,
                values: saved.map((p, i) => (i === g.index ? { ...p, gain } : p)),
              });
            }}
            onPointerUp={(event) => {
              const g = drag.current;
              if (g?.id !== event.pointerId) return;
              cancelDrag();
              if (
                preview &&
                !disabled &&
                g.source === saved &&
                preview.values[g.index]!.gain !== saved[g.index]!.gain
              )
                onChange(preview.values);
            }}
            onPointerCancel={cancelDrag}
            onLostPointerCapture={cancelDrag}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && drag.current) {
                event.stopPropagation();
                cancelDrag();
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                select(
                  Math.max(
                    0,
                    Math.min(points.length - 1, index + (event.key === 'ArrowLeft' ? -1 : 1))
                  )
                );
              } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                const gain = Math.max(
                  0,
                  Math.min(
                    1,
                    (Math.round(point.gain * 100) + (event.key === 'ArrowUp' ? 1 : -1)) / 100
                  )
                );
                if (gain !== point.gain && !drag.current) update({ gain });
              }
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
            precision={3}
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
