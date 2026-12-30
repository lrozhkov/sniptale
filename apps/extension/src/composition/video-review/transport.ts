import { hasVariableSpeed } from '../../features/video/review/time-segment';
import { sameReviewValue } from '../../features/video/review/history-equality';
import { nearestReviewBoundary } from '../../features/video/review/cuts';
import { originalAudioGainAt } from '../../features/video/review/advanced/original-audio';
import type { QuickEditOriginalAudio } from '../../features/video/review/advanced/types';
import {
  buildReviewAudioTimeMap,
  buildReviewTimeMap,
  reviewSegmentResultTime,
  reviewSegmentSourceTime,
  sourceToReviewResult,
  type ReviewTimeSegment,
} from '../../features/video/review/timeline';
import { retimeReviewResultRange } from '../../features/video/review/timeline-placement';
import type { ReviewEdit } from '../../features/video/review/types';
import type { ReviewActionAudioUnavailable } from '../../features/video/review/action-audio';
import {
  createReviewPlaybackRange,
  resolveReviewPlaybackSample,
  reviewPlaybackRangeStart,
  reviewSourceSeekTarget,
  type ReviewPlaybackRange,
} from './playback-range';
import type {
  PreviewPlayStartInput,
  PreviewPlayStartOutcome,
  PreviewPlayStartReason,
  PreviewPlayStartStage,
} from './preview-performance';

/** One native observation. Adapters read the media element once per controller operation. */
export interface ReviewTransportMediaObservation {
  sourceId: string;
  time: number;
  paused: boolean;
  ended: boolean;
  seeking: boolean;
  readyState: number;
  errorCode: number | null;
}

/** Logical position and decoded sample share one epoch and accepted temporal map. */
export interface ReviewTransportPosition {
  readonly epoch: number;
  readonly mapRevision: number;
  readonly resultTime: number | null;
  readonly source: Readonly<{
    kind: 'video' | 'freeze';
    sourceTime: number;
    mediaTime: number;
    segmentId: string;
  }> | null;
  /** Recording can traverse removed source time without claiming a visible result sample. */
  readonly media: Readonly<{ sourceId: string; time: number }> | null;
}

export type ReviewTransportFailure =
  | { kind: 'media'; code: number | null }
  | { kind: 'audio'; reason?: ReviewActionAudioUnavailable['reason'] }
  | { kind: 'play' };

interface ReviewTransportStatus {
  readonly mode: 'paused' | 'preparing' | 'playing' | 'recovering' | 'failed' | 'ended';
  readonly playing: boolean;
  readonly range: Readonly<ReviewPlaybackRange> | null;
  readonly seekRevision: number;
  readonly navigationRevision: number;
  /** Updated on commands and segment/status transitions, never on a continuous tick alone. */
  readonly position: ReviewTransportPosition;
  readonly failure: ReviewTransportFailure | null;
}

export interface ReviewTransportConfiguration {
  sequence?: object | undefined;
  sourceId: string;
  duration: number;
  edits: readonly ReviewEdit[];
  original: QuickEditOriginalAudio;
  silent?: boolean;
  retainCutTime?: boolean;
  boundaries?(): readonly number[] | undefined;
}

/** Read-only diagnostic observer for one play-start attempt; never affects playback. */
interface ReviewTransportPlayStartObserver {
  active(): boolean;
  recordingId?(): number | null;
  record(event: PreviewPlayStartInput): void;
}

/** Attempt-scoped callback for audio/visual subphases while diagnostic recording is active. */
export type ReviewTransportPlayStartReporter = (
  stage: PreviewPlayStartStage,
  details?: {
    durationMs?: number;
    outcome?: PreviewPlayStartOutcome;
    reason?: PreviewPlayStartReason;
  }
) => void;

/** One accepted audio activation; later completions retain this epoch and temporal map. */
export interface ReviewTransportAudioRequest {
  position: ReviewTransportPosition;
  seekRevision: number;
  /** Present only while a diagnostic recording is active for this play-start attempt. */
  reportPlayStartStage?: ReviewTransportPlayStartReporter;
}

/** The mounted preview may accept one independent visual start requirement. */
export type ReviewTransportVisualStart = (
  request: ReviewTransportAudioRequest,
  signal: AbortSignal
) => Promise<void> | undefined;

/** Derived accepted temporal data; this does not own or mutate the project document. */
export interface ReviewTransportTimeMapSnapshot {
  readonly mapRevision: number;
  readonly duration: number;
  readonly segments: readonly ReviewTimeSegment[];
  readonly edits: readonly ReviewEdit[];
}

/** Read-only pair from one running audio context; scheduling never uses output time. */
export interface ReviewTransportAudioClock {
  readonly identity: object;
  readonly graphTime: number;
  readonly outputTime?: number | null;
  readonly ownsMappedOriginal?: boolean;
  readonly nativeDryMuted?: boolean;
  /** Prepared playback observed a globally silent original at the linked media element. */
  readonly nativeElementSilent?: true;
}

/** Owner-issued live decoded GPU surface lease for revocable native suspension. */
export interface ReviewTransportDecodedSurfaceOwnership {
  readonly owner: object;
  readonly sourceIdentity: string;
  readonly epoch: number;
  readonly mapRevision: number;
}

export interface ReviewTransportNativeAlignmentCallbacks {
  onAligned(): void;
  onFailed(): void;
}

export type ReviewTransportNativeAlignmentResult = 'ready' | 'pending' | 'failed';
type ReviewTransportDiagnosticClockKind = 'audio' | 'monotonic' | 'native' | 'none';
type ReviewTransportDiagnosticClockReason =
  | 'none'
  | 'projection-pending'
  | 'audio-interrupted'
  | 'native-suspended';

/** Fixed read-only clock diagnostics snapshot; contains no IDs or epoch timestamps. */
interface ReviewTransportDiagnosticClock {
  readonly referenceKind: ReviewTransportDiagnosticClockKind;
  readonly reason: ReviewTransportDiagnosticClockReason;
  readonly mode: ReviewTransportStatus['mode'];
  readonly epoch: number;
  readonly mapRevision: number;
  readonly seekRevision: number;
  readonly resultTime?: number;
  readonly graphTime?: number;
  readonly outputTime?: number;
  readonly nativeMediaTime?: number;
}
export interface ReviewTransportDependencies {
  now(): number;
  /** Used only for the existing bounded decoder recovery, not for playback cadence. */
  schedule(delayMs: number, callback: () => void): () => void;
  media: {
    read(): ReviewTransportMediaObservation | null;
    seek(time: number): void;
    play(): Promise<void>;
    pause(): void;
    configure(settings: { rate: number; muted: boolean; volume: number }): void;
    recoveryMode(active: boolean): void;
    reload(): void;
  };
  audio: {
    readClock?(): ReviewTransportAudioClock | null;
    prepare(signal: AbortSignal, request: ReviewTransportAudioRequest): boolean | Promise<boolean>;
    start(request: ReviewTransportAudioRequest): void;
    stop(): void;
  };
  onSeek?(sourceTime: number): void;
  onFailure?(failure: ReviewTransportFailure): void;
  onRecovered?(): void;
  onInvalidRange?(): void;
}

interface Hold {
  segment: ReviewTimeSegment;
  elapsed: number;
  started: number | null;
}
interface Recovery {
  sourceTime: number;
  resume: boolean;
  restored: boolean;
  cancelReload(): void;
  cancelDeadline(): void;
}

type HoldResumeCohort =
  | {
      readonly kind: 'mapped';
      readonly epoch: number;
      readonly mapRevision: number;
      readonly segmentId: string;
      readonly referenceIdentity: object;
      readonly frameDuration: number;
    }
  | {
      readonly kind: 'dry';
      readonly epoch: number;
      readonly mapRevision: number;
      readonly segmentId: string;
      readonly referenceIdentity: object;
    };

interface NativePlayRequest {
  revision: number;
  sourceId: string;
  promise: Promise<void>;
  interruptedByPause: boolean;
  holdResume?: HoldResumeCohort | undefined;
}

interface RunningReference {
  kind: 'audio' | 'monotonic';
  resultTime: number;
  clock: number;
  monotonic: number;
  identity: object | null;
  projection: { start: number; floor: number; offset: number; pending: boolean };
  drain?: { boundary: number; loop: boolean } | undefined;
}

interface NativeAlignment {
  readonly revision: number;
  readonly epoch: number;
  readonly mapRevision: number;
  readonly sourceId: string;
  cancelDeadline(): void;
  readonly callbacks: ReviewTransportNativeAlignmentCallbacks[];
  playSettled: boolean;
  playRequest: NativePlayRequest | null;
  restartAudioOnReady: boolean;
}

/** Match the existing preview drift threshold; ordinary native frame jitter must not seek. */
const NATIVE_DRIFT_SECONDS = 0.15;
/** Native seek receipts can round by a fraction of one 48 kHz audio sample. */
const NATIVE_RECEIPT_SECONDS = 1 / 48000;
/** Bounded recovery deadline for re-aligning a suspended native media element. */
const NATIVE_ALIGNMENT_TIMEOUT_MS = 5000;

function outsidePlaybackRange(
  range: ReviewPlaybackRange | null,
  resultTime: number,
  source: ReviewTransportPosition['source']
): boolean {
  if (!range) return false;
  if (range.result) return resultTime < range.result.start - 1e-7 || resultTime >= range.result.end;
  return !!source && (source.sourceTime < range.start || source.sourceTime >= range.end);
}

interface ActivePlayStartAttempt {
  readonly attemptId: number;
  readonly revision: number;
  readonly sourceId: string;
  readonly startedAt: number;
  seekRevision: number;
  mapRevision: number;
  startResultTime?: number | undefined;
  readonly cold: boolean;
  readonly retry: boolean;
  readonly observer: ReviewTransportPlayStartObserver;
  readonly recordingId: number | undefined;
  settled: boolean;
}

/** Gallery-local transport authority; React and native resource lifecycles are adapters. */
export function createReviewTransportController(
  configuration: ReviewTransportConfiguration,
  dependencies: ReviewTransportDependencies
) {
  return new ReviewTransportController(configuration, dependencies);
}

class ReviewTransportController {
  private configuration: ReviewTransportConfiguration;
  private segments: readonly ReviewTimeSegment[];
  private variableSpeed: boolean;
  private timeMap: ReviewTransportTimeMapSnapshot;
  private epoch = 0;
  private mapRevision = 0;
  private intentRevision = 0;
  private desiredPlaying = false;
  private mode: ReviewTransportStatus['mode'] = 'paused';
  private failure: ReviewTransportFailure | null = null;
  private range: ReviewPlaybackRange | null = null;
  private hold: Hold | null = null;
  private played = new Set<string>();
  private previousSource: number | null = null;
  private sourceFloor: number | null = null;
  private sourceTime = 0;
  private openingNativeTime: number | undefined;
  private preparation: AbortController | null = null;
  private visualStart: { prepare: ReviewTransportVisualStart; lifetime: AbortController } | null =
    null;
  private recovery: Recovery | null = null;
  private automaticRecoveryUsed = false;
  private seekRevision = 0;
  private navigationRevision = 0;
  private disposed = false;
  private reference: RunningReference | null = null;
  private nativePlay: NativePlayRequest | null = null;
  private decodedSurface: ReviewTransportDecodedSurfaceOwnership | null = null;
  private nativeSuspended = false;
  private suspensionBlockedForPlay = false;
  private nativeAlignment: NativeAlignment | null = null;
  private nativeVisualGated = false;
  private nativeVisualPark: { time: number | undefined } | null = null;
  private playStartObserver: ReviewTransportPlayStartObserver | null = null;
  private nextPlayStartAttemptId = 0;
  private playStartSourceId: string | null = null;
  private lastPlayStartTerminalFailure = false;
  private activePlayStart: ActivePlayStartAttempt | null = null;
  private status: ReviewTransportStatus;
  private positionListeners = new Set<(position: ReviewTransportPosition) => void>();
  private statusListeners = new Set<() => void>();
  private nativeVisualGatedListeners = new Set<() => void>();

