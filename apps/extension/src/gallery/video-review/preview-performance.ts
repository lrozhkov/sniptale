import type {
  PreviewRendererStatus,
  VideoPreviewRenderer,
} from '../../features/video/preview/preferences';
import type {
  PreviewGlTransitionFixedSide,
  PreviewGlTransitionPrepare,
  PreviewGpuBarrier,
  PreviewGpuBarrierGate,
  PreviewGpuBarrierOutcome,
  PreviewGpuDeviceWorkStatus,
  PreviewGpuFenceState,
  PreviewGpuPresentationMode,
  PreviewGpuTransferKind,
  PreviewPerformanceObserver,
  PreviewPerformanceOutcome,
  PreviewPerformancePhase,
} from '../../workflows/video/preview-performance-observation';

const phases = [
  'request',
  'prepare',
  'capture',
  'sourceReadWait',
  'sourceAcquire',
  'inputs',
  'admission',
  'render',
  'ready',
  'publish',
  'gpuSetup',
  'gpuCompletion',
  'gpuEncode',
  'gpuFence',
  'gpuValidation',
  'gpuSharedInputs',
  'gpuHandoff',
  'annotationFrame',
  'annotationModel',
] as const satisfies readonly PreviewPerformancePhase[];

const samplingIntervalMs = 1000;
const gpuWorkIntervalMs = 250;
const recordingLimits = {
  durationMs: 2 * 60 * 60 * 1000,
  samples: 7200,
  events: 4096,
  gpuFrames: 4096,
};

type PreviewDiagnosticLimits = {
  durationMs: number;
  samples: number;
  events: number;
  gpuFrames?: number;
};

export type PreviewGpuAdmissionMode = 'dual' | 'probing' | 'single';
export type PreviewGpuAdmissionReason =
  | 'pressure'
  | 'confirmed'
  | 'rejected'
  | 'timeout'
  | 'reverted'
  | 'transport'
  | 'invalidate'
  | 'renderer'
  | 'update'
  | 'dispose';
export type PreviewGpuAdmissionTransition = {
  from: PreviewGpuAdmissionMode;
  mode: PreviewGpuAdmissionMode;
  reason: PreviewGpuAdmissionReason;
  readyFrames?: number;
  resultTime?: number;
  epoch?: number;
  mapRevision?: number;
  seekRevision?: number;
  baselineSamples?: number;
  baselineIntervalMs?: number;
  probeSamples?: number;
  probeIntervalMs?: number;
  cadenceExperimentSkipReason?: PreviewCadenceExperimentSkipReason;
};

type PreviewCadenceExperimentActivation = 'query' | 'build-env' | 'none';
type PreviewCadenceExperimentDisabledReason =
  | 'non-e2e-build'
  | 'query-disabled'
  | 'non-direct-presentation'
  | 'not-enabled';
export type PreviewCadenceExperimentSkipReason =
  | PreviewCadenceExperimentDisabledReason
  | 'already-active'
  | 'not-playing'
  | 'recorder-inactive'
  | 'no-position'
  | 'already-completed';
type PreviewCadenceExperimentStatus = {
  armed: boolean;
  activation: PreviewCadenceExperimentActivation;
  directPresentation: boolean;
  disabledReason?: PreviewCadenceExperimentDisabledReason;
};
type PreviewCadenceExperimentStageId = 'prep30-show30' | 'prep60-show30' | 'prep60-show60';
type PreviewCadenceExperimentPhase = 'start' | 'switch' | 'complete' | 'incomplete' | 'skipped';
type PreviewCadenceExperimentReason =
  | 'sustained-degradation'
  | 'stage-complete'
  | 'completed'
  | 'playback-ended'
  | 'transport-changed'
  | 'scene-changed'
  | 'renderer-changed'
  | 'invalidated'
  | 'recording-stopped'
  | 'disposed'
  | PreviewCadenceExperimentSkipReason;
type PreviewCadenceExperimentInvalidReason =
  | 'working-raster-changed'
  | 'published-raster-changed'
  | 'gpu-admission-mode-changed'
  | 'renderer-changed'
  | 'generation-changed'
  | 'transport-changed'
  | 'incomplete';
type PreviewCadenceExperimentStageSummary = {
  stage: PreviewCadenceExperimentStageId;
  prepFps: number;
  displayFps: number;
  startedAtMs: number;
  endedAtMs: number;
  elapsedMs: number;
  startResultTime?: number;
  endResultTime?: number;
  admittedFrames: number;
  submittedGpuFrames: number;
  renderedFrames: number;
  publishedFrames: number;
  actualFps: number;
  schedulerTicks: number;
  readyEmptyTicks: number;
  minReadyFrames?: number;
  peakReadyFrames: number;
  rendererOrdinals: readonly number[];
  workingSizes: readonly (readonly [number, number])[];
  publishedSizes: readonly (readonly [number, number])[];
  gpuAdmissionModes: readonly PreviewGpuAdmissionMode[];
  generations: readonly number[];
  controlConditionsChanged: boolean;
  invalidReasons: readonly PreviewCadenceExperimentInvalidReason[];
};
type PreviewCadenceExperimentTransition = {
  experimentId?: number;
  phase: PreviewCadenceExperimentPhase;
  stage?: PreviewCadenceExperimentStageId;
  previousStage?: PreviewCadenceExperimentStageId;
  previousPrepFps?: number;
  previousDisplayFps?: number;
  prepFps?: number;
  displayFps?: number;
  reason?: PreviewCadenceExperimentReason;
  generation?: number;
  epoch?: number;
  mapRevision?: number;
  seekRevision?: number;
  resultTime?: number;
  readyFrames?: number;
  gpuAdmissionMode?: PreviewGpuAdmissionMode;
  baselineSamples?: number;
  baselineIntervalMs?: number;
  stageSummary?: PreviewCadenceExperimentStageSummary;
  stages?: readonly PreviewCadenceExperimentStageSummary[];
  comparisonValid?: boolean;
  controlConditionsChanged?: boolean;
  invalidReasons?: readonly PreviewCadenceExperimentInvalidReason[];
};

/** Fixed metrics only. Project identities and authored content do not enter this receiver. */
type PreviewPerformanceContext = {
  requestedRenderer?: VideoPreviewRenderer;
  backend?: PreviewRendererStatus['backend'];
  fallback?: PreviewRendererStatus['fallback'] | null;
  route?: 'decoded' | 'compatibility' | 'retained-range' | 'native';
  sourceKind?: 'video' | 'freeze';
  sourceReady?: boolean;
  targetFPS?: number;
  preparationFPS?: number;
  displayFPS?: number;
  cadenceExperimentStage?: PreviewCadenceExperimentStageId;
  cadenceExperimentArmed?: boolean;
  cadenceExperimentActivation?: PreviewCadenceExperimentActivation;
  cadenceExperimentDisabledReason?: PreviewCadenceExperimentDisabledReason;
  width?: number;
  height?: number;
  targetWidth?: number;
  targetHeight?: number;
  resultTime?: number;
  sourceTime?: number;
  acceptedResultTime?: number;
  acceptedSourceTime?: number;
  readyFrames?: number;
  gpuAdmissionMode?: PreviewGpuAdmissionMode;
  phase?: 'inactive' | 'pending' | 'ready' | 'failed';
  longTaskSupported?: boolean;
  seekRevision?: number;
  timelineRangeStart?: number;
  timelineRangeEnd?: number;
};

type Counts = {
  completed: number;
  discarded: number;
  aborted: number;
  failed: number;
  totalMs: number;
  maxMs: number;
};
type PhaseSample = Counts & { inFlight: number; inFlightMaxMs: number };
type PhaseSamples = Record<PreviewPerformancePhase, PhaseSample>;
type Measurement = { count: number; totalMs: number; maxMs: number };
type GpuWorkSample = Measurement & { requested: number; unavailable: number };
type GpuTransferSample = {
  uploads: number;
  uploadBytes: number;
  textures: number;
  textureBytes: number;
};
type GlTransitionSample = {
  preparedHit: number;
  onDemandReuse: number;
  noReuse: number;
  prepareSucceeded: number;
  prepareSkipped: number;
  workingWidth?: number;
  workingHeight?: number;
};

interface PreviewGpuBarrierFrame {
  gate: PreviewGpuBarrierGate;
  fenceMs: number;
  validationMs: number;
  priorOutstanding: number;
  pendingQualityReadbacks?: number;
  pendingPreparations?: number;
  pendingMaterials?: number;
  pendingPresentations?: number;
  fenceOutcome: PreviewGpuBarrierOutcome;
  validationOutcome: PreviewGpuBarrierOutcome;
  deviceWork: PreviewGpuDeviceWorkStatus;
  deviceWorkMs?: number;
}

interface PreviewGpuBarrierTimedFrame extends PreviewGpuBarrierFrame {
  submittedAtMs: number;
  settledAtMs: number;
}

interface PreviewGpuBarriersSample {
  frames: number;
  fenceGated: number;
  validationGated: number;
  bothGated: number;
  withPriorOutstanding: number;
  maxPriorOutstanding: number;
  withPendingQualityReadbacks?: number;
  maxPendingQualityReadbacks?: number;
  worstOverall?: PreviewGpuBarrierFrame;
  worstFence?: PreviewGpuBarrierFrame;
  worstValidation?: PreviewGpuBarrierFrame;
  worstDeviceWork?: PreviewGpuBarrierFrame;
  firstSlowFence?: PreviewGpuBarrierTimedFrame;
  priorSettledBeforeFirstSlowFence?: PreviewGpuBarrierTimedFrame;
}

const barrierTieEpsilonMs = 1;

function classifyBarrierGate(fenceMs: number, validationMs: number): PreviewGpuBarrierGate {
  if (Math.abs(fenceMs - validationMs) <= barrierTieEpsilonMs) return 'both';
  return fenceMs > validationMs ? 'fence' : 'validation';
}

function cloneBarrierFrame(
  frame: PreviewGpuBarrierFrame | undefined
): PreviewGpuBarrierFrame | undefined {
  return frame ? { ...frame } : undefined;
}

function cloneTimedBarrierFrame(
  frame: PreviewGpuBarrierTimedFrame | undefined
): PreviewGpuBarrierTimedFrame | undefined {
  return frame ? { ...frame } : undefined;
}

function snapshotGpuBarriers(
  value: PreviewGpuBarriersSample | undefined
): PreviewGpuBarriersSample | undefined {
  if (!value) return undefined;
  const worstOverall = cloneBarrierFrame(value.worstOverall);
  const worstFence = cloneBarrierFrame(value.worstFence);
  const worstValidation = cloneBarrierFrame(value.worstValidation);
  const worstDeviceWork = cloneBarrierFrame(value.worstDeviceWork);
  const firstSlowFence = cloneTimedBarrierFrame(value.firstSlowFence);
  const priorSettledBeforeFirstSlowFence = cloneTimedBarrierFrame(
    value.priorSettledBeforeFirstSlowFence
  );
  return {
    frames: value.frames,
    fenceGated: value.fenceGated,
    validationGated: value.validationGated,
    bothGated: value.bothGated,
    withPriorOutstanding: value.withPriorOutstanding,
    maxPriorOutstanding: value.maxPriorOutstanding,
    ...(value.withPendingQualityReadbacks !== undefined
      ? { withPendingQualityReadbacks: value.withPendingQualityReadbacks }
      : {}),
    ...(value.maxPendingQualityReadbacks !== undefined
      ? { maxPendingQualityReadbacks: value.maxPendingQualityReadbacks }
      : {}),
    ...(worstOverall ? { worstOverall } : {}),
    ...(worstFence ? { worstFence } : {}),
    ...(worstValidation ? { worstValidation } : {}),
    ...(worstDeviceWork ? { worstDeviceWork } : {}),
    ...(firstSlowFence ? { firstSlowFence } : {}),
    ...(priorSettledBeforeFirstSlowFence ? { priorSettledBeforeFirstSlowFence } : {}),
  };
}

