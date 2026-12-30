import { reviewSegmentSourceTime } from '../../features/video/review/time-segment';
import { timelineDragScroll, useTimelineDragScroll } from './timeline-geometry';
import { reviewTimelineHint } from './timeline-hints';
import {
  useReviewTimelineMagnet,
  useReviewTimelineMagnetModifier,
  type ReviewTimelineMagnet,
} from './timeline-magnets';
import type { ReviewMusicRole } from '../../features/video/review/advanced/types';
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
import { AudioFadeHandles } from './sequence-fades';
import { SequenceSoundBlock, useSequenceSounds } from './sequence-audio';
import { clipEnd } from '../../features/video/review/montage/clock';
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
import { Volume2, VolumeX, Mic, Music } from 'lucide-react';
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
import { ReviewAudioCaption } from './timeline-label';
import { ReviewAudioWaveform } from './audio-waveform';
import type { ReviewWaveform } from '../../workflows/video-review/waveform';
import { SNAP_THRESHOLD_PX } from '../../features/video/review/snap';
import {
  editHeldAudioPlacement,
  editIndependentHeldAudioPlacement,
  heldAudioDisplayRange,
  heldAudioPhaseAtDisplay,
} from '../../features/video/review/held-audio-edit';
import type { ReviewAudioAsset } from './review-resources';
import type { ReviewAudioLane } from './use-review-audio';
import { classifyBatchFile, dispatchTimelineDrop } from './batch-import';
import { useTimelineMediaDrop } from './sequence-drag-preview';

// Keep continuous beds together above the shorter effects, independently of picker order.
const musicRowOrder: Record<ReviewMusicRole, number> = { music: 0, ambience: 1, sfx: 2 };

function musicRoleLabelKey(role?: ReviewMusicRole) {
  return role === 'sfx'
    ? 'gallery.videoReview.audioSfx'
    : role === 'ambience'
      ? 'gallery.videoReview.audioAmbience'
      : 'gallery.videoReview.audioMusic';
}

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
  if (
    args.clip.binding === 'timeline' &&
    !args.clip.sourceAnchor &&
    !args.clip.freezePlacement &&
    shownRange.end > args.duration &&
    args.duration > 0
  ) {
    return { start: shownRange.start / args.duration, end: shownRange.end / args.duration };
  }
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

interface AudioDragState {
  scroll: ReturnType<typeof timelineDragScroll>;
  original: QuickEditAudioClip;
  admission: ReturnType<typeof deferReviewGesture>;
  lane: ReviewAudioLane;
  edge: 'start' | 'end' | 'move';
  x: number;
  latestX: number;
  bypass: boolean;
  sourceAtPointer: number;
  width: number;
  moved: boolean;
  dragIntent: ReviewTimelineDragIntent;
  pointerId: number;
  node: HTMLDivElement;
  preview?: { clip: QuickEditAudioClip; guide: number | null } | null;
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
  onFadeClip?:
    | ((lane: ReviewAudioLane, id: string, field: 'fadeIn' | 'fadeOut', seconds: number) => void)
    | undefined;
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
  muted?: boolean | undefined;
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
  voiceoverOutputVisible?: boolean | undefined;
  musicOutputVisible?: boolean | undefined;
  onOriginal(patch: Partial<QuickEditOriginalAudio>): void;
  onImportFile(file: File, lane: ReviewAudioLane, timelineTime?: number): void;
  onToggleOutput?: ((lane: ReviewAudioLane, visible: boolean) => void) | undefined;
};

