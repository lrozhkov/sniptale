import type React from 'react';

import type { PreviewStageCanvasProps } from '../types';

export type PreviewStageCanvasLayerProps = Pick<
  PreviewStageCanvasProps,
  | 'activeClips'
  | 'audioBankClips'
  | 'audioRefs'
  | 'assetUrls'
  | 'cachedVideo'
  | 'currentTime'
  | 'isPlaying'
  | 'project'
  | 'videoBankClips'
  | 'videoRefs'
> & {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  gpuHostRef?: React.RefObject<HTMLDivElement | null> | undefined;
};

type CameraOverlay =
  | null
  | ((camera: PreviewStageCanvasProps['camera'], time: number) => React.ReactNode);

export type PreviewStageRootSurfaceProps = Pick<
  PreviewStageCanvasProps,
  | 'activeClips'
  | 'activeInsertKind'
  | 'audioBankClips'
  | 'audioRefs'
  | 'assetUrls'
  | 'beginInteraction'
  | 'camera'
  | 'cameraAccess'
  | 'cameraInteractionEnabled'
  | 'canRenderCursorFrame'
  | 'cachedVideo'
  | 'currentTime'
  | 'effectRuntimeFeedback'
  | 'onCameraPresented'
  | 'registerPlaybackRequest'
  | 'readAudioOutputDelay'
  | 'grid'
  | 'guides'
  | 'mode'
  | 'isPlaying'
  | 'onAddShapeOverlay'
  | 'onAddTextOverlay'
  | 'onClearActiveInsertKind'
  | 'onClearPlacementMode'
  | 'onGuideChange'
  | 'onSelectClip'
  | 'onUpdateClipTransform'
  | 'onUpdateAnnotationClipTemplate'
  | 'onUpdateActionEventDetails'
  | 'onUpdateMotionRegion'
  | 'onPreviewMotion'
  | 'motionProject'
  | 'onUpsertObjectTrackCorrectionAnchor'
  | 'placementMode'
  | 'previewCacheBypass'
  | 'previewExactFrameCache'
  | 'previewMode'
  | 'previewRenderer'
  | 'previewRasterSize'
  | 'project'
  | 'effectPreparationProject'
  | 'transformInteraction'
  | 'renderGenerationRef'
  | 'selectedActionOccurrence'
  | 'selectedClipId'
  | 'selectedEffectInstanceId'
  | 'selectedMotionRegion'
  | 'stageRef'
  | 'stageSizeStyle'
  | 'videoBankClips'
  | 'videoRefs'
  | 'sourceRuntime'
> & {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  gpuHostRef?: React.RefObject<HTMLDivElement | null> | undefined;
  selectionOverlay: CameraOverlay;
  targetOverlay: CameraOverlay;
};

export type PreviewStageRootProps = Omit<PreviewStageRootSurfaceProps, 'canvasRef' | 'gpuHostRef'>;
