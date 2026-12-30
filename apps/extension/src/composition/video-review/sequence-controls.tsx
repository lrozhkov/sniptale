import { sameSequenceLayout } from './use-sequence';
import { OriginalClipFades } from './sequence-audio';
import { useInsertPosition } from './sequence-placement';
import { mediaDisplayName } from '../../ui/media-library-list';
import { preparePickerMedia } from '../library-preview/catalog';
import { SequenceInsertPreview } from './sequence-insert-preview';
import { STILL_CLIP_SECONDS } from '../../features/video/review/montage/model';
import { importSequenceImage, type StillInput } from './sequence-image';
import { ReviewPresentationContext } from './review-resources';
import {
  useContext,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from 'react';
import {
  VideoDocumentContext,
  VideoOwnerContext,
  VideoOutputBlockedContext,
  VideoRowsContext,
  videoDetail,
  videoDetails as lanesForVideo,
  type VideoDetail,
} from './sequence-rows';
import { sequenceTrackHasAudio } from '../../features/video/review/montage/audio';
import { useSequenceWaveforms } from './sequence-waveform';
import { reviewCompactTrackButtonClassName, reviewTrackStatusButtonClassName } from './controls';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Film,
  LayoutDashboard,
  Move,
  AudioWaveform,
  Palette,
  SplitSquareHorizontal,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { sameReviewValue } from '../../features/video/review/history-value';
import {
  LinkedScope,
  PlacementField,
  PlacementFootprint,
  placementSummary,
} from './sequence-operation';
import { planClipPlacement, type ClipPlacement } from '../../features/video/review/montage/clips';
import {
  clipEnd,
  prepareClipFades,
  endsAt,
  sequenceDuration,
} from '../../features/video/review/montage/clock';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductModalHeader, ProductModalBody } from '@sniptale/ui/product-modal';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { ToggleField } from '../../ui/compact-inspector-controls';
import { formatPreciseTime } from '../library-preview/time-format';
import type { ReviewSequencePreview } from '../../workflows/video-review/session-types';
import type {
  ReviewSequence,
  SequenceRange,
  SequenceClip,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import { translate } from '../../platform/i18n';
import { ReviewPresentationLibrary } from './presentation-library';
import { ReviewButton, reviewIconButtonClassName, reviewTextButtonClassName } from './controls';
import { reviewTrackMetrics, ReviewTrackRow } from './track-row';
import { SequenceJoinMarkers } from './sequence-join';
import { previewSync, syncMessage } from './sequence-sync';
import { conflictInfo } from './sequence-conflict';
import { useTimelineMediaDrop, ClipSelectionPreview } from './sequence-drag-preview';
import {
  consumePendingStartBatchFiles,
  peekPendingStartBatchFiles,
  createBatchEntries,
  dispatchTimelineDrop,
  moveBatchEntry,
  prepareBatchEntry,
  removeBatchEntry,
  subscribeTimelineDrop,
  updateBatchEntryAudioLane,
  updateBatchEntryDuration,
  type BatchAudioLane,
  type BatchDuplicateResolution,
  type BatchEntry,
  type BatchPlacementPlan,
  type BatchSourceInput,
  type TimelineDropRequest,
  type SequenceBatchCommand,
} from './batch-import';
import { SequenceBatchPanel } from './sequence-batch';
import { useReviewTimelineMagnet } from './timeline-magnets';
import { SNAP_THRESHOLD_PX } from '../../features/video/review/snap';
import { gestureTime, ReviewSequenceClip, ReviewVideoTrackSettings } from './sequence-clip';
import { useSourceNames } from './project-sources';
import { compositionOf, compositionTrack } from '../../features/video/review/montage/composition';
import { webcamTrack, screenSequence } from '../../features/video/review/montage/webcam';
import { pointAt, ReviewSequencePositionLane } from './sequence-position';
import { ReviewSourceSnapGuide, ReviewSourceStyleBlock } from './source-style-timeline';
import { styleItems } from './sequence-styles';
import { planSourceStyleDisplayEdit, sourceStyleDisplayRange } from './use-source-styles';
import { createReviewDisplayMap } from '../../features/video/review/timeline';
import { ReviewSequenceEditMarkers } from './sequence-editing';
import { ReviewAudioWaveform } from './audio-waveform';
import type { SequenceWaveform } from './sequence-waveform';

import {
  SequenceControlsContext,
  useReviewSequenceControls,
  type Controls,
} from './use-sequence-controls';
export { SequenceControlsContext, useReviewSequenceControls, type Controls };

type RowProps = {
  compact?: boolean | undefined;
  children: ReactNode;
  styles?: ReactNode;
  selectedStyleId?: string | null | undefined;
};

export function ReviewVideoRows(props: RowProps) {
  const controls = useContext(SequenceControlsContext);
  const tracks = (controls?.cuts?.sequence ?? controls?.sequence)?.tracks;
  const selected = controls?.track ?? tracks?.[0];
  const nested = useContext(VideoRowsContext);
  if (!controls || !tracks?.length || !selected) {
    return (
      <ReviewTrackRow
        track="source"
        label={translate('gallery.videoReview.sourceVideo')}
        icon={Film}
      >
        {props.children}
      </ReviewTrackRow>
    );
  }
  return (
    <VideoDocumentContext.Provider value={controls.sequence}>
      {[...tracks].reverse().map((track, row) => (
        <VideoGroup
          key={track.id}
          {...props}
          controls={controls}
          track={track}
          index={tracks.length - row - 1}
          single={tracks.length === 1}
        />
      ))}
      {!nested?.slot && <ReviewCompositionRow compact={props.compact} />}
    </VideoDocumentContext.Provider>
  );
}

export function ReviewCompositionRow(props: { compact?: boolean | undefined }) {
  const controls = useContext(SequenceControlsContext);
  const sequence = useMemo(
    () => controls?.sequence && screenSequence(controls.sequence),
    [controls?.sequence]
  );
  const selected =
    sequence?.tracks.find((track) => track.id === controls?.track?.id) ?? sequence?.tracks[0];
  const composition = useMemo(
    () => sequence && selected && compositionTrack(compositionOf(sequence), selected),
    [sequence, selected]
  );
  if (!controls || !selected || !composition || controls.cuts?.mode === 'basic') return null;
  return (
    <ReviewTrackRow
      track="composition"
      label={translate('gallery.videoReview.sequenceArrangement')}
      icon={LayoutDashboard}
      videoTrack={{
        selected:
          controls.active &&
          !controls.track?.webcam?.enabled &&
          controls.focus.positionId !== undefined,
        select: () =>
          controls.select({
            trackId: selected.id,
            positionId: pointAt(composition, controls.time)?.id ?? null,
          }),
      }}
    >
      <ReviewSequencePositionLane controls={controls} track={composition} compact={props.compact} />
    </ReviewTrackRow>
  );
}

const emptyWaves: ReadonlyMap<string, SequenceWaveform> = new Map();
function useVideoWave(controls: Controls | null, track?: SequenceTrack) {
  const supplied = controls?.waveform?.trackId === track?.id ? controls?.waveform?.wave : undefined;
  const single = controls?.sequence.tracks.length === 1;
  const local = useSequenceWaveforms(
    emptyWaves,
    single && supplied ? undefined : track,
    controls?.duration ?? 0,
    false
  );
  const wave: SequenceWaveform | undefined = local.get('original') ?? supplied;
  return wave;
}
function VideoWave({
  controls,
  track,
  waveform,
}: {
  controls: Controls;
  track: SequenceTrack;
  waveform: SequenceWaveform | undefined;
}) {
  if (!waveform) return null;
  return (
    <div
      data-review-video-waveform=""
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-full overflow-hidden"
    >
      <ReviewAudioWaveform
        waveform={waveform}
        duration={controls.duration}
        volume={waveform.levelAt ? 1 : track.audio.volume}
        gainAt={waveform.levelAt}
        muted={track.audio.muted || track.audio.volume === 0}
      />
    </div>
  );
}

function OtherTrackStyles({ controls, track }: { controls: Controls; track: SequenceTrack }) {
  const display = useMemo(
    () => controls.display ?? createReviewDisplayMap(controls.duration, []),
    [controls.display, controls.duration]
  );
  const styles = useMemo(() => styleItems(track), [track]);
  const items = useMemo(
    () =>
      styles.flatMap((style) => {
        const range = sourceStyleDisplayRange(style, display);
        return range ? [{ style, ...range }] : [];
      }),
    [styles, display]
  );
  const editable = !track.locked && !controls.styleLocked && !controls.blocked;
  const [guide, setGuide] = useState<number | null>(null);
  return (
    <>
      {items.map((item) => (
        <ReviewSourceStyleBlock
          key={item.style.id}
          item={item}
          styles={styles}
          peerRanges={items.filter((other) => other !== item)}
          display={display}
          duration={display.duration}
          time={controls.time}
          separateLane
          selected={false}
          rangeEnabled={editable}
          onSelect={(styleId) =>
            controls.select({ trackId: track.id, styleLane: true, styleId }, item.style.start)
          }
          onChange={(id, requestedRange, edge) => {
            if (!edge || !editable) return false;
            const latest = controls.resource.session
              .getSnapshot()
              .document.sequence?.tracks.find((entry) => entry.id === track.id);
            if (!latest || latest.locked || !sameReviewValue(latest.styles, track.styles))
              return false;
            const original = latest.styles.find((entry) => entry.id === id);
            if (!original) return false;
            const planned = planSourceStyleDisplayEdit({
              style: item.style,
              styles,
              display,
              edge,
              currentRange: item,
              requestedRange,
            });
            if (!planned) return false;
            const { start, end } = planned.placement;
            return new Promise<boolean>((resolve) => {
              controls.apply(
                {
                  kind: 'style',
                  trackId: track.id,
                  replace: false,
                  style: { ...original, start, end },
                },
                () => {
                  const accepted = controls.commands
                    .capture()
                    ?.document.sequence?.tracks.find((entry) => entry.id === track.id)
                    ?.styles.find((style) => style.id === id);
                  if (!accepted || accepted.start !== start || accepted.end !== end) {
                    resolve(false);
                    return;
                  }
                  controls.selectTrack();
                  controls.focus.selectStyleLane(track.id);
                  controls.selectStyle?.(id, undefined, { kind: 'preserve' });
                  resolve(true);
                },
                undefined,
                () => resolve(false)
              );
            });
          }}
          onSnap={setGuide}
        />
      ))}
      <ReviewSourceSnapGuide guide={guide} duration={display.duration} />
    </>
  );
}

function useVideoTrackDrop(controls: Controls, track: SequenceTrack) {
  const magnet = useReviewTimelineMagnet({ domain: 'result' });
  const edges = useMemo(
    () => [
      0,
      controls.duration,
      controls.time,
      ...track.clips.flatMap((clip) => [clip.start, clipEnd(clip)]),
    ],
    [controls.duration, controls.time, track.clips]
  );

  const computeTime = (
    event: Pick<DragEvent<HTMLDivElement>, 'currentTarget' | 'clientX' | 'altKey'>
  ) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!(bounds.width > 0) || !(controls.duration > 0)) return 0;
    const raw = Math.max(
      0,
      Math.min(
        controls.duration,
        ((event.clientX - bounds.left) / bounds.width) * controls.duration
      )
    );

    const threshold = (SNAP_THRESHOLD_PX * controls.duration) / bounds.width;
    return magnet.point({ time: raw, candidates: edges, threshold, bypass: event.altKey }).time;
  };

  const { handlers, overlay, reset } = useTimelineMediaDrop({
    duration: controls.duration,
    blocked: controls.blocked || !!track.locked,
    computeTime,
    inspect(items) {
      const hasVisual = items.some((item) => item.kind === 'file' || item.mediaKind !== 'audio');
      if (!hasVisual) {
        return { blocked: translate('gallery.videoReview.batchDropAudioOnVideoBlocked') };
      }
      const spanDuration = items.reduce(
        (sum, item) =>
          item.kind === 'library' && item.mediaKind !== 'audio'
            ? sum + (item.mediaKind === 'image' ? STILL_CLIP_SECONDS : (item.duration ?? 0))
            : sum,
        0
      );
      return { spanDuration: spanDuration > 0 ? spanDuration : undefined };
    },
    onDrop(request) {
      dispatchTimelineDrop({ ...request, trackId: track.id });
    },
  });
  useEffect(() => {
    reset();
  }, [reset, controls.resource.session, track.id]);
  return { handlers, overlay };
}

