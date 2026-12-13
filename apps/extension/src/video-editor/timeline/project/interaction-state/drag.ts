import { timelineEditTargets } from '../effect-lanes/snap';
import type { VideoEditorPlaybackRange } from '../../../interaction/playback/range';
import { ClipEffectContext } from '../effect-lanes/clip-intervals';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getClipEndTime } from '../../../../features/video/project/timeline';
import type { VideoEditorTrackHeightMultiplier } from '../../../persistence/track-panel';
import type { VideoProject, VideoProjectClip } from '../../../../features/video/project/types';
import { startWindowPointerSession } from '../../../interaction/pointer-session';
import { buildTimelineTrackLayoutModel } from '../tracks/layout';
import type { DragMode, TimelineClipDragGhost, TimelineInteraction } from '../types';
import {
  applyTimelineDragMove,
  createTimelineDragDraft,
  type MoveClipHandler,
  type TrimClipHandler,
} from './drag-move';
import { getPresentedTracks } from '../../../project/operations/presented-tracks';
import type {
  VideoEditorProjectHistoryTransactionActions,
  VideoEditorProjectHistoryTransactionLease,
} from '../../../contracts/commands/history';

interface UseProjectTimelineDragOptions {
  playbackRange?: VideoEditorPlaybackRange | null | undefined;
  viewport?:
    | { element: React.RefObject<HTMLDivElement | null>; navigateTo(time: number): void }
    | undefined;
  collapsedFxByTrackId?: Readonly<Record<string, boolean>> | undefined;
  currentTime: number;
  historyTransaction: VideoEditorProjectHistoryTransactionActions;
  magnetEnabled: boolean;
  pointerSessionCleanupRef?: React.MutableRefObject<(() => void) | null>;
  pixelsPerSecond: number;
  readTimelineStartTime?: (() => number) | undefined;
  project: VideoProject;
  trackHeightByTrackId?: Record<string, VideoEditorTrackHeightMultiplier>;
  onSwapClip: (clipId: string, direction: 'left' | 'right') => void;
  onMoveClip: MoveClipHandler;
  onSelectClip: (clipId: string | null) => void;
  onSelectTrack: (trackId: string | null) => void;
  onTimelinePreviewSuspendedChange: (suspended: boolean) => void;
  onTrimClipEnd: TrimClipHandler;
  onTrimClipStart: TrimClipHandler;
}

const CLIP_DRAG_THRESHOLD_PX = 4;
const EMPTY_TRACK_HEIGHTS: Record<string, VideoEditorTrackHeightMultiplier> = {};
type TimelineClipPointerStartEvent = Pick<
  React.PointerEvent,
  'clientX' | 'clientY' | 'preventDefault' | 'stopPropagation'
>;

type TimelineDragSessionParams = Pick<
  UseProjectTimelineDragOptions,
  | 'onSwapClip'
  | 'onMoveClip'
  | 'historyTransaction'
  | 'magnetEnabled'
  | 'onSelectClip'
  | 'onSelectTrack'
  | 'onTimelinePreviewSuspendedChange'
  | 'onTrimClipEnd'
  | 'onTrimClipStart'
  | 'pixelsPerSecond'
  | 'readTimelineStartTime'
  | 'viewport'
  | 'playbackRange'
> & {
  cleanupRef: React.MutableRefObject<(() => void) | null>;
  refreshRef: React.MutableRefObject<(() => void) | null>;
  currentTimeRef: React.MutableRefObject<number>;
  setDragGhost: React.Dispatch<React.SetStateAction<TimelineClipDragGhost | null>>;
  setSnapGuideTime: React.Dispatch<React.SetStateAction<number | null>>;
  interactionRef: React.MutableRefObject<TimelineInteraction | null>;
  project: VideoProject;
  trackLayoutModelRef: React.MutableRefObject<ReturnType<typeof buildTimelineTrackLayoutModel>>;
};

type TimelineDragListenerParams = Pick<
  TimelineDragSessionParams,
  | 'interactionRef'
  | 'refreshRef'
  | 'currentTimeRef'
  | 'historyTransaction'
  | 'magnetEnabled'
  | 'onSwapClip'
  | 'onMoveClip'
  | 'onTimelinePreviewSuspendedChange'
  | 'onTrimClipEnd'
  | 'onTrimClipStart'
  | 'pixelsPerSecond'
  | 'readTimelineStartTime'
  | 'viewport'
  | 'playbackRange'
  | 'project'
  | 'setDragGhost'
  | 'setSnapGuideTime'
  | 'trackLayoutModelRef'
>;

function useTimelineDragCleanup(
  cleanupRef: React.MutableRefObject<(() => void) | null>,
  interactionRef: React.MutableRefObject<TimelineInteraction | null>,
  setDragGhost: React.Dispatch<React.SetStateAction<TimelineClipDragGhost | null>>,
  setSnapGuideTime: React.Dispatch<React.SetStateAction<number | null>>,
  onTimelinePreviewSuspendedChange: (suspended: boolean) => void
): void {
  const previewSuspendedChangeRef = useRef(onTimelinePreviewSuspendedChange);
  useEffect(() => {
    previewSuspendedChangeRef.current = onTimelinePreviewSuspendedChange;
  }, [onTimelinePreviewSuspendedChange]);

  useEffect(
    () => () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      previewSuspendedChangeRef.current(false);
      setDragGhost(null);
      setSnapGuideTime(null);
      interactionRef.current = null;
    },
    [cleanupRef, interactionRef, previewSuspendedChangeRef, setDragGhost, setSnapGuideTime]
  );
}

