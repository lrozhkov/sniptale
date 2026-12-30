import type { ReactNode } from 'react';
import type { ReviewInspectorSection } from './inspector-sections';
import { isCameraShadowDirection } from '../../features/video/project/camera/shadow-direction';
import { ReviewWebcamCropPreview } from './webcam-crop-preview';
import { ReviewWebcamShiftPreview } from './webcam-shift-preview';
import {
  CAMERA_SPLIT_RATIOS,
  type CameraSplitSide,
} from '../../features/video/project/camera/split';
import {
  Palette,
  Clock3,
  Move,
  Eye,
  EyeOff,
  Trash2,
  Layers2,
  Compass,
  Focus,
  ArrowRightToLine,
} from 'lucide-react';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  ColorField,
  SelectField,
  SegmentedRow,
  ToggleField,
} from '../../ui/compact-inspector-controls';
import {
  AnchorGridField,
  ANCHOR_GRID_OPTIONS,
  type AnchorGridValue,
} from '../../ui/compact-inspector-controls/controls';
import { TextWithOverflowHint } from '../../ui/compact-inspector-controls/overflow-hint';
import { reviewInspectorActions, ReviewInspectorSections } from './inspector-sections';
import { DraftNumericRow as ReviewNumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import {
  ReviewAddButton,
  ReviewButton,
  ReviewDetails,
  ReviewInterval,
  reviewDeleteButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
} from './controls';
import type { useReviewWebcamEditor } from './webcam-editor';
import type { QuickEditWebcamPlacement } from '../../features/video/review/advanced/webcam';
import type { SequenceTrack } from '../../features/video/review/montage/model';

type Editor = ReturnType<typeof useReviewWebcamEditor>;

function placementForAnchor(
  placement: QuickEditWebcamPlacement,
  anchor: AnchorGridValue
): QuickEditWebcamPlacement {
  const full = placement.width === 1 && placement.height === 1;
  const width = full ? 0.24 : placement.width;
  const height = full ? 0.24 : placement.height;
  const index = ANCHOR_GRID_OPTIONS.findIndex(([id]) => id === anchor);
  const position = (slot: number, size: number) => {
    if (slot === 0) return Math.min(0.03, 1 - size);
    if (slot === 2) return Math.max(0, 0.97 - size);
    return (1 - size) / 2;
  };
  return {
    width,
    height,
    x: position(index % 3, width),
    y: position(Math.floor(index / 3), height),
  };
}

function placementAnchor(placement: QuickEditWebcamPlacement): AnchorGridValue | null {
  if (placement.width === 1 && placement.height === 1) return null;
  for (const [anchor] of ANCHOR_GRID_OPTIONS) {
    const { x, y } = placementForAnchor(placement, anchor);
    if (Math.abs(x - placement.x) < 0.00001 && Math.abs(y - placement.y) < 0.00001) return anchor;
  }
  return null;
}

const placementCorners = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

/** Camera settings follow the active authored position; timing remains source-relative. */
export function ReviewWebcamInspector({
  editor,
  range,
  renderSections,
}: {
  editor: Editor;
  renderSections?: ((sections: readonly ReviewInspectorSection[]) => ReactNode) | undefined;
  range?: { start: number; end: number } | undefined;
}) {
  const camera = editor.camera;
  if (!camera) return null;
  const hideRange = editor.hideRange ?? (editor.authoredHiddenRanges ? null : range);
  const positionTime = editor.addPositionTime;
  const canRemoveSelection =
    editor.selection.kind === 'webcam' ||
    editor.selection.kind === 'webcam-position' ||
    editor.selection.kind === 'webcam-hidden';
  const removeLabel = translate(
    editor.hidden
      ? 'gallery.videoReview.sequenceShowVideo'
      : editor.selection.kind === 'webcam'
        ? 'gallery.videoReview.webcamDisable'
        : 'gallery.videoReview.removeEdit'
  );
  const RemoveIcon = editor.hidden ? Eye : Trash2;
  const removeClass = editor.hidden ? reviewTextButtonClassName : reviewDeleteButtonClassName;
  const actions = reviewInspectorActions(
    <>
      {!editor.hidden ? (
        <>
          <ReviewAddButton
            label={translate('gallery.videoReview.webcamAddPosition')}
            disabled={
              positionTime < 0.001 ||
              positionTime >= (editor.authoredPositionDuration ?? editor.duration) ||
              (editor.authoredPositions ?? camera.positions).length >= 512
            }
            onClick={editor.addPosition}
          />
          <ReviewButton
            label={translate('gallery.videoReview.webcamHideRange')}
            className={`${reviewTextButtonClassName} !w-full justify-start`}
            disabled={!hideRange || !editor.canHide(hideRange)}
            title={
              !hideRange
                ? translate('gallery.videoReview.webcamSelectRange')
                : !editor.canHide(hideRange)
                  ? translate('gallery.videoReview.webcamHideConflict')
                  : undefined
            }
            onClick={() => {
              if (editor.hideRange) editor.addHidden();
              else if (hideRange) editor.hide(hideRange);
            }}
          >
            <EyeOff size={15} aria-hidden="true" />
            <span>{translate('gallery.videoReview.webcamHideRange')}</span>
          </ReviewButton>
        </>
      ) : null}
      {canRemoveSelection ? (
        <ReviewButton
          selectionAction="delete"
          label={removeLabel}
          onClick={editor.remove}
          className={`${removeClass} !w-full justify-start`}
        >
          <RemoveIcon size={15} aria-hidden="true" />
          <span>{removeLabel}</span>
        </ReviewButton>
      ) : null}
    </>
  );
  const render =
    renderSections ??
    ((sections: readonly ReviewInspectorSection[]) => (
      <ReviewInspectorSections sections={sections} secondColumnFrom="webcam-appearance" />
    ));
  return (
    <div
      className={renderSections ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'space-y-3'}
      data-ui="gallery.videoReview.webcamInspector"
    >
      {editor.candidate && !renderSections ? (
        <div className="min-w-0 px-2 text-xs text-[var(--sniptale-color-text-secondary)]">
          <TextWithOverflowHint className="block truncate" text={editor.candidate.filename} />
        </div>
      ) : null}
      {editor.hidden
        ? render([
            {
              id: 'webcam-timing',
              label: translate('gallery.videoReview.webcamTiming'),
              icon: Clock3,
              content: (
                <>
                  <ReviewInterval start={editor.hidden.start} end={editor.hidden.end} />
                  <p className="review-inspector-notice" role="status">
                    {translate('gallery.videoReview.webcamHidden')}
                  </p>
                </>
              ),
            },
            actions,
          ])
        : render([
            {
              id: 'webcam-layout',
              label: translate('gallery.videoReview.spatialToolPosition'),
              icon: Move,
              content: (
                <>
                  {editor.candidate && renderSections ? (
                    <p className="min-w-0 px-2 text-xs text-[var(--sniptale-color-text-secondary)]">
                      <TextWithOverflowHint
                        className="block truncate"
                        text={editor.candidate.filename}
                      />
                    </p>
                  ) : null}
                  <WebcamLayout editor={editor} />
                </>
              ),
            },
            {
              id: 'webcam-appearance',
              label: translate('videoEditor.effectsLibrary.objectAppearance'),
              icon: Palette,
              content: <WebcamAppearance editor={editor} />,
            },
            {
              id: 'webcam-timing',
              label: translate('gallery.videoReview.webcamTiming'),
              icon: Clock3,
              content: <WebcamTiming editor={editor} />,
            },
            actions,
          ])}
    </div>
  );
}

function WebcamLayout({ editor }: { editor: Editor }) {
  const positions = editor.authoredPositions ?? editor.camera!.positions;
  return (
    <div className="sniptale-parameter-stack">
      {positions.length > 0 || editor.selection.kind !== 'webcam' ? (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.webcamPosition')}
          value={editor.selectedPosition?.id ?? 'base'}
          options={[
            { value: 'base', label: translate('gallery.videoReview.webcamBasePosition') },
            ...positions.map((item, i) => ({
              value: item.id,
              label: `${i + 1} · ${formatPreciseTime(item.time)}`,
            })),
          ]}
          onChange={(id) => editor.navigate(id === 'base' ? null : id)}
        />
      ) : null}
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('gallery.videoReview.webcamSplit')}
        value={editor.split ?? 'docked'}
        options={(['docked', 'left', 'right', 'top', 'bottom'] as const).map((side) => ({
          value: side,
          label: translate(`gallery.videoReview.webcamSplit_${side}`),
        }))}
        onChange={(side) => {
          if (
            side === 'docked' ||
            side === 'left' ||
            side === 'right' ||
            side === 'top' ||
            side === 'bottom'
          )
            editor.setSplit(side === 'docked' ? null : side);
        }}
      />
      {editor.split ? (
        <SegmentedRow
          label={translate('gallery.videoReview.webcamSplitRatio')}
          ariaLabel={translate('gallery.videoReview.webcamSplitRatio')}
          columns={3}
          value={editor.splitFraming.ratio}
          options={CAMERA_SPLIT_RATIOS.map((ratio) => ({ value: ratio, label: ratio }))}
          onChange={editor.setSplitRatio}
        />
      ) : null}
      {editor.split ? (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.webcamScreenBehavior')}
          value={editor.screenBehavior ?? 'legacy'}
          options={[
            ...(!editor.screenBehavior
              ? [
                  {
                    value: 'legacy',
                    label: translate('gallery.videoReview.webcamScreenBehavior_legacy'),
                  },
                ]
              : []),
            ...(['shrink', 'shift', 'overlay'] as const).map((behavior) => ({
              value: behavior,
              label: translate(`gallery.videoReview.webcamScreenBehavior_${behavior}`),
            })),
          ]}
          onChange={(behavior) => {
            if (behavior === 'shrink' || behavior === 'shift' || behavior === 'overlay')
              editor.setScreenBehavior(behavior);
          }}
        />
      ) : null}

      <div className="review-inspector-columns">
        {!editor.split ? <WebcamPlacement editor={editor} /> : null}
        <WebcamCrop editor={editor} />
      </div>
    </div>
  );
}

