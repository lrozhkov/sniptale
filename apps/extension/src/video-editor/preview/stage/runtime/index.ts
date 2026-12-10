import {
  hasCameraMediaAt,
  resolveCameraVisualClip,
} from '../../../../features/video/project/camera/animation';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import { createLogger } from '@sniptale/platform/observability/logger';
import {
  getClipEndTime,
  getSortedTracks,
  getTrackClips,
  getVideoClipSourceTime,
  isClipActiveAtTime,
  isVideoClip,
  isVisualClip,
} from '../../../../features/video/project/timeline';
import { normalizeClipPlaybackRate } from '../../../../features/video/project/timeline/rate';
import type {
  VideoProject,
  VideoProjectClip,
  VideoProjectVideoClip,
} from '../../../../features/video/project/types/index';
import {
  createPreviewMediaSyncState,
  observePreviewPlaybackTime,
  PREVIEW_MEDIA_WARMUP_SECONDS,
  shouldRefreshPreviewMediaTime,
  updatePreviewMediaSyncState,
} from '../media/sync';
import type { PreviewStageVideoSyncParams } from '../types';

const logger = createLogger({ namespace: 'VideoEditorPreview' });

function stringifyPreviewError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function playPreviewVideoBestEffort(video: HTMLVideoElement, clipId: string): void {
  void video.play().catch((error) => {
    logger.debug('Preview stage video play() rejected', {
      clipId,
      errorMessage: stringifyPreviewError(error),
    });
  });
}

function mutePreviewVideo(video: HTMLVideoElement): void {
  video.defaultMuted = true;
  video.muted = true;
  video.volume = 0;
}

function pauseInactivePreviewVideos(
  syncedIds: Set<string>,
  videoRefs: PreviewStageVideoSyncParams['videoRefs']
): void {
  Object.entries(videoRefs.current).forEach(([clipId, element]) => {
    if (!element || syncedIds.has(clipId)) {
      return;
    }

    mutePreviewVideo(element);
    element.pause();
  });
}

function syncPreviewVideoElement(params: {
  clip: VideoProjectVideoClip;
  currentTime: number;
  isPlaying: boolean;
  isVideoActive: boolean;
  state: ReturnType<typeof createPreviewMediaSyncState>;
  video: HTMLVideoElement;
}): void {
  const { clip, currentTime, isPlaying, isVideoActive, state, video } = params;
  const nextTime = getVideoClipSourceTime(clip, currentTime);
  const playbackRate = normalizeClipPlaybackRate(clip.playbackRate ?? 1);

  if (clip.cameraTiming && (nextTime < 0 || nextTime >= video.duration)) {
    video.pause();
    return;
  }
  mutePreviewVideo(video);
  video.playbackRate = playbackRate;
  if (
    shouldRefreshPreviewMediaTime({
      currentTime,
      isPlaying,
      mediaCurrentTime: video.currentTime,
      mediaPaused: video.paused,
      nextTime,
      playbackRate,
      state,
    })
  ) {
    video.currentTime = nextTime;
  }

  if (isVideoActive && video.paused) {
    playPreviewVideoBestEffort(video, clip.id);
  }

  if (!isVideoActive && !video.paused) {
    video.pause();
  }
}

/** Visibility within a visible track follows the clip interval and physical camera coverage. */
export function isActiveVisualPreviewClip(
  project: VideoProject,
  clip: VideoProjectClip,
  time: number
) {
  return (
    isVisualClip(clip) && isClipActiveAtTime(clip, time) && hasCameraMediaAt(project, clip, time)
  );
}

export function resolveActivePreviewClips(project: VideoProject, currentTime: number) {
  const result: VideoProjectClip[] = [];
  const sortedTracks = getSortedTracks(project).toReversed();

  for (const track of sortedTracks) {
    if (!track.visible) {
      continue;
    }

    const clips = getTrackClips(project, track.id);
    for (const clip of clips) {
      if (isActiveVisualPreviewClip(project, clip, currentTime)) {
        result.push(resolveCameraVisualClip(project, clip, currentTime));
      }
    }
  }

  return result;
}