type PreviewPerformanceClockKind = 'audio' | 'monotonic' | 'native' | 'none';
type PreviewPerformanceClockReason =
  | 'none'
  | 'projection-pending'
  | 'audio-interrupted'
  | 'native-suspended';

/** Fixed read-only transport clock observation; contains no IDs or epoch timestamps. */
export interface PreviewPerformanceClockObservation {
  readonly referenceKind: PreviewPerformanceClockKind;
  readonly reason?: PreviewPerformanceClockReason;
  readonly epoch?: number;
  readonly mapRevision?: number;
  readonly seekRevision?: number;
  readonly resultTime?: number;
  readonly graphTime?: number;
  readonly outputTime?: number;
  readonly nativeMediaTime?: number;
}

interface PreviewPerformanceClockSample {
  referenceKind: PreviewPerformanceClockKind;
  reason?: PreviewPerformanceClockReason;
  comparable: boolean;
  epoch?: number;
  mapRevision?: number;
  seekRevision?: number;
  resultDeltaMs?: number;
  resultRate?: number;
  graphDeltaMs?: number;
  outputDeltaMs?: number;
  nativeMediaDeltaMs?: number;
}

const clockKinds = new Set<PreviewPerformanceClockKind>(['audio', 'monotonic', 'native', 'none']);
const clockReasons = new Set<PreviewPerformanceClockReason>([
  'none',
  'projection-pending',
  'audio-interrupted',
  'native-suspended',
]);

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

const performanceOutcomes = new Set<PreviewPerformanceOutcome>([
  'completed',
  'discarded',
  'aborted',
  'failed',
]);
const presentationModes = new Set<PreviewGpuPresentationMode>([
  'offscreen-bitmap',
  'offscreen-canvas',
  'direct-canvas',
]);
const cadenceExperimentActivations = new Set<PreviewCadenceExperimentActivation>([
  'query',
  'build-env',
  'none',
]);
const cadenceExperimentDisabledReasons = new Set<PreviewCadenceExperimentDisabledReason>([
  'non-e2e-build',
  'query-disabled',
  'non-direct-presentation',
  'not-enabled',
]);
const cadenceExperimentSkipReasons = new Set<PreviewCadenceExperimentSkipReason>([
  'non-e2e-build',
  'query-disabled',
  'non-direct-presentation',
  'not-enabled',
  'already-active',
  'not-playing',
  'recorder-inactive',
  'no-position',
  'already-completed',
]);

export type PreviewPlayStartStage =
  | 'play-request'
  | 'audio-prepare-start'
  | 'audio-admit-start'
  | 'audio-admit-end'
  | 'audio-actions-start'
  | 'audio-actions-admit-end'
  | 'audio-actions-decode-end'
  | 'audio-actions-end'
  | 'audio-plain-start'
  | 'audio-plain-end'
  | 'audio-resume-end'
  | 'audio-decode-end'
  | 'audio-source-end'
  | 'audio-worklet-end'
  | 'audio-prime-end'
  | 'audio-prepare-end'
  | 'visual-start'
  | 'visual-source-start'
  | 'visual-source-end'
  | 'visual-renderer-end'
  | 'visual-primed'
  | 'visual-prepare-end'
  | 'native-play-start'
  | 'native-play-end'
  | 'audio-start'
  | 'playing'
  | 'first-advancing-publication'
  | 'attempt-end';

export type PreviewPlayStartOutcome = 'ok' | 'aborted' | 'refused' | 'failed' | 'skipped';

export type PreviewPlayStartReason =
  | 'paused'
  | 'seek'
  | 'superseded'
  | 'disposed'
  | 'source-changed'
  | 'audio-refused'
  | 'audio-failed'
  | 'visual-failed'
  | 'native-play-failed'
  | 'hold'
  | 'silent'
  | 'not-required';

/** Fixed-code play-start stage timing; contains no media, IDs, or raw exceptions. */
export type PreviewPlayStartInput = {
  attemptId: number;
  stage: PreviewPlayStartStage;
  durationMs?: number;
  seekRevision?: number;
  mapRevision?: number;
  resultTime?: number;
  outcome?: PreviewPlayStartOutcome;
  reason?: PreviewPlayStartReason;
  retry?: boolean;
  cold?: boolean;
};

const playStartStages = new Set<PreviewPlayStartStage>([
  'play-request',
  'audio-prepare-start',
  'audio-admit-start',
  'audio-admit-end',
  'audio-actions-start',
  'audio-actions-admit-end',
  'audio-actions-decode-end',
  'audio-actions-end',
  'audio-plain-start',
  'audio-plain-end',
  'audio-resume-end',
  'audio-decode-end',
  'audio-source-end',
  'audio-worklet-end',
  'audio-prime-end',
  'audio-prepare-end',
  'visual-start',
  'visual-source-start',
  'visual-source-end',
  'visual-renderer-end',
  'visual-primed',
  'visual-prepare-end',
  'native-play-start',
  'native-play-end',
  'audio-start',
  'playing',
  'first-advancing-publication',
  'attempt-end',
]);

const playStartOutcomes = new Set<PreviewPlayStartOutcome>([
  'ok',
  'aborted',
  'refused',
  'failed',
  'skipped',
]);

const playStartReasons = new Set<PreviewPlayStartReason>([
  'paused',
  'seek',
  'superseded',
  'disposed',
  'source-changed',
  'audio-refused',
  'audio-failed',
  'visual-failed',
  'native-play-failed',
  'hold',
  'silent',
  'not-required',
]);

function nonNegativeFinite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function sanitizeGpuFrameTransfers(
  raw: PreviewGpuFrameTransfers | undefined
): PreviewGpuFrameTransfers | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const uploads = nonNegativeInt(raw.uploads);
  const uploadBytes = nonNegativeInt(raw.uploadBytes);
  const textures = nonNegativeInt(raw.textures);
  const textureBytes = nonNegativeInt(raw.textureBytes);
  if (
    uploads === undefined ||
    uploadBytes === undefined ||
    textures === undefined ||
    textureBytes === undefined
  )
    return undefined;
  return { uploads, uploadBytes, textures, textureBytes };
}

function sanitizeDeviceTiming(
  raw: PreviewGpuDeviceTiming | undefined
): PreviewGpuDeviceTiming | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const startMs = finiteNumber(raw.startMs);
  const endMs = finiteNumber(raw.endMs);
  if (startMs === undefined || endMs === undefined || endMs < startMs) return undefined;
  return { startMs, endMs };
}

function sanitizeClockObservation(
  raw: PreviewPerformanceClockObservation | undefined
): PreviewPerformanceClockObservation | undefined {
  if (!raw || typeof raw !== 'object' || !clockKinds.has(raw.referenceKind)) return undefined;
  const reason = raw.reason !== undefined && clockReasons.has(raw.reason) ? raw.reason : undefined;
  const epoch = nonNegativeInt(raw.epoch);
  const mapRevision = nonNegativeInt(raw.mapRevision);
  const seekRevision = nonNegativeInt(raw.seekRevision);
  const resultTime = finiteNumber(raw.resultTime);
  const graphTime = finiteNumber(raw.graphTime);
  const outputTime = finiteNumber(raw.outputTime);
  const nativeMediaTime = finiteNumber(raw.nativeMediaTime);
  return {
    referenceKind: raw.referenceKind,
    ...(reason !== undefined ? { reason } : {}),
    ...(epoch !== undefined ? { epoch } : {}),
    ...(mapRevision !== undefined ? { mapRevision } : {}),
    ...(seekRevision !== undefined ? { seekRevision } : {}),
    ...(resultTime !== undefined ? { resultTime } : {}),
    ...(graphTime !== undefined ? { graphTime } : {}),
    ...(outputTime !== undefined ? { outputTime } : {}),
    ...(nativeMediaTime !== undefined ? { nativeMediaTime } : {}),
  };
}

function boundedClockDeltaMs(
  startSeconds: number | undefined,
  endSeconds: number | undefined,
  elapsedMs: number
): number | undefined {
  if (startSeconds === undefined || endSeconds === undefined) return undefined;
  const deltaMs = (endSeconds - startSeconds) * 1000;
  const maxDeltaMs = Math.max(elapsedMs * 16, 60_000);
  if (!Number.isFinite(deltaMs) || deltaMs < 0 || deltaMs > maxDeltaMs) return undefined;
  return deltaMs;
}

function buildClockSample(
  start: PreviewPerformanceClockObservation | undefined,
  end: PreviewPerformanceClockObservation,
  elapsedMs: number
): PreviewPerformanceClockSample {
  const comparable =
    start !== undefined &&
    end.referenceKind !== 'none' &&
    start.referenceKind === end.referenceKind &&
    start.epoch === end.epoch &&
    start.mapRevision === end.mapRevision &&
    start.seekRevision === end.seekRevision;
  const resultDeltaMs = comparable
    ? boundedClockDeltaMs(start.resultTime, end.resultTime, elapsedMs)
    : undefined;
  const resultRate =
    comparable && resultDeltaMs !== undefined && elapsedMs > 0
      ? resultDeltaMs / elapsedMs
      : undefined;
  const graphDeltaMs = comparable
    ? boundedClockDeltaMs(start.graphTime, end.graphTime, elapsedMs)
    : undefined;
  const outputDeltaMs = comparable
    ? boundedClockDeltaMs(start.outputTime, end.outputTime, elapsedMs)
    : undefined;
  const nativeMediaDeltaMs = comparable
    ? boundedClockDeltaMs(start.nativeMediaTime, end.nativeMediaTime, elapsedMs)
    : undefined;
  return {
    referenceKind: end.referenceKind,
    ...(end.reason !== undefined ? { reason: end.reason } : {}),
    comparable,
    ...(end.epoch !== undefined ? { epoch: end.epoch } : {}),
    ...(end.mapRevision !== undefined ? { mapRevision: end.mapRevision } : {}),
    ...(end.seekRevision !== undefined ? { seekRevision: end.seekRevision } : {}),
    ...(resultDeltaMs !== undefined ? { resultDeltaMs } : {}),
    ...(resultRate !== undefined ? { resultRate } : {}),
    ...(graphDeltaMs !== undefined ? { graphDeltaMs } : {}),
    ...(outputDeltaMs !== undefined ? { outputDeltaMs } : {}),
    ...(nativeMediaDeltaMs !== undefined ? { nativeMediaDeltaMs } : {}),
  };
}

interface PreviewPerformanceSample {
  atMs: number;
  elapsedMs: number;
  startResultTime: number | null;
  fps: number;
  publications: number;
  publicationGapMs: number;
  schedulerTicks: number;
  schedulerGapMs: number;
  readyEmptyTicks: number;
  minReadyFrames?: number;
  peakReadyFrames: number;
  clock?: PreviewPerformanceClockSample;
  longTasks: Measurement;
  gpuWork: GpuWorkSample;
  gpuBarriers?: PreviewGpuBarriersSample;
  peakGpuAllocatedBytes?: number;
  gpuTransfers?: GpuTransferSample;
  glTransition?: GlTransitionSample;
  phases: PhaseSamples;
  context: PreviewPerformanceContext;
}

