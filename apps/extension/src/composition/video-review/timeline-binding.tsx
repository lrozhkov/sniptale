import { retainedActionTracks } from '../../features/video/review/montage/events';
import { GraphicsRowContext } from './sequence-rows';
import { ReviewTrackReveal } from './track-workspace';
import { reviewFocusTrack } from '../../features/video/review/advanced/focus-layout';
import { appliedReviewMotion } from '../../features/video/review/advanced/effective';
import { KeySpeedGraph } from '../../ui/key-speed';
import { liveLayout } from './live-region-edit';
import { reviewCommandInsertion, type ReviewCommandPort } from './command-context';
import {
  reviewTrackEnabled,
  reviewTrackOutputVisible,
} from '../../features/video/review/advanced/track-controls';
import { ReviewInteractionAdd } from './interaction-editor';
import type { ReviewCursorMotionEditor } from './cursor-motion-editor';
import {
  ReviewCursorMotionTrack,
  ReviewCursorMotionAdd,
  ReviewCursorMotionAddPoint,
} from './cursor-motion-editor';
import { ReviewTimelineMagnets } from './timeline-magnets';
import { useFocusPlacement } from './focus-placement';
import type { ReviewFocusType } from './zoom-editor';
import { ReviewModeControl } from './review-toolbar';
import { useReviewTrackCreation } from './track-creation-tools';
import { useReviewTrackSelection } from './timeline-track-selection';
import { cancelReviewTimelineGestures } from './timeline-drag';
import { useReviewTrackOrder } from './track-order';
import { ReviewTrackControlsProvider, revealSelectedTrackItem } from './track-row';
import type {
  QuickEditTrack,
  ReviewTimelineTrack,
} from '../../features/video/review/advanced/types';
import {
  ReviewZoomLane,
  ReviewAnnotationLane,
  ReviewAudioLane as ReviewAudioLaneBinding,
} from './timeline-lane-bindings';
import type { CursorFocusTimelineKey } from '../../features/video/project/cursor-focus-path/timeline';
import { useReviewAnnotationCatalog } from './use-annotation-effects-catalog';
import { readCatalogPresentation } from '../../features/video/project/effect-bundle/catalog/presentation';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import {
  reviewInsertionRange,
  reviewEditInsertionRange,
  reviewInsertionTarget,
  reviewResultInsertionContext,
  reviewOriginalAudioPlacementIssue,
  reviewRangePlacementIssue,
} from './range-placement';
import { translate, useAppLocale } from '../../platform/i18n';
import type { ReviewPlaybackRange } from './playback-range';
import type { ReviewBeforeAction } from './note-transitions';
import {
  useLayoutEffect,
  useSyncExternalStore,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Mic,
  Camera,
  Captions,
  EyeOff,
  Focus,
  Keyboard,
  Mouse,
  MousePointer2,
  Music,
  Snowflake,
  Sticker,
  Layers,
  AudioWaveform,
  type LucideIcon,
} from 'lucide-react';
import type { TrackMenuCommand } from './track-controls-menu';
import { ReviewButton, reviewIconButtonClassName, reviewTextButtonClassName } from './controls';
import { createTrackProjection, type ReviewTrackProjection } from './track-projection';
import {
  ReviewTimeline,
  type ReviewTimelinePreviewCallbacks,
  type ReviewTimelineZoomAnchor,
} from './timeline';
import type { ReviewHoveredAnnotationSource } from './timeline-comment-markers';
import type { ReviewAuthoredSelectionDisplay } from './use-review-selection';
import type { ReviewWaveform } from '../../workflows/video-review/waveform';
import {
  ReviewTimelineToolbar,
  ReviewTrackControls,
  type ReviewAnnotationTool,
} from './review-toolbar';
import { ReviewTextTrack } from './original-speech-track';
import type { useReviewText } from './use-review-text';
import { ReviewWebcamTrack } from './webcam-track';
import type { useReviewWebcamEditor } from './webcam-editor';
import { nearestReviewBoundary } from '../../features/video/review/cuts';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveFeatures,
} from '../../features/video/review/advanced/effective';
import type {
  QuickEditAdvancedState,
  QuickEditAudioState,
} from '../../features/video/review/advanced/types';
import type {
  ReviewAnchor,
  ReviewAnnotation,
  ReviewEdit,
  ReviewTransitionSettings,
} from '../../features/video/review/types';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import type { RecordingTelemetryCapabilities } from '../../features/video/project/types';
import type { useReviewAudio, ReviewAudioLane } from './use-review-audio';
import type { useReviewEdits } from './use-edits';
import type { useReviewExport } from './use-export';
import type { useReviewZoomEditor } from './zoom-editor';
import type { ReviewSourceStyleEditor } from './use-source-styles';
import { SequenceControlsContext, useReviewSequenceControls } from './sequence-controls';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import type { LoadedReview } from './use-session';

type Editing = ReturnType<typeof useReviewEdits>;
type Exporter = ReturnType<typeof useReviewExport>;

