import { isSequenceVideo } from '../../features/video/review/source-identity';
import {
  acquireSequenceFrame,
  planSequenceFrame,
} from '../../workflows/video-review/sequence-frames';
import { createSequenceDrawing } from '../../workflows/video-review/sequence-draw';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import type { ReviewTransportPlayStartReporter, ReviewTransportVisualStart } from './transport';
import {
  resolveDirectWebGpuPresentation,
  resolveGpuPreviewCadenceExperimentConfig,
  resolveGalleryPreviewRollout,
} from './preview-rollout';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { createLogger } from '@sniptale/platform/observability/logger';
import { canCoalescePresentationInteraction } from './preview-presentation-state';
import type { VideoPreviewRenderer } from '../../features/video/preview/preferences';
import { resolveQuickPreviewRasterSize } from '../../features/video/preview/raster';
import { prepareReviewCameraPlans } from '../../features/video/review/advanced/camera-plan-preparation';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import { quickEditMotionBlurCameras } from '../../features/video/review/advanced/motion-blur';
import type { QuickEditCameraTransform } from '../../features/video/review/advanced/types';
import { createEffectRuntimeSandboxExecutor } from '../../workflows/video/effect-runtime-sandbox';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import { createReviewPreviewRenderer } from '../../workflows/video-review/render-preview';
import { prepareReviewTitleFonts } from '../../workflows/video-review/render-fonts';
import type {
  PreviewCadenceExperimentSkipReason,
  PreviewGpuAdmissionMode,
  PreviewGpuAdmissionReason,
  PreviewGpuAdmissionTransition,
  PreviewSceneInvalidationKind,
  ReviewPreviewPerformance,
} from './preview-performance';
import type {
  PreviewPerformanceObserver,
  PreviewPerformanceOutcome,
} from '../../workflows/video/preview-performance-observation';
import { createReviewRecordedCursorHistoryCache } from '../../workflows/video-review/recording-render';
import {
  hasActiveReviewRecordedCursorOverlay,
  hasUsableRecordedCursorTrack,
  isQuickEditCursorMotionPathInherited,
} from '../../features/video/review/advanced/cursor-appearance';
import type { ReviewPreviewRecordingHistorySource } from './use-recording-history';
import {
  isRecordedCameraPathRefresh,
  sameReviewPreviewSceneKey,
} from '../../workflows/video-review/preview-scene';
import {
  hasReviewPreviewSourceFilters,
  resolveReviewPreviewSceneAtTime,
} from '../../workflows/video-review/preview-source-style';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import {
  canPrepareReviewFrameJoin,
  canPresentReviewPlaybackGroup,
  canPrepareReviewPreviewConfigurationTransition,
  planReviewPreviewConfiguration,
  planReviewFixedRangeUse,
  planReviewPreviewFrameInputs,
  planReviewSceneResourceUses,
  REVIEW_GPU_PROGRAM_PREPARATION_LEAD,
  type ReviewPreviewFrameInputs,
} from '../../workflows/video-review/preview-frame-inputs';
import { createReviewFramePreparationScheduler } from '../../workflows/video/preview-frame-preparation';
import {
  quickEditWebcamScreenPlacementAt,
  type QuickEditWebcamPlacement,
} from '../../features/video/review/advanced/webcam';
import {
  createReviewPreviewPresentation,
  createReviewPresentationPaintClock,
  ReviewObsoletePresentation,
  type ReviewPresentationCaptureLease,
} from '../../workflows/video/preview-presentation';
import type { useReviewCutTransitionProvider } from './cut-transition-preview';
import { createReviewWebcamPreviewSource } from './webcam-preview';
import {
  attachReviewPreviewCamera,
  captureReviewPreviewFrame,
  captureDecodedReviewPreviewFrame,
} from './preview-presentation-frame';
import {
  createPreviewSourceProvider,
  type PreviewSourceProvider,
  type PreviewSourceDemand,
} from '../../workflows/video/preview-source';
import {
  createPreviewHtmlSourceProvider,
  type PreparedPreviewSourceLease,
} from '../../workflows/video/preview-html-source';
import {
  buildReviewTimeMap,
  hasVisibleSpeedRamp,
  reviewSegmentAtResult,
  reviewSegmentSourceTime,
} from '../../features/video/review/timeline';
import { reviewCutTransitionAt } from '../../features/video/review/cuts';
import {
  buildReviewPreviewBoundaries,
  nearestReviewCut,
  nextReviewPlaybackDeadline,
  reviewIncomingSourceKind,
  reviewPlaybackFirstUse,
  reviewPlaybackFrameAtOrAfter,
  reviewSpeedFrameTimes,
  reviewPlaybackSpans,
  reviewTransitionFrameSpan,
} from './preview-boundaries';
import {
  createPresentationAdmission,
  reviewPreviewReadyFrameCapacity,
} from './preview-presentation-admission';
import {
  upcomingReviewCutAnnotationInputs,
  planReviewCutAnnotationSamples,
  upcomingReviewCutPrograms,
  planUpcomingReviewCutSideInputs,
} from '../../workflows/video-review/cut-transition-frames';
import { reviewPresentedGeometry } from '../../workflows/video-review/gpu-preview-geometry';
import {
  MAX_PREVIEW_RANGE_HANDOFF_FRAMES,
  type ReviewPreviewRangeSource,
  type ReviewRenderedPreviewRange,
} from '../../workflows/video-review/preview-rendered-range';
import { createReviewReadyVideoLayer, supportsReviewReadyVideo } from './preview-ready-video';
import {
  createReviewExportDiagnostics,
  reviewExportPhase,
} from '../../workflows/video-review/export-diagnostics';
import type {
  DecodedGpuSurfaceOwnership,
  PresentationInput,
  PresentationCameraState,
  Description,
  Renderer,
  PresentedFrame,
  Prepared,
  RenderFrame,
  ReviewPreviewPresentationStatus,
} from './preview-presentation-state';

type PresentationSnapshot = {
  input: PresentationInput;
  cut: ReturnType<typeof useReviewCutTransitionProvider>;
  placement: QuickEditWebcamPlacement | null;
};
type Position = ReturnType<NonNullable<PresentationInput['readPosition']>>;
type TransitionInput = ReturnType<PresentationSnapshot['cut']['read']>;
type FrameRequestPlan = {
  readonly position: Position;
  readonly firstUse?: number;
  readonly inputs?: ReviewPreviewFrameInputs;
  readonly range?: PreparedRangeOwner;
};
type Boundaries = ReturnType<typeof buildReviewPreviewBoundaries>;
type PreparedSpeedSamples = {
  segmentId: string;
  resultStart: number;
  mediaTimes: ReadonlySet<number>;
};
type PreparedSourcePosition = {
  boundary: Boundaries[number];
  provider: PreviewSourceProvider;
  controller: AbortController;
  sourceIdentity: string;
  file: ReviewOriginal;
  demand: PreviewSourceDemand;
  mapRevision: number;
  epoch: number;
  seekRevision: number | undefined;
  ready: boolean;
  retainedAcrossRefresh: boolean;
  speedSamples?: PreparedSpeedSamples;
};
const SOURCE_PREPARATION_LEAD = 1;
const IDLE_RANGE_PREPARATION_MS = 750;
const ANNOTATION_PREPARATION_LEAD = 2;
// This prepares the entire bounded speed interval while ordinary playback still owns the screen.
const FAST_SOURCE_PREPARATION_LEAD = 3;
const SOURCE_HANDOFF_WINDOW = 0.25;
const CUT_DEADLINE_WINDOW = 0.9;
const CUT_RENDER_LEAD = 0.126;
const TRANSITION_RENDER_LEAD = 0.175;
const JOIN_SEAM_PRIORITY_WINDOW = 0.09;
const JOIN_SEAM_LEAD_EPSILON = 1e-6;
// Millisecond-quantized PTS can round 30 FPS source times up by half a tick.
const SOURCE_TIMESTAMP_TOLERANCE = 0.0005;

function sourcePreparationLead(boundary: Boundaries[number]) {
  return boundary.kind === 'speed-exit' ? FAST_SOURCE_PREPARATION_LEAD : SOURCE_PREPARATION_LEAD;
}

function previewVideoMediaTime(
  segment: ReturnType<typeof buildReviewTimeMap>[number],
  sourceTime: number
) {
  // Ramp samples are snapped by the provider to the same container grid as export.
  if (segment.ramp) return sourceTime;
  return sourceTime + SOURCE_TIMESTAMP_TOLERANCE < segment.sourceEnd
    ? sourceTime + SOURCE_TIMESTAMP_TOLERANCE
    : sourceTime;
}
type CameraSource = ReturnType<typeof createReviewWebcamPreviewSource>;
type PreparedRangeOwner = {
  file: ReviewOriginal;
  revision: number;
  mapRevision: number | undefined;
  description: Description;
  controller: AbortController;
  start: number;
  end: number;
  pending: boolean;
  ready?: ReviewRenderedPreviewRange;
  video?: ReturnType<typeof createReviewReadyVideoLayer>;
  renderTurn?: { promise: Promise<void>; resume(): void } | undefined;
};
type CapturedRangeFrame = {
  readonly rangeOwner: PreparedRangeOwner;
  readonly rangeOutput: PresentedFrame;
  transfer(): void;
};
type CapturedFrame = RenderFrame | CapturedRangeFrame;
const logger = createLogger({ namespace: 'video-review.preview' });
const READY_VIDEO_RESERVED_SURFACES = 3;
const PREVIEW_EFFECT_PIXELS_AT_30_FPS = 1280 * 720;
const GPU_ADMISSION_PRESSURE_STREAK = 4;
const GPU_ADMISSION_PROBE_SAMPLES = 3;
// Healthy 3-sample probes in diagnostics finish in ~245-252 ms; cap stalled probes well before 1.5-1.9 s.
const GPU_ADMISSION_PROBE_DEADLINE_MS = 450;
const GPU_ADMISSION_SINGLE_REVERT_STREAK = 4;
const GPU_ADMISSION_MAX_PROBES = 2;
const GPU_ADMISSION_COOLDOWN_COMPLETIONS = 24;
const GPU_ADMISSION_PRESSURE_PERIOD_RATIO = 1.5;
const GPU_ADMISSION_BASELINE_PERIOD_RATIO = 1.15;
const GPU_ADMISSION_REPROBE_WORSENING_RATIO = 1.25;
const GPU_ADMISSION_IMPROVEMENT_RATIO = 0.85;
const CADENCE_EXPERIMENT_STAGE_DURATION_MS = 600;
const CADENCE_EXPERIMENT_STAGES = [
  { id: 'prep30-show30', prepFps: 30, displayFps: 30 },
  { id: 'prep60-show30', prepFps: 60, displayFps: 30 },
  { id: 'prep60-show60', prepFps: 60, displayFps: 60 },
] as const;
class PendingPresentation extends Error {
  constructor(readonly retryAfterCapture = false) {
    super();
  }
}
type Publication = {
  completed: PresentedFrame;
  watermarkBounds: Prepared['watermarkBounds'];
  position?: ReturnType<NonNullable<PresentationInput['readPosition']>> | undefined;
  source: 'decoded' | 'compatibility' | PreparedRangeOwner;
  retain(): void;
};
type RequestCaptureReceipt = {
  readonly description: Description;
  readonly resultTime: number;
  readonly epoch: number;
  readonly mapRevision: number;
  readonly segmentId: string;
};

/** Observe a physical source read without adding to the unobserved promise chain. */
function observeSourceRead<T>(
  observer: PreviewPerformanceObserver | undefined,
  phase: 'sourceReadWait' | 'sourceAcquire' | 'sequenceDecode' | 'sequenceDraw' | 'sequenceFilter',
  signal: AbortSignal,
  read: () => Promise<T>
): Promise<T> {
  let finish: ReturnType<PreviewPerformanceObserver>;
  try {
    finish = observer?.(phase);
  } catch {
    return read();
  }
  if (!finish) return read();
  const report = (outcome: PreviewPerformanceOutcome) => {
    try {
      finish(outcome);
    } catch {
      // The diagnostic receiver cannot keep or discard a source lease.
    }
  };
  const fail = (error: unknown): never => {
    report(
      signal.aborted ? 'aborted' : error instanceof PendingPresentation ? 'discarded' : 'failed'
    );
    throw error;
  };
  try {
    return read().then((result) => {
      report(signal.aborted ? 'aborted' : result === null ? 'discarded' : 'completed');
      return result;
    }, fail);
  } catch (error) {
    return fail(error);
  }
}

export function createManualPresentationOwner(
  latest: () => PresentationSnapshot,
  report: (status: ReviewPreviewPresentationStatus) => void,
  reportBounds: (bounds: Prepared['watermarkBounds'] | null) => void,
  reportCamera: (state: PresentationCameraState) => void,
  performanceDiagnostics?: ReviewPreviewPerformance
) {
  return new ManualPresentationSession(
    latest,
    report,
    reportBounds,
    reportCamera,
    performanceDiagnostics
  );
}

