import { useRecordingEventsProject } from './recording-events';
import { resolveVideoEditorPreviewFrameRate } from '../../../../features/video/preview/preferences';
import { resolveCameraCanvasTransform } from './camera-transform';
import React, { useEffect, useMemo, useRef } from 'react';

import type { VideoCompositionCameraState } from '../../../../features/video/composition/types';
import type { VideoProject } from '../../../../features/video/project/types';
import { usePreviewStageMediaRuntime } from '../media/runtime';
import type { PreviewStageCameraAccess, PreviewStageGridSettings } from '../types';
import type { PreviewStageGuide } from '../canvas/snap';
import { resolveVideoEditorPreviewRasterSize } from '../sizing/raster';
import type { PreviewStageProps } from './view-types';
import type { InteractionState } from './interactions';
import { usePreviewEffectRuntimeFeedback } from './feedback';
import {
  createPreviewStageCameraReceiptOwner,
  usePreviewStagePresentationTime,
} from './presentation';
import { usePreviewStageTransientTransform } from './transform-preview';
import { usePreviewSessionExactFrameCache } from './cache-session';
import { resolveActivePreviewClips, useActivePreviewClips } from './index';
import { useCursorTrajectoryProject } from './cursor-trajectory';
import {
  createPreviewStageInteraction,
  getPreviewStageSelection,
  getPreviewStageSizeStyle,
} from './surface-state';

function usePreviewStageInteractionCleanup(
  cleanupRef: React.MutableRefObject<(() => void) | null>,
  interactionRef: React.MutableRefObject<InteractionState | null>
): void {
  useEffect(
    () => () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      interactionRef.current = null;
    },
    [cleanupRef, interactionRef]
  );
}

function usePresentedStageCamera(project: VideoProject, time: number, playing: boolean) {
  const owner = useMemo(createPreviewStageCameraReceiptOwner, []);
  const onCameraPresented = React.useCallback(
    (camera: VideoCompositionCameraState, completedTime: number) => {
      owner.publish({ project, camera, time: completedTime });
    },
    [owner, project]
  );
  const select = React.useCallback(() => {
    const receipt = owner.read();
    if (!playing) return receipt;
    // Only readiness changes affect the controller during Play, not each accepted pose.
    return receipt?.project === project
      ? 'current'
      : receipt?.project.id === project.id
        ? 'same'
        : 'none';
  }, [owner, project, playing]);
  const selection = React.useSyncExternalStore(owner.subscribe, select, select);
  const cameraAccess = useMemo<PreviewStageCameraAccess>(
    () => ({
      subscribe: owner.subscribe,
      read: () => {
        const receipt = owner.read();
        return receipt?.project.id === project.id &&
          receipt.project.width === project.width &&
          receipt.project.height === project.height
          ? receipt
          : null;
      },
    }),
    [owner, project]
  );
  const fallback: VideoCompositionCameraState = useMemo(
    () => ({
      viewportX: 0,
      viewportY: 0,
      viewportWidth: project.width,
      viewportHeight: project.height,
      focusPoint: { x: project.width / 2, y: project.height / 2 },
      scale: 1,
      regionId: null,
      motionBlurAmount: 0,
    }),
    [project.width, project.height]
  );
  const current =
    typeof selection === 'string'
      ? selection === 'current'
      : selection?.project === project && selection.time === time;
  const sameProject =
    typeof selection === 'string' ? selection !== 'none' : selection?.project.id === project.id;
  return {
    camera: cameraAccess.read()?.camera ?? fallback,
    cameraAccess,
    onCameraPresented,
    current,
    sameProject,
    readInteractionFrame() {
      const receipt = owner.read();
      return receipt?.project === project && (playing || receipt.time === time) ? receipt : null;
    },
  };
}