type TimelineBindingProps = ReviewTimelinePreviewCallbacks & {
  prepareTrackEdit?: (() => Promise<void>) | undefined;
  sequenceSelection?:
    | ReturnType<typeof import('./use-sequence-selection').useSequenceSelection>
    | undefined;
  sequence?: ReviewSequence | undefined;
  sequenceResource?: Pick<LoadedReview, 'session' | 'sequenceMedia'> | undefined;
  commands: ReviewCommandPort;
  interactionEditor?: import('./interaction-editor').ReviewInteractionEditor;
  onInteractionAdded?(): void;
  cursorMotion?: ReviewCursorMotionEditor;
  onHistoryRange?: ((range: { start: number; end: number }) => void) | undefined;
  cursorArchiveAvailable?: boolean | undefined;
  navigationRevision?: number | undefined;
  annotationEffects?: ReturnType<typeof useReviewAnnotationEffects>;
  effectSnapshots?: readonly ReviewAnnotationEffectSnapshot[];
  annotationSourceId?: string;
  /** Wiring invokes the mounted tool reset through its existing shortcut owner. */
  annotationToolCancellation?: RefObject<(() => boolean) | null> | undefined;
  selectedAnnotationEffectId?: string | null;
  onSelectAnnotationEffect?(id: string): void;
  text?: ReturnType<typeof useReviewText>;
  selectedTextId?: string | undefined;
  onOpenText?(): void;
  onOpenProject?(): void;
  onOpenTrack?(track: QuickEditTrack): void;
  onTrackChange?: ((track: QuickEditTrack) => void) | undefined;
  onToggleCaptions?(): void;
  onSelectText?(id: string): void;
  webcam?: ReturnType<typeof useReviewWebcamEditor>;
  fillHeight?: boolean;
  playbackRange?: ReviewPlaybackRange | null | undefined;
  noteRangeSelection?: boolean | undefined;
  onPlaybackRange?: ((range: ReviewPlaybackRange | null) => void) | undefined;
  zoomAnchor?: ReviewTimelineZoomAnchor | undefined;
  authoredSelectionDisplay?: ReviewAuthoredSelectionDisplay | undefined;
  beforeAction?: ReviewBeforeAction | undefined;
  editing: Omit<Editing, 'cutting' | 'exporter'> & {
    sequence?: import('./use-sequence-editing').SequenceEditing | undefined;
    addFreeze?(): void;
    freezing?: boolean;
    cutting: Editing['cutting'];
    exporter: Exporter;
  };
  sourceStyles?: ReviewSourceStyleEditor | undefined;
  onPreviewCutTransition?:
    | ((preview: { editId: string; transition: ReviewTransitionSettings } | null) => void)
    | undefined;
  edits: readonly ReviewEdit[];
  source: { duration: number; width?: number; height?: number };
  resultDuration: number;
  outputTime: number | null;
  toOutputTime(source: number): number | null;
  onCutPlacement(): void;
  annotations: readonly ReviewAnnotation[];
  selectedAnnotationId?: string | null | undefined;
  hoveredAnnotation?: ReviewHoveredAnnotationSource | null | undefined;
  busy: boolean;
  composerBusy: boolean;
  historyControls?: ReactNode;
  inspectorControls?: ReactNode;
  utilityControls?: ReactNode;
  navigationControls?: ReactNode;
  selection: ReviewAnchor;
  setSelection(value: ReviewAnchor): void;
  advanced: QuickEditAdvancedState;
  onToggleActions?: (() => void) | undefined;
  setTrackLocked?(track: ReviewTimelineTrack, locked: boolean): void | Promise<void>;
  setTrackVisibility(
    track: Exclude<QuickEditTrack, 'source'> | 'audio',
    visible: boolean
  ): void | Promise<void>;
  setTrackOutputVisibility?(
    track: 'keyboard' | 'mouse' | 'voiceover' | 'music',
    visible: boolean
  ): void | Promise<void>;
  setMode(mode: 'basic' | 'advanced'): void;
  telemetryAvailable: boolean;
  time: number;
  playing: boolean;
  markers: readonly ReviewTelemetryMarker[];
  captureCapabilities?: RecordingTelemetryCapabilities | null | undefined;
  selectedTelemetryRef: ReviewTelemetryMarker['ref'] | undefined;
  zoom: ReturnType<typeof useReviewZoomEditor>;
  audio: ReturnType<typeof useReviewAudio>;
  audioState: QuickEditAudioState;
  waveforms?: ReadonlyMap<string, ReviewWaveform> | undefined;
  onImportAudioFile(file: File, lane: ReviewAudioLane, timelineTime?: number): void;
  onPrepareImportAudioFile(
    lane: ReviewAudioLane,
    ready: (importFile: (file: File) => void) => void
  ): void;
  onRecordVoiceover(): void;
  onOpenMusic?: ((anchor: HTMLElement, lane?: ReviewAudioLane) => void) | undefined;
  onOpenSpeech?: (() => void) | undefined;
  cursorFocusKeys?: readonly CursorFocusTimelineKey[];
  selectedCursorFocusId?: string | undefined;
  onCursorFocusKey?(key: CursorFocusTimelineKey): void;
  onNavigateCursorFocus?(time: number, key?: CursorFocusTimelineKey): void;
  onMoveCursorFocus?(key: CursorFocusTimelineKey, time: number): void;
  onAddCursorFocusKey?(time: number): void;
  onMarker(marker: ReviewTelemetryMarker): void;
  onClearSelection(): void;
  selectedObject: boolean;
  onComment(annotation: ReviewAnnotation): void;
  fixedCommentIds?: ReadonlySet<string> | undefined;
  onMoveComment?: ((note: ReviewAnnotation, anchor: ReviewAnchor) => Promise<boolean>) | undefined;
  onSeek(value: number, snap?: boolean): void;
  onSeekResult?(value: number): void;
  onPlay(): void;
  onPause(): void;
  insertionPoint?(time: number): { x: number; y: number } | null;
  onOpenHistory?(): void;
  onOpenExport(): void;
  exportActive?: boolean | undefined;
};

function insertionSelection(
  props: Pick<TimelineBindingProps, 'playbackRange' | 'selectedObject' | 'selection'>
) {
  return (
    props.playbackRange ??
    (!props.selectedObject && props.selection.kind === 'range' ? props.selection : null)
  );
}

/** Toolbar lock covers every content and presentation control during blocked phases. */
function ReviewTimelineToolsBinding(
  props: TimelineBindingProps & {
    focusTool: {
      active: boolean;
      available: boolean;
      availableFor?(type: ReviewFocusType): boolean;
      hint?: string | undefined;
      onToggle(type?: ReviewFocusType): void;
    };
    selectedTrack: QuickEditTrack | null;
    trackHasActions: boolean;
    trackTools: ReactNode;
    clearFocusTool(): void;
    annotationTool?: ReviewAnnotationTool;
    clearAnnotationTool(): void;
  }
) {
  const selectedRange = insertionSelection(props);
  const target = props.editing.sequence
    ? (props.playbackRange?.result ?? selectedRange)
    : reviewInsertionTarget(props.time, selectedRange);
  const range: ReviewAnchor = target
    ? { kind: 'range', start: target.start, end: target.end }
    : { kind: 'point', time: props.time };
  const editRange = (kind: Parameters<Editing['canApply']>[0]) =>
    props.editing.sequence
      ? range
      : reviewEditInsertionRange(
          kind,
          props.time,
          props.source.duration,
          props.edits,
          selectedRange
        );
  const issue = (kind: Parameters<Editing['canApply']>[0]) =>
    reviewEditRangeIssue(props, kind, editRange(kind) ?? range);
  const originalInsertionRange = () =>
    reviewInsertionRange({
      time: props.time,
      duration: props.source.duration,
      seconds: 2,
      range: selectedRange,
      occupied: [
        ...props.edits.filter((edit) => edit.kind === 'cut'),
        ...(props.audioState.original.ranges ?? []),
      ],
    });
  return (
    <fieldset
      disabled={props.busy || props.composerBusy || props.editing.exporter.phase !== 'idle'}
      className="contents"
    >
      <ReviewTimelineToolbar
        canvasGraphics={!!props.annotationEffects?.canvasActive}
        selectedTrack={props.selectedTrack}
        trackHasActions={props.trackHasActions}
        trackTools={
          props.selectedTrack === 'source' && props.advanced.ui.mode === 'advanced' ? (
            <ReviewButton
              trackTool
              label={translate('gallery.videoReview.freezeFrame')}
              toolbarLabel={translate('gallery.videoReview.freezeFrame')}
              toolbarPriority={5}
              className={reviewIconButtonClassName}
              disabled={
                props.busy || props.editing.freezing || props.editing.sequence?.canFreeze === false
              }
              onClick={async () => {
                if (!props.editing.sequence) return props.editing.addFreeze?.();
                if (await props.editing.sequence.addFreeze()) props.onInteractionAdded?.();
              }}
            >
              <Snowflake size={16} aria-hidden />
            </ReviewButton>
          ) : (
            props.trackTools
          )
        }
        beforeAction={props.beforeAction}
        originalAudioEditor={props.audio}
        originalInsertionRange={originalInsertionRange()}
        onAddOriginal={() => {
          const context = props.commands.capture();
          if (!context) return;
          props.commands.admit(context, (accepted) => {
            const insertion = reviewCommandInsertion(
              accepted,
              props.sequence ? 'result' : 'source'
            );
            if (!insertion) return;
            const originalRange = reviewInsertionRange({
              ...insertion,
              seconds: 2,
              occupied: [
                ...accepted.document.edits.filter((edit) => edit.kind === 'cut'),
                ...(accepted.advanced.audio.original.ranges ?? []),
              ],
            });
            if (!originalRange) return;
            props.editing.setCutting(false);
            props.audio.setOriginalTool(false);
            props.audio.addOriginal(originalRange, accepted);
          });
        }}
        rulerRange={props.playbackRange ? range : undefined}
        placementHints={{
          cut: placementHint(issue('cut')),
          speed: placementHint(issue('speed')),
          transition: placementHint(issue('transition')),
        }}
        focusTool={props.focusTool}
        sourceStyleTool={
          props.sourceStyles
            ? {
                available: props.sourceStyles.canAdd,
                hint: props.sourceStyles.addHint,
                onAdd: () => {
                  props.clearAnnotationTool();
                  props.clearFocusTool();
                  props.audio.setOriginalTool(false);
                  props.editing.setCutting(false);
                  props.sourceStyles?.add();
                },
              }
            : undefined
        }
        {...(props.annotationTool ? { annotationTool: props.annotationTool } : {})}
        editing={{
          mode: props.editing.mode,
          rate: props.editing.rate,
          audio: props.editing.audio,
          exporter: props.editing.exporter,
          setCutting: (value) => {
            props.clearAnnotationTool();
            props.clearFocusTool();
            props.audio.setOriginalTool(false);
            props.editing.setCutting(value);
          },
          toggle: (kind) => {
            props.clearAnnotationTool();
            props.clearFocusTool();
            props.audio.setOriginalTool(false);
            props.audio.setOriginalRangeSelected(false);
            void props.editing.toggle(kind);
          },
          canApply: (kind) => {
            const placement = editRange(kind);
            return !!placement && props.editing.canApply(kind, placement);
          },
          changeRate: props.editing.changeRate,
          changeAudio: props.editing.changeAudio,
        }}
        selectedObject={props.playbackRange ? false : props.selectedObject}
        busy={props.busy}
        composerBusy={props.composerBusy}
        selection={range}
        edits={props.edits}
        advanced={props.advanced}
        telemetryAvailable={props.telemetryAvailable}
        setTrackVisibility={props.setTrackVisibility}
        setMode={props.setMode}
      />
    </fieldset>
  );
}

