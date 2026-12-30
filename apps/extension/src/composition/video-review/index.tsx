import { SpeedRampProvider } from './speed-ramp';
import {
  templatePreviewState,
  previewTemplateSequence,
  type TemplatePreview,
} from './tool-template-preview';
import { canvasCursorMotions } from '../../features/video/review/montage/events';
import { clipEnd } from '../../features/video/review/montage/clock';
import { TaskRailContext, type TaskChange, type EditTask } from './timeline-comment-markers';
import { sameReviewValue } from '../../features/video/review/history-value';
import { StructureProvider } from './project-structure';
import { InsertMonitorContext } from './sequence-insert-preview';
import { captureProjectCover } from './project-info';
import { PendingFocusOwners } from './sequence-rows';
import { SequenceWindowProvider } from './sequence-window';
import { ReviewSequenceWorkspace } from './empty-sequence';
import { ReviewUiBufferContext, useReviewUiBuffer } from './use-advanced';
import type { SequencePaintPreview } from './sequence-styles';
import {
  ReviewSequencePaint,
  useRangeRevision,
  ReviewSequenceContext,
  useSequenceVisualPreview,
  useSequenceResource,
  useSequenceExecution,
} from './use-sequence';
import { ReviewRemovalProvider } from './review-removal';
import { ReviewTrackRevealProvider } from './track-workspace';
import {
  reviewTrackOutputVisible,
  usesPreviousGraphicsSwitch,
} from '../../features/video/review/advanced/track-controls';
import { createReviewAgent } from './review-agent';
import { ReviewInboxContext } from './review-inbox';
import { visibleReviewNotes } from '../../features/video/review/jobs';
import { resolveGalleryPreviewRollout } from './preview-rollout';
import { ReviewHostContext } from './review-host';
import { ReviewBackupContext } from './review-resources';
import { DrawerHeaderContext, ReviewPresetDrawerProvider } from './preset-drawer';
import { InspectorHeightButton } from './inspector';
import { BackgroundLibraryContext } from '../background-resources/picker';
import { ReviewImageLibrary } from './presentation-library';
import { moveReviewClickPosition } from './action-presentation';
import { ReviewInspectorActions } from './edit-actions';
import { ReviewPlaybackPresentationClockContext } from './playback-presentation-clock';
import { PreviewMonitorContext, usePreviewMonitor } from './preview-monitor';
import { ReviewRecordingHistoryContext } from './use-recording-history';
import { useReviewLiveSeek } from './use-live-seek';
import type { ReviewBoundaryDraft } from './timeline-resize-guide';
import type { ReviewPresentedFrameReceipt, ReviewPresentedStatus } from './stage';
import { Magnet } from 'lucide-react';
import { ReviewLiveSeekIcon } from './live-seek-icon';
import { ReviewButton, reviewIconButtonClassName } from './controls';
import { resolveReviewTimelineSelection } from './timeline-batch-selection';
import { ReviewInspectorToolbarNavigation } from './review-toolbar';
import { ReviewSelectionActionsSurface } from './selection-actions';
import { SequenceControlsContext, useReviewSequenceControls } from './sequence-controls';
import { SequenceSoundSelection } from './sequence-audio';
import { hasDirectWaveform, useSequenceWaveforms } from './sequence-waveform';
import type { SequenceSound } from '../../features/video/review/montage/model';
import {
  reviewTimelineSelectionInterval,
  ReviewTimelinePointerCaptureContext,
} from './use-review-selection';
import { sequenceInspectorItem } from './sequence-clip-inspector';
import { ReviewTimelineFragment } from './selection-fragment';
import { useReviewWorkspaceColor } from './workspace-color';
import {
  useReviewInspectorNavigation,
  useReviewInspectorTrackNavigation,
  reviewTimelineInspectorCommands,
} from './inspector-navigation';
import { useReviewAudioWiring } from './voiceover-recording';
import {
  ReviewInspectorBinding,
  reviewInspectorContext,
  backupReview,
  flushReviewTextVoiceBuffers,
  leaveReviewInspector,
} from './inspector-binding';
import { useReviewProjectCommands } from './project-controls';
import { ReviewKeyboardHelp } from './keyboard-help';
import { usePresentationPreview } from './use-presentation-preview';
import { ReviewEditorPresentationDialog } from './presentation-preview-dialog';
import { useFragmentQuickPreview } from './use-fragment-quick-preview';
import { ReviewFragmentQuickPreviewDialog } from './fragment-quick-preview-dialog';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import type { ReviewPreviewRendererStatus } from './preview-presentation-state';
import { useReviewPreviewInspector } from './preview-inspector';
import {
  ReviewPreviewRendererContext,
  useReviewPreviewPreferences,
} from './use-preview-preferences';
import { useReviewMusicImport } from './music-import';
import { ReviewAudioLibraryDrawer } from './audio-library-drawer';
import { ReviewPanelResizeHandle, useReviewPanelLayout } from './panel-layout';
import { ReviewPreviewBinding, type ReviewPreviewInputs } from './preview-binding';
import type { ReviewStageBinding } from './stage-binding';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveFeatures,
  visibleReviewGraphics,
} from '../../features/video/review/advanced/effective';
import {
  isQuickEditSourceStyleFamilyInherited,
  projectQuickEditSourceStyles,
} from '../../features/video/review/advanced/source-style';
import { resolveReviewCursorFocusPath } from '../../features/video/review/advanced/cursor-focus-path';
import { buildReviewCameraTimeMap, buildReviewTimeMap } from '../../features/video/review/timeline';
import { resolveReviewOutputProfile } from '../../workflows/video-review/render-settings';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { ReviewAnnotationIssue } from './annotation-feedback';
import {
  ReviewIssue,
  ReviewFeedbackProvider,
  ReviewLoadStatus,
  reviewErrorMessage,
  reviewPlaybackFailureMessage,
} from './feedback';
import { ReviewDialog } from './review-dialog';
import { ReviewHistoryControls } from './timeline-chrome';
import { ReviewEditHistory } from './edit-history';
import { reviewSelectionLabel, createReviewInspectorEditCommands } from './selected-properties';
import {
  useContext,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type CSSProperties,
  type RefObject,
  type ReactNode,
} from 'react';
import { translate, useAppLocale, usePageLocaleMetadata } from '../../platform/i18n';
import { useReviewWaveforms } from './audio-waveform';
import { ReviewTimelineBinding } from './timeline-binding';
import {
  useLoadedReview,
  useReviewSessionSaveStatus,
  type LoadedReview,
  type WorkspaceOnlyReview,
} from './use-session';
import { AiVoiceoverPanel } from './ai-voiceover-panel';
import { sequenceAudioTrack } from './use-sequence-audio';
import { ReviewVoiceoverLayer } from './voiceover-panel';
import { useReviewEditorState } from './use-editor-state';
import { ReviewProjectSoundProvider } from './project-sound';
import { ReviewModeChoice } from './mode-choice';
import type {
  QuickEditAdvancedState,
  QuickEditTrack,
  ReviewTimelineTrack,
} from '../../features/video/review/advanced/types';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import type {
  ReviewTransitionSettings,
  ReviewAnnotation,
  ReviewAnchor,
} from '../../features/video/review/types';

type ReviewHistoryControlsSnapshot = {
  locale: ReturnType<typeof useAppLocale>;
  busy: boolean;
  cursor: number;
  length: number;
  autosaveBusy: boolean;
};

function sameHistoryControlsSnapshot(
  first: ReviewHistoryControlsSnapshot,
  second: ReviewHistoryControlsSnapshot
): boolean {
  return (
    first.locale === second.locale &&
    first.busy === second.busy &&
    first.cursor === second.cursor &&
    first.length === second.length &&
    first.autosaveBusy === second.autosaveBusy
  );
}

/** Isolates toolbar history and autosave status updates from full timeline subtree rerenders. */
function createHistoryControlsStore(initial: ReviewHistoryControlsSnapshot) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish(next: ReviewHistoryControlsSnapshot) {
      if (sameHistoryControlsSnapshot(current, next)) return;
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

/** History and autosave controls subscribe independently so save transitions do not rerender lanes. */
const ReviewHistoryControlBinding = memo(function ReviewHistoryControlBinding({
  session,
  store,
  readState,
}: {
  session: LoadedReview['session'];
  store: ReturnType<typeof createHistoryControlsStore>;
  readState: () => ReturnType<typeof useReviewEditorState>;
}) {
  const current = useSyncExternalStore(store.subscribe, store.read, store.read);
  const saveStatus = useReviewSessionSaveStatus(session);
  return (
    <ReviewHistoryControls
      busy={current.busy}
      cursor={current.cursor}
      length={current.length}
      onHistory={(direction) => readState().moveHistory(direction)}
      autosave={{
        enabled: saveStatus.autosaveEnabled,
        error: saveStatus.error,
        errorMessage: saveStatus.error ? reviewErrorMessage(saveStatus.error) : null,
        dirty: saveStatus.dirty,
        saving: saveStatus.saving,
        busy: current.autosaveBusy,
        onChange: (enabled) => {
          const latest = readState();
          latest.beforeAction(() => latest.session.setAutosaveEnabled(enabled));
        },
        onRetry: () => {
          const latest = readState();
          void latest.run(latest.retryAdvanced);
        },
        onReload: async () => {
          const latest = readState();
          await latest.runComposer(async () => {
            await latest.composer.reload();
            latest.annotationEffects.cancelGesture();
            latest.discardPendingKeyPress();
            latest.resetAdvanced();
          });
        },
      }}
    />
  );
});

type ReviewEditorProps = {
  onJoinPreview?: ((slot: 'intro' | 'outro', target?: 'fade' | 'join') => void) | undefined;
  resource: LoadedReview;
  onBack(): void;
  onClose(): void;
  onProjectCreated(aggregateId: string, sourceMediaId: string, sourceId?: string): void;
  onProjectDuplicated?: ((aggregateId: string, name: string) => Promise<void> | void) | undefined;
  onConnectedDuplicate?: (() => Promise<void>) | undefined;
  openedCopyName?: string | undefined;
};

/** One immutable editor projection drives the disposable seam preview workflow. */
function useEditorPresentationPreview(
  resource: LoadedReview,
  state: ReturnType<typeof useReviewEditorState>,
  preferences: ReturnType<typeof useReviewPreviewPreferences>['preferences']
) {
  const { editing, snapshot, advanced } = state;
  const montage = useSequenceExecution();
  const previewInput = useMemo(
    () =>
      editing.exporter.index && !('url' in resource.file)
        ? {
            file: resource.file,
            ...(montage ? { montage } : {}),
            index: editing.exporter.index,
            edits: resolveQuickEditEffectiveEdits(snapshot.document.edits, advanced.ui.mode),
            advanced,
            readMasterGain: state.master.getGain,
            readPeakDips: state.master.getPeakDips,
            fragmentOffset: 0,
            renderSettings: editing.exporter.renderSettings,
            comments: [],
            clickCues: state.clickCues,
            keyCues: state.keyCues,
            readProjectAsset: resolveReviewAssetBytes,
            effectSnapshots: snapshot.snapshot.workspace.effectSnapshots ?? [],
          }
        : null,
    [
      resource.file,
      montage,
      editing.exporter.index,
      snapshot.document,
      snapshot.snapshot.workspace.effectSnapshots,
      advanced,
      state.master,
      editing.exporter.renderSettings,
      state.clickCues,
      state.keyCues,
    ]
  );
  return usePresentationPreview(previewInput, preferences, state.pause);
}

/** Keep text visibility on the same caption writer as the scene inspector. */
function reviewTimelineTextCommands(readState: () => ReturnType<typeof useReviewEditorState>) {
  return {
    text: readState().text,
    onToggleCaptions: () => {
      const state = readState();
      state.setCaptions({ ...state.text.captions, enabled: !state.text.captions.enabled });
    },
  };
}

function sameTimelineVisualAnchor(
  first: NonNullable<
    QuickEditAdvancedState['annotationEffects']
  >['instances'][number]['visualAnchor'],
  second: NonNullable<
    QuickEditAdvancedState['annotationEffects']
  >['instances'][number]['visualAnchor']
): boolean {
  if (first === second) return true;
  if (!first || !second || first.length !== second.length) return false;
  for (let index = 0; index < first.length; index++) {
    const a = first[index]!;
    const b = second[index]!;
    if (
      a.start !== b.start ||
      a.end !== b.end ||
      a.offset !== b.offset ||
      a.rate !== b.rate ||
      a.freezeId !== b.freezeId ||
      a.sourceTime !== b.sourceTime
    )
      return false;
  }
  return true;
}

/** Compares only the annotation-lane fields that affect timeline geometry, labels, or order. */
function sameTimelineAnnotationEffects(
  previous: QuickEditAdvancedState['annotationEffects'],
  next: QuickEditAdvancedState['annotationEffects']
): boolean {
  if (previous === next) return true;
  if (!previous || !next) return false;
  if (previous.enabled !== next.enabled) return false;
  if (previous.graphicGroups !== next.graphicGroups) {
    if (previous.graphicGroups?.length !== next.graphicGroups?.length) return false;
    for (const [index, a] of (previous.graphicGroups ?? []).entries()) {
      const b = next.graphicGroups![index]!;
      if (
        a.id !== b.id ||
        a.name !== b.name ||
        a.members.length !== b.members.length ||
        a.members.some((id, member) => id !== b.members[member])
      )
        return false;
    }
  }
  if (previous.instances.length !== next.instances.length) return false;
  for (let index = 0; index < previous.instances.length; index++) {
    const a = previous.instances[index]!;
    const b = next.instances[index]!;
    if (a === b) continue;
    if (
      a.id !== b.id ||
      a.snapshotId !== b.snapshotId ||
      a.enabled !== b.enabled ||
      a.order !== b.order ||
      a.start !== b.start ||
      a.end !== b.end ||
      a.timeDomain !== b.timeDomain ||
      !sameTimelineVisualAnchor(a.visualAnchor, b.visualAnchor)
    )
      return false;
  }
  if (previous.shapeClips !== next.shapeClips) {
    if (previous.shapeClips?.length !== next.shapeClips?.length) return false;
    for (const [index, a] of (previous.shapeClips ?? []).entries()) {
      const b = next.shapeClips![index]!;
      if (a.kind !== b.kind || (a.sourceX === undefined) !== (b.sourceX === undefined))
        return false;
      if (
        a !== b &&
        (a.id !== b.id ||
          a.enabled !== b.enabled ||
          a.order !== b.order ||
          a.start !== b.start ||
          a.end !== b.end ||
          !sameTimelineVisualAnchor(a.visualAnchor, b.visualAnchor))
      )
        return false;
    }
  }
  const prevText = previous.textClips;
  const nextText = next.textClips;
  if (prevText === nextText) return true;
  if ((prevText?.length ?? 0) !== (nextText?.length ?? 0)) return false;
  if (prevText && nextText) {
    for (let index = 0; index < prevText.length; index++) {
      const a = prevText[index]!;
      const b = nextText[index]!;
      if (a === b) continue;
      if (
        a.id !== b.id ||
        a.enabled !== b.enabled ||
        a.order !== b.order ||
        a.text !== b.text ||
        a.start !== b.start ||
        a.end !== b.end ||
        !sameTimelineVisualAnchor(a.visualAnchor, b.visualAnchor)
      )
        return false;
    }
  }
  return true;
}

/** Retains unchanged effect snapshot arrays across cloned workspace commits. */
function sameTimelineEffectSnapshots(
  previous: ReviewTimelineBindingProps['effectSnapshots'],
  next: ReviewTimelineBindingProps['effectSnapshots']
): boolean {
  if (previous === next) return true;
  if (!previous || !next || previous.length !== next.length) return false;
  for (let index = 0; index < previous.length; index++) {
    const a = previous[index]!;
    const b = next[index]!;
    if (a === b) continue;
    if (
      a.id !== b.id ||
      a.sha256 !== b.sha256 ||
      a.documentId !== b.documentId ||
      a.kind !== b.kind ||
      a.schemaVersion !== b.schemaVersion ||
      a.retainedByteLength !== b.retainedByteLength ||
      a.source !== b.source
    )
      return false;
  }
  return true;
}

function sameOwnFields<T extends object>(
  previous: T,
  next: T,
  compareKey?: (key: string) => boolean | undefined
): boolean {
  if (previous === next) return true;
  const prevKeys = Object.keys(previous);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) return false;
  for (const key of nextKeys) {
    const custom = compareKey?.(key);
    if (custom !== undefined) {
      if (!custom) return false;
      continue;
    }
    if (!Object.is(Reflect.get(previous, key), Reflect.get(next, key))) return false;
  }
  return true;
}

/** Retains the previous advanced projection when only geometry-independent annotation controls changed. */
function retainTimelineAdvanced(
  previous: QuickEditAdvancedState | null,
  next: QuickEditAdvancedState
): QuickEditAdvancedState {
  if (!previous) return next;
  return sameOwnFields(previous, next, (key) =>
    key === 'annotationEffects'
      ? sameTimelineAnnotationEffects(previous.annotationEffects, next.annotationEffects)
      : undefined
  )
    ? previous
    : next;
}

/** Retains the previous advanced projection when only unrelated lane visibility flags changed. */
function retainInspectorAdvanced(
  previous: QuickEditAdvancedState | null,
  next: QuickEditAdvancedState,
  inspectorTrack: QuickEditTrack
): QuickEditAdvancedState {
  if (!previous) return next;
  if (previous === next) return previous;
  if (!sameOwnFields(previous, next, (key) => (key === 'ui' ? true : undefined))) return next;
  if (
    !sameOwnFields(previous.ui, next.ui, (key) =>
      key === 'tracks' || key === 'outputVisibility' ? true : undefined
    )
  ) {
    return next;
  }
  if (
    inspectorTrack !== 'source' &&
    Reflect.get(previous.ui.tracks, inspectorTrack) !== Reflect.get(next.ui.tracks, inspectorTrack)
  )
    return next;
  if (
    reviewTrackOutputVisible(previous, inspectorTrack) !==
    reviewTrackOutputVisible(next, inspectorTrack)
  )
    return next;
  return previous;
}