  constructor(
    configuration: ReviewTransportConfiguration,
    private dependencies: ReviewTransportDependencies
  ) {
    this.configuration = configuration;
    this.segments = buildReviewTimeMap(configuration.duration, configuration.edits);
    this.variableSpeed = this.segments.some(hasVariableSpeed);
    this.timeMap = {
      mapRevision: 0,
      duration: configuration.duration,
      segments: this.segments,
      edits: configuration.edits,
    };
    this.initializeSourcePosition();
    this.status = this.snapshotStatus();
  }

  /** Samples native time and monotonic time once; receipts cannot change this position. */
  readPosition = (): ReviewTransportPosition => {
    if (this.disposed) return this.status.position;
    return this.positionAt(this.observe(), this.dependencies.now(), this.readAudioClock());
  };

  /** Audio input control reads graph phase; preview consumers use the public output position. */
  readSchedulingPosition = (): ReviewTransportPosition => {
    if (this.disposed) return this.status.position;
    const observation = this.observe();
    const now = this.dependencies.now();
    const clock = this.readAudioClock();
    return this.reference && this.desiredPlaying
      ? this.positionAtResult(this.referenceTime(now, clock), observation)
      : this.positionAt(observation, now, clock);
  };

  /** Read-only clock diagnostics snapshot; never mutates projection floor, reference, or media. */
  readDiagnosticClock = (): ReviewTransportDiagnosticClock => {
    if (this.disposed) {
      const resultTime = this.status.position.resultTime;
      return {
        referenceKind: 'none',
        reason: 'none',
        mode: this.status.mode,
        epoch: this.epoch,
        mapRevision: this.mapRevision,
        seekRevision: this.seekRevision,
        ...(resultTime !== null && Number.isFinite(resultTime) ? { resultTime } : {}),
      };
    }
    const observation = this.observe();
    const now = this.dependencies.now();
    const audioClock = this.readAudioClock();
    const reference = this.reference;
    let referenceKind: ReviewTransportDiagnosticClockKind = 'none';
    let reason: ReviewTransportDiagnosticClockReason = 'none';
    let resultTime: number | null = null;
    if (reference && this.desiredPlaying) {
      referenceKind = reference.kind;
      const interrupted =
        reference.kind === 'audio' &&
        (audioClock === null || this.audioInterrupted(now, audioClock));
      const graphResult = this.referenceTime(now, audioClock);
      const peek = this.peekPresentationTime(graphResult, audioClock);
      resultTime = Math.max(0, Math.min(this.resultDuration(), peek.resultTime));
      if (interrupted) reason = 'audio-interrupted';
      else if (peek.pending) reason = 'projection-pending';
      else if (this.nativeSuspended) reason = 'native-suspended';
    } else {
      if (this.desiredPlaying && this.mode === 'playing') {
        referenceKind = this.hold ? 'monotonic' : 'native';
      }
      if (this.nativeSuspended) reason = 'native-suspended';
      resultTime = this.positionAt(observation, now).resultTime;
    }
    return {
      referenceKind,
      reason,
      mode: this.mode,
      epoch: this.epoch,
      mapRevision: this.mapRevision,
      seekRevision: this.seekRevision,
      ...(resultTime !== null && Number.isFinite(resultTime) ? { resultTime } : {}),
      ...(audioClock !== null && Number.isFinite(audioClock.graphTime)
        ? { graphTime: audioClock.graphTime }
        : {}),
      ...(audioClock !== null &&
      typeof audioClock.outputTime === 'number' &&
      Number.isFinite(audioClock.outputTime)
        ? { outputTime: audioClock.outputTime }
        : {}),
      ...(observation !== null && Number.isFinite(observation.time)
        ? { nativeMediaTime: observation.time }
        : {}),
    };
  };

  getStatusSnapshot = (): ReviewTransportStatus => this.status;
  getTimeMapSnapshot = (): ReviewTransportTimeMapSnapshot => this.timeMap;

  subscribeStatus = (listener: () => void): (() => void) => {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  };

  subscribePosition = (listener: (position: ReviewTransportPosition) => void): (() => void) => {
    this.positionListeners.add(listener);
    return () => this.positionListeners.delete(listener);
  };

  isNativeVisualGated = (): boolean => this.nativeVisualGated;

  subscribeNativeVisualGated = (listener: () => void): (() => void) => {
    this.nativeVisualGatedListeners.add(listener);
    return () => this.nativeVisualGatedListeners.delete(listener);
  };

  /** Register an advisory play-start diagnostic observer without coupling transport to UI state. */
  registerPlayStartObserver = (observer: ReviewTransportPlayStartObserver): (() => void) => {
    if (this.disposed) return () => {};
    this.playStartObserver = observer;
    return () => {
      if (this.playStartObserver === observer) this.playStartObserver = null;
    };
  };

  /** Only the mounted visual owner can prepare its first output. Detachment releases its gate. */
  registerVisualStart = (prepare: ReviewTransportVisualStart): (() => void) => {
    if (this.disposed) return () => {};
    this.visualStart?.lifetime.abort();
    const owner = { prepare, lifetime: new AbortController() };
    this.visualStart = owner;
    return () => {
      if (this.visualStart !== owner) return;
      this.visualStart = null;
      owner.lifetime.abort();
    };
  };

  /** Synchronous owner-scoped decoded GPU surface lease publication and revocation. */
  setDecodedSurfaceOwnership = (
    owner: object,
    next: ReviewTransportDecodedSurfaceOwnership | null
  ): void => {
    if (this.disposed) return;
    if (next === null) {
      if (this.decodedSurface?.owner !== owner) return;
      this.decodedSurface = null;
      if (this.nativeSuspended) this.fallbackFromSuspension();
      return;
    }
    if (
      next.owner !== owner ||
      next.sourceIdentity !== this.configuration.sourceId ||
      next.epoch !== this.epoch ||
      next.mapRevision !== this.mapRevision
    )
      return;
    this.decodedSurface = next;
  };

  /** Preview retains receipts; validation cannot change the accepted transport target. */
  acceptsPresentation = (position: {
    epoch: number;
    mapRevision: number;
    resultTime: number;
  }): boolean => {
    if (
      this.disposed ||
      position.epoch !== this.epoch ||
      position.mapRevision !== this.mapRevision ||
      !Number.isFinite(position.resultTime) ||
      position.resultTime < 0 ||
      position.resultTime > this.resultDuration()
    )
      return false;
    return true;
  };

  /** Accepts temporal changes without depending on durable workspace publication revisions. */
  configure = (configuration: ReviewTransportConfiguration): void => {
    if (this.disposed) return;
    const before = this.segments;
    const next = buildReviewTimeMap(configuration.duration, configuration.edits);
    const sourceChanged = configuration.sourceId !== this.configuration.sourceId;
    const mapChanged =
      configuration.sequence !== this.configuration.sequence || !sameSegments(before, next);
    const audioClockChanged =
      !mapChanged &&
      configuration.edits !== this.configuration.edits &&
      !sameSegments(
        buildReviewAudioTimeMap(this.configuration.duration, this.configuration.edits, before) ??
          before,
        buildReviewAudioTimeMap(configuration.duration, configuration.edits, next) ?? next
      );
    const timingChanged = mapChanged || audioClockChanged;
    if (timingChanged && (this.mode === 'preparing' || this.mode === 'playing')) this.pause();
    const oldHold = this.hold;
    this.configuration = configuration;
    if (timingChanged) this.mapRevision++;
    if (mapChanged) {
      this.nativeSuspended = false;
      this.suspensionBlockedForPlay = false;
      this.cancelNativeAlignment();
      this.segments = next;
      this.variableSpeed = next.some(hasVariableSpeed);
      if (this.range?.result) {
        const result = retimeReviewResultRange(this.range.result, before, next);
        this.range =
          result.end - result.start >= 0.05 - 1e-9
            ? {
                start: this.sourceAtResult(result.start),
                end: this.sourceAtResult(result.end, true),
                result,
              }
            : null;
      }
    }
    if (
      timingChanged ||
      this.timeMap.edits !== configuration.edits ||
      this.timeMap.duration !== configuration.duration
    )
      this.timeMap = {
        mapRevision: this.mapRevision,
        duration: configuration.duration,
        segments: this.segments,
        edits: configuration.edits,
      };
    if (sourceChanged) {
      this.decodedSurface = null;
      this.nativeSuspended = false;
      this.suspensionBlockedForPlay = false;
      this.cancelNativeAlignment();
      this.cancelWork('source-changed');
      this.playStartSourceId = null;
      this.lastPlayStartTerminalFailure = false;
      this.reference = null;
      this.dependencies.audio.stop();
      this.desiredPlaying = false;
      this.mode = 'paused';
      this.dependencies.media.pause();
      this.epoch++;
      this.hold = null;
      this.played.clear();
      this.previousSource = null;
      this.sourceFloor = null;
      this.initializeSourcePosition();
      this.keepNativeHiddenUntilParked(this.openingNativeTime);
      this.range = null;
      this.failure = null;
      this.automaticRecoveryUsed = false;
    } else if (
      this.openingNativeTime !== undefined &&
      (mapChanged || configuration.retainCutTime)
    ) {
      this.hold = null;
      this.played.clear();
      this.initializeSourcePosition();
    } else if (oldHold && mapChanged) {
      const replacement = next.find((part) => part.freezeId === oldHold.segment.freezeId);
      if (replacement) oldHold.segment = replacement;
      else {
        const source = oldHold.segment.sourceStart;
        this.hold = null;
        this.commitSeek(source, sourceToReviewResult(source, next));
        return;
      }
    }
    if (this.range && !this.range.result) {
      const normalized = createReviewPlaybackRange(
        this.range.start,
        this.range.end,
        configuration.duration
      );
      if (!normalized || normalized.start !== this.range.start || normalized.end !== this.range.end)
        this.range = normalized;
      if (this.range && reviewPlaybackRangeStart(this.range, configuration.edits) === null)
        this.range = null;
      if (!this.range) this.pause();
    }
    const observation = this.observe();
    const openingTrim = observation && this.alignOpeningTrim(observation);
    if (this.nativeVisualPark) this.checkNativeVisualPark(observation);
    if (observation && !openingTrim && !this.hold) this.applySource(observation.time, false);
    this.publishStatus(timingChanged || sourceChanged);
    this.publishPosition();
  };

  pause = (): void => {
    if (this.disposed) return;
    this.pauseAt(this.readPosition());
  };

  /** Align the native original before restoring its gain on the still-running graph. */
  alignNativeOriginal: {
    (): boolean;
    (callbacks: ReviewTransportNativeAlignmentCallbacks): ReviewTransportNativeAlignmentResult;
  } = ((
    callbacks?: ReviewTransportNativeAlignmentCallbacks
  ): boolean | ReviewTransportNativeAlignmentResult => {
    if (this.nativePlay) this.nativePlay.holdResume = undefined;
    const observation = this.observe();
    const clock = this.readAudioClock();
    const reference = this.reference;
    if (!observation || !clock || !reference || reference.drain || this.mode !== 'playing')
      return callbacks ? 'failed' : false;
    const now = this.dependencies.now();
    if (this.nativeSuspended || this.nativeAlignment !== null) {
      const result = this.startNativeAlignment(observation, now, clock, callbacks);
      return callbacks ? result : result !== 'failed';
    }
    const revision = this.intentRevision;
    this.suspensionBlockedForPlay = true;
    this.tickReference(observation, now, clock, true);
    const ok = this.mode === 'playing' && this.current(revision, observation.sourceId);
    return callbacks ? (ok ? 'ready' : 'failed') : ok;
  }) as {
    (): boolean;
    (callbacks: ReviewTransportNativeAlignmentCallbacks): ReviewTransportNativeAlignmentResult;
  };

