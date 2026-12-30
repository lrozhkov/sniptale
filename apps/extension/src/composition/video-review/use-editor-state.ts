import { sameReviewValue } from '../../features/video/review/history-equality';
import { markerWrites, taskExits, taskKeys } from './use-review-shortcuts';
import {
  pendingVisualSequence,
  projectSequenceVisuals,
} from '../../features/video/review/montage/materials';
import { videoItemOwner } from '../../features/video/review/montage/links';
import {
  canvasEvents,
  canvasCursorMotions,
  retainedActionTracks,
} from '../../features/video/review/montage/events';
import { useSequenceExecution, useSequenceActionPreview, useSequenceLayout } from './use-sequence';
import { useSequenceEvents } from './use-sequence-events';
import { useReviewRemovalSource } from './review-removal';
import {
  advanceReviewTimelineDragIntent,
  createReviewTimelineDragIntent,
  type ReviewTimelineDragIntent,
} from './timeline-drag';
import {
  ReviewTrackLocked,
  reviewTrackEnabled,
  reviewTrackOutputVisible,
} from '../../features/video/review/advanced/track-controls';
import { useReviewToast } from './feedback';
import type { ReviewTransportFailure } from './transport';
import { reviewInsertionTarget, reviewResultInsertionContext } from './range-placement';
import {
  createReviewCommandPort,
  reviewCommandSourceTime,
  reviewCommandCanPublishSelection,
  type ReviewCommandContext,
  type ReviewCommandPort,
} from './command-context';
import { createTrackProjection } from './track-projection';
import { projectReviewCursorMotions } from '../../features/video/review/timeline-placement';
import { evaluateCursorFocusSegment } from '../../features/video/project/cursor-focus-path/evaluator';
import { resolveReviewCursorFocusPath } from '../../features/video/review/advanced/cursor-focus-path';
import { resolveReviewCursorHistoryCapability } from '../../features/video/review/advanced/cursor-appearance';
import { createReviewInteractionEditor, type ReviewPendingKeyPress } from './interaction-editor';
import { useReviewCursorMotions } from './cursor-motion-editor';
import { useReviewRecordingHistory } from './use-recording-history';
import {
  addReviewCursorFocusKey,
  moveCursorFocusTimelineKey,
} from '../../features/video/project/cursor-focus-path/authoring';
import { useReviewAnnotationEffects } from './annotation-effects-editor';
import { useReviewPresentation } from './use-review-presentation';
import { useReviewWatermark } from './use-review-watermark';
import { createReviewSpeechEditGuard } from './speech-edit-guard';
import { scheduleReviewKeys } from '../../features/video/review/key-animation';
import { scheduleReviewClicks } from '../../features/video/review/click-animation';
import { useReviewNoteTransitions, type ReviewNoteSwitchOptions } from './note-transitions';
import { simpleEditConflictMessageKey } from './use-edits';
import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import {
  attachReviewRecordingWindow,
  projectReviewTelemetry,
  reviewRecordingWindow,
} from '../../features/video/review/telemetry';
import { translate } from '../../platform/i18n';
import type {
  ReviewAnchor,
  ReviewAnnotation,
  ReviewSelection,
} from '../../features/video/review/types';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import { useReviewBackgroundImport } from './use-review-background';
import { useReviewSourceStyles } from './use-source-styles';
import { useReviewComposer, useReviewEditorSnapshot, type LoadedReview } from './use-session';
import { useReviewExport } from './use-export';
import { useReviewAdvanced } from './use-advanced';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveState,
} from '../../features/video/review/advanced/effective';
import { useReviewTransport } from './use-review-transport';
import { createReviewMaster } from '../../workflows/video-review/audio-master';
import {
  reviewHeldAudioSelectionPlacement,
  reviewIndependentAudioSelectionRange,
  reviewSelectionSeekTarget,
  reviewSelectionSourceTime,
  useReviewSelection,
  type ReviewAuthoredSelectionDisplay,
  type ReviewSelectionSeekIntent,
  type ReviewTimelinePointerCapture,
} from './use-review-selection';
import { useReviewEditorWiring } from './use-review-wiring';
import { sequenceCanvasContent } from '../../features/video/review/advanced/source-style';
import { useSequenceStyles } from './use-sequence-styles';
import { useSequenceAudio } from './use-sequence-audio';
import { useSequenceSelection } from './use-sequence-selection';
import { useReviewEditingTools } from './use-review-editing';
import { useReviewWebcamEditor } from './webcam-editor';
import { computeQuickEditSceneSize } from '../../features/video/review/advanced/scene';
import { buildReviewTimeMap, type ReviewTimeSegment } from '../../features/video/review/timeline';