function beginTimelineClipInteraction(
  params: TimelineDragSessionParams,
  args: {
    clip: VideoProjectClip;
    event: TimelineClipPointerStartEvent;
    mode: DragMode;
  }
) {
  args.event.stopPropagation();
  if (args.mode !== 'move') {
    args.event.preventDefault();
    params.onSelectClip(args.clip.id);
  }

  params.cleanupRef.current?.();
  params.setSnapGuideTime(null);
  params.interactionRef.current = createTimelineInteraction(args.event, args.clip, args.mode);
  params.cleanupRef.current = attachTimelinePointerListeners(params);
}

function createTimelineInteraction(
  event: TimelineClipPointerStartEvent,
  clip: VideoProjectClip,
  mode: DragMode
): TimelineInteraction {
  return {
    mode,
    clip,
    originalStart: clip.startTime,
    originalEnd: getClipEndTime(clip),
    originalTrackId: clip.trackId,
    startClientX: event.clientX,
    startClientY: event.clientY,
  };
}

export function useProjectTimelineDrag({
  viewport,
  playbackRange,
  currentTime,
  historyTransaction,
  magnetEnabled,
  pointerSessionCleanupRef,
  pixelsPerSecond,
  readTimelineStartTime,
  project,
  onSwapClip,
  onMoveClip,
  onSelectClip,
  onSelectTrack,
  onTimelinePreviewSuspendedChange,
  onTrimClipEnd,
  onTrimClipStart,
  collapsedFxByTrackId,
  trackHeightByTrackId = EMPTY_TRACK_HEIGHTS,
}: UseProjectTimelineDragOptions) {
  const interactionRef = useRef<TimelineInteraction | null>(null);
  const refreshRef = useRef<(() => void) | null>(null);
  const viewportStart = interactionRef.current ? readTimelineStartTime?.() : undefined;
  useLayoutEffect(() => refreshRef.current?.(), [viewportStart]);
  const localCleanupRef = useRef<(() => void) | null>(null);
  const cleanupRef = pointerSessionCleanupRef ?? localCleanupRef;
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;
  const [dragGhost, setDragGhost] = useState<TimelineClipDragGhost | null>(null);
  const [snapGuideTime, setSnapGuideTime] = useState<number | null>(null);
  const { trackLayoutModel, tracks } = useTimelineDragModel(
    project,
    trackHeightByTrackId,
    collapsedFxByTrackId
  );
  const trackLayoutModelRef = useRef(trackLayoutModel);
  trackLayoutModelRef.current = trackLayoutModel;

  useEffect(
    () => () => {
      if (interactionRef.current) cleanupRef.current?.();
    },
    [cleanupRef, project, pixelsPerSecond, trackLayoutModel]
  );

  useTimelineDragCleanup(
    cleanupRef,
    interactionRef,
    setDragGhost,
    setSnapGuideTime,
    onTimelinePreviewSuspendedChange
  );

  const beginClipInteraction = (
    event: TimelineClipPointerStartEvent,
    clip: VideoProjectClip,
    mode: DragMode
  ) => {
    beginTimelineClipInteraction(
      {
        pixelsPerSecond,
        viewport,
        playbackRange,
        readTimelineStartTime,
        currentTimeRef,
        historyTransaction,
        magnetEnabled,
        project,
        setDragGhost,
        setSnapGuideTime,
        cleanupRef,
        interactionRef,
        refreshRef,
        trackLayoutModelRef,
        onSwapClip,
        onMoveClip,
        onSelectClip,
        onSelectTrack,
        onTimelinePreviewSuspendedChange,
        onTrimClipEnd,
        onTrimClipStart,
      },
      { clip, event, mode }
    );
  };

  return { beginClipInteraction, dragGhost, snapGuideTime, trackLayoutModel, tracks };
}

function useTimelineDragModel(
  project: VideoProject,
  trackHeightByTrackId: Record<string, VideoEditorTrackHeightMultiplier>,
  collapsedFxByTrackId?: Readonly<Record<string, boolean>>
) {
  const expandedFx = useContext(ClipEffectContext)?.visible;
  const tracks = useMemo(() => getPresentedTracks(project), [project]);
  const trackLayoutModel = useMemo(
    () =>
      buildTimelineTrackLayoutModel({
        project,
        trackHeightByTrackId,
        tracks,
        expandedFx,
        collapsedFxByTrackId,
      }),
    [project, trackHeightByTrackId, tracks, collapsedFxByTrackId, expandedFx]
  );
  return { trackLayoutModel, tracks };
}

