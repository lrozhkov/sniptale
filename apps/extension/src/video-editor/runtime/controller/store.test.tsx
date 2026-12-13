// @vitest-environment jsdom
import { createEmptyVideoProject } from '../../../features/video/project/factories/creation';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useVideoEditorStore } from '../../state/store';
import {
  getCurrentVideoEditorCurrentTime,
  getCurrentVideoEditorWorkspaceSnapshot,
  subscribeVideoEditorProjectHistory,
  subscribeVideoEditorPlaybackTime,
  getCurrentVideoEditorExportStateSnapshot,
  getCurrentVideoEditorSelectedClipId,
  useVideoEditorAnnotationEditingPort,
  useVideoEditorClipSelectionPort,
  useVideoEditorRecordingTelemetryPort,
  useVideoEditorEffectEditingPort,
  useVideoEditorExportPort,
  useVideoEditorHistoryPort,
  useVideoEditorPlaybackPort,
  useVideoEditorProjectLifecyclePort,
  useVideoEditorRuntimeSessionPort,
  useVideoEditorTimelineEditingPort,
} from './store';

const expectedKeys = {
  annotation: [
    'addCommentDocument',
    'editCommentDocument',
    'addAnnotationOverlay',
    'addShapeOverlay',
    'addSubtitleOverlay',
    'addTextOverlay',
    'convertTextClipToAnnotation',
    'updateAnnotationClipContent',
    'updateAnnotationClipStyle',
    'updateAnnotationClipTemplate',
    'updateShapeClipStyle',
    'updateSubtitleTrackStyle',
    'updateTextClipContent',
    'updateTextClipStyle',
  ],
  telemetry: ['recordingTelemetry', 'setRecordingTelemetry'],
  effects: [
    'applyEffectDocument',
    'deleteEffectInstance',
    'duplicateEffectInstance',
    'moveEffectInstance',
    'selectEffectInstance',
    'setClipEffectsBypassed',
    'setEffectTargetBypassed',
    'restoreEffectSourceRange',
    'updateEffectAttachment',
    'updateEffectInstance',
  ],
  export: [
    'cancelExport',
    'closeExportDialog',
    'completeExport',
    'exportState',
    'failExport',
    'failExportCancellation',
    'openExportDialog',
    'startExport',
    'updateExportSettings',
    'updateExportStatus',
  ],
  history: [
    'beginProjectHistoryTransaction',
    'endProjectHistoryTransaction',
    'isProjectHistoryTransactionCurrent',
    'projectHistoryStatus',
    'projectHistoryTransactionActive',
    'redoProject',
    'undoProject',
  ],
  lifecycle: [
    'autosaveEnabled',
    'setAutosaveEnabled',
    'error',
    'isReady',
    'project',
    'recordingId',
    'renameProject',
    'saveState',
    'setError',
    'setProject',
    'setReady',
    'setSaveState',
    'syncProjectRevision',
  ],
  playback: ['currentTime', 'isPlaying', 'setCurrentTime', 'setPlaying', 'togglePlaying'],
  runtime: [
    'clearPlacementMode',
    'placementMode',
    'startActionPointPlacement',
    'startMotionAreaPlacement',
    'startMotionFocusPlacement',

    'startObjectTrackAnchorPlacement',
  ],
  selection: [
    'selectActionOccurrence',
    'selectSourceVoiceover',
    'selectClip',
    'selectCursorSegment',
    'selectHistoryLane',
    'selectHistorySpan',
    'selectMotionLane',
    'selectMotionRegion',
    'selectObjectTrack',
    'selectScene',
    'selectComment',
    'selectTrack',
    'selectTransition',
    'selectedClipId',
    'selectedTrackId',
    'selection',
  ],
  timeline: [
    'placeMaterial',
    'appendMaterial',
    'placeBookendMaterial',
    'updateBookendPresets',
    'updateCompositionJoins',
    'insertFreeze',
    'restoreFreeze',
    'insertMaterial',
    'overlayMaterial',
    'addAssetClip',
    'addTrack',
    'addTrackLogicalLane',
    'addVideoBlock',
    'applyMediaClipVisualsToTrack',
    'applyTypingCompression',
    'clearCursorSampleSkinOverride',
    'clearUtilityLane',
    'closeTrackGap',
    'createTransitionAtCut',
    'deleteActionEvent',
    'editSourceVoiceover',
    'deleteSourceVoiceover',
    'duplicateSourceVoiceover',
    'deleteClip',
    'deleteCursorSample',
    'deleteMotionRegion',
    'deleteObjectTrack',
    'deleteTrack',
    'detachClipGroup',
    'duplicateClip',
    'insertCursorSample',
    'moveClip',
    'moveTrack',
    'pixelsPerSecond',
    'renameTrack',
    'setPixelsPerSecond',
    'splitClipAt',
    'swapClip',
    'toggleTrackLock',
    'toggleTrackVisibility',
    'toggleUtilityLaneLock',
    'toggleUtilityLaneVisibility',
    'trimClipEnd',
    'trimClipStart',
    'updateActionPresentation',
    'updateActionEventDetails',
    'updateClipAudioEnvelope',
    'updateClipFades',
    'updateClipMuted',
    'updateClipPlaybackRate',
    'updateClipTransform',
    'updateClipTransitions',
    'updateClipVolume',
    'updateCursorSampleInterpolation',
    'updateCursorSampleSkinOverride',
    'updateCursorSampleVisibility',
    'updateMediaClipFitMode',
    'updateMediaClipFitScalePercent',
    'updateMediaClipShadowIntensity',
    'updateMediaClipShadowMode',
    'updateMediaClipShadowColor',
    'editMediaClip',
    'updateMediaClipWindowHeader',
    'updateMotionRegion',
    'updateProject',
    'updateTransitionDuration',
    'updateTransitionEasing',
    'updateTransitionTemplate',
    'renameAsset',
    'upsertAsset',
    'upsertAssets',
    'removeUnusedAssets',
    'upsertObjectTrack',
    'upsertObjectTrackCorrectionAnchor',
  ],
} satisfies Record<string, string[]>;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  useVideoEditorStore.setState(useVideoEditorStore.getInitialState(), true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it('projects every adapter key into exactly one capability', () => {
  let keys: Record<string, string[]> = {};
  function Probe() {
    keys = {
      annotation: Object.keys(useVideoEditorAnnotationEditingPort((port) => port)),
      telemetry: Object.keys(useVideoEditorRecordingTelemetryPort((port) => port)),
      effects: Object.keys(useVideoEditorEffectEditingPort((port) => port)),
      export: Object.keys(useVideoEditorExportPort((port) => port)),
      history: Object.keys(useVideoEditorHistoryPort((port) => port)),
      lifecycle: Object.keys(useVideoEditorProjectLifecyclePort((port) => port)),
      playback: Object.keys(useVideoEditorPlaybackPort((port) => port)),
      runtime: Object.keys(useVideoEditorRuntimeSessionPort((port) => port)),
      selection: Object.keys(useVideoEditorClipSelectionPort((port) => port)),
      timeline: Object.keys(useVideoEditorTimelineEditingPort((port) => port)),
    };
    return null;
  }

  act(() => root.render(<Probe />));

  for (const [capability, capabilityKeys] of Object.entries(expectedKeys)) {
    expect(keys[capability]?.toSorted()).toEqual(capabilityKeys.toSorted());
  }
  const allKeys = Object.values(keys).flat();
  expect(new Set(allKeys).size).toBe(allKeys.length);
  expect(allKeys).not.toContain('projectHistory');
});

it('keeps leaf projection identity and render isolation across unrelated updates', () => {
  const playbackSelections: object[] = [];
  const lifecycleSelections: object[] = [];
  const telemetrySelections: object[] = [];
  const timelineSelections: object[] = [];

  function PlaybackProbe() {
    playbackSelections.push(useVideoEditorPlaybackPort(({ currentTime }) => ({ currentTime })));
    return null;
  }
  function LifecycleProbe() {
    lifecycleSelections.push(useVideoEditorProjectLifecyclePort(({ isReady }) => ({ isReady })));
    return null;
  }
  function TelemetryProbe() {
    telemetrySelections.push(
      useVideoEditorRecordingTelemetryPort(({ recordingTelemetry }) => ({
        recordingTelemetry,
      }))
    );
    return null;
  }
  function TimelineProbe() {
    timelineSelections.push(
      useVideoEditorTimelineEditingPort(({ pixelsPerSecond }) => ({ pixelsPerSecond }))
    );
    return null;
  }

  act(() =>
    root.render(
      <>
        <PlaybackProbe />
        <LifecycleProbe />
        <TelemetryProbe />
        <TimelineProbe />
      </>
    )
  );
  const initialPlayback = playbackSelections[0];
  act(() =>
    useVideoEditorStore.setState({
      recordingTelemetry: [...useVideoEditorStore.getState().recordingTelemetry],
    })
  );
  expect(playbackSelections).toHaveLength(1);
  expect(lifecycleSelections).toHaveLength(1);
  expect(telemetrySelections).toHaveLength(2);
  expect(timelineSelections).toHaveLength(1);
  expect(playbackSelections[0]).toBe(initialPlayback);

  act(() => useVideoEditorStore.setState({ currentTime: 250 }));
  expect(playbackSelections).toHaveLength(2);
  expect(lifecycleSelections).toHaveLength(1);
  expect(telemetrySelections).toHaveLength(2);
  expect(timelineSelections).toHaveLength(1);
});

it('reads invocation-time command snapshots from the canonical store', () => {
  act(() => {
    useVideoEditorStore.setState({
      currentTime: 750,
      selection: { kind: 'clip', clipId: 'clip-latest' },
      exportState: { ...useVideoEditorStore.getState().exportState, jobId: 'job-latest' },
    });
  });

  expect(getCurrentVideoEditorCurrentTime()).toBe(750);
  expect(getCurrentVideoEditorSelectedClipId()).toBe('clip-latest');
  expect(getCurrentVideoEditorExportStateSnapshot().jobId).toBe('job-latest');
});

function useAssertSelectorsRequireAProjection() {
  // @ts-expect-error Capability hooks intentionally have no full-port overload.
  useVideoEditorPlaybackPort();
  // @ts-expect-error Capability hooks intentionally have no full-port overload.
  useVideoEditorTimelineEditingPort();
  // @ts-expect-error Capability hooks intentionally have no full-port overload.
  useVideoEditorClipSelectionPort();
  // @ts-expect-error Capability hooks intentionally have no full-port overload.
  useVideoEditorEffectEditingPort();
  // @ts-expect-error Capability hooks intentionally have no full-port overload.
  useVideoEditorAnnotationEditingPort();
  // @ts-expect-error Capability hooks intentionally have no full-port overload.
  useVideoEditorHistoryPort();
  // @ts-expect-error Capability hooks intentionally have no full-port overload.
  useVideoEditorExportPort();
  // @ts-expect-error Capability hooks intentionally have no full-port overload.
  useVideoEditorProjectLifecyclePort();
  // @ts-expect-error Capability hooks intentionally have no full-port overload.
  useVideoEditorRuntimeSessionPort();
  // @ts-expect-error Capability hooks intentionally have no full-port overload.
  useVideoEditorRecordingTelemetryPort();
}

void useAssertSelectorsRequireAProjection;

it('publishes a history lease synchronously before the authored project changes', () => {
  const project = createEmptyVideoProject('Before gesture');
  useVideoEditorStore.getState().setProject(project, null);
  const observed: { lease: symbol | null; name: string | undefined }[] = [];
  const unsubscribe = subscribeVideoEditorProjectHistory((snapshot) => {
    observed.push({ lease: snapshot.lease, name: useVideoEditorStore.getState().project?.name });
  });
  const lease = useVideoEditorStore.getState().beginProjectHistoryTransaction();
  expect(lease).not.toBeNull();
  expect(observed.at(-1)).toEqual({ lease, name: 'Before gesture' });
  useVideoEditorStore.getState().renameProject('During gesture');
  expect(observed).toHaveLength(2);
  useVideoEditorStore.getState().endProjectHistoryTransaction(lease!);
  expect(observed.at(-1)).toEqual({ lease: null, name: 'During gesture' });
  unsubscribe();
});

it('notifies live time consumers only for changed snapshots and stops after unsubscribe', () => {
  const before = getCurrentVideoEditorCurrentTime();
  const observed: number[] = [];
  const unsubscribe = subscribeVideoEditorPlaybackTime(() => {
    observed.push(getCurrentVideoEditorCurrentTime());
  });
  useVideoEditorStore.setState({ currentTime: before + 1 });
  useVideoEditorStore.setState({ currentTime: before + 1, isPlaying: true });
  useVideoEditorStore.setState({ currentTime: before + 2 });
  expect(observed).toEqual([before + 1, before + 2]);
  unsubscribe();
  useVideoEditorStore.setState({ currentTime: before + 3 });
  expect(observed).toHaveLength(2);
});

it('reads project, history and native opening authority from one store snapshot', () => {
  const project = createEmptyVideoProject('Native opening');
  const workspace = {
    status: 'ready' as const,
    project,
    workspaceRevision: 12,
    history: { status: 'absent' as const },
  };
  useVideoEditorStore.getState().setProject(project, null, workspace);
  const state = useVideoEditorStore.getState();
  expect(getCurrentVideoEditorWorkspaceSnapshot()).toEqual({
    project: state.project,
    projectHistory: state.projectHistory,
    nativeWorkspace: state.nativeWorkspace,
    syncNativeWorkspace: state.syncNativeWorkspace,
    projectSessionId: state.projectSessionId,
  });
});