export function useReviewEditorState(
  resource: LoadedReview,
  mappedOriginal = false,
  review?: LoadedReview['review']
) {
  const core = useReviewEditorCore(resource, mappedOriginal);
  useReviewRemovalSource(core.advancedState.readCurrentContent);
  const {
    session,
    source,
    snapshot,
    composer,
    exporter,
    advancedState,
    advanced,
    selection,
    setSelection,
    setSelected,
    setActiveSelection,
    activeSelection,
    busy,
    run,
    canStart,
    video,
    pause,
    time,
    seek,
    play,
    timeline,
    zoom,
    cuts,
  } = core;
  const [authoredSelectionDisplay, setAuthoredSelectionDisplay] = useState<{
    view: ReviewAuthoredSelectionDisplay;
    sourceId: string;
    edits: typeof snapshot.document.edits;
    navigationRevision: number;
  } | null>(null);
  useEffect(() => {
    if (core.playing || advanced.ui.mode !== 'advanced') setAuthoredSelectionDisplay(null);
  }, [core.playing, advanced.ui.mode]);
  const seekAuthoredSelectionDisplay = (
    sourceTime: number,
    view: ReviewAuthoredSelectionDisplay
  ) => {
    core.seek(sourceTime, false);
    setAuthoredSelectionDisplay({
      view,
      sourceId: resource.url,
      edits: snapshot.document.edits,
      navigationRevision: core.transport.getStatusSnapshot().navigationRevision,
    });
  };
  const wiring = useReviewEditorWiring({
    review,
    commands: core.commands,
    sequenceAudio: core.sequenceAudio,
    sequenceSelection: core.sequenceSelection,
    session,
    document: snapshot.document,
    advanced,
    advancedState,
    exporter,
    zoom,
    annotationEffects: core.annotationEffects,
    activeSelection,
    setActiveSelection,
    pendingKeyPressId: core.pendingKeyPress?.id ?? null,
    discardPendingKeyPress: core.discardPendingKeyPress,
    clearAnnotation: setSelected,
    time,
    resultTime: timeline.sceneOutputTime,
    timelineDuration: timeline.resultDuration,
    busy,
    canStart,
    run,
    composer,
    beforeAction: core.beforeAction,
    playbackRange: core.playbackRange,
    video,
    pause,
    seek,
    seekResult: core.seekResult,
    frameStepUnavailable: () =>
      core.setMessage(translate('gallery.videoReview.frameStepUnavailable')),
    setTimelineSelection: setSelection,
    setCutting: cuts.setCutting,
    telemetry: core.historyTelemetry,
    historyPending: core.history.pending,
    sourceDuration: source.duration,
    sourceGeometry: source,
    actionsVisible: advanced.ui.tracks.actions,
    play,
    timelineSelection: selection,
    onAudioOverflow: () => core.setMessage(translate('gallery.videoReview.audioOutsideTimeline')),
    onEditConflict: (conflict) =>
      core.setMessage(translate(simpleEditConflictMessageKey(conflict))),
    cuts,
  });
  core.selectionNavigation.current = (selection, context, intent) => {
    if (selection.kind === 'telemetry') {
      const owner = wiring.projected.markers.find(
        (marker) => marker.ref.kind === selection.ref.kind && marker.ref.id === selection.ref.id
      )?.sequenceEvent;
      if (owner) core.sequenceSelection.select(owner.trackId);
    }
    const currentDocument = core.session.getSnapshot().document;
    const currentAdvanced = core.advancedState.readCurrent();
    const target = reviewSelectionSeekTarget(
      selection,
      {
        document: currentDocument,
        advanced: currentAdvanced,
        duration: context.scope.sourceDuration,
        markers: wiring.projected.markers,
        sourceTime: reviewCommandSourceTime(context) ?? NaN,
        resultTime: context.position.resultTime ?? NaN,
        segments: buildReviewTimeMap(
          context.scope.sourceDuration,
          resolveQuickEditEffectiveEdits(currentDocument.edits, currentAdvanced.ui.mode)
        ),
      },
      intent
    );
    if (target?.domain === 'result') core.seekResult(target.time);
    else if (target?.displayTime !== undefined)
      seekAuthoredSelectionDisplay(target.time, { time: target.displayTime });
    else if (target) core.seek(target.time, false);
  };
  const actionPreview = useSequenceActionPreview(advancedState.pendingActions);
  const eventSequence = actionPreview?.layerContext?.sequence;
  const actionsApplied = useMemo(
    () => resolveQuickEditEffectiveState(advanced).actionsApplied,
    [advanced]
  );
  const mouseApplied =
    actionsApplied &&
    reviewTrackEnabled(advanced.ui, 'mouse') &&
    reviewTrackOutputVisible(advanced, 'mouse');
  const keyboardApplied =
    actionsApplied &&
    reviewTrackEnabled(advanced.ui, 'keyboard') &&
    reviewTrackOutputVisible(advanced, 'keyboard');
  // Editing needs the layer's hit targets, but the canvas must not paint them a second time.
  const layerClicks = useMemo(() => {
    if (!eventSequence || !mouseApplied || !advanced.clickAnimations?.length) return;
    const timeline = advanced.interactionTimeline;
    const owners = retainedActionTracks(eventSequence, timeline);
    const markers = wiring.projected.markers;
    const canvas = new Set(canvasEvents(eventSequence, markers, timeline));
    const local = markers.filter(
      (marker) => !canvas.has(marker) && !marker.sequenceEvent?.excluded
    );
    const tracks = new Map(
      local.map(
        (marker) =>
          [
            marker.ref.id,
            marker.sequenceEvent?.trackId ??
              owners?.get(marker.ref.id) ??
              videoItemOwner(eventSequence, 'press', marker.ref.id),
          ] as const
      )
    );
    return scheduleReviewClicks(
      local,
      advanced.clickAnimations,
      core.timeline.timeMap.getSegments()
    ).flatMap((cue) => {
      const trackId = cue.id && tracks.get(cue.id);
      return trackId && !cue.gesture ? [{ ...cue, trackId }] : [];
    });
  }, [
    eventSequence,
    mouseApplied,
    advanced.clickAnimations,
    advanced.interactionTimeline,
    wiring.projected.markers,
    core.timeline.timeMap,
  ]);
  const clickCues = useMemo(
    () =>
      scheduleReviewClicks(
        canvasEvents(eventSequence, wiring.projected.markers, advanced.interactionTimeline),
        mouseApplied ? (advanced.clickAnimations ?? []) : [],
        core.timeline.timeMap.getSegments()
      ),
    [
      eventSequence,
      wiring.projected.markers,
      advanced.interactionTimeline,
      mouseApplied,
      advanced.clickAnimations,
      core.timeline.timeMap,
    ]
  );
  const keyCues = useMemo(
    () =>
      scheduleReviewKeys(
        canvasEvents(eventSequence, wiring.projected.markers, advanced.interactionTimeline),
        keyboardApplied ? (advanced.keyAnimations ?? []) : [],
        core.timeline.timeMap.getSegments()
      ),
    [
      eventSequence,
      wiring.projected.markers,
      advanced.interactionTimeline,
      keyboardApplied,
      advanced.keyAnimations,
      core.timeline.timeMap,
    ]
  );
  const state = assembleReviewEditorState(core, wiring);
  const effectiveEdits = useMemo(
    () => resolveQuickEditEffectiveEdits(state.snapshot.document.edits, state.advanced.ui.mode),
    [state.snapshot.document.edits, state.advanced.ui.mode]
  );
  const cursorProjection = useMemo(
    () => createTrackProjection(source.duration, effectiveEdits),
    [source.duration, effectiveEdits]
  );
  const cursorMotions = useMemo(
    () =>
      state.advanced.cursorMotions?.flatMap((motion) =>
        motion.visualAnchor
          ? [motion]
          : (projectReviewCursorMotions([motion], state.timeline.timeMap.getSegments()) ?? [])
      ),
    [state.advanced.cursorMotions, state.timeline.timeMap]
  );
  const cursorInsertion = reviewResultInsertionContext({
    time: state.time,
    resultTime: state.timeline.sceneOutputTime,
    range:
      state.playbackRange ??
      (state.activeSelection.kind === 'none' && state.selection.kind === 'range'
        ? state.selection
        : null),
    projection: cursorProjection,
  });
  const cursorMotion = useReviewCursorMotions({
    sequence: state.snapshot.document.sequence,
    videoTrackId: core.sequenceSelection.trackId,
    commands: core.commands,
    advanced: { ...state.advanced, ...(cursorMotions ? { cursorMotions } : {}) },
    time: cursorInsertion.time,
    insertionRange: cursorInsertion.range,
    insertionPoint: (sourceTime) => state.insertionPoint(sourceTime),
    pause: state.pause,
    duration: cursorProjection.resultDuration,
    projection: cursorProjection,
    segments: state.timeline.timeMap.getSegments(),
    selection: state.activeSelection,
    onChange: state.setCursorMotions,
    onEnabledChange: state.setCursorMotionEnabled,
    select: state.setActiveSelection,
    seek: state.seekResult,
    canStart: state.canStart,
    setMessage: state.setMessage,
    historyCapability: core.cursorHistoryCapability,
    onRetryHistory: core.history.retry,
  });
  const interactionEditor = createReviewInteractionEditor({
    ...state,
    commands: core.commands,
    pendingKeyPress: core.pendingKeyPress,
    readPendingKeyPress: core.readPendingKeyPress,
    setPendingKeyPress: core.setPendingKeyPress,
    discardPendingKeyPress: core.discardPendingKeyPress,
    time: cursorInsertion.time,
    insertionRange: cursorInsertion.range,
    duration: cursorProjection.resultDuration,
    sourceDuration: source.duration,
    toResult: (time) =>
      state.timeline.timeMap.sourceToTimeline(time) ?? state.timeline.sceneOutputTime,
    insertionPoint: (time) =>
      state.insertionPoint(state.timeline.timeMap.timelineToSource(time) ?? state.time),
  });
  const sourceStyles = useReviewSourceStyles({
    commands: core.commands,
    session,
    advanced: state.advanced,
    advancedState: core.styleState,
    sourceDuration: source.duration,
    edits: effectiveEdits,
    time: state.time,
    resultTime: state.timeline.sceneOutputTime,
    insertionRange:
      state.playbackRange ??
      (state.activeSelection.kind === 'none' && state.selection.kind === 'range'
        ? state.selection
        : null),
    selection: state.activeSelection,
    select: state.setActiveSelection,
    backgroundImport: core.backgroundImport,
    canEdit: () =>
      !core.styleTrack?.locked &&
      !state.busy &&
      state.exporter.phase === 'idle' &&
      (!composer.getCurrent().annotation || !composer.getCurrent().before) &&
      state.advanced.ui.mode === 'advanced',
  });
  return {
    ...state,
    actionPreview,
    advanced: core.canvasAdvanced,
    authoredSelectionDisplay:
      !core.playing &&
      advanced.ui.mode === 'advanced' &&
      authoredSelectionDisplay?.sourceId === resource.url &&
      authoredSelectionDisplay.edits === snapshot.document.edits &&
      authoredSelectionDisplay.navigationRevision === core.navigationRevision
        ? authoredSelectionDisplay.view
        : undefined,
    seekAuthoredSelectionDisplay,
    sourceStyles,
    interactionEditor,
    cursorMotion,
    clickCues,
    layerClicks,
    keyCues,
  };
}

