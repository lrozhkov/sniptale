import { useAudioPresets } from '../audio-preset-resources/use-audio-presets';
import { EnhanceSpeech } from './speech-enhancement';
import { useRoleAudition } from './tool-template-audio';
import {
  AudioTemplateHeader,
  ReviewAudioPresetControls,
  renderReviewAudioEffectAdd,
} from './audio-preset-drawer';
import { AudioProcessingFields } from '../../ui/audio/processing-fields';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import { WindowHeaderScaleField } from '../../workflows/browser-frame/scale-field';
import { WindowHeaderSettings } from '../../workflows/browser-frame/settings';
import { AudioMixModeRow } from '../../ui/audio/take-fields';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { translate } from '../../platform/i18n';
import { SelectField, SegmentedRow } from '../../ui/compact-inspector-controls';
import { DraftNumericRow as ReviewNumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { Crop } from 'lucide-react';
import { ReviewAddButton, reviewSelectFieldClassName } from './controls';
import {
  quickEditCanvasPreset,
  nativeQuickEditCanvas,
  fitQuickEditSourceCrop,
} from '../../features/video/review/advanced/canvas';
import { ReviewSourceCropEditor } from './source-crop-editor';
import { sameReviewValue } from '../../features/video/review/history-value';
import { ProjectCanvasDrafts } from './track-workspace';
import { useAllInspectorSections } from './inspector-sections';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import { SequenceControlsContext } from './use-sequence-controls';
import { SequenceFramingDefault } from './sequence-framing';
import { useSequenceSounds } from './sequence-audio';
import type {
  QuickEditAudioState,
  ReviewAudioRole,
  ReviewMusicRole,
  QuickEditCanvasSize,
  QuickEditRect,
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

/** A collapsed canvas must release its frame decoder and Escape handler. */
function ProjectCropEditor(props: ComponentProps<typeof ReviewSourceCropEditor>) {
  const [open] = useInspectorDisclosure('group:canvas', true);
  const drafts = useContext(ProjectCanvasDrafts);
  return open ? <ReviewSourceCropEditor {...props} initialCrop={drafts?.crop?.rect} /> : null;
}

/** Explicit output canvas choices; native restores source dimensions without an override. */
export function ReviewCanvasSettings(props: {
  source: QuickEditCanvasSize;
  canvas: QuickEditCanvasSize | undefined;
  cropPreview?: { file: ReviewOriginal; time: number } | undefined;
  onChange(canvas: QuickEditCanvasSize | undefined): void;
}) {
  const controls = useContext(SequenceControlsContext);
  const cropMode = translate(
    controls ? 'gallery.videoReview.framingCanvasCrop' : 'gallery.videoReview.sourceCropMode'
  );
  const drafts = useContext(ProjectCanvasDrafts);
  const all = useAllInspectorSections();
  const CropEditor = drafts && all ? ProjectCropEditor : ReviewSourceCropEditor;
  const [session, setSession] = useState(() => drafts?.crop);
  const editing =
    session &&
    session.file === props.cropPreview?.file &&
    sameReviewValue(session.canvas, props.canvas)
      ? session
      : undefined;
  useLayoutEffect(() => {
    if (editing) return;
    if (drafts) drafts.crop = undefined;
    if (session) setSession(undefined);
  }, [editing, drafts, session]);
  const rememberCrop = useCallback(
    (rect: QuickEditRect) => {
      if (drafts && session) drafts.crop = { ...session, rect };
    },
    [drafts, session]
  );
  const section = useRef<HTMLElement>(null);
  const restoreFocus = useRef(false);
  const closeCrop = () => {
    restoreFocus.current = true;
    setSession(undefined);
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
    setSession(undefined);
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
      {controls && <SequenceFramingDefault controls={controls} outerCrop={!!props.canvas?.crop} />}
      {(!controls || props.canvas?.crop) && (
        <SegmentedRow
          columns={2}
          label={cropMode}
          ariaLabel={cropMode}
          value={props.canvas?.crop ? 'crop' : 'fit'}
          options={[
            { value: 'fit', label: translate('gallery.videoReview.sourceCropFit') },
            { value: 'crop', label: translate('gallery.videoReview.sourceCropEnable') },
          ]}
          onChange={(mode) => {
            setSession(undefined);
            props.onChange({
              width: size.width,
              height: size.height,
              ...(mode === 'crop' ? { crop: fitQuickEditSourceCrop(props.source, size) } : {}),
            });
          }}
        />
      )}
      {props.canvas?.crop && props.cropPreview ? (
        <>
          {editing ? (
            <CropEditor
              file={props.cropPreview.file}
              source={props.source}
              sourceTime={editing.time}
              initialCrop={editing.rect}
              onDraftChange={rememberCrop}
              canvas={props.canvas}
              onCancel={closeCrop}
              onApply={(crop) => {
                props.onChange({ ...props.canvas!, crop });
                closeCrop();
              }}
            />
          ) : (
            <ReviewAddButton
              icon={<Crop size={16} aria-hidden="true" />}
              label={translate('gallery.videoReview.sourceCropEdit')}
              data-ui="gallery.videoReview.sourceCropEdit"
              onClick={() => setSession({ ...props.cropPreview!, canvas: props.canvas! })}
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
          (props.lane === 'music' &&
            ((role === 'music' && !props.audio.music.length) ||
              props.audio.laneVolumes?.[role] !== undefined ||
              props.audio.roleModes?.[role] !== undefined))
        );
      })
      .map((role) => ({
        key: role,
        label: roleLabels[role],
        volume: props.audio.laneVolumes?.[role] ?? 1,
      })),
  ];
  const visibleLanes = lanes.filter((lane) => {
    if (!props.lane) return true;
    if (props.lane === 'original') return lane.key === 'original';
    if (props.lane === 'voiceover') return lane.key === 'voiceover';
    return lane.key !== 'original' && lane.key !== 'voiceover';
  });
  if (!visibleLanes.length) return null;
  return (
    <section className="review-inspector-columns" data-ui="gallery.videoReview.sceneAudio">
      {visibleLanes.map((lane) => {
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
        disabled={!props.onChange}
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
  role: ReviewAudioRole;
  onSelectMusicRole(role: ReviewMusicRole): void;
  audio: QuickEditAudioState;
  disabled: boolean;
  onChange(
    role: ReviewAudioRole,
    value: import('@sniptale/runtime-contracts/audio-effects').AudioProcessing | undefined
  ): void;
}) {
  const { role } = props;
  const templates = useContext(AudioTemplateHeader);
  useLayoutEffect(() => {
    templates?.setRole(role);
  }, [templates, role]);
  const chain = props.audio.roleProcessing?.[role];
  const audition = useRoleAudition(props.audio, role);
  const ownerKey = 'review-role-' + role;
  const presets = useAudioPresets(ownerKey, chain);
  return (
    <div className="sniptale-parameter-stack" data-ui="gallery.videoReview.role-processing">
      {role !== 'voiceover' && (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.audioRole')}
          value={role}
          disabled={props.disabled}
          options={(['music', 'sfx', 'ambience'] as const).map((value) => ({
            value,
            label: translate(roleLabels[value]),
          }))}
          onChange={props.onSelectMusicRole}
        />
      )}
      {role === 'voiceover' && <EnhanceSpeech scope={{ kind: 'lane' }} disabled={props.disabled} />}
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
        renderAdd={(controls) => renderReviewAudioEffectAdd(controls, audition, chain)}
        onChange={(value) => props.onChange(role, value)}
      />
    </div>
  );
}