function attachTimelinePointerListeners({
  playbackRange,
  viewport,
  currentTimeRef,
  historyTransaction,
  interactionRef,
  refreshRef,
  magnetEnabled,
  pixelsPerSecond,
  readTimelineStartTime,
  project,
  trackLayoutModelRef,
  onSwapClip,
  onMoveClip,
  onTimelinePreviewSuspendedChange,
  onTrimClipEnd,
  onTrimClipStart,
  setDragGhost,
  setSnapGuideTime,
}: TimelineDragListenerParams): () => void {
  const initialStartTime = readTimelineStartTime?.() ?? 0;
  let dragActivated = false;
  let historyTransactionLease: VideoEditorProjectHistoryTransactionLease | null = null;
  let finished = false;
  let frame: number | null = null;
  const draft = createTimelineDragDraft({
    project,
    onMoveClip,
    onSwapClip,
    onTrimClipStart,
    onTrimClipEnd,
  });

  const endHistoryTransaction = () => {
    if (!historyTransactionLease) return;
    const lease = historyTransactionLease;
    historyTransactionLease = null;
    historyTransaction.endProjectHistoryTransaction(lease);
  };
  const finishInteraction = () => {
    if (finished) return;
    finished = true;
    if (frame !== null) cancelAnimationFrame(frame);
    endHistoryTransaction();
    interactionRef.current = null;
    refreshRef.current = null;
    setDragGhost(null);
    setSnapGuideTime(null);
    if (dragActivated) onTimelinePreviewSuspendedChange(false);
  };

  let lastMove: PointerEvent | null = null;
  function edgeStep() {
    const element = viewport?.element.current;
    if (!element || !lastMove) return 0;
    const bounds = element.getBoundingClientRect();
    if (bounds.width < 64 || lastMove.clientY < bounds.top || lastMove.clientY > bounds.bottom)
      return 0;
    const x = lastMove.clientX;
    if (x < bounds.left || x > bounds.right) return 0;
    const distance = Math.min(x - bounds.left, bounds.right - x);
    return Math.max(0, 32 - distance) * (x < bounds.left + 32 ? -0.5 : 0.5);
  }
  function scrollAtEdge() {
    frame = null;
    const delta = edgeStep();
    if (!delta || finished || !viewport || !readTimelineStartTime) return;
    const before = readTimelineStartTime();
    viewport.navigateTo(before + delta / pixelsPerSecond);
    if (readTimelineStartTime() !== before && lastMove) onMove(lastMove);
  }
  const onMove = (moveEvent: PointerEvent) => {
    lastMove = moveEvent;
    const interaction = interactionRef.current;
    if (!interaction) {
      return;
    }

    if (!shouldActivateTimelineDrag(interaction, moveEvent, dragActivated)) {
      return;
    }

    if (!dragActivated) {
      dragActivated = true;
      onTimelinePreviewSuspendedChange(true);
      if (magnetEnabled)
        interaction.editTargets = timelineEditTargets(project, interaction.clip.id, playbackRange);
    }
    if (!historyTransactionLease) {
      historyTransactionLease = historyTransaction.beginProjectHistoryTransaction();
    }
    if (
      !historyTransactionLease ||
      !historyTransaction.isProjectHistoryTransactionCurrent(historyTransactionLease)
    ) {
      finishInteraction();
      return;
    }
    if (frame === null && edgeStep()) frame = requestAnimationFrame(scrollAtEdge);
    applyTimelineDragMove({
      viewportDeltaSeconds: (readTimelineStartTime?.() ?? 0) - initialStartTime,
      currentTime: currentTimeRef.current,
      interaction,
      magnetEnabled,
      moveEvent,
      pixelsPerSecond,
      trackLayoutModel: trackLayoutModelRef.current,
      onSwapClip: draft.onSwapClip,
      onMoveClip: draft.onMoveClip,
      setDragGhost,
      onTrimClipEnd: draft.onTrimClipEnd,
      onTrimClipStart: draft.onTrimClipStart,
      project,
      setSnapGuideTime,
    });
  };
  refreshRef.current = () => {
    if (lastMove) onMove(lastMove);
  };
  const cleanupPointerSession = startWindowPointerSession({
    cursorWhen: () => !finished && (dragActivated || interactionRef.current?.mode !== 'move'),
    cursor: interactionRef.current?.mode === 'move' ? 'grabbing' : 'ew-resize',
    onMove,
    onEnd: () => {
      try {
        if (
          !finished &&
          historyTransactionLease &&
          historyTransaction.isProjectHistoryTransactionCurrent(historyTransactionLease)
        ) {
          draft.commit();
        }
      } finally {
        finishInteraction();
      }
    },
    onCancel: finishInteraction,
  });

  return () => {
    cleanupPointerSession();
    finishInteraction();
  };
}

function shouldActivateTimelineDrag(
  interaction: TimelineInteraction,
  moveEvent: PointerEvent,
  dragActivated: boolean
) {
  if (interaction.mode !== 'move' || dragActivated) {
    return true;
  }

  const deltaClientX = moveEvent.clientX - interaction.startClientX;
  const deltaClientY = moveEvent.clientY - interaction.startClientY;
  return Math.hypot(deltaClientX, deltaClientY) >= CLIP_DRAG_THRESHOLD_PX;
}