type ReviewInspectorBindingProps = ComponentProps<typeof ReviewInspectorBinding>;
type ReviewInspectorHostProps = {
  latest: RefObject<ReviewInspectorBindingProps>;
  backLabel: ReviewInspectorBindingProps['backLabel'];
  inspectorTrack: NonNullable<ReviewInspectorBindingProps['inspectorTrack']>;
  trackView: ReviewInspectorBindingProps['trackView'];
  recording: boolean;
  recordingLayer: ReviewInspectorBindingProps['recording'];
  preview: ReviewInspectorBindingProps['preview'];
  editHistory: ReviewInspectorBindingProps['editHistory'];
  navigationShown: ReviewInspectorBindingProps['navigation']['shown'];
  navigationContext: ReviewInspectorBindingProps['navigation']['context'];
  navigationRecordingShown: ReviewInspectorBindingProps['navigation']['recordingShown'];
  panelsEnabled: boolean;
  inspectorResizeSize: number;
  inspectorResizeMin: number;
  inspectorResizeMax: number;
  fullHeight: boolean;
  resource: ReviewInspectorBindingProps['resource'];
  document: ReviewInspectorBindingProps['model']['document'];
  workspaceProject: ReviewInspectorBindingProps['model']['workspace']['project'];
  aggregateId: string;
  sourceAssetId: string;
  effectSnapshots: ReviewInspectorBindingProps['model']['workspace']['effectSnapshots'];
  advanced: QuickEditAdvancedState;
  scene: ReviewInspectorBindingProps['model']['scene'];
  activeSelection: ReviewInspectorBindingProps['model']['activeSelection'];
  pendingKeyPress: ReviewInspectorBindingProps['model']['pendingKeyPress'];
  selection: ReviewInspectorBindingProps['model']['selection'];
  playbackRange: ReviewInspectorBindingProps['model']['playbackRange'];
  selected: ReviewInspectorBindingProps['model']['selected'];
  busy: boolean;
  playing: boolean;
  cursorFocusPath: ReviewInspectorBindingProps['model']['cursorFocusPath'];
  cursorFocusKeys: ReviewInspectorBindingProps['model']['cursorFocusKeys'];
  historyInitialLoading: boolean;
  historyFailed: boolean;
  historyIncomplete: boolean;
  cursorHistoryCapability: NonNullable<
    ReviewInspectorBindingProps['model']['cursorHistory']
  >['capability'];
  projectedMarkers: ReviewInspectorBindingProps['model']['projected']['markers'];
  captureCapabilities: ReviewInspectorBindingProps['model']['projected']['captureCapabilities'];
  segments: ReviewInspectorBindingProps['model']['segments'];
  resultDuration: number;
  annotationEffectsLane: ReviewInspectorBindingProps['editors']['annotationEffects']['lane'];
  annotationEffectsPreviewLane: ReviewInspectorBindingProps['editors']['annotationEffects']['previewLane'];
  canvasGraphicsActive: boolean;
  annotationEffectsPending: boolean;
  annotationEffectsGestureId: ReviewInspectorBindingProps['editors']['annotationEffects']['gestureId'];
  annotationEffectsPlacementGestureActive: boolean;
  cursorMotionEnabled: boolean;
  cursorMotionPointId: ReviewInspectorBindingProps['editors']['cursorMotion']['pointId'];
  textSelectedId: ReviewInspectorBindingProps['editors']['text']['selectedId'];
  zoomSelection: ReviewInspectorBindingProps['editors']['zoom']['selection'];
  zoomSelectedKeyId: ReviewInspectorBindingProps['editors']['zoom']['selectedKeyId'];
  zoomLinkSelection: ReviewInspectorBindingProps['editors']['zoom']['linkSelection'];
  zoomDrawing: boolean;
  zoomInsertionType: ReviewInspectorBindingProps['editors']['zoom']['insertionType'];
  zoomSpatialTool: ReviewInspectorBindingProps['editors']['zoom']['spatialTool'];
  zoomSpatialAxis: ReviewInspectorBindingProps['editors']['zoom']['spatialAxis'];
  webcamCamera: ReviewInspectorBindingProps['editors']['webcam']['camera'];
  webcamPending: boolean;
  webcamFailed: boolean;
  webcamResourceAttempt: number;
  webcamSelection: ReviewInspectorBindingProps['editors']['webcam']['selection'];
  webcamPlacement: ReviewInspectorBindingProps['editors']['webcam']['placement'];
  watermarkSettings: ReviewInspectorBindingProps['editors']['watermark']['settings'];
  watermarkPending: boolean;
  watermarkError: ReviewInspectorBindingProps['editors']['watermark']['error'];
  watermarkImagePreviewUrl: ReviewInspectorBindingProps['editors']['watermark']['imagePreviewUrl'];
  watermarkRetryGeneration: number;
  presentationSettings: ReviewInspectorBindingProps['editors']['presentation']['settings'];
  presentationPending: boolean;
  presentationPicker: ReviewInspectorBindingProps['editors']['presentation']['picker'];
  presentationError: ReviewInspectorBindingProps['editors']['presentation']['error'];
  backgroundImportPending: boolean;
  backgroundImportFailed: boolean;
  sourceStylesSelectedId: NonNullable<
    ReviewInspectorBindingProps['editors']['sourceStyles']
  >['selectedId'];
  sourceStylesBackgroundPreview: NonNullable<
    ReviewInspectorBindingProps['editors']['sourceStyles']
  >['backgroundPreview'];
  composerAnnotation: ReviewInspectorBindingProps['editors']['composer']['annotation'];
  composerBefore: ReviewInspectorBindingProps['editors']['composer']['before'];
  composerFinishing: boolean;
  composerFocusVersion: number;
  composerSwitchRefusal: boolean;
  editingSelected: ReviewInspectorBindingProps['editors']['editing']['selected'];
  editingMode: ReturnType<typeof useReviewEditorState>['editing']['mode'];
  exporterIndex: ReviewInspectorBindingProps['output']['index'];
  exporterPhase: ReviewInspectorBindingProps['output']['phase'];
  exporterResult: ReviewInspectorBindingProps['output']['result'];
  exporterProgress: number;
  exporterFailed: boolean;
  exporterFailureDetail: string | null;
  exporterCompletion: ReturnType<typeof useReviewEditorState>['editing']['exporter']['completion'];
  exporterBlocked: ReturnType<typeof useReviewEditorState>['editing']['exporter']['blocked'];
  exporterCheckingCodecs: boolean;
  exporterSizeEstimate: ReturnType<
    typeof useReviewEditorState
  >['editing']['exporter']['sizeEstimate'];
  exporterRenderSettings: ReturnType<
    typeof useReviewEditorState
  >['editing']['exporter']['renderSettings'];
  exporterPresentationDuration: ReviewInspectorBindingProps['output']['presentationDuration'];
  exporterHasBookends: boolean;
  audioAssets: ReviewInspectorBindingProps['audio']['assets'];
  audioSelected: ReviewInspectorBindingProps['audio']['selected'];
  audioSelectedOriginal: ReviewInspectorBindingProps['audio']['selectedOriginal'];
  audioOriginalTool: boolean;
  effectiveEdits: readonly import('../../features/video/review/types').ReviewEdit[];
};

/** Keeps unrelated lane visibility toggles from rerendering the mounted inspector subtree. */
const ReviewInspectorHost = memo(function ReviewInspectorHost(props: ReviewInspectorHostProps) {
  return <ReviewInspectorBinding {...props.latest.current} />;
});

type ReviewPreviewBindingProps = ComponentProps<typeof ReviewPreviewBinding>;
type ReviewPreviewHostProps = {
  latest: RefObject<ReviewPreviewBindingProps>;
  locale: ReturnType<typeof useAppLocale>;
  scene: ReviewPreviewBindingProps['scene'];
  request: ReviewPreviewBindingProps['request'];
  commands: ReviewPreviewBindingProps['commands'];
  annotationMagnetEnabled: boolean;
  liveSeekHost: ReturnType<typeof useReviewLiveSeek>['host'];
  liveSeekSubscribeVisible: ReturnType<typeof useReviewLiveSeek>['subscribeVisible'];
  liveSeekReadVisible: ReturnType<typeof useReviewLiveSeek>['readVisible'];
  cutTransitionPreview: ReviewPreviewBindingProps['cutTransitionPreview'];
  previewPreferences: ReviewPreviewBindingProps['previewPreferences'];
  sceneActive: boolean;
  watermarkEditingAvailability: ReviewPreviewBindingProps['watermarkEditingAvailability'];
  time: number;
  sceneOutputTime: number;
  overlaysAdvanced: boolean;
  selection: ReviewPreviewBindingProps['overlays']['selection'];
  displayRegion: ReviewPreviewBindingProps['overlays']['region'];
  hoveredAnnotation: ReviewPreviewBindingProps['overlays']['hoveredAnnotation'];
  selectedAnnotation: ReviewPreviewBindingProps['overlays']['selectedAnnotation'];
  composerAnnotation: ReviewPreviewBindingProps['overlays']['annotation'];
  zoomSelection: ReviewInspectorBindingProps['editors']['zoom']['selection'];
  zoomSelectedKeyId: ReviewInspectorBindingProps['editors']['zoom']['selectedKeyId'];
  zoomSpatialTool: ReviewPreviewBindingProps['overlays']['zoom']['spatialTool'];
  zoomSpatialAxis: ReviewPreviewBindingProps['overlays']['zoom']['spatialAxis'];
  authoredZoom: ReviewPreviewBindingProps['overlays']['authoredZoom'];
  cursorPath: ReviewPreviewBindingProps['overlays']['cursorPath'];
  cursorFocusKeys: ReviewPreviewBindingProps['overlays']['cursorFocusKeys'];
  cursorMotionSelected: ReturnType<typeof useReviewEditorState>['cursorMotion']['selected'];
  cursorMotionPointId: ReviewInspectorBindingProps['editors']['cursorMotion']['pointId'];
  hasCursorMotionOverlay: boolean;
  cursorFollow: boolean;
  cursorMotionEnabled: boolean;
  annotationEditingEnabled: boolean;
  mouseTrackLocked: boolean;
  annotationEffectsLane: ReviewInspectorBindingProps['editors']['annotationEffects']['lane'];
  annotationEffectsPreviewLane: ReviewInspectorBindingProps['editors']['annotationEffects']['previewLane'];
  annotationEffectsGestureId: ReviewInspectorBindingProps['editors']['annotationEffects']['gestureId'];
  annotationEffectsPlacementGestureActive: boolean;
  annotationSnapshots: ReviewInspectorBindingProps['model']['workspace']['effectSnapshots'];
  webcamPlacement: ReviewPreviewBindingProps['overlays']['webcamEditor']['placement'];
  webcamResourceAttempt: number;
  webcamSelection: ReviewPreviewBindingProps['overlays']['webcamEditor']['selection'];
  webcamTime: number;
  webcamSourceTime: number;
  watermarkPending: boolean;
  watermarkRetryGeneration: number;
  busy: boolean;
  playing: boolean;
  recovering: boolean;
  preparingPlayback: boolean;
  exporting: boolean;
  historyFailed: boolean;
  historyInitialLoading: boolean;
  historyIncomplete: boolean;
  webcamFailed: boolean;
  webcamPending: boolean;
  backgroundPending: boolean;
};

/** Keeps unrelated track and inspector switches from rerendering the mounted preview subtree. */
const ReviewPreviewHost = memo(function ReviewPreviewHost(props: ReviewPreviewHostProps) {
  return <ReviewPreviewBinding {...props.latest.current} />;
});

type ReviewTimelineBindingProps = ComponentProps<typeof ReviewTimelineBinding>;
type ReviewTimelineHostProps = {
  latest: RefObject<ReviewTimelineBindingProps>;
  sequenceSelection: ReviewTimelineBindingProps['sequenceSelection'];
  sequence: ReviewTimelineBindingProps['sequence'];
  locale: ReturnType<typeof useAppLocale>;
  commands: ReviewTimelineBindingProps['commands'];
  cursorArchiveAvailable: ReviewTimelineBindingProps['cursorArchiveAvailable'];
  navigationRevision: ReviewTimelineBindingProps['navigationRevision'];
  annotationSourceId: ReviewTimelineBindingProps['annotationSourceId'];
  annotationToolCancellation: ReviewTimelineBindingProps['annotationToolCancellation'];
  effectSnapshots: ReviewTimelineBindingProps['effectSnapshots'];
  fillHeight: boolean;
  playbackRange: ReviewTimelineBindingProps['playbackRange'];
  noteRangeSelection: boolean;
  zoomAnchor: ReviewTimelineBindingProps['zoomAnchor'];
  authoredSelectionDisplay: ReviewTimelineBindingProps['authoredSelectionDisplay'];
  edits: ReviewTimelineBindingProps['edits'];
  annotations: ReviewTimelineBindingProps['annotations'];
  selectedAnnotationId: string | null;
  hoveredAnnotation: ReviewTimelineBindingProps['hoveredAnnotation'];
  sourceDuration: number;
  sourceWidth: number | undefined;
  sourceHeight: number | undefined;
  busy: boolean;
  composerBusy: boolean;
  selection: ReviewTimelineBindingProps['selection'];
  activeSelection: ReturnType<typeof useReviewEditorState>['activeSelection'];
  advanced: ReviewTimelineBindingProps['advanced'];
  resultDuration: number;
  outputTime: number | null;
  time: number;
  playing: boolean;
  markers: ReviewTimelineBindingProps['markers'];
  captureCapabilities: ReviewTimelineBindingProps['captureCapabilities'];
  cursorFocusKeys: ReviewTimelineBindingProps['cursorFocusKeys'];
  waveforms: ReviewTimelineBindingProps['waveforms'];
  exportActive: boolean;
  commentsActive: boolean;
  canBackup: boolean;
  canNewProject: boolean;
  manualSaveEnabled: boolean;
  liveSeekEnabled: boolean;
  liveSeekAvailable: boolean;
  editingMode: ReturnType<typeof useReviewEditorState>['editing']['mode'];
  editingCutting: boolean;
  editingRate: ReturnType<typeof useReviewEditorState>['editing']['rate'];
  editingAudio: ReturnType<typeof useReviewEditorState>['editing']['audio'];
  editingFreezing: boolean;
  editingSelected: ReturnType<typeof useReviewEditorState>['editing']['selected'];
  exporterIndex: ReturnType<typeof useReviewEditorState>['editing']['exporter']['index'];
  exporterPhase: ReturnType<typeof useReviewEditorState>['editing']['exporter']['phase'];
  audioAssets: ReturnType<typeof useReviewEditorState>['audio']['assets'];
  audioOriginalTool: boolean;
  audioOriginalRangeSelected: boolean;
  zoomDrawing: boolean;
  zoomInsertionType: ReturnType<typeof useReviewEditorState>['zoom']['insertionType'];
  sourceStylesCanAdd: boolean;
  sourceStylesAddHint: string | undefined;
  annotationEffectsLane: ReturnType<typeof useReviewEditorState>['annotationEffects']['lane'];
  canvasGraphicsActive: boolean;
  annotationEffectsPending: boolean;
  interactionPendingKeyPress: ReturnType<
    typeof useReviewEditorState
  >['interactionEditor']['pendingKeyPress'];
  interactionHasInsertionRange: boolean;
  cursorMotionEnabled: boolean;
  cursorMotionCanAdd: boolean;
  cursorMotionCanAddPoint: boolean;
  webcamAvailable: boolean;
  webcamHasCamera: boolean;
  webcamPending: boolean;
  webcamFailed: boolean;
  webcamAuthoredPositions: ReturnType<typeof useReviewEditorState>['webcam']['authoredPositions'];
  webcamAuthoredHiddenRanges: ReturnType<
    typeof useReviewEditorState
  >['webcam']['authoredHiddenRanges'];
  webcamHasHideRange: boolean;
};

const emptyTaskList: readonly ReviewAnnotation[] = [];
// Only the ruler needs unselected task updates. The full surface also reads
// selected ranges, and maps task times when a freeze changes the display clock.
function ReviewTimelineFeed({
  editTask,
  fixedCommentIds,
  lockedTaskIds,
  ...props
}: ReviewTimelineHostProps & {
  editTask: EditTask;
  fixedCommentIds: ReadonlySet<string>;
  lockedTaskIds: ReadonlySet<string>;
}) {
  const direct =
    !props.selectedAnnotationId && !props.edits?.some((edit) => edit.kind === 'freeze');
  const feed = useMemo(
    () => ({
      annotations: direct ? props.annotations : undefined,
      sourceNotes: direct ? undefined : props.annotations,
      commands: props.commands,
      fixedCommentIds,
      lockedTaskIds,
      editTask,
    }),
    [direct, props.annotations, props.commands, fixedCommentIds, lockedTaskIds, editTask]
  );
  return (
    <TaskRailContext.Provider value={feed}>
      <ReviewTimelineHost {...props} annotations={direct ? emptyTaskList : props.annotations} />
    </TaskRailContext.Provider>
  );
}

/** Keeps pure inspector navigation from rerendering the mounted timeline subtree. */
const ReviewTimelineHost = memo(
  function ReviewTimelineHost(props: ReviewTimelineHostProps) {
    return <ReviewTimelineBinding {...props.latest.current} />;
  },
  (previous, next) =>
    sameOwnFields(previous, next, (key) => {
      if (key !== 'sequenceSelection' || !previous.sequenceSelection || !next.sequenceSelection)
        return undefined;
      return sameOwnFields(previous.sequenceSelection, next.sequenceSelection);
    })
);

type CutTransitionPreview = { editId: string; transition: ReviewTransitionSettings };

