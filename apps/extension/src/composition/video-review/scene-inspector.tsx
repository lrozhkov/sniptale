import { useAudioPresets } from '../audio-preset-resources/use-audio-presets';
import { ReviewAudioPresetControls, renderReviewAudioEffectAdd } from './audio-preset-drawer';
import { AudioProcessingFields } from '../../ui/audio/processing-fields';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import { WindowHeaderScaleField } from '../../workflows/browser-frame/scale-field';
import { WindowHeaderSettings } from '../../workflows/browser-frame/settings';
import { AudioMixModeRow } from '../../ui/audio/take-fields';
import { useEffect, useRef, useState } from 'react';
import { translate } from '../../platform/i18n';
import { SelectField, SegmentedRow } from '../../ui/compact-inspector-controls';
import { DraftNumericRow as ReviewNumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { reviewSelectFieldClassName } from './controls';
import {
  quickEditCanvasPreset,
  nativeQuickEditCanvas,
  fitQuickEditSourceCrop,
} from '../../features/video/review/advanced/canvas';
import { ReviewSourceCropEditor } from './source-crop-editor';
import { ReviewButton } from './controls';
import { SequenceSoundInspector, useSequenceSounds } from './sequence-audio';
import type {
  QuickEditAudioState,
  ReviewAudioRole,
  QuickEditCanvasSize,
  QuickEditWindowHeader,
} from '../../features/video/review/advanced/types';

const FORMATS = [
  { id: 'wide', x: 16, y: 9 },
  { id: 'vertical', x: 9, y: 16 },
  { id: 'square', x: 1, y: 1 },
  { id: 'portrait', x: 4, y: 5 },
  { id: 'classic', x: 4, y: 3 },
] as const;
const RESOLUTIONS = [720, 1080, 1440, 2160] as const;

/** Explicit output canvas choices; native restores source dimensions without an override. */
export function ReviewCanvasSettings(props: {
  source: QuickEditCanvasSize;
  canvas: QuickEditCanvasSize | undefined;
  cropPreview?: { file: ReviewOriginal; time: number } | undefined;
  onChange(canvas: QuickEditCanvasSize | undefined): void;
}) {
  const [editing, setEditing] = useState(false);
  const section = useRef<HTMLElement>(null);
  const restoreFocus = useRef(false);
  const closeCrop = () => {
    restoreFocus.current = true;
    setEditing(false);
  };
  useEffect(() => {
    if (editing || !restoreFocus.current) return;
    restoreFocus.current = false;
    section.current
      ?.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.sourceCropEdit"]')
      ?.focus();
  }, [editing]);
  const native = nativeQuickEditCanvas(props.source);
  const size = props.canvas ?? native;
  const changeSize = (next: QuickEditCanvasSize | undefined) => {
    setEditing(false);
    const selected = next ?? native;
    props.onChange(
      props.canvas?.crop
        ? { ...selected, crop: fitQuickEditSourceCrop(props.source, selected, props.canvas.crop) }
        : next
    );
  };
  const format = FORMATS.find(
    (item) => Math.abs(size.width / size.height - item.x / item.y) < 0.002
  );
  const resolutions = RESOLUTIONS.map((edge) => {
    const canvas = quickEditCanvasPreset(format?.x ?? size.width, format?.y ?? size.height, edge);
    return { value: String(edge), label: `${canvas.width} × ${canvas.height}`, canvas };
  });
  const resolution = resolutions.find(
    (item) => item.canvas.width === size.width && item.canvas.height === size.height
  );
  return (
    <section
      ref={section}
      className="sniptale-parameter-stack"
      data-ui="gallery.videoReview.canvasSettings"
    >
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('videoEditor.sidebar.canvasFormatLabel')}
        value={
          !props.canvas || (size.width === native.width && size.height === native.height)
            ? 'source'
            : (format?.id ?? 'custom')
        }
        options={[
          { value: 'source', label: translate('gallery.videoReview.canvasSource') },
          ...FORMATS.map((item) => ({ value: item.id, label: `${item.x}:${item.y}` })),
          ...(props.canvas && !format
            ? [{ value: 'custom', label: translate('videoEditor.sidebar.canvasCustom') }]
            : []),
        ]}
        onChange={(id) => {
          if (id === 'source') return changeSize(undefined);
          const next = FORMATS.find((item) => item.id === id);
          if (next)
            changeSize(quickEditCanvasPreset(next.x, next.y, Math.min(size.width, size.height)));
        }}
      />
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('videoEditor.sidebar.canvasResolutionLabel')}
        value={resolution?.value ?? 'current'}
        options={[
          ...resolutions,
          ...(!resolution ? [{ value: 'current', label: `${size.width} × ${size.height}` }] : []),
        ]}
        onChange={(value) => {
          const next = resolutions.find((item) => item.value === value);
          if (next) changeSize(next.canvas);
        }}
      />
      <SegmentedRow
        columns={2}
        label={translate('gallery.videoReview.sourceCropMode')}
        ariaLabel={translate('gallery.videoReview.sourceCropMode')}
        value={props.canvas?.crop ? 'crop' : 'fit'}
        options={[
          { value: 'fit', label: translate('gallery.videoReview.sourceCropFit') },
          { value: 'crop', label: translate('gallery.videoReview.sourceCropEnable') },
        ]}
        onChange={(mode) => {
          setEditing(false);
          props.onChange({
            width: size.width,
            height: size.height,
            ...(mode === 'crop' ? { crop: fitQuickEditSourceCrop(props.source, size) } : {}),
          });
        }}
      />
      {props.canvas?.crop && props.cropPreview ? (
        <>
          {editing ? (
            <ReviewSourceCropEditor
              file={props.cropPreview.file}
              source={props.source}
              sourceTime={props.cropPreview.time}
              canvas={props.canvas}
              onCancel={closeCrop}
              onApply={(crop) => {
                props.onChange({ ...props.canvas!, crop });
                closeCrop();
              }}
            />
          ) : (
            <ReviewButton
              label={translate('gallery.videoReview.sourceCropEdit')}
              data-ui="gallery.videoReview.sourceCropEdit"
              className="review-inspector-parameter-command"
              onClick={() => setEditing(true)}
            />
          )}
        </>
      ) : null}
    </section>
  );
}

