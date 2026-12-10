import { readAudioContextOutputDelay } from '../../../../workflows/video-review/audio-playback-engine';
import { createProjectProcessedAudioRuntime } from './processed-audio';
import type { VideoEditorPreviewPrepareRequest } from '../../../contracts/preview-runtime';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import {
  getClipEndTime,
  getSortedTracks,
  getTrackClips,
  isAudioClip,
  isClipActiveAtTime,
  isVideoClip,
} from '../../../../features/video/project/timeline';
import type {
  VideoProject,
  VideoProjectClip,
} from '../../../../features/video/project/types/index';
import {
  createPreviewMediaSyncState,
  observePreviewPlaybackTime,
  PREVIEW_MEDIA_WARMUP_SECONDS,
  updatePreviewMediaSyncState,
} from '../media/sync';
import {
  cleanupPreviewAudio,
  syncPreviewAudioElements,
  type PreviewStageAudioElementSyncParams,
} from './audio-elements';
import { isAudioDrivenPreviewClip } from './audio-clips';
import { createPreviewAudioGraphState } from './playback/audio-graph';
import type { PreviewStageAudioBankClip, PreviewStageAudioSyncParams } from '../types';

export function useActivePreviewAudioClips(project: VideoProject, currentTime: number) {
  return useMemo(() => {
    const result: PreviewStageAudioBankClip[] = [];

    for (const track of getSortedTracks(project)) {
      if (!track.visible) {
        continue;
      }

      for (const clip of getTrackClips(project, track.id)) {
        if ((isAudioClip(clip) || isVideoClip(clip)) && isClipActiveAtTime(clip, currentTime)) {
          result.push(clip);
        }
      }
    }

    return result;
  }, [currentTime, project]);
}

export function usePreviewStageAudioBankClips(
  project: VideoProject,
  currentTime: number,
  activeAudioClips: VideoProjectClip[]
) {
  return useMemo(() => {
    const bankedClipIds = new Set(activeAudioClips.map((clip) => clip.id));
    const bankCandidates = [...activeAudioClips];

    for (const track of getSortedTracks(project)) {
      if (!track.visible) {
        continue;
      }

      for (const clip of getTrackClips(project, track.id)) {
        if (bankedClipIds.has(clip.id) || (!isAudioClip(clip) && !isVideoClip(clip))) {
          continue;
        }

        const warmupStart = clip.startTime - PREVIEW_MEDIA_WARMUP_SECONDS;
        const warmupEnd = getClipEndTime(clip) + PREVIEW_MEDIA_WARMUP_SECONDS;
        if (currentTime < warmupStart || currentTime >= warmupEnd) {
          continue;
        }

        bankedClipIds.add(clip.id);
        bankCandidates.push(clip);
      }
    }

    const bankCandidateById = new Map(bankCandidates.map((clip) => [clip.id, clip]));
    return bankCandidates.filter((clip) =>
      isAudioDrivenPreviewClip(project, clip, bankCandidateById)
    );
  }, [activeAudioClips, currentTime, project]);
}

export function usePreviewStageAudioSync(
  params: PreviewStageAudioSyncParams & {
    assetUrls?: Readonly<Record<string, string>>;
    retryVersion?: number;
  }
) {
  const { audioRefs, currentTime, isPlaying, mutePreviewAudio, project, syncedClips } = params;
  const audioGraphStateRef = useRef(createPreviewAudioGraphState());
  const mediaSyncStateRef = useRef(createPreviewMediaSyncState());
  const latest = useRef(params);
  latest.current = params;
  const processed = useRef(createProjectProcessedAudioRuntime(audioGraphStateRef.current));
  const retryVersion = useRef(params.retryVersion);
  useLayoutEffect(
    () =>
      observePreviewPlaybackTime(params.playbackTime, currentTime, (time) => {
        syncPreviewAudioElements({
          audioGraphState: audioGraphStateRef.current,
          audioRefs,
          currentTime: time,
          isPlaying,
          mutePreviewAudio: mutePreviewAudio ?? false,
          mediaSyncState: mediaSyncStateRef.current,
          project,
          syncedClips,
        } satisfies PreviewStageAudioElementSyncParams);
        updatePreviewMediaSyncState(mediaSyncStateRef.current, time, isPlaying);
      }),
    [audioRefs, currentTime, isPlaying, mutePreviewAudio, params.playbackTime, project, syncedClips]
  );
  useEffect(() => {
    const audioGraphState = audioGraphStateRef.current;
    const runtime = processed.current;
    return () => {
      // React can replay effect setup with the same refs. Reset preserves a reusable owner.
      runtime.reset();
      cleanupPreviewAudio({ audioGraphState, audioRefs });
    };
  }, [audioRefs]);
  const prepare = useCallback(async (request: VideoEditorPreviewPrepareRequest) => {
    const current = latest.current;
    if (current.mutePreviewAudio) return;
    await processed.current.prepare(
      { project: current.project, assetUrls: current.assetUrls ?? {} },
      request
    );
  }, []);
  const sync = useCallback(async (time?: number) => {
    const current = latest.current;
    if (retryVersion.current !== current.retryVersion) {
      retryVersion.current = current.retryVersion;
      processed.current.reset();
    }
    processed.current.sync({
      project: current.project,
      assetUrls: current.assetUrls ?? {},
      currentTime: time ?? current.currentTime,
      isPlaying: current.isPlaying && !current.mutePreviewAudio,
    });
  }, []);
  const readOutputDelay = useCallback(
    () => readAudioContextOutputDelay(audioGraphStateRef.current.audioContext),
    []
  );
  return useMemo(() => ({ prepare, sync, readOutputDelay }), [prepare, sync, readOutputDelay]);
}
