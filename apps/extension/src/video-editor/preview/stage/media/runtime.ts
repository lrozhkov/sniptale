import type { VideoEditorPlaybackTimeSource } from '../../../contracts/controller-store';
import { useNativePreviewSourceRuntime } from './source-runtime';
import type { VideoPreviewRenderer } from '../../../contracts/preview-runtime';
import { useRef, type MutableRefObject } from 'react';

import type {
  VideoProject,
  VideoProjectClip,
} from '../../../../features/video/project/types/index';
import {
  useActivePreviewAudioClips,
  usePreviewStageAudioBankClips,
  usePreviewStageAudioSync,
} from '../runtime/audio';
import { usePreviewEffectAudio } from '../runtime/effect-audio';
import { usePreviewStagePlaybackPreviewRuntime } from '../runtime/playback/prepare';
import { usePreviewStageVideoBankClips, usePreviewStageVideoSync } from '../runtime/index';
import type { PlaybackPreviewRuntime } from '../../../interaction/playback/types';
import type { PreviewEffectRuntimeFeedback } from '../types';
import type { VideoEditorPreviewMode } from '../../../contracts/preview-runtime';
import type { VideoEditorPreviewRasterSize } from '../sizing/raster';
import type { VideoPreviewExactFrameCache } from '../../cache/exact-frame-cache';
import type { VideoEditorPlaybackRange } from '../../../interaction/playback/range';

interface PreviewStageMediaRuntimeParams {
  activeClips: VideoProjectClip[];
  assetUrls: Record<string, string>;
  currentTime: number;
  playbackTime?: VideoEditorPlaybackTimeSource | undefined;
  effectRuntimeFeedback: PreviewEffectRuntimeFeedback;
  isPlaying: boolean;
  mutePreviewAudio?: boolean;
  onPresentationTime: (time: number, transportTime?: number, transportEnd?: number) => void;
  playbackRange: VideoEditorPlaybackRange | null;
  previewExactFrameCache: VideoPreviewExactFrameCache;
  previewMode: VideoEditorPreviewMode;
  previewRenderer?: VideoPreviewRenderer;
  previewRasterSize: VideoEditorPreviewRasterSize;
  project: VideoProject;
  recordingProject?: VideoProject;
  /** Authored source timing is independent of transient canvas placement. */
  sourceProject?: VideoProject;
  renderGenerationRef: MutableRefObject<number>;
  registerPreviewRuntime: (runtime: PlaybackPreviewRuntime | null) => void;
}

export function usePreviewStageMediaRuntime(params: PreviewStageMediaRuntimeParams) {
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const sourceRuntime = useNativePreviewSourceRuntime({
    project: params.sourceProject ?? params.project,
    assetUrls: params.assetUrls,
    enabled: params.previewMode !== 'cache',
    retryVersion: params.effectRuntimeFeedback.retryVersion,
  });
  const bankedVideos = usePreviewStageVideoBankClips(
    params.project,
    params.currentTime,
    params.activeClips
  );
  const emptyVideos = useRef<ReturnType<typeof usePreviewStageVideoBankClips>>([]);
  const videoBankClips = sourceRuntime.selected ? emptyVideos.current : bankedVideos;
  const activeAudioClips = useActivePreviewAudioClips(params.project, params.currentTime);
  const audioBankClips = usePreviewStageAudioBankClips(
    params.project,
    params.currentTime,
    activeAudioClips
  );
  const { prepareSourceVoiceover, readOutputDelay } = usePreviewMediaSynchronization(params, {
    audioBankClips,
    audioRefs,
    videoBankClips,
    videoRefs,
  });
  const previewRuntime = usePreviewStagePlaybackPreviewRuntime({
    ...(params.mutePreviewAudio ? {} : { prepareSourceVoiceover }),
    assetUrls: params.assetUrls,
    audioBankClips,
    audioRefs,
    previewExactFrameCache: params.previewExactFrameCache,
    previewMode: params.previewMode,
    previewRenderer: params.previewRenderer ?? 'gpu',
    playbackRange: params.playbackRange,
    onPresentationTime: params.onPresentationTime,
    previewRasterSize: params.previewRasterSize,
    project: params.project,
    renderGenerationRef: params.renderGenerationRef,
    registerPreviewRuntime: params.registerPreviewRuntime,
    videoBankClips,
    videoRefs,
    sourceRuntime,
  });

  return {
    audioBankClips,
    audioRefs,
    ...previewRuntime,
    videoBankClips,
    videoRefs,
    sourceRuntime,
    readOutputDelay,
  };
}

function usePreviewMediaSynchronization(
  params: PreviewStageMediaRuntimeParams,
  media: {
    audioBankClips: ReturnType<typeof usePreviewStageAudioBankClips>;
    audioRefs: MutableRefObject<Record<string, HTMLAudioElement | null>>;
    videoBankClips: ReturnType<typeof usePreviewStageVideoBankClips>;
    videoRefs: MutableRefObject<Record<string, HTMLVideoElement | null>>;
  }
) {
  usePreviewStageVideoSync({
    project: params.project,
    assetUrls: params.assetUrls,
    activeClips: params.activeClips,
    currentTime: params.currentTime,
    playbackTime: params.playbackTime,
    isPlaying: params.isPlaying,
    syncedClips: media.videoBankClips,
    videoRefs: media.videoRefs,
  });
  const processedAudio = usePreviewStageAudioSync({
    audioRefs: media.audioRefs,
    assetUrls: params.assetUrls,
    retryVersion: params.effectRuntimeFeedback.retryVersion,
    currentTime: params.currentTime,
    playbackTime: params.playbackTime,
    isPlaying: params.isPlaying,
    mutePreviewAudio: params.mutePreviewAudio ?? false,
    project: params.project,
    syncedClips: media.audioBankClips,
  });
  return usePreviewEffectAudio({
    processedAudio,
    assetUrls: params.assetUrls,
    currentTime: params.currentTime,
    playbackTime: params.playbackTime,
    feedback: params.effectRuntimeFeedback,
    isPlaying: params.isPlaying && !params.mutePreviewAudio,
    project: params.project,
    ...(params.recordingProject ? { recordingProject: params.recordingProject } : {}),
  });
}
