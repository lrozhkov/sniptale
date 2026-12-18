import { reviewTimelineHint } from './timeline-hints';
import { useReviewTimelineSnap, type ReviewTimelineSnap } from './timeline-magnets';
import { reviewMusicRoles } from '../../features/video/review/advanced/types';
import { ReviewTrackVisibilityButton, useReviewMusicSplit } from './track-row';
import { reviewTrackMetrics, ReviewTrackRow, ReviewTrackCuts } from './track-row';
import {
  createReviewTimelineDragIntent,
  updateReviewRangeDrag,
  useReviewGestureCancellation,
  type ReviewTimelineDragIntent,
} from './timeline-drag';
import { useReviewResizeBoundary } from './timeline-resize-guide';
import { retimeReviewVoiceover } from '../../features/video/review/voiceover-timing';
import {
  deferReviewGesture,
  runReviewBeforeAction,
  useCommittedReviewAudioCommands,
  type ReviewBeforeAction,
} from './note-transitions';
import { reviewTimelineItemTone, reviewTimelineResizeHandleClassName } from './controls';
import { ReviewOriginalAudioTrack } from './original-audio-track';
import type { ReviewAnchor, ReviewEdit } from '../../features/video/review/types';
import type { useReviewAudio } from './use-review-audio';
import {
  isReviewVoiceoverCut,
  projectReviewVoiceover,
  reviewAudioClipResultRange,
  reviewVoiceoverCrossingFreezes,
  reviewVoiceoverPlaybackDuration,
  reviewVoiceoverRange,
  reviewVoiceoverOffset,
  reviewVoiceoverSourceAtResultEnd,
} from '../../features/video/review/voiceover-edits';
import {
  reviewSegmentAtResult,
  type ReviewTimeSegment,
} from '../../features/video/review/timeline';
import {
  memo,
  useCallback,
  useMemo,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import { Volume2, VolumeX, AudioLines, Music, Trees, Zap } from 'lucide-react';
import { translate, useAppLocale } from '../../platform/i18n';
import type {
  QuickEditAudioClip,
  QuickEditAudioState,
  QuickEditOriginalAudio,
} from '../../features/video/review/advanced/types';
import {
  moveQuickEditAudioClip,
  trimQuickEditAudioClip,
} from '../../features/video/review/advanced/audio';
import { reviewTrackStatusButtonClassName } from './controls';
import {
  reviewAudioClipRows,
  reviewTimelinePointerSource,
  type ReviewTrackProjection,
} from './track-projection';
import { ReviewAudioWaveform } from './audio-waveform';
import type { ReviewWaveform } from '../../workflows/video-review/waveform';
import { SNAP_THRESHOLD_PX } from '../../features/video/review/snap';
import {
  editHeldAudioPlacement,
  editIndependentHeldAudioPlacement,
  heldAudioDisplayRange,
  heldAudioPhaseAtDisplay,
} from '../../features/video/review/held-audio-edit';
import type { ReviewAudioLane, ReviewAudioAsset } from './use-review-audio';

function audioLaneHoldPolicy(lane: ReviewAudioLane): 'fill' | 'continue' {
  return lane === 'music' ? 'fill' : 'continue';
}

interface AudioClipDisplayBounds {
  start: number;
  end: number;
  snapStart?: number;
  snapEnd?: number;
}

/** Computes one clip's display fraction [start, end] using its actual clock and Freeze policy. */
function resolveAudioClipDisplayBounds(args: {
  lane: ReviewAudioLane;
  clip: QuickEditAudioClip;
  cutSuppressed: boolean;
  resultProjection?: ReviewTrackProjection | undefined;
  anchoredProjection?: ReviewTrackProjection | undefined;
  voiceoverSegments?: QuickEditAudioState['voiceoverSegments'] | undefined;
  duration: number;
}): AudioClipDisplayBounds {
  const shownRange = reviewVoiceoverRange(args.clip);
  const display = args.resultProjection?.display;
  const audioTimeline = args.resultProjection?.audioTimeline;
  const independent =
    audioTimeline && reviewAudioClipResultRange(args.clip, audioTimeline, args.lane);
  if (display && independent)
    return {
      start: display.resultToDisplay(independent.start) / display.duration,
      end: display.resultToDisplay(independent.end, 'end') / display.duration,
    };
  const visualAnchor = args.clip.freezePlacement;
  if (display && visualAnchor) {
    const { start, end } = heldAudioDisplayRange(visualAnchor, display);
    return {
      start: start / display.duration,
      end: end / display.duration,
      snapStart: display.displayToSource(start),
      snapEnd: display.displayToSource(end),
    };
  }
  const isAnchored = Boolean(args.clip.sourceAnchor && args.voiceoverSegments);
  const projection = isAnchored ? args.anchoredProjection : args.resultProjection;
  if (
    args.lane === 'voiceover' &&
    isAnchored &&
    args.resultProjection &&
    args.anchoredProjection &&
    args.voiceoverSegments
  ) {
    const crossing = reviewVoiceoverCrossingFreezes(
      args.clip.sourceAnchor!,
      args.voiceoverSegments
    );
    if (crossing.length > 0) {
      if (!args.cutSuppressed) {
        const slices = projectReviewVoiceover(
          [args.clip],
          args.voiceoverSegments,
          audioLaneHoldPolicy(args.lane)
        );
        if (slices.length > 0) {
          const first = slices[0]!;
          const last = slices.at(-1)!;
          const resultStart = first.timelineStart;
          const resultEnd = last.timelineStart + last.duration;
          return {
            start: args.resultProjection.position(resultStart),
            end: args.resultProjection.position(resultEnd, 'end'),
            snapStart: args.resultProjection.source(resultStart),
            snapEnd: args.resultProjection.source(resultEnd, 'end'),
          };
        }
      }
      const start = args.anchoredProjection.position(shownRange.start);
      const rawEnd = args.anchoredProjection.position(shownRange.end, 'end');
      const freezeWidth = crossing.reduce((sum, hold) => {
        const part = args.anchoredProjection!.display.parts.find(
          (entry) => entry.segment.kind === 'freeze' && entry.segment.freezeId === hold.freezeId
        );
        return sum + (part ? part.end - part.start : hold.resultEnd - hold.resultStart);
      }, 0);
      const end = Math.max(start, rawEnd - freezeWidth / args.anchoredProjection.display.duration);
      return {
        start,
        end,
        snapStart: shownRange.start,
        snapEnd: args.anchoredProjection.display.displayToSource(
          end * args.anchoredProjection.display.duration
        ),
      };
    }
  }
  return {
    start: projection?.position(shownRange.start) ?? shownRange.start / args.duration,
    end: projection?.position(shownRange.end, 'end') ?? shownRange.end / args.duration,
  };
}

/** Inverts the cut-suppressed painted end clock, excluding crossing Freezes subtracted at paint. */
function invertCutSuppressedVoiceoverDisplayEnd(
  clip: QuickEditAudioClip,
  voiceoverSegments: NonNullable<QuickEditAudioState['voiceoverSegments']>,
  display: ReviewTrackProjection['display'],
  rangeStart: number,
  startDisplay: number,
  snappedDisplay: number
): number {
  if (snappedDisplay < startDisplay) return display.displayToSource(snappedDisplay);
  const crossingIds = new Set(
    reviewVoiceoverCrossingFreezes(clip.sourceAnchor!, voiceoverSegments).map(
      (hold) => hold.freezeId
    )
  );
  let cursor = startDisplay;
  for (const part of display.parts) {
    if (part.segment.kind === 'freeze') {
      if (part.segment.sourceStart < rangeStart || crossingIds.has(part.segment.freezeId)) continue;
      const next = cursor + (part.end - part.start);
      if (snappedDisplay <= next) return part.segment.sourceStart;
      cursor = next;
      continue;
    }
    if (part.segment.sourceEnd <= rangeStart) continue;
    const segStart = Math.max(rangeStart, part.segment.sourceStart);
    const segSpan = part.segment.sourceEnd - part.segment.sourceStart;
    const width =
      segSpan > 0 ? ((part.segment.sourceEnd - segStart) / segSpan) * (part.end - part.start) : 0;
    const next = cursor + width;
    if (snappedDisplay <= next) {
      return width > 0
        ? segStart + ((snappedDisplay - cursor) / width) * (part.segment.sourceEnd - segStart)
        : segStart;
    }
    cursor = next;
  }
  return (display.parts.at(-1)?.segment.sourceEnd ?? rangeStart) + (snappedDisplay - cursor);
}

/** A drag carries files when the payload list or the Files type is present. */
function dragHasFiles(event: DragEvent<HTMLElement>) {
  return (
    event.dataTransfer.files.length > 0 || Array.from(event.dataTransfer.types).includes('Files')
  );
}

interface AudioDragState {
  original: QuickEditAudioClip;
  admission: ReturnType<typeof deferReviewGesture>;
  lane: ReviewAudioLane;
  edge: 'start' | 'end' | 'move';
  x: number;
  sourceAtPointer: number;
  width: number;
  moved: boolean;
  dragIntent: ReviewTimelineDragIntent;
  pointerId: number;
  node: HTMLDivElement;
}

const LANES: Array<{
  key: ReviewAudioLane;
  label: 'gallery.videoReview.audioVoiceover' | 'gallery.videoReview.musicTrackName';
}> = [
  { key: 'voiceover', label: 'gallery.videoReview.audioVoiceover' },
  { key: 'music', label: 'gallery.videoReview.musicTrackName' },
];

type ReviewAudioTimelineProps = {
  compact?: boolean | undefined;
  beforeAction?: ReviewBeforeAction | undefined;
  duration: number;
  projection?: ReviewTrackProjection | undefined;
  snapTimes?: readonly number[] | undefined;
  waveforms?: ReadonlyMap<string, ReviewWaveform> | undefined;
  assets?: ReadonlyMap<string, ReviewAudioAsset> | undefined;
  selectedId: string | null;
  busy: boolean;
  onSelect(id: string | null): void;
  onPlaceHeldClip?: ((lane: ReviewAudioLane, clip: QuickEditAudioClip) => void) | undefined;
  onMoveClip(lane: ReviewAudioLane, id: string, timelineStart: number): void;
  onTrimClip(
    lane: ReviewAudioLane,
    id: string,
    edge: 'start' | 'end',
    timelineTime: number,
    assetDuration?: number
  ): void;
};

type ReviewAudioClipLaneProps = Omit<ReviewAudioTimelineProps, 'snapTimes'> & {
  getSnapTimes(): readonly number[];
  lane: ReviewAudioLane;
  label: string;
  clips: readonly QuickEditAudioClip[];
  onDropFile?: (file: File, timelineTime: number) => void;
  trailing?: ReactNode;
  anchoredProjection?: ReviewTrackProjection | undefined;
  voiceoverSegments?: QuickEditAudioState['voiceoverSegments'] | undefined;
};

type ReviewAudioTrackProps = ReviewAudioTimelineProps & {
  lane?: 'originalAudio' | 'voiceover' | 'music' | undefined;
  originalEditor?: ReturnType<typeof useReviewAudio> | undefined;
  selectedEditId?: string | undefined;
  edits?: readonly ReviewEdit[] | undefined;
  onOriginalRange?: ((range: ReviewAnchor) => void) | undefined;
  onSelectSpeed?: ((edit: ReviewEdit) => void) | undefined;
  audio: QuickEditAudioState;
  hasOriginalAudio?: boolean;
  showAddedAudio?: boolean;
  onOriginal(patch: Partial<QuickEditOriginalAudio>): void;
  onImportFile(file: File, lane: ReviewAudioLane, timelineTime?: number): void;
  onMuteLane?: ((lane: ReviewAudioLane) => void) | undefined;
};

type ReviewClipLanesProps = ReviewAudioTimelineProps & {
  lane?: 'voiceover' | 'music' | undefined;
  audio: QuickEditAudioState;
  onImportFile(file: File, lane: ReviewAudioLane, timelineTime?: number): void;
  onMuteLane?: ((lane: ReviewAudioLane) => void) | undefined;
};

/** One semantic clip lane: move drags the block, the edges trim inside the timeline. */
function ReviewAudioClipLane(props: ReviewAudioClipLaneProps) {
  const [preview, setPreview] = useState<{
    clip: QuickEditAudioClip;
    guide: number | null;
  } | null>(null);
  const clipDuration = useCallback(
    (item: QuickEditAudioClip) =>
      item.sourceAnchor && props.voiceoverSegments
        ? props.voiceoverSegments.at(-1)!.sourceEnd
        : item.timeDomain === 'result'
          ? (props.projection?.resultDuration ?? props.duration)
          : props.duration,
    [props.voiceoverSegments, props.projection, props.duration]
  );
  const clipProjection = (item: QuickEditAudioClip) =>
    item.sourceAnchor && props.voiceoverSegments ? props.anchoredProjection : props.projection;
  const baseClips = useMemo(
    () =>
      props.clips.map((stored) => {
        const clip = retimeReviewVoiceover(stored, props.voiceoverSegments);
        const cutSuppressed = isReviewVoiceoverCut(clip, props.projection?.cuts);
        const duration = clipDuration(clip);
        const bounds = resolveAudioClipDisplayBounds({
          lane: props.lane,
          clip,
          cutSuppressed,
          resultProjection: props.projection,
          anchoredProjection: props.anchoredProjection,
          voiceoverSegments: props.voiceoverSegments,
          duration,
        });
        return { clip, cutSuppressed, duration, bounds };
      }),
    [
      props.clips,
      props.voiceoverSegments,
      props.lane,
      props.projection,
      props.anchoredProjection,
      clipDuration,
    ]
  );
  const clipGeometry = useMemo(
    () =>
      baseClips.map((base) => {
        const previewing = preview?.clip.id === base.clip.id;
        const shown = previewing ? preview!.clip : base.clip;
        const cutSuppressed = previewing
          ? isReviewVoiceoverCut(shown, props.projection?.cuts)
          : base.cutSuppressed;
        const duration = previewing ? clipDuration(shown) : base.duration;
        const bounds = previewing
          ? resolveAudioClipDisplayBounds({
              lane: props.lane,
              clip: shown,
              cutSuppressed,
              resultProjection: props.projection,
              anchoredProjection: props.anchoredProjection,
              voiceoverSegments: props.voiceoverSegments,
              duration,
            })
          : base.bounds;
        const pieces =
          props.lane === 'music' &&
          props.projection &&
          !props.projection.audioTimeline &&
          shown.timeDomain !== 'result' &&
          !shown.sourceAnchor
            ? props.projection.slices(shown.timelineStart, shown.timelineStart + shown.duration)
            : [undefined];
        return { clip: base.clip, shown, cutSuppressed, duration, bounds, pieces };
      }),
    [
      baseClips,
      props.lane,
      props.projection,
      props.anchoredProjection,
      props.voiceoverSegments,
      clipDuration,
      preview,
    ]
  );
  const dropTarget = useAudioLaneDrop(props);
  const drag = useRef<AudioDragState | null>(null);
  const boundary = drag.current;
  const boundaryRange = preview ? reviewVoiceoverRange(preview.clip) : null;
  const boundaryBounds =
    boundary && boundary.edge !== 'move' && preview
      ? resolveAudioClipDisplayBounds({
          lane: props.lane,
          clip: preview.clip,
          cutSuppressed: isReviewVoiceoverCut(preview.clip, props.projection?.cuts),
          resultProjection: props.projection,
          anchoredProjection: props.anchoredProjection,
          voiceoverSegments: props.voiceoverSegments,
          duration: clipDuration(preview.clip),
        })
      : null;
  const commitResize = useReviewResizeBoundary(
    boundary,
    boundary &&
      boundary.edge !== 'move' &&
      boundaryBounds &&
      props.clips.some((clip) => clip.id === boundary.original.id)
      ? boundaryBounds[boundary.edge] * props.duration
      : null,
    boundary ? reviewVoiceoverRange(boundary.original) : null,
    boundaryRange
  );
  const cancelDrag = useCallback(() => {
    const current = drag.current;
    drag.current = null;
    current?.admission.cancel();
    setPreview(null);
    if (current?.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
  }, []);
  useReviewGestureCancellation(cancelDrag);
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      const current = drag.current;
      if (event.key !== 'Escape' || !current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelDrag();
    };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [cancelDrag]);
  const commit = () => {
    const current = drag.current;
    const shown = preview;
    drag.current = null;
    setPreview(null);
    if (current?.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
    if (!current) return;
    if (!current.moved) {
      if (current.edge === 'move') current.admission.select();
      else current.admission.cancel();
      return;
    }
    if (!shown) return;
    const assetId = props.clips.find((clip) => clip.id === current.original.id)?.assetId ?? '';
    const assetDuration =
      props.assets?.get(assetId)?.duration ?? props.waveforms?.get(assetId)?.duration;
    const originalRange = reviewVoiceoverRange(current.original);
    const range = reviewVoiceoverRange(shown.clip);
    const changed =
      range.start !== originalRange.start ||
      range.end !== originalRange.end ||
      shown.clip.duration !== current.original.duration ||
      shown.clip.sourceOffset !== current.original.sourceOffset;
    current.admission.commit(() => {
      if (current.edge !== 'move' && changed) commitResize(current);
      if (shown.clip.freezePlacement) props.onPlaceHeldClip?.(current.lane, shown.clip);
      else if (current.edge === 'start')
        props.onTrimClip(current.lane, current.original.id, 'start', range.start, assetDuration);
      else if (current.edge === 'end')
        props.onTrimClip(current.lane, current.original.id, 'end', range.end, assetDuration);
      else props.onMoveClip(current.lane, current.original.id, range.start);
    });
  };
  const split = useReviewMusicSplit(props.lane);
  const rows = useMemo(
    () =>
      reviewAudioClipRows(
        baseClips.map(({ clip, bounds }) => ({
          id: clip.id,
          start: bounds.start,
          end: bounds.end,
          group: split ? reviewMusicRoles.indexOf(clip.role ?? 'music') : 0,
        }))
      ),
    [baseClips, split]
  );
  const rowCount = Math.max(1, ...[...rows.values()].map((row) => row + 1));
  const guidePosition = preview?.guide ?? null;
  return (
    <ReviewTrackRow
      track={props.lane}
      muted={props.clips.length > 0 && props.clips.every((clip) => clip.muted)}
      label={props.label}
      icon={props.lane === 'music' ? Music : AudioLines}
      controls={props.trailing}
    >
      <div
        data-ui="gallery.videoReview.audioLane"
        data-audio-lane={props.lane}
        {...dropTarget}
        style={{ height: rowCount * reviewTrackMetrics(props.compact).step }}
      >
        {clipGeometry.flatMap(({ clip, shown, cutSuppressed, duration, bounds, pieces }) => (
          <ReviewAudioClipBlock
            compact={props.compact}
            key={clip.id}
            row={rows.get(clip.id) ?? 0}
            pieces={pieces}
            bounds={bounds}
            clip={clip}
            shown={shown}
            selected={props.selectedId === clip.id}
            dragging={
              preview?.clip.id === clip.id &&
              drag.current?.original.id === clip.id &&
              drag.current.moved
            }
            busy={props.busy}
            cutSuppressed={cutSuppressed}
            label={props.label}
            assets={props.assets}
            waveforms={props.waveforms}
            projection={clipProjection(shown)}
            sourceProjection={props.projection}
            anchoredProjection={props.anchoredProjection}
            voiceoverSegments={props.voiceoverSegments}
            getSnapTimes={props.getSnapTimes}
            duration={duration}
            drag={drag}
            lane={props.lane}
            clips={props.clips}
            beforeAction={props.beforeAction}
            onSelect={props.onSelect}
            onPreview={setPreview}
            onCommit={commit}
            onCancel={cancelDrag}
          />
        ))}
        <ReviewTrackCuts projection={props.projection} />
        <ReviewAudioLaneStatus guide={guidePosition} />
      </div>
    </ReviewTrackRow>
  );
}

/** One draggable clip block; edges trim, the body moves, and Escape cancels the preview. */
type ReviewAudioClipBlockProps = {
  compact?: boolean | undefined;
  row: number;
  pieces: readonly (ReturnType<ReviewTrackProjection['slices']>[number] | undefined)[];
  bounds: AudioClipDisplayBounds;
  clip: QuickEditAudioClip;
  cutSuppressed: boolean;
  shown: QuickEditAudioClip;
  sourceProjection?: ReviewTrackProjection | undefined;
  anchoredProjection?: ReviewTrackProjection | undefined;
  voiceoverSegments?: QuickEditAudioState['voiceoverSegments'];
  selected: boolean;
  dragging: boolean;
  busy: boolean;
  label: string;
  duration: number;
  projection?: ReviewTrackProjection | undefined;
  getSnapTimes(): readonly number[];
  waveforms?: ReadonlyMap<string, ReviewWaveform> | undefined;
  assets?: ReadonlyMap<string, ReviewAudioAsset> | undefined;
  drag: MutableRefObject<AudioDragState | null>;
  lane: ReviewAudioLane;
  clips: readonly QuickEditAudioClip[];
  beforeAction?: ReviewBeforeAction | undefined;
  onSelect(id: string): void;
  onPreview(value: { clip: QuickEditAudioClip; guide: number | null } | null): void;
  onCommit(): void;
  onCancel(): void;
};

function ReviewAudioClipBlock(props: ReviewAudioClipBlockProps) {
  const snap = useReviewTimelineSnap(props.projection);
  const display = props.sourceProjection?.display ?? props.projection?.display;
  const displaySnap =
    display && (props.shown.freezePlacement || props.sourceProjection?.audioTimeline);
  const displaySnapClock = useMemo(
    () =>
      display
        ? {
            fromSource: display.sourceToDisplay,
            fromDisplay: (time: number) => time,
          }
        : undefined,
    [display]
  );
  const snapDisplayTime = useReviewTimelineSnap(displaySnapClock);
  const clip = props.clip;
  const asset = props.assets?.get(clip.assetId);
  const assetDuration = asset?.duration ?? props.waveforms?.get(clip.assetId)?.duration;
  const filename = asset?.filename || props.label;
  const RoleIcon = clip.role === 'sfx' ? Zap : clip.role === 'ambience' ? Trees : Music;
  const laneLabel =
    props.lane === 'music'
      ? translate(
          clip.role === 'sfx'
            ? 'gallery.videoReview.audioSfx'
            : clip.role === 'ambience'
              ? 'gallery.videoReview.audioAmbience'
              : 'gallery.videoReview.audioMusic'
        )
      : props.label;
  const accessibleLabel = `${laneLabel} · ${filename}${
    props.cutSuppressed ? ` · ${translate('gallery.videoReview.voiceoverCut')}` : ''
  }`;
  const shownRange = reviewVoiceoverRange(props.shown);
  const { start, end } = props.bounds;
  return (
    <div
      role="button"
      data-audio-id={clip.id}
      data-audio-role={props.lane === 'music' ? (clip.role ?? 'music') : 'voiceover'}
      data-review-removal-key={`audio:${clip.id}`}
      data-review-draggable={!props.busy ? 'true' : undefined}
      data-review-dragging={props.dragging ? 'true' : undefined}
      tabIndex={0}
      aria-label={accessibleLabel}
      data-review-hint={reviewTimelineHint(
        laneLabel,
        shownRange.start,
        shownRange.end,
        [filename, props.cutSuppressed ? translate('gallery.videoReview.voiceoverCut') : '']
          .filter(Boolean)
          .join('\n')
      )}
      data-cut-suppressed={props.cutSuppressed ? 'true' : 'false'}
      title={
        props.cutSuppressed
          ? `${filename} · ${translate('gallery.videoReview.voiceoverCut')}`
          : filename
      }
      aria-pressed={props.selected}
      className="review-timeline-item pointer-events-none absolute z-[5] cursor-grab rounded text-xs
        active:cursor-grabbing
        focus-visible:outline focus-visible:outline-[var(--sniptale-color-accent)]"
      style={{
        left: `${start * 100}%`,
        width: `${(end - start) * 100}%`,
        top:
          props.row * reviewTrackMetrics(props.compact).step +
          reviewTrackMetrics(props.compact).inset,
        height: reviewTrackMetrics(props.compact).body,
      }}
      {...reviewAudioClipGesture(props, assetDuration, snap, snapDisplayTime)}
    >
      {props.pieces.map((piece, index) => {
        const left = piece
          ? (props.projection?.focus.position(piece.sourceStart) ??
            piece.sourceStart / props.duration)
          : start;
        const right = piece
          ? (props.projection?.focus.position(piece.sourceEnd, 'end') ??
            piece.sourceEnd / props.duration)
          : end;
        return (
          <div
            key={index}
            data-review-snap-domain={displaySnap ? 'display' : undefined}
            data-review-snap-start={
              (displaySnap ? start * display!.duration : undefined) ??
              piece?.sourceStart ??
              props.bounds.snapStart ??
              props.projection?.source(shownRange.start) ??
              start * (props.projection?.duration ?? props.duration)
            }
            data-review-snap-end={
              (displaySnap ? end * display!.duration : undefined) ??
              piece?.sourceEnd ??
              props.bounds.snapEnd ??
              props.projection?.source(shownRange.end, 'end') ??
              end * (props.projection?.duration ?? props.duration)
            }
            data-music-offset={
              piece ? props.shown.sourceOffset + piece.start - props.shown.timelineStart : undefined
            }
            className={`pointer-events-auto absolute inset-y-0 overflow-hidden rounded border
              ${reviewTimelineItemTone(props.selected)}`}
            style={{
              left: `${((left - start) / (end - start)) * 100}%`,
              width: `${((right - left) / (end - start)) * 100}%`,
            }}
          >
            <ReviewClipWaveform {...props} piece={piece} />
            {props.lane === 'music' && index === 0 ? (
              <RoleIcon
                aria-hidden
                size={14}
                className={
                  'pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 ' +
                  'rounded-sm bg-[var(--sniptale-color-surface-panel)] p-px'
                }
              />
            ) : null}
            {(['start', 'end'] as const)
              .filter((edge) =>
                edge === 'start' ? index === 0 : index === props.pieces.length - 1
              )
              .map((edge) => (
                <span
                  key={edge}
                  data-audio-edge={edge}
                  className={`${reviewTimelineResizeHandleClassName} ${edge === 'start' ? 'left-0' : 'right-0'}`}
                ></span>
              ))}
          </div>
        );
      })}
    </div>
  );
}

function editIndependentAudioClip(args: {
  clip: QuickEditAudioClip;
  result: { start: number; end: number };
  segments: readonly ReviewTimeSegment[];
  edge: 'move' | 'start' | 'end';
  target: number;
  anchor: 'start' | 'end';
  assetDuration: number | undefined;
}) {
  const { clip, segments, edge, result } = args;
  const last = segments.at(-1)!;
  const endAligned = edge === 'move' && args.anchor === 'end';
  const time = Math.max(0, args.target - (endAligned ? result.end - result.start : 0));
  const part = reviewSegmentAtResult(segments, time);
  const source = part ? part.sourceStart + (time - part.resultStart) * part.rate : last.sourceEnd;
  const target = clip.sourceAnchor ? source : time;
  const duration = clip.sourceAnchor ? last.sourceEnd : last.resultEnd;
  return edge === 'move'
    ? moveQuickEditAudioClip(clip, target, duration, segments)
    : trimQuickEditAudioClip(clip, edge, target, duration, args.assetDuration, segments);
}

/** Owns admission, capture, source-time trim/move preview and completion for one clip gesture. */
function reviewAudioClipGesture(
  props: ReviewAudioClipBlockProps,
  assetDuration: number | undefined,
  snapTimelineTime: ReviewTimelineSnap,
  snapDisplayTime: ReviewTimelineSnap
) {
  const clip = props.clip;
  return {
    onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (props.busy || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      (props.beforeAction ?? ((action) => action()))(() => props.onSelect(clip.id));
    },
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || props.busy) return;
      event.stopPropagation();
      const admission = deferReviewGesture(
        props.beforeAction,
        () => props.onSelect(clip.id),
        'click'
      );
      const edge =
        event.target instanceof Element
          ? event.target.closest('[data-audio-edge]')?.getAttribute('data-audio-edge')
          : null;
      const laneBounds = event.currentTarget.parentElement!.getBoundingClientRect();
      const mode = edge === 'start' || edge === 'end' ? edge : 'move';
      props.drag.current = {
        original: props.shown,
        admission,
        lane: props.lane,
        edge: mode,
        x: event.clientX,
        sourceAtPointer: reviewTimelinePointerSource(
          event.clientX,
          laneBounds,
          props.duration,
          props.projection
        ),
        width: laneBounds.width,
        moved: false,
        dragIntent: createReviewTimelineDragIntent(
          event.clientX,
          mode === 'move' ? 'move' : 'resize'
        ),
        pointerId: event.pointerId,
        node: event.currentTarget,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      const current = props.drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (
        !updateReviewRangeDrag(current, event.clientX, current.edge === 'move' ? 'move' : 'resize')
      ) {
        if (!current.dragIntent.armed) {
          current.sourceAtPointer = reviewTimelinePointerSource(
            event.clientX,
            event.currentTarget.parentElement!.getBoundingClientRect(),
            props.duration,
            props.projection
          );
        }
        return;
      }
      const display = props.sourceProjection?.display ?? props.projection?.display;
      const stored = props.clips.find((item) => item.id === current.original.id);
      if (!stored) return;
      const original = retimeReviewVoiceover(stored, props.voiceoverSegments);
      const audioTimeline = props.sourceProjection?.audioTimeline;
      const independent =
        original.binding !== 'timeline' &&
        audioTimeline &&
        reviewAudioClipResultRange(original, audioTimeline, props.lane);
      if (display && (original.freezePlacement || independent)) {
        const range = independent
          ? {
              start: display.resultToDisplay(independent.start),
              end: display.resultToDisplay(independent.end, 'end'),
            }
          : heldAudioDisplayRange(original.freezePlacement!, display);
        const delta = ((event.clientX - current.x) * display.duration) / current.width;
        const candidates = props.getSnapTimes().map((time) => display.resultToDisplay(time));
        const threshold = event.altKey
          ? -1
          : (SNAP_THRESHOLD_PX * display.duration) / current.width;
        const start = snapDisplayTime(range.start + delta, candidates, threshold);
        const end = snapDisplayTime(range.end + delta, candidates, threshold);
        const useEnd =
          current.edge === 'end' ||
          (current.edge === 'move' &&
            end.candidate !== null &&
            (start.candidate === null ||
              Math.abs(end.time - range.end - delta) < Math.abs(start.time - range.start - delta)));
        const snapped = useEnd ? end : start;
        const edge = current.edge;
        const anchor = useEnd ? 'end' : 'start';
        const clip =
          audioTimeline && independent
            ? original.freezePlacement
              ? editIndependentHeldAudioPlacement({
                  clip: original,
                  display,
                  segments: audioTimeline,
                  edge,
                  target: snapped.time,
                  anchor,
                  assetDuration,
                })
              : editIndependentAudioClip({
                  clip: original,
                  result: independent,
                  segments: audioTimeline,
                  edge,
                  target: display.displayToResult(snapped.time),
                  anchor,
                  assetDuration,
                })
            : editHeldAudioPlacement({
                clip: original,
                display,
                placementDisplay: props.sourceProjection?.audioPlacementDisplay(),
                edge,
                target: snapped.time,
                anchor,
                assetDuration,
              });
        props.onPreview({
          clip,
          guide: snapped.candidate === null ? null : snapped.time / display.duration,
        });
        return;
      }
      const range = reviewVoiceoverRange(original);
      const base = { ...original, timelineStart: range.start, duration: range.end - range.start };
      const isAnchored = Boolean(original.sourceAnchor && props.voiceoverSegments);
      const holdPolicy = audioLaneHoldPolicy(props.lane);
      const siblingBounds = (retimed: QuickEditAudioClip) =>
        resolveAudioClipDisplayBounds({
          lane: props.lane,
          clip: retimed,
          cutSuppressed: isReviewVoiceoverCut(retimed, props.sourceProjection?.cuts),
          resultProjection: props.sourceProjection,
          anchoredProjection: props.anchoredProjection,
          voiceoverSegments: props.voiceoverSegments,
          duration: props.duration,
        });
      // Continue-projected anchored Voiceover end resize operates in display space
      // so Freeze interiors remain continuous.
      if (
        current.edge === 'end' &&
        props.lane === 'voiceover' &&
        isAnchored &&
        display &&
        props.voiceoverSegments?.some((part) => part.kind === 'freeze')
      ) {
        const originalCutSuppressed = isReviewVoiceoverCut(original, props.sourceProjection?.cuts);
        const originalBounds = resolveAudioClipDisplayBounds({
          lane: props.lane,
          clip: original,
          cutSuppressed: originalCutSuppressed,
          resultProjection: props.sourceProjection,
          anchoredProjection: props.anchoredProjection,
          voiceoverSegments: props.voiceoverSegments,
          duration: props.duration,
        });
        const requestedDisplay = Math.max(
          0,
          Math.min(
            display.duration,
            originalBounds.end * display.duration +
              ((event.clientX - current.x) / current.width) * display.duration
          )
        );
        const displayThreshold = event.altKey
          ? -1
          : (SNAP_THRESHOLD_PX * display.duration) / current.width;
        const displayCandidates = [
          ...props.getSnapTimes().map((time) => display.resultToDisplay(time)),
          ...props.clips
            .filter((item) => item.id !== base.id && !item.dormant)
            .flatMap((item) => {
              const bounds = siblingBounds(retimeReviewVoiceover(item, props.voiceoverSegments));
              return [bounds.start * display.duration, bounds.end * display.duration];
            }),
        ];
        const snappedDisplay = snapDisplayTime(
          requestedDisplay,
          displayCandidates,
          displayThreshold
        ).time;
        let targetSource: number;
        if (!originalCutSuppressed) {
          const targetResult = display.displayToResult(snappedDisplay);
          targetSource =
            reviewVoiceoverSourceAtResultEnd(
              original,
              targetResult,
              props.voiceoverSegments,
              holdPolicy
            ) ?? display.displayToSource(snappedDisplay);
        } else {
          const startDisplay = originalBounds.start * display.duration;
          targetSource = invertCutSuppressedVoiceoverDisplayEnd(
            original,
            props.voiceoverSegments,
            display,
            range.start,
            startDisplay,
            snappedDisplay
          );
        }
        const next = trimQuickEditAudioClip(
          base,
          'end',
          targetSource,
          props.duration,
          assetDuration,
          props.voiceoverSegments
        );
        props.onPreview({ clip: next, guide: null });
        return;
      }
      const reference =
        current.original.timelineStart +
        (current.edge === 'end' ? current.original.duration / (current.original.tempo ?? 1) : 0);
      const delta =
        current.original.timeDomain === 'result' && display
          ? display.displayToResult(
              Math.max(
                0,
                Math.min(
                  display.duration,
                  display.resultToDisplay(reference, current.edge === 'end' ? 'end' : 'start') +
                    ((event.clientX - current.x) * display.duration) / current.width
                )
              )
            ) - reference
          : (props.projection?.delta(
              current.sourceAtPointer,
              event.clientX - current.x,
              current.width
            ) ?? ((event.clientX - current.x) / current.width) * props.duration);
      const threshold = event.altKey ? -1 : (SNAP_THRESHOLD_PX * props.duration) / current.width;
      const laneMagnets = isAnchored
        ? props.getSnapTimes().map((time) => props.sourceProjection?.source(time) ?? time)
        : props.getSnapTimes();
      const candidates = [
        ...laneMagnets,
        ...props.clips
          .filter((clip) => clip.id !== base.id && !clip.dormant)
          .flatMap((clip) => {
            const retimed = retimeReviewVoiceover(clip, props.voiceoverSegments);
            const siblingAnchored = Boolean(retimed.sourceAnchor && props.voiceoverSegments);
            const siblingRange = reviewVoiceoverRange(retimed);
            if (siblingAnchored === isAnchored) {
              if (!isAnchored) return [siblingRange.start, siblingRange.end];
              const bounds = siblingBounds(retimed);
              return [bounds.snapStart ?? siblingRange.start, bounds.snapEnd ?? siblingRange.end];
            }
            if (isAnchored)
              return [
                props.sourceProjection?.source(siblingRange.start) ?? siblingRange.start,
                props.sourceProjection?.source(siblingRange.end, 'end') ?? siblingRange.end,
              ];
            const projected = projectReviewVoiceover(
              [retimed],
              props.voiceoverSegments,
              holdPolicy
            );
            if (projected.length > 0)
              return [
                projected[0]!.timelineStart,
                projected.at(-1)!.timelineStart + projected.at(-1)!.duration,
              ];
            return [
              props.sourceProjection?.output(siblingRange.start) ?? siblingRange.start,
              props.sourceProjection?.output(siblingRange.end) ?? siblingRange.end,
            ];
          }),
      ];
      const start = snapTimelineTime(base.timelineStart + delta, candidates, threshold);
      const mapped =
        original.sourceAnchor && !props.cutSuppressed && range.end <= props.duration
          ? props.sourceProjection
          : undefined;
      const playbackDuration = original.sourceAnchor
        ? reviewVoiceoverPlaybackDuration(original, props.voiceoverSegments, holdPolicy)
        : original.duration / (original.tempo ?? 1);
      const resultDuration =
        original.binding === 'timeline'
          ? (props.sourceProjection?.resultDuration ?? props.duration)
          : props.duration;
      const span = base.duration / (base.tempo ?? 1);
      const movedEnd = mapped
        ? mapped.source(mapped.output(base.timelineStart + delta) + playbackDuration, 'end')
        : base.timelineStart + span + delta;
      const requestedEnd = current.edge === 'move' ? movedEnd : base.timelineStart + span + delta;
      const end = snapTimelineTime(requestedEnd, candidates, threshold);
      const useEnd =
        current.edge === 'end' ||
        (current.edge === 'move' &&
          end.candidate !== null &&
          (start.candidate === null ||
            Math.abs(end.time - requestedEnd) < Math.abs(start.time - base.timelineStart - delta)));
      const snapped = useEnd ? end : start;
      const next =
        current.edge === 'start'
          ? trimQuickEditAudioClip(
              base,
              'start',
              start.time,
              resultDuration,
              assetDuration,
              props.voiceoverSegments
            )
          : current.edge === 'end'
            ? trimQuickEditAudioClip(
                base,
                'end',
                end.time,
                resultDuration,
                assetDuration,
                props.voiceoverSegments
              )
            : moveQuickEditAudioClip(
                base,
                useEnd
                  ? mapped
                    ? mapped.source(mapped.output(end.time) - playbackDuration)
                    : end.time - span
                  : start.time,
                resultDuration,
                props.voiceoverSegments
              );
      const guide =
        current.edge === 'move' && snapped.candidate !== null
          ? (props.projection?.position(snapped.candidate, useEnd ? 'end' : 'start') ??
            snapped.candidate / props.duration)
          : null;
      props.onPreview({ clip: next, guide });
    },
    onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (props.drag.current?.pointerId === event.pointerId) props.onCommit();
    },
    onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (props.drag.current?.pointerId === event.pointerId) props.onCancel();
    },
    onLostPointerCapture: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (props.drag.current?.pointerId === event.pointerId) props.onCancel();
    },
  };
}