/** One mounted lifetime owns renderer, publication, camera and scheduler teardown. */
class ManualPresentationSession {
  private readonly rollout = resolveGalleryPreviewRollout();
  private readonly directWebGpuPresentation = resolveDirectWebGpuPresentation();
  private readonly cadenceExperimentConfig = resolveGpuPreviewCadenceExperimentConfig();
  private readonly cadenceExperimentEnabled = this.cadenceExperimentConfig.armed;
  private readonly decodedSourceFrames = new WeakSet<RenderFrame>();
  private readonly requestPlans = new WeakMap<object, FrameRequestPlan>();
  private readonly requestReceipts = new WeakMap<object, RequestCaptureReceipt>();
  private readonly descriptionGenerations = new WeakMap<Description, number>();
  private readonly cameraCaptionScenes = new WeakMap<Description['scene'], Description['scene']>();
  private requestGeneration = 0;
  private movementBase: Description | null = null;
  private movementInstance: ReviewAnnotationEffect | null = null;
  private diagnostics = createReviewExportDiagnostics({ destination: 'preview', route: 'render' });
  private diagnosed = false;
  private disposed = false;
  private waiting = false;
  private playing = false;
  private priming = false;
  private visualStart:
    | {
        position: Position;
        signal: AbortSignal;
        ready: PromiseWithResolvers<void>;
        cancel(): void;
        startedAt: number;
        reportPlayStartStage?: ReviewTransportPlayStartReporter;
      }
    | undefined;
  private interacting = false;
  private sequence = 0;
  private current: Description | null = null;
  private statusDescription: Description | null = null;
  private renderedRange: PreparedRangeOwner | undefined;
  private idleRangePreparation:
    | {
        description: Description;
        time: number;
        source: ReviewPreviewRangeSource;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  private cameraDescription: Description | null = null;
  private resultTime = 0;
  private front: PresentedFrame | null = null;
  private frontDescription: Description | null = null;
  private cursorHistory: {
    sourceIdentity: string;
    project: ReviewPreviewRecordingHistorySource['project'];
    telemetry: ReviewPreviewRecordingHistorySource['telemetry'];
    cache: ReturnType<typeof createReviewRecordedCursorHistoryCache>;
  } | null = null;
  private cameraSource: CameraSource | null = null;
  private cameraEvidence = 0;
  private cameraState: PresentationCameraState = { phase: 'loading', duration: 0, ready: false };
  private readonly publications: number[] = [];
  private readonly video: HTMLVideoElement | null;
  private readonly sourceIdentity: string;
  private readonly drawing;
  private readonly surfaceOwner = {};
  private decodedSurface: {
    epoch: number;
    mapRevision: number;
    callback: NonNullable<PresentationInput['onDecodedSurfaceOwnership']>;
  } | null = null;
  private clockActive = false;
  private readonly admission: ReturnType<typeof createPresentationAdmission>;
  private contextLost = false;
  private sourceProvider: PreviewSourceProvider | null = null;
  private readonly sourceReads = new WeakMap<PreviewSourceProvider, Promise<void>>();
  private readonly borrowedSources = new Map<PreviewSourceProvider, number>();
  private readonly retiringSources = new Set<PreviewSourceProvider>();
  private htmlSourceProvider: ReturnType<typeof createPreviewHtmlSourceProvider> | null = null;
  private boundaryPlan: {
    edits: NonNullable<PresentationInput['cut']>['edits'];
    duration: number;
    regions: Description['scene']['zoomRegions'];
    transitions: PresentationSnapshot['cut']['plans'];
    mapRevision: number;
    boundaries: Boundaries;
    segments: Readonly<ReturnType<typeof buildReviewTimeMap>>;
    spans: ReturnType<typeof reviewPlaybackSpans>;
  } | null = null;
  private readonly preparedSources: PreparedSourcePosition[] = [];
  private readonly speedPreparationKeys = new WeakMap<Boundaries[number], object>();
  private deadlineSample: Position | null = null;
  private readonly deadlineRequests = new WeakSet<object>();
  private readonly skippedRequests = new WeakSet<object>();
  private warmedBoundaries = new WeakSet<Boundaries[number]>();
  private boundaryPreparationLifetime: AbortController | undefined;
  private scenePreparation:
    | {
        description: Description;
        sourceIdentity: string;
        seekRevision: PresentationInput['seekRevision'];
        mapRevision: number | undefined;
        plans: PresentationSnapshot['cut']['plans'];
        modelSamples: ReturnType<typeof planReviewCutAnnotationSamples>;
        resources: ReturnType<typeof planReviewSceneResourceUses>;
        controller: AbortController;
      }
    | undefined;
  private preparationObservation: { epoch: number; mapRevision: number; time: number } | undefined;
  private readonly readPreparationTime = () =>
    this.latest().input.readPosition?.().resultTime ?? undefined;
  private readonly preparation = createReviewFramePreparationScheduler(
    undefined,
    this.readPreparationTime,
    this.rollout.preparedScene ? () => this.hasAdvisoryRenderReserve() : undefined
  );
  private cutSidePreparation:
    | {
        plan: PresentationSnapshot['cut']['plans'][number];
        controller: AbortController;
        keys: Record<'before' | 'after', object>;
      }
    | undefined;
  private sourceReady = false;
  private sourceUnsupported = false;
  private sourceDiscontinuity = true;
  private pausedPosition: Position | undefined;
  private clockSample: { sourceTime: number; resultTime: number; position?: Position } | null =
    null;
  private sourceFrameCallback: number | null = null;
  private renderer: Renderer;
  private rendererPreference: VideoPreviewRenderer;
  private gpuRecoveryPending = false;
  private readonly activeGpuRenders = new Set<{ concurrent: boolean }>();
  private gpuAdmissionGeneration = 0;
  private gpuAdmissionTransport: { epoch: number; mapRevision: number } | undefined;
  private gpuAdmissionMode: 'dual' | 'probing' | 'single' = 'dual';
  private gpuAdmissionPressureStreak = 0;
  private gpuAdmissionStreakFirstAt = 0;
  private gpuAdmissionStreakAnchored = false;
  private gpuAdmissionLastCompletionAt = 0;
  private gpuAdmissionStreakDurationTotalMs = 0;
  private gpuAdmissionBaselineIntervalMs = 0;
  private gpuAdmissionProbeStartedAt = 0;
  private gpuAdmissionProbeSamples = 0;
  private gpuAdmissionProbeDurationTotalMs = 0;
  private gpuAdmissionProbePeakReadyFrames = 0;
  private gpuAdmissionSingleRevertStreak = 0;
  private gpuAdmissionProbesRemaining = GPU_ADMISSION_MAX_PROBES;
  private gpuAdmissionCooldownRemaining = 0;
  private gpuAdmissionRejectedBaselineMs = 0;
  private cadenceExperimentId = 0;
  private cadenceExperimentCompletedRun:
    | { epoch: number; mapRevision: number; generation: number }
    | undefined;
  private cadenceExperiment:
    | {
        id: number;
        stageIndex: number;
        stageStartedAt: number;
        stageDurationMs: number;
        generation: number;
        epoch: number;
        mapRevision: number;
        latchedAdmissionMode: PreviewGpuAdmissionMode;
      }
    | undefined;
  private lastUpdateSeekRevision: number | undefined;
  private lastUpdateTransport: { epoch: number; mapRevision: number } | undefined;
  private readonly scheduler: ReturnType<
    typeof createReviewPreviewPresentation<Description, Prepared, CapturedFrame, Publication>
  >;

  constructor(
    private readonly latest: () => PresentationSnapshot,
    private readonly report: (status: ReviewPreviewPresentationStatus) => void,
    private readonly reportBounds: (bounds: Prepared['watermarkBounds'] | null) => void,
    private readonly reportCamera: (state: PresentationCameraState) => void,
    private readonly performanceDiagnostics?: ReviewPreviewPerformance
  ) {
    this.video = latest().input.video.current;
    this.sourceIdentity = latest().input.sourceIdentity;
    this.admission = createPresentationAdmission(
      () => ({ playing: this.latest().input.playing, video: this.latest().input.video.current }),
      () => this.current,
      () => this.resultTime,
      () => this.front,
      this.maximumInFlight,
      this.rollout.preparedScene ? reviewPreviewReadyFrameCapacity : undefined,
      this.rollout.readyImages && !this.directWebGpuPresentation ? 'image' : 'surface'
    );
    const readAsset = latest().input.readAsset;
    this.drawing = latest().input.montage
      ? createSequenceDrawing({
          readAsset,
          preview: 'player',
          useGpu: () => this.rendererPreference === 'gpu' && !this.contextLost,
        })
      : undefined;
    this.rendererPreference = this.latest().input.preferences.renderer ?? 'gpu';
    this.renderer = this.createRenderer();
    this.scheduler = createReviewPreviewPresentation({
      ...createReviewPresentationPaintClock(),
      allowPreparedPlayingFrames: true,
      allowImmediateInteractionFrames: this.rollout.preparedScene,
      canCoalesceInteraction: canCoalescePresentationInteraction,
      canAdoptPlayingScene: this.canAdoptPlayingScene,
      canShareDraw: this.canShareDraw,
      maximumInFlight: (description) =>
        description.renderer === 'legacy' ? 1 : this.maximumInFlight(description.scene),
      maximumQueuedFrames: this.maximumQueuedFrames,
      now: () => performance.now(),
      sampleTime: this.sampleTime,
      fillPlaybackDeadlines: this.fillPlaybackDeadlines,
      canBufferPlayback: this.canBufferPlayback,
      performanceObserver: () => this.performanceDiagnostics?.observer(),
      observePlaybackClock: () => {
        const probing = this.gpuAdmissionMode === 'probing';
        if (
          !probing &&
          !this.cadenceExperiment &&
          !this.rollout.preparedScene &&
          !this.performanceDiagnostics?.active()
        )
          return;
        const live = this.latest().input.readPosition?.();
        const nowMs = probing || this.cadenceExperiment ? performance.now() : 0;
        if (probing) this.expireGpuAdmissionProbeIfNeeded(nowMs, live);
        const readyFrames =
          this.cadenceExperiment || this.performanceDiagnostics?.active()
            ? this.scheduler.readyFrameCount()
            : 0;
        if (this.cadenceExperiment) this.advanceCadenceExperiment(nowMs, live, readyFrames);
        if (this.performanceDiagnostics?.active()) {
          const cadenceStage = this.activeCadenceExperimentStage();
          this.performanceDiagnostics.tick({
            ...(live?.resultTime != null ? { resultTime: live.resultTime } : {}),
            ...(live?.source
              ? { sourceTime: live.source.sourceTime, sourceKind: live.source.kind }
              : {}),
            readyFrames,
            sourceReady: this.sourceReady,
            gpuAdmissionMode: this.gpuAdmissionMode,
            ...(cadenceStage
              ? {
                  preparationFPS: cadenceStage.prepFps,
                  displayFPS: cadenceStage.displayFps,
                  cadenceExperimentStage: cadenceStage.id,
                }
              : {}),
          });
        }
        if (this.rollout.preparedScene && live?.source && live.resultTime !== null)
          this.observePreparation(live);
      },
      bufferedDisplayClock: () => {
        const live = this.latest().input.readPosition?.();
        const range = this.renderedRange;
        if (range?.video) range.video.advance(this.readReadyVideoClock(range, live));
        if (live?.resultTime == null) return;
        const fps = this.effectiveDisplayFps();
        const displayFps = this.activeExperimentDisplayFps();
        // Ready outputs keep their clock even when the next frame cannot acquire its inputs.
        if (
          this.rollout.preparedScene &&
          this.playing &&
          !this.interacting &&
          live.source &&
          this.boundaryPlan?.mapRevision === live.mapRevision
        )
          return {
            epoch: live.epoch,
            mapRevision: live.mapRevision,
            time: live.resultTime,
            fps,
            ...(displayFps !== undefined ? { displayFps } : {}),
          };
        const cut = this.deadlineCut(live);
        const segment = !cut && this.ordinaryDeadlineSegment(live);
        const span = cut ?? (segment ? this.boundaryPlan!.spans.get(segment) : undefined);
        if (span)
          return {
            epoch: live.epoch,
            mapRevision: live.mapRevision,
            time: live.resultTime,
            fps,
            ...(displayFps !== undefined ? { displayFps } : {}),
          };
      },
      canCapture: (request) => !this.skippedRequests.has(request),
      captureObsolete: this.captureObsolete,
      publicationReady: this.publicationReady,
      publicationFirstUse: (request) => this.requestPlans.get(request)?.firstUse,
      publicationIntervalContains: this.publicationIntervalContains,
      prepare: this.prepare,
      capture: this.capture,
      render: this.render,
      publish: (value, request, fromPreviousScene, displayTime) =>
        this.publish(value, request.scene, fromPreviousScene, displayTime),
      onPrimed: (request) => {
        const start = this.visualStart;
        if (!start || start.signal.aborted) return;
        const position = this.requestPlans.get(request)?.position;
        if (position === start.position && request.time === position.resultTime) {
          if (start.reportPlayStartStage) {
            start.reportPlayStartStage('visual-primed', {
              durationMs: Math.max(0, performance.now() - start.startedAt),
              outcome: 'ok',
            });
          }
          start.ready.resolve();
        }
      },
      onError: this.onError,
    });
    this.connectSources();
    this.syncCadenceExperimentDiagnostics();
  }

  /** Accept one exact advancing sample while the transport prepares its audio graph. */
  readonly prepareVisualStart: ReviewTransportVisualStart = (request, signal) => {
    const input = this.latest().input;
    const description = this.current;
    const position = request.position;
    const binding = input.cut;
    const reportPlayStartStage = request.reportPlayStartStage;
    const skipVisualStart = () => {
      reportPlayStartStage?.('visual-start', { outcome: 'skipped', reason: 'not-required' });
      return undefined;
    };
    if (
      !this.rollout.preparedScene ||
      !this.rollout.readyImages ||
      this.disposed ||
      !description ||
      !binding ||
      !this.canDecodeSource() ||
      this.sourceUnsupported ||
      !this.video ||
      (this.video.readyState < 1 && this.needsSourceMetadata(description)) ||
      input.deferFrames ||
      this.contextLost ||
      this.diagnosed ||
      this.interacting ||
      input.assetsPending ||
      (description.renderer ?? 'gpu') !== 'gpu' ||
      signal.aborted ||
      position.resultTime === null ||
      !position.source ||
      request.seekRevision !== input.seekRevision
    )
      return skipVisualStart();
    const map = binding.readTimeMap?.();
    if (map && map.mapRevision !== position.mapRevision) return skipVisualStart();
    const segments = map?.segments ?? buildReviewTimeMap(binding.duration, binding.edits);
    const fps = description.fps ?? 30;
    const time = nextReviewPlaybackDeadline(
      position.resultTime,
      fps,
      1 / fps,
      position.resultTime,
      this.latest().cut.plans
    );
    if (time === null || time <= position.resultTime) return skipVisualStart();
    const segment = reviewSegmentAtResult(segments, time);
    if (!segment || segment.kind === 'cut') return skipVisualStart();
    const target =
      segment.kind === 'freeze'
        ? this.positionForHeldFrame(position, segment, time)
        : this.positionForVideoFrame(position, segment, `video:${segments.indexOf(segment)}`, time);
    this.finishVisualStart();
    const startedAt = reportPlayStartStage ? performance.now() : 0;
    reportPlayStartStage?.('visual-start', { outcome: 'ok' });
    const ready = Promise.withResolvers<void>();
    const cancel = () => {
      this.finishVisualStart();
      if (this.priming && this.current) {
        this.priming = false;
        this.scheduler.update({
          scene: this.current,
          generation: String(this.sequence),
          visible: false,
          playing: false,
          interacting: false,
          frameRate: null,
          detailedPaused: false,
          pausedTime: input.pausedResultTime,
        });
      }
    };
    this.visualStart = {
      position: target,
      signal,
      ready,
      cancel,
      startedAt,
      ...(reportPlayStartStage ? { reportPlayStartStage } : {}),
    };
    signal.addEventListener('abort', cancel, { once: true });
    if (input.preparingPlayback) this.update(description, this.sequence, false);
    return ready.promise;
  };

  private finishVisualStart(error?: unknown) {
    const start = this.visualStart;
    if (!start) return;
    this.visualStart = undefined;
    start.signal.removeEventListener('abort', start.cancel);
    if (error !== undefined) start.ready.reject(error);
    else start.ready.resolve();
  }

  private reportClock(active: boolean) {
    if (this.clockActive === active) return;
    this.clockActive = active;
    this.latest().input.onPresentationActive?.(this.sourceIdentity, active);
  }

  private reportDecodedSurface(
    position: Pick<DecodedGpuSurfaceOwnership, 'epoch' | 'mapRevision'> | null
  ) {
    const previous = this.decodedSurface;
    const callback = position ? this.latest().input.onDecodedSurfaceOwnership : undefined;
    if (previous && callback !== previous.callback) {
      this.decodedSurface = null;
      previous.callback(this.surfaceOwner, null);
    }
    if (!position || !callback) return;
    const { epoch, mapRevision } = position;
    if (
      previous?.callback === callback &&
      previous.epoch === epoch &&
      previous.mapRevision === mapRevision
    )
      return;
    this.decodedSurface = { epoch, mapRevision, callback };
    callback(this.surfaceOwner, {
      owner: this.surfaceOwner,
      sourceIdentity: this.sourceIdentity,
      epoch,
      mapRevision,
    });
  }

  private preparedLayerFonts?: Description['montage'];

  private cameraAllowsDecodedSurface(scene = this.current?.scene) {
    if (!scene?.webcam?.enabled && !this.latest().input.scene?.webcam?.enabled) return true;
    return this.rollout.preparedScene && this.cameraSource?.canOverlapCapture === true;
  }

  private clearFront() {
    this.reportDecodedSurface(null);
    this.front?.canvas.parentElement?.replaceChildren();
    this.front?.release();
    this.front = null;
    this.frontDescription = null;
    this.latest().input.onGeometry?.(null, undefined, this.sourceIdentity);
  }

  private status(
    phase: ReviewPreviewPresentationStatus['phase'],
    description: Description | null = this.statusDescription ?? this.current
  ) {
    if (this.disposed) return;
    if (this.performanceDiagnostics?.active()) this.performanceDiagnostics.observe({ phase });
    const last = this.publications.at(-1),
      first = this.publications[0];
    const generation =
      description !== null
        ? (this.descriptionGenerations.get(description) ??
          (description === this.current ? this.sequence : undefined))
        : undefined;
    this.report({
      phase,
      ...(description?.sceneKey ? { sceneKey: description.sceneKey } : {}),
      ...(generation !== undefined ? { generation } : {}),
      ...(this.front?.renderer
        ? {
            renderer: {
              ...this.front.renderer,
              ...(this.front.renderer.backend === 'gpu' &&
              this.sourceReady &&
              !this.sourceUnsupported
                ? { decodedSourceIdentity: this.sourceIdentity }
                : {}),
            },
          }
        : {}),
      captionConflicts: this.front?.captionConflicts ?? [],
      nativeVideoFPS: null,
      actualRaster: this.front
        ? { width: this.front.canvas.width, height: this.front.canvas.height }
        : null,
      presentedFPS:
        this.playing && last !== undefined && first !== undefined && last > first
          ? ((this.publications.length - 1) * 1000) / (last - first)
          : null,
    });
  }

  private maximumInFlight = (scene: Description['scene']): 1 | 2 | 3 | 4 => {
    const deadlineSlots = this.fillPlaybackDeadlines();
    if (deadlineSlots) return deadlineSlots;
    if (
      scene.webcam?.enabled &&
      (!this.sourceReady ||
        this.sourceUnsupported ||
        !this.cameraSource?.canOverlapCapture ||
        this.front?.outputKind !== 'gpu-surface')
    )
      return 1;
    return this.renderer?.maximumInFlight(this.rendererScene(scene)) ?? 1;
  };

  private canShareDraw = (
    _prepared: Prepared,
    frame: CapturedFrame,
    request: { scene: Description }
  ) => {
    if ('rangeOutput' in frame) return true;
    if (!this.playing || this.interacting || this.priming) return false;
    if (request.scene.renderer === 'legacy') return false;
    return this.gpuAdmissionMode === 'dual';
  };

  private activeCadenceExperimentStage() {
    return this.cadenceExperiment
      ? CADENCE_EXPERIMENT_STAGES[this.cadenceExperiment.stageIndex]
      : undefined;
  }

  private effectivePreparationFps() {
    return this.activeCadenceExperimentStage()?.prepFps ?? this.current?.fps ?? 30;
  }

  private effectiveDisplayFps() {
    return this.activeCadenceExperimentStage()?.displayFps ?? this.current?.fps ?? 30;
  }

  private activeExperimentDisplayFps() {
    return this.activeCadenceExperimentStage()?.displayFps;
  }

  private syncCadenceExperimentDiagnostics() {
    const config = this.cadenceExperimentConfig;
    this.performanceDiagnostics?.cadenceExperimentStatus({
      armed: config.armed,
      activation: config.activation,
      directPresentation: config.directPresentation,
      ...(config.disabledReason !== undefined ? { disabledReason: config.disabledReason } : {}),
    });
    if (import.meta.env.MODE !== 'test-e2e') return;
    const host = this.latest().input.host?.current;
    if (!host) return;
    host.dataset['previewCadenceExperiment'] = config.armed ? 'armed' : 'disabled';
    host.dataset['previewCadenceExperimentActivation'] = config.activation;
    if (config.disabledReason !== undefined) {
      host.dataset['previewCadenceExperimentReason'] = config.disabledReason;
    } else {
      delete host.dataset['previewCadenceExperimentReason'];
    }
  }

  private clearCadenceExperimentHostMarker() {
    if (import.meta.env.MODE !== 'test-e2e') return;
    const host = this.latest().input.host?.current;
    if (!host) return;
    delete host.dataset['previewCadenceExperiment'];
    delete host.dataset['previewCadenceExperimentActivation'];
    delete host.dataset['previewCadenceExperimentReason'];
  }

  private maybeStartCadenceExperiment(args: {
    nowMs: number;
    position: Position | undefined;
    readyFrames: number;
    baselineSamples: number;
    baselineIntervalMs: number;
  }): { started: true } | { started: false; skipReason: PreviewCadenceExperimentSkipReason } {
    if (!this.cadenceExperimentEnabled) {
      return {
        started: false,
        skipReason: this.cadenceExperimentConfig.disabledReason ?? 'not-enabled',
      };
    }
    if (this.cadenceExperiment) return { started: false, skipReason: 'already-active' };
    if (
      this.disposed ||
      !this.playing ||
      this.interacting ||
      this.priming ||
      this.rendererPreference !== 'gpu'
    )
      return { started: false, skipReason: 'not-playing' };
    const diagnostics = this.performanceDiagnostics;
    const input = this.latest().input;
    const live = args.position ?? input.readPosition?.();
    const generation = this.sequence;
    const recordSkip = (skipReason: PreviewCadenceExperimentSkipReason) => {
      if (diagnostics?.readStatus() === 'recording') {
        diagnostics.cadenceExperiment({
          phase: 'skipped',
          reason: skipReason,
          generation,
          ...(live ? { epoch: live.epoch, mapRevision: live.mapRevision } : {}),
          ...(input.seekRevision !== undefined ? { seekRevision: input.seekRevision } : {}),
          ...(live?.resultTime != null ? { resultTime: live.resultTime } : {}),
          readyFrames: args.readyFrames,
          gpuAdmissionMode: this.gpuAdmissionMode,
          baselineSamples: args.baselineSamples,
          baselineIntervalMs: args.baselineIntervalMs,
        });
      }
      return { started: false as const, skipReason };
    };
    if (!diagnostics?.active()) return recordSkip('recorder-inactive');
    if (!live || live.resultTime === null) return recordSkip('no-position');
    const done = this.cadenceExperimentCompletedRun;
    if (
      done &&
      done.epoch === live.epoch &&
      done.mapRevision === live.mapRevision &&
      done.generation === generation
    )
      return recordSkip('already-completed');
    const id = ++this.cadenceExperimentId;
    const stage = CADENCE_EXPERIMENT_STAGES[0];
    const previousFps = this.current?.fps ?? 30;
    this.cadenceExperiment = {
      id,
      stageIndex: 0,
      stageStartedAt: args.nowMs,
      stageDurationMs: CADENCE_EXPERIMENT_STAGE_DURATION_MS,
      generation,
      epoch: live.epoch,
      mapRevision: live.mapRevision,
      latchedAdmissionMode: this.gpuAdmissionMode,
    };
    diagnostics.cadenceExperiment({
      experimentId: id,
      phase: 'start',
      stage: stage.id,
      previousPrepFps: previousFps,
      previousDisplayFps: previousFps,
      prepFps: stage.prepFps,
      displayFps: stage.displayFps,
      reason: 'sustained-degradation',
      generation,
      epoch: live.epoch,
      mapRevision: live.mapRevision,
      ...(input.seekRevision !== undefined ? { seekRevision: input.seekRevision } : {}),
      resultTime: live.resultTime,
      readyFrames: args.readyFrames,
      gpuAdmissionMode: this.gpuAdmissionMode,
      baselineSamples: args.baselineSamples,
      baselineIntervalMs: args.baselineIntervalMs,
    });
    return { started: true };
  }

  private emitCadenceStageTransition(
    diagnostics: ReviewPreviewPerformance,
    exp: NonNullable<ManualPresentationSession['cadenceExperiment']>,
    currentStage: (typeof CADENCE_EXPERIMENT_STAGES)[number],
    transition: {
      phase: 'switch' | 'complete' | 'incomplete';
      stage?: (typeof CADENCE_EXPERIMENT_STAGES)[number]['id'];
      prepFps: number;
      displayFps: number;
      reason:
        | 'stage-complete'
        | 'completed'
        | 'playback-ended'
        | 'transport-changed'
        | 'scene-changed'
        | 'renderer-changed'
        | 'invalidated'
        | 'recording-stopped'
        | 'disposed';
      epoch: number;
      mapRevision: number;
      seekRevision: number | undefined;
      resultTime: number | null | undefined;
      readyFrames: number;
    }
  ) {
    diagnostics.cadenceExperiment({
      experimentId: exp.id,
      phase: transition.phase,
      previousStage: currentStage.id,
      ...(transition.stage !== undefined ? { stage: transition.stage } : {}),
      previousPrepFps: currentStage.prepFps,
      previousDisplayFps: currentStage.displayFps,
      prepFps: transition.prepFps,
      displayFps: transition.displayFps,
      reason: transition.reason,
      generation: this.sequence,
      epoch: transition.epoch,
      mapRevision: transition.mapRevision,
      ...(transition.seekRevision !== undefined ? { seekRevision: transition.seekRevision } : {}),
      ...(transition.resultTime != null ? { resultTime: transition.resultTime } : {}),
      readyFrames: transition.readyFrames,
      gpuAdmissionMode: this.gpuAdmissionMode,
    });
  }

  private advanceCadenceExperiment(nowMs: number, position?: Position, readyFrames?: number) {
    const exp = this.cadenceExperiment;
    if (!exp) return;
    if (
      this.disposed ||
      !this.playing ||
      this.interacting ||
      this.priming ||
      this.rendererPreference !== 'gpu'
    ) {
      this.stopCadenceExperiment('playback-ended', position, readyFrames);
      return;
    }
    if (!this.performanceDiagnostics?.active()) {
      this.stopCadenceExperiment('recording-stopped', position, readyFrames);
      return;
    }
    const live = position ?? this.latest().input.readPosition?.();
    if (live && (live.epoch !== exp.epoch || live.mapRevision !== exp.mapRevision)) {
      this.stopCadenceExperiment('transport-changed', live, readyFrames);
      return;
    }
    if (this.sequence !== exp.generation) {
      this.stopCadenceExperiment('scene-changed', live, readyFrames);
      return;
    }
    if (!Number.isFinite(nowMs) || nowMs - exp.stageStartedAt < exp.stageDurationMs) return;
    const currentStage = CADENCE_EXPERIMENT_STAGES[exp.stageIndex]!;
    const nextIndex = exp.stageIndex + 1;
    const input = this.latest().input;
    const context = {
      epoch: exp.epoch,
      mapRevision: exp.mapRevision,
      seekRevision: input.seekRevision,
      resultTime: live?.resultTime,
      readyFrames: readyFrames ?? this.scheduler.readyFrameCount(),
    };
    if (nextIndex < CADENCE_EXPERIMENT_STAGES.length) {
      const nextStage = CADENCE_EXPERIMENT_STAGES[nextIndex]!;
      exp.stageIndex = nextIndex;
      exp.stageStartedAt = nowMs;
      this.emitCadenceStageTransition(this.performanceDiagnostics, exp, currentStage, {
        phase: 'switch',
        stage: nextStage.id,
        prepFps: nextStage.prepFps,
        displayFps: nextStage.displayFps,
        reason: 'stage-complete',
        ...context,
      });
      return;
    }
    this.cadenceExperiment = undefined;
    this.cadenceExperimentCompletedRun = {
      epoch: exp.epoch,
      mapRevision: exp.mapRevision,
      generation: exp.generation,
    };
    const restoredFps = this.current?.fps ?? 30;
    this.emitCadenceStageTransition(this.performanceDiagnostics, exp, currentStage, {
      phase: 'complete',
      prepFps: restoredFps,
      displayFps: restoredFps,
      reason: 'completed',
      ...context,
    });
  }

  private stopCadenceExperiment(
    reason:
      | 'playback-ended'
      | 'transport-changed'
      | 'scene-changed'
      | 'renderer-changed'
      | 'invalidated'
      | 'recording-stopped'
      | 'disposed',
    position?: Position,
    readyFrames?: number
  ) {
    const exp = this.cadenceExperiment;
    if (!exp) return;
    this.cadenceExperiment = undefined;
    const currentStage = CADENCE_EXPERIMENT_STAGES[exp.stageIndex]!;
    const restoredFps = this.current?.fps ?? 30;
    const diagnostics = this.performanceDiagnostics;
    if (!diagnostics || diagnostics.readStatus() !== 'recording') return;
    const input = this.latest().input;
    const live = position ?? (!this.disposed ? input.readPosition?.() : undefined);
    this.emitCadenceStageTransition(diagnostics, exp, currentStage, {
      phase: 'incomplete',
      prepFps: restoredFps,
      displayFps: restoredFps,
      reason,
      epoch: live?.epoch ?? exp.epoch,
      mapRevision: live?.mapRevision ?? exp.mapRevision,
      seekRevision: input.seekRevision,
      resultTime: live?.resultTime,
      readyFrames: readyFrames ?? this.scheduler.readyFrameCount(),
    });
  }

  private recordGpuAdmissionEvent(
    transition: Omit<
      PreviewGpuAdmissionTransition,
      'resultTime' | 'epoch' | 'mapRevision' | 'seekRevision'
    >,
    position?: Position,
    fallbackTransport?: { epoch: number; mapRevision: number }
  ) {
    const diagnostics = this.performanceDiagnostics;
    if (!diagnostics || diagnostics.readStatus() !== 'recording') return;
    const input = this.latest().input;
    const live = position ?? (!this.disposed ? input.readPosition?.() : undefined);
    const epoch = live?.epoch ?? fallbackTransport?.epoch ?? this.gpuAdmissionTransport?.epoch;
    const mapRevision =
      live?.mapRevision ??
      fallbackTransport?.mapRevision ??
      this.gpuAdmissionTransport?.mapRevision;
    const resultTime = live?.resultTime ?? undefined;
    const seekRevision = input.seekRevision;
    diagnostics.gpuAdmission({
      ...transition,
      ...(resultTime !== undefined ? { resultTime } : {}),
      ...(epoch !== undefined ? { epoch } : {}),
      ...(mapRevision !== undefined ? { mapRevision } : {}),
      ...(seekRevision !== undefined ? { seekRevision } : {}),
    });
  }

  private resetGpuAdmissionProbe(
    reason: Extract<
      PreviewGpuAdmissionReason,
      'transport' | 'invalidate' | 'renderer' | 'update' | 'dispose'
    >,
    position?: Position,
    readyFrames?: number
  ) {
    const previousMode: PreviewGpuAdmissionMode = this.gpuAdmissionMode;
    const previousTransport = this.gpuAdmissionTransport;
    const previousBaselineIntervalMs = this.gpuAdmissionBaselineIntervalMs;
    const previousProbeSamples = this.gpuAdmissionProbeSamples;
    const previousProbeDurationTotalMs = this.gpuAdmissionProbeDurationTotalMs;
    this.gpuAdmissionGeneration++;
    this.gpuAdmissionTransport = undefined;
    this.gpuAdmissionMode = 'dual';
    this.gpuAdmissionPressureStreak = 0;
    this.gpuAdmissionStreakFirstAt = 0;
    this.gpuAdmissionStreakAnchored = false;
    this.gpuAdmissionLastCompletionAt = 0;
    this.gpuAdmissionStreakDurationTotalMs = 0;
    this.gpuAdmissionBaselineIntervalMs = 0;
    this.gpuAdmissionProbeStartedAt = 0;
    this.gpuAdmissionProbeSamples = 0;
    this.gpuAdmissionProbeDurationTotalMs = 0;
    this.gpuAdmissionProbePeakReadyFrames = 0;
    this.gpuAdmissionSingleRevertStreak = 0;
    this.gpuAdmissionProbesRemaining = GPU_ADMISSION_MAX_PROBES;
    this.gpuAdmissionCooldownRemaining = 0;
    this.gpuAdmissionRejectedBaselineMs = 0;
    if (previousMode !== 'dual') {
      this.recordGpuAdmissionEvent(
        {
          from: previousMode,
          mode: 'dual',
          reason,
          readyFrames: readyFrames ?? this.scheduler.readyFrameCount(),
          ...(previousBaselineIntervalMs > 0
            ? { baselineIntervalMs: previousBaselineIntervalMs }
            : {}),
          ...(previousProbeSamples > 0
            ? {
                probeSamples: previousProbeSamples,
                probeIntervalMs: previousProbeDurationTotalMs / previousProbeSamples,
              }
            : {}),
        },
        position,
        previousTransport
      );
    }
  }

  private expireGpuAdmissionProbeIfNeeded(
    nowMs: number,
    position?: Position,
    readyFrames?: number
  ): boolean {
    if (
      this.disposed ||
      this.gpuAdmissionMode !== 'probing' ||
      !this.playing ||
      this.interacting ||
      this.priming ||
      this.rendererPreference !== 'gpu' ||
      !Number.isFinite(nowMs)
    )
      return false;
    if (
      position &&
      this.gpuAdmissionTransport &&
      (this.gpuAdmissionTransport.epoch !== position.epoch ||
        this.gpuAdmissionTransport.mapRevision !== position.mapRevision)
    ) {
      this.resetGpuAdmissionProbe('transport', position, readyFrames);
      return true;
    }
    if (nowMs - this.gpuAdmissionProbeStartedAt < GPU_ADMISSION_PROBE_DEADLINE_MS) return false;
    const previousBaselineIntervalMs = this.gpuAdmissionBaselineIntervalMs;
    const previousProbeSamples = this.gpuAdmissionProbeSamples;
    const previousProbeDurationTotalMs = this.gpuAdmissionProbeDurationTotalMs;
    this.gpuAdmissionGeneration++;
    this.gpuAdmissionMode = 'dual';
    this.gpuAdmissionPressureStreak = 0;
    this.gpuAdmissionStreakFirstAt = 0;
    this.gpuAdmissionStreakAnchored = false;
    this.gpuAdmissionStreakDurationTotalMs = 0;
    this.gpuAdmissionProbeStartedAt = 0;
    this.gpuAdmissionProbeSamples = 0;
    this.gpuAdmissionProbeDurationTotalMs = 0;
    this.gpuAdmissionProbePeakReadyFrames = 0;
    this.gpuAdmissionProbesRemaining = Math.max(0, this.gpuAdmissionProbesRemaining - 1);
    this.gpuAdmissionCooldownRemaining = GPU_ADMISSION_COOLDOWN_COMPLETIONS;
    if (previousBaselineIntervalMs > 0) {
      this.gpuAdmissionRejectedBaselineMs = Math.max(
        this.gpuAdmissionRejectedBaselineMs,
        previousBaselineIntervalMs
      );
    }
    this.recordGpuAdmissionEvent(
      {
        from: 'probing',
        mode: 'dual',
        reason: 'timeout',
        readyFrames: readyFrames ?? this.scheduler.readyFrameCount(),
        ...(previousBaselineIntervalMs > 0
          ? { baselineIntervalMs: previousBaselineIntervalMs }
          : {}),
        ...(previousProbeSamples > 0
          ? {
              probeSamples: previousProbeSamples,
              probeIntervalMs: previousProbeDurationTotalMs / previousProbeSamples,
            }
          : {}),
      },
      position
    );
    return true;
  }

  private observeGpuAdmissionCompletion(args: {
    admissionGeneration: number;
    description: Description;
    position: Position | undefined;
    startedInProbe: boolean;
    concurrent: boolean;
    startedAt: number;
    durationMs: number;
    finishedAt: number;
    readyFrames: number;
  }) {
    const {
      admissionGeneration,
      description,
      position,
      startedInProbe,
      concurrent,
      startedAt,
      durationMs,
      finishedAt,
      readyFrames,
    } = args;
    if (
      this.disposed ||
      admissionGeneration !== this.gpuAdmissionGeneration ||
      !this.playing ||
      this.interacting ||
      this.priming ||
      description.renderer === 'legacy' ||
      this.rendererPreference !== 'gpu' ||
      !Number.isFinite(durationMs) ||
      durationMs < 0
    )
      return;
    if (this.cadenceExperiment) {
      this.advanceCadenceExperiment(finishedAt, position, readyFrames);
      return;
    }
    if (position) {
      if (
        this.gpuAdmissionTransport &&
        (this.gpuAdmissionTransport.epoch !== position.epoch ||
          this.gpuAdmissionTransport.mapRevision !== position.mapRevision)
      ) {
        this.resetGpuAdmissionProbe('transport', position, readyFrames);
        return;
      }
      this.gpuAdmissionTransport ??= {
        epoch: position.epoch,
        mapRevision: position.mapRevision,
      };
    }
    const fps = description.fps ?? this.current?.fps ?? 30;
    if (!Number.isFinite(fps) || fps <= 0) return;
    const previousCompletionAt = this.gpuAdmissionLastCompletionAt;
    this.gpuAdmissionLastCompletionAt = finishedAt;
    const periodMs = 1000 / fps;
    const excessiveWait = durationMs > periodMs * GPU_ADMISSION_PRESSURE_PERIOD_RATIO;

    if (this.gpuAdmissionMode === 'dual') {
      if (this.gpuAdmissionCooldownRemaining > 0) {
        this.gpuAdmissionCooldownRemaining--;
        this.gpuAdmissionPressureStreak = 0;
        this.gpuAdmissionStreakAnchored = false;
        return;
      }
      if (
        this.gpuAdmissionProbesRemaining <= 0 ||
        this.renderer?.maximumInFlight(this.rendererScene(description.scene)) !== 2
      ) {
        this.gpuAdmissionPressureStreak = 0;
        this.gpuAdmissionStreakAnchored = false;
        return;
      }
      if (concurrent && readyFrames === 0 && excessiveWait) {
        if (this.gpuAdmissionPressureStreak === 0) {
          const continuous =
            Number.isFinite(startedAt) &&
            previousCompletionAt > 0 &&
            previousCompletionAt >= startedAt;
          this.gpuAdmissionStreakAnchored = continuous;
          this.gpuAdmissionStreakFirstAt = continuous ? previousCompletionAt : finishedAt;
          this.gpuAdmissionStreakDurationTotalMs = 0;
        }
        this.gpuAdmissionPressureStreak++;
        this.gpuAdmissionStreakDurationTotalMs += durationMs;
        if (this.gpuAdmissionPressureStreak >= GPU_ADMISSION_PRESSURE_STREAK) {
          const baselineSamples = this.gpuAdmissionPressureStreak;
          const avgDurationMs = this.gpuAdmissionStreakDurationTotalMs / baselineSamples;
          const spanMs = Math.max(0, finishedAt - this.gpuAdmissionStreakFirstAt);
          const spanDivisor = this.gpuAdmissionStreakAnchored
            ? baselineSamples
            : baselineSamples - 1;
          const observedIntervalMs = spanMs > 0 ? spanMs / spanDivisor : 0;
          const baselineIntervalMs =
            observedIntervalMs > 0
              ? Math.max(avgDurationMs / 2, Math.min(observedIntervalMs, avgDurationMs))
              : avgDurationMs / 2;
          this.gpuAdmissionPressureStreak = 0;
          this.gpuAdmissionStreakFirstAt = 0;
          this.gpuAdmissionStreakAnchored = false;
          this.gpuAdmissionStreakDurationTotalMs = 0;
          const cadenceMissed = baselineIntervalMs > periodMs * GPU_ADMISSION_BASELINE_PERIOD_RATIO;
          const worseningSinceReject =
            this.gpuAdmissionRejectedBaselineMs <= 0 ||
            baselineIntervalMs >
              this.gpuAdmissionRejectedBaselineMs * GPU_ADMISSION_REPROBE_WORSENING_RATIO;
          if (!cadenceMissed || !worseningSinceReject) return;
          const cadenceAttempt = this.maybeStartCadenceExperiment({
            nowMs: finishedAt,
            position,
            readyFrames,
            baselineSamples,
            baselineIntervalMs,
          });
          if (cadenceAttempt.started) return;
          this.gpuAdmissionBaselineIntervalMs = baselineIntervalMs;
          this.gpuAdmissionMode = 'probing';
          this.gpuAdmissionProbeStartedAt = finishedAt;
          this.gpuAdmissionProbeSamples = 0;
          this.gpuAdmissionProbeDurationTotalMs = 0;
          this.gpuAdmissionProbePeakReadyFrames = 0;
          this.recordGpuAdmissionEvent(
            {
              from: 'dual',
              mode: 'probing',
              reason: 'pressure',
              readyFrames,
              baselineSamples,
              baselineIntervalMs: this.gpuAdmissionBaselineIntervalMs,
              cadenceExperimentSkipReason: cadenceAttempt.skipReason,
            },
            position
          );
        }
      } else {
        this.gpuAdmissionPressureStreak = 0;
        this.gpuAdmissionStreakFirstAt = 0;
        this.gpuAdmissionStreakAnchored = false;
        this.gpuAdmissionStreakDurationTotalMs = 0;
      }
      return;
    }

    if (this.gpuAdmissionMode === 'probing') {
      if (this.expireGpuAdmissionProbeIfNeeded(finishedAt, position, readyFrames)) return;
      // Ignore completions that overlapped with an earlier 2-slot render before serialization took effect.
      if (!startedInProbe || concurrent) return;
      this.gpuAdmissionProbeSamples++;
      this.gpuAdmissionProbeDurationTotalMs += durationMs;
      this.gpuAdmissionProbePeakReadyFrames = Math.max(
        this.gpuAdmissionProbePeakReadyFrames,
        readyFrames
      );
      const baselineIntervalMs = this.gpuAdmissionBaselineIntervalMs;
      const rejectOnFirstSample =
        this.gpuAdmissionProbeSamples === 1 &&
        readyFrames === 0 &&
        durationMs > baselineIntervalMs &&
        durationMs > periodMs * GPU_ADMISSION_PROBE_SAMPLES;
      if (!rejectOnFirstSample && this.gpuAdmissionProbeSamples < GPU_ADMISSION_PROBE_SAMPLES) {
        return;
      }
      const probeSamples = this.gpuAdmissionProbeSamples;
      const probeAvgDurationMs = this.gpuAdmissionProbeDurationTotalMs / probeSamples;
      const meetsCadence = probeAvgDurationMs <= periodMs;
      const improved =
        (meetsCadence &&
          probeAvgDurationMs <= baselineIntervalMs * GPU_ADMISSION_IMPROVEMENT_RATIO) ||
        (this.gpuAdmissionProbePeakReadyFrames > 0 && probeAvgDurationMs <= baselineIntervalMs);
      if (improved) {
        this.gpuAdmissionMode = 'single';
        this.gpuAdmissionSingleRevertStreak = 0;
      } else {
        this.gpuAdmissionMode = 'dual';
        this.gpuAdmissionProbesRemaining = Math.max(0, this.gpuAdmissionProbesRemaining - 1);
        this.gpuAdmissionCooldownRemaining = GPU_ADMISSION_COOLDOWN_COMPLETIONS;
        if (probeAvgDurationMs > baselineIntervalMs) {
          this.gpuAdmissionRejectedBaselineMs = Math.max(
            this.gpuAdmissionRejectedBaselineMs,
            baselineIntervalMs
          );
        }
      }
      this.gpuAdmissionProbeStartedAt = 0;
      this.gpuAdmissionProbeSamples = 0;
      this.gpuAdmissionProbeDurationTotalMs = 0;
      this.gpuAdmissionProbePeakReadyFrames = 0;
      this.recordGpuAdmissionEvent(
        {
          from: 'probing',
          mode: improved ? 'single' : 'dual',
          reason: improved ? 'confirmed' : 'rejected',
          readyFrames,
          baselineIntervalMs,
          probeSamples,
          probeIntervalMs: probeAvgDurationMs,
        },
        position
      );
      return;
    }

    // Confirmed single-slot mode: revert to 2 slots on cadence misses with an empty ready queue.
    if (!concurrent && readyFrames === 0 && durationMs > periodMs) {
      this.gpuAdmissionSingleRevertStreak++;
      if (this.gpuAdmissionSingleRevertStreak >= GPU_ADMISSION_SINGLE_REVERT_STREAK) {
        const revertSamples = this.gpuAdmissionSingleRevertStreak;
        const baselineIntervalMs = this.gpuAdmissionBaselineIntervalMs;
        this.gpuAdmissionMode = 'dual';
        this.gpuAdmissionSingleRevertStreak = 0;
        this.gpuAdmissionProbesRemaining = Math.max(0, this.gpuAdmissionProbesRemaining - 1);
        this.gpuAdmissionCooldownRemaining = GPU_ADMISSION_COOLDOWN_COMPLETIONS;
        this.recordGpuAdmissionEvent(
          {
            from: 'single',
            mode: 'dual',
            reason: 'reverted',
            readyFrames,
            baselineIntervalMs,
            probeSamples: revertSamples,
            probeIntervalMs: durationMs,
          },
          position
        );
      }
    } else {
      this.gpuAdmissionSingleRevertStreak = 0;
    }
  }

  private maximumQueuedFrames = () => {
    if (
      !this.rollout.preparedScene ||
      this.front?.outputKind !== 'gpu-surface' ||
      !this.front.canStageAdditionalFrames
    )
      return;
    const backing = this.current?.dimensions.backing;
    if (!backing) return;
    const capacity = reviewPreviewReadyFrameCapacity(
      backing,
      this.front.publishImage ? 'image' : 'surface'
    );
    if (capacity === undefined || !this.renderedRange?.video?.element.parentElement)
      return capacity;
    return Math.max(1, capacity - READY_VIDEO_RESERVED_SURFACES);
  };

  private readyPlaybackLead(fps: number, fallback: number) {
    const capacity = this.maximumQueuedFrames();
    if (capacity === undefined) return fallback;
    const imageOutput = this.front?.outputKind === 'gpu-surface' && this.front.publishImage;
    return Math.max(fallback, (capacity + (imageOutput ? 0.5 : 0)) / fps);
  }

  private hasAdvisoryRenderReserve() {
    const { input } = this.latest();
    if (!this.playing)
      return (
        // Paused pixel admission exists only while the accepted idle rendition owns it.
        this.renderedRange?.pending === true &&
        !!this.front &&
        !input.playing &&
        !input.preparingPlayback &&
        input.visible !== false &&
        !this.priming &&
        !this.interacting &&
        !input.assetsPending &&
        !this.contextLost &&
        !this.disposed
      );
    // Cold advisory drawing has held the shared device for about 145 ms.
    const reserve = Math.ceil(this.effectivePreparationFps() * 0.15);
    return this.scheduler.readyFrameCount() >= reserve;
  }

  private rendererScene(scene: Description['scene']): Description['scene'] {
    if (!scene.captions || !scene.webcam) return scene;
    const webcamDuration =
      this.cameraState.phase === 'ready' ? this.cameraState.duration : undefined;
    const cached = this.cameraCaptionScenes.get(scene);
    if (cached && cached.webcamDuration === webcamDuration) return cached;
    const prepared = { ...scene, webcamDuration };
    this.cameraCaptionScenes.set(scene, prepared);
    return prepared;
  }

  private createRenderer() {
    const { resources, graph } = this.admission;
    const readAsset = this.latest().input.readAsset;
    return createReviewPreviewRenderer({
      resources,
      renderer: this.rendererPreference,
      preparedScene: this.rollout.preparedScene,
      maximumInFlight: this.rendererPreference === 'gpu' ? 2 : 1,
      allowCameraCaptureOverlap: true,
      allowBoundaryStaging: this.rendererPreference === 'gpu',
      readPreparationTime: this.readPreparationTime,
      preparationScheduler: this.preparation,
      annotationExecutor: () =>
        createEffectRuntimeSandboxExecutor(
          this.rendererPreference === 'gpu' ? { compositionBackend: 'gpu-scene' } : {}
        ),
      ...(this.rendererPreference === 'gpu'
        ? {
            annotationWarmExecutor: (primary, canAdopt) =>
              this.playing
                ? primary?.createWarmExecutor
                  ? primary.createWarmExecutor(canAdopt)
                  : createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene-plan' })
                : undefined,
          }
        : {}),
      ...(readAsset ? { readAsset } : {}),
      allocation: { describe: graph, replaceLimits: (limits) => resources.replaceLimits(limits) },
      onContextLost: () => {
        if (!this.disposed && !this.contextLost) {
          const error = new Error('Preview GPU context lost.');
          this.reportFailureContext(error);
          this.diagnostics.reportFailure(error, 'compose');
          this.diagnosed = true;
          this.contextLost = true;
          this.resetBoundaryPreparation();
          this.resetScenePreparation();
          this.releaseRenderedRange();
          this.cancelFixedCutPreparation();
          this.releasePreparedSource();
          this.reportDecodedSurface(null);
          this.reportClock(false);
          this.invalidatePlaybackQueue();
          this.status('failed');
        }
      },
    });
  }

  private installRenderer() {
    this.gpuRecoveryPending = false;
    this.resetGpuAdmissionProbe('renderer');
    this.stopCadenceExperiment('renderer-changed');
    this.renderer = this.createRenderer();
    this.admission.resetAssets();
  }

  private observePreparation(position: Position) {
    const time = position.resultTime;
    if (time === null) return;
    const previous = this.preparationObservation;
    if (
      this.rollout.preparedScene &&
      previous?.epoch === position.epoch &&
      previous.mapRevision === position.mapRevision &&
      previous.time === time
    ) {
      this.preparation.retry();
      return;
    }
    this.preparation.observe(time);
    this.prepareIncomingSource(position);
    this.prepareHiddenCamera(position);
    if (this.rollout.preparedScene)
      this.preparationObservation = {
        epoch: position.epoch,
        mapRevision: position.mapRevision,
        time,
      };
  }

  private sampleTime = (request?: object) => {
    const start = this.priming ? this.visualStart : undefined;
    if (start && request) {
      if (start.signal.aborted) throw new ReviewObsoletePresentation();
      const position = start.position;
      const time = position.resultTime!;
      this.requestPlans.set(request, { position });
      this.deadlineRequests.add(request);
      this.deadlineSample = position;
      this.clockSample = { sourceTime: position.source!.mediaTime, resultTime: time, position };
      return time;
    }
    let position = this.latest().input.readPosition?.();
    if (position) {
      if (!position.source || position.resultTime === null) throw new PendingPresentation();
      const liveResult = position.resultTime;
      this.observePreparation(position);
      if (request) {
        const plan = this.planPlaybackFrame(request, position, liveResult);
        position = plan.position;
        this.requestPlans.set(request, plan);
      }
      const resultTime = position.resultTime ?? liveResult;
      this.clockSample = {
        sourceTime: position.source!.mediaTime,
        resultTime,
        position,
      };
      return resultTime;
    }
    const node = this.latest().input.video.current;
    const sourceTime = node?.currentTime;
    const time = sourceTime === undefined ? null : this.latest().input.sourceToResult(sourceTime);
    if (time === null || sourceTime === undefined) throw new PendingPresentation();
    this.clockSample = { sourceTime, resultTime: time };
    return time;
  };

  private displaySegmentId(position: Position | undefined, displayTime: number | undefined) {
    const plan = this.boundaryPlan;
    if (
      displayTime === undefined ||
      !plan ||
      !position?.source ||
      position.resultTime === null ||
      plan.mapRevision !== position.mapRevision
    )
      return position?.source?.segmentId;
    const current = reviewSegmentAtResult(plan.segments, position.resultTime);
    if (current && displayTime >= current.resultStart && displayTime < current.resultEnd)
      return position.source.segmentId;
    const target = reviewSegmentAtResult(plan.segments, displayTime);
    if (!target) return;
    return target.kind === 'freeze'
      ? `freeze:${target.freezeId}`
      : `video:${plan.segments.indexOf(target)}`;
  }

  private matchesPublicationInterval(
    sampled: Position,
    live: Position | undefined,
    displayTime: number | undefined
  ) {
    if (sampled.source?.segmentId === this.displaySegmentId(live, displayTime)) return true;
    const plan = this.boundaryPlan;
    if (
      displayTime === undefined ||
      sampled.resultTime === null ||
      displayTime < sampled.resultTime ||
      plan?.mapRevision !== sampled.mapRevision
    )
      return false;
    // Both samples belong to the same composed interval even when its moving source changes.
    const transition = reviewCutTransitionAt(sampled.resultTime, plan.transitions)?.plan;
    return (
      !!transition && reviewCutTransitionAt(displayTime, plan.transitions)?.plan === transition
    );
  }

  private publicationPosition(request: { time: number }) {
    const live = this.latest().input.readPosition?.();
    const sampled = this.requestPlans.get(request)?.position;
    if (
      !live ||
      !sampled ||
      live.epoch !== sampled.epoch ||
      live.mapRevision !== sampled.mapRevision ||
      live.resultTime === null
    )
      return;
    return { live, sampled, resultTime: live.resultTime };
  }

  private publicationIntervalContains = (request: { time: number }, displayTime: number) => {
    if (!this.rollout.preparedScene || !this.deadlineRequests.has(request)) return;
    const position = this.publicationPosition(request);
    if (position)
      return this.matchesPublicationInterval(position.sampled, position.live, displayTime);
  };

  private publicationReady = (request: { time: number }, displayTime?: number) => {
    if (!this.deadlineRequests.has(request)) return;
    const position = this.publicationPosition(request);
    if (!position) return true;
    const { live, sampled, resultTime } = position;
    if (displayTime === undefined) return resultTime >= request.time;
    return (
      displayTime >= request.time && this.matchesPublicationInterval(sampled, live, displayTime)
    );
  };

  private captureObsolete = (request: { time: number }) => {
    const prepared = this.preparedSource;
    if (
      !prepared?.ready ||
      prepared.boundary.kind !== 'speed-exit' ||
      request.time >= prepared.boundary.time
    )
      return false;
    const live = this.latest().input.readPosition?.();
    const outgoing = this.requestPlans.get(request)?.position;
    return (
      !!live &&
      !!outgoing &&
      live.source?.segmentId === prepared.boundary.incoming?.segmentId &&
      this.matchesPreparation(prepared, live) &&
      this.matchesPreparation(prepared, outgoing)
    );
  };

  private deadlineCut(live: Position) {
    const plan = this.boundaryPlan;
    if (
      !this.playing ||
      this.interacting ||
      !this.sourceReady ||
      this.front?.outputKind !== 'gpu-surface' ||
      this.rendererPreference !== 'gpu' ||
      this.sourceUnsupported ||
      !live.source ||
      live.resultTime === null ||
      plan?.mapRevision !== live.mapRevision
    )
      return;
    const cut = nearestReviewCut(plan.boundaries, live.resultTime, CUT_DEADLINE_WINDOW);
    if (!cut || !this.current?.scene.webcam?.enabled) return cut;
    if (this.front.bufferedPlayback && this.canBufferIncomingFrame(cut, live)) return cut;
  }

  private canBufferIncomingFrame(cut: Boundaries[number], live: Position) {
    if (
      !cut.incoming ||
      !this.playing ||
      this.interacting ||
      !this.sourceReady ||
      this.boundaryPlan?.mapRevision !== live.mapRevision
    )
      return false;
    const firstUse = reviewPlaybackFrameAtOrAfter(cut.time, this.effectivePreparationFps());
    const segments = this.boundaryPlan!.segments;
    const target = reviewSegmentAtResult(segments, firstUse);
    if (
      !target ||
      target.kind === 'freeze' ||
      `video:${segments.indexOf(target)}` !== cut.incoming.segmentId
    )
      return false;
    if (!this.renderedRangeAt(firstUse)) {
      const transition = this.latest().cut.read(firstUse, false);
      const sourceTime = previewVideoMediaTime(target, reviewSegmentSourceTime(target, firstUse));
      if (!this.readyPlaybackInputs(sourceTime, firstUse, transition, cut.time)) return false;
    }
    const incoming = this.preparedSourceForSegment(cut.incoming.segmentId);
    const previousPhase = this.deadlineSample;
    return (
      (incoming?.ready && this.matchesPreparation(incoming, live)) ||
      (live.source?.segmentId === cut.incoming.segmentId &&
        previousPhase?.epoch === live.epoch &&
        previousPhase.mapRevision === live.mapRevision)
    );
  }

  private fillPlaybackDeadlines = (): 3 | 4 | undefined => {
    if (!this.boundaryPlan || this.front?.outputKind !== 'gpu-surface') return;
    const live = this.latest().input.readPosition?.();
    if (live?.resultTime == null) return;
    const cut = this.deadlineCut(live);
    if (cut) return cut.kind === 'cut' ? 3 : 4;
    const segment = this.ordinaryDeadlineSegment(live);
    if (segment && this.ordinaryFrameCandidate(live, segment) !== undefined) return 4;
  };

  private ordinaryDeadlineSegment(live: Position) {
    const plan = this.boundaryPlan;
    if (
      !this.playing ||
      this.interacting ||
      this.sourceUnsupported ||
      !this.sourceReady ||
      this.front?.outputKind !== 'gpu-surface' ||
      !this.front.bufferedPlayback ||
      !live.source ||
      live.resultTime === null ||
      plan?.mapRevision !== live.mapRevision
    )
      return;
    const segment = reviewSegmentAtResult(plan.segments, live.resultTime);
    if (!segment) return;
    if (live.source.kind === 'freeze') return segment.kind === 'freeze' ? segment : undefined;
    if (segment.kind === 'keep' || segment.kind === 'speed') return segment;
  }

  private readyPlaybackInputs(
    sourceTime: number,
    resultTime: number,
    transition: TransitionInput,
    incomingBoundary?: number
  ) {
    if (transition && (transition.failed || !transition.frames || !transition.lease?.active))
      return;
    const inputs = this.frameInputs(sourceTime, resultTime, transition?.blend ?? null);
    if (!inputs.camera) return inputs;
    if (inputs.camera.kind !== 'sample' || !this.cameraSource?.canOverlapCapture) return;
    if (incomingBoundary !== undefined) {
      const webcam = this.latest().input.webcam?.settings;
      if (!webcam || !this.cameraSource.canStageIncomingFrame(webcam, incomingBoundary)) return;
    }
    return inputs;
  }

  private readyTimelineFrame(position: Position, time: number, incomingBoundary?: number) {
    const range = this.renderedRangeAt(time);
    if (range) return { position, range };
    const cut = this.latest().cut;
    const transition = cut.plans.length ? cut.read(time, false) : null;
    const inputs = this.readyPlaybackInputs(
      position.source!.mediaTime,
      time,
      transition,
      incomingBoundary
    );
    if (inputs) return { position, inputs };
  }

  private nextOrdinaryTime(live: Position, segment: ReturnType<typeof buildReviewTimeMap>[number]) {
    if (live.resultTime === null) return null;
    const { spans, transitions } = this.boundaryPlan!;
    const span = spans.get(segment)!;
    const fps = this.effectivePreparationFps();
    const last = this.deadlineSample;
    const previous =
      last?.epoch === live.epoch && last.mapRevision === live.mapRevision ? last.resultTime : null;
    const lead = this.readyPlaybackLead(fps, 4 / fps);
    const time = nextReviewPlaybackDeadline(live.resultTime, fps, lead, previous, transitions);
    return time !== null && time < span.resultEnd ? time : null;
  }

  private ordinaryFrameCandidate(
    live: Position,
    segment: ReturnType<typeof buildReviewTimeMap>[number]
  ) {
    const time = this.nextOrdinaryTime(live, segment);
    if (time === null) return null;
    const { segments } = this.boundaryPlan!;
    const target = time < segment.resultEnd ? segment : reviewSegmentAtResult(segments, time)!;
    const segmentId =
      target === segment ? live.source!.segmentId : `video:${segments.indexOf(target)}`;
    const position =
      target.kind === 'freeze'
        ? this.positionForHeldFrame(live, target, time)
        : this.positionForVideoFrame(live, target, segmentId, time);
    return this.readyTimelineFrame(position, time);
  }

  private canBufferPlayback = () => {
    const live = this.latest().input.readPosition?.();
    if (live?.resultTime == null) return;
    const cut = this.deadlineCut(live);
    if (!cut) {
      const segment = this.ordinaryDeadlineSegment(live);
      if (!segment) return;
      const candidate = this.ordinaryFrameCandidate(live, segment);
      return candidate === undefined ? undefined : candidate !== null;
    }
    const plan = this.boundaryPlan;
    if (!plan || plan.mapRevision !== live.mapRevision) return;
    const candidate = this.cutFrameCandidate(plan, cut, live, live.resultTime);
    // Unavailable inputs must return to the ordinary admission path, which advances their owner.
    return candidate === undefined ? undefined : candidate !== null;
  };

  private readyJoinSeam(
    plan: NonNullable<ManualPresentationSession['boundaryPlan']>,
    cut: Boundaries[number],
    live: Position,
    proposedTime: number,
    fps: number,
    validLast: number | null
  ) {
    const resultTime = live.resultTime;
    const firstUse = reviewPlaybackFrameAtOrAfter(cut.time, fps);
    if (
      resultTime === null ||
      !Number.isFinite(fps) ||
      fps <= 0 ||
      resultTime >= cut.time ||
      proposedTime >= cut.time ||
      firstUse - resultTime > JOIN_SEAM_PRIORITY_WINDOW ||
      proposedTime - resultTime > 1 / fps + JOIN_SEAM_LEAD_EPSILON ||
      (validLast !== null && validLast >= firstUse)
    )
      return null;
    const snapshot = this.latest();
    const input = snapshot.input;
    const description = this.current;
    if (
      !this.playing ||
      !input.playing ||
      this.interacting ||
      input.interacting ||
      !this.sourceReady ||
      !description ||
      !plan.transitions.some((transition) => transition.seam === cut.time)
    )
      return null;
    const targetSegmentId = cut.incoming?.segmentId;
    const incoming = this.preparedSource;
    if (
      !targetSegmentId ||
      live.source?.segmentId === targetSegmentId ||
      !incoming?.ready ||
      incoming.boundary.time !== cut.time ||
      incoming.boundary.incoming?.segmentId !== targetSegmentId ||
      !this.matchesPreparation(incoming, live)
    )
      return null;
    const seamIndex = plan.segments.findIndex(
      (segment) =>
        segment.kind !== 'cut' && segment.resultStart <= firstUse && firstUse < segment.resultEnd
    );
    const seamSegment = plan.segments[seamIndex];
    if (!seamSegment || seamSegment.kind === 'freeze' || `video:${seamIndex}` !== targetSegmentId)
      return null;
    const position = this.positionForVideoFrame(live, seamSegment, targetSegmentId, firstUse);
    const range = this.renderedRangeAt(firstUse, description);
    if (range) return { position, range };
    const seamBlend = snapshot.cut.read(firstUse, false);
    if (
      !seamBlend?.frames ||
      seamBlend.blend.plan.seam !== cut.time ||
      !plan.transitions.includes(seamBlend.blend.plan)
    )
      return null;
    const inputs = this.readyPlaybackInputs(
      position.source!.mediaTime,
      firstUse,
      seamBlend,
      cut.time
    );
    if (
      !inputs ||
      !canPrepareReviewFrameJoin(inputs, description.scene) ||
      !canPrepareReviewFrameJoin(inputs, input.scene)
    )
      return null;
    if (
      this.rollout.preparedScene &&
      !this.renderer.hasPreparedCutSide(
        description,
        { blend: seamBlend.blend, frames: seamBlend.frames },
        firstUse,
        fps
      )
    )
      return null;
    return { position, inputs };
  }

  private cutFrameCandidate(
    plan: NonNullable<ManualPresentationSession['boundaryPlan']>,
    cut: Boundaries[number],
    live: Position,
    resultTime: number
  ) {
    const last = this.deadlineSample;
    const validLast =
      last?.epoch === live.epoch && last.mapRevision === live.mapRevision ? last.resultTime : null;
    const fps = this.effectivePreparationFps();
    const lead = this.readyPlaybackLead(
      fps,
      cut.kind === 'cut' ? CUT_RENDER_LEAD : TRANSITION_RENDER_LEAD
    );
    const proposedTime = nextReviewPlaybackDeadline(
      resultTime,
      fps,
      lead,
      validLast,
      plan.transitions
    );
    if (proposedTime === null) return null;
    const proposedIndex = plan.segments.findIndex(
      (segment) =>
        segment.kind !== 'cut' &&
        segment.resultStart <= proposedTime &&
        proposedTime < segment.resultEnd
    );
    const proposedSegment = plan.segments[proposedIndex];
    if (
      proposedSegment &&
      proposedSegment.kind !== 'freeze' &&
      proposedSegment.resultEnd === cut.time &&
      live.source?.kind === 'video' &&
      live.source.segmentId === `video:${proposedIndex}`
    ) {
      const prepared = this.readyJoinSeam(plan, cut, live, proposedTime, fps, validLast);
      if (prepared) return prepared;
    }
    const segment = proposedSegment;
    if (!segment) return;
    if (segment.kind === 'freeze') {
      const current = reviewSegmentAtResult(plan.segments, resultTime);
      if (!current || plan.spans.get(current) !== plan.spans.get(segment)) return;
      return this.readyTimelineFrame(
        this.positionForHeldFrame(live, segment, proposedTime),
        proposedTime
      );
    }
    const segmentId = `video:${proposedIndex}`;
    // A nearby cut must not prevent the current decoder from advancing past its own hold.
    const previous = plan.segments[proposedIndex - 1];
    const leavingHold =
      previous?.kind === 'freeze' &&
      live.source?.segmentId === `freeze:${previous.freezeId}` &&
      plan.spans.get(previous) === plan.spans.get(segment);
    const changesSource = !leavingHold && segmentId !== live.source?.segmentId;
    if (changesSource && !this.preparedSourceForSegment(segmentId)?.ready) return;
    const position = this.positionForVideoFrame(live, segment, segmentId, proposedTime);
    return this.readyTimelineFrame(position, proposedTime, changesSource ? cut.time : undefined);
  }

  private planPlaybackFrame(request: object, live: Position, resultTime: number): FrameRequestPlan {
    const last = this.deadlineSample;
    const validLast =
      last?.epoch === live.epoch && last.mapRevision === live.mapRevision ? last.resultTime : null;
    const plan = this.boundaryPlan;
    const cut = this.deadlineCut(live);
    if (cut && plan?.mapRevision === live.mapRevision) this.deadlineRequests.add(request);
    const ordinary = !cut && this.ordinaryDeadlineSegment(live);
    const next = ordinary
      ? this.ordinaryFrameCandidate(live, ordinary)
      : cut && plan?.mapRevision === live.mapRevision
        ? this.cutFrameCandidate(plan, cut, live, resultTime)
        : undefined;
    if (next !== undefined) {
      this.deadlineRequests.add(request);
      if (next === null) {
        this.skippedRequests.add(request);
        return { position: live };
      }
      this.deadlineSample = next.position;
      const time = next.position.resultTime;
      const firstUse =
        time !== null && plan?.mapRevision === live.mapRevision
          ? reviewPlaybackFirstUse(
              reviewSegmentAtResult(plan.segments, time),
              time,
              this.effectivePreparationFps()
            )
          : undefined;
      return firstUse === undefined ? next : { ...next, firstUse };
    }
    if (validLast !== null && resultTime <= validLast) this.skippedRequests.add(request);
    else this.deadlineSample = null;
    return { position: live };
  }

  private positionForHeldFrame(
    live: Position,
    segment: ReturnType<typeof buildReviewTimeMap>[number],
    time: number
  ): Position {
    return {
      ...live,
      resultTime: time,
      source: {
        kind: 'freeze',
        sourceTime: segment.sourceStart,
        mediaTime: segment.frameTime!,
        segmentId: `freeze:${segment.freezeId}`,
      },
    };
  }

  private positionForVideoFrame(
    live: Position,
    segment: ReturnType<typeof buildReviewTimeMap>[number],
    segmentId: string,
    time: number
  ): Position {
    const sourceTime = reviewSegmentSourceTime(segment, time);
    const mediaTime = previewVideoMediaTime(segment, sourceTime);
    return {
      ...live,
      resultTime: time,
      source: { kind: 'video', sourceTime, mediaTime, segmentId },
    };
  }

  private prepare = async (
    request: { scene: Description; generation: string; time: number },
    signal: AbortSignal
  ) => {
    const position = this.latest().input.readPosition?.();
    if (position) this.requestPlans.set(request, { position: { ...position } });
    const pausedCut =
      !this.latest().input.playing &&
      !this.priming &&
      position?.media != null &&
      position.media.sourceId === this.sourceIdentity &&
      Number.isFinite(request.time) &&
      Number.isFinite(request.scene.sourceTime);
    if (position && (!position.source || position.resultTime === null) && !pausedCut)
      throw new PendingPresentation();
    if (this.contextLost) throw new Error('Preview context lost');
    if (this.latest().input.assetsPending) throw new PendingPresentation();
    const rendererPreference = request.scene.renderer ?? 'gpu';
    if (this.rendererPreference !== rendererPreference) {
      // The presentation scheduler drains the previous render before preparing this scene.
      this.renderer.dispose();
      this.resetSource();
      this.rendererPreference = rendererPreference;
      this.installRenderer();
    }
    const cameraOwner = request.scene.graphicsBase ?? request.scene;
    const firstGestureSample =
      !!request.scene.graphicsBase && this.cameraDescription !== cameraOwner;
    if (this.cameraDescription !== cameraOwner) {
      prepareReviewCameraPlans(request.scene.scene.zoomRegions, {
        ...request.scene.scene,
        output: request.scene.dimensions.backing,
      });
      this.cameraDescription = cameraOwner;
    }
    this.current = request.scene;
    // This session emits decimal generation values; capture keeps the admitted job's sequence.
    this.sequence = Number(request.generation);
    this.resultTime =
      this.priming && this.visualStart
        ? this.visualStart.position.resultTime!
        : this.latest().input.playing && this.video
          ? (position?.resultTime ??
            this.latest().input.sourceToResult(this.video.currentTime) ??
            request.time)
          : request.time;
    // Independent providers need metadata; only direct HTML capture waits for its native seek.
    if (
      !this.video ||
      (this.video.seeking && !this.canDecodeSource()) ||
      (this.video.readyState < (this.canDecodeSource() ? 1 : 2) &&
        this.needsSourceMetadata(request.scene))
    )
      throw new PendingPresentation();
    const visualStart = this.priming ? this.visualStart : undefined;
    const reportPlayStart =
      visualStart && !visualStart.signal.aborted ? visualStart.reportPlayStartStage : undefined;
    if (request.scene.montage && !this.canDecodeSource())
      throw new Error('Sequence decoder unavailable.');
    if (
      typeof VideoFrame === 'undefined' &&
      hasVisibleSpeedRamp(this.latest().input.cut?.edits ?? [])
    )
      throw new Error('Preview source frame is unavailable.');
    if (this.canDecodeSource() && !this.sourceReady) {
      const sourceStartedAt = reportPlayStart ? performance.now() : 0;
      reportPlayStart?.('visual-source-start');
      await this.prepareSource(
        this.latest().input.playing || this.priming
          ? (position?.source?.mediaTime ?? this.video.currentTime)
          : request.scene.sourceTime,
        request.scene.montage,
        signal
      );
      if (
        reportPlayStart &&
        visualStart &&
        this.visualStart === visualStart &&
        !visualStart.signal.aborted &&
        !signal.aborted
      ) {
        reportPlayStart('visual-source-end', {
          durationMs: Math.max(0, performance.now() - sourceStartedAt),
          outcome: 'ok',
        });
      }
    }
    signal.throwIfAborted();
    if (!this.activeRenderedRange(request.scene)) {
      const transition = this.latest().cut.read(this.resultTime);
      if (transition?.failed) throw new Error('Transition preview unavailable');
      if (transition && (!transition.frames || !transition.lease?.active))
        throw new PendingPresentation();
    }
    const current = request.scene;
    const fontSource = current.graphicsBase?.montage ?? current.montage;
    if (fontSource !== this.preparedLayerFonts) {
      const titles = current.montage?.layerContext?.content?.annotationEffects?.textClips;
      if (titles?.length) await prepareReviewTitleFonts(titles, signal);
      signal.throwIfAborted();
      this.preparedLayerFonts = fontSource;
    }
    const moved = request.scene.annotationMove;
    let retained =
      moved &&
      this.renderer.prepareAnnotationMove(
        moved.baseline,
        moved.instance,
        current.dimensions,
        signal
      );
    if (
      moved &&
      !retained &&
      this.rendererPreference === 'gpu' &&
      (!current.graphicsBase || firstGestureSample)
    ) {
      const baseline = await this.renderer.prepare(moved.baseline, current.dimensions, signal);
      baseline.release();
      retained = this.renderer.prepareAnnotationMove(
        moved.baseline,
        moved.instance,
        current.dimensions,
        signal
      );
    }
    if (
      !moved &&
      current.graphicsBase &&
      current.montage === current.graphicsBase.montage &&
      current.scene.annotationEffects &&
      this.renderer.prepareGraphicsMove
    ) {
      const base = this.rendererScene(current.graphicsBase.scene);
      const scene = this.rendererScene(current.scene);
      retained = this.renderer.prepareGraphicsMove(base, scene, current.dimensions, signal);
      // A refused pose (mask, blend, changed layer) must not prepare two complete scenes per sample.
      if (!retained && firstGestureSample) {
        const original = await this.renderer.prepare(base, current.dimensions, signal);
        original.release();
        signal.throwIfAborted();
        retained = this.renderer.prepareGraphicsMove(base, scene, current.dimensions, signal);
      }
    }
    const rendererStartedAt = reportPlayStart ? performance.now() : 0;
    const prepared =
      retained ??
      (await reviewExportPhase(signal, 'prepare', () =>
        this.renderer.prepare(
          this.rendererScene(current.scene),
          current.dimensions,
          signal,
          (this.latest().input.playing || this.priming) && rendererPreference === 'gpu'
            ? current
            : undefined
        )
      ));
    if (
      reportPlayStart &&
      visualStart &&
      this.visualStart === visualStart &&
      !visualStart.signal.aborted &&
      !signal.aborted
    ) {
      reportPlayStart('visual-renderer-end', {
        durationMs: Math.max(0, performance.now() - rendererStartedAt),
        outcome: 'ok',
      });
    }
    this.admission.replaceAssets(prepared.allocationAssets);
    return { value: prepared, release: () => prepared.release() };
  };

  private canAdoptPlayingScene = (
    previous: Description,
    next: Description,
    active: readonly { scene: Description; generation: string; time: number }[]
  ): boolean => {
    const { input, cut } = this.latest();
    if (
      this.disposed ||
      this.contextLost ||
      this.waiting ||
      this.diagnosed ||
      !this.playing ||
      !input.playing ||
      this.interacting ||
      input.interacting ||
      !!input.annotationGesture ||
      input.webcam !== undefined ||
      previous.scene.webcam?.enabled ||
      next.scene.webcam?.enabled ||
      input.assetsPending ||
      this.rendererPreference !== 'gpu' ||
      (previous.renderer ?? 'gpu') !== 'gpu' ||
      (next.renderer ?? 'gpu') !== 'gpu' ||
      !this.canDecodeSource() ||
      !this.sourceReady ||
      this.sourceUnsupported ||
      this.front?.outputKind !== 'gpu-surface' ||
      !!previous.cameraTransform ||
      !!next.cameraTransform ||
      previous.dimensions.backing.width !== next.dimensions.backing.width ||
      previous.dimensions.backing.height !== next.dimensions.backing.height ||
      !previous.sceneKey ||
      !next.sceneKey ||
      !isRecordedCameraPathRefresh(previous.sceneKey, next.sceneKey)
    )
      return false;
    if (
      next.scene.captions?.settings?.enabled &&
      next.scene.comments.some((comment) => comment.renderToVideo)
    )
      return false;
    const live = input.readPosition?.();
    if (
      !live ||
      live.source?.kind !== 'video' ||
      live.resultTime === null ||
      !Number.isFinite(live.resultTime) ||
      !Number.isFinite(live.epoch) ||
      !Number.isFinite(live.mapRevision)
    )
      return false;
    if (cut.read(live.resultTime, false)) return false;
    for (const request of active) {
      const receipt = this.requestReceipts.get(request);
      if (
        !receipt ||
        receipt.description !== request.scene ||
        receipt.epoch !== live.epoch ||
        receipt.mapRevision !== live.mapRevision ||
        receipt.segmentId !== live.source.segmentId ||
        !receipt.description.sceneKey ||
        !(
          sameReviewPreviewSceneKey(receipt.description.sceneKey, next.sceneKey) ||
          isRecordedCameraPathRefresh(receipt.description.sceneKey, next.sceneKey)
        ) ||
        !sameExactCameraPoseAtTime(receipt.description, next, receipt.resultTime)
      )
        return false;
    }
    return true;
  };

  private capture = (
    prepared: Prepared,
    time: number,
    signal: AbortSignal,
    request?: {
      scene: Description;
      generation: string;
      time: number;
      performanceObserver?: PreviewPerformanceObserver;
    }
  ) => {
    const description = request?.scene ?? this.current;
    const plan = request && this.requestPlans.get(request);
    const owner = this.renderedRangeAt(time, description);
    if (plan?.range && plan.range !== owner) throw new ReviewObsoletePresentation();
    if (!owner || !description) return this.captureLive(prepared, time, signal, request);
    const sampled = plan?.position ?? this.clockSample?.position;
    const sourceTime =
      sampled?.source?.mediaTime ?? this.clockSample?.sourceTime ?? description.sourceTime;
    return this.captureRenderedRange(owner, prepared, description, time, sourceTime, signal).then(
      (captured) => captured ?? this.captureLive(prepared, time, signal, request)
    );
  };

  private captureLive = (
    prepared: Prepared,
    time: number,
    signal: AbortSignal,
    request?: {
      scene: Description;
      generation: string;
      time: number;
      performanceObserver?: PreviewPerformanceObserver;
    }
  ) => {
    const video = this.video;
    const description = request?.scene ?? this.current;
    if (
      !description ||
      !video ||
      (video.seeking && !this.canDecodeSource()) ||
      (video.readyState < (this.canDecodeSource() ? 1 : 2) && this.needsSourceMetadata(description))
    )
      throw new PendingPresentation();
    this.resultTime = time;
    const cut = this.latest().cut;
    const liveResult = this.latest().input.readPosition?.().resultTime;
    if (liveResult != null && liveResult < time) cut.read(liveResult);
    let transition = cut.read(time, liveResult == null || liveResult >= time);
    if (transition?.failed) throw new Error('Transition preview unavailable');
    if (transition && (!transition.frames || !transition.lease?.active))
      throw new PendingPresentation();
    const snapshot = this.latest();
    const plan = request && this.requestPlans.get(request);
    const sampled = plan?.position ?? this.clockSample?.position;
    const position = sampled?.resultTime === time ? sampled : undefined;
    const sourceTime =
      snapshot.input.playing || this.priming
        ? (position?.source?.mediaTime ??
          (this.clockSample?.resultTime === time ? this.clockSample.sourceTime : video.currentTime))
        : description.sourceTime;
    const planned = plan?.inputs;
    if (
      planned &&
      (planned.resultTime !== time || planned.transition?.plan !== transition?.blend.plan)
    )
      throw new PendingPresentation();
    const inputs = planned ?? this.frameInputs(sourceTime, time, transition?.blend ?? null);
    if (transition && inputs.transition) transition = { ...transition, blend: inputs.transition };
    if (request) {
      const { input } = snapshot;
      if (
        !transition &&
        !this.deadlineRequests.has(request) &&
        !description.cameraTransform &&
        this.playing &&
        input.playing &&
        !this.interacting &&
        !input.interacting &&
        this.rendererPreference === 'gpu' &&
        (description.renderer ?? 'gpu') === 'gpu' &&
        this.canDecodeSource() &&
        this.sourceReady &&
        !this.sourceUnsupported &&
        this.front?.outputKind === 'gpu-surface' &&
        Number.isFinite(time) &&
        sampled?.source?.kind === 'video' &&
        sampled.resultTime === time &&
        Number.isFinite(sampled.epoch) &&
        Number.isFinite(sampled.mapRevision) &&
        typeof sampled.source.segmentId === 'string'
      ) {
        this.requestReceipts.set(request, {
          description,
          resultTime: time,
          epoch: sampled.epoch,
          mapRevision: sampled.mapRevision,
          segmentId: sampled.source.segmentId,
        });
      } else {
        this.requestReceipts.delete(request);
      }
    }
    const borrow = transition?.lease?.retain();
    if (!borrow)
      return this.captureFrame(
        description,
        video,
        prepared,
        inputs,
        transition,
        signal,
        position,
        plan?.firstUse,
        request?.performanceObserver
      );
    const attach = (frame: ReviewPresentationCaptureLease<RenderFrame>) => ({
      value: frame.value,
      ...(frame.ready ? { ready: frame.ready } : {}),
      release() {
        try {
          frame.release();
        } finally {
          borrow();
        }
      },
    });
    try {
      const captured = this.captureFrame(
        description,
        video,
        prepared,
        inputs,
        transition,
        signal,
        position,
        plan?.firstUse,
        request?.performanceObserver
      );
      return captured instanceof Promise
        ? captured.then(attach, (error: unknown) => {
            borrow();
            throw error;
          })
        : attach(captured);
    } catch (error) {
      borrow();
      throw error;
    }
  };

  private disposeCursorHistory() {
    this.cursorHistory?.cache.dispose();
    this.cursorHistory = null;
  }

  private transitionRecordedCursorAt(
    description: Description,
    transition: Parameters<typeof captureReviewPreviewFrame>[0]['transition']
  ): RenderFrame['recordedCursorAt'] {
    if (!needsTransitionRecordedCursor(description.scene, transition)) return undefined;
    const source = this.latest().input.recordingHistory;
    if (!source || source.sourceIdentity !== this.sourceIdentity) {
      this.disposeCursorHistory();
      return undefined;
    }
    if (
      !this.cursorHistory ||
      this.cursorHistory.sourceIdentity !== source.sourceIdentity ||
      this.cursorHistory.project !== source.project ||
      this.cursorHistory.telemetry !== source.telemetry
    ) {
      this.disposeCursorHistory();
      this.cursorHistory = {
        sourceIdentity: source.sourceIdentity,
        project: source.project,
        telemetry: source.telemetry,
        cache: createReviewRecordedCursorHistoryCache({
          project: source.project,
          telemetry: source.telemetry,
          sourceDuration: source.sourceDuration,
        }),
      };
    }
    const active = this.cursorHistory;
    return async (sourceTime, signal) => {
      signal.throwIfAborted();
      if (this.disposed || this.cursorHistory !== active) return null;
      try {
        return await active.cache.read(sourceTime, signal);
      } catch (error) {
        if (signal.aborted) throw error;
        return null;
      }
    };
  }

  private frameInputs(
    sourceTime: number,
    resultTime: number,
    transition: ReviewPreviewFrameInputs['transition']
  ) {
    const input = this.latest().input;
    const settings = input.webcam?.settings ?? this.current?.scene?.webcam ?? input.scene?.webcam;
    const duration = this.cameraState.phase === 'ready' ? this.cameraState.duration : undefined;
    return planReviewPreviewFrameInputs(
      sourceTime,
      resultTime,
      settings && { settings, duration },
      transition
    );
  }

  private effectPixelLimit(fps: number | undefined) {
    if (
      !(this.playing || this.priming) ||
      this.rendererPreference !== 'gpu' ||
      !this.rollout.preparedScene ||
      !this.rollout.readyImages
    )
      return;
    return this.liveEffectPixelBudget(fps);
  }

  private liveEffectPixelBudget(fps: number | undefined) {
    // Keep the selected output raster. Scalable live passes need no more pixels than the display.
    const { input } = this.latest();
    const display = resolveQuickPreviewRasterSize({
      canonical: input.canonical,
      css: input.css,
      dpr: window.devicePixelRatio || 1,
      rasterPreset: 'current',
      pausedQuality: 'same',
      paused: false,
    });
    const timeBudget = (PREVIEW_EFFECT_PIXELS_AT_30_FPS * 30) / Math.max(30, fps ?? 30);
    return Math.min(timeBudget, display.width * display.height);
  }

  private captureFrame(
    description: Description,
    video: HTMLVideoElement,
    prepared: Prepared,
    inputs: ReviewPreviewFrameInputs,
    transition: Parameters<typeof captureReviewPreviewFrame>[0]['transition'],
    signal: AbortSignal,
    sampled: Position | undefined,
    firstUse = inputs.resultTime,
    observer?: PreviewPerformanceObserver
  ) {
    const capture = () =>
      this.captureFrameMedia(
        description,
        video,
        prepared,
        inputs,
        transition,
        signal,
        sampled,
        observer
      );
    const effectPixelLimit = this.effectPixelLimit(description.fps);
    const scope =
      this.rollout.preparedScene &&
      (this.playing || this.priming) &&
      !this.interacting &&
      this.rendererPreference === 'gpu' &&
      (description.renderer ?? 'gpu') === 'gpu' &&
      this.canDecodeSource()
        ? this.renderer.prepareFrameInputs(
            prepared,
            {
              resultTime: inputs.resultTime,
              firstUse,
              fps: this.effectivePreparationFps(),
              ...(effectPixelLimit !== undefined ? { effectPixelLimit } : {}),
              ...(transition?.frames
                ? { transition: { blend: transition.blend, frames: transition.frames } }
                : {}),
              ...(description.cameraTransform
                ? { cameraOverride: description.cameraTransform }
                : {}),
            },
            signal
          )
        : undefined;
    if (!scope) return capture();
    const annotationTiming = observer?.('annotationFrame');
    if (annotationTiming) {
      void scope.ready.then(
        () => annotationTiming('completed'),
        () => annotationTiming(signal.aborted ? 'aborted' : 'failed')
      );
    }
    try {
      return Promise.resolve(capture()).then(
        (frame) => {
          try {
            signal.throwIfAborted();
            frame.value.annotationInputs = scope;
            let released = false;
            return {
              value: frame.value,
              ready: scope.ready,
              release() {
                if (released) return;
                released = true;
                try {
                  void scope.release();
                } finally {
                  frame.release();
                }
              },
            };
          } catch (error) {
            void scope.release();
            frame.release();
            throw error;
          }
        },
        (error: unknown) => {
          void scope.release();
          throw error;
        }
      );
    } catch (error) {
      void scope.release();
      throw error;
    }
  }

  private captureFrameMedia(
    description: Description,
    video: HTMLVideoElement,
    prepared: Prepared,
    inputs: ReviewPreviewFrameInputs,
    transition: Parameters<typeof captureReviewPreviewFrame>[0]['transition'],
    signal: AbortSignal,
    sampled: Position | undefined,
    observer?: PreviewPerformanceObserver
  ) {
    const { sourceTime, resultTime: time } = inputs;
    const snapshot = this.latest();
    // Priming advances the accepted source cursor before transport starts its clock.
    const advancing = snapshot.input.playing || (this.priming && !this.sourceDiscontinuity);
    const cameraSource = this.cameraSource;
    const cameraState = this.cameraState;
    const recordedCursorAt = this.transitionRecordedCursorAt(description, transition);
    const args = {
      video,
      description,
      sequence: this.sequence,
      time,
      transition,
      ...(recordedCursorAt ? { recordedCursorAt } : {}),
      sourceTime: () => sourceTime,
      reserveSource: (bytes: number) =>
        this.admission.reserveSource(bytes, prepared.allocationAssets),
      captureCamera: () => undefined,
    };
    // Compatibility pixels freeze before camera acquisition can yield to another HTML tick.
    const primary = this.canDecodeSource() ? undefined : captureReviewPreviewFrame(args);
    if (primary === null) {
      if (
        this.sourceFrameCallback === null &&
        typeof video.requestVideoFrameCallback === 'function'
      )
        this.sourceFrameCallback = video.requestVideoFrameCallback(() => {
          this.sourceFrameCallback = null;
          this.ready();
        });
      throw new PendingPresentation();
    }
    if (!snapshot.input.webcam) {
      this.cancelSourceFrameCallback();
      return primary ?? this.captureDecoded(args, sourceTime, signal, sampled, observer);
    }
    return (async () => {
      let captured = primary;
      let camera: Awaited<ReturnType<typeof capturePresentationCamera>>;
      const evidence = this.cameraEvidence;
      const readCamera = (interest: AbortSignal) =>
        capturePresentationCamera(
          snapshot,
          inputs,
          cameraState,
          cameraSource,
          this.admission.cameraResources,
          interest,
          advancing
        );
      try {
        if (
          this.rollout.preparedScene &&
          !captured &&
          !this.sourceUnsupported &&
          !this.sourceDiscontinuity &&
          (this.playing || this.priming) &&
          (snapshot.input.playing || this.priming) &&
          !this.interacting &&
          inputs.camera?.kind === 'sample' &&
          cameraSource?.canOverlapCapture
        ) {
          [captured, camera] = await captureDecodedPreviewInputs(
            signal,
            (interest) => this.captureDecoded(args, sourceTime, interest, sampled, observer),
            readCamera
          );
        } else {
          camera = await readCamera(signal);
        }
        signal.throwIfAborted();
        if (this.disposed || this.cameraSource !== cameraSource) throw new PendingPresentation();
        captured ??= await this.captureDecoded(args, sourceTime, signal, sampled, observer);
        signal.throwIfAborted();
        const primaryFrame = captured;
        const cameraFrame = camera;
        captured = undefined;
        camera = undefined;
        const result = attachReviewPreviewCamera(primaryFrame, cameraFrame);
        if (this.decodedSourceFrames.has(primaryFrame.value))
          this.decodedSourceFrames.add(result.value);
        this.cancelSourceFrameCallback();
        return result;
      } catch (error) {
        if (
          error instanceof PendingPresentation &&
          !this.disposed &&
          this.cameraSource === cameraSource &&
          evidence !== this.cameraEvidence
        )
          throw new PendingPresentation(true);
        throw error;
      } finally {
        camera?.release();
        captured?.release();
      }
    })();
  }

  private get preparedSource() {
    return this.preparedSources[0];
  }

  private preparedSourceForSegment(segmentId: string | undefined) {
    return segmentId === undefined
      ? undefined
      : this.preparedSources.find(
          (prepared) => prepared.boundary.incoming?.segmentId === segmentId
        );
  }

  private releasePreparedSource(disposal: 'cancel' | 'drain' = 'cancel') {
    for (const prepared of this.preparedSources.splice(0))
      this.releaseIncomingSource(prepared, disposal);
  }

  private releaseIncomingSource(prepared: PreparedSourcePosition, disposal: 'cancel' | 'drain') {
    prepared.controller.abort();
    if (disposal === 'drain') this.retireSourceProvider(prepared.provider);
    else prepared.provider.dispose();
  }

  private retireSourceProvider(provider: PreviewSourceProvider) {
    if (this.borrowedSources.has(provider)) this.retiringSources.add(provider);
    else provider.dispose();
  }

  private matchesPreparation(prepared: PreparedSourcePosition, position: Position) {
    return (
      position.epoch === prepared.epoch &&
      position.mapRevision === prepared.mapRevision &&
      this.latest().input.seekRevision === prepared.seekRevision
    );
  }

  private matchesPreparedSource(
    prepared: PreparedSourcePosition,
    input: PresentationInput,
    binding: NonNullable<PresentationInput['cut']>,
    segments: Readonly<ReturnType<typeof buildReviewTimeMap>>
  ): boolean {
    if (
      input.sourceIdentity !== this.sourceIdentity ||
      prepared.sourceIdentity !== this.sourceIdentity ||
      binding.file !== prepared.file
    )
      return false;
    const incoming = prepared.boundary.incoming;
    if (!incoming || !incoming.segmentId.startsWith('video:')) return false;
    const index = Number(incoming.segmentId.slice(6));
    if (!Number.isInteger(index) || index < 1 || `video:${index}` !== incoming.segmentId)
      return false;
    const previous = segments[index - 1];
    const next = segments[index];
    const sourceKind = reviewIncomingSourceKind(previous, next);
    if (
      !next ||
      !sourceKind ||
      (sourceKind === 'speed-exit') !== (prepared.boundary.kind === 'speed-exit') ||
      !Object.is(next.resultStart, prepared.boundary.time) ||
      !Object.is(next.sourceStart, incoming.time)
    )
      return false;
    return samePreviewSourceDemand(prepared.demand, this.sourceDemand(incoming.time));
  }

  private retainReadyPreparedSource(
    description: Description,
    input: PresentationInput,
    active: boolean,
    interacting: boolean
  ): boolean {
    const prepared = this.preparedSource;
    if (
      !prepared?.ready ||
      this.disposed ||
      this.contextLost ||
      !this.playing ||
      !active ||
      !input.playing ||
      this.interacting ||
      interacting ||
      this.rendererPreference !== 'gpu' ||
      (description.renderer ?? 'gpu') !== 'gpu' ||
      this.front?.outputKind !== 'gpu-surface' ||
      this.front.renderer?.backend !== 'gpu' ||
      !this.canDecodeSource() ||
      !this.sourceReady ||
      this.sourceUnsupported
    )
      return false;
    const position = input.readPosition?.();
    const now = position?.resultTime;
    if (
      !position?.source ||
      now === null ||
      now === undefined ||
      !Number.isFinite(now) ||
      !this.matchesPreparation(prepared, position) ||
      now < prepared.boundary.time - sourcePreparationLead(prepared.boundary) ||
      now > prepared.boundary.time + SOURCE_HANDOFF_WINDOW
    )
      return false;
    const binding = input.cut;
    if (!binding) return false;
    const acceptedMap = binding.readTimeMap?.();
    if (acceptedMap && acceptedMap.mapRevision !== position.mapRevision) return false;
    const edits = acceptedMap?.edits ?? binding.edits;
    const duration = acceptedMap?.duration ?? binding.duration;
    const segments =
      acceptedMap?.segments ??
      (this.boundaryPlan &&
      this.boundaryPlan.mapRevision === position.mapRevision &&
      this.boundaryPlan.edits === edits &&
      this.boundaryPlan.duration === duration
        ? this.boundaryPlan.segments
        : buildReviewTimeMap(duration, edits));
    if (
      !this.preparedSources.every(
        (candidate) =>
          this.matchesPreparation(candidate, position) &&
          this.matchesPreparedSource(candidate, input, binding, segments)
      )
    )
      return false;
    for (const candidate of this.preparedSources) candidate.retainedAcrossRefresh = true;
    return true;
  }

  private prepareIncomingSource(position: Position) {
    const { input, cut } = this.latest();
    const binding = input.cut;
    const now = position.resultTime;
    if (
      this.disposed ||
      this.contextLost ||
      this.diagnosed ||
      !input.playing ||
      !binding ||
      input.sourceIdentity !== this.sourceIdentity ||
      now === null ||
      !this.sourceReady ||
      this.sourceUnsupported ||
      this.rendererPreference !== 'gpu'
    )
      return;
    const acceptedMap = binding.readTimeMap?.();
    if (acceptedMap && acceptedMap.mapRevision !== position.mapRevision) {
      if (this.boundaryPlan) this.resetBoundaryPreparation();
      this.boundaryPlan = null;
      this.releasePreparedSource();
      return;
    }
    const edits = acceptedMap?.edits ?? binding.edits;
    const duration = acceptedMap?.duration ?? binding.duration;
    const regions = this.current?.scene.zoomRegions ?? input.scene.zoomRegions;
    if (
      !this.boundaryPlan ||
      this.boundaryPlan.mapRevision !== position.mapRevision ||
      this.boundaryPlan.edits !== edits ||
      this.boundaryPlan.duration !== duration ||
      this.boundaryPlan.regions !== regions ||
      this.boundaryPlan.transitions !== cut.plans
    ) {
      this.resetBoundaryPreparation();
      const segments = acceptedMap?.segments ?? buildReviewTimeMap(duration, edits);
      this.boundaryPlan = {
        segments,
        spans: reviewPlaybackSpans(segments),
        mapRevision: position.mapRevision,
        edits,
        duration,
        regions,
        transitions: cut.plans,
        boundaries: buildReviewPreviewBoundaries(segments, cut.plans, regions),
      };
    }
    if (this.rollout.preparedScene) {
      const { sourceIdentity, seekRevision } = input;
      const file = binding.file;
      for (const transition of this.boundaryPlan.transitions) {
        const firstUse = transition.seam - transition.before;
        if (firstUse <= now || firstUse > now + SOURCE_PREPARATION_LEAD) continue;
        const signal = this.preparationInterest();
        if (cut.retainReadyEndpoints(transition, signal)) continue;
        this.preparation.offer({
          key: transition,
          scope: signal,
          firstUse,
          signal,
          tryStart: () => {
            const snapshot = this.acceptedPreparationSnapshot(
              position,
              file,
              sourceIdentity,
              seekRevision,
              firstUse
            );
            if (!snapshot) return false;
            return snapshot.cut.prepareEndpoints(transition, signal);
          },
        });
      }
    }
    const oldest = this.preparedSource;
    if (
      oldest &&
      this.preparedSources.length === 2 &&
      now > oldest.boundary.time + SOURCE_HANDOFF_WINDOW
    ) {
      this.preparedSources.shift();
      this.releaseIncomingSource(oldest, 'drain');
    }
    const prepared = this.preparedSource;
    const speedSamplesOverdue =
      prepared?.speedSamples && !prepared.ready && now >= prepared.speedSamples.resultStart;
    if (
      prepared &&
      !speedSamplesOverdue &&
      this.boundaryPlan &&
      this.matchesPreparation(prepared, position) &&
      this.matchesPreparedSource(prepared, input, binding, this.boundaryPlan.segments) &&
      now <= prepared.boundary.time + SOURCE_HANDOFF_WINDOW
    ) {
      if (this.rollout.preparedScene && prepared.ready && this.preparedSources.length === 1) {
        const next = this.boundaryPlan.boundaries.find(
          (item) =>
            item.incoming &&
            item.time > prepared.boundary.time &&
            item.time > now &&
            item.time <= now + sourcePreparationLead(item)
        );
        if (next?.incoming) {
          const speedSamples =
            next.kind === 'speed-exit' ? this.planSpeedSamples(next, now) : undefined;
          this.offerIncomingSource(next, next.incoming.time, binding.file, position, speedSamples);
        }
      }
      return;
    }
    this.releasePreparedSource();
    const boundary = this.boundaryPlan?.boundaries.find(
      (item) =>
        item.incoming &&
        item.time > now &&
        item.time <= now + sourcePreparationLead(item) &&
        (item.kind !== 'speed-exit' || this.rollout.preparedScene)
    );
    if (!boundary?.incoming) return;
    const speedSamples =
      boundary.kind === 'speed-exit' ? this.planSpeedSamples(boundary, now) : undefined;
    this.offerIncomingSource(
      boundary,
      boundary.incoming.time,
      binding.file,
      position,
      speedSamples
    );
  }

  private acceptedPreparationSnapshot(
    position: Position,
    file: ReviewOriginal,
    sourceIdentity: string,
    seekRevision: PresentationInput['seekRevision'],
    firstUse: number
  ) {
    const snapshot = this.latest();
    const { input } = snapshot;
    const live = input.readPosition?.();
    if (
      this.disposed ||
      this.contextLost ||
      this.diagnosed ||
      !input.playing ||
      this.rendererPreference !== 'gpu' ||
      input.sourceIdentity !== sourceIdentity ||
      sourceIdentity !== this.sourceIdentity ||
      input.cut?.file !== file ||
      input.seekRevision !== seekRevision ||
      !live ||
      live.epoch !== position.epoch ||
      live.mapRevision !== position.mapRevision ||
      live.resultTime === null ||
      live.resultTime >= firstUse
    )
      return;
    return snapshot;
  }

  private offerIncomingSource(
    boundary: Boundaries[number],
    time: number,
    file: ReviewOriginal,
    position: Position,
    speedSamples?: PreparedSpeedSamples
  ) {
    if (!boundary.incoming) return;
    const { seekRevision, sourceIdentity } = this.latest().input;
    const demand = this.sourceDemand(time);
    const signal = this.preparationInterest();
    const firstUse = speedSamples?.resultStart ?? boundary.time;
    let key: object = boundary.incoming;
    if (speedSamples) {
      key = this.speedPreparationKeys.get(boundary) ?? {};
      this.speedPreparationKeys.set(boundary, key);
    }
    this.preparation.offer({
      key,
      scope: signal,
      signal,
      firstUse,
      tryStart: () => {
        if (
          !this.acceptedPreparationSnapshot(
            position,
            file,
            sourceIdentity,
            seekRevision,
            firstUse
          ) ||
          this.preparedSources.length >= 2 ||
          !samePreviewSourceDemand(demand, this.sourceDemand(time))
        )
          return false;
        return this.startIncomingSource(boundary, time, demand, file, position, speedSamples);
      },
    });
  }

  private startIncomingSource(
    boundary: Boundaries[number],
    time: number,
    demand: PreviewSourceDemand,
    file: ReviewOriginal,
    position: Position,
    speedSamples?: PreparedSpeedSamples
  ) {
    const input = this.latest().input;
    const sourceIdentity = input.sourceIdentity;
    const owner: PreparedSourcePosition = {
      boundary,
      provider: createPreviewSourceProvider({ preparedPlayback: this.rollout.preparedScene }),
      controller: new AbortController(),
      sourceIdentity: input.sourceIdentity,
      file,
      demand,
      mapRevision: position.mapRevision,
      epoch: position.epoch,
      seekRevision: input.seekRevision,
      ready: false,
      retainedAcrossRefresh: false,
      ...(speedSamples ? { speedSamples } : {}),
    };
    this.preparedSources.push(owner);
    const cameraSource = this.cameraSource;
    const settings = input.webcam?.settings;
    if (boundary.kind !== 'speed-exit' && this.rollout.preparedScene && settings && cameraSource) {
      const { camera } = this.frameInputs(time, boundary.time, null);
      if (camera?.kind === 'sample') {
        const signal = owner.controller.signal;
        if (camera.program && this.current)
          this.renderer.offerSceneProgram(this.current, camera.program, signal);
        this.preparation.offer({
          key: owner,
          scope: signal,
          signal,
          firstUse: boundary.time,
          tryStart: () => {
            const latest = this.acceptedPreparationSnapshot(
              position,
              file,
              sourceIdentity,
              owner.seekRevision,
              boundary.time
            );
            if (
              !latest ||
              this.cameraSource !== cameraSource ||
              latest.input.webcam?.settings !== settings ||
              !this.preparedSources.includes(owner)
            )
              return false;
            return cameraSource.prepareIncomingFrame(
              settings,
              time,
              boundary.time,
              signal,
              camera.sample
            );
          },
        });
      }
    }
    return this.warmIncomingSource(owner);
  }

  private prepareHiddenCamera(position: Position) {
    const cameraSource = this.cameraSource;
    if (!this.rollout.preparedScene || !cameraSource) return;
    const { input } = this.latest();
    const plan = this.boundaryPlan;
    const file = input.cut?.file;
    if (
      !input.playing ||
      this.interacting ||
      this.contextLost ||
      !file ||
      !plan ||
      plan.mapRevision !== position.mapRevision
    ) {
      cameraSource.cancelWarmFrame();
      return;
    }
    const webcam = input.webcam?.settings;
    if (!webcam || !position.source || position.resultTime === null) return;
    const { seekRevision, sourceIdentity } = input;
    const { resultTime, source } = position;
    const fps = this.current?.fps ?? 30;
    const lead = SOURCE_PREPARATION_LEAD + (this.maximumQueuedFrames() ?? 4) / fps;
    cameraSource.prepareHiddenFrame(
      webcam,
      resultTime,
      (time) => {
        if (time === resultTime) return source.mediaTime;
        const segment = reviewSegmentAtResult(plan.segments, time);
        return segment ? reviewSegmentSourceTime(segment, time) : undefined;
      },
      lead,
      (firstUse, prepare) => {
        const signal = this.preparationInterest();
        const segment = reviewSegmentAtResult(plan.segments, firstUse);
        const camera =
          segment &&
          this.frameInputs(reviewSegmentSourceTime(segment, firstUse), firstUse, null).camera;
        if (camera?.kind === 'sample' && camera.program && this.current)
          this.renderer.offerSceneProgram(this.current, camera.program, signal);
        this.preparation.offer({
          key: cameraSource,
          scope: signal,
          signal,
          firstUse,
          tryStart: () => {
            const latest = this.acceptedPreparationSnapshot(
              position,
              file,
              sourceIdentity,
              seekRevision,
              firstUse
            );
            if (
              !latest ||
              this.cameraSource !== cameraSource ||
              latest.input.webcam?.settings !== webcam
            )
              return false;
            return prepare(signal);
          },
        });
      }
    );
  }

  private planSpeedSamples(
    boundary: Boundaries[number],
    now: number
  ): PreparedSpeedSamples | undefined {
    const plan = this.boundaryPlan!;
    const next = plan.segments.findIndex(
      (segment) =>
        segment.resultStart === boundary.time && segment.sourceStart === boundary.incoming?.time
    );
    const speed = plan.segments[next - 1];
    if (speed?.kind !== 'speed' || now >= speed.resultStart) return;
    const { width, height } = this.latest().input.scene.source;
    const limits = EFFECT_RUNTIME_RESOURCE_LIMITS;
    // The source owner charges each decoded plane at its actual byte size. Keep room for the
    // exit frame and its next sample in the speculative request.
    const limit =
      Math.min(
        limits.maxDecodedRasterEntries,
        Math.floor(limits.maxDecodedRasterBytes / (width * height))
      ) - 2;
    const resultTimes = reviewSpeedFrameTimes(speed, this.current?.fps ?? 30, limit);
    if (resultTimes.length === 0) return;
    return {
      segmentId: `video:${next - 1}`,
      resultStart: speed.resultStart,
      mediaTimes: new Set(
        resultTimes.map((time) =>
          previewVideoMediaTime(speed, reviewSegmentSourceTime(speed, time))
        )
      ),
    };
  }

  private async warmIncomingSource(owner: PreparedSourcePosition) {
    const { provider, demand, controller, speedSamples } = owner;
    if (speedSamples) {
      const demands = Array.from(speedSamples.mediaTimes, (time, index) => ({
        ...this.sourceDemand(time),
        id: `speed-frame:${index}`,
      }));
      const lease = await provider
        .acquire([...demands, demand], controller.signal, {
          retainSelectedSamples: true,
        })
        .catch(() => null);
      if (lease) {
        if (this.preparedSources.includes(owner)) owner.ready = true;
        lease.release();
        return;
      }
      if (!this.preparedSources.includes(owner) || controller.signal.aborted) return;
      delete owner.speedSamples;
    }
    const lease = await provider.acquire([demand], controller.signal);
    if (this.preparedSources.includes(owner)) owner.ready = lease !== null;
    lease?.release();
  }

  private promotePreparedSource(time: number, position: Position | undefined) {
    const prepared = this.preparedSourceForSegment(position?.source?.segmentId);
    if (!prepared?.ready) return;
    const current = this.latest().input.readPosition?.();
    const incoming = prepared.boundary.incoming;
    if (
      !position ||
      !current ||
      !incoming ||
      current.source?.segmentId !== incoming.segmentId ||
      !this.matchesPreparation(prepared, current) ||
      !this.matchesPreparation(prepared, position) ||
      position.source?.segmentId !== incoming.segmentId ||
      position.source.mediaTime !== time ||
      time < incoming.time ||
      !this.latest().input.playing
    )
      return;
    const consumed = this.preparedSources.splice(0, this.preparedSources.indexOf(prepared) + 1);
    for (const missed of consumed)
      if (missed !== prepared) this.releaseIncomingSource(missed, 'drain');
    const previous = this.sourceProvider;
    this.sourceProvider = prepared.provider;
    this.sourceDiscontinuity = false;
    if (previous) this.retireSourceProvider(previous);
  }

  private needsSourceMetadata(scene: Description) {
    // No loadedmetadata event can arrive when the timeline contains only audio or backgrounds.
    return !scene.montage || scene.montage.sequence.sources.some(isSequenceVideo);
  }

  private canDecodeSource() {
    if (typeof VideoDecoder !== 'undefined' && typeof VideoFrame !== 'undefined') return true;
    // A separate HTML source can seek a single file to the requested media time.
    const input = this.latest().input;
    return !input.montage && hasVisibleSpeedRamp(input.cut?.edits ?? []);
  }

  private resetSource() {
    this.reportDecodedSurface(null);
    this.releasePreparedSource();
    this.releaseRenderedRange();
    this.cancelFixedCutPreparation();
    this.resetBoundaryPreparation();
    this.resetScenePreparation();
    this.sourceProvider?.dispose();
    for (const provider of this.retiringSources) provider.dispose();
    this.retiringSources.clear();
    this.sourceProvider = null;
    this.htmlSourceProvider?.dispose();
    this.htmlSourceProvider = null;
    this.sourceReady = this.sourceUnsupported = false;
    this.sourceDiscontinuity = true;
    this.clockSample = null;
    this.deadlineSample = null;
  }

  private sourceDemand(time: number): PreviewSourceDemand {
    const { cut, sourceIdentity } = this.latest().input;
    const admittedDuration = sourceIdentity === this.sourceIdentity ? cut?.duration : undefined;
    // The edit map uses the source interval. A streaming HTML element can report just its last PTS.
    const duration =
      admittedDuration !== undefined && Number.isFinite(admittedDuration) && admittedDuration > 0
        ? admittedDuration
        : this.video?.duration;
    // Match the source owner's two-microsecond rounding only at that terminal sampling boundary.
    const sampleTime =
      duration !== undefined &&
      Number.isFinite(duration) &&
      duration > 0 &&
      time > duration &&
      time - duration <= 0.000002
        ? duration
        : time;
    return {
      id: 'source',
      url: this.sourceIdentity,
      time: sampleTime,
      rangeStart: 0,
      ...(duration !== undefined && Number.isFinite(duration) && duration > 0
        ? { rangeEnd: duration, holdEnd: true }
        : {}),
    };
  }

  private async prepareSource(time: number, montage: Description['montage'], signal: AbortSignal) {
    const provider = (this.sourceProvider ??= createPreviewSourceProvider({
      preparedPlayback: this.rollout.preparedScene,
    }));
    let lease: PreparedPreviewSourceLease | null = null;
    const demand = this.sourceDemand(time);
    try {
      if (montage && this.drawing) {
        const { demands } = await planSequenceFrame(montage, time, signal, provider);
        if (demands.length) {
          lease = await provider.acquire(demands, signal, { discontinuity: true });
          if (!lease) throw new Error('Missing sequence frame.');
        }
      } else if (
        !this.sourceUnsupported &&
        typeof VideoDecoder !== 'undefined' &&
        typeof VideoFrame !== 'undefined'
      )
        lease = await provider.acquire([demand], signal, { discontinuity: true });
      signal.throwIfAborted();
      if (this.disposed || this.sourceProvider !== provider) throw new PendingPresentation();
      if (!lease && !montage) {
        this.sourceUnsupported = true;
        const html = (this.htmlSourceProvider ??= createPreviewHtmlSourceProvider());
        lease = await html.acquire([demand], signal);
        signal.throwIfAborted();
        if (this.disposed || this.sourceProvider !== provider || this.htmlSourceProvider !== html)
          throw new PendingPresentation();
      }
      this.sourceReady = true;
    } finally {
      lease?.release();
    }
  }

  private sourceGrid(
    resultTime: number,
    sourceTime: number,
    sampled: Position | undefined
  ): PreviewSourceDemand['sourceTimeGrid'] {
    const input = this.latest().input;
    if (!input.cut || input.montage) return;
    const paused = !input.playing && !this.priming;
    const position = paused ? input.readPosition?.() : sampled;
    if (
      position?.resultTime !== resultTime ||
      position.source?.kind !== 'video' ||
      position.source.mediaTime !== sourceTime
    )
      return;
    const map = input.cut.readTimeMap?.();
    if (map && map.mapRevision !== position.mapRevision) return;
    const preparedPause = paused && this.rollout.preparedScene;
    if (!preparedPause && !map && !hasVisibleSpeedRamp(input.cut.edits)) return;
    const segments = map?.segments ?? buildReviewTimeMap(input.cut.duration, input.cut.edits);
    const segment = reviewSegmentAtResult(segments, resultTime);
    if (
      !segment ||
      (!preparedPause && !segment.ramp) ||
      sourceTime < segment.sourceStart ||
      sourceTime >= segment.sourceEnd
    )
      return;
    return { start: segment.sourceStart, end: segment.sourceEnd };
  }

  private canReuseFreezeSource() {
    const input = this.latest().input;
    return (
      !this.sourceUnsupported &&
      this.playing &&
      input.playing &&
      !this.interacting &&
      !input.interacting &&
      this.rendererPreference === 'gpu'
    );
  }

  private async captureDecoded(
    args: Parameters<typeof captureReviewPreviewFrame>[0],
    sourceTime: number,
    signal: AbortSignal,
    sampled: Position | undefined,
    observer?: PreviewPerformanceObserver
  ) {
    this.promotePreparedSource(sourceTime, sampled);
    const incoming =
      this.preparedSourceForSegment(sampled?.source?.segmentId) ?? this.preparedSource;
    const speedSamples = incoming?.speedSamples;
    const futureProvider =
      incoming?.ready &&
      sampled?.source?.mediaTime === sourceTime &&
      sampled.resultTime === args.time &&
      (sampled.source.segmentId === incoming.boundary.incoming?.segmentId ||
        (sampled.source.segmentId === speedSamples?.segmentId &&
          speedSamples.mediaTimes.has(sourceTime))) &&
      this.matchesPreparation(incoming, sampled)
        ? incoming.provider
        : null;
    const provider = futureProvider ?? this.sourceProvider;
    if (!provider) throw new PendingPresentation();
    signal.throwIfAborted();
    let lease: PreparedPreviewSourceLease | null = null;
    const html = this.htmlSourceProvider;
    const discontinuity =
      !futureProvider &&
      (this.sourceDiscontinuity || !(this.latest().input.playing || this.priming));
    this.sourceDiscontinuity = false;
    const predecessor = this.sourceReads.get(provider);
    let finishRead!: () => void;
    const reading = new Promise<void>((resolve) => {
      finishRead = resolve;
    });
    this.sourceReads.set(provider, reading);
    this.borrowedSources.set(provider, (this.borrowedSources.get(provider) ?? 0) + 1);
    try {
      // The provider replaces queued interest. Give each admitted frame its turn to decode.
      if (predecessor)
        await observeSourceRead(observer, 'sourceReadWait', signal, () => predecessor);
      signal.throwIfAborted();
      const usingCompatibilitySource = this.sourceUnsupported;
      const pausedMove =
        !!args.description.graphicsBase &&
        !args.transition &&
        !this.playing &&
        !this.priming &&
        !usingCompatibilitySource;
      const freezeCandidate =
        !usingCompatibilitySource &&
        !args.transition &&
        sampled?.source?.kind === 'freeze' &&
        sampled.source.mediaTime === sourceTime &&
        sampled.resultTime === args.time &&
        this.canReuseFreezeSource();
      lease = await observeSourceRead<PreparedPreviewSourceLease | null>(
        observer,
        'sourceAcquire',
        signal,
        () => {
          if (args.description.montage && this.drawing)
            return acquireSequenceFrame(
              args.description.montage,
              this.drawing,
              provider,
              args.time,
              signal,
              pausedMove ? { discontinuity, sampleIdentity: true } : { discontinuity },
              this.effectivePreparationFps(),
              this.playing && this.latest().input.playing
                ? args.description.dimensions.backing
                : undefined,
              observer
                ? {
                    measure: (phase, read) => observeSourceRead(observer, phase, signal, read),
                    filter(route, raster) {
                      try {
                        observer.recordSequenceFilter?.(route, raster.width, raster.height);
                      } catch {
                        // Diagnostics cannot affect ownership of an acquired picture.
                      }
                    },
                  }
                : undefined,
              !canPresentReviewPlaybackGroup(args.description.scene, !!args.transition) ||
                hasReviewPreviewSourceFilters(args.description.scene)
            );
          const sourceTimeGrid = this.sourceGrid(args.time, sourceTime, sampled);
          const demand = sourceTimeGrid
            ? { ...this.sourceDemand(sourceTime), sourceTimeGrid }
            : this.sourceDemand(sourceTime);
          if (usingCompatibilitySource) {
            if (!html) throw new PendingPresentation();
            return html.acquire([demand], signal);
          }
          return provider.acquire(
            [demand],
            signal,
            freezeCandidate || pausedMove
              ? { discontinuity, sampleIdentity: true }
              : { discontinuity }
          );
        }
      );
      signal.throwIfAborted();
      if (
        this.disposed ||
        (this.sourceProvider !== provider &&
          !this.preparedSources.some((prepared) => prepared.provider === provider) &&
          !this.retiringSources.has(provider)) ||
        (this.sourceUnsupported && this.htmlSourceProvider !== html)
      )
        throw new PendingPresentation();
      const binding = lease?.bindings.get('source');
      if (!binding || !lease) throw new Error('Preview source frame is unavailable.');
      const freezeSampleIdentity =
        freezeCandidate &&
        this.canReuseFreezeSource() &&
        'sampleIdentity' in binding &&
        typeof binding.sampleIdentity === 'object' &&
        binding.sampleIdentity !== null
          ? binding.sampleIdentity
          : undefined;
      const ownedSource = lease;
      lease = null;
      const captured = captureDecodedReviewPreviewFrame({
        ...args,
        binding,
        ...(freezeSampleIdentity ? { freezeSampleIdentity } : {}),
        ...(pausedMove &&
        'sampleIdentity' in binding &&
        typeof binding.sampleIdentity === 'object' &&
        binding.sampleIdentity
          ? { pausedSampleIdentity: binding.sampleIdentity }
          : {}),
        releaseSource: () => ownedSource.release(),
        captureCamera: () => undefined,
      });
      if (!usingCompatibilitySource) this.decodedSourceFrames.add(captured.value);
      this.cancelSourceFrameCallback();
      return captured;
    } finally {
      finishRead();
      if (this.sourceReads.get(provider) === reading) this.sourceReads.delete(provider);
      lease?.release();
      const borrowed = this.borrowedSources.get(provider)! - 1;
      if (borrowed) this.borrowedSources.set(provider, borrowed);
      else {
        this.borrowedSources.delete(provider);
        if (this.retiringSources.delete(provider)) provider.dispose();
      }
    }
  }

  private cancelSourceFrameCallback() {
    if (this.sourceFrameCallback === null) return;
    this.video?.cancelVideoFrameCallback(this.sourceFrameCallback);
    this.sourceFrameCallback = null;
  }

  private resetBoundaryPreparation() {
    this.boundaryPreparationLifetime?.abort();
    this.boundaryPreparationLifetime = undefined;
    this.warmedBoundaries = new WeakSet();
    this.preparationObservation = undefined;
  }

  private preparationInterest() {
    this.boundaryPreparationLifetime ??= new AbortController();
    return this.boundaryPreparationLifetime.signal;
  }

  private resetScenePreparation() {
    this.scenePreparation?.controller.abort();
    this.scenePreparation = undefined;
  }

  /** Immutable scene work survives transport-only Play/Pause updates at the same accepted position. */
  private scenePreparationInterest(description: Description, enabled: boolean) {
    const { input, cut } = this.latest();
    if (
      !enabled ||
      !this.rollout.preparedScene ||
      input.assetsPending ||
      (description.renderer ?? 'gpu') !== 'gpu' ||
      this.contextLost ||
      this.disposed
    ) {
      this.resetScenePreparation();
      return;
    }
    const mapRevision = input.readPosition?.()?.mapRevision;
    const previous = this.scenePreparation;
    const before = previous?.description;
    const sameScene =
      before &&
      (before.scene === description.scene ||
        (before.sceneKey &&
          description.sceneKey &&
          sameReviewPreviewSceneKey(
            { ...before.sceneKey, context: '', recordedCursor: null },
            { ...description.sceneKey, context: '', recordedCursor: null }
          )));
    if (
      previous &&
      before &&
      sameScene &&
      previous.sourceIdentity === input.sourceIdentity &&
      previous.seekRevision === input.seekRevision &&
      previous.mapRevision === mapRevision &&
      previous.plans === cut.plans &&
      before.montage?.sequence === description.montage?.sequence &&
      before.dimensions.canonical.width === description.dimensions.canonical.width &&
      before.dimensions.canonical.height === description.dimensions.canonical.height
    )
      return previous;
    this.resetScenePreparation();
    const scope = {
      description,
      sourceIdentity: input.sourceIdentity,
      seekRevision: input.seekRevision,
      mapRevision,
      plans: cut.plans,
      modelSamples: planReviewCutAnnotationSamples(cut.plans),
      resources: planReviewSceneResourceUses(
        description.scene,
        cut.plans,
        description.montage?.sequence
      ),
      controller: new AbortController(),
    };
    this.scenePreparation = scope;
    return scope;
  }

  private upcomingGpuBoundary(frame: RenderFrame, retainCapture?: () => () => void) {
    if (!this.playing || !this.boundaryPlan || !this.current) return;
    const configuration = planReviewPreviewConfiguration(
      this.boundaryPlan.boundaries,
      this.current.scene,
      frame.resultTime,
      frame.fps ?? 30,
      SOURCE_PREPARATION_LEAD,
      (boundary) => this.warmedBoundaries.has(boundary)
    );
    if (!configuration) return;
    const { key: candidate, resultTime, firstUse } = configuration;
    const transition = this.latest().cut.read(resultTime, false);
    if (
      !canPrepareReviewPreviewConfigurationTransition(
        transition?.blend.plan,
        !!transition?.frames && transition.lease?.active === true
      )
    )
      return;
    let transitionBorrow = transition?.lease?.retain();
    if (transition && !transitionBorrow) return;
    const claims = this.warmedBoundaries;
    claims.add(candidate);
    const signal = this.preparationInterest();
    return {
      value: {
        key: candidate,
        firstUse,
        resultTime,
        signal,
        ...(retainCapture
          ? {
              retainInputs() {
                const releaseCapture = retainCapture();
                const releaseTransition = transitionBorrow;
                transitionBorrow = undefined;
                return () => {
                  try {
                    releaseCapture();
                  } finally {
                    releaseTransition?.();
                  }
                };
              },
            }
          : {}),
        ...(transition?.frames
          ? { transition: { blend: transition.blend, frames: transition.frames } }
          : {}),
      },
      releaseClaim: () => claims.delete(candidate),
      release: () => transitionBorrow?.(),
    };
  }

  private cancelFixedCutPreparation() {
    if (!this.cutSidePreparation) return;
    this.cutSidePreparation.controller.abort();
    this.cutSidePreparation = undefined;
    this.renderer.clearFixedCutSides();
  }

  private prepareUpcomingCutSides(description: Description, frame: RenderFrame) {
    const snapshot = this.latest();
    const { input } = snapshot;
    const file = input.cut?.file;
    const position = input.readPosition?.();
    if (
      !this.rollout.preparedScene ||
      this.rendererPreference !== 'gpu' ||
      !this.playing ||
      !input.playing ||
      !file ||
      !position ||
      this.interacting ||
      this.sourceUnsupported ||
      this.current !== description
    )
      return;

    const fps = frame.fps ?? 30;
    const effectPixelLimit = frame.effectPixelLimit;
    const demand = planUpcomingReviewCutSideInputs(
      snapshot.cut.plans,
      description.scene,
      {
        resultTime: frame.resultTime,
        fps,
        cameraOverride: Boolean(frame.cameraTransform),
        recordingHistory: Boolean(frame.recordingHistory),
      },
      SOURCE_PREPARATION_LEAD
    ).find((candidate) => candidate.reusable);
    if (!demand) return;
    const { plan, sides } = demand;
    if (this.cutSidePreparation?.plan !== plan) {
      this.cancelFixedCutPreparation();
      this.cutSidePreparation = {
        plan,
        controller: new AbortController(),
        keys: { before: {}, after: {} },
      };
    }
    const preparation = this.cutSidePreparation;
    const signal = preparation.controller.signal;
    const { sourceIdentity, seekRevision } = input;
    for (const { phase, probeTime: time, firstUse } of sides) {
      const key = preparation.keys[phase];
      if (this.renderer.hasPreparedCutDependency(description, key)) continue;
      const observePrepare =
        plan.type === 'gl' ? this.performanceDiagnostics?.observer() : undefined;
      let queued = false;
      let settled = false;
      this.preparation.offer({
        key,
        scope: description,
        firstUse,
        signal,
        rendersPixels: true,
        tryStart: (admit) => {
          const latest = this.acceptedPreparationSnapshot(
            position,
            file,
            sourceIdentity,
            seekRevision,
            firstUse
          );
          if (!latest || this.current !== description || !latest.cut.plans.includes(plan))
            return false;
          if (this.renderer.hasPreparedCutDependency(description, key)) {
            settled = true;
            return false;
          }
          const { cut: provider } = latest;
          const cut = provider.read(time, false);
          if (cut?.failed) return false;
          if (!cut?.frames || cut.blend.plan !== plan) return;
          const transition = { blend: cut.blend, frames: cut.frames };
          const recordedCursorAt = this.transitionRecordedCursorAt(description, cut);
          if (
            !recordedCursorAt &&
            this.renderer.hasPreparedCutSide(description, transition, time, fps)
          ) {
            settled = true;
            return false;
          }
          const release = cut.lease?.retain();
          if (!release) return;
          let work: Promise<boolean> | undefined;
          try {
            work = this.renderer.prepareFixedCutSide(description, transition, fps, signal, {
              ...(admit ? { admit } : {}),
              key,
              resultTime: time,
              effectPixelLimit,
              ...(recordedCursorAt ? { recordedCursorAt } : {}),
            });
            if (!work) return undefined;
            const tracked = observePrepare
              ? work.then(
                  (ready) => {
                    settled = true;
                    observePrepare.recordGlTransitionPrepare?.(ready ? 'prepared' : 'skipped');
                    return ready;
                  },
                  (error) => {
                    settled = true;
                    observePrepare.recordGlTransitionPrepare?.('skipped');
                    throw error;
                  }
                )
              : work;
            return tracked.finally(release);
          } finally {
            if (!work) release();
          }
        },
        ...(observePrepare
          ? {
              release: () => {
                if (queued && !settled) {
                  settled = true;
                  observePrepare.recordGlTransitionPrepare?.('skipped');
                }
              },
            }
          : {}),
      });
      queued = true;
    }
  }

  private beforePresentationDraw(
    request: object,
    releaseWarmupClaim?: () => void
  ): (() => void) | undefined {
    if (!this.playing || this.interacting || this.rendererPreference !== 'gpu') return undefined;
    if (!this.deadlineRequests.has(request)) return undefined;
    const sampled = this.requestPlans.get(request)?.position;
    const sampledSegment = sampled?.source?.segmentId;
    const sampledResultTime = sampled?.resultTime;
    if (!sampled || !sampledSegment || sampledResultTime == null) return undefined;
    return () => {
      if (!this.playing || this.interacting || this.rendererPreference !== 'gpu') return;
      const live = this.latest().input.readPosition?.();
      const liveSegment = live?.source?.segmentId;
      if (!live || !liveSegment || live.resultTime === null) return;
      if (live.epoch !== sampled.epoch || live.mapRevision !== sampled.mapRevision) return;
      if (sampledSegment === liveSegment) return;
      if (sampledResultTime < live.resultTime) {
        releaseWarmupClaim?.();
        throw new ReviewObsoletePresentation();
      }
    };
  }

  private matchesRenderedRange(owner: PreparedRangeOwner, description: Description) {
    const { input } = this.latest();
    const binding = input.cut;
    const { canonical, backing } = description.dimensions;
    const previous = owner.description;
    if (
      input.preferences.rasterPreset === 'current' ||
      binding?.file !== owner.file ||
      binding.renderedRange?.revision !== owner.revision ||
      // Local edits can change the curve without changing the saved revision.
      binding.readTimeMap?.()?.mapRevision !== owner.mapRevision ||
      (description.fps ?? 30) !== (previous.fps ?? 30) ||
      canonical.width !== previous.dimensions.canonical.width ||
      canonical.height !== previous.dimensions.canonical.height ||
      backing.width !== previous.dimensions.backing.width ||
      backing.height !== previous.dimensions.backing.height
    )
      return false;
    if (previous.scene === description.scene) return true;
    if (!previous.sceneKey || !description.sceneKey) return false;
    // Transport context changes on Play even when the cached pixels remain valid.
    return sameReviewPreviewSceneKey(
      { ...previous.sceneKey, context: '' },
      { ...description.sceneKey, context: '' }
    );
  }

  private releaseRenderedRange() {
    this.cancelIdleRangePreparation();
    const owner = this.renderedRange;
    this.renderedRange = undefined;
    owner?.video?.dispose();
    owner?.controller.abort();
    owner?.renderTurn?.resume();
    owner?.ready?.dispose();
  }

  private cancelIdleRangePreparation() {
    if (!this.idleRangePreparation) return;
    clearTimeout(this.idleRangePreparation.timer);
    this.idleRangePreparation = undefined;
  }

  private readReadyVideoClock(owner: PreparedRangeOwner, position: Position | undefined) {
    const input = this.latest().input;
    if (
      position?.resultTime == null ||
      !input.playing ||
      input.interacting ||
      input.visible === false ||
      this.contextLost ||
      this.activeRenderedRange(this.current) !== owner
    )
      return;
    return {
      time: position.resultTime,
      epoch: position.epoch,
      mapRevision: position.mapRevision,
      seekRevision: input.seekRevision,
    };
  }

  private attachReadyVideo(owner: PreparedRangeOwner) {
    const media = owner.ready?.video;
    const host = this.latest().input.host.current;
    if (!media || !host || !supportsReviewReadyVideo()) return;
    const size = media.size;
    const capacity = reviewPreviewReadyFrameCapacity(size, 'image');
    if (capacity === undefined || capacity <= READY_VIDEO_RESERVED_SURFACES + 2) return;
    try {
      owner.video = createReviewReadyVideoLayer({
        host,
        media,
        readClock: () => this.readReadyVideoClock(owner, this.latest().input.readPosition?.()),
        reserve: () =>
          this.admission.resources.bytes(
            'presentation-ready-video',
            size.width * size.height * 4 * READY_VIDEO_RESERVED_SURFACES
          ),
      });
    } catch {
      // The decoded range remains available to the regular Canvas queue.
    }
  }

  private warmRenderedRange(description: Description, idle = false) {
    const { input, cut } = this.latest();
    const binding = input.cut;
    const source = binding?.renderedRange;
    if (
      !this.rollout.readyImages ||
      !source ||
      !binding ||
      this.front?.outputKind !== 'gpu-surface' ||
      this.playing ||
      input.playing ||
      input.preparingPlayback ||
      this.interacting ||
      input.assetsPending ||
      input.recordingHistory ||
      this.rendererPreference !== 'gpu' ||
      this.contextLost
    ) {
      this.cancelIdleRangePreparation();
      return;
    }
    const { width, height } = description.dimensions.backing;
    if (
      this.rollout.preparedScene &&
      width * height > this.liveEffectPixelBudget(description.fps)
    ) {
      // Do not speculate on more pixels than the live renderer will need. An already
      // completed compatible range is still useful and has no remaining preparation cost.
      if (this.renderedRange && !this.renderedRange.ready) this.releaseRenderedRange();
      else this.cancelIdleRangePreparation();
      return;
    }
    const plan = planReviewFixedRangeUse({
      scene: description.scene,
      cuts: cut.plans,
      rasterPreset: input.preferences.rasterPreset,
      pausedResultTime: input.pausedResultTime,
      interactiveCamera: !!description.cameraTransform,
    });
    if (!plan) {
      this.cancelIdleRangePreparation();
      return;
    }
    const fps = description.fps ?? 30;
    const { start, frames } = reviewTransitionFrameSpan(plan.transition, fps);
    if (frames < 1 || start < 0) return;
    const end = start + frames / fps;
    if (this.renderedRange?.start === start && this.renderedRange.end === end) return;
    if (this.rollout.preparedScene && !idle) {
      const time = input.pausedResultTime;
      const pending = this.idleRangePreparation;
      if (
        pending?.description === description &&
        pending.time === time &&
        pending.source === source
      )
        return;
      this.releaseRenderedRange();
      const timer = setTimeout(() => {
        this.idleRangePreparation = undefined;
        const latest = this.latest().input;
        if (
          this.current === description &&
          latest.pausedResultTime === time &&
          latest.cut?.renderedRange === source
        )
          this.warmRenderedRange(description, true);
      }, IDLE_RANGE_PREPARATION_MS);
      this.idleRangePreparation = { description, time, source, timer };
      return;
    }
    const resultEnd = supportsReviewReadyVideo()
      ? (
          binding.readTimeMap?.()?.segments ?? buildReviewTimeMap(binding.duration, binding.edits)
        ).at(-1)?.resultEnd
      : undefined;
    const handoffFrames =
      resultEnd === undefined
        ? 0
        : Math.max(
            0,
            Math.min(
              MAX_PREVIEW_RANGE_HANDOFF_FRAMES,
              Math.ceil((resultEnd - end) * fps - 0.000001)
            )
          );
    this.releaseRenderedRange();
    const owner: PreparedRangeOwner = {
      file: binding.file,
      revision: source.revision,
      mapRevision: binding.readTimeMap?.()?.mapRevision,
      description,
      controller: new AbortController(),
      start,
      end,
      pending: true,
    };
    this.renderedRange = owner;
    const request = {
      start,
      frames,
      fps,
      dimensions: description.dimensions,
      ...(handoffFrames ? { handoffFrames } : {}),
    };
    const signal = owner.controller.signal;
    const prepare = () =>
      source
        .prepare(request, signal, () => this.waitForRangeRenderTurn(owner, source.playback))
        .then((ready) => {
          if (this.renderedRange === owner && !signal.aborted && ready) {
            owner.ready = ready;
            this.attachReadyVideo(owner);
          } else ready?.dispose();
        })
        .catch(() => undefined)
        .finally(() => {
          owner.pending = false;
        });
    if (!this.rollout.preparedScene) {
      void prepare();
      return;
    }
    const paused = input.pausedResultTime;
    const next = reviewPlaybackFrameAtOrAfter(paused, fps);
    const firstUse =
      plan.firstUse > paused
        ? plan.firstUse
        : Math.max(start, next > paused ? next : (Math.round(next * fps) + 1) / fps);
    let started = false;
    this.preparation.offer({
      key: owner,
      scope: owner,
      signal,
      firstUse,
      rendersPixels: true,
      tryStart: () => {
        const latest = this.latest().input;
        if (
          firstUse >= end ||
          this.renderedRange !== owner ||
          this.current !== description ||
          latest.pausedResultTime !== paused ||
          latest.cut?.renderedRange !== source ||
          latest.playing ||
          latest.preparingPlayback
        )
          return false;
        started = true;
        return prepare();
      },
      release: () => {
        if (!started && this.renderedRange === owner) this.releaseRenderedRange();
      },
    });
  }

  private waitForRangeRenderTurn(
    owner: PreparedRangeOwner,
    playback: ReviewPreviewRangeSource['playback']
  ) {
    const busy = playback?.isBusy() ?? (this.playing || this.latest().input.preparingPlayback);
    if (owner.controller.signal.aborted || !busy) return;
    if (owner.renderTurn) return owner.renderTurn.promise;
    const { promise, resolve } = Promise.withResolvers<void>();
    let unsubscribe: (() => void) | undefined;
    const resume = () => {
      owner.renderTurn = undefined;
      unsubscribe?.();
      resolve();
    };
    owner.renderTurn = { promise, resume };
    unsubscribe = playback?.subscribe(() => {
      if (!playback.isBusy()) resume();
    });
    return promise;
  }

  private activeRenderedRange(description: Description | null) {
    const owner = this.renderedRange;
    if (
      owner?.ready &&
      description &&
      this.front?.outputKind === 'gpu-surface' &&
      this.playing &&
      !this.interacting &&
      this.matchesRenderedRange(owner, description)
    )
      return owner;
  }

  private renderedRangeAt(time: number, description = this.current) {
    const owner = this.activeRenderedRange(description);
    if (owner?.ready?.hasFrame(time)) return owner;
  }

  private async captureRenderedRange(
    owner: PreparedRangeOwner,
    prepared: Prepared,
    description: Description,
    resultTime: number,
    sourceTime: number,
    signal: AbortSignal
  ) {
    const front = this.front;
    const generation = this.sequence;
    if (!front || !owner.ready) return;
    let image: ImageBitmap | undefined;
    try {
      image = await owner.ready.read(resultTime, signal);
      signal.throwIfAborted();
      if (this.activeRenderedRange(this.current) !== owner) throw new ReviewObsoletePresentation();
      if (!image) return;
      const scene = resolveReviewPreviewSceneAtTime(description.scene, resultTime);
      const geometry = reviewPresentedGeometry(scene, description.dimensions, resultTime);
      this.resultTime = resultTime;
      const staged = this.admission.stageReadyImage(description.dimensions.backing, image);
      image = undefined;
      const output = {
        ...staged,
        canvas: front.canvas,
        outputKind: 'gpu-surface',
        bufferedPlayback: true,
        canStageAdditionalFrames: true,
        retainedProviderBytes: () => 0,
        isRetiredProvider: () => false,
        generation,
        sceneGeneration: prepared.generation,
        sourceTime,
        resultTime,
        representedMediaTime: null,
        cameraMediaTime: null,
        cameraGeneration: null,
        captionConflicts: prepared.captionConflicts,
        renderer: front.renderer,
        geometry: { ...geometry, generation, sceneGeneration: prepared.generation },
      } satisfies PresentedFrame;
      let transferred = false;
      return {
        value: {
          rangeOwner: owner,
          rangeOutput: output,
          transfer() {
            transferred = true;
          },
        } satisfies CapturedRangeFrame,
        release() {
          if (!transferred) output.release();
        },
      };
    } catch (error) {
      if (signal.aborted || error instanceof ReviewObsoletePresentation) throw error;
      if (this.renderedRange !== owner) throw new ReviewObsoletePresentation();
      this.releaseRenderedRange();
    } finally {
      image?.close();
    }
  }

  private render = async (
    prepared: Prepared,
    frame: CapturedFrame,
    request: {
      scene: Description;
      deadlineSlots?: 3 | 4;
      performanceObserver?: PreviewPerformanceObserver;
    },
    signal: AbortSignal,
    retainCapture?: () => () => void
  ) => {
    const position = this.requestPlans.get(request)?.position;
    if ('rangeOutput' in frame) {
      signal.throwIfAborted();
      const result = this.completePresentation(
        prepared,
        frame.rangeOutput,
        frame.rangeOwner,
        position
      );
      frame.transfer();
      return result;
    }
    const boundary = this.upcomingGpuBoundary(frame, retainCapture);
    const beforePresentationDraw = this.beforePresentationDraw(request, boundary?.releaseClaim);
    const preferences = this.latest().input.preferences;
    const effectPixelLimit = this.effectPixelLimit(frame.fps);
    const boundaryPlan = this.boundaryPlan;
    const transitionPrograms =
      !this.rollout.preparedScene &&
      this.playing &&
      boundaryPlan &&
      (!position || position.mapRevision === boundaryPlan.mapRevision)
        ? upcomingReviewCutPrograms(
            boundaryPlan.transitions,
            frame.resultTime + 2 / (frame.fps ?? 30),
            frame.resultTime + REVIEW_GPU_PROGRAM_PREPARATION_LEAD
          )
        : undefined;
    const annotationCutInputs =
      this.playing &&
      !this.interacting &&
      this.rollout.preparedScene &&
      boundaryPlan &&
      (!position || position.mapRevision === boundaryPlan.mapRevision) &&
      this.current?.scene.annotationEffects?.lane.enabled
        ? upcomingReviewCutAnnotationInputs(
            boundaryPlan.transitions,
            frame.resultTime,
            ANNOTATION_PREPARATION_LEAD
          )
        : undefined;
    const scenePreparation =
      this.current === request.scene && !signal.aborted
        ? this.scenePreparationInterest(request.scene, !this.interacting)
        : undefined;
    const presentationFrame = {
      ...frame,
      playback: this.playing || this.priming,
      ...(request.performanceObserver ? { performanceObserver: request.performanceObserver } : {}),
      ...(this.playing ? { preparationSignal: this.preparationInterest() } : {}),
      ...(scenePreparation
        ? {
            scenePreparationSignal: scenePreparation.controller.signal,
            annotationModelSamples: scenePreparation.modelSamples,
            sceneResources: scenePreparation.resources,
          }
        : {}),
      ...(transitionPrograms?.length ? { transitionPrograms } : {}),
      effectPixelLimit,
      ...(effectPixelLimit
        ? {
            readEffectPlaybackPressure: () => {
              const resultTime = this.latest().input.readPosition?.().resultTime;
              if (this.playing && resultTime != null)
                return {
                  resultTime,
                  readyFrames: this.scheduler.readyFrameCount(),
                  ...(this.cadenceExperiment ? { holdAdaptation: true } : {}),
                };
            },
          }
        : {}),
      pausedAtPlaybackQuality:
        !this.playing && !this.priming && preferences.pausedQuality === 'same',
      ...(this.decodedSourceFrames.has(frame) &&
      (!frame.camera || this.cameraSource?.canOverlapCapture)
        ? { hasDecodedInputs: true as const }
        : {}),
      ...(request.deadlineSlots ? { deadlineSlots: request.deadlineSlots } : {}),
      ...(boundary ? { boundary: boundary.value } : {}),
      ...(annotationCutInputs && boundaryPlan
        ? { annotationCutInputs: { ...annotationCutInputs, mapRevision: boundaryPlan.mapRevision } }
        : {}),
      ...(beforePresentationDraw ? { beforePresentationDraw } : {}),
    };
    if (!signal.aborted && !this.disposed) {
      this.prepareUpcomingCutSides(request.scene, presentationFrame);
    }
    const renderLive = () =>
      this.renderer.renderPresentation(prepared, presentationFrame, signal, (size, backend) => {
        const host = this.latest().input.host.current;
        if (!host || this.disposed) throw new PendingPresentation();
        const resources = this.admission.resources;
        const directWebGpu = this.directWebGpuPresentation;
        const deferImage =
          !directWebGpu &&
          this.rollout.readyImages &&
          reviewPreviewReadyFrameCapacity(size, 'image') !== undefined;
        const output = deferImage
          ? resources.deferredPresentationCanvas(size, backend)
          : resources.presentationCanvas(size, backend, { offscreen: !directWebGpu });
        try {
          if (directWebGpu) {
            host.dataset['previewGpuSync'] = 'direct';
            output.canvas.dataset['previewGpuSync'] = 'direct';
          }
          if (!output.publishImage && output.canvas.parentElement !== host) {
            this.attachCanvas(host, output.canvas);
          }
          return output;
        } catch (error) {
          output.release();
          throw error;
        }
      });
    const trackGpuAdmission =
      this.playing &&
      !this.interacting &&
      !this.priming &&
      request.scene.renderer !== 'legacy' &&
      this.rendererPreference === 'gpu';
    const admissionGeneration = this.gpuAdmissionGeneration;
    const startedInProbe = this.gpuAdmissionMode === 'probing';
    let gpuRenderEntry: { concurrent: boolean } | undefined;
    let renderStartedAt = 0;
    if (trackGpuAdmission) {
      gpuRenderEntry = { concurrent: false };
      if (this.activeGpuRenders.size > 0) {
        gpuRenderEntry.concurrent = true;
        for (const other of this.activeGpuRenders) other.concurrent = true;
      }
      this.activeGpuRenders.add(gpuRenderEntry);
      renderStartedAt = performance.now();
    }
    const completed = await reviewExportPhase(signal, 'compose', renderLive).finally(() => {
      if (gpuRenderEntry) this.activeGpuRenders.delete(gpuRenderEntry);
      boundary?.release?.();
    });
    if (
      gpuRenderEntry &&
      !signal.aborted &&
      completed.outputKind === 'gpu-surface' &&
      completed.renderer?.backend === 'gpu'
    ) {
      const finishedAt = performance.now();
      this.observeGpuAdmissionCompletion({
        admissionGeneration,
        description: request.scene,
        position,
        startedInProbe,
        concurrent: gpuRenderEntry.concurrent,
        startedAt: renderStartedAt,
        durationMs: Math.max(0, finishedAt - renderStartedAt),
        finishedAt,
        readyFrames: this.scheduler.readyFrameCount(),
      });
    }
    const source = this.decodedSourceFrames.has(frame) ? 'decoded' : 'compatibility';
    return this.completePresentation(prepared, completed, source, position);
  };

  private completePresentation(
    prepared: Prepared,
    completed: PresentedFrame,
    source: Publication['source'],
    position: Position | undefined
  ) {
    let transferred = false;
    return {
      value: {
        completed,
        watermarkBounds: prepared.watermarkBounds,
        position,
        source,
        retain() {
          transferred = true;
        },
      },
      release() {
        if (!transferred) completed.release();
      },
    };
  }

  private attachCanvas(host: HTMLDivElement, canvas: HTMLCanvasElement) {
    canvas.className = 'pointer-events-none absolute inset-0 h-full w-full';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.opacity = '0';
    canvas.style.willChange = 'opacity';
    canvas.style.backgroundColor = '#000';
    host.appendChild(canvas);
  }

  private publishCanvas(host: HTMLDivElement, value: Publication) {
    const completed = value.completed;
    const publishImage =
      completed.outputKind === 'gpu-surface' ? completed.publishImage : undefined;
    const finishPublished =
      completed.outputKind === 'gpu-surface' ? completed.beginPublish?.() : undefined;
    let published = false;
    try {
      const previous = this.front;
      const canvas = publishImage?.(previous?.canvas) ?? completed.canvas;
      const attach = canvas.parentElement !== host;
      if (attach) this.attachCanvas(host, canvas);
      if (attach || previous?.canvas !== canvas) {
        canvas.style.opacity = '1';
        canvas.dataset['previewFront'] = 'true';
      }
      if (previous && previous.canvas !== canvas) {
        previous.canvas.style.opacity = '0';
        previous.canvas.dataset['previewFront'] = 'false';
      }
      // The deadline queue can retain one output beyond the two ordinary WebGPU requests.
      const ordinaryHidden = this.rendererPreference === 'gpu' ? 2 : 1;
      const maximumHidden =
        this.maximumQueuedFrames() ?? this.fillPlaybackDeadlines() ?? ordinaryHidden;
      let hidden = 0;
      for (const child of [...host.children])
        if (
          child !== canvas &&
          child !== this.renderedRange?.video?.element &&
          (!(child instanceof HTMLCanvasElement) ||
            child.width !== canvas.width ||
            child.height !== canvas.height ||
            hidden++ >= maximumHidden)
        )
          child.remove();
      this.front = publishImage ? { ...completed, canvas } : completed;
      this.gpuRecoveryPending = value.completed.renderer?.fallback === 'device-failed';
      value.retain();
      published = true;
      finishPublished?.('completed');
      previous?.release();
    } catch (error) {
      if (!published) finishPublished?.('failed');
      throw error;
    }
  }

  private publish(
    value: Publication,
    description: Description,
    fromPreviousScene = false,
    displayTime?: number
  ) {
    const gpuSurface =
      value.completed.outputKind === 'gpu-surface' && value.completed.renderer?.backend === 'gpu';
    if (fromPreviousScene && (value.source !== 'decoded' || !gpuSurface)) return false as const;
    if (
      typeof value.source !== 'string' &&
      (!this.playing || !this.current || !this.matchesRenderedRange(value.source, this.current))
    )
      return false as const;
    const position = this.latest().input.readPosition?.();
    if (
      value.position &&
      (!position ||
        value.position.epoch !== position.epoch ||
        value.position.mapRevision !== position.mapRevision)
    )
      throw new PendingPresentation();
    if (
      this.playing &&
      this.rendererPreference === 'gpu' &&
      value.position?.source &&
      !this.matchesPublicationInterval(value.position, position, displayTime)
    )
      return false as const;
    const host = this.latest().input.host.current;
    if (!host) throw new PendingPresentation();
    this.publishCanvas(host, value);
    this.frontDescription = description;
    const range = this.renderedRange;
    if (range?.video)
      range.video.publish(value.completed.resultTime, this.readReadyVideoClock(range, position));
    if (this.current) this.warmRenderedRange(this.current);
    this.waiting = false;
    if (!gpuSurface && this.preparedSource?.retainedAcrossRefresh)
      this.releasePreparedSource('drain');
    if (this.diagnosed) {
      this.diagnostics = createReviewExportDiagnostics({ destination: 'preview', route: 'render' });
      this.diagnosed = false;
    }
    const input = this.latest().input;
    if (
      input.onDecodedSurfaceOwnership &&
      !this.disposed &&
      this.playing &&
      input.playing &&
      this.rendererPreference === 'gpu' &&
      this.sourceReady &&
      !this.sourceUnsupported &&
      !this.contextLost &&
      value.source !== 'compatibility' &&
      gpuSurface &&
      this.cameraAllowsDecodedSurface() &&
      value.position?.source != null
    )
      this.reportDecodedSurface(value.position);
    else this.reportDecodedSurface(null);
    const cadenceRequested = input.preferences.showFrameRate || input.onStatistics !== undefined;
    if (this.playing && this.performanceDiagnostics?.active()) {
      const { completed, source } = value;
      this.performanceDiagnostics.publish({
        ...(completed.renderer
          ? {
              backend: completed.renderer.backend,
              fallback: completed.renderer.fallback ?? null,
            }
          : {}),
        route: typeof source === 'string' ? source : 'retained-range',
        width: completed.canvas.width,
        height: completed.canvas.height,
        acceptedResultTime: completed.resultTime,
        acceptedSourceTime: completed.sourceTime,
        gpuAdmissionMode: this.gpuAdmissionMode,
      });
    }
    if (this.playing && cadenceRequested) this.publications.push(performance.now());
    if (!cadenceRequested) this.publications.length = 0;
    while (this.publications.length > 2 && this.publications[0]! < performance.now() - 1000)
      this.publications.shift();
    this.reportClock(this.playing && value.completed.geometry != null);
    const publishedGeometry = value.completed.geometry;
    const publishedGeneration = this.descriptionGenerations.get(description) ?? this.sequence;
    const isCurrentScene = !fromPreviousScene && description === this.current;
    const reportedGeometry = publishedGeometry
      ? {
          ...publishedGeometry,
          generation: publishedGeneration,
          ...(isCurrentScene ? { sceneGeneration: publishedGeneration } : {}),
        }
      : null;
    this.latest().input.onGeometry?.(
      reportedGeometry,
      value.completed.sourceTime,
      this.sourceIdentity
    );
    this.reportBounds(value.watermarkBounds);
    this.status('ready', description);
  }

  private onError = (error: unknown) => {
    this.waiting = error instanceof PendingPresentation;
    if (this.priming && !this.waiting) this.finishVisualStart(error);
    else if (this.priming && this.sourceUnsupported) this.visualStart?.cancel();
    this.renderedRange?.video?.advance(undefined);
    this.reportDecodedSurface(null);
    this.reportClock(false);
    if (!this.waiting) {
      this.resetBoundaryPreparation();
      this.resetScenePreparation();
      this.cancelFixedCutPreparation();
      this.releasePreparedSource();
      this.reportFailureContext(error);
      this.diagnostics.reportFailure(error);
      this.diagnosed = true;
    }
    this.status(this.waiting ? 'pending' : 'failed');
    if (error instanceof PendingPresentation && error.retryAfterCapture) this.ready();
  };

  private reportFailureContext(error: unknown) {
    if (!import.meta.env.DEV || globalThis.__SNIPTALE_RELEASE_BUILD__ === true || this.diagnosed)
      return;
    try {
      const position = this.latest().input.readPosition?.();
      const finite = (value: number | undefined) =>
        value !== undefined && Number.isFinite(value) ? value : null;
      logger.warn('Presentation failed.', {
        ...previewFailureCategory(error),
        renderer: this.rendererPreference,
        sourceTime: finite(this.clockSample?.sourceTime ?? this.current?.sourceTime),
        resultTime: finite(this.resultTime),
        epoch: finite(position?.epoch),
        mapRevision: finite(position?.mapRevision),
        nativeTime: finite(this.video?.currentTime),
        nativeDuration: finite(this.video?.duration),
        nativeReadyState: this.video?.readyState ?? null,
        nativeSeeking: this.video?.seeking ?? null,
        nativePaused: this.video?.paused ?? null,
        frameWidth: finite(this.front?.canvas.width),
        frameHeight: finite(this.front?.canvas.height),
      });
    } catch {
      // Advisory diagnostics must not replace the presentation failure.
    }
  }

  private invalidatePlaybackQueue() {
    // The last planned deadline belonged to a cancelled frame, even on a same-epoch seek.
    this.deadlineSample = null;
    this.stopCadenceExperiment('invalidated');
    this.resetGpuAdmissionProbe('invalidate');
    this.scheduler.invalidate();
  }

  readonly ready = () => {
    if (!this.disposed && this.waiting) {
      this.waiting = false;
      this.reportClock(this.playing && !this.contextLost);
      this.invalidatePlaybackQueue();
    }
  };

  private isFreezeEntryNativeSeek(position: Position) {
    const plan = this.boundaryPlan;
    const resultTime = position.resultTime;
    const nativeTime = this.video?.currentTime;
    if (
      !plan ||
      plan.mapRevision !== position.mapRevision ||
      resultTime === null ||
      !Number.isFinite(resultTime) ||
      nativeTime === undefined ||
      !Number.isFinite(nativeTime)
    )
      return false;
    return plan.segments.some((segment, index) => {
      if (segment.kind !== 'freeze') return false;
      const { frameTime, frameDuration, resultStart, resultEnd } = segment;
      if (frameTime === undefined || frameDuration === undefined) return false;
      if (
        ![frameTime, frameDuration, resultStart, resultEnd].every(Number.isFinite) ||
        frameTime < 0 ||
        frameDuration <= 0 ||
        resultEnd <= resultStart
      )
        return false;
      if (Math.abs(nativeTime - frameTime) > SOURCE_TIMESTAMP_TOLERANCE || resultTime >= resultEnd)
        return false;
      if (resultTime >= resultStart - frameDuration) return true;
      // The audio output clock can trail the native pause. Keep an already planned hold
      // only across its continuous incoming edge. Publication still follows the output clock.
      const queued = this.deadlineSample;
      const previous = plan.segments[index - 1];
      return (
        previous !== undefined &&
        position.source?.segmentId === `video:${index - 1}` &&
        resultTime >= previous.resultStart &&
        plan.spans.get(previous) === plan.spans.get(segment) &&
        queued?.epoch === position.epoch &&
        queued.mapRevision === position.mapRevision &&
        queued.source?.kind === 'freeze' &&
        queued.source.segmentId === `freeze:${segment.freezeId}` &&
        queued.source.mediaTime === frameTime
      );
    });
  }

  private seeking = () => {
    const input = this.latest().input;
    const position = input.readPosition?.();
    const captured = this.playing ? this.clockSample?.position : this.pausedPosition;
    // The paused scheduler uses the accepted position even when the native seek precedes its first tick.
    const pausedAtRequestedSource =
      !this.playing &&
      !input.playing &&
      position?.source?.kind === 'video' &&
      captured?.source?.kind === 'video' &&
      captured.resultTime === input.pausedResultTime &&
      captured.source.sourceTime === this.current?.sourceTime &&
      !!position.media &&
      captured.media?.sourceId === position.media.sourceId &&
      captured.resultTime === position.resultTime &&
      captured.source.segmentId === position.source.segmentId &&
      captured.source.mediaTime === position.source.mediaTime &&
      !!this.video &&
      Math.abs(this.video.currentTime - position.source.mediaTime) <= SOURCE_TIMESTAMP_TOLERANCE;
    if (
      this.rendererPreference === 'gpu' &&
      this.sourceReady &&
      !this.sourceUnsupported &&
      position?.source &&
      captured?.epoch === position.epoch &&
      captured.mapRevision === position.mapRevision &&
      (pausedAtRequestedSource ||
        (this.playing &&
          (!this.video?.paused || (input.playing && this.isFreezeEntryNativeSeek(position)))))
    )
      return;
    if (
      this.preparedSource &&
      (!position || !this.matchesPreparation(this.preparedSource, position))
    )
      this.releasePreparedSource();
    this.sourceDiscontinuity = true;
    this.renderer.cancelWarmAnnotations?.();
    this.cancelFixedCutPreparation();
    this.resetBoundaryPreparation();
    this.publications.length = 0;
    this.waiting = true;
    this.reportDecodedSurface(null);
    this.reportClock(false);
    this.invalidatePlaybackQueue();
    this.status('pending');
  };

  private connectSources() {
    for (const event of ['loadedmetadata', 'loadeddata', 'seeked', 'timeupdate'])
      this.video?.addEventListener(event, this.ready);
    this.video?.addEventListener('seeking', this.seeking);
    this.connectCamera();
  }

  private connectCamera() {
    const webcam = this.latest().input.webcam;
    if (!this.video || !webcam) return;
    this.cameraSource = createReviewWebcamPreviewSource(
      this.video,
      webcam.settings.assetId,
      () => this.latest().input.webcam!.settings,
      {
        evidenceChanged: () => {
          if (this.disposed) return;
          this.cameraEvidence++;
          if (!this.cameraAllowsDecodedSurface()) this.reportDecodedSurface(null);
          this.ready();
        },
        ready: (visible) => {
          if (this.disposed) return;
          if (this.cameraState.ready !== visible) {
            this.cameraState = { ...this.cameraState, ready: visible };
            this.reportCamera(this.cameraState);
          }
          this.ready();
        },
        loaded: (duration) => {
          if (this.disposed) return;
          this.cameraState = { ...this.cameraState, phase: 'ready', duration };
          this.reportCamera(this.cameraState);
          this.latest().input.webcam?.onResourceReady?.();
          this.ready();
        },
        failed: () => {
          if (this.disposed) return;
          this.reportDecodedSurface(null);
          this.cameraState = { phase: 'failed', duration: 0, ready: false };
          this.reportCamera(this.cameraState);
          this.invalidatePlaybackQueue();
        },
      }
    );
  }

  retainEndpoints(bytes: readonly [number, number]) {
    if (this.disposed) throw new Error('Preview endpoint admission unavailable');
    return this.admission.retainEndpoints(bytes);
  }

  moveAnnotation(instance: ReviewAnnotationEffect): boolean {
    const input = this.latest().input;
    const baseline = this.movementBase ?? this.current;
    if (
      this.disposed ||
      this.playing ||
      input.playing ||
      this.rendererPreference !== 'gpu' ||
      !input.annotationGesture ||
      input.annotationGesture.id !== instance.id ||
      !baseline?.interactionKey ||
      this.contextLost
    )
      return false;
    const annotations = baseline.scene.annotationEffects;
    if (!annotations?.lane.instances.some((entry) => entry.id === instance.id)) return false;
    this.movementBase = baseline;
    this.movementInstance = instance;
    const scene = {
      ...baseline.scene,
      annotationEffects: {
        ...annotations,
        lane: {
          ...annotations.lane,
          instances: annotations.lane.instances.map((entry) =>
            entry.id === instance.id ? instance : entry
          ),
        },
      },
    };
    this.update(
      { ...baseline, scene, annotationMove: { baseline: baseline.scene, instance } },
      this.requestGeneration + 1,
      true
    );
    return true;
  }

  endAnnotationMovement() {
    if (!this.movementBase) return;
    this.movementBase = null;
    this.movementInstance = null;
    this.invalidatePlaybackQueue();
  }

  update(description: Description, generation: number, interacting: boolean, active = true) {
    const previousDescription = this.current;
    const previousGeneration = this.sequence;
    const previousPlaying = this.playing;
    const previousInteracting = this.interacting;
    const previousActive = this.statusDescription !== null;
    const previousPriming = this.priming;
    let rendererRecovered = false;
    let retainedPreparedSource = false;
    let releasedPreparedSource = false;
    let releasedRenderedRange = false;
    const starting = this.latest().input.playing && previousPriming && this.current === description;
    if (starting) generation = this.sequence;
    else {
      this.requestGeneration = Math.max(this.requestGeneration + 1, generation);
      generation = this.requestGeneration;
    }
    this.descriptionGenerations.set(description, generation);
    interacting = interacting || !!this.latest().input.annotationGesture;
    if (!description.annotationMove) {
      const baseline = this.movementBase,
        instance = this.movementInstance;
      const input = this.latest().input;
      if (
        active &&
        baseline &&
        instance &&
        input.annotationGesture?.id === instance.id &&
        canCoalescePresentationInteraction(baseline, description) &&
        description.scene.annotationEffects
      ) {
        const annotations = description.scene.annotationEffects;
        description = {
          ...description,
          scene: {
            ...description.scene,
            annotationEffects: {
              ...annotations,
              lane: {
                ...annotations.lane,
                instances: annotations.lane.instances.map((entry) =>
                  entry.id === instance.id ? instance : entry
                ),
              },
            },
          },
          annotationMove: { baseline: baseline.scene, instance },
        };
        this.descriptionGenerations.set(description, generation);
      } else {
        this.movementBase = null;
        this.movementInstance = null;
      }
    }
    const input = this.latest().input;
    const preparingPlayback = !input.playing && !!input.preparingPlayback;
    const inspectorDeferral = !input.playing && !!input.deferFrames;
    this.priming =
      active && preparingPlayback && !!this.visualStart && !interacting && !inspectorDeferral;
    const deferFrames = (preparingPlayback && !this.priming) || inspectorDeferral;
    const coalescing =
      active &&
      !deferFrames &&
      !this.playing &&
      !input.playing &&
      !previousPriming &&
      !this.priming &&
      interacting &&
      this.interacting &&
      !!this.current &&
      canCoalescePresentationInteraction(this.current, description);
    this.scenePreparationInterest(description, active && !interacting && !inspectorDeferral);
    this.pausedPosition =
      active && !input.playing && !deferFrames ? input.readPosition?.() : undefined;
    const adopted = this.scheduler.update({
      scene: description,
      generation: String(generation),
      visible: active && !deferFrames,
      playing: input.playing || this.priming,
      priming: this.priming,
      interacting,
      // A paused graphic follows the display clock, independent of the playback FPS cap.
      frameRate:
        description.graphicsBase || input.preferences.frameRate === 'current'
          ? null
          : Number(input.preferences.frameRate),
      detailedPaused: input.preferences.pausedQuality === 'detailed',
      pausedTime: input.pausedResultTime,
    });
    if (
      active &&
      input.playing &&
      !this.playing &&
      this.gpuRecoveryPending &&
      (description.renderer ?? 'gpu') === 'gpu' &&
      this.rendererPreference === 'gpu'
    ) {
      // The Play transition has invalidated unfinished frames. Keep the compatible front until publication.
      rendererRecovered = true;
      this.renderer.dispose();
      this.installRenderer();
    }
    if (this.current !== description || this.sequence !== generation || !active || !input.playing) {
      if (active && input.playing && !interacting)
        this.renderer.cancelWarmAnnotations?.({ preserveCutInputs: true });
      else this.renderer.cancelWarmAnnotations?.();
      this.cancelFixedCutPreparation();
      if (!adopted) this.resetBoundaryPreparation();
    }
    const nextPlaying = active && input.playing;
    if (
      this.playing !== nextPlaying ||
      this.interacting !== interacting ||
      !active ||
      (!adopted && !coalescing && (this.current !== description || this.sequence !== generation))
    ) {
      this.resetGpuAdmissionProbe('update');
      if (!nextPlaying || this.interacting !== interacting || !active) {
        this.stopCadenceExperiment('playback-ended');
      } else if (
        !adopted &&
        !coalescing &&
        (this.current !== description || this.sequence !== generation)
      ) {
        this.stopCadenceExperiment('scene-changed');
      }
    }
    if (!nextPlaying) this.cadenceExperimentCompletedRun = undefined;
    if (!coalescing && !adopted) {
      if (this.current !== description) {
        if (this.retainReadyPreparedSource(description, input, active, interacting))
          retainedPreparedSource = true;
        else {
          if (this.preparedSources.length > 0) releasedPreparedSource = true;
          this.releasePreparedSource();
        }
        this.boundaryPlan = null;
        this.deadlineSample = null;
      }
      this.current = description;
      this.sequence = generation;
    }
    this.statusDescription = active ? description : null;
    this.interacting = interacting;
    if (this.playing !== input.playing || !active) this.publications.length = 0;
    this.playing = active && input.playing;
    if (
      !this.priming &&
      this.visualStart &&
      (!preparingPlayback || !active || interacting || inspectorDeferral)
    )
      this.finishVisualStart();
    if (!active || this.playing || this.priming || interacting || deferFrames)
      this.cancelIdleRangePreparation();
    const range = this.renderedRange;
    if (
      range &&
      (!active ||
        interacting ||
        inspectorDeferral ||
        input.assetsPending ||
        this.contextLost ||
        (this.rollout.preparedScene && (this.playing || preparingPlayback) && !range.ready) ||
        !this.matchesRenderedRange(range, description))
    ) {
      releasedRenderedRange = true;
      this.releaseRenderedRange();
    }
    if (!this.playing && !preparingPlayback && !input.cut?.renderedRange?.playback)
      this.renderedRange?.renderTurn?.resume();
    if (active && !deferFrames && !this.priming) this.warmRenderedRange(description);
    const videoRange = this.renderedRange;
    if (videoRange?.video)
      videoRange.video.advance(this.readReadyVideoClock(videoRange, input.readPosition?.()));
    if (!this.playing) {
      this.resetBoundaryPreparation();
      this.deadlineSample = null;
    }
    const position = this.preparedSource && input.readPosition?.();
    if (
      this.preparedSource &&
      (!this.playing ||
        this.contextLost ||
        (description.renderer ?? 'gpu') !== 'gpu' ||
        !position ||
        !this.matchesPreparation(this.preparedSource, position))
    ) {
      releasedPreparedSource = true;
      this.releasePreparedSource();
    }
    if (
      !active ||
      !this.playing ||
      (description.renderer ?? 'gpu') !== 'gpu' ||
      this.rendererPreference !== 'gpu' ||
      !this.cameraAllowsDecodedSurface(description.scene) ||
      !this.sourceReady ||
      this.sourceUnsupported ||
      this.contextLost
    )
      this.reportDecodedSurface(null);
    this.reportClock(this.playing && !this.waiting && !this.diagnosed && !this.contextLost);
    if (!active) {
      this.clearFront();
      this.disposeCursorHistory();
      this.cancelSourceFrameCallback();
      this.cameraSource?.dispose();
      this.cameraSource = null;
      this.cameraState = { phase: 'loading', duration: 0, ready: false };
    } else if (!this.cameraSource) {
      this.connectCamera();
    }
    // The first draft may start on the exact paused picture already on screen.
    // Keep it ready until the first new pose is published, even if another sample is queued.
    const pausedGraphicBaseline =
      active &&
      interacting &&
      !deferFrames &&
      !previousPlaying &&
      !previousPriming &&
      !this.playing &&
      !!description.graphicsBase &&
      this.frontDescription?.scene === description.graphicsBase.scene;
    const compatibleCoalescedFront =
      (pausedGraphicBaseline || coalescing) &&
      !!this.front &&
      !!this.frontDescription &&
      !this.waiting &&
      !this.diagnosed &&
      !this.contextLost &&
      !input.assetsPending &&
      this.frontDescription.dimensions.backing.width === description.dimensions.backing.width &&
      this.frontDescription.dimensions.backing.height === description.dimensions.backing.height &&
      (pausedGraphicBaseline ||
        canCoalescePresentationInteraction(this.frontDescription, description));
    const recordingDiagnostics =
      !this.disposed && this.performanceDiagnostics?.readStatus() === 'recording';
    if (
      recordingDiagnostics &&
      (previousDescription !== description ||
        previousGeneration !== generation ||
        previousActive !== active ||
        previousPlaying !== this.playing ||
        previousInteracting !== this.interacting ||
        previousPriming !== this.priming)
    ) {
      const live = input.readPosition?.();
      const seekChanged =
        this.lastUpdateSeekRevision !== input.seekRevision ||
        (live !== undefined &&
          this.lastUpdateTransport !== undefined &&
          (this.lastUpdateTransport.epoch !== live.epoch ||
            this.lastUpdateTransport.mapRevision !== live.mapRevision)) ||
        (previousDescription !== null &&
          !Object.is(previousDescription.sourceTime, description.sourceTime));
      const changeKind = classifySceneInvalidation({
        previous: previousDescription,
        next: description,
        active,
        seekChanged,
        playbackChanged:
          previousPlaying !== this.playing ||
          previousInteracting !== this.interacting ||
          previousPriming !== this.priming,
      });
      this.performanceDiagnostics!.sceneInvalidation({
        changeKind,
        previousGeneration,
        generation,
        adopted: Boolean(adopted),
        coalescing,
        active,
        playing: this.playing,
        interacting: this.interacting,
        priming: this.priming,
        deferFrames,
        activeGpuRenders: this.activeGpuRenders.size,
        hasActiveGpuRenders: this.activeGpuRenders.size > 0,
        hasBackgroundWork:
          this.renderedRange !== undefined ||
          this.idleRangePreparation !== undefined ||
          this.cutSidePreparation !== undefined ||
          this.scenePreparation !== undefined ||
          this.boundaryPreparationLifetime !== undefined,
        hasPreparedSources: this.preparedSources.length > 0,
        preparedSourceCount: this.preparedSources.length,
        retainedPreparedSource,
        releasedPreparedSource,
        retiringSourceCount: this.retiringSources.size,
        hasRetiringSources: this.retiringSources.size > 0,
        hasRenderedRange: this.renderedRange !== undefined,
        releasedRenderedRange,
        rendererRecovered,
        ...(live?.resultTime != null ? { resultTime: live.resultTime } : {}),
        ...(live ? { epoch: live.epoch, mapRevision: live.mapRevision } : {}),
        ...(input.seekRevision !== undefined ? { seekRevision: input.seekRevision } : {}),
      });
      if (live) this.lastUpdateTransport = { epoch: live.epoch, mapRevision: live.mapRevision };
    }
    this.lastUpdateSeekRevision = input.seekRevision;
    this.syncCadenceExperimentDiagnostics();
    this.status(
      active
        ? ((deferFrames || adopted) && this.front) || compatibleCoalescedFront
          ? 'ready'
          : 'pending'
        : 'inactive',
      active ? description : null
    );
  }

  retry() {
    this.diagnostics = createReviewExportDiagnostics({ destination: 'preview', route: 'render' });
    this.diagnosed = false;
    this.cancelSourceFrameCallback();
    this.waiting = false;
    this.invalidatePlaybackQueue();
    this.disposeCursorHistory();
    this.renderer.dispose();
    this.resetSource();
    this.installRenderer();
    this.contextLost = false;
    this.reportClock(this.playing);
    this.status('pending');
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stopCadenceExperiment('disposed');
    this.clearCadenceExperimentHostMarker();
    this.resetGpuAdmissionProbe('dispose');
    this.statusDescription = null;
    this.finishVisualStart();
    this.releaseRenderedRange();
    this.reportDecodedSurface(null);
    this.reportClock(false);
    this.cancelSourceFrameCallback();
    this.scheduler.dispose();
    this.disposeCursorHistory();
    this.resetSource();
    for (const event of ['loadedmetadata', 'loadeddata', 'seeked', 'timeupdate'])
      this.video?.removeEventListener(event, this.ready);
    this.video?.removeEventListener('seeking', this.seeking);
    this.cameraSource?.dispose();
    this.clearFront();
    this.renderer.dispose();
    this.drawing?.dispose();
    this.admission.resources.dispose();
  }
}

function classifySceneInvalidation(args: {
  previous: Description | null;
  next: Description;
  active: boolean;
  seekChanged: boolean;
  playbackChanged: boolean;
}): PreviewSceneInvalidationKind {
  const { previous, next, active, seekChanged, playbackChanged } = args;
  if (!active) return 'inactive';
  if (!previous) return 'initial';
  if ((previous.renderer ?? 'gpu') !== (next.renderer ?? 'gpu')) return 'renderer';
  if (
    previous.dimensions.backing.width !== next.dimensions.backing.width ||
    previous.dimensions.backing.height !== next.dimensions.backing.height ||
    previous.dimensions.canonical.width !== next.dimensions.canonical.width ||
    previous.dimensions.canonical.height !== next.dimensions.canonical.height
  )
    return 'raster';
  if (
    previous.sceneKey &&
    next.sceneKey &&
    isRecordedCameraPathRefresh(previous.sceneKey, next.sceneKey)
  )
    return 'camera-refresh';
  const sameContent =
    previous.scene === next.scene ||
    (previous.sceneKey !== undefined &&
      next.sceneKey !== undefined &&
      sameReviewPreviewSceneKey(
        { ...previous.sceneKey, context: '' },
        { ...next.sceneKey, context: '' }
      ));
  if (!sameContent) return 'content';
  if (seekChanged) return 'seek';
  if (playbackChanged) return 'playback';
  return 'context';
}

function needsTransitionRecordedCursor(
  scene: Description['scene'],
  transition: Parameters<typeof captureReviewPreviewFrame>[0]['transition']
): boolean {
  if (
    !transition?.frames ||
    transition.blend.plan.scope === 'video' ||
    transition.blend.plan.type === 'fade-black'
  )
    return false;
  if (hasActiveReviewRecordedCursorOverlay(scene.cursorAppearance, scene.recordedCursor))
    return true;
  return (
    hasUsableRecordedCursorTrack(scene.recordedCursor) &&
    Boolean(
      scene.cursorMotions?.some(
        (motion) => motion.enabled && isQuickEditCursorMotionPathInherited(motion)
      )
    )
  );
}

function samePreviewSourceDemand(left: PreviewSourceDemand, right: PreviewSourceDemand): boolean {
  return (
    left.id === right.id &&
    left.url === right.url &&
    Object.is(left.time, right.time) &&
    Object.is(left.rangeStart, right.rangeStart) &&
    Object.is(left.rangeEnd, right.rangeEnd) &&
    left.holdEnd === right.holdEnd &&
    left.endpoint === right.endpoint &&
    left.holdSourceEnd === right.holdSourceEnd
  );
}

/** Strict render-value equality without numeric tolerances. */
function exactSameSpatialFrame(
  left: QuickEditCameraTransform['spatial'],
  right: QuickEditCameraTransform['spatial']
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    Object.is(left.perspective, right.perspective) &&
    Object.is(left.windowMotion, right.windowMotion) &&
    left.lockBackground === right.lockBackground &&
    left.rotation.length === right.rotation.length &&
    left.rotation.every((value, index) => Object.is(value, right.rotation[index])) &&
    left.focus.length === right.focus.length &&
    left.focus.every((entry, index) => {
      const other = right.focus[index];
      return (
        !!other &&
        Object.is(entry.weight, other.weight) &&
        entry.settings.enabled === other.settings.enabled &&
        entry.settings.mode === other.settings.mode &&
        Object.is(entry.settings.x, other.settings.x) &&
        Object.is(entry.settings.y, other.settings.y) &&
        Object.is(entry.settings.width, other.settings.width) &&
        Object.is(entry.settings.softness, other.settings.softness) &&
        Object.is(entry.settings.strength, other.settings.strength)
      );
    })
  );
}

