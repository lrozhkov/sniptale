import type { VideoPreviewRenderer } from '../../../../contracts/preview-runtime';
import type { MutableRefObject } from 'react';

import type { VideoProject } from '../../../../../features/video/project/types';
import type {
  VideoEditorPreviewPrepareRequest,
  VideoEditorPreviewPrepareOutcome,
  VideoEditorPreviewStatus,
} from '../../../../contracts/preview-runtime';
import type { VideoEditorPlaybackRange } from '../../../../interaction/playback/range';
import type { PlaybackPreviewRuntime } from '../../../../interaction/playback/types';
import type { VideoEditorPreviewRasterSize } from '../../sizing/raster';
import type { PreviewStagePlaybackPrepareState } from './prime';

export interface UsePreviewStagePlaybackPreviewRuntimeParams extends PreviewStagePlaybackPrepareState {
  assetUrls: Record<string, string>;
  prepareSourceVoiceover?: (request: VideoEditorPreviewPrepareRequest) => Promise<void>;
  renderGenerationRef: MutableRefObject<number>;
  previewRenderer?: VideoPreviewRenderer;
  onPresentationTime: (time: number, transportTime?: number, transportEnd?: number) => void;
  playbackRange: VideoEditorPlaybackRange | null;
  previewRasterSize: VideoEditorPreviewRasterSize;
  project: VideoProject;
  registerPreviewRuntime: (runtime: PlaybackPreviewRuntime | null) => void;
}

export interface PreviewRuntimeAuthority {
  activePreparationRef: MutableRefObject<AbortController | null>;
  configurationRevisionRef: MutableRefObject<number>;
  generationRef: MutableRefObject<number>;
  latestStateRef: MutableRefObject<UsePreviewStagePlaybackPreviewRuntimeParams>;
  listenersRef: MutableRefObject<Set<(status: VideoEditorPreviewStatus) => void>>;
  previewStatusRef: MutableRefObject<VideoEditorPreviewStatus>;
  publishStatus(status: VideoEditorPreviewStatus): void;
}

export type PreviewAttemptOutcome = VideoEditorPreviewPrepareOutcome | 'retry';
