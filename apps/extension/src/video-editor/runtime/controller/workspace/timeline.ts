import { resolveSplitAnchors } from '../../../project/operations/split-targets';
import { selectedSplitTarget } from '../../../contracts/selection';
import { isProjectSourceVoiceoverEditable } from '../../../../features/video/project/source-voiceover';
import type { VideoProjectActionPreset } from '../../../../features/video/project/types';
import type { VideoEditorActionHandlers } from '../../commands';
import type { VideoEditorRuntimeController } from '../../session';
import type {
  AnnotationEditingPort,
  ClipSelectionPort,
  RecordingTelemetryPort,
  EffectEditingPort,
  HistoryPort,
  PlaybackPort,
  ProjectLifecyclePort,
  TimelineEditingPort,
} from '../../../contracts/controller-store';
import type { VideoEditorWorkspaceState } from '../workspace-state';
import {
  createWorkspaceTimelineEditingActions,
  createWorkspaceTimelineSelectionActions,
} from './timeline-actions';
import { createWorkspaceTimelineInsertionActions } from './timeline-insertion';
import {
  areProjectClipsEditable,
  canEditProjectClip,
} from '../../../../features/video/project/timeline';

type TimelineImportHandlers = Pick<
  VideoEditorActionHandlers,
  'handleImportAudio' | 'handleImportImage' | 'handleImportVideo'
>;
type TimelineActionWorkspace = Pick<
  VideoEditorWorkspaceState,
  | 'setAutoProcessingModalOpen'
  | 'clearPlaybackRange'
  | 'confirm'
  | 'inspector'
  | 'playbackRange'
  | 'setPlaybackRange'
>;
type TimelineStateWorkspace = Pick<VideoEditorWorkspaceState, 'grid' | 'playbackRange'>;
type TimelineControllerWorkspace = TimelineActionWorkspace & TimelineStateWorkspace;
type TimelineProjectUpdaters = {
  addActionEvent: (preset: VideoProjectActionPreset) => void;
  addMotionRegion: () => void;
  enableCursorTrack: () => void;
  updateEffectInstance: EffectEditingPort['updateEffectInstance'];
};
type TimelineSelectedClipActions = {
  deleteSelectedClip: () => void;
  duplicateSelectedClip: () => void;
  splitSelectedClip: (scope?: 'all') => void;
};

function createWorkspaceTimelineActions(
  store: TimelineEditingPort &
    AnnotationEditingPort &
    ClipSelectionPort &
    Pick<EffectEditingPort, 'deleteEffectInstance'> &
    HistoryPort &
    Pick<ProjectLifecyclePort, 'project' | 'setError'>,
  runtime: VideoEditorRuntimeController,
  actions: TimelineImportHandlers,
  workspace: TimelineActionWorkspace,
  projectUpdaters: TimelineProjectUpdaters,
  selectedClipActions: TimelineSelectedClipActions
) {
  return {
    onAutoProcessingModalVisibilityChange: workspace.setAutoProcessingModalOpen,
    insertion: createWorkspaceTimelineInsertionActions(store, actions, projectUpdaters),
    ...createWorkspaceTimelineEditingActions(store, workspace, selectedClipActions),
    onUpdateEffectInstance: projectUpdaters.updateEffectInstance,
    ...createWorkspaceTimelineSelectionActions(store, runtime, workspace),
    onTimelinePreviewSuspendedChange: runtime.setTimelinePreviewSuspended,
    onTimelinePreviewViewportChange: runtime.setTimelinePreviewViewport,
  };
}

function createWorkspaceTimelineState(
  store: TimelineEditingPort &
    ClipSelectionPort &
    PlaybackPort &
    Pick<RecordingTelemetryPort, 'recordingTelemetry'> &
    Pick<ProjectLifecyclePort, 'project'>,
  runtime: VideoEditorRuntimeController,
  project: NonNullable<ProjectLifecyclePort['project']>,
  workspace: TimelineStateWorkspace
) {
  const selection = store.selection;
  const splitTarget = selectedSplitTarget(selection, store.selectedClipId);
  const voice =
    selection.kind === 'source-voiceover'
      ? project.sourceVoiceoverDocuments?.find((document) => document.id === selection.documentId)
      : undefined;
  const voiceEditable = !!voice && isProjectSourceVoiceoverEditable(project, voice);
  return {
    canDuplicateSelection: voice
      ? voiceEditable
      : store.selectedClipId !== null && canEditProjectClip(project, store.selectedClipId),
    canDeleteSelectedClip: voice
      ? voiceEditable
      : store.selection.kind === 'clip-group'
        ? store.selection.clipIds.length > 0 &&
          areProjectClipsEditable(project, store.selection.clipIds)
        : store.selectedClipId !== null && areProjectClipsEditable(project, [store.selectedClipId]),
    canEditSelectedClip:
      store.selectedClipId !== null && canEditProjectClip(project, store.selectedClipId),
    canSplitSelectedClip:
      splitTarget !== null &&
      resolveSplitAnchors(project, selection, store.selectedTrackId, splitTarget, store.currentTime)
        .length > 0,
    currentTime: store.currentTime,
    isPlaying: store.isPlaying,
    isPreparingPlayback: runtime.isPreparingPlayback,
    magnetEnabled: workspace.grid.magnetEnabled,
    pixelsPerSecond: store.pixelsPerSecond,
    playbackRange: workspace.playbackRange,
    project,
    recordingTelemetry: store.recordingTelemetry,
    selection: store.selection,
    selectedClipId: store.selectedClipId,
    selectedTrackId: store.selectedTrackId,
    timelinePreviews: runtime.timelinePreviews,
  };
}

export function createWorkspaceTimelineController(
  store: TimelineEditingPort &
    AnnotationEditingPort &
    ClipSelectionPort &
    HistoryPort &
    PlaybackPort &
    EffectEditingPort &
    Pick<RecordingTelemetryPort, 'recordingTelemetry'> &
    Pick<ProjectLifecyclePort, 'project' | 'setError'>,
  runtime: VideoEditorRuntimeController,
  project: NonNullable<ProjectLifecyclePort['project']>,
  actions: TimelineImportHandlers,
  workspace: TimelineControllerWorkspace,
  projectUpdaters: TimelineProjectUpdaters,
  selectedClipActions: TimelineSelectedClipActions
) {
  return {
    actions: createWorkspaceTimelineActions(
      store,
      runtime,
      actions,
      workspace,
      projectUpdaters,
      selectedClipActions
    ),
    state: createWorkspaceTimelineState(store, runtime, project, workspace),
  };
}