function exactSameCameraTransform(
  left: QuickEditCameraTransform,
  right: QuickEditCameraTransform
): boolean {
  return (
    Object.is(left.scale, right.scale) &&
    Object.is(left.centerX, right.centerX) &&
    Object.is(left.centerY, right.centerY) &&
    exactSameSpatialFrame(left.spatial, right.spatial)
  );
}

function exactSameMotionBlurCameras(
  left: ReturnType<typeof quickEditMotionBlurCameras>,
  right: ReturnType<typeof quickEditMotionBlurCameras>
): boolean {
  return (
    left.length === right.length &&
    left.every((sample, index) => {
      const other = right[index];
      return (
        !!other &&
        Object.is(sample.alpha, other.alpha) &&
        exactSameCameraTransform(sample.camera, other.camera)
      );
    })
  );
}

function sameExactCameraPoseAtTime(
  previous: Description,
  next: Description,
  resultTime: number
): boolean {
  // A cursor-following magnifier also samples the path outside the camera transform.
  const previousPaths = previous.sceneKey?.camera.paths;
  const nextPaths = next.sceneKey?.camera.paths;
  if (
    next.scene.zoomRegions.some(
      (region, index) =>
        region.spotlight?.effect === 'magnify' &&
        (region.followCursor ?? region.cursorFocus?.path.mode === 'follow') &&
        previousPaths?.[index]?.path.segments !== nextPaths?.[index]?.path.segments
    )
  )
    return false;
  const canonicalPrevious = {
    ...resolveReviewPreviewSceneAtTime(previous.scene, resultTime),
    output: previous.dimensions.canonical,
  };
  const canonicalNext = {
    ...resolveReviewPreviewSceneAtTime(next.scene, resultTime),
    output: next.dimensions.canonical,
  };
  if (
    !exactSameCameraTransform(
      evaluateQuickEditCameraAtTime(previous.scene.zoomRegions, resultTime, canonicalPrevious),
      evaluateQuickEditCameraAtTime(next.scene.zoomRegions, resultTime, canonicalNext)
    )
  )
    return false;
  if (
    !exactSameMotionBlurCameras(
      quickEditMotionBlurCameras(previous.scene.zoomRegions, resultTime, canonicalPrevious),
      quickEditMotionBlurCameras(next.scene.zoomRegions, resultTime, canonicalNext)
    )
  )
    return false;
  if (
    previous.dimensions.backing.width !== previous.dimensions.canonical.width ||
    previous.dimensions.backing.height !== previous.dimensions.canonical.height
  ) {
    const backingPrevious = { ...previous.scene, output: previous.dimensions.backing };
    const backingNext = { ...next.scene, output: next.dimensions.backing };
    if (
      !exactSameCameraTransform(
        evaluateQuickEditCameraAtTime(previous.scene.zoomRegions, resultTime, backingPrevious),
        evaluateQuickEditCameraAtTime(next.scene.zoomRegions, resultTime, backingNext)
      )
    )
      return false;
  }
  return true;
}