type ReviewClipLanesProps = ReviewAudioTimelineProps & {
  lane?: 'voiceover' | 'music' | undefined;
  audio: QuickEditAudioState;
  voiceoverOutputVisible?: boolean | undefined;
  musicOutputVisible?: boolean | undefined;
  onImportFile(file: File, lane: ReviewAudioLane, timelineTime?: number): void;
  onToggleOutput?: ((lane: ReviewAudioLane, visible: boolean) => void) | undefined;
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
          !(previewing && shown.binding === 'timeline') &&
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
  const { overlay: dropOverlay, ...dropProps } = dropTarget;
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
  const laneMagnet = useReviewTimelineMagnet({ domain: 'display' });
  const cancelDrag = useCallback(() => {
    const current = drag.current;
    drag.current = null;
    laneMagnet.highlight(null);
    current?.admission.cancel();
    setPreview(null);
    if (current?.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
  }, [laneMagnet]);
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
    const shown = current?.preview ?? preview;
    drag.current = null;
    laneMagnet.highlight(null);
    if (current?.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
    if (!current) return;
    if (!current.moved || !shown) setPreview(null);
    if (!current.moved) {
      if (current.edge === 'move') current.admission.select();
      else current.admission.cancel();
      return;
    }
    if (!shown) return;
    if (current.scroll) current.scroll.released = true;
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
    // Release the guide now, but keep the final pointer geometry until admission.
    const landing = { clip: shown.clip, guide: null };
    const clear = () => setPreview((value) => (value === landing ? null : value));
    setPreview(landing);
    current.admission.commit(() => {
      clear();
      if (current.edge !== 'move' && changed) commitResize(current);
      if (shown.clip.freezePlacement) props.onPlaceHeldClip?.(current.lane, shown.clip);
      else if (current.edge === 'start')
        props.onTrimClip(current.lane, current.original.id, 'start', range.start, assetDuration);
      else if (current.edge === 'end')
        props.onTrimClip(current.lane, current.original.id, 'end', range.end, assetDuration);
      else props.onMoveClip(current.lane, current.original.id, range.start);
    }, clear);
  };
  useAppLocale();
  const split = useReviewMusicSplit(props.lane);
  const sounds = useSequenceSounds(props.lane);
  const rows = useMemo(
    () =>
      reviewAudioClipRows([
        ...baseClips.map(({ clip, bounds }) => ({
          id: clip.id,
          start: bounds.start,
          end: bounds.end,
          group: split ? musicRowOrder[clip.role ?? 'music'] : 0,
        })),
        ...sounds.map((sound) => ({
          id: 'sequence:' + sound.id,
          start: sound.start / props.duration,
          end: clipEnd(sound) / props.duration,
          group: 0,
        })),
      ]),
    [baseClips, split, sounds, props.duration]
  );
  const metrics = reviewTrackMetrics(props.compact);
  const roleRows = useMemo(() => {
    if (!split || rows.size === 0) return undefined;
    const assigned: ReviewMusicRole[] = [];
    for (const { clip } of baseClips) {
      const row = rows.get(clip.id);
      if (row !== undefined) assigned[row] = clip.role ?? 'music';
    }
    for (const sound of sounds) {
      const row = rows.get('sequence:' + sound.id);
      if (row !== undefined) assigned[row] ??= 'music';
    }
    const counts = new Map<ReviewMusicRole, number>();
    for (const role of assigned) {
      if (role) counts.set(role, (counts.get(role) ?? 0) + 1);
    }
    const seen = new Map<ReviewMusicRole, number>();
    return assigned.map((role) => {
      if (counts.get(role) === 1) return { role, number: null };
      const next = (seen.get(role) ?? 0) + 1;
      seen.set(role, next);
      return { role, number: next };
    });
  }, [split, rows, baseClips, sounds]);
  const hasRoles = Boolean(roleRows?.length);
  const rowCount = Math.max(1, ...[...rows.values()].map((row) => row + 1));
  const guidePosition = preview?.guide ?? null;
  return (
    <ReviewTrackRow
      track={props.lane}
      muted={Boolean(props.muted)}
      label={props.label}
      icon={props.lane === 'music' ? Music : Mic}
      headerRows={
        roleRows?.length ? (
          <div data-review-role-rows="" className="flex min-w-0 flex-col">
            {roleRows.map((item) => (
              <div
                key={item.role + (item.number ?? 0)}
                data-review-role-row={item.role}
                className="flex min-w-0 items-center gap-1 pl-7 text-[11px] text-[var(--sniptale-color-text-muted)]"
                style={{ height: metrics.step }}
              >
                <span className="min-w-0 truncate">{translate(musicRoleLabelKey(item.role))}</span>
                {item.number && <span className="shrink-0 tabular-nums">{item.number}</span>}
              </div>
            ))}
          </div>
        ) : undefined
      }
      controls={props.trailing}
    >
      <div
        data-ui="gallery.videoReview.audioLane"
        data-audio-lane={props.lane}
        data-review-roles-expanded={hasRoles ? 'true' : undefined}
        {...dropProps}
        style={{
          height: rowCount * metrics.step,
        }}
      >
        {dropOverlay}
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
            onFadeClip={props.onFadeClip}
            onPreview={setPreview}
            onCommit={commit}
            onCancel={cancelDrag}
          />
        ))}
        {sounds.map((sound) => (
          <SequenceSoundBlock
            key={sound.id}
            sound={sound}
            busy={props.busy}
            compact={props.compact}
            muted={!!props.muted}
            row={rows.get('sequence:' + sound.id) ?? 0}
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
  onFadeClip?: ReviewAudioTimelineProps['onFadeClip'];
  onPreview(value: { clip: QuickEditAudioClip; guide: number | null } | null): void;
  onCommit(): void;
  onCancel(): void;
};

function ReviewAudioClipBlock(props: ReviewAudioClipBlockProps) {
  const display = props.sourceProjection?.display ?? props.projection?.display;
  const displaySnap =
    display && (props.shown.freezePlacement || props.sourceProjection?.audioTimeline);
  const isAnchored = Boolean(props.shown.sourceAnchor && props.voiceoverSegments);
  const clipMagnet = useReviewTimelineMagnet({
    domain: isAnchored ? 'source' : 'result',
  });
  const displayMagnet = useReviewTimelineMagnet({ domain: 'display' });
  const clip = props.clip;
  const asset = props.assets?.get(clip.assetId);
  const assetDuration = asset?.duration ?? props.waveforms?.get(clip.assetId)?.duration;
  const applyMove = (
    current: AudioDragState,
    clientX: number,
    bypass: boolean,
    commitUi = true
  ) => {
    applyAudioClipMove({
      props,
      current,
      clientX,
      bypass,
      commitUi,
      assetDuration,
      clipMagnet,
      displayMagnet,
    });
  };
  useTimelineDragScroll(props.dragging ? props.drag.current?.scroll : undefined, () => {
    const current = props.drag.current;
    if (!current?.scroll || current.original.id !== clip.id) return;
    if (props.busy) return props.onCancel();
    applyMove(current, current.scroll.clientX, current.bypass);
  });
  useReviewTimelineMagnetModifier(displayMagnet, (bypass) => {
    const current = props.drag.current;
    if (!current || !current.moved || current.original.id !== clip.id) return;
    applyMove(current, current.latestX, bypass);
  });
  const filename = asset?.filename || props.label;
  const silent = Boolean(props.shown.muted || props.shown.volume === 0 || props.cutSuppressed);
  const laneLabel = props.lane === 'music' ? translate(musicRoleLabelKey(clip.role)) : props.label;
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
      {...reviewAudioClipGesture(props, applyMove)}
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
            className={`@container/audio pointer-events-auto absolute inset-y-0 overflow-hidden rounded border
              ${reviewTimelineItemTone(props.selected)}`}
            style={{
              left: `${((left - start) / (end - start)) * 100}%`,
              width: `${((right - left) / (end - start)) * 100}%`,
            }}
          >
            <ReviewClipWaveform {...props} piece={piece} />
            {index === 0 ? (
              <ReviewAudioCaption
                label={filename}
                lane={props.lane}
                role={clip.role}
                silent={silent}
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
      {props.onFadeClip && (
        <AudioFadeHandles
          owner={clip}
          fades={props.shown}
          duration={props.shown.duration}
          selected={props.selected}
          editable={!props.busy && !props.dragging}
          change={(field, seconds, settle) =>
            runReviewBeforeAction(
              props.beforeAction,
              () => {
                props.onFadeClip?.(props.lane, clip.id, field, seconds);
                settle();
              },
              settle
            )
          }
        />
      )}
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
  const source = part
    ? part.kind === 'freeze'
      ? part.sourceStart
      : reviewSegmentSourceTime(part, time)
    : last.sourceEnd;
  const target = clip.sourceAnchor ? source : time;
  const duration = clip.sourceAnchor ? last.sourceEnd : last.resultEnd;
  return edge === 'move'
    ? moveQuickEditAudioClip(clip, target, duration, segments)
    : trimQuickEditAudioClip(clip, edge, target, duration, args.assetDuration, segments);
}

/** Evaluates one audio clip drag step at the latest pointer X and modifier state. */
function applyAudioClipMove(args: {
  props: ReviewAudioClipBlockProps;
  current: AudioDragState;
  clientX: number;
  bypass: boolean;
  commitUi: boolean;
  assetDuration: number | undefined;
  clipMagnet: ReviewTimelineMagnet;
  displayMagnet: ReviewTimelineMagnet;
}) {
  const { props, current, clientX, bypass, commitUi, assetDuration, clipMagnet, displayMagnet } =
    args;
  current.latestX = clientX;
  current.bypass = bypass;
  const publish = (value: { clip: QuickEditAudioClip; guide: number | null }) => {
    current.preview = value;
    if (commitUi) props.onPreview(value);
  };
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
    const delta = ((clientX - current.x) * display.duration) / current.width;
    const candidates = props.getSnapTimes().map((time) => display.resultToDisplay(time));
    const match = displayMagnet.range({
      edge: current.edge,
      start: range.start + delta,
      end: range.end + delta,
      candidates,
      threshold: (SNAP_THRESHOLD_PX * display.duration) / current.width,
      bypass,
    });
    const useEnd = match.edge === 'end';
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
              target: match.time,
              anchor,
              assetDuration,
            })
          : editIndependentAudioClip({
              clip: original,
              result: independent,
              segments: audioTimeline,
              edge,
              target: display.displayToResult(match.time),
              anchor,
              assetDuration,
            })
        : editHeldAudioPlacement({
            clip: original,
            display,
            placementDisplay: props.sourceProjection?.audioPlacementDisplay(),
            edge,
            target: match.time,
            anchor,
            assetDuration,
          });
    const nextBounds = resolveAudioClipDisplayBounds({
      lane: props.lane,
      clip,
      cutSuppressed: isReviewVoiceoverCut(clip, props.sourceProjection?.cuts),
      resultProjection: props.sourceProjection,
      anchoredProjection: props.anchoredProjection,
      voiceoverSegments: props.voiceoverSegments,
      duration: props.duration,
    });
    const acceptedDisplay = (useEnd ? nextBounds.end : nextBounds.start) * display.duration;
    const accepted = match.candidate !== null && Math.abs(acceptedDisplay - match.time) <= 1e-3;
    if (commitUi) displayMagnet.highlight(accepted ? match.target : null);
    publish({ clip, guide: accepted ? match.time / display.duration : null });
    return;
  }
  const range = reviewVoiceoverRange(original);
  const base = current.scroll
    ? original
    : { ...original, timelineStart: range.start, duration: range.end - range.start };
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
          ((clientX - current.x) / current.width) * display.duration
      )
    );
    const displayCandidates = [
      ...props.getSnapTimes().map((time) => display.resultToDisplay(time)),
      ...props.clips
        .filter((item) => item.id !== base.id && !item.dormant)
        .flatMap((item) => {
          const bounds = siblingBounds(retimeReviewVoiceover(item, props.voiceoverSegments));
          return [bounds.start * display.duration, bounds.end * display.duration];
        }),
    ];
    const match = displayMagnet.range({
      edge: 'end',
      start: originalBounds.start * display.duration,
      end: requestedDisplay,
      candidates: displayCandidates,
      threshold: (SNAP_THRESHOLD_PX * display.duration) / current.width,
      bypass,
    });
    const snappedDisplay = match.time;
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
    const nextBounds = siblingBounds(next);
    const accepted =
      match.candidate !== null && Math.abs(nextBounds.end * display.duration - match.time) <= 1e-3;
    if (commitUi) displayMagnet.highlight(accepted ? match.target : null);
    publish({ clip: next, guide: null });
    return;
  }
  const reference =
    current.original.timelineStart +
    (current.edge === 'end' ? current.original.duration / (current.original.tempo ?? 1) : 0);
  const delta = current.scroll
    ? ((clientX - current.x + current.scroll.offset()) * props.duration) / current.width
    : current.original.timeDomain === 'result' && display
      ? display.displayToResult(
          Math.max(
            0,
            Math.min(
              display.duration,
              display.resultToDisplay(reference, current.edge === 'end' ? 'end' : 'start') +
                ((clientX - current.x) * display.duration) / current.width
            )
          )
        ) - reference
      : (props.projection?.delta(current.sourceAtPointer, clientX - current.x, current.width) ??
        ((clientX - current.x) / current.width) * props.duration);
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
        const projected = projectReviewVoiceover([retimed], props.voiceoverSegments, holdPolicy);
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
  const requestedStart = base.timelineStart + delta;
  const movedEnd = mapped
    ? mapped.source(mapped.output(requestedStart) + playbackDuration, 'end')
    : requestedStart + span;
  const requestedEnd = current.edge === 'move' ? movedEnd : requestedStart + span;
  const match = clipMagnet.range({
    edge: current.edge,
    start: requestedStart,
    end: requestedEnd,
    extendFrom: current.scroll ? resultDuration : undefined,
    candidates,
    threshold: (SNAP_THRESHOLD_PX * props.duration) / current.width,
    bypass,
  });
  const useEnd = match.edge === 'end';
  const next =
    current.edge === 'start'
      ? trimQuickEditAudioClip(
          base,
          'start',
          match.time,
          resultDuration,
          assetDuration,
          props.voiceoverSegments
        )
      : current.edge === 'end'
        ? trimQuickEditAudioClip(
            base,
            'end',
            match.time,
            resultDuration,
            assetDuration,
            props.voiceoverSegments
          )
        : moveQuickEditAudioClip(
            base,
            useEnd
              ? mapped
                ? mapped.source(mapped.output(match.time) - playbackDuration)
                : match.time - span
              : match.time,
            current.scroll ? Math.max(resultDuration, match.time + span) : resultDuration,
            props.voiceoverSegments
          );
  const nextRange = reviewVoiceoverRange(next);
  const acceptedEdgeTime = useEnd ? nextRange.end : nextRange.start;
  const accepted = match.candidate !== null && Math.abs(acceptedEdgeTime - match.time) <= 1e-3;
  if (commitUi) clipMagnet.highlight(accepted ? match.target : null);
  const guide =
    current.edge === 'move' && accepted
      ? (props.projection?.position(match.candidate!, useEnd ? 'end' : 'start') ??
        match.candidate! / props.duration)
      : null;
  publish({ clip: next, guide });
}