/** Combines session state with the timeline transport and editing controls. */
function useReviewEditorCore(resource: LoadedReview, mappedOriginal: boolean) {
  const base = useReviewEditorBase(resource);
  const timeline = useReviewEditorTimeline(resource, base, mappedOriginal);
  const commands = base.commands;
  const insertionProjection = useMemo(
    () =>
      createTrackProjection(
        resource.source.duration,
        resolveQuickEditEffectiveEdits(base.snapshot.document.edits, base.advanced.ui.mode)
      ),
    [resource.source.duration, base.snapshot.document.edits, base.advanced.ui.mode]
  );
  base.stopForEdit.current = () => {
    const status = timeline.transport.getStatusSnapshot();
    if (status.mode !== 'paused' && status.mode !== 'ended' && status.mode !== 'failed')
      timeline.pause();
  };
  const styles = [...(base.advanced.keyAnimations ?? []), ...(base.advanced.clickAnimations ?? [])];
  const reach =
    Math.max(
      1,
      ...styles.map((style) => Math.max(style.before, style.after) + Math.abs(style.offset))
    ) * Math.max(1, ...timeline.timeline.timeMap.getSegments().map((segment) => segment.rate));
  const layerContext = useSequenceExecution()?.layerContext;
  const eventSequence = layerContext?.sequence;
  const historyResource = eventSequence ? { source: resource.source, telemetry: null } : resource;
  const previewHistory = useReviewRecordingHistory(
    historyResource,
    timeline.time,
    base.activeSelection,
    {
      reach,
      clock: timeline.playheadClock,
      interactionTimeline: base.advanced.interactionTimeline,
    }
  );
  const [visibleHistory, setVisibleHistory] = useState<{
    project: LoadedReview['historyProject'];
    start: number;
    end: number;
  } | null>(null);
  const historyRange =
    visibleHistory && visibleHistory.project === resource.historyProject
      ? visibleHistory
      : { start: 0, end: resource.source.duration };
  const setHistoryRange = useCallback(
    (range: { start: number; end: number }) =>
      setVisibleHistory((current) =>
        current &&
        current.project === resource.historyProject &&
        current.start === range.start &&
        current.end === range.end
          ? current
          : { project: resource.historyProject, ...range }
      ),
    [resource.historyProject]
  );
  const timelineHistory = useReviewRecordingHistory(
    historyResource,
    (historyRange.start + historyRange.end) / 2,
    base.activeSelection,
    {
      range: historyRange,
      includeCursor: false,
      interactionTimeline: base.advanced.interactionTimeline,
    }
  );
  const sequenceHistory = useSequenceEvents(
    layerContext,
    historyRange,
    resource.source.duration,
    timeline.time,
    !!base.advanced.keyAnimations?.some((style) => style.enabled)
  );
  const history = sequenceHistory ?? {
    telemetry: previewHistory.telemetry,
    incomplete: previewHistory.incomplete,
    failed: previewHistory.failed || timelineHistory.failed,
    pending: previewHistory.pending || timelineHistory.pending,
    initialLoading: previewHistory.initialLoading || timelineHistory.initialLoading,
    retry() {
      previewHistory.retry();
      timelineHistory.retry();
    },
  };
  const historyTelemetry = useMemo(() => {
    if (eventSequence) return sequenceHistory?.telemetry ?? null;
    if (!resource.historyProject || !previewHistory.telemetry) return resource.telemetry;
    const markers = new Map(
      [
        ...projectReviewTelemetry(timelineHistory.telemetry!, resource.source.duration).markers,
        ...projectReviewTelemetry(previewHistory.telemetry, resource.source.duration).markers,
      ].map((marker) => [JSON.stringify(marker.ref), marker])
    );
    return attachReviewRecordingWindow(previewHistory.telemetry, {
      ...reviewRecordingWindow(previewHistory.telemetry),
      markers: [...markers.values()].sort((left, right) => left.start - right.start),
    });
  }, [
    resource.historyProject,
    resource.telemetry,
    resource.source.duration,
    previewHistory.telemetry,
    timelineHistory.telemetry,
    eventSequence,
    sequenceHistory?.telemetry,
  ]);
  const presentationPending = useRef(false);
  const webcamResultClock =
    base.advanced.webcam?.timeDomain === 'result' ||
    timeline.timeline.timeMap.getSegments().some((segment) => segment.kind === 'freeze');
  const webcamSourceRange =
    timeline.playbackRange ??
    (base.activeSelection.kind === 'none' && base.selection.kind === 'range'
      ? base.selection
      : null);
  const webcamScene = useMemo(
    () => ({
      source: resource.source,
      background: base.features.background,
      canvas: base.features.canvas,
      windowHeader: base.features.windowHeader,
      sourceFilters: base.features.sourceFilters,
    }),
    [
      resource.source,
      base.features.background,
      base.features.canvas,
      base.features.windowHeader,
      base.features.sourceFilters,
    ]
  );
  const webcamPreviewPosition = timeline.readPosition();
  const webcam = useReviewWebcamEditor({
    commands,
    session: base.session,
    advanced: base.advancedState,
    scene: computeQuickEditSceneSize(webcamScene),
    sourceDuration: webcamResultClock ? timeline.timeline.resultDuration : resource.source.duration,
    time: webcamResultClock ? timeline.timeline.sceneOutputTime : timeline.time,
    sourceTime: timeline.time,
    previewSource: {
      file: resource.file,
      time: webcamPreviewPosition.source?.mediaTime ?? timeline.time,
      resultTime: webcamPreviewPosition.resultTime ?? timeline.timeline.sceneOutputTime,
      styles: base.features.sourceStyles,
      segments: timeline.timeline.timeMap.getSegments(),
      layout: webcamScene,
    },
    playing: timeline.playing,
    segments: timeline.timeline.timeMap.getSegments(),
    display: insertionProjection.display,
    sourceInsertionRange: webcamSourceRange,
    insertionRange: webcamResultClock
      ? reviewResultInsertionContext({
          time: timeline.time,
          resultTime: timeline.timeline.sceneOutputTime,
          range: webcamSourceRange,
          projection: insertionProjection,
        }).range
      : webcamSourceRange,
    selection: base.activeSelection,
    select: base.setActiveSelection,
    pause: timeline.pause,
    seek: webcamResultClock ? timeline.seekResult : (time) => timeline.seek(time, false),
    seekSource: (time) => timeline.seek(time, false),
    seekResult: timeline.seekResult,
    allowed: () =>
      !base.busy &&
      !presentationPending.current &&
      base.exporter.phase === 'idle' &&
      !base.composer.getCurrent().annotation &&
      base.advanced.ui.mode === 'advanced',
  });
  const watermark = useReviewWatermark({
    upload: resource.upload,
    session: base.session,
    settings: base.advanced.watermark,
    flushAdvanced: base.advancedState.flush,
    stageSettings: base.advancedState.setWatermark,
    pause: timeline.pause,
    allowed: () =>
      !base.busy &&
      !presentationPending.current &&
      base.exporter.phase === 'idle' &&
      base.advanced.ui.mode === 'advanced',
  });
  const presentation = useReviewPresentation({
    upload: resource.upload,
    session: base.session,
    settings: base.advanced.presentation,
    flushAdvanced: base.advancedState.flush,
    stageSettings: base.advancedState.setPresentation,
    pause: timeline.pause,
    allowed: () =>
      !base.busy &&
      !webcam.pending &&
      !watermark.pending &&
      base.exporter.phase === 'idle' &&
      !base.composer.getCurrent().annotation &&
      base.advanced.ui.mode === 'advanced',
  });
  // Selection and navigation use the track intervals. Rendering uses the composition only.
  const hasSequence = !!base.layoutSequence;
  const canvasAdvanced = useMemo(
    () => (hasSequence ? sequenceCanvasContent(base.advanced) : base.advanced),
    [base.advanced, hasSequence]
  );
  const features = useMemo(() => {
    const effective = resolveQuickEditEffectiveState(canvasAdvanced, {
      facts: previewHistory.cameraTelemetry,
      source: resource.source,
    });
    if (eventSequence)
      effective.cursorMotions = canvasCursorMotions(eventSequence, effective.cursorMotions);
    return effective;
  }, [canvasAdvanced, previewHistory.cameraTelemetry, resource.source, eventSequence]);
  presentationPending.current = presentation.pending;
  const annotationEffects = useReviewAnnotationEffects(
    {
      commands,
      session: base.session,
      selectedGraphic:
        base.activeSelection.kind === 'annotation-effect' ? base.activeSelection.id : undefined,
      lane: base.advanced.annotationEffects,
      readLane: () => {
        const { sequence, advancedContent } = base.session.getSnapshot().document;
        const content = base.advancedState.readCurrentContent();
        return projectSequenceVisuals(
          pendingVisualSequence(sequence, advancedContent, content),
          content,
          true
        ).annotationEffects;
      },
      setLane: base.advancedState.setAnnotationEffects,
      setOutputVisible: (visible) =>
        base.advancedState.setTrackOutputVisibility('annotationEffects', visible),
      readContentCapture: base.advancedState.readContentCapture,
      readPendingContentCaptures: base.advancedState.readPendingContentCaptures,
      readContentBaseline: base.advancedState.readContentBaseline,
      subscribeContentHistoryTransitions: base.advancedState.subscribeContentHistoryTransitions,
      flush: base.advancedState.flush,
      drainLocal: base.advancedState.drainLocal,
      beforeAction: base.beforeAction,
      performAction: base.performAction,
      pause: timeline.pause,
      select: base.setActiveSelection,
      allowed: () =>
        !base.actionBusy &&
        !base.backgroundImport.pending &&
        !webcam.pending &&
        !watermark.pending &&
        !presentation.pending &&
        base.exporter.phase === 'idle' &&
        !base.composer.getCurrent().annotation &&
        base.advanced.ui.mode === 'advanced',
    },
    resource.acquireAnnotation
  );
  const beforeAction = (action: () => void, refused?: () => void) => {
    if (!annotationEffects.hasPending()) return base.beforeAction(action, refused);
    const wrapped = base.wrapTimelinePointer(action);
    void annotationEffects
      .flush()
      .then(() => base.admitAction(wrapped, refused))
      .catch(() => {
        refused?.();
        base.setMessage(translate('gallery.videoReview.saveFailed'), 'error');
      });
  };
  const beforeNoteSwitch = (action: () => void, options?: ReviewNoteSwitchOptions) => {
    if (!annotationEffects.hasPending()) return base.beforeNoteSwitch(action, options);
    const wrapped = base.wrapTimelinePointer(action);
    void annotationEffects
      .flush()
      .then(() => base.admitNoteSwitch(wrapped, options))
      .catch(() => base.setMessage(translate('gallery.videoReview.saveFailed'), 'error'));
  };
  base.commandAdmission.current = beforeAction;
  const cursorHistoryCapability = useMemo(
    () =>
      resolveReviewCursorHistoryCapability(historyTelemetry, {
        initialLoading: history.initialLoading,
        incomplete: history.incomplete,
        failed: history.failed,
      }),
    [historyTelemetry, history.initialLoading, history.incomplete, history.failed]
  );
  return {
    ...base,
    ...timeline,
    canvasAdvanced,
    cameraTelemetry: previewHistory.cameraTelemetry,
    commands,
    history,
    eventSequence,
    historyTelemetry,
    cursorHistoryCapability,
    setHistoryRange,
    cursorArchiveAvailable: !!historyTelemetry?.cursorTrajectory?.totalSamples,
    features,
    performAction: async (action: () => Promise<boolean>) => {
      await annotationEffects.flush();
      return await base.performAction(action);
    },
    webcam,
    watermark,
    presentation,
    annotationEffects,
    run: async (
      action: () => Promise<unknown>,
      success?: string,
      options?: { durableNote?: true; deferBusy?: true }
    ): Promise<unknown> => {
      try {
        await annotationEffects.flush();
        return await base.run(action, success, options);
      } catch {
        base.setMessage(translate('gallery.videoReview.saveFailed'), 'error');
      }
    },
    beforeAction,
    beforeNoteSwitch,
    nonTransitionBusy:
      base.nonTransitionBusy ||
      webcam.pending ||
      watermark.pending ||
      presentation.pending ||
      annotationEffects.pending,
    nonResizeBusy:
      base.nonResizeBusy ||
      webcam.pending ||
      watermark.pending ||
      presentation.pending ||
      annotationEffects.pending,
    resizeActionBusy: base.resizeActionBusy,
    busy:
      base.busy ||
      webcam.pending ||
      watermark.pending ||
      presentation.pending ||
      annotationEffects.pending,
  };
}