/** Transient cut-transition handle drag store; only live inspector and preview subscribe. */
function createCutTransitionPreviewStore() {
  let current: CutTransitionPreview | null = null;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next: CutTransitionPreview | null) {
      if (
        current === next ||
        (current &&
          next &&
          current.editId === next.editId &&
          current.transition.type === next.transition.type &&
          current.transition.before === next.transition.before &&
          current.transition.after === next.transition.after)
      )
        return;
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

/** Isolates advisory hover visibility updates from ReviewEditor commits. */
const ReviewLiveSeekOverlay = memo(function ReviewLiveSeekOverlay({
  host,
  subscribeVisible,
  readVisible,
}: Pick<ReturnType<typeof useReviewLiveSeek>, 'host' | 'subscribeVisible' | 'readVisible'>) {
  const visible = useSyncExternalStore(subscribeVisible, readVisible);
  return (
    <div
      ref={host}
      hidden={!visible}
      data-ui="gallery.videoReview.liveSeekFrame"
      className="pointer-events-none absolute inset-0 z-30 h-full w-full"
    />
  );
});

/** Localize prepared window choices without adding scene/export policy to the workspace shell. */
function ReviewEditor(props: ReviewEditorProps) {
  const buffer = useReviewUiBuffer();
  const [preview, setPreview] = useState<SequencePaintPreview>();
  const { resource, montage } = useSequenceResource(props.resource, buffer[0]?.value.ui, preview);
  return (
    <ReviewSequenceContext.Provider value={montage}>
      <ReviewUiBufferContext.Provider value={buffer}>
        <ReviewSequencePaint.Provider value={setPreview}>
          <SequenceWindowProvider>
            <ReviewEditorContent {...props} resource={resource} />
          </SequenceWindowProvider>
        </ReviewSequencePaint.Provider>
      </ReviewUiBufferContext.Provider>
    </ReviewSequenceContext.Provider>
  );
}

function ReviewEditorContent({
  resource,
  onBack,
  onClose,
  onJoinPreview,
  onProjectCreated,
  onProjectDuplicated,
  onConnectedDuplicate,
  openedCopyName,
}: ReviewEditorProps) {
  const locale = useAppLocale();
  const previewPreferences = useReviewPreviewPreferences();
  const [previewRendererStatus, setPreviewRendererStatus] =
    useState<ReviewPreviewRendererStatus | null>(null);
  const [cutTransitionPreview] = useState(createCutTransitionPreviewStore);
  const hostAgent = useMemo(
    () => (resource.review ? null : createReviewAgent(resource.session)),
    [resource.review, resource.session]
  );
  const reviewAgent = resource.review ?? hostAgent!;
  const state = useReviewEditorState(
    resource,
    previewPreferences.preferences.renderer === 'gpu' &&
      previewRendererStatus?.decodedSourceIdentity === resource.url,
    reviewAgent
  );
  const { openResult, managed, bindAgent } = useContext(ReviewHostContext);
  const downloadBackup = useContext(ReviewBackupContext);
  const managedSession = useRef<LoadedReview['session'] | null>(null);
  useEffect(() => {
    if (!managed || managedSession.current === resource.session) return;
    managedSession.current = resource.session;
    if (state.advanced.ui.modeSelectionPending || state.advanced.ui.mode !== 'advanced')
      state.setMode('advanced');
  });
  const connection = useSyncExternalStore(reviewAgent.subscribe, reviewAgent.getSnapshot);
  const agentAvailable = useRef<() => boolean>(() => false);
  const agentContext = useRef({
    resource,
    exporter: state.editing.exporter,
    audioAssets: state.audio.assets,
  });
  useLayoutEffect(() => {
    if (!resource.editing && !bindAgent) return;
    resource.editing?.(
      Boolean(
        state.annotationEffects.gestureId ||
        state.advancedState.backgroundPreview ||
        state.hasActiveTimelinePointer() ||
        state.readPendingKeyPress()
      )
    );
    agentContext.current = {
      resource,
      exporter: state.editing.exporter,
      audioAssets: state.audio.assets,
    };
    agentAvailable.current = () =>
      !state.busy &&
      !state.playing &&
      !state.hasActiveTimelinePointer() &&
      !state.advancedState.pending &&
      !state.advancedState.backgroundPreview &&
      !state.annotationEffects.hasPending() &&
      !state.annotationEffects.gestureId &&
      !state.composer.getCurrent().annotation &&
      !state.readPendingKeyPress() &&
      state.editing.exporter.phase === 'idle' &&
      !state.editing.exporter.previewActive;
  });
  useLayoutEffect(() => {
    if (!bindAgent || !hostAgent) return;
    return bindAgent(
      resource.session,
      () => agentAvailable.current(),
      () => agentContext.current,
      hostAgent
    );
  }, [resource.session, hostAgent, bindAgent]);
  const interruptParameterPlayback = (target: EventTarget | null) => {
    if (target instanceof Element && target.closest('.review-inbox')) return;
    if (
      !(target instanceof Element) ||
      !target.closest('[data-ui="gallery.videoReview.inspector"]') ||
      !target.closest(
        'input,textarea,select,[role="slider"],[role="spinbutton"],[role="combobox"],[contenteditable="true"]'
      )
    )
      return;
    const mode = state.transport.getStatusSnapshot().mode;
    if (mode !== 'playing' && mode !== 'preparing' && mode !== 'recovering') return;
    const context = state.commands.capture();
    if (context) state.commands.admit(context, () => {});
  };
  const [templateDraft, setTemplateDraft] = useState<TemplatePreview | null>(null);
  const draft = templateDraft?.basis === state.snapshot.document ? templateDraft : null;
  const templateScene = useMemo(() => {
    if (!draft) return null;
    const advanced = templatePreviewState(state.advanced, draft);
    const features = resolveQuickEditEffectiveState(advanced, {
      facts: state.cameraTelemetry,
      source: resource.source,
    });
    if (state.eventSequence)
      features.cursorMotions = canvasCursorMotions(state.eventSequence, features.cursorMotions);
    return { advanced, features };
  }, [draft, state.advanced, state.cameraTelemetry, state.eventSequence, resource.source]);
  const previewInputs = useReviewPreviewInputs(
    resource,
    templateScene
      ? {
          ...state,
          ...templateScene,
          annotationEffects: {
            ...state.annotationEffects,
            previewLane: templateScene.advanced.annotationEffects,
          },
          watermark: {
            ...state.watermark,
            settings: templateScene.advanced.watermark ?? state.watermark.settings,
          },
        }
      : state
  );
  const visualBase = useSequenceVisualPreview(
    state.advancedState.pendingZoom,
    state.advancedState.pendingGraphics,
    state.advancedState.pendingFocusOwners,
    state.actionPreview
  );
  const visualPreview = useMemo(
    () => previewTemplateSequence(visualBase, draft),
    [visualBase, draft]
  );
  const monitor = usePreviewMonitor(
    visualPreview,
    state.sequenceSelection.trackId,
    state.advanced.ui.mode === 'advanced',
    state.snapshot.document.advancedContent
  );
  const layerHistory = !!useSequenceExecution()?.layerContext;
  const recordingHistorySource = useMemo(
    () =>
      !layerHistory && resource.historyProject && resource.telemetry
        ? {
            sourceIdentity: resource.url,
            project: resource.historyProject,
            telemetry: resource.telemetry,
            sourceDuration: resource.source.duration,
          }
        : null,
    [
      layerHistory,
      resource.url,
      resource.historyProject,
      resource.telemetry,
      resource.source.duration,
    ]
  );
  usePageLocaleMetadata(
    'videoEditor.app.documentTitle',
    state.snapshot.snapshot.workspace.project?.name ?? resource.filename
  );
  const editorReady = !state.advanced.ui.modeSelectionPending;
  const [fullHeight, setFullHeight] = useState(false);
  const panelsEnabled = state.advanced.ui.mode === 'advanced';
  const panels = useReviewPanelLayout(panelsEnabled, editorReady);
  const workspaceColor = useReviewWorkspaceColor(
    panels.container,
    state.advanced.ui.workspaceColors,
    state.setWorkspaceColor,
    editorReady
  );
  const previewSettings = useReviewPreviewInspector({
    preferences: previewPreferences,
    rendererStatus: previewRendererStatus,
    workspaceColor,
    readDiagnosticPosition: () => {
      const live = previewInputs.request.readPosition();
      return {
        ...(live.resultTime !== null ? { resultTime: live.resultTime } : {}),
        ...(live.source
          ? { sourceTime: live.source.sourceTime, sourceKind: live.source.kind }
          : {}),
      };
    },
    readDiagnosticClock: () => state.transport.readDiagnosticClock(),
  });
  useLayoutEffect(
    () =>
      state.transport.registerPlayStartObserver({
        active: () => previewSettings.diagnostics.readStatus() === 'recording',
        recordingId: () => previewSettings.diagnostics.readRecordingId(),
        record: (event) => previewSettings.diagnostics.playStart(event),
      }),
    [state.transport, previewSettings.diagnostics]
  );
  const annotationMagnetEnabled = state.advanced.ui.annotationMagnetEnabled !== false;
  const transportStatus = state.transport.getStatusSnapshot();
  const liveSeek = useReviewLiveSeek(
    resource,
    {
      actionPreview: state.actionPreview,
      advanced: state.advanced,
      source: state.source,
      resultTime: transportStatus.position.resultTime,
      transport: {
        navigationRevision: transportStatus.navigationRevision,
        mapRevision: transportStatus.position.mapRevision,
        sourceTime: transportStatus.position.source?.sourceTime ?? null,
      },
      snapshot: state.snapshot,
      exporter: state.exporter,
      keyCues: state.keyCues,
      clickCues: state.clickCues,
    },
    previewPreferences.preferences,
    previewSettings.raster,
    !!monitor.controls?.view ||
      state.playing ||
      state.nonResizeBusy ||
      state.editing.exporter.phase !== 'idle' ||
      !editorReady ||
      transportStatus.mode === 'failed',
    {
      enabled: state.advanced.ui.liveSeekEnabled !== false,
      onChange: (liveSeekEnabled) => state.setTimelinePreferences({ liveSeekEnabled }),
    },
    state.resizeActionBusy
  );
  const reportHoverPresentedTime = liveSeek.onPresentedTime;
  const onLiveSeekPresented = useCallback(
    (identity: string, time: number, receipt?: ReviewPresentedFrameReceipt) => {
      if (identity === resource.url) reportHoverPresentedTime(time, receipt);
    },
    [resource.url, reportHoverPresentedTime]
  );
  const reportHoverPresentationStatus = liveSeek.onPresentationStatus;
  const onLiveSeekPresentationStatus = useCallback(
    (identity: string, status: ReviewPresentedStatus) => {
      if (identity === resource.url) reportHoverPresentationStatus(status, identity);
    },
    [resource.url, reportHoverPresentationStatus]
  );
  const { onImportAudioFile, onPrepareImportAudioFile, voiceover } = useReviewAudioWiring(state);
  const navigationState = useReviewEditorNavigation(state, voiceover.recording, !!connection);
  const { navigation, requestExport, historyCommands, trackNavigation } = navigationState;
  const music = useReviewMusicImport(state);
  const { audio, editing, snapshot, composer, advanced, features, zoom, busy } = state;
  const reviewLedger = snapshot.snapshot.workspace.advanced.ui.review;
  const lockedTaskIds = useMemo(
    () =>
      new Set(
        (reviewLedger?.jobs ?? [])
          .filter((job) => job.state !== 'draft' && job.state !== 'check')
          .map((job) => job.id)
      ),
    [reviewLedger]
  );
  const fixedCommentIds = useMemo(() => {
    const ids = new Set(lockedTaskIds);
    for (const note of snapshot.document.annotations)
      if (note.anchor.kind === 'element' || note.anchor.kind === 'project') ids.add(note.id);
    return ids;
  }, [snapshot.document.annotations, lockedTaskIds]);
  const markers = useMemo(
    () =>
      reviewLedger ||
      snapshot.document.annotations.some(
        (note) => note.anchor.kind === 'element' || note.anchor.kind === 'project'
      )
        ? visibleReviewNotes(snapshot.document, state.source.duration, reviewLedger)
        : snapshot.document.annotations,
    [snapshot.document, state.source.duration, reviewLedger]
  );
  const effectiveEdits = useMemo(
    () => resolveQuickEditEffectiveEdits(snapshot.document.edits, advanced.ui.mode),
    [snapshot.document.edits, advanced.ui.mode]
  );
  const segments = useMemo(() => state.timeline.timeMap.getSegments(), [state.timeline.timeMap]);
  const previousTimelineAdvanced = useRef<{
    session: LoadedReview['session'];
    value: QuickEditAdvancedState;
  } | null>(null);
  const timelineAdvanced = useMemo(() => {
    const previous =
      previousTimelineAdvanced.current?.session === state.session
        ? previousTimelineAdvanced.current.value
        : null;
    const value = retainTimelineAdvanced(previous, state.advanced);
    previousTimelineAdvanced.current = { session: state.session, value };
    return value;
  }, [state.session, state.advanced]);
  const previousTimelineAnnotationLane = useRef<{
    session: LoadedReview['session'];
    value: ReturnType<typeof useReviewEditorState>['annotationEffects']['lane'];
  } | null>(null);
  const timelineAnnotationLane = useMemo(() => {
    const previous =
      previousTimelineAnnotationLane.current?.session === state.session
        ? previousTimelineAnnotationLane.current.value
        : undefined;
    const next = state.annotationEffects.lane;
    const value =
      previousTimelineAnnotationLane.current?.session === state.session &&
      sameTimelineAnnotationEffects(previous, next)
        ? previous
        : next;
    previousTimelineAnnotationLane.current = { session: state.session, value };
    return value;
  }, [state.session, state.annotationEffects.lane]);
  const previousInspectorAdvanced = useRef<{
    session: LoadedReview['session'];
    value: QuickEditAdvancedState;
  } | null>(null);
  const inspectorAdvanced = useMemo(() => {
    const previous =
      previousInspectorAdvanced.current?.session === state.session
        ? previousInspectorAdvanced.current.value
        : null;
    const value = retainInspectorAdvanced(previous, state.advanced, trackNavigation.track);
    previousInspectorAdvanced.current = { session: state.session, value };
    return value;
  }, [state.session, state.advanced, trackNavigation.track]);
  const previousInspectorScene = useRef<{
    session: LoadedReview['session'];
    value: ReviewInspectorBindingProps['model']['scene'];
  } | null>(null);
  const inspectorScene = useMemo(() => {
    const next: ReviewInspectorBindingProps['model']['scene'] = {
      zoomRegions: features.zoomRegions,
      canvas: features.canvas,
      background: features.background,
      windowHeader: features.windowHeader,
    };
    const previous =
      previousInspectorScene.current?.session === state.session
        ? previousInspectorScene.current.value
        : null;
    const value =
      previous &&
      (Object.is(previous.zoomRegions, next.zoomRegions) ||
        JSON.stringify(previous.zoomRegions) === JSON.stringify(next.zoomRegions)) &&
      (Object.is(previous.canvas, next.canvas) ||
        JSON.stringify(previous.canvas) === JSON.stringify(next.canvas)) &&
      (Object.is(previous.background, next.background) ||
        JSON.stringify(previous.background) === JSON.stringify(next.background)) &&
      (Object.is(previous.windowHeader, next.windowHeader) ||
        JSON.stringify(previous.windowHeader) === JSON.stringify(next.windowHeader))
        ? previous
        : next;
    previousInspectorScene.current = { session: state.session, value };
    return value;
  }, [
    state.session,
    features.zoomRegions,
    features.canvas,
    features.background,
    features.windowHeader,
  ]);
  const inspectorCurrent = useRef(state);
  inspectorCurrent.current = state;
  const inspectorEditCommands = useMemo(
    () => createReviewInspectorEditCommands(() => inspectorCurrent.current.editing),
    []
  );
  const inspectorMedia = useMemo(
    () => ({
      pause: () => inspectorCurrent.current.pause(),
      seek: (time: number, playing?: boolean) => inspectorCurrent.current.seek(time, playing),
      seekResult: (time: number) => inspectorCurrent.current.seekResult(time),
      play: () => inspectorCurrent.current.transport.play(),
      readPosition: () => {
        const current = inspectorCurrent.current;
        const position = current.commands.capture()?.position;
        return {
          sourceTime: position?.source?.sourceTime ?? position?.media?.time ?? current.time,
          resultTime: position?.resultTime ?? current.timeline.sceneOutputTime,
          seekRevision: current.seekRevision,
        };
      },
      readVideo: () => inspectorCurrent.current.video.current,
      toSourceTime: (time: number) =>
        inspectorCurrent.current.timeline.timeMap.timelineToSource(time),
    }),
    []
  );
  const inspectorFragment = state.playbackRange
    ? { kind: 'range' as const, ...state.playbackRange }
    : state.selection.kind === 'range'
      ? state.selection
      : null;
  const exitOwner = useRef({ active: true, resource, session: state.session });
  exitOwner.current.resource = resource;
  exitOwner.current.session = state.session;
  useEffect(() => {
    const owner = exitOwner.current;
    owner.active = true;
    return () => {
      owner.active = false;
    };
  }, []);
  const leaveEditor = (destination: 'back' | 'close') => {
    state.pause();
    leaveReviewInspector(
      state,
      destination === 'back' ? onBack : onClose,
      () =>
        exitOwner.current.active &&
        exitOwner.current.resource === resource &&
        exitOwner.current.session === state.session,
      projectCommands.confirmExit
    );
  };
  const exporterBusy = editing.exporter.phase !== 'idle' || editing.exporter.previewActive;
  const quickPreview = useFragmentQuickPreview({
    sourceFile: resource.file,
    render: editing.exporter.renderSelectionPreview,
  });
  const joinPreview = useEditorPresentationPreview(resource, state, previewPreferences.preferences);
  const projectCommands = useReviewProjectCommands(
    state,
    () => flushReviewTextVoiceBuffers(state),
    onProjectCreated,
    onProjectDuplicated || onConnectedDuplicate
      ? {
          onOpenCopy: (aggregateId, name) => onProjectDuplicated?.(aggregateId, name),
          onConnectedDuplicate,
        }
      : undefined
  );
  const { setMoveNotice } = state.sequenceSelection;
  const announcedCopyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!openedCopyName) return;
    const key = `${resource.snapshot.workspace.aggregateId}:${openedCopyName}`;
    if (announcedCopyRef.current === key) return;
    announcedCopyRef.current = key;
    setMoveNotice({
      tone: 'success',
      message: `${translate('gallery.videoReview.projectCopyCreated')} · ${openedCopyName}`,
    });
  }, [openedCopyName, resource.snapshot.workspace.aggregateId, setMoveNotice]);

  const soundTrack = audio.sequenceAudio?.track;
  const directWaveform =
    !snapshot.document.sequence ||
    hasDirectWaveform(soundTrack, resource.sequenceSource?.id, state.source.duration);
  const fileWaveforms = useReviewWaveforms(
    resource.file,
    state.source.duration,
    { voiceover: features.voiceover, music: features.music },
    features.mode === 'advanced' || !!soundTrack || !!editing.exporter.index?.audioCodec,
    directWaveform &&
      (!!soundTrack || editing.exporter.index === null || !!editing.exporter.index.audioCodec),
    audio.publishedAudio
  );
  const waveforms = useSequenceWaveforms(
    fileWaveforms,
    soundTrack,
    state.source.duration,
    directWaveform
  );
  const applyInterval = (
    range: NonNullable<ReturnType<typeof reviewTimelineSelectionInterval>>
  ) => {
    state.pause();
    if (range.result) state.setPlaybackRange(range);
    else {
      state.setPlaybackRange(null);
      if (range.displayRange)
        state.seekAuthoredSelectionDisplay(range.start, {
          time: range.displayRange.start,
          range: range.displayRange,
        });
      else state.seek(range.start, false);
    }
    state.setSelection({ kind: 'range', start: range.start, end: range.end });
  };
  const { activeSelection, cursorFocusKeys, projected, source, timeline } = state;
  const selectionActionsVisible = navigation.shown === 'selected' && !voiceover.recording;
  const selectionActionsDisabled = busy || exporterBusy;
  const pendingKeyPressSelected =
    !!state.pendingKeyPress &&
    activeSelection.kind === 'telemetry' &&
    activeSelection.ref.kind === 'action' &&
    activeSelection.ref.id === state.pendingKeyPress.id;
  // The rendered canvas excludes styles owned by the selected video track.
  const selectionAdvanced = state.advancedState.advanced;
  const resolveSelectionInterval = useCallback(
    (keys: readonly string[]) => {
      if (activeSelection.kind === 'none' && keys.length <= 1) return null;
      return reviewTimelineSelectionInterval(
        keys,
        activeSelection,
        {
          document: snapshot.document,
          advanced: selectionAdvanced,
          duration: source.duration,
          markers: projected.markers,
          segments: timeline.timeMap.getSegments(),
        },
        cursorFocusKeys
      );
    },
    [
      activeSelection,
      snapshot.document,
      selectionAdvanced,
      source.duration,
      projected.markers,
      timeline.timeMap,
      cursorFocusKeys,
    ]
  );
  const canSelectInterval = useMemo<((keys: readonly string[]) => boolean) | undefined>(() => {
    if (
      !editorReady ||
      pendingKeyPressSelected ||
      selectionActionsDisabled ||
      !selectionActionsVisible
    )
      return undefined;
    return (keys: readonly string[]) => resolveSelectionInterval(keys) !== null;
  }, [
    editorReady,
    pendingKeyPressSelected,
    selectionActionsDisabled,
    selectionActionsVisible,
    resolveSelectionInterval,
  ]);
  const timelineRow = panels.timelineHeight === null ? 'auto' : `${panels.timelineHeight}px`;
  const [directTake, setDirectTake] = useState<{ clipId: string; textId?: string } | null>(null);
  const firstTake =
    directTake &&
    snapshot.document.advancedContent.audio.voiceover.find((clip) => clip.id === directTake.clipId);
  const pendingSelection = useRef<string | null>(null);
  useEffect(() => {
    if (voiceover.recording || !firstTake || firstTake.id !== pendingSelection.current) return;
    pendingSelection.current = null;
    state.audio.setSelectedId(firstTake.id, 'voiceover', undefined, { kind: 'preserve' });
  }, [voiceover.recording, firstTake, state.audio]);
  const inspectorRecordingLayer = voiceover.direct ? (
    <AiVoiceoverPanel
      placement={voiceover.direct}
      voiceover={voiceover}
      access={{
        session: state.session,
        beforeRequest: () => flushReviewTextVoiceBuffers(state),
        sourceAudioAvailable: () =>
          snapshot.document.sequence
            ? !!sequenceAudioTrack(snapshot.document.sequence)
            : !!editing.exporter.index?.audioCodec,
      }}
      onApplied={(clipId, textId) => {
        pendingSelection.current = clipId;
        setDirectTake({ clipId, ...(textId ? { textId } : {}) });
        voiceover.close();
      }}
    />
  ) : voiceover.recording ? (
    <ReviewVoiceoverLayer voiceover={voiceover} />
  ) : undefined;
  const toggleInspectorHeight = useCallback(() => setFullHeight((value) => !value), []);
  const drawerCommands = useMemo(
    () => ({
      headerActions: (
        <InspectorHeightButton
          fullHeight={fullHeight || voiceover.recording}
          recording={voiceover.recording}
          onToggleHeight={toggleInspectorHeight}
        />
      ),
    }),
    [fullHeight, voiceover.recording, toggleInspectorHeight]
  );
  const inspectorPreview = navigation.shown === 'preview' ? previewSettings.inspector : null;
  const inspectorEditHistory =
    navigation.shown === 'editHistory' ? (
      <ReviewEditHistory
        operations={snapshot.snapshot.workspace.history}
        cursor={snapshot.snapshot.workspace.cursor}
        busy={busy || !!state.composer.before || editing.exporter.phase !== 'idle'}
        autosaveEnabled={snapshot.autosaveEnabled}
        onSeek={state.moveHistory}
        onStart={() => state.moveHistory('start')}
        sequence={snapshot.document.sequence}
        onReset={(sourceId) => state.moveHistory('reset', sourceId)}
      />
    ) : null;
  const inspectorExporterResult = useMemo(
    () => (editing.exporter.result ? { receipt: editing.exporter.result.receipt } : null),
    [editing.exporter.result]
  );
  const inspectorBindingProps: ReviewInspectorBindingProps = {
    onTemplatePreview: setTemplateDraft,
    readTemplateContent: state.advancedState.readCurrentContent,
    onProject: () => {
      if (voiceover.recording) voiceover.requestClose.current?.();
      else trackNavigation.back();
    },
    backLabel: trackNavigation.backLabel,
    inspectorTrack: trackNavigation.track,
    trackView: trackNavigation.view,
    projectView: trackNavigation.project,
    onRenameProject: projectCommands.rename,
    onSetProjectCover: async () => {
      if (!state.canStart()) throw Error('busy');
      state.setBusy(true);
      try {
        const captured = captureProjectCover(inspectorMedia.readVideo());
        inspectorMedia.pause();
        const cover = await captured;
        await flushReviewTextVoiceBuffers(state);
        if (!exitOwner.current.active || exitOwner.current.session !== state.session)
          throw Error('stale');
        await state.session.setProjectCover(cover);
        return cover;
      } finally {
        state.setBusy(false);
      }
    },
    onConfirmExit: projectCommands.confirmExit,
    recording: inspectorRecordingLayer,
    recordingTitle: voiceover.direct ? translate('gallery.videoReview.aiVoiceover') : undefined,
    onJoinPreview: onJoinPreview ?? joinPreview.open,
    preview: inspectorPreview,
    editHistory: inspectorEditHistory,
    navigation,
    resizeHandle: panelsEnabled ? <ReviewPanelResizeHandle resize={panels.inspector} /> : null,
    fullHeight: fullHeight || voiceover.recording,
    onToggleHeight: toggleInspectorHeight,
    resource,
    model: {
      document: snapshot.document,
      workspace: {
        project: snapshot.snapshot.workspace.project,
        aggregateId: snapshot.snapshot.workspace.aggregateId,
        sourceAssetId: snapshot.snapshot.workspace.sourceAssetId,
        effectSnapshots: snapshot.snapshot.workspace.effectSnapshots,
      },
      advanced: inspectorAdvanced,
      scene: inspectorScene,
      activeSelection: state.activeSelection,
      pendingKeyPress: state.pendingKeyPress,
      selection: state.selection,
      playbackRange: state.playbackRange,
      selected: state.selected,
      busy: state.busy,
      playing: state.playing,
      cursorFocusPath: state.cursorFocusPath,
      cursorFocusKeys: state.cursorFocusKeys,
      historyStatus:
        state.history.initialLoading || state.history.failed || state.history.incomplete
          ? {
              initialLoading: state.history.initialLoading,
              failed: state.history.failed,
              incomplete: state.history.incomplete,
              retry: state.history.retry,
            }
          : undefined,
      cursorHistory: {
        capability: state.cursorHistoryCapability,
        retry: state.history.retry,
      },
      projected: {
        markers: state.projected.markers,
        captureCapabilities: state.projected.captureCapabilities,
      },
      segments,
      resultDuration: state.timeline.resultDuration,
    },
    editors: {
      annotationEffects: state.annotationEffects,
      cursorMotion: state.cursorMotion,
      text: state.text,
      zoom: state.zoom,
      webcam: state.webcam,
      watermark: state.watermark,
      presentation: state.presentation,
      backgroundImport: state.backgroundImport,
      sourceStyles: state.sourceStyles,
      interactionEditor: state.interactionEditor,
      composer: state.composer,
      editing: {
        selected: editing.selected,
        commands: inspectorEditCommands,
        cutTransitionPreview,
      },
    },
    commands: {
      activation: state.commands,
      setCursorFocusPath: state.setCursorFocusPath,
      setTrackVisibility: state.setTrackVisibility,
      setKeyAnimations: state.setKeyAnimations,
      setActionAudio: state.setActionAudio,
      setClickAnimations: state.setClickAnimations,
      setBackground: state.setBackground,
      previewBackground: state.previewBackground,
      setCanvas: state.setCanvas,
      setCaptions: state.setCaptions,
      setWindowHeader: state.setWindowHeader,
      setSourceFilters: state.setSourceFilters,
      setCameraFollowDefaults: state.setCameraFollowDefaults,
      setCursorAppearance: state.setCursorAppearance,
      beforeAction: state.beforeAction,
      run: state.run,
      runComposer: state.runComposer,
      canStart: state.canStart,
      performAction: state.performAction,
      setActiveSelection: state.setActiveSelection,
      selectCursorFocusKey: state.selectCursorFocusKey,
      setMode: state.setMode,
      setHovered: state.setHovered,
      setBusy: state.setBusy,
      setMessage: state.setMessage,
      selectComment: state.selectComment,
      add: state.add,
      leaveNewNote: state.leaveNewNote,
      drainAdvanced: state.drainAdvanced,
      flushAdvanced: state.flushAdvanced,
      registerSpeechFlush: state.registerSpeechFlush,
      setVoiceoverSilent: state.setVoiceoverSilent,
      actionSoundPreview: state.actionSoundPreview,
    },
    media: inspectorMedia,
    output: {
      index: editing.exporter.index,
      phase: editing.exporter.phase,
      result: inspectorExporterResult,
      presentationDuration: editing.exporter.presentationDuration,
      hasBookends: editing.exporter.hasBookends,
    },
    exportActions: (
      <ReviewInspectorActions
        exporter={editing.exporter}
        onCompare={(selection, anchor, range, profiles) =>
          state.beforeAction(() => quickPreview.open(selection, anchor, range, profiles))
        }
        fragment={
          inspectorFragment ? { selection: inspectorFragment, edits: effectiveEdits } : undefined
        }
        toolKey={`${editing.mode}:${zoom.drawing}:${zoom.insertionType}:${audio.originalTool}`}
        onOpenResult={
          openResult ? (mediaId) => void state.run(() => openResult(mediaId)) : undefined
        }
        advanced={advanced.ui.mode === 'advanced'}
        hasEdits={effectiveEdits.length > 0}
        busy={busy}
        composerBusy={!!composer.before}
        onExport={() => state.beforeAction(() => void editing.exporter.start())}
      />
    ),
    audio: {
      assets: audio.assets,
      selected: audio.selected,
      selectedOriginal: audio.selectedOriginal,
      patchClip: audio.patchClip,
      removeClip: audio.removeClip,
      patchOriginal: audio.patchOriginal,
      removeOriginal: audio.removeOriginal,
      setOriginal: audio.setOriginal,
      setLaneVolume: audio.setLaneVolume,
      setRoleMode: audio.setRoleMode,
      setRoleProcessing: audio.setRoleProcessing,
      setSpeechEnhancement: audio.setSpeechEnhancement,
      speechTrack: audio.speechTrack,
    },
    onBack,
    onClose,
  };
  const latestInspectorProps = useRef(inspectorBindingProps);
  latestInspectorProps.current = inspectorBindingProps;
  const latestOpenPreview = useRef(navigation.openPreview);
  latestOpenPreview.current = navigation.openPreview;
  const openPreviewSettings = useCallback(
    (trigger: HTMLButtonElement) => latestOpenPreview.current(trigger),
    []
  );
  const projectWatermark = trackNavigation.project && previewInputs.scene.watermark;
  const previewSceneActive =
    features.mode === 'advanced' &&
    (!!projectWatermark || (navigation.shown === 'track' && trackNavigation.track === 'source'));
  const watermarkEditingAvailability = projectWatermark
    ? trackNavigation.project?.sourceSettings
    : trackNavigation.view.sourceSettings;
  const previewBindingProps: ReviewPreviewBindingProps = {
    annotationMagnetEnabled,
    previewOverlay: (
      <ReviewLiveSeekOverlay
        host={liveSeek.host}
        subscribeVisible={liveSeek.subscribeVisible}
        readVisible={liveSeek.readVisible}
      />
    ),
    cutTransitionPreview,
    onOpenPreviewSettings: openPreviewSettings,
    previewPreferences: previewPreferences.preferences,
    previewDiagnostics: previewSettings.diagnostics,
    onPreviewRaster: previewSettings.setRaster,
    onPreviewRendererStatus: setPreviewRendererStatus,
    ...previewInputs,
    onPresentedTime: onLiveSeekPresented,
    onPresentationStatus: onLiveSeekPresentationStatus,
    sceneActive: previewSceneActive,
    watermarkEditingAvailability,
  };
  const latestPreviewProps = useRef(previewBindingProps);
  latestPreviewProps.current = previewBindingProps;
  const latestTimelineHandlers = useRef({
    state,
    previewDiagnostics: previewSettings.diagnostics,
    navigation,
    trackNavigation,
    historyCommands,
    liveSeek,
    voiceover,
    music,
    projectCommands,
    requestExport,
    leaveEditor,
    onImportAudioFile,
    onPrepareImportAudioFile,
  });
  latestTimelineHandlers.current = {
    state,
    previewDiagnostics: previewSettings.diagnostics,
    navigation,
    trackNavigation,
    historyCommands,
    liveSeek,
    voiceover,
    music,
    projectCommands,
    requestExport,
    leaveEditor,
    onImportAudioFile,
    onPrepareImportAudioFile,
  };
  const [pickedSound, setPickedSound] = useState<SequenceSound>();
  const pickedId =
    pickedSound?.lane === trackNavigation.track && state.activeSelection.kind === 'none'
      ? pickedSound.id
      : undefined;
  const soundSelection = useMemo(
    () => ({
      id: pickedId,
      audition: state.sequenceAudition,
      open(sound: SequenceSound) {
        const current = latestTimelineHandlers.current;
        current.state.pause();
        current.trackNavigation.openTrack(sound.lane, 'sound-clip');
        setPickedSound(sound);
      },
    }),
    [pickedId, state.sequenceAudition]
  );
  const timelineCommands = useMemo(
    () => ({
      readState: () => latestTimelineHandlers.current.state,
      setInspectorSection: (section: Parameters<typeof navigation.setSection>[0]) =>
        latestTimelineHandlers.current.navigation.setSection(section),
      setActiveSelection: (
        value: Parameters<typeof state.setActiveSelection>[0],
        context?: Parameters<typeof state.setActiveSelection>[1]
      ) => latestTimelineHandlers.current.state.setActiveSelection(value, context),
      requestExport: (update: (current: number) => number) =>
        latestTimelineHandlers.current.requestExport(update),
      onHoverTime: (time: number | null, resultTime?: number) =>
        latestTimelineHandlers.current.liveSeek.hover(time, resultTime),
      onResizePreviewTime: (
        time: number | null,
        resultTime?: number,
        draft?: ReviewBoundaryDraft
      ) => latestTimelineHandlers.current.liveSeek.resizePreview(time, resultTime, draft),
      onResizePreviewRelease: (time: number, resultTime?: number) =>
        latestTimelineHandlers.current.liveSeek.releaseResize(time, resultTime),
      onKeyDropBegin: () => {
        const handle = latestTimelineHandlers.current.liveSeek.beginKeyDrop();
        return {
          accept: (resultTime: number) => {
            const resolved =
              latestTimelineHandlers.current.state.transport.getStatusSnapshot().position
                .resultTime ?? resultTime;
            handle.accept(resolved);
          },
          reject: handle.reject,
        };
      },
      onHoverIntent: (starting: boolean, awaitSelectionClick?: boolean) => {
        const { liveSeek: currentLiveSeek, state: currentState } = latestTimelineHandlers.current;
        if (starting) currentLiveSeek.hold();
        else
          currentLiveSeek.finishIntent(
            () => currentState.transport.getStatusSnapshot().position.resultTime ?? undefined,
            awaitSelectionClick
          );
      },
      onInteractionAdded: () => latestTimelineHandlers.current.navigation.setSection('selected'),
      onOpenProject: () => latestTimelineHandlers.current.navigation.openPreview(),
      onOpenTrack: (track: QuickEditTrack) => {
        latestTimelineHandlers.current.trackNavigation.openTrack(track);
      },
      onTrackChange: (track: QuickEditTrack) =>
        latestTimelineHandlers.current.trackNavigation.setTrack(track),
      onHistoryRange: (range: { start: number; end: number }) => {
        const current = latestTimelineHandlers.current;
        current.previewDiagnostics.timelineRange(range);
        current.state.setHistoryRange(range);
      },
      onPlaybackRange: (range: Parameters<typeof state.setPlaybackRange>[0]) => {
        if (range && typeof range !== 'function')
          reviewAgent.target({ kind: 'range', start: range.start, end: range.end });
        const {
          state: current,
          trackNavigation,
          navigation: inspector,
        } = latestTimelineHandlers.current;
        current.setPlaybackRange(range);
        if (
          current.snapshot.document.sequence &&
          trackNavigation.track === 'source' &&
          !current.editing.mode
        ) {
          if (range && typeof range !== 'function' && current.activeSelection.kind === 'none') {
            current.sequenceSelection.clear('item');
            inspector.setSection('selected');
          } else if (!range && current.selection.kind === 'range') {
            current.setSelection({ kind: 'point', time: current.time });
          }
        }
      },
      beforeAction: (action: Parameters<typeof state.beforeAction>[0]) =>
        latestTimelineHandlers.current.state.beforeAction(action),
      setSelection: (value: Parameters<typeof state.setSelection>[0]) =>
        latestTimelineHandlers.current.state.setSelection(value),
      onCutPlacement: () =>
        latestTimelineHandlers.current.state.setMessage(
          translate('gallery.videoReview.placementOnCut')
        ),
      onToggleActions: () => {
        const current = latestTimelineHandlers.current.state;
        current.beforeAction(() =>
          current.setActionsEnabled(current.advanced.actionsEnabled === false)
        );
      },
      setTrackLocked: (track: ReviewTimelineTrack, locked: boolean) =>
        latestTimelineHandlers.current.state.setTrackLocked(track, locked),
      setTrackVisibility: (
        track: Parameters<ReviewTimelineBindingProps['setTrackVisibility']>[0],
        visible: boolean
      ) => latestTimelineHandlers.current.state.setTrackVisibility(track, visible),
      setTrackOutputVisibility: (
        track: Parameters<NonNullable<ReviewTimelineBindingProps['setTrackOutputVisibility']>>[0],
        visible: boolean
      ) =>
        latestTimelineHandlers.current.state.advancedState.setTrackOutputVisibility(track, visible),
      setMode: (mode: 'basic' | 'advanced') => latestTimelineHandlers.current.state.setMode(mode),
      onPause: () => latestTimelineHandlers.current.state.pause(),
      insertionPoint: (time: number) => latestTimelineHandlers.current.state.insertionPoint(time),
      onImportAudioFile: (
        file: File,
        lane: Parameters<typeof onImportAudioFile>[1],
        timelineTime?: number
      ) => latestTimelineHandlers.current.onImportAudioFile(file, lane, timelineTime),
      onPrepareImportAudioFile: (
        lane: Parameters<typeof onPrepareImportAudioFile>[0],
        ready: Parameters<typeof onPrepareImportAudioFile>[1]
      ) => latestTimelineHandlers.current.onPrepareImportAudioFile(lane, ready),
      onRecordVoiceover: (mode?: 'ai') => {
        const { state: currentState, voiceover: currentVoiceover } = latestTimelineHandlers.current;
        currentState.beforeAction(() => currentVoiceover.open(mode));
      },
      onOpenMusic: (anchor: HTMLElement, lane?: Parameters<typeof music.open>[1]) =>
        latestTimelineHandlers.current.music.open(anchor, lane),
      onClearSelection: () =>
        latestTimelineHandlers.current.state.setActiveSelection({ kind: 'none' }),
      onNavigateCursorFocus: (
        time: number,
        key?: Parameters<typeof historyCommands.onNavigateCursorFocus>[1]
      ) => latestTimelineHandlers.current.historyCommands.onNavigateCursorFocus(time, key),
      onMoveCursorFocus: (
        key: Parameters<typeof historyCommands.onMoveCursorFocus>[0],
        time: number
      ) => latestTimelineHandlers.current.historyCommands.onMoveCursorFocus(key, time),
      onCursorFocusKey: (key: Parameters<typeof historyCommands.onCursorFocusKey>[0]) =>
        latestTimelineHandlers.current.historyCommands.onCursorFocusKey(key),
      onAddCursorFocusKey: (time: number) =>
        latestTimelineHandlers.current.historyCommands.onAddCursorFocusKey(time),
      onMarker: (marker: Parameters<typeof historyCommands.onMarker>[0]) =>
        latestTimelineHandlers.current.historyCommands.onMarker(marker),
      editTask: async (note: ReviewAnnotation, change: { anchor: ReviewAnchor } | TaskChange) => {
        const { state: editor } = latestTimelineHandlers.current;
        if (!editor.canStart()) return false;
        const connection = reviewAgent.getSnapshot();
        const connectionId = connection?.id;
        const accepted = await editor.run(
          async () => {
            const snapshot = editor.session.getSnapshot();
            const before = snapshot.document.annotations.find((item) => item.id === note.id);
            if ('create' in change) {
              if (before || !note.text.trim()) throw Error('stale-review');
              if (connection)
                await reviewAgent.change(connectionId, {
                  type: 'write',
                  id: note.id,
                  revision: 0,
                  before: null,
                  after: note,
                  auto: change.explicit && connection.auto,
                });
              else
                await editor.session.commit({
                  id: crypto.randomUUID(),
                  at: Date.now(),
                  target: 'annotation',
                  before: null,
                  after: note,
                });
              return;
            }
            if (!before) throw Error('stale-review');
            if ('text' in change ? before.text !== note.text : !sameReviewValue(before, note))
              throw Error('stale-review');
            const after = 'remove' in change ? null : { ...before };
            if (after) {
              if ('text' in change) after.text = change.text;
              if ('anchor' in change) after.anchor = change.anchor;
              const clipId = 'clipId' in change ? change.clipId : before.clipId;
              if (clipId) {
                const at = after.anchor;
                const time = at.kind === 'point' ? at.time : at.kind === 'range' ? at.start : -1;
                const fits = snapshot.document.sequence?.tracks.some((track) =>
                  track.clips.some(
                    (c) => c.id === clipId && !c.cut && c.start <= time && time < clipEnd(c)
                  )
                );
                if (fits) after.clipId = clipId;
                else if ('clipId' in change) throw Error('stale-review');
                else delete after.clipId;
              } else delete after.clipId;
            }
            const id = crypto.randomUUID();
            const job = snapshot.snapshot.workspace.advanced.ui.review?.jobs.find(
              (item) => item.id === note.id
            );
            if (job && job.state !== 'draft' && job.state !== 'check') throw Error('stale-review');
            if (job && !after)
              await reviewAgent.change(connectionId, {
                type: 'action',
                id: note.id,
                revision: job.revision,
                created: job.created,
                sent: job.sent,
                action: { kind: 'remove' },
              });
            else if (job)
              await reviewAgent.change(connectionId, {
                type: 'write',
                id,
                before,
                after,
                auto: false,
                revision: job.revision,
              });
            else
              await editor.session.commit({
                id,
                at: Date.now(),
                target: 'annotation',
                before,
                after,
              });
            const current = latestTimelineHandlers.current.state;
            if (
              !('clipId' in change) &&
              current.session === editor.session &&
              current.selected?.id === note.id
            ) {
              if (after) current.selectComment(after, { intent: { kind: 'preserve' } });
              else current.setActiveSelection({ kind: 'none' });
            }
          },
          undefined,
          { deferBusy: true }
        );
        return accepted === true;
      },
      onComment: (annotation: Parameters<typeof state.selectComment>[0]) => {
        reviewAgent.target('active');
        const handlers = latestTimelineHandlers.current;
        handlers.state.selectComment(
          handlers.state.snapshot.document.annotations.find((item) => item.id === annotation.id) ??
            annotation
        );
        handlers.navigation.setSection('comments');
      },
      onSeekResult: (time: number) => {
        const { state: currentState, liveSeek: currentLiveSeek } = latestTimelineHandlers.current;
        currentState.seekResult(time);
        reviewAgent.target({
          kind: 'point',
          time:
            currentState.transport.getStatusSnapshot().position.source?.sourceTime ??
            currentState.time,
        });
        const accepted = currentState.transport.getStatusSnapshot().position.resultTime;
        if (accepted !== null) currentLiveSeek.commit(accepted);
        else currentLiveSeek.clear();
      },
      onSeek: (time: number, snap?: boolean) => {
        const { state: currentState, liveSeek: currentLiveSeek } = latestTimelineHandlers.current;
        reviewAgent.target({ kind: 'point', time });
        currentState.seek(time, snap);
        const accepted = currentState.transport.getStatusSnapshot().position.resultTime;
        if (accepted !== null) currentLiveSeek.commit(accepted);
        else currentLiveSeek.clear();
      },
      onPlay: () => {
        const current = latestTimelineHandlers.current.state;
        current.beforeAction(current.play);
      },
      toggleAnnotationMagnet: () => {
        const current = latestTimelineHandlers.current.state;
        current.setTimelinePreferences({
          annotationMagnetEnabled: !(current.advanced.ui.annotationMagnetEnabled !== false),
        });
      },
      toggleLiveSeek: () => {
        const current = latestTimelineHandlers.current.liveSeek;
        current.setEnabled(!current.enabled);
      },
      onOpenEditHistory: () => latestTimelineHandlers.current.navigation.setSection('editHistory'),
      onSave: () => void latestTimelineHandlers.current.state.manualSave(),
      onBasicMode: () => latestTimelineHandlers.current.state.setMode('basic'),
      onBackToPreview: () => latestTimelineHandlers.current.leaveEditor('back'),
      onCloseEditor: () => latestTimelineHandlers.current.leaveEditor('close'),
      onNewProject: () => latestTimelineHandlers.current.projectCommands.newProject?.(),
      onDuplicateProject: () => latestTimelineHandlers.current.projectCommands.duplicateProject?.(),
      onBackup: () => {
        const { state: currentState } = latestTimelineHandlers.current;
        void currentState.run(() => backupReview(currentState, downloadBackup));
      },
    }),
    [reviewAgent, downloadBackup]
  );
  const historyBusy = busy || !!composer.before || editing.exporter.phase !== 'idle';
  const historyCursor = snapshot.snapshot.workspace.cursor;
  const historyLength = snapshot.snapshot.workspace.history.length;
  const [historyControlsStore] = useState(() =>
    createHistoryControlsStore({
      locale,
      busy: historyBusy,
      cursor: historyCursor,
      length: historyLength,
      autosaveBusy: busy,
    })
  );
  useLayoutEffect(() => {
    historyControlsStore.publish({
      locale,
      busy: historyBusy,
      cursor: historyCursor,
      length: historyLength,
      autosaveBusy: busy,
    });
  }, [historyControlsStore, locale, historyBusy, historyCursor, historyLength, busy]);
  const historyControlsElement = useMemo(
    () => (
      <ReviewHistoryControlBinding
        session={resource.session}
        store={historyControlsStore}
        readState={timelineCommands.readState}
      />
    ),
    [resource.session, historyControlsStore, timelineCommands.readState]
  );
  // Backup flushes authored changes even when automatic saving is disabled.
  const timelineCanBackup =
    !resource.original ||
    snapshot.dirty ||
    snapshot.snapshot.workspace.revision !== resource.snapshot.workspace.revision;
  const timelineCanNewProject = Boolean(projectCommands.newProject);
  const timelineCanDuplicateProject =
    Boolean(projectCommands.duplicateProject) && timelineCanBackup;
  const rawTimelineEffectSnapshots =
    state.snapshot.snapshot.workspace.effectSnapshots ?? EMPTY_PREVIEW_EFFECT_SNAPSHOTS;
  const previousTimelineEffectSnapshots = useRef<{
    session: LoadedReview['session'];
    value: ReviewTimelineBindingProps['effectSnapshots'];
  } | null>(null);
  const timelineEffectSnapshots = useMemo(() => {
    const previous =
      previousTimelineEffectSnapshots.current?.session === state.session
        ? previousTimelineEffectSnapshots.current.value
        : undefined;
    const value =
      previousTimelineEffectSnapshots.current?.session === state.session &&
      sameTimelineEffectSnapshots(previous, rawTimelineEffectSnapshots)
        ? previous
        : rawTimelineEffectSnapshots;
    previousTimelineEffectSnapshots.current = { session: state.session, value };
    return value;
  }, [state.session, rawTimelineEffectSnapshots]);
  const activeAnnotation = composer.annotation ?? state.selected ?? null;
  const selectedAnnotationId = activeAnnotation?.id ?? null;
  const activeTimelineRange =
    state.playbackRange ?? (state.selection.kind === 'range' ? state.selection : null);
  const noteRangeSelection =
    activeAnnotation?.anchor.kind === 'range' &&
    activeTimelineRange !== null &&
    Math.abs(activeTimelineRange.start - activeAnnotation.anchor.start) <= 1e-3 &&
    Math.abs(activeTimelineRange.end - activeAnnotation.anchor.end) <= 1e-3;
  const timelineBindingProps: ReviewTimelineBindingProps = {
    prepareTrackEdit: state.advancedState.drainLocal,
    sequenceSelection: state.sequenceSelection,
    sequence: state.layoutSequence,
    sequenceResource: resource,
    commands: state.commands,
    onHoverTime: timelineCommands.onHoverTime,
    onResizePreviewTime: timelineCommands.onResizePreviewTime,
    onResizePreviewRelease: timelineCommands.onResizePreviewRelease,
    onKeyDropBegin: timelineCommands.onKeyDropBegin,
    onHoverIntent: timelineCommands.onHoverIntent,
    interactionEditor: state.interactionEditor,
    onInteractionAdded: timelineCommands.onInteractionAdded,
    cursorMotion: state.cursorMotion,
    sourceStyles: state.sourceStyles,
    onPreviewCutTransition: cutTransitionPreview.set,
    onOpenProject: timelineCommands.onOpenProject,
    onOpenTrack: timelineCommands.onOpenTrack,
    onTrackChange: timelineCommands.onTrackChange,
    onHistoryRange: timelineCommands.onHistoryRange,
    cursorArchiveAvailable: state.cursorArchiveAvailable,
    annotationEffects: state.annotationEffects,
    annotationToolCancellation: state.annotationToolCancellation,
    ...(timelineEffectSnapshots !== undefined ? { effectSnapshots: timelineEffectSnapshots } : {}),
    annotationSourceId: state.snapshot.snapshot.workspace.sourceAssetId,
    ...reviewTimelineTextCommands(timelineCommands.readState),
    ...reviewTimelineInspectorCommands({
      video: state.video,
      pause: timelineCommands.onPause,
      keepNotes: !!connection,
      select: timelineCommands.setActiveSelection,
      navigation: {
        shown: navigation.shown,
        setSection: timelineCommands.setInspectorSection,
      },
      selectedTextId: state.text.selectedId,
      selection: state.activeSelection,
      requestExport: timelineCommands.requestExport,
    }),
    webcam: state.webcam,
    fillHeight: panels.timelineHeight !== null,
    playbackRange: state.playbackRange,
    noteRangeSelection,
    onPlaybackRange: timelineCommands.onPlaybackRange,
    zoomAnchor: state.zoomAnchor,
    authoredSelectionDisplay: state.authoredSelectionDisplay,
    beforeAction: timelineCommands.beforeAction,
    historyControls: historyControlsElement,
    inspectorControls: (
      <ReviewInspectorToolbarNavigation
        navigation={{
          shown: navigation.shown,
          setSection: timelineCommands.setInspectorSection,
        }}
        advanced={features.mode === 'advanced'}
        busy={busy || editing.exporter.phase !== 'idle'}
      />
    ),
    navigationControls: (
      <>
        {features.mode === 'advanced' && (
          <ReviewButton
            label={translate('gallery.videoReview.annotationMagnet')}
            title={translate('gallery.videoReview.annotationMagnetHint')}
            className={reviewIconButtonClassName}
            aria-pressed={annotationMagnetEnabled}
            data-ui="gallery.videoReview.annotationMagnetToggle"
            onClick={timelineCommands.toggleAnnotationMagnet}
          >
            <Magnet size={14} aria-hidden="true" />
          </ReviewButton>
        )}
        <ReviewButton
          label={translate('gallery.videoReview.liveSeek')}
          className={reviewIconButtonClassName}
          aria-pressed={liveSeek.enabled}
          disabled={!liveSeek.available || busy || editing.exporter.phase !== 'idle'}
          data-ui="gallery.videoReview.liveSeekToggle"
          onClick={timelineCommands.toggleLiveSeek}
        >
          <ReviewLiveSeekIcon />
        </ReviewButton>
      </>
    ),
    utilityControls: (
      <ReviewKeyboardHelp
        advanced={features.mode === 'advanced'}
        montage={!!snapshot.document.sequence}
        onOpenEditHistory={timelineCommands.onOpenEditHistory}
        onSave={snapshot.autosaveEnabled ? undefined : timelineCommands.onSave}
        onBasicMode={features.mode === 'advanced' ? timelineCommands.onBasicMode : undefined}
        busy={busy || editing.exporter.phase !== 'idle'}
        duplicateBusy={projectCommands.duplicating}
        onBackToPreview={onBack !== onClose ? timelineCommands.onBackToPreview : undefined}
        onClose={panelsEnabled ? timelineCommands.onCloseEditor : undefined}
        onNewProject={timelineCanNewProject ? timelineCommands.onNewProject : undefined}
        onDuplicateProject={
          timelineCanDuplicateProject ? timelineCommands.onDuplicateProject : undefined
        }
        onBackup={timelineCanBackup ? timelineCommands.onBackup : undefined}
      />
    ),
    editing,
    edits: snapshot.document.edits,
    annotations: markers,
    selectedAnnotationId,
    hoveredAnnotation: state.hoveredAnnotation,
    source: state.source,
    busy,
    composerBusy: !!composer.before,
    selection: state.selection,
    setSelection: timelineCommands.setSelection,
    advanced,
    resultDuration: state.timeline.resultDuration,
    outputTime: state.timeline.outputTime,
    toOutputTime: state.timeline.toOutputTime,
    onCutPlacement: timelineCommands.onCutPlacement,
    onToggleActions: advanced.ui.mode === 'advanced' ? timelineCommands.onToggleActions : undefined,
    setTrackLocked: timelineCommands.setTrackLocked,
    setTrackVisibility: timelineCommands.setTrackVisibility,
    setTrackOutputVisibility: timelineCommands.setTrackOutputVisibility,
    setMode: timelineCommands.setMode,
    telemetryAvailable: state.projected.markers.length > 0,
    time: state.time,
    onPause: timelineCommands.onPause,
    insertionPoint: timelineCommands.insertionPoint,
    playing: state.playing,
    navigationRevision: state.navigationRevision,
    markers: state.projected.markers,
    captureCapabilities: state.projected.captureCapabilities,
    zoom,
    audio,
    audioState: advanced.audio,
    waveforms,
    onImportAudioFile: timelineCommands.onImportAudioFile,
    onPrepareImportAudioFile: timelineCommands.onPrepareImportAudioFile,
    onRecordVoiceover: timelineCommands.onRecordVoiceover,
    onOpenMusic: timelineCommands.onOpenMusic,
    onClearSelection: timelineCommands.onClearSelection,
    selectedObject: state.activeSelection.kind !== 'none',
    cursorFocusKeys: state.cursorFocusKeys,
    onNavigateCursorFocus: timelineCommands.onNavigateCursorFocus,
    onMoveCursorFocus: timelineCommands.onMoveCursorFocus,
    onCursorFocusKey: timelineCommands.onCursorFocusKey,
    onAddCursorFocusKey: timelineCommands.onAddCursorFocusKey,
    onMarker: timelineCommands.onMarker,
    fixedCommentIds,
    onMoveComment: (note, anchor) => timelineCommands.editTask(note, { anchor }),
    onComment: timelineCommands.onComment,
    onSeekResult: timelineCommands.onSeekResult,
    onSeek: timelineCommands.onSeek,
    onPlay: timelineCommands.onPlay,
  };
  const latestTimelineProps = useRef(timelineBindingProps);
  latestTimelineProps.current = timelineBindingProps;
  const insertMonitor = useRef<HTMLDivElement>(null);
  const [preparingInsert, setPreparingInsert] = useState(false);
  const insertLane = useRef<HTMLDivElement>(null);
  const activateInsert = useCallback((active: boolean) => {
    if (active) inspectorCurrent.current.pause();
    setPreparingInsert(active);
  }, []);
  const insertMonitorContext = useMemo(
    () => ({
      get target() {
        return insertMonitor.current;
      },
      lane: insertLane,
      frameRate: state.exporter.index?.frameRate,
      duration: state.source.duration,
      active: preparingInsert,
      activate: activateInsert,
    }),
    [activateInsert, preparingInsert, state.source.duration, state.exporter.index?.frameRate]
  );
  const inspectorSequence = useReviewSequenceControls({
    resource,
    sequence: state.snapshot.document.sequence,
    focus: state.sequenceSelection,
    inspector: true,
    compositionLocked: !!state.advanced.ui.lockedTracks?.composition,
    prepareTrackEdit: state.advancedState.drainLocal,
    range: state.playbackRange?.result ?? activeTimelineRange,
    previewJoin(start, end) {
      state.pause();
      state.setPlaybackRange({ start, end, result: { start, end } });
      void state.play();
    },
    cuts: state.editing.sequence,
    active: trackNavigation.track === 'source',
    editing: !!state.editing.mode,
    blocked: busy || editing.exporter.phase !== 'idle',
    commands: state.commands,
    time: state.timeline.outputTime ?? state.time,
    duration: state.source.duration,
    selectedObject: state.activeSelection.kind !== 'none',
    openItem: timelineCommands.onInteractionAdded,
    selectTrack() {
      timelineCommands.onPlaybackRange(null);
      timelineCommands.onClearSelection();
      timelineCommands.onOpenTrack('source');
    },
    seek: timelineCommands.onSeekResult,
  });
  if (!editorReady) {
    return (
      <ReviewModeChoice
        resource={resource}
        filename={resource.filename}
        onSelect={state.setMode}
        onBack={onBack}
      />
    );
  }
  const editor = (
    <ReviewInboxContext.Provider
      value={
        import.meta.env.MODE === 'standalone' || reviewLedger
          ? {
              session: resource.session,
              agent: reviewAgent,
              connection,
              document: snapshot.document,
              selection: state.activeSelection,
              navigation,
              current: () =>
                state.playbackRange
                  ? {
                      kind: 'range',
                      start: state.playbackRange.start,
                      end: state.playbackRange.end,
                    }
                  : {
                      kind: 'point',
                      time:
                        state.transport.getStatusSnapshot().position.source?.sourceTime ??
                        state.time,
                    },
            }
          : null
      }
    >
      <StructureProvider
        readAsset={previewInputs.commands.readAsset}
        key={resource.sequenceSource?.id}
        sequence={features.mode === 'advanced' ? snapshot.document.sequence : undefined}
        commands={state.commands}
        setNotice={state.sequenceSelection.setMoveNotice}
        tasksActive={navigation.shown === 'comments'}
        addTask={() => state.add(undefined, true)}
        openTasks={() => navigation.setSection('comments')}
        leaveTasks={trackNavigation.back}
        magnet={annotationMagnetEnabled}
        frameRate={state.exporter.index?.frameRate}
        duration={state.source.duration}
        time={state.timeline.outputTime ?? state.time}
        clipId={state.sequenceSelection.clipId}
        group={state.sequenceSelection.group}
        range={state.playbackRange?.result ?? activeTimelineRange}
        playing={state.playing}
        busy={busy || exporterBusy || voiceover.recording || preparingInsert}
        read={state.transport.readPosition}
        subscribe={state.transport.subscribePosition}
        submit={(command) =>
          new Promise((resolve, reject) => {
            const context = state.commands.capture();
            if (
              !context ||
              (context.document.sequence !== snapshot.document.sequence &&
                !sameReviewValue(context.document.sequence, snapshot.document.sequence))
            ) {
              reject(new Error('stale'));
              return;
            }
            const commit = () => {
              void resource.session
                .commitSequence(command, {
                  available: () => state.commands.isCurrent(context, 'temporal'),
                })
                .then(resolve, reject);
            };
            if ('value' in command) commit();
            else state.commands.admit(context, commit, () => reject(new Error('refused')));
          })
        }
        seek={timelineCommands.onSeekResult}
        pause={state.transport.pause}
        play={() => {
          void state.transport.play();
        }}
        active={() => state.transport.getStatusSnapshot().playing}
        select={(r) =>
          state.setPlaybackRange(
            r ? { start: r.start, end: r.end, result: { start: r.start, end: r.end } } : null
          )
        }
        intro={
          (editing.exporter.presentationDuration?.segments.find((s) => s.name === 'main')
            ?.startUs ?? 0) / 1e6
        }
        download={(r) =>
          state.beforeAction(() => {
            void editing.exporter.downloadSelection({
              kind: 'range',
              start: r.start,
              end: r.end,
              result: { start: r.start, end: r.end },
            });
          })
        }
      >
        <SequenceSoundSelection value={soundSelection}>
          <ReviewSelectionActionsSurface
            clipboard={
              state.advanced.ui.mode === 'advanced'
                ? {
                    resource,
                    commands: state.commands,
                    focus: state.sequenceSelection,
                    readGraphics: () => state.annotationEffects.layout.read()?.ids,
                    duration: snapshot.document.sequence
                      ? state.timeline.resultDuration
                      : state.source.duration,
                    flush: state.drainAdvanced,
                    notice: state.setMessage,
                    select: (item) =>
                      state.setActiveSelection(item, undefined, { kind: 'preserve' }),
                  }
                : undefined
            }
            selection={activeSelection}
            canSelectInterval={canSelectInterval}
            onSelectInterval={
              pendingKeyPressSelected
                ? undefined
                : (keys) =>
                    state.beforeAction(() => {
                      const range = resolveSelectionInterval(keys);
                      if (!range) return;
                      applyInterval(range);
                    })
            }
            fragmentAction={
              pendingKeyPressSelected
                ? undefined
                : (keys) => (
                    <ReviewTimelineFragment
                      state={{ ...state, advanced: selectionAdvanced }}
                      keys={keys}
                      onSelectInterval={applyInterval}
                      onPreview={quickPreview.open}
                    />
                  )
            }
            onSelectKey={(key) => {
              if (!key) {
                state.setActiveSelection({ kind: 'none' });
                return;
              }
              const selection = resolveReviewTimelineSelection(key, selectionAdvanced);
              if (!selection) return;
              if (selection.kind === 'cursor-focus') {
                const point = state.cursorFocusKeys.find((point) => point.id === selection.id);
                if (point)
                  state.selectCursorFocusKey(point.id, point.sourceTime, { kind: 'preserve' });
              } else state.setActiveSelection(selection, undefined, { kind: 'preserve' });
              navigation.setSection('selected');
            }}
            visible={selectionActionsVisible}
            disabled={selectionActionsDisabled}
          >
            <ReviewPlaybackPresentationClockContext.Provider value={state.playheadClock}>
              <ReviewPreviewRendererContext.Provider
                value={previewPreferences.preferences.renderer}
              >
                <DrawerHeaderContext value={drawerCommands}>
                  {projectCommands.sourcePicker}
                  {projectCommands.exitPrompt}
                  {projectCommands.duplicateNotice}
                  <ReviewAnnotationIssue
                    editor={state.annotationEffects}
                    busy={historyBusy || advanced.ui.mode !== 'advanced'}
                    admit={state.beforeAction}
                  />
                  {firstTake &&
                    directTake?.textId &&
                    !state.text.captions.enabled &&
                    snapshot.document.advancedContent.text?.fragments.some(
                      (fragment) => fragment.id === directTake.textId
                    ) && (
                      <ReviewIssue
                        id="direct-voice-subtitles"
                        tone="warning"
                        actions={
                          <ReviewButton
                            label={translate('gallery.videoReview.textTrack')}
                            disabled={busy || voiceover.recording}
                            onClick={() => {
                              trackNavigation.openTrack('text');
                              setDirectTake(null);
                            }}
                          />
                        }
                      >
                        {translate('gallery.videoReview.aiVoiceoverHidden')}
                      </ReviewIssue>
                    )}
                  {!snapshot.error && state.advancedFailed && (
                    <ReviewIssue
                      id="save"
                      tone="error"
                      priority="save"
                      actions={
                        <ReviewButton
                          label={translate('gallery.videoReview.retry')}
                          disabled={busy || voiceover.recording}
                          onClick={() => void state.run(state.retryAdvanced)}
                        />
                      }
                    >
                      {translate('gallery.videoReview.saveFailed')}
                    </ReviewIssue>
                  )}
                  {!snapshot.error && !state.advancedFailed && state.actionFailure && (
                    <ReviewIssue
                      id="action"
                      tone="error"
                      priority="save"
                      onDismiss={state.dismissActionFailure}
                    >
                      {state.actionFailure}
                    </ReviewIssue>
                  )}
                  {state.playbackFailure && (
                    <ReviewIssue
                      id="playback"
                      tone="error"
                      dataUi="gallery.videoReview.feedback"
                      onDismiss={state.dismissPlaybackFailure}
                    >
                      {reviewPlaybackFailureMessage(state.playbackFailure)}
                    </ReviewIssue>
                  )}
                  <ReviewEditorPresentationDialog preview={joinPreview} />
                  <ReviewFragmentQuickPreviewDialog preview={quickPreview} />
                  <InsertMonitorContext.Provider value={insertMonitorContext}>
                    <div
                      ref={panels.attachContainer}
                      data-ui="gallery.videoReview.workspace"
                      onPointerDownCapture={(event) => {
                        if (!(
                          event.target instanceof Element &&
                          event.target.closest('[data-ui="gallery.videoReview.timePlane"]')
                        )) {
                          state.timelinePointer.clear();
                        }
                        const field =
                          event.target instanceof Element
                            ? event.target.closest(
                                [
                                  'textarea,input:not([type])',
                                  'input:is([type="text"],[type="number"],[type="search"])',
                                  '[contenteditable]:not([contenteditable="false"])',
                                ].join(',')
                              )
                            : null;
                        const continuingFieldEdit =
                          field !== null &&
                          field === event.currentTarget.ownerDocument.activeElement;
                        if (event.button === 0 && !continuingFieldEdit)
                          state.advancedState.endTyping();
                        interruptParameterPlayback(event.target);
                      }}
                      onPointerUpCapture={(event) => {
                        if (!(
                          event.target instanceof Element &&
                          event.target.closest('[data-ui="gallery.videoReview.timePlane"]')
                        )) {
                          state.abandonTimelinePointer(event.pointerId);
                        }
                      }}
                      onPointerCancelCapture={(event) => {
                        if (!(
                          event.target instanceof Element &&
                          event.target.closest('[data-ui="gallery.videoReview.timePlane"]')
                        )) {
                          state.timelinePointer.clear(event.pointerId);
                        }
                      }}
                      onKeyDownCapture={() => {
                        state.timelinePointer.clear();
                      }}
                      onFocusCapture={(event) => interruptParameterPlayback(event.target)}
                      style={{
                        ...workspaceColor.style,
                        gridTemplateColumns: `minmax(0,1fr) ${panels.inspectorWidth}px`,
                        gridTemplateRows: `minmax(0,1fr) ${timelineRow}`,
                      }}
                      className="relative grid h-full min-h-0 min-w-0"
                    >
                      <div ref={insertMonitor} className="review-insert-monitor" />
                      <div
                        className="contents"
                        data-review-preview-branch
                        inert={voiceover.recording || preparingInsert}
                      >
                        <PreviewMonitorContext.Provider value={monitor.controls}>
                          <ReviewSequenceContext.Provider value={monitor.picture}>
                            <ReviewRecordingHistoryContext.Provider value={recordingHistorySource}>
                              <ReviewPreviewHost
                                latest={latestPreviewProps}
                                locale={locale}
                                scene={previewInputs.scene}
                                request={previewInputs.request}
                                commands={previewInputs.commands}
                                annotationMagnetEnabled={annotationMagnetEnabled}
                                liveSeekHost={liveSeek.host}
                                liveSeekSubscribeVisible={liveSeek.subscribeVisible}
                                liveSeekReadVisible={liveSeek.readVisible}
                                cutTransitionPreview={cutTransitionPreview}
                                previewPreferences={previewPreferences.preferences}
                                sceneActive={previewSceneActive}
                                watermarkEditingAvailability={watermarkEditingAvailability}
                                time={state.time}
                                sceneOutputTime={state.timeline.sceneOutputTime}
                                overlaysAdvanced={previewInputs.overlays.advanced}
                                selection={state.activeSelection}
                                displayRegion={state.displayRegion}
                                hoveredAnnotation={state.hoveredAnnotation}
                                selectedAnnotation={state.selected}
                                composerAnnotation={state.composer.annotation ?? undefined}
                                zoomSelection={state.zoom.selection}
                                zoomSelectedKeyId={state.zoom.selectedKeyId}
                                zoomSpatialTool={state.zoom.spatialTool}
                                zoomSpatialAxis={state.zoom.spatialAxis}
                                authoredZoom={state.advanced.zoom}
                                cursorPath={previewInputs.overlays.cursorPath}
                                cursorFocusKeys={state.cursorFocusKeys}
                                cursorMotionSelected={state.cursorMotion.selected}
                                cursorMotionPointId={state.cursorMotion.pointId}
                                hasCursorMotionOverlay={!!state.cursorMotion.overlay}
                                cursorFollow={previewInputs.overlays.cursorFollow}
                                cursorMotionEnabled={previewInputs.overlays.cursorMotionEnabled}
                                annotationEditingEnabled={
                                  previewInputs.overlays.annotationEditingEnabled
                                }
                                mouseTrackLocked={Boolean(state.advanced.ui.lockedTracks?.mouse)}
                                annotationEffectsLane={state.annotationEffects.lane}
                                annotationEffectsPreviewLane={state.annotationEffects.previewLane}
                                annotationEffectsGestureId={state.annotationEffects.gestureId}
                                annotationEffectsPlacementGestureActive={
                                  state.annotationEffects.placementGestureActive
                                }
                                annotationSnapshots={
                                  state.snapshot.snapshot.workspace.effectSnapshots
                                }
                                webcamPlacement={state.webcam.placement}
                                webcamResourceAttempt={state.webcam.resourceAttempt}
                                webcamSelection={state.webcam.selection}
                                webcamTime={state.webcam.time}
                                webcamSourceTime={state.webcam.sourceTime}
                                watermarkPending={state.watermark.pending}
                                watermarkRetryGeneration={state.watermark.resourceRetryGeneration}
                                busy={state.busy}
                                playing={state.playing}
                                recovering={state.recovering}
                                preparingPlayback={!!state.preparingPlayback}
                                exporting={editing.exporter.phase !== 'idle'}
                                historyFailed={state.history.failed}
                                historyInitialLoading={state.history.initialLoading}
                                historyIncomplete={state.history.incomplete}
                                webcamFailed={state.webcam.failed}
                                webcamPending={state.webcam.pending}
                                backgroundPending={state.backgroundImport.pending}
                              />
                            </ReviewRecordingHistoryContext.Provider>
                          </ReviewSequenceContext.Provider>
                        </PreviewMonitorContext.Provider>
                      </div>
                      <PendingFocusOwners.Provider value={state.advancedState.pendingFocusOwners}>
                        <ReviewSequenceContext.Provider value={visualPreview}>
                          <PreviewMonitorContext.Provider value={monitor.controls}>
                            <SequenceControlsContext.Provider value={inspectorSequence}>
                              <ReviewInspectorHost
                                latest={latestInspectorProps}
                                backLabel={trackNavigation.backLabel}
                                inspectorTrack={trackNavigation.track}
                                trackView={trackNavigation.view}
                                recording={voiceover.recording}
                                recordingLayer={inspectorRecordingLayer}
                                preview={inspectorPreview}
                                editHistory={inspectorEditHistory}
                                navigationShown={navigation.shown}
                                navigationContext={navigation.context}
                                navigationRecordingShown={navigation.recordingShown}
                                panelsEnabled={panelsEnabled}
                                inspectorResizeSize={panels.inspector.size}
                                inspectorResizeMin={panels.inspector.min}
                                inspectorResizeMax={panels.inspector.max}
                                fullHeight={fullHeight || voiceover.recording}
                                resource={resource}
                                document={snapshot.document}
                                workspaceProject={snapshot.snapshot.workspace.project}
                                aggregateId={snapshot.snapshot.workspace.aggregateId}
                                sourceAssetId={snapshot.snapshot.workspace.sourceAssetId}
                                effectSnapshots={snapshot.snapshot.workspace.effectSnapshots}
                                advanced={inspectorAdvanced}
                                scene={inspectorScene}
                                activeSelection={state.activeSelection}
                                pendingKeyPress={state.pendingKeyPress}
                                selection={state.selection}
                                playbackRange={state.playbackRange}
                                selected={state.selected}
                                busy={state.busy}
                                playing={state.playing}
                                cursorFocusPath={state.cursorFocusPath}
                                cursorFocusKeys={state.cursorFocusKeys}
                                historyInitialLoading={state.history.initialLoading}
                                historyFailed={state.history.failed}
                                historyIncomplete={state.history.incomplete}
                                cursorHistoryCapability={state.cursorHistoryCapability}
                                projectedMarkers={state.projected.markers}
                                captureCapabilities={state.projected.captureCapabilities}
                                segments={segments}
                                resultDuration={state.timeline.resultDuration}
                                annotationEffectsLane={state.annotationEffects.lane}
                                annotationEffectsPreviewLane={state.annotationEffects.previewLane}
                                canvasGraphicsActive={state.annotationEffects.canvasActive}
                                annotationEffectsPending={state.annotationEffects.pending}
                                annotationEffectsGestureId={state.annotationEffects.gestureId}
                                annotationEffectsPlacementGestureActive={
                                  state.annotationEffects.placementGestureActive
                                }
                                cursorMotionEnabled={state.cursorMotion.enabled}
                                cursorMotionPointId={state.cursorMotion.pointId}
                                textSelectedId={state.text.selectedId}
                                zoomSelection={state.zoom.selection}
                                zoomSelectedKeyId={state.zoom.selectedKeyId}
                                zoomLinkSelection={state.zoom.linkSelection}
                                zoomDrawing={state.zoom.drawing}
                                zoomInsertionType={state.zoom.insertionType}
                                zoomSpatialTool={state.zoom.spatialTool}
                                zoomSpatialAxis={state.zoom.spatialAxis}
                                webcamCamera={state.webcam.camera}
                                webcamPending={state.webcam.pending}
                                webcamFailed={state.webcam.failed}
                                webcamResourceAttempt={state.webcam.resourceAttempt}
                                webcamSelection={state.webcam.selection}
                                webcamPlacement={state.webcam.placement}
                                watermarkSettings={state.watermark.settings}
                                watermarkPending={state.watermark.pending}
                                watermarkError={state.watermark.error}
                                watermarkImagePreviewUrl={state.watermark.imagePreviewUrl}
                                watermarkRetryGeneration={state.watermark.resourceRetryGeneration}
                                presentationSettings={state.presentation.settings}
                                presentationPending={state.presentation.pending}
                                presentationPicker={state.presentation.picker}
                                presentationError={state.presentation.error}
                                backgroundImportPending={state.backgroundImport.pending}
                                backgroundImportFailed={state.backgroundImport.failed}
                                sourceStylesSelectedId={state.sourceStyles.selectedId}
                                sourceStylesBackgroundPreview={state.sourceStyles.backgroundPreview}
                                composerAnnotation={composer.annotation}
                                composerBefore={composer.before}
                                composerFinishing={composer.finishing}
                                composerFocusVersion={composer.focusVersion}
                                composerSwitchRefusal={composer.switchRefusal}
                                editingSelected={editing.selected}
                                editingMode={editing.mode}
                                exporterIndex={editing.exporter.index}
                                exporterPhase={editing.exporter.phase}
                                exporterResult={inspectorExporterResult}
                                exporterProgress={editing.exporter.progress}
                                exporterFailed={editing.exporter.failed}
                                exporterFailureDetail={editing.exporter.failureDetail}
                                exporterCompletion={editing.exporter.completion}
                                exporterBlocked={editing.exporter.blocked}
                                exporterCheckingCodecs={editing.exporter.checkingCodecs}
                                exporterSizeEstimate={editing.exporter.sizeEstimate}
                                exporterRenderSettings={editing.exporter.renderSettings}
                                exporterPresentationDuration={editing.exporter.presentationDuration}
                                exporterHasBookends={editing.exporter.hasBookends}
                                audioAssets={audio.assets}
                                audioSelected={audio.selected}
                                audioSelectedOriginal={audio.selectedOriginal}
                                audioOriginalTool={audio.originalTool}
                                effectiveEdits={effectiveEdits}
                              />
                            </SequenceControlsContext.Provider>
                          </PreviewMonitorContext.Provider>
                        </ReviewSequenceContext.Provider>
                      </PendingFocusOwners.Provider>
                      <div
                        inert={voiceover.recording}
                        ref={panels.timeline}
                        style={
                          panelsEnabled && panels.timelineResize.min > 120
                            ? ({
                                '--timeline-min': `${panels.timelineResize.min}px`,
                              } as CSSProperties)
                            : undefined
                        }
                        className={
                          `relative ${voiceover.recording ? 'opacity-50' : ''} ` +
                          (fullHeight || voiceover.recording
                            ? 'col-start-1 row-start-2 min-h-0 min-w-0'
                            : 'col-span-full min-h-0 min-w-0')
                        }
                      >
                        {panelsEnabled ? (
                          <ReviewPanelResizeHandle resize={panels.timelineResize} />
                        ) : null}
                        <ReviewTimelinePointerCaptureContext.Provider value={state.timelinePointer}>
                          <PendingFocusOwners.Provider
                            value={state.advancedState.pendingFocusOwners}
                          >
                            <ReviewTimelineFeed
                              editTask={timelineCommands.editTask}
                              fixedCommentIds={fixedCommentIds}
                              lockedTaskIds={lockedTaskIds}
                              latest={latestTimelineProps}
                              sequenceSelection={state.sequenceSelection}
                              sequence={state.layoutSequence}
                              locale={locale}
                              commands={state.commands}
                              cursorArchiveAvailable={state.cursorArchiveAvailable}
                              navigationRevision={state.navigationRevision}
                              annotationSourceId={state.snapshot.snapshot.workspace.sourceAssetId}
                              annotationToolCancellation={state.annotationToolCancellation}
                              effectSnapshots={timelineEffectSnapshots}
                              fillHeight={panels.timelineHeight !== null}
                              playbackRange={state.playbackRange}
                              noteRangeSelection={noteRangeSelection}
                              zoomAnchor={state.zoomAnchor}
                              authoredSelectionDisplay={state.authoredSelectionDisplay}
                              edits={snapshot.document.edits}
                              annotations={markers}
                              selectedAnnotationId={selectedAnnotationId}
                              hoveredAnnotation={state.hoveredAnnotation}
                              sourceDuration={state.source.duration}
                              sourceWidth={state.source.width}
                              sourceHeight={state.source.height}
                              busy={busy}
                              composerBusy={!!composer.before}
                              selection={state.selection}
                              activeSelection={state.activeSelection}
                              advanced={timelineAdvanced}
                              resultDuration={state.timeline.resultDuration}
                              outputTime={state.timeline.outputTime}
                              time={state.time}
                              playing={state.playing}
                              markers={state.projected.markers}
                              captureCapabilities={state.projected.captureCapabilities}
                              cursorFocusKeys={state.cursorFocusKeys}
                              waveforms={waveforms}
                              exportActive={navigation.shown === 'export'}
                              commentsActive={navigation.shown === 'comments'}
                              canBackup={timelineCanBackup}
                              canNewProject={timelineCanNewProject}
                              manualSaveEnabled={!snapshot.autosaveEnabled}
                              liveSeekEnabled={liveSeek.enabled}
                              liveSeekAvailable={liveSeek.available}
                              editingMode={editing.mode}
                              editingCutting={editing.cutting}
                              editingRate={editing.rate}
                              editingAudio={editing.audio}
                              editingFreezing={!!editing.freezing}
                              editingSelected={editing.selected}
                              exporterIndex={editing.exporter.index}
                              exporterPhase={editing.exporter.phase}
                              audioAssets={audio.assets}
                              audioOriginalTool={audio.originalTool}
                              audioOriginalRangeSelected={audio.originalRangeSelected}
                              zoomDrawing={zoom.drawing}
                              zoomInsertionType={zoom.insertionType}
                              sourceStylesCanAdd={state.sourceStyles.canAdd}
                              sourceStylesAddHint={state.sourceStyles.addHint}
                              annotationEffectsLane={timelineAnnotationLane}
                              canvasGraphicsActive={state.annotationEffects.canvasActive}
                              annotationEffectsPending={state.annotationEffects.pending}
                              interactionPendingKeyPress={state.interactionEditor.pendingKeyPress}
                              interactionHasInsertionRange={
                                !!state.interactionEditor.insertionRange
                              }
                              cursorMotionEnabled={state.cursorMotion.enabled}
                              cursorMotionCanAdd={state.cursorMotion.canAdd}
                              cursorMotionCanAddPoint={state.cursorMotion.canAddPoint}
                              webcamAvailable={state.webcam.available}
                              webcamHasCamera={!!state.webcam.camera}
                              webcamPending={state.webcam.pending}
                              webcamFailed={state.webcam.failed}
                              webcamAuthoredPositions={state.webcam.authoredPositions}
                              webcamAuthoredHiddenRanges={state.webcam.authoredHiddenRanges}
                              webcamHasHideRange={!!state.webcam.hideRange}
                            />
                          </PendingFocusOwners.Provider>
                        </ReviewTimelinePointerCaptureContext.Provider>
                      </div>
                    </div>
                  </InsertMonitorContext.Provider>
                  {music.drawer && (
                    <ReviewAudioLibraryDrawer
                      {...music.drawer}
                      restoreOnRemoval
                      restoreFocus={() => {
                        if (music.drawer?.anchor?.isConnected) return music.drawer.anchor;
                        const openerLabel = translate(
                          music.drawer?.lane === 'voiceover'
                            ? 'gallery.videoReview.audioImport'
                            : 'gallery.videoReview.musicLibrary'
                        );
                        return (
                          Array.from(
                            panels.timeline.current?.querySelectorAll<HTMLButtonElement>(
                              'button'
                            ) ?? []
                          ).find((button) => button.getAttribute('aria-label') === openerLabel) ??
                          null
                        );
                      }}
                      label={translate(
                        music.drawer.lane === 'voiceover'
                          ? 'gallery.videoReview.audioImport'
                          : 'gallery.videoReview.musicLibrary'
                      )}
                    />
                  )}
                </DrawerHeaderContext>
              </ReviewPreviewRendererContext.Provider>
            </ReviewPlaybackPresentationClockContext.Provider>
          </ReviewSelectionActionsSurface>
        </SequenceSoundSelection>
      </StructureProvider>
    </ReviewInboxContext.Provider>
  );
  return (
    <ReviewProjectSoundProvider
      source={{
        resource,
        snapshot: state.snapshot,
        previewUi: advanced.ui,
        index: editing.exporter.index?.physical ?? editing.exporter.index,
        renderSettings: editing.exporter.renderSettings,
        cache: editing.exporter.mixCache,
      }}
      master={state.master}
      enabled={advanced.audio.normalization === 'tutorial-v1'}
      disabled={historyBusy || voiceover.recording}
      pending={state.advancedState.pending}
      peaks={{
        duration: state.timeline.resultDuration,
        pause: state.pause,
        playing: state.playing,
        change: (peakReduction) =>
          state.beforeAction(() => {
            state.pause();
            state.advancedState.setAudio(
              ({ peakReduction: _old, ...audio }) =>
                peakReduction ? { ...audio, peakReduction } : audio,
              true
            );
          }),
      }}
      onEnabled={(enabled) =>
        state.beforeAction(() => {
          state.advancedState.setAudio(
            ({ normalization: _old, ...audio }) =>
              enabled ? { ...audio, normalization: 'tutorial-v1' } : audio,
            true
          );
        })
      }
      onOpen={(trigger) => {
        if (trackNavigation.project) trackNavigation.project.choose('source', 'sound');
        else navigation.openPreview(trigger, 'sound');
      }}
      onSeek={(time) =>
        state.beforeAction(() => {
          state.pause();
          state.seekResult(time);
        })
      }
      onBookend={onJoinPreview ?? joinPreview.open}
    >
      <SpeedRampProvider>{editor}</SpeedRampProvider>
    </ReviewProjectSoundProvider>
  );
}