/** The three semantic audio lanes; the original stays bound to the video structure. */
export function ReviewAudioTrack(props: ReviewAudioTrackProps) {
  return (
    <div data-ui="gallery.videoReview.audioTrack">
      {(!props.lane || props.lane === 'originalAudio') &&
        (props.hasOriginalAudio !== false ? (
          <ReviewOriginalAudioTrack
            compact={props.compact}
            beforeAction={props.beforeAction}
            duration={props.duration}
            editor={props.originalEditor}
            selectedEditId={props.selectedEditId}
            edits={props.edits}
            onRange={props.onOriginalRange}
            onSelectSpeed={props.onSelectSpeed}
            waveform={props.waveforms?.get('original')}
            original={props.audio.original}
            projection={props.projection}
            busy={props.busy}
            onOriginal={props.onOriginal}
          />
        ) : (
          <ReviewTrackRow
            placeholder
            track="originalAudio"
            label={translate('gallery.videoReview.audioOriginal')}
          >
            <div style={{ height: reviewTrackMetrics(props.compact).step }} />
          </ReviewTrackRow>
        ))}
      {props.lane !== 'originalAudio' && props.showAddedAudio !== false ? (
        <ReviewClipLanes
          compact={props.compact}
          beforeAction={props.beforeAction}
          audio={props.audio}
          assets={props.assets}
          waveforms={props.waveforms}
          onMuteLane={props.onMuteLane}
          projection={props.projection}
          snapTimes={props.snapTimes}
          duration={props.duration}
          selectedId={props.selectedId}
          busy={props.busy}
          onSelect={props.onSelect}
          onMoveClip={props.onMoveClip}
          onTrimClip={props.onTrimClip}
          onPlaceHeldClip={props.onPlaceHeldClip}
          onImportFile={props.onImportFile}
          lane={props.lane}
        />
      ) : null}
    </div>
  );
}

