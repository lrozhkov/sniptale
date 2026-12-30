import { ReviewSequenceCursor, useSequenceExecution } from './use-sequence';
import { useSequenceAudition, useSequenceAuditionPlayback } from './use-sequence-audio';
import { createSequenceActionAudioSource } from '../../workflows/video-review/sequence-action-audio';
import type { ReviewTransportFailure } from './transport';
import type { ReviewEdit } from '../../features/video/review/types';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createReviewRecordingActionAudioSource,
  type RecordingProjectActionAudioSource,
} from '../../workflows/video-review/recording-action-audio';
import {
  buildReviewActionAudioPlan,
  type ReviewActionAudioUnavailable,
} from '../../features/video/review/action-audio';
import type { ReviewActionAudioSetting } from '../../features/video/review/advanced/action-audio';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import type {
  QuickEditAudioClip,
  QuickEditOriginalAudio,
} from '../../features/video/review/advanced/types';
import { resolveQuickEditEffectiveEdits } from '../../features/video/review/advanced/effective';
import { useReviewPlayback } from './use-playback';
import { useReviewTimeMap } from './use-review-time';
import { useReviewEditorAudioRuntime } from './use-review-audio-runtime';
import type { LoadedReview } from './use-session';
import type { ReviewMaster } from '../../workflows/video-review/audio-master';