/** Owns the review session and local selection state. */
function useReviewEditorBase(resource: LoadedReview) {
  const { session, source } = resource;
  const rawSnapshot = useReviewEditorSnapshot(session, true);
  const previousDocument = useRef<{
    session: LoadedReview['session'];
    value: typeof rawSnapshot.document;
  } | null>(null);
  const retainedDocument = useMemo(() => {
    const next = rawSnapshot.document;
    const previous =
      previousDocument.current?.session === session ? previousDocument.current.value : undefined;
    if (!previous) {
      previousDocument.current = { session, value: next };
      return next;
    }
    const edits = retainReviewJsonField(previous.edits, next.edits);
    const sequence = retainReviewJsonField(previous.sequence, next.sequence);
    const annotations = retainReviewJsonField(previous.annotations, next.annotations);
    const canvasComments = retainReviewJsonField(previous.canvasComments, next.canvasComments);
    const advancedContent = retainReviewJsonField(previous.advancedContent, next.advancedContent);
    const value =
      sequence === previous.sequence &&
      edits === previous.edits &&
      annotations === previous.annotations &&
      canvasComments === previous.canvasComments &&
      advancedContent === previous.advancedContent
        ? previous
        : {
            ...next,
            ...(sequence ? { sequence } : {}),
            edits,
            annotations,
            canvasComments,
            advancedContent,
          };
    previousDocument.current = { session, value };
    return value;
  }, [session, rawSnapshot.document]);
  const snapshot = useMemo(
    () =>
      retainedDocument === rawSnapshot.document
        ? rawSnapshot
        : { ...rawSnapshot, document: retainedDocument },
    [rawSnapshot, retainedDocument]
  );
  const composer = useReviewComposer(session, !!resource.editing);
  const exporter = useReviewExport(resource);
  const stopForEdit = useRef<() => void>(() => {});
  const commandPort = useRef<ReviewCommandPort | null>(null);
  const commandRuntime = useRef<{
    readPosition(): ReviewCommandContext['position'];
    pauseAt(position: ReviewCommandContext['position']): boolean;
    readRange(): ReviewCommandContext['playbackRange'];
    readUIIntent(): { position: ReviewCommandContext['position']; playing: boolean };
  } | null>(null);
  const selectionNavigation = useRef<
    (
      selection: ReviewSelection,
      context: ReviewCommandContext,
      intent?: ReviewSelectionSeekIntent
    ) => void
  >(() => {});
  type PendingTimelinePointer = {
    pointerId: number;
    intent: ReviewTimelineDragIntent;
    displayTime: number;
    cancelled: boolean;
  };
  const pendingTimelinePointer = useRef<PendingTimelinePointer | null>(null);
  const activeTimelinePointer = useRef<PendingTimelinePointer | null>(null);
  const scopedTimelinePointer = useRef<PendingTimelinePointer | null>(null);
  const timelinePointer = useMemo<ReviewTimelinePointerCapture>(
    () => ({
      consume: () => {
        const entry = pendingTimelinePointer.current;
        pendingTimelinePointer.current = null;
        return entry && !entry.cancelled ? entry.displayTime : undefined;
      },
      capture: (pointerId, startX, displayTime) => {
        if (pendingTimelinePointer.current) pendingTimelinePointer.current.cancelled = true;
        if (activeTimelinePointer.current) activeTimelinePointer.current.cancelled = true;
        const entry: PendingTimelinePointer = {
          pointerId,
          intent: createReviewTimelineDragIntent(startX, 'move'),
          displayTime,
          cancelled: false,
        };
        pendingTimelinePointer.current = entry;
        activeTimelinePointer.current = entry;
      },
      move: (pointerId, clientX) => {
        const active = activeTimelinePointer.current;
        if (
          active &&
          active.pointerId === pointerId &&
          advanceReviewTimelineDragIntent(active.intent, clientX)
        ) {
          active.cancelled = true;
          activeTimelinePointer.current = null;
          if (pendingTimelinePointer.current === active) pendingTimelinePointer.current = null;
        }
      },
      release: (pointerId) => {
        const active = activeTimelinePointer.current;
        if (active && active.pointerId === pointerId) activeTimelinePointer.current = null;
      },
      clear: (pointerId) => {
        const current = pendingTimelinePointer.current;
        if (current && (pointerId === undefined || current.pointerId === pointerId)) {
          current.cancelled = true;
          pendingTimelinePointer.current = null;
        }
        const active = activeTimelinePointer.current;
        if (active && (pointerId === undefined || active.pointerId === pointerId)) {
          active.cancelled = true;
          activeTimelinePointer.current = null;
        }
      },
    }),
    []
  );
  const abandonTimelinePointer = useCallback((pointerId: number) => {
    const pending = pendingTimelinePointer.current;
    if (pending && pending.pointerId === pointerId) {
      pending.cancelled = true;
      pendingTimelinePointer.current = null;
    }
    const active = activeTimelinePointer.current;
    if (active && active.pointerId === pointerId) activeTimelinePointer.current = null;
  }, []);
  const takeTimelinePointerEntry = () => {
    if (scopedTimelinePointer.current) {
      const entry = scopedTimelinePointer.current;
      scopedTimelinePointer.current = null;
      return !entry.cancelled ? entry : null;
    }
    const entry = pendingTimelinePointer.current;
    pendingTimelinePointer.current = null;
    return entry && !entry.cancelled ? entry : null;
  };
  const consumeTimelinePointer = (): ReviewSelectionSeekIntent | undefined => {
    const entry = takeTimelinePointerEntry();
    return entry ? { kind: 'timeline-pointer', displayTime: entry.displayTime } : undefined;
  };
  const wrapTimelinePointer = (action: () => void) => {
    const captured = takeTimelinePointerEntry();
    if (!captured) return action;
    return () => {
      scopedTimelinePointer.current = captured.cancelled ? null : captured;
      let consumed = false;
      try {
        action();
      } finally {
        consumed = scopedTimelinePointer.current !== captured;
        scopedTimelinePointer.current = null;
      }
      if (
        !consumed &&
        !captured.cancelled &&
        activeTimelinePointer.current === captured &&
        !pendingTimelinePointer.current
      ) {
        pendingTimelinePointer.current = captured;
      }
    };
  };
  const beforeEdit = useCallback(() => stopForEdit.current(), []);
  const {
    actionBusy,
    resizeActionBusy,
    isBusy,
    setBusy,
    actionFailure,
    dismissActionFailure,
    setMessage,
    run: raw,
    canStart,
  } = useReviewActionStatus(composer, session);
  const reportLocked = useCallback(
    () => setMessage(translate('gallery.videoReview.trackEditBlocked')),
    [setMessage]
  );
  const layoutSequence = useSequenceLayout(snapshot.document.sequence);
  const sequenceSelection = useSequenceSelection(layoutSequence, exporter.index?.frameRate);
  const sharedAdvanced = useReviewAdvanced(
    session,
    beforeEdit,
    reportLocked,
    sequenceSelection.trackId
  );
  const styleTrack = layoutSequence?.tracks.find((track) => track.id === sequenceSelection.trackId);
  const { advancedState: styledState, styleState } = useSequenceStyles(
    session,
    sharedAdvanced,
    styleTrack,
    () => setMessage(translate('gallery.videoReview.sequenceFailed'))
  );
  const { advancedState, sequenceAudio } = useSequenceAudio(
    session,
    styledState,
    layoutSequence,
    sequenceSelection.trackId,
    beforeEdit,
    () => setMessage(translate('gallery.videoReview.sequenceFailed'))
  );
  const advanced = advancedState.advanced;
  const features = useMemo(
    () =>
      resolveQuickEditEffectiveState(
        sharedAdvanced.advanced,
        { facts: resource.telemetry, source },
        layoutSequence
      ),
    [sharedAdvanced.advanced, resource.telemetry, source, layoutSequence]
  );
  const [selection, publishSelection] = useState<ReviewAnchor>(
    composer.annotation?.anchor.kind === 'point' || composer.annotation?.anchor.kind === 'range'
      ? composer.annotation.anchor
      : { kind: 'point', time: 0 }
  );
  const selectionRef = useRef(selection);
  const setSelection = useCallback((next: SetStateAction<ReviewAnchor>) => {
    const value = typeof next === 'function' ? next(selectionRef.current) : next;
    selectionRef.current = value;
    publishSelection(value);
  }, []);
  const [selected, setSelected] = useState<ReviewAnnotation | null>(null);
  const hoveredStore = useMemo(() => {
    let current: ReviewAnnotation | null = null;
    const listeners = new Set<() => void>();
    return {
      read: () => current,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      set(next: ReviewAnnotation | null) {
        if (current === next) return;
        current = next;
        for (const listener of listeners) listener();
      },
    };
  }, []);
  const hoveredAnnotation = useMemo(
    () => ({ read: hoveredStore.read, subscribe: hoveredStore.subscribe }),
    [hoveredStore]
  );
  const setHovered = hoveredStore.set;
  const [voiceoverSilent, setVoiceoverSilent] = useState(false);
  const [pendingKeyPress, setPendingKeyPressState] = useState<ReviewPendingKeyPress | null>(null);
  const pendingKeyPressRef = useRef<ReviewPendingKeyPress | null>(null);
  const setPendingKeyPress = useCallback((next: ReviewPendingKeyPress | null) => {
    pendingKeyPressRef.current = next;
    setPendingKeyPressState(next);
  }, []);
  const { selection: activeSelection, setSelection: selectActive } = useReviewSelection();
  const activeSelectionRef = useRef(activeSelection);
  activeSelectionRef.current = activeSelection;
  const discardPendingKeyPress = useCallback(() => {
    const current = pendingKeyPressRef.current;
    if (!current) return;
    setPendingKeyPress(null);
    const selected = activeSelectionRef.current;
    if (
      selected.kind === 'telemetry' &&
      selected.ref.kind === 'action' &&
      selected.ref.id === current.id
    ) {
      activeSelectionRef.current = { kind: 'none' };
      selectActive({ kind: 'none' });
    }
  }, [selectActive, setPendingKeyPress]);
  useEffect(() => {
    setPendingKeyPress(null);
    hoveredStore.set(null);
  }, [session, resource.url, setPendingKeyPress, hoveredStore]);

  const transitions = useReviewNoteTransitions({
    isNew: () => !!composer.getCurrent().annotation && !composer.getCurrent().before,
    hasDraft: () => !!composer.getCurrent().annotation,
    finishNew: composer.finishNew,
    finishForSwitch: composer.finishForSwitch,
    blocked: isBusy,
    leaveAllowed: () => !snapshot.error,
    onEmptyExisting: () => composer.markSwitchRefused(),
    onFailure: () => setMessage(translate('gallery.videoReview.saveFailed'), 'error'),
  });
  const speechGuardRef = useRef<ReturnType<typeof createReviewSpeechEditGuard> | null>(null);
  speechGuardRef.current ??= createReviewSpeechEditGuard(() =>
    setMessage(translate('gallery.videoReview.saveFailed'), 'error')
  );
  const speechGuard = speechGuardRef.current;
  const performAction = async (action: () => Promise<boolean>): Promise<boolean | undefined> =>
    await speechGuard.perform(async () => await transitions.perform(action));
  const admitAction = (action: () => void, refused?: () => void) => {
    const result = speechGuard.perform(() => {
      transitions.beforeAction(action, refused);
      return true;
    });
    if (result === undefined) refused?.();
    else if (result instanceof Promise)
      void result.then((ok) => {
        if (!ok) refused?.();
      });
  };
  const admitNoteSwitch = (action: () => void, options?: ReviewNoteSwitchOptions) =>
    void speechGuard.perform(() => transitions.performNoteSwitch(action, options));
  const beforeAction: typeof transitions.beforeAction = (action, refused) =>
    admitAction(wrapTimelinePointer(action), refused);
  const beforeNoteSwitch = (action: () => void, options?: ReviewNoteSwitchOptions) =>
    admitNoteSwitch(wrapTimelinePointer(action), options);
  const commandAdmission = useRef(beforeAction);
  commandAdmission.current = beforeAction;
  const commandRead = useRef<() => Omit<ReviewCommandContext, 'position'> | null>(() => null);
  commandRead.current = () => {
    if (!commandRuntime.current) return null;
    const accepted = session.getSnapshot();
    return {
      scope: {
        session,
        sourceAssetId: accepted.snapshot.workspace.sourceAssetId,
        resource: resource.file,
        sourceUrl: resource.url,
        sourceDuration: resource.source.duration,
      },
      document: { ...accepted.document, advancedContent: advancedState.readCurrentContent() },
      advanced: advancedState.readCurrent(),
      selection: activeSelectionRef.current,
      timelineSelection: selectionRef.current,
      playbackRange: commandRuntime.current.readRange(),
    };
  };
  const commands = useMemo(
    () =>
      createReviewCommandPort({
        read: () => {
          const current = commandRead.current();
          return current?.scope.session === session && current.scope.resource === resource.file
            ? current
            : null;
        },
        readPosition: () => {
          if (!commandRuntime.current) throw new Error('Review transport is unavailable.');
          return commandRuntime.current.readPosition();
        },
        pauseAt: (position) => commandRuntime.current?.pauseAt(position) ?? false,
        beforeAction: (action, refused) => commandAdmission.current(action, refused),
      }),
    [session, resource.file]
  );
  commandPort.current = commands;
  const setActiveSelection = (
    next: SetStateAction<ReviewSelection>,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ) => {
    const consumedPointer = consumeTimelinePointer();
    const resolvedIntent = intent ?? consumedPointer;
    const selection = typeof next === 'function' ? next(activeSelectionRef.current) : next;
    const apply = (captured?: ReviewCommandContext) => {
      advancedState.endTyping();
      if (
        pendingKeyPressRef.current &&
        (selection.kind !== 'telemetry' ||
          selection.ref.kind !== 'action' ||
          selection.ref.id !== pendingKeyPressRef.current.id)
      )
        setPendingKeyPress(null);
      if (typeof next !== 'function' && selection.kind !== 'none' && captured)
        selectionNavigation.current(selection, captured, resolvedIntent);
      const published =
        selection.kind === 'none' && activeSelectionRef.current.kind === 'none'
          ? activeSelectionRef.current
          : selection;
      activeSelectionRef.current = published;
      selectActive(published);
    };
    if (selection.kind === 'none') {
      commandAdmission.current(() => apply());
      return;
    }
    const commands = commandPort.current;
    if (!commands) return;
    if (context) {
      const intentState = commandRuntime.current?.readUIIntent();
      if (
        !commands.isCurrent(context, 'source') ||
        !intentState ||
        !reviewCommandCanPublishSelection(context, intentState.position, intentState.playing)
      )
        return false;
      apply(context);
      return true;
    }
    const captured = commands.capture();
    if (captured) commands.admit(captured, apply);
  };
  const run = (
    action: () => Promise<unknown>,
    success?: string,
    options?: { durableNote?: true; deferBusy?: true; resizeGesture?: true }
  ) =>
    Promise.resolve(
      speechGuard.perform(() => {
        if (options?.durableNote) {
          const finish = () =>
            raw(async () => {
              await composer.finishNew({ durable: true });
              await action();
            }, success);
          // Flush independent rail edits before taking the exclusive editor lock.
          const finishTasks = () => {
            const pending = taskExits.get(commands)?.(() => raw(() => session.flush()));
            if (!pending) return finish();
            return pending.then((ok) =>
              ok && commandPort.current === commands ? finish() : false
            );
          };
          const markers = markerWrites.get(commands)?.();
          if (!markers) return finishTasks();
          return markers.then((ok) =>
            ok && commandPort.current === commands ? finishTasks() : false
          );
        }
        const rawOptions =
          options?.deferBusy || options?.resizeGesture
            ? {
                ...(options.deferBusy ? { deferBusy: true as const } : {}),
                ...(options.resizeGesture ? { resizeGesture: true as const } : {}),
              }
            : undefined;
        return transitions.perform(() => raw(action, success, rawOptions));
      })
    );
  const activeVideo = useRef(sequenceSelection);
  activeVideo.current = sequenceSelection;
  const backgroundImport = useReviewBackgroundImport({
    upload: resource.upload,
    advanced: styleState,
    session,
    allowed: () =>
      !actionBusy &&
      exporter.phase === 'idle' &&
      !composer.getCurrent().annotation &&
      advanced.ui.mode === 'advanced',
    isTargetActive(target) {
      if (target.kind === 'base') return true;
      if (target.kind === 'layer')
        return activeVideo.current.positionId === target.layer.compositionId;
      return (
        activeSelectionRef.current.kind === 'source-style' &&
        activeSelectionRef.current.id === target.id
      );
    },
  });
  const nonTransitionBusy = actionBusy || backgroundImport.pending;
  const nonResizeBusy =
    (actionBusy && !resizeActionBusy) || backgroundImport.pending || transitions.pending;
  const busy = nonTransitionBusy || transitions.pending;
  return {
    session,
    sequenceSelection,
    layoutSequence,
    styleState,
    styleTrack,
    sequenceAudio,
    stopForEdit,
    commandPort,
    commandRuntime,
    commandAdmission,
    commands,
    readSelection: () => selectionRef.current,
    readActiveSelection: () => activeSelectionRef.current,
    selectionNavigation,
    timelinePointer,
    hasActiveTimelinePointer: () => activeTimelinePointer.current !== null,
    abandonTimelinePointer,
    consumeTimelinePointer,
    wrapTimelinePointer,
    admitAction,
    admitNoteSwitch,
    source,
    snapshot,
    composer,
    exporter,
    advancedState,
    advanced,
    features,
    selection,
    setSelection,
    selected,
    setSelected,
    hoveredAnnotation,
    setHovered,
    voiceoverSilent,
    setVoiceoverSilent,
    activeSelection,
    setActiveSelection,
    pendingKeyPress,
    readPendingKeyPress: () => pendingKeyPressRef.current,
    setPendingKeyPress,
    discardPendingKeyPress,
    backgroundImport,
    actionBusy,
    resizeActionBusy,
    nonTransitionBusy,
    nonResizeBusy,
    busy,
    setBusy,
    actionFailure,
    dismissActionFailure,
    setMessage,
    run,
    runComposer: raw,
    performAction,
    beforeAction,
    beforeNoteSwitch,
    registerSpeechFlush: speechGuard.register,
    flushSpeech: speechGuard.flush,
    leaveNewNote: transitions.leave,
    canStart,
  };
}