type ReviewClipLanesPresentationProps = Omit<ReviewClipLanesProps, 'audio' | 'snapTimes'> &
  Pick<QuickEditAudioState, 'voiceover' | 'music'> & {
    voiceoverSegments?: QuickEditAudioState['voiceoverSegments'] | undefined;
    getSnapTimes(): readonly number[];
  };

/** Only committed audio commands and activation-time magnets cross the presentation boundary. */
function ReviewClipLanes(props: ReviewClipLanesProps) {
  const receivers = {
    beforeAction: props.beforeAction,
    onSelect: props.onSelect,
    onMoveClip: props.onMoveClip,
    onTrimClip: props.onTrimClip,
    onPlaceHeldClip: props.onPlaceHeldClip,
    onImportFile: props.onImportFile,
    onMuteLane: props.onMuteLane,
    snapTimes: props.snapTimes,
  };
  const committed = useCommittedReviewAudioCommands(receivers);
  const commands = useMemo(
    () => ({
      beforeAction: ((action) =>
        runReviewBeforeAction(committed.current.beforeAction, action)) satisfies ReviewBeforeAction,
      onSelect: (id: string | null) => committed.current.onSelect(id),
      onMoveClip: (...args: Parameters<ReviewAudioTimelineProps['onMoveClip']>) =>
        committed.current.onMoveClip(...args),
      onTrimClip: (...args: Parameters<ReviewAudioTimelineProps['onTrimClip']>) =>
        committed.current.onTrimClip(...args),
      onPlaceHeldClip: (lane: ReviewAudioLane, clip: QuickEditAudioClip) =>
        committed.current.onPlaceHeldClip?.(lane, clip),
      onImportFile: (...args: Parameters<ReviewClipLanesProps['onImportFile']>) =>
        committed.current.onImportFile(...args),
      onMuteLane: (lane: ReviewAudioLane) => committed.current.onMuteLane?.(lane),
      getSnapTimes: () => committed.current.snapTimes ?? [],
    }),
    [committed]
  );
  return (
    <ReviewClipLanesPresentation
      compact={props.compact}
      lane={props.lane}
      voiceover={props.audio.voiceover}
      music={props.audio.music}
      voiceoverSegments={props.audio.voiceoverSegments}
      assets={props.assets}
      waveforms={props.waveforms}
      projection={props.projection}
      duration={props.duration}
      selectedId={props.selectedId}
      busy={props.busy}
      {...commands}
      onMuteLane={props.onMuteLane ? commands.onMuteLane : undefined}
    />
  );
}

