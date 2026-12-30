import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import type { ReviewMaster } from '../../workflows/video-review/audio-master';
import type { ReviewSequenceAudio } from '../../workflows/video-review/audio-render';
import { createSequenceAudioPlan } from '../../features/video/review/montage/audio';
import { resolveGalleryPreviewRollout } from './preview-rollout';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { ReviewEdit } from '../../features/video/review/types';
import { projectReviewFreezeLaneMap } from '../../features/video/review/timeline';
import type {
  ReviewTransportAudioClock,
  ReviewTransportAudioRequest,
  ReviewTransportNativeAlignmentCallbacks,
  ReviewTransportNativeAlignmentResult,
  ReviewTransportPlayStartReporter,
  ReviewTransportPosition,
  ReviewTransportTimeMapSnapshot,
} from './transport';
import type { PreviewPlayStartStage } from './preview-performance';
import {
  REVIEW_PLAYBACK_UI_INTERVAL_MS,
  type ReviewPlaybackPresentationClock,
} from './playback-presentation-clock';
import { hasReviewAudioProcessing } from '../../workflows/video-review/audio-clip-processing';
import type { RecordingProjectActionAudioSource } from '../../workflows/video-review/recording-action-audio';
import {
  BrowserReviewAudioBuffer,
  createReviewAudioEngine,
  type ReviewAudioClipBuffer,
  type ReviewAudioEngine,
  type ReviewAudioPreparedClip,
  type ReviewAudioProcessedStage,
} from '../../workflows/video-review/audio-playback-engine';
import { decodeReviewAudioClipBuffer } from '../../workflows/video-review/audio-clip-source';
import { isUnavailableSequenceMedia } from '../../workflows/video-review/sequence-media';
import {
  createReviewActionAudioSource,
  admitReviewActionAudioPlan,
  type ReviewActionAudioSource,
} from '../../workflows/video-review/action-audio-source';
import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import {
  ReviewActionAudioUnavailable,
  type ReviewActionAudioPlan,
} from '../../features/video/review/action-audio';
import type { ActionSoundSampleId } from '../../features/video/review/action-audio-catalog';
import { originalAudioGainAt } from '../../features/video/review/advanced/original-audio';
import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import {
  buildQuickEditAudioPlan,
  buildQuickEditOriginalAudioPlan,
  reviewVoiceoverKey,
  quickEditAudioSourceKey,
  hasQuickEditActionAudio,
  iterateQuickEditActionAudioPlan,
  type QuickEditActionAudioSchedule,
  planQuickEditClipPlayback,
  type QuickEditAudioPlanEntry,
} from '../../features/video/review/advanced/audio-plan';
import type {
  QuickEditAudioClip,
  QuickEditOriginalAudio,
} from '../../features/video/review/advanced/types';

/** Seek-scale discontinuity before external clips are stopped and rescheduled. */
const SEEK_RESCHEDULE_SECONDS = 0.15;
const CLIP_PREPARATION_SECONDS = 2;

/** One Web Audio owner per element; the context outlives switched resources. */
const elementEngines = new WeakMap<HTMLMediaElement, ReviewAudioEngine>();
const preloadingEngines = new WeakSet<ReviewAudioEngine>();

interface OriginalAudioSource {
  file: ReviewOriginal<Blob>;
  segments: readonly ReviewTimeSegment[];
  edits: readonly ReviewEdit[];
}
const independentOriginalMaps = new WeakMap<
  OriginalAudioSource['segments'],
  { edits: OriginalAudioSource['edits']; segments: OriginalAudioSource['segments'] }
>();

function originalLaneTimeline(source: OriginalAudioSource) {
  const cached = independentOriginalMaps.get(source.segments);
  if (cached?.edits === source.edits) return cached.segments;
  const segments = projectReviewFreezeLaneMap(source.segments, source.edits, 'audio');
  independentOriginalMaps.set(source.segments, { edits: source.edits, segments });
  return segments;
}

function originalNeedsIndependentClock(source: OriginalAudioSource | undefined) {
  return (
    !!source &&
    (originalLaneTimeline(source) !== source.segments ||
      source.segments.some((part) => part.ramp && part.rate !== 1))
  );
}

interface ReviewAudioTransportControl {
  readPosition(): ReviewTransportPosition;
  readSchedulingPosition?(): ReviewTransportPosition;
  readTimeMap?(): ReviewTransportTimeMapSnapshot;
  alignNativeOriginal?: (
    callbacks: ReviewTransportNativeAlignmentCallbacks
  ) => boolean | ReviewTransportNativeAlignmentResult;
}
interface ReviewAudioRuntimeProps {
  master?: ReviewMaster | undefined;
  masterAudition?: boolean | undefined;
  sequenceAudio?: ReviewSequenceAudio;
  sequenceMix?: import('../../features/video/review/montage/audio').SequenceAudioMix | undefined;
  /** Gallery commands own playback; React updates only supply the accepted audio plan. */
  transportControl?: ReviewAudioTransportControl;
  originalSource?: OriginalAudioSource;
  /** A confirmed independent picture can also use graph-owned dry audio on uninterrupted footage. */
  mappedOriginal?: boolean | 'continuous';
  video: RefObject<HTMLVideoElement | null>;
  playing: boolean;
  silent?: boolean;
  outputTime: number;
  playbackClock?: ReviewPlaybackPresentationClock | undefined;
  /** Reads the media clock in result time when React commits a delayed transport sample. */
  sourceToResult?: ((sourceTime: number) => number | null) | undefined;
  seekRevision?: number | undefined;
  original: QuickEditOriginalAudio;
  voiceover: readonly QuickEditAudioClip[];
  music: readonly QuickEditAudioClip[];
  actionPlan?: ReviewActionAudioPlan;
  recordingActionSource?: RecordingProjectActionAudioSource | null;
  resolveAsset(assetId: string): Promise<Blob | null>;
  sessionKey: string;
  onFailure(reason?: ReviewActionAudioUnavailable['reason']): void;
  onActionAudioRecovered?(): void;
  createActionSource?: (signal: AbortSignal) => ReviewActionAudioSource<AudioBuffer>;
  createEngine?: (element: HTMLMediaElement | null) => ReviewAudioEngine | null;
}

/** Original samples enter the graph from native media, ahead of the output-facing preview. */
function originalSourceTime(current: ReviewAudioRuntimeProps) {
  return current.transportControl
    ? (current.video.current?.currentTime ?? 0)
    : (current.playbackClock?.read() ?? current.video.current?.currentTime ?? 0);
}

function reviewAudioPlanKey(props: ReviewAudioRuntimeProps): string {
  return JSON.stringify([
    reviewVoiceoverKey(props.voiceover),
    props.music,
    props.actionPlan,
    props.original,
    props.originalSource?.segments,
    props.originalSource?.edits,
  ]);
}