/** Coordinates playback and edit controls from the same time map. */
function useReviewEditorTimeline(
  resource: LoadedReview,
  base: ReturnType<typeof useReviewEditorBase>,
  mappedOriginal: boolean
) {
  const {
    session,
    source,
    snapshot,
    exporter,
    advancedState,
    advanced,
    features,
    selection,
    setSelection,
    voiceoverSilent,
    activeSelection,
    setActiveSelection,
    setMessage,
    run,
    busy,
    canStart,
  } = base;
  const [playbackFailure, setPlaybackFailure] = useState<ReviewTransportFailure | null>(null);
  const effectiveEdits = useMemo(
    () => resolveQuickEditEffectiveEdits(snapshot.document.edits, advanced.ui.mode),
    [snapshot.document.edits, advanced.ui.mode]
  );
  const keyboardAudioEnabled =
    reviewTrackEnabled(advanced.ui, 'keyboard') && reviewTrackOutputVisible(advanced, 'keyboard');
  const mouseAudioEnabled =
    reviewTrackEnabled(advanced.ui, 'mouse') && reviewTrackOutputVisible(advanced, 'mouse');
  const interactionEnabled = useMemo(
    () => ({ keyboard: keyboardAudioEnabled, mouse: mouseAudioEnabled }),
    [keyboardAudioEnabled, mouseAudioEnabled]
  );
  const [master] = useState(createReviewMaster);
  const {
    video,
    pause,
    seekResult,
    time,
    onTime,
    playing,
    onMediaPlayback,
    onMediaReady,
    transport,
    readPosition,
    pauseAt,
    playheadClock,
    seek,
    play,
    timeline: rawTimeline,
    playbackRange,
    setPlaybackRange,
    onEnded,
    onMediaError,
    recovering,
    preparingPlayback,
    seekRevision,
    navigationRevision,
    actionSoundPreview,
    sequenceAudition,
  } = useReviewTransport({
    master,
    resource,
    mode: advanced.ui.mode,
    edits: effectiveEdits,
    originalAudio: features.originalAudio,
    sequenceMix: features.sequenceMix,
    voiceover: features.voiceover,
    music: features.music,
    ...(advanced.actionAudio ? { actionAudio: advanced.actionAudio } : {}),
    interactionTimeline: advanced.interactionTimeline,
    interactionEnabled,
    actionsApplied: features.actionAudioApplied,
    onSeek: (next) => {
      setSelection((current) =>
        current.kind === 'point' || next < current.start || next >= current.end
          ? { kind: 'point', time: next }
          : current
      );
    },
    boundaries: () =>
      cuts.cutting && advanced.ui.mode !== 'advanced' ? exporter.index?.boundaries : undefined,
    onTransportFailure: setPlaybackFailure,
    onTransportRecovered: () =>
      setPlaybackFailure((failure) =>
        failure?.kind === 'audio' && failure.reason ? failure : null
      ),
    onActionAudioRecovered: () =>
      setPlaybackFailure((failure) =>
        failure?.kind === 'audio' && failure.reason ? null : failure
      ),
    onInvalidRange: () => setMessage(translate('gallery.videoReview.emptyPlaybackRange')),
    silent: voiceoverSilent,
    mappedOriginal,
  });
  const previousTimeMap = useRef<{
    session: LoadedReview['session'];
    value: typeof rawTimeline.timeMap;
  } | null>(null);
  const timeMap = useMemo(() => {
    const previous =
      previousTimeMap.current?.session === session ? previousTimeMap.current.value : undefined;
    const value =
      previous && sameReviewTimeSegments(previous.getSegments(), rawTimeline.timeMap.getSegments())
        ? previous
        : rawTimeline.timeMap;
    previousTimeMap.current = { session, value };
    return value;
  }, [session, rawTimeline.timeMap]);
  const timeline = useMemo(
    () => (timeMap === rawTimeline.timeMap ? rawTimeline : { ...rawTimeline, timeMap }),
    [rawTimeline, timeMap]
  );
  base.commandRuntime.current = {
    readPosition,
    pauseAt,
    readRange: () => transport.getStatusSnapshot().range,
    readUIIntent: () => {
      const status = transport.getStatusSnapshot();
      return { position: status.position, playing: status.playing };
    },
  };
  const sequenceSelection = base.sequenceSelection;
  const selectedRange =
    playbackRange ??
    (activeSelection.kind === 'none' && selection.kind === 'range' ? selection : null);
  const { zoom, cuts } = useReviewEditingTools({
    sequence: snapshot.document.sequence,
    sequenceSelection,
    commands: base.commands,
    advancedState,
    zoom: advanced.zoom,
    timelineDuration: timeline.resultDuration,
    activeSelection,
    setActiveSelection,
    sourceDuration: source.duration,
    sourceTime: time,
    file: resource.file,
    timelineSelection: (() => {
      const currentTime = time;
      const target = snapshot.document.sequence
        ? selectedRange
        : reviewInsertionTarget(currentTime, selectedRange);
      return target
        ? { kind: 'range' as const, start: target.start, end: target.end }
        : { kind: 'point' as const, time: currentTime };
    })(),
    exporter,
    edits: snapshot.document.edits,
    pause,
    seek,
    seekResult,
    setTimelineSelection: (next) => {
      if (snapshot.document.sequence && playbackRange && next.kind === 'point')
        setPlaybackRange(null);
      setSelection(next);
    },
    onInvalid: (reason) => {
      if (reason === 'selection-required')
        setMessage(translate('gallery.videoReview.sequenceSelectInterval'), 'info');
      else setMessage(translate('gallery.videoReview.invalidEditRange'));
    },
    onConflict: (conflict) => setMessage(translate(simpleEditConflictMessageKey(conflict))),
    session,
    run: (action, options) => run(action, undefined, options),
    busy,
    canStart,
  });
  return {
    master,
    actionSoundPreview,
    sequenceAudition,
    video,
    pause,
    seekResult,
    time,
    onTime,
    playbackRange,
    setPlaybackRange,
    onEnded,
    onMediaError,
    recovering,
    preparingPlayback,
    seekRevision,
    navigationRevision,
    playing,
    onMediaPlayback,
    onMediaReady,
    transport,
    readPosition,
    pauseAt,
    playheadClock,
    seek,
    play,
    timeline,
    zoom,
    cuts,
    sequenceSelection,
    playbackFailure,
    dismissPlaybackFailure: () => setPlaybackFailure(null),
  };
}