/** Only closed cause codes and operation names can leave the presentation owner. */
function previewFailureCategory(error: unknown) {
  const messages = new Map([
    ['Preview source frame is unavailable.', 'source-unavailable'],
    ['Transition preview unavailable', 'transition-unavailable'],
    ['Camera preview unavailable', 'camera-unavailable'],
    ['Invalid presentation time', 'invalid-time'],
    ['Preview GPU context lost.', 'gpu-context-lost'],
    ['Effect runtime resource limit exceeded', 'resource-limit'],
    ['GPU preview overlap is unavailable.', 'gpu-overlap'],
    ['GPU preview already has a frame in flight.', 'gpu-capacity'],
    ['Preview frame is already admitted.', 'frame-capacity'],
    ['Preview scene is stale.', 'scene-stale'],
    ['Preview renderer is disposed.', 'renderer-disposed'],
    ['Preview output context is unavailable.', 'output-unavailable'],
    ['Preview spatial preparation is unavailable.', 'spatial-unavailable'],
    ['Invalid preview frame time.', 'invalid-frame-time'],
    ['Invalid preview dimensions.', 'invalid-dimensions'],
    ['Transition source timestamp is unavailable.', 'transition-timestamp'],
    ['Transition GPU pixels are unavailable.', 'transition-pixels'],
    ['GL transition settings are unavailable.', 'transition-settings'],
    ['Camera GPU pixels are unavailable.', 'camera-pixels'],
    ['Annotation GPU source is unavailable.', 'annotation-pixels'],
    ['Enhanced GPU source pixels are unavailable.', 'enhanced-source'],
    ['Export enhancement source timestamp is unavailable.', 'enhanced-timestamp'],
    ['Preview window projection is unavailable.', 'window-projection'],
    ['Preview projection is unavailable.', 'projection'],
    ['GPU preview queue failed.', 'gpu-queue'],
    ['GPU CSS filter resource budget exceeded.', 'gpu-filter-budget'],
    ['GPU content identity budget exceeded.', 'gpu-content-budget'],
    ['GPU content identity is unavailable.', 'gpu-content-identity'],
    ['GPU preview texture budget exceeded.', 'gpu-texture-budget'],
    ['GPU preview filter texture budget exceeded.', 'gpu-filter-texture-budget'],
    ['GPU preview cache key has conflicting sources.', 'gpu-cache-conflict'],
    ['GPU preview filter key has conflicting sources or contents.', 'gpu-filter-cache-conflict'],
    ['GPU CSS filter key has conflicting sources.', 'gpu-css-cache-conflict'],
    ['GPU presentation storage budget exceeded.', 'gpu-presentation-budget'],
    ['GPU presentation surface capacity exceeded.', 'gpu-surface-capacity'],
    ['GPU presentation surface already has a frame in flight.', 'gpu-surface-busy'],
    ['GPU presentation image is still pending.', 'gpu-image-pending'],
    ['GPU presentation backing size changed.', 'gpu-backing-changed'],
    ['GPU presentation destination was not acquired.', 'gpu-destination-missing'],
    ['GPU preview layer budget exceeded.', 'gpu-layer-budget'],
    ['GPU paint data budget exceeded.', 'gpu-paint-budget'],
    ['GPU source is not a raster.', 'gpu-source-kind'],
  ]);
  const causes: Error[] = [];
  for (let value = error; value instanceof Error && causes.length < 4; value = value.cause)
    causes.push(value);
  const reason =
    causes.map((cause) => messages.get(cause.message)).find(Boolean) ??
    (causes.some((cause) => cause.name === 'GpuPreviewValidationError')
      ? 'gpu-validation'
      : causes.some((cause) => cause.name === 'GpuPreviewDeviceError')
        ? 'gpu-device'
        : causes.some((cause) =>
              /^GPU (preview|presentation|source|paint|content|CSS)\b/.test(cause.message)
            )
          ? 'gpu-contract'
          : 'unclassified');
  const errorType =
    causes
      .map((cause) => cause.name)
      .find((name) =>
        [
          'TypeError',
          'RangeError',
          'EncodingError',
          'OperationError',
          'InvalidStateError',
          'NotSupportedError',
          'QuotaExceededError',
          'SecurityError',
          'EffectRuntimeResourceError',
          'GpuPreviewValidationError',
          'GpuPreviewDeviceError',
        ].includes(name)
      ) ?? 'Error';
  const operations = [
    'validatePreviewSourceDemands',
    'resolvePreviewSourceRequest',
    'resolvePreviewSourceOrdinaryTime',
    'PreviewSourceOwner.select',
    'PreviewSourceOwner.advance',
    'PreviewSourceOwner.restart',
    'captureDecodedReviewPreviewFrame',
    'capturePresentationCamera',
    'ManualPresentationSession.prepare',
    'ManualPresentationSession.capture',
    'ManualPresentationSession.render',
    'ManualPresentationSession.publish',
  ].filter((operation) => causes.some((cause) => cause.stack?.includes(operation)));
  const gpuOperations = [
    'copyExternalImageToTexture',
    'copyBufferToTexture',
    'copyTextureToTexture',
    'writeTexture',
    'createBindGroup',
    'setBindGroup',
    'setPipeline',
    'createTexture',
    'submit',
    'draw',
    'destroyed',
    'different device',
    'out of bounds',
    'incompatible',
    'VideoFrame',
  ].filter((operation) =>
    causes.some(
      (cause) =>
        cause.name === 'GpuPreviewValidationError' &&
        cause.message.toLowerCase().includes(operation.toLowerCase())
    )
  );
  const gpuDetails = [
    'geometry',
    'dimensions',
    'cache',
    'texture',
    'surface',
    'layer',
    'paint',
    'filter',
    'raster',
    'pipeline',
    'groups',
    'transition',
    'source',
    'uniform',
    'orientation',
    'lens',
    'tint',
    'disposed',
    'active',
    'pending',
    'invalid',
    'unavailable',
  ].filter((detail) =>
    causes.some(
      (cause) =>
        /^GPU (preview|presentation|source|paint|content|CSS)\b/.test(cause.message) &&
        cause.message.toLowerCase().includes(detail)
    )
  );
  return { reason, errorType, operations, gpuOperations, gpuDetails };
}