const idleSpeed = () => () => {};
const noSpeed = () => null;
function TimelineSpeedEditor({
  editor,
  focus,
  selectedId,
}: {
  selectedId: string | null;
  editor: NonNullable<TimelineBindingProps['annotationEffects']>;
  focus: TimelineBindingProps['zoom']['speedGraph'];
}) {
  const camera = useSyncExternalStore(focus?.subscribe ?? idleSpeed, focus?.read ?? noSpeed);
  const selection = useSyncExternalStore(
    editor.curveSelection.subscribe,
    editor.curveSelection.read
  );
  const host = useRef<HTMLDivElement>(null);
  const selected = camera ? selectedId : null;
  useEffect(() => {
    if (!selected) return;
    const timeline = host.current?.closest('[data-ui="gallery.videoReview.timeline"]');
    const item = timeline?.querySelector<HTMLDivElement>(
      `[data-review-removal-key="focus:${CSS.escape(selected)}"]`
    );
    if (item) return revealSelectedTrackItem(item);
  }, [selected]);
  const speed = camera ?? selection?.speed;
  if (!speed) return null;
  return (
    <div ref={host} className="shrink-0 border-b border-[var(--sniptale-color-border-soft)]">
      <KeySpeedGraph wide key={camera ? 'camera' : selection?.selectedId} interval={speed} />
    </div>
  );
}