function useElementAudioEngine(latest: { current: ReviewAudioRuntimeProps }) {
  const engineRef = useRef<ReviewAudioEngine | null>(null);
  const elementRef = useRef<HTMLMediaElement | null>(null);
  const effectLifetime = useRef({ revision: 0, releasing: false });
  const dispose = useCallback(() => {
    const engine = engineRef.current;
    const element = elementRef.current;
    engineRef.current = null;
    elementRef.current = null;
    if (!engine) return;
    if (element && elementEngines.get(element) === engine) elementEngines.delete(element);
    engine.dispose();
  }, []);
  const peek = useCallback(
    (includePreload = false): ReviewAudioEngine | null => {
      if (effectLifetime.current.releasing) return null;
      const element = latest.current.video.current;
      if (engineRef.current && elementRef.current !== element) dispose();
      const engine = engineRef.current ?? (element && elementEngines.get(element));
      return engine && (includePreload || !preloadingEngines.has(engine)) ? engine : null;
    },
    [dispose, latest]
  );
  const get = useCallback(
    (preload = false): ReviewAudioEngine | null => {
      const shared = peek(true);
      if (shared) {
        if (!preload) preloadingEngines.delete(shared);
        engineRef.current = shared;
        elementRef.current = latest.current.video.current;
        return shared;
      }
      const element = latest.current.video.current;
      if (!element) return null;
      const created = latest.current.createEngine
        ? latest.current.createEngine(element)
        : createReviewAudioEngine(element, { master: latest.current.master });
      if (!created) return null;
      elementEngines.set(element, created);
      if (preload) preloadingEngines.add(created);
      engineRef.current = created;
      elementRef.current = element;
      return created;
    },
    [latest, peek]
  );
  useEffect(() => {
    const ownership = effectLifetime.current;
    const lifetime = ++ownership.revision;
    ownership.releasing = false;
    return () => {
      const engine = engineRef.current;
      ownership.releasing = true;
      // React can replay effects while retaining the media element. Its source node
      // cannot be recreated; release the graph only after that replay boundary.
      queueMicrotask(() => {
        if (ownership.revision === lifetime && engineRef.current === engine) dispose();
      });
    };
  }, [dispose]);
  return { peek, get };
}

type ReviewEditorAudioRuntimeProps = Omit<
  ReviewAudioRuntimeProps,
  'original' | 'resolveAsset' | 'createActionSource' | 'createEngine' | 'onActionAudioRecovered'
> & {
  originalAudio: QuickEditOriginalAudio;
  onActionAudioRecovered?: (() => void) | undefined;
};

/**
 * One preview playback owner: the source element keeps cuts and speed rules while
 * external voiceover and music clips are scheduled on the audio clock from the
 * effective configuration. Stale decodes and switched resources never connect.
 */
export function useReviewEditorAudioRuntime(args: ReviewEditorAudioRuntimeProps) {
  return useReviewAudioRuntime({
    master: args.master,
    masterAudition: args.masterAudition,
    ...(args.sequenceAudio ? { sequenceAudio: args.sequenceAudio } : {}),
    sequenceMix: args.sequenceMix,
    ...(args.transportControl ? { transportControl: args.transportControl } : {}),
    video: args.video,
    playing: args.playing,
    silent: args.silent ?? false,
    outputTime: args.outputTime,
    playbackClock: args.playbackClock,
    sourceToResult: args.sourceToResult,
    seekRevision: args.seekRevision,
    original: args.originalAudio,
    ...(args.originalSource ? { originalSource: args.originalSource } : {}),
    ...(args.mappedOriginal
      ? {
          mappedOriginal: resolveGalleryPreviewRollout().preparedScene ? 'continuous' : true,
        }
      : {}),
    voiceover: args.voiceover,
    music: args.music,
    ...(args.actionPlan ? { actionPlan: args.actionPlan } : {}),
    ...(args.recordingActionSource ? { recordingActionSource: args.recordingActionSource } : {}),
    resolveAsset: resolveReviewAssetBytes,
    sessionKey: args.sessionKey,
    onFailure: args.onFailure,
    ...(args.onActionAudioRecovered ? { onActionAudioRecovered: args.onActionAudioRecovered } : {}),
  });
}
const processedAudioPlayStartStage: Record<ReviewAudioProcessedStage, PreviewPlayStartStage> = {
  resume: 'audio-resume-end',
  decode: 'audio-decode-end',
  source: 'audio-source-end',
  worklet: 'audio-worklet-end',
  prime: 'audio-prime-end',
};

/** One session authority for decoded assets, processed variants, clock and cancellable playback jobs. */
class ReviewAudioPlaybackSession {
  private sequenceEntries:
    | {
        sequence: ReviewSequenceAudio['sequence'];
        mix: ReviewAudioRuntimeProps['sequenceMix'];
        entries: QuickEditAudioPlanEntry[];
      }
    | undefined;
  private buffers = new Map<string, Promise<ReviewAudioClipBuffer | null>>();
  private prepared = new Map<string, ReviewAudioClipBuffer>();
  private processed = new Map<
    string,
    {
      entry: QuickEditAudioPlanEntry;
      pending: Promise<ReviewAudioPreparedClip | null>;
      scheduled: boolean;
    }
  >();
  private processedTimer: ReturnType<typeof setTimeout> | null = null;
  private plainTimer: ReturnType<typeof setTimeout> | null = null;
  private stagedProcessingKey = '';
  private requestedPlayback = false;
  private requestedProcessingKey = '';
  private stagedProcessingTime = 0;
  private stagedSourceFile: ReviewOriginal<Blob> | undefined;
  private stagedSequence: ReviewSequenceAudio | undefined;
  private mappedOriginalFile: ReviewOriginal<Blob> | undefined;
  private mappedOriginalReady = false;
  private mappedOriginalIndependent = false;
  private pendingNativeFallback: { generation: number; source: ReviewOriginal<Blob> } | null = null;
  private unavailableMappedOriginals = new WeakSet<ReviewOriginal<Blob>>();
  private originalsWithoutAudio = new WeakSet<ReviewOriginal<Blob>>();
  private actionBuffers = new Map<ActionSoundSampleId, ReviewAudioClipBuffer>();
  private planKey = '';
  private generation = 0;
  private handles: {
    lane: QuickEditAudioPlanEntry['lane'];
    end: number;
    handle: ReturnType<ReviewAudioEngine['scheduleClip']>;
  }[] = [];
  private preparation: AbortController | null = null;
  private releaseTransportAbort: (() => void) | null = null;
  private anchor: { outputTime: number; audioNow: number } | null = null;
  private rollingTimer: ReturnType<typeof setTimeout> | null = null;
  private actionSource: ReviewActionAudioSource<AudioBuffer> | null = null;
  private admission: {
    identity: object;
    result: Awaited<ReturnType<typeof admitReviewActionAudioPlan>>;
  } | null = null;
  private windowRead: Promise<ReviewActionAudioPlan> | null = null;
  private pendingAdmission: Promise<
    Awaited<ReturnType<RecordingProjectActionAudioSource['admit']>>
  > | null = null;
  private auditionActive = false;
  constructor(
    private latest: { current: ReviewAudioRuntimeProps },
    private engines: { get(): ReviewAudioEngine | null; peek(): ReviewAudioEngine | null }
  ) {}