function usePreviewStageSurfaceState(params: {
  currentTime: number;
  isPlaying: boolean;
  interacting: boolean;
  gestureHooks: Parameters<typeof createPreviewStageInteraction>[0]['gestureHooks'];
  grid: PreviewStageGridSettings;
  onSelectClip: (clipId: string | null) => void;
  onUpdateClipTransform: PreviewStageProps['onUpdateClipTransform'];
  previewZoom: PreviewStageProps['previewZoom'];
  project: VideoProject;
  selectedClipId: string | null;
  selectedEffectInstanceId?: string | null | undefined;
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const interactionRef = useRef<InteractionState | null>(null);
  const interactionCleanupRef = useRef<(() => void) | null>(null);
  const [guides, setGuides] = React.useState<PreviewStageGuide[]>([]);
  const activeClips = useActivePreviewClips(params.project, params.currentTime);
  const selection = getPreviewStageSelection({
    activeClips,
    project: params.project,
    selectedClipId: params.selectedClipId,
    selectedEffectInstanceId: params.selectedEffectInstanceId,
  });
  const { camera, cameraAccess, onCameraPresented, current, sameProject, readInteractionFrame } =
    usePresentedStageCamera(params.project, params.currentTime, params.isPlaying);
  usePreviewStageInteractionCleanup(interactionCleanupRef, interactionRef);
  const beginInteraction: ReturnType<typeof createPreviewStageInteraction> = (
    event,
    clip,
    mode
  ) => {
    const frame = readInteractionFrame();
    if (!frame) return;
    const displayedClip = resolveActivePreviewClips(params.project, frame.time).find(
      (item) => item.id === clip.id
    );
    if (!displayedClip) return;
    createPreviewStageInteraction({
      camera: frame.camera,
      currentTime: frame.time,
      ...(params.gestureHooks
        ? {
            gestureHooks: {
              ...params.gestureHooks,
              onActivate: (clipId) => params.gestureHooks?.onActivate?.(clipId, frame.time),
            },
          }
        : {}),
      interactionCleanupRef,
      interactionRef,
      onGuideChange: setGuides,
      onSelectClip: params.onSelectClip,
      onUpdateClipTransform: (clipId, transform) => {
        const destination = resolveCameraCanvasTransform(
          params.project,
          clipId,
          frame.time,
          transform
        );
        if (destination) params.onUpdateClipTransform(clipId, destination, frame.time);
      },
      project: params.project,
      grid: params.grid,
      stage: stageRef.current,
    })(event, displayedClip, mode);
  };
  return {
    activeClips,
    beginInteraction,
    camera,
    cameraAccess,
    cameraInteractionEnabled: current || (sameProject && params.interacting),
    onCameraPresented,
    guides,
    onGuideChange: setGuides,
    selectedClip: selection.selectedClip,
    selectedClipLocked: selection.selectedClipLocked,
    stageRef,
    stageSizeStyle: getPreviewStageSizeStyle(params.project, params.previewZoom),
  };
}

function usePreviewStageTimeline(params: PreviewStageProps) {
  const presentation = usePreviewStagePresentationTime({
    currentTime: params.currentTime,
    isPlaying: params.isPlaying,
    projectId: params.project.id,
    liveProject: params.isPlaying && params.previewMode !== 'cache' ? params.project : undefined,
    fps: resolveVideoEditorPreviewFrameRate(params.project.fps, params.previewFrameRate),
  });
  const transient = usePreviewStageTransientTransform(params.project, {
    currentTime: presentation.currentTime,
    pause: params.onPausePlayback,
  });
  const playbackTime =
    params.isPlaying && params.previewMode !== 'cache' ? presentation.playbackTime : undefined;
  return { presentation, transient, playbackTime };
}

function usePreviewCompositionProject(project: VideoProject): VideoProject {
  const retained = useRef(project);
  const previous = retained.current;
  // Autosave replaces only updatedAt. Composition consumes the same immutable values.
  if (previous !== project) {
    const keys = Object.keys(project);
    const revisionOnly =
      keys.length === Object.keys(previous).length &&
      keys.every(
        (key) =>
          Object.hasOwn(previous, key) &&
          (key === 'updatedAt' || Object.is(Reflect.get(previous, key), Reflect.get(project, key)))
      );
    if (!revisionOnly) retained.current = project;
  }
  return retained.current;
}

export function usePreviewStageRuntime(params: PreviewStageProps) {
  const project = usePreviewCompositionProject(params.project);
  const { presentation, transient, playbackTime } = usePreviewStageTimeline({ ...params, project });
  const effectRuntimeFeedback = usePreviewEffectRuntimeFeedback();
  const cursorPreparation = useCursorTrajectoryProject(
    transient.previewProject,
    transient.currentTime,
    undefined,
    effectRuntimeFeedback,
    playbackTime
  );
  const cursorProject = useRecordingEventsProject(
    cursorPreparation.project,
    transient.currentTime,
    effectRuntimeFeedback,
    undefined,
    playbackTime
  );
  const previewProject = useMemo(
    () => ({
      ...cursorProject,
      fps: resolveVideoEditorPreviewFrameRate(cursorProject.fps, params.previewFrameRate),
    }),
    [cursorProject, params.previewFrameRate]
  );
  const renderGenerationRef = useRef(0);
  const previewExactFrameCache = usePreviewSessionExactFrameCache();
  const surface = usePreviewStageSurfaceState({
    currentTime: transient.currentTime,
    isPlaying: params.isPlaying,
    interacting: transient.cacheBypass,
    gestureHooks: transient.gestureHooks,
    grid: params.grid,
    onSelectClip: params.onSelectClip,
    onUpdateClipTransform: params.onUpdateClipTransform,
    previewZoom: params.previewZoom,
    project: cursorProject,
    selectedClipId: params.selectedClipId,
    selectedEffectInstanceId: params.selectedEffectInstanceId,
  });
  const previewRasterSize = useMemo(
    () => resolveVideoEditorPreviewRasterSize(previewProject, params.previewRasterPreset),
    [previewProject, params.previewRasterPreset]
  );
  const media = usePreviewStageMediaRuntime({
    activeClips: surface.activeClips,
    assetUrls: params.assetUrls,
    currentTime: transient.currentTime,
    effectRuntimeFeedback,
    isPlaying: params.isPlaying,
    mutePreviewAudio: params.mutePreviewAudio ?? false,
    onPresentationTime: presentation.present,
    playbackTime,
    playbackRange: params.playbackRange,
    previewExactFrameCache,
    previewMode: params.previewMode,
    previewRenderer: params.previewRenderer ?? 'gpu',
    previewRasterSize,
    project: previewProject,
    recordingProject: transient.previewProject,
    sourceProject: project,
    renderGenerationRef,
    registerPreviewRuntime: params.registerPreviewRuntime,
  });
  return {
    cache: { bypass: transient.cacheBypass, exactFrameCache: previewExactFrameCache },
    media,
    previewRasterSize,
    render: {
      onCameraPresented: surface.onCameraPresented,
      canRenderCursorFrame: cursorPreparation.canRender,
      registerPlaybackRequest: presentation.registerPlaybackRequest,
      readAudioOutputDelay: params.mutePreviewAudio ? undefined : media.readOutputDelay,
      playbackTime,
      onBeginEffectAnchorDrag: transient.onBeginEffectAnchorDrag,
      onPreviewEffectAnchors: transient.onPreviewEffectAnchors,
      onPreviewEffectControls: transient.onPreviewEffectControls,
      currentTime: transient.currentTime,
      effectRuntimeFeedback,
      project: previewProject,
      effectPreparationProject: transient.previewProject,
      transformInteraction: transient.transformInteraction,
      renderGenerationRef,
    },
    surface,
  };
}
