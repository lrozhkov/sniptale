import { resolveSourceVoiceoverNavigation } from '../../../../features/video/project/source-voiceover-views';
import { useTimelineReveal, useTimelineNoteReveal } from './reveal';
import { useMemo, useRef, useState } from 'react';
import type { VideoEditorTrackHeightMultiplier } from '../../../persistence/track-panel';
import { useProjectTimelineEffectInteractions } from '../effect-lanes/interactions';
import type { ProjectTimelineProps } from '../types';
import { useProjectTimelinePlaybackNavigation } from './playback-follow';
import { useProjectTimelineDrag } from './drag';
import { useProjectTimelineRangeSelection } from './range';
import { useProjectTimelineScrollSync } from './scroll-sync';
import { useTimelineSelectedTrackAutoScroll } from './selected-track-scroll';
import { useProjectTimelineSeek } from './seek';
import { useProjectTimelineViewState, useTimelineViewportWidth } from './viewport';

type TimelineRangeSelectionProps = Pick<
  ProjectTimelineProps,
  | 'onSeek'
  | 'onSelectScene'
  | 'onSelectTrack'
  | 'onSetPlaybackRange'
  | 'pixelsPerSecond'
  | 'playbackRange'
  | 'project'
>;
type TrackHeightState = Record<string, VideoEditorTrackHeightMultiplier>;

function useProjectTimelineInteractions(
  props: ProjectTimelineProps,
  trackHeightByTrackId: TrackHeightState,
  viewport: { element: React.RefObject<HTMLDivElement | null>; navigateTo(time: number): void },
  readTimelineStartTime: () => number
) {
  const pointerSessionCleanupRef = useRef<(() => void) | null>(null);
  const { beginClipInteraction, dragGhost, snapGuideTime, trackLayoutModel, tracks } =
    useProjectTimelineDrag({
      viewport,
      playbackRange: props.playbackRange,
      collapsedFxByTrackId: props.collapsedFxByTrackId,
      currentTime: props.currentTime,
      historyTransaction: props.historyTransaction,
      magnetEnabled: props.magnetEnabled,
      pointerSessionCleanupRef,
      pixelsPerSecond: props.pixelsPerSecond,
      readTimelineStartTime,
      project: props.project,
      trackHeightByTrackId,
      onSwapClip: props.onSwapClip,
      onMoveClip: props.onMoveClip,
      onSelectClip: props.onSelectClip,
      onSelectTrack: props.onSelectTrack,
      onTimelinePreviewSuspendedChange: props.onTimelinePreviewSuspendedChange,
      onTrimClipEnd: props.onTrimClipEnd,
      onTrimClipStart: props.onTrimClipStart,
    });
  const { beginEffectInteraction, selectedEffectSelection, effectDragDraft } =
    useProjectTimelineEffectInteractions({
      historyTransaction: props.historyTransaction,
      pointerSessionCleanupRef,
      magnetEnabled: props.magnetEnabled,
      pixelsPerSecond: props.pixelsPerSecond,
      readTimelineStartTime,
      project: props.project,
      selection: props.selection,
      onMoveCursorSegment: props.onMoveCursorSegment,
      onMoveActionOccurrence: props.onMoveActionOccurrence,
      onMoveMotionRegion: props.onMoveMotionRegion,
      onResizeMotionRegion: props.onResizeMotionRegion,
      onMoveTransitionSegment: props.onMoveTransitionSegment,
      onUpdateEffectInstance: props.onUpdateEffectInstance,
      onSelectClip: props.onSelectClip,
      onSelectActionOccurrence: props.onSelectActionOccurrence,
      onSelectCursorSegment: props.onSelectCursorSegment,
      onSelectMotionRegion: props.onSelectMotionRegion,
      onSelectObjectTrack: props.onSelectObjectTrack,
      onSelectScene: props.onSelectScene,
      onSelectTransition: props.onSelectTransition,
    });

  return {
    beginClipInteraction,
    dragGhost,
    snapGuideTime,
    beginEffectInteraction,
    effectDragDraft,
    selectedEffectSelection,
    trackLayoutModel,
    tracks,
  };
}

function useTimelineRangeSelectionState(
  props: TimelineRangeSelectionProps,
  timelineRef: React.MutableRefObject<HTMLDivElement | null>,
  readTimelineStartTime: () => number
) {
  const {
    onSeek,
    onSelectScene,
    onSelectTrack,
    onSetPlaybackRange,
    pixelsPerSecond,
    playbackRange,
    project,
  } = props;
  const { beginRangeSelection, createSurfaceRangeSelectionStartHandler, visiblePlaybackRange } =
    useProjectTimelineRangeSelection({
      pixelsPerSecond,
      readTimelineStartTime,
      playbackRange,
      projectDuration: project.duration,
      timelineRef,
      onSeek,
      onSetPlaybackRange,
    });
  const beginEffectRangeSelection = useMemo(
    () =>
      createSurfaceRangeSelectionStartHandler((time) => {
        onSelectScene();
        onSeek(time);
      }),
    [createSurfaceRangeSelectionStartHandler, onSeek, onSelectScene]
  );
  const beginTrackRangeSelection = useMemo(
    () => (trackId: string) => (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      // Opening the inspector can move the lane before pointerup; retain the click target.
      event.currentTarget.setPointerCapture?.(event.pointerId);
      onSelectTrack(trackId);
      createSurfaceRangeSelectionStartHandler(onSeek)(event);
    },
    [createSurfaceRangeSelectionStartHandler, onSeek, onSelectTrack]
  );

  return {
    beginEffectRangeSelection,
    beginRangeSelection,
    beginTrackRangeSelection,
    visiblePlaybackRange,
  };
}