/** One transport owner: source-time playback, the review time map, and preview audio. */
export function useReviewTransport(args: {
  resource: LoadedReview;
  master?: ReviewMaster | undefined;
  mode?: 'basic' | 'advanced';
  edits: readonly ReviewEdit[];
  originalAudio: QuickEditOriginalAudio;
  sequenceMix?: import('../../features/video/review/montage/audio').SequenceAudioMix | undefined;
  voiceover: readonly QuickEditAudioClip[];
  music: readonly QuickEditAudioClip[];
  actionAudio?: readonly ReviewActionAudioSetting[];
  interactionTimeline?:
    | import('../../features/video/review/interaction-types').ReviewInteractionTimeline
    | undefined;
  interactionEnabled?: { keyboard?: boolean; mouse?: boolean };
  actionsApplied?: boolean;
  onSeek(value: number): void;
  boundaries(): readonly number[] | undefined;
  onTransportFailure(failure: ReviewTransportFailure): void;
  onTransportRecovered?(): void;
  onActionAudioRecovered?(): void;
  onInvalidRange?(): void;
  silent?: boolean;
  mappedOriginal?: boolean;
}) {
  const { session, source } = args.resource;
  const montage = useSequenceExecution();
  const mode = args.mode ?? 'advanced';
  const playbackAudio = useRef<ReturnType<typeof useReviewEditorAudioRuntime> | null>(null);
  const effectiveEditsCache = useRef<{
    raw: readonly ReviewEdit[];
    mode: 'basic' | 'advanced';
    effective: readonly ReviewEdit[];
  } | null>(null);
  const readEdits = useCallback(() => {
    const raw = session.getSnapshot().document.edits;
    const cached = effectiveEditsCache.current;
    if (cached && cached.raw === raw && cached.mode === mode) return cached.effective;
    const effective = resolveQuickEditEffectiveEdits(raw, mode);
    effectiveEditsCache.current = { raw, mode, effective };
    return effective;
  }, [session, mode]);
  const acceptedEdits = readEdits();
  const effectivePropEdits = useMemo(
    () =>
      args.edits === effectiveEditsCache.current?.raw && effectiveEditsCache.current.mode === mode
        ? effectiveEditsCache.current.effective
        : resolveQuickEditEffectiveEdits(args.edits, mode),
    [args.edits, mode]
  );
  const playback = useReviewPlayback({
    sourceId: args.resource.url,
    ...(montage ? { sequence: montage.sequence } : {}),
    duration: source.duration,
    edits: effectivePropEdits,
    readEdits,
    original: args.originalAudio,
    silent: args.silent ?? false,
    retainCutTime: args.silent ?? false,
    boundaries: args.boundaries,
    onSeek: args.onSeek,
    onFailure: args.onTransportFailure,
    prepareAfterSeek: (signal, request) =>
      playbackAudio.current?.preparePlayback(request, signal) ?? Promise.resolve(true),
    onPreparedPlay: (request) => playbackAudio.current?.startPlayback(request),
    onStopPlayback: () => playbackAudio.current?.stopPlayback(),
    readAudioClock: () => playbackAudio.current?.readAudioClock() ?? null,
    onRecovered: args.onTransportRecovered,
    onInvalidRange: args.onInvalidRange,
  });
  const {
    video,
    time,
    playing,
    playheadClock,
    readPosition,
    seekRevision,
    syncConfiguration,
    pause,
  } = playback;
  const position = useContext(ReviewSequenceCursor);
  const resume = montage ? position : null;
  const { seekResult } = playback;
  useLayoutEffect(() => {
    if (!resume) return;
    if (resume.current > 0) seekResult(resume.current);
    return () => {
      resume.current = readPosition().resultTime ?? 0;
    };
  }, [resume, readPosition, seekResult, args.resource.url]);
  useLayoutEffect(() => {
    let current = acceptedEdits;
    const synchronize = () => {
      const next = readEdits();
      if (next === current) return;
      current = next;
      syncConfiguration();
    };
    const unsubscribe = session.subscribe(synchronize);
    synchronize();
    return unsubscribe;
  }, [session, syncConfiguration, readEdits, acceptedEdits]);
  function failTransport(reason?: ReviewActionAudioUnavailable['reason']) {
    playback.transport.fail({ kind: 'audio', ...(reason ? { reason } : {}) });
  }
  const readHeldTime = useCallback(() => {
    const position = readPosition();
    return position.source?.kind === 'freeze' ? position.resultTime : null;
  }, [readPosition]);
  const discrete = playback.statusPosition;
  const heldTime = discrete.source?.kind === 'freeze' ? discrete.resultTime : null;
  const timeline = useReviewTimeMap(source, acceptedEdits, time, heldTime, readHeldTime);
  const context = montage?.layerContext;
  const actionPlan = useMemo(
    () =>
      context
        ? { duration: source.duration, descriptors: [] }
        : buildReviewActionAudioPlan({
            markers: projectReviewTelemetry(
              args.resource.telemetry ?? { actionEvents: [], signals: [], cursorTrack: null },
              source.duration,
              false,
              args.interactionTimeline,
              args.interactionEnabled
            ).markers,
            settings: args.actionAudio ?? [],
            segments: timeline.timeMap.getSegments(),
            applied: args.actionsApplied === true,
          }),
    [
      context,
      args.resource.telemetry,
      source.duration,
      args.interactionTimeline,
      args.interactionEnabled,
      args.actionAudio,
      args.actionsApplied,
      timeline.timeMap,
    ]
  );
  const recordingAudioRequest = useMemo(
    () =>
      context
        ? {
            context,
            duration: source.duration,
            settings: args.actionAudio ?? [],
            applied: args.actionsApplied === true,
            interactionTimeline: args.interactionTimeline,
            interactionEnabled: args.interactionEnabled,
          }
        : args.resource.historyProject
          ? {
              project: args.resource.historyProject,
              source,
              edits: acceptedEdits,
              settings: args.actionAudio ?? [],
              applied: args.actionsApplied === true,
              interactionTimeline: args.interactionTimeline,
              interactionEnabled: args.interactionEnabled,
            }
          : null,
    [
      context,
      args.resource.historyProject,
      source,
      acceptedEdits,
      args.actionAudio,
      args.actionsApplied,
      args.interactionTimeline,
      args.interactionEnabled,
    ]
  );
  const [recordingAudio, setRecordingAudio] = useState<{
    request: typeof recordingAudioRequest;
    source: RecordingProjectActionAudioSource | null;
  } | null>(null);
  const onFailure = useRef(failTransport);
  onFailure.current = failTransport;
  useEffect(() => {
    if (!recordingAudioRequest) {
      setRecordingAudio(null);
      return;
    }
    let source: RecordingProjectActionAudioSource | null = null;
    try {
      source = recordingAudioRequest.context
        ? createSequenceActionAudioSource({ ...recordingAudioRequest, live: true })
        : createReviewRecordingActionAudioSource(recordingAudioRequest);
    } catch {
      onFailure.current();
    }
    setRecordingAudio({ request: recordingAudioRequest, source });
    return () => source?.dispose();
  }, [recordingAudioRequest]);
  const recordingActionSource =
    recordingAudio?.request === recordingAudioRequest ? recordingAudio?.source : null;
  const comparison = useSequenceAudition(
    args.silent ? undefined : montage?.sequence,
    playback.transport
  );
  const sequenceAudio = useMemo(
    () =>
      comparison.mix && montage ? { sequence: comparison.mix, media: montage.media } : montage,
    [comparison.mix, montage]
  );
  const actionSoundPreview = useReviewEditorAudioRuntime({
    master: args.master,
    masterAudition: !!comparison.controls?.target,
    mappedOriginal: !!montage || args.mappedOriginal === true,
    ...(sequenceAudio ? { sequenceAudio } : {}),
    sequenceMix: args.sequenceMix,
    transportControl: {
      readPosition,
      readSchedulingPosition: playback.transport.readSchedulingPosition,
      readTimeMap: playback.transport.getTimeMapSnapshot,
      alignNativeOriginal: playback.transport.alignNativeOriginal,
    },
    video,
    playbackClock: playheadClock,
    playing: playing && !args.silent,
    silent: args.silent ?? false,
    outputTime: timeline.sceneOutputTime,
    sourceToResult: timeline.readOutputTime,
    seekRevision,
    originalAudio: args.originalAudio,
    originalSource: {
      file: args.resource.file,
      segments: timeline.timeMap.getSegments(),
      edits: acceptedEdits,
    },
    voiceover: comparison.solo ? [] : args.voiceover,
    music: comparison.solo ? [] : args.music,
    ...(!comparison.solo ? { actionPlan } : {}),
    ...(!comparison.solo && recordingActionSource ? { recordingActionSource } : {}),
    sessionKey: session.getSnapshot().snapshot.workspace.aggregateId,
    onFailure: failTransport,
    onActionAudioRecovered: args.onActionAudioRecovered,
  });
  playbackAudio.current = actionSoundPreview;
  useSequenceAuditionPlayback(comparison, source.duration, playback.transport);
  const auditionAction = actionSoundPreview.audition;
  const audition = useCallback(
    (...parameters: Parameters<typeof auditionAction>) => {
      pause();
      auditionAction(...parameters);
    },
    [pause, auditionAction]
  );
  return {
    ...playback,
    sequenceAudition: comparison.controls,
    actionSoundPreview: { ...actionSoundPreview, audition },
    timeline,
  };
}
