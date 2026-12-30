import { ClipboardContext } from './project-clipboard';
import { useStructure } from './project-structure';
import { StructureOverview, SceneDragPreview } from './structure-strip';
import { clipEnd } from '../../features/video/review/montage/clock';
import { InsertMonitorContext } from './sequence-insert-preview';
import { intervalImpact, sequenceGapAt } from './sequence-ranges';
import { ReviewCompositionRow, SequenceControlsContext } from './sequence-controls';
import {
  videoDetail,
  videoItemOwner,
  VideoDocumentContext,
  VideoOwnerContext,
  VideoRowsContext,
} from './sequence-rows';
import { ReviewTimelineHints } from './timeline-hints';
import { ReviewPlaybackPresentationClockContext } from './playback-presentation-clock';
import { reviewTransitionDisplayRange } from '../../features/video/review/transition-edit';
import { createReviewDisplayMap } from '../../features/video/review/timeline';
import { Keyboard, Mouse } from 'lucide-react';
import {
  attachReviewMarkerVisualAnchor,
  reviewInteractionFamily,
  reviewMarkerVisualAnchor,
} from '../../features/video/review/interaction-timeline';
import {
  anchorReviewVisualDisplay,
  displayReviewVisualAnchor,
  reviewVisualAnchorDuration,
} from '../../features/video/review/visual-anchor';