function useProjectTimelinePlaybackState(
  props: TimelineRangeSelectionProps,
  scroll: ReturnType<typeof useProjectTimelineScrollSync>,
  readTimelineStartTime: () => number
) {
  const { onSeek, pixelsPerSecond } = props;
  const { timelineRef, trackListRef, syncTracksScroll } = scroll;
  const { beginPlayheadScrub, consumeCompletedScrubClick, handleTimelineSeek, seekToClientX } =
    useProjectTimelineSeek({
      pixelsPerSecond,
      readTimelineStartTime,
      projectDuration: props.project.duration,
      timelineRef,
      onSeek,
    });
  const {
    beginEffectRangeSelection,
    beginRangeSelection,
    beginTrackRangeSelection,
    visiblePlaybackRange,
  } = useTimelineRangeSelectionState(props, timelineRef, readTimelineStartTime);

  return {
    beginEffectRangeSelection,
    beginPlayheadScrub,
    consumeCompletedScrubClick,
    beginRangeSelection,
    beginTrackRangeSelection,
    handleTimelineSeek,
    seekToClientX,
    syncTracksScroll,
    timelineRef,
    trackListRef,
    visiblePlaybackRange,
  };
}

function useProjectTimelineDerivedState(
  project: ProjectTimelineProps['project'],
  pixelsPerSecond: number,
  selectedClipId: string | null,
  viewportWidth: number
) {
  const timelineWidth = useMemo(
    () => Math.max(Math.max(project.duration + 5, 10) * pixelsPerSecond, viewportWidth - 120),
    [pixelsPerSecond, project.duration, viewportWidth]
  );
  const selectedClip = project.clips.find((clip) => clip.id === selectedClipId) ?? null;

  return { selectedClip, timelineWidth };
}

export function useProjectTimelineState(
  props: ProjectTimelineProps,
  trackHeightByTrackId: TrackHeightState
) {
  const { pixelsPerSecond, project, selectedClipId } = props;
  const scroll = useProjectTimelineScrollSync();
  const viewportWidth = useTimelineViewportWidth(scroll.timelineRef);
  const { selectedClip, timelineWidth } = useProjectTimelineDerivedState(
    project,
    pixelsPerSecond,
    selectedClipId,
    viewportWidth
  );
  const selectedRange = useMemo(
    () =>
      props.selection.kind === 'source-voiceover'
        ? resolveSourceVoiceoverNavigation(project, props.selection.documentId, 0).range
        : selectedClip,
    [project, props.selection, selectedClip]
  );
  const viewState = useProjectTimelineViewState(
    props,
    selectedRange,
    viewportWidth,
    scroll.timelineRef
  );
  const playback = useProjectTimelinePlaybackState(props, scroll, viewState.readTimelineStartTime);
  const interactions = useProjectTimelineInteractions(
    props,
    trackHeightByTrackId,
    { element: scroll.timelineRef, navigateTo: viewState.navigateTo },
    viewState.readTimelineStartTime
  );
  const playbackNavigation = useProjectTimelinePlaybackNavigation(
    props,
    viewState,
    scroll.timelineRef,
    viewportWidth,
    Boolean(interactions.dragGhost || interactions.effectDragDraft || playback.visiblePlaybackRange)
  );
  useTimelineReveal({
    request: props.revealRequest,
    project,
    pixelsPerSecond,
    viewportWidth,
    navigateTo: viewState.navigateTo,
    timelineRef: scroll.timelineRef,
    trackListRef: scroll.trackListRef,
  });
  useTimelineNoteReveal({
    selection: props.selection,
    project,
    currentTime: props.currentTime,
    pixelsPerSecond,
    viewportWidth,
    readStartTime: viewState.readTimelineStartTime,
    navigateTo: viewState.navigateTo,
  });
  const [hoveredClipId, setHoveredClipId] = useState<string | null>(null);
  useTimelineSelectedTrackAutoScroll({
    selection: props.selection,
    selectedTrackId: props.selectedTrackId,
    timelineRef: playback.timelineRef,
    trackLayoutModel: interactions.trackLayoutModel,
    trackListRef: playback.trackListRef,
  });

  return {
    hoveredClipId,
    ...interactions,
    ...playback,
    ...playbackNavigation,
    selectedClip,
    timelineWidth,
    setHoveredClipId,
  };
}