  /** Commands can stop at their single activation snapshot without sampling a second clock. */
  pauseAt = (position: ReviewTransportPosition): boolean => {
    if (this.disposed || position.epoch !== this.epoch || position.mapRevision !== this.mapRevision)
      return false;
    const referenced = this.reference !== null;
    const graphStopped = this.reference?.drain !== undefined;
    const hold =
      position.source?.kind === 'freeze'
        ? this.holds().find((part) => `freeze:${part.freezeId}` === position.source?.segmentId)
        : undefined;
    this.hold = hold
      ? {
          segment: hold,
          elapsed: Math.max(
            0,
            Math.min(
              hold.resultEnd - hold.resultStart,
              (position.resultTime ?? hold.resultStart) - hold.resultStart
            )
          ),
          started: null,
        }
      : null;
    this.sourceTime = this.clampSource(
      position.source?.sourceTime ?? position.media?.time ?? this.sourceTime
    );
    this.previousSource = this.sourceTime;
    if (position.resultTime !== null)
      for (const part of this.holds())
        if (part.resultEnd <= position.resultTime) this.played.add(part.freezeId!);
    if (hold) this.played.add(hold.freezeId!);
    this.keepNativeHiddenUntilParked(position.source?.mediaTime);
    this.nativeSuspended = false;
    this.suspensionBlockedForPlay = false;
    this.cancelNativeAlignment();
    this.reference = null;
    this.cancelWork('paused');
    this.desiredPlaying = false;
    this.mode = 'paused';
    if (!graphStopped) this.dependencies.audio.stop();
    this.dependencies.media.pause();
    if ((referenced || hold) && position.source)
      this.dependencies.media.seek(position.source.mediaTime);
    if (this.nativeVisualPark) this.checkNativeVisualPark(this.observe());
    this.publishStatus(true, position);
    this.publishPosition(position);
    return true;
  };

  play = async (): Promise<void> => {
    if (this.disposed || this.desiredPlaying || this.mode === 'preparing') return;
    if (this.recovery) {
      this.recovery.resume = true;
      return;
    }
    if (
      this.observe()?.errorCode === 3 ||
      (this.mode === 'failed' && this.failure?.kind === 'media' && this.failure.code === 3)
    ) {
      this.startRecovery(true);
      return;
    }
    const observation = this.observe();
    if (observation) this.alignOpeningTrim(observation);
    if (!this.hold) this.openingNativeTime = undefined;
    if (!this.hold && observation && observation.time >= this.configuration.duration) {
      this.seekSource(0, false);
      this.played.clear();
    }
    this.desiredPlaying = true;
    await this.startPlayback();
  };

  toggle = (): Promise<void> => {
    if (this.recovery) {
      this.recovery.resume = !this.recovery.resume;
      return Promise.resolve();
    }
    if (this.desiredPlaying || this.mode === 'preparing') {
      this.pause();
      return Promise.resolve();
    }
    return this.play();
  };

  seekSource = (requested: number, snap = true): void => {
    if (this.disposed || !Number.isFinite(requested)) return;
    const clamped = this.clampSource(requested);
    const boundaries = snap ? this.configuration.boundaries?.() : undefined;
    const source = reviewSourceSeekTarget(
      boundaries ? nearestReviewBoundary(clamped, boundaries) : clamped,
      this.segments
    );
    const result = sourceToReviewResult(source, this.segments);
    if (
      this.range &&
      (this.range.result
        ? result === null || result < this.range.result.start || result >= this.range.result.end
        : source < this.range.start || source >= this.range.end)
    )
      this.range = null;
    this.commitSeek(source, result);
  };

  seekResult = (requested: number): void => {
    if (this.disposed || !Number.isFinite(requested)) return;
    const time = Math.max(0, Math.min(this.resultDuration(), requested));
    const { part, source } = this.resolveResultSeek(time);
    if (
      this.range &&
      (this.range.result
        ? time < this.range.result.start || time >= this.range.result.end
        : source < this.range.start || source >= this.range.end)
    )
      this.range = null;
    this.commitSeek(
      source,
      time,
      part?.kind === 'freeze'
        ? { segment: part, elapsed: time - part.resultStart, started: null }
        : null
    );
  };