const ReviewClipLanesPresentation = memo(function ReviewClipLanesPresentation(
  props: ReviewClipLanesPresentationProps
) {
  useAppLocale();
  const anchoredProjection = useMemo(
    () => (props.projection ? { ...props.projection, ...props.projection.focus } : undefined),
    [props.projection]
  );
  return (
    <>
      {LANES.map((lane) =>
        props.lane && props.lane !== lane.key ? null : (
          <ReviewAudioClipLane
            compact={props.compact}
            key={lane.key}
            lane={lane.key}
            label={translate(lane.label)}
            clips={props[lane.key]}
            voiceoverSegments={props.voiceoverSegments}
            assets={props.assets}
            waveforms={props.waveforms}
            projection={props.projection}
            anchoredProjection={anchoredProjection}
            getSnapTimes={props.getSnapTimes}
            duration={props.duration}
            beforeAction={props.beforeAction}
            selectedId={props.selectedId}
            busy={props.busy}
            onSelect={props.onSelect}
            onMoveClip={props.onMoveClip}
            onTrimClip={props.onTrimClip}
            onPlaceHeldClip={props.onPlaceHeldClip}
            onDropFile={(file: File, timelineTime: number) =>
              props.onImportFile(file, lane.key, timelineTime)
            }
            trailing={
              <>
                {props.onMuteLane ? (
                  <ReviewTrackVisibilityButton
                    track={lane.key}
                    label={translate('gallery.videoReview.audioEnabled')}
                    enabled={
                      props[lane.key].length > 0 && props[lane.key].some((clip) => !clip.muted)
                    }
                    disabled={props.busy || !props[lane.key].length}
                    className={`${reviewTrackStatusButtonClassName} !h-7 !min-h-7 !w-7 !px-1`}
                    onToggle={() =>
                      (props.beforeAction ?? ((action) => action()))(() =>
                        props.onMuteLane?.(lane.key)
                      )
                    }
                    icon={
                      props[lane.key].length > 0 && props[lane.key].every((clip) => clip.muted)
                        ? VolumeX
                        : Volume2
                    }
                  />
                ) : null}
              </>
            }
          />
        )
      )}
    </>
  );
});