/** Presents the combined editor state to the Gallery bindings. */
function assembleReviewEditorState(
  core: ReturnType<typeof useReviewEditorCore>,
  wiring: ReturnType<typeof useReviewEditorWiring>
) {
  const {
    snapshot,
    composer,
    advancedState,
    selected,
    hoveredAnnotation,
    setActiveSelection,
    time,
    cuts,
  } = core;
  const { audio, text, comments, telemetry, projected } = wiring;
  const heldAudio = reviewHeldAudioSelectionPlacement(core.activeSelection, core.advanced);
  const audible = reviewIndependentAudioSelectionRange(core.activeSelection, core.advanced);
  return {
    ...core,
    zoomAnchor: audible
      ? { result: (audible.start + audible.end) / 2 }
      : heldAudio
        ? { heldAudio }
        : reviewSelectionSourceTime(
            core.activeSelection,
            snapshot.document,
            core.advanced,
            core.source.duration,
            projected.markers,
            snapshot.document.sequence
              ? !!core.sequenceAudio
              : wiring.exporter.index === null || !!wiring.exporter.index.audioCodec
          ),
    editing: { ...cuts, exporter: wiring.exporter, frameStep: wiring.frameStep },
    moveHistory: wiring.moveHistory,
    manualSave: wiring.manualSave,
    annotationToolCancellation: wiring.annotationToolCancellation,
    audio,
    text,
    telemetry,
    ...reviewAdvancedControls(
      advancedState,
      setActiveSelection,
      core.beforeAction,
      core.pause,
      () => {
        if (core.playbackRange?.result) core.setPlaybackRange(null);
      }
    ),
    projected,
    insertionPoint: (at: number) => {
      const path = wiring.cursorFocusPath;
      const segment = path.segments.find((part) => at >= part.start && at <= part.end);
      return segment ? evaluateCursorFocusSegment(segment, at, path.smoothing) : null;
    },
    cursorFocusPath: wiring.cursorFocusPath,
    cursorFocusKeys: wiring.cursorFocusKeys,
    selectCursorFocusKey: (
      id: string | undefined,
      time: number,
      intent?: ReviewSelectionSeekIntent
    ) => {
      const context = core.commands.capture();
      if (context)
        core.commands.admit(context, () => {
          if (
            setActiveSelection({ kind: 'cursor-focus', id: id ?? '', time }, context, intent) !==
              false &&
            intent?.kind !== 'preserve'
          )
            core.setSelection({ kind: 'point', time });
        });
    },
    moveCursorFocusKey: (key: (typeof wiring.cursorFocusKeys)[number], time: number) =>
      core.beforeAction(() => {
        const moved = moveCursorFocusTimelineKey(wiring.cursorFocusPath, key, time);
        advancedState.setCursorFocusPath(moved.path);
        if (core.activeSelection.kind === 'cursor-focus' && core.activeSelection.id === key.id)
          setActiveSelection(
            () => ({ kind: 'cursor-focus', id: moved.id, time: moved.time }),
            undefined,
            { kind: 'preserve' }
          );
      }),
    addCursorFocusKey: (requestedTime: number) => {
      const context = core.commands.capture();
      if (context)
        core.commands.admit(context, () => {
          const time =
            reviewInsertionTarget(requestedTime, context.playbackRange)?.start ?? requestedTime;
          const id = crypto.randomUUID();
          const path = resolveReviewCursorFocusPath(
            core.historyTelemetry,
            core.source,
            context.advanced.cursorFocusPath
          );
          advancedState.setCursorFocusPath(
            addReviewCursorFocusKey(path, time, context.scope.sourceDuration, id)
          );
          if (
            setActiveSelection({ kind: 'cursor-focus', id, time }, context, {
              kind: 'preserve',
            }) !== false
          )
            core.setSelection({ kind: 'point', time });
        });
    },
    selectComment: (
      annotation: ReviewAnnotation,
      options?: { edit?: boolean; seek?: boolean; intent?: ReviewSelectionSeekIntent }
    ) => {
      const consumedPointer = core.consumeTimelinePointer();
      const resolvedIntent = options?.intent ?? consumedPointer;
      const current = composer.getCurrent().annotation;
      if (current && current.id === annotation.id) {
        if (
          options?.seek &&
          (annotation.anchor.kind === 'range' || annotation.anchor.kind === 'point')
        ) {
          const target =
            annotation.anchor.kind === 'point' ? annotation.anchor.time : annotation.anchor.start;
          core.seek(target, false);
        }
        return;
      }
      if (options?.edit && (core.nonTransitionBusy || wiring.exporter.phase !== 'idle')) return;
      const context = core.commands.capture();
      if (!context) return;
      let edit = Boolean(options?.edit);
      const switchOptions: ReviewNoteSwitchOptions = edit
        ? { targetId: annotation.id, mode: 'edit' }
        : {
            targetId: annotation.id,
            mode: 'select',
            upgrade: () => {
              edit = true;
            },
          };
      core.beforeNoteSwitch(() => {
        core.commands.admit(context, (accepted) => {
          comments.select(annotation, accepted);
          setActiveSelection({ kind: 'annotation', id: annotation.id }, accepted, resolvedIntent);
          if (
            options?.seek &&
            (annotation.anchor.kind === 'range' || annotation.anchor.kind === 'point')
          ) {
            const target =
              annotation.anchor.kind === 'point' ? annotation.anchor.time : annotation.anchor.start;
            core.seek(target, false);
          }
          if (edit) {
            const latest = core.session
              .getSnapshot()
              .document.annotations.find((item) => item.id === annotation.id);
            if (latest) composer.change(latest, latest);
          }
        });
      }, switchOptions);
    },
    add: (marker?: ReviewTelemetryMarker, inline = false) => {
      if (core.busy || wiring.exporter.phase !== 'idle') return;
      const context = core.commands.capture();
      if (!context) return;
      core.beforeNoteSwitch(() => {
        comments.add(marker, context, inline ? taskKeys.get(core.commands) : undefined);
      });
    },
    displayRegion: reviewAnnotationDisplayRegion(
      time,
      composer.annotation,
      hoveredAnnotation.read(),
      selected,
      snapshot.document.annotations
    ),
  };
}

