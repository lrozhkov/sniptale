import type { VideoEditorPlaybackTimeSource } from '../../../contracts/controller-store';
import { observePreviewPlaybackTime } from '../media/sync';
import { createRecordingProjectActionAudioSource } from '../../../../workflows/video-review/recording-action-audio';
import type { VideoEditorPreviewPrepareRequest } from '../../../contracts/preview-runtime';
import { planProjectSourceVoiceoverPlayback } from '../../../../features/video/project/source-voiceover-playback';
import { createProjectSourceVoiceoverAudioRuntime } from './source-voiceover-audio';
import { getVideoProjectSceneEdgeAudioGain } from '../../../../features/video/project/scene/edge-fades';
import { buildProjectActionAudioPlan } from '../../../../features/video/review/project-action-audio';
import { createProjectActionAudioRuntime } from './action-audio';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import { createLogger } from '@sniptale/platform/observability/logger';
import { resolveEffectRuntimeAudioPlans } from '../../../../features/video/composition/effect-runtime/audio/plan';
import type { VideoProject } from '../../../../features/video/project/types';
import type { PreviewEffectRuntimeFeedback } from '../types';
import {
  cleanupPreviewEffectAudio,
  createPreviewEffectAudioState,
  resetPreviewEffectAudio,
  syncPreviewEffectAudio,
} from './effect-audio-state';

const logger = createLogger({ namespace: 'VideoEditorPreviewEffectAudio' });

export function usePreviewEffectAudio(args: {
  processedAudio?: {
    prepare(request: VideoEditorPreviewPrepareRequest): Promise<void>;
    sync(time?: number): Promise<void>;
    readOutputDelay?(): number | undefined;
  };
  assetUrls: Record<string, string>;
  currentTime: number;
  playbackTime?: VideoEditorPlaybackTimeSource | undefined;
  feedback: PreviewEffectRuntimeFeedback;
  isPlaying: boolean;
  project: VideoProject;
  recordingProject?: VideoProject;
}) {
  const plans = useMemo(() => resolveEffectRuntimeAudioPlans(args.project), [args.project]);
  const stateRef = useRef(createPreviewEffectAudioState());
  const actionStateRef = useRef(createProjectActionAudioRuntime());
  const recordingProject = args.recordingProject ?? args.project;
  const { onFailure, onRecovery, retryVersion } = args.feedback;
  const recordingSource = useMemo(() => {
    // Retry replaces source-owned admission and window caches.
    void retryVersion;
    return recordingProject.actionPresentation?.enabled !== false &&
      recordingProject.actionFeedback?.some(
        (group) =>
          group.events &&
          group.events.totalBlocks > 0 &&
          group.settings.some(
            (setting) => setting.enabled && setting.presetId !== null && setting.volume > 0
          )
      )
      ? createRecordingProjectActionAudioSource(recordingProject)
      : null;
  }, [recordingProject, retryVersion]);
  const actionProject = recordingSource ? recordingProject : args.project;
  const actionPlan = useMemo(() => buildProjectActionAudioPlan(actionProject), [actionProject]);
  useEffect(() => () => recordingSource?.dispose(), [recordingSource]);
  const voiceStateRef = useRef(createProjectSourceVoiceoverAudioRuntime());
  const voiceEntries = useMemo(
    () => planProjectSourceVoiceoverPlayback(recordingProject).map((item) => item.entry),
    [recordingProject]
  );
  const retryVersionRef = useRef(args.feedback.retryVersion);

  useLayoutEffect(() => {
    if (retryVersionRef.current !== retryVersion) {
      retryVersionRef.current = retryVersion;
      resetPreviewEffectAudio(stateRef.current);
      actionStateRef.current.reset();
      voiceStateRef.current.reset();
    }
    let generation = 0;
    const unsubscribe = observePreviewPlaybackTime(args.playbackTime, args.currentTime, (time) => {
      const sample = ++generation;
      const outputGain = getVideoProjectSceneEdgeAudioGain(args.project, time);
      void Promise.all([
        ...(args.processedAudio ? [args.processedAudio.sync(time)] : []),
        voiceStateRef.current.sync({
          entries: voiceEntries,
          assetUrls: args.assetUrls,
          currentTime: time,
          isPlaying: args.isPlaying,
          outputGain,
        }),
        syncPreviewEffectAudio({
          currentTime: time,
          isPlaying: args.isPlaying,
          outputGain,
          plans,
          state: stateRef.current,
        }),
        actionStateRef.current.sync({
          plan: actionPlan,
          ...(recordingSource ? { recordingSource } : {}),
          currentTime: time,
          isPlaying: args.isPlaying,
          outputGain,
        }),
      ]).then(
        () => {
          if (sample === generation) onRecovery('audio');
        },
        (error) => {
          if (sample === generation) onFailure('audio', error);
        }
      );
    });
    return () => {
      generation++;
      unsubscribe?.();
    };
  }, [
    args.assetUrls,
    args.processedAudio,
    voiceEntries,
    args.currentTime,
    args.isPlaying,
    onFailure,
    onRecovery,
    plans,
    actionPlan,
    recordingSource,
    retryVersion,
    args.playbackTime,
    args.project,
  ]);

  const prepareSourceVoiceover = useCallback(
    async (request: VideoEditorPreviewPrepareRequest) => {
      try {
        await Promise.all([
          ...(args.processedAudio ? [args.processedAudio.prepare(request)] : []),
          voiceStateRef.current.prepare(
            { entries: voiceEntries, assetUrls: args.assetUrls, currentTime: request.time },
            request.signal
          ),
          ...(recordingSource
            ? [
                actionStateRef.current.prepare(
                  { plan: actionPlan, recordingSource },
                  request.signal
                ),
              ]
            : []),
        ]);
      } catch (error) {
        if (request.signal.aborted || retryVersionRef.current !== retryVersion) return;
        onFailure('audio', error);
        throw error;
      }
    },
    [
      voiceEntries,
      args.assetUrls,
      args.processedAudio,
      onFailure,
      retryVersion,
      recordingSource,
      actionPlan,
    ]
  );

  useEffect(() => {
    const state = stateRef.current;
    const actionState = actionStateRef.current;
    const voiceState = voiceStateRef.current;
    return () => {
      voiceState.close();
      void actionState.close().catch(() => undefined);
      void cleanupPreviewEffectAudio(state).catch((error) =>
        logger.warn('Failed to close EffectV1 preview audio context', error)
      );
    };
  }, []);
  const readOutputDelay = useCallback(
    () =>
      args.processedAudio?.readOutputDelay?.() ??
      voiceStateRef.current.readOutputDelay?.() ??
      actionStateRef.current.readOutputDelay?.() ??
      stateRef.current.audioGraph?.readOutputDelay?.(),
    [args.processedAudio]
  );
  return useMemo(
    () => ({ prepareSourceVoiceover, readOutputDelay }),
    [prepareSourceVoiceover, readOutputDelay]
  );
}