/** One timeline binding: tools, zoom track, edit lanes, and the selection contract. */
export function ReviewTimelineBinding(props: TimelineBindingProps) {
  const effectiveEdits = useMemo(
    () => resolveQuickEditEffectiveEdits(props.edits, props.advanced.ui.mode),
    [props.edits, props.advanced.ui.mode]
  );
  const rawEdits = props.edits;
  const effectiveProps = useMemo(
    () => (effectiveEdits === props.edits ? props : { ...props, edits: effectiveEdits }),
    [props, effectiveEdits]
  );
  const blocked = props.busy || props.composerBusy || props.editing.exporter.phase !== 'idle';
  const [configuring, setConfiguring] = useState(false);
  const projection = useMemo(
    () => createTrackProjection(props.source.duration, effectiveEdits),
    [props.source.duration, effectiveEdits]
  );
  const features = resolveQuickEditEffectiveFeatures(props.advanced);
  const configurationVisible = features.mode === 'advanced' && configuring;
  const trackOrder = useReviewTrackOrder(configurationVisible && !blocked, !!props.sequence);
  const { compact, compactWidth, setCompact, setCompactWidth, setPinnedOnly } = trackOrder;
  const collapsed = features.mode === 'advanced' && trackOrder.pinnedOnly;
  const compactTrackList = features.mode === 'advanced' && compactWidth;
  const playbackStart = props.playbackRange?.start;
  const playbackEnd = props.playbackRange?.end;
  const loopSnapTimes = useMemo<readonly number[]>(
    () =>
      playbackStart !== undefined && playbackEnd !== undefined
        ? [playbackStart, playbackEnd]
        : EMPTY_SNAP_TIMES,
    [playbackStart, playbackEnd]
  );
  const annotationSnapTimes = useMemo<readonly number[]>(
    () =>
      effectiveEdits.length || loopSnapTimes.length
        ? [...effectiveEdits.flatMap((edit) => [edit.start, edit.end]), ...loopSnapTimes]
        : EMPTY_SNAP_TIMES,
    [effectiveEdits, loopSnapTimes]
  );
  const previousAudioSnapTimes = useRef<readonly number[]>(EMPTY_SNAP_TIMES);
  // The mounted magnet already owns visible zoom endpoints. A model fallback
  // would also include collapsed or scrolled-out rows.
  const nextAudioSnapTimes = reviewAudioSnapTimes(effectiveProps, false);
  const audioSnapTimes =
    previousAudioSnapTimes.current.length === nextAudioSnapTimes.length &&
    previousAudioSnapTimes.current.every((value, index) =>
      Object.is(value, nextAudioSnapTimes[index])
    )
      ? previousAudioSnapTimes.current
      : nextAudioSnapTimes;
  previousAudioSnapTimes.current = audioSnapTimes;
  useOriginalAudioPlacement(effectiveProps);
  const focus = useFocusPlacement(effectiveProps, projection);
  const annotation = useAnnotationPlacement(effectiveProps);
  const cancelAnnotationTool = props.annotationToolCancellation;
  const clearAnnotation = annotation.clear;
  useEffect(() => {
    if (!cancelAnnotationTool) return;
    cancelAnnotationTool.current = clearAnnotation;
    return () => {
      if (cancelAnnotationTool.current === clearAnnotation) cancelAnnotationTool.current = null;
    };
  }, [cancelAnnotationTool, clearAnnotation]);
  const selectable = reviewSelectableTracks(props, features);
  const trackCommands = reviewTrackCommands(props);
  const clearTools = () => {
    cancelReviewTimelineGestures();
    annotation.clear();
    focus.clear();
    props.audio.setOriginalTool(false);
    props.editing.setCutting(false);
  };
  const {
    track: selectedTrack,
    select: selectTrack,
    focusItem: focusItemTrack,
  } = useReviewTrackSelection({
    sourceId: props.annotationSourceId,
    mode: features.mode,
    editing: !!props.editing.mode,
    selectable,
    blocked: blocked,
    beforeAction: props.beforeAction,
    clearTools,
    onChange: props.onTrackChange,
    activate: trackCommands.activate,
  });
  const canvasActive = props.annotationEffects?.canvasActive;
  const sequenceControls = useReviewSequenceControls({
    selectedLane: selectedTrack === 'annotationEffects' && canvasActive ? undefined : selectedTrack,
    styleLocked: !!props.advanced.ui.lockedTracks?.style,
    compositionLocked: !!props.advanced.ui.lockedTracks?.composition,
    selectedStyleId: props.sourceStyles?.selectedId,
    selectStyle: props.sourceStyles?.select,
    configuring: configurationVisible,
    waveform: props.audio.sequenceAudio
      ? { trackId: props.audio.sequenceAudio.track.id, wave: props.waveforms?.get('original') }
      : undefined,
    display: projection.display,
    focus: props.sequenceSelection,
    ...(props.prepareTrackEdit && { prepareTrackEdit: props.prepareTrackEdit }),
    range: props.playbackRange?.result ?? insertionSelection(props),
    sequence: props.sequence,
    cuts: props.editing.sequence,
    resource: props.sequenceResource,
    commands: props.commands,
    duration: props.source.duration,
    time: props.outputTime ?? props.time,
    active: selectedTrack === 'source',
    editing: !!props.editing.mode,
    blocked,
    selectedObject: props.selectedObject,
    selectInterval(start, end) {
      props.onPause();
      props.onPlaybackRange?.({ start, end, result: { start, end } });
      props.setSelection({ kind: 'range', start, end });
    },
    openItem() {
      props.onInteractionAdded?.();
    },
    selectTrack() {
      focusItemTrack('source');
      if (insertionSelection(props)) props.onPlaybackRange?.(null);
      props.onClearSelection();
      trackCommands.activate('source');
    },
    seek: props.onSeekResult ?? props.onSeek,
  });
  const motionLane = (graphics: boolean) => (
    <ReviewZoomLane
      graphics={graphics}
      compact={compact}
      beforeAction={props.beforeAction}
      projection={projection}
      advanced={props.advanced}
      resultDuration={props.resultDuration}
      outputTime={props.outputTime}
      edits={effectiveEdits}
      snapTimes={loopSnapTimes}
      zoom={props.zoom}
      toOutputTime={props.toOutputTime}
    />
  );
  const hasGraphicMotion = useMemo(
    () =>
      props.advanced.zoom.regions.some(
        (region) => reviewFocusTrack(region) === 'annotationEffects'
      ),
    [props.advanced.zoom.regions]
  );
  const updateCanvas = useRef(props.annotationEffects?.updateCanvas);
  useLayoutEffect(() => {
    updateCanvas.current = props.annotationEffects?.updateCanvas;
  }, [props.annotationEffects?.updateCanvas]);
  const canvas = props.annotationEffects?.lane?.canvasGraphics;
  const selectCanvas = props.annotationEffects?.selectCanvas;
  const graphicRows = useMemo(() => {
    if (!selectCanvas || canvasActive === undefined) return null;
    const controls = {
      editor: { canvasActive, selectCanvas },
      updateCanvas: (patch: Partial<NonNullable<typeof canvas>>) =>
        void updateCanvas.current?.(patch),
    };
    return {
      local: { ...controls, global: false, canvas: undefined },
      global: { ...controls, global: true, canvas },
    };
  }, [canvas, canvasActive, selectCanvas]);
  const graphics = (global: boolean) =>
    features.mode === 'advanced' && props.annotationEffects && graphicRows ? (
      <GraphicsRowContext.Provider value={global ? graphicRows.global : graphicRows.local}>
        <ReviewAnnotationLane
          motion={!global && hasGraphicMotion ? motionLane(true) : null}
          sourceId={props.annotationSourceId}
          tool={annotation.tool.value}
          editor={props.annotationEffects}
          advanced={props.advanced}
          snapshots={props.effectSnapshots ?? []}
          duration={props.source.duration}
          time={props.time}
          busy={blocked || (global && !!props.advanced.annotationEffects?.canvasGraphics?.locked)}
          compact={compact}
          projection={projection}
          selectedId={props.selectedAnnotationEffectId ?? null}
          snapTimes={annotationSnapTimes}
          beforeAction={props.beforeAction}
          onSelect={props.onSelectAnnotationEffect}
          onSeekResult={props.onSeekResult}
        />
      </GraphicsRowContext.Provider>
    ) : null;
  const creationContext = reviewResultInsertionContext({
    time: props.time,
    resultTime: props.outputTime,
    range: insertionSelection(props),
    projection,
  });
  const resizeCommitScope = useRef(false);
  const setResizeCommitScope = useCallback((active: boolean) => {
    resizeCommitScope.current = active;
  }, []);
  const creation = useReviewTrackCreation({
    sourceId: props.annotationSourceId,
    track: selectedTrack,
    blocked: blocked,
    atEnd:
      (reviewInsertionTarget(creationContext.time, creationContext.range)?.start ??
        creationContext.time) >= creationContext.duration,
    range: reviewInsertionRange({ ...creationContext, seconds: 3 }) ?? undefined,
    text: props.text,
    onRecordVoiceover: props.onRecordVoiceover,
    onPrepareImportFile: props.onPrepareImportAudioFile,
    onOpenAudio: props.onOpenMusic,
  });
  return (
    <ReviewTimelineMagnets
      display={projection.display}
      enabled={features.mode !== 'advanced' || props.advanced.ui.annotationMagnetEnabled !== false}
    >
      {features.mode === 'advanced' ? (
        <ReviewTrackReveal
          layout={trackOrder}
          ui={props.advanced.ui}
          canvasGraphics={props.annotationEffects?.canvasActive}
        />
      ) : null}
      <ReviewTrackControlsProvider
        value={{
          ui: props.advanced.ui,
          selectedTrack,
          selectable,
          selectTrack,
          focusItemTrack,
          order: trackOrder,
          configuring: configurationVisible,
          busy: blocked,
          unavailable: {
            webcam: !props.webcam?.available,
            originalAudio: !isReviewTrackAvailable(props, 'originalAudio'),
          },
          ...(props.setTrackLocked ? { setLocked: trackCommands.setLocked } : {}),
          setEnabled: trackCommands.setEnabled,
        }}
      >
        <SequenceControlsContext.Provider value={sequenceControls}>
          <ReviewTimeline
            speedEditor={
              props.annotationEffects?.curveSelection && !blocked ? (
                <TimelineSpeedEditor
                  editor={props.annotationEffects}
                  focus={props.zoom.speedGraph}
                  selectedId={props.zoom.selection}
                />
              ) : null
            }
            resultTime={props.outputTime}
            resultDuration={props.resultDuration}
            onSeekResult={props.onSeekResult}
            onHoverTime={props.onHoverTime}
            onResizePreviewTime={props.onResizePreviewTime}
            onResizePreviewRelease={props.onResizePreviewRelease}
            onResizeCommitScope={setResizeCommitScope}
            onKeyDropBegin={props.onKeyDropBegin}
            onHoverIntent={props.onHoverIntent}
            onHistoryRange={props.onHistoryRange}
            cursorArchiveAvailable={props.cursorArchiveAvailable}
            stylePinned={trackOrder.pinned.has('style')}
            trackOrder={
              configurationVisible || features.mode !== 'advanced'
                ? trackOrder.order
                : trackOrder.visible
            }
            cursorMotionTrack={
              features.mode === 'advanced' && props.cursorMotion ? (
                <ReviewCursorMotionTrack
                  compact={compact}
                  editor={props.cursorMotion}
                  busy={blocked}
                  projection={projection}
                />
              ) : null
            }
            actionsTrackVisible={configurationVisible || features.actionsTrackVisible}
            sourceId={props.annotationSourceId}
            snapTimes={loopSnapTimes}
            annotationTool={annotation.tool.active}
            annotationEffectsTrack={graphics(false)}
            canvasGraphicsTrack={
              configurationVisible || props.advanced.annotationEffects?.canvasGraphics?.enabled
                ? graphics(true)
                : null
            }
            textTrack={
              <ReviewTextLane
                compact={compact}
                editor={props.text}
                mode={features.mode}
                busy={blocked}
                selectedId={props.selectedTextId}
                beforeAction={props.beforeAction}
                onOpen={props.onOpenText}
                onToggleCaptions={props.onToggleCaptions}
                onSelect={props.onSelectText}
              />
            }
            fillHeight={props.fillHeight}
            sourceCompact={compact}
            compactTrackList={compactTrackList}
            playbackRange={props.playbackRange}
            noteRangeSelection={props.noteRangeSelection}
            onPlaybackRange={props.onPlaybackRange}
            sourceRangeTool={!!props.editing.mode}
            sourceRangeKind={props.editing.mode ?? undefined}
            placementHints={reviewCursorPlacementHints(effectiveProps, focus.tool.hint)}
            zoomAnchor={props.zoomAnchor}
            authoredSelectionDisplay={props.authoredSelectionDisplay}
            beforeAction={props.beforeAction}
            onOpenExport={() => (props.beforeAction ?? ((action) => action()))(props.onOpenExport)}
            exportActive={props.exportActive}
            historyControls={props.historyControls}
            utilityControls={props.utilityControls}
            navigationControls={props.navigationControls}
            inspectorControls={props.inspectorControls}
            modeControl={
              features.mode === 'basic' ? (
                <ReviewModeControl
                  advanced={props.advanced}
                  edits={rawEdits}
                  busy={blocked}
                  setMode={(mode) =>
                    (props.beforeAction ?? ((action) => action()))(() => props.setMode(mode))
                  }
                />
              ) : null
            }
            expandedTools={props.editing.mode === 'speed'}
            busy={blocked}
            duration={props.source.duration}
            tools={
              <ReviewTimelineToolsBinding
                {...effectiveProps}
                selectedTrack={selectedTrack}
                trackHasActions={selectable[selectedTrack]}
                trackTools={
                  selectedTrack === 'keyboard' && props.interactionEditor ? (
                    <ReviewInteractionAdd
                      editor={props.interactionEditor}
                      family="keyboard"
                      onAdded={() => props.onInteractionAdded?.()}
                    />
                  ) : selectedTrack === 'mouse' && props.interactionEditor ? (
                    <ReviewInteractionAdd
                      editor={props.interactionEditor}
                      family="mouse"
                      range={
                        reviewInsertionRange({
                          time: props.time,
                          duration: props.source.duration,
                          seconds: 0.2,
                          range: insertionSelection(props),
                          occupied: props.edits.filter((edit) => edit.kind === 'cut'),
                        }) ?? undefined
                      }
                      onAdded={() => props.onInteractionAdded?.()}
                    />
                  ) : selectedTrack === 'cursorMotion' && props.cursorMotion ? (
                    <>
                      <ReviewCursorMotionAdd editor={props.cursorMotion} busy={blocked} />
                      <ReviewCursorMotionAddPoint editor={props.cursorMotion} busy={blocked} />
                      {props.interactionEditor ? (
                        <>
                          <ReviewInteractionAdd
                            editor={props.interactionEditor}
                            family="mouse"
                            onAdded={() => props.onInteractionAdded?.()}
                          />
                          <ReviewInteractionAdd
                            editor={props.interactionEditor}
                            family="keyboard"
                            onAdded={() => props.onInteractionAdded?.()}
                          />
                        </>
                      ) : null}
                    </>
                  ) : selectedTrack === 'webcam' && props.webcam?.camera ? (
                    <>
                      <ReviewButton
                        trackTool
                        label={translate('gallery.videoReview.webcamAddPosition')}
                        toolbarLabel={translate('gallery.videoReview.webcamAddPosition')}
                        className={reviewTextButtonClassName}
                        disabled={blocked}
                        onClick={() =>
                          (props.beforeAction ?? ((action) => action()))(() =>
                            props.webcam?.addPosition()
                          )
                        }
                      >
                        <Camera size={16} aria-hidden />
                      </ReviewButton>
                      <ReviewButton
                        trackTool
                        label={translate('gallery.videoReview.webcamHideRange')}
                        toolbarLabel={translate('gallery.videoReview.webcamHideRange')}
                        className={reviewTextButtonClassName}
                        disabled={blocked || !props.webcam.hideRange}
                        onClick={() =>
                          (props.beforeAction ?? ((action) => action()))(() =>
                            props.webcam?.addHidden()
                          )
                        }
                      >
                        <EyeOff size={16} aria-hidden />
                      </ReviewButton>
                    </>
                  ) : ['text', 'voiceover', 'music'].includes(selectedTrack) ? (
                    creation.tools
                  ) : undefined
                }
                focusTool={{
                  ...focus.tool,
                  onToggle: (type) => {
                    annotation.clear();
                    focus.tool.onToggle(type);
                  },
                }}
                clearFocusTool={focus.clear}
                clearAnnotationTool={annotation.clear}
                {...(props.annotationEffects && props.source.width && props.source.height
                  ? { annotationTool: annotation.tool }
                  : {})}
              />
            }
            originalRangeTool={props.audio.originalTool}
            snapRangePreview={props.advanced.ui.mode !== 'advanced' && props.editing.cutting}
            trackControls={
              <ReviewTimelineTrackControls
                width={{
                  compact: compactTrackList,
                  onToggle: () => {
                    setConfiguring(false);
                    setCompactWidth((value) => !value);
                  },
                }}
                settings={{
                  active: configurationVisible,
                  layout: trackOrder,
                  toggle: () => {
                    setCompactWidth(false);
                    setConfiguring((value) => !value);
                  },
                }}
                disclosure={{
                  collapsed,
                  toggle: () => {
                    setConfiguring(false);
                    setPinnedOnly((value) => !value);
                  },
                }}
                props={props}
                trackOrder={trackOrder.order.filter(
                  (track): track is QuickEditTrack =>
                    track !== 'style' && track !== 'composition' && track !== 'canvasGraphics'
                )}
                webcamVisible={features.webcamTrackVisible}
                density={{ compact, onToggle: () => setCompact((value) => !value) }}
              />
            }
            webcamTrack={
              props.webcam &&
              ((!props.sequence && configurationVisible) || !!props.advanced.webcam) ? (
                <ReviewWebcamTrack
                  compact={compact}
                  editor={props.webcam}
                  projection={projection}
                  beforeAction={props.beforeAction}
                />
              ) : null
            }

            zoomTrack={features.mode === 'advanced' ? motionLane(false) : undefined}
            {...(props.advanced.ui.mode !== 'advanced' && props.editing.exporter.index
              ? { boundaries: props.editing.exporter.index.boundaries }
              : {})}
            {...reviewTimelineAudioTrack(
              effectiveProps,
              features,
              projection,
              compact,
              audioSnapTimes
            )}
            onTrackRangeCommit={(range) => {
              props.onPlaybackRange?.(range);
              props.onSeek(range.start);
            }}
            onRangeCommit={(range) => {
              if (props.editing.mode) void props.editing.commitRange(range);
            }}
            onChangeEdit={async (edit, range, placement) => {
              const resizeGesture = resizeCommitScope.current ? (true as const) : undefined;
              let changed = false;
              const committed = await props.editing.commitRange(
                range,
                edit,
                undefined,
                undefined,
                placement,
                () => {
                  changed = true;
                },
                resizeGesture
              );
              return committed && changed;
            }}
            onChangeCutTransition={async (edit, transition) => {
              const resizeGesture = resizeCommitScope.current ? (true as const) : undefined;
              let changed = false;
              const committed = await props.editing.changeCutTransition(
                edit,
                transition,
                undefined,
                () => {
                  changed = true;
                },
                resizeGesture
              );
              return committed && changed;
            }}
            onPreviewCutTransition={props.onPreviewCutTransition}
            time={props.time}
            playing={props.playing}
            navigationRevision={props.navigationRevision}
            selection={reviewTimelineSourceSelection(props)}
            edits={effectiveEdits}
            onFreezeMove={async (edit, time) =>
              (await props.editing.moveFreeze(edit, time)) === true
            }
            onFreezeDurationChange={async (edit, duration) => {
              const resizeGesture = resizeCommitScope.current ? (true as const) : undefined;
              return (
                (await props.editing.changeFreezeDuration(edit, duration, resizeGesture)) === true
              );
            }}
            onEdit={props.editing.select}
            selectedEditId={props.editing.selected?.id}
            sourceStyles={features.mode === 'advanced' ? props.sourceStyles?.items : undefined}
            selectedSourceStyleId={props.sourceStyles?.selectedId}
            onSelectSourceStyle={props.sourceStyles?.select}
            onChangeSourceStyle={props.sourceStyles?.moveOrResize}
            annotations={props.annotations}
            selectedAnnotationId={props.selectedAnnotationId}
            hoveredAnnotation={props.hoveredAnnotation}
            {...reviewTimelineHistoryBinding(props)}
            onSeek={props.onSeek}
            onSelect={(range) => {
              props.audio.setOriginalRangeSelected(false);
              props.setSelection(range);
            }}
            onPlay={props.onPlay}
            onPause={props.onPause}
            onClearSelection={() => {
              sequenceControls?.clear('item');
              props.onClearSelection();
            }}
            fixedCommentIds={props.fixedCommentIds}
            onMoveComment={props.onMoveComment}
            onComment={(note) =>
              (props.beforeAction ?? ((action) => action()))(() => props.onComment(note))
            }
          />
        </SequenceControlsContext.Provider>
      </ReviewTrackControlsProvider>
    </ReviewTimelineMagnets>
  );
}

