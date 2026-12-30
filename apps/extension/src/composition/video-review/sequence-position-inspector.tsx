import { InspectorAddIcon } from '../../ui/compact-inspector-controls/list';
import { LayerStyleFields } from './layer-style';
import type { BackgroundImageSource } from '../background-resources/picker';
import { webcamTrack, screenSequence } from '../../features/video/review/montage/webcam';
import { FragmentFields } from './sequence-fragment';
import { fragmentClock } from '../../features/video/review/montage/composition-media';
import { defaultCarousel } from '../../features/video/review/montage/carousel';
import { CarouselFields, CarouselGenerator } from './sequence-carousel';
import type { QuickEditBackgroundSettings } from '../../features/video/review/advanced/types';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import {
  changesBackground,
  defaultBackgroundTransition,
  compositionItem,
  compositionOf,
  compositionSolo,
  updateCompositionPosition,
  compositionTrack,
  compositionTracks,
  withItem,
  withScene,
} from '../../features/video/review/montage/composition';
import { ReviewBackgroundInspector } from './background-inspector';
import { useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import {
  BringToFront,
  CopyCheck,
  Film,
  Eye,
  EyeOff,
  GalleryHorizontal,
  Columns2,
  LayoutGrid,
  Maximize,
  PanelsRightBottom,
  PictureInPicture2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  LayoutDashboard,
  Palette,
  Wallpaper,
  Trash2,
} from 'lucide-react';
import { DEFAULT_CAMERA_APPEARANCE } from '../../features/video/project/camera/appearance';
import {
  CAMERA_SPLIT_RATIOS,
  DEFAULT_CAMERA_SPLIT_FRAMING,
  isCameraScreenBehavior,
} from '../../features/video/project/camera/split';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import type {
  CompositionScene,
  SequenceLayout,
  SequencePosition,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import {
  arrangementOrder,
  arrangementMembers,
} from '../../features/video/review/montage/placement';
import {
  CompositionTargets,
  SequenceWindowHandles,
  useCompositionVideoSize,
  useWindowPlane,
} from './sequence-window';
import { ArrangementBoard } from './sequence-arrangement';
import { prepareTrackClock } from '../../features/video/review/montage/clock';
import { ClipFramingOverride } from './sequence-framing';
import { translate } from '../../platform/i18n';
import {
  ColorField,
  ToggleField,
  CompactSelect,
  SelectField,
  SegmentedRow,
} from '../../ui/compact-inspector-controls';
import {
  InspectorGroupReset,
  InspectorDisclosureView,
} from '../../ui/compact-inspector-controls/disclosure';
import type { InspectorDisclosureProps } from '../../ui/compact-inspector-controls/shared';
import { DraftNumericRow as NumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  ReviewButton,
  ReviewDetails,
  reviewIconButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
} from './controls';
import {
  ReviewInspectorColumns,
  ReviewInspectorSections,
  useAllInspectorSections,
} from './inspector-sections';
import { ReviewInspectorSectionNavigationVariantContext } from './inspector-section-navigation';
import { SequenceControlsContext, type Controls } from './sequence-controls';
import { pointNear, trackName, usePositionCommands } from './sequence-position';
import { ReviewWebcamCropPreview } from './webcam-crop-preview';
import {
  WebcamAppearance,
  WebcamCropFields,
  WebcamPlacement,
  WebcamTransitionField,
} from './webcam-inspector';

type Target = { controls: Controls; track: SequenceTrack };
type PositionProps = Target & {
  value: SequencePosition;
  patch(change: Partial<SequencePosition>, choose?: boolean): boolean;
};
type Decoration = NonNullable<SequenceTrack['decoration']>;
const plain: Decoration = { mirrored: false, appearance: DEFAULT_CAMERA_APPEARANCE };

function participantIds(layout: SequenceLayout) {
  return layout.kind === 'pair'
    ? [layout.partnerId]
    : 'partnerIds' in layout
      ? layout.partnerIds
      : [];
}

function initialWindow(
  controls: Controls,
  track: SequenceTrack,
  canvas: { width: number; height: number }
) {
  const clip = prepareTrackClock(track.clips).sample(controls.time)?.clip ?? track.clips[0];
  const source = controls.sequence.sources.find((item) => item.id === clip?.sourceId);
  if (!source) return { x: 0.73, y: 0.73, width: 0.24, height: 0.24 };
  const rect = createQuickEditWebcam(source.assetId, source, canvas).placement;
  // A portrait insert should still leave most of the other video visible.
  if (rect.height <= 0.4) return rect;
  const width = (rect.width * 0.4) / rect.height;
  return { x: 0.97 - width, y: 0.57, width, height: 0.4 };
}

function Layout({
  controls,
  track,
  value,
  patch,
  exclusive,
  carousel,
  onCarousel,
}: PositionProps & { exclusive: boolean; carousel: boolean; onCarousel(): void }) {
  const plane = useWindowPlane();
  const others = controls.sequence.tracks.filter((candidate) => candidate.id !== track.id);
  const layout = value.layout;
  const ids = participantIds(layout);
  const multi = layout.kind === 'column' || layout.kind === 'grid';
  const framing =
    value.splitFraming ??
    (layout.kind === 'column'
      ? { ...DEFAULT_CAMERA_SPLIT_FRAMING, ratio: '1/3' as const }
      : DEFAULT_CAMERA_SPLIT_FRAMING);
  const arrangement = (next: SequenceLayout, placement = value.placement) =>
    patch({ layout: next, placement }, true);
  const selected = carousel ? 'carousel' : layout.kind === 'full' && !exclusive ? '' : layout.kind;
  function choose(kind: string) {
    if (kind === selected) return;
    if (kind === 'carousel') return onCarousel();
    if (kind === 'full') return arrangement({ kind });
    if (kind === 'window') {
      const current = value.placement;
      const placement =
        current.width < 1 || current.height < 1
          ? current
          : initialWindow(
              controls,
              track,
              plane ?? controls.resource.session.getSnapshot().snapshot.workspace.source
            );
      return arrangement({ kind }, placement);
    }
    const available = others.filter((item) => !item.locked).map((item) => item.id);
    const first = ids[0] ?? available[0];
    if (!first) return;
    if (kind === 'pair') arrangement({ kind, partnerId: first });
    if (kind === 'grid' || kind === 'column')
      arrangement(
        arrangementOrder(
          kind,
          track.id,
          multi ? arrangementMembers(track.id, layout) : [track.id, ...available]
        )
      );
  }
  const shareLabel =
    layout.kind === 'pair'
      ? translate('gallery.videoReview.sequencePanelShare').replace(
          '{name}',
          trackName(controls, track.id)
        )
      : translate('gallery.videoReview.sequenceShare');
  const showMulti = others.length > 1 || multi;
  const partnerLocked = others.every((other) => other.locked);
  const modes = [
    {
      value: 'full',
      label: translate('gallery.videoReview.webcamPlacement_full'),
      icon: <Maximize size={16} aria-hidden="true" />,
    },
    {
      value: 'window',
      label: translate('gallery.videoReview.sequenceLayoutWindow'),
      icon: <PictureInPicture2 size={16} aria-hidden="true" />,
    },
    ...(others.length
      ? [
          {
            value: 'pair',
            label: translate('gallery.videoReview.sequenceLayoutPair'),
            icon: <Columns2 size={16} aria-hidden="true" />,
            disabled: partnerLocked,
          },
        ]
      : []),
    ...(showMulti
      ? [
          {
            value: 'grid',
            label: translate('gallery.videoReview.sequenceLayoutGrid'),
            icon: <LayoutGrid size={16} aria-hidden="true" />,
            disabled: partnerLocked,
          },
          {
            value: 'column',
            label: translate('gallery.videoReview.sequenceLayoutColumn'),
            icon: <PanelsRightBottom size={16} aria-hidden="true" />,
            disabled: partnerLocked,
          },
        ]
      : []),
    {
      value: 'carousel',
      label: translate('gallery.videoReview.carousel'),
      icon: <GalleryHorizontal size={16} aria-hidden="true" />,
      disabled: controls.sequence.tracks.some((entry) => entry.locked),
    },
  ];
  return (
    <div data-ui="gallery.videoReview.sequenceLayout" className="sniptale-parameter-stack">
      <SegmentedRow
        ariaLabel={translate('gallery.videoReview.sequenceArrangement')}
        label={
          carousel
            ? translate('gallery.videoReview.carousel')
            : layout.kind === 'full' && !exclusive
              ? translate('gallery.videoReview.sequenceLayers')
              : modes.find((mode) => mode.value === layout.kind)?.label
        }
        columns={showMulti ? 3 : others.length ? 4 : 3}
        showOptionLabels="auto"
        options={modes}
        value={selected}
        onChange={choose}
      />
      {!carousel && (
        <>
          {layout.kind === 'window' && value.layout.kind === 'window' && (
            <SequenceWindowHandles track={track} controls={controls} value={value} />
          )}
          {layout.kind === 'window' && (
            <WebcamPlacement
              layoutManaged
              editor={{
                camera: track.decoration ?? plain,
                placement: value.placement,
                place: (placement) => {
                  if (placement.width === 1 && placement.height === 1)
                    arrangement({ kind: 'full' }, placement);
                  else patch({ placement });
                },
              }}
            />
          )}
          {ids.length > 0 && (
            <ArrangementBoard
              controls={controls}
              track={track}
              value={{ ...value, layout }}
              change={(next) => patch({ ...next, layout: next.layout ?? layout })}
            />
          )}
          {layout.kind === 'grid' && (
            <SegmentedRow
              columns={3}
              label={translate('gallery.videoReview.sequenceLayoutGrid')}
              ariaLabel={translate('gallery.videoReview.sequenceLayoutGrid')}
              value={value.gridFlow ?? 'auto'}
              options={[
                { value: 'auto', label: translate('gallery.videoReview.sequenceLayoutGrid') },
                { value: 'columns', label: translate('gallery.videoReview.sequenceColumns') },
                { value: 'rows', label: translate('gallery.videoReview.sequenceRows') },
              ]}
              onChange={(gridFlow) => {
                if (gridFlow === 'auto' || gridFlow === 'rows' || gridFlow === 'columns')
                  patch({ gridFlow });
              }}
            />
          )}
          {layout.kind === 'grid' && (!value.gridFlow || value.gridFlow === 'auto') && (
            <>
              <NumberRow
                enterBehavior="blur"
                stepperPlacement="sides"
                label={translate('gallery.videoReview.gridCount')}
                value={Math.min(
                  ids.length + 1,
                  value.gridColumns || Math.ceil(Math.sqrt(ids.length + 1))
                )}
                min={1}
                max={ids.length + 1}
                step={1}
                precision={0}
                onChange={(gridColumns) => patch({ gridColumns })}
              />
              <SelectField
                className={reviewSelectFieldClassName}
                label={translate('gallery.videoReview.gridLast')}
                value={value.lastRow ?? 'start'}
                options={(['start', 'center', 'end'] as const).map((key) => ({
                  value: key,
                  label: translate(`gallery.videoReview.grid_${key}`),
                }))}
                onChange={(lastRow) => patch({ lastRow })}
              />
            </>
          )}
          {layout.kind === 'column' && ids.length > 1 && (
            <NumberRow
              enterBehavior="blur"
              stepperPlacement="sides"
              label={translate('gallery.videoReview.columnVisible')}
              value={Math.min(ids.length, value.columnLimit ?? ids.length)}
              min={1}
              max={ids.length}
              step={1}
              precision={0}
              onChange={(columnLimit) => patch({ columnLimit })}
            />
          )}
          {layout.kind === 'column' && (
            <SelectField
              className={reviewSelectFieldClassName}
              label={translate('gallery.videoReview.sequencePanelSide')}
              value={value.stripSide ?? 'right'}
              options={(['left', 'right', 'top', 'bottom'] as const).map((side) => ({
                value: side,
                label: translate(`gallery.videoReview.sequenceSide_${side}`),
              }))}
              onChange={(stripSide) => {
                if (
                  stripSide === 'left' ||
                  stripSide === 'right' ||
                  stripSide === 'top' ||
                  stripSide === 'bottom'
                )
                  patch({ stripSide });
              }}
            />
          )}
          {(layout.kind === 'pair' || layout.kind === 'column') && (
            <SegmentedRow
              label={shareLabel}
              ariaLabel={shareLabel}
              value={framing.ratio}
              options={CAMERA_SPLIT_RATIOS.map((ratio) => ({ value: ratio, label: ratio }))}
              onChange={(ratio) => patch({ splitFraming: { ...framing, ratio } })}
            />
          )}
          {layout.kind === 'pair' && (
            <SelectField
              className={reviewSelectFieldClassName}
              label={trackName(controls, layout.partnerId)}
              value={value.screenBehavior ?? 'shrink'}
              options={(['shrink', 'shift', 'overlay'] as const).map((mode) => ({
                value: mode,
                label: translate(`gallery.videoReview.webcamScreenBehavior_${mode}`),
              }))}
              onChange={(mode) => {
                if (isCameraScreenBehavior(mode)) patch({ screenBehavior: mode });
              }}
            />
          )}
          {layout.kind === 'pair' &&
            value.screenBehavior === 'shift' &&
            (['x', 'y'] as const).map((axis) => (
              <NumberRow
                key={axis}
                enterBehavior="blur"
                rangePresentation="field"
                label={translate(
                  axis === 'x'
                    ? 'gallery.videoReview.sequencePartnerPanX'
                    : 'gallery.videoReview.sequencePartnerPanY'
                )}
                value={framing.screenPan[axis] * 100}
                min={-100}
                max={100}
                scrubMin={-100}
                scrubMax={100}
                step={1}
                unit="%"
                onChange={(percent) =>
                  patch({
                    splitFraming: {
                      ...framing,
                      screenPan: { ...framing.screenPan, [axis]: percent / 100 },
                    },
                  })
                }
              />
            ))}
        </>
      )}
    </div>
  );
}

function framingFields({ track, value, patch }: PositionProps) {
  const { zoom, panX, panY } =
    value.crop ??
    (track.webcam?.enabled
      ? track.webcam.decoration.appearance
      : (track.position.crop ?? track.decoration?.appearance ?? plain.appearance));
  const crop = { zoom, panX, panY };
  return { crop, setCrop: (next: typeof crop) => patch({ crop: next }) };
}

function Framing({
  controls,
  track,
  value,
  patch,
  previewOnly = false,
  decoration = track.decoration ?? plain,
}: PositionProps & { previewOnly?: boolean; decoration?: Decoration }) {
  const { sequence, resource, time } = controls;
  const media = resource.sequenceMedia;
  const video = useCompositionVideoSize(time, track.id);
  const composition = compositionOf(sequence);
  const index = composition.points.findLastIndex((point) => point.time <= time);
  const override = track.webcam?.enabled
    ? undefined
    : fragmentClock(composition, track.id, controls.duration, new Set())(index, time);
  const sample = override === undefined ? prepareTrackClock(track.clips).sample(time) : override;
  const source = sequence.sources.find((entry) => entry.id === sample?.clip.sourceId);
  const current = sample ? sample.address.sourceTime - (sample.clip.syncOffset ?? 0) : -1;
  const sourceUrl = useCallback(
    async (signal: AbortSignal) => {
      if (!media || !source) throw new RangeError('missing-video-source');
      const view = media.bind(sequence, signal);
      signal.addEventListener('abort', () => view.release(), { once: true });
      return (await view.read(source.id, signal)).url;
    },
    [media, source, sequence]
  );
  const { crop, setCrop } = framingFields({ track, value, patch, controls });
  const scene = sequence.sources[0];
  const windowed = value.layout.kind !== 'full' && (!value.split || value.cameraHidden);
  const camera = source &&
    scene && {
      ...createQuickEditWebcam(source.assetId, source, scene),
      ...(track.webcam?.enabled && !windowed
        ? { ...plain, mirrored: decoration.mirrored }
        : decoration),
    };
  const preview =
    camera && media && current >= 0 && current < source!.duration && scene ? (
      <ReviewWebcamCropPreview
        sourceUrl={sourceUrl}
        camera={camera}
        time={current}
        crop={crop}
        width={video?.width ?? value.placement.width * scene.width}
        height={video?.height ?? value.placement.height * scene.height}
        onChange={setCrop}
      />
    ) : null;
  if (previewOnly) return preview;
  return (
    <div className={preview ? 'sniptale-inspector-columns' : 'sniptale-parameter-stack'}>
      {preview}
      <WebcamCropFields crop={crop} setCrop={setCrop} />
    </div>
  );
}

function period(track: SequenceTrack, index: number, duration: number) {
  const stamp = (value: number) => formatPreciseTime(value).replace(/\.000$/, '');
  const start = track.positions[index]?.time ?? 0;
  const end = track.positions[index + 1]?.time ?? duration;
  return stamp(start) + ' – ' + stamp(end);
}

function PositionPointTimeRow({
  value,
  duration,
  onChange,
}: {
  value: number;
  duration: number;
  onChange(time: number): void;
}) {
  return (
    <NumberRow
      enterBehavior="blur"
      stepperPlacement="sides"
      label={translate('gallery.videoReview.webcamPositionTime')}
      value={value}
      min={0}
      max={Math.max(0, duration - 0.001)}
      step={0.01}
      precision={3}
      unit="s"
      onChange={onChange}
    />
  );
}

function PositionTransitionDurationRow({
  value,
  onChange,
}: {
  value: number;
  onChange(duration: number): void;
}) {
  return (
    <NumberRow
      enterBehavior="blur"
      stepperPlacement="sides"
      label={translate('gallery.videoReview.webcamTransitionDuration')}
      value={value}
      min={0}
      max={60}
      step={0.05}
      precision={2}
      unit="s"
      onChange={onChange}
    />
  );
}

function CompositionSpacing({
  disabled,
  initial,
  scene,
  grouped,
  replace,
}: {
  disabled: boolean;
  initial: CompositionScene;
  scene: CompositionScene;
  grouped: boolean;
  replace(next: CompositionScene): void;
}) {
  const [open, setOpen] = useInspectorDisclosure('gallery.videoReview.sequenceSpacing', false);
  const padding = scene.padding ?? initial.padding ?? 0;
  const edges = scene.edges ?? (scene.padding === undefined ? initial.edges : undefined);
  const gap = scene.gap ?? initial.gap ?? 0;
  const rowGap = scene.rowGap ?? (scene.gap === undefined ? initial.rowGap : undefined);
  const { edges: _edges, padding: _padding, gap: _gap, rowGap: _rowGap, ...rest } = scene;
  const summary = !edges && !grouped ? String(Number((padding * 100).toFixed(1))) + '%' : '';
  const field = (label: string, value: number, max: number, change: (next: number) => void) => (
    <NumberRow
      key={label}
      enterBehavior="blur"
      rangePresentation="field"
      scrubMin={0}
      scrubMax={max}
      label={label}
      unit="%"
      min={0}
      max={max}
      step={0.5}
      precision={1}
      value={value * 100}
      onChange={(next) => change(next / 100)}
    />
  );
  return (
    <InspectorDisclosureView
      dataUi="gallery.videoReview.disclosure"
      variant="structural"
      level="section"
      label={translate('gallery.videoReview.sequenceSpacing')}
      {...(summary ? { summary, summaryLayout: 'inline' as const } : {})}
      atomicToggle
      open={open}
      onOpenChange={setOpen}
      bodyClassName="review-inspector-section-body sniptale-parameter-stack"
      actions={
        <InspectorGroupReset
          label={translate('gallery.videoReview.sequenceResetSpacing')}
          disabled={
            disabled ||
            (_edges === undefined &&
              _padding === undefined &&
              _gap === undefined &&
              _rowGap === undefined)
          }
          onClick={() => replace(rest)}
        />
      }
    >
      <fieldset disabled={disabled} className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0">
        <ToggleField
          presentation="segments"
          allowSwitchFallback
          label={translate('gallery.videoReview.sequenceEdgesSeparate')}
          value={!!edges}
          onChange={(separate) => {
            const { edges: _current, ...other } = scene;
            replace(
              separate
                ? {
                    ...other,
                    edges: { left: padding, top: padding, right: padding, bottom: padding },
                  }
                : { ...other, padding: edges?.top ?? padding }
            );
          }}
        />
        {edges
          ? (['left', 'right', 'top', 'bottom'] as const).map((edge) =>
              field(
                translate(`gallery.videoReview.sequenceSide_${edge}`),
                edges[edge],
                45,
                (next) => replace({ ...scene, edges: { ...edges, [edge]: next } })
              )
            )
          : field(translate('gallery.videoReview.sequenceOuterPadding'), padding, 45, (next) =>
              replace({ ...scene, padding: next })
            )}
        {grouped && (
          <>
            <ToggleField
              presentation="segments"
              allowSwitchFallback
              label={translate('gallery.videoReview.sequenceSpacingSeparate')}
              value={rowGap !== undefined}
              onChange={(separate) => {
                const { rowGap: _current, ...other } = scene;
                replace(separate ? { ...other, rowGap: gap } : { ...other, gap });
              }}
            />
            {field(
              translate(
                rowGap === undefined
                  ? 'gallery.videoReview.sequenceVideoGap'
                  : 'gallery.videoReview.sequenceColumnGap'
              ),
              gap,
              25,
              (next) =>
                replace({ ...scene, gap: next, ...(rowGap !== undefined ? { rowGap } : {}) })
            )}
            {rowGap !== undefined &&
              field(translate('gallery.videoReview.sequenceRowGap'), rowGap, 25, (next) =>
                replace({ ...scene, rowGap: next })
              )}
          </>
        )}
      </fieldset>
    </InspectorDisclosureView>
  );
}

function PositionAppearance({
  disabled,
  decoration,
  onDecoration,
  children,
}: {
  disabled: boolean;
  decoration: Decoration;
  onDecoration(value: Decoration): void;
  children?: ReactNode;
}) {
  return (
    <fieldset disabled={disabled} className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0">
      <WebcamAppearance
        editor={{
          camera: decoration,
          preview: false,
          patch: (update) => onDecoration({ ...decoration, ...update }),
        }}
      />
      {children}
    </fieldset>
  );
}

function PositionLayer({ track, controls, disabled }: Target & { disabled: boolean }) {
  return (
    <ReviewDetails
      level="section"
      preferenceId="gallery.videoReview.layerTrack"
      label={translate('gallery.videoReview.layerTrack')}
      initiallyOpen={!!track.layerStyle}
    >
      <div className="sniptale-parameter-stack">
        <LayerStyleFields
          target={{
            id: track.id,
            graphicTrack: null,
            ...(track.layerStyle ? { layerStyle: track.layerStyle } : {}),
          }}
          lane={controls.resource?.session.getSnapshot().document.advancedContent.annotationEffects}
          disabled={disabled}
          onChange={(value) => controls.apply({ kind: 'layer-style', trackId: track.id, value })}
        />
      </div>
    </ReviewDetails>
  );
}

type BackgroundProps = {
  background?: QuickEditBackgroundSettings;
  pending?: boolean;
  failed?: boolean;
  onImportImage?: (file: BackgroundImageSource, origin?: string) => void;
  onBackground?: (background: QuickEditBackgroundSettings) => void;
  onPreview?: (background: QuickEditBackgroundSettings | null) => void;
};

function PositionInspector(
  target: Target & BackgroundProps & { pick(id: string | undefined): void }
) {
  const { controls, track } = target;
  const { point, change, open, move, add, problem } = usePositionCommands(target);
  const combined = useAllInspectorSections();
  const index = track.positions.findIndex((entry) => entry.id === point?.id);
  const value = point ?? track.position;
  const missing = controls.focus.positionId !== null && !point;
  const name = translate('gallery.videoReview.sequenceArrangement');
  const composition = compositionOf(controls.sequence);
  const scene = composition.points[index] ?? composition.initial;
  const solo = compositionSolo(composition, scene);
  const item = compositionItem(composition, scene, track.id);
  const all = controls.sequence.tracks;
  const raw = all.find((entry) => entry.id === track.id)!;
  const activeClip = !item.fragment
    ? prepareTrackClock(raw.clips).sample(controls.time)?.clip
    : undefined;
  const save = (next: typeof composition) => controls.apply({ kind: 'composition', value: next });
  const patchScene = (patch: Partial<typeof scene>) =>
    save(withScene(composition, point?.id, patch));
  const patchItem = (patch: Partial<Omit<typeof item, 'id'>>) =>
    save(withItem(composition, point?.id, [track.id], patch));
  const background = scene.background ?? target.background ?? { enabled: false as const };
  const carousel = scene.carousel;
  const carouselDisabled =
    !!controls.compositionLocked ||
    controls.blocked ||
    !!controls.positionLanding ||
    !!target.pending ||
    all.some((entry) => entry.locked);
  const grouped = carousel
    ? []
    : all.filter((entry) => {
        const pose = compositionItem(composition, scene, entry.id).position ?? entry.position;
        return participantIds(pose.layout).length > 0;
      });
  const shared =
    grouped.find((entry) => {
      const pose = compositionItem(composition, scene, entry.id).position ?? entry.position;
      return entry.id === track.id || participantIds(pose.layout).includes(track.id);
    }) ?? grouped[0];
  const owner = shared && !solo ? compositionTrack(composition, shared) : track;
  const layoutValue = owner.positions[index] ?? owner.position;
  const layoutCommands = usePositionCommands({ controls, track: owner }, true);
  const editLayout = (update: Partial<SequencePosition>, choose = false) => {
    if (choose && shared && (update.layout?.kind === 'full' || update.layout?.kind === 'window')) {
      const placement =
        update.layout.kind === 'window'
          ? initialWindow(
              controls,
              track,
              controls.resource.session.getSnapshot().snapshot.workspace.source
            )
          : value.placement;
      return change({ ...value, layout: update.layout, placement }, true);
    }
    return layoutCommands.change({ ...layoutValue, ...update }, choose);
  };
  const border = item.border ?? { width: 0, color: '#ffffffff' };
  const sceneItem = scene.items.find((entry) => entry.id === track.id);
  const hasDecorationOverride =
    sceneItem?.decoration !== undefined || sceneItem?.border !== undefined;
  const properties = {
    ...target,
    value,
    patch: (update: Partial<SequencePosition>) => change({ ...value, ...update }),
  };
  const decoration = (item.decoration === undefined ? raw.decoration : item.decoration) ?? plain;
  const busy = controls.blocked || !!target.pending || !!controls.compositionLocked;
  const inheritBackground = Boolean(point && scene.background === undefined);
  const backgroundDisabled = busy || inheritBackground;
  const disabled = track.locked || busy;
  const button = reviewIconButtonClassName + ' shrink-0';
  const videoCommand =
    reviewTextButtonClassName + ' review-inspector-parameter-command min-w-0 flex-auto';
  const replaceScene = (next: CompositionScene) => {
    if (!point) save({ ...composition, initial: next });
    else
      save({
        ...composition,
        points: composition.points.map((entry) =>
          entry.id !== point.id
            ? entry
            : { ...next, id: point.id, time: point.time, transition: point.transition }
        ),
      });
  };
  const order = scene.order ?? composition.initial.order ?? all.map((entry) => entry.id);
  const participants =
    carousel?.ids ??
    (shared && !solo ? arrangementMembers(owner.id, layoutValue.layout) : undefined);
  const videos = participants ? all.filter((entry) => participants.includes(entry.id)) : all;
  const automatic =
    !solo && !carousel && !shared && (scene.automatic ?? composition.initial.automatic);
  const full =
    !carousel &&
    !shared &&
    (!!solo ||
      automatic ||
      (value.layout.kind === 'full' &&
        all.every(
          (entry) =>
            (compositionItem(composition, scene, entry.id).position ?? entry.position).layout
              .kind === 'full'
        )));
  const autoOption = Array.from({ length: all.length + 1 }, (_, i) => 'auto:' + i).find(
    (id) => !all.some((t) => t.id === id)
  )!;
  const videoSelector = (source: boolean) =>
    (videos.length > 1 || (full && source)) && (
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate(
          full && source
            ? 'gallery.videoReview.sequenceFullVideo'
            : 'gallery.videoReview.sequenceElement'
        )}
        value={source && full && !solo ? autoOption : track.id}
        options={[
          ...(source && full
            ? [{ value: autoOption, label: translate('gallery.videoReview.sequenceAuto') }]
            : []),
          ...videos.map(({ id, locked }) => ({
            value: id,
            label: trackName(controls, id),
            disabled: full && source && locked,
          })),
        ]}
        onChange={(trackId) => {
          if (source && full && trackId === autoOption) {
            const items = all.map((entry) => {
              const item = compositionItem(composition, scene, entry.id);
              return {
                ...item,
                hidden: false,
                position: {
                  ...(item.position ?? entry.position),
                  layout: { kind: 'full' as const },
                },
              };
            });
            return save(
              withScene(composition, point?.id, { automatic: true, soloId: null, items })
            );
          }
          if (trackId === track.id && !(source && full && !solo)) return;
          const select = () => controls.select({ trackId, positionId: point?.id ?? null });
          if ((!source && !solo) || !full) return select();
          const selected = all.find((entry) => entry.id === trackId);
          if (!selected || selected.locked) return;
          const view = compositionTrack(composition, selected);
          const pose = view.positions[index] ?? view.position;
          const next = updateCompositionPosition(
            controls.sequence,
            trackId,
            { ...pose, layout: { kind: 'full' } },
            true
          );
          controls.apply({ kind: 'composition', value: next }, () =>
            controls.focus.select(trackId, undefined, undefined, point?.id ?? null)
          );
        }}
      />
    );
  const videoTarget = (
    <>
      {!solo && <CompositionTargets controls={controls} />}
      {videoSelector(false)}
    </>
  );
  const positionBar = (
    <div
      className={
        'sniptale-parameter-stack col-span-full mb-2 border-b ' +
        'border-[var(--sniptale-color-border-soft)] pb-2'
      }
    >
      <div
        data-review-position-period=""
        className="sniptale-inspector-context flex min-w-0 items-center gap-1"
      >
        <ReviewButton
          label={translate('gallery.videoReview.sequencePreviousPosition')}
          className={button}
          disabled={!point}
          onClick={() => open(track.positions[index - 1])}
        >
          <ChevronLeft size={14} aria-hidden />
        </ReviewButton>
        <CompactSelect
          containerClassName="min-w-0 flex-1"
          aria-label={name}
          value={point?.id ?? ''}
          options={[
            {
              value: '',
              label: track.positions.length
                ? translate('gallery.videoReview.sequenceDefaultLayout')
                : translate('gallery.videoReview.sequenceBase'),
            },
            ...track.positions.map((entry, cursor) => ({
              value: entry.id,
              label: period(track, cursor, controls.duration),
            })),
          ]}
          onChange={(id) => open(track.positions.find((entry) => entry.id === id))}
        />
        <ReviewButton
          label={translate('gallery.videoReview.sequenceNextPosition')}
          className={button}
          disabled={!track.positions[index + 1]}
          onClick={() => open(track.positions[index + 1])}
        >
          <ChevronRight size={14} aria-hidden />
        </ReviewButton>
        <ReviewButton
          label={translate('gallery.videoReview.sequenceAddPoint')}
          className={button}
          disabled={
            disabled || controls.time >= controls.duration || !!pointNear(track, controls.time)
          }
          onClick={add}
        >
          <InspectorAddIcon keyframe />
        </ReviewButton>
        <ReviewButton
          label={translate('gallery.videoReview.sequenceRemovePosition')}
          data-ui="gallery.videoReview.sequencePositionRemove"
          className={button + ' review-inspector-danger'}
          disabled={disabled || !point}
          onClick={() => point && change(null)}
        >
          <Trash2 size={14} aria-hidden />
        </ReviewButton>
      </div>
      {(problem || layoutCommands.problem || controls.failed) && (
        <p role="alert" className="review-inspector-notice">
          {problem ||
            layoutCommands.problem ||
            translate('gallery.videoReview.sequencePositionBlocked')}
        </p>
      )}
      {combined && !missing && (
        <fieldset
          disabled={busy}
          className="sniptale-inspector-context sniptale-parameter-stack min-w-0 border-0 p-0"
        >
          {videoTarget}
        </fieldset>
      )}
      {missing ? (
        <ReviewButton
          className={
            reviewTextButtonClassName + ' review-inspector-parameter-command !w-[calc(100%-16px)]'
          }
          label={translate('gallery.videoReview.sequenceNoPoint')}
          onClick={() => open()}
        >
          {translate('gallery.videoReview.sequenceNoPoint')}
        </ReviewButton>
      ) : null}
    </div>
  );
  const key = composition.points[index];
  const fade = key?.backgroundTransition ?? defaultBackgroundTransition;
  const setFade = (backgroundTransition: typeof fade) =>
    save({
      ...composition,
      points: composition.points.map((entry) =>
        entry === key ? { ...entry, backgroundTransition } : entry
      ),
    });
  const videoTransitionLabel = translate('gallery.videoReview.sequenceVideoTransition');
  const backgroundTransitionLabel = translate('gallery.videoReview.sequenceBackgroundTransition');
  const timing = (
    <>
      {point && (
        <ReviewDetails
          level="section"
          preferenceId="gallery.videoReview.sequenceTiming"
          label={translate('gallery.videoReview.webcamTransition')}
          initiallyOpen
        >
          <div className="sniptale-parameter-stack">
            <PositionPointTimeRow
              value={point.time}
              duration={controls.duration}
              onChange={(time) => move(point.id, time)}
            />
          </div>
          <ReviewInspectorColumns>
            <div
              className="sniptale-parameter-stack"
              role="group"
              aria-label={videoTransitionLabel}
            >
              <WebcamTransitionField
                label={videoTransitionLabel}
                value={point.transition.type}
                onChange={(type) => change({ ...point, transition: { ...point.transition, type } })}
              />
              {point.transition.type !== 'none' && (
                <PositionTransitionDurationRow
                  value={point.transition.duration}
                  onChange={(duration) =>
                    change({ ...point, transition: { ...point.transition, duration } })
                  }
                />
              )}
            </div>
            {key && changesBackground(composition, index, target.background) && (
              <div
                className="sniptale-parameter-stack"
                role="group"
                aria-label={backgroundTransitionLabel}
              >
                <SelectField
                  className={reviewSelectFieldClassName}
                  label={backgroundTransitionLabel}
                  value={fade.type}
                  options={[
                    { value: 'none', label: translate('gallery.videoReview.webcamInstant') },
                    { value: 'ease-in-out', label: translate('gallery.videoReview.webcamSmooth') },
                  ]}
                  onChange={(type) => {
                    if (type === 'none' || type === 'ease-in-out') setFade({ ...fade, type });
                  }}
                />
                {fade.type !== 'none' && (
                  <NumberRow
                    enterBehavior="blur"
                    stepperPlacement="sides"
                    label={translate('gallery.videoReview.sequenceBackgroundDuration')}
                    value={fade.duration}
                    min={0.05}
                    max={60}
                    step={0.05}
                    precision={2}
                    unit="s"
                    onChange={(duration) => setFade({ ...fade, duration })}
                  />
                )}
              </div>
            )}
          </ReviewInspectorColumns>
        </ReviewDetails>
      )}
    </>
  );
  return (
    <div className="min-w-0" data-ui="gallery.videoReview.sequencePositionInspector">
      <ReviewInspectorSectionNavigationVariantContext value="track">
        <ReviewInspectorSections
          sectionsOwnDisclosures
          secondColumnFrom="sequence-video"
          beforeContent={positionBar}
          sections={[
            {
              id: 'sequence-layout',
              label: translate('gallery.videoReview.sequenceScheme'),
              icon: LayoutDashboard,
              content: (
                <ReviewInspectorColumns>
                  <div className="min-w-0">
                    <ReviewDetails
                      level="section"
                      preferenceId="gallery.videoReview.sequenceScheme"
                      label={translate('gallery.videoReview.sequenceArrangement')}
                      initiallyOpen
                    >
                      <div className="sniptale-parameter-stack">
                        <fieldset
                          className="min-w-0 m-0 p-0 border-0"
                          disabled={busy || owner.locked}
                        >
                          <Layout
                            carousel={!!carousel}
                            onCarousel={() => {
                              if (carousel || carouselDisabled) return;
                              const ids = all.map((entry) => entry.id);
                              patchScene({
                                automatic: false,
                                soloId: null,
                                carousel: defaultCarousel(ids, track.id),
                              });
                            }}
                            exclusive={full || all.length === 1}
                            key={JSON.stringify([point?.id, owner.id])}
                            controls={controls}
                            track={owner}
                            value={layoutValue}
                            patch={editLayout}
                          />
                        </fieldset>
                        {carousel ? (
                          <CarouselFields
                            controls={controls}
                            value={carousel}
                            disabled={carouselDisabled}
                            change={(next) => patchScene({ carousel: next })}
                          />
                        ) : (
                          (!combined || full) && (!shared || solo) && videoSelector(true)
                        )}
                      </div>
                    </ReviewDetails>
                  </div>
                  <div className="sniptale-parameter-stack min-w-0">
                    <CompositionSpacing
                      disabled={carouselDisabled}
                      scene={scene}
                      initial={composition.initial}
                      grouped={!carousel && participantIds(layoutValue.layout).length > 0}
                      replace={replaceScene}
                    />
                    {carousel && (
                      <CarouselGenerator
                        composition={composition}
                        controls={controls}
                        index={index}
                        value={carousel}
                        disabled={carouselDisabled}
                        save={save}
                      />
                    )}
                  </div>
                </ReviewInspectorColumns>
              ),
            },
            {
              id: 'sequence-background',
              layout: 'collection' as const,
              label: translate('gallery.videoReview.sequenceBackdrop'),
              icon: Wallpaper,
              content: (
                <ReviewDetails
                  level="section"
                  preferenceId="gallery.videoReview.sequenceBackdrop"
                  label={translate('gallery.videoReview.sequenceBackdrop')}
                  initiallyOpen
                >
                  <div className="sniptale-parameter-stack">
                    {target.failed && (
                      <p role="alert" className="review-inspector-notice">
                        {translate('gallery.videoReview.backgroundImportFailed')}
                      </p>
                    )}
                    {point && (
                      <div className="min-w-0" data-background-inheritance-mode="">
                        <SegmentedRow<'inherit' | 'custom'>
                          columns={2}
                          label={translate('gallery.videoReview.styleFamilyMode')}
                          ariaLabel={translate('gallery.videoReview.sequenceBackgroundKey')}
                          value={inheritBackground ? 'inherit' : 'custom'}
                          options={[
                            {
                              value: 'inherit',
                              label: translate('gallery.videoReview.sequenceDefaultLayout'),
                              ...(inheritBackground
                                ? {
                                    description: translate(
                                      'gallery.videoReview.sequenceBackgroundInherited'
                                    ),
                                  }
                                : {}),
                              disabled: busy,
                            },
                            {
                              value: 'custom',
                              label: translate('gallery.videoReview.styleModeCustom'),
                              disabled: busy,
                            },
                          ]}
                          onChange={(mode) => {
                            if (busy) return;
                            const inherit = mode === 'inherit';
                            if (inherit === inheritBackground) return;
                            if (!inherit) patchScene({ background });
                            else
                              save({
                                ...composition,
                                points: composition.points.map((entry) => {
                                  if (entry.id !== point.id) return entry;
                                  const { background: _background, ...rest } = entry;
                                  return rest;
                                }),
                              });
                          }}
                        />
                      </div>
                    )}
                    <fieldset
                      disabled={backgroundDisabled}
                      aria-disabled={backgroundDisabled || undefined}
                      className={
                        inheritBackground
                          ? 'm-0 min-w-0 border-0 p-0 opacity-75'
                          : 'm-0 min-w-0 border-0 p-0'
                      }
                    >
                      <ReviewBackgroundInspector
                        composition
                        time={controls.time}
                        key={JSON.stringify([point?.id, inheritBackground])}
                        pending={!!target.pending}
                        background={background}
                        onImportImage={
                          target.onImportImage
                            ? (file, origin) => {
                                if (!backgroundDisabled) target.onImportImage?.(file, origin);
                              }
                            : undefined
                        }
                        onChange={(patch) => {
                          if (backgroundDisabled) return;
                          const next = updateQuickEditBackground(background, {
                            ...patch,
                            ...(!background.enabled && !background.rememberedLayout && patch.enabled
                              ? { layout: { padding: 0, cornerRadius: 0 } }
                              : {}),
                          });
                          if (point) patchScene({ background: next });
                          else target.onBackground?.(next);
                        }}
                        onPreview={(patch) => {
                          if (!point)
                            target.onPreview?.(
                              patch ? updateQuickEditBackground(background, patch) : null
                            );
                        }}
                      />
                    </fieldset>
                  </div>
                </ReviewDetails>
              ),
            },
            {
              id: 'sequence-fragment',
              label: translate('gallery.videoReview.fragmentTitle'),
              icon: Film,
              content: (
                <ReviewDetails
                  level="section"
                  preferenceId="gallery.videoReview.sequenceFragment"
                  label={translate('gallery.videoReview.fragmentTitle')}
                  initiallyOpen
                >
                  <div className="sniptale-parameter-stack">
                    {!combined && videoTarget}
                    <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
                      <FragmentFields
                        controls={controls}
                        track={track}
                        owner={owner}
                        index={index}
                        pick={target.pick}
                      />
                    </fieldset>
                  </div>
                </ReviewDetails>
              ),
            },
            {
              id: 'sequence-video',
              label: translate('gallery.videoReview.sequenceVideo'),
              icon: Palette,
              content: (
                <div className="sniptale-parameter-stack">
                  {!combined && videoTarget}
                  <ReviewInspectorColumns colorFields>
                    <ReviewDetails
                      level="section"
                      preferenceId="gallery.videoReview.sequenceVideoCrop"
                      label={translate('gallery.videoReview.sequenceVideoFrame')}
                      initiallyOpen
                    >
                      <fieldset
                        disabled={disabled}
                        className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0"
                      >
                        <Framing
                          key={`preview:${track.id}`}
                          previewOnly
                          {...properties}
                          decoration={decoration}
                        />
                        {((!solo && all.length > 1) ||
                          (!carousel &&
                            all.length > 1 &&
                            value.layout.kind === 'window' &&
                            !shared)) && (
                          <div className="flex flex-wrap gap-1.5">
                            {!solo && all.length > 1 && (
                              <ReviewButton
                                leadingIcon={Eye}
                                className={videoCommand}
                                label={translate('gallery.videoReview.sequenceShowAlone')}
                                onClick={() => change({ ...value, layout: { kind: 'full' } }, true)}
                              />
                            )}
                            {!carousel &&
                              all.length > 1 &&
                              value.layout.kind === 'window' &&
                              !shared && (
                                <ReviewButton
                                  leadingIcon={BringToFront}
                                  className={videoCommand}
                                  label={translate('gallery.videoReview.sequenceToFront')}
                                  onClick={() =>
                                    patchScene({
                                      order: [...order.filter((id) => id !== track.id), track.id],
                                    })
                                  }
                                />
                              )}
                          </div>
                        )}
                        {activeClip?.framing?.fit && (
                          <ClipFramingOverride controls={controls} clip={activeClip} />
                        )}
                        <SegmentedRow
                          columns={2}
                          label={translate('gallery.videoReview.sequenceFrameCrop')}
                          ariaLabel={translate('gallery.videoReview.sequenceFrameCrop')}
                          value={
                            item.fit ??
                            (!carousel &&
                            (raw.decoration || participantIds(layoutValue.layout).length)
                              ? 'cover'
                              : 'contain')
                          }
                          options={[
                            {
                              value: 'contain',
                              label: translate('gallery.videoReview.sequenceFit'),
                            },
                            {
                              value: 'cover',
                              label: translate('gallery.videoReview.sequenceFill'),
                            },
                          ]}
                          onChange={(fit) => {
                            if (fit === 'contain' || fit === 'cover') patchItem({ fit });
                          }}
                        />
                        <WebcamCropFields key={`crop:${track.id}`} {...framingFields(properties)} />
                      </fieldset>
                    </ReviewDetails>
                    <div className="min-w-0">
                      <ReviewDetails
                        level="section"
                        preferenceId="gallery.videoReview.sequenceVideoStyle"
                        label={translate('gallery.videoReview.sequenceVideoStyle')}
                        actions={
                          <InspectorGroupReset
                            label={translate('gallery.videoReview.sequenceDecorationReset')}
                            disabled={disabled || !hasDecorationOverride}
                            onClick={() =>
                              patchScene({
                                items: scene.items.map((entry) => {
                                  if (entry.id !== track.id) return entry;
                                  const {
                                    decoration: _decoration,
                                    border: _border,
                                    ...rest
                                  } = entry;
                                  return rest;
                                }),
                              })
                            }
                          />
                        }
                        initiallyOpen
                      >
                        <PositionAppearance
                          disabled={disabled}
                          decoration={decoration}
                          onDecoration={(next) => patchItem({ decoration: next })}
                        >
                          <NumberRow
                            enterBehavior="blur"
                            rangePresentation="field"
                            scrubMin={0}
                            scrubMax={64}
                            label={translate('gallery.videoReview.sequenceBorder')}
                            min={0}
                            max={64}
                            step={1}
                            unit="px"
                            value={border.width}
                            onChange={(width) => patchItem({ border: { ...border, width } })}
                          />
                          {border.width > 0 && (
                            <ColorField
                              title={translate('gallery.videoReview.borderColor')}
                              label={translate('gallery.videoReview.borderColor')}
                              value={border.color}
                              onChange={(color) => patchItem({ border: { ...border, color } })}
                            />
                          )}
                          {all.length > 1 && (
                            <ReviewButton
                              leadingIcon={CopyCheck}
                              label={translate('gallery.videoReview.sequenceApplyAll')}
                              disabled={carouselDisabled}
                              title={
                                all.some((entry) => entry.locked)
                                  ? translate('gallery.videoReview.trackEditBlocked')
                                  : undefined
                              }
                              className={videoCommand}
                              onClick={() =>
                                save(
                                  withItem(
                                    composition,
                                    point?.id,
                                    all.map(({ id }) => id),
                                    { decoration, border }
                                  )
                                )
                              }
                            />
                          )}
                        </PositionAppearance>
                      </ReviewDetails>
                      <PositionLayer track={track} controls={controls} disabled={disabled} />
                    </div>
                  </ReviewInspectorColumns>
                </div>
              ),
            },
            {
              id: 'sequence-timing',
              label: translate('gallery.videoReview.webcamTransition'),
              icon: Clock3,
              content: timing,
            },
          ]
            .filter((section) => point || section.id !== 'sequence-timing')
            .map((section) => ({
              ...section,
              content: missing ? null : (
                <fieldset
                  disabled={
                    section.id === 'sequence-background' ||
                    section.id === 'sequence-video' ||
                    section.id === 'sequence-fragment'
                      ? busy
                      : disabled
                  }
                  className="m-0 min-w-0 border-0 p-0"
                >
                  {section.content}
                </fieldset>
              ),
            }))}
        />
      </ReviewInspectorSectionNavigationVariantContext>
    </div>
  );
}

/** The track inspector owns navigation. Switching videos closes dormant properties. */
export function ReviewSequencePositionInspector(props: BackgroundProps = {}) {
  const input = useContext(SequenceControlsContext);
  const [picked, setPicked] = useState<string>();
  const expanded = useMemo(() => {
    if (!input?.sequence) return;
    const screens = screenSequence(input.sequence);
    const tracks = compositionTracks(screens);
    return tracks === screens.tracks ? screens : { ...screens, tracks };
  }, [input?.sequence]);
  if (!input?.track || !expanded) return null;
  if (input.track.webcam?.enabled) {
    if (
      !input.active ||
      input.focus.positionId === undefined ||
      input.selectedObject ||
      input.editing ||
      input.cuts?.mode === 'basic'
    )
      return null;
    return (
      <WebcamPositionInspector
        key={input.track.id}
        controls={input}
        track={webcamTrack(input.track)}
      />
    );
  }
  const tracks = expanded.tracks;
  const real = tracks.find((entry) => entry.id === input.track?.id) ?? input.track;
  const isSlot = (id: string) => input.sequence.composition?.slots?.includes(id);
  const controls: Controls = {
    ...input,
    sequence: expanded,
    track: tracks.find((entry) => entry.id === picked && isSlot(entry.id)) ?? real,
    select(selection, time, after) {
      const virtual = isSlot(selection.trackId);
      setPicked(virtual ? selection.trackId : undefined);
      input.select(virtual ? { ...selection, trackId: real.id } : selection, time, after);
    },
    focus: {
      ...input.focus,
      select(id, ...args) {
        const virtual = id && isSlot(id);
        setPicked(virtual ? id : undefined);
        input.focus.select(virtual ? real.id : id, ...args);
      },
    },
  };
  if (
    !controls?.active ||
    !controls.track ||
    controls.focus.positionId === undefined ||
    controls.selectedObject ||
    controls.editing ||
    controls.cuts?.mode === 'basic'
  )
    return null;
  const composition = compositionOf(controls.sequence);
  const scene =
    composition.points.find((point) => point.id === controls.focus.positionId) ??
    composition.initial;
  const solo = compositionSolo(composition, scene);
  const participants =
    scene.carousel?.ids ??
    controls.sequence.tracks.flatMap((track) => {
      const pose = compositionItem(composition, scene, track.id).position ?? track.position;
      return participantIds(pose.layout).length ? arrangementMembers(track.id, pose.layout) : [];
    });
  const selectedId =
    solo ?? (participants.includes(controls.track.id) ? controls.track.id : participants[0]);
  const selected =
    controls.sequence.tracks.find((entry) => entry.id === selectedId) ?? controls.track;
  const track = compositionTrack(composition, selected);
  return <PositionInspector {...props} controls={controls} track={track} pick={setPicked} />;
}

function WebcamPositionSection(props: InspectorDisclosureProps) {
  return useAllInspectorSections() ? (
    <ReviewDetails {...props} level="section" initiallyOpen />
  ) : (
    props.children
  );
}

function WebcamPositionInspector({ controls, track }: Target) {
  const role = track.webcam!;
  const { point, open, move, add, change, problem } = usePositionCommands({ controls, track });
  const hasPositions = role.positions.length > 0;
  const value = point ?? role.position;
  const patch = (update: Partial<SequencePosition>) => change({ ...value, ...update });
  const mode = value.cameraHidden
    ? 'hidden'
    : value.layout.kind === 'full'
      ? 'full'
      : value.split
        ? 'side'
        : 'window';
  const disabled = track.locked || controls.blocked;
  const framing = value.splitFraming ?? DEFAULT_CAMERA_SPLIT_FRAMING;
  return (
    <div className="min-w-0">
      <ReviewInspectorSectionNavigationVariantContext value="track">
        <ReviewInspectorSections
          sectionsOwnDisclosures
          secondColumnFrom="webcam-crop"
          beforeContent={
            <div className="sniptale-parameter-stack mb-2 border-b border-[var(--sniptale-color-border-soft)] pb-2">
              <div className="sniptale-inspector-context flex min-w-0 items-center gap-1">
                {hasPositions && (
                  <CompactSelect
                    containerClassName="min-w-0 flex-1"
                    aria-label={translate('gallery.videoReview.webcamPosition')}
                    value={point ? 'point:' + point.id : 'base'}
                    options={[
                      { value: 'base', label: translate('gallery.videoReview.webcamBasePosition') },
                      ...role.positions.map((key) => ({
                        value: 'point:' + key.id,
                        label: formatPreciseTime(key.time),
                      })),
                    ]}
                    onChange={(id) => open(role.positions.find((key) => 'point:' + key.id === id))}
                  />
                )}
                <ReviewButton
                  className={
                    hasPositions
                      ? reviewIconButtonClassName + ' shrink-0'
                      : reviewTextButtonClassName + ' min-w-0 flex-1 justify-start'
                  }
                  label={translate('gallery.videoReview.webcamAddPosition')}
                  disabled={
                    disabled ||
                    !!pointNear(track, controls.time) ||
                    controls.time >= controls.duration
                  }
                  onClick={add}
                >
                  <InspectorAddIcon keyframe />
                  {!hasPositions && translate('gallery.videoReview.webcamAddPosition')}
                </ReviewButton>
                {point && (
                  <ReviewButton
                    className={reviewIconButtonClassName + ' review-inspector-danger shrink-0'}
                    disabled={disabled}
                    label={translate('gallery.videoReview.deleteCameraKey')}
                    onClick={() => change(null)}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </ReviewButton>
                )}
              </div>
              {(problem || controls.failed) && (
                <p role="alert" className="review-inspector-notice">
                  {problem || translate('gallery.videoReview.sequencePositionBlocked')}
                </p>
              )}
            </div>
          }
          sections={[
            {
              id: 'webcam-placement',
              label: translate('gallery.videoReview.webcamPosition'),
              icon: PictureInPicture2,
              content: (
                <WebcamPositionSection
                  preferenceId="gallery.videoReview.webcamPlacementGroup"
                  label={translate('gallery.videoReview.webcamPosition')}
                >
                  <fieldset
                    disabled={disabled}
                    className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0"
                  >
                    <SegmentedRow
                      label={translate('gallery.videoReview.webcamPlacement')}
                      ariaLabel={translate('gallery.videoReview.webcamPlacement')}
                      columns={2}
                      showOptionLabels
                      value={mode}
                      options={[
                        {
                          value: 'window',
                          label: translate('gallery.videoReview.sequenceLayoutWindow'),
                          icon: <PictureInPicture2 size={16} aria-hidden="true" />,
                        },
                        {
                          value: 'full',
                          label: translate('gallery.videoReview.webcamPlacement_full'),
                          icon: <Maximize size={16} aria-hidden="true" />,
                        },
                        {
                          value: 'side',
                          label: translate('gallery.videoReview.presenterSide'),
                          icon: <Columns2 size={16} aria-hidden="true" />,
                        },
                        {
                          value: 'hidden',
                          label: translate('gallery.videoReview.presenterHidden'),
                          icon: <EyeOff size={16} aria-hidden="true" />,
                        },
                      ]}
                      onChange={(next) =>
                        patch({
                          cameraHidden: next === 'hidden',
                          layout: { kind: next === 'full' ? 'full' : 'window' },
                          split: next === 'side' ? (value.split ?? 'right') : null,
                        })
                      }
                    />
                    {mode === 'window' && (
                      <>
                        <SequenceWindowHandles controls={controls} track={track} value={value} />
                        <WebcamPlacement
                          layoutManaged
                          columns
                          editor={{
                            camera: role.decoration,
                            placement: value.placement,
                            place: (placement) => patch({ placement }),
                          }}
                        />
                      </>
                    )}
                    {mode === 'side' && (
                      <>
                        <SelectField
                          className={reviewSelectFieldClassName}
                          label={translate('gallery.videoReview.webcamSplit')}
                          value={value.split ?? 'right'}
                          options={(['left', 'right', 'top', 'bottom'] as const).map((side) => ({
                            value: side,
                            label: translate(`gallery.videoReview.webcamSplit_${side}`),
                          }))}
                          onChange={(side) => {
                            if (
                              side === 'left' ||
                              side === 'right' ||
                              side === 'top' ||
                              side === 'bottom'
                            )
                              patch({ split: side });
                          }}
                        />
                        <SegmentedRow
                          ariaLabel={translate('gallery.videoReview.webcamSplitRatio')}
                          label={translate('gallery.videoReview.webcamSplitRatio')}
                          columns={3}
                          showOptionLabels
                          options={CAMERA_SPLIT_RATIOS.map((ratio) => ({
                            value: ratio,
                            label: ratio,
                          }))}
                          value={framing.ratio}
                          onChange={(ratio) => {
                            if (ratio === '1/2' || ratio === '1/3' || ratio === '1/4')
                              patch({ splitFraming: { ...framing, ratio } });
                          }}
                        />
                      </>
                    )}
                  </fieldset>
                </WebcamPositionSection>
              ),
            },
            {
              id: 'webcam-position-timing',
              label: translate('gallery.videoReview.webcamTransition'),
              icon: Clock3,
              content: point && (
                <WebcamPositionSection
                  preferenceId="gallery.videoReview.webcamPositionTiming"
                  label={translate('gallery.videoReview.webcamTransition')}
                >
                  <fieldset
                    disabled={disabled}
                    className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0"
                  >
                    <PositionPointTimeRow
                      value={point.time}
                      duration={controls.duration}
                      onChange={(time) => move(point.id, time)}
                    />
                    <WebcamTransitionField
                      label={translate('gallery.videoReview.webcamTransition')}
                      value={point.transition.type}
                      onChange={(type) =>
                        change({ ...point, transition: { ...point.transition, type } })
                      }
                    />
                    {point.transition.type !== 'none' && (
                      <PositionTransitionDurationRow
                        value={point.transition.duration}
                        onChange={(duration) =>
                          change({ ...point, transition: { ...point.transition, duration } })
                        }
                      />
                    )}
                  </fieldset>
                </WebcamPositionSection>
              ),
            },
            {
              id: 'webcam-crop',
              label: translate('gallery.videoReview.sequenceFrameCrop'),
              icon: Film,
              content: (
                <WebcamPositionSection
                  preferenceId="gallery.videoReview.webcamCropGroup"
                  label={translate('gallery.videoReview.sequenceFrameCrop')}
                >
                  <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
                    <Framing controls={controls} track={track} value={value} patch={patch} />
                  </fieldset>
                </WebcamPositionSection>
              ),
            },
            {
              id: 'webcam-appearance',
              label: translate('gallery.videoReview.webcamAppearance'),
              icon: Palette,
              content: (
                <div className="min-w-0">
                  <WebcamPositionSection
                    preferenceId="gallery.videoReview.webcamAppearanceGroup"
                    label={translate('gallery.videoReview.webcamAppearance')}
                  >
                    {mode !== 'window' && (
                      <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
                        {translate('gallery.videoReview.webcamWindowAppearanceHint')}
                      </p>
                    )}
                    <PositionAppearance
                      disabled={disabled}
                      decoration={role.decoration}
                      onDecoration={(decoration) =>
                        controls.apply({
                          kind: 'webcam-layout',
                          trackId: track.id,
                          value: { ...role, decoration },
                        })
                      }
                    />
                  </WebcamPositionSection>
                  <PositionLayer track={track} controls={controls} disabled={disabled} />
                </div>
              ),
            },
          ].filter((section) => point || section.id !== 'webcam-position-timing')}
        />
      </ReviewInspectorSectionNavigationVariantContext>
    </div>
  );
}