/** Lane masters preserve clip-level gains and remain separate from track visibility. */
export function ReviewSceneAudio(props: {
  disabled?: boolean;
  lane?: 'original' | 'voiceover' | 'music' | undefined;
  audio: QuickEditAudioState;
  hasOriginalAudio: boolean;
  onOriginal(volume: number): void;
  onRoleMode?:
    | ((
        role: ReviewAudioRole,
        mode: import('../../features/video/project/types/layout').AudioMixMode
      ) => void)
    | undefined;
  onLaneVolume(lane: ReviewAudioRole, volume: number): void;
}) {
  const sounds = useSequenceSounds();
  const lanes = [
    ...(props.hasOriginalAudio
      ? [
          {
            key: 'original' as const,
            label: 'gallery.videoReview.audioOriginal' as const,
            volume: props.audio.original.volume,
          },
        ]
      : []),
    ...(['voiceover', 'music', 'sfx', 'ambience'] as const)
      .filter((role) => {
        if (sounds.some((sound) => sound.lane === role)) return true;
        if (role === 'voiceover') return props.lane === role || props.audio.voiceover.length > 0;
        return (
          props.audio.music.some((clip) => (clip.role ?? 'music') === role) ||
          (role === 'music' && props.lane === 'music' && !props.audio.music.length)
        );
      })
      .map((role) => ({
        key: role,
        label: roleLabels[role],
        volume: props.audio.laneVolumes?.[role] ?? 1,
      })),
  ];
  if (!lanes.length) return null;
  return (
    <section className="review-inspector-columns" data-ui="gallery.videoReview.sceneAudio">
      {props.lane === 'voiceover' || props.lane === 'music' ? (
        <SequenceSoundInspector lane={props.lane} />
      ) : null}
      <div className="review-inspector-columns only:col-span-full">
        {lanes
          .filter(
            (lane) => !props.lane || (props.lane === 'original') === (lane.key === 'original')
          )
          .map((lane) => {
            const change = (value: number) =>
              lane.key === 'original'
                ? props.onOriginal(value / 100)
                : props.onLaneVolume(lane.key, value / 100);
            return (
              <div className="sniptale-parameter-stack" key={lane.key}>
                <ReviewNumberRow
                  disabled={!!props.disabled}
                  label={translate(lane.label)}
                  rangePresentation="field"
                  unit="%"
                  value={Math.round(lane.volume * 100)}
                  min={0}
                  max={200}
                  scrubMin={0}
                  scrubMax={200}
                  scrubStep={1}
                  step={1}
                  onChange={change}
                />
                {lane.key !== 'original' && props.onRoleMode && (
                  <AudioMixModeRow
                    label={translate(lane.label)}
                    disabled={!!props.disabled}
                    mode={props.audio.roleModes?.[lane.key] ?? 'mix'}
                    onChange={(mode) => {
                      props.onRoleMode?.(lane.key, mode);
                    }}
                  />
                )}
              </div>
            );
          })}
      </div>
    </section>
  );
}