/** Native modal owns focus/inert; Escape cancels drawing, header navigation exits after recovery flush. */
export function VideoReview({
  route,
  feedback,
  connected,
  requireExisting,
  aggregateId,
  sourceMediaId,
  onBack,
  onClose = onBack,
  onNewProject,
  onDuplicateProject,
  onJoinPreview,
}: {
  route?: { publish(id: string, kind: 'workspace' | 'media'): void; clear(id: string): void };
  feedback?: ReactNode;
  connected?: LoadedReview | WorkspaceOnlyReview;
  requireExisting?: boolean;
  onNewProject?: (sourceId?: string) => Promise<void>;
  onDuplicateProject?: (() => Promise<void>) | undefined;
  onJoinPreview?: ((slot: 'intro' | 'outro', target?: 'fade' | 'join') => void) | undefined;
  aggregateId: string;
  sourceMediaId?: string;
  onBack(): void;
  onClose?(): void;
}) {
  useAppLocale();
  const [active, setActive] = useState<{
    aggregateId: string;
    sourceMediaId?: string | undefined;
    requireExisting?: boolean | undefined;
    openedCopyName?: string | undefined;
  }>({ aggregateId, sourceMediaId });
  useEffect(() => setActive({ aggregateId, sourceMediaId }), [aggregateId, sourceMediaId]);
  const { resource, workspaceOnly, failed, retry } = useLoadedReview(
    active.aggregateId,
    active.sourceMediaId,
    connected,
    active.requireExisting ?? requireExisting,
    'sequence'
  );
  const opened = resource ?? workspaceOnly;
  useEffect(() => {
    if (!route) return;
    let routeId: string | undefined;
    const loaded =
      resource &&
      (resource.snapshot.workspace.aggregateId === active.aggregateId ||
        (!active.sourceMediaId && resource.original?.mediaId === active.aggregateId));
    const publishRoute = () => {
      let proposed = active.sourceMediaId ?? active.aggregateId;
      if (loaded) {
        const workspace = resource.session.getSnapshot().snapshot.workspace;
        if (!resource.original || workspace.revision > resource.snapshot.workspace.revision)
          proposed = workspace.aggregateId;
      }
      if (proposed === routeId) return;
      routeId = proposed;
      route.publish(routeId, proposed === active.sourceMediaId ? 'media' : 'workspace');
    };
    publishRoute();
    const unsubscribe =
      loaded && resource.original ? resource.session.subscribe(publishRoute) : null;
    return () => {
      unsubscribe?.();
      if (routeId !== undefined) route.clear(routeId);
    };
  }, [active, resource, route]);
  return (
    <ReviewDialog>
      {opened ? (
        <ReviewPresetDrawerProvider
          key={`${opened.snapshot.workspace.aggregateId}:${opened.snapshot.workspace.createdAt}`}
        >
          <ReviewFeedbackProvider>
            {feedback}
            <BackgroundLibraryContext value={ReviewImageLibrary}>
              <ReviewTrackRevealProvider>
                <ReviewRemovalProvider session={opened.session}>
                  <ReviewSequenceWorkspace resource={opened} onBack={onBack} onClose={onClose}>
                    {(loaded) => (
                      <ReviewEditor
                        resource={loaded}
                        onProjectCreated={(id, originalId, sourceId) => {
                          if (onNewProject) return onNewProject(sourceId);
                          setActive({ aggregateId: id, sourceMediaId: originalId });
                        }}
                        onProjectDuplicated={(copyId, copyName) => {
                          setActive({
                            aggregateId: copyId,
                            requireExisting: true,
                            openedCopyName: copyName,
                          });
                        }}
                        onConnectedDuplicate={onDuplicateProject}
                        openedCopyName={
                          active.aggregateId === loaded.snapshot.workspace.aggregateId
                            ? active.openedCopyName
                            : undefined
                        }
                        onBack={onBack}
                        onClose={onClose}
                        onJoinPreview={onJoinPreview}
                      />
                    )}
                  </ReviewSequenceWorkspace>
                </ReviewRemovalProvider>
              </ReviewTrackRevealProvider>
            </BackgroundLibraryContext>
          </ReviewFeedbackProvider>
        </ReviewPresetDrawerProvider>
      ) : (
        <ReviewLoadStatus failure={failed} onBack={onBack} onRetry={retry} />
      )}
    </ReviewDialog>
  );
}