  stop(stopEngine = true, preserveMusic = false) {
    this.releaseTransportAbort?.();
    this.releaseTransportAbort = null;
    if (preserveMusic)
      for (const owned of this.handles) if (owned.lane !== 'music') owned.handle.stop();
    this.handles = preserveMusic ? this.handles.filter((owned) => owned.lane === 'music') : [];
    this.generation += 1;
    this.requestedPlayback = false;
    this.requestedProcessingKey = '';
    this.auditionActive = false;
    this.preparation?.abort();
    this.stagedProcessingKey = '';
    this.stagedSequence = undefined;
    this.mappedOriginalFile = undefined;
    this.mappedOriginalReady = false;
    this.mappedOriginalIndependent = false;
    this.pendingNativeFallback = null;
    if (this.processedTimer !== null) clearTimeout(this.processedTimer);
    this.processedTimer = null;
    if (this.plainTimer !== null) clearTimeout(this.plainTimer);
    this.plainTimer = null;
    for (const value of this.processed.values())
      void value.pending.then(
        (clip) => clip?.dispose(),
        () => {}
      );
    this.processed.clear();
    this.clearActionResources();
    this.anchor = null;
    if (stopEngine) {
      const engine = this.engines.peek();
      engine?.master?.stop();
      engine?.stopAll();
    }
  }
  pausePlayback() {
    if (!this.auditionActive) this.stop();
  }
  cancelAudition() {
    if (this.auditionActive) this.stop();
  }
  private accepts(request: ReviewTransportAudioRequest | undefined): boolean {
    const control = this.latest.current.transportControl;
    if (!control) return true;
    if (!request || request.position.resultTime === null) return false;
    const position = control.readPosition();
    const map = control.readTimeMap?.();
    return (
      position.epoch === request.position.epoch &&
      position.mapRevision === request.position.mapRevision &&
      (!map || map.mapRevision === request.position.mapRevision)
    );
  }
  private commandSnapshot(request?: ReviewTransportAudioRequest): ReviewAudioRuntimeProps {
    const current = this.latest.current;
    const map = request ? current.transportControl?.readTimeMap?.() : undefined;
    return {
      ...current,
      ...(request ? { seekRevision: request.seekRevision } : {}),
      ...(map && current.originalSource
        ? {
            originalSource: {
              file: current.originalSource.file,
              segments: map.segments,
              edits: map.edits,
            },
          }
        : {}),
      outputTime:
        request?.position.resultTime ?? this.readOutputTime(current) ?? current.outputTime,
    };
  }
  async preparePlayback(
    planKey: string,
    request?: ReviewTransportAudioRequest,
    signal?: AbortSignal
  ): Promise<boolean> {
    this.stop();
    if (!this.accepts(request) || signal?.aborted) return false;
    const current = this.commandSnapshot(request);
    if (current.transportControl) planKey = reviewAudioPlanKey(current);
    const plan = current.actionPlan;
    const plainEntries = buildQuickEditAudioPlan(current).filter(
      (entry) =>
        !hasReviewAudioProcessing(entry.audioProcessing) &&
        entry.timelineStart + entry.duration > current.outputTime
    );
    let processedEntries: readonly QuickEditAudioPlanEntry[];
    const reportStage = request?.reportPlayStartStage;
    const probeGeneration = this.generation;
    const admitStartedAt = reportStage ? performance.now() : 0;
    reportStage?.('audio-admit-start');
    try {
      // Renderer readiness is sampled for this command, independently of authored audio.
      if (!(await this.admitMappedOriginal(current, request, signal))) {
        reportStage?.('audio-admit-end', {
          durationMs: Math.max(0, performance.now() - admitStartedAt),
          outcome: 'aborted',
        });
        return false;
      }
      reportStage?.('audio-admit-end', {
        durationMs: Math.max(0, performance.now() - admitStartedAt),
        outcome: 'ok',
      });
      processedEntries = this.processingEntries(current);
    } catch {
      reportStage?.('audio-admit-end', {
        durationMs: Math.max(0, performance.now() - admitStartedAt),
        outcome: 'failed',
        reason: 'audio-failed',
      });
      if (!signal?.aborted && this.generation === probeGeneration && this.accepts(request))
        current.onFailure();
      return false;
    }
    if (
      current.silent ||
      (!current.master &&
        !plan?.descriptors.length &&
        !current.recordingActionSource &&
        !processedEntries.length &&
        !plainEntries.length &&
        !this.mapsOriginal(current))
    )
      return true;
    const controller = new AbortController();
    this.preparation = controller;
    if (signal) {
      const abort = () => {
        if (this.preparation === controller) this.stop();
      };
      signal.addEventListener('abort', abort, { once: true });
      this.releaseTransportAbort = () => signal.removeEventListener('abort', abort);
      if (signal.aborted) abort();
    }
    const generation = this.generation;
    const samePlan = () =>
      current.transportControl
        ? this.latest.current.transportControl !== undefined &&
          reviewAudioPlanKey(this.commandSnapshot(request)) === planKey
        : this.latest.current.actionPlan === plan &&
          this.latest.current.voiceover === current.voiceover &&
          this.latest.current.music === current.music &&
          JSON.stringify(this.latest.current.original) === JSON.stringify(current.original) &&
          this.latest.current.originalSource?.segments === current.originalSource?.segments;
    const valid = () =>
      !controller.signal.aborted &&
      this.accepts(request) &&
      generation === this.generation &&
      this.latest.current.sessionKey === current.sessionKey &&
      this.sameSequence(current.sequenceAudio) &&
      samePlan() &&
      this.latest.current.recordingActionSource === current.recordingActionSource &&
      (this.latest.current.transportControl !== undefined ||
        this.latest.current.seekRevision === current.seekRevision) &&
      this.latest.current.silent === current.silent &&
      this.latest.current.originalSource?.file === current.originalSource?.file;
    try {
      await this.loadActions(current, controller.signal, valid, reportStage);
      if (!valid()) return false;
      if (this.planKey !== planKey) {
        this.prepared.clear();
        this.planKey = planKey;
      }
      if (plainEntries.length) {
        const plainStartedAt = reportStage ? performance.now() : 0;
        reportStage?.('audio-plain-start');
        const engine = this.engines.get();
        if (!engine) throw new Error('Audio preview is unavailable.');
        await engine.resume();
        for (const entry of plainEntries) {
          if (!valid()) return false;
          if (
            current.transportControl &&
            entry.timelineStart > current.outputTime + CLIP_PREPARATION_SECONDS
          )
            continue;
          await this.preparePlainClip(entry, engine, controller.signal);
        }
        if (!valid()) return false;
        reportStage?.('audio-plain-end', {
          durationMs: Math.max(0, performance.now() - plainStartedAt),
          outcome: 'ok',
        });
      }
      if (processedEntries.length || this.mapsOriginal(current)) {
        const engine = this.engines.get();
        if (!engine) throw new Error('Processed audio preview is unavailable.');
        this.configureOriginal(engine, current);
        const resumeStartedAt = reportStage && !processedEntries.length ? performance.now() : 0;
        await engine.resume();
        if (reportStage && !processedEntries.length && valid()) {
          reportStage('audio-resume-end', {
            durationMs: Math.max(0, performance.now() - resumeStartedAt),
            outcome: 'ok',
          });
        }
        await this.primePlaybackProcessing(
          processedEntries,
          current,
          engine,
          controller.signal,
          valid,
          reportStage
        );
        if (!valid()) return false;
        if (this.mapsOriginal(current)) {
          this.mappedOriginalReady = true;
          this.configureOriginal(engine, current);
        }
        this.stagedProcessingKey = this.processingKey(current);
        this.stagedProcessingTime = current.outputTime;
        this.stagedSourceFile = current.originalSource?.file;
        this.stagedSequence = current.sequenceAudio;
      }
      if (current.master) {
        const engine = this.engines.get();
        if (!engine) throw new Error('Audio preview is unavailable.');
        // The native element can emit its first samples before play() resolves.
        await Promise.all([engine.resume(), engine.master?.prepare()]);
        if (!valid()) return false;
        engine.master?.start(current.outputTime, !!current.masterAudition);
      }
      return valid();
    } catch (error) {
      if (valid()) {
        this.stop();
        current.onFailure(error instanceof ReviewActionAudioUnavailable ? error.reason : undefined);
      }
      return false;
    } finally {
      if (!valid() && this.preparation === controller) this.stop();
    }
  }
  audition(plan: ReviewActionAudioPlan, at?: number, duration = 2) {
    this.stop();
    const current = this.latest.current;
    current.video.current?.pause();
    const engine = this.engines.get();
    if (!engine) {
      current.onFailure();
      return;
    }
    const action = { plan, offset: 0, busGain: 1 };
    const first = iterateQuickEditActionAudioPlan(action, { start: 0, end: plan.duration }).next();
    const outputTime = at ?? (first.done ? undefined : first.value[0]?.timelineStart) ?? 0;
    const until = Math.min(plan.duration, outputTime + Math.min(2, duration));
    if (!hasQuickEditActionAudio(action, { start: outputTime, end: until })) return;
    this.auditionActive = true;
    const controller = new AbortController();
    this.preparation = controller;
    this.anchor = { outputTime, audioNow: engine.now() };
    engine.setOriginalGain(0);
    const job: PlaybackJob = {
      current: { ...current, actionPlan: plan, recordingActionSource: null, outputTime },
      generation: this.generation,
      signal: controller.signal,
      engine,
      audition: true,
      until,
    };
    void engine
      .resume()
      .then(() => this.startActions(job))
      .catch((error: unknown) => this.fail(job, error));
  }
  dispose() {
    this.stop();
    this.buffers.clear();
    this.prepared.clear();
    this.actionBuffers.clear();
    this.admission = null;
  }
  private clearActionResources() {
    if (this.rollingTimer !== null) clearTimeout(this.rollingTimer);
    this.rollingTimer = null;
    this.actionSource?.dispose();
    this.actionSource = null;
  }
  private readOutputTime(current: ReviewAudioRuntimeProps) {
    if (current.transportControl)
      return (
        current.transportControl.readSchedulingPosition?.() ??
        current.transportControl.readPosition()
      ).resultTime;
    const clock = current.playbackClock;
    if (clock?.readResult) return clock.readResult();
    const media = current.video.current;
    const source = clock?.read() ?? media?.currentTime;
    return current.sourceToResult && source !== undefined
      ? current.sourceToResult(source)
      : (clock?.read() ?? current.outputTime);
  }
  needsSeek() {
    const outputTime = this.readOutputTime(this.latest.current);
    if (!this.latest.current.playing || !this.anchor || outputTime === null) return false;
    const engine = this.engines.get();
    return (
      !!engine &&
      Math.abs(outputTime - this.anchor.outputTime - engine.now() + this.anchor.audioNow) >
        SEEK_RESCHEDULE_SECONDS
    );
  }
  private async resolveBuffer(entry: QuickEditAudioPlanEntry) {
    const key = quickEditAudioSourceKey(entry.source);
    const cached = this.buffers.get(key);
    if (cached) return cached;
    const pending = (async () => {
      try {
        if (entry.source.kind !== 'project')
          throw new Error('Bundled source requires action audio admission.');
        const asset = await this.latest.current.resolveAsset(entry.source.assetId);
        if (!asset) return null;
        return (await this.engines.get()?.decode(await asset.arrayBuffer())) ?? null;
      } catch {
        return null;
      }
    })();
    this.buffers.set(key, pending);
    void pending.then((buffer) => {
      if (!buffer && this.buffers.get(key) === pending) this.buffers.delete(key);
    });
    return pending;
  }
  confirmPlayback(planKey: string) {
    const requested = this.requestedPlayback;
    this.requestedPlayback = false;
    return (
      requested &&
      this.anchor !== null &&
      this.planKey === planKey &&
      this.requestedProcessingKey === this.processingKey(this.latest.current)
    );
  }
  schedule(
    planKey: string,
    requested = false,
    preserveMusic = false,
    request?: ReviewTransportAudioRequest
  ) {
    if (!this.accepts(request)) return;
    // Background music keeps its audio clock during drift correction, until a transport command.
    preserveMusic = preserveMusic && this.planKey === planKey && this.anchor !== null;
    this.auditionActive = false;
    const current = {
      ...this.commandSnapshot(request),
      ...(requested ? { playing: true } : {}),
    };
    if (current.transportControl) planKey = reviewAudioPlanKey(current);
    const staged =
      this.stagedProcessingKey === this.processingKey(current) &&
      this.preparation !== null &&
      !this.preparation.signal.aborted &&
      Math.abs(current.outputTime - this.stagedProcessingTime) < SEEK_RESCHEDULE_SECONDS &&
      this.stagedSourceFile === current.originalSource?.file &&
      this.sameSequence(this.stagedSequence);
    this.stagedProcessingKey = '';
    if (!staged) {
      // The transport can rebase a running command as its audio clock resumes.
      const resumeIndependent =
        requested &&
        request &&
        this.mappedOriginalIndependent &&
        this.mappedOriginalReady &&
        this.mapsOriginal(current);
      this.stop(false, preserveMusic);
      if (resumeIndependent) {
        this.mappedOriginalFile = current.originalSource?.file;
        this.mappedOriginalIndependent = true;
        this.mappedOriginalReady = true;
      }
    }
    const generation = ++this.generation;
    this.clearActionResources();
    const controller = staged ? this.preparation! : new AbortController();
    this.preparation = controller;
    const engine = this.engines.get();
    if (!engine) {
      if (current.playing) {
        current.onFailure();
      }
      return;
    }
    if (this.planKey !== planKey) {
      this.prepared.clear();
      this.planKey = planKey;
    }
    this.requestedPlayback = requested;
    this.requestedProcessingKey = this.processingKey(current);
    this.anchor = { outputTime: current.outputTime, audioNow: engine.now() };
    if (!staged && !preserveMusic) engine.stopAll();
    engine.master?.start(current.outputTime, !!current.masterAudition);
    try {
      this.configureOriginal(engine, current);
    } catch {
      this.stop();
      current.onFailure();
      return;
    }
    engine.setOriginalGain(
      current.silent
        ? 0
        : Math.max(1, originalAudioGainAt(current.original, originalSourceTime(current)))
    );
    void this.run({
      current,
      generation,
      signal: controller.signal,
      engine,
      preserveMusic,
      ...(request ? { request } : {}),
    });
  }
  private active(job: PlaybackJob) {
    return (
      !job.signal.aborted &&
      (job.audition || this.accepts(job.request)) &&
      job.generation === this.generation &&
      !!job.audition === this.auditionActive &&
      (job.audition || this.latest.current.playing || this.requestedPlayback) &&
      this.latest.current.sessionKey === job.current.sessionKey &&
      this.sameSequence(job.current.sequenceAudio) &&
      (job.audition ||
        this.latest.current.recordingActionSource === job.current.recordingActionSource)
    );
  }
  private async run(job: PlaybackJob) {
    try {
      // Ready music must replace stopped nodes in this turn, before unrelated IO or React work.
      const plain = this.startPlain(job);
      // Observe a cold decode failure even if resuming the audio context also fails.
      void plain.catch((error: unknown) => this.fail(job, error));
      await job.engine.resume();
      if (!this.active(job)) return;
      await Promise.all([plain, this.startProcessed(job), this.startActions(job)]);
    } catch (error) {
      this.fail(job, error);
    }
  }
  private startPlain(job: PlaybackJob) {
    const plan = buildQuickEditAudioPlan({
      voiceover: job.current.voiceover,
      music: job.current.music,
    }).filter(
      (entry) =>
        !(job.preserveMusic && entry.lane === 'music') &&
        entry.timelineStart + entry.duration > job.current.outputTime &&
        !hasReviewAudioProcessing(entry.audioProcessing)
    );
    if (job.current.transportControl) plan.sort((a, b) => a.timelineStart - b.timelineStart);
    return this.schedulePlainFrom(job, plan, 0);
  }
  private async schedulePlainFrom(
    job: PlaybackJob,
    plan: readonly QuickEditAudioPlanEntry[],
    index: number
  ) {
    for (; index < plan.length; index++) {
      if (!this.active(job) || !this.anchor) return;
      const entry = plan[index]!;
      if (job.current.transportControl) {
        const outputTime = this.anchor.outputTime + job.engine.now() - this.anchor.audioNow;
        const lead = entry.timelineStart - outputTime - CLIP_PREPARATION_SECONDS;
        if (lead > 0) {
          // Recheck the audio clock on wake. It can stop advancing while the device is suspended.
          this.plainTimer = setTimeout(
            () => {
              this.plainTimer = null;
              void this.schedulePlainFrom(job, plan, index).catch((error: unknown) =>
                this.fail(job, error)
              );
            },
            Math.min(2_147_483_647, Math.max(1, Math.ceil(lead * 1000)))
          );
          return;
        }
        if (entry.timelineStart + entry.duration <= outputTime) continue;
      }
      const prepared =
        this.prepared.get(this.plainKey(entry)) ??
        (await this.preparePlainClip(entry, job.engine, job.signal));
      if (!this.active(job)) return;
      if (!prepared) continue;
      const rate = entry.playbackRate ?? 1;
      if (!this.active(job) || !this.anchor) return;
      const now = job.engine.now();
      const schedule = planQuickEditClipPlayback({
        entry,
        outputTime: this.anchor.outputTime + now - this.anchor.audioNow,
        audioNow: now,
      });
      if (schedule)
        this.scheduleClip(
          job,
          entry.lane,
          rate === 1
            ? schedule
            : {
                ...schedule,
                offset: schedule.result?.offset ?? (schedule.offset - entry.sourceOffset) / rate,
                duration: schedule.result?.duration ?? schedule.duration / rate,
                playbackRate: 1,
              },
          prepared
        );
    }
  }
  private scheduleClip(
    job: PlaybackJob,
    lane: QuickEditAudioPlanEntry['lane'],
    schedule: Parameters<ReviewAudioEngine['scheduleClip']>[0],
    buffer: ReviewAudioClipBuffer
  ) {
    this.handles = this.handles.filter((owned) => owned.end > job.engine.now());
    const handle = job.engine.scheduleClip(schedule, buffer);
    this.handles.push({ lane, end: schedule.when + schedule.duration, handle });
  }
  private plainKey(entry: QuickEditAudioPlanEntry) {
    return JSON.stringify([
      quickEditAudioSourceKey(entry.source),
      entry.sourceOffset,
      entry.duration,
      entry.playbackRate ?? 1,
      entry.ramp,
    ]);
  }
  private async preparePlainClip(
    entry: QuickEditAudioPlanEntry,
    engine: ReviewAudioEngine,
    signal: AbortSignal
  ) {
    const key = this.plainKey(entry);
    const cached = this.prepared.get(key);
    if (cached) return cached;
    const buffer = await this.resolveBuffer(entry);
    signal.throwIfAborted();
    if (!buffer) return null;
    const prepared =
      (entry.playbackRate ?? 1) === 1 ? buffer : await engine.prepareClip(buffer, entry, signal);
    signal.throwIfAborted();
    this.prepared.set(key, prepared);
    return prepared;
  }
  private async admitMappedOriginal(
    current: ReviewAudioRuntimeProps,
    request: ReviewTransportAudioRequest | undefined,
    signal: AbortSignal | undefined
  ) {
    if (current.sequenceAudio) return true;
    const source = current.originalSource;
    const independent = originalNeedsIndependentClock(source);
    if (
      !request ||
      !signal ||
      current.silent ||
      current.original.muted ||
      current.original.volume <= 0 ||
      !source ||
      this.originalsWithoutAudio.has(source.file) ||
      (!independent &&
        (!current.mappedOriginal ||
          (current.mappedOriginal !== 'continuous' &&
            !source.segments.some((segment) => segment.kind === 'cut')) ||
          this.unavailableMappedOriginals.has(source.file) ||
          hasReviewAudioProcessing(current.original.audioProcessing)))
    )
      return true;
    const generation = this.generation;
    const supported = await this.engines
      .get()
      ?.supportsMappedOriginal?.(source.file, signal, independent);
    if (
      signal.aborted ||
      generation !== this.generation ||
      !this.accepts(request) ||
      this.latest.current.originalSource?.file !== source.file
    )
      return false;
    if (supported === 'no-audio') this.originalsWithoutAudio.add(source.file);
    else if (supported === true) {
      this.mappedOriginalFile = source.file;
      this.mappedOriginalIndependent = independent;
    } else if (independent) throw new Error('Independent original audio is unavailable.');
    return true;
  }
  private async primePlaybackProcessing(
    entries: readonly QuickEditAudioPlanEntry[],
    current: ReviewAudioRuntimeProps,
    engine: ReviewAudioEngine,
    signal: AbortSignal,
    valid: () => boolean,
    reportStage?: ReviewTransportPlayStartReporter
  ) {
    const mapped = this.mapsOriginal(current);
    const onProcessedStage = reportStage
      ? (stage: ReviewAudioProcessedStage, durationMs: number) => {
          if (!signal.aborted && valid())
            reportStage(processedAudioPlayStartStage[stage], { durationMs, outcome: 'ok' });
        }
      : undefined;
    for (const entry of entries) {
      if (!valid()) return;
      if (entry.timelineStart > current.outputTime + CLIP_PREPARATION_SECONDS) continue;
      const dryOriginal = mapped && entry.lane === 'original';
      if (dryOriginal && !this.mapsOriginal(current)) continue;
      try {
        await this.prepareProcessed(
          entry,
          current,
          engine,
          signal,
          current.outputTime,
          onProcessedStage
        );
      } catch (error) {
        if (
          current.sequenceAudio ||
          !dryOriginal ||
          !valid() ||
          originalNeedsIndependentClock(current.originalSource)
        )
          throw error;
        this.discardMappedOriginal();
      }
    }
  }