/** Owns admission, capture, source-time trim/move preview and completion for one clip gesture. */
function reviewAudioClipGesture(
  props: ReviewAudioClipBlockProps,
  applyMove: (current: AudioDragState, clientX: number, bypass: boolean, commitUi?: boolean) => void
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
        scroll:
          mode === 'move' &&
          clip.binding === 'timeline' &&
          !clip.sourceAnchor &&
          !clip.freezePlacement
            ? timelineDragScroll(event.currentTarget, event.clientX)
            : undefined,
        admission,
        lane: props.lane,
        edge: mode,
        x: event.clientX,
        latestX: event.clientX,
        bypass: event.altKey,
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
      if (current.scroll) current.scroll.clientX = event.clientX;
      applyMove(current, event.clientX, event.altKey);
    },
    onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => {
      const current = props.drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (current.moved) {
        if (
          current.scroll ||
          event.clientX !== current.latestX ||
          event.altKey !== current.bypass
        ) {
          applyMove(current, event.clientX, event.altKey, false);
        }
      }
      props.onCommit();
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
          voiceoverOutputVisible={props.voiceoverOutputVisible}
          musicOutputVisible={props.musicOutputVisible}
          onToggleOutput={props.onToggleOutput}
          projection={props.projection}
          snapTimes={props.snapTimes}
          duration={props.duration}
          selectedId={props.selectedId}
          busy={props.busy}
          onSelect={props.onSelect}
          onMoveClip={props.onMoveClip}
          onTrimClip={props.onTrimClip}
          onFadeClip={props.onFadeClip}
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
    onFadeClip: props.onFadeClip,
    onPlaceHeldClip: props.onPlaceHeldClip,
    onImportFile: props.onImportFile,
    onToggleOutput: props.onToggleOutput,
    snapTimes: props.snapTimes,
  };
  const committed = useCommittedReviewAudioCommands(receivers);
  const commands = useMemo(
    () => ({
      beforeAction: ((action, refused) =>
        runReviewBeforeAction(
          committed.current.beforeAction,
          action,
          refused
        )) satisfies ReviewBeforeAction,
      onSelect: (id: string | null) => committed.current.onSelect(id),
      onMoveClip: (...args: Parameters<ReviewAudioTimelineProps['onMoveClip']>) =>
        committed.current.onMoveClip(...args),
      onTrimClip: (...args: Parameters<ReviewAudioTimelineProps['onTrimClip']>) =>
        committed.current.onTrimClip(...args),
      onFadeClip: (...args: Parameters<NonNullable<ReviewAudioTimelineProps['onFadeClip']>>) =>
        committed.current.onFadeClip?.(...args),
      onPlaceHeldClip: (lane: ReviewAudioLane, clip: QuickEditAudioClip) =>
        committed.current.onPlaceHeldClip?.(lane, clip),
      onImportFile: (...args: Parameters<ReviewClipLanesProps['onImportFile']>) =>
        committed.current.onImportFile(...args),
      onToggleOutput: (lane: ReviewAudioLane, visible: boolean) =>
        committed.current.onToggleOutput?.(lane, visible),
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
      voiceoverOutputVisible={props.voiceoverOutputVisible}
      musicOutputVisible={props.musicOutputVisible}
      voiceoverSegments={props.audio.voiceoverSegments}
      assets={props.assets}
      waveforms={props.waveforms}
      projection={props.projection}
      duration={props.duration}
      selectedId={props.selectedId}
      busy={props.busy}
      {...commands}
      onFadeClip={props.onFadeClip ? commands.onFadeClip : undefined}
      onToggleOutput={props.onToggleOutput ? commands.onToggleOutput : undefined}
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
      {LANES.map((lane) => {
        if (props.lane && props.lane !== lane.key) return null;
        const outputVisible =
          lane.key === 'voiceover'
            ? props.voiceoverOutputVisible !== false
            : props.musicOutputVisible !== false;
        return (
          <ReviewAudioClipLane
            compact={props.compact}
            key={lane.key}
            lane={lane.key}
            label={translate(lane.label)}
            muted={!outputVisible}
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
            onFadeClip={props.onFadeClip}
            onPlaceHeldClip={props.onPlaceHeldClip}
            onDropFile={(file: File, timelineTime: number) =>
              props.onImportFile(file, lane.key, timelineTime)
            }
            trailing={
              <>
                {props.onToggleOutput ? (
                  <ReviewTrackVisibilityButton
                    track={lane.key}
                    label={translate('gallery.videoReview.audioEnabled')}
                    enabled={outputVisible}
                    disabled={props.busy}
                    className={`${reviewTrackStatusButtonClassName} !h-7 !min-h-7 !w-7 !px-1`}
                    onToggle={() =>
                      (props.beforeAction ?? ((action) => action()))(() =>
                        props.onToggleOutput?.(lane.key, !outputVisible)
                      )
                    }
                    icon={outputVisible ? Volume2 : VolumeX}
                  />
                ) : null}
              </>
            }
          />
        );
      })}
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
  const drop = props.onDropFile;
  const computeTime = (
    event: Pick<DragEvent<HTMLDivElement>, 'currentTarget' | 'clientX' | 'altKey'>
  ) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (props.projection?.audioTimeline && rect.width > 0) {
      const display = props.projection.display;
      const time = ((event.clientX - rect.left) / rect.width) * display.duration;
      return Math.max(0, display.displayToResult(time));
    }
    const sourceDuration = props.projection?.originalDuration ?? props.duration;
    const sourceTime =
      rect.width > 0
        ? reviewTimelinePointerSource(event.clientX, rect, sourceDuration, props.projection)
        : 0;
    return props.lane === 'voiceover'
      ? Math.max(0, Math.min(sourceTime, sourceDuration))
      : (props.projection?.output(sourceTime) ?? Math.max(0, Math.min(sourceTime, props.duration)));
  };

  const { handlers, overlay, active } = useTimelineMediaDrop({
    duration: props.duration,
    blocked: props.busy,
    computeTime,
    inspect(items) {
      const hasAudio = items.some((item) => item.kind === 'file' || item.mediaKind === 'audio');
      const hasVisual = items.some((item) => item.kind === 'library' && item.mediaKind !== 'audio');
      if (!hasAudio || hasVisual) {
        return { blocked: translate('gallery.videoReview.batchDropVisualOnAudioBlocked') };
      }
      const spanDuration = items.reduce(
        (sum, item) => (item.kind === 'library' && item.duration ? sum + item.duration : sum),
        0
      );
      return { spanDuration: spanDuration > 0 ? spanDuration : undefined };
    },
    onDrop(request) {
      if (!drop) return;
      if (request.kind === 'files' && request.files.length === 1) {
        const only = request.files[0]!;
        const kind = classifyBatchFile(only);
        if (kind === 'audio' || kind === null) {
          drop(only, request.time);
          return;
        }
      }
      const dispatched = dispatchTimelineDrop({ ...request, audioLane: props.lane });
      if (!dispatched && request.kind === 'files') {
        const firstAudio = request.files.find((file) => classifyBatchFile(file) === 'audio');
        if (firstAudio) drop(firstAudio, request.time);
      }
    },
  });

  return drop
    ? {
        ...handlers,
        overlay,
        'data-drop-active': active ? 'true' : undefined,
        className: `relative h-8 rounded bg-[var(--sniptale-color-surface-hover)] ${
          active
            ? 'outline-2 outline-offset-[-1px] outline-[var(--sniptale-color-border-accent-strong)]'
            : ''
        }`,
      }
    : {
        overlay: null,
        'data-review-drop-scope': '',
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