/** Magnetic alignment uses the lane coordinate scale. */
function ReviewAudioLaneStatus(props: { guide: number | null }) {
  return (
    <>
      {props.guide !== null ? (
        <div
          data-ui="gallery.videoReview.audioSnapGuide"
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 z-20 w-px bg-[var(--sniptale-color-accent)]"
          style={{ left: `${props.guide * 100}%` }}
        />
      ) : null}
    </>
  );
}

/** File-drop hover and source-axis placement are independent of clip pointer trimming. */
function useAudioLaneDrop(props: {
  lane: ReviewAudioLane;
  busy: boolean;
  duration: number;
  projection?: ReviewTrackProjection | undefined;
  onDropFile?: ((file: File, timelineTime: number) => void) | undefined;
}) {
  const [dropHover, setDropHover] = useState(false);
  const dropDepth = useRef(0);
  const drop = props.onDropFile;
  return drop
    ? {
        'data-drop-active': dropHover ? 'true' : undefined,
        className: `relative h-8 rounded bg-[var(--sniptale-color-surface-hover)] ${
          dropHover
            ? 'outline-2 outline-offset-[-1px] outline-[var(--sniptale-color-border-accent-strong)]'
            : ''
        }`,
        onDragEnter: (event: DragEvent<HTMLDivElement>) => {
          if (props.busy || !dragHasFiles(event)) return;
          event.preventDefault();
          event.stopPropagation();
          dropDepth.current += 1;
          setDropHover(true);
        },
        onDragOver: (event: DragEvent<HTMLDivElement>) => {
          if (props.busy || !dragHasFiles(event)) return;
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = 'copy';
        },
        onDragLeave: (event: DragEvent<HTMLDivElement>) => {
          if (dropDepth.current === 0) return;
          event.preventDefault();
          dropDepth.current = Math.max(0, dropDepth.current - 1);
          if (dropDepth.current === 0) setDropHover(false);
        },
        onDrop: (event: DragEvent<HTMLDivElement>) => {
          if (props.busy || !dragHasFiles(event)) return;
          event.preventDefault();
          event.stopPropagation();
          dropDepth.current = 0;
          setDropHover(false);
          const file = event.dataTransfer.files[0];
          if (!file) return;
          const rect = event.currentTarget.getBoundingClientRect();
          if (props.projection?.audioTimeline && rect.width > 0) {
            const display = props.projection.display;
            const time = ((event.clientX - rect.left) / rect.width) * display.duration;
            drop(file, display.displayToResult(time));
            return;
          }
          const sourceDuration = props.projection?.originalDuration ?? props.duration;
          const sourceTime =
            rect.width > 0
              ? reviewTimelinePointerSource(event.clientX, rect, sourceDuration, props.projection)
              : 0;
          drop(
            file,
            props.lane === 'voiceover'
              ? Math.max(0, Math.min(sourceTime, sourceDuration))
              : (props.projection?.output(sourceTime) ??
                  Math.max(0, Math.min(sourceTime, props.duration)))
          );
        },
      }
    : {
        className: 'relative h-8 rounded bg-[var(--sniptale-color-surface-hover)]',
      };
}