function VideoGroup({
  controls,
  track,
  single,
  index,
  compact,
  children,
  styles,
  selectedStyleId,
}: RowProps & { controls: Controls; track: SequenceTrack; single: boolean; index: number }) {
  const nested = useContext(VideoRowsContext);
  const current = controls.track?.id === track.id;
  const trackDrop = useVideoTrackDrop(controls, track);
  // The inactive strip and its expanded audio row share a single window reader.
  const wave = useVideoWave(controls, current ? undefined : track);
  const currentControls = useRef(controls);
  useLayoutEffect(() => {
    currentControls.current = controls;
  });
  const sortable = !track.locked && !controls.blocked && controls.cuts?.mode !== 'basic';
  const identity = useMemo(
    () => ({
      id: track.id,
      single,
      readSequence: () => currentControls.current.sequence,
      activate() {
        if (currentControls.current.track?.id !== track.id)
          currentControls.current.focus.select(track.id);
      },
    }),
    [track.id, single]
  );
  const owner = useMemo(
    () => ({
      ...identity,
      current,
      ...(sortable
        ? {
            reorder: (index: number) =>
              currentControls.current.apply({ kind: 'order', trackId: track.id, index }),
          }
        : {}),
    }),
    [identity, current, sortable, track.id]
  );
  const advanced = controls.cuts?.mode !== 'basic';
  const sound = sequenceTrackHasAudio(controls.sequence, track);
  const styleLane =
    current && controls.active && advanced && (controls.focus.styleLane || !!selectedStyleId);
  const position = current && controls.active && controls.focus.positionId !== undefined;
  const activeLane = current ? controls.selectedLane : undefined;
  const activeDetail = styleLane
    ? 'style'
    : position && track.webcam?.enabled
      ? 'position'
      : nested?.order.find((row) => row === activeLane && videoDetail(row));
  const hasNested = !!nested;
  const [expanded, setExpanded] = useState(hasNested && single && advanced);
  const enteredAdvanced = useRef(advanced);
  const styleCount = track.styles.length;
  const previousCount = useRef(styleCount);
  useEffect(() => {
    const firstAdvancedEntry = !enteredAdvanced.current && advanced;
    if (firstAdvancedEntry) enteredAdvanced.current = true;
    if ((firstAdvancedEntry && hasNested && single) || styleCount > previousCount.current)
      setExpanded(true);
    previousCount.current = styleCount;
  }, [advanced, hasNested, single, styleCount]);
  useEffect(() => {
    if (activeDetail) setExpanded(true);
  }, [activeDetail]);
  const open = advanced && (expanded || !!controls.configuring);
  const label =
    track.name ??
    (track.webcam?.enabled
      ? translate('gallery.videoReview.webcam')
      : single
        ? translate('gallery.videoReview.sourceVideo')
        : translate('gallery.videoReview.sequenceTrack').replace('{number}', String(index + 1)));
  const selection = useMemo(
    () => ({
      selected: controls.active && current && !position && !styleLane,
      select: () => currentControls.current.select({ trackId: track.id }),
    }),
    [controls.active, current, position, styleLane, track.id]
  );
  const muted = track.audio.muted;
  const details = useMemo(() => {
    const common = identity;
    return new Map(
      [...lanesForVideo, 'style' as const, 'position' as const].map((detail) => {
        const output =
          detail === 'position' ||
          detail === 'style' ||
          detail === 'originalAudio' ||
          (single && !track.hiddenLanes?.includes(detail))
            ? undefined
            : {
                hidden: !!track.hiddenLanes?.includes(detail),
                disabled: !!track.locked,
                toggle: () =>
                  currentControls.current.apply({
                    kind: 'visibility',
                    trackId: track.id,
                    lane: detail,
                    visible: !!track.hiddenLanes?.includes(detail),
                  }),
              };
        const value = { ...common, detail, ...(output ? { output } : {}) };
        return [
          detail,
          {
            active: { ...value, current: true },
            inactive: { ...value, current: false },
          },
        ] as const;
      })
    );
  }, [identity, single, track.id, track.hiddenLanes, track.locked]);
  function detail(key: VideoDetail | 'style' | 'position', row: ReactNode) {
    if (!row) return null;
    const values = details.get(key)!;
    return (
      <VideoOwnerContext.Provider
        key={key}
        value={activeLane === key ? values.active : values.inactive}
      >
        <VideoOutputBlockedContext.Provider value={!!controls.blocked}>
          {row}
        </VideoOutputBlockedContext.Provider>
      </VideoOwnerContext.Provider>
    );
  }
  const lanes: (VideoDetail | 'style')[] = nested?.slot
    ? nested.order.filter(
        (row): row is VideoDetail | 'style' =>
          videoDetail(row) || (row === 'style' && !nested.stylePinned)
      )
    : ['style', ...(nested?.order.filter(videoDetail) ?? [])];
  if (controls.soundRow && !lanes.includes('originalAudio')) lanes.push('originalAudio');
  const linked = controls.soundRow ?? nested?.rows.originalAudio;
  const styleToggle = {
    enabled: !track.styleHidden,
    disabled: !!(controls.blocked || track.locked || controls.styleLocked),
    toggle: () =>
      controls.apply({
        kind: 'style-visibility',
        trackId: track.id,
        visible: !!track.styleHidden,
      }),
  };
  const styleRow = () =>
    detail(
      'style',
      <ReviewTrackRow
        track="source"
        label={
          nested?.slot === 'style' && !single
            ? translate('gallery.videoReview.overlayStyle') + ' · ' + label
            : translate('gallery.videoReview.overlayStyle')
        }
        icon={Palette}
        videoTrack={{
          selected: styleLane,
          select: () => controls.select({ trackId: track.id, styleLane: true }),
        }}
        muted={!!track.styleHidden}
        styleToggle={styleToggle}
        controls={
          <ReviewButton
            data-ui="gallery.videoReview.sequenceStyleVisibility"
            label={
              translate(
                track.styleHidden
                  ? 'gallery.videoReview.sequenceStyleShow'
                  : 'gallery.videoReview.sequenceStyleHide'
              ) +
              ' · ' +
              label
            }
            aria-pressed={!track.styleHidden}
            disabled={styleToggle.disabled}
            className={reviewTrackStatusButtonClassName}
            onClick={styleToggle.toggle}
          >
            {track.styleHidden ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
          </ReviewButton>
        }
      >
        <div
          data-review-style-lane=""
          className="relative rounded-[var(--sniptale-radius-sm)] bg-[var(--sniptale-color-surface-hover)]"
          style={{ height: reviewTrackMetrics(compact).step }}
        >
          {current ? styles : <OtherTrackStyles controls={controls} track={track} />}
        </div>
      </ReviewTrackRow>
    );
  if (nested?.slot === 'style') return advanced ? styleRow() : null;
  return (
    <>
      <VideoOwnerContext.Provider value={owner}>
        <ReviewTrackRow
          track="source"
          videoTrack={selection}
          leading={
            advanced &&
            !controls.configuring && (
              <ReviewButton
                data-review-disclosure=""
                data-ui="gallery.videoReview.sequenceExpand"
                aria-expanded={open}
                label={
                  translate(
                    open
                      ? 'gallery.videoReview.sequenceCollapse'
                      : 'gallery.videoReview.sequenceExpand'
                  ) +
                  ' · ' +
                  label
                }
                className={reviewCompactTrackButtonClassName}
                onClick={() => setExpanded(!open)}
              >
                {open ? (
                  <ChevronDown size={14} aria-hidden />
                ) : (
                  <ChevronRight size={14} aria-hidden />
                )}
              </ReviewButton>
            )
          }
          controls={
            <>
              {sound && !controls.configuring && (
                <ReviewButton
                  data-ui="gallery.videoReview.sequenceMute"
                  label={
                    translate(
                      muted
                        ? 'gallery.videoReview.sequenceUnmute'
                        : 'gallery.videoReview.sequenceMute'
                    ) +
                    ' · ' +
                    label
                  }
                  className={reviewCompactTrackButtonClassName}
                  disabled={controls.blocked || track.locked}
                  aria-pressed={muted}
                  onClick={() =>
                    controls.apply({
                      kind: 'track-audio',
                      trackId: track.id,
                      audio: { ...track.audio, muted: !muted },
                    })
                  }
                >
                  {muted ? <VolumeX size={14} aria-hidden /> : <Volume2 size={14} aria-hidden />}
                </ReviewButton>
              )}
              {advanced && <ReviewVideoTrackSettings track={track} controls={controls} />}
            </>
          }
          muted={!track.visible}
          label={label}
          icon={track.webcam?.enabled ? Video : Film}
        >
          <div className="relative" {...trackDrop.handlers}>
            {current ? (
              children
            ) : (
              <div
                data-review-clip-row=""
                data-ui="gallery.videoReview.sourceLane"
                className={
                  'relative rounded-[var(--sniptale-radius-sm)] bg-[var(--sniptale-color-surface-hover)] ' +
                  (compact ? 'h-8' : 'h-12')
                }
              >
                <ReviewSequenceClips track={track} waveform={wave} />
              </div>
            )}
            {trackDrop.overlay}
          </div>
        </ReviewTrackRow>
      </VideoOwnerContext.Provider>
      {open &&
        track.webcam?.enabled &&
        detail(
          'position',
          <ReviewTrackRow
            track="source"
            muted={!track.visible}
            label={translate('gallery.videoReview.webcamPosition')}
            icon={Move}
            videoTrack={{
              selected: position,
              select: () =>
                controls.select({
                  trackId: track.id,
                  positionId: pointAt(webcamTrack(track), controls.time)?.id ?? null,
                }),
            }}
          >
            <ReviewSequencePositionLane
              controls={controls}
              track={webcamTrack(track)}
              compact={compact}
            />
          </ReviewTrackRow>
        )}
      {open && (
        <>
          {lanes.map((lane) => {
            if (lane === 'style') return styleRow();
            if (lane !== 'originalAudio') return detail(lane, nested?.rows[lane]);
            if (!sound) return null;
            return detail(
              'originalAudio',
              current ? (
                linked
              ) : (
                <ReviewTrackRow
                  track="originalAudio"
                  label={translate('gallery.videoReview.audioOriginal')}
                  icon={AudioWaveform}
                >
                  <div
                    className="relative rounded-[var(--sniptale-radius-sm)] bg-[var(--sniptale-color-surface-hover)]"
                    data-audio-fade-owner
                    style={{ height: reviewTrackMetrics(compact).step }}
                  >
                    <VideoWave track={track} controls={controls} waveform={wave} />
                    <OriginalClipFades track={track} />
                  </div>
                </ReviewTrackRow>
              )
            );
          })}
        </>
      )}
    </>
  );
}

const noSources: ReviewSequence['sources'] = [];

/** Clip coordinates live on the result plane. The drawing tool retains the entire hit surface. */
export function ReviewSequenceClips(props: {
  track?: SequenceTrack;
  waveform?: SequenceWaveform | undefined;
}) {
  const controls = useContext(SequenceControlsContext);
  const tracks = (controls?.cuts?.sequence ?? controls?.sequence)?.tracks;
  const track =
    props.track ?? tracks?.find((item) => item.id === controls?.track?.id) ?? tracks?.[0];
  const name = useSourceNames(controls?.sequence.sources ?? noSources);
  const local = useVideoWave(controls, props.waveform ? undefined : track);
  const wave = props.waveform ?? local;
  const fades = useMemo(() => track && prepareClipFades(track), [track]);

  if (!controls || !track) return null;
  const duration = controls.duration;
  if (!(duration > 0)) return null;
  return (
    <>
      <div
        aria-hidden="true"
        data-placement-owner={track.id}
        ref={(node) => {
          if (!node) return;
          const rows = controls.focus.placementRows.current;
          rows.set(track.id, node);
          return () => {
            if (rows.get(track.id) === node) rows.delete(track.id);
          };
        }}
      />
      {controls.cuts?.mode !== 'basic' && (
        <ClipSelectionPreview controls={controls} track={track} />
      )}
      {track.clips.map((clip) =>
        clip.cut ? null : (
          <ReviewSequenceClip
            key={clip.id}
            controls={controls}
            track={track}
            clip={clip}
            name={name}
            waveform={wave}
            fades={fades?.windows.get(clip.id)}
            joinedStart={fades?.starts.get(clip.id)}
            joinedEnd={fades?.ends.get(clip.id)}
          />
        )
      )}

      {controls.cuts?.mode === 'advanced' && !controls.editing ? (
        <SequenceJoinMarkers controls={controls} track={track} />
      ) : null}
      <ReviewSequenceEditMarkers
        track={track}
        editing={controls.cuts}
        select={(clip, time) => controls.select({ trackId: track.id, clipId: clip.id }, time)}
      />
    </>
  );
}

function splitAt(controls: Controls, time: number): SequenceClip | undefined {
  const track = controls.track;
  if (!track || track.locked || controls.blocked || controls.selectedObject) return;
  return track.clips.find(
    (clip) =>
      !clip.cut &&
      controls.clip?.id === clip.id &&
      clip.start < time &&
      time < clipEnd(clip) &&
      !endsAt(clip, time)
  );
}

function Failure() {
  const label = translate('gallery.videoReview.sequenceFailed');
  return (
    <span
      role="alert"
      title={label}
      className="max-w-40 truncate px-1 text-xs text-[var(--sniptale-color-danger)]"
    >
      {label}
    </span>
  );
}

/** Only the selected clip may be split at the current playhead. */
export function ReviewSequenceSplitButton({ controls }: { controls: Controls }) {
  const [failed, setFailed] = useState(false);
  const { commands, resource } = controls;
  const label = translate('gallery.videoReview.sequenceSplit');
  const available = !!splitAt(
    controls,
    gestureTime(controls.track, controls.time, controls.focus.frameRate)
  );
  function split() {
    const context = commands.capture();
    if (!context || !sameSequenceLayout(context.document.sequence, controls.sequence)) return;
    const trackId = controls.track?.id;
    if (!trackId || context.position.resultTime === null) return;
    const time = gestureTime(controls.track, context.position.resultTime, controls.focus.frameRate);
    const clip = splitAt(controls, time);
    if (!clip) return;
    commands.admit(context, () => {
      setFailed(false);
      void resource.session
        .commitSequence(
          { kind: 'split', trackId, clipId: clip.id, time },
          { available: () => commands.isCurrent(context, 'temporal') }
        )
        .then(
          () => controls.accepted(trackId, time),
          () => setFailed(true)
        );
    });
  }
  return (
    <>
      <ReviewButton
        data-ui="gallery.videoReview.sequenceSplit"
        label={label}
        title={available ? label : translate('gallery.videoReview.sequenceSplitHint')}
        disabled={!available}
        className={reviewIconButtonClassName}
        onClick={split}
      >
        <SplitSquareHorizontal size={16} aria-hidden />
      </ReviewButton>
      {failed || controls.failed ? <Failure /> : null}
    </>
  );
}

type Insertion = {
  anchor: HTMLElement;
  sequence: ReviewSequence;
  trackId: string;
  time: number;
  newTrack: boolean;
  camera?: boolean | undefined;
  current(): boolean;
};

function insertPlacement(
  { sequence, trackId, time, newTrack }: Insertion,
  duration: number,
  mode: ClipPlacement
) {
  const track = newTrack ? undefined : sequence.tracks.find((item) => item.id === trackId);
  const plan = track && planClipPlacement(track, time, duration, mode);
  const shift = plan?.shift ?? 0;
  const conflict = !newTrack && (!plan || plan.conflict);
  const mute = newTrack && sequence.tracks.some((item) => item.clips.some((clip) => !clip.cut));
  const style =
    plan &&
    track?.styles.some(
      (item) => item.binding !== 'timeline' && item.start < plan.at && item.end > plan.at
    );
  const previous = sequenceDuration(sequence);
  const end =
    plan?.shifted.reduce(
      (latest, clip) => Math.max(latest, clipEnd(clip) + shift),
      time + duration
    ) ?? time + duration;
  return {
    track,
    plan,
    mute,
    conflict,
    ripple: shift > 0,
    style,
    extension: end > previous ? end : null,
  };
}

function InsertionConfirmation(props: {
  inline: boolean;
  mediaId: string;
  still: StillInput | undefined;
  file: File | undefined;
  filename: string;
  target: Insertion;
  preview: ReviewSequencePreview;
  busy: boolean;
  failed: boolean;
  onChange(next: Insertion): void;
  onBack(): void;
  onClose(): void;
  onConfirm(range: SequenceRange, time: number, mode: ClipPlacement): void;
}) {
  const { preview, target, busy } = props;
  const controls = useContext(SequenceControlsContext);
  const [mode, setMode] = useState<ClipPlacement>('shift');
  const { sequence, trackId } = target;
  const [requested, setRange] = useState({ start: 0, end: preview.duration });
  const position = useInsertPosition(
    sequence,
    trackId,
    target.time,
    requested,
    !!props.still,
    busy,
    props.onBack
  );
  const { time, range } = position;
  const seconds = range.end - range.start;
  if (position.limit !== undefined && mode === 'overwrite') setMode('shift');
  const effectiveMode = position.limit !== undefined || target.newTrack ? 'free' : mode;
  const placement = insertPlacement({ ...target, time }, seconds, effectiveMode);
  const syncBlocked =
    controls &&
    placement.plan &&
    previewSync(controls, new Set([trackId]), [placement.plan])?.blocked;
  const replacing = effectiveMode === 'overwrite' && !!placement.plan?.occupied.length;
  const fresh = useRef(crypto.randomUUID());
  const label = translate(
    replacing ? 'gallery.videoReview.placeOverwrite' : 'gallery.videoReview.insertAction'
  );
  const duration = formatPreciseTime(seconds);
  const choices = sequence.tracks.map((track, i) => ({
    value: track.id,
    disabled: track.locked,
    label:
      track.name ??
      translate('gallery.videoReview.sequenceTrack').replace('{number}', String(i + 1)),
  }));
  const newId = target.newTrack ? trackId : fresh.current;
  return (
    <>
      {!props.inline && (
        <ProductModalHeader
          compact
          title={label}
          actions={
            <ProductActionButton
              autoFocus
              tone="secondary"
              compact
              disabled={busy}
              onClick={props.onBack}
            >
              {translate('gallery.videoReview.startBack')}
            </ProductActionButton>
          }
        />
      )}
      <ProductModalBody
        compact
        className="review-insert-settings min-h-0 flex-1 overflow-y-auto text-sm"
      >
        <h3 className="review-insert-title shrink-0 truncate font-medium" title={props.filename}>
          {mediaDisplayName(props.filename)}
        </h3>
        {position.marker}
        {placement.plan && controls && (
          <PlacementFootprint plan={placement.plan} controls={controls} />
        )}
        <SequenceInsertPreview
          mediaId={props.mediaId}
          still={props.still}
          file={props.file}
          duration={preview.duration}
          range={range}
          disabled={busy}
          limit={position.limit}
          trimTargets={position.trimTargets}
          onChange={setRange}
          onBack={props.onBack}
          destination={
            <>
              <div className="review-insert-pickers">
                <ProductSelect
                  controlSize="sm"
                  aria-label={translate('gallery.videoReview.sequenceDestination')}
                  value={trackId}
                  disabled={busy}
                  options={[
                    ...choices,
                    { value: newId, label: translate('gallery.videoReview.sequenceNewTrack') },
                  ]}
                  onChange={(id) => {
                    setMode('shift');
                    position.changeTrack();
                    props.onChange({
                      ...target,
                      trackId: id,
                      newTrack: id === newId,
                      camera: id === newId && (target.camera ?? preview.role === 'camera'),
                    });
                  }}
                />
                {position.select}
              </div>
              <div className="review-insert-actions">
                <ProductActionButton
                  compact
                  tone="secondary"
                  disabled={busy}
                  onClick={props.onClose}
                >
                  {translate('common.actions.cancel')}
                </ProductActionButton>
                <ProductActionButton
                  compact
                  data-ui="gallery.videoReview.sequenceConfirm"
                  disabled={busy || placement.conflict || !!syncBlocked}
                  onClick={() => props.onConfirm(range, time, effectiveMode)}
                >
                  {label}
                </ProductActionButton>
              </div>
            </>
          }
        />
        {(position.select || !props.still || position.limit !== undefined) && (
          <div className="review-insert-summary tabular-nums">
            {position.select && (
              <>
                <span>{translate('gallery.videoReview.insertWhere')}</span>
                <strong>{formatPreciseTime(time)}</strong>
              </>
            )}
            {(!props.still || position.limit !== undefined) && (
              <>
                <span>{translate('gallery.app.facetTitle.duration')}</span>
                <strong>{duration}</strong>
              </>
            )}
          </div>
        )}
        {!target.newTrack && position.limit === undefined && (
          <PlacementField disabled={busy} value={mode} onChange={setMode} />
        )}
        {target.newTrack ? (
          <div className="review-insert-option">
            <ToggleField
              presentation="segments"
              label={translate('gallery.videoReview.presenterRole')}
              allowSwitchFallback={false}
              value={target.camera ?? preview.role === 'camera'}
              disabled={busy}
              onChange={(camera) => props.onChange({ ...target, camera })}
            />
          </div>
        ) : null}
        <div className="review-insert-notes">
          {syncBlocked && controls ? (
            <p role="alert">{syncMessage(controls, syncBlocked)}</p>
          ) : placement.conflict ? (
            <p role="alert">
              {placement.plan && controls
                ? (() => {
                    const info = conflictInfo(controls, placement.plan);
                    return [
                      info.title,
                      info.detail,
                      info.shift,
                      info.overwrite && translate('gallery.videoReview.placeOverwrite'),
                    ]
                      .filter(Boolean)
                      .join(' · ');
                  })()
                : translate('gallery.videoReview.sequenceInsertConflict')}
            </p>
          ) : (
            <>
              {position.limit !== undefined && !props.still && range.end < requested.end && (
                <p>{translate('gallery.videoReview.insertShortened')}</p>
              )}
              {preview.hasAudio && (placement.mute || placement.track?.audio.muted) && (
                <p>{translate('gallery.videoReview.muteSound')}</p>
              )}
              {placement.plan && (
                <p aria-live="polite">
                  {placementSummary(placement.plan)} · {formatPreciseTime(time)} –{' '}
                  {formatPreciseTime(time + seconds)}
                </p>
              )}
              {replacing && <p>{translate('gallery.videoReview.overwriteHint')}</p>}
              {placement.plan && (!!placement.plan.occupied.length || placement.ripple) && (
                <LinkedScope
                  compact
                  heading={translate(
                    placement.ripple
                      ? 'gallery.videoReview.shiftLinks'
                      : 'gallery.videoReview.replaceLinks'
                  )}
                  ripple={placement.ripple ? { trackId, from: placement.plan.at } : undefined}
                  clips={placement.ripple ? placement.plan.shifted : placement.plan.occupied}
                  range={{ start: time, end: placement.ripple ? Infinity : time + seconds }}
                />
              )}
              {placement.style && placement.ripple ? (
                <p>{translate('gallery.videoReview.sequenceStyleContinues')}</p>
              ) : null}
              {placement.extension ? (
                <p>
                  {translate('gallery.videoReview.sequenceEnd').replace(
                    '{time}',
                    formatPreciseTime(placement.extension)
                  )}
                </p>
              ) : null}
              {position.select && <p>{translate('gallery.videoReview.insertMoveHint')}</p>}
            </>
          )}
          {props.failed ? (
            <p role="alert">{translate('gallery.videoReview.sequenceFailed')}</p>
          ) : null}
        </div>
      </ProductModalBody>
    </>
  );
}

/** The same video picker supplies the empty workspace and the mounted timeline. */
export function ReviewSequenceInsertButton({
  show = true,
  resource,
  controls,
  disabled,
}: {
  resource: Controls['resource'];
  show?: boolean;
  controls?: Controls;
  disabled?: boolean;
}) {
  const [picker, setPicker] = useState<Insertion | null>(null);
  const connection = useContext(ReviewPresentationContext);
  const [chosen, setChosen] = useState<{
    mediaId: string;
    preview?: ReviewSequencePreview;
    still?: StillInput;
    filename?: string;
    savedId?: string;
    file?: File | undefined;
  } | null>(null);
  const [batch, setBatch] = useState<{
    entries: BatchEntry[];
    processing: boolean;
    committing: boolean;
    commitFailed: boolean;
    defaultAudioLane: BatchAudioLane;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const batchRequest = useRef<AbortController | null>(null);
  const batchEntriesRef = useRef<BatchEntry[]>([]);
  const resolveAnchor = () =>
    document.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sequenceInsert"]') ??
    document.body;
  useEffect(() => {
    batchEntriesRef.current = batch?.entries ?? [];
  }, [batch]);
  useEffect(
    () => () => {
      request.current?.abort();
      batchRequest.current?.abort();
    },
    [resource.session]
  );
  useImperativeHandle(
    controls?.openInsert,
    () => (anchor: HTMLElement, trackId: string, camera?: boolean) => {
      if (
        !disabled &&
        !busy &&
        !picker &&
        controls?.track?.id === trackId &&
        (camera || !controls.track.locked)
      )
        open(anchor, !!camera, camera);
    }
  );
  function open(anchor: HTMLElement, newTrack: boolean, camera?: boolean) {
    setFailed(false);
    setChosen(null);
    const read = () => resource.session.getSnapshot().document.sequence;
    const sequence = read();
    if (!sequence) return;
    const existing = controls?.track ?? sequence.tracks.find((track) => !track.locked);
    const create = newTrack || !existing;
    const trackId = create ? crypto.randomUUID() : existing.id;
    if (!controls) {
      setPicker({
        anchor,
        trackId,
        time: 0,
        newTrack: create,
        sequence,
        current: () => sameReviewValue(sequence, read()),
      });
      return;
    }
    const { commands } = controls;
    const context = commands.capture();
    if (!context || !sameSequenceLayout(context.document.sequence, controls.sequence)) return;
    if (context.position.resultTime === null) return;
    const time = gestureTime(existing, context.position.resultTime, controls.focus.frameRate);
    commands.admit(context, () =>
      setPicker({
        anchor,
        trackId,
        time,
        newTrack: create,
        sequence,
        ...(camera ? { camera } : {}),
        current: () => commands.isCurrent(context, 'temporal'),
      })
    );
  }
  function back() {
    if ((busy && chosen?.preview) || batch?.committing) return;
    request.current?.abort();
    request.current = null;
    batchRequest.current?.abort();
    batchRequest.current = null;
    setBusy(false);
    setChosen(null);
    setBatch(null);
    setFailed(false);
  }
  function close() {
    if ((busy && chosen?.preview) || batch?.committing) return;
    back();
    setPicker(null);
  }

  function makeBatchAdmission(target: Insertion, signal: AbortSignal) {
    const media = resource.sequenceMedia;
    return {
      signal,
      available: target.current,
      ...(media ? { prepareInsert: media.prepareInsert } : {}),
    };
  }

  function buildTarget(
    anchor: HTMLElement,
    requestedTrackId?: string,
    requestedTime?: number
  ): Insertion | null {
    const read = () => resource.session.getSnapshot().document.sequence;
    const sequence = read();
    if (!sequence) return null;
    const matched = requestedTrackId
      ? sequence.tracks.find((track) => track.id === requestedTrackId && !track.locked)
      : undefined;
    if (requestedTrackId && !matched) return null;
    const existing =
      matched ??
      (controls?.track?.locked ? undefined : controls?.track) ??
      sequence.tracks.find((track) => !track.locked);
    const create = !existing;
    const trackId = create ? crypto.randomUUID() : existing.id;
    if (!controls) {
      return {
        anchor,
        trackId,
        time: requestedTime ?? 0,
        newTrack: create,
        sequence,
        current: () => sameReviewValue(sequence, read()),
      };
    }
    const { commands } = controls;
    const context = commands.capture();
    if (!context || !sameSequenceLayout(context.document.sequence, controls.sequence)) return null;
    const baseTime = requestedTime ?? context.position.resultTime ?? controls.time;
    const time = gestureTime(existing, baseTime, controls.focus.frameRate);
    return {
      anchor,
      trackId,
      time,
      newTrack: create,
      sequence,
      current: () => commands.isCurrent(context, 'temporal'),
    };
  }

  async function runBatchQueue(
    initialEntries: BatchEntry[],
    target: Insertion,
    defaultAudioLane: BatchAudioLane
  ) {
    batchRequest.current?.abort();
    const controller = new AbortController();
    batchRequest.current = controller;
    const { signal } = controller;
    let working = [...initialEntries];
    batchEntriesRef.current = working;
    setBatch({
      entries: working,
      processing: true,
      committing: false,
      commitFailed: false,
      defaultAudioLane,
    });
    const deps = {
      connection,
      previewSequenceInsert: resource.session.previewSequenceInsert,
      admission: makeBatchAdmission(target, signal),
    };
    try {
      for (let index = 0; index < working.length; index++) {
        if (signal.aborted || !target.current()) break;
        const current = working[index];
        if (!current || current.status !== 'queued') continue;
        working = working.map((item) =>
          item.id === current.id ? { ...item, status: 'processing' } : item
        );
        batchEntriesRef.current = working;
        setBatch((state) => (state ? { ...state, entries: working } : state));
        const updated = await prepareBatchEntry(current, working, deps);
        if (signal.aborted || !target.current()) break;
        working = working.map((item) => (item.id === updated.id ? updated : item));
        batchEntriesRef.current = working;
        setBatch((state) => (state ? { ...state, entries: working } : state));
      }
    } catch {
      // Aborted or stale; leave state cleanup to finally.
    } finally {
      if (batchRequest.current === controller) {
        batchRequest.current = null;
        if (!signal.aborted) {
          setBatch((state) => (state ? { ...state, processing: false } : state));
        }
      }
    }
  }

  function startBatch(
    inputs: readonly BatchSourceInput[],
    target: Insertion,
    defaultAudioLane: BatchAudioLane = 'music'
  ) {
    if (!inputs.length) return;
    setFailed(false);
    setChosen(null);
    setPicker(target);
    const entries = createBatchEntries(inputs, defaultAudioLane);
    void runBatchQueue(entries, target, defaultAudioLane);
  }

  async function updateSingleBatchEntry(
    id: string,
    target: Insertion,
    options: { copy?: boolean; existingId?: string } = {}
  ) {
    const existing = batchEntriesRef.current.find((entry) => entry.id === id);
    if (!existing) return;
    const controller = new AbortController();
    batchRequest.current?.abort();
    batchRequest.current = controller;
    const { signal } = controller;
    const nextAttempt: BatchEntry = options.copy
      ? { ...existing, attemptId: crypto.randomUUID(), status: 'processing', error: undefined }
      : { ...existing, status: 'processing', error: undefined };
    const working = batchEntriesRef.current.map((entry) => (entry.id === id ? nextAttempt : entry));
    batchEntriesRef.current = working;
    setBatch((state) => (state ? { ...state, entries: working, processing: true } : state));
    try {
      const updated = await prepareBatchEntry(
        nextAttempt,
        working,
        {
          connection,
          previewSequenceInsert: resource.session.previewSequenceInsert,
          admission: makeBatchAdmission(target, signal),
        },
        options
      );
      if (signal.aborted || !target.current()) return;
      const next = batchEntriesRef.current.map((entry) => (entry.id === id ? updated : entry));
      batchEntriesRef.current = next;
      setBatch((state) => (state ? { ...state, entries: next, processing: false } : state));
    } catch {
      if (!signal.aborted) {
        setBatch((state) => (state ? { ...state, processing: false } : state));
      }
    } finally {
      if (batchRequest.current === controller) batchRequest.current = null;
    }
  }

  function handleResolveBatchDuplicate(id: string, resolution: BatchDuplicateResolution) {
    if (!picker) return;
    if (resolution === 'skip') {
      const next = batchEntriesRef.current.map((entry) =>
        entry.id === id ? { ...entry, status: 'skipped' as const, duplicate: undefined } : entry
      );
      batchEntriesRef.current = next;
      setBatch((state) => (state ? { ...state, entries: next } : state));
      return;
    }
    const entry = batchEntriesRef.current.find((item) => item.id === id);
    if (!entry) return;
    if (resolution === 'existing' && entry.duplicate?.existingId) {
      void updateSingleBatchEntry(id, picker, { existingId: entry.duplicate.existingId });
      return;
    }
    void updateSingleBatchEntry(id, picker, { copy: true });
  }

  async function commitBatch(target: Insertion, plan: BatchPlacementPlan, time: number) {
    if (batchRequest.current || request.current) return;
    const controller = new AbortController();
    batchRequest.current = controller;
    setBatch((state) => (state ? { ...state, committing: true, commitFailed: false } : state));
    try {
      if (!target.current()) throw new Error('stale');
      const admission = makeBatchAdmission(target, controller.signal);
      const version = batchEntriesRef.current.find(
        (entry) => entry.status === 'ready' && entry.preview?.version
      )?.preview?.version;
      const command: SequenceBatchCommand = {
        kind: 'insert-batch',
        items: plan.visualItems,
        audio: plan.audioItems,
      };
      await resource.session.commitSequence(command, { ...admission, version });
      if (controller.signal.aborted) return;
      const remaining = batchEntriesRef.current.filter(
        (entry) => entry.status === 'error' || entry.status === 'duplicate'
      );
      if (remaining.length > 0) {
        batchEntriesRef.current = remaining;
        const sequence = resource.session.getSnapshot().document.sequence;
        if (sequence) {
          setPicker({
            ...target,
            sequence,
            newTrack: !sequence.tracks.some((track) => track.id === target.trackId),
            current: () =>
              sameReviewValue(sequence, resource.session.getSnapshot().document.sequence),
          });
        }
        setBatch((state) =>
          state ? { ...state, entries: remaining, committing: false, commitFailed: false } : state
        );
      } else {
        setPicker(null);
        setBatch(null);
      }
      if (plan.visualItems.length > 0) {
        controls?.accepted(target.trackId, time);
      }
      if (controls && controls.time !== time) controls.seek(time);
    } catch {
      if (!controller.signal.aborted) {
        setBatch((state) => (state ? { ...state, committing: false, commitFailed: true } : state));
      }
    } finally {
      if (batchRequest.current === controller) batchRequest.current = null;
    }
  }

  const startPending = useEffectEvent(() => {
    if (disabled || !peekPendingStartBatchFiles().length) return;
    const anchor = resolveAnchor();
    const target = buildTarget(anchor, undefined, controls?.duration);
    if (!target) return;
    const pending = consumePendingStartBatchFiles();
    startBatch(
      pending.map((file) => ({ kind: 'file', file })),
      target
    );
  });
  useEffect(() => {
    startPending();
  }, [resource.session, disabled, controls?.duration]);

  const onTimelineDrop = useEffectEvent((drop: TimelineDropRequest) => {
    if (disabled) return;
    const anchor = resolveAnchor();
    const target = buildTarget(anchor, drop.trackId, drop.time);
    if (!target) return;
    const audioLane = drop.audioLane ?? 'music';
    if (drop.kind === 'files') {
      startBatch(
        drop.files.map((file) => ({ kind: 'file', file })),
        target,
        audioLane
      );
      return;
    }
    if (
      drop.items.length === 1 &&
      drop.items[0]?.kind === 'library' &&
      drop.items[0].mediaKind === 'video'
    ) {
      const only = drop.items[0];
      const track = target.sequence.tracks.find((row) => row.id === target.trackId);
      const estDuration = only.duration ?? 0;
      const freePlan =
        track && estDuration > 0
          ? planClipPlacement(track, target.time, estDuration, 'free')
          : undefined;
      if (freePlan && !freePlan.conflict) {
        void (async () => {
          const controller = new AbortController();
          const admission = makeBatchAdmission(target, controller.signal);
          try {
            const mediaId = only.choice
              ? await preparePickerMedia(only.choice, controller.signal)
              : only.mediaId;
            const preview = await resource.session.previewSequenceInsert(mediaId, admission);
            const verified = planClipPlacement(track!, target.time, preview.duration, 'free');
            if (verified.conflict) {
              startBatch(drop.items, target, audioLane);
              return;
            }
            await resource.session.commitSequence(
              {
                kind: 'insert',
                trackId: target.trackId,
                mediaId,
                time: target.time,
                newTrack: target.newTrack,
                ripple: false,
                mute: false,
                expected: { id: preview.id, duration: preview.duration },
              },
              { ...admission, version: preview.version }
            );
            controls?.accepted(target.trackId, target.time);
            if (controls && controls.time !== target.time) controls.seek(target.time);
          } catch {
            startBatch(drop.items, target, audioLane);
          }
        })();
        return;
      }
    }
    startBatch(drop.items, target, audioLane);
  });
  useEffect(() => subscribeTimelineDrop((drop) => onTimelineDrop(drop)), [resource.session]);
  async function insert(
    target: Insertion,
    mediaId: string,
    preview?: ReviewSequencePreview,
    insertRange?: SequenceRange,
    file?: File,
    mode: ClipPlacement = 'shift'
  ) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailed(false);
    if (!preview) setChosen({ mediaId, file });
    try {
      if (!target.current()) throw new Error('stale');
      const { trackId, time, newTrack } = target;
      const media = resource.sequenceMedia;
      const admission = {
        signal: controller.signal,
        available: target.current,
        ...(media ? { prepareInsert: media.prepareInsert } : {}),
      };
      if (!preview) {
        const approved = await resource.session.previewSequenceInsert(mediaId, admission);
        if (!controller.signal.aborted) setChosen({ mediaId, file, preview: approved });
        return;
      }
      const still = chosen?.still;
      if (still) {
        const id =
          chosen.savedId ??
          (connection
            ? await connection.importVideo?.(still, false, controller.signal)
            : await importSequenceImage(still, controller.signal));
        controller.signal.throwIfAborted();
        if (!id || !target.current()) throw Error('stale');
        setChosen({ ...chosen, savedId: id });
        mediaId = id;
        preview = await resource.session.previewSequenceInsert(id, admission);
      }
      const { ripple, mute, conflict, plan } = insertPlacement(
        target,
        insertRange ? insertRange.end - insertRange.start : preview.duration,
        mode
      );
      if (conflict) throw new RangeError('occupied-clip');
      const expected = { id: preview.id, duration: preview.duration };
      await resource.session.commitSequence(
        {
          kind: 'insert',
          ...(mode === 'overwrite' && plan?.occupied.length && { overwrite: true as const }),
          ...(insertRange &&
            (still || insertRange.start !== 0 || insertRange.end !== preview.duration) && {
              insertRange,
            }),
          ...(still && { still: true as const }),
          trackId,
          mediaId,
          ...(ripple && controls?.focus.sync.length && { sync: controls.focus.sync }),
          time,
          newTrack,
          ripple,
          mute,
          expected,
          ...(newTrack && (target.camera ?? preview.role === 'camera') ? { camera: true } : {}),
        },
        { ...admission, version: preview.version }
      );
      if (!controller.signal.aborted) {
        setPicker(null);
        setChosen(null);
        controls?.accepted(trackId, time);
        if (controls && controls.time !== time) controls.seek(time);
      }
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  const label = translate('gallery.videoReview.sequenceInsert');
  return (
    <>
      {show && (
        <ReviewButton
          trackTool={!!controls}
          data-ui="gallery.videoReview.sequenceInsert"
          label={label}
          toolbarLabel={controls ? label : undefined}
          toolbarPriority={9}
          title={controls ? translate('gallery.videoReview.sequenceInsertHint') : label}
          className={controls ? reviewIconButtonClassName : reviewTextButtonClassName}
          disabled={disabled || busy || controls?.track?.locked}
          onClick={(event) => (picker ? close() : open(event.currentTarget, false))}
        >
          <Video size={16} aria-hidden />
          {!controls ? <span>{label}</span> : null}
        </ReviewButton>
      )}
      {picker ? (
        <ReviewPresentationLibrary
          anchor={picker.anchor}
          kind="sequence"
          inspectorTitle={controls ? translate('gallery.app.library') : undefined}
          busy={busy || !!batch?.committing}
          onBatchFiles={
            picker.camera
              ? undefined
              : (files) =>
                  startBatch(
                    files.map((file) => ({ kind: 'file', file })),
                    picker
                  )
          }
          onBatchSelect={picker.camera ? undefined : (items) => startBatch(items, picker)}
          onStill={
            picker.camera
              ? undefined
              : (still, filename) => {
                  if (request.current) return;
                  setFailed(false);
                  setChosen({
                    mediaId: '',
                    still,
                    filename,
                    preview: {
                      id: '',
                      duration: STILL_CLIP_SECONDS,
                      hasAudio: false,
                      width: 0,
                      height: 0,
                    },
                  });
                }
          }
          prepareInsert
          onSelect={(id, file) => void insert(picker, id, undefined, undefined, file)}
          onClose={close}
          selection={
            batch
              ? {
                  id: '__batch__',
                  filename: '',
                  back,
                  confirming: batch.committing,
                  render: (_item, inline = false) => (
                    <SequenceBatchPanel
                      inline={inline}
                      entries={batch.entries}
                      target={picker}
                      processing={batch.processing}
                      committing={batch.committing}
                      commitFailed={batch.commitFailed}
                      basicMode={controls?.cuts?.mode === 'basic'}
                      onChangeTarget={(next) => setPicker({ ...picker, ...next })}
                      onMove={(from, to) => {
                        const next = moveBatchEntry(batchEntriesRef.current, from, to);
                        batchEntriesRef.current = next;
                        setBatch((state) => (state ? { ...state, entries: next } : state));
                      }}
                      onRemove={(id) => {
                        const next = removeBatchEntry(batchEntriesRef.current, id);
                        batchEntriesRef.current = next;
                        if (next.length === 0) back();
                        else setBatch((state) => (state ? { ...state, entries: next } : state));
                      }}
                      onDurationChange={(id, duration) => {
                        const next = updateBatchEntryDuration(
                          batchEntriesRef.current,
                          id,
                          duration
                        );
                        batchEntriesRef.current = next;
                        setBatch((state) => (state ? { ...state, entries: next } : state));
                      }}
                      onAudioLaneChange={(id, lane) => {
                        const next = updateBatchEntryAudioLane(batchEntriesRef.current, id, lane);
                        batchEntriesRef.current = next;
                        setBatch((state) => (state ? { ...state, entries: next } : state));
                      }}
                      onResolveDuplicate={handleResolveBatchDuplicate}
                      onRetry={(id) => void updateSingleBatchEntry(id, picker)}
                      onBack={back}
                      onClose={close}
                      onConfirm={(plan, time) => void commitBatch({ ...picker, time }, plan, time)}
                    />
                  ),
                }
              : chosen
                ? {
                    id: chosen.mediaId,
                    filename: chosen.filename,
                    back,
                    confirming: busy && !!chosen.preview,
                    render: (item, inline = false) =>
                      chosen.preview ? (
                        <InsertionConfirmation
                          inline={inline}
                          mediaId={chosen.mediaId}
                          still={chosen.still}
                          file={chosen.file}
                          filename={item.filename}
                          target={picker}
                          preview={chosen.preview}
                          busy={busy}
                          failed={failed}
                          onChange={setPicker}
                          onBack={back}
                          onClose={close}
                          onConfirm={(range, time, mode) =>
                            void insert(
                              { ...picker, time },
                              chosen.mediaId,
                              chosen.preview,
                              range,
                              undefined,
                              mode
                            )
                          }
                        />
                      ) : (
                        <div className="review-insert-settings min-h-0 flex-1 overflow-y-auto text-sm">
                          <h3
                            className="review-insert-title shrink-0 truncate font-medium"
                            title={item.filename}
                          >
                            {item.filename}
                          </h3>
                          {failed ? (
                            <p role="alert" className="review-inspector-notice">
                              {translate('gallery.videoReview.sequenceFailed')}
                            </p>
                          ) : (
                            <p role="status" className="review-inspector-notice">
                              {translate('common.states.loading')}
                            </p>
                          )}
                          <div className="flex items-center gap-2">
                            {failed ? (
                              <ProductActionButton
                                compact
                                onClick={() =>
                                  void insert(
                                    picker,
                                    chosen.mediaId,
                                    undefined,
                                    undefined,
                                    chosen.file
                                  )
                                }
                              >
                                {translate('settings.editor.backgrounds.retry')}
                              </ProductActionButton>
                            ) : null}
                            <ProductActionButton compact tone="secondary" onClick={close}>
                              {translate('common.actions.cancel')}
                            </ProductActionButton>
                          </div>
                        </div>
                      ),
                  }
                : undefined
          }
        />
      ) : null}
      {failed && !picker ? <Failure /> : null}
    </>
  );
}