  private recoverNativeOriginal(current: ReviewAudioRuntimeProps, engine: ReviewAudioEngine) {
    if (current.sequenceAudio) return false;
    const source = current.originalSource?.file;
    if (!source || originalNeedsIndependentClock(current.originalSource)) return false;
    if (this.unavailableMappedOriginals.has(source)) return true;
    const align = this.latest.current.transportControl?.alignNativeOriginal;
    if (!align) return false;
    const generation = this.generation;
    const sessionKey = current.sessionKey;
    let pending: { generation: number; source: ReviewOriginal<Blob> } | null = null;
    const isCurrent = () =>
      pending !== null &&
      this.pendingNativeFallback === pending &&
      this.generation === generation &&
      this.latest.current.sessionKey === sessionKey &&
      this.latest.current.originalSource?.file === source;
    const callbacks: ReviewTransportNativeAlignmentCallbacks = {
      onAligned: () => {
        if (!isCurrent()) return;
        this.pendingNativeFallback = null;
        const activeEngine = this.engines.peek();
        if (activeEngine === engine) this.configureOriginal(engine, this.latest.current);
      },
      onFailed: () => {
        if (!isCurrent()) return;
        this.pendingNativeFallback = null;
        this.stop();
        this.latest.current.onFailure();
      },
    };
    const result = align(callbacks);
    if (result === false || result === 'failed') return false;
    this.unavailableMappedOriginals.add(source);
    this.discardMappedOriginal();
    if (result === 'pending') {
      pending = { generation, source };
      this.pendingNativeFallback = pending;
      // Keep the dry media gate at zero until suspension-specific native alignment completes.
      this.configureOriginal(engine, this.latest.current);
      return true;
    }
    this.configureOriginal(engine, this.latest.current);
    return true;
  }

