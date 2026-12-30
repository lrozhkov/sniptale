import { GraphicTransfer } from './graphic-transfer';
import { ReviewProjectSound } from './project-sound';
import { GraphicInspector } from './graphic-inspector';
import { graphicGroupingCommand, type GraphicLayoutSelection } from './graphic-selection';
import { reviewOwnsKeys } from './keyboard-context';
import { VideoTrackActions } from './sequence-clip';
import { videoItemOwner } from './sequence-rows';
import { SequenceControlsContext } from './sequence-controls';
import { ReviewSequenceIntervalProperties } from './sequence-editing';
import { ReviewSequenceClipInspector, sequenceInspectorItem } from './sequence-clip-inspector';
import { ReviewSequencePositionInspector } from './sequence-position-inspector';
import { liveLayout } from './live-region-edit';
import { sequenceAudioTrack } from './use-sequence-audio';
import { ReviewShapeInspector } from './annotation-shape-inspector';
import type { DownloadReviewBackup } from './review-resources';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import type { ReviewCommandPort, ReviewCommandContext } from './command-context';
import type { ReviewSelectionSeekIntent } from './use-review-selection';
import type { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceBetween,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceBetween,
  AudioLines,
  BringToFront,
  Copy,
  Info,
  Layers2,
  Monitor,
  Move,
  SendToBack,
  Trash2,
} from 'lucide-react';
import {
  ReviewInspectorActionTrayContext,
  ReviewInspectorSections,
  reviewInspectorActions,
  type ReviewInspectorSection,
} from './inspector-sections';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import {
  ReviewButton,
  ReviewDetails,
  reviewDeleteButtonClassName,
  reviewIconButtonClassName,
  reviewTextButtonClassName,
} from './controls';
import {
  ReviewTrackHeaderSectionSlotContext,
  ReviewTrackWorkspace,
  ReviewTrackWorkspaceHeading,
  ReviewTrackRevealSlot,
} from './track-workspace';
import { ReviewWebcamInspector } from './webcam-inspector';
import { reviewInteractionFamily } from '../../features/video/review/interaction-timeline';

import { ReviewCursorMotionInspector } from './cursor-motion-editor';
import { ReviewCursorAppearanceEditor } from './cursor-appearance-editor';
import {
  resolveReviewCursorHistoryCapability,
  type ReviewCursorHistoryCapability,
} from '../../features/video/review/advanced/cursor-appearance';
import { ReviewTimelineCloneScope } from './timeline-clone-action';
import { ReviewTimelineMultiSelectionContext } from './selection-actions';
import { ReviewTimelineBatchInspector } from './timeline-batch-inspector';
import { ReviewTrackItemsInspector } from './track-items-inspector';
import { reviewTrackTitleKeys } from './track-items';
import type { QuickEditTrack } from '../../features/video/review/advanced/types';
import { ReviewProjectInfo } from './project-info';
import { prepareLibraryBackup } from '../../workflows/sync-transfer/retained-library';
import { createSyncProductClient } from '../../platform/runtime-messaging/sync-product-client';
import {
  exportMediaHubBackup,
  createMediaHubBackupExportOptions,
} from '../../workflows/media-hub-backup';
import { ReviewCursorPathEditor, ReviewCursorPathSettings } from './cursor-path-editor';
import { AudioTemplateHeader, type ReviewAudioAuditionSource } from './audio-preset-drawer';
import type { ReviewAudioRole } from '../../features/video/review/advanced/types';
import { ReviewToolTemplates } from './tool-templates';
import { createTemplateMemory } from './use-tool-templates';
import type { TemplatePreview } from './tool-template-preview';
import { ReviewAnnotationTextInspector } from './annotation-text-inspector';
import {
  createReviewTextTemplateIdentityStore,
  ReviewTextTemplateIdentityContext,
} from './annotation-text-templates';
import { ReviewAnnotationInspector } from './annotation-effects-inspector';
import { reviewSubtitleMainOffset } from '../../features/video/review/subtitle-export';
import { ReviewSourceSpeechBinding } from './speech-panel';
import { ReviewTextDocumentPanel } from './text-panel';
import { computeQuickEditSceneSize } from '../../features/video/review/advanced/scene';
import {
  changeRecordedClicks,
  changeRecordedKeys,
  changeRecordedActionAudio,
  auditionRecordedActionAudio,
} from './action-presentation';
import { useAddInteraction } from './interaction-editor';
import { ReviewActionHistory } from './action-history';
import { ReviewIntervalMap } from './interval-timing';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import {
  projectQuickEditSourceStyles,
  resolveQuickEditSourceAppearanceAtTime,
} from '../../features/video/review/advanced/source-style';
import type { ReviewSourceStyleEditor } from './use-source-styles';
import {
  ReviewSelectedProperties,
  ReviewSelectedTextProperties,
  reviewSelectionLabel,
  reviewSelectionIcon,
} from './selected-properties';
import type { ReviewAnnotation } from '../../features/video/review/types';
import { ReviewInspector } from './inspector';
import {
  createReviewInspectorTrackView,
  isSourceAppearanceSection,
  type ReviewInspectorNavigation,
  type ReviewInspectorTrackView,
} from './inspector-navigation';
import { ReviewComposer } from './composer';
import { exportReviewReport } from './report-actions';