/** Maps retained source-time recordings to their original waveform samples. */
function ReviewClipWaveform(
  props: Pick<
    Parameters<typeof ReviewAudioClipBlock>[0],
    'clip' | 'shown' | 'projection' | 'sourceProjection' | 'waveforms' | 'cutSuppressed' | 'lane'
  > & { piece: ReturnType<ReviewTrackProjection['slices']>[number] | undefined }
) {
  const clip = props.shown;
  const range = reviewVoiceoverRange(clip);
  const display = props.sourceProjection?.display ?? props.projection?.display;
  const audioTimeline = props.sourceProjection?.audioTimeline;
  const audible = useMemo(
    () =>
      audioTimeline
        ? projectReviewVoiceover([clip], audioTimeline, audioLaneHoldPolicy(props.lane))
        : [],
    [clip, audioTimeline, props.lane]
  );
  const heldRange =
    display && clip.freezePlacement
      ? heldAudioDisplayRange(clip.freezePlacement, display)
      : undefined;
  const heldStart = heldRange?.start;
  const heldEnd = heldRange?.end;
  const audibleFirst = audible[0];
  const audibleLast = audible.at(-1);
  const audibleStart = audibleFirst && display?.resultToDisplay(audibleFirst.timelineStart);
  const audibleEnd =
    audibleLast &&
    display?.resultToDisplay(audibleLast.timelineStart + audibleLast.duration, 'end');
  const sampleTime = useCallback(
    (fraction: number) => {
      if (display && audibleStart !== undefined && audibleEnd !== undefined) {
        const time = display.displayToResult(audibleStart + fraction * (audibleEnd - audibleStart));
        let low = 0;
        let high = audible.length;
        while (low < high) {
          const middle = (low + high) >>> 1;
          if (audible[middle]!.timelineStart <= time) low = middle + 1;
          else high = middle;
        }
        const slice = audible[Math.max(0, low - 1)]!;
        return (
          slice.sourceOffset -
          clip.sourceOffset +
          Math.max(0, Math.min(slice.duration, time - slice.timelineStart)) *
            (slice.playbackRate ?? 1)
        );
      }
      if (display && clip.freezePlacement && heldStart !== undefined && heldEnd !== undefined) {
        const position = heldStart + fraction * (heldEnd - heldStart);
        return heldAudioPhaseAtDisplay(clip.freezePlacement, display, position) * (clip.tempo ?? 1);
      }
      return props.piece && props.projection
        ? props.projection.output(
            props.piece.sourceStart + fraction * (props.piece.sourceEnd - props.piece.sourceStart)
          ) - clip.timelineStart
        : reviewVoiceoverOffset(clip, range.start + fraction * (range.end - range.start));
    },
    [
      clip,
      display,
      audible,
      audibleStart,
      audibleEnd,
      heldStart,
      heldEnd,
      range.start,
      range.end,
      props.piece,
      props.projection,
    ]
  );
  return (
    <ReviewAudioWaveform
      beatMarkers={clip.beatMarkers}
      gainPoints={clip.gainPoints}
      waveform={props.waveforms?.get(clip.assetId)}
      projection={props.projection}
      timelineStart={range.start}
      offset={clip.sourceOffset}
      duration={clip.duration}
      sampleTime={
        audible.length || clip.sourceAnchor || clip.freezePlacement || props.piece
          ? sampleTime
          : undefined
      }
      volume={clip.volume}
      muted={clip.muted || props.cutSuppressed}
      fadeIn={clip.fadeIn}
      fadeOut={clip.fadeOut}
    />
  );
}