  private discardMappedOriginal() {
    this.mappedOriginalFile = undefined;
    this.mappedOriginalReady = false;
    this.mappedOriginalIndependent = false;
    for (const [id, owned] of this.processed) {
      if (owned.entry.lane !== 'original') continue;
      this.processed.delete(id);
      void owned.pending.then(
        (clip) => clip?.dispose(),
        () => {}
      );
    }
  }

  private sameSequence(audio: ReviewSequenceAudio | undefined) {
    const active = this.latest.current.sequenceAudio;
    return active?.sequence === audio?.sequence && active?.media === audio?.media;
  }
  private mapsOriginal(current: ReviewAudioRuntimeProps) {
    if (current.sequenceAudio) return true;
    return (
      this.mappedOriginalFile !== undefined &&
      this.mappedOriginalFile === current.originalSource?.file
    );
  }
  ownsMappedOriginal(current: ReviewAudioRuntimeProps) {
    return (
      !current.silent &&
      (!!current.sequenceAudio ||
        ((!!current.mappedOriginal || this.mappedOriginalIndependent) &&
          !current.original.muted &&
          current.original.volume > 0)) &&
      this.mappedOriginalReady &&
      this.mapsOriginal(current) &&
      this.anchor !== null &&
      !this.auditionActive &&
      this.preparation !== null &&
      !this.preparation.signal.aborted
    );
  }
  usesOriginalProcessing(current: ReviewAudioRuntimeProps) {
    if (current.sequenceAudio) return true;
    if (current.originalSource && this.originalsWithoutAudio.has(current.originalSource.file))
      return false;
    return (
      (this.mappedOriginalReady && this.mapsOriginal(current)) ||
      (this.pendingNativeFallback !== null &&
        this.pendingNativeFallback.generation === this.generation &&
        this.pendingNativeFallback.source === current.originalSource?.file) ||
      hasReviewAudioProcessing(current.original.audioProcessing)
    );
  }
  private configureOriginal(engine: ReviewAudioEngine, current: ReviewAudioRuntimeProps) {
    const active = this.usesOriginalProcessing(current);
    if (active && !engine.setOriginalProcessing)
      throw new Error('Original audio processing is unavailable.');
    engine.setOriginalProcessing?.(active);
  }
  private processingEntries(current: ReviewAudioRuntimeProps) {
    if (current.silent) return [];
    let original: QuickEditAudioPlanEntry[] = [];
    const mapped = this.mapsOriginal(current);
    if (current.sequenceAudio) {
      const { sequence } = current.sequenceAudio;
      const mix = current.sequenceMix;
      if (this.sequenceEntries?.sequence !== sequence || this.sequenceEntries.mix !== mix)
        this.sequenceEntries = {
          sequence,
          mix,
          entries: createSequenceAudioPlan(sequence, mix).entries(),
        };
      original = this.sequenceEntries.entries;
    } else if (mapped || this.usesOriginalProcessing(current)) {
      if (!current.originalSource)
        throw new Error('Processed original audio source is unavailable.');
      original = buildQuickEditOriginalAudioPlan({
        original: current.original,
        segments: originalLaneTimeline(current.originalSource),
        edits: current.originalSource.edits,
        sourceId: current.sessionKey,
        includeDry: mapped,
      });
    }
    return [...original, ...buildQuickEditAudioPlan(current)].filter(
      (entry) =>
        entry.volume > 0 &&
        entry.timelineStart + entry.duration > current.outputTime &&
        (entry.source.kind === 'sequence' ||
          (entry.lane === 'original' && mapped) ||
          hasReviewAudioProcessing(entry.audioProcessing))
    );
  }
  private processingKey(current: ReviewAudioRuntimeProps) {
    return JSON.stringify([
      current.sessionKey,
      current.seekRevision,
      current.silent,
      reviewVoiceoverKey(current.voiceover),
      current.music,
      current.original,
      current.sequenceMix,
      current.originalSource?.segments,
      current.originalSource?.edits,
    ]);
  }
  private prepareProcessed(
    entry: QuickEditAudioPlanEntry,
    current: ReviewAudioRuntimeProps,
    engine: ReviewAudioEngine,
    signal: AbortSignal,
    outputTime: number,
    onStage?: (stage: ReviewAudioProcessedStage, durationMs: number) => void
  ) {
    const cached = this.processed.get(entry.clipId);
    if (cached) return cached.pending;
    const dryOriginal = entry.lane === 'original' && this.mapsOriginal(current);
    const pending = (async () => {
      if (entry.source.kind === 'bundled' || !engine.prepareProcessedClip)
        throw new Error('Processed audio preview is unavailable.');
      let blob;
      if (entry.source.kind === 'sequence') {
        try {
          blob = (await current.sequenceAudio?.media.read(entry.source.sourceId, signal))?.file;
        } catch (error) {
          signal.throwIfAborted();
          if (isUnavailableSequenceMedia(error)) return null;
          throw error;
        }
      } else {
        blob =
          entry.lane === 'original'
            ? current.originalSource?.file
            : await current.resolveAsset(entry.source.assetId);
      }
      signal.throwIfAborted();
      if (!blob) throw new Error('Processed audio material is unavailable.');
      const clip = await engine.prepareProcessedClip(
        blob,
        entry,
        Math.max(0, outputTime - entry.timelineStart),
        signal,
        () => {
          if (!signal.aborted && this.preparation?.signal === signal) {
            if (dryOriginal && this.recoverNativeOriginal(current, engine)) return;
            this.stop();
            current.onFailure();
          }
        },
        onStage
      );
      if (signal.aborted) {
        clip.dispose();
        signal.throwIfAborted();
      }
      return clip;
    })();
    const owned = { entry, pending, scheduled: false };
    this.processed.set(entry.clipId, owned);
    void pending.catch(() => {
      if (this.processed.get(entry.clipId) === owned) this.processed.delete(entry.clipId);
    });
    return pending;
  }
  private async startProcessed(job: PlaybackJob) {
    const entries = this.processingEntries(job.current);
    if (!entries.length) return;
    const mapped = this.mapsOriginal(job.current);
    const remainsMapped = (entry: QuickEditAudioPlanEntry) =>
      !mapped || entry.lane !== 'original' || this.mapsOriginal(job.current);
    const pump = async () => {
      if (!this.active(job) || !this.anchor) return;
      const outputTime = this.anchor.outputTime + job.engine.now() - this.anchor.audioNow;
      for (const [id, owned] of this.processed) {
        if (owned.entry.timelineStart + owned.entry.duration <= outputTime) {
          this.processed.delete(id);
          void owned.pending.then(
            (clip) => clip?.dispose(),
            () => {}
          );
        }
      }
      for (const entry of entries) {
        if (!this.active(job) || !this.anchor) return;
        if (
          !remainsMapped(entry) ||
          entry.timelineStart > outputTime + CLIP_PREPARATION_SECONDS ||
          entry.timelineStart + entry.duration <= outputTime ||
          this.processed.get(entry.clipId)?.scheduled
        )
          continue;
        try {
          const clip = await this.prepareProcessed(
            entry,
            job.current,
            job.engine,
            job.signal,
            outputTime
          );
          if (!this.active(job) || !this.anchor) return;
          if (!remainsMapped(entry)) continue;
          if (!clip) {
            // Retry unavailable media on the next preparation, not at every scheduler tick.
            const owned = this.processed.get(entry.clipId);
            if (owned) owned.scheduled = true;
            continue;
          }
          const now = job.engine.now();
          const schedule = planQuickEditClipPlayback({
            entry,
            audioNow: now,
            outputTime: this.anchor.outputTime + now - this.anchor.audioNow,
          });
          if (schedule) {
            clip.schedule(schedule);
            const owned = this.processed.get(entry.clipId);
            if (owned) owned.scheduled = true;
          }
        } catch (error) {
          if (!this.active(job)) return;
          if (!(
            mapped &&
            entry.lane === 'original' &&
            this.recoverNativeOriginal(job.current, job.engine)
          ))
            throw error;
        }
      }
      if (
        this.active(job) &&
        entries.some(
          (entry) => remainsMapped(entry) && entry.timelineStart + entry.duration > outputTime
        )
      )
        this.processedTimer = setTimeout(() => {
          void pump().catch((error: unknown) => this.fail(job, error));
        }, 250);
    };
    await pump();
  }
  private fail(job: PlaybackJob, error: unknown) {
    if (!this.active(job)) return;
    this.stop();
    job.current.onFailure(error instanceof ReviewActionAudioUnavailable ? error.reason : undefined);
  }
  private async loadActions(
    current: ReviewAudioRuntimeProps,
    signal: AbortSignal,
    valid: () => boolean,
    reportStage?: ReviewTransportPlayStartReporter
  ) {
    const plan = current.actionPlan;
    const source = current.recordingActionSource;
    const identity = source ?? plan;
    if (!identity || (!source && !plan?.descriptors.length) || !valid()) return null;
    const actionsStartedAt = reportStage ? performance.now() : 0;
    reportStage?.('audio-actions-start');
    let admission = this.admission?.identity === identity ? this.admission.result : null;
    if (!admission) {
      const admitStartedAt = reportStage ? performance.now() : 0;
      if (source) {
        if (this.pendingAdmission) await this.pendingAdmission.catch(() => undefined);
        if (!valid()) return null;
        const pending = source.admit(signal);
        this.pendingAdmission = pending;
        try {
          admission = await pending;
        } finally {
          if (this.pendingAdmission === pending) this.pendingAdmission = null;
        }
      } else admission = await admitReviewActionAudioPlan(plan!, signal);
      if (!valid()) return null;
      reportStage?.('audio-actions-admit-end', {
        durationMs: Math.max(0, performance.now() - admitStartedAt),
        outcome: 'ok',
      });
      this.admission = { identity, result: admission };
    }
    const missing = admission.sampleIds.filter((sampleId) => !this.actionBuffers.has(sampleId));
    if (missing.length) {
      const decodeStartedAt = reportStage ? performance.now() : 0;
      const source =
        current.createActionSource?.(signal) ??
        createReviewActionAudioSource({
          signal,
          getURL: runtimeInfo.getURL,
          fetch: (url, init) => fetch(url, init),
          decode: decodeReviewAudioClipBuffer,
        });
      this.actionSource = source;
      for (const sampleId of missing) {
        const native = await source.read(sampleId);
        if (!valid()) return null;
        this.actionBuffers.set(sampleId, new BrowserReviewAudioBuffer(native));
      }
      reportStage?.('audio-actions-decode-end', {
        durationMs: Math.max(0, performance.now() - decodeStartedAt),
        outcome: 'ok',
      });
    }
    if (!valid()) return null;
    reportStage?.('audio-actions-end', {
      durationMs: Math.max(0, performance.now() - actionsStartedAt),
      outcome: 'ok',
    });
    return admission;
  }
  private async startActions(job: PlaybackJob) {
    const plan = job.current.actionPlan;
    const source = job.current.recordingActionSource;
    if ((!source && !plan?.descriptors.length) || !this.active(job)) return;
    const admission = await this.loadActions(job.current, job.signal, () => this.active(job));
    if (!admission || !this.active(job)) return;
    job.current.onActionAudioRecovered?.();
    if (!admission.sampleIds.length) return;
    if (job.audition) {
      if (job.engine.master) await job.engine.master.prepare();
      if (!this.active(job)) return;
      this.anchor = { outputTime: job.current.outputTime, audioNow: job.engine.now() };
      job.engine.master?.start(job.current.outputTime, true);
    }
    const visited = new Map<string, number>();
    const pump = async () => {
      if (!this.active(job) || !this.anchor) return;
      const outputTime = this.anchor.outputTime + job.engine.now() - this.anchor.audioNow;
      const end = job.until ?? source?.duration ?? plan!.duration;
      if (outputTime >= end) {
        if (job.audition) this.stop();
        return;
      }
      let window = plan;
      if (source) {
        if (this.windowRead) await this.windowRead.catch(() => undefined);
        if (!this.active(job)) return;
        const pending = source.readWindow(
          { start: Math.max(0, outputTime), end: Math.min(end, outputTime + 2) },
          job.signal
        );
        this.windowRead = pending;
        try {
          window = await pending;
        } finally {
          if (this.windowRead === pending) this.windowRead = null;
        }
        if (!this.active(job)) return;
      }
      const action: QuickEditActionAudioSchedule = {
        plan: window!,
        offset: 0,
        busGain: admission.busGain,
        ...(job.until !== undefined
          ? { bounds: { start: job.current.outputTime, end: job.until } }
          : {}),
      };
      for (const [id, end] of visited) if (end <= outputTime) visited.delete(id);
      for (const batch of iterateQuickEditActionAudioPlan(action, {
        start: outputTime,
        end: Math.min(end, outputTime + 2),
      })) {
        for (const entry of batch) {
          if (!this.active(job) || !this.anchor) return;
          if (visited.has(entry.clipId)) continue;
          if (entry.source.kind !== 'bundled') throw new Error('Invalid action audio source.');
          const buffer = this.actionBuffers.get(entry.source.sampleId);
          if (!buffer) throw new ReviewActionAudioUnavailable('resource-missing');
          const now = job.engine.now();
          const schedule = planQuickEditClipPlayback({
            entry,
            audioNow: now,
            outputTime: this.anchor.outputTime + now - this.anchor.audioNow,
          });
          visited.set(entry.clipId, entry.timelineStart + entry.duration);
          if (schedule) this.scheduleClip(job, 'action', schedule, buffer);
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      if (this.active(job) && outputTime < end)
        this.rollingTimer = setTimeout(() => {
          void pump().catch((error: unknown) => this.fail(job, error));
        }, 250);
    };
    await pump();
  }
}

type PlaybackJob = {
  request?: ReviewTransportAudioRequest;
  current: ReviewAudioRuntimeProps;
  generation: number;
  signal: AbortSignal;
  engine: ReviewAudioEngine;
  audition?: boolean;
  until?: number;
  preserveMusic?: boolean;
};

export function useReviewAudioRuntime(props: ReviewAudioRuntimeProps) {
  const planKey = useMemo(
    () =>
      JSON.stringify([
        reviewVoiceoverKey(props.voiceover),
        props.music,
        props.actionPlan,
        props.original,
        props.sequenceMix,
        props.originalSource?.segments,
        props.originalSource?.edits,
      ]),
    [
      props.voiceover,
      props.music,
      props.actionPlan,
      props.original,
      props.sequenceMix,
      props.originalSource?.segments,
      props.originalSource?.edits,
    ]
  );
  const session = useRef<ReviewAudioPlaybackSession | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const { peek, get } = useElementAudioEngine(latest);
  useEffect(() => {
    const current = new ReviewAudioPlaybackSession(latest, { peek, get });
    session.current = current;
    return () => {
      current.dispose();
      session.current = null;
    };
  }, [get, peek, props.sessionKey, props.sequenceAudio?.media, props.sequenceAudio?.sequence]);
  const preloadOriginal =
    !props.sequenceAudio &&
    props.mappedOriginal === 'continuous' &&
    !props.silent &&
    !props.original.muted &&
    props.original.volume > 0;
  useEffect(() => {
    const file = props.originalSource?.file;
    if (!preloadOriginal || !file) return;
    const controller = new AbortController();
    void Promise.resolve()
      .then(() => {
        if (!controller.signal.aborted)
          return get(true)?.preloadOriginal?.(file, controller.signal);
      })
      .catch(() => {
        // The Play command retries preparation and owns the established fallback.
      });
    return () => controller.abort();
  }, [get, preloadOriginal, props.originalSource?.file, props.sessionKey]);
  useEffect(() => {
    if (props.transportControl) return;
    if (props.playing) {
      if (!session.current?.confirmPlayback(planKey)) session.current?.schedule(planKey);
    } else session.current?.pausePlayback();
  }, [
    planKey,
    props.playing,
    props.sessionKey,
    props.seekRevision,
    props.recordingActionSource,
    props.originalSource?.file,
    props.sequenceAudio?.sequence,
    props.sequenceAudio?.media,
    props.silent,
    props.transportControl,
  ]);
  useEffect(() => {
    if (props.transportControl) return;
    session.current?.cancelAudition();
  }, [planKey, props.seekRevision, props.recordingActionSource, props.transportControl]);
  const sourceClockMapped = props.sourceToResult !== undefined || props.playbackClock !== undefined;
  const synchronizeClock = useCallback(() => {
    if (!latest.current.transportControl && session.current?.needsSeek())
      session.current.schedule(planKey, false, sourceClockMapped);
    peek()?.setOriginalProcessing?.(
      session.current?.usesOriginalProcessing(latest.current) ??
        hasReviewAudioProcessing(latest.current.original.audioProcessing)
    );
    peek()?.setOriginalGain(
      latest.current.silent
        ? 0
        : Math.max(
            1,
            originalAudioGainAt(latest.current.original, originalSourceTime(latest.current))
          )
    );
  }, [peek, planKey, sourceClockMapped]);
  useEffect(synchronizeClock, [
    synchronizeClock,
    props.original,
    props.outputTime,
    props.silent,
    props.playing,
  ]);
  useEffect(() => {
    const clock = props.playbackClock;
    if (!clock || !props.playing) return;
    let lastSample = performance.now();
    return clock.subscribe(() => {
      if (!latest.current.playing || !clock.isPlaying()) return;
      const now = performance.now();
      if (now - lastSample < REVIEW_PLAYBACK_UI_INTERVAL_MS) return;
      lastSample = now;
      synchronizeClock();
    });
  }, [props.playbackClock, props.playing, synchronizeClock]);
  const audition = useCallback(
    (plan: ReviewActionAudioPlan, at?: number, duration?: number) =>
      session.current?.audition(plan, at, duration),
    []
  );
  const stopAudition = useCallback(() => session.current?.cancelAudition(), []);
  const preparePlayback = useCallback(
    (request?: ReviewTransportAudioRequest, signal?: AbortSignal) => {
      const current = session.current;
      return current ? current.preparePlayback(planKey, request, signal) : Promise.resolve(false);
    },
    [planKey]
  );
  const startPlayback = useCallback(
    (request?: ReviewTransportAudioRequest) =>
      session.current?.schedule(planKey, true, false, request),
    [planKey]
  );
  const stopPlayback = useCallback(() => session.current?.stop(), []);
  const readAudioClock = useCallback((): ReviewTransportAudioClock | null => {
    const current = latest.current;
    if (current.silent) return null;
    const sample = peek()?.readActiveClock?.() ?? null;
    if (!sample) return null;
    if (session.current?.ownsMappedOriginal(current))
      return { ...sample, ownsMappedOriginal: true };
    const media = current.video.current;
    if (
      current.mappedOriginal === 'continuous' &&
      (current.original.muted || current.original.volume === 0) &&
      media &&
      (media.muted || media.volume === 0)
    )
      return { ...sample, nativeElementSilent: true };
    return sample;
  }, [peek]);
  return { audition, stopAudition, preparePlayback, startPlayback, stopPlayback, readAudioClock };
}