import { ReviewSceneProperties } from './advanced-panels';
import type { useReviewAudio } from './use-review-audio';
import { SpeechAccessContext } from './use-speech-enhancement';
import {
  useId,
  useContext,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { translate, useAppLocale, type TranslationKey } from '../../platform/i18n';
import { trackEffectLabel } from './graphic-kind';
import type { LoadedReview, useReviewComposer } from './use-session';
import type { ReviewAnchor, ReviewSelection } from '../../features/video/review/types';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type { ReviewMediaIndex } from '../../workflows/video-review/media-index';
import type { useReviewAdvanced } from './use-advanced';
import type { useReviewText } from './use-review-text';
import type { ReviewInspectorEditCommands } from './selected-properties';
import type { ReviewBeforeAction } from './note-transitions';
import type { ReviewSpeechFlushRegistration } from './speech-edit-guard';
import type { ReviewPlaybackRange } from './playback-range';
import type { CursorFocusTimelineKey } from '../../features/video/project/cursor-focus-path/timeline';
import type { CursorFocusPath } from '../../features/video/project/cursor-focus-path/types';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import type { PresentationSequencePlan } from '../../features/video/review/presentation-sequence';
import type { ReviewExportReceipt } from '../../workflows/video-review/export-lifecycle';

type Session = LoadedReview['session'];
type SessionView = ReturnType<Session['getSnapshot']>;
type AdvancedControls = ReturnType<typeof useReviewAdvanced>;

/** Accepted document and selection data. Media, continuous clocks and writers are excluded. */
type ReviewInspectorModel = {
  document: SessionView['document'];
  workspace: {
    project: SessionView['snapshot']['workspace']['project'];
    aggregateId: string;
    sourceAssetId: string;
    effectSnapshots: SessionView['snapshot']['workspace']['effectSnapshots'];
  };
  advanced: QuickEditAdvancedState;
  scene: Pick<
    ReturnType<typeof resolveQuickEditEffectiveState>,
    'zoomRegions' | 'canvas' | 'background' | 'windowHeader'
  >;
  activeSelection: ReviewSelection;
  pendingKeyPress?: import('./interaction-editor').ReviewPendingKeyPress | null | undefined;
  selection: ReviewAnchor;
  playbackRange: ReviewPlaybackRange | null;
  selected: ReviewAnnotation | null;
  projected: {
    markers: readonly ReviewTelemetryMarker[];
    captureCapabilities?: ComponentProps<typeof ReviewActionHistory>['captureCapabilities'];
  };
  cursorFocusPath: CursorFocusPath;
  cursorFocusKeys: readonly CursorFocusTimelineKey[];
  historyStatus?: ComponentProps<typeof ReviewActionHistory>['historyStatus'];
  cursorHistory?:
    | {
        capability: ReviewCursorHistoryCapability;
        retry?: (() => void) | undefined;
      }
    | undefined;
  segments: readonly ReviewTimeSegment[];
  resultDuration: number;
  busy: boolean;
  playing: boolean;
};

/** Feature authoring lifecycles remain with their existing domain owners. */
type ReviewInspectorEditors = {
  annotationEffects: ReturnType<
    typeof import('./annotation-effects-editor').useReviewAnnotationEffects
  >;
  cursorMotion: ReturnType<typeof import('./cursor-motion-editor').useReviewCursorMotions>;
  text: ReturnType<typeof useReviewText>;
  editing: {
    selected: import('../../features/video/review/types').ReviewEdit | null;
    commands: ReviewInspectorEditCommands;
    cutTransitionPreview?:
      | {
          read(): {
            editId: string;
            transition: import('../../features/video/review/types').ReviewTransitionSettings;
          } | null;
          subscribe(listener: () => void): () => void;
        }
      | undefined;
  };
  zoom: ReturnType<typeof import('./zoom-editor').useReviewZoomEditor>;
  webcam: ReturnType<typeof import('./webcam-editor').useReviewWebcamEditor>;
  watermark: ReturnType<typeof import('./use-review-watermark').useReviewWatermark>;
  presentation: ReturnType<typeof import('./use-review-presentation').useReviewPresentation>;
  backgroundImport: ReturnType<typeof import('./use-review-background').useReviewBackgroundImport>;
  sourceStyles?: ReviewSourceStyleEditor | undefined;
  interactionEditor: import('./interaction-editor').ReviewInteractionEditor;
  composer: ReturnType<typeof useReviewComposer>;
};

/** Explicit edit capabilities; callers retain admission and session lifetime authority. */
type ReviewInspectorCommands = Pick<
  AdvancedControls,
  | 'setCursorFocusPath'
  | 'setTrackVisibility'
  | 'setKeyAnimations'
  | 'setActionAudio'
  | 'setClickAnimations'
  | 'setBackground'
  | 'previewBackground'
  | 'setCanvas'
  | 'setCaptions'
  | 'setWindowHeader'
  | 'setSourceFilters'
  | 'setCameraFollowDefaults'
> & {
  setCursorAppearance?: AdvancedControls['setCursorAppearance'] | undefined;
  activation: ReviewCommandPort;
  beforeAction: ReviewBeforeAction;
  run(
    action: () => Promise<unknown>,
    success?: string,
    options?: { durableNote: true }
  ): Promise<unknown>;
  runComposer(action: () => Promise<unknown>): Promise<unknown>;
  canStart(): boolean;
  performAction(action: () => Promise<boolean>): Promise<boolean | undefined>;
  setActiveSelection(
    selection: ReviewSelection,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void;
  selectCursorFocusKey(id: string | undefined, time: number): void;
  setMode(mode: 'basic' | 'advanced'): void;
  setHovered(annotation: ReviewAnnotation | null): void;
  setBusy(value: boolean): void;
  setMessage(value: string | null, tone?: 'success' | 'error'): void;
  selectComment(
    annotation: ReviewAnnotation,
    options?: { edit?: boolean; seek?: boolean; intent?: ReviewSelectionSeekIntent }
  ): void;
  add(marker?: ReviewTelemetryMarker): void;
  leaveNewNote(): void;
  drainAdvanced?: (() => Promise<void>) | undefined;
  flushAdvanced(): Promise<void>;
  registerSpeechFlush(owner: ReviewSpeechFlushRegistration): () => void;
  setVoiceoverSilent(value: boolean): void;
  actionSoundPreview: {
    audition(
      plan: ReturnType<
        typeof import('../../features/video/review/action-audio').buildReviewActionAudioPlan
      >
    ): void;
    stopAudition(): void;
  };
};

/** Only the dedicated frame/speech adapters read native media or sampled time. */
type ReviewInspectorMedia = {
  pause(): void;
  seek(time: number, playing?: boolean): void;
  seekResult(time: number): void;
  play(): void | Promise<void>;
  readPosition(): { sourceTime: number; resultTime: number; seekRevision: number };
  readVideo(): HTMLVideoElement | null;
  toSourceTime(time: number): number | null;
};

/** Export admission and progress are projected; the exporter lifetime stays outside the inspector. */
type ReviewInspectorOutput = {
  index: ReviewMediaIndex | null;
  phase: 'idle' | 'exporting' | 'publishing';
  result: { receipt: ReviewExportReceipt } | null;
  presentationDuration: PresentationSequencePlan | null;
  hasBookends: boolean;
};
type ReviewInspectorAudio = Pick<
  ReturnType<typeof useReviewAudio>,
  | 'assets'
  | 'selected'
  | 'selectedOriginal'
  | 'patchClip'
  | 'removeClip'
  | 'patchOriginal'
  | 'removeOriginal'
  | 'setOriginal'
  | 'setLaneVolume'
  | 'setRoleMode'
  | 'setRoleProcessing'
  | 'speechTrack'
  | 'setSpeechEnhancement'
>;

type ReviewInspectorAccess = {
  model: ReviewInspectorModel;
  editors: ReviewInspectorEditors;
  commands: ReviewInspectorCommands;
  media: ReviewInspectorMedia;
  output: ReviewInspectorOutput;
  session: Session;
  toSourceTime(time: number): number | null;
};

type ReviewInspectorBindingProps = {
  onTemplatePreview?: ((draft: TemplatePreview | null) => void) | undefined;
  readTemplateContent?: (() => SessionView['document']['advancedContent']) | undefined;
  recording?: ReactNode;
  recordingTitle?: string | undefined;
  inspectorTrack?: QuickEditTrack;
  trackView?: ReviewInspectorTrackView;
  projectView?: ReviewInspectorTrackView | null;
  onProject?: (() => void) | undefined;
  backLabel?: string | undefined;
  onJoinPreview?: ((slot: 'intro' | 'outro', target?: 'fade' | 'join') => void) | undefined;
  preview?: ReactNode;
  editHistory?: ReactNode;
  resizeHandle?: ReactNode;
  fullHeight: boolean;
  navigation: ReviewInspectorNavigation;
  onToggleHeight(): void;
  resource: LoadedReview;
  model: ReviewInspectorModel;
  editors: ReviewInspectorEditors;
  commands: ReviewInspectorCommands;
  media: ReviewInspectorMedia;
  output: ReviewInspectorOutput;
  exportActions: ReactNode;
  audio: ReviewInspectorAudio;
  onBack(): void;
  onClose(): void;
  onSetProjectCover?: () => Promise<Blob>;
  onRenameProject?: ((name: string) => Promise<void>) | undefined;
  onConfirmExit?: (save: () => void) => void;
};

/** Short existing translation keys for verbose track-workspace tab labels. */
const TRACK_SECTION_SHORT_LABEL_KEYS: Readonly<Record<string, TranslationKey>> = {
  'audio-effects': 'videoEditor.effectsLibrary.objectProcessing',
  'role-processing': 'videoEditor.effectsLibrary.objectProcessing',
  'cursor-appearance': 'videoEditor.effectsLibrary.objectAppearance',
  'cursor-path': 'gallery.videoReview.cameraTab',
  captions: 'gallery.videoReview.captionDisplayTab',
  recognition: 'audioProcessing.presets.speech',
  'webcam-timing': 'videoEditor.sidebar.inspectorGroupTiming',
};

function withShortTrackSectionLabels(
  sections: readonly ReviewInspectorSection[]
): readonly ReviewInspectorSection[] {
  return sections.map((section) => {
    const shortKey = TRACK_SECTION_SHORT_LABEL_KEYS[section.id];
    return shortKey ? { ...section, label: translate(shortKey) } : section;
  });
}

/** Keep Focus and Cursor point switches in the same drawer scope while releasing on any other change. */
function normalizePresetDrawerSelection(selection: ReviewSelection) {
  if (selection.kind === 'zoom' || selection.kind === 'cursor-motion') {
    return { kind: selection.kind, id: selection.id };
  }
  return selection;
}

export function ReviewInspectorBinding({
  onTemplatePreview,
  readTemplateContent,
  onRenameProject,
  onSetProjectCover,
  onConfirmExit,
  inspectorTrack = 'source',
  projectView,
  trackView: suppliedTrackView,
  resource,
  model,
  editors,
  commands,
  media,
  output,
  exportActions,
  audio,
  onBack,
  onClose,
  fullHeight,
  onToggleHeight,
  navigation,
  resizeHandle,
  preview,
  editHistory,
  onJoinPreview,
  recording,
  recordingTitle,
  onProject,
  backLabel,
}: ReviewInspectorBindingProps) {
  const state = {
    model,
    editors,
    commands,
    media,
    output,
    session: resource.session,
    toSourceTime: media.toSourceTime,
  };
  const locale = useAppLocale();
  const { busy } = model;
  const { composer } = editors;
  const workspaceId = useId();
  const selectedAnnotationClip =
    state.model.activeSelection.kind === 'annotation-effect'
      ? state.editors.annotationEffects.lane?.textClips?.find(
          (item) =>
            state.model.activeSelection.kind === 'annotation-effect' &&
            item.id === state.model.activeSelection.id
        )
      : undefined;
  const selectedAnnotationInstance =
    state.model.activeSelection.kind === 'annotation-effect' && !selectedAnnotationClip
      ? state.editors.annotationEffects.lane?.instances.find(
          (item) =>
            state.model.activeSelection.kind === 'annotation-effect' &&
            item.id === state.model.activeSelection.id
        )
      : undefined;
  const selectedAnnotationSnapshot = selectedAnnotationInstance
    ? state.model.workspace.effectSnapshots?.find(
        (item) => item.id === selectedAnnotationInstance.snapshotId
      )
    : undefined;
  const selectedShape =
    state.model.activeSelection.kind === 'annotation-effect'
      ? state.editors.annotationEffects.lane?.shapeClips?.find(
          (item) =>
            state.model.activeSelection.kind === 'annotation-effect' &&
            item.id === state.model.activeSelection.id
        )
      : undefined;
  const selectedAnnotationMeta =
    state.model.activeSelection.kind === 'annotation-effect'
      ? {
          isLive: selectedShape?.sourceX !== undefined,
          shapeKind: selectedShape?.privacy?.mode ?? selectedShape?.kind,
          isTextClip: Boolean(selectedAnnotationClip),
          documentLabel: selectedAnnotationSnapshot
            ? trackEffectLabel(selectedAnnotationSnapshot)
            : undefined,
          locale,
        }
      : undefined;
  const [localTrackView] = useState(createReviewInspectorTrackView);
  const trackView = suppliedTrackView ?? localTrackView;
  const [audioRole, setAudioRole] = useState<ReviewAudioRole>(
    () => state.model.advanced.audio.music[0]?.role ?? 'music'
  );
  const [originalAudition, setOriginal] = useState<ReviewAudioAuditionSource>();
  const audioTemplates = useMemo(() => ({ setRole: setAudioRole, setOriginal }), []);
  const templateMemory = useMemo(createTemplateMemory, [resource.session]);
  const [canvasMenu, setCanvasMenu] = useState<HTMLSpanElement | null>(null);
  const [watermarkMenu, setWatermarkMenu] = useState<HTMLSpanElement | null>(null);
  const [textTemplateIdentity] = useState(createReviewTextTemplateIdentityStore);
  const [trackHeaderSectionHost, setTrackHeaderSectionHost] = useState<HTMLSpanElement | null>(
    null
  );
  const hasTrackSettings =
    inspectorTrack === 'source' ||
    (state.model.advanced.ui.mode === 'advanced' &&
      ['originalAudio', 'webcam', 'cursorMotion', 'text', 'voiceover', 'music'].includes(
        inspectorTrack
      ));
  const projectInfo = (
    <ReviewProjectInfo
      resource={resource}
      sequence={model.document.sequence}
      name={model.workspace.project?.name ?? resource.filename}
      busy={busy}
      onRename={onRenameProject}
      readCover={resource.session.readProjectCover}
      onSetCover={onSetProjectCover}
      projectId={model.workspace.aggregateId}
      index={output.index}
      camera={state.editors.webcam.camera}
      cameraPending={state.editors.webcam.pending}
      cameraAttempt={state.editors.webcam.resourceAttempt}
      active={!!projectView || (inspectorTrack === 'source' && navigation.shown === 'project')}
    />
  );

  const multiSelection = useContext(ReviewTimelineMultiSelectionContext);
  const batch = (multiSelection?.keys.length ?? 0) > 1;
  const sequenceControls = useContext(SequenceControlsContext);
  const styleLane =
    inspectorTrack === 'source' &&
    model.advanced.ui.mode === 'advanced' &&
    !!sequenceControls?.track &&
    !!sequenceControls.focus.styleLane;
  const selectedItem =
    !batch &&
    sequenceControls?.active &&
    !sequenceControls.editing &&
    !sequenceControls.selectedObject
      ? sequenceInspectorItem(
          sequenceControls.sequence,
          sequenceControls.focus,
          state.model.advanced.ui.mode,
          sequenceControls.range
        )
      : undefined;
  const graphicLayoutStore = state.editors.annotationEffects.layout;
  const rawGraphicLayout = useSyncExternalStore(
    graphicLayoutStore?.subscribe ?? subscribeEmptyGraphicLayout,
    graphicLayoutStore?.read ?? readEmptyGraphicLayout
  );
  const graphicLayout =
    !batch &&
    !selectedItem &&
    state.model.activeSelection.kind === 'annotation-effect' &&
    rawGraphicLayout &&
    rawGraphicLayout.ids.length > 0 &&
    rawGraphicLayout.ids[0] === state.model.activeSelection.id
      ? rawGraphicLayout
      : null;
  const graphicMulti = !!graphicLayout && graphicLayout.ids.length > 1;
  const pendingMarker: ReviewTelemetryMarker | undefined =
    model.pendingKeyPress &&
    model.activeSelection.kind === 'telemetry' &&
    model.activeSelection.ref.kind === 'action' &&
    model.activeSelection.ref.id === model.pendingKeyPress.id
      ? {
          timeDomain: 'result',
          ref: { kind: 'action', id: model.pendingKeyPress.id },
          eventType: 'KEY',
          start: model.pendingKeyPress.start,
          end: model.pendingKeyPress.end,
        }
      : undefined;
  const selectedMarkers = pendingMarker
    ? [...model.projected.markers, pendingMarker]
    : model.projected.markers;
  const active = useRef(true);
  const speechComparison = useRef<(() => void) | null>(null);
  const live = useRef({ session: state.session, resource });
  live.current = { session: state.session, resource };
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const isCurrent = () =>
    active.current && live.current.session === state.session && live.current.resource === resource;
  const leave = (done: () => void) => {
    state.media.pause();
    leaveReviewInspector(inspectorExit(state), done, isCurrent, onConfirmExit);
  };
  const renderTrackItems = (key: string, layers = false) => (
    <ReviewTrackItemsInspector
      key={
        styleLane
          ? 'style:' + sequenceControls?.track?.id
          : inspectorTrack === 'originalAudio'
            ? key + ':' + audio.speechTrack?.id
            : key
      }
      styleLane={styleLane}
      canvasGraphics={state.editors.annotationEffects.canvasActive}
      reorderLayers={layers ? state.editors.annotationEffects.reorderLayers : undefined}
      readGraphicPose={() => {
        const viewport = state.editors.annotationEffects.geometry.read()?.viewport;
        return (
          viewport && {
            viewport,
            segments: state.model.segments,
            time: state.media.readPosition().resultTime,
          }
        );
      }}
      track={inspectorTrack}
      document={state.model.document}
      advanced={state.model.advanced}
      selection={state.model.activeSelection}
      snapshots={state.model.workspace.effectSnapshots}
      busy={
        state.model.busy ||
        state.output.phase !== 'idle' ||
        state.editors.annotationEffects.pending ||
        state.editors.annotationEffects.placementGestureActive
      }
      commands={{
        session: state.session,
        open: (selection, done) => {
          const context = state.commands.activation.capture();
          if (!context) return;
          state.commands.activation.admit(context, (captured) => {
            state.commands.setActiveSelection(selection, captured, { kind: 'inspector-list' });
            done();
          });
        },
        canStart: state.commands.canStart,
        run: state.commands.run,
        flushAnnotations: state.editors.annotationEffects.flush,
        drainAdvanced: state.commands.drainAdvanced ?? state.commands.flushAdvanced,
        flushAdvanced: state.commands.flushAdvanced,
        setMessage: state.commands.setMessage,
      }}
      resource={resource}
      audio={audio}
      navigation={navigation}
    />
  );
  const openHistorySelection = (trigger?: HTMLElement, keyboard = false) => {
    if (trigger && navigation.openFromList) navigation.openFromList(trigger, { keyboard });
    else navigation.setSection('selected');
  };
  const trackList =
    inspectorTrack === 'text' ? (
      reviewInspectorTextDocument(state)
    ) : inspectorTrack === 'keyboard' ||
      inspectorTrack === 'mouse' ||
      inspectorTrack === 'actions' ? (
      <ReviewRecordedHistory
        state={state}
        family={inspectorTrack === 'actions' ? undefined : inspectorTrack}
        onSelection={openHistorySelection}
      />
    ) : (
      renderTrackItems(inspectorTrack)
    );
  const workspace = (sections: readonly ReviewInspectorSection[]) => {
    const trackSections =
      inspectorTrack === 'annotationEffects' && model.advanced.ui.mode === 'advanced'
        ? [
            {
              id: 'layers',
              label: translate('gallery.videoReview.graphicsLayers'),
              icon: Layers2,
              content: renderTrackItems('layers', true),
            },
          ]
        : inspectorTrack === 'source'
          ? sections.filter((section) =>
              styleLane || !sequenceControls
                ? isSourceAppearanceSection(section.id)
                : section.id === 'track-timing'
            )
          : sections;
    return (
      <ReviewTrackWorkspace
        key={styleLane ? 'style:' + sequenceControls?.track?.id : inspectorTrack}
        id={workspaceId}
        track={inspectorTrack}
        view={trackView}
        list={trackList}
        trackActions={
          inspectorTrack === 'source' &&
          !styleLane &&
          model.advanced.ui.mode === 'advanced' &&
          sequenceControls ? (
            <VideoTrackActions controls={sequenceControls} />
          ) : null
        }
        sections={withShortTrackSectionLabels(trackSections)}
      />
    );
  };
  const projectWorkspace = (sections: readonly ReviewInspectorSection[]) =>
    projectView ? (
      <ReviewTrackWorkspace
        id={workspaceId + '-project'}
        track="source"
        view={projectView}
        list={null}
        sections={[
          {
            id: 'preview',
            label: translate('gallery.videoReview.previewSection'),
            icon: Monitor,
            content: preview,
          },
          {
            id: 'sound',
            label: translate('gallery.videoReview.mixSound'),
            icon: AudioLines,
            content: <ReviewProjectSound />,
          },
          ...sections
            .filter((section) => ['canvas', 'presentation', 'watermark'].includes(section.id))
            .map((section) => {
              const slot =
                section.id === 'canvas'
                  ? setCanvasMenu
                  : section.id === 'watermark'
                    ? setWatermarkMenu
                    : null;
              return slot
                ? { ...section, disclosureActions: <span className="contents" ref={slot} /> }
                : section;
            }),
          {
            id: 'information',
            label: translate('gallery.videoReview.aboutProject'),
            icon: Info,
            content: projectInfo,
          },
        ]}
      />
    ) : (
      preview
    );
  const renderScene = (
    track: QuickEditTrack,
    renderSections: (sections: readonly ReviewInspectorSection[]) => ReactNode
  ) => (
    <ReviewScenePropertiesBinding
      track={track}
      file={resource.file}
      telemetry={resource.telemetry}
      state={state}
      source={resource.sequenceMedia ? resource.snapshot.workspace.source : resource.source}
      audio={audio}
      onJoinPreview={onJoinPreview}
      renderSections={renderSections}
    />
  );
  const renderSpeech = (
    renderSections?: (sections: readonly ReviewInspectorSection[]) => ReactNode
  ) => (
    <ReviewSourceSpeechBinding
      resource={resource}
      originalAudio={state.model.advanced.audio.original}
      recognitionEnabled={state.model.advanced.ui.mode === 'advanced'}
      disabled={state.model.busy}
      sourceAssetId={state.model.workspace.sourceAssetId}
      sourceAudioAvailable={!!state.output.index?.audioCodec}
      selection={
        state.model.playbackRange ??
        (state.model.selection.kind === 'range' ? state.model.selection : undefined)
      }
      beforeAction={state.commands.beforeAction}
      registerSpeechFlush={state.commands.registerSpeechFlush}
      onEnableAdvanced={
        state.model.advanced.ui.mode === 'basic'
          ? () => state.commands.setMode('advanced')
          : undefined
      }
      media={state.media}
      onOriginalChange={audio.setOriginal}
      flush={() => flushReviewTextVoiceBuffers(inspectorBuffers(state))}
      renderInspectorSections={renderSections}
    />
  );
  const timelineSelectionProps = {
    busy: state.model.busy || state.output.phase !== 'idle',
    commands: {
      session: state.session,
      run: state.commands.run,
      drainAdvanced: state.commands.drainAdvanced ?? state.commands.flushAdvanced,
      flushAdvanced: state.commands.flushAdvanced,
      canStart: state.commands.canStart,
      setMessage: state.commands.setMessage,
    },
    duration: resource.source.duration,
  };
  const inspector = (
    <ReviewIntervalMap.Provider value={state.model.segments}>
      <ReviewTextTemplateIdentityContext value={textTemplateIdentity}>
        <ReviewInspector
          recording={recording}
          recordingTitle={recordingTitle}
          templates={
            !(recording && navigation.recordingShown) && (
              <ReviewToolTemplates
                workspace={model.workspace.aggregateId}
                effects={model.workspace.effectSnapshots}
                memory={templateMemory}
                basis={model.document}
                ui={model.advanced.ui}
                busy={
                  busy ||
                  output.phase !== 'idle' ||
                  editors.annotationEffects.placementGestureActive
                }
                shown={navigation.shown}
                view={trackView}
                projectView={projectView}
                projectMenus={{ canvas: canvasMenu, watermark: watermarkMenu }}
                styleLane={styleLane}
                track={inspectorTrack}
                sequenceItem={
                  navigation.shown === 'selected' &&
                  !!selectedItem &&
                  selectedItem.family !== 'sequence-clip' &&
                  selectedItem.family !== 'sequence-group'
                }
                selection={{
                  active: model.activeSelection,
                  clips:
                    navigation.shown !== 'selected'
                      ? undefined
                      : selectedItem?.family === 'sequence-group'
                        ? sequenceControls?.focus.group?.ids
                        : selectedItem?.family === 'sequence-clip' && sequenceControls?.focus.clipId
                          ? [sequenceControls.focus.clipId]
                          : undefined,
                  timeline: batch ? multiSelection?.keys : undefined,
                  graphics: graphicMulti ? graphicLayout.ids : undefined,
                  styleTrack: sequenceControls?.track?.id,
                  audioTrack:
                    inspectorTrack === 'originalAudio' ? audio.speechTrack?.id : undefined,
                  audioRole:
                    inspectorTrack === 'voiceover'
                      ? 'voiceover'
                      : inspectorTrack === 'music'
                        ? audioRole === 'voiceover'
                          ? 'music'
                          : audioRole
                        : undefined,
                }}
                onMessage={(message) => commands.setMessage(message, 'success')}
                onPreview={onTemplatePreview}
                readCurrentContent={readTemplateContent}
                original={originalAudition}
                commands={{
                  session: resource.session,
                  canStart: commands.canStart,
                  run: commands.run,
                  flush: commands.drainAdvanced ?? commands.flushAdvanced,
                }}
              />
            )
          }
          trackReveal={<ReviewTrackRevealSlot track={inspectorTrack} />}
          trackHeader={
            <ReviewTrackWorkspaceHeading
              id={workspaceId}
              track={inspectorTrack}
              styleLane={styleLane}
              canvasGraphics={state.editors.annotationEffects.canvasActive}
              onSectionSlot={setTrackHeaderSectionHost}
            />
          }
          trackWorkspace={
            <ReviewTrackHeaderSectionSlotContext value={trackHeaderSectionHost}>
              {!hasTrackSettings ? (
                workspace([])
              ) : inspectorTrack === 'originalAudio' ? (
                renderSpeech(workspace)
              ) : inspectorTrack === 'webcam' ? (
                state.editors.webcam.camera ? (
                  <ReviewWebcamInspector editor={state.editors.webcam} renderSections={workspace} />
                ) : (
                  workspace([])
                )
              ) : state.model.advanced.ui.mode === 'advanced' ? (
                renderScene(inspectorTrack, workspace)
              ) : (
                workspace([])
              )}
            </ReviewTrackHeaderSectionSlotContext>
          }
          trackTitle={translate(
            styleLane ? 'gallery.videoReview.overlayStyle' : reviewTrackTitleKeys[inspectorTrack]
          )}
          historyTitle={
            inspectorTrack === 'keyboard' || inspectorTrack === 'mouse'
              ? translate(reviewTrackTitleKeys[inspectorTrack])
              : undefined
          }
          trackItems={
            inspectorTrack !== 'text' && inspectorTrack !== 'actions'
              ? renderTrackItems(`${resource.filename}:${inspectorTrack}`)
              : undefined
          }
          onProject={() => {
            multiSelection?.clear();
            onProject?.();
          }}
          backLabel={backLabel}
          project={projectInfo}
          textDocument={reviewInspectorTextDocument(state)}
          speech={renderSpeech()}
          hasProjectSections={!!projectView}
          preview={
            projectView && model.advanced.ui.mode === 'advanced'
              ? renderScene('source', projectWorkspace)
              : projectWorkspace([])
          }
          editHistory={editHistory}
          beforeAction={state.commands.beforeAction}
          fullHeight={fullHeight}
          resizeHandle={resizeHandle}
          navigation={navigation}
          onToggleHeight={onToggleHeight}
          filename={model.workspace.project?.name ?? resource.filename}
          onRenameProject={onRenameProject}
          annotations={model.document.annotations.filter(
            (note) =>
              !resource.session
                .getSnapshot()
                .snapshot.workspace.advanced.ui.review?.jobs.some(
                  (entry) => entry.id === note.id && entry.state === 'done'
                )
          )}
          selectedId={state.model.selected?.id ?? null}
          busy={busy || state.output.phase !== 'idle'}
          actions={exportActions}
          actionHistory={
            <ReviewRecordedHistory
              state={state}
              family={
                inspectorTrack === 'keyboard' || inspectorTrack === 'mouse'
                  ? inspectorTrack
                  : undefined
              }
              onSelection={openHistorySelection}
            />
          }
          settingsAvailable={state.model.advanced.ui.mode === 'advanced'}
          editingId={composer.annotation?.id}
          composer={
            composer.annotation ? (
              <ReviewCommentComposer state={state} annotation={composer.annotation} />
            ) : null
          }
          selectionLabel={
            selectedItem?.label ??
            (batch
              ? translate('gallery.videoReview.timelineSelectionCount').replace(
                  '{count}',
                  String(multiSelection!.keys.length)
                )
              : graphicMulti
                ? translate('gallery.videoReview.timelineSelectionCount').replace(
                    '{count}',
                    String(graphicLayout.ids.length)
                  )
                : reviewSelectionLabel({
                    selection: state.model.activeSelection,
                    markers: selectedMarkers,
                    advanced: state.model.advanced,
                    editing: state.editors.editing,
                    annotation: selectedAnnotationMeta,
                  }))
          }
          selectionPreferenceScope={
            (selectedShape?.privacy && !graphicMulti
              ? 'annotation-privacy'
              : selectedItem?.family) ??
            (graphicMulti
              ? 'annotation-layout'
              : state.model.activeSelection.kind === 'annotation-effect' &&
                  selectedAnnotationMeta?.isTextClip
                ? 'annotation-text'
                : state.model.activeSelection.kind)
          }
          listScope={JSON.stringify([
            resource.url,
            inspectorTrack,
            styleLane ? sequenceControls?.track?.id : null,
          ])}
          selectionScopeKey={JSON.stringify([
            selectedItem?.key,
            resource.url,
            inspectorTrack,
            batch,
            graphicMulti,
            normalizePresetDrawerSelection(state.model.activeSelection),
          ])}
          presetDrawerScope={JSON.stringify([
            resource.url,
            state.model.advanced.ui.mode,
            inspectorTrack,
            batch,
            graphicMulti,
            normalizePresetDrawerSelection(state.model.activeSelection),
            state.editors.sourceStyles?.selected?.id ?? null,
          ])}
          selectionIcon={
            selectedItem?.icon ??
            (batch || graphicMulti
              ? Layers2
              : reviewSelectionIcon({
                  selection: state.model.activeSelection,
                  markers: selectedMarkers,
                  advanced: state.model.advanced,
                  editing: state.editors.editing,
                  annotation: selectedAnnotationMeta,
                }))
          }
          scene={
            <ReviewScenePropertiesBinding
              file={resource.file}
              telemetry={resource.telemetry}
              state={state}
              source={resource.sequenceMedia ? resource.snapshot.workspace.source : resource.source}
              audio={audio}
              onJoinPreview={onJoinPreview}
            />
          }
          onBack={() => leave(onBack)}
          onClose={() => leave(onClose)}
          rangeSelected={!!state.model.playbackRange}
          onAdd={state.commands.add}
          onSelect={(annotation) =>
            state.commands.selectComment(annotation, { intent: { kind: 'inspector-list' } })
          }
          onPickNote={(annotation) =>
            state.commands.selectComment(annotation, { intent: { kind: 'preserve' } })
          }
          onSeek={(annotation) => state.commands.selectComment(annotation, { seek: true })}
          onHover={state.commands.setHovered}
          {...reviewInspectorNoteActions(state, resource)}
        >
          <ReviewDeferredSelection
            selectionKey={JSON.stringify([
              resource.url,
              selectedItem?.family ?? (batch ? 'batch' : graphicMulti ? 'graphic-multi' : 'single'),
              state.model.activeSelection.kind,
            ])}
          >
            {selectedItem ? (
              selectedItem.family === 'sequence-interval' &&
              sequenceControls?.range &&
              sequenceControls.cuts ? (
                <ReviewSequenceIntervalProperties
                  editing={sequenceControls.cuts}
                  range={sequenceControls.range}
                />
              ) : selectedItem.family === 'sequence-position' ? (
                <ReviewSequencePositionInspector
                  background={model.advanced.background}
                  pending={state.editors.backgroundImport.pending}
                  onImportImage={(file, origin) => {
                    const compositionId = sequenceControls?.focus.positionId;
                    state.commands.beforeAction(
                      () =>
                        void state.editors.backgroundImport.importImage(
                          file,
                          origin,
                          compositionId
                            ? { kind: 'layer', layer: { compositionId } }
                            : { kind: 'base' }
                        )
                    );
                  }}
                  failed={state.editors.backgroundImport.failed}
                  onBackground={(next) => state.commands.setBackground(() => next)}
                  onPreview={state.commands.previewBackground}
                />
              ) : (
                <ReviewSequenceClipInspector />
              )
            ) : batch ? (
              <ReviewTimelineBatchInspector
                document={state.model.document}
                advanced={state.model.advanced}
                markers={state.model.projected.markers}
                cursorFocusPath={state.model.cursorFocusPath}
                cursorFocusKeys={state.model.cursorFocusKeys}
                {...timelineSelectionProps}
              />
            ) : (
              <ReviewTimelineCloneScope
                document={state.model.document}
                advanced={state.model.advanced}
                selection={state.model.activeSelection}
                {...timelineSelectionProps}
              >
                <ReviewSelectionBinding
                  selectedMarkers={selectedMarkers}
                  state={state}
                  resource={resource}
                  audio={audio}
                  graphicLayout={graphicLayout}
                />
              </ReviewTimelineCloneScope>
            )}
          </ReviewDeferredSelection>
        </ReviewInspector>
      </ReviewTextTemplateIdentityContext>
    </ReviewIntervalMap.Provider>
  );
  return (
    <SpeechAccessContext
      value={{
        resource,
        model,
        position: media.readPosition,
        flush: commands.flushAdvanced,
        comparison: speechComparison,
        pause() {
          commands.actionSoundPreview.stopAudition();
          media.pause();
        },
        index: output.index,
        track: audio.speechTrack,
        change: audio.setSpeechEnhancement,
        disabled: busy || output.phase !== 'idle',
        clipName: audio.selected
          ? audio.assets.get(audio.selected.clip.assetId)?.filename
          : undefined,
      }}
    >
      <AudioTemplateHeader value={model.advanced.ui.mode === 'advanced' ? audioTemplates : null}>
        {inspector}
      </AudioTemplateHeader>
    </SpeechAccessContext>
  );
}

/** Ready fields commit with selection. Only a genuinely suspended panel needs a fallback. */
export function ReviewDeferredSelection({
  selectionKey,
  children,
}: {
  selectionKey: string;
  children: ReactNode;
}) {
  // Key the boundary so an old family never remains editable while a new panel loads.
  return (
    <Suspense key={selectionKey} fallback={<div aria-busy="true" className="min-w-0" />}>
      <div aria-busy="false" className="min-w-0 space-y-2">
        {children}
      </div>
    </Suspense>
  );
}

/** Joins the text document to the existing voice buffers and canonical final-video clock. */
function reviewInspectorTextDocument(state: ReviewInspectorAccess) {
  return (
    <ReviewTextDocumentPanel
      editor={state.editors.text}
      snapshots={state.editors.text.snapshots}
      onPlay={(fragment) =>
        state.commands.beforeAction(() => {
          const range = state.editors.text.sourceInterval(fragment);
          if (!(range.end > range.start)) return;
          state.media.pause();
          state.media.seek(range.start, false);
          void state.media.play();
        })
      }
      canCut={(ids) => {
        const range = reviewTextCutRange(state.editors.text, ids);
        return !!range && state.editors.editing.commands.canApply('cut', range);
      }}
      onCut={(ids) =>
        state.commands.beforeAction(() => {
          const range = reviewTextCutRange(state.editors.text, ids);
          if (range && state.editors.editing.commands.canApply('cut', range))
            void state.editors.editing.commands.apply('cut', range);
        })
      }
      busy={state.model.busy || state.output.phase !== 'idle'}
      voice={reviewTextVoiceAccess(state)}
      subtitleMainOffset={reviewSubtitleMainOffset(
        state.output.presentationDuration,
        state.output.hasBookends
      )}
    />
  );
}

function recordedPresentation(state: ReviewInspectorAccess) {
  return {
    busy: state.model.busy,
    advanced: state.model.advanced,
    activeSelection: state.model.activeSelection,
    projected: state.model.projected,
    editing: { exporter: { phase: state.output.phase } },
    timeline: { timeMap: { getSegments: () => state.model.segments } },
    canStart: state.commands.canStart,
    setMode: state.commands.setMode,
    setActiveSelection: state.commands.setActiveSelection,
    setMessage: state.commands.setMessage,
    setClickAnimations: state.commands.setClickAnimations,
    setKeyAnimations: state.commands.setKeyAnimations,
    setActionAudio: state.commands.setActionAudio,
    drainAdvanced: state.commands.drainAdvanced ?? state.commands.flushAdvanced,
    flushAdvanced: state.commands.flushAdvanced,
    performAction: state.commands.performAction,
    actionSoundPreview: state.commands.actionSoundPreview,
  };
}

const EMPTY_HISTORY_ITEMS: readonly never[] = [];

/** Recorded action navigation and animation edits share the state action guard. */
function ReviewRecordedHistory({
  state,
  family,
  onSelection,
}: {
  family?: 'keyboard' | 'mouse' | undefined;
  state: ReviewInspectorAccess;
  onSelection(trigger?: HTMLElement, keyboard?: boolean): void;
}) {
  const latest = useRef({ state, onSelection });
  latest.current = { state, onSelection };
  const commands = useMemo<
    Pick<
      ComponentProps<typeof ReviewActionHistory>,
      | 'onAudioChange'
      | 'onAudition'
      | 'onStopAudition'
      | 'onKeyChange'
      | 'onChange'
      | 'onSelect'
      | 'onOpenItem'
    >
  >(() => {
    const activateMarker = (
      marker: Parameters<NonNullable<ComponentProps<typeof ReviewActionHistory>['onSelect']>>[0],
      trigger?: HTMLElement,
      keyboard?: boolean
    ) => {
      const { state, onSelection } = latest.current;
      const context = state.commands.activation.capture();
      if (!context) return;
      state.commands.activation.admit(context, (captured) => {
        const selection = { kind: 'telemetry' as const, ref: marker.ref };
        state.commands.setActiveSelection(selection, captured, { kind: 'inspector-list' });
        if (trigger) onSelection(trigger, keyboard);
        else onSelection();
      });
    };
    return {
      onAudioChange: (targets, patch) => {
        void changeRecordedActionAudio(recordedPresentation(latest.current.state), targets, patch);
      },
      onAudition: (target, style) =>
        auditionRecordedActionAudio(recordedPresentation(latest.current.state), target, style),
      onStopAudition: () => latest.current.state.commands.actionSoundPreview.stopAudition(),
      onKeyChange: (ids, patch) =>
        changeRecordedKeys(recordedPresentation(latest.current.state), ids, patch),
      onChange: (ids, patch) =>
        changeRecordedClicks(recordedPresentation(latest.current.state), ids, patch),
      onSelect: activateMarker,
      onOpenItem: activateMarker,
    };
  }, []);
  const projectedMarkers = state.model.projected.markers;
  const sequence = state.model.document.sequence;
  const video = useContext(SequenceControlsContext)?.track?.id;
  const markers = useMemo(
    () =>
      family
        ? projectedMarkers.filter(
            (marker) =>
              reviewInteractionFamily(marker) === family &&
              (!sequence ||
                !video ||
                (marker.sequenceEvent?.trackId ??
                  videoItemOwner(sequence, 'press', marker.ref.id)) === video)
          )
        : projectedMarkers,
    [family, projectedMarkers, sequence, video]
  );
  const editor = state.editors.interactionEditor;
  const emptyFamily = !markers.length && editor ? family : undefined;
  const add = useAddInteraction(editor, emptyFamily, () => onSelection());
  return (
    <ReviewActionHistory
      {...commands}
      family={family}
      historyStatus={state.model.historyStatus}
      onAdd={add}
      canAdd={
        !!emptyFamily &&
        !!editor.insertionRange() &&
        !state.model.busy &&
        state.output.phase === 'idle'
      }
      captureCapabilities={state.model.projected.captureCapabilities}
      markers={markers}
      activeRef={
        state.model.activeSelection.kind === 'telemetry'
          ? state.model.activeSelection.ref
          : undefined
      }
      keyAnimations={state.model.advanced.keyAnimations ?? EMPTY_HISTORY_ITEMS}
      actionAudio={state.model.advanced.actionAudio ?? EMPTY_HISTORY_ITEMS}
      animations={state.model.advanced.clickAnimations ?? EMPTY_HISTORY_ITEMS}
      busy={state.model.busy || state.output.phase !== 'idle'}
    />
  );
}

/** Backup joins accepted edits and recovery before reading the exact saved snapshot. */
export async function backupReview(
  state: ReviewInspectorBuffers & {
    session: Session;
    setMessage(value: string | null, tone?: 'success' | 'error'): void;
  },
  download?: DownloadReviewBackup | null
) {
  await flushReviewTextVoiceBuffers(state);
  const expectedReview = await state.session.saveBuffered();
  try {
    const options = createMediaHubBackupExportOptions({
      includeDrafts: true,
      scope: 'selected',
      selected: {
        mediaAssetIds: [expectedReview.workspace.aggregateId],
        scenarioProjectIds: [],
        videoProjectIds: [],
      },
    });
    if (download) {
      await download(options, expectedReview.workspace.revision);
      return;
    }
    const prepared = await prepareLibraryBackup(options);
    await exportMediaHubBackup(options, {
      expectedReview,
      requireSelected: true,
      ...(prepared ? { requirePreparedNative: true } : {}),
    });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError'))
      state.setMessage(translate('gallery.videoReview.backupFailed'), 'error');
  }
}

/** Note mutations and report feedback share the existing editor action/session authority. */
function reviewInspectorNoteActions(
  state: ReviewInspectorAccess,
  resource: LoadedReview
): Pick<Parameters<typeof ReviewInspector>[0], 'onEdit' | 'onDelete' | 'onReport'> {
  const { busy } = state.model;
  const { run } = state.commands;
  const session = state.session;
  return {
    onEdit: (annotation) => state.commands.selectComment(annotation, { edit: true }),
    onDelete: (annotation) => {
      if (state.commands.canStart())
        void run(() =>
          session.commit({
            id: crypto.randomUUID(),
            at: Date.now(),
            target: 'annotation',
            before: annotation,
            after: null,
          })
        );
    },
    onReport: (action) =>
      state.commands.beforeAction(() => {
        if (busy) return;
        state.commands.setBusy(true);
        void exportReviewReport(resource, action, state.output.result?.receipt)
          .catch(() =>
            state.commands.setMessage(translate('gallery.videoReview.reportFailed'), 'error')
          )
          .finally(() => state.commands.setBusy(false));
      }),
  };
}

function ReviewCommentComposer({
  state,
  annotation,
}: {
  state: ReviewInspectorAccess;
  annotation: ReviewAnnotation;
}) {
  const { composer } = state.editors;
  const { busy } = state.model;
  const { runComposer: run } = state.commands;
  return (
    <ReviewComposer
      key={annotation.id}
      annotation={annotation}
      busy={busy || composer.finishing}
      focusVersion={composer.focusVersion}
      notice={composer.switchRefusal ? translate('gallery.videoReview.emptyCommentSwitch') : null}
      onLeave={state.commands.leaveNewNote}
      onChange={composer.change}
      onSave={() =>
        void run(composer.save).then((saved) => {
          if (saved === true)
            state.commands.selectComment(annotation, { intent: { kind: 'default' } });
        })
      }
      onDiscard={() => void run(composer.discard)}
    />
  );
}

export function reviewInspectorContext(state: {
  composer: Pick<ReviewInspectorEditors['composer'], 'annotation'>;
  activeSelection: ReviewSelection;
  advanced: QuickEditAdvancedState;
}): string {
  if (state.composer.annotation) return `comments:${state.composer.annotation.id}`;
  const selection = state.activeSelection;
  if (selection.kind === 'annotation') return `comments:${selection.id}`;
  if (selection.kind === 'telemetry') return `action:${selection.ref.kind}:${selection.ref.id}`;
  if (selection.kind === 'edit') return `edit:${selection.id}`;
  if (selection.kind === 'original-audio') return `settings:original-audio:${selection.id}`;
  if (state.advanced.ui.mode !== 'advanced') return 'comments';
  const id = 'id' in selection ? selection.id : '';
  return `settings:${selection.kind}:${id}`;
}

/** Creating a focus from history enables its workspace lane and shows the authored target frame. */
function focusRecordedAction(
  state: ReviewInspectorAccess,
  region: Parameters<ReviewInspectorEditors['zoom']['addRegion']>[0]
) {
  if (state.model.busy || state.output.phase !== 'idle' || !state.commands.canStart()) return;
  const id = state.editors.zoom.addRegion(region);
  if (!id) return;
  if (state.model.advanced.ui.mode !== 'advanced') state.commands.setMode('advanced');
  state.editors.zoom.setSelection(id);
  void state.commands.setTrackVisibility('zoom', true);
  state.media.pause();
  const midpoint = (region.start + region.end) / 2;
  if (state.toSourceTime(midpoint) !== null) state.media.seekResult(midpoint);
}

/** Scene controls share busy admission and the existing scene/audio writers. */
function ReviewScenePropertiesBinding({
  file,
  telemetry,
  state,
  source,
  audio,
  onJoinPreview,
  track,
  renderSections,
}: {
  renderSections?: ComponentProps<typeof ReviewSceneProperties>['renderSections'];
  track?: QuickEditTrack;
  file: ReviewOriginal;
  telemetry?: LoadedReview['telemetry'];
  onJoinPreview?: ((slot: 'intro' | 'outro', target?: 'fade' | 'join') => void) | undefined;
  state: ReviewInspectorAccess;
  source: LoadedReview['source'];
  audio: ReviewInspectorAudio;
}) {
  const { busy } = state.model;
  const position = state.media.readPosition();
  const cursorHistoryCapability =
    state.model.cursorHistory?.capability ?? resolveReviewCursorHistoryCapability(telemetry);
  return (
    <ReviewSceneProperties
      renderSections={renderSections}
      {...(track ? { track } : {})}
      headerIdentity={state.model.workspace.aggregateId}
      cropPreview={{ file, time: position.sourceTime }}
      cursorAppearance={
        state.commands.setCursorAppearance ? (
          <ReviewCursorAppearanceEditor
            value={state.model.advanced.cursorAppearance}
            capability={cursorHistoryCapability}
            disabled={busy || state.output.phase !== 'idle'}
            onChange={state.commands.setCursorAppearance}
            onRetry={state.model.cursorHistory?.retry}
          />
        ) : undefined
      }
      cursorPath={
        <ReviewCursorPathSettings
          path={state.model.cursorFocusPath}
          cameraFollowDefaults={state.model.advanced.cameraFollowDefaults}
          onPolicyChange={state.commands.setCameraFollowDefaults}
          disabled={busy || state.model.playing || state.output.phase !== 'idle'}
          onChange={state.commands.setCursorFocusPath}
        />
      }
      focus={{ advanced: state.model.advanced, time: position.resultTime }}
      background={state.model.advanced.background}
      canvas={state.model.advanced.canvas}
      captions={state.model.advanced.captions}
      onCaptions={state.commands.setCaptions}
      source={source}
      onCanvas={state.commands.setCanvas}
      presentation={{
        editor: state.editors.presentation,
        mainDuration: state.model.resultDuration,
        onJoinPreview,
        output: computeQuickEditSceneSize({
          source,
          background: state.model.scene.background,
          canvas: state.model.scene.canvas,
          windowHeader: state.model.scene.windowHeader,
        }),
      }}
      watermark={{
        settings: state.model.advanced.watermark,
        output: computeQuickEditSceneSize({
          source,
          background: state.model.scene.background,
          canvas: state.model.scene.canvas,
          windowHeader: state.model.scene.windowHeader,
        }),
        onChange: state.editors.watermark.change,
        onPreview: state.editors.watermark.preview,
        onImage: state.editors.watermark.image,
        onError: state.editors.watermark.setError,
        pending: state.editors.watermark.pending,
        error: state.editors.watermark.error,
        onRetry: state.editors.watermark.retry,
        imagePreviewUrl: state.editors.watermark.imagePreviewUrl,
      }}
      sourceFilters={state.model.advanced.sourceFilters}
      onSourceFilters={state.commands.setSourceFilters}
      windowHeader={state.model.advanced.windowHeader}
      onWindowHeader={state.commands.setWindowHeader}
      audio={state.model.advanced.audio}
      hasOriginalAudio={
        state.model.document.sequence
          ? !!sequenceAudioTrack(state.model.document.sequence)
          : state.output.index === null || !!state.output.index.audioCodec
      }
      onOriginalVolume={(volume) => audio.setOriginal({ volume })}
      onFadeClip={audio.patchClip}
      onLaneVolume={audio.setLaneVolume}
      onRoleMode={audio.setRoleMode}
      onRoleProcessing={audio.setRoleProcessing}
      busy={busy || state.output.phase !== 'idle'}
      pending={state.editors.backgroundImport.pending}
      failed={state.editors.backgroundImport.failed}
      onImportImage={(file, originMediaId) =>
        state.commands.beforeAction(
          () => void state.editors.backgroundImport.importImage(file, originMediaId)
        )
      }
      setBackground={state.commands.setBackground}
      onPreviewBackground={state.commands.previewBackground}
    />
  );
}

const readEmptyCutTransitionPreview = () => null;
const subscribeEmptyCutTransitionPreview = () => () => {};

const readEmptyGraphicLayout = () => null;
const subscribeEmptyGraphicLayout = () => () => {};

const GRAPHIC_ALIGN_ACTIONS = [
  {
    action: 'left',
    labelKey: 'gallery.videoReview.graphicAlignLeft',
    icon: AlignStartVertical,
  },
  {
    action: 'centerX',
    labelKey: 'gallery.videoReview.graphicAlignCenterX',
    icon: AlignCenterVertical,
  },
  {
    action: 'right',
    labelKey: 'gallery.videoReview.graphicAlignRight',
    icon: AlignEndVertical,
  },
  {
    action: 'top',
    labelKey: 'gallery.videoReview.graphicAlignTop',
    icon: AlignStartHorizontal,
  },
  {
    action: 'centerY',
    labelKey: 'gallery.videoReview.graphicAlignCenterY',
    icon: AlignCenterHorizontal,
  },
  {
    action: 'bottom',
    labelKey: 'gallery.videoReview.graphicAlignBottom',
    icon: AlignEndHorizontal,
  },
] as const;

const GRAPHIC_DISTRIBUTE_ACTIONS = [
  {
    action: 'spreadX',
    labelKey: 'gallery.videoReview.graphicDistributeX',
    icon: AlignHorizontalSpaceBetween,
  },
  {
    action: 'spreadY',
    labelKey: 'gallery.videoReview.graphicDistributeY',
    icon: AlignVerticalSpaceBetween,
  },
] as const;

function ReviewGraphicAlignment({
  layout,
  disabled,
}: {
  layout: GraphicLayoutSelection;
  disabled: boolean;
}) {
  const [target, setTarget] = useState<'selection' | 'frame'>('selection');
  const frame = target === 'frame' || layout.units === 1;
  const actionButtons = (
    actions: typeof GRAPHIC_ALIGN_ACTIONS | typeof GRAPHIC_DISTRIBUTE_ACTIONS,
    label: string
  ) => (
    <InspectorParameterRow label={label}>
      <div
        role="group"
        aria-label={label}
        className={
          actions === GRAPHIC_ALIGN_ACTIONS
            ? 'grid w-full grid-cols-6 gap-0.5'
            : 'flex justify-end gap-1'
        }
      >
        {actions.map(({ action, labelKey, icon: Icon }) => (
          <ReviewButton
            key={action}
            className={`${reviewIconButtonClassName} !min-w-0 !max-w-full !px-0`}
            label={translate(labelKey)}
            disabled={disabled || layout.visible === 0}
            onClick={() => layout.run(action, frame)}
          >
            <Icon size={16} aria-hidden="true" />
          </ReviewButton>
        ))}
      </div>
    </InspectorParameterRow>
  );
  return (
    <ReviewDetails
      preferenceId="annotation.graphic.alignment"
      label={translate('gallery.videoReview.framingAlignment')}
      initiallyOpen
    >
      <div className="sniptale-parameter-stack" data-ui="gallery.videoReview.graphicLayout">
        {layout.units > 1 && (
          <SegmentedRow<'selection' | 'frame'>
            label={translate('gallery.videoReview.graphicLayoutTarget')}
            ariaLabel={translate('gallery.videoReview.graphicLayoutTarget')}
            columns={2}
            value={target}
            onChange={setTarget}
            options={[
              {
                value: 'selection',
                label: translate('gallery.videoReview.graphicLayoutSelection'),
                disabled,
              },
              {
                value: 'frame',
                label: translate('gallery.videoReview.graphicLayoutFrame'),
                disabled,
              },
            ]}
          />
        )}
        {actionButtons(GRAPHIC_ALIGN_ACTIONS, translate('gallery.videoReview.graphicLayout'))}
        {layout.units >= 3 &&
          actionButtons(
            GRAPHIC_DISTRIBUTE_ACTIONS,
            translate('gallery.videoReview.graphicDistribute')
          )}
      </div>
    </ReviewDetails>
  );
}

/** Shared layout and batch commands for multiple visible graphics selected on the preview. */
function ReviewGraphicMultiLayoutInspector({
  layout,
  disabled,
  trackField,
}: {
  layout: GraphicLayoutSelection;
  trackField: ReactNode;
  disabled: boolean;
}) {
  const countLabel = translate('gallery.videoReview.timelineSelectionCount').replace(
    '{count}',
    String(layout.ids.length)
  );
  return (
    <div
      data-ui="gallery.videoReview.graphicLayoutInspector"
      className="review-inspector-section-body"
      onKeyDown={(event) => {
        const action = graphicGroupingCommand(event.nativeEvent);
        if (
          !action ||
          disabled ||
          !(event.target instanceof HTMLElement) ||
          reviewOwnsKeys(event.target, true)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) layout.run(action);
      }}
    >
      <p className="sr-only" role="status">
        {countLabel}
      </p>
      <ReviewInspectorActionTrayContext value={null}>
        <ReviewInspectorSections
          sectionsOwnDisclosures
          sections={[
            {
              id: 'placement',
              label: translate('gallery.videoReview.annotationPlacement'),
              icon: Move,
              content: (
                <div className="sniptale-inspector-columns">
                  <ReviewDetails
                    preferenceId="annotation.graphic.geometry"
                    label={translate(
                      layout.pose
                        ? 'gallery.videoReview.annotationGeometry'
                        : 'gallery.videoReview.graphicGroupName'
                    )}
                    initiallyOpen
                  >
                    <GraphicInspector layout={layout} disabled={disabled} />
                    {layout.group && trackField}
                  </ReviewDetails>
                  <ReviewGraphicAlignment layout={layout} disabled={disabled} />
                </div>
              ),
            },
            reviewInspectorActions(
              <>
                {layout.canOrder ? (
                  <>
                    <ReviewButton
                      className={`${reviewTextButtonClassName} !w-full justify-start`}
                      label={translate('gallery.videoReview.shapeFront')}
                      disabled={disabled}
                      onClick={() => layout.run('front')}
                    >
                      <BringToFront size={15} aria-hidden="true" />
                      <span>{translate('gallery.videoReview.shapeFront')}</span>
                    </ReviewButton>
                    <ReviewButton
                      className={`${reviewTextButtonClassName} !w-full justify-start`}
                      label={translate('gallery.videoReview.shapeBack')}
                      disabled={disabled}
                      onClick={() => layout.run('back')}
                    >
                      <SendToBack size={15} aria-hidden="true" />
                      <span>{translate('gallery.videoReview.shapeBack')}</span>
                    </ReviewButton>
                  </>
                ) : null}
                <ReviewButton
                  selectionAction="duplicate"
                  label={translate('gallery.videoReview.annotationDuplicate')}
                  disabled={disabled || layout.visible === 0}
                  className={`${reviewTextButtonClassName} !w-full justify-start`}
                  onClick={() => layout.run('duplicate')}
                >
                  <Copy size={15} aria-hidden="true" />
                  <span>{translate('gallery.videoReview.annotationDuplicate')}</span>
                </ReviewButton>
                <ReviewButton
                  selectionAction="delete"
                  label={translate('gallery.videoReview.deleteSelected')}
                  disabled={disabled}
                  className={`${reviewDeleteButtonClassName} !w-full justify-start`}
                  onClick={() => layout.run('delete')}
                >
                  <Trash2 size={15} aria-hidden="true" />
                  <span>{translate('gallery.videoReview.deleteSelected')}</span>
                </ReviewButton>
              </>
            ),
          ]}
        />
      </ReviewInspectorActionTrayContext>
    </div>
  );
}

/** Wires selected-object controls to the existing state writers and preview clock. */
function ReviewSelectionBinding({
  selectedMarkers,
  state,
  resource,
  audio,
  graphicLayout,
}: {
  selectedMarkers: readonly ReviewTelemetryMarker[];
  state: ReviewInspectorAccess;
  resource: LoadedReview;
  audio: ReviewInspectorAudio;
  graphicLayout: GraphicLayoutSelection | null;
}) {
  const cutTransitionPreview = useSyncExternalStore(
    state.editors.editing.cutTransitionPreview?.subscribe ?? subscribeEmptyCutTransitionPreview,
    state.editors.editing.cutTransitionPreview?.read ?? readEmptyCutTransitionPreview
  );
  const selectedEdit =
    state.model.advanced.ui.mode === 'advanced' &&
    cutTransitionPreview &&
    state.model.activeSelection.kind === 'edit' &&
    state.model.activeSelection.id === cutTransitionPreview.editId &&
    state.editors.editing.selected?.kind === 'cut' &&
    state.editors.editing.selected.id === cutTransitionPreview.editId &&
    state.editors.editing.selected.transition
      ? { ...state.editors.editing.selected, transition: cutTransitionPreview.transition }
      : state.editors.editing.selected;
  const position = state.media.readPosition();
  const video = {
    get current() {
      return state.media.readVideo();
    },
  };
  if (
    state.model.activeSelection.kind === 'cursor-motion' &&
    state.model.advanced.ui.mode === 'advanced'
  )
    return (
      <ReviewCursorMotionInspector
        editor={state.editors.cursorMotion}
        busy={state.model.busy || state.model.playing}
      />
    );
  if (state.model.activeSelection.kind === 'cursor-focus')
    return (
      <ReviewCursorPathEditor
        path={state.model.cursorFocusPath}
        time={position.sourceTime}
        duration={resource.source.duration}
        onSelect={state.commands.selectCursorFocusKey}
        selectedKeyId={state.model.activeSelection.id}
        recordedKey={state.model.cursorFocusKeys.find(
          (key) =>
            state.model.activeSelection.kind === 'cursor-focus' &&
            key.id === state.model.activeSelection.id
        )}
        disabled={state.model.busy || state.model.playing || state.output.phase !== 'idle'}
        onChange={state.commands.setCursorFocusPath}
      />
    );
  if (state.model.activeSelection.kind === 'annotation-effect') {
    const graphicBusy =
      state.model.busy ||
      state.output.phase !== 'idle' ||
      state.editors.annotationEffects.pending ||
      state.editors.annotationEffects.placementGestureActive;
    const selection = state.model.activeSelection;
    const target = graphicLayout?.inside ? null : (
      <GraphicTransfer
        editor={state.editors.annotationEffects}
        id={selection.id}
        time={position.resultTime}
        busy={state.model.busy || state.output.phase !== 'idle' || state.model.playing}
      />
    );
    if (graphicLayout && graphicLayout.ids.length > 1) {
      return (
        <ReviewGraphicMultiLayoutInspector
          layout={graphicLayout}
          disabled={graphicBusy}
          trackField={target}
        />
      );
    }
    const shape = state.editors.annotationEffects.lane?.shapeClips?.find(
      (item) => item.id === selection.id
    );
    const clip = !shape
      ? state.editors.annotationEffects.lane?.textClips?.find((item) => item.id === selection.id)
      : undefined;
    const instance =
      !shape && !clip
        ? state.editors.annotationEffects.lane?.instances.find((item) => item.id === selection.id)
        : undefined;
    const snapshot = instance
      ? state.model.workspace.effectSnapshots?.find((item) => item.id === instance.snapshotId)
      : undefined;
    const alignment = graphicLayout ? (
      <ReviewGraphicAlignment layout={graphicLayout} disabled={graphicBusy} />
    ) : null;
    return shape ? (
      <ReviewShapeInspector
        key={shape.id}
        trackField={target}
        alignment={alignment}
        advanced={state.model.advanced}
        layout={liveLayout(resource.source, state.model.scene.canvas)}
        resource={resource}
        clip={shape}
        editor={state.editors.annotationEffects}
        busy={state.model.busy || state.output.phase !== 'idle' || state.model.playing}
        time={position.resultTime}
        segments={state.model.segments}
        seek={state.media.seekResult}
      />
    ) : clip ? (
      <ReviewAnnotationTextInspector
        headerTemplates
        trackField={target}
        alignment={alignment}
        time={position.resultTime}
        segments={state.model.segments}
        key={`${state.model.workspace.sourceAssetId}:${clip.id}`}
        clip={clip}
        editor={state.editors.annotationEffects}
        history={state.session.getSnapshot().snapshot.workspace}
        busy={state.model.busy || state.output.phase !== 'idle'}
      />
    ) : (
      <ReviewAnnotationInspector
        trackField={target}
        alignment={alignment}
        key={`${state.model.workspace.sourceAssetId}:${state.model.activeSelection.id}`}
        editor={state.editors.annotationEffects}
        id={state.model.activeSelection.id}
        source={snapshot?.source}
        sourceDigest={snapshot?.sha256}
        snapshot={snapshot}
        history={state.session.getSnapshot().snapshot.workspace}
        duration={
          instance?.timeDomain === 'result' ? state.model.resultDuration : resource.source.duration
        }
        busy={state.model.busy || state.output.phase !== 'idle'}
      />
    );
  }
  if (state.model.activeSelection.kind === 'text')
    return (
      <ReviewSelectedTextProperties
        key={state.model.activeSelection.id}
        editor={state.editors.text}
        id={state.model.activeSelection.id}
        busy={state.model.busy || state.output.phase !== 'idle'}
        voice={reviewTextVoiceAccess(state)}
      />
    );
  const playbackBaseAppearance = {
    background: state.model.scene.background,
    windowHeader: state.model.scene.windowHeader,
    sourceFilters: state.model.advanced.sourceFilters,
  };
  const playbackAppearance =
    state.model.playing && video.current
      ? resolveQuickEditSourceAppearanceAtTime(
          playbackBaseAppearance,
          projectQuickEditSourceStyles(
            state.model.advanced.ui.mode === 'advanced'
              ? state.model.advanced.sourceStyles
              : undefined,
            state.model.segments,
            playbackBaseAppearance
          ),
          position.resultTime
        )
      : null;
  return (
    <ReviewSelectedProperties
      playing={state.model.playing || state.output.phase !== 'idle'}
      registerSpeechFlush={state.commands.registerSpeechFlush}
      beforeSpeechAction={state.commands.beforeAction}
      flushAdvanced={() => flushReviewTextVoiceBuffers(inspectorBuffers(state))}
      onSelectText={(id) => {
        const fragment = state.editors.text.document.fragments.find((entry) => entry.id === id);
        const context = state.commands.activation.capture();
        if (!fragment || !context) return;
        state.commands.activation.admit(context, (captured) => {
          state.commands.setActiveSelection({ kind: 'text', id }, captured, {
            kind: 'inspector-list',
          });
        });
      }}
      webcam={state.editors.webcam}
      webcamRange={
        state.model.playbackRange ??
        (state.model.selection.kind === 'range' ? state.model.selection : undefined)
      }
      advanced={state.model.advanced}
      selection={state.model.activeSelection}
      editing={{ ...state.editors.editing, selected: selectedEdit, exporter: state.output }}
      zoom={state.editors.zoom}
      sourceStyles={state.editors.sourceStyles}
      busy={state.model.busy}
      onKeyAnimation={(ids, patch) => changeRecordedKeys(recordedPresentation(state), ids, patch)}
      onActionAudio={(targets, patch) => {
        void changeRecordedActionAudio(recordedPresentation(state), targets, patch);
      }}
      onActionAudioAudition={(target, style) =>
        auditionRecordedActionAudio(recordedPresentation(state), target, style)
      }
      onStopActionAudioAudition={state.commands.actionSoundPreview.stopAudition}
      interactionEditor={state.editors.interactionEditor}
      onClickAnimation={(ids, patch) =>
        changeRecordedClicks(recordedPresentation(state), ids, patch)
      }
      markers={selectedMarkers}
      onFocus={(region) => focusRecordedAction(state, region)}
      onPreviewFrame={(time) => {
        state.media.pause();
        state.media.seek(time, false);
      }}
      onPreviewResultFrame={(time) => {
        state.media.pause();
        state.media.seekResult(time);
      }}
      mainVideo={video.current ?? undefined}
      focusTime={position.resultTime}
      playback={
        state.model.playing && video.current
          ? {
              video: video.current,
              source: {
                url: resource.url,
                time: position.sourceTime,
                seekRevision: position.seekRevision,
                segmentStart:
                  state.model.segments.find(
                    (part) =>
                      part.kind !== 'cut' &&
                      position.sourceTime >= part.sourceStart &&
                      position.sourceTime < part.sourceEnd
                  )?.sourceStart ?? null,
              },
              camera: evaluateQuickEditCameraAtTime(
                state.model.scene.zoomRegions,
                position.resultTime,
                {
                  source: resource.source,
                  canvas: state.model.scene.canvas,
                  background: playbackAppearance?.background ?? state.model.scene.background,
                  windowHeader: playbackAppearance?.windowHeader,
                }
              ),
            }
          : undefined
      }
      toSourceTime={state.toSourceTime}
      resource={resource}
      audio={audio}
    />
  );
}

/** Existing durable buffer workflow contract, independent of the inspector view. */
type ReviewInspectorBuffers = {
  composer: Pick<ReturnType<typeof useReviewComposer>, 'flush' | 'endCheckpointEditAfterFlush'>;
  flushAdvanced(): Promise<void>;
};
type ReviewInspectorExit = ReviewInspectorBuffers & {
  session: Session;
  video: { readonly current: Pick<HTMLVideoElement, 'pause'> | null };
  run: ReviewInspectorCommands['run'];
};
function inspectorBuffers(state: ReviewInspectorAccess): ReviewInspectorBuffers {
  return { composer: state.editors.composer, flushAdvanced: state.commands.flushAdvanced };
}
function inspectorExit(state: ReviewInspectorAccess): ReviewInspectorExit {
  return {
    ...inspectorBuffers(state),
    session: state.session,
    run: state.commands.run,
    video: {
      get current() {
        return state.media.readVideo();
      },
    },
  };
}

/** Leaving waits for the existing independent edit buffers before dismissing the inspector. */
export function leaveReviewInspector(
  state: ReviewInspectorExit,
  done: () => void,
  isCurrent: () => boolean,
  onConfirmExit?: (save: () => void) => void
) {
  state.video.current?.pause();
  const leave = (save: boolean) =>
    void state.run(
      async () => {
        await flushReviewTextVoiceBuffers(state);
        if (!isCurrent()) return;
        if (save) await state.session.saveBuffered();
        await state.session.flush();
        const current = state.session.getSnapshot();
        if (isCurrent() && !save && !current.autosaveEnabled && current.dirty) {
          onConfirmExit?.(() => {
            if (isCurrent() && state.session.getSnapshot().snapshot === current.snapshot)
              leave(true);
          });
          return;
        }
        if (!isCurrent() || !state.composer.endCheckpointEditAfterFlush()) return;
        const canLeave = await prepareReviewCheckpointExit(state.session, isCurrent);
        if (canLeave()) done();
      },
      undefined,
      { durableNote: true }
    );
  leave(false);
}

/** The continuation rechecks local ownership after advisory IPC, including a rejected request. */
export async function prepareReviewCheckpointExit(
  session: ReviewInspectorAccess['session'],
  isCurrent: () => boolean
): Promise<() => boolean> {
  if (!isCurrent()) return () => false;
  const before = session.getSnapshot();
  if (before.dirty || before.pending || before.error) return () => false;
  const selected = session.getCheckpointExitReceipt();
  if (selected) {
    try {
      await createSyncProductClient().requestCheckpointExit(selected);
    } catch {
      // The saved native root and its original pending deadline survive an unavailable worker.
    }
  }
  return () => {
    if (!isCurrent()) return false;
    const after = session.getSnapshot();
    const current = session.getCheckpointExitReceipt();
    return (
      !after.dirty &&
      !after.pending &&
      !after.error &&
      after.snapshot === before.snapshot &&
      (selected
        ? current?.rootKind === selected.rootKind &&
          current.rootId === selected.rootId &&
          current.revision === selected.revision
        : current === null)
    );
  };
}

/** Notes and advanced content join the same ordered buffer before explicit API Save. */
function reviewTextVoiceAccess(state: ReviewInspectorAccess) {
  return {
    session: state.session,
    sourceAudioAvailable: () =>
      state.model.document.sequence
        ? !!sequenceAudioTrack(state.model.document.sequence)
        : !!state.output.index?.audioCodec,
    beforeRequest: () => flushReviewTextVoiceBuffers(inspectorBuffers(state)),
    context: {
      transport: { seek: state.media.seekResult, play: state.media.play, pause: state.media.pause },
      video: {
        get current() {
          return state.media.readVideo();
        },
      },
      registerPending: state.commands.registerSpeechFlush,
      beforeAction: state.commands.beforeAction,
      setSilent: state.commands.setVoiceoverSilent,
    },
  };
}

/** All-buffer joins are shared by explicit voice actions and leaving the inspector. */
export async function flushReviewTextVoiceBuffers(state: ReviewInspectorBuffers) {
  await state.composer.flush();
  await state.flushAdvanced();
}

/** Only consecutive canonical phrases on one clock can name an existing temporal Cut. */
function reviewTextCutRange(editor: ReviewInspectorEditors['text'], ids: readonly string[]) {
  const wanted = new Set(ids);
  const fragments = editor.document.fragments;
  const indexes = fragments.flatMap((fragment, index) => (wanted.has(fragment.id) ? [index] : []));
  if (
    !indexes.length ||
    indexes.length !== wanted.size ||
    indexes.some((index, i) => i > 0 && index !== indexes[i - 1]! + 1)
  )
    return null;
  const selected = indexes.map((index) => fragments[index]!);
  if (selected.some((fragment) => fragment.timeDomain !== selected[0]!.timeDomain)) return null;
  const intervals = selected.map(editor.sourceInterval);
  if (intervals.some(({ start, end }) => !(end > start))) return null;
  return {
    kind: 'range' as const,
    start: Math.min(...intervals.map((range) => range.start)),
    end: Math.max(...intervals.map((range) => range.end)),
  };
}