type PreviewGpuDeviceTiming = {
  startMs: number;
  endMs: number;
};

type PreviewGpuFrameTransfers = {
  uploads: number;
  uploadBytes: number;
  textures: number;
  textureBytes: number;
};

type PreviewGpuFrameOptions = {
  priorOutstanding: number;
  deviceWorkSampled: boolean;
  resultTime?: number;
  deviceKey?: object;
  transfers?: PreviewGpuFrameTransfers;
  presentationMode?: PreviewGpuPresentationMode;
  acquireTextureAtMs?: number;
  acquireTextureMs?: number;
  workingWidth?: number;
  workingHeight?: number;
};

type ReviewPreviewPerformanceObserver = PreviewPerformanceObserver;

export type PreviewSceneInvalidationKind =
  | 'initial'
  | 'inactive'
  | 'content'
  | 'renderer'
  | 'raster'
  | 'camera-refresh'
  | 'seek'
  | 'playback'
  | 'context';

type PreviewSceneInvalidation = {
  changeKind: PreviewSceneInvalidationKind;
  previousGeneration: number;
  generation: number;
  adopted: boolean;
  coalescing: boolean;
  active: boolean;
  playing: boolean;
  interacting: boolean;
  priming: boolean;
  deferFrames: boolean;
  activeGpuRenders: number;
  hasActiveGpuRenders: boolean;
  hasBackgroundWork: boolean;
  hasPreparedSources: boolean;
  preparedSourceCount: number;
  retainedPreparedSource: boolean;
  releasedPreparedSource: boolean;
  retiringSourceCount: number;
  hasRetiringSources: boolean;
  hasRenderedRange: boolean;
  releasedRenderedRange: boolean;
  rendererRecovered: boolean;
  resultTime?: number;
  epoch?: number;
  mapRevision?: number;
  seekRevision?: number;
};

interface PreviewGpuFrameEvent {
  kind: 'gpuFrame';
  atMs: number;
  frameSeq: number;
  run: number;
  rendererOrdinal?: number;
  resultTime?: number;
  workingWidth?: number;
  workingHeight?: number;
  transfers?: PreviewGpuFrameTransfers;
  priorOutstanding: number;
  pendingQualityReadbacks?: number;
  pendingPreparations?: number;
  pendingMaterials?: number;
  pendingPresentations?: number;
  submittedAtMs: number;
  fenceAtMs?: number;
  fenceMs?: number;
  fenceOutcome: PreviewGpuBarrierOutcome | 'pending';
  validationAtMs?: number;
  validationMs?: number;
  validationOutcome: PreviewGpuBarrierOutcome | 'pending';
  gate?: PreviewGpuBarrierGate;
  settledAtMs?: number;
  finishOutcome: PreviewPerformanceOutcome | 'pending';
  finishedAtMs?: number;
  deviceWork: PreviewGpuDeviceWorkStatus;
  deviceWorkMs?: number;
  deviceWorkAtMs?: number;
  gpuStartMs?: number;
  gpuEndMs?: number;
  presentationMode?: PreviewGpuPresentationMode;
  acquireTextureAtMs?: number;
  acquireTextureMs?: number;
  handoffAtMs?: number;
  handoffMs?: number;
  publishedAtMs?: number;
  publishMs?: number;
  lateAfterRunReset?: true;
}

function snapshotGpuFrameEvent(frame: PreviewGpuFrameEvent): PreviewGpuFrameEvent {
  return {
    ...frame,
    ...(frame.transfers ? { transfers: { ...frame.transfers } } : {}),
  };
}

function mergeRecordingEvents(
  ordinary: readonly PreviewDiagnosticEvent[],
  frames: readonly PreviewGpuFrameEvent[]
): PreviewDiagnosticEvent[] {
  if (frames.length === 0) return [...ordinary];
  const merged: PreviewDiagnosticEvent[] = [];
  let eventIndex = 0;
  let frameIndex = 0;
  while (eventIndex < ordinary.length && frameIndex < frames.length) {
    const nextEvent = ordinary[eventIndex]!;
    const nextFrame = frames[frameIndex]!;
    if (nextEvent.kind !== 'stop' && nextEvent.atMs <= nextFrame.atMs) {
      merged.push(nextEvent);
      eventIndex++;
    } else {
      merged.push(snapshotGpuFrameEvent(nextFrame));
      frameIndex++;
    }
  }
  while (eventIndex < ordinary.length) merged.push(ordinary[eventIndex++]!);
  while (frameIndex < frames.length) merged.push(snapshotGpuFrameEvent(frames[frameIndex++]!));
  return merged;
}

type PreviewDiagnosticEvent =
  | { kind: 'start' | 'configuration'; atMs: number; context: PreviewPerformanceContext }
  | { kind: 'playback'; atMs: number; playing: boolean; visible: boolean }
  | { kind: 'timeline'; atMs: number; start: number; end: number }
  | ({ kind: 'gpuAdmission'; atMs: number } & PreviewGpuAdmissionTransition)
  | ({ kind: 'sceneInvalidation'; atMs: number } & PreviewSceneInvalidation)
  | ({ kind: 'cadenceExperiment'; atMs: number } & PreviewCadenceExperimentTransition)
  | ({ kind: 'playStart'; atMs: number } & PreviewPlayStartInput)
  | PreviewGpuFrameEvent
  | { kind: 'stop'; atMs: number; reason: 'user' | 'limit' };

export interface PreviewDiagnosticReport {
  format: 'sniptale-gallery-preview-diagnostics';
  version: 2;
  durationMs: number;
  stopReason: 'user' | 'limit';
  limits: PreviewDiagnosticLimits;
  droppedEvents: number;
  droppedGpuFrames?: number;
  samples: readonly PreviewPerformanceSample[];
  events: readonly PreviewDiagnosticEvent[];
}

export type PreviewDiagnosticStatus = 'idle' | 'recording' | 'limit' | 'saving' | 'failed';
type DownloadState = 'complete' | 'interrupted' | 'unconfirmed';
type SaveReport = (
  report: PreviewDiagnosticReport,
  onState: (state: DownloadState) => void
) => Promise<void>;

const emptyGpuWork = (): GpuWorkSample => ({
  requested: 0,
  unavailable: 0,
  count: 0,
  totalMs: 0,
  maxMs: 0,
});
const emptyCounts = (): Counts => ({
  completed: 0,
  discarded: 0,
  aborted: 0,
  failed: 0,
  totalMs: 0,
  maxMs: 0,
});
const phaseRecord = <T>(create: () => T): Record<PreviewPerformancePhase, T> =>
  Object.fromEntries(phases.map((phase) => [phase, create()])) as Record<
    PreviewPerformancePhase,
    T
  >;