  setRange = (requested: ReviewPlaybackRange | null): void => {
    if (this.disposed) return;
    if (!requested) {
      if (!this.range) return;
      this.range = null;
      this.publishStatus();
      return;
    }
    if (requested.result) {
      const { start, end } = requested.result;
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        end > this.resultDuration() ||
        end - start < 0.05 - 1e-9
      )
        return;
      this.range = {
        start: this.sourceAtResult(start),
        end: this.sourceAtResult(end, true),
        result: { start, end },
      };
      this.seekResult(start);
      return;
    }
    const range = createReviewPlaybackRange(
      requested.start,
      requested.end,
      this.configuration.duration
    );
    if (!range) return;
    const start = reviewPlaybackRangeStart(range, this.configuration.edits);
    if (start === null) {
      this.dependencies.onInvalidRange?.();
      return;
    }
    this.range = range;
    this.seekSource(start, false);
    this.played.clear();
  };

  /** Called by the single lifecycle adapter's existing frame callback. */
  tick = (): void => {
    if (this.disposed || !this.desiredPlaying || this.mode !== 'playing') return;
    const observation = this.observe();
    if (!observation) return;
    const now = this.dependencies.now();
    const audioClock = this.readAudioClock();
    const restartedAudio = this.updateReference(observation, now, audioClock);
    if (!this.desiredPlaying || this.mode !== 'playing') return;
    if (this.reference) {
      // Restart can return original audio to native playback before this tick resumes the video.
      const currentClock =
        restartedAudio && audioClock?.ownsMappedOriginal
          ? { ...audioClock, ownsMappedOriginal: false }
          : audioClock;
      this.tickReference(observation, now, currentClock);
      return;
    }
    if (this.hold) {
      if (this.hold.started === null && !observation.seeking && observation.readyState >= 2)
        this.hold.started = now;
      const position = this.positionAt(observation, now);
      if (
        this.range?.result &&
        position.resultTime !== null &&
        position.resultTime >= this.range.result.end
      ) {
        this.restartRange();
        return;
      }
      if (
        this.holdElapsed(this.hold, now) >=
        this.hold.segment.resultEnd - this.hold.segment.resultStart
      ) {
        const completed = this.hold.segment;
        const next = this.holds().find(
          (part) => part.resultStart === completed.resultEnd && !this.played.has(part.freezeId!)
        );
        if (next) this.enterHold(next, 0, true);
        else {
          this.hold = null;
          this.sourceFloor = completed.sourceStart;
          this.sourceTime = completed.sourceStart;
          this.previousSource = completed.sourceStart;
          this.dependencies.media.seek(completed.sourceStart);
          if (completed.sourceStart >= this.configuration.duration) this.ended();
          else void this.resumeNative();
          this.publishStatus();
        }
      }
    } else if (!observation.paused && !observation.seeking) {
      const result = sourceToReviewResult(observation.time, this.segments);
      if (
        !this.configuration.retainCutTime &&
        this.range?.result &&
        result !== null &&
        (result < this.range.result.start - 1e-7 || result >= this.range.result.end)
      ) {
        this.restartRange();
        return;
      }
      if (this.previousSource !== null && observation.time < this.previousSource - 0.1)
        this.played.clear();
      const pending = this.pendingHold(observation.time);
      this.previousSource = observation.time;
      if (pending && (!this.range || pending.sourceStart < this.range.end))
        this.enterHold(pending, 0, true);
      else {
        const sample = this.applySource(observation.time, true);
        if (sample.looped) {
          this.restartRange();
          return;
        }
        if (sample.time >= this.configuration.duration) this.ended();
      }
    }
    this.publishPosition();
  };

  /** Native events confirm adapter state; they cannot directly set logical playing. */
  observeMedia = (
    event: 'play' | 'pause' | 'ended' | 'metadata' | 'ready' | 'seeked' | 'error'
  ): void => {
    if (this.disposed) return;
    const observation = this.observe();
    if (!observation) return;
    if (event === 'error') {
      if (observation.errorCode !== null) this.mediaError(observation.errorCode);
      return;
    }
    if (
      this.nativeVisualPark &&
      (event === 'metadata' || event === 'ready' || event === 'seeked' || event === 'play')
    ) {
      this.checkNativeVisualPark(observation);
      if (this.nativeVisualPark && event === 'seeked' && !this.recovery) return;
    }
    if (this.recovery) {
      if (event === 'metadata') {
        this.dependencies.media.seek(this.hold?.segment.frameTime ?? this.recovery.sourceTime);
        if (!this.hold) this.applySource(this.recovery.sourceTime, false);
        this.recovery.restored = true;
      }
      if (
        (event === 'ready' || event === 'seeked') &&
        this.recovery.restored &&
        !observation.seeking &&
        observation.readyState >= 3
      ) {
        const resume = this.recovery.resume;
        this.cancelRecovery();
        this.mode = 'paused';
        this.failure = null;
        this.publishStatus();
        if (resume) void this.play();
        else this.dependencies.onRecovered?.();
      }
      return;
    }
    if (
      (event === 'metadata' || event === 'ready' || event === 'seeked') &&
      this.alignOpeningTrim(observation)
    ) {
      this.publishPosition();
      return;
    }
    if (
      event === 'seeked' &&
      !observation.seeking &&
      observation.paused &&
      !this.desiredPlaying &&
      !this.hold &&
      (this.mode === 'paused' || this.mode === 'ended') &&
      Math.abs(this.clampSource(observation.time) - this.sourceTime) > NATIVE_RECEIPT_SECONDS
    ) {
      this.seekSource(observation.time, false);
      return;
    }
    if (this.nativeSuspended) {
      if (event === 'pause') {
        this.publishPosition();
        return;
      }
      if (event === 'play' && !observation.paused) {
        this.pauseNativeInput();
        this.publishPosition();
        return;
      }
    }
    if (
      this.nativeAlignment &&
      (event === 'seeked' || event === 'ready' || event === 'play' || event === 'pause')
    ) {
      if (event === 'pause' && !this.hold && this.nativePlay !== null) {
        this.publishPosition();
        return;
      }
      this.checkNativeAlignment(observation, this.dependencies.now(), this.readAudioClock());
      if (this.nativeAlignment && event === 'pause' && (this.hold || this.nativePlay !== null)) {
        this.publishPosition();
        return;
      }
    }
    if (this.reference?.drain && event === 'pause') {
      this.publishPosition();
      return;
    }
    if (event === 'ended' && this.reference) {
      this.publishPosition();
      return;
    }
    if (event === 'ended' && observation.ended && this.desiredPlaying) this.ended();
    else if (
      event === 'pause' &&
      observation.paused &&
      !observation.ended &&
      !this.hold &&
      this.mode === 'playing'
    )
      this.pause();
    else if (event === 'play' && !observation.paused && !this.desiredPlaying)
      this.dependencies.media.pause();
    else if (
      event === 'play' &&
      !observation.paused &&
      this.desiredPlaying &&
      this.mode === 'playing'
    )
      this.publishStatus();
    this.publishPosition();
  };

  fail = (failure: ReviewTransportFailure): void => {
    if (this.disposed) return;
    if (this.mode === 'preparing') this.lastPlayStartTerminalFailure = true;
    if (this.activePlayStart) {
      this.finishPlayStartAttempt(
        this.activePlayStart,
        'failed',
        failure.kind === 'audio' ? 'audio-failed' : 'native-play-failed'
      );
    }
    this.pause();
    this.failure = failure;
    this.mode = 'failed';
    this.publishStatus();
    this.dependencies.onFailure?.(failure);
  };

  /** Effect cleanup cancels work immediately; StrictMode can retain the same inactive instance. */
  deactivate = (): void => {
    if (this.disposed) return;
    const position = this.readPosition();
    this.nativeSuspended = false;
    this.suspensionBlockedForPlay = false;
    this.cancelNativeAlignment();
    this.nativeVisualPark = null;
    this.setNativeVisualGated(false);
    this.cancelWork('disposed');
    this.desiredPlaying = false;
    this.mode = 'paused';
    this.reference = null;
    this.dependencies.audio.stop();
    this.dependencies.media.pause();
    const status = this.snapshotStatus(position);
    if (!sameStatus(this.status, status)) this.status = status;
  };

  dispose = (): void => {
    if (this.disposed) return;
    this.deactivate();
    this.disposed = true;
    this.playStartObserver = null;
    this.visualStart?.lifetime.abort();
    this.visualStart = null;
    this.decodedSurface = null;
    this.positionListeners.clear();
    this.statusListeners.clear();
    this.nativeVisualGatedListeners.clear();
  };

  private observe() {
    const observation = this.dependencies.media.read();
    return observation?.sourceId === this.configuration.sourceId ? observation : null;
  }

  private initializeSourcePosition() {
    this.sourceTime = 0;
    this.openingNativeTime = undefined;
    if (this.configuration.retainCutTime || this.segments[0]?.kind !== 'cut') return;
    const { part, source } = this.resolveResultSeek(0);
    if (!part) return;
    this.sourceTime = source;
    this.openingNativeTime = part.kind === 'freeze' ? part.frameTime! : source;
    if (part.kind === 'freeze') {
      this.hold = { segment: part, elapsed: 0, started: null };
      this.played.add(part.freezeId!);
    }
  }

  private alignOpeningTrim(observation: ReviewTransportMediaObservation): boolean {
    const time = this.openingNativeTime;
    if (time === undefined) return false;
    if (observation.readyState < 1 || observation.seeking || observation.errorCode !== null)
      return true;
    this.openingNativeTime = undefined;
    if (observation.time !== time) this.dependencies.media.seek(time);
    if (!this.hold) this.applySource(this.sourceTime, false);
    return true;
  }

  private readAudioClock(): ReviewTransportAudioClock | null {
    if (this.configuration.silent || this.configuration.retainCutTime) return null;
    const time = this.dependencies.audio.readClock?.();
    return time && Number.isFinite(time.graphTime) ? time : null;
  }

  private referenceTime(now: number, audioClock: ReviewTransportAudioClock | null) {
    const reference = this.reference!;
    const elapsed =
      reference.kind === 'audio' && audioClock !== null && !this.audioInterrupted(now, audioClock)
        ? audioClock.graphTime - reference.clock
        : Math.max(0, now / 1000 - reference.monotonic);
    return reference.resultTime + elapsed;
  }

  private audioInterrupted(now: number, audioClock: ReviewTransportAudioClock) {
    const reference = this.reference!;
    return (
      audioClock.identity !== reference.identity ||
      audioClock.graphTime < reference.clock ||
      now / 1000 - reference.monotonic - (audioClock.graphTime - reference.clock) >
        NATIVE_DRIFT_SECONDS
    );
  }

  private updateReference(
    observation: ReviewTransportMediaObservation,
    now: number,
    audioClock: ReviewTransportAudioClock | null
  ): boolean {
    if (this.configuration.retainCutTime || (this.configuration.silent && !this.variableSpeed)) {
      this.reference = null;
      return false;
    }
    const reference = this.reference;
    if (!reference) {
      const position = this.positionAt(observation, now);
      if (audioClock !== null && position.resultTime !== null)
        this.reference = {
          kind: 'audio',
          resultTime: position.resultTime,
          clock: audioClock.graphTime,
          monotonic: now / 1000,
          identity: audioClock.identity,
          projection: this.newProjection(position.resultTime, audioClock),
        };
      return false;
    }
    const resultTime = this.referenceTime(now, audioClock);
    const resuming =
      audioClock !== null &&
      (reference.kind === 'monotonic' || this.audioInterrupted(now, audioClock));
    this.reference = {
      kind: audioClock === null ? 'monotonic' : 'audio',
      resultTime,
      clock: audioClock?.graphTime ?? now / 1000,
      monotonic: now / 1000,
      identity: audioClock?.identity ?? reference.identity,
      projection: reference.projection,
      drain: reference.drain,
    };
    if (audioClock && audioClock.identity !== reference.identity) {
      this.reference.projection = {
        ...reference.projection,
        offset: 0,
        pending: audioClock.outputTime === null,
      };
    }
    if (resuming && !reference.drain && resultTime < this.resultDuration()) {
      if (
        this.nativeSuspended &&
        this.startNativeAlignment(observation, now, audioClock) === 'failed'
      ) {
        this.fail({ kind: 'play' });
        return true;
      }
      if (this.nativeAlignment) {
        this.nativeAlignment.restartAudioOnReady = true;
        return true;
      }
      const position = this.positionAtResult(resultTime, observation);
      const nativePlay = this.nativePlay;
      const holdResume = nativePlay?.holdResume;
      if (holdResume) {
        nativePlay.holdResume = undefined;
        if (
          holdResume.kind === 'mapped' &&
          this.current(nativePlay.revision, nativePlay.sourceId)
        ) {
          const source = position.source;
          if (
            source?.kind === 'video' &&
            !outsidePlaybackRange(this.range, resultTime, source) &&
            Math.abs(observation.time - source.mediaTime) > NATIVE_RECEIPT_SECONDS
          )
            this.dependencies.media.seek(source.mediaTime);
        }
      }
      this.startReferenceAudio(position);
      return true;
    }
    return false;
  }

  private startReferenceAudio(position: ReviewTransportPosition) {
    try {
      this.dependencies.audio.start({ position, seekRevision: this.seekRevision });
    } catch {
      this.fail({ kind: 'audio' });
    }
  }

  private newProjection(start: number, clock: ReviewTransportAudioClock | null) {
    return { start, floor: start, offset: 0, pending: clock?.outputTime === null };
  }

  /** Calibration is derived from the one graph reference; reads never schedule or publish work. */
  private presentationTime(graphResult: number, clock: ReviewTransportAudioClock | null) {
    const reference = this.reference!;
    const projection = reference.projection;
    if (
      clock?.identity === reference.identity &&
      typeof clock.outputTime === 'number' &&
      Number.isFinite(clock.outputTime) &&
      clock.outputTime <= clock.graphTime
    ) {
      projection.offset = clock.outputTime - clock.graphTime;
      projection.pending = false;
    }
    const result = projection.pending ? projection.floor : graphResult + projection.offset;
    projection.floor = Math.max(projection.start, projection.floor, result);
    return projection.floor;
  }

  /** Pure projection calculation for diagnostics; never mutates projection state. */
  private peekPresentationTime(graphResult: number, clock: ReviewTransportAudioClock | null) {
    const reference = this.reference!;
    const projection = reference.projection;
    let offset = projection.offset;
    let pending = projection.pending;
    if (
      clock?.identity === reference.identity &&
      typeof clock.outputTime === 'number' &&
      Number.isFinite(clock.outputTime) &&
      clock.outputTime <= clock.graphTime
    ) {
      offset = clock.outputTime - clock.graphTime;
      pending = false;
    }
    const result = pending ? projection.floor : graphResult + offset;
    return {
      resultTime: Math.max(projection.start, projection.floor, result),
      pending,
    };
  }

  private positionAtResult(
    result: number,
    observation: ReviewTransportMediaObservation | null
  ): ReviewTransportPosition {
    const time = Math.max(0, Math.min(this.resultDuration(), result));
    let index = this.segments.findIndex(
      (part) => part.kind !== 'cut' && time >= part.resultStart && time < part.resultEnd
    );
    if (index < 0 && time === this.resultDuration())
      index = this.segments.findLastIndex((part) => part.kind !== 'cut');
    const part = this.segments[index];
    const sourceTime = part ? logicalSourceTime(part, time) : null;
    return {
      epoch: this.epoch,
      mapRevision: this.mapRevision,
      resultTime: time,
      source:
        !part || sourceTime === null
          ? null
          : {
              kind: part.kind === 'freeze' ? 'freeze' : 'video',
              sourceTime,
              mediaTime: part.kind === 'freeze' ? part.frameTime! : sourceTime,
              segmentId: part.kind === 'freeze' ? `freeze:${part.freezeId}` : `video:${index}`,
            },
      media: observation ? { sourceId: observation.sourceId, time: observation.time } : null,
    };
  }

  private tickReference(
    observation: ReviewTransportMediaObservation,
    now: number,
    audioClock: ReviewTransportAudioClock | null,
    alignNativeOriginal = false
  ) {
    const graphResult = this.referenceTime(now, audioClock);
    const position = this.positionAtResult(graphResult, observation);
    const result = position.resultTime!;
    const source = position.source;
    const drain = this.reference!.drain;
    if (drain) {
      this.drainReference(drain.boundary, drain.loop, graphResult, observation, audioClock);
      return;
    }
    for (const part of this.holds()) if (part.resultEnd <= result) this.played.add(part.freezeId!);
    if (this.range && outsidePlaybackRange(this.range, result, source)) {
      const end = this.range.result?.end ?? this.rangeResultEnd(this.range.end);
      if (result >= end) this.drainReference(end, true, graphResult, observation, audioClock);
      else this.restartRange();
      return;
    }
    if (result >= this.resultDuration()) {
      this.drainReference(this.resultDuration(), false, graphResult, observation, audioClock);
      return;
    }
    if (!source) return;
    const suspendNative =
      !alignNativeOriginal && this.canSuspendNative(observation, now, audioClock);
    if (this.nativeSuspended && !suspendNative) {
      this.startNativeAlignment(observation, now, audioClock);
      this.publishPosition(
        this.positionAtResult(this.presentationTime(graphResult, audioClock), observation)
      );
      return;
    }
    if (suspendNative) {
      this.nativeSuspended = true;
      this.setNativeVisualGated(true);
      if (!observation.paused || (this.nativePlay && !this.nativePlay.interruptedByPause))
        this.pauseNativeInput();
    }
    let alignment = this.nativeAlignment;
    if (
      alignment &&
      (!this.current(alignment.revision, alignment.sourceId) ||
        this.epoch !== alignment.epoch ||
        this.mapRevision !== alignment.mapRevision)
    ) {
      this.cancelNativeAlignment();
      alignment = null;
    }
    if (source.kind === 'freeze') {
      const segment = this.holds().find((part) => `freeze:${part.freezeId}` === source.segmentId)!;
      if (this.hold?.segment !== segment)
        this.enterHold(segment, result - segment.resultStart, true);
      if (alignment) {
        alignment.playRequest = null;
        alignment.playSettled = false;
      }
    } else {
      const leaving = this.hold;
      this.hold = null;
      let holdResume: HoldResumeCohort | undefined;
      if (!suspendNative) {
        const partIndex = this.segments.findIndex(
          (_item, index) => `video:${index}` === source.segmentId
        );
        const part = this.segments[partIndex]!;
        if (leaving && !alignNativeOriginal && !alignment)
          holdResume = this.createHoldResumeCohort(
            leaving,
            observation,
            audioClock,
            source,
            partIndex,
            part
          );
        const sameSegment =
          observation.time >= part.sourceStart && observation.time < part.sourceEnd;
        const tolerance = alignNativeOriginal ? NATIVE_RECEIPT_SECONDS : NATIVE_DRIFT_SECONDS;
        const shouldSeek =
          !holdResume &&
          (alignNativeOriginal || (!observation.seeking && !this.nativePlay)) &&
          (leaving || !sameSegment || Math.abs(observation.time - source.mediaTime) > tolerance);
        if (shouldSeek) {
          this.dependencies.media.seek(source.mediaTime);
          if (leaving && !alignNativeOriginal && !alignment)
            holdResume = this.createDryHoldResumeCohort(observation, audioClock, source, part);
        }
      }
      this.applySource(source.sourceTime, false, suspendNative);
      this.previousSource = source.sourceTime;
      if (!suspendNative && observation.paused && !observation.seeking) {
        void this.resumeNative(holdResume);
        if (alignment && alignment.playRequest !== this.nativePlay) {
          alignment.playRequest = this.nativePlay;
          alignment.playSettled = false;
        }
      }
      if (leaving) this.publishStatus();
    }
    const currentObservation = alignment ? (this.observe() ?? observation) : observation;
    if (alignment) this.checkNativeAlignment(currentObservation, now, audioClock);
    this.publishPosition(
      this.positionAtResult(this.presentationTime(graphResult, audioClock), currentObservation)
    );
  }

  private rangeResultEnd(source: number) {
    const part = this.segments.find(
      (segment) => source >= segment.sourceStart && source <= segment.sourceEnd
    );
    return part
      ? part.kind === 'cut' || part.kind === 'freeze'
        ? part.resultStart
        : reviewSegmentResultTime(part, source)
      : this.resultDuration();
  }

  /** Stop graph inputs once, then let the borrowed output clock finish the published interval. */
  private drainReference(
    boundary: number,
    loop: boolean,
    graphResult: number,
    observation: ReviewTransportMediaObservation,
    clock: ReviewTransportAudioClock | null
  ) {
    const output = this.presentationTime(graphResult, clock);
    if (output >= boundary - 1e-9) {
      this.reference!.projection.floor = Math.max(this.reference!.projection.floor, boundary);
      this.publishPosition(this.positionAtResult(boundary, observation));
      if (loop) this.restartRange();
      else this.ended();
      return;
    }
    if (!this.reference!.drain) {
      this.cancelNativeAlignment();
      this.reference!.drain = { boundary, loop };
      this.dependencies.audio.stop();
      this.pauseNativeInput();
    }
    this.publishPosition(this.positionAtResult(output, observation));
  }

  private positionAt(
    observation: ReviewTransportMediaObservation | null,
    now: number,
    audioClock: ReviewTransportAudioClock | null = null
  ): ReviewTransportPosition {
    if (this.reference && this.desiredPlaying)
      return this.positionAtResult(
        this.presentationTime(this.referenceTime(now, audioClock), audioClock),
        observation
      );
    const hold = this.hold;
    const source = this.clampSource(
      Math.max(
        this.sourceFloor ?? 0,
        this.recovery?.sourceTime ??
          (this.desiredPlaying ? observation?.time : undefined) ??
          this.sourceTime
      )
    );
    const pending = !hold && this.desiredPlaying ? this.pendingHold(source) : null;
    const segment = hold?.segment ?? pending;
    const media = observation ? { sourceId: observation.sourceId, time: observation.time } : null;
    if (segment)
      return {
        epoch: this.epoch,
        mapRevision: this.mapRevision,
        resultTime: segment.resultStart + (hold ? this.holdElapsed(hold, now) : 0),
        source: {
          kind: 'freeze',
          sourceTime: segment.sourceStart,
          mediaTime: segment.frameTime!,
          segmentId: `freeze:${segment.freezeId}`,
        },
        media,
      };
    const resultTime = sourceToReviewResult(source, this.segments);
    const index = this.segments.findIndex(
      (part) =>
        part.kind !== 'freeze' &&
        part.kind !== 'cut' &&
        ((source >= part.sourceStart && source < part.sourceEnd) ||
          (source === this.configuration.duration && source === part.sourceEnd))
    );
    return {
      epoch: this.epoch,
      mapRevision: this.mapRevision,
      resultTime,
      source:
        index < 0
          ? null
          : { kind: 'video', sourceTime: source, mediaTime: source, segmentId: `video:${index}` },
      media,
    };
  }

  private holdElapsed(hold: Hold, now: number) {
    return Math.min(
      hold.segment.resultEnd - hold.segment.resultStart,
      hold.elapsed + (hold.started === null ? 0 : Math.max(0, now - hold.started) / 1000)
    );
  }

  private holds() {
    return this.segments.filter((part) => part.kind === 'freeze');
  }
  private resultDuration() {
    return this.segments.at(-1)?.resultEnd ?? 0;
  }
  private clampSource(time: number) {
    return Math.max(0, Math.min(this.configuration.duration, time));
  }
  private pendingHold(source: number) {
    const from = this.previousSource ?? source;
    return this.holds().find(
      (part) =>
        !this.played.has(part.freezeId!) && part.sourceStart >= from && part.sourceStart <= source
    );
  }
  private sourceAtResult(time: number, end = false) {
    const part = this.segments.find(
      (segment) =>
        segment.kind !== 'cut' &&
        (end
          ? time > segment.resultStart && time <= segment.resultEnd
          : time >= segment.resultStart && time < segment.resultEnd)
    );
    return part ? logicalSourceTime(part, time) : this.configuration.duration;
  }

  private commitSeek(
    source: number,
    result: number | null,
    hold: Hold | null = null,
    navigation = true
  ) {
    const previous = this.readPosition();
    const changed =
      previous.resultTime !== result ||
      previous.source?.kind !== (hold ? 'freeze' : result === null ? undefined : 'video') ||
      (previous.source?.sourceTime ?? previous.media?.time) !== source;
    const recovery = this.recovery;
    const graphStopped = this.reference?.drain !== undefined;
    this.keepNativeHiddenUntilParked(hold?.segment.frameTime ?? source);
    this.nativeSuspended = false;
    this.suspensionBlockedForPlay = false;
    this.cancelNativeAlignment();
    this.reference = null;
    if (recovery) {
      if (this.mode === 'preparing') this.lastPlayStartTerminalFailure = true;
      if (this.activePlayStart)
        this.finishPlayStartAttempt(this.activePlayStart, 'aborted', 'seek');
      this.intentRevision++;
      this.preparation?.abort();
      this.preparation = null;
      recovery.sourceTime = source;
      recovery.resume = false;
    } else this.cancelWork('seek');
    if (!graphStopped) this.dependencies.audio.stop();
    this.desiredPlaying = false;
    this.mode = recovery ? 'recovering' : 'paused';
    this.failure = null;
    this.openingNativeTime = undefined;
    this.hold = hold;
    this.sourceFloor = null;
    this.sourceTime = source;
    this.previousSource = source;
    this.played = new Set(
      this.holds()
        .filter((part) =>
          hold ? part.resultStart <= hold.segment.resultStart : part.sourceStart <= source
        )
        .map((part) => part.freezeId!)
    );
    if (changed) this.epoch++;
    this.seekRevision++;
    if (navigation) this.navigationRevision++;
    this.dependencies.media.pause();
    if (!recovery || recovery.restored)
      this.dependencies.media.seek(hold ? hold.segment.frameTime! : source);
    if (!hold) this.applySource(source, false);
    if (this.nativeVisualPark) this.checkNativeVisualPark(this.observe());
    if (navigation) this.dependencies.onSeek?.(source);
    this.publishStatus();
    this.publishPosition();
  }

  private applySource(time: number, applyEdits: boolean, suppressSeek = false) {
    const sample = resolveReviewPlaybackSample({
      time,
      applyEdits,
      duration: this.configuration.duration,
      edits: this.configuration.edits,
      retainCutTime: !!this.configuration.retainCutTime,
      range: this.range?.result ? null : this.range,
    });
    this.sourceTime = this.clampSource(sample.time);
    if (!suppressSeek && sample.time !== time && !sample.looped)
      this.dependencies.media.seek(sample.time);
    const gain = originalAudioGainAt(
      this.configuration.original,
      sample.time,
      this.configuration.edits
    );
    this.dependencies.media.configure({
      rate: sample.rate,
      muted:
        !!this.configuration.silent ||
        sample.muted ||
        gain === 0 ||
        this.nativeSuspended ||
        this.nativeAlignment !== null,
      volume: Math.min(1, gain),
    });
    return sample;
  }

  private enterHold(segment: ReviewTimeSegment, elapsed: number, playing: boolean) {
    this.stageHold(segment, elapsed);
    this.desiredPlaying = playing;
    this.mode = playing ? 'playing' : 'paused';
    this.publishStatus();
    this.publishPosition();
  }

  /** A same-intent hold or drain can interrupt its own pending native Play. */
  private pauseNativeInput() {
    if (
      this.nativePlay?.revision === this.intentRevision &&
      this.nativePlay.sourceId === this.configuration.sourceId
    )
      this.nativePlay.interruptedByPause = true;
    this.dependencies.media.pause();
  }

  private stageHold(segment: ReviewTimeSegment, elapsed = 0) {
    this.hold = { segment, elapsed, started: null };
    this.played.add(segment.freezeId!);
    this.sourceTime = segment.sourceStart;
    if (this.nativeSuspended) {
      if (!this.observe()?.paused || (this.nativePlay && !this.nativePlay.interruptedByPause))
        this.pauseNativeInput();
      return;
    }
    this.pauseNativeInput();
    this.dependencies.media.seek(segment.frameTime!);
  }

  /** Refresh media positions before audio starts. A loop or end takes over this attempt. */
  private prepareNativePlaybackPosition(): boolean {
    if (this.hold) return true;
    const observation = this.observe();
    if (!observation) return true;
    const sample = this.applySource(observation.time, true);
    if (sample.looped) {
      this.restartRange();
      return false;
    }
    const pending = this.pendingHold(sample.time);
    this.previousSource = sample.time;
    if (pending) this.stageHold(pending);
    else if (sample.time >= this.configuration.duration) {
      this.ended();
      return false;
    }
    return true;
  }

  private prepareVisualOutput(request: ReviewTransportAudioRequest, interest: AbortSignal) {
    const owner = this.visualStart;
    if (!owner || this.configuration.silent) return;
    const signal = AbortSignal.any([interest, owner.lifetime.signal]);
    if (signal.aborted) return;
    let work: Promise<void> | undefined;
    try {
      work = owner.prepare(request, signal);
    } catch {
      return Promise.resolve(false);
    }
    if (!work) return;
    return new Promise<boolean>((resolve) => {
      const finish = (ready: boolean) => {
        signal.removeEventListener('abort', cancel);
        resolve(ready);
      };
      // A detached preview cannot hold transport; an interrupted intent is rejected below.
      const cancel = () => finish(true);
      signal.addEventListener('abort', cancel, { once: true });
      void work.then(
        () => finish(true),
        () => finish(signal.aborted)
      );
      if (signal.aborted) cancel();
    });
  }

  private playStartObserverActive(observer: ReviewTransportPlayStartObserver | null): boolean {
    if (!observer) return false;
    try {
      return observer.active();
    } catch {
      return false;
    }
  }

  private readPlayStartRecordingId(
    observer: ReviewTransportPlayStartObserver | null
  ): number | null | undefined {
    if (!observer?.recordingId) return undefined;
    try {
      return observer.recordingId();
    } catch {
      return null;
    }
  }

  private playStartAttemptMatchesObserver(attempt: ActivePlayStartAttempt): boolean {
    if (!this.playStartObserverActive(attempt.observer)) return false;
    if (attempt.recordingId === undefined) return true;
    return this.readPlayStartRecordingId(attempt.observer) === attempt.recordingId;
  }

  private beginPlayStartAttempt(
    revision: number,
    sourceId: string,
    cold: boolean,
    retry: boolean
  ): ActivePlayStartAttempt | null {
    const observer = this.playStartObserver;
    if (!this.playStartObserverActive(observer) || !observer) return null;
    const recordingId = this.readPlayStartRecordingId(observer);
    if (recordingId === null) return null;
    const initial = this.readPosition();
    const attempt: ActivePlayStartAttempt = {
      attemptId: ++this.nextPlayStartAttemptId,
      revision,
      sourceId,
      startedAt: this.dependencies.now(),
      seekRevision: this.seekRevision,
      mapRevision: initial.mapRevision,
      ...(initial.resultTime !== null && Number.isFinite(initial.resultTime)
        ? { startResultTime: initial.resultTime }
        : {}),
      cold,
      retry,
      observer,
      recordingId,
      settled: false,
    };
    this.activePlayStart = attempt;
    return attempt;
  }

  private canEmitPlayStart(
    attempt: ActivePlayStartAttempt | null
  ): attempt is ActivePlayStartAttempt {
    return (
      attempt !== null &&
      !attempt.settled &&
      !this.disposed &&
      this.activePlayStart === attempt &&
      this.current(attempt.revision, attempt.sourceId) &&
      this.playStartAttemptMatchesObserver(attempt)
    );
  }

  private emitPlayStart(
    attempt: ActivePlayStartAttempt | null,
    stage: PreviewPlayStartStage,
    details?: {
      durationMs?: number;
      outcome?: PreviewPlayStartOutcome;
      reason?: PreviewPlayStartReason;
      resultTime?: number;
    }
  ) {
    if (!this.canEmitPlayStart(attempt)) return;
    const resultTime = details?.resultTime ?? attempt.startResultTime;
    try {
      attempt.observer.record({
        attemptId: attempt.attemptId,
        stage,
        seekRevision: attempt.seekRevision,
        mapRevision: attempt.mapRevision,
        ...(resultTime !== undefined ? { resultTime } : {}),
        ...(details?.durationMs !== undefined ? { durationMs: details.durationMs } : {}),
        ...(details?.outcome !== undefined ? { outcome: details.outcome } : {}),
        ...(details?.reason !== undefined ? { reason: details.reason } : {}),
        cold: attempt.cold,
        retry: attempt.retry,
      });
    } catch {
      // Diagnostic observation never affects playback.
    }
  }

  private createPlayStartReporter(
    attempt: ActivePlayStartAttempt
  ): ReviewTransportPlayStartReporter {
    return (stage, details) => {
      this.emitPlayStart(attempt, stage, details);
    };
  }

  private finishPlayStartAttempt(
    attempt: ActivePlayStartAttempt | null,
    outcome: Extract<PreviewPlayStartOutcome, 'aborted' | 'refused' | 'failed'>,
    reason: PreviewPlayStartReason
  ) {
    this.lastPlayStartTerminalFailure = true;
    if (!attempt || attempt.settled) return;
    const active = this.activePlayStart === attempt;
    const canRecord = active && !this.disposed && this.playStartAttemptMatchesObserver(attempt);
    attempt.settled = true;
    if (active) this.activePlayStart = null;
    if (!canRecord) return;
    try {
      attempt.observer.record({
        attemptId: attempt.attemptId,
        stage: 'attempt-end',
        durationMs: Math.max(0, this.dependencies.now() - attempt.startedAt),
        seekRevision: attempt.seekRevision,
        mapRevision: attempt.mapRevision,
        ...(attempt.startResultTime !== undefined ? { resultTime: attempt.startResultTime } : {}),
        outcome,
        reason,
        cold: attempt.cold,
        retry: attempt.retry,
      });
    } catch {
      // Diagnostic observation never affects playback.
    }
  }

  private completePlayStartAttempt(
    attempt: ActivePlayStartAttempt | null,
    start: ReviewTransportPosition
  ) {
    this.lastPlayStartTerminalFailure = false;
    if (!attempt || attempt.settled) return;
    const resultTime =
      start.resultTime !== null && Number.isFinite(start.resultTime)
        ? start.resultTime
        : attempt.startResultTime;
    this.emitPlayStart(attempt, 'playing', {
      durationMs: Math.max(0, this.dependencies.now() - attempt.startedAt),
      outcome: 'ok',
      ...(resultTime !== undefined ? { resultTime } : {}),
    });
    attempt.settled = true;
    if (this.activePlayStart === attempt) this.activePlayStart = null;
  }

  private async startPlayback() {
    this.nativeSuspended = false;
    this.suspensionBlockedForPlay = false;
    this.cancelNativeAlignment();
    this.cancelWork('superseded');
    this.reference = null;
    this.desiredPlaying = true;
    const revision = this.intentRevision;
    const sourceId = this.configuration.sourceId;
    const cold = this.playStartSourceId !== sourceId;
    this.playStartSourceId = sourceId;
    const retry = this.lastPlayStartTerminalFailure;
    const controller = new AbortController();
    this.preparation = controller;
    this.mode = 'preparing';
    let failureKind: 'audio' | 'play' = 'audio';
    let failureReason: PreviewPlayStartReason = 'audio-failed';
    const attempt = this.beginPlayStartAttempt(revision, sourceId, cold, retry);
    if (attempt) this.emitPlayStart(attempt, 'play-request');
    try {
      if (!this.prepareNativePlaybackPosition()) {
        this.finishPlayStartAttempt(attempt, 'aborted', 'paused');
        return;
      }
      this.publishStatus();
      const initialPosition = this.readPosition();
      if (attempt) {
        attempt.seekRevision = this.seekRevision;
        attempt.mapRevision = initialPosition.mapRevision;
        attempt.startResultTime =
          initialPosition.resultTime !== null && Number.isFinite(initialPosition.resultTime)
            ? initialPosition.resultTime
            : undefined;
      }
      const reportPlayStartStage = attempt ? this.createPlayStartReporter(attempt) : undefined;
      const request: ReviewTransportAudioRequest = {
        position: initialPosition,
        seekRevision: this.seekRevision,
        ...(reportPlayStartStage ? { reportPlayStartStage } : {}),
      };
      const visualStartedAt = attempt ? this.dependencies.now() : 0;
      const rawVisual = this.prepareVisualOutput(request, controller.signal);
      let visual = rawVisual;
      if (attempt) {
        if (!rawVisual) {
          this.emitPlayStart(attempt, 'visual-prepare-end', {
            durationMs: 0,
            outcome: 'skipped',
            reason: 'not-required',
          });
        } else {
          visual = rawVisual.then((visualReady) => {
            this.emitPlayStart(attempt, 'visual-prepare-end', {
              durationMs: Math.max(0, this.dependencies.now() - visualStartedAt),
              outcome: visualReady ? 'ok' : 'failed',
              ...(visualReady ? {} : { reason: 'visual-failed' }),
            });
            return visualReady;
          });
        }
      }
      const audioStartedAt = attempt ? this.dependencies.now() : 0;
      if (attempt) {
        this.emitPlayStart(attempt, 'audio-prepare-start', {
          ...(this.configuration.silent ? { outcome: 'skipped', reason: 'silent' } : {}),
        });
      }
      const rawPreparation =
        this.configuration.silent || this.dependencies.audio.prepare(controller.signal, request);
      let preparation = rawPreparation;
      if (attempt) {
        if (typeof rawPreparation === 'boolean') {
          this.emitPlayStart(attempt, 'audio-prepare-end', {
            durationMs: Math.max(0, this.dependencies.now() - audioStartedAt),
            outcome: this.configuration.silent ? 'skipped' : rawPreparation ? 'ok' : 'refused',
            ...(this.configuration.silent
              ? { reason: 'silent' }
              : rawPreparation
                ? {}
                : { reason: 'audio-refused' }),
          });
        } else {
          preparation = rawPreparation.then(
            (ready) => {
              this.emitPlayStart(attempt, 'audio-prepare-end', {
                durationMs: Math.max(0, this.dependencies.now() - audioStartedAt),
                outcome: ready ? 'ok' : 'refused',
                ...(ready ? {} : { reason: 'audio-refused' }),
              });
              return ready;
            },
            (error) => {
              this.emitPlayStart(attempt, 'audio-prepare-end', {
                durationMs: Math.max(0, this.dependencies.now() - audioStartedAt),
                outcome: 'failed',
                reason: 'audio-failed',
              });
              throw error;
            }
          );
        }
      }
      const ready = typeof preparation === 'boolean' ? preparation : await preparation;
      if (!this.current(revision, sourceId)) return;
      if (!ready) {
        this.finishPlayStartAttempt(attempt, 'refused', 'audio-refused');
        controller.abort();
        this.preparation = null;
        this.desiredPlaying = false;
        this.mode = 'paused';
        this.publishStatus();
        return;
      }
      failureKind = 'play';
      failureReason = 'visual-failed';
      if (visual) {
        const visualReady = await visual;
        if (!this.current(revision, sourceId)) return;
        if (!visualReady) throw new Error('Visual playback preparation failed.');
      }
      failureReason = 'native-play-failed';
      if (this.hold) {
        if (attempt) {
          this.emitPlayStart(attempt, 'native-play-end', {
            durationMs: 0,
            outcome: 'skipped',
            reason: 'hold',
          });
        }
      } else {
        const nativeStartedAt = attempt ? this.dependencies.now() : 0;
        if (attempt) this.emitPlayStart(attempt, 'native-play-start');
        await this.resumeNative();
        if (!this.current(revision, sourceId)) return;
        if (attempt) {
          this.emitPlayStart(attempt, 'native-play-end', {
            durationMs: Math.max(0, this.dependencies.now() - nativeStartedAt),
            outcome: 'ok',
          });
        }
      }
      if (!this.current(revision, sourceId)) return;
      // Native play readiness can advance media, cross a cut or reach a hold.
      if (!this.prepareNativePlaybackPosition()) {
        this.finishPlayStartAttempt(attempt, 'aborted', 'paused');
        return;
      }
      this.preparation = null;
      if (this.hold) this.hold.started = null;
      const start = this.readPosition();
      failureKind = 'audio';
      failureReason = 'audio-failed';
      if (!this.configuration.silent) {
        if (attempt) this.emitPlayStart(attempt, 'audio-start');
        this.dependencies.audio.start({ position: start, seekRevision: this.seekRevision });
      }
      const audioClock = this.readAudioClock();
      // A constant native playbackRate cannot drive a ramp, even for a file with no audio.
      // Keep native alignment and surface handoff under their existing ownership checks.
      if (
        start.resultTime !== null &&
        (audioClock !== null || (this.variableSpeed && !this.configuration.retainCutTime))
      ) {
        const monotonic = this.dependencies.now() / 1000;
        this.reference = {
          kind: audioClock ? 'audio' : 'monotonic',
          resultTime: start.resultTime,
          clock: audioClock?.graphTime ?? monotonic,
          monotonic,
          identity: audioClock?.identity ?? null,
          projection: this.newProjection(start.resultTime, audioClock),
        };
      }
      this.mode = 'playing';
      this.failure = null;
      this.completePlayStartAttempt(attempt, start);
      this.publishStatus();
      this.dependencies.onRecovered?.();
    } catch {
      if (this.current(revision, sourceId)) {
        this.finishPlayStartAttempt(attempt, 'failed', failureReason);
        this.fail({ kind: failureKind });
      }
    }
  }

  private createHoldResumeCohort(
    leaving: Hold,
    observation: ReviewTransportMediaObservation,
    audioClock: ReviewTransportAudioClock | null,
    source: NonNullable<ReviewTransportPosition['source']>,
    partIndex: number,
    part: ReviewTimeSegment
  ): HoldResumeCohort | undefined {
    const reference = this.reference;
    const frameTime = leaving.segment.frameTime;
    const frameDuration = leaving.segment.frameDuration;
    const holdIndex = this.segments.indexOf(leaving.segment);
    if (
      !reference ||
      reference.kind !== 'audio' ||
      reference.drain ||
      reference.identity === null ||
      audioClock === null ||
      audioClock.identity !== reference.identity ||
      audioClock.ownsMappedOriginal !== true ||
      this.nativePlay !== null ||
      !observation.paused ||
      observation.seeking ||
      observation.ended ||
      observation.readyState < 3 ||
      typeof frameTime !== 'number' ||
      !Number.isFinite(frameTime) ||
      frameTime < 0 ||
      typeof frameDuration !== 'number' ||
      !Number.isFinite(frameDuration) ||
      frameDuration <= 0 ||
      holdIndex < 0 ||
      partIndex !== holdIndex + 1 ||
      part.kind !== 'keep' ||
      part.rate !== 1 ||
      part.resultStart !== leaving.segment.resultEnd ||
      part.sourceStart !== leaving.segment.sourceEnd ||
      Math.abs(observation.time - frameTime) > NATIVE_RECEIPT_SECONDS ||
      Math.abs(observation.time - source.mediaTime) > NATIVE_DRIFT_SECONDS ||
      source.mediaTime < frameTime - NATIVE_RECEIPT_SECONDS ||
      source.mediaTime >= frameTime + frameDuration ||
      part.sourceEnd <= frameTime + frameDuration ||
      this.configuration.duration <= frameTime + frameDuration
    )
      return undefined;
    return {
      kind: 'mapped',
      epoch: this.epoch,
      mapRevision: this.mapRevision,
      segmentId: source.segmentId,
      referenceIdentity: reference.identity,
      frameDuration,
    };
  }

  private createDryHoldResumeCohort(
    observation: ReviewTransportMediaObservation,
    audioClock: ReviewTransportAudioClock | null,
    source: NonNullable<ReviewTransportPosition['source']>,
    part: ReviewTimeSegment
  ): HoldResumeCohort | undefined {
    const reference = this.reference;
    if (
      !reference ||
      reference.kind !== 'audio' ||
      reference.drain ||
      reference.identity === null ||
      audioClock === null ||
      audioClock.identity !== reference.identity ||
      audioClock.ownsMappedOriginal === true ||
      this.nativePlay !== null ||
      !observation.paused ||
      observation.seeking ||
      observation.ended ||
      observation.errorCode !== null ||
      part.kind !== 'keep' ||
      part.rate !== 1
    )
      return undefined;
    return {
      kind: 'dry',
      epoch: this.epoch,
      mapRevision: this.mapRevision,
      segmentId: source.segmentId,
      referenceIdentity: reference.identity,
    };
  }

  private canSkipPostPlaySeek(
    request: NativePlayRequest,
    observation: ReviewTransportMediaObservation,
    now: number,
    audioClock: ReviewTransportAudioClock | null,
    source: NonNullable<ReviewTransportPosition['source']>
  ): boolean {
    const resume = request.holdResume;
    const reference = this.reference;
    if (
      !resume ||
      !reference ||
      request.interruptedByPause ||
      this.nativeAlignment !== null ||
      !this.current(request.revision, request.sourceId) ||
      this.hold !== null ||
      this.epoch !== resume.epoch ||
      this.mapRevision !== resume.mapRevision ||
      source.segmentId !== resume.segmentId ||
      reference.kind !== 'audio' ||
      reference.drain ||
      reference.identity !== resume.referenceIdentity ||
      audioClock === null ||
      audioClock.identity !== resume.referenceIdentity ||
      Boolean(audioClock.ownsMappedOriginal) !== (resume.kind === 'mapped') ||
      this.audioInterrupted(now, audioClock) ||
      observation.sourceId !== request.sourceId ||
      observation.errorCode !== null ||
      observation.paused ||
      observation.seeking ||
      observation.ended ||
      observation.readyState < 3
    )
      return false;
    const part = this.segments.find((_item, index) => `video:${index}` === source.segmentId);
    const maxDrift =
      resume.kind === 'mapped'
        ? Math.min(resume.frameDuration, NATIVE_DRIFT_SECONDS)
        : NATIVE_DRIFT_SECONDS;
    return (
      part !== undefined &&
      part.kind === 'keep' &&
      part.rate === 1 &&
      observation.time >= part.sourceStart &&
      observation.time < part.sourceEnd &&
      Math.abs(observation.time - source.mediaTime) <= maxDrift
    );
  }

  private resumeNative(holdResume?: HoldResumeCohort): Promise<void> {
    const revision = this.intentRevision;
    const sourceId = this.configuration.sourceId;
    if (this.nativePlay?.revision === revision && this.nativePlay.sourceId === sourceId)
      return this.nativePlay.promise;
    const request: NativePlayRequest = {
      revision,
      sourceId,
      promise: Promise.resolve(),
      interruptedByPause: false,
      holdResume,
    };
    this.nativePlay = request;
    request.promise = this.completeNativePlay(request);
    return request.promise;
  }

  private async completeNativePlay(request: NativePlayRequest) {
    const { revision, sourceId } = request;
    let failedAlignment: NativeAlignment | null = null;
    let settledPlay = false;
    try {
      await this.dependencies.media.play();
      if (!this.current(revision, sourceId)) {
        if (!this.desiredPlaying && this.observe()?.sourceId === sourceId)
          this.dependencies.media.pause();
        return;
      }
      // Resuming video after a hold must catch the already running audio once.
      // Keep the reference and audio graph; ordinary ticks retain their drift policy.
      if (this.reference?.drain || this.nativeSuspended) {
        this.dependencies.media.pause();
        return;
      }
      settledPlay = true;
      const observation = this.observe();
      if (this.reference && observation) {
        this.tickReference(observation, this.dependencies.now(), this.readAudioClock());
        if (
          !this.current(revision, sourceId) ||
          !this.reference ||
          this.reference.drain ||
          this.nativeSuspended
        )
          return;
        const now = this.dependencies.now();
        const audioClock = this.readAudioClock();
        const source = this.positionAtResult(
          this.referenceTime(now, audioClock),
          observation
        ).source;
        if (
          source?.kind === 'video' &&
          !this.canSkipPostPlaySeek(request, observation, now, audioClock, source) &&
          Math.abs(observation.time - source.mediaTime) > NATIVE_RECEIPT_SECONDS
        )
          this.dependencies.media.seek(source.mediaTime);
      }
    } catch (error) {
      const ownedInterruption =
        request.interruptedByPause && error instanceof DOMException && error.name === 'AbortError';
      if (this.current(revision, sourceId) && !ownedInterruption) {
        if (this.nativeAlignment?.playRequest === request) failedAlignment = this.nativeAlignment;
        else this.fail({ kind: 'play' });
      }
    } finally {
      if (this.nativePlay === request) this.nativePlay = null;
      if (failedAlignment) this.failNativeAlignment(failedAlignment);
      else if (settledPlay && this.nativeAlignment?.playRequest === request) {
        this.nativeAlignment.playSettled = true;
        const observation = this.observe();
        if (observation)
          this.checkNativeAlignment(observation, this.dependencies.now(), this.readAudioClock());
      }
    }
  }

  private canSuspendNative(
    observation: ReviewTransportMediaObservation,
    now: number,
    audioClock: ReviewTransportAudioClock | null
  ): boolean {
    const reference = this.reference;
    const surface = this.decodedSurface;
    const original = this.configuration.original;
    const independentAudio =
      original.muted || original.volume === 0
        ? audioClock?.nativeElementSilent === true
        : audioClock?.ownsMappedOriginal === true && audioClock.nativeDryMuted === true;
    return (
      !this.disposed &&
      this.desiredPlaying &&
      this.mode === 'playing' &&
      this.recovery === null &&
      !this.configuration.silent &&
      !this.configuration.retainCutTime &&
      !this.suspensionBlockedForPlay &&
      this.nativeAlignment === null &&
      this.nativeVisualPark === null &&
      reference !== null &&
      reference.kind === 'audio' &&
      !reference.drain &&
      reference.identity !== null &&
      audioClock !== null &&
      audioClock.identity === reference.identity &&
      !this.audioInterrupted(now, audioClock) &&
      independentAudio &&
      observation.sourceId === this.configuration.sourceId &&
      observation.errorCode === null &&
      surface !== null &&
      surface.sourceIdentity === this.configuration.sourceId &&
      surface.epoch === this.epoch &&
      surface.mapRevision === this.mapRevision
    );
  }

  private setNativeAlignment(next: NativeAlignment | null) {
    const previous = this.nativeAlignment;
    if (previous && previous !== next) previous.cancelDeadline();
    this.nativeAlignment = next;
    if (next) this.setNativeVisualGated(true);
  }

  private setNativeVisualGated(gated: boolean) {
    if (this.nativeVisualGated === gated) return;
    this.nativeVisualGated = gated;
    for (const listener of this.nativeVisualGatedListeners) listener();
  }

  private keepNativeHiddenUntilParked(time: number | undefined) {
    if (this.nativeVisualGated) this.nativeVisualPark = { time };
  }

  private checkNativeVisualPark(observation: ReviewTransportMediaObservation | null) {
    const park = this.nativeVisualPark;
    if (
      !park ||
      !observation ||
      observation.errorCode !== null ||
      observation.seeking ||
      observation.readyState < 2
    )
      return;
    const tolerance = observation.paused ? NATIVE_RECEIPT_SECONDS : NATIVE_DRIFT_SECONDS;
    if (park.time !== undefined && Math.abs(observation.time - park.time) > tolerance) return;
    this.nativeVisualPark = null;
    this.setNativeVisualGated(false);
  }

  private cancelNativeAlignment() {
    if (this.nativeAlignment) this.setNativeAlignment(null);
  }

  private fallbackFromSuspension() {
    this.suspensionBlockedForPlay = true;
    if (!this.desiredPlaying || this.mode !== 'playing' || !this.reference || this.reference.drain)
      return;
    const observation = this.observe();
    if (!observation) return;
    this.startNativeAlignment(observation, this.dependencies.now(), this.readAudioClock());
  }

  private startNativeAlignment(
    observation: ReviewTransportMediaObservation,
    now: number,
    audioClock: ReviewTransportAudioClock | null,
    callbacks?: ReviewTransportNativeAlignmentCallbacks
  ): ReviewTransportNativeAlignmentResult {
    this.nativeSuspended = false;
    this.suspensionBlockedForPlay = true;
    const revision = this.intentRevision;
    const epoch = this.epoch;
    const mapRevision = this.mapRevision;
    const sourceId = this.configuration.sourceId;
    const existing = this.nativeAlignment;
    if (
      existing &&
      existing.revision === revision &&
      existing.epoch === epoch &&
      existing.mapRevision === mapRevision &&
      existing.sourceId === sourceId
    ) {
      if (callbacks) existing.callbacks.push(callbacks);
      if (this.isNativeAligned(existing, observation, now, audioClock)) {
        if (callbacks) {
          const index = existing.callbacks.indexOf(callbacks);
          if (index >= 0) existing.callbacks.splice(index, 1);
        }
        this.completeNativeAlignment(existing, observation);
        return 'ready';
      }
      return 'pending';
    }
    this.cancelNativeAlignment();
    if (!this.reference || this.reference.drain || this.mode !== 'playing') return 'failed';
    const graphResult = this.referenceTime(now, audioClock);
    const position = this.positionAtResult(graphResult, observation);
    const source = position.source;
    if (!source) return 'failed';
    const alignment: NativeAlignment = {
      revision,
      epoch,
      mapRevision,
      sourceId,
      cancelDeadline: () => {},
      callbacks: [],
      playSettled: false,
      playRequest: null,
      restartAudioOnReady: false,
    };
    alignment.cancelDeadline = this.dependencies.schedule(NATIVE_ALIGNMENT_TIMEOUT_MS, () => {
      if (this.nativeAlignment === alignment) this.failNativeAlignment(alignment);
    });
    this.setNativeAlignment(alignment);
    if (source.kind === 'freeze') {
      const segment = this.holds().find((part) => `freeze:${part.freezeId}` === source.segmentId)!;
      if (this.hold?.segment !== segment)
        this.enterHold(segment, position.resultTime! - segment.resultStart, true);
      else {
        if (!observation.paused || this.nativePlay !== null) this.pauseNativeInput();
        if (Math.abs(observation.time - segment.frameTime!) > NATIVE_RECEIPT_SECONDS)
          this.dependencies.media.seek(segment.frameTime!);
      }
    } else {
      const leavingHold = this.hold !== null;
      this.hold = null;
      if (Math.abs(observation.time - source.mediaTime) > NATIVE_RECEIPT_SECONDS)
        this.dependencies.media.seek(source.mediaTime);
      this.applySource(source.sourceTime, false);
      this.previousSource = source.sourceTime;
      void this.resumeNative();
      alignment.playRequest = this.nativePlay;
      alignment.playSettled = false;
      if (leavingHold) this.publishStatus();
    }
    const after = this.observe() ?? observation;
    if (
      this.nativeAlignment === alignment &&
      this.isNativeAligned(alignment, after, now, audioClock)
    ) {
      this.completeNativeAlignment(alignment, after);
      return 'ready';
    }
    if (this.nativeAlignment === alignment && callbacks) alignment.callbacks.push(callbacks);
    return this.nativeAlignment === alignment ? 'pending' : 'failed';
  }

  private isNativeAligned(
    alignment: NativeAlignment,
    observation: ReviewTransportMediaObservation,
    now: number,
    audioClock: ReviewTransportAudioClock | null
  ): boolean {
    if (
      !this.current(alignment.revision, alignment.sourceId) ||
      this.epoch !== alignment.epoch ||
      this.mapRevision !== alignment.mapRevision ||
      this.mode !== 'playing' ||
      !this.reference ||
      this.reference.drain ||
      observation.sourceId !== alignment.sourceId ||
      observation.errorCode !== null ||
      observation.seeking ||
      observation.readyState < 2
    )
      return false;
    const position = this.positionAtResult(this.referenceTime(now, audioClock), observation);
    const source = position.source;
    if (!source) return false;
    if (source.kind === 'freeze')
      return (
        observation.paused &&
        Math.abs(observation.time - source.mediaTime) <= NATIVE_RECEIPT_SECONDS
      );
    const part = this.segments.find((_item, index) => `video:${index}` === source.segmentId);
    return (
      !observation.paused &&
      !observation.ended &&
      this.nativePlay === null &&
      alignment.playSettled &&
      part !== undefined &&
      observation.time >= part.sourceStart - NATIVE_RECEIPT_SECONDS &&
      observation.time <= part.sourceEnd + NATIVE_RECEIPT_SECONDS &&
      Math.abs(observation.time - source.mediaTime) <= NATIVE_DRIFT_SECONDS
    );
  }

  private checkNativeAlignment(
    observation: ReviewTransportMediaObservation,
    now: number,
    audioClock: ReviewTransportAudioClock | null
  ) {
    const alignment = this.nativeAlignment;
    if (!alignment) return;
    if (
      !this.current(alignment.revision, alignment.sourceId) ||
      this.epoch !== alignment.epoch ||
      this.mapRevision !== alignment.mapRevision ||
      this.mode !== 'playing' ||
      !this.reference ||
      this.reference.drain
    ) {
      this.cancelNativeAlignment();
      return;
    }
    const position = this.positionAtResult(this.referenceTime(now, audioClock), observation);
    const source = position.source;
    if (source?.kind === 'freeze') {
      if (!observation.paused) {
        this.pauseNativeInput();
        return;
      }
      if (
        !observation.seeking &&
        Math.abs(observation.time - source.mediaTime) > NATIVE_RECEIPT_SECONDS
      ) {
        this.dependencies.media.seek(source.mediaTime);
        return;
      }
    }
    if (this.isNativeAligned(alignment, observation, now, audioClock))
      this.completeNativeAlignment(alignment, observation);
  }

  private completeNativeAlignment(
    alignment: NativeAlignment,
    aligned: ReviewTransportMediaObservation
  ) {
    if (this.nativeAlignment !== alignment) return;
    const callbacks = alignment.callbacks.splice(0);
    this.setNativeAlignment(null);
    if (!this.hold) this.applySource(aligned.time, false, true);
    this.setNativeVisualGated(false);
    const current = () =>
      this.current(alignment.revision, alignment.sourceId) &&
      this.epoch === alignment.epoch &&
      this.mapRevision === alignment.mapRevision;
    for (const callback of callbacks) {
      if (!current()) return;
      callback.onAligned();
    }
    if (!alignment.restartAudioOnReady || !current() || !this.reference || this.reference.drain)
      return;
    const observation = this.observe();
    if (!observation) return;
    const result = this.referenceTime(this.dependencies.now(), this.readAudioClock());
    this.startReferenceAudio(this.positionAtResult(result, observation));
  }

  private failNativeAlignment(alignment: NativeAlignment) {
    if (this.nativeAlignment !== alignment) return;
    const callbacks = alignment.callbacks.splice(0);
    this.setNativeAlignment(null);
    for (const callback of callbacks) {
      if (
        this.disposed ||
        this.epoch !== alignment.epoch ||
        this.mapRevision !== alignment.mapRevision ||
        this.intentRevision !== alignment.revision
      )
        break;
      callback.onFailed();
    }
    if (this.current(alignment.revision, alignment.sourceId)) this.fail({ kind: 'play' });
  }

  private resolveResultSeek(time: number) {
    const part = this.segments.find(
      (segment) => segment.kind !== 'cut' && time >= segment.resultStart && time < segment.resultEnd
    );
    const source = part ? logicalSourceTime(part, time) : this.configuration.duration;
    return { part, source };
  }

  private restartRange() {
    const range = this.range;
    if (!range) return;
    if (range.result) {
      const time = range.result.start;
      const { part, source } = this.resolveResultSeek(time);
      this.commitSeek(
        source,
        time,
        part?.kind === 'freeze'
          ? { segment: part, elapsed: time - part.resultStart, started: null }
          : null,
        false
      );
    } else {
      const source = reviewPlaybackRangeStart(range, this.configuration.edits) ?? range.start;
      this.commitSeek(source, sourceToReviewResult(source, this.segments), null, false);
    }
    this.range = range;
    this.played = new Set(this.hold ? [this.hold.segment.freezeId!] : []);
    void this.play();
  }

  private ended() {
    if (!this.configuration.retainCutTime && this.range) {
      this.restartRange();
      return;
    }
    const hold = this.holds().find(
      (part) => part.sourceStart === this.configuration.duration && !this.played.has(part.freezeId!)
    );
    if (hold) {
      this.enterHold(hold, 0, true);
      return;
    }
    this.pause();
    this.mode = 'ended';
    this.publishStatus();
  }

  private mediaError(code: number | null) {
    if (code === 3 && !this.automaticRecoveryUsed && !this.recovery) {
      this.automaticRecoveryUsed = true;
      this.startRecovery(this.desiredPlaying);
    } else this.fail({ kind: 'media', code });
  }

  private startRecovery(resume: boolean) {
    const position = this.readPosition();
    const source = position.source?.sourceTime ?? position.media?.time ?? this.sourceTime;
    this.pause();
    this.mode = 'recovering';
    this.dependencies.media.recoveryMode(true);
    const transaction: Recovery = {
      sourceTime: source,
      resume,
      restored: false,
      cancelReload() {},
      cancelDeadline() {},
    };
    this.recovery = transaction;
    const current = () => !this.disposed && this.recovery === transaction;
    transaction.cancelReload = this.dependencies.schedule(500, () => {
      if (!current()) return;
      try {
        this.dependencies.media.reload();
      } catch {
        this.fail({ kind: 'media', code: 3 });
      }
    });
    transaction.cancelDeadline = this.dependencies.schedule(10000, () => {
      if (current()) this.fail({ kind: 'media', code: 3 });
    });
    this.publishStatus();
  }

  private cancelRecovery() {
    if (!this.recovery) return;
    this.recovery.cancelReload();
    this.recovery.cancelDeadline();
    this.recovery = null;
    this.dependencies.media.recoveryMode(false);
  }

  private cancelWork(abortReason: PreviewPlayStartReason = 'superseded') {
    if (this.mode === 'preparing') this.lastPlayStartTerminalFailure = true;
    if (this.activePlayStart)
      this.finishPlayStartAttempt(this.activePlayStart, 'aborted', abortReason);
    this.intentRevision++;
    this.preparation?.abort();
    this.preparation = null;
    this.nativePlay = null;
    this.cancelRecovery();
  }

  private current(revision: number, sourceId: string) {
    return (
      !this.disposed &&
      revision === this.intentRevision &&
      sourceId === this.configuration.sourceId &&
      this.desiredPlaying
    );
  }

  private snapshotStatus(position = this.readPosition()): ReviewTransportStatus {
    return {
      mode: this.mode,
      playing: this.mode === 'playing',
      range: this.range,
      seekRevision: this.seekRevision,
      navigationRevision: this.navigationRevision,
      position,
      failure: this.failure,
    };
  }

  private publishStatus(capturePosition = true, position?: ReviewTransportPosition) {
    if (this.disposed) return;
    const next = this.snapshotStatus(
      position ?? (capturePosition ? this.readPosition() : this.status.position)
    );
    if (sameStatus(this.status, next)) return;
    this.status = next;
    for (const listener of this.statusListeners) listener();
  }

  private publishPosition(position = this.readPosition()) {
    if (this.disposed) return;
    if (position.epoch !== this.epoch || position.mapRevision !== this.mapRevision) return;
    for (const listener of this.positionListeners) listener(position);
  }
}

