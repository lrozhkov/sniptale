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
import { ReviewTimelineResizeGuide } from './timeline-resize-guide';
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
} from 'react';
import { REVIEW_TRACK_ORDER } from './track-order';
import type { QuickEditTrack } from '../../features/video/review/advanced/types';
import { reviewTrackStatusButtonClassName } from './controls';
import type { ReviewClickAnimation } from '../../features/video/review/advanced/click-animation';
import { ReviewPlaybackRangeOverlay, useReviewRulerRange } from './ruler-range';
import type { ReviewPlaybackRange } from './playback-range';
import type { ReviewBeforeAction } from './note-transitions';
import { Eye, EyeOff } from 'lucide-react';
import { ReviewTrackRow, ReviewTrackCuts, reviewTrackMetrics } from './track-row';
import { createTrackProjection } from './track-projection';
import { ReviewPlayhead, ReviewRulerRow, ReviewToolbar } from './timeline-chrome';
import { ReviewSourceLane, type ReviewSourceLaneContentProps } from './timeline-selection';
import type { ReactNode, CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { translate, useAppLocale } from '../../platform/i18n';
import type {
  ReviewAnchor,
  ReviewAnnotation,
  ReviewEdit,
  ReviewTransitionPlacement,
} from '../../features/video/review/types';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import { ReviewTelemetryStrip, type ReviewCursorTimelineInteractions } from './timeline-telemetry';
import { planeTimeFromBounds, useReviewTimelinePlaneDrag } from './timeline-drag';
import {
  ReviewTimelinePointerCaptureContext,
  type ReviewTimelinePointerCapture,
  type ReviewAuthoredSelectionDisplay,
} from './use-review-selection';
import { useReviewTimelineHover, type ReviewPlacementHints } from './timeline-hover';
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

type TimelineProps = ReviewCursorTimelineInteractions &
  ReviewSourceLaneContentProps & {
    onHoverIntent?: ((starting: boolean) => void) | undefined;
    onHoverTime?: ((time: number | null, resultTime?: number) => void) | undefined;
    onHistoryRange?: ((range: { start: number; end: number }) => void) | undefined;
    cursorArchiveAvailable?: boolean | undefined;
    sourceId?: string | undefined;
    interactionEditor?: import('./interaction-editor').ReviewInteractionEditor | undefined;
    keyboardEnabled?: boolean | undefined;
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
    onPlaybackRange?: ((range: ReviewPlaybackRange | null) => void) | undefined;
    onPause?: (() => void) | undefined;
    annotationTool?: boolean;
    annotationDrawing?: boolean;
    sourceRangeTool?: boolean;
    sourceRangeKind?: 'cut' | 'speed' | undefined;
    duration: number;
    resultTime?: number | null;
    resultDuration?: number;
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
    trackOrder?: readonly QuickEditTrack[];
    textTrack?: ReactNode;
    annotationEffectsTrack?: ReactNode;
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
    ): void | Promise<void>;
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
  '[data-annotation-effect-edge]',
  '[data-dragging="true"]',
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
  const { viewport, gutter, width } = useReviewTimelineGeometry();
  const { zoom, navigation, navigate, onZoom, wheelTarget, follow } = useReviewTimelineNavigation(
    props,
    {
      viewport,
      gutter,
      width,
    }
  );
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
    const end = Math.max(start, Math.min(duration, start + duration / zoom));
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
  const hoverIntent = useRef<{ pointerId: number } | null>(null);
  const startHoverIntent = (pointerId: number) => {
    if (hoverIntent.current) return;
    hoverIntent.current = { pointerId };
    props.onHoverIntent?.(true);
  };
  const releaseHoverIntent = (pointerId: number) => {
    if (!hoverIntent.current || hoverIntent.current.pointerId !== pointerId) return false;
    hoverIntent.current = null;
    props.onHoverIntent?.(false);
    return true;
  };
  const rows: Partial<Record<QuickEditTrack, ReactNode>> = {
    keyboard: <ReviewTimelineEvents {...props} family="keyboard" width={width} zoom={zoom} />,
    mouse: <ReviewTimelineEvents {...props} family="mouse" width={width} zoom={zoom} />,
    source: (
      <ReviewSourceLane
        {...props}
        drawingRange={plane.sourcePreview}
        drawingKind={props.sourceRangeKind}
        rangeEnabled={!props.onFocusRangeCommit && !props.originalRangeTool}
        freezeRangeEnabled={!props.busy}
        edits={props.sourceLaneEdits ?? props.edits ?? []}
        snapToKeyframes={!!props.boundaries}
      />
    ),
    webcam: props.webcamTrack,
    zoom: props.zoomTrack,
    cursorMotion: props.cursorMotionTrack,
    text: props.textTrack,
    annotationEffects: props.annotationEffectsTrack,
    ...props.audioTracks,
  };
  return (
    <section
      ref={wheelTarget}
      data-ui="gallery.videoReview.timeline"
      data-active-tool-lane={activeLane ?? undefined}
      className={`@container flex min-h-0 ${reviewTimelineHeightClass(props)} min-w-0 max-w-full shrink-0 flex-col
        overflow-hidden border-t border-[var(--sniptale-color-border-soft)]`}
    >
      <ReviewTimelineHints />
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
      <ReviewTimelinePanes
        viewport={viewport}
        busy={props.busy}
        compactWidth={props.compactTrackList}
      >
        <div
          ref={viewport}
          data-ui="gallery.videoReview.timelineViewport"
          style={{ overflowX: zoom === 1 ? 'hidden' : 'auto', scrollbarGutter: 'stable' }}
          onScroll={() => {
            follow.onScroll();
            hover.clear();
            reportHistoryRange();
          }}
          {...follow.interaction}
          className={`w-full min-h-0 min-w-0 max-w-full overflow-auto overscroll-contain
          ${props.fillHeight ? 'flex-1' : ''}`}
        >
          <div
            ref={plane.plane}
            data-ui="gallery.videoReview.timePlane"
            data-active-tool-lane={activeLane ?? undefined}
            title={hover.reason}
            role="slider"
            tabIndex={0}
            aria-label={translate('gallery.videoReview.position')}
            aria-valuemin={0}
            aria-valuemax={props.duration}
            aria-valuenow={props.time}
            aria-valuetext={reviewTimeLabel(props.time)}
            className="group/plane relative overflow-clip pb-2 outline-none focus-visible:ring-1
            focus-visible:ring-inset focus-visible:ring-[var(--sniptale-color-accent)]"
            style={
              {
                // CSS follows the resized viewport before ResizeObserver can update ruler measurements.
                width: zoom === 1 ? '100%' : `calc(${zoom * 100}% - ${gutter * (zoom - 1)}px)`,
                '--review-track-gutter': `${gutter}px`,
                cursor: hover.cursor,
              } as CSSProperties
            }
            onPointerDownCapture={(event) => {
              if (event.target instanceof Node && event.currentTarget.contains(event.target)) {
                if (event.button === 0) {
                  startHoverIntent(event.pointerId);
                  captureTimelinePointer(timelinePointer, event, props.duration, gutter);
                } else {
                  timelinePointer?.clear();
                }
                hover.clear();
              }
            }}
            onPointerDown={plane.onPointerDown}
            onPointerMoveCapture={(event) => {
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
            }}
            onPointerUp={(event) => {
              plane.onPointerUp(event);
              releaseHoverIntent(event.pointerId);
              hover.clear();
            }}
            onPointerCancelCapture={(event) => {
              timelinePointer?.clear(event.pointerId);
            }}
            onPointerCancel={(event) => {
              plane.onPointerCancel();
              releaseHoverIntent(event.pointerId);
              hover.clear();
            }}
            onLostPointerCapture={(event) => {
              if (
                event.target instanceof Node &&
                event.currentTarget.contains(event.target) &&
                releaseHoverIntent(event.pointerId)
              )
                hover.clear();
            }}
            onPointerLeave={hover.clear}
          >
            <ReviewPlaybackRangeOverlay
              range={
                plane.trackPreview ??
                ruler.range ??
                (props.selection.kind === 'range' ? props.authoredSelectionDisplay?.range : null) ??
                null
              }
              duration={props.duration}
              gutter={gutter}
              width={Math.max(1, width * zoom)}
              edgeInteraction={
                props.playbackRange && !plane.trackPreview && props.onPlaybackRange
                  ? ruler.edgeInteraction
                  : undefined
              }
            />
            <ReviewTimelineResizeGuide
              key={props.sourceId}
              hoverSource={hover.source}
              viewport={viewport}
              gutter={gutter}
              width={Math.max(1, width * zoom)}
              duration={props.duration}
            >
              <ReviewRulerRow
                controls={props.trackControls}
                interaction={ruler.interaction}
                range={plane.trackPreview ?? ruler.range}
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
              <div inert={props.busy}>
                {(props.trackOrder ?? REVIEW_TRACK_ORDER).map((track) => (
                  <Fragment key={track}>{rows[track]}</Fragment>
                ))}
              </div>
            </ReviewTimelineResizeGuide>
          </div>
        </div>
      </ReviewTimelinePanes>
    </section>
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
  const markers = useMemo(
    () => props.markers.filter((m) => reviewInteractionFamily(m) === props.family),
    [props.markers, props.family]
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
    () => props.annotations.map((note) => ({ ...note, anchor: range(note.anchor) })),
    [props.annotations, range]
  );
  const hasAnchoredMarkers = useMemo(
    () => props.markers.some((marker) => reviewMarkerVisualAnchor(marker) !== undefined),
    [props.markers]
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
  const changeEdit = async (view: ReviewEdit, value: ReviewAnchor) => {
    const edit = originalEdit(view);
    if (edit.kind === 'freeze' && value.kind === 'range') {
      if (Math.abs(value.start - view.start) > 1e-7) {
        const withoutHold = createReviewDisplayMap(
          props.duration,
          (props.edits ?? []).filter((item) => item.id !== edit.id)
        );
        await props.onFreezeMove?.(edit, withoutHold.displayToSource(value.start));
      } else await props.onFreezeDurationChange?.(edit, value.end - value.start);
      return;
    }
    if (view.kind !== 'transition' || edit.kind !== 'transition') {
      await props.onChangeEdit?.(edit, range(value, true));
      return;
    }
    if (value.kind === 'point') {
      await props.onChangeEdit?.(edit, {
        kind: 'point',
        time: edit.start + value.time - view.start,
      });
      return;
    }
    const length = value.end - value.start;
    if (length > props.duration + 1e-7) return;
    const displaySourceStart = display.displayToSource(value.start);
    const start = Math.max(0, Math.min(displaySourceStart, props.duration - length));
    const moving = Math.abs(length - (view.end - view.start)) < 1e-7;
    const split = start + view.split - (moving ? view.start : value.start);
    const hold = display.parts.find(
      (part) =>
        part.segment.kind === 'freeze' && part.start <= value.start && value.start < part.end
    );
    await props.onChangeEdit?.(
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
    );
  };
  return (
    <ReviewPlaybackPresentationClockContext.Provider value={mappedClock}>
      <ReviewTimelineSurface
        {...props}
        sourceDisplay={display}
        interactionEditor={mappedInteractionEditor}
        duration={display.duration}
        snapClock={{ output: display.sourceToDisplay, fromDisplay: (time) => time }}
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
        {...(props.boundaries
          ? { boundaries: props.boundaries.map((time) => display.sourceToDisplay(time)) }
          : {})}
        snapTimes={props.snapTimes?.map((time) => display.sourceToDisplay(time))}
        zoomAnchor={zoomAnchor}
        markers={mappedMarkers}
        annotations={mappedAnnotations}
        onSeek={seek}
        onSelect={(value) => props.onSelect(range(value, true))}
        {...(props.onEdit
          ? { onEdit: (edit: ReviewEdit) => props.onEdit!(originalEdit(edit)) }
          : {})}
        onChangeEdit={changeEdit}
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
        onHistoryRange={onHistoryRange ? mappedHistoryRange : undefined}
        onMarker={(marker) =>
          props.onMarker(
            props.markers.find(
              (item) => item.ref.kind === marker.ref.kind && item.ref.id === marker.ref.id
            ) ?? marker
          )
        }
        onComment={(note) =>
          props.onComment(props.annotations.find((item) => item.id === note.id) ?? note)
        }
      />
    </ReviewPlaybackPresentationClockContext.Provider>
  );
}