import { ReviewTrackVisibilityButton } from './track-row';
import { ReviewTimelinePanes } from './timeline-panes';
import {
  ReviewTimelineResizeGuide,
  type ReviewBoundaryDraft,
  type ReviewKeyDropHandle,
  type ReviewResizeCommitHandle,
} from './timeline-resize-guide';
import type { RecordingTelemetryCapabilities } from '../../features/video/project/types';
import {
  memo,
  useContext,
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import { REVIEW_SEQUENCE_ORDER, REVIEW_TRACK_ORDER } from './track-order';
import type {
  QuickEditTrack,
  ReviewTimelineTrack,
} from '../../features/video/review/advanced/types';
import { reviewTrackStatusButtonClassName } from './controls';
import type { ReviewClickAnimation } from '../../features/video/review/advanced/click-animation';
import {
  ReviewPlaybackRangeOverlay,
  useReviewRulerRange,
  type ReviewFrameStep,
} from './ruler-range';
import type { ReviewPlaybackRange } from './playback-range';
import type { ReviewBeforeAction } from './note-transitions';
import { Eye, EyeOff } from 'lucide-react';
import { ReviewTrackRow, ReviewTrackCuts, reviewTrackMetrics } from './track-row';
import { createTrackProjection } from './track-projection';
import { ReviewPlayhead, ReviewRulerRow, ReviewToolbar } from './timeline-chrome';
import { ReviewCommentMarkers, TaskRailContext, useTaskDraft } from './timeline-comment-markers';
import { ReviewSourceLane, type ReviewSourceLaneContentProps } from './timeline-selection';
import type {
  ComponentProps,
  ReactNode,
  CSSProperties,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { translate, useAppLocale } from '../../platform/i18n';
import type {
  ReviewAnchor,
  ReviewAnnotation,
  ReviewEdit,
  ReviewTransitionPlacement,
} from '../../features/video/review/types';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import { ReviewTelemetryStrip, type ReviewCursorTimelineInteractions } from './timeline-telemetry';
import {
  planeTimeFromBounds,
  useReviewTimelinePlaneDrag,
  type ReviewTimelinePlanePreviewSource,
} from './timeline-drag';
import {
  ReviewTimelinePointerCaptureContext,
  type ReviewTimelinePointerCapture,
  type ReviewAuthoredSelectionDisplay,
} from './use-review-selection';
import {
  useReviewTimelineHover,
  type ReviewPlacementHints,
  type ReviewTimelineHoverReleaseSample,
} from './timeline-hover';
import {
  useReviewTimelineGeometry,
  useReviewTimelineNavigation,
  useReviewToolLaneNavigation,
} from './timeline-geometry';
import { reviewTimeLabel } from './controls';
import { createReviewTimeMap } from '../../features/video/review/timeline';
import { heldAudioDisplayRange } from '../../features/video/review/held-audio-edit';

export type ReviewTimelineZoomAnchor =
  | number
  | {
      heldAudio: Parameters<typeof heldAudioDisplayRange>[0];
    }
  | { result: number }
  | null;

export type ReviewTimelinePreviewCallbacks = {
  onHoverIntent?: ((starting: boolean, awaitSelectionClick?: boolean) => void) | undefined;
  onHoverTime?: ((time: number | null, resultTime?: number) => void) | undefined;
  onResizePreviewTime?:
    | ((time: number | null, resultTime?: number, draft?: ReviewBoundaryDraft) => void)
    | undefined;
  onResizePreviewRelease?: ((time: number, resultTime?: number) => void) | undefined;
  onKeyDropBegin?: (() => ReviewKeyDropHandle) | undefined;
};

type TimelineProps = ReviewCursorTimelineInteractions &
  ReviewSourceLaneContentProps &
  ReviewTimelinePreviewCallbacks & {
    onResizeCommitScope?: ((active: boolean) => void) | undefined;
    onHistoryRange?: ((range: { start: number; end: number }) => void) | undefined;
    cursorArchiveAvailable?: boolean | undefined;
    sourceId?: string | undefined;
    interactionEditor?: import('./interaction-editor').ReviewInteractionEditor | undefined;
    keyboardEnabled?: boolean | undefined;
    retainedActionTracks?: ReadonlyMap<string, string> | undefined;
    mouseEnabled?: boolean | undefined;
    onToggleFamily?(family: 'keyboard' | 'mouse'): void;
    actionsEnabled?: boolean | undefined;
    onToggleActions?: (() => void) | undefined;
    keyAnimations?:
      | readonly import('../../features/video/project/action-feedback/key-animation').ReviewKeyAnimation[]
      | undefined;
    clickAnimations?: readonly ReviewClickAnimation[] | undefined;
    fillHeight?: boolean | undefined;
    sourceCompact?: boolean | undefined;
    compactTrackList?: boolean | undefined;
    placementHints?: ReviewPlacementHints | undefined;
    beforeAction?: ReviewBeforeAction | undefined;
    busy?: boolean;
    playbackRange?: ReviewPlaybackRange | null | undefined;
    noteRangeSelection?: boolean | undefined;
    onPlaybackRange?: ((range: ReviewPlaybackRange | null) => void) | undefined;
    onPause?: (() => void) | undefined;
    annotationTool?: boolean;
    annotationDrawing?: boolean;
    sourceRangeTool?: boolean;
    sourceRangeKind?: 'cut' | 'speed' | undefined;
    duration: number;
    resultTime?: number | null;
    resultDuration?: number;
    onFrameStep?: ReviewFrameStep | undefined;
    onSeekResult?: ((time: number) => void) | undefined;
    onFreezeDurationChange?: ((edit: ReviewEdit, duration: number) => unknown) | undefined;
    onFreezeMove?: ((edit: ReviewEdit, time: number) => unknown) | undefined;
    sourceLaneEdits?: readonly ReviewEdit[];
    snapClock?: { output(time: number): number; fromDisplay?(time: number): number } | undefined;
    time: number;
    playing: boolean;
    navigationRevision?: number | undefined;
    zoomAnchor?: ReviewTimelineZoomAnchor | undefined;
    authoredSelectionDisplay?: ReviewAuthoredSelectionDisplay | undefined;
    historyControls?: ReactNode;
    utilityControls?: ReactNode;
    navigationControls?: ReactNode;
    modeControl?: ReactNode;
    inspectorControls?: ReactNode;
    tools?: ReactNode;
    trackControls?: ReactNode;
    expandedTools?: boolean;
    cursorMotionTrack?: ReactNode;
    zoomTrack?: ReactNode;
    webcamTrack?: ReactNode;
    audioTracks?: Partial<Record<'originalAudio' | 'voiceover' | 'music', ReactNode>>;
    trackOrder?: readonly ReviewTimelineTrack[];
    stylePinned?: boolean;
    textTrack?: ReactNode;
    annotationEffectsTrack?: ReactNode;
    canvasGraphicsTrack?: ReactNode;
    boundaries?: readonly number[];
    snapTimes?: readonly number[] | undefined;
    onRangeCommit?(range: ReviewAnchor): void;
    onTextRangeCommit?: ((range: Extract<ReviewAnchor, { kind: 'range' }>) => void) | undefined;
    onTrackRangeCommit?: ((range: Extract<ReviewAnchor, { kind: 'range' }>) => void) | undefined;
    onFocusRangeCommit?: ((range: ReviewAnchor) => void) | undefined;
    onFocusRangePreview?: ((range: ReviewAnchor | null) => void) | undefined;
    originalRangeTool?: boolean;
    snapRangePreview?: boolean;
    onChangeEdit?(
      edit: ReviewEdit,
      range: ReviewAnchor,
      placement?: ReviewTransitionPlacement
    ): boolean | void | Promise<boolean | void>;
    onEdit?(edit: ReviewEdit): void;
    markers: readonly ReviewTelemetryMarker[];
    captureCapabilities?: RecordingTelemetryCapabilities | null | undefined;
    selectedTelemetryRef?: ReviewTelemetryMarker['ref'];
    onSeek(time: number, snap?: boolean): void;
    onClearSelection?(): void;
    onSelect(value: ReviewAnchor): void;
    onPlay(): void;
    onOpenExport?: (() => void) | undefined;
    exportActive?: boolean | undefined;

    actionsTrackVisible?: boolean;
    onMarker(marker: ReviewTelemetryMarker): void;
    onComment(annotation: ReviewAnnotation): void;
    fixedCommentIds?: ReadonlySet<string> | undefined;
    onMoveComment?:
      | ((note: ReviewAnnotation, anchor: ReviewAnchor) => Promise<boolean>)
      | undefined;
  };

const TIMELINE_POINTER_EXCLUDED = [
  '[data-ui="gallery.videoReview.ruler"]',
  '[data-ui="gallery.videoReview.trackHeader"]',
  '[data-playback-range-edge]',
  '[data-edge]',
  '[data-audio-edge]',
  '[data-zoom-edge]',
  '[data-motion-edge]',
  '[data-press-edge]',
  '[data-fade-edge]',
  '[data-text-edge]',
  '[data-annotation-effect-edge]',
  '[data-dragging="true"]',
  '[data-review-dragging="true"]',
].join(',');

const TIMELINE_POINTER_TARGETS = [
  'button',
  '[role="button"]',
  '[data-ui="gallery.videoReview.editBlock"]',
  '[data-ui="gallery.videoReview.freezeBlock"]',
  '[data-ui="gallery.videoReview.sourceStyleBlock"]',
  '[data-audio-id]',
  '[data-text-id]',
].join(',');

function captureTimelinePointer(
  timelinePointer: ReviewTimelinePointerCapture | null,
  event: ReactPointerEvent<HTMLDivElement>,
  duration: number,
  gutter: number
) {
  if (!timelinePointer) return;
  const target = event.target instanceof Element ? event.target : null;
  if (
    !target ||
    target.closest(TIMELINE_POINTER_EXCLUDED) !== null ||
    target.closest(TIMELINE_POINTER_TARGETS) === null
  ) {
    timelinePointer.clear();
    return;
  }
  const bounds = event.currentTarget.getBoundingClientRect();
  if (event.clientX < bounds.left + gutter) {
    timelinePointer.clear();
    return;
  }
  timelinePointer.capture(
    event.pointerId,
    event.clientX,
    planeTimeFromBounds(bounds, event.clientX, duration, gutter)
  );
}

/** One source lane, with an independent ruler/playhead rather than browser slider chrome. */
function ReviewTimelineSurface(
  props: Omit<TimelineProps, 'zoomAnchor'> & { zoomAnchor?: number | null | undefined }
) {
  const clipboard = useContext(ClipboardContext);
  const insertMonitor = useContext(InsertMonitorContext);
  const sequence = useContext(SequenceControlsContext);
  const extended = !!sequence && sequence.cuts?.mode !== 'basic';
  const { viewport, gutter, width } = useReviewTimelineGeometry();
  const { zoom, navigation, navigate, onZoom, wheelTarget, follow } = useReviewTimelineNavigation(
    { ...props, extended },
    {
      viewport,
      gutter,
      width,
    }
  );
  // Fit uses the full viewport. An edge drag can still extend the workspace at any scale.
  const reserve = zoom > 1 ? 12 : 0;
  const { onHistoryRange, duration } = props;
  const reportedHistory = useRef<{
    report: NonNullable<TimelineProps['onHistoryRange']>;
    start: number;
    end: number;
  } | null>(null);
  const reportHistoryRange = useCallback(() => {
    if (!onHistoryRange) return;
    const start = Math.max(
      0,
      Math.min(
        duration,
        ((viewport.current?.scrollLeft ?? 0) / Math.max(1, width * zoom)) * duration
      )
    );
    const span = duration / zoom;
    const end = Math.max(start, Math.min(duration, start + span));
    if (!Number.isFinite(start) || !Number.isFinite(end)) return;
    const previous = reportedHistory.current;
    if (previous?.report === onHistoryRange && previous.start === start && previous.end === end)
      return;
    reportedHistory.current = { report: onHistoryRange, start, end };
    onHistoryRange({ start, end });
  }, [onHistoryRange, duration, width, zoom, viewport]);
  useEffect(() => reportHistoryRange(), [reportHistoryRange]);
  const ruler = useReviewRulerRange({
    ...props,
    range: props.playbackRange ?? null,
    navigation,
    onChange: (range) => props.onPlaybackRange?.(range),
  });
  const activeLane = useReviewToolLaneNavigation(viewport, {
    focus: !!props.onFocusRangeCommit,
    original: !!props.originalRangeTool,
    source: !!props.sourceRangeTool,
    annotation: !!props.annotationTool,
  });
  const plane = useReviewTimelinePlaneDrag({ ...props, gutter });
  const timelinePointer = useContext(ReviewTimelinePointerCaptureContext);
  const hover = useReviewTimelineHover({
    plane: plane.plane,
    viewport,
    onPreview: props.onHoverTime,
    placementHints: props.placementHints,
    busy: !!props.busy,
    duration: props.duration,
    gutter,
    width,
    zoom,
    annotationEnabled: !!props.annotationDrawing,
    focusEnabled: !!props.onFocusRangeCommit,
    originalEnabled: !!props.originalRangeTool,
    sourceRangeTool: !!props.sourceRangeTool,
    snapRangePreview: !!props.snapRangePreview,
    boundaries: props.boundaries,
  });
  const { applyRelease } = hover;
  const hoverIntent = useRef<{ pointerId: number } | null>(null);
  const resizeBoundaryActive = useRef(false);
  const pendingResizeRelease = useRef<{
    pointerId: number;
    sample: ReviewTimelineHoverReleaseSample;
  } | null>(null);
  const pendingResizeApproval = useRef<{
    pointerId: number;
    cancelGuide(): void;
  } | null>(null);
  const approvedResizeRelease = useRef<{
    pointerId: number;
    sample: ReviewTimelineHoverReleaseSample;
  } | null>(null);
  const resizeReleasePointer = useRef<number | null>(null);
  const busyRef = useRef(!!props.busy);
  busyRef.current = !!props.busy;
  const latestOnHoverTime = useRef(props.onHoverTime);
  latestOnHoverTime.current = props.onHoverTime;
  const latestOnResizePreviewTime = useRef(props.onResizePreviewTime);
  latestOnResizePreviewTime.current = props.onResizePreviewTime;
  const latestOnResizePreviewRelease = useRef(props.onResizePreviewRelease);
  latestOnResizePreviewRelease.current = props.onResizePreviewRelease;
  const cancelPendingResizeApproval = useCallback(() => {
    const approved = approvedResizeRelease.current;
    if (approved) {
      approvedResizeRelease.current = null;
      latestOnHoverTime.current?.(null);
    }
    const approval = pendingResizeApproval.current;
    if (!approval) return;
    pendingResizeApproval.current = null;
    approval.cancelGuide();
  }, []);
  const handleResizeBoundaryActive = useCallback((active: boolean) => {
    resizeBoundaryActive.current = active;
    if (!active) pendingResizeRelease.current = null;
  }, []);
  const handleResizeBoundaryCommit = useCallback(() => {
    const pending = pendingResizeRelease.current;
    pendingResizeRelease.current = null;
    if (!pending) return;
    const onResizePreviewRelease = latestOnResizePreviewRelease.current;
    if (!onResizePreviewRelease) return;
    resizeReleasePointer.current = pending.pointerId;
    const released = applyRelease(pending.sample);
    onResizePreviewRelease(released);
  }, [applyRelease]);
  const handleResizeBoundaryCommitPending = useCallback(
    (cancelGuide: () => void): ReviewResizeCommitHandle | null => {
      const pending = pendingResizeRelease.current;
      pendingResizeRelease.current = null;
      if (!pending || !latestOnResizePreviewRelease.current) return null;
      cancelPendingResizeApproval();
      const approval = { pointerId: pending.pointerId, cancelGuide };
      pendingResizeApproval.current = approval;
      return {
        approve() {
          if (pendingResizeApproval.current !== approval) return;
          pendingResizeApproval.current = null;
          const onResizePreviewRelease = latestOnResizePreviewRelease.current;
          if (!onResizePreviewRelease) return;
          if (busyRef.current) {
            approvedResizeRelease.current = pending;
            onResizePreviewRelease(pending.sample.time);
            return;
          }
          const released = applyRelease(pending.sample);
          onResizePreviewRelease(released);
        },
        cancel() {
          if (pendingResizeApproval.current === approval) pendingResizeApproval.current = null;
        },
      };
    },
    [applyRelease, cancelPendingResizeApproval]
  );
  // Restore the approved hover marker after useReviewTimelineHover's busy-exit clear runs.
  useEffect(() => {
    if (props.busy) return;
    const approved = approvedResizeRelease.current;
    if (!approved) return;
    approvedResizeRelease.current = null;
    applyRelease(approved.sample);
  }, [props.busy, applyRelease]);
  const handleResizeBoundaryTime = useCallback(
    (time: number | null, draft?: ReviewBoundaryDraft) => {
      if (draft) latestOnResizePreviewTime.current?.(time, undefined, draft);
      else latestOnResizePreviewTime.current?.(time);
    },
    []
  );
  const startHoverIntent = (pointerId: number) => {
    if (hoverIntent.current) return;
    hoverIntent.current = { pointerId };
    props.onHoverIntent?.(true);
  };
  const releaseHoverIntent = (pointerId: number, awaitSelectionClick = false) => {
    if (!hoverIntent.current || hoverIntent.current.pointerId !== pointerId) return false;
    hoverIntent.current = null;
    if (awaitSelectionClick) props.onHoverIntent?.(false, true);
    else props.onHoverIntent?.(false);
    return true;
  };
  const order = props.trackOrder ?? (sequence ? REVIEW_SEQUENCE_ORDER : REVIEW_TRACK_ORDER);
  const showInterval =
    sequence?.active &&
    !sequence.selectedObject &&
    !sequence.editing &&
    !sequence.clip &&
    !sequence.focus.styleLane &&
    sequence.focus.positionId === undefined;
  const intervalHighlight = useMemo(
    () =>
      showInterval ? (
        <SequenceIntervalHighlight previewSource={plane.previewSource} range={ruler.range} />
      ) : null,
    [showInterval, plane.previewSource, ruler.range]
  );
  const rows: Partial<Record<QuickEditTrack, ReactNode>> = {
    keyboard: <ReviewTimelineEvents {...props} family="keyboard" width={width} zoom={zoom} />,
    mouse: <ReviewTimelineEvents {...props} family="mouse" width={width} zoom={zoom} />,
    source: (
      <ReviewPlaneSourceLane
        intervalHighlight={intervalHighlight}
        previewSource={plane.previewSource}
        selection={props.selection}
        annotations={props.annotations}
        selectedAnnotationId={props.selectedAnnotationId}
        hoveredAnnotation={props.hoveredAnnotation}
        hoveredAnnotationId={props.hoveredAnnotationId}
        edits={props.sourceLaneEdits ?? props.edits ?? EMPTY_EDITS}
        selectedEditId={props.selectedEditId}
        sourceStyles={props.sourceStyles}
        sourceDisplay={props.sourceDisplay}
        sourceDuration={props.sourceDuration}
        sourceEdits={props.sourceEdits}
        selectedSourceStyleId={props.selectedSourceStyleId}
        sourceCompact={props.sourceCompact}
        rangeEnabled={!props.onFocusRangeCommit && !props.originalRangeTool}
        drawingKind={props.sourceRangeKind}
        freezeRangeEnabled={!props.busy}
        snapClock={props.snapClock}
        duration={props.duration}
        time={props.time}
        {...(props.boundaries !== undefined ? { boundaries: props.boundaries } : {})}
        snapTimes={props.snapTimes}
        snapToKeyframes={!!props.boundaries}
        beforeAction={props.beforeAction}
        {...(props.onEdit !== undefined ? { onEdit: props.onEdit } : {})}
        {...(props.onChangeEdit !== undefined ? { onChangeEdit: props.onChangeEdit } : {})}
        onSeek={props.onSeek}
        onSelect={props.onSelect}
        onComment={props.onComment}
        onSelectSourceStyle={props.onSelectSourceStyle}
        onChangeSourceStyle={props.onChangeSourceStyle}
        onChangeCutTransition={props.onChangeCutTransition}
        onPreviewCutTransition={props.onPreviewCutTransition}
      />
    ),
    webcam: props.webcamTrack,
    zoom: props.zoomTrack,
    cursorMotion: props.cursorMotionTrack,
    text: props.textTrack,
    annotationEffects: props.annotationEffectsTrack,
    ...props.audioTracks,
  };
  const displayedRange =
    ruler.range ??
    (props.selection.kind === 'range' ? props.authoredSelectionDisplay?.range : null) ??
    null;
  const isRulerDraft = ruler.range !== null && ruler.range !== (props.playbackRange ?? null);
  const selectedAnnotation =
    props.selectedAnnotationId != null
      ? (props.annotations.find((item) => item.id === props.selectedAnnotationId) ?? null)
      : null;
  const matchesSelectedAnnotationRange =
    !isRulerDraft &&
    displayedRange !== null &&
    selectedAnnotation?.anchor.kind === 'range' &&
    Math.abs(displayedRange.start - selectedAnnotation.anchor.start) <= 1e-3 &&
    Math.abs(displayedRange.end - selectedAnnotation.anchor.end) <= 1e-3;
  const noteRangeSelection =
    !isRulerDraft &&
    displayedRange !== null &&
    (matchesSelectedAnnotationRange || !!props.noteRangeSelection);
  const timelineHeight =
    sequence && !props.fillHeight
      ? 'max-h-[max(var(--timeline-min,0px),var(--review-stacked-timeline-floor,0px),min(44dvh,calc(100dvh-296px)))]'
      : reviewTimelineHeightClass(props);
  return (
    <section
      ref={wheelTarget}
      data-ui="gallery.videoReview.timeline"
      data-active-tool-lane={activeLane ?? undefined}
      data-review-note-range={noteRangeSelection ? 'true' : undefined}
      className={`@container relative flex min-h-0 ${timelineHeight} min-w-0 max-w-full shrink-0 flex-col
        overflow-hidden`}
    >
      <ReviewTimelineHints />
      <StructureOverview />
      <div
        inert={insertMonitor?.active}
        className="shrink-0"
        data-ui="gallery.videoReview.timelineChrome"
      >
        <ReviewToolbar
          {...props}
          playbackRange={props.playbackRange}
          onClearPlaybackRange={ruler.clear}
          navigation={navigation}
          onNavigate={navigate}
          resultDuration={
            props.resultDuration ??
            createReviewTimeMap(props.duration, props.edits ?? []).getDuration()
          }
          zoom={zoom}
          onPlay={() => (props.beforeAction ?? ((action) => action()))(props.onPlay)}
          onZoom={onZoom}
        />
      </div>
      <ReviewTimelinePanes
        viewport={viewport}
        busy={props.busy}
        compactWidth={props.compactTrackList}
      >
        <div
          ref={viewport}
          data-ui="gallery.videoReview.timelineViewport"
          style={{
            overflowX: !extended && zoom === 1 ? 'hidden' : 'auto',
            scrollbarGutter: 'stable',
          }}
          onScroll={() => {
            cancelPendingResizeApproval();
            follow.onScroll();
            hover.clear();
            reportHistoryRange();
          }}
          {...follow.interaction}
          className={`sniptale-scroll-compact w-full min-h-0 min-w-0 max-w-full overflow-auto overscroll-contain
          ${props.fillHeight ? 'flex-1' : ''}`}
        >
          <div
            data-review-workspace={extended ? '' : undefined}
            className={extended ? 'overflow-clip' : 'contents'}
            style={
              extended
                ? {
                    boxSizing: 'content-box',
                    width: 100 * zoom + '%',
                    paddingRight: `calc(${reserve}% + var(--review-extension, 0px))`,
                  }
                : undefined
            }
          >
            <div
              ref={plane.plane}
              data-ui="gallery.videoReview.timePlane"
              data-active-tool-lane={activeLane ?? undefined}
              onContextMenu={(event) => {
                if (!clipboard?.canPaste || event.defaultPrevented) return;
                const bounds = event.currentTarget.getBoundingClientRect();
                if (event.clientX < bounds.left + gutter) return;
                event.preventDefault();
                const time = planeTimeFromBounds(bounds, event.clientX, props.duration, gutter);
                const row = [...(sequence?.focus.placementRows.current ?? [])].find(([, node]) => {
                  const rect = node.getBoundingClientRect();
                  return event.clientY >= rect.top && event.clientY <= rect.bottom;
                });
                clipboard.menu({ time, trackId: row?.[0] }, event.clientX, event.clientY);
              }}
              role="slider"
              tabIndex={0}
              aria-label={translate('gallery.videoReview.position')}
              aria-valuemin={0}
              aria-valuemax={props.duration}
              aria-valuenow={props.time}
              aria-valuetext={reviewTimeLabel(props.time)}
              className={`relative pb-2 outline-none focus-visible:ring-1
            focus-visible:ring-inset focus-visible:ring-[var(--sniptale-color-accent)]
            ${extended ? '' : 'overflow-clip'}`}
              style={
                {
                  // CSS follows the resized viewport before ResizeObserver can update ruler measurements.
                  width:
                    extended || zoom === 1
                      ? '100%'
                      : `calc(${zoom * 100}% - ${gutter * (zoom - 1)}px)`,
                  '--review-tail': extended
                    ? `calc(${reserve / zoom}% + var(--review-extension, 0px))`
                    : undefined,
                  '--review-track-gutter': `${gutter}px`,
                } as CSSProperties
              }
              onPointerDownCapture={(event) => {
                if (event.target instanceof Element && event.target.closest('.story-rail')) return;
                cancelPendingResizeApproval();
                pendingResizeRelease.current = null;
                resizeReleasePointer.current = null;
                if (event.target instanceof Node && event.currentTarget.contains(event.target)) {
                  if (event.button === 0) {
                    startHoverIntent(event.pointerId);
                    if (event.ctrlKey || event.metaKey || event.shiftKey) timelinePointer?.clear();
                    else captureTimelinePointer(timelinePointer, event, props.duration, gutter);
                  } else {
                    timelinePointer?.clear();
                  }
                  hover.clear();
                }
              }}
              onDoubleClick={(event) => {
                if (
                  !sequence?.selectInterval ||
                  sequence.blocked ||
                  sequence.configuring ||
                  sequence.editing ||
                  props.busy ||
                  event.defaultPrevented ||
                  event.button !== 0 ||
                  event.shiftKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.altKey
                )
                  return;
                // Pointer capture can retarget both clicks to the time plane.
                const planeNode = event.currentTarget;
                const hit =
                  event.target === planeNode
                    ? planeNode.ownerDocument.elementFromPoint(event.clientX, event.clientY)
                    : event.target;
                if (
                  !(hit instanceof Element) ||
                  !planeNode.contains(hit) ||
                  hit.closest(TIMELINE_POINTER_EXCLUDED) ||
                  hit.closest(TIMELINE_POINTER_TARGETS)
                )
                  return;
                const row = hit.closest('[data-review-clip-row]');
                const trackId =
                  row?.closest<HTMLElement>('[data-review-owner]')?.dataset['reviewOwner'];
                const displayed = sequence.cuts?.sequence ?? sequence.sequence;
                const track = displayed.tracks.find((item) => item.id === trackId);
                if (!track || track.locked) return;
                const time = planeTimeFromBounds(
                  planeNode.getBoundingClientRect(),
                  event.clientX,
                  props.duration,
                  gutter
                );
                const interval = sequenceGapAt(track, time);
                if (interval) sequence.select({ trackId: track.id, interval });
              }}
              onPointerDown={plane.onPointerDown}
              onPointerMoveCapture={(event) => {
                cancelPendingResizeApproval();
                pendingResizeRelease.current = null;
                resizeReleasePointer.current = null;
                timelinePointer?.move(event.pointerId, event.clientX);
                if (
                  event.target instanceof Element &&
                  event.target.closest('[data-playback-range-edge]')
                ) {
                  hover.clear();
                  return;
                }
                if (event.target instanceof Node && event.currentTarget.contains(event.target))
                  hover.move(event, plane.activeLane());
                else hover.clear();
              }}
              onPointerMove={plane.onPointerMove}
              onKeyDown={(event) => {
                if (
                  event.target === event.currentTarget &&
                  !event.shiftKey &&
                  (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
                )
                  ruler.interaction.onKeyDown?.(event);
              }}
              onKeyDownCapture={() => {
                timelinePointer?.clear();
              }}
              onClick={() => {
                timelinePointer?.clear();
              }}
              onBlurCapture={(event) => {
                // A pending commit makes its row inert after pointer release.
                if (
                  event.relatedTarget === null &&
                  event.target.closest('[inert]') &&
                  document.activeElement === document.body
                )
                  event.currentTarget.focus({ preventScroll: true });
              }}
              onPointerUpCapture={(event) => {
                timelinePointer?.release(event.pointerId);
                pendingResizeRelease.current = null;
                if (
                  props.onResizePreviewRelease &&
                  resizeBoundaryActive.current &&
                  event.button === 0 &&
                  event.buttons === 0 &&
                  (!event.pointerType ||
                    event.pointerType === 'mouse' ||
                    event.pointerType === 'pen') &&
                  !(
                    event.target instanceof Element &&
                    event.target.closest('[data-playback-range-edge]')
                  )
                ) {
                  const sample = hover.sampleRelease(event);
                  if (sample) pendingResizeRelease.current = { pointerId: event.pointerId, sample };
                }
              }}
              onPointerUp={(event) => {
                pendingResizeRelease.current = null;
                plane.onPointerUp(event);
                releaseHoverIntent(
                  event.pointerId,
                  event.target instanceof Element &&
                    !event.target.closest(TIMELINE_POINTER_EXCLUDED) &&
                    !!event.target.closest(TIMELINE_POINTER_TARGETS)
                );
                if (resizeReleasePointer.current === event.pointerId) {
                  resizeReleasePointer.current = null;
                  return;
                }
                hover.clear();
              }}
              onPointerCancelCapture={(event) => {
                cancelPendingResizeApproval();
                pendingResizeRelease.current = null;
                timelinePointer?.clear(event.pointerId);
              }}
              onPointerCancel={(event) => {
                cancelPendingResizeApproval();
                pendingResizeRelease.current = null;
                resizeReleasePointer.current = null;
                plane.onPointerCancel();
                releaseHoverIntent(event.pointerId);
                hover.clear();
              }}
              onLostPointerCapture={(event) => {
                pendingResizeRelease.current = null;
                if (
                  resizeReleasePointer.current === event.pointerId ||
                  pendingResizeApproval.current?.pointerId === event.pointerId ||
                  approvedResizeRelease.current?.pointerId === event.pointerId
                ) {
                  if (resizeReleasePointer.current === event.pointerId)
                    resizeReleasePointer.current = null;
                  releaseHoverIntent(event.pointerId);
                  return;
                }
                cancelPendingResizeApproval();
                if (
                  event.target instanceof Node &&
                  event.currentTarget.contains(event.target) &&
                  releaseHoverIntent(event.pointerId)
                )
                  hover.clear();
              }}
              onPointerLeave={() => {
                cancelPendingResizeApproval();
                pendingResizeRelease.current = null;
                resizeReleasePointer.current = null;
                hover.clear();
              }}
            >
              <SceneDragPreview />
              <span aria-hidden="true" data-review-magnet-guide="" />
              {insertMonitor && <div ref={insertMonitor.lane} className="review-insert-layer" />}
              <ReviewPlanePlaybackRangeOverlay
                previewSource={plane.previewSource}
                fallbackRange={displayedRange}
                duration={props.duration}
                gutter={gutter}
                width={Math.max(1, width * zoom)}
                edgeInteraction={
                  props.playbackRange && props.onPlaybackRange ? ruler.edgeInteraction : undefined
                }
              />
              <ReviewTimelineResizeGuide
                key={props.sourceId}
                hoverSource={hover.source}
                viewport={viewport}
                plane={plane.plane}
                gutter={gutter}
                width={Math.max(1, width * zoom)}
                duration={props.duration}
                onBoundaryTime={props.onResizePreviewTime ? handleResizeBoundaryTime : undefined}
                onResizeBoundaryActive={
                  props.onResizePreviewRelease ? handleResizeBoundaryActive : undefined
                }
                onResizeCommit={
                  props.onResizePreviewRelease ? handleResizeBoundaryCommit : undefined
                }
                onResizeCommitPending={
                  props.onResizePreviewRelease ? handleResizeBoundaryCommitPending : undefined
                }
                onResizeCommitScope={props.onResizeCommitScope}
                onKeyDropBegin={props.onKeyDropBegin}
              >
                <ReviewPlaneRulerRow
                  extended={extended}
                  onTaskSeek={props.onSeek}
                  taskAnchors={props.annotations}
                  taskDisplay={props.sourceDisplay?.sourceToDisplay}
                  tasksBusy={!!props.busy}
                  taskRange={displayedRange}
                  renderTasks={(annotations, fixed) =>
                    annotations.some(
                      ({ anchor }) => anchor.kind === 'point' || anchor.kind === 'range'
                    ) ? (
                      <ReviewCommentMarkers
                        annotations={annotations}
                        duration={props.duration}
                        edits={props.sourceLaneEdits ?? props.edits}
                        selectedAnnotationId={props.selectedAnnotationId}
                        hoveredAnnotation={props.hoveredAnnotation}
                        hoveredAnnotationId={props.hoveredAnnotationId}
                        fixedCommentIds={fixed ?? props.fixedCommentIds}
                        onMoveComment={props.onMoveComment}
                        onComment={props.onComment}
                      />
                    ) : null
                  }
                  previewSource={plane.previewSource}
                  controls={props.trackControls}
                  interaction={ruler.interaction}
                  range={ruler.range}
                  time={props.time}
                  duration={props.duration}
                  gutter={gutter}
                  width={Math.max(1, width * zoom)}
                />
                <ReviewPlayhead
                  time={props.time}
                  duration={props.duration}
                  gutter={gutter}
                  width={Math.max(1, width * zoom)}
                />
                <div inert={props.busy || insertMonitor?.active} className="flex flex-col">
                  {order.map((track) => {
                    if (sequence && videoDetail(track)) return null;
                    if (track === 'canvasGraphics')
                      return sequence ? (
                        <Fragment key={track}>{props.canvasGraphicsTrack}</Fragment>
                      ) : null;
                    if (track === 'composition')
                      return sequence ? (
                        <ReviewCompositionRow key={track} compact={props.sourceCompact} />
                      ) : null;
                    if (track === 'style' && (!sequence || !props.stylePinned)) return null;
                    if (track === 'style' || (sequence && track === 'source'))
                      return (
                        <VideoRowsContext.Provider
                          key={track}
                          value={{ rows, order, slot: track, stylePinned: !!props.stylePinned }}
                        >
                          {rows.source}
                        </VideoRowsContext.Provider>
                      );
                    return <Fragment key={track}>{rows[track]}</Fragment>;
                  })}
                </div>
              </ReviewTimelineResizeGuide>
            </div>
          </div>
        </div>
      </ReviewTimelinePanes>
    </section>
  );
}

const EMPTY_EDITS: readonly ReviewEdit[] = [];

type SourceLaneProps = Omit<ComponentProps<typeof ReviewSourceLane>, 'drawingRange'>;
type SourceLaneCommands = Pick<
  SourceLaneProps,
  | 'time'
  | 'beforeAction'
  | 'onEdit'
  | 'onChangeEdit'
  | 'onSeek'
  | 'onSelect'
  | 'onComment'
  | 'onSelectSourceStyle'
  | 'onChangeSourceStyle'
  | 'onChangeCutTransition'
  | 'onPreviewCutTransition'
>;
type SourceLaneVisualProps = Omit<SourceLaneProps, keyof SourceLaneCommands | 'selection'>;

/** Subscribes only the source lane to imperative range-drag preview updates. */
function ReviewPlaneSourceLane(
  props: SourceLaneProps & {
    previewSource: ReviewTimelinePlanePreviewSource;
  }
) {
  const {
    previewSource,
    time,
    selection: _selection,
    beforeAction,
    onEdit,
    onChangeEdit,
    onSeek,
    onSelect,
    onComment,
    onSelectSourceStyle,
    onChangeSourceStyle,
    onChangeCutTransition,
    onPreviewCutTransition,
    ...visualProps
  } = props;
  const receivers = {
    time,
    beforeAction,
    onEdit,
    onChangeEdit,
    onSeek,
    onSelect,
    onComment,
    onSelectSourceStyle,
    onChangeSourceStyle,
    onChangeCutTransition,
    onPreviewCutTransition,
  };
  const committed = useRef(receivers);
  useLayoutEffect(() => {
    committed.current = receivers;
  });
  const hasBeforeAction = beforeAction !== undefined;
  const hasOnEdit = onEdit !== undefined;
  const hasOnChangeEdit = onChangeEdit !== undefined;
  const hasOnSelectSourceStyle = onSelectSourceStyle !== undefined;
  const hasOnChangeSourceStyle = onChangeSourceStyle !== undefined;
  const hasOnChangeCutTransition = onChangeCutTransition !== undefined;
  const hasOnPreviewCutTransition = onPreviewCutTransition !== undefined;
  const commands = useMemo<SourceLaneCommands>(
    () => ({
      time: () => {
        const current = committed.current.time;
        return typeof current === 'number' ? current : current();
      },
      ...(hasBeforeAction
        ? { beforeAction: (action) => committed.current.beforeAction?.(action) }
        : {}),
      ...(hasOnEdit ? { onEdit: (edit) => committed.current.onEdit?.(edit) } : {}),
      ...(hasOnChangeEdit
        ? { onChangeEdit: (edit, range) => committed.current.onChangeEdit?.(edit, range) }
        : {}),
      onSeek: (time) => committed.current.onSeek(time),
      onSelect: (value) => committed.current.onSelect(value),
      onComment: (annotation) => committed.current.onComment(annotation),
      ...(hasOnSelectSourceStyle
        ? { onSelectSourceStyle: (id) => committed.current.onSelectSourceStyle?.(id) }
        : {}),
      ...(hasOnChangeSourceStyle
        ? {
            onChangeSourceStyle: (id, range, edge) =>
              committed.current.onChangeSourceStyle?.(id, range, edge),
          }
        : {}),
      ...(hasOnChangeCutTransition
        ? {
            onChangeCutTransition: (edit, transition) =>
              committed.current.onChangeCutTransition?.(edit, transition),
          }
        : {}),
      ...(hasOnPreviewCutTransition
        ? {
            onPreviewCutTransition: (preview) =>
              committed.current.onPreviewCutTransition?.(preview),
          }
        : {}),
    }),
    [
      hasBeforeAction,
      hasOnEdit,
      hasOnChangeEdit,
      hasOnSelectSourceStyle,
      hasOnChangeSourceStyle,
      hasOnChangeCutTransition,
      hasOnPreviewCutTransition,
    ]
  );
  return (
    <ReviewPlaneSourceLanePresentation
      {...visualProps}
      previewSource={previewSource}
      commands={commands}
    />
  );
}

const ReviewPlaneSourceLanePresentation = memo(function ReviewPlaneSourceLanePresentation(
  props: SourceLaneVisualProps & {
    previewSource: ReviewTimelinePlanePreviewSource;
    commands: SourceLaneCommands;
  }
) {
  const { previewSource, commands, ...laneProps } = props;
  const drawingRange = useSyncExternalStore(previewSource.subscribe, previewSource.readSource);
  return <ReviewSourceLane {...laneProps} {...commands} drawingRange={drawingRange} />;
});

function SequenceIntervalHighlight({
  previewSource,
  range,
}: {
  previewSource: ReviewTimelinePlanePreviewSource;
  range: ReviewPlaybackRange | null;
}) {
  const controls = useContext(SequenceControlsContext);
  const draft = useSyncExternalStore(previewSource.subscribe, previewSource.readTrack);
  const selection = draft ?? range?.result ?? range ?? controls?.range;
  const editing = controls?.cuts;
  if (!controls || !editing?.track || editing.blocked || !selection || !controls.duration)
    return null;
  const anchor = { ...selection, kind: 'range' as const };
  if (!editing.canApply('cut', anchor)) return null;
  const impact = intervalImpact(editing.track, selection);
  const position = (start: number, end: number) => ({
    left: (start / controls.duration) * 100 + '%',
    width: ((end - start) / controls.duration) * 100 + '%',
  });
  return (
    <>
      {impact.spans.map(({ start, end }) => (
        <span key={start} aria-hidden="true" data-review-cut-time="" style={position(start, end)} />
      ))}
      {impact.footage.map(({ start, end }) => (
        <span
          key={start}
          aria-hidden="true"
          data-review-cut-preview=""
          style={position(start, end)}
        />
      ))}
      {impact.later.map((clip) => (
        <span
          key={clip.id}
          aria-hidden="true"
          data-review-cut-shift=""
          style={position(Math.max(impact.end, clip.start), clipEnd(clip))}
        />
      ))}
    </>
  );
}

/** Subscribes only the range overlay to imperative track range-drag preview updates. */
function ReviewPlanePlaybackRangeOverlay(props: {
  previewSource: ReviewTimelinePlanePreviewSource;
  fallbackRange: ReviewPlaybackRange | null;
  duration: number;
  gutter: number;
  width: number;
  edgeInteraction?: ReturnType<typeof useReviewRulerRange>['edgeInteraction'] | undefined;
}) {
  const trackPreview = useSyncExternalStore(
    props.previewSource.subscribe,
    props.previewSource.readTrack
  );
  return (
    <ReviewPlaybackRangeOverlay
      range={trackPreview ?? props.fallbackRange}
      duration={props.duration}
      gutter={props.gutter}
      width={props.width}
      edgeInteraction={trackPreview ? undefined : props.edgeInteraction}
    />
  );
}

/** Subscribes only the ruler row to imperative track range-drag preview updates. */
function ReviewPlaneRulerRow(
  props: ComponentProps<typeof ReviewRulerRow> & {
    previewSource: ReviewTimelinePlanePreviewSource;
    taskDisplay: ((value: number, edge?: 'end') => number) | undefined;
    renderTasks: (
      annotations: readonly ReviewAnnotation[],
      fixed: ReadonlySet<string> | undefined
    ) => ReactNode;
  }
) {
  const { previewSource, range, renderTasks, taskDisplay, ...rulerProps } = props;
  const draft = useTaskDraft(props.duration, taskDisplay);
  const feed = useContext(TaskRailContext);
  const notes = useStructure()?.pointsHidden ? [] : (feed?.annotations ?? props.taskAnchors ?? []);
  const tasks = renderTasks(notes, feed?.fixedCommentIds);
  const trackPreview = useSyncExternalStore(previewSource.subscribe, previewSource.readTrack);
  return (
    <ReviewRulerRow
      {...rulerProps}
      taskAnchors={notes}
      tasks={
        draft ? (
          <>
            {tasks}
            {draft}
          </>
        ) : (
          tasks
        )
      }
      range={trackPreview ?? range}
    />
  );
}

const REVIEW_TIMELINE_ACTIONS_MAX_HEIGHT =
  'max-h-[max(var(--timeline-min,0px),var(--review-stacked-timeline-floor,0px),160px,min(42dvh,calc(100dvh-420px)))]';
const REVIEW_TIMELINE_MAX_HEIGHT =
  'max-h-[max(var(--timeline-min,0px),var(--review-stacked-timeline-floor,0px),min(42dvh,calc(100dvh-420px)))]';

/** The small viewport budget includes transport, sticky ruler, all history rows and scrollbar. */
function reviewTimelineHeightClass(
  props: Pick<
    TimelineProps,
    | 'fillHeight'
    | 'markers'
    | 'onAddCursorFocusKey'
    | 'actionsTrackVisible'
    | 'cursorArchiveAvailable'
  >
) {
  if (props.fillHeight) return 'h-full';
  return props.actionsTrackVisible !== false &&
    (props.markers.length || props.onAddCursorFocusKey || props.cursorArchiveAvailable)
    ? REVIEW_TIMELINE_ACTIONS_MAX_HEIGHT
    : REVIEW_TIMELINE_MAX_HEIGHT;
}

/** Independent semantic rows retain the compact capture-event presentation. */
function ReviewTimelineEvents(
  props: TimelineProps & { family: 'keyboard' | 'mouse'; width: number; zoom: number }
) {
  const animated = useMemo(
    () =>
      new Set([
        ...(props.clickAnimations ?? []).filter((p) => p.effect !== 'off').map((p) => p.id),
        ...(props.keyAnimations ?? []).filter((p) => p.enabled).map((p) => p.id),
      ]),
    [props.clickAnimations, props.keyAnimations]
  );
  const owner = useContext(VideoOwnerContext);
  const id = owner?.id;
  const sequence = useContext(VideoDocumentContext);
  const markers = useMemo(
    () =>
      props.markers.filter(
        (m) =>
          reviewInteractionFamily(m) === props.family &&
          (!id ||
            !sequence ||
            (m.sequenceEvent?.trackId ??
              props.retainedActionTracks?.get(m.ref.id) ??
              videoItemOwner(sequence, 'press', m.ref.id)) === id)
      ),
    [props.markers, props.family, id, sequence, props.retainedActionTracks]
  );
  const selectedKind = props.selectedTelemetryRef?.kind;
  const selectedId = props.selectedTelemetryRef?.id;
  const selectedTelemetryRef = useMemo(
    () =>
      markers.find((marker) => marker.ref.kind === selectedKind && marker.ref.id === selectedId)
        ?.ref,
    [markers, selectedKind, selectedId]
  );
  const projection = useMemo(
    () => createTrackProjection(props.duration, props.edits ?? []),
    [props.duration, props.edits]
  );
  const receiver = useRef({
    marker: props.onMarker,
    toggle: props.onToggleFamily,
    update: props.interactionEditor?.update,
    family: props.family,
  });
  useLayoutEffect(() => {
    receiver.current = {
      marker: props.onMarker,
      toggle: props.onToggleFamily,
      update: props.interactionEditor?.update,
      family: props.family,
    };
  });
  const commands = useMemo<EventLaneCommands>(
    () => ({
      marker: (marker) => receiver.current.marker(marker),
      toggle: () => receiver.current.toggle?.(receiver.current.family),
      update: (...args) => receiver.current.update?.(...args),
    }),
    []
  );
  if (props.actionsTrackVisible === false) return null;
  return (
    <ReviewEventLanePresentation
      family={props.family}
      sourceId={props.sourceId}
      captureCapabilities={props.captureCapabilities}
      markers={markers}
      animated={animated}
      enabled={
        props.family === 'keyboard' ? props.keyboardEnabled !== false : props.mouseEnabled !== false
      }
      duration={props.duration}
      width={props.width}
      zoom={props.zoom}
      selectedTelemetryRef={selectedTelemetryRef}
      editable={!!props.interactionEditor}
      projection={projection}
      commands={commands}
    />
  );
}

type EventLaneCommands = {
  marker(marker: ReviewTelemetryMarker): void;
  toggle(): void;
  update: NonNullable<TimelineProps['interactionEditor']>['update'];
};

/** Recorded lane geometry is independent from seek-only transport samples and command closures. */
const ReviewEventLanePresentation = memo(function ReviewEventLanePresentation(props: {
  family: 'keyboard' | 'mouse';
  sourceId: TimelineProps['sourceId'];
  captureCapabilities: TimelineProps['captureCapabilities'];
  markers: TimelineProps['markers'];
  animated: ReadonlySet<string>;
  enabled: boolean;
  duration: number;
  width: number;
  zoom: number;
  selectedTelemetryRef: TimelineProps['selectedTelemetryRef'];
  editable: boolean;
  projection: ReturnType<typeof createTrackProjection>;
  commands: EventLaneCommands;
}) {
  useAppLocale();
  const interactionEditor = useMemo(
    () => (props.editable ? { update: props.commands.update } : undefined),
    [props.editable, props.commands]
  );
  const enabled = props.enabled;

  return (
    <ReviewTrackRow
      track={props.family}
      muted={!enabled}
      label={translate(
        props.family === 'keyboard'
          ? 'gallery.videoReview.historyKeyboard'
          : 'gallery.videoReview.historyMouse'
      )}
      icon={props.family === 'keyboard' ? Keyboard : Mouse}
      controls={
        <>
          <ReviewTrackVisibilityButton
            track={props.family}
            label={translate('gallery.videoReview.historyEffectsEnabled')}
            className={reviewTrackStatusButtonClassName}
            enabled={enabled}
            onToggle={props.commands.toggle}
            icon={enabled ? Eye : EyeOff}
          />
        </>
      }
    >
      <div
        className="relative rounded bg-[var(--sniptale-color-surface-hover)]"
        style={{ height: reviewTrackMetrics(true).step }}
        data-ui={`gallery.videoReview.${props.family}Track`}
      >
        <ReviewTelemetryStrip
          family={props.family}
          interactionEditor={interactionEditor}
          sourceId={props.sourceId}
          captureCapabilities={props.captureCapabilities}
          markers={props.markers}
          animatedIds={props.animated}
          duration={props.duration}
          width={props.width}
          zoom={props.zoom}
          selectedTelemetryRef={props.selectedTelemetryRef}
          onMarker={props.commands.marker}
        />
        <ReviewTrackCuts projection={props.projection} />
      </div>
    </ReviewTrackRow>
  );
});

/** All visible source lanes share inserted display time; durable edits keep original source coordinates. */
export function ReviewTimeline(props: TimelineProps) {
  const display = useMemo(
    () => createReviewDisplayMap(props.duration, props.edits ?? []),
    [props.duration, props.edits]
  );
  const heldZoomRange =
    props.zoomAnchor && typeof props.zoomAnchor === 'object' && 'heldAudio' in props.zoomAnchor
      ? heldAudioDisplayRange(props.zoomAnchor.heldAudio, display)
      : undefined;
  const zoomAnchor = heldZoomRange
    ? (heldZoomRange.start + heldZoomRange.end) / 2
    : typeof props.zoomAnchor === 'number'
      ? display.sourceToDisplay(props.zoomAnchor)
      : props.zoomAnchor && 'result' in props.zoomAnchor
        ? display.resultToDisplay(props.zoomAnchor.result)
        : null;
  const hasFreeze = display.parts.some((part) => part.segment.kind === 'freeze');
  const hasCutOrSpeed = display.parts.some(
    (part) => part.segment.kind === 'cut' || part.segment.rate !== 1
  );
  // Inserted time and cut/speed maps change event geometry only when the edit map or recorded events change.
  const mappedMarkers = useMemo(
    () =>
      props.markers.map((marker) => {
        const visualAnchor = reviewMarkerVisualAnchor(marker);
        if (visualAnchor) {
          const duration = reviewVisualAnchorDuration(visualAnchor);
          const placement = { start: marker.start, end: marker.end, visualAnchor };
          return attachReviewMarkerVisualAnchor(
            {
              ...marker,
              start: displayReviewVisualAnchor(placement, display, 0),
              end: displayReviewVisualAnchor(placement, display, duration),
            },
            visualAnchor
          );
        }
        return {
          ...marker,
          start:
            marker.timeDomain === 'result'
              ? display.resultToDisplay(marker.start)
              : display.sourceToDisplay(marker.start),
          end:
            marker.timeDomain === 'result'
              ? display.resultToDisplay(marker.end, 'end')
              : display.sourceToDisplay(marker.end, 'end'),
        };
      }),
    [props.markers, display]
  );
  const mappedInteractionEditor = useMemo(() => {
    const editor = props.interactionEditor;
    if (!editor) return undefined;
    return {
      ...editor,
      update: (marker: ReviewTelemetryMarker, start: number, end: number, enabled?: boolean) => {
        const rawMarker =
          props.markers.find(
            (item) => item.ref.kind === marker.ref.kind && item.ref.id === marker.ref.id
          ) ?? marker;
        const rawAnchor = reviewMarkerVisualAnchor(rawMarker);
        const useResultAnchor =
          hasFreeze || rawMarker.timeDomain === 'result' || rawAnchor !== undefined;
        if (useResultAnchor) {
          if (enabled !== false && end > start) {
            const placed = anchorReviewVisualDisplay({ start, end }, display);
            editor.update(
              { ...rawMarker, timeDomain: 'result' },
              placed.start,
              placed.end,
              enabled,
              placed.visualAnchor
            );
            return;
          }
          editor.update(
            { ...rawMarker, timeDomain: 'result' },
            display.displayToResult(start),
            display.displayToResult(end),
            enabled
          );
          return;
        }
        editor.update(
          rawMarker,
          display.displayToSource(start),
          display.displayToSource(end),
          enabled
        );
      },
    };
  }, [props.interactionEditor, props.markers, display, hasFreeze]);
  const clock = useContext(ReviewPlaybackPresentationClockContext);
  const mappedClock = useMemo(
    () =>
      clock
        ? {
            ...clock,
            read: () => {
              const result = clock.readResult?.();
              // Source-only recording can cross a cut without a visible result sample.
              return result == null
                ? display.sourceToDisplay(clock.read())
                : display.resultToDisplay(result);
            },
          }
        : null,
    [clock, display]
  );
  const onHistoryRange = props.onHistoryRange;
  const mappedHistoryRange = useCallback(
    (value: { start: number; end: number }) =>
      onHistoryRange?.({
        start: display.displayToSource(value.start),
        end: display.displayToSource(value.end),
      }),
    [onHistoryRange, display]
  );
  const onHoverTime = props.onHoverTime;
  const previewHover = useCallback(
    (value: number | null) => {
      if (value === null) onHoverTime?.(null);
      else onHoverTime?.(display.displayToSource(value), display.displayToResult(value));
    },
    [display, onHoverTime]
  );
  const onResizePreviewTime = props.onResizePreviewTime;
  const previewResize = useCallback(
    (value: number | null, _resultTime?: number, draft?: ReviewBoundaryDraft) => {
      if (value === null) {
        onResizePreviewTime?.(null);
        return;
      }
      const part = display.parts.find((item) => value >= item.start && value < item.end);
      const hidden =
        part?.segment.kind === 'cut' ||
        (part !== undefined && part.segment.resultEnd <= part.segment.resultStart);
      const resultTime = hidden ? undefined : display.displayToResult(value);
      if (draft) onResizePreviewTime?.(display.displayToSource(value), resultTime, draft);
      else onResizePreviewTime?.(display.displayToSource(value), resultTime);
    },
    [display, onResizePreviewTime]
  );
  const onResizePreviewRelease = props.onResizePreviewRelease;
  const releaseResizePreview = useCallback(
    (value: number) => {
      onResizePreviewRelease?.(display.displayToSource(value), display.displayToResult(value));
    },
    [display, onResizePreviewRelease]
  );
  const range = useCallback(
    (value: ReviewAnchor, inverse = false): ReviewAnchor => {
      const map = inverse ? display.displayToSource : display.sourceToDisplay;
      return value.kind === 'point'
        ? { kind: 'point', time: map(value.time) }
        : {
            kind: 'range',
            start: map(value.start),
            end: inverse ? map(value.end) : display.sourceToDisplay(value.end, 'end'),
          };
    },
    [display]
  );
  const mappedEdits = useMemo(
    () =>
      (props.edits ?? []).flatMap((edit): ReviewEdit[] => {
        if (edit.kind === 'transition')
          return [{ ...edit, ...reviewTransitionDisplayRange(edit, display) }];
        if (edit.kind === 'freeze') {
          const hold = display.parts.find((part) => part.segment.freezeId === edit.id);
          return hold ? [{ ...edit, start: hold.start, end: hold.end }] : [];
        }
        return [
          {
            ...edit,
            start: display.sourceToDisplay(edit.start),
            end: display.sourceToDisplay(edit.end, 'end'),
          },
        ];
      }),
    [props.edits, display]
  );
  const mappedSourceEdits = useMemo(
    () => mappedEdits.filter((edit) => edit.kind !== 'freeze'),
    [mappedEdits]
  );
  const mappedAnnotations = useMemo(
    () =>
      props.annotations.flatMap((note) =>
        note.anchor.kind === 'point' || note.anchor.kind === 'range'
          ? [{ ...note, anchor: range(note.anchor) }]
          : []
      ),
    [props.annotations, range]
  );
  const hasAnchoredMarkers = useMemo(
    () => props.markers.some((marker) => reviewMarkerVisualAnchor(marker) !== undefined),
    [props.markers]
  );
  const snapClock = useMemo(
    () => ({ output: display.sourceToDisplay, fromDisplay: (time: number) => time }),
    [display]
  );
  const mappedBoundaries = useMemo(
    () => props.boundaries?.map((time) => display.sourceToDisplay(time)),
    [props.boundaries, display]
  );
  const mappedSnapTimes = useMemo(
    () => props.snapTimes?.map((time) => display.sourceToDisplay(time)),
    [props.snapTimes, display]
  );
  const needsMappedMarkers = hasCutOrSpeed || hasAnchoredMarkers;
  if (!hasFreeze)
    return (
      <ReviewPlaybackPresentationClockContext.Provider value={clock}>
        <ReviewTimelineSurface
          {...props}
          sourceDisplay={display}
          zoomAnchor={zoomAnchor}
          {...(needsMappedMarkers
            ? {
                markers: mappedMarkers,
                interactionEditor: mappedInteractionEditor,
                ...(props.onMarker
                  ? {
                      onMarker: (marker: ReviewTelemetryMarker) => {
                        const raw =
                          props.markers.find(
                            (item) =>
                              item.ref.kind === marker.ref.kind && item.ref.id === marker.ref.id
                          ) ?? marker;
                        props.onMarker!(raw);
                      },
                    }
                  : {}),
              }
            : {})}
        />
      </ReviewPlaybackPresentationClockContext.Provider>
    );
  const seek = (time: number, snap?: boolean) => {
    const part = display.parts.find((part) => time >= part.start && time < part.end);
    if (part?.segment.kind === 'freeze' && props.onSeekResult)
      props.onSeekResult(display.displayToResult(time));
    else props.onSeek(display.displayToSource(time), snap);
  };
  const originalEdit = (edit: ReviewEdit) =>
    props.edits?.find((item) => item.id === edit.id) ?? edit;
  const current =
    props.authoredSelectionDisplay?.time ??
    (props.resultTime == null
      ? display.sourceToDisplay(props.time)
      : display.resultToDisplay(props.resultTime));
  const changeEdit = async (view: ReviewEdit, value: ReviewAnchor): Promise<boolean> => {
    const edit = originalEdit(view);
    if (edit.kind === 'freeze' && value.kind === 'range') {
      if (Math.abs(value.start - view.start) > 1e-7) {
        if (!props.onFreezeMove) return false;
        const withoutHold = createReviewDisplayMap(
          props.duration,
          (props.edits ?? []).filter((item) => item.id !== edit.id)
        );
        return (await props.onFreezeMove(edit, withoutHold.displayToSource(value.start))) !== false;
      }
      if (!props.onFreezeDurationChange) return false;
      return (await props.onFreezeDurationChange(edit, value.end - value.start)) !== false;
    }
    if (!props.onChangeEdit) return false;
    if (view.kind !== 'transition' || edit.kind !== 'transition') {
      return (await props.onChangeEdit(edit, range(value, true))) !== false;
    }
    if (value.kind === 'point') {
      return (
        (await props.onChangeEdit(edit, {
          kind: 'point',
          time: edit.start + value.time - view.start,
        })) !== false
      );
    }
    const length = value.end - value.start;
    if (length > props.duration + 1e-7) return false;
    const displaySourceStart = display.displayToSource(value.start);
    const start = Math.max(0, Math.min(displaySourceStart, props.duration - length));
    const moving = Math.abs(length - (view.end - view.start)) < 1e-7;
    const split = start + view.split - (moving ? view.start : value.start);
    const hold = display.parts.find(
      (part) =>
        part.segment.kind === 'freeze' && part.start <= value.start && value.start < part.end
    );
    return (
      (await props.onChangeEdit(
        edit,
        { kind: 'range', start, end: start + length },
        {
          split,
          ...(hold?.segment.freezeId
            ? { freezeStart: { freezeId: hold.segment.freezeId, offset: value.start - hold.start } }
            : displaySourceStart > start + 1e-7
              ? { displaySourceStart }
              : {}),
        }
      )) !== false
    );
  };
  return (
    <ReviewPlaybackPresentationClockContext.Provider value={mappedClock}>
      <ReviewTimelineSurface
        {...props}
        sourceDisplay={display}
        sourceDuration={props.duration}
        sourceEdits={props.edits ?? EMPTY_EDITS}
        interactionEditor={mappedInteractionEditor}
        duration={display.duration}
        snapClock={snapClock}
        time={current}
        edits={mappedSourceEdits}
        sourceLaneEdits={mappedEdits}
        selection={
          props.selection.kind === 'range' && props.authoredSelectionDisplay?.range
            ? { kind: 'range', ...props.authoredSelectionDisplay.range }
            : range(props.selection)
        }
        playbackRange={
          props.playbackRange
            ? {
                start: props.playbackRange.result
                  ? display.resultToDisplay(props.playbackRange.result.start)
                  : display.sourceToDisplay(props.playbackRange.start),
                end: props.playbackRange.result
                  ? display.resultToDisplay(props.playbackRange.result.end, 'end')
                  : display.sourceToDisplay(props.playbackRange.end, 'end'),
              }
            : props.playbackRange
        }
        {...(mappedBoundaries ? { boundaries: mappedBoundaries } : {})}
        snapTimes={mappedSnapTimes}
        zoomAnchor={zoomAnchor}
        markers={mappedMarkers}
        annotations={mappedAnnotations}
        onSeek={seek}
        onSelect={(value) => props.onSelect(range(value, true))}
        {...(props.onEdit
          ? { onEdit: (edit: ReviewEdit) => props.onEdit!(originalEdit(edit)) }
          : {})}
        onChangeEdit={changeEdit}
        {...(props.onChangeCutTransition
          ? {
              onChangeCutTransition: (view, transition) =>
                props.onChangeCutTransition!(originalEdit(view), transition),
            }
          : {})}
        {...(props.onRangeCommit
          ? { onRangeCommit: (value: ReviewAnchor) => props.onRangeCommit!(range(value, true)) }
          : {})}
        onTrackRangeCommit={
          props.onTrackRangeCommit
            ? (value) => {
                const next = range(value, true);
                if (next.kind === 'range')
                  props.onPlaybackRange?.({
                    start: next.start,
                    end: next.end,
                    result: {
                      start: display.displayToResult(value.start),
                      end: display.displayToResult(value.end),
                    },
                  });
              }
            : undefined
        }
        onTextRangeCommit={
          props.onTextRangeCommit
            ? (value) => {
                const next = range(value, true);
                if (next.kind === 'range') props.onTextRangeCommit!(next);
              }
            : undefined
        }
        onFocusRangeCommit={
          props.onFocusRangeCommit
            ? (value) => props.onFocusRangeCommit!(range(value, true))
            : undefined
        }
        onFocusRangePreview={
          props.onFocusRangePreview
            ? (value) => props.onFocusRangePreview!(value ? range(value, true) : null)
            : undefined
        }
        onPlaybackRange={
          props.onPlaybackRange
            ? (value) =>
                props.onPlaybackRange!(
                  value
                    ? {
                        start: display.displayToSource(value.start),
                        end: display.displayToSource(value.end),
                        result: {
                          start: display.displayToResult(value.start),
                          end: display.displayToResult(value.end),
                        },
                      }
                    : null
                )
            : undefined
        }
        onHoverTime={onHoverTime ? previewHover : undefined}
        onResizePreviewTime={onResizePreviewTime ? previewResize : undefined}
        onResizePreviewRelease={onResizePreviewRelease ? releaseResizePreview : undefined}
        onHistoryRange={onHistoryRange ? mappedHistoryRange : undefined}
        onMarker={(marker) =>
          props.onMarker(
            props.markers.find(
              (item) => item.ref.kind === marker.ref.kind && item.ref.id === marker.ref.id
            ) ?? marker
          )
        }
        onMoveComment={
          props.onMoveComment
            ? (note, value) => {
                const original = props.annotations.find((item) => item.id === note.id);
                if (!original) return Promise.resolve(false);
                const mapped = range(value, true);
                if (
                  mapped.kind === 'range' &&
                  original.anchor.kind === 'range' &&
                  note.anchor.kind === 'range' &&
                  value.kind === 'range'
                ) {
                  if (value.start === note.anchor.start) mapped.start = original.anchor.start;
                  if (value.end === note.anchor.end) mapped.end = original.anchor.end;
                }
                return props.onMoveComment!(original, mapped);
              }
            : undefined
        }
        onComment={(note) =>
          props.onComment(props.annotations.find((item) => item.id === note.id) ?? note)
        }
      />
    </ReviewPlaybackPresentationClockContext.Provider>
  );
}