/** Keeps mode changes and the controls for dormant advanced content together. */
function reviewAdvancedControls(
  advancedState: ReturnType<typeof useReviewAdvanced>,
  setActiveSelection: ReturnType<typeof useReviewSelection>['setSelection'],
  beforeAction: ReturnType<typeof useReviewNoteTransitions>['beforeAction'],
  pause: () => void,
  clearResultPlaybackRange: () => void
) {
  return {
    setCursorFocusPath: advancedState.setCursorFocusPath,
    setCameraFollowDefaults: advancedState.setCameraFollowDefaults,
    setMode: (mode: 'basic' | 'advanced') =>
      beforeAction(() => {
        if (mode === 'basic') {
          pause();
          clearResultPlaybackRange();
        }
        setActiveSelection({ kind: 'none' });
        advancedState.setMode(mode);
      }),
    setTrackLocked: advancedState.setTrackLocked,
    setTrackVisibility: advancedState.setTrackVisibility,
    setTrackOutputVisibility: advancedState.setTrackOutputVisibility,
    setOverlaysVisible: advancedState.setOverlaysVisible,
    setWorkspaceColor: advancedState.setWorkspaceColor,
    setTimelinePreferences: advancedState.setTimelinePreferences,
    setInteractionTimeline: advancedState.setInteractionTimeline,
    setKeyAnimations: advancedState.setKeyAnimations,
    setActionAudio: advancedState.setActionAudio,
    setActionsEnabled: advancedState.setActionsEnabled,
    setClickAnimations: advancedState.setClickAnimations,
    setBackground: advancedState.setBackground,
    backgroundPreview: advancedState.backgroundPreview,
    previewBackground: advancedState.previewBackground,
    setCanvas: advancedState.setCanvas,
    setWindowHeader: advancedState.setWindowHeader,
    setSourceFilters: advancedState.setSourceFilters,
    setSourceStyles: advancedState.setSourceStyles,
    setCursorAppearance: advancedState.setCursorAppearance,
    setCursorMotions: advancedState.setCursorMotions,
    setCursorMotionEnabled: advancedState.setCursorMotionEnabled,
    setText: advancedState.setText,
    setCaptions: advancedState.setCaptions,
    resetAdvanced: advancedState.reset,
    drainAdvanced: advancedState.drainLocal,
    flushAdvanced: advancedState.flush,
    advancedPending: advancedState.pending,
    advancedFailed: advancedState.saveFailed,
    retryAdvanced: advancedState.retry,
  };
}