function WebcamTiming({ editor }: { editor: Editor }) {
  const camera = editor.camera!;
  const position = editor.selectedPosition;
  const positions = editor.authoredPositions ?? camera.positions;
  const duration = editor.authoredPositionDuration ?? editor.duration;
  const index = position ? positions.findIndex((item) => item.id === position.id) : -1;
  const offsetHint = translate('gallery.videoReview.webcamOffsetHint');
  return (
    <div className="sniptale-parameter-stack">
      <div role="group" aria-label={offsetHint} title={offsetHint}>
        <ReviewNumberRow
          label={translate('gallery.videoReview.webcamOffset')}
          value={camera.offsetSeconds}
          min={-86400}
          max={86400}
          step={0.01}
          precision={3}
          unit="s"
          onChange={(offsetSeconds) =>
            editor.patch({ offsetSeconds: Math.round(offsetSeconds * 1000) / 1000 })
          }
        />
      </div>
      {position ? (
        <>
          <hr className="review-webcam-timing-divider" />
          <ReviewNumberRow
            label={translate('gallery.videoReview.webcamPositionTime')}
            value={position.time}
            min={(positions[index - 1]?.time ?? 0) + 0.001}
            max={(positions[index + 1]?.time ?? duration) - 0.001}
            step={0.01}
            precision={3}
            unit="s"
            onChange={(time) => editor.movePosition(position.id, time)}
          />
          <WebcamTransitionField
            label={translate('gallery.videoReview.webcamTransition')}
            value={position.transition.type}
            onChange={(type) =>
              editor.setPositionTransition(position.id, { ...position.transition, type })
            }
          />
          {position.transition.type !== 'none' ? (
            <ReviewNumberRow
              label={translate('gallery.videoReview.webcamTransitionDuration')}
              value={position.transition.duration}
              min={0}
              max={
                editor.authoredPositions
                  ? 60
                  : Math.min(60, (positions[index + 1]?.time ?? duration) - position.time)
              }
              step={0.05}
              precision={2}
              unit="s"
              onChange={(duration) =>
                editor.setPositionTransition(position.id, { ...position.transition, duration })
              }
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

type WebcamTransitionType = 'none' | 'ease-in-out' | 'shrink';

export function isWebcamTransitionType(value: string): value is WebcamTransitionType {
  return value === 'none' || value === 'ease-in-out' || value === 'shrink';
}

export function WebcamTransitionField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: WebcamTransitionType;
  onChange(type: WebcamTransitionType): void;
}) {
  return (
    <SelectField
      className={reviewSelectFieldClassName}
      label={label}
      value={value}
      options={[
        { value: 'none', label: translate('gallery.videoReview.webcamInstant') },
        { value: 'ease-in-out', label: translate('gallery.videoReview.webcamSmooth') },
        { value: 'shrink', label: translate('videoEditor.sidebar.cameraTransitionShrink') },
      ]}
      onChange={(type) => {
        if (isWebcamTransitionType(type)) onChange(type);
      }}
    />
  );
}

export function WebcamPlacement({
  editor,
  layoutManaged,
  columns = false,
}: {
  layoutManaged?: boolean;
  columns?: boolean;
  editor: {
    camera: Pick<NonNullable<Editor['camera']>, 'appearance'> | null | undefined;
    placement: Editor['placement'];
    place(value: QuickEditWebcamPlacement): void;
  };
}) {
  const camera = editor.camera!;
  const placement = editor.placement!;
  const selected = placementAnchor(placement);
  const full = placement.width === 1 && placement.height === 1;
  const preset = full ? 'full' : (placementCorners.find((id) => id === selected) ?? 'custom');
  const anchor = (
    <AnchorGridField
      label={translate('gallery.videoReview.watermarkAnchor')}
      value={selected}
      onChange={(anchor) => editor.place(placementForAnchor(placement, anchor))}
    />
  );
  const field = (key: keyof QuickEditWebcamPlacement) => (
    <ReviewNumberRow
      label={translate(
        camera.appearance.shape === 'circle' && key === 'width'
          ? 'gallery.videoReview.webcamDiameter'
          : `gallery.videoReview.webcam_${key}`
      )}
      rangePresentation="field"
      value={placement[key] * 100}
      min={key === 'width' || key === 'height' ? 1 : 0}
      max={
        key === 'x'
          ? (1 - placement.width) * 100
          : key === 'y'
            ? (1 - placement.height) * 100
            : camera.appearance.shape === 'circle' && key === 'width'
              ? Math.min(1, placement.width / placement.height) * 100
              : 100
      }
      step={0.1}
      precision={1}
      unit="%"
      onChange={(value) => {
        const next = { ...placement, [key]: value / 100 };
        if (camera.appearance.shape === 'circle' && key === 'width')
          next.height = (next.width * placement.height) / placement.width;
        editor.place({
          ...next,
          x: Math.min(next.x, 1 - next.width),
          y: Math.min(next.y, 1 - next.height),
        });
      }}
    />
  );
  const position = (
    <>
      {placement.width !== 1 && field('x')}
      {placement.height !== 1 && field('y')}
    </>
  );
  const coordinates = (
    <>
      {field('width')}
      {camera.appearance.shape !== 'circle' && field('height')}
      {layoutManaged ? (
        position
      ) : !full ? (
        <ReviewDetails
          preferenceId="gallery.videoReview.webcamPrecisePosition"
          label={translate('gallery.videoReview.precisePosition')}
        >
          {position}
        </ReviewDetails>
      ) : null}
    </>
  );
  return (
    <div className="sniptale-parameter-stack">
      {!layoutManaged && (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.webcamPlacement')}
          value={preset}
          options={[
            ...(preset === 'custom'
              ? [
                  {
                    value: 'custom' as const,
                    label: translate('videoEditor.sidebar.cameraLayoutCustom'),
                  },
                ]
              : []),
            ...([...placementCorners, 'full'] as const).map((id) => ({
              value: id,
              label: translate(`gallery.videoReview.webcamPlacement_${id}`),
            })),
          ]}
          onChange={(id) => {
            if (id === 'full') editor.place({ x: 0, y: 0, width: 1, height: 1 });
            else if (id !== 'custom') editor.place(placementForAnchor(placement, id));
          }}
        />
      )}
      {columns ? (
        <div className="sniptale-inspector-columns">
          <div className="sniptale-parameter-stack">{anchor}</div>
          <div className="sniptale-parameter-stack">{coordinates}</div>
        </div>
      ) : (
        <>
          {anchor}
          {coordinates}
        </>
      )}
    </div>
  );
}

type Decoration = NonNullable<SequenceTrack['decoration']>;
export function WebcamAppearance({
  editor,
}: {
  editor: {
    camera: Decoration | null | undefined;
    patch(change: Partial<Decoration>): void;
    preview?: boolean;
  };
}) {
  const camera = editor.camera!;
  const appearance = camera.appearance;
  const changeShadowColor = (color: string) =>
    editor.patch({
      shadow: { intensity: camera.shadow?.intensity ?? 0, color },
    });
  return (
    <div className="review-inspector-columns">
      <div className="sniptale-parameter-stack">
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('videoEditor.sidebar.cameraShape')}
          value={appearance.shape}
          options={[
            { value: 'rounded', label: translate('videoEditor.sidebar.cameraShapeRounded') },
            { value: 'soft', label: translate('videoEditor.sidebar.cameraShapeSoft') },
            { value: 'ellipse', label: translate('videoEditor.sidebar.cameraShapeEllipse') },
            { value: 'circle', label: translate('gallery.videoReview.webcamCircle') },
          ]}
          onChange={(shape) => {
            if (
              shape === 'rounded' ||
              shape === 'soft' ||
              shape === 'ellipse' ||
              shape === 'circle'
            )
              editor.patch({ appearance: { ...appearance, shape } });
          }}
        />
        {appearance.shape !== 'ellipse' && appearance.shape !== 'circle' ? (
          <ReviewNumberRow
            label={translate('videoEditor.sidebar.cameraRoundness')}
            stepperPlacement="sides"
            value={appearance.roundness}
            min={0}
            max={100}
            step={1}
            unit="%"
            onChange={(roundness) => editor.patch({ appearance: { ...appearance, roundness } })}
          />
        ) : null}
        <ToggleField
          presentation="segments"
          label={translate('gallery.videoReview.webcamMirror')}
          value={camera.mirrored}
          onChange={(mirrored) => editor.patch({ mirrored })}
        />
      </div>
      <div className="sniptale-parameter-stack">
        <ReviewNumberRow
          label={translate('gallery.videoReview.webcamShadow')}
          rangePresentation="field"
          value={camera.shadow?.intensity ?? 0}
          min={0}
          max={100}
          step={1}
          unit="%"
          onChange={(intensity) =>
            editor.patch({
              shadow: {
                color: camera.shadow?.color ?? '#000000ff',
                intensity,
              },
            })
          }
        />
        {(camera.shadow?.intensity ?? 0) > 0 && (
          <>
            <SegmentedRow
              columns={4}
              ariaLabel={translate('gallery.videoReview.webcamShadowDirection')}
              label={translate('gallery.videoReview.webcamShadowDirection')}
              value={camera.shadowDirection?.mode ?? 'classic'}
              options={(['classic', 'angle', 'center', 'nearest-edge'] as const).map((mode) => ({
                value: mode,
                label: translate(`gallery.videoReview.webcamShadowDirection_${mode}`),
                icon:
                  mode === 'classic' ? (
                    <Layers2 size={16} aria-hidden="true" />
                  ) : mode === 'angle' ? (
                    <Compass size={16} aria-hidden="true" />
                  ) : mode === 'center' ? (
                    <Focus size={16} aria-hidden="true" />
                  ) : (
                    <ArrowRightToLine size={16} aria-hidden="true" />
                  ),
              }))}
              onChange={(mode) => {
                const direction = { mode, angle: camera.shadowDirection?.angle ?? 0 };
                if (isCameraShadowDirection(direction))
                  editor.patch({ shadowDirection: direction });
              }}
            />
            {camera.shadowDirection?.mode === 'angle' ? (
              <ReviewNumberRow
                label={translate('gallery.videoReview.webcamShadowAngle')}
                rangePresentation="field"
                value={camera.shadowDirection.angle}
                min={0}
                max={360}
                step={1}
                unit="deg"
                onChange={(angle) =>
                  editor.patch({ shadowDirection: { mode: 'angle', angle: angle % 360 } })
                }
              />
            ) : null}
            <ColorField
              label={translate('gallery.videoReview.webcamShadowColor')}
              title={translate('gallery.videoReview.webcamShadowColor')}
              value={camera.shadow?.color ?? '#000000ff'}
              onChange={changeShadowColor}
              {...(editor.preview === false
                ? {}
                : { onPreviewChange: changeShadowColor, onPreviewReset: changeShadowColor })}
            />
          </>
        )}
      </div>
    </div>
  );
}

/** Framing is authored for the selected position, while silhouette and shadow stay camera-wide. */
function WebcamCrop({ editor }: { editor: Editor }) {
  const camera = editor.camera!,
    crop = editor.crop!,
    placement = editor.cropPlacement!;
  const cropPreview = (time: number, paneSide?: CameraSplitSide) => (
    <ReviewWebcamCropPreview
      camera={
        editor.split
          ? { ...camera, appearance: { ...camera.appearance, shape: 'rounded', roundness: 0 } }
          : camera
      }
      crop={crop}
      time={time}
      paneSide={paneSide}
      width={placement.width * editor.scene.width}
      height={placement.height * editor.scene.height}
      onChange={editor.setCrop}
    />
  );
  return (
    <div className={editor.split ? 'sniptale-inspector-columns' : 'sniptale-parameter-stack'}>
      {editor.split && editor.screenBehavior === 'shift' && editor.previewSource ? (
        <ReviewWebcamShiftPreview
          key={editor.selectedPosition?.id ?? 'base'}
          file={editor.previewSource.file}
          time={editor.previewSource.time}
          sourceLayout={editor.previewSource.layout}
          resultTime={editor.previewSource.resultTime}
          sourceStyles={editor.previewSource.styles}
          segments={editor.previewSource.segments}
          playing={editor.playing}
          scene={editor.scene}
          side={editor.split}
          framing={editor.splitFraming}
          camera={(time) => cropPreview(time, editor.split ?? undefined)}
          onPan={editor.setScreenPan}
        />
      ) : (
        cropPreview(editor.selectedPosition?.time ?? Math.max(0, camera.offsetSeconds))
      )}
      <WebcamCropFields crop={crop} setCrop={editor.setCrop} />
    </div>
  );
}

export function WebcamCropFields({
  crop,
  setCrop,
}: {
  crop: NonNullable<Editor['crop']>;
  setCrop(value: NonNullable<Editor['crop']>): void;
}) {
  return (
    <div className="sniptale-parameter-stack">
      <ReviewNumberRow
        label={translate('videoEditor.sidebar.cameraCropZoom')}
        rangePresentation="field"
        unit="x"
        value={crop.zoom}
        min={1}
        max={4}
        step={0.05}
        precision={2}
        onChange={(zoom) => setCrop({ ...crop, zoom })}
      />
      {(['panX', 'panY'] as const).map((key) => (
        <ReviewNumberRow
          key={key}
          label={translate(
            key === 'panX' ? 'gallery.videoReview.webcamCropX' : 'gallery.videoReview.webcamCropY'
          )}
          value={crop[key] * 100}
          min={-100}
          max={100}
          step={1}
          unit="%"
          onChange={(value) => setCrop({ ...crop, [key]: value / 100 })}
        />
      ))}
    </div>
  );
}