/** Selection follows supported enabled lanes uniformly through the shared availability helper. */
function reviewSelectableTracks(
  props: TimelineBindingProps,
  features: ReturnType<typeof resolveQuickEditEffectiveFeatures>
): Record<QuickEditTrack, boolean> {
  const advanced = features.mode === 'advanced';
  const selectable = (track: Exclude<QuickEditTrack, 'source' | 'actions'>) =>
    (track === 'originalAudio' || advanced) &&
    isReviewTrackAvailable(props, track) &&
    reviewTrackEnabled(props.advanced.ui, track);
  return {
    source: true,
    cursorMotion: selectable('cursorMotion'),
    actions: false,
    keyboard: selectable('keyboard'),
    mouse: selectable('mouse'),
    zoom: selectable('zoom'),
    originalAudio: selectable('originalAudio'),
    annotationEffects:
      selectable('annotationEffects') ||
      (advanced && !!props.advanced.annotationEffects?.canvasGraphics?.enabled),
    text: selectable('text'),
    voiceover: selectable('voiceover'),
    music: selectable('music'),
    webcam: selectable('webcam'),
  };
}

const GALLERY_BUILTIN_STANDALONE_IDS: readonly string[] = [
  'sniptale-leader-labels',
  'sniptale-arrow',
  'sniptale-chapters',
  'sniptale-title',
  'sniptale-lower-third',
];

