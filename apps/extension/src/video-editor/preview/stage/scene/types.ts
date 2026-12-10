import type React from 'react';
import type {
  NativePreviewSourceRuntime,
  PreviewStagePlaybackCallbacks,
  PreviewStageVideoRefs,
  PreviewEffectRuntimeFeedback,
} from '../types';
import type { VideoProject, VideoProjectClip } from '../../../../features/video/project/types';
import type { GpuPreviewFramePresenter } from '../../../../features/video/composition/canvas/preview-presentation';
import type { VideoPreviewRenderer } from '../../../../features/video/preview/preferences';
import type {
  PreviewSceneRenderInput,
  VideoEditorPreviewRasterSize,
} from '../../../../workflows/video/native-composition/types';
export type {
  PreviewSceneRenderInput,
  PreviewSceneSourceFrames,
  PreviewImageResourceDemand,
  PreviewSceneImageResources,
  PreviewScenePreparedFrame,
  NativeGpuPreviewRenderer,
  PreviewScenePresentation,
} from '../../../../workflows/video/native-composition/types';
export interface PreviewStageCanvasSceneParams extends PreviewStagePlaybackCallbacks {
  sourceRuntime?: NativePreviewSourceRuntime;
  activeClips: VideoProjectClip[];
  assetUrls?: Record<string, string>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  /** The mounted frontend owns this presenter; each render job captures its current lifetime. */
  framePresenterRef?: React.RefObject<GpuPreviewFramePresenter | null>;
  currentTime: number;
  effectRuntimeFeedback: PreviewEffectRuntimeFeedback;
  imageBank: Record<string, HTMLImageElement>;
  prepareImages?: PreviewSceneRenderInput['prepareImages'];
  isPlaying?: boolean;
  previewInteractionActive?: boolean;
  previewRasterSize?: VideoEditorPreviewRasterSize;
  previewRenderer?: VideoPreviewRenderer;
  project: VideoProject;
  /** Stable authored snapshot, before runtime hydration. */
  effectPreparationProject?: VideoProject | undefined;
  /** One canvas transform gesture; ending it restores strict latest-request cancellation. */
  transformInteraction?: { readonly clipId: string } | undefined;
  renderGeneration?: number;
  renderGenerationRef?: React.MutableRefObject<number> | undefined;
  stageRef: React.RefObject<HTMLDivElement | null>;
  videoRefs: PreviewStageVideoRefs;
}
