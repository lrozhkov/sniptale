import type { SequenceAudioControls } from './use-sequence-audio';
import { timelineAudioFits } from '../../features/video/review/voiceover-edits';
import {
  resolveQuickEditEffectiveFeatures,
  type QuickEditSimpleEditConflict,
} from '../../features/video/review/advanced/effective';
import { reviewCursorFocusTimelineKeys } from '../../features/video/project/cursor-focus-path/timeline';
import {
  deriveReviewCursorFocusPath,
  resolveReviewCursorFocusPath,
} from '../../features/video/review/advanced/cursor-focus-path';
import { deleteCursorFocusKey } from '../../features/video/project/cursor-focus-path/authoring';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import type { ReviewBeforeAction } from './note-transitions';
import { createReviewHistoryActions } from './history-actions';
import {
  useMemo,
  useEffect,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type {
  ReviewAnchor,
  ReviewAnnotation,
  ReviewDocument,
  ReviewSelection,
} from '../../features/video/review/types';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import { useReviewCommentActions } from './use-review-comments';
import type { ReviewPlaybackRange } from './playback-range';
import type { useReviewComposer } from './use-session';
import type { LoadedReview } from './use-session';
import type { useReviewAdvanced } from './use-advanced';
import { useCanvasComments } from './use-canvas-comments';
import { prepareReviewExporter } from './use-export';
import type { useReviewExport } from './use-export';
import { useReviewAudio } from './use-review-audio';
import type { useReviewEdits } from './use-edits';
import { useReviewEditorShortcuts } from './use-review-shortcuts';
import { reviewTimelineNavigationBounds } from './track-projection';
import {
  useReviewSelectionLifecycle,
  type ReviewSelectionSeekIntent,
} from './use-review-selection';
import type { useReviewZoomEditor } from './zoom-editor';
import { removeReviewWebcamItem } from './webcam-editor';
import { deleteReviewCursorMotionPoint } from './cursor-motion-editor';
import { useReviewText } from './use-review-text';
import {
  reviewCommandSourceTime,
  type ReviewCommandContext,
  type ReviewCommandPort,
} from './command-context';

type Session = ReturnType<
  typeof import('../../workflows/video-review/session').createVideoReviewSession
>;

/** Project recorded observations together with their capture coverage for both history views. */
function projectHistory(
  telemetry: LoadedReview['telemetry'],
  duration: number,
  interactionTimeline: QuickEditAdvancedState['interactionTimeline']
) {
  const history = telemetry
    ? projectReviewTelemetry(telemetry, duration, true, interactionTimeline)
    : projectReviewTelemetry(
        { actionEvents: [], signals: [], cursorTrack: null },
        duration,
        true,
        interactionTimeline
      );
  return { ...history, captureCapabilities: telemetry?.capabilities ?? null };
}

/** Wires advanced lanes to the shared selection, flush, and export boundaries. */
export function useReviewEditorWiring(args: {
  review?: LoadedReview['review'];
  sequenceSelection?: Pick<
    ReturnType<typeof import('./use-sequence-selection').useSequenceSelection>,
    'clipId' | 'positionId' | 'clear'
  >;
  sequenceAudio?: SequenceAudioControls | undefined;
  commands: ReviewCommandPort;
  session: Session;
  document: ReviewDocument;
  advanced: QuickEditAdvancedState;
  advancedState: ReturnType<typeof useReviewAdvanced>;
  exporter: ReturnType<typeof useReviewExport>;
  zoom: ReturnType<typeof useReviewZoomEditor>;
  annotationEffects: ReturnType<typeof useReviewAnnotationEffects>;
  activeSelection: ReviewSelection;
  setActiveSelection(
    next: SetStateAction<ReviewSelection>,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void | boolean;
  pendingKeyPressId?: string | null | undefined;
  discardPendingKeyPress?: (() => void) | undefined;
  clearAnnotation: Dispatch<SetStateAction<ReviewAnnotation | null>>;
  time: number;
  resultTime?: number | undefined;
  playbackRange: ReviewPlaybackRange | null;
  timelineDuration: number;
  beforeAction?: ReviewBeforeAction;
  busy: boolean;
  canStart(): boolean;
  run(action: () => Promise<unknown>): Promise<unknown>;
  composer: ReturnType<typeof useReviewComposer>;
  video: RefObject<HTMLVideoElement | null>;
  pause?: (() => void) | undefined;
  seek(value: number, snap?: boolean): void;
  setTimelineSelection(value: import('../../features/video/review/types').ReviewAnchor): void;
  setCutting(cutting: false): void;
  telemetry: LoadedReview['telemetry'];
  historyPending?: boolean;
  sourceDuration: number;
  sourceGeometry?: { width: number; height: number };
  actionsVisible: boolean;
  play(): void;
  timelineSelection: ReviewAnchor;
  onAudioOverflow?: () => void;
  onEditConflict?: ((conflict: QuickEditSimpleEditConflict) => void) | undefined;
  cuts: Pick<ReturnType<typeof useReviewEdits>, 'cutting' | 'setCutting' | 'remove' | 'toggle'>;
}) {
  const annotationToolCancellation = useRef<(() => boolean) | null>(null);
  const cancelAnnotationTool = () => annotationToolCancellation.current?.() ?? false;
  const projected = useMemo(
    () => projectHistory(args.telemetry, args.sourceDuration, args.advanced.interactionTimeline),
    [args.telemetry, args.sourceDuration, args.advanced.interactionTimeline]
  );
  const comments = useReviewCommentActions({
    review: args.review,
    commands: args.commands,
    composer: args.composer,
    time: args.time,
    playbackRange: selectedReviewRange(args),
    video: args.video,
    pause: args.pause,
    seek: args.seek,
    setSelection: args.setTimelineSelection,
    setSelected: args.clearAnnotation,
    setCutting: args.setCutting,
    canStart: args.canStart,
    busy: args.busy,
    exporterPhase: args.exporter.phase,
  });
  const canvasComments = useCanvasComments({
    commands: args.commands,
    session: args.session,
    time: args.time,
    busy: args.busy,
    exporterPhase: args.exporter.phase,
    canStart: args.canStart,
    run: args.run,
    selectedId: args.activeSelection.kind === 'canvas-comment' ? args.activeSelection.id : null,
    onSelectionChange: (id, context) =>
      args.setActiveSelection(id ? { kind: 'canvas-comment', id } : { kind: 'none' }, context),
  });
  const audio = useReviewAudio({
    sequenceAudio: args.sequenceAudio,
    audio: args.advanced.audio,
    audioTimeline: args.advanced.audioTimeline,
    setAudio(update, discrete) {
      try {
        args.advancedState.setAudio((audio) => {
          const next = update(audio);
          if (!timelineAudioFits(next, args.timelineDuration))
            throw Error('audio-outside-timeline');
          return next;
        }, discrete);
      } catch (error) {
        if (!(error instanceof Error && error.message === 'audio-outside-timeline')) throw error;
        args.onAudioOverflow?.();
      }
    },
    timelineDuration: args.timelineDuration,
    sourceDuration: args.sourceDuration,
    voiceoverEnabled: resolveQuickEditEffectiveFeatures(args.advanced).voiceoverApplied,
    edits: args.document.edits,
    selectedOriginalId:
      args.activeSelection.kind === 'original-audio' ? args.activeSelection.id : null,
    onOriginalSelection: (id, context, intent) => {
      const apply = (captured: ReviewCommandContext) => {
        const time = reviewCommandSourceTime(captured);
        const selection: ReviewSelection = id ? { kind: 'original-audio', id } : { kind: 'none' };
        const accepted = intent
          ? args.setActiveSelection(selection, captured, intent)
          : args.setActiveSelection(selection, captured);
        if (accepted !== false && id && time !== null)
          args.setTimelineSelection({ kind: 'point', time });
      };
      if (context) apply(context);
      else {
        const captured = args.commands.capture();
        if (captured) args.commands.admit(captured, apply);
      }
    },
    selectedId: args.activeSelection.kind === 'audio' ? args.activeSelection.id : null,
    onSelectionChange: (value, context, intent) => {
      const selection: ReviewSelection = value ? { kind: 'audio', ...value } : { kind: 'none' };
      return intent
        ? args.setActiveSelection(selection, context, intent)
        : args.setActiveSelection(selection, context);
    },
  });
  useOriginalAudioToolLifecycle(args.activeSelection.kind, audio);
  const text = useReviewText({
    commands: args.commands,
    captions: args.advanced.captions,
    document: args.advanced.text,
    snapshots: args.advanced.audio.voiceover.flatMap((clip) =>
      clip.textSnapshot ? [clip.textSnapshot] : []
    ),
    selection: args.activeSelection,
    setText: args.advancedState.setText,
    endTyping: args.advancedState.endTyping,
    sourceDuration: args.sourceDuration,
    edits: args.document.edits,
    sourceTime: args.time,
    resultTime: args.resultTime,
    beforeAction: args.beforeAction,
    select: args.setActiveSelection,
    seek: args.seek,
    pause: args.pause ?? (() => args.video.current?.pause()),
  });
  const { cursorFocusPath, cursorFocusKeys } = useReviewCursorFocus(args);
  const removeSelection = useReviewSelectionLifecycle({
    selection: args.activeSelection,
    markers: projected.markers,
    cursorFocusPath,
    cursorFocusKeys,
    historyPending: args.historyPending ?? false,
    deleteCursorMotion: (id) =>
      args.advancedState.setCursorMotions(
        (args.advanced.cursorMotions ?? []).filter((m) => m.id !== id)
      ),
    deleteCursorMotionPoint: (motionId, pointId) =>
      deleteReviewCursorMotionPoint({
        commands: args.commands,
        motionId,
        pointId,
        onChange: args.advancedState.setCursorMotions,
        select: args.setActiveSelection,
        canStart: args.canStart,
      }),
    deleteCursorFocus: (id) =>
      args.advancedState.setCursorFocusPath(deleteCursorFocusKey(cursorFocusPath, id)),
    setSelection: args.setActiveSelection,
    document: args.document,
    advanced: args.advanced,
    commit: (operation) => args.session.commit(operation),
    run: args.run,
    deleteCanvas: (id) => {
      const comment = args.document.canvasComments.find((item) => item.id === id);
      if (comment) void canvasComments.onDelete(comment);
    },
    deleteTelemetry: (marker) => {
      if (
        marker.ref.kind !== 'action' ||
        !args.advanced.interactionTimeline?.presses.some((press) => press.id === marker.ref.id)
      )
        return;
      args.advancedState.setInteractionTimeline((current) => ({
        ...current,
        overrides: [
          ...current.overrides.filter(
            (p) => p.ref.kind !== marker.ref.kind || p.ref.id !== marker.ref.id
          ),
          { ref: marker.ref, start: marker.start, end: marker.end, enabled: false },
        ],
      }));
      args.setActiveSelection({ kind: 'none' });
    },
    pendingKeyPressId: args.pendingKeyPressId,
    discardPendingKeyPress: args.discardPendingKeyPress,
    deleteAnnotationEffect: args.annotationEffects.remove,
    deleteSourceStyle: (id) =>
      args.advancedState.setSourceStyles((styles) => styles.filter((item) => item.id !== id), true),
    deleteText: (id) => text.remove([id]),
    deleteZoom: args.zoom.remove,
    deleteZoomKey: args.zoom.deleteKey,
    deleteZoomLink: (id) => args.zoom.change(id, { linkTo: null }),
    deleteAudio: audio.removeClip,
    deleteOriginalAudio: audio.removeOriginal,
    deleteWebcam: (selection) =>
      args.advancedState.setWebcam((camera) =>
        camera ? removeReviewWebcamItem(camera, selection) : camera
      ),
    onEditConflict: args.onEditConflict,
    prepareEditRemoval: async () => {
      const context = args.commands.capture();
      await (args.advancedState.drainLocal
        ? args.advancedState.drainLocal()
        : args.advancedState.flush());
      if (context && !args.commands.isCurrent(context, 'temporal')) return null;
      const snapshot = args.session.getSnapshot();
      return {
        document: snapshot.document,
        mode: args.advancedState.readCurrent().ui.mode,
        source: snapshot.snapshot.workspace.source,
      };
    },
    clearAnnotation: () => args.clearAnnotation(null),
  });
  const flushStaged = async () => {
    await args.advancedState.flush();
    await canvasComments.flushTexts();
  };
  const manualSave = () =>
    args.run(async () => {
      await args.composer.flush();
      await flushStaged();
      await args.session.drainAutosave();
      await args.session.saveBuffered();
    });
  const history = createReviewHistoryActions({
    session: args.session,
    run: args.run,
    drainStaged: async () => {
      await (args.advancedState.drainLocal
        ? args.advancedState.drainLocal()
        : args.advancedState.flush());
      await canvasComments.flushTexts();
    },
    flushStaged,
    reset: (sourceId) =>
      resetReviewEditor(args, audio, canvasComments, cancelAnnotationTool, sourceId),
  });
  useWiredReviewShortcuts(
    args,
    audio,
    comments,
    history,
    removeSelection,
    cancelAnnotationTool,
    manualSave
  );
  return {
    manualSave,
    annotationToolCancellation,
    text,
    audio,
    canvasComments,
    comments,
    telemetry: args.telemetry ? args.actionsVisible : false,
    projected,
    cursorFocusPath,
    cursorFocusKeys,
    flushPendingContent: history.flush,
    moveHistory: (direction: Parameters<typeof history.run>[0], sourceId?: string) => {
      args.discardPendingKeyPress?.();
      return history.run(direction, sourceId);
    },
    removeSelection,
    exporter: prepareReviewExporter(args.exporter, args.run, history.flush, () =>
      (args.pause ?? (() => args.video.current?.pause()))()
    ),
  };
}

/** Keyboard commands use the same note admission and complete tool reset as pointer controls. */
function useWiredReviewShortcuts(
  args: Parameters<typeof useReviewEditorWiring>[0],
  audio: ReturnType<typeof useReviewAudio>,
  comments: ReturnType<typeof useReviewCommentActions>,
  history: ReturnType<typeof createReviewHistoryActions>,
  removeSelection: () => void,
  cancelAnnotationTool: () => boolean,
  save: () => void
) {
  useReviewEditorShortcuts({
    save,
    sequenceSelected:
      args.activeSelection.kind === 'none' &&
      (!!args.sequenceSelection?.clipId || args.sequenceSelection?.positionId !== undefined),
    commands: args.commands,
    time: args.time,
    navigation: reviewTimelineNavigationBounds(args.sourceDuration, args.document.edits),
    seek: args.seek,
    play: args.play,
    composerAnnotation: args.composer.before,
    pendingKeyPress: !!args.pendingKeyPressId,
    beforeAction: args.beforeAction,
    busy: args.busy,
    exporterPhase: args.exporter.phase,
    exporterAvailable: !!args.document.sequence || !!args.exporter.index,
    boundaries:
      args.cuts.cutting && args.exporter.index ? args.exporter.index.boundaries : undefined,
    run: args.run,
    undo: () => {
      args.discardPendingKeyPress?.();
      return history.move('undo');
    },
    redo: () => {
      args.discardPendingKeyPress?.();
      return history.move('redo');
    },
    cancelDrawing: () => {
      if (cancelAnnotationTool()) return;
      args.sequenceSelection?.clear();
      selectReviewPointer(args, audio);
      args.setTimelineSelection({ kind: 'point', time: args.time });
    },
    pointTool: () => {
      cancelAnnotationTool();
      selectReviewPointer(args, audio);
    },
    remove: removeSelection,
    addComment: () => comments.add(),
    toggleCut: () => {
      if (audio.originalRangeSelected && args.activeSelection.kind === 'none') return;
      if (!args.document.sequence || selectedReviewRange(args)) {
        cancelAnnotationTool();
        args.zoom.setDrawing(false);
        audio.setOriginalTool(false);
        audio.setOriginalRangeSelected(false);
      }
      void args.cuts.toggle('cut');
    },
  });
}

function selectedReviewRange(args: Parameters<typeof useReviewEditorWiring>[0]) {
  return (
    args.playbackRange ??
    (args.activeSelection.kind === 'none' && args.timelineSelection.kind === 'range'
      ? args.timelineSelection
      : null)
  );
}

/** Return the timeline's remaining drawing tools to pointer interaction. */
function selectReviewPointer(
  { cuts, zoom }: Pick<Parameters<typeof useReviewEditorWiring>[0], 'cuts' | 'zoom'>,
  audio: Pick<ReturnType<typeof useReviewAudio>, 'setOriginalTool'>
): void {
  zoom.setDrawing(false);
  cuts.setCutting(false);
  audio.setOriginalTool(false);
}

/** Clear the source-audio gesture target when another editor context takes over. */
function useOriginalAudioToolLifecycle(
  selectionKind: ReviewSelection['kind'],
  { setOriginalTool, setOriginalRangeSelected }: ReturnType<typeof useReviewAudio>
) {
  useEffect(() => {
    if (selectionKind === 'none' || selectionKind === 'original-audio') return;
    setOriginalTool(false);
    setOriginalRangeSelected(false);
  }, [selectionKind, setOriginalTool, setOriginalRangeSelected]);
}

/** Flush staged content before the atomic reset, then restore disposable editor tools. */
async function resetReviewEditor(
  args: Parameters<typeof useReviewEditorWiring>[0],
  audio: ReturnType<typeof useReviewAudio>,
  canvasComments: ReturnType<typeof useCanvasComments>,
  cancelAnnotationTool: () => void,
  sourceId?: string
) {
  (args.pause ?? (() => args.video.current?.pause()))();
  await args.advancedState.flush();
  await canvasComments.flushTexts();
  if (sourceId === undefined) await args.session.reset();
  else await args.session.reset(sourceId);
  args.advancedState.reset();
  args.discardPendingKeyPress?.();
  cancelAnnotationTool();
  selectReviewPointer(args, audio);
  args.setActiveSelection({ kind: 'none' });
  args.clearAnnotation(null);
  args.setTimelineSelection({ kind: 'point', time: 0 });
  args.seek(0, false);
}

function getReviewCursorSource(
  sourceGeometry: Parameters<typeof useReviewEditorWiring>[0]['sourceGeometry'],
  session: Parameters<typeof useReviewEditorWiring>[0]['session'],
  duration: number
) {
  return {
    width: sourceGeometry?.width ?? session.getSnapshot().snapshot.workspace.source.width,
    height: sourceGeometry?.height ?? session.getSnapshot().snapshot.workspace.source.height,
    duration,
  };
}

function useReviewCursorFocus(args: Parameters<typeof useReviewEditorWiring>[0]) {
  const cursorFocusPath = useMemo(
    () =>
      resolveReviewCursorFocusPath(
        args.telemetry,
        getReviewCursorSource(args.sourceGeometry, args.session, args.sourceDuration),
        args.advanced.cursorFocusPath
      ),
    [
      args.telemetry,
      args.sourceGeometry,
      args.sourceDuration,
      args.advanced.cursorFocusPath,
      args.session,
    ]
  );
  const cursorFocusKeys = useMemo(() => {
    const recorded = reviewCursorFocusTimelineKeys(
      deriveReviewCursorFocusPath(
        args.telemetry,
        getReviewCursorSource(args.sourceGeometry, args.session, args.sourceDuration),
        true
      )
    );
    const authored = reviewCursorFocusTimelineKeys(cursorFocusPath).filter(
      (key) => key.anchor === 'manual' || key.authored
    );
    const authoredIds = new Set(authored.map((key) => key.timelineId));
    return [...recorded.filter((key) => !authoredIds.has(key.timelineId)), ...authored];
  }, [cursorFocusPath, args.telemetry, args.sourceGeometry, args.sourceDuration, args.session]);
  return { cursorFocusPath, cursorFocusKeys };
}