/** Source-qualified tool state is disposable; the annotation command owns resource acquisition and history. */
function useAnnotationPlacement(props: TimelineBindingProps) {
  const locale = useAppLocale();
  const catalog = useReviewAnnotationCatalog(
    resolveQuickEditEffectiveFeatures(props.advanced).annotationEffectsTrackVisible ||
      !!props.advanced.annotationEffects?.canvasGraphics?.enabled
  );
  const choices = useMemo(
    () =>
      catalog.items.flatMap((item) =>
        item.status === 'ready' && item.entry.enabled
          ? item.entry.documents
              .filter(
                (document) =>
                  document.enabled !== false &&
                  document.kind === 'standalone' &&
                  (item.entry.source !== 'builtin' ||
                    GALLERY_BUILTIN_STANDALONE_IDS.includes(document.id))
              )
              .map((document) => ({
                value: JSON.stringify([
                  item.entry.source,
                  item.entry.packId,
                  item.entry.sourceSha256,
                  document.id,
                  document.sha256,
                ]),
                label: readCatalogPresentation(document)?.label[locale] ?? document.id,
                catalog: item.entry,
                document,
                documentId: document.id,
              }))
          : []
      ),
    [catalog.items, locale]
  );
  const renderContext = reviewResultInsertionContext({
    time: props.time,
    resultTime: props.outputTime,
    range: insertionSelection(props),
    projection: createTrackProjection(props.source.duration, props.edits),
  });
  const available = !!reviewInsertionRange({ ...renderContext, seconds: 0.05 });
  const capture = () => {
    const context = props.commands.capture();
    if (!context) return null;
    const current = reviewCommandInsertion(context, 'result');
    if (!current) return null;
    const target = reviewInsertionTarget(current.time, current.range);
    return {
      context,
      sourceId: context.scope.sourceAssetId,
      videoTrackId: props.sequenceSelection?.trackId,
      start: target?.start ?? current.time,
      end: target?.end,
      duration: current.duration,
      ready: false,
      choice: null as string | null,
    };
  };
  const intent = useRef<NonNullable<ReturnType<typeof capture>> | null>(null);
  const cancellation = useRef<(() => void) | null>(null);
  const discard = useCallback(() => {
    intent.current = null;
  }, []);
  const clear = useCallback(() => {
    const closeDrawer = cancellation.current;
    discard();
    closeDrawer?.();
    return !!closeDrawer;
  }, [discard]);
  const arm = (target: NonNullable<ReturnType<typeof capture>>) => {
    props.commands.admit(target.context, () => {
      if (intent.current !== target) return;
      target.ready = true;
      const choice = target.choice;
      target.choice = null;
      if (choice !== null) placeChoice(choice);
    });
  };
  const placeChoice = (value: string) => {
    const target = intent.current ?? capture();
    if (!target) return;
    if (!intent.current) {
      intent.current = target;
      target.choice = value;
      arm(target);
      return;
    }
    if (!target.ready) {
      target.choice = value;
      return;
    }
    if (!props.commands.isCurrent(target.context, 'temporal')) return;
    const projectionDuration = target.duration;
    const choice = choices.find((item) => item.value === value);
    const { width, height } = props.source;
    if (
      !choice ||
      props.busy ||
      props.composerBusy ||
      props.annotationEffects?.pending ||
      props.editing.exporter.phase !== 'idle' ||
      target.sourceId !== props.annotationSourceId ||
      width === undefined ||
      height === undefined ||
      target.start >= projectionDuration
    )
      return;
    const endMax = projectionDuration;
    props.editing.setCutting(false);
    props.audio.setOriginalTool(false);
    props.zoom.setDrawing(false);
    void props.annotationEffects?.add(
      {
        catalog: choice.catalog,
        documentId: choice.documentId,
        ...(target.videoTrackId ? { videoTrackId: target.videoTrackId } : {}),
        start: target.start,
        timeDomain: 'result',
        endMax,
        ...(target.end === undefined ? {} : { end: target.end }),
        locale,
        plane: props.annotationEffects?.canvasActive
          ? (props.annotationEffects.geometry.read()?.viewport ?? { width, height })
          : { width, height },
      },
      target.context
    );
    clear();
  };
  const addGraphic = (
    shape: false | 'live' | import('@sniptale/runtime-contracts/video/rectangle').GraphicKind
  ) => {
    const context = props.commands.capture();
    const editor = props.annotationEffects;
    if (!context || !editor) return;
    props.commands.admit(context, (captured) => {
      const insertion = reviewCommandInsertion(captured, 'result');
      if (!insertion) return;
      const range = reviewInsertionRange({
        time: insertion.time,
        duration: insertion.duration,
        seconds: 3,
        minimum: 0.001,
      });
      if (!range) return;
      clear();
      if (shape === 'live')
        void editor.addText(range, null, captured, liveLayout(props.source, props.advanced.canvas));
      else if (shape) void editor.addText(range, null, captured, undefined, shape);
      else
        void editor.addText(
          range,
          translate('gallery.videoReview.annotationTextStarter'),
          captured
        );
    });
  };
  useEffect(() => {
    clear();
  }, [props.annotationSourceId, clear]);
  return {
    clear,
    tool: {
      active: false,
      available,
      hint: available ? undefined : translate('gallery.videoReview.placement_invalid-range'),
      value: '',
      options: choices.map(({ value, label, catalog, document }) => ({
        value,
        label,
        preview: { catalog, document },
      })),
      phase: catalog.phase,
      pending: !!props.annotationEffects?.pending,
      failure: props.annotationEffects?.failure
        ? translate('gallery.videoReview.annotationEffectsAddFailed')
        : null,
      retryable: props.annotationEffects?.failure !== 'unsupported',
      onChoose: placeChoice,
      onDismiss: discard,
      cancellation,
      addText: () => addGraphic(false),
      addShape: (kind: import('@sniptale/runtime-contracts/video/rectangle').GraphicKind) =>
        addGraphic(kind),
      addRegion: () => addGraphic('live'),
      textAvailable: !!reviewInsertionRange({
        time: renderContext.time,
        duration: renderContext.duration,
        seconds: 3,
        minimum: 0.001,
      }),
      onReload: () => {
        void catalog.reload();
      },
      onRetry: () => {
        void props.annotationEffects?.retry();
      },
      onToggle: (_node: HTMLElement) => {
        const target = capture();
        intent.current = target;
        if (target) arm(target);
      },
    },
  };
}