/** Inspector navigation owns selection context and explicit export requests. */
function useReviewEditorNavigation(
  state: ReturnType<typeof useReviewEditorState>,
  recordingAvailable: boolean,
  keepNotes: boolean
) {
  const [exportRequest, requestExport] = useState(0);
  const pendingMarker: ReviewTelemetryMarker | undefined =
    state.pendingKeyPress &&
    state.activeSelection.kind === 'telemetry' &&
    state.activeSelection.ref.kind === 'action' &&
    state.activeSelection.ref.id === state.pendingKeyPress.id
      ? {
          timeDomain: 'result',
          ref: { kind: 'action', id: state.pendingKeyPress.id },
          eventType: 'KEY',
          start: state.pendingKeyPress.start,
          end: state.pendingKeyPress.end,
        }
      : undefined;
  const currentItem =
    state.activeSelection.kind === 'none' && !state.editing.mode
      ? sequenceInspectorItem(
          state.snapshot.document.sequence,
          state.sequenceSelection,
          state.advanced.ui.mode,
          state.playbackRange?.result ??
            state.playbackRange ??
            (state.selection.kind === 'range' ? state.selection : null)
        )
      : undefined;
  const navigation = useReviewInspectorNavigation({
    beforeAction: state.beforeAction,
    keepNotes,
    contextKey: currentItem?.key ?? reviewInspectorContext(state),
    contextSelection: state.activeSelection,
    selectionLabel:
      currentItem?.label ??
      reviewSelectionLabel({
        selection: state.activeSelection,
        markers: pendingMarker
          ? [...state.projected.markers, pendingMarker]
          : state.projected.markers,
        advanced: state.advanced,
        editing: state.editing,
      }),
    settingsAvailable: state.advanced.ui.mode === 'advanced',
    exportAvailable: true,
    recordingAvailable,
    exportRequest,
  });
  const pendingKeyPressId = state.pendingKeyPress?.id ?? null;
  const { discardPendingKeyPress } = state;
  const pendingShown = useRef<string | null>(null);
  useEffect(() => {
    if (!pendingKeyPressId) {
      pendingShown.current = null;
      return;
    }
    if (navigation.shown === 'selected') {
      pendingShown.current = pendingKeyPressId;
      return;
    }
    if (pendingShown.current === pendingKeyPressId) discardPendingKeyPress();
  }, [pendingKeyPressId, navigation.shown, discardPendingKeyPress]);
  const historyCommands = {
    onNavigateCursorFocus: (time: number, key?: (typeof state.cursorFocusKeys)[number]) => {
      state.selectCursorFocusKey(key?.id, time);
      navigation.setSection('selected');
    },
    onMoveCursorFocus: state.moveCursorFocusKey,
    onCursorFocusKey: (
      key: Parameters<
        NonNullable<Parameters<typeof ReviewTimelineBinding>[0]['onCursorFocusKey']>
      >[0]
    ) => {
      state.selectCursorFocusKey(key.id, key.sourceTime);
      navigation.setSection('selected');
    },
    onAddCursorFocusKey: (time: number) => {
      state.addCursorFocusKey(time);
      navigation.setSection('selected');
    },
    onMarker: (marker: Parameters<Parameters<typeof ReviewTimelineBinding>[0]['onMarker']>[0]) => {
      if (!state.canStart()) return;
      state.setActiveSelection({ kind: 'telemetry', ref: marker.ref });
      navigation.setSection('selected');
    },
  };
  const trackNavigation = useReviewInspectorTrackNavigation({
    styleLane: state.advanced.ui.mode === 'advanced' && state.sequenceSelection.styleLane,
    navigation,
    selection: state.activeSelection,
    beforeAction: state.beforeAction,
    cancelAnnotation: state.annotationToolCancellation,
    setDrawing: state.zoom.setDrawing,
    setCutting: state.editing.setCutting,
    setAudioTool: state.audio.setOriginalTool,
    setAudioRange: state.audio.setOriginalRangeSelected,
    select: state.setActiveSelection,
  });
  return { navigation, requestExport, historyCommands, trackNavigation };
}

