import React from 'react';

import { PreviewStageSurface } from '../canvas/surface';
import type { PreviewStageSurfaceProps } from '../types';
import { usePreviewStageRuntime } from './controller';
import type { PreviewStageProps } from './view-types';

export type { PreviewStageProps } from './view-types';

interface PreviewStageViewProps {
  runtime: ReturnType<typeof usePreviewStageRuntime>;
  source: PreviewStageProps;
}

function PreviewStageView({ runtime, source }: PreviewStageViewProps) {
  return <PreviewStageSurface {...buildPreviewStageSurfaceProps(source, runtime)} />;
}

function buildPreviewStageSurfaceProps(
  props: PreviewStageProps,
  runtime: ReturnType<typeof usePreviewStageRuntime>
): PreviewStageSurfaceProps {
  return {
    alternateView: props.alternateView,
    headerContent: props.headerContent,
    headerActions: props.headerActions,
    activeClips: runtime.surface.activeClips,
    activeInsertKind: props.activeInsertKind,
    audioBankClips: runtime.media.audioBankClips,
    audioRefs: runtime.media.audioRefs,
    assetUrls: props.assetUrls,
    beginInteraction: runtime.surface.beginInteraction,
    camera: runtime.surface.camera,
    cameraAccess: runtime.surface.cameraAccess,
    cameraInteractionEnabled: runtime.surface.cameraInteractionEnabled,
    onCameraPresented: runtime.render.onCameraPresented,
    canRenderCursorFrame: runtime.render.canRenderCursorFrame,
    registerPlaybackRequest: runtime.render.registerPlaybackRequest,
    readAudioOutputDelay: runtime.render.readAudioOutputDelay,
    cachedVideo: runtime.media.cachedVideo,
    currentTime: runtime.render.currentTime,
    playbackTime: runtime.render.playbackTime,
    effectRuntimeFeedback: runtime.render.effectRuntimeFeedback,
    grid: props.grid,
    guides: runtime.surface.guides,
    isPlaying: props.isPlaying,
    mode: 'editor',
    playbackRange: props.playbackRange,
    placementMode: props.placementMode,
    previewMode: props.previewMode,
    previewRenderer: props.previewRenderer,
    previewPreferencesSaveFailed: props.previewPreferencesSaveFailed,
    previewCacheBypass: runtime.cache.bypass,
    previewExactFrameCache: runtime.cache.exactFrameCache,
    previewShowFrameRate: props.previewShowFrameRate,
    onPreviewShowFrameRateChange: props.onPreviewShowFrameRateChange,
    previewFrameRate: props.previewFrameRate,
    previewRasterPreset: props.previewRasterPreset,
    previewRasterSize: runtime.previewRasterSize,
    previewZoom: props.previewZoom,
    previewStatus: runtime.media.previewStatus,
    project: runtime.render.project,
    effectPreparationProject: runtime.render.effectPreparationProject,
    transformInteraction: runtime.render.transformInteraction,
    renderGenerationRef: runtime.render.renderGenerationRef,
    selectedActionOccurrence: props.selectedActionOccurrence,
    selectedClip: runtime.surface.selectedClip,
    selectedClipId: props.selectedClipId,
    selectedEffectInstanceId: props.selectedEffectInstanceId,
    selectedClipLocked: runtime.surface.selectedClipLocked,
    selectedMotionRegion: props.selectedMotionRegion,
    stageRef: runtime.surface.stageRef,
    stageSizeStyle: runtime.surface.stageSizeStyle,
    videoBankClips: runtime.media.videoBankClips,
    videoRefs: runtime.media.videoRefs,
    sourceRuntime: runtime.media.sourceRuntime,
    ...buildPreviewStageSurfaceActionProps(props, runtime),
  };
}

function buildPreviewStageSurfaceActionProps(
  props: PreviewStageProps,
  runtime: ReturnType<typeof usePreviewStageRuntime>
) {
  return {
    onAddActionEvent: props.onAddActionEvent,
    onAddMotionRegion: props.onAddMotionRegion,
    onAddShapeOverlay: props.onAddShapeOverlay,
    onAddSubtitleOverlay: props.onAddSubtitleOverlay,
    onAddTextOverlay: props.onAddTextOverlay,
    onAddTrack: props.onAddTrack,
    onClearActiveInsertKind: props.onClearActiveInsertKind,
    onClearPlacementMode: props.onClearPlacementMode,
    onEnableCursorTrack: props.onEnableCursorTrack,
    onGuideChange: runtime.surface.onGuideChange,
    onImport: props.onImport,
    onPreviewModeChange: props.onPreviewModeChange,
    onPreviewRendererChange: props.onPreviewRendererChange,
    onPreviewPreferencesRetry: props.onPreviewPreferencesRetry,
    onPreviewFrameRateChange: props.onPreviewFrameRateChange,
    onPreviewRasterPresetChange: props.onPreviewRasterPresetChange,
    onPreviewZoomChange: props.onPreviewZoomChange,
    onSeek: props.onSeek,
    onSelectClip: props.onSelectClip,
    onSelectScene: props.onSelectScene,
    onTogglePlay: props.onTogglePlay,
    onUpdateActionEventDetails: props.onUpdateActionEventDetails,
    onUpdateAnnotationClipTemplate: props.onUpdateAnnotationClipTemplate,
    onUpdateClipTransform: props.onUpdateClipTransform,
    onUpdateEffectInstance: props.onUpdateEffectInstance,
    onBeginEffectAnchorDrag: runtime.render.onBeginEffectAnchorDrag,
    onPreviewEffectAnchors: runtime.render.onPreviewEffectAnchors,
    onPreviewEffectControls: runtime.render.onPreviewEffectControls,
    onUpdateMotionRegion: props.onUpdateMotionRegion,
    motionProject: props.motionProject,
    onPreviewMotion: props.onPreviewMotion,
    onUpsertObjectTrackCorrectionAnchor: props.onUpsertObjectTrackCorrectionAnchor,
  };
}

export const PreviewStage: React.FC<PreviewStageProps> = (props) => {
  const runtime = usePreviewStageRuntime(props);
  return <PreviewStageView runtime={runtime} source={props} />;
};
