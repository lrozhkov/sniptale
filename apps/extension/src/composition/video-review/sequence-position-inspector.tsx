import { useCallback, useContext, useState } from 'react';
import {
  Columns2,
  LayoutGrid,
  Maximize,
  PanelsRightBottom,
  PictureInPicture2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Crop,
  Eye,
  EyeOff,
  Move,
  Palette,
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
  SequenceLayout,
  SequencePosition,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import {
  arrangementOrder,
  arrangementMembers,
  sharedPositionAt,
} from '../../features/video/review/montage/placement';
import { SequenceWindowHandles, useWindowPlane } from './sequence-window';
import { ArrangementBoard } from './sequence-arrangement';
import { prepareTrackClock } from '../../features/video/review/montage/clock';
import { translate } from '../../platform/i18n';
import { CompactSelect, SelectField, SegmentedRow } from '../../ui/compact-inspector-controls';
import { DraftNumericRow as NumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { formatPreciseTime } from '../library-preview/time-format';
import { ReviewButton, reviewIconButtonClassName, reviewTextButtonClassName } from './controls';
import { ReviewInspectorColumns, ReviewInspectorSections } from './inspector-sections';
import { ReviewInspectorSectionNavigationVariantContext } from './inspector-section-navigation';
import { SequenceControlsContext, type Controls } from './sequence-controls';
import { pointAt, trackName, usePositionCommands } from './sequence-position';
import { ReviewWebcamCropPreview } from './webcam-crop-preview';
import { WebcamAppearance, WebcamCropFields, WebcamPlacement } from './webcam-inspector';

type Target = { controls: Controls; track: SequenceTrack };
type PositionProps = Target & {
  value: SequencePosition;
  patch(change: Partial<SequencePosition>): boolean;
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

function Layout({ controls, track, value, patch }: PositionProps) {
  const plane = useWindowPlane();
  const others = controls.sequence.tracks.filter((candidate) => candidate.id !== track.id);
  const [unapplied, setUnapplied] = useState<SequenceLayout | null>(null);
  const layout = unapplied ?? value.layout;
  const ids = participantIds(layout);
  const multi = layout.kind === 'column' || layout.kind === 'grid';
  const framing =
    value.splitFraming ??
    (layout.kind === 'column'
      ? { ...DEFAULT_CAMERA_SPLIT_FRAMING, ratio: '1/3' as const }
      : DEFAULT_CAMERA_SPLIT_FRAMING);
  const arrangement = (next: SequenceLayout, placement = value.placement) =>
    setUnapplied(patch({ layout: next, placement }) ? null : next);
  function choose(kind: string) {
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
          ids.length ? arrangementMembers(track.id, layout) : [track.id, ...available]
        )
      );
  }
  const showMulti = others.length > 1 || multi;
  const partnerLocked = others.every((other) => other.locked);
  const modes = [
    {
      value: 'full',
      label: translate('gallery.videoReview.webcamPlacement_full'),
      icon: <Maximize size={16} />,
    },
    {
      value: 'window',
      label: translate('gallery.videoReview.sequenceLayoutWindow'),
      icon: <PictureInPicture2 size={16} />,
    },
    ...(others.length
      ? [
          {
            value: 'pair',
            label: translate('gallery.videoReview.sequenceLayoutPair'),
            icon: <Columns2 size={16} />,
            disabled: partnerLocked,
          },
        ]
      : []),
    ...(showMulti
      ? [
          {
            value: 'grid',
            label: translate('gallery.videoReview.sequenceLayoutGrid'),
            icon: <LayoutGrid size={16} />,
            disabled: partnerLocked,
          },
          {
            value: 'column',
            label: translate('gallery.videoReview.sequenceLayoutColumn'),
            icon: <PanelsRightBottom size={16} />,
            disabled: partnerLocked,
          },
        ]
      : []),
  ];
  return (
    <div data-ui="gallery.videoReview.sequenceLayout" className="sniptale-parameter-stack">
      <SegmentedRow
        ariaLabel={translate('gallery.videoReview.sequenceArrangement')}
        layout={showMulti ? 'stacked' : 'inline'}
        label={modes.find((item) => item.value === layout.kind)?.label}
        columns={showMulti ? 5 : others.length ? 3 : 2}
        options={modes}
        value={layout.kind}
        onChange={choose}
      />
      {layout.kind === 'window' && value.layout.kind === 'window' && (
        <SequenceWindowHandles track={track} controls={controls} value={value} />
      )}
      {layout.kind === 'window' && (
        <WebcamPlacement
          editor={{
            camera: track.decoration ?? plain,
            placement: value.placement,
            place: (placement) =>
              arrangement(
                { kind: placement.width === 1 && placement.height === 1 ? 'full' : 'window' },
                placement
              ),
          }}
        />
      )}
      {ids.length > 0 && (
        <ArrangementBoard
          controls={controls}
          track={track}
          value={{ ...value, layout }}
          change={(next) =>
            setUnapplied(
              patch({ ...next, layout: next.layout ?? layout }) ? null : (next.layout ?? layout)
            )
          }
        />
      )}
      {(layout.kind === 'pair' || layout.kind === 'column') && (
        <SegmentedRow
          label={
            layout.kind === 'pair'
              ? translate('gallery.videoReview.sequencePanelShare').replace(
                  '{name}',
                  trackName(controls, track.id)
                )
              : translate('gallery.videoReview.sequenceShare')
          }
          ariaLabel={translate('gallery.videoReview.sequenceShare')}
          value={framing.ratio}
          options={CAMERA_SPLIT_RATIOS.map((ratio) => ({ value: ratio, label: ratio }))}
          onChange={(ratio) => patch({ splitFraming: { ...framing, ratio } })}
        />
      )}
      {layout.kind === 'pair' && (
        <SelectField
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
            label={translate(
              axis === 'x'
                ? 'gallery.videoReview.sequencePartnerPanX'
                : 'gallery.videoReview.sequencePartnerPanY'
            )}
            value={framing.screenPan[axis] * 100}
            min={-100}
            max={100}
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
    </div>
  );
}

function Framing({ controls, track, value, patch }: PositionProps) {
  const { sequence, resource, time } = controls;
  const media = resource.sequenceMedia;
  const sample = prepareTrackClock(track.clips).sample(time);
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
  const { zoom, panX, panY } =
    value.crop ?? track.position.crop ?? track.decoration?.appearance ?? plain.appearance;
  const crop = { zoom, panX, panY };
  const setCrop = (next: typeof crop) => {
    patch({ crop: next });
  };
  const scene = sequence.sources[0];
  const camera = source &&
    scene && {
      ...createQuickEditWebcam(source.assetId, source, scene),
      ...(track.decoration ?? plain),
    };
  return (
    <div className="sniptale-parameter-stack">
      {camera && media && current >= 0 && current < source!.duration && scene ? (
        <ReviewWebcamCropPreview
          sourceUrl={sourceUrl}
          camera={camera}
          time={current}
          crop={crop}
          width={value.placement.width * scene.width}
          height={value.placement.height * scene.height}
          onChange={setCrop}
        />
      ) : null}
      <WebcamCropFields crop={crop} setCrop={setCrop} />
    </div>
  );
}

function TrackTiming({ controls, track }: Target) {
  const [failed, setFailed] = useState(false);
  const trackId = track.id;
  const range = controls.range;
  const hide = translate('gallery.videoReview.webcamHideRange');
  const disable =
    !range || range.start < 0 || range.end > controls.duration || range.start >= range.end;
  const blocked =
    !!range &&
    track.hidden.some((section) => range.end > section.start && range.start < section.end);
  return (
    <div className="sniptale-parameter-stack">
      <NumberRow
        label={translate('gallery.videoReview.sequenceShiftTrack')}
        value={0}
        min={-controls.duration}
        max={86400}
        step={0.01}
        unit="s"
        precision={3}
        onChange={(seconds) => controls.apply({ kind: 'shift', trackId, seconds })}
      />
      <ReviewButton
        label={hide}
        className={reviewTextButtonClassName}
        disabled={disable}
        onClick={() => {
          setFailed(blocked);
          if (!blocked && range)
            controls.apply({
              kind: 'hidden',
              trackId,
              before: null,
              after: { start: range.start, end: range.end },
            });
        }}
      >
        <EyeOff size={16} aria-hidden />
        {hide}
      </ReviewButton>
      {failed && blocked && (
        <span role="alert" className="text-xs">
          {translate('gallery.videoReview.sequenceHiddenOverlap')}
        </span>
      )}
      {track.hidden.map((hidden) => (
        <div key={hidden.start} className="flex items-center justify-between gap-1">
          <button
            type="button"
            className="min-w-0 truncate text-xs tabular-nums"
            onClick={() => controls.seek(hidden.start)}
          >
            {formatPreciseTime(hidden.start)}–{formatPreciseTime(hidden.end)}
          </button>
          <ReviewButton
            label={translate('gallery.videoReview.sequenceShowVideo')}
            onClick={() => controls.apply({ kind: 'hidden', trackId, before: hidden, after: null })}
          >
            <Eye size={16} aria-hidden />
          </ReviewButton>
        </div>
      ))}
    </div>
  );
}

function period(track: SequenceTrack, index: number, duration: number) {
  const stamp = (value: number) => formatPreciseTime(value).replace(/\.000$/, '');
  const start = track.positions[index]?.time ?? 0;
  const end = track.positions[index + 1]?.time ?? duration;
  return stamp(start) + ' – ' + stamp(end);
}

function PositionInspector(target: Target) {
  const { controls, track } = target;
  const { point, change, open, move, problem } = usePositionCommands(target);
  const index = track.positions.findIndex((entry) => entry.id === point?.id);
  const value = point ?? track.position;
  const missing = controls.focus.positionId !== null && !point;
  const name = translate('gallery.videoReview.webcamPosition');
  const properties = {
    ...target,
    value,
    patch: (update: Partial<SequencePosition>) => change({ ...value, ...update }),
  };
  const decoration = track.decoration ?? plain;
  const showDecoration = !!track.decoration || value.layout.kind === 'window';
  const disabled = track.locked || controls.blocked;
  const button = reviewIconButtonClassName;
  const trackLabel = trackName(controls, track.id);
  const positionBar = (
    <>
      <div data-review-position-period="" className="flex min-w-0 items-center gap-1 py-1">
        <ReviewButton
          label={translate('gallery.videoReview.sequencePreviousPosition')}
          className={button}
          disabled={!point}
          onClick={() => open(track.positions[index - 1])}
        >
          <ChevronLeft size={14} aria-hidden />
        </ReviewButton>
        <CompactSelect
          containerClassName="flex-1"
          aria-label={name}
          value={point?.id ?? ''}
          options={[
            {
              value: '',
              label: track.positions.length
                ? period(track, -1, controls.duration)
                : trackLabel + ' · ' + translate('gallery.videoReview.sequenceInitialPosition'),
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
        {point ? (
          <ReviewButton
            label={translate('gallery.videoReview.sequenceRemovePosition')}
            data-ui="gallery.videoReview.sequencePositionRemove"
            className={button}
            disabled={disabled}
            onClick={() => change(null)}
          >
            <Trash2 size={14} aria-hidden />
          </ReviewButton>
        ) : null}
      </div>
      {(problem || controls.failed) && (
        <span role="alert" className="text-xs">
          {problem || translate('gallery.videoReview.sequencePositionBlocked')}
        </span>
      )}
      {missing ? (
        <button type="button" className="text-left text-xs" onClick={() => open()}>
          {translate('gallery.videoReview.sequenceNoPoint')}
        </button>
      ) : null}
    </>
  );
  const timing = (
    <ReviewInspectorColumns>
      {point && (
        <div className="sniptale-parameter-stack">
          <NumberRow
            label={translate('gallery.videoReview.webcamPositionTime')}
            value={point.time}
            min={(track.positions[index - 1]?.time ?? 0) + 0.001}
            max={(track.positions[index + 1]?.time ?? controls.duration) - 0.001}
            step={0.01}
            precision={3}
            unit="s"
            onChange={(time) => move(point.id, time)}
          />
          <SelectField
            label={translate('gallery.videoReview.webcamTransition')}
            value={point.transition.type}
            options={[
              { value: 'none', label: translate('gallery.videoReview.webcamInstant') },
              { value: 'ease-in-out', label: translate('gallery.videoReview.webcamSmooth') },
              { value: 'shrink', label: translate('videoEditor.sidebar.cameraTransitionShrink') },
            ]}
            onChange={(type) => {
              if (type === 'none' || type === 'ease-in-out' || type === 'shrink')
                change({ ...point, transition: { ...point.transition, type } });
            }}
          />
          {point.transition.type !== 'none' && (
            <NumberRow
              label={translate('gallery.videoReview.webcamTransitionDuration')}
              value={point.transition.duration}
              min={0}
              max={60}
              step={0.05}
              precision={2}
              unit="s"
              onChange={(duration) =>
                change({ ...point, transition: { ...point.transition, duration } })
              }
            />
          )}
        </div>
      )}
      <TrackTiming {...target} />
    </ReviewInspectorColumns>
  );
  return (
    <div className="min-w-0" data-ui="gallery.videoReview.sequencePositionInspector">
      <ReviewInspectorSectionNavigationVariantContext value="track">
        <ReviewInspectorSections
          beforeContent={positionBar}
          sections={[
            {
              id: 'sequence-layout',
              label: translate('gallery.videoReview.sequenceArrangement'),
              icon: Move,
              content: <Layout key={point?.id ?? ''} {...properties} />,
            },
            {
              id: 'sequence-crop',
              label: translate('gallery.videoReview.sequenceFrameCrop'),
              icon: Crop,
              content: <Framing {...properties} />,
            },
            ...(showDecoration
              ? [
                  {
                    id: 'sequence-appearance',
                    label: translate('gallery.videoReview.webcamAppearance'),
                    icon: Palette,
                    content: (
                      <>
                        <WebcamAppearance
                          editor={{
                            camera: decoration,
                            preview: false,
                            patch: (next) =>
                              controls.apply({
                                kind: 'decoration',
                                trackId: track.id,
                                value: { ...decoration, ...next },
                              }),
                          }}
                        />
                        {track.decoration && (
                          <ReviewButton
                            label={translate('gallery.videoReview.sequenceDecorationReset')}
                            className={reviewTextButtonClassName}
                            onClick={() =>
                              controls.apply({ kind: 'decoration', trackId: track.id, value: null })
                            }
                          >
                            {translate('gallery.videoReview.sequenceDecorationReset')}
                          </ReviewButton>
                        )}
                      </>
                    ),
                  },
                ]
              : []),
            {
              id: 'sequence-timing',
              label: translate('videoEditor.sidebar.inspectorGroupTiming'),
              icon: Clock3,
              content: timing,
            },
          ].map((section) => ({
            ...section,
            content: missing ? null : (
              <fieldset disabled={disabled} className="min-w-0">
                {section.content}
              </fieldset>
            ),
          }))}
        />
      </ReviewInspectorSectionNavigationVariantContext>
    </div>
  );
}

export function BaseVideoPosition({ controls, track }: Target) {
  const shared = sharedPositionAt(controls.sequence, track.id, controls.time);
  const owner = shared?.track ?? track;
  const key = shared ? shared.key : pointAt(owner, controls.time);
  const index = key ? owner.positions.indexOf(key) : -1;
  const timed = owner.positions.length > 0;
  const { change, problem } = usePositionCommands({ controls, track: owner }, true);
  // Track sections stay mounted behind the selected-item inspector. Only the visible
  // editor can own the stage handles, which are rendered outside the section by a portal.
  if (
    !controls.active ||
    controls.clip ||
    controls.selectedObject ||
    controls.focus.positionId !== undefined ||
    controls.editing
  )
    return null;
  const value = key ?? owner.position;
  const locked =
    owner.locked ||
    controls.sequence.tracks.some(
      (item) => item.locked && participantIds(value.layout).includes(item.id)
    );
  const open = (id: string | null) =>
    controls.select({ trackId: owner.id, positionId: id }, id === null ? undefined : key?.time);
  return (
    <div className="min-w-0">
      {timed && (
        <ReviewButton
          data-review-position-period=""
          label={translate('gallery.videoReview.webcamPosition')}
          className={reviewTextButtonClassName}
          onClick={() => open(key?.id ?? null)}
        >
          {trackName(controls, owner.id)} · {period(owner, index, controls.duration)}
          <ChevronRight size={13} aria-hidden />
        </ReviewButton>
      )}
      <fieldset disabled={locked || controls.blocked} className="min-w-0">
        <Layout
          key={owner.id + ':' + (key?.id ?? '')}
          controls={controls}
          track={owner}
          value={value}
          patch={(patch) => change({ ...value, ...patch })}
        />
      </fieldset>
      {!timed && (
        <div className="mt-1 flex justify-end border-t border-[var(--sniptale-color-border-soft)] pt-1">
          <ReviewButton
            label={translate('gallery.videoReview.webcamPosition')}
            className={reviewTextButtonClassName}
            onClick={() => open(null)}
          >
            {trackName(controls, owner.id)} · {translate('gallery.videoReview.webcamPosition')}
            <ChevronRight size={13} aria-hidden />
          </ReviewButton>
        </div>
      )}
      {problem && (
        <span role="alert" className="text-xs">
          {problem}
        </span>
      )}
    </div>
  );
}

/** The track inspector owns navigation. Switching videos closes dormant properties. */
export function ReviewSequencePositionInspector() {
  const controls = useContext(SequenceControlsContext);
  if (
    !controls?.active ||
    !controls.track ||
    controls.focus.positionId === undefined ||
    controls.selectedObject ||
    controls.editing ||
    controls.cuts?.mode === 'basic'
  )
    return null;
  return <PositionInspector key={controls.track.id} controls={controls} track={controls.track} />;
}