type EditorState = ReturnType<typeof useReviewEditorState>;
type StageProps = Parameters<typeof ReviewStageBinding>[0];
type PreviewEditorInput = Pick<
  EditorState,
  | 'busy'
  | 'playing'
  | 'voiceoverSilent'
  | 'time'
  | 'playheadClock'
  | 'seekRevision'
  | 'setMessage'
  | 'beforeAction'
  | 'play'
  | 'setActiveSelection'
  | 'seek'
  | 'keyCues'
  | 'clickCues'
  | 'source'
  | 'video'
  | 'displayRegion'
  | 'onTime'
  | 'setSelection'
  | 'onMediaPlayback'
  | 'onEnded'
  | 'onMediaError'
  | 'recovering'
> & {
  layerClicks?: EditorState['layerClicks'];
  transport?: EditorState['transport'];
  hoveredAnnotation?: EditorState['hoveredAnnotation'];
  selected?: EditorState['selected'];
  onMediaReady?: EditorState['onMediaReady'];
  preparingPlayback?: EditorState['preparingPlayback'];
  cursorMotion?: EditorState['cursorMotion'];
  history?: EditorState['history'];
  setCursorFocusPath?: EditorState['setCursorFocusPath'];
  selectCursorFocusKey?: EditorState['selectCursorFocusKey'];
  cursorFocusPath?: EditorState['cursorFocusPath'];
  cursorFocusKeys?: EditorState['cursorFocusKeys'];
  annotationEffects?: EditorState['annotationEffects'];
  activeSelection?: EditorState['activeSelection'];
  canStart?: EditorState['canStart'];
  projected?: Pick<EditorState['projected'], 'markers'>;
  setMode?: EditorState['setMode'];
  setInteractionTimeline?: EditorState['setInteractionTimeline'];
  setClickAnimations?: EditorState['setClickAnimations'];
  setKeyAnimations?: EditorState['setKeyAnimations'];
  text: Pick<EditorState['text'], 'jump'>;
  features: Pick<
    EditorState['features'],
    | 'cursorAppearance'
    | 'cursorMotions'
    | 'recordedCursor'
    | 'webcam'
    | 'canvas'
    | 'sourceFilters'
    | 'sourceStyles'
    | 'windowHeader'
    | 'zoomRegions'
    | 'background'
    | 'zoomApplied'
    | 'zoomTrackVisible'
    | 'overlaysVisible'
    | 'annotationEffects'
  >;
  composer: Pick<EditorState['composer'], 'annotation' | 'change'>;
  snapshot: {
    document: Pick<EditorState['snapshot']['document'], 'edits' | 'annotations'>;
  };
  webcam: Pick<EditorState['webcam'], 'failed' | 'pending' | 'retry'> &
    NonNullable<StageProps['webcam']>['editor'];
  seekResult?: EditorState['seekResult'];
  timeline: Pick<EditorState['timeline'], 'sceneOutputTime' | 'resultDuration' | 'timeMap'> &
    Partial<Pick<EditorState['timeline'], 'readOutputTime' | 'outputTime'>>;
  editing: { exporter: Pick<EditorState['editing']['exporter'], 'phase'> };
  advanced: EditorState['advanced'];
  backgroundPreview?: EditorState['backgroundPreview'];
  sourceStyles?: Pick<EditorState['sourceStyles'], 'backgroundPreview'> | undefined;
  presentation: Pick<EditorState['presentation'], 'settings'>;
  watermark: Pick<
    EditorState['watermark'],
    'settings' | 'pending' | 'preview' | 'change' | 'onResourceError' | 'resourceRetryGeneration'
  >;
  exporter: Pick<EditorState['exporter'], 'retryAssetAvailability' | 'index' | 'renderSettings'>;
  backgroundImport: Pick<EditorState['backgroundImport'], 'pending'>;
  zoom: Pick<
    EditorState['zoom'],
    'selected' | 'previewRegion' | 'preview' | 'previewChanges' | 'change' | 'setSelection'
  > &
    Partial<
      Pick<EditorState['zoom'], 'revision' | 'changeAtRevision' | 'spatialTool' | 'spatialAxis'>
    >;
} & Pick<EditorState, 'readPosition'>;