/** Basic selection display snaps through the same media boundaries used by edit commits. */
function reviewTimelineSourceSelection(props: TimelineBindingProps): ReviewAnchor {
  return props.advanced.ui.mode !== 'advanced' &&
    props.editing.cutting &&
    props.editing.exporter.index &&
    props.selection.kind === 'range'
    ? {
        kind: 'range',
        start: nearestReviewBoundary(
          props.selection.start,
          props.editing.exporter.index.boundaries
        ),
        end: nearestReviewBoundary(props.selection.end, props.editing.exporter.index.boundaries),
      }
    : props.selection;
}

/** Drawing availability follows detected source audio in either editing mode. */
function useOriginalAudioPlacement(props: TimelineBindingProps) {
  const audioCodec = props.sequence
    ? props.audio.sequenceAudio
      ? true
      : null
    : props.editing.exporter.index?.audioCodec;
  const enabled = resolveQuickEditEffectiveFeatures(props.advanced).originalAudioTrackVisible;
  const { setOriginalTool } = props.audio;
  useEffect(() => {
    if (audioCodec === null || !enabled) setOriginalTool(false);
  }, [audioCodec, enabled, setOriginalTool]);
}

const EMPTY_SNAP_TIMES: readonly number[] = [];

/** Disposable playback boundaries stay in source time until a lane projects them. */
function reviewLoopSnapTimes(
  props: Pick<TimelineBindingProps, 'playbackRange'>
): readonly number[] {
  return props.playbackRange
    ? [props.playbackRange.start, props.playbackRange.end]
    : EMPTY_SNAP_TIMES;
}

/** Projects the existing audio lane snap targets onto its result clock. */
export function reviewAudioSnapTimes(
  props: Pick<
    TimelineBindingProps,
    'outputTime' | 'edits' | 'toOutputTime' | 'advanced' | 'playbackRange'
  >,
  includeMotion = true
) {
  return [
    ...(props.outputTime === null ? [] : [props.outputTime]),
    ...reviewLoopSnapTimes(props).flatMap((time) => {
      const output = props.toOutputTime(time);
      return output === null ? [] : [output];
    }),
    ...props.edits
      .flatMap((edit) => [props.toOutputTime(edit.start), props.toOutputTime(edit.end)])
      .filter((time): time is number => time !== null),
    ...(includeMotion ? appliedReviewMotion(props.advanced) : [])
      .filter((region) => !region.dormant)
      .flatMap((region) => [region.start, region.end]),
  ];
}

/** Source edit availability shares the exact commit candidate, with explicit placement feedback. */
function reviewEditRangeIssue(
  props: TimelineBindingProps,
  kind: Parameters<Editing['canApply']>[0],
  range: ReviewAnchor
) {
  return reviewRangePlacementIssue({
    range,
    edits: kind === 'transition' ? [] : props.edits,
    available: props.editing.canApply(kind, range),
    occupied:
      range.kind === 'range' &&
      props.edits.some(
        (edit) => edit.kind === kind && edit.start < range.end && edit.end > range.start
      ),
    removesAll:
      kind === 'cut' &&
      range.kind === 'range' &&
      range.end - range.start >=
        props.source.duration -
          props.edits.reduce(
            (total, edit) => total + (edit.kind === 'cut' ? edit.end - edit.start : 0),
            0
          ),
  });
}
function placementHint(issue: ReturnType<typeof reviewRangePlacementIssue>) {
  return issue ? translate(`gallery.videoReview.placement_${issue}`) : undefined;
}
function reviewCursorPlacementHints(props: TimelineBindingProps, focus: string | undefined) {
  if (!props.playbackRange) return undefined;
  const range = { kind: 'range' as const, ...props.playbackRange };
  return {
    source: props.editing.mode
      ? placementHint(reviewEditRangeIssue(props, props.editing.mode, range))
      : undefined,
    focus,
    original: placementHint(
      reviewOriginalAudioPlacementIssue({
        range,
        edits: props.edits,
        available: props.audio.canAddOriginal(range),
        ranges: props.audioState.original.ranges,
      })
    ),
  };
}

const EXCLUDED_TRACK_PRESENTATION: Record<
  Exclude<QuickEditTrack, 'source' | 'actions'>,
  { label: Parameters<typeof translate>[0]; icon: LucideIcon }
> = {
  keyboard: { label: 'gallery.videoReview.historyKeyboard', icon: Keyboard },
  mouse: { label: 'gallery.videoReview.historyMouse', icon: Mouse },
  webcam: { label: 'gallery.videoReview.webcam', icon: Camera },
  zoom: { label: 'gallery.videoReview.zoomTrack', icon: Focus },
  cursorMotion: { label: 'gallery.videoReview.cursorMotionTrack', icon: MousePointer2 },
  originalAudio: { label: 'gallery.videoReview.audioOriginal', icon: AudioWaveform },
  annotationEffects: { label: 'gallery.videoReview.annotationEffects', icon: Sticker },
  text: { label: 'gallery.videoReview.textTrack', icon: Captions },
  voiceover: { label: 'gallery.videoReview.audioVoiceover', icon: Mic },
  music: { label: 'gallery.videoReview.musicTrackName', icon: Music },
};

function isReviewTrackAvailable(
  props: TimelineBindingProps,
  track: Exclude<QuickEditTrack, 'source' | 'actions'>
): boolean {
  switch (track) {
    case 'webcam':
      return !!props.webcam?.available && !!props.advanced.webcam;
    case 'cursorMotion':
      return !!props.cursorMotion;
    case 'originalAudio':
      return props.sequence
        ? !!props.audio.sequenceAudio
        : props.editing.exporter.index === null || !!props.editing.exporter.index.audioCodec;
    case 'annotationEffects':
      return !!props.annotationEffects;
    case 'text':
      return !!props.text && !!props.onOpenText && !!props.onSelectText;
    case 'keyboard':
    case 'mouse':
    case 'zoom':
    case 'voiceover':
    case 'music':
      return true;
  }
}