/** A source-window decoration, independent of the background and selected effect. */
export function ReviewWindowHeaderSettings(props: {
  identity?: string | undefined;
  header: QuickEditWindowHeader | undefined;
  onChange?: ((header: QuickEditWindowHeader | undefined) => void) | undefined;
}) {
  return (
    <section className="sniptale-parameter-stack" data-ui="gallery.videoReview.windowHeader">
      <WindowHeaderSettings
        key={props.identity}
        header={props.header}
        onChange={(header) => props.onChange?.(header)}
        renderGroup={(group, fields) => {
          const header = props.header;
          if (group !== 'appearance' || !header) return fields;
          return (
            <>
              {fields}
              <WindowHeaderScaleField
                value={header.scaleMode}
                onChange={(scaleMode) => props.onChange?.({ ...header, scaleMode })}
              />
            </>
          );
        }}
      />
    </section>
  );
}

const roleLabels = {
  voiceover: 'gallery.videoReview.audioVoiceover',
  music: 'gallery.videoReview.audioMusic',
  sfx: 'gallery.videoReview.audioSfx',
  ambience: 'gallery.videoReview.audioAmbience',
} as const;

export function ReviewRoleProcessing(props: {
  lane: 'voiceover' | 'music';
  audio: QuickEditAudioState;
  disabled: boolean;
  onChange(
    role: ReviewAudioRole,
    value: import('@sniptale/runtime-contracts/audio-effects').AudioProcessing | undefined
  ): void;
}) {
  const [role, setRole] = useState<ReviewAudioRole>(() =>
    props.lane === 'music' ? (props.audio.music[0]?.role ?? 'music') : 'voiceover'
  );
  const chain = props.audio.roleProcessing?.[role];
  const ownerKey = 'review-role-' + role;
  const presets = useAudioPresets(ownerKey, chain);
  return (
    <div className="sniptale-parameter-stack" data-ui="gallery.videoReview.role-processing">
      {props.lane === 'music' && (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.audioRole')}
          value={role}
          disabled={props.disabled}
          options={(['music', 'sfx', 'ambience'] as const).map((value) => ({
            value,
            label: translate(roleLabels[value]),
          }))}
          onChange={setRole}
        />
      )}
      <ReviewAudioPresetControls
        key={ownerKey}
        {...presets}
        disabled={props.disabled}
        hasValue={!!chain}
        onApply={(value) => props.onChange(role, value)}
      />
      <AudioProcessingFields
        key={ownerKey + '-fields'}
        value={chain}
        disabled={props.disabled}
        createDefaultProcessing={presets.createDefaultProcessing}
        renderAdd={(controls) => renderReviewAudioEffectAdd(controls, undefined, chain)}
        onChange={(value) => props.onChange(role, value)}
      />
    </div>
  );
}