/** Reports explicit UI action status separately from field recovery; the session serializes writes. */
function reviewActionFailure(error: unknown) {
  if (error instanceof ReviewTrackLocked) return translate('gallery.videoReview.trackEditBlocked');
  if (error instanceof Error) {
    switch (error.message) {
      case 'focus-binding-conflict':
        return translate('gallery.videoReview.focusBindingConflict');
      case 'focus-outside-timeline':
        return translate('gallery.videoReview.focusOutsideTimeline');
      case 'audio-outside-timeline':
        return translate('gallery.videoReview.audioOutsideTimeline');
    }
  }
  return null;
}

function useReviewActionStatus(
  composer: ReturnType<typeof useReviewComposer>,
  session: LoadedReview['session']
) {
  const [busy, updateBusy] = useState(false);
  const [resizeActionBusy, setResizeActionBusy] = useState(false);
  const busyRef = useRef(false);
  const setBusy = (value: boolean) => {
    busyRef.current = value;
    updateBusy(value);
    setResizeActionBusy(false);
  };
  const toast = useReviewToast();
  const [actionFailure, setActionFailure] = useState<string | null>(null);
  const dismissActionFailure = useCallback(() => setActionFailure(null), []);
  const setMessage = useCallback(
    (message: string | null, tone: 'info' | 'success' | 'warning' | 'error' = 'warning') => {
      if (tone === 'error') setActionFailure(session.getSnapshot().error ? null : message);
      else if (message) toast(tone, message);
    },
    [toast, session]
  );
  const raw = async (
    action: () => Promise<unknown>,
    success?: string,
    options?: { deferBusy?: true; resizeGesture?: true }
  ) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    const deferBusy = options?.deferBusy;
    const resizeGesture = Boolean(options?.resizeGesture);
    // Keep action admission synchronous. Show the lock only if the write outlasts the gesture.
    const busyTimer = deferBusy
      ? setTimeout(() => {
          updateBusy(true);
          if (resizeGesture) setResizeActionBusy(true);
        }, 180)
      : undefined;
    if (!deferBusy) {
      updateBusy(true);
      if (resizeGesture) setResizeActionBusy(true);
    }
    dismissActionFailure();
    try {
      await action();
      if (success) toast('success', success);
      return true;
    } catch (error) {
      const refusal = reviewActionFailure(error);
      if (refusal) toast('warning', refusal);
      else if (!session.getSnapshot().error)
        setActionFailure(translate('gallery.videoReview.saveFailed'));
      return false;
    } finally {
      clearTimeout(busyTimer);
      setBusy(false);
    }
  };
  const canStart = () => {
    if (busyRef.current) return false;
    const current = composer.getCurrent();
    if (!current.annotation || !current.before) return true;
    setMessage(translate('gallery.videoReview.finishComment'));
    return false;
  };
  return {
    actionBusy: busy,
    resizeActionBusy,
    isBusy: () => busyRef.current,
    setBusy,
    actionFailure,
    dismissActionFailure,
    setMessage,
    run: raw,
    canStart,
  };
}

function retainReviewJsonField<T>(previous: T, next: T): T {
  return Object.is(previous, next) || JSON.stringify(previous) === JSON.stringify(next)
    ? previous
    : next;
}

function sameReviewTimeSegments(
  previous: readonly ReviewTimeSegment[],
  next: readonly ReviewTimeSegment[]
): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let index = 0; index < previous.length; index += 1) {
    const left = previous[index]!;
    const right = next[index]!;
    if (
      left.sourceStart !== right.sourceStart ||
      left.sourceEnd !== right.sourceEnd ||
      left.resultStart !== right.resultStart ||
      left.resultEnd !== right.resultEnd ||
      left.kind !== right.kind ||
      left.rate !== right.rate ||
      !sameReviewValue(left.ramp, right.ramp) ||
      left.freezeId !== right.freezeId ||
      left.frameTime !== right.frameTime ||
      left.frameDuration !== right.frameDuration
    )
      return false;
    const leftCovered = left.coveredFreezes;
    const rightCovered = right.coveredFreezes;
    if (leftCovered === rightCovered) continue;
    if (!leftCovered || !rightCovered || leftCovered.length !== rightCovered.length) return false;
    for (let coveredIndex = 0; coveredIndex < leftCovered.length; coveredIndex += 1) {
      if (
        leftCovered[coveredIndex]!.id !== rightCovered[coveredIndex]!.id ||
        leftCovered[coveredIndex]!.duration !== rightCovered[coveredIndex]!.duration
      )
        return false;
    }
  }
  return true;
}

/** Draft and hover overlays take precedence; saved selections follow current history. */
export function reviewAnnotationDisplayRegion(
  time: number,
  draft: ReviewAnnotation | null,
  hovered: ReviewAnnotation | null,
  selected: ReviewAnnotation | null,
  annotations: readonly ReviewAnnotation[]
) {
  const annotation = draft ?? hovered ?? annotations.find((item) => item.id === selected?.id);
  return annotation &&
    (annotation.anchor.kind === 'point'
      ? Math.abs(annotation.anchor.time - time) < 0.05
      : annotation.anchor.kind === 'range' &&
        time >= annotation.anchor.start &&
        time <= annotation.anchor.end)
    ? annotation.region
    : undefined;
}