const EMPTY_PREVIEW_EFFECT_SNAPSHOTS: ReviewPreviewInputs['overlays']['annotationSnapshots'] = [];

/** Root composition adapts editor owners once; preview consumers receive only their own ports. */
export function useReviewPreviewInputs(
  resource: Pick<LoadedReview, 'file' | 'url' | 'session'> &
    Partial<Pick<LoadedReview, 'telemetry'>>,
  state: PreviewEditorInput,
  cutTransitionPreview?: { editId: string; transition: ReviewTransitionSettings } | null
): ReviewPreviewInputs {
  const latest = useRef(state);
  latest.current = state;
  const segments = state.timeline.timeMap.getSegments();
  const advanced = state.advanced.ui.mode === 'advanced';
  const { captionsApplied: captionEnabled, annotationEffectsTrackVisible } =
    resolveQuickEditEffectiveFeatures(state.advanced);
  const captions = useMemo(
    () =>
      captionEnabled && state.advanced.captions
        ? {
            document: state.advanced.text,
            settings: state.advanced.captions,
            segments,
          }
        : undefined,
    [captionEnabled, state.advanced.text, state.advanced.captions, segments]
  );
  const previewWorkspace = resource.session.getSnapshot().snapshot.workspace;
  const effectSnapshots = previewWorkspace.effectSnapshots;
  const previousView = usesPreviousGraphicsSwitch(state.advanced)
    ? state.features.zoomApplied
    : undefined;
  const previewLane = state.annotationEffects?.previewLane;
  const annotationLane = useMemo(
    () =>
      previewLane
        ? visibleReviewGraphics(previewLane, annotationEffectsTrackVisible, previousView)
        : state.features.annotationEffects,
    [previewLane, previousView, annotationEffectsTrackVisible, state.features.annotationEffects]
  );
  const annotations = useMemo(
    () =>
      state.features.annotationEffects && annotationLane
        ? {
            lane: annotationLane,
            snapshots: effectSnapshots ?? [],
            segments,
          }
        : undefined,
    [state.features.annotationEffects, annotationLane, effectSnapshots, segments]
  );
  const profile = useMemo(() => {
    if (!state.exporter.index) return null;
    try {
      return resolveReviewOutputProfile(
        state.exporter.index,
        state.advanced,
        state.exporter.renderSettings
      );
    } catch {
      return null;
    }
  }, [state.exporter.index, state.advanced, state.exporter.renderSettings]);
  const dimensionsSupported = profile?.dimensionsSupported;
  const numerator = profile?.rate.numerator;
  const denominator = profile?.rate.denominator;
  const outerFadePlan = useMemo(() => {
    if (!advanced || !dimensionsSupported || numerator === undefined || denominator === undefined)
      return undefined;
    const result = planReviewPresentationSequence({
      settings: state.presentation.settings,
      mainDuration: state.timeline.resultDuration,
      fragmentOffset: 0,
      includeBookends: true,
      rate: { numerator, denominator },
    });
    return result.ok ? result.plan : undefined;
  }, [
    advanced,
    dimensionsSupported,
    numerator,
    denominator,
    state.presentation.settings,
    state.timeline.resultDuration,
  ]);
  const background = advanced
    ? (state.backgroundPreview ?? state.features.background)
    : state.features.background;
  const sourceStyleBase = useMemo(
    () => ({
      background,
      ...(state.features.windowHeader ? { windowHeader: state.features.windowHeader } : {}),
      ...(state.features.sourceFilters ? { sourceFilters: state.features.sourceFilters } : {}),
    }),
    [background, state.features.windowHeader, state.features.sourceFilters]
  );
  const projectedSourceStyles = useMemo(() => {
    if (!state.features.sourceStyles?.length) return undefined;
    const slices = projectQuickEditSourceStyles(
      state.features.sourceStyles,
      segments,
      sourceStyleBase
    );
    return slices.length ? slices : undefined;
  }, [state.features.sourceStyles, segments, sourceStyleBase]);
  const sourceStylePreviewId = advanced
    ? (state.sourceStyles?.backgroundPreview?.styleId ?? null)
    : null;
  const sourceStylePreviewBackground = advanced
    ? (state.sourceStyles?.backgroundPreview?.value ?? null)
    : null;
  const sourceStyles = useMemo(() => {
    if (!projectedSourceStyles) return undefined;
    if (!sourceStylePreviewId || !sourceStylePreviewBackground) return projectedSourceStyles;
    let changed = false;
    const next = projectedSourceStyles.map((slice) => {
      if (
        slice.styleId !== sourceStylePreviewId ||
        isQuickEditSourceStyleFamilyInherited(slice.style, 'background') ||
        slice.appearance.background === sourceStylePreviewBackground
      )
        return slice;
      changed = true;
      return {
        ...slice,
        style: { ...slice.style, background: sourceStylePreviewBackground },
        appearance: { ...slice.appearance, background: sourceStylePreviewBackground },
      };
    });
    return changed ? next : projectedSourceStyles;
  }, [projectedSourceStyles, sourceStylePreviewId, sourceStylePreviewBackground]);
  const effectiveEdits = useMemo(() => {
    const resolved = resolveQuickEditEffectiveEdits(
      state.snapshot.document.edits,
      state.advanced.ui.mode
    );
    if (!advanced || !cutTransitionPreview) return resolved;
    let changed = false;
    const next = resolved.map((edit) => {
      if (edit.kind !== 'cut' || edit.id !== cutTransitionPreview.editId || !edit.transition)
        return edit;
      changed = true;
      return { ...edit, transition: cutTransitionPreview.transition };
    });
    return changed ? next : resolved;
  }, [state.snapshot.document.edits, state.advanced.ui.mode, advanced, cutTransitionPreview]);
  const scene = useMemo<ReviewPreviewInputs['scene']>(
    () => ({
      source: state.source,
      canvas: state.features.canvas,
      sourceFilters: state.features.sourceFilters,
      ...(sourceStyles ? { sourceStyles } : {}),
      windowHeader: state.features.windowHeader,
      background,
      zoomRegions: state.features.zoomRegions,
      zoomApplied: state.features.zoomApplied,
      zoomTrackVisible: state.features.zoomTrackVisible,
      cursorAppearance: state.features.cursorAppearance,
      cursorMotions: state.features.cursorMotions,
      recordedCursor: state.features.recordedCursor,
      annotations: state.snapshot.document.annotations,
      edits: effectiveEdits,
      overlaysVisible: state.features.overlaysVisible,
      annotationEffects: annotations,
      captions,
      keyCues: state.keyCues,
      clickCues: state.clickCues,
      layerClicks: state.layerClicks,
      watermark: advanced ? state.watermark.settings : undefined,
      webcam: state.features.webcam,
      outerFadePlan,
    }),
    [
      state.source,
      state.features.canvas,
      state.features.sourceFilters,
      sourceStyles,
      state.features.windowHeader,
      background,
      state.features.zoomRegions,
      state.features.zoomApplied,
      state.features.zoomTrackVisible,
      state.features.cursorAppearance,
      state.features.cursorMotions,
      state.features.recordedCursor,
      state.snapshot.document.annotations,
      effectiveEdits,
      state.features.overlaysVisible,
      annotations,
      captions,
      state.keyCues,
      state.clickCues,
      state.layerClicks,
      advanced,
      state.watermark.settings,
      state.features.webcam,
      outerFadePlan,
    ]
  );
  const seekResultAvailable = state.seekResult !== undefined;
  const cursorPathAvailable = state.setCursorFocusPath !== undefined;
  const cursorKeyAvailable = state.selectCursorFocusKey !== undefined;
  const clickEditingAvailable = Boolean(
    state.setInteractionTimeline && state.setClickAnimations && state.projected
  );
  const commands = useMemo<ReviewPreviewInputs['commands']>(
    () => ({
      beforeAction: (action) => latest.current.beforeAction(action),
      play: () => latest.current.play(),
      seek: (time, snap) => latest.current.seek(time, snap),
      seekResult: seekResultAvailable ? (time) => latest.current.seekResult?.(time) : undefined,
      select: (value) => latest.current.setActiveSelection(value),
      selectClick: clickEditingAvailable
        ? (id) =>
            latest.current.setActiveSelection(
              { kind: 'telemetry', ref: { kind: 'action', id } },
              undefined,
              { kind: 'preserve' }
            )
        : undefined,
      moveClick: clickEditingAvailable
        ? (id, point) => {
            const current = latest.current;
            if (
              !current.setInteractionTimeline ||
              !current.setClickAnimations ||
              !current.projected ||
              !current.canStart ||
              !current.setMode ||
              !current.activeSelection
            )
              return;
            moveReviewClickPosition(
              {
                busy: current.busy,
                editing: current.editing,
                canStart: current.canStart,
                advanced: current.advanced,
                projected: current.projected,
                setMode: current.setMode,
                setActiveSelection: current.setActiveSelection,
                activeSelection: current.activeSelection,
                setMessage: current.setMessage,
                setInteractionTimeline: current.setInteractionTimeline,
                setClickAnimations: current.setClickAnimations,
                setKeyAnimations: current.setKeyAnimations ?? (() => {}),
              },
              id,
              point
            );
          }
        : undefined,
      readAsset: async (reference, signal) => {
        signal.throwIfAborted();
        const local = await resource.session.readAnnotationResource(reference, signal);
        signal.throwIfAborted();
        const bytes = local ?? (await resolveReviewAssetBytes(reference));
        signal.throwIfAborted();
        return bytes;
      },
      onCaptionSelect: (id) => {
        const current = latest.current;
        const fragment = current.advanced.text?.fragments.find((item) => item.id === id);
        if (fragment) current.text.jump(fragment, true);
      },
      onRegion: (region) => {
        const current = latest.current;
        if (current.composer.annotation && !current.busy)
          current.composer.change({ ...current.composer.annotation, region });
      },
      onReady: () => {
        const current = latest.current;
        if (current.recovering) return;
        const anchor = current.composer.annotation?.anchor;
        if (anchor?.kind === 'point' || anchor?.kind === 'range')
          current.seek(anchor.kind === 'point' ? anchor.time : anchor.start);
      },
      onTime: () => {
        const current = latest.current;
        const next = current.onTime();
        if (!current.playing)
          current.setSelection((selection) =>
            selection.kind === 'point' && selection.time !== next
              ? { kind: 'point', time: next }
              : selection
          );
      },
      onPlaying: (playing) => {
        const current = latest.current;
        if (playing && !current.voiceoverSilent)
          current.setActiveSelection((selection) =>
            selection.kind === 'none' ? selection : { kind: 'none' }
          );
        current.onMediaPlayback(playing);
      },
      onMediaReady: (event) => latest.current.onMediaReady?.(event),
      onEnded: () => latest.current.onEnded(),
      onError: () => latest.current.onMediaError(),
      onAssetsReady: () => latest.current.exporter.retryAssetAvailability(),
      setCursorPath: cursorPathAvailable
        ? (path) => latest.current.setCursorFocusPath?.(path)
        : undefined,
      selectCursorKey: cursorKeyAvailable
        ? (id, time) => latest.current.selectCursorFocusKey?.(id, time)
        : undefined,
    }),
    [
      resource.session,
      seekResultAvailable,
      cursorPathAvailable,
      cursorKeyAvailable,
      clickEditingAvailable,
    ]
  );
  const { preparedScene, readyImages } = resolveGalleryPreviewRollout();
  const { revision: rangeRevision, accepts: acceptsRangeRevision } = useRangeRevision(
    resource.session,
    readyImages
  );
  const rangeIndexReady = !!state.exporter.index;
  const rangeTransport = state.transport;
  const readRangeAsset = commands.readAsset;
  const request = useMemo<ReviewPreviewInputs['request']>(
    () => ({
      file: resource.file,
      sourceIdentity: resource.url,
      video: state.video,
      clock: state.playheadClock,
      readPosition: state.readPosition,
      readTimeMap: rangeTransport?.getTimeMapSnapshot,
      onDecodedSurfaceOwnership: rangeTransport?.setDecodedSurfaceOwnership,
      registerVisualStart:
        preparedScene && readyImages ? rangeTransport?.registerVisualStart : undefined,
      nativeVisualGated: rangeTransport
        ? {
            read: rangeTransport.isNativeVisualGated,
            subscribe: rangeTransport.subscribeNativeVisualGated,
          }
        : undefined,
      timeMap: state.timeline.timeMap,
      resultDuration: state.timeline.resultDuration,
      seekRevision: state.seekRevision,
      sourceFrameRate: state.exporter.index?.frameRate,
      ...(rangeRevision !== undefined && rangeIndexReady
        ? {
            renderedRange: {
              revision: rangeRevision,
              ...(rangeTransport
                ? {
                    playback: {
                      isBusy: () => {
                        const mode = rangeTransport.getStatusSnapshot().mode;
                        return mode === 'preparing' || mode === 'playing' || mode === 'recovering';
                      },
                      subscribe: rangeTransport.subscribeStatus,
                    },
                  }
                : {}),
              prepare: async (range, signal, waitForRenderTurn) => {
                const current = latest.current;
                const index = current.exporter.index;
                const { snapshot, document } = resource.session.getSnapshot();
                if (!index || !acceptsRangeRevision(snapshot.workspace.revision)) return;
                const ui = snapshot.workspace.advanced.ui;
                const edits = resolveQuickEditEffectiveEdits(document.edits, ui.mode);
                const effective = resolveQuickEditEffectiveState(
                  {
                    ui,
                    ...document.advancedContent,
                    focusTimeline: buildReviewTimeMap(index.duration, edits),
                    ...(document.advancedContent.webcam
                      ? { cameraTimeline: buildReviewCameraTimeMap(index.duration, document.edits) }
                      : {}),
                  },
                  { facts: resource.telemetry ?? null, source: current.source },
                  document.sequence
                );
                const { prepareReviewRenderedRange } =
                  await import('../../workflows/video-review/preview-rendered-range');
                signal.throwIfAborted();
                return prepareReviewRenderedRange(
                  range,
                  {
                    file: resource.file,
                    index,
                    edits,
                    effective,
                    renderer: 'gpu',
                    preparedScene,
                    fragmentOffset: 0,
                    outerFadePlan,
                    comments: [],
                    keyCues: current.keyCues,
                    clickCues: current.clickCues,
                    ...(snapshot.workspace.effectSnapshots
                      ? { effectSnapshots: snapshot.workspace.effectSnapshots }
                      : {}),
                    readAsset: (reference) => readRangeAsset(reference, signal),
                    signal,
                  },
                  waitForRenderTurn
                );
              },
            },
          }
        : {}),
      sourceToResult: (time) => {
        const timeline = latest.current.timeline;
        return timeline.readOutputTime
          ? timeline.readOutputTime(time)
          : timeline.timeMap.sourceToTimeline(time);
      },
    }),
    [
      resource.file,
      resource.url,
      state.video,
      state.playheadClock,
      state.readPosition,
      rangeTransport,
      state.timeline.timeMap,
      state.timeline.resultDuration,
      state.seekRevision,
      state.exporter.index?.frameRate,
      resource.session,
      rangeRevision,
      acceptsRangeRevision,
      resource.telemetry,
      preparedScene,
      readyImages,
      rangeIndexReady,
      readRangeAsset,
      outerFadePlan,
    ]
  );
  const cursorEditable =
    cursorPathAvailable &&
    state.activeSelection?.kind === 'cursor-focus' &&
    advanced &&
    state.features.overlaysVisible &&
    !state.busy &&
    !state.playing &&
    state.editing.exporter.phase === 'idle' &&
    !state.composer.annotation;
  const cursorPath = useMemo(
    () =>
      state.cursorFocusPath ??
      (cursorEditable
        ? resolveReviewCursorFocusPath(
            state.history?.telemetry ?? resource.telemetry ?? null,
            state.source,
            state.advanced.cursorFocusPath
          )
        : undefined),
    [
      state.cursorFocusPath,
      cursorEditable,
      state.history?.telemetry,
      resource.telemetry,
      state.source,
      state.advanced.cursorFocusPath,
    ]
  );
  return {
    scene,
    request,
    commands,
    overlays: {
      advanced,
      selection: state.activeSelection,
      region: state.displayRegion,
      hoveredAnnotation: state.hoveredAnnotation,
      selectedAnnotation: state.selected,
      annotation: state.composer.annotation ?? undefined,
      zoom: {
        selected: state.zoom.selected,
        previewRegion: state.zoom.previewRegion,
        preview: state.zoom.preview,
        previewChanges: state.zoom.previewChanges,
        change: state.zoom.change,
        setSelection: state.zoom.setSelection,
        ...(state.zoom.revision ? { revision: state.zoom.revision } : {}),
        ...(state.zoom.changeAtRevision ? { changeAtRevision: state.zoom.changeAtRevision } : {}),
        ...(state.zoom.spatialTool ? { spatialTool: state.zoom.spatialTool } : {}),
        ...(state.zoom.spatialAxis ? { spatialAxis: state.zoom.spatialAxis } : {}),
      },
      authoredZoom: state.advanced.zoom,
      cursorPath,
      cursorFocusKeys: state.cursorFocusKeys,
      cursorMotion: state.cursorMotion ? { overlay: state.cursorMotion.overlay } : undefined,
      cursorFollow: state.advanced.cursorFocusPath?.mode === 'follow',
      cursorMotionEnabled:
        state.advanced.ui.tracks.cursorMotion !== false &&
        state.advanced.cursorMotionEnabled !== false,
      annotationEditingEnabled:
        annotationEffectsTrackVisible || !!previewLane?.canvasGraphics?.enabled,
      mouseTrackLocked: Boolean(state.advanced.ui.lockedTracks?.mouse),
      annotationEditor:
        state.annotationEffects && previewLane !== annotationLane
          ? { ...state.annotationEffects, previewLane: annotationLane }
          : state.annotationEffects,
      annotationSnapshots: effectSnapshots ?? EMPTY_PREVIEW_EFFECT_SNAPSHOTS,
      webcamEditor: {
        crop: state.webcam.crop,
        place: state.webcam.place,
        placement: state.webcam.placement,
        resourceAttempt: state.webcam.resourceAttempt,
        retry: state.webcam.retry,
        selectVisible: state.webcam.selectVisible,
        selection: state.webcam.selection,
        time: state.webcam.time,
        sourceTime: state.webcam.sourceTime,
      },
      watermark: {
        pending: state.watermark.pending,
        onPreview: state.watermark.preview,
        onChange: state.watermark.change,
        onError: state.watermark.onResourceError,
        retryGeneration: state.watermark.resourceRetryGeneration,
        onReady: commands.onAssetsReady,
      },
    },
    status: {
      busy: state.busy,
      playing: state.playing,
      recovering: state.recovering,
      preparingPlayback: !!state.preparingPlayback,
      exporting: state.editing.exporter.phase !== 'idle',
      history: state.history
        ? {
            failed: state.history.failed,
            initialLoading: state.history.initialLoading,
            incomplete: state.history.incomplete,
            retry: state.history.retry,
          }
        : undefined,
      webcam: {
        failed: state.webcam.failed,
        pending: state.webcam.pending,
        retry: state.webcam.retry,
      },
      backgroundPending: state.backgroundImport.pending,
    },
  };
}