/** Controls and mounted media change at clip edges, warmup boundaries and camera coverage edges. */
export function createPreviewStageControlIntervals(project: VideoProject) {
  const visible = new Set(project.tracks.filter((track) => track.visible).map((track) => track.id));
  const clips = project.clips.filter((clip) => visible.has(clip.trackId));
  const boundaries = [
    ...new Set(
      clips.flatMap((clip) => {
        const start = clip.startTime;
        const end = getClipEndTime(clip);
        return isVideoClip(clip) || clip.type === 'AUDIO'
          ? [start - PREVIEW_MEDIA_WARMUP_SECONDS, start, end, end + PREVIEW_MEDIA_WARMUP_SECONDS]
          : [start, end];
      })
    ),
  ].sort((a, b) => a - b);
  const cameras = clips.filter((clip) => isVideoClip(clip) && clip.cameraTiming);
  let interval = -1;
  const available = cameras.map(() => false);
  return (time: number) => {
    let next = interval;
    if (
      interval < 0 ||
      time < (boundaries[interval - 1] ?? -Infinity) ||
      time >= (boundaries[interval] ?? Infinity)
    ) {
      let low = 0;
      let high = boundaries.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (boundaries[middle]! <= time) low = middle + 1;
        else high = middle;
      }
      next = low;
    }
    let changed = next !== interval;
    interval = next;
    for (const [index, clip] of cameras.entries()) {
      const relevant =
        time >= clip.startTime - PREVIEW_MEDIA_WARMUP_SECONDS &&
        time < getClipEndTime(clip) + PREVIEW_MEDIA_WARMUP_SECONDS &&
        hasCameraMediaAt(project, clip, time);
      if (available[index] !== relevant) changed = true;
      available[index] = relevant;
    }
    return changed;
  };
}

export function useActivePreviewClips(project: VideoProject, currentTime: number) {
  return useMemo(() => resolveActivePreviewClips(project, currentTime), [currentTime, project]);
}

export function usePreviewStageVideoSync(params: PreviewStageVideoSyncParams) {
  const { activeClips, assetUrls, currentTime, isPlaying, syncedClips, videoRefs } = params;
  const mediaSyncStateRef = useRef(createPreviewMediaSyncState());

  useLayoutEffect(() => {
    const syncedVideoClips = syncedClips.filter(isVideoClip);
    const syncedIds = new Set(syncedVideoClips.map((clip) => clip.id));

    pauseInactivePreviewVideos(syncedIds, videoRefs);
    if (!syncedVideoClips.length) return;
    return observePreviewPlaybackTime(params.playbackTime, currentTime, (time) => {
      for (const clip of syncedVideoClips) {
        const video = videoRefs.current[clip.id];
        if (!video) {
          continue;
        }

        syncPreviewVideoElement({
          clip,
          currentTime: time,
          isPlaying,
          isVideoActive:
            isPlaying &&
            (params.project
              ? isActiveVisualPreviewClip(params.project, clip, time)
              : activeClips.some((active) => active.id === clip.id)),
          state: mediaSyncStateRef.current,
          video,
        });
      }

      updatePreviewMediaSyncState(mediaSyncStateRef.current, time, isPlaying);
    });
  }, [
    activeClips,
    assetUrls,
    currentTime,
    isPlaying,
    params.playbackTime,
    params.project,
    syncedClips,
    videoRefs,
  ]);

  useEffect(() => {
    const videos = videoRefs.current;

    return () => {
      Object.values(videos).forEach((video) => video?.pause());
    };
  }, [videoRefs]);
}

export function usePreviewStageVideoBankClips(
  project: VideoProject,
  currentTime: number,
  activeClips: VideoProjectClip[]
) {
  return useMemo(() => {
    const bankedClipIds = new Set(activeClips.filter(isVideoClip).map((clip) => clip.id));
    const bankClips = activeClips.filter(isVideoClip);

    for (const track of getSortedTracks(project)) {
      if (!track.visible) {
        continue;
      }

      for (const clip of getTrackClips(project, track.id)) {
        if (
          !isVideoClip(clip) ||
          bankedClipIds.has(clip.id) ||
          !hasCameraMediaAt(project, clip, currentTime)
        ) {
          continue;
        }

        const warmupStart = clip.startTime - PREVIEW_MEDIA_WARMUP_SECONDS;
        const warmupEnd = getClipEndTime(clip) + PREVIEW_MEDIA_WARMUP_SECONDS;
        if (currentTime < warmupStart || currentTime >= warmupEnd) {
          continue;
        }

        bankedClipIds.add(clip.id);
        bankClips.push(clip);
      }
    }

    return bankClips;
  }, [activeClips, currentTime, project]);
}