/** One explicit recording owns the bounded session log, optional sampler and retryable export. */
export function createReviewPreviewPerformance(options: {
  save: SaveReport;
  now?: () => number;
  readClock?: () => PreviewPerformanceClockObservation | undefined;
  autoSample?: boolean;
  limits?: PreviewDiagnosticLimits;
}) {
  const now = options.now ?? (() => performance.now());
  const limits = {
    ...recordingLimits,
    ...options.limits,
    gpuFrames: options.limits?.gpuFrames ?? recordingLimits.gpuFrames,
  };
  const listeners = new Set<() => void>();
  let status: PreviewDiagnosticStatus = 'idle';
  let disposed = false;
  let visible = false;
  let playing = false;
  let run = 0;
  let recordingId = 0;
  let recordingRun = 0;
  let nextGpuFrameSeq = 0;
  let currentObserver: ReviewPreviewPerformanceObserver | undefined;
  let saveVersion = 0;
  let pendingReport: PreviewDiagnosticReport | null = null;
  let recordingStart = 0;
  let samples: PreviewPerformanceSample[] = [];
  let events: PreviewDiagnosticEvent[] = [];
  let gpuFrames: PreviewGpuFrameEvent[] = [];
  let droppedEvents = 0;
  let droppedGpuFrames = 0;
  let rendererOrdinals = new WeakMap<object, number>();
  let nextRendererOrdinal = 0;
  let lastConfiguration: PreviewPerformanceContext = {};
  let timelineRange: { start: number; end: number } | undefined;
  let cadenceExperimentStatusState: PreviewCadenceExperimentStatus | undefined;
  let context: PreviewPerformanceContext = {};
  let interval: ReturnType<typeof setInterval> | undefined;
  let longTaskObserver: PerformanceObserver | undefined;
  let started = 0;
  let startResultTime: number | null = null;
  let lastPublication = 0;
  let lastTick = 0;
  let publications = 0;
  let publicationGapMs = 0;
  let schedulerTicks = 0;
  let schedulerGapMs = 0;
  let readyEmptyTicks = 0;
  let minReadyFrames: number | undefined;
  let peakReadyFrames = 0;
  let intervalStartClock: PreviewPerformanceClockObservation | undefined;
  let longTasks: Measurement = { count: 0, totalMs: 0, maxMs: 0 };
  let counts = phaseRecord(emptyCounts);
  let intervalId = 0;
  let gpuWork = emptyGpuWork();
  let gpuBarriers: PreviewGpuBarriersSample | undefined;
  let lastSettledGpuFrame: PreviewGpuBarrierTimedFrame | undefined;
  let nextGpuWorkAt = 0;
  let peakGpuAllocatedBytes: number | undefined;
  let gpuTransfers: GpuTransferSample | undefined;
  let glTransition: GlTransitionSample | undefined;
  const inFlight = new Map<object, { phase: PreviewPerformancePhase; at: number }>();
  type CadenceStageAccumulator = {
    stage: PreviewCadenceExperimentStageId;
    prepFps: number;
    displayFps: number;
    startedAtMs: number;
    startResultTime?: number;
    admittedFrames: number;
    submittedGpuFrames: number;
    renderedFrames: number;
    publishedFrames: number;
    schedulerTicks: number;
    readyEmptyTicks: number;
    minReadyFrames?: number;
    peakReadyFrames: number;
    rendererOrdinals: Set<number>;
    workingSizes: Map<string, readonly [number, number]>;
    publishedSizes: Map<string, readonly [number, number]>;
    gpuAdmissionModes: Set<PreviewGpuAdmissionMode>;
    generations: Set<number>;
  };
  let cadenceExperimentId: number | undefined;
  let cadenceStage: CadenceStageAccumulator | undefined;
  let cadenceExperimentStages: PreviewCadenceExperimentStageSummary[] = [];
  let cadenceExperimentEpoch: number | undefined;
  let cadenceExperimentMapRevision: number | undefined;
  let admittedPlayStart:
    | {
        recordingId: number;
        attemptId: number;
      }
    | undefined;
  let pendingPlayStartPublication:
    | {
        recordingId: number;
        attemptId: number;
        playingAtMs: number;
        startResultTime?: number;
        seekRevision?: number;
        mapRevision?: number;
        cold?: boolean;
        retry?: boolean;
      }
    | undefined;
  const cadenceExperimentStatusContext = (
    value: PreviewCadenceExperimentStatus | undefined
  ): Pick<
    PreviewPerformanceContext,
    'cadenceExperimentArmed' | 'cadenceExperimentActivation' | 'cadenceExperimentDisabledReason'
  > =>
    value
      ? {
          cadenceExperimentArmed: value.armed,
          cadenceExperimentActivation: value.activation,
          ...(value.disabledReason !== undefined
            ? { cadenceExperimentDisabledReason: value.disabledReason }
            : {}),
        }
      : {};
  const active = () => status === 'recording' && visible && playing && !disposed;
  const tracing = () => status === 'recording' && visible && !disposed;
  const safeReadClock = (): PreviewPerformanceClockObservation | undefined => {
    if (!options.readClock || !active()) return undefined;
    try {
      return sanitizeClockObservation(options.readClock());
    } catch {
      return undefined;
    }
  };
  const setStatus = (value: PreviewDiagnosticStatus) => {
    if (disposed || value === status) return;
    status = value;
    for (const listener of listeners) listener();
  };
  const atMs = () => Math.max(0, now() - recordingStart);
  const event = (value: PreviewDiagnosticEvent) => {
    if (events.length < limits.events) events.push(value);
    else droppedEvents++;
  };
  const resolveRendererOrdinal = (deviceKey: object | undefined): number | undefined => {
    if (!deviceKey || typeof deviceKey !== 'object') return undefined;
    let ordinal = rendererOrdinals.get(deviceKey);
    if (ordinal === undefined) {
      ordinal = ++nextRendererOrdinal;
      rendererOrdinals.set(deviceKey, ordinal);
    }
    return ordinal;
  };
  const recordGpuFrameTrace = (frame: PreviewGpuFrameEvent): PreviewGpuFrameEvent | undefined => {
    if (limits.gpuFrames <= 0) {
      droppedGpuFrames++;
      return undefined;
    }
    if (gpuFrames.length >= limits.gpuFrames) {
      gpuFrames.shift();
      droppedGpuFrames++;
    }
    gpuFrames.push(frame);
    return frame;
  };
  const resetInterval = (at: number) => {
    started = at;
    startResultTime = context.resultTime ?? null;
    publications = publicationGapMs = schedulerTicks = schedulerGapMs = readyEmptyTicks = 0;
    minReadyFrames = undefined;
    peakReadyFrames = context.readyFrames ?? 0;
    longTasks = { count: 0, totalMs: 0, maxMs: 0 };
    intervalId++;
    counts = phaseRecord(emptyCounts);
    gpuWork = emptyGpuWork();
    gpuBarriers = undefined;
    peakGpuAllocatedBytes = undefined;
    gpuTransfers = undefined;
    glTransition = undefined;
  };
  const resetRun = () => {
    run++;
    recordingRun++;
    currentObserver = undefined;
    inFlight.clear();
    const at = now();
    lastPublication = lastTick = at;
    resetInterval(at);
    startResultTime = null;
    minReadyFrames = undefined;
    peakReadyFrames = 0;
    lastSettledGpuFrame = undefined;
    intervalStartClock = undefined;
  };
  const openCadenceStage = (args: {
    stage: PreviewCadenceExperimentStageId;
    prepFps: number;
    displayFps: number;
    startResultTime: number | undefined;
    generation: number | undefined;
    gpuAdmissionMode: PreviewGpuAdmissionMode | undefined;
  }) => {
    cadenceStage = {
      stage: args.stage,
      prepFps: args.prepFps,
      displayFps: args.displayFps,
      startedAtMs: atMs(),
      ...(args.startResultTime !== undefined ? { startResultTime: args.startResultTime } : {}),
      admittedFrames: 0,
      submittedGpuFrames: 0,
      renderedFrames: 0,
      publishedFrames: 0,
      schedulerTicks: 0,
      readyEmptyTicks: 0,
      peakReadyFrames: 0,
      rendererOrdinals: new Set<number>(),
      workingSizes: new Map<string, readonly [number, number]>(),
      publishedSizes: new Map<string, readonly [number, number]>(),
      gpuAdmissionModes: new Set<PreviewGpuAdmissionMode>(),
      generations: new Set<number>(),
    };
    if (args.generation !== undefined) cadenceStage.generations.add(args.generation);
    if (args.gpuAdmissionMode !== undefined)
      cadenceStage.gpuAdmissionModes.add(args.gpuAdmissionMode);
  };
  const finalizeCadenceStage = (
    endResultTime?: number
  ): PreviewCadenceExperimentStageSummary | undefined => {
    const current = cadenceStage;
    if (!current) return undefined;
    const endedAtMs = atMs();
    const elapsedMs = Math.max(0, endedAtMs - current.startedAtMs);
    const invalidReasons: PreviewCadenceExperimentInvalidReason[] = [];
    if (current.workingSizes.size > 1) invalidReasons.push('working-raster-changed');
    if (current.publishedSizes.size > 1) invalidReasons.push('published-raster-changed');
    if (current.gpuAdmissionModes.size > 1) invalidReasons.push('gpu-admission-mode-changed');
    if (current.rendererOrdinals.size > 1) invalidReasons.push('renderer-changed');
    if (current.generations.size > 1) invalidReasons.push('generation-changed');
    return {
      stage: current.stage,
      prepFps: current.prepFps,
      displayFps: current.displayFps,
      startedAtMs: current.startedAtMs,
      endedAtMs,
      elapsedMs,
      ...(current.startResultTime !== undefined
        ? { startResultTime: current.startResultTime }
        : {}),
      ...(endResultTime !== undefined ? { endResultTime } : {}),
      admittedFrames: current.admittedFrames,
      submittedGpuFrames: current.submittedGpuFrames,
      renderedFrames: current.renderedFrames,
      publishedFrames: current.publishedFrames,
      actualFps: elapsedMs > 0 ? (current.publishedFrames * 1000) / elapsedMs : 0,
      schedulerTicks: current.schedulerTicks,
      readyEmptyTicks: current.readyEmptyTicks,
      ...(current.minReadyFrames !== undefined ? { minReadyFrames: current.minReadyFrames } : {}),
      peakReadyFrames: current.peakReadyFrames,
      rendererOrdinals: [...current.rendererOrdinals].sort((a, b) => a - b),
      workingSizes: [...current.workingSizes.values()],
      publishedSizes: [...current.publishedSizes.values()],
      gpuAdmissionModes: [...current.gpuAdmissionModes],
      generations: [...current.generations].sort((a, b) => a - b),
      controlConditionsChanged: invalidReasons.length > 0,
      invalidReasons,
    };
  };
  const qualifyCadenceExperiment = (
    stageList: readonly PreviewCadenceExperimentStageSummary[],
    phase: PreviewCadenceExperimentPhase,
    reason?: PreviewCadenceExperimentReason
  ) => {
    const working = new Set<string>();
    const published = new Set<string>();
    const modes = new Set<PreviewGpuAdmissionMode>();
    const ordinals = new Set<number>();
    const gens = new Set<number>();
    for (const item of stageList) {
      for (const [w, h] of item.workingSizes) working.add(`${w}x${h}`);
      for (const [w, h] of item.publishedSizes) published.add(`${w}x${h}`);
      for (const mode of item.gpuAdmissionModes) modes.add(mode);
      for (const ordinal of item.rendererOrdinals) ordinals.add(ordinal);
      for (const gen of item.generations) gens.add(gen);
    }
    const invalidReasons: PreviewCadenceExperimentInvalidReason[] = [];
    if (working.size > 1) invalidReasons.push('working-raster-changed');
    if (published.size > 1) invalidReasons.push('published-raster-changed');
    if (modes.size > 1) invalidReasons.push('gpu-admission-mode-changed');
    if (ordinals.size > 1) invalidReasons.push('renderer-changed');
    if (gens.size > 1) invalidReasons.push('generation-changed');
    if (reason === 'transport-changed') invalidReasons.push('transport-changed');
    if (phase === 'incomplete') invalidReasons.push('incomplete');
    const controlConditionsChanged = invalidReasons.some((item) => item !== 'incomplete');
    return {
      comparisonValid: phase === 'complete' && invalidReasons.length === 0,
      controlConditionsChanged,
      invalidReasons,
    };
  };
  const closeActiveCadenceExperiment = (reason: PreviewCadenceExperimentReason) => {
    if (!cadenceStage || cadenceExperimentId === undefined) return;
    const stageSummary = finalizeCadenceStage(context.resultTime);
    if (stageSummary) cadenceExperimentStages.push(stageSummary);
    const stages = [...cadenceExperimentStages];
    const qualification = qualifyCadenceExperiment(stages, 'incomplete', reason);
    const previousStage = cadenceStage.stage;
    const previousPrepFps = cadenceStage.prepFps;
    const previousDisplayFps = cadenceStage.displayFps;
    const experimentId = cadenceExperimentId;
    const epoch = cadenceExperimentEpoch;
    const mapRevision = cadenceExperimentMapRevision;
    cadenceStage = undefined;
    cadenceExperimentId = undefined;
    cadenceExperimentStages = [];
    cadenceExperimentEpoch = undefined;
    cadenceExperimentMapRevision = undefined;
    delete context.preparationFPS;
    delete context.displayFPS;
    delete context.cadenceExperimentStage;
    event({
      kind: 'cadenceExperiment',
      atMs: atMs(),
      experimentId,
      phase: 'incomplete',
      previousStage,
      previousPrepFps,
      previousDisplayFps,
      reason,
      ...(epoch !== undefined ? { epoch } : {}),
      ...(mapRevision !== undefined ? { mapRevision } : {}),
      ...(context.resultTime !== undefined ? { resultTime: context.resultTime } : {}),
      ...(context.gpuAdmissionMode !== undefined
        ? { gpuAdmissionMode: context.gpuAdmissionMode }
        : {}),
      ...(stageSummary ? { stageSummary } : {}),
      stages,
      ...qualification,
    });
  };
  const observe = (value: PreviewPerformanceContext) => {
    if (!active()) return;
    if (startResultTime === null && value.resultTime !== undefined)
      startResultTime = value.resultTime;
    Object.assign(context, value);
  };
  const begin: PreviewPerformanceObserver = (phase) => {
    if (!active()) return;
    const version = run;
    const at = now();
    const token = {};
    inFlight.set(token, { phase, at });
    if (phase === 'request' && cadenceStage) cadenceStage.admittedFrames++;
    return (outcome: PreviewPerformanceOutcome) => {
      if (run !== version || !inFlight.delete(token) || !active()) return;
      const duration = Math.max(0, now() - at);
      const value = counts[phase];
      value[outcome]++;
      value.totalMs += duration;
      value.maxMs = Math.max(value.maxMs, duration);
      if (phase === 'render' && outcome === 'completed' && cadenceStage)
        cadenceStage.renderedFrames++;
    };
  };
  const observer = (): ReviewPreviewPerformanceObserver | undefined => {
    if (!tracing()) return;
    if (currentObserver) return currentObserver;
    const version = run;
    currentObserver = Object.assign(
      (phase: PreviewPerformancePhase) => (run === version ? begin(phase) : undefined),
      {
        sampleGpuWork() {
          if (run !== version || !active()) return;
          const at = now();
          if (at < nextGpuWorkAt) return;
          nextGpuWorkAt = at + gpuWorkIntervalMs;
          gpuWork.requested++;
          let settled = false;
          return (duration: number | undefined) => {
            if (settled || run !== version || !active()) return;
            settled = true;
            if (duration === undefined || !Number.isFinite(duration) || duration < 0) {
              gpuWork.unavailable++;
              return;
            }
            gpuWork.count++;
            gpuWork.totalMs += duration;
            gpuWork.maxMs = Math.max(gpuWork.maxMs, duration);
          };
        },
        readTimeMs() {
          if (run !== version || !tracing()) return undefined;
          return atMs();
        },
        beginGpuFrame(frameOptions: PreviewGpuFrameOptions) {
          if (run !== version || !tracing()) return;
          const frameActive = active();
          const frameRecordingId = recordingId;
          const frameRun = recordingRun;
          const submittedAt = now();
          const submittedAtMs = Math.max(0, submittedAt - recordingStart);
          const priorOutstanding = nonNegativeInt(frameOptions.priorOutstanding) ?? 0;
          const deviceWorkSampled = frameOptions.deviceWorkSampled === true;
          const resultTime = finiteNumber(frameOptions.resultTime);
          const rendererOrdinal = resolveRendererOrdinal(frameOptions.deviceKey);
          const transfers = sanitizeGpuFrameTransfers(frameOptions.transfers);
          const workingWidth = positiveInt(frameOptions.workingWidth);
          const workingHeight = positiveInt(frameOptions.workingHeight);
          const presentationMode =
            frameOptions.presentationMode !== undefined &&
            presentationModes.has(frameOptions.presentationMode)
              ? frameOptions.presentationMode
              : undefined;
          const acquireTextureAtMs = nonNegativeFinite(frameOptions.acquireTextureAtMs);
          const acquireTextureMs = nonNegativeFinite(frameOptions.acquireTextureMs);
          const frameSeq = ++nextGpuFrameSeq;
          const trace = recordGpuFrameTrace({
            kind: 'gpuFrame',
            atMs: submittedAtMs,
            frameSeq,
            run: frameRun,
            ...(rendererOrdinal !== undefined ? { rendererOrdinal } : {}),
            ...(resultTime !== undefined ? { resultTime } : {}),
            ...(workingWidth !== undefined ? { workingWidth } : {}),
            ...(workingHeight !== undefined ? { workingHeight } : {}),
            ...(transfers ? { transfers } : {}),
            ...(presentationMode !== undefined ? { presentationMode } : {}),
            ...(acquireTextureAtMs !== undefined ? { acquireTextureAtMs } : {}),
            ...(acquireTextureMs !== undefined ? { acquireTextureMs } : {}),
            priorOutstanding,
            submittedAtMs,
            fenceOutcome: 'pending',
            validationOutcome: 'pending',
            finishOutcome: 'pending',
            deviceWork: deviceWorkSampled ? 'pending' : 'unsampled',
          });
          if (frameActive && cadenceStage) {
            cadenceStage.submittedGpuFrames++;
            if (rendererOrdinal !== undefined) cadenceStage.rendererOrdinals.add(rendererOrdinal);
            if (workingWidth !== undefined && workingHeight !== undefined) {
              cadenceStage.workingSizes.set(`${workingWidth}x${workingHeight}`, [
                workingWidth,
                workingHeight,
              ]);
            }
          }
          let fenceState: PreviewGpuFenceState | undefined;
          let fenceMs: number | undefined;
          let fenceOutcome: PreviewGpuBarrierOutcome | undefined;
          let validationMs: number | undefined;
          let validationOutcome: PreviewGpuBarrierOutcome | undefined;
          let recordedFrame: PreviewGpuBarrierFrame | undefined;
          let recordedTimedFrame: PreviewGpuBarrierTimedFrame | undefined;
          let recordedInterval: number | undefined;
          let deviceWorkSettled = false;
          let handoffSettled = false;
          let publishSettled = false;
          let pendingDeviceWork: { status: PreviewGpuDeviceWorkStatus; ms?: number } | undefined;
          const sameRecording = () =>
            !disposed && status === 'recording' && recordingId === frameRecordingId;

          const updateWorstDeviceWork = (frame: PreviewGpuBarrierFrame) => {
            if (frame.deviceWork !== 'measured' || frame.deviceWorkMs === undefined || !gpuBarriers)
              return;
            if (
              !gpuBarriers.worstDeviceWork ||
              frame.deviceWorkMs > (gpuBarriers.worstDeviceWork.deviceWorkMs ?? -1)
            ) {
              gpuBarriers.worstDeviceWork = frame;
            }
          };

          const finalizeBarriers = () => {
            if (
              !frameActive ||
              recordedFrame ||
              fenceMs === undefined ||
              fenceOutcome === undefined ||
              validationMs === undefined ||
              validationOutcome === undefined ||
              run !== version ||
              !active()
            )
              return;
            const gate = classifyBarrierGate(fenceMs, validationMs);
            const initialStatus: PreviewGpuDeviceWorkStatus = pendingDeviceWork
              ? pendingDeviceWork.status
              : deviceWorkSampled
                ? 'pending'
                : 'unsampled';
            const frame: PreviewGpuBarrierFrame = {
              gate,
              fenceMs,
              validationMs,
              priorOutstanding,
              ...(fenceState
                ? {
                    pendingQualityReadbacks: fenceState.pendingQualityReadbacks,
                    pendingPreparations: fenceState.pendingPreparations,
                    pendingMaterials: fenceState.pendingMaterials,
                    pendingPresentations: fenceState.pendingPresentations,
                  }
                : {}),
              fenceOutcome,
              validationOutcome,
              deviceWork: initialStatus,
              ...(pendingDeviceWork?.status === 'measured' && pendingDeviceWork.ms !== undefined
                ? { deviceWorkMs: pendingDeviceWork.ms }
                : {}),
            };
            const frameMax = Math.max(fenceMs, validationMs);
            const timedFrame: PreviewGpuBarrierTimedFrame = {
              ...frame,
              submittedAtMs,
              settledAtMs: submittedAtMs + frameMax,
            };
            recordedFrame = frame;
            recordedTimedFrame = timedFrame;
            recordedInterval = intervalId;
            gpuBarriers ??= {
              frames: 0,
              fenceGated: 0,
              validationGated: 0,
              bothGated: 0,
              withPriorOutstanding: 0,
              maxPriorOutstanding: 0,
            };
            gpuBarriers.frames++;
            if (gate === 'fence') gpuBarriers.fenceGated++;
            else if (gate === 'validation') gpuBarriers.validationGated++;
            else gpuBarriers.bothGated++;
            if (priorOutstanding > 0) gpuBarriers.withPriorOutstanding++;
            if (priorOutstanding > gpuBarriers.maxPriorOutstanding)
              gpuBarriers.maxPriorOutstanding = priorOutstanding;
            if (fenceState) {
              gpuBarriers.withPendingQualityReadbacks =
                (gpuBarriers.withPendingQualityReadbacks ?? 0) +
                (fenceState.pendingQualityReadbacks > 0 ? 1 : 0);
              gpuBarriers.maxPendingQualityReadbacks = Math.max(
                gpuBarriers.maxPendingQualityReadbacks ?? 0,
                fenceState.pendingQualityReadbacks
              );
            }
            if (
              !gpuBarriers.worstOverall ||
              frameMax >
                Math.max(gpuBarriers.worstOverall.fenceMs, gpuBarriers.worstOverall.validationMs)
            )
              gpuBarriers.worstOverall = frame;
            if (
              gate === 'fence' &&
              (!gpuBarriers.worstFence || fenceMs > gpuBarriers.worstFence.fenceMs)
            )
              gpuBarriers.worstFence = frame;
            if (
              gate === 'validation' &&
              (!gpuBarriers.worstValidation ||
                validationMs > gpuBarriers.worstValidation.validationMs)
            )
              gpuBarriers.worstValidation = frame;
            const targetFps = context.targetFPS;
            const slowFenceThresholdMs =
              targetFps !== undefined && Number.isFinite(targetFps) && targetFps > 0
                ? 2000 / targetFps
                : undefined;
            if (
              !gpuBarriers.firstSlowFence &&
              slowFenceThresholdMs !== undefined &&
              fenceMs > slowFenceThresholdMs
            ) {
              gpuBarriers.firstSlowFence = timedFrame;
              if (lastSettledGpuFrame)
                gpuBarriers.priorSettledBeforeFirstSlowFence = lastSettledGpuFrame;
            }
            lastSettledGpuFrame = timedFrame;
            updateWorstDeviceWork(frame);
          };

          return {
            fenceState(raw: PreviewGpuFenceState) {
              if (!sameRecording() || fenceState !== undefined || !raw || typeof raw !== 'object')
                return;
              const pendingQualityReadbacks = nonNegativeInt(raw.pendingQualityReadbacks);
              const pendingPreparations = nonNegativeInt(raw.pendingPreparations);
              const pendingMaterials = nonNegativeInt(raw.pendingMaterials);
              const pendingPresentations = nonNegativeInt(raw.pendingPresentations);
              if (
                pendingQualityReadbacks === undefined ||
                pendingPreparations === undefined ||
                pendingMaterials === undefined ||
                pendingPresentations === undefined
              )
                return;
              fenceState = {
                pendingQualityReadbacks,
                pendingPreparations,
                pendingMaterials,
                pendingPresentations,
              };
              if (trace) {
                trace.pendingQualityReadbacks = pendingQualityReadbacks;
                trace.pendingPreparations = pendingPreparations;
                trace.pendingMaterials = pendingMaterials;
                trace.pendingPresentations = pendingPresentations;
                if (run !== version) trace.lateAfterRunReset = true;
              }
            },
            barrier(barrier: PreviewGpuBarrier, outcome: PreviewGpuBarrierOutcome) {
              if (!sameRecording()) return;
              const settledAt = now();
              const settledAtMs = Math.max(0, settledAt - recordingStart);
              const elapsedMs = Math.max(0, settledAt - submittedAt);
              if (barrier === 'fence') {
                if (fenceMs !== undefined) return;
                fenceMs = elapsedMs;
                fenceOutcome = outcome;
                if (trace) {
                  trace.fenceAtMs = settledAtMs;
                  trace.fenceMs = elapsedMs;
                  trace.fenceOutcome = outcome;
                  if (run !== version) trace.lateAfterRunReset = true;
                }
              } else {
                if (validationMs !== undefined) return;
                validationMs = elapsedMs;
                validationOutcome = outcome;
                if (trace) {
                  trace.validationAtMs = settledAtMs;
                  trace.validationMs = elapsedMs;
                  trace.validationOutcome = outcome;
                  if (run !== version) trace.lateAfterRunReset = true;
                }
              }
              if (
                trace &&
                fenceMs !== undefined &&
                validationMs !== undefined &&
                trace.gate === undefined
              ) {
                trace.gate = classifyBarrierGate(fenceMs, validationMs);
                trace.settledAtMs = Math.max(
                  trace.fenceAtMs ?? submittedAtMs,
                  trace.validationAtMs ?? submittedAtMs
                );
              }
              finalizeBarriers();
            },
            deviceWork(gpuMs: number | undefined, timing?: PreviewGpuDeviceTiming) {
              if (deviceWorkSettled || !sameRecording()) return;
              deviceWorkSettled = true;
              const deliveredAtMs = atMs();
              const valid = typeof gpuMs === 'number' && Number.isFinite(gpuMs) && gpuMs >= 0;
              const sanitizedTiming = valid ? sanitizeDeviceTiming(timing) : undefined;
              if (trace) {
                trace.deviceWorkAtMs = deliveredAtMs;
                if (valid) {
                  trace.deviceWork = 'measured';
                  trace.deviceWorkMs = gpuMs;
                  if (sanitizedTiming) {
                    trace.gpuStartMs = sanitizedTiming.startMs;
                    trace.gpuEndMs = sanitizedTiming.endMs;
                  }
                } else {
                  trace.deviceWork = 'unavailable';
                  delete trace.deviceWorkMs;
                  delete trace.gpuStartMs;
                  delete trace.gpuEndMs;
                }
                if (run !== version) trace.lateAfterRunReset = true;
              }
              if (!frameActive || run !== version || !active()) return;
              if (!recordedFrame) {
                pendingDeviceWork = valid
                  ? { status: 'measured', ms: gpuMs }
                  : { status: 'unavailable' };
                return;
              }
              if (recordedInterval !== intervalId) return;
              if (valid) {
                recordedFrame.deviceWork = 'measured';
                recordedFrame.deviceWorkMs = gpuMs;
                if (recordedTimedFrame) {
                  recordedTimedFrame.deviceWork = 'measured';
                  recordedTimedFrame.deviceWorkMs = gpuMs;
                }
                updateWorstDeviceWork(recordedFrame);
              } else {
                recordedFrame.deviceWork = 'unavailable';
                delete recordedFrame.deviceWorkMs;
                if (recordedTimedFrame) {
                  recordedTimedFrame.deviceWork = 'unavailable';
                  delete recordedTimedFrame.deviceWorkMs;
                }
              }
            },
            beginHandoff() {
              if (handoffSettled || !sameRecording()) return undefined;
              const startedAt = now();
              return (outcome: PreviewGpuBarrierOutcome) => {
                if (handoffSettled || !sameRecording()) return;
                handoffSettled = true;
                if (outcome !== 'completed') return;
                const finishedAt = now();
                if (trace) {
                  trace.handoffAtMs = Math.max(0, finishedAt - recordingStart);
                  trace.handoffMs = Math.max(0, finishedAt - startedAt);
                  if (run !== version) trace.lateAfterRunReset = true;
                }
              };
            },
            beginPublish() {
              if (publishSettled || !sameRecording()) return undefined;
              const startedAt = now();
              return (outcome: PreviewGpuBarrierOutcome) => {
                if (publishSettled || !sameRecording()) return;
                publishSettled = true;
                if (outcome !== 'completed') return;
                const finishedAt = now();
                if (trace) {
                  trace.publishedAtMs = Math.max(0, finishedAt - recordingStart);
                  trace.publishMs = Math.max(0, finishedAt - startedAt);
                  if (run !== version) trace.lateAfterRunReset = true;
                }
              };
            },
            finish(outcome: PreviewPerformanceOutcome) {
              if (!sameRecording() || !performanceOutcomes.has(outcome)) return;
              if (trace && trace.finishOutcome === 'pending') {
                trace.finishOutcome = outcome;
                trace.finishedAtMs = atMs();
                if (run !== version) trace.lateAfterRunReset = true;
              }
            },
          };
        },
        recordGpuAllocation(bytes: number) {
          if (run !== version || !active() || !Number.isSafeInteger(bytes) || bytes < 0) return;
          peakGpuAllocatedBytes = Math.max(peakGpuAllocatedBytes ?? 0, bytes);
        },
        recordGpuTransfer(kind: PreviewGpuTransferKind, bytes: number) {
          if (run !== version || !active() || !Number.isSafeInteger(bytes) || bytes < 0) return;
          gpuTransfers ??= { uploads: 0, uploadBytes: 0, textures: 0, textureBytes: 0 };
          if (kind === 'upload') {
            gpuTransfers.uploads++;
            gpuTransfers.uploadBytes += bytes;
          } else {
            gpuTransfers.textures++;
            gpuTransfers.textureBytes += bytes;
          }
        },
        recordGlTransitionFrame(
          fixedSide: PreviewGlTransitionFixedSide,
          workingWidth: number,
          workingHeight: number
        ) {
          if (
            run !== version ||
            !active() ||
            !Number.isSafeInteger(workingWidth) ||
            workingWidth <= 0 ||
            !Number.isSafeInteger(workingHeight) ||
            workingHeight <= 0
          )
            return;
          glTransition ??= {
            preparedHit: 0,
            onDemandReuse: 0,
            noReuse: 0,
            prepareSucceeded: 0,
            prepareSkipped: 0,
          };
          if (fixedSide === 'prepared-hit') glTransition.preparedHit++;
          else if (fixedSide === 'on-demand-reuse') glTransition.onDemandReuse++;
          else glTransition.noReuse++;
          glTransition.workingWidth = workingWidth;
          glTransition.workingHeight = workingHeight;
        },
        recordGlTransitionPrepare(outcome: PreviewGlTransitionPrepare) {
          if (run !== version || !active()) return;
          glTransition ??= {
            preparedHit: 0,
            onDemandReuse: 0,
            noReuse: 0,
            prepareSucceeded: 0,
            prepareSkipped: 0,
          };
          if (outcome === 'prepared') glTransition.prepareSucceeded++;
          else glTransition.prepareSkipped++;
        },
      }
    );
    return currentObserver;
  };
  const longTask = (duration: number) => {
    if (!active() || !Number.isFinite(duration) || duration < 0) return;
    longTasks.count++;
    longTasks.totalMs += duration;
    longTasks.maxMs = Math.max(longTasks.maxMs, duration);
  };
  const recordSample = (partial = false) => {
    if (!active() || samples.length >= limits.samples) return;
    const at = now();
    const elapsedMs = at - started;
    if (elapsedMs < (partial ? 100 : samplingIntervalMs * 0.9)) return;
    const observed = phaseRecord<PhaseSample>(() => ({
      ...emptyCounts(),
      inFlight: 0,
      inFlightMaxMs: 0,
    }));
    for (const phase of phases) Object.assign(observed[phase], counts[phase]);
    for (const { phase, at: since } of inFlight.values()) {
      observed[phase].inFlight++;
      observed[phase].inFlightMaxMs = Math.max(observed[phase].inFlightMaxMs, at - since);
    }
    const endClock = safeReadClock();
    const clock = endClock ? buildClockSample(intervalStartClock, endClock, elapsedMs) : undefined;
    const barrierSnapshot = snapshotGpuBarriers(gpuBarriers);
    samples.push({
      atMs: Math.max(0, at - recordingStart),
      elapsedMs,
      startResultTime,
      fps: (publications * 1000) / elapsedMs,
      publications,
      publicationGapMs: Math.max(publicationGapMs, at - Math.max(lastPublication, started)),
      schedulerTicks,
      schedulerGapMs: Math.max(schedulerGapMs, at - Math.max(lastTick, started)),
      readyEmptyTicks,
      ...(minReadyFrames === undefined ? {} : { minReadyFrames }),
      peakReadyFrames,
      ...(clock ? { clock } : {}),
      longTasks: { ...longTasks },
      gpuWork,
      ...(barrierSnapshot ? { gpuBarriers: barrierSnapshot } : {}),
      ...(peakGpuAllocatedBytes === undefined ? {} : { peakGpuAllocatedBytes }),
      ...(gpuTransfers ? { gpuTransfers } : {}),
      ...(glTransition ? { glTransition } : {}),
      phases: observed,
      context: { ...context },
    });
    resetInterval(at);
    intervalStartClock = endClock;
  };
  const stopSampling = () => {
    if (interval !== undefined) clearInterval(interval);
    interval = undefined;
    longTaskObserver?.disconnect();
    longTaskObserver = undefined;
  };
  const finishRecording = (reason: 'user' | 'limit') => {
    closeActiveCadenceExperiment('recording-stopped');
    admittedPlayStart = undefined;
    pendingPlayStartPublication = undefined;
    recordSample(true);
    stopSampling();
    event({ kind: 'stop', atMs: atMs(), reason });
    const closedEvents = mergeRecordingEvents(events, gpuFrames);
    recordingId++;
    pendingReport = {
      format: 'sniptale-gallery-preview-diagnostics',
      version: 2,
      durationMs: atMs(),
      stopReason: reason,
      limits,
      droppedEvents,
      droppedGpuFrames,
      samples,
      events: closedEvents,
    };
    samples = [];
    events = [];
    gpuFrames = [];
    rendererOrdinals = new WeakMap<object, number>();
    nextRendererOrdinal = 0;
    resetRun();
    if (reason === 'limit') setStatus('limit');
  };
  const sample = () => {
    if (status !== 'recording') return;
    if (atMs() >= limits.durationMs) {
      finishRecording('limit');
      return;
    }
    recordSample();
    if (samples.length >= limits.samples) finishRecording('limit');
  };
  const startSampling = () => {
    if (options.autoSample === false) return;
    interval = setInterval(sample, samplingIntervalMs);
    try {
      if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask')) {
        longTaskObserver = new PerformanceObserver((entries) => {
          for (const entry of entries.getEntries()) longTask(entry.duration);
        });
        longTaskObserver.observe({ type: 'longtask' });
      }
    } catch {
      longTaskObserver?.disconnect();
      longTaskObserver = undefined;
    }
    context.longTaskSupported = longTaskObserver !== undefined;
  };
  const save = async () => {
    const report = pendingReport;
    if (!report || disposed) return;
    const ticket = ++saveVersion;
    setStatus('saving');
    try {
      await options.save(report, (state) => {
        if (disposed || ticket !== saveVersion || status !== 'saving') return;
        if (state === 'complete') {
          pendingReport = null;
          setStatus('idle');
        } else setStatus('failed');
      });
    } catch {
      if (ticket === saveVersion && status === 'saving') setStatus('failed');
    }
  };
  return {
    readStatus: () => status,
    readRecordingId: () => (disposed || status !== 'recording' ? null : recordingId),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    active,
    activate() {
      disposed = false;
    },
    start(position?: Pick<PreviewPerformanceContext, 'resultTime' | 'sourceTime' | 'sourceKind'>) {
      if (disposed || status !== 'idle') return;
      saveVersion++;
      recordingId++;
      recordingRun = 0;
      nextGpuFrameSeq = 0;
      pendingReport = null;
      recordingStart = now();
      nextGpuWorkAt = recordingStart;
      samples = [];
      events = [];
      gpuFrames = [];
      droppedEvents = 0;
      droppedGpuFrames = 0;
      rendererOrdinals = new WeakMap<object, number>();
      nextRendererOrdinal = 0;
      cadenceExperimentId = undefined;
      cadenceStage = undefined;
      cadenceExperimentStages = [];
      cadenceExperimentEpoch = undefined;
      cadenceExperimentMapRevision = undefined;
      admittedPlayStart = undefined;
      pendingPlayStartPublication = undefined;
      const {
        resultTime: _oldResultTime,
        sourceTime: _oldSourceTime,
        sourceKind: _oldSourceKind,
        ...configuration
      } = lastConfiguration;
      context = {
        ...configuration,
        ...cadenceExperimentStatusContext(cadenceExperimentStatusState),
        ...position,
        ...(timelineRange
          ? { timelineRangeStart: timelineRange.start, timelineRangeEnd: timelineRange.end }
          : {}),
      };
      resetRun();
      startResultTime = position?.resultTime ?? null;
      event({ kind: 'start', atMs: 0, context: { ...context } });
      event({ kind: 'playback', atMs: 0, playing, visible });
      setStatus('recording');
      if (active()) intervalStartClock = safeReadClock();
      startSampling();
    },
    stop() {
      if (status === 'recording') finishRecording('user');
      else if (status !== 'limit') return Promise.resolve();
      return save();
    },
    retry() {
      return status === 'failed' ? save() : Promise.resolve();
    },
    dispose() {
      disposed = true;
      saveVersion++;
      status = 'idle';
      visible = false;
      playing = false;
      stopSampling();
      run++;
      recordingId++;
      recordingRun = 0;
      nextGpuFrameSeq = 0;
      intervalId++;
      gpuBarriers = undefined;
      lastSettledGpuFrame = undefined;
      currentObserver = undefined;
      inFlight.clear();
      minReadyFrames = undefined;
      intervalStartClock = undefined;
      samples = [];
      events = [];
      gpuFrames = [];
      droppedGpuFrames = 0;
      rendererOrdinals = new WeakMap<object, number>();
      nextRendererOrdinal = 0;
      cadenceExperimentId = undefined;
      cadenceStage = undefined;
      cadenceExperimentStages = [];
      cadenceExperimentEpoch = undefined;
      cadenceExperimentMapRevision = undefined;
      cadenceExperimentStatusState = undefined;
      admittedPlayStart = undefined;
      pendingPlayStartPublication = undefined;
      pendingReport = null;
      listeners.clear();
    },
    setPlayback(nextVisible: boolean, nextPlaying: boolean) {
      if (visible === nextVisible && playing === nextPlaying) return;
      if (!nextVisible || !nextPlaying) pendingPlayStartPublication = undefined;
      if (status === 'recording' && (!nextVisible || !nextPlaying))
        closeActiveCadenceExperiment('playback-ended');
      recordSample(true);
      if (status === 'recording' && samples.length >= limits.samples) finishRecording('limit');
      visible = nextVisible;
      playing = nextPlaying;
      if (status === 'recording') {
        event({ kind: 'playback', atMs: atMs(), playing, visible });
        resetRun();
        if (active()) intervalStartClock = safeReadClock();
      }
    },
    configuration(value: PreviewPerformanceContext) {
      // Configuration updates are discrete; retain only the latest fixed context outside recording.
      if (JSON.stringify(value) === JSON.stringify(lastConfiguration)) return;
      lastConfiguration = { ...value };
      if (status !== 'recording') return;
      Object.assign(context, value);
      event({ kind: 'configuration', atMs: atMs(), context: { ...value } });
    },
    timelineRange(range: { start: number; end: number }) {
      if (timelineRange?.start === range.start && timelineRange.end === range.end) return;
      timelineRange = { start: range.start, end: range.end };
      if (status !== 'recording') return;
      context.timelineRangeStart = range.start;
      context.timelineRangeEnd = range.end;
      event({ kind: 'timeline', atMs: atMs(), ...timelineRange });
    },
    cadenceExperimentStatus(raw: PreviewCadenceExperimentStatus) {
      if (disposed || !raw || typeof raw !== 'object') return;
      const activation = cadenceExperimentActivations.has(raw.activation) ? raw.activation : 'none';
      const disabledReason =
        raw.disabledReason !== undefined && cadenceExperimentDisabledReasons.has(raw.disabledReason)
          ? raw.disabledReason
          : undefined;
      const next: PreviewCadenceExperimentStatus = {
        armed: Boolean(raw.armed),
        activation,
        directPresentation: Boolean(raw.directPresentation),
        ...(disabledReason !== undefined ? { disabledReason } : {}),
      };
      if (
        cadenceExperimentStatusState?.armed === next.armed &&
        cadenceExperimentStatusState.activation === next.activation &&
        cadenceExperimentStatusState.directPresentation === next.directPresentation &&
        cadenceExperimentStatusState.disabledReason === next.disabledReason
      )
        return;
      cadenceExperimentStatusState = next;
      if (status !== 'recording') return;
      const statusContext = cadenceExperimentStatusContext(next);
      if (next.disabledReason === undefined) delete context.cadenceExperimentDisabledReason;
      Object.assign(context, statusContext);
      event({ kind: 'configuration', atMs: atMs(), context: statusContext });
    },
    gpuAdmission(transition: PreviewGpuAdmissionTransition) {
      if (disposed || status !== 'recording') return;
      const finite = (value: number | undefined) =>
        value !== undefined && Number.isFinite(value) ? value : undefined;
      const nonNegative = (value: number | undefined) =>
        value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;
      const nonNegativeInt = (value: number | undefined) =>
        value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
      const readyFrames = nonNegativeInt(transition.readyFrames);
      const resultTime = finite(transition.resultTime);
      const epoch = nonNegativeInt(transition.epoch);
      const mapRevision = nonNegativeInt(transition.mapRevision);
      const seekRevision = nonNegativeInt(transition.seekRevision);
      const baselineSamples = nonNegativeInt(transition.baselineSamples);
      const baselineIntervalMs = nonNegative(transition.baselineIntervalMs);
      const probeSamples = nonNegativeInt(transition.probeSamples);
      const probeIntervalMs = nonNegative(transition.probeIntervalMs);
      const cadenceExperimentSkipReason =
        transition.cadenceExperimentSkipReason !== undefined &&
        cadenceExperimentSkipReasons.has(transition.cadenceExperimentSkipReason)
          ? transition.cadenceExperimentSkipReason
          : undefined;
      context.gpuAdmissionMode = transition.mode;
      if (cadenceStage) cadenceStage.gpuAdmissionModes.add(transition.mode);
      event({
        kind: 'gpuAdmission',
        atMs: atMs(),
        from: transition.from,
        mode: transition.mode,
        reason: transition.reason,
        ...(readyFrames !== undefined ? { readyFrames } : {}),
        ...(resultTime !== undefined ? { resultTime } : {}),
        ...(epoch !== undefined ? { epoch } : {}),
        ...(mapRevision !== undefined ? { mapRevision } : {}),
        ...(seekRevision !== undefined ? { seekRevision } : {}),
        ...(baselineSamples !== undefined ? { baselineSamples } : {}),
        ...(baselineIntervalMs !== undefined ? { baselineIntervalMs } : {}),
        ...(probeSamples !== undefined ? { probeSamples } : {}),
        ...(probeIntervalMs !== undefined ? { probeIntervalMs } : {}),
        ...(cadenceExperimentSkipReason !== undefined ? { cadenceExperimentSkipReason } : {}),
      });
    },
    sceneInvalidation(invalidation: PreviewSceneInvalidation) {
      if (disposed || status !== 'recording') return;
      const previousGeneration = nonNegativeInt(invalidation.previousGeneration) ?? 0;
      const generation = nonNegativeInt(invalidation.generation) ?? 0;
      const activeGpuRenders = nonNegativeInt(invalidation.activeGpuRenders) ?? 0;
      const preparedSourceCount = nonNegativeInt(invalidation.preparedSourceCount) ?? 0;
      const retiringSourceCount = nonNegativeInt(invalidation.retiringSourceCount) ?? 0;
      const resultTime = finiteNumber(invalidation.resultTime);
      const epoch = nonNegativeInt(invalidation.epoch);
      const mapRevision = nonNegativeInt(invalidation.mapRevision);
      const seekRevision = nonNegativeInt(invalidation.seekRevision);
      if (cadenceStage) cadenceStage.generations.add(generation);
      event({
        kind: 'sceneInvalidation',
        atMs: atMs(),
        changeKind: invalidation.changeKind,
        previousGeneration,
        generation,
        adopted: Boolean(invalidation.adopted),
        coalescing: Boolean(invalidation.coalescing),
        active: Boolean(invalidation.active),
        playing: Boolean(invalidation.playing),
        interacting: Boolean(invalidation.interacting),
        priming: Boolean(invalidation.priming),
        deferFrames: Boolean(invalidation.deferFrames),
        activeGpuRenders,
        hasActiveGpuRenders: Boolean(invalidation.hasActiveGpuRenders),
        hasBackgroundWork: Boolean(invalidation.hasBackgroundWork),
        hasPreparedSources: Boolean(invalidation.hasPreparedSources),
        preparedSourceCount,
        retainedPreparedSource: Boolean(invalidation.retainedPreparedSource),
        releasedPreparedSource: Boolean(invalidation.releasedPreparedSource),
        retiringSourceCount,
        hasRetiringSources: Boolean(invalidation.hasRetiringSources),
        hasRenderedRange: Boolean(invalidation.hasRenderedRange),
        releasedRenderedRange: Boolean(invalidation.releasedRenderedRange),
        rendererRecovered: Boolean(invalidation.rendererRecovered),
        ...(resultTime !== undefined ? { resultTime } : {}),
        ...(epoch !== undefined ? { epoch } : {}),
        ...(mapRevision !== undefined ? { mapRevision } : {}),
        ...(seekRevision !== undefined ? { seekRevision } : {}),
      });
    },
    cadenceExperiment(transition: PreviewCadenceExperimentTransition) {
      if (disposed || status !== 'recording') return;
      if (transition.phase === 'skipped') {
        const reason =
          transition.reason !== undefined &&
          cadenceExperimentSkipReasons.has(transition.reason as PreviewCadenceExperimentSkipReason)
            ? transition.reason
            : undefined;
        if (!reason) return;
        const generation = nonNegativeInt(transition.generation);
        const epoch = nonNegativeInt(transition.epoch);
        const mapRevision = nonNegativeInt(transition.mapRevision);
        const seekRevision = nonNegativeInt(transition.seekRevision);
        const resultTime = finiteNumber(transition.resultTime);
        const readyFrames = nonNegativeInt(transition.readyFrames);
        const baselineSamples = nonNegativeInt(transition.baselineSamples);
        const baselineIntervalMs = nonNegativeFinite(transition.baselineIntervalMs);
        event({
          kind: 'cadenceExperiment',
          atMs: atMs(),
          phase: 'skipped',
          reason,
          ...(generation !== undefined ? { generation } : {}),
          ...(epoch !== undefined ? { epoch } : {}),
          ...(mapRevision !== undefined ? { mapRevision } : {}),
          ...(seekRevision !== undefined ? { seekRevision } : {}),
          ...(resultTime !== undefined ? { resultTime } : {}),
          ...(readyFrames !== undefined ? { readyFrames } : {}),
          ...(transition.gpuAdmissionMode !== undefined
            ? { gpuAdmissionMode: transition.gpuAdmissionMode }
            : {}),
          ...(baselineSamples !== undefined ? { baselineSamples } : {}),
          ...(baselineIntervalMs !== undefined ? { baselineIntervalMs } : {}),
        });
        return;
      }
      const experimentId = positiveInt(transition.experimentId);
      if (experimentId === undefined) return;
      if (transition.phase !== 'start' && cadenceExperimentId !== experimentId) return;
      const previousPrepFps = positiveInt(transition.previousPrepFps);
      const previousDisplayFps = positiveInt(transition.previousDisplayFps);
      const prepFps = positiveInt(transition.prepFps);
      const displayFps = positiveInt(transition.displayFps);
      const generation = nonNegativeInt(transition.generation);
      const epoch = nonNegativeInt(transition.epoch);
      const mapRevision = nonNegativeInt(transition.mapRevision);
      const seekRevision = nonNegativeInt(transition.seekRevision);
      const resultTime = finiteNumber(transition.resultTime);
      const readyFrames = nonNegativeInt(transition.readyFrames);
      const baselineSamples = nonNegativeInt(transition.baselineSamples);
      const baselineIntervalMs = nonNegativeFinite(transition.baselineIntervalMs);
      if (transition.phase === 'start') {
        if (!transition.stage || prepFps === undefined || displayFps === undefined) return;
        cadenceExperimentId = experimentId;
        cadenceExperimentStages = [];
        cadenceExperimentEpoch = epoch;
        cadenceExperimentMapRevision = mapRevision;
        context.preparationFPS = prepFps;
        context.displayFPS = displayFps;
        context.cadenceExperimentStage = transition.stage;
        openCadenceStage({
          stage: transition.stage,
          prepFps,
          displayFps,
          startResultTime: resultTime,
          generation,
          gpuAdmissionMode: transition.gpuAdmissionMode,
        });
        event({
          kind: 'cadenceExperiment',
          atMs: atMs(),
          experimentId,
          phase: 'start',
          stage: transition.stage,
          ...(previousPrepFps !== undefined ? { previousPrepFps } : {}),
          ...(previousDisplayFps !== undefined ? { previousDisplayFps } : {}),
          prepFps,
          displayFps,
          ...(transition.reason !== undefined ? { reason: transition.reason } : {}),
          ...(generation !== undefined ? { generation } : {}),
          ...(epoch !== undefined ? { epoch } : {}),
          ...(mapRevision !== undefined ? { mapRevision } : {}),
          ...(seekRevision !== undefined ? { seekRevision } : {}),
          ...(resultTime !== undefined ? { resultTime } : {}),
          ...(readyFrames !== undefined ? { readyFrames } : {}),
          ...(transition.gpuAdmissionMode !== undefined
            ? { gpuAdmissionMode: transition.gpuAdmissionMode }
            : {}),
          ...(baselineSamples !== undefined ? { baselineSamples } : {}),
          ...(baselineIntervalMs !== undefined ? { baselineIntervalMs } : {}),
        });
        return;
      }
      const stageSummary = finalizeCadenceStage(resultTime);
      if (stageSummary) cadenceExperimentStages.push(stageSummary);
      if (transition.phase === 'switch') {
        if (!transition.stage || prepFps === undefined || displayFps === undefined) return;
        context.preparationFPS = prepFps;
        context.displayFPS = displayFps;
        context.cadenceExperimentStage = transition.stage;
        openCadenceStage({
          stage: transition.stage,
          prepFps,
          displayFps,
          startResultTime: resultTime,
          generation,
          gpuAdmissionMode: transition.gpuAdmissionMode,
        });
        event({
          kind: 'cadenceExperiment',
          atMs: atMs(),
          experimentId,
          phase: 'switch',
          ...(transition.previousStage !== undefined
            ? { previousStage: transition.previousStage }
            : {}),
          stage: transition.stage,
          ...(previousPrepFps !== undefined ? { previousPrepFps } : {}),
          ...(previousDisplayFps !== undefined ? { previousDisplayFps } : {}),
          prepFps,
          displayFps,
          ...(transition.reason !== undefined ? { reason: transition.reason } : {}),
          ...(generation !== undefined ? { generation } : {}),
          ...(epoch !== undefined ? { epoch } : {}),
          ...(mapRevision !== undefined ? { mapRevision } : {}),
          ...(seekRevision !== undefined ? { seekRevision } : {}),
          ...(resultTime !== undefined ? { resultTime } : {}),
          ...(readyFrames !== undefined ? { readyFrames } : {}),
          ...(transition.gpuAdmissionMode !== undefined
            ? { gpuAdmissionMode: transition.gpuAdmissionMode }
            : {}),
          ...(stageSummary ? { stageSummary } : {}),
        });
        return;
      }
      const stages = [...cadenceExperimentStages];
      const qualification = qualifyCadenceExperiment(stages, transition.phase, transition.reason);
      cadenceStage = undefined;
      cadenceExperimentId = undefined;
      cadenceExperimentStages = [];
      cadenceExperimentEpoch = undefined;
      cadenceExperimentMapRevision = undefined;
      delete context.preparationFPS;
      delete context.displayFPS;
      delete context.cadenceExperimentStage;
      event({
        kind: 'cadenceExperiment',
        atMs: atMs(),
        experimentId,
        phase: transition.phase,
        ...(transition.previousStage !== undefined
          ? { previousStage: transition.previousStage }
          : {}),
        ...(previousPrepFps !== undefined ? { previousPrepFps } : {}),
        ...(previousDisplayFps !== undefined ? { previousDisplayFps } : {}),
        ...(prepFps !== undefined ? { prepFps } : {}),
        ...(displayFps !== undefined ? { displayFps } : {}),
        ...(transition.reason !== undefined ? { reason: transition.reason } : {}),
        ...(generation !== undefined ? { generation } : {}),
        ...(epoch !== undefined ? { epoch } : {}),
        ...(mapRevision !== undefined ? { mapRevision } : {}),
        ...(seekRevision !== undefined ? { seekRevision } : {}),
        ...(resultTime !== undefined ? { resultTime } : {}),
        ...(readyFrames !== undefined ? { readyFrames } : {}),
        ...(transition.gpuAdmissionMode !== undefined
          ? { gpuAdmissionMode: transition.gpuAdmissionMode }
          : {}),
        ...(stageSummary ? { stageSummary } : {}),
        stages,
        ...qualification,
      });
    },
    playStart(input: PreviewPlayStartInput) {
      if (disposed || status !== 'recording' || !input || typeof input !== 'object') return;
      const attemptId = positiveInt(input.attemptId);
      if (attemptId === undefined || !playStartStages.has(input.stage)) return;
      const durationMs = nonNegativeFinite(input.durationMs);
      const seekRevision = nonNegativeInt(input.seekRevision);
      const mapRevision = nonNegativeInt(input.mapRevision);
      const resultTime = finiteNumber(input.resultTime);
      const outcome =
        input.outcome !== undefined && playStartOutcomes.has(input.outcome)
          ? input.outcome
          : undefined;
      const reason =
        input.reason !== undefined && playStartReasons.has(input.reason) ? input.reason : undefined;
      const retry = typeof input.retry === 'boolean' ? input.retry : undefined;
      const cold = typeof input.cold === 'boolean' ? input.cold : undefined;
      const eventAtMs = atMs();
      if (input.stage === 'play-request') {
        admittedPlayStart = { recordingId, attemptId };
        pendingPlayStartPublication = undefined;
      } else {
        if (
          !admittedPlayStart ||
          admittedPlayStart.recordingId !== recordingId ||
          admittedPlayStart.attemptId !== attemptId
        )
          return;
        if (input.stage === 'attempt-end') {
          admittedPlayStart = undefined;
          if (pendingPlayStartPublication?.attemptId === attemptId)
            pendingPlayStartPublication = undefined;
        } else if (input.stage === 'playing') {
          admittedPlayStart = undefined;
          pendingPlayStartPublication = {
            recordingId,
            attemptId,
            playingAtMs: eventAtMs,
            ...(resultTime !== undefined ? { startResultTime: resultTime } : {}),
            ...(seekRevision !== undefined ? { seekRevision } : {}),
            ...(mapRevision !== undefined ? { mapRevision } : {}),
            ...(cold !== undefined ? { cold } : {}),
            ...(retry !== undefined ? { retry } : {}),
          };
        }
      }
      event({
        kind: 'playStart',
        atMs: eventAtMs,
        attemptId,
        stage: input.stage,
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(seekRevision !== undefined ? { seekRevision } : {}),
        ...(mapRevision !== undefined ? { mapRevision } : {}),
        ...(resultTime !== undefined ? { resultTime } : {}),
        ...(outcome !== undefined ? { outcome } : {}),
        ...(reason !== undefined ? { reason } : {}),
        ...(retry !== undefined ? { retry } : {}),
        ...(cold !== undefined ? { cold } : {}),
      });
    },
    observe,
    begin,
    observer,
    tick(value: PreviewPerformanceContext) {
      if (!active()) return;
      observe(value);
      const at = now();
      schedulerGapMs = Math.max(schedulerGapMs, at - Math.max(lastTick, started));
      lastTick = at;
      schedulerTicks++;
      if (value.readyFrames === 0) readyEmptyTicks++;
      if (
        value.readyFrames !== undefined &&
        Number.isFinite(value.readyFrames) &&
        value.readyFrames >= 0
      ) {
        peakReadyFrames = Math.max(peakReadyFrames, value.readyFrames);
        minReadyFrames =
          minReadyFrames === undefined
            ? value.readyFrames
            : Math.min(minReadyFrames, value.readyFrames);
      }
      if (cadenceStage) {
        cadenceStage.schedulerTicks++;
        if (value.readyFrames === 0) cadenceStage.readyEmptyTicks++;
        if (
          value.readyFrames !== undefined &&
          Number.isFinite(value.readyFrames) &&
          value.readyFrames >= 0
        ) {
          cadenceStage.peakReadyFrames = Math.max(cadenceStage.peakReadyFrames, value.readyFrames);
          cadenceStage.minReadyFrames =
            cadenceStage.minReadyFrames === undefined
              ? value.readyFrames
              : Math.min(cadenceStage.minReadyFrames, value.readyFrames);
        }
        if (value.gpuAdmissionMode !== undefined)
          cadenceStage.gpuAdmissionModes.add(value.gpuAdmissionMode);
      }
    },
    publish(value: PreviewPerformanceContext, count = 1) {
      if (!active()) return;
      observe(value);
      const at = now();
      publicationGapMs = Math.max(publicationGapMs, at - Math.max(lastPublication, started));
      lastPublication = at;
      publications += count;
      if (pendingPlayStartPublication !== undefined) {
        if (pendingPlayStartPublication.recordingId !== recordingId) {
          pendingPlayStartPublication = undefined;
        } else {
          const publishedTime =
            finiteNumber(value.acceptedResultTime) ?? finiteNumber(value.resultTime);
          const pending = pendingPlayStartPublication;
          if (
            publishedTime !== undefined &&
            (pending.startResultTime === undefined || publishedTime > pending.startResultTime)
          ) {
            pendingPlayStartPublication = undefined;
            const publishedAtMs = Math.max(0, at - recordingStart);
            event({
              kind: 'playStart',
              atMs: publishedAtMs,
              attemptId: pending.attemptId,
              stage: 'first-advancing-publication',
              durationMs: Math.max(0, publishedAtMs - pending.playingAtMs),
              resultTime: publishedTime,
              ...(pending.seekRevision !== undefined ? { seekRevision: pending.seekRevision } : {}),
              ...(pending.mapRevision !== undefined ? { mapRevision: pending.mapRevision } : {}),
              ...(pending.cold !== undefined ? { cold: pending.cold } : {}),
              ...(pending.retry !== undefined ? { retry: pending.retry } : {}),
              outcome: 'ok',
            });
          }
        }
      }
      if (cadenceStage) {
        cadenceStage.publishedFrames += count;
        if (value.width !== undefined && value.height !== undefined) {
          cadenceStage.publishedSizes.set(`${value.width}x${value.height}`, [
            value.width,
            value.height,
          ]);
        }
        if (value.gpuAdmissionMode !== undefined)
          cadenceStage.gpuAdmissionModes.add(value.gpuAdmissionMode);
      }
    },
    longTask,
    sample,
  };
}

export type ReviewPreviewPerformance = ReturnType<typeof createReviewPreviewPerformance>;