/** Transfer both leases together. Cancel the sibling and retire any completed lease on failure. */
async function captureDecodedPreviewInputs(
  signal: AbortSignal,
  readPrimary: (
    interest: AbortSignal
  ) => Promise<ReturnType<typeof captureDecodedReviewPreviewFrame>>,
  readCamera: (interest: AbortSignal) => ReturnType<typeof capturePresentationCamera>
) {
  const cancellation = new AbortController();
  const interest = AbortSignal.any([signal, cancellation.signal]);
  const primary = readPrimary(interest);
  const camera = readCamera(interest);
  try {
    return await Promise.all([primary, camera]);
  } catch (error) {
    cancellation.abort(error);
    void primary.then((frame) => frame.release()).catch(() => undefined);
    void camera.then((frame) => frame?.release()).catch(() => undefined);
    throw error;
  }
}

/** Camera readiness is independent of the atomic source-frame lease and native transport. */
async function capturePresentationCamera(
  snapshot: PresentationSnapshot,
  inputs: ReviewPreviewFrameInputs,
  state: PresentationCameraState,
  source: CameraSource | null,
  resources: RenderResources,
  signal: AbortSignal,
  advancing: boolean
) {
  const binding = snapshot.input.webcam;
  if (!binding || !inputs.camera) return undefined;
  if (state.phase === 'failed') throw new Error('Camera preview unavailable');
  if (
    inputs.camera.kind !== 'sample' ||
    !source ||
    inputs.camera.assetId !== binding.settings.assetId
  )
    throw new PendingPresentation();
  const { sourceTime, resultTime } = inputs;
  const screen = quickEditWebcamScreenPlacementAt(binding.settings, sourceTime, resultTime);
  const split = screen.width < 1 || screen.height < 1 || !!screen.clip || !!screen.cameraOverlay;
  const selected =
    !binding.disabled && ['webcam', 'webcam-position'].includes(binding.editor.selection.kind);
  const result = await source.captureFrame(
    {
      sourceTime,
      resultTime,
      settings: binding.settings,
      plannedSample: inputs.camera.sample,
      playing: advancing,
      ...(advancing
        ? { liveResultTime: snapshot.input.readPosition?.().resultTime ?? resultTime }
        : {}),
      placement: split
        ? undefined
        : (snapshot.placement ?? (selected ? binding.editor.placement : undefined)),
      crop: selected ? binding.editor.crop : undefined,
    },
    resources,
    signal
  );
  if (result.status === 'hidden') return undefined;
  if (result.status === 'failed') throw new Error('Camera preview unavailable');
  if (result.status !== 'ready') throw new PendingPresentation();
  return result.frame;
}