/** A hold's playhead stays at the insertion. Only its decoded sample uses frameTime. */
function logicalSourceTime(segment: ReviewTimeSegment, time: number) {
  return segment.kind === 'freeze' ? segment.sourceStart : reviewSegmentSourceTime(segment, time);
}

function sameSegments(left: readonly ReviewTimeSegment[], right: readonly ReviewTimeSegment[]) {
  return (
    left.length === right.length &&
    left.every((part, index) => {
      const other = right[index]!;
      return (
        part.kind === other.kind &&
        part.sourceStart === other.sourceStart &&
        part.sourceEnd === other.sourceEnd &&
        part.resultStart === other.resultStart &&
        part.resultEnd === other.resultEnd &&
        part.rate === other.rate &&
        sameReviewValue(part.ramp, other.ramp) &&
        part.freezeId === other.freezeId &&
        part.frameTime === other.frameTime &&
        part.frameDuration === other.frameDuration
      );
    })
  );
}

function sameStatus(left: ReviewTransportStatus, right: ReviewTransportStatus) {
  return (
    left.mode === right.mode &&
    left.range === right.range &&
    left.seekRevision === right.seekRevision &&
    left.navigationRevision === right.navigationRevision &&
    left.failure === right.failure &&
    left.position.epoch === right.position.epoch &&
    left.position.mapRevision === right.position.mapRevision &&
    left.position.resultTime === right.position.resultTime &&
    left.position.source?.kind === right.position.source?.kind &&
    left.position.source?.sourceTime === right.position.source?.sourceTime
  );
}