/** Applies the shared action admission policy to every track visibility control. */
function ReviewTimelineTrackControls({
  props,
  trackOrder,
  webcamVisible,
  width,
  settings,
  density,
  disclosure,
}: {
  props: TimelineBindingProps;
  trackOrder: readonly QuickEditTrack[];
  webcamVisible: boolean;
  width: { compact: boolean; onToggle(): void };
  settings: { active: boolean; toggle(): void; layout: ReturnType<typeof useReviewTrackOrder> };
  density: { compact: boolean; onToggle(): void };
  disclosure: { collapsed: boolean; toggle(): void };
}) {
  useAppLocale();
  const excludedTracks: TrackMenuCommand[] = [];
  const editor = props.annotationEffects;
  if (props.sequence && editor && !editor.lane?.canvasGraphics?.enabled) {
    excludedTracks.push({
      label: translate('gallery.videoReview.annotationEffects'),
      icon: Layers,
      run: (settled) => {
        const action = editor.updateCanvas({ enabled: true });
        settings.layout.setVisible('canvasGraphics', true);
        settled?.(action);
      },
    });
  }
  for (const track of trackOrder) {
    if (track === 'source' || track === 'actions') continue;
    if (reviewTrackEnabled(props.advanced.ui, track)) continue;
    if (!isReviewTrackAvailable(props, track)) continue;
    const presentation = EXCLUDED_TRACK_PRESENTATION[track];
    excludedTracks.push({
      label: translate(presentation.label),
      icon: presentation.icon,
      run: (onSettlement) => {
        cancelReviewTimelineGestures();
        const execute = () => {
          const settled = props.setTrackVisibility(track, true);
          if (settled && typeof settled.then === 'function') onSettlement?.(settled);
        };
        (props.beforeAction ?? ((action) => action()))(execute);
      },
    });
  }
  return (
    <ReviewTrackControls
      width={width}
      settings={settings}
      density={density}
      disclosure={disclosure}
      excludedTracks={excludedTracks}
      webcam={
        props.webcam
          ? {
              available: props.webcam.available,
              enabled: webcamVisible,
              toggle: () =>
                (props.beforeAction ?? ((action) => action()))(() =>
                  props.webcam!.camera
                    ? props.setTrackVisibility('webcam', !webcamVisible)
                    : void props.webcam!.toggle()
                ),
            }
          : undefined
      }
      advanced={props.advanced}
      setMode={(mode) => (props.beforeAction ?? ((action) => action()))(() => props.setMode(mode))}
      telemetryAvailable={props.telemetryAvailable}
      setTrackVisibility={(track, visible) =>
        (props.beforeAction ?? ((action) => action()))(() =>
          props.setTrackVisibility(track, visible)
        )
      }
      busy={props.busy || props.composerBusy || props.editing.exporter.phase !== 'idle'}
    />
  );
}

/** Advanced text capability gates the lane; basic audio and source controls keep their ownership. */
function ReviewTextLane(props: {
  compact: boolean;
  editor: ReturnType<typeof useReviewText> | undefined;
  mode: 'basic' | 'advanced';
  busy: boolean;
  selectedId: string | undefined;
  beforeAction: ReviewBeforeAction | undefined;
  onOpen: (() => void) | undefined;
  onToggleCaptions: (() => void) | undefined;
  onSelect: ((id: string) => void) | undefined;
}) {
  if (props.mode !== 'advanced' || !props.editor || !props.onOpen || !props.onSelect) return null;
  return (
    <ReviewTextTrack
      compact={props.compact}
      editor={props.editor}
      busy={props.busy}
      selectedId={props.selectedId}
      beforeAction={props.beforeAction}
      onToggleCaptions={props.onToggleCaptions}
      onSelect={props.onSelect}
    />
  );
}

/** Audio capability and original-range navigation share one source/result projection decision. */
function reviewTimelineAudioTrack(
  props: TimelineBindingProps,
  features: ReturnType<typeof resolveQuickEditEffectiveFeatures>,
  projection: ReviewTrackProjection,
  compact: boolean,
  snapTimes: readonly number[]
) {
  return features.mode === 'advanced' ||
    features.audioTrackVisible ||
    (props.sequence ? !!props.audio.sequenceAudio : !!props.editing.exporter.index?.audioCodec)
    ? {
        audioTracks: Object.fromEntries(
          (['originalAudio', 'voiceover', 'music'] as const).map((lane) => [
            lane,
            <ReviewAudioLaneBinding
              lane={lane}
              compact={compact}
              beforeAction={props.beforeAction}
              selectedEditId={props.editing.selected?.id}
              edits={props.edits}
              onOriginalRange={(range) => {
                props.onClearSelection();
                props.setSelection({
                  kind: 'point',
                  time: range.kind === 'range' ? range.start : range.time,
                });
              }}
              onSelectSpeed={props.editing.select}
              showAddedAudio={features.mode === 'advanced'}
              hasOriginalAudio={isReviewTrackAvailable(props, 'originalAudio')}
              voiceoverOutputVisible={reviewTrackOutputVisible(props.advanced, 'voiceover')}
              musicOutputVisible={reviewTrackOutputVisible(props.advanced, 'music')}
              onToggleOutput={
                props.setTrackOutputVisibility
                  ? (audioLane, visible) => props.setTrackOutputVisibility?.(audioLane, visible)
                  : undefined
              }
              projection={projection}
              snapTimes={snapTimes}
              audioState={props.audioState}
              waveforms={props.waveforms}
              resultDuration={props.resultDuration}
              audio={props.audio}
              busy={props.busy}
              onImportFile={props.onImportAudioFile}
            />,
          ])
        ),
      }
    : {};
}

function reviewTimelineHistoryBinding(props: TimelineBindingProps) {
  const outputVisible = (family: 'keyboard' | 'mouse') =>
    reviewTrackOutputVisible(props.advanced, family);
  return {
    interactionEditor: props.interactionEditor,
    retainedActionTracks: retainedActionTracks(props.sequence, props.advanced.interactionTimeline),
    keyboardEnabled: outputVisible('keyboard'),
    mouseEnabled: outputVisible('mouse'),
    onToggleFamily: (family: 'keyboard' | 'mouse') =>
      (props.beforeAction ?? ((action) => action()))(() =>
        props.setTrackOutputVisibility?.(family, !outputVisible(family))
      ),
    actionsEnabled: props.advanced.actionsEnabled !== false,
    onToggleActions: props.onToggleActions,
    keyAnimations: props.advanced.keyAnimations,
    clickAnimations: props.advanced.clickAnimations,
    markers: props.markers,
    captureCapabilities: props.captureCapabilities,
    ...(props.cursorFocusKeys ? { cursorFocusKeys: props.cursorFocusKeys } : {}),
    ...(props.selectedCursorFocusId ? { selectedCursorFocusId: props.selectedCursorFocusId } : {}),
    ...(props.onCursorFocusKey ? { onCursorFocusKey: props.onCursorFocusKey } : {}),
    ...(props.onNavigateCursorFocus ? { onNavigateCursorFocus: props.onNavigateCursorFocus } : {}),
    ...(props.onMoveCursorFocus ? { onMoveCursorFocus: props.onMoveCursorFocus } : {}),
    ...(props.onAddCursorFocusKey ? { onAddCursorFocusKey: props.onAddCursorFocusKey } : {}),
    ...(props.selectedTelemetryRef ? { selectedTelemetryRef: props.selectedTelemetryRef } : {}),
    onMarker: (marker: ReviewTelemetryMarker) =>
      (props.beforeAction ?? ((action) => action()))(() => props.onMarker(marker)),
  };
}

/** Lane roots and visibility use the same explicit inspector and guarded track commands. */
function reviewTrackCommands(
  props: Pick<
    TimelineBindingProps,
    | 'onOpenText'
    | 'onOpenSpeech'
    | 'onOpenHistory'
    | 'webcam'
    | 'onOpenProject'
    | 'onOpenTrack'
    | 'beforeAction'
    | 'advanced'
    | 'setTrackLocked'
    | 'setTrackVisibility'
  >
) {
  return {
    activate: (track: QuickEditTrack) => {
      if (track === 'text') props.onOpenText?.();
      else if (track === 'originalAudio') props.onOpenSpeech?.();
      else if (track === 'actions' || track === 'keyboard' || track === 'mouse')
        props.onOpenHistory?.();
      else if (props.onOpenTrack) props.onOpenTrack(track);
      else if (track === 'webcam') props.webcam?.select({ kind: 'webcam' });
      else props.onOpenProject?.();
    },
    setLocked: (track: ReviewTimelineTrack, locked: boolean) => {
      cancelReviewTimelineGestures();
      (props.beforeAction ?? ((action) => action()))(() => props.setTrackLocked?.(track, locked));
    },
    setEnabled: (track: Exclude<QuickEditTrack, 'source'>, enabled: boolean) => {
      cancelReviewTimelineGestures();
      (props.beforeAction ?? ((action) => action()))(() =>
        track === 'webcam' && enabled && !props.advanced.webcam
          ? void props.webcam?.toggle()
          : props.setTrackVisibility(track, enabled)
      );
    },
  };
}
