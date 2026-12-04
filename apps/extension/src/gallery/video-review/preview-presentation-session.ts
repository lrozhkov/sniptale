import { resolveGalleryPreviewRollout } from './preview-rollout';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { createLogger } from '@sniptale/platform/observability/logger';
import { canCoalescePresentationInteraction } from './preview-presentation-state';
import type { VideoPreviewRenderer } from '../../features/video/preview/preferences';
import { prepareReviewCameraPlans } from '../../features/video/review/advanced/camera-plan-preparation';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import { quickEditMotionBlurCameras } from '../../features/video/review/advanced/motion-blur';
import type { QuickEditCameraTransform } from '../../features/video/review/advanced/types';
import { createEffectRuntimeSandboxExecutor } from '../../workflows/video/effect-runtime-sandbox';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import { createReviewPreviewRenderer } from '../../workflows/video-review/render-preview';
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
import { resolveReviewPreviewSceneAtTime } from '../../workflows/video-review/preview-source-style';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import {
  canPrepareReviewFrameJoin,
  planReviewPreviewFrameInputs,
  type ReviewPreviewFrameInputs,
} from '../../workflows/video-review/preview-frame-inputs';
import {
  quickEditWebcamScreenPlacementAt,
  type QuickEditWebcamPlacement,
} from '../../features/video/review/advanced/webcam';
import {
  createReviewPreviewPresentation,
  createReviewPresentationPaintClock,
  ReviewObsoletePresentation,
} from './preview-presentation';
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
  reviewSegmentAtResult,
  reviewSegmentSourceTime,
} from '../../features/video/review/timeline';
import {
  buildReviewPreviewBoundaries,
  nearestReviewCut,
  nextReviewPlaybackDeadline,
  reviewIncomingSourceKind,
  reviewSpeedFrameTimes,
  reviewPlaybackSpans,
  reviewTransitionFrameSpan,
} from './preview-boundaries';
import {
  createPresentationAdmission,
  reviewPreviewReadyFrameCapacity,
} from './preview-presentation-admission';
import {
  supportsPreparedReviewCutSide,
  upcomingReviewCutAnnotationInputs,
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
  file: File;
  demand: PreviewSourceDemand;
  mapRevision: number;
  epoch: number;
  seekRevision: number | undefined;
  ready: boolean;
  retainedAcrossRefresh: boolean;
  speedSamples?: PreparedSpeedSamples;
};
const SOURCE_PREPARATION_LEAD = 1;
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
  return sourceTime + SOURCE_TIMESTAMP_TOLERANCE < segment.sourceEnd
    ? sourceTime + SOURCE_TIMESTAMP_TOLERANCE
    : sourceTime;
}
type CameraSource = ReturnType<typeof createReviewWebcamPreviewSource>;
type PreparedRangeOwner = {
  file: File;
  revision: number;
  description: Description;
  controller: AbortController;
  start: number;
  end: number;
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

export function createManualPresentationOwner(
  latest: () => PresentationSnapshot,
  report: (status: ReviewPreviewPresentationStatus) => void,
  reportBounds: (bounds: Prepared['watermarkBounds'] | null) => void,
  reportCamera: (state: PresentationCameraState) => void
) {
  return new ManualPresentationSession(latest, report, reportBounds, reportCamera);
}

/** One mounted lifetime owns renderer, publication, camera and scheduler teardown. */
class ManualPresentationSession {
  private readonly rollout = resolveGalleryPreviewRollout();
  private readonly decodedSourceFrames = new WeakSet<RenderFrame>();
  private readonly requestPlans = new WeakMap<object, FrameRequestPlan>();
  private readonly requestReceipts = new WeakMap<object, RequestCaptureReceipt>();
  private readonly cameraCaptionScenes = new WeakMap<Description['scene'], Description['scene']>();
  private requestGeneration = 0;
  private movementBase: Description | null = null;
  private movementInstance: ReviewAnnotationEffect | null = null;
  private diagnostics = createReviewExportDiagnostics({ destination: 'preview', route: 'render' });
  private diagnosed = false;
  private disposed = false;
  private waiting = false;
  private playing = false;
  private interacting = false;
  private sequence = 0;
  private current: Description | null = null;
  private renderedRange: PreparedRangeOwner | undefined;
  private cameraDescription: Description | null = null;
  private resultTime = 0;
  private front: PresentedFrame | null = null;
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
  private deadlineSample: Position | null = null;
  private readonly deadlineRequests = new WeakSet<object>();
  private readonly skippedRequests = new WeakSet<object>();
  private warmedBoundaries = new WeakSet<
    Boundaries[number] | PresentationSnapshot['cut']['plans'][number]
  >();
  private cutSidePreparation:
    | {
        plan: PresentationSnapshot['cut']['plans'][number];
        controller: AbortController;
        side: 'before' | 'after' | 'done';
        pending: boolean;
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
  private readonly scheduler: ReturnType<
    typeof createReviewPreviewPresentation<Description, Prepared, CapturedFrame, Publication>
  >;

  constructor(
    private readonly latest: () => PresentationSnapshot,
    private readonly report: (status: ReviewPreviewPresentationStatus) => void,
    private readonly reportBounds: (bounds: Prepared['watermarkBounds'] | null) => void,
    private readonly reportCamera: (state: PresentationCameraState) => void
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
      this.rollout.readyImages ? 'image' : 'surface'
    );
    this.rendererPreference = this.latest().input.preferences.renderer ?? 'gpu';
    this.renderer = this.createRenderer();
    this.scheduler = createReviewPreviewPresentation({
      ...createReviewPresentationPaintClock(),
      allowPreparedPlayingFrames: true,
      allowImmediateInteractionFrames: this.rollout.preparedScene,
      canCoalesceInteraction: canCoalescePresentationInteraction,
      canAdoptPlayingScene: this.canAdoptPlayingScene,
      maximumInFlight: (description) =>
        description.renderer === 'legacy' ? 1 : this.maximumInFlight(description.scene),
      maximumQueuedFrames: this.maximumQueuedFrames,
      now: () => performance.now(),
      sampleTime: this.sampleTime,
      fillPlaybackDeadlines: this.fillPlaybackDeadlines,
      canBufferPlayback: this.canBufferPlayback,
      bufferedDisplayClock: () => {
        const live = this.latest().input.readPosition?.();
        const range = this.renderedRange;
        if (range?.video) range.video.advance(this.readReadyVideoClock(range, live));
        if (live?.resultTime == null) return;
        const fps = this.current?.fps ?? 30;
        const cut = this.deadlineCut(live);
        const segment = this.ordinaryDeadlineSegment(live);
        if (!segment) return;
        const span = cut ?? this.boundaryPlan!.spans.get(segment)!;
        return { segment: span, time: live.resultTime, fps };
      },
      canCapture: (request) => !this.skippedRequests.has(request),
      captureObsolete: this.captureObsolete,
      publicationReady: this.publicationReady,
      prepare: this.prepare,
      capture: this.capture,
      render: this.render,
      publish: (value, _request, fromPreviousScene, displayTime) =>
        this.publish(value, fromPreviousScene, displayTime),
      onError: this.onError,
    });
    this.connectSources();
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

  private cameraAllowsDecodedSurface(scene = this.current?.scene) {
    if (!scene?.webcam?.enabled && !this.latest().input.scene?.webcam?.enabled) return true;
    return this.rollout.preparedScene && this.cameraSource?.canOverlapCapture === true;
  }

  private clearFront() {
    this.reportDecodedSurface(null);
    this.front?.canvas.parentElement?.replaceChildren();
    this.front?.release();
    this.front = null;
    this.latest().input.onGeometry?.(null, undefined, this.sourceIdentity);
  }

  private status(phase: ReviewPreviewPresentationStatus['phase']) {
    if (this.disposed) return;
    const last = this.publications.at(-1),
      first = this.publications[0];
    this.report({
      phase,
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
          this.releaseRenderedRange();
          this.cancelFixedCutPreparation();
          this.releasePreparedSource();
          this.reportDecodedSurface(null);
          this.reportClock(false);
          this.scheduler.invalidate();
          this.status('failed');
        }
      },
    });
  }

  private installRenderer() {
    this.gpuRecoveryPending = false;
    this.renderer = this.createRenderer();
    this.admission.resetAssets();
  }

  private sampleTime = (request?: object) => {
    let position = this.latest().input.readPosition?.();
    if (position) {
      if (!position.source || position.resultTime === null) throw new PendingPresentation();
      const liveResult = position.resultTime;
      this.prepareIncomingSource(position);
      this.prepareHiddenCamera(position);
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

  private publicationReady = (request: { time: number }, displayTime?: number) => {
    if (!this.deadlineRequests.has(request)) return;
    const live = this.latest().input.readPosition?.();
    const sampled = this.requestPlans.get(request)?.position;
    if (
      !live ||
      !sampled ||
      live.epoch !== sampled.epoch ||
      live.mapRevision !== sampled.mapRevision ||
      live.resultTime === null
    )
      return true;
    if (displayTime === undefined) return live.resultTime >= request.time;
    return (
      displayTime >= request.time &&
      sampled.source?.segmentId === this.displaySegmentId(live, displayTime)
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
    if (
      this.front?.outputKind !== 'gpu-surface' ||
      this.rendererPreference !== 'gpu' ||
      this.sourceUnsupported ||
      live.resultTime === null
    )
      return;
    const plan = this.boundaryPlan;
    const cut = plan && nearestReviewCut(plan.boundaries, live.resultTime, CUT_DEADLINE_WINDOW);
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
    if (!this.renderedRangeAt(cut.time)) {
      const transition = this.latest().cut.read(cut.time, false);
      if (!this.readyPlaybackInputs(cut.incoming.time, cut.time, transition, cut.time))
        return false;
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
    const fps = this.current?.fps ?? 30;
    const last = this.deadlineSample;
    const previous =
      last?.epoch === live.epoch && last.mapRevision === live.mapRevision ? last.resultTime : null;
    const lead = this.readyPlaybackLead(fps, 4 / fps);
    const time = nextReviewPlaybackDeadline(
      live.resultTime,
      span.resultStart,
      fps,
      lead,
      previous,
      transitions
    );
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
    const position: Position =
      target.kind === 'freeze'
        ? {
            ...live,
            resultTime: time,
            source: {
              kind: 'freeze',
              sourceTime: target.sourceStart,
              mediaTime: target.frameTime!,
              segmentId: `freeze:${target.freezeId}`,
            },
          }
        : this.positionForVideoFrame(live, target, segmentId, time);
    return this.readyTimelineFrame(position, time);
  }

  private canBufferPlayback = () => {
    const live = this.latest().input.readPosition?.();
    if (live?.resultTime == null) return;
    const cut = this.deadlineCut(live);
    const segment = this.ordinaryDeadlineSegment(live);
    if (!segment) return;
    if (!cut) {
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
    if (
      resultTime === null ||
      !Number.isFinite(fps) ||
      fps <= 0 ||
      resultTime >= cut.time ||
      proposedTime >= cut.time ||
      cut.time - resultTime > JOIN_SEAM_PRIORITY_WINDOW ||
      proposedTime - resultTime > 1 / fps + JOIN_SEAM_LEAD_EPSILON ||
      (validLast !== null && validLast >= cut.time)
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
        segment.kind !== 'cut' && segment.resultStart <= cut.time && cut.time < segment.resultEnd
    );
    const seamSegment = plan.segments[seamIndex];
    if (!seamSegment || seamSegment.kind === 'freeze' || `video:${seamIndex}` !== targetSegmentId)
      return null;
    const position = this.positionForVideoFrame(live, seamSegment, targetSegmentId, cut.time);
    const range = this.renderedRangeAt(cut.time, description);
    if (range) return { position, range };
    const seamBlend = snapshot.cut.read(cut.time, false);
    if (
      !seamBlend?.frames ||
      seamBlend.blend.plan.seam !== cut.time ||
      !plan.transitions.includes(seamBlend.blend.plan)
    )
      return null;
    const inputs = this.readyPlaybackInputs(
      position.source!.mediaTime,
      cut.time,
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
        cut.time,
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
    const fps = this.current?.fps ?? 30;
    const lead = this.readyPlaybackLead(
      fps,
      cut.kind === 'cut' ? CUT_RENDER_LEAD : TRANSITION_RENDER_LEAD
    );
    const proposedTime = nextReviewPlaybackDeadline(
      resultTime,
      cut.time,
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
    if (!segment || segment.kind === 'freeze') return;
    const segmentId = `video:${proposedIndex}`;
    const changesSource = segmentId !== live.source?.segmentId;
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
      return next;
    }
    if (validLast !== null && resultTime <= validLast) this.skippedRequests.add(request);
    else this.deadlineSample = null;
    return { position: live };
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
    if (position && (!position.source || position.resultTime === null))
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
    if (this.cameraDescription !== request.scene) {
      prepareReviewCameraPlans(request.scene.scene.zoomRegions, {
        ...request.scene.scene,
        output: request.scene.dimensions.backing,
      });
      this.cameraDescription = request.scene;
    }
    this.current = request.scene;
    // This session emits decimal generation values; capture keeps the admitted job's sequence.
    this.sequence = Number(request.generation);
    this.resultTime =
      this.latest().input.playing && this.video
        ? (position?.resultTime ??
          this.latest().input.sourceToResult(this.video.currentTime) ??
          request.time)
        : request.time;
    // Independent providers need metadata; only direct HTML capture waits for its native seek.
    if (
      !this.video ||
      (this.video.seeking && !this.canDecodeSource()) ||
      this.video.readyState < (this.canDecodeSource() ? 1 : 2)
    )
      throw new PendingPresentation();
    if (this.canDecodeSource() && !this.sourceReady)
      await this.prepareSource(
        this.latest().input.playing
          ? (position?.source?.mediaTime ?? this.video.currentTime)
          : request.scene.sourceTime,
        signal
      );
    signal.throwIfAborted();
    if (!this.activeRenderedRange(request.scene)) {
      const transition = this.latest().cut.read(this.resultTime);
      if (transition?.failed) throw new Error('Transition preview unavailable');
      if (transition && (!transition.frames || !transition.lease?.active))
        throw new PendingPresentation();
    }
    const current = request.scene;
    const moved = request.scene.annotationMove;
    let retained =
      moved &&
      this.renderer.prepareAnnotationMove(
        moved.baseline,
        moved.instance,
        current.dimensions,
        signal
      );
    if (moved && !retained && this.rendererPreference === 'gpu') {
      const baseline = await this.renderer.prepare(moved.baseline, current.dimensions, signal);
      baseline.release();
      retained = this.renderer.prepareAnnotationMove(
        moved.baseline,
        moved.instance,
        current.dimensions,
        signal
      );
    }
    const prepared =
      retained ??
      (await reviewExportPhase(signal, 'prepare', () =>
        this.renderer.prepare(
          this.rendererScene(current.scene),
          current.dimensions,
          signal,
          this.latest().input.playing && rendererPreference === 'gpu' ? current : undefined
        )
      ));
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
    request?: { scene: Description; generation: string; time: number }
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
    request?: { scene: Description; generation: string; time: number }
  ) => {
    const video = this.video;
    const description = request?.scene ?? this.current;
    if (
      !description ||
      !video ||
      (video.seeking && !this.canDecodeSource()) ||
      video.readyState < (this.canDecodeSource() ? 1 : 2)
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
    const sourceTime = snapshot.input.playing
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
      return this.captureFrame(description, video, prepared, inputs, transition, signal, position);
    const attach = (frame: { value: RenderFrame; release(): void }) => ({
      value: frame.value,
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
        position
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

  private captureFrame(
    description: Description,
    video: HTMLVideoElement,
    prepared: Prepared,
    inputs: ReviewPreviewFrameInputs,
    transition: Parameters<typeof captureReviewPreviewFrame>[0]['transition'],
    signal: AbortSignal,
    sampled: Position | undefined
  ) {
    const { sourceTime, resultTime: time } = inputs;
    const snapshot = this.latest();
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
      return primary ?? this.captureDecoded(args, sourceTime, signal, sampled);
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
          interest
        );
      try {
        if (
          this.rollout.preparedScene &&
          !captured &&
          !this.sourceUnsupported &&
          !this.sourceDiscontinuity &&
          this.playing &&
          snapshot.input.playing &&
          !this.interacting &&
          inputs.camera?.kind === 'sample' &&
          cameraSource?.canOverlapCapture
        ) {
          [captured, camera] = await captureDecodedPreviewInputs(
            signal,
            (interest) => this.captureDecoded(args, sourceTime, interest, sampled),
            readCamera
          );
        } else {
          camera = await readCamera(signal);
        }
        signal.throwIfAborted();
        if (this.disposed || this.cameraSource !== cameraSource) throw new PendingPresentation();
        captured ??= await this.captureDecoded(args, sourceTime, signal, sampled);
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
      this.warmedBoundaries = new WeakSet();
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
      if (
        this.rollout.preparedScene &&
        prepared.ready &&
        prepared.boundary.kind === 'cut' &&
        this.preparedSources.length === 1
      ) {
        const next = this.boundaryPlan.boundaries.find(
          (item) => item.incoming && item.time > prepared.boundary.time
        );
        // A short keep gives the second decoder too little time if warming starts at the first handoff.
        if (
          next?.kind === 'cut' &&
          next.incoming &&
          next.time > now &&
          next.time <= now + SOURCE_PREPARATION_LEAD &&
          next.time - prepared.boundary.time <= SOURCE_HANDOFF_WINDOW
        )
          this.startIncomingSource(next, next.incoming.time, binding.file, position);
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
    this.startIncomingSource(
      boundary,
      boundary.incoming.time,
      binding.file,
      position,
      speedSamples
    );
  }

  private startIncomingSource(
    boundary: Boundaries[number],
    time: number,
    file: File,
    position: Position,
    speedSamples?: PreparedSpeedSamples
  ) {
    const input = this.latest().input;
    const owner: PreparedSourcePosition = {
      boundary,
      provider: createPreviewSourceProvider({ preparedPlayback: this.rollout.preparedScene }),
      controller: new AbortController(),
      sourceIdentity: input.sourceIdentity,
      file,
      demand: this.sourceDemand(time),
      mapRevision: position.mapRevision,
      epoch: position.epoch,
      seekRevision: input.seekRevision,
      ready: false,
      retainedAcrossRefresh: false,
      ...(speedSamples ? { speedSamples } : {}),
    };
    this.preparedSources.push(owner);
    if (
      boundary.kind !== 'speed-exit' &&
      this.rollout.preparedScene &&
      input.webcam &&
      this.frameInputs(time, boundary.time, null).camera?.kind === 'sample'
    ) {
      this.cameraSource?.prepareIncomingFrame(
        input.webcam.settings,
        time,
        boundary.time,
        owner.controller.signal
      );
    }
    void this.warmIncomingSource(owner).catch(() => {
      // A speculative decoder failure leaves the current decoder responsible for capture.
    });
  }

  private prepareHiddenCamera(position: Position) {
    if (!this.rollout.preparedScene || !this.cameraSource) return;
    const { input } = this.latest();
    const plan = this.boundaryPlan;
    if (
      !input.playing ||
      this.interacting ||
      this.contextLost ||
      !plan ||
      plan.mapRevision !== position.mapRevision
    ) {
      this.cameraSource.cancelWarmFrame();
      return;
    }
    const webcam = input.webcam?.settings;
    if (!webcam || !position.source || position.resultTime === null) return;
    const { resultTime, source } = position;
    const fps = this.current?.fps ?? 30;
    const lead = SOURCE_PREPARATION_LEAD + (this.maximumQueuedFrames() ?? 4) / fps;
    this.cameraSource.prepareHiddenFrame(
      webcam,
      resultTime,
      (time) => {
        if (time === resultTime) return source.mediaTime;
        const segment = reviewSegmentAtResult(plan.segments, time);
        return segment ? reviewSegmentSourceTime(segment, time) : undefined;
      },
      lead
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
    const origin = plan.spans.get(speed)!.resultStart;
    const resultTimes = reviewSpeedFrameTimes(speed, origin, this.current?.fps ?? 30, limit);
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

  private canDecodeSource() {
    return typeof VideoDecoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  }

  private resetSource() {
    this.reportDecodedSurface(null);
    this.releasePreparedSource();
    this.releaseRenderedRange();
    this.cancelFixedCutPreparation();
    this.warmedBoundaries = new WeakSet();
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

  private async prepareSource(time: number, signal: AbortSignal) {
    const provider = (this.sourceProvider ??= createPreviewSourceProvider({
      preparedPlayback: this.rollout.preparedScene,
    }));
    let lease: PreparedPreviewSourceLease | null = null;
    const demand = this.sourceDemand(time);
    try {
      if (!this.sourceUnsupported)
        lease = await provider.acquire([demand], signal, { discontinuity: true });
      signal.throwIfAborted();
      if (this.disposed || this.sourceProvider !== provider) throw new PendingPresentation();
      if (!lease) {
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

  private pausedSourceGrid(
    resultTime: number,
    sourceTime: number
  ): PreviewSourceDemand['sourceTimeGrid'] {
    const input = this.latest().input;
    if (input.playing || !input.cut || !this.rollout.preparedScene) return;
    const position = input.readPosition?.();
    if (
      position?.resultTime !== resultTime ||
      position.source?.kind !== 'video' ||
      position.source.mediaTime !== sourceTime
    )
      return;
    const map = input.cut.readTimeMap?.();
    if (map && map.mapRevision !== position.mapRevision) return;
    const segments = map?.segments ?? buildReviewTimeMap(input.cut.duration, input.cut.edits);
    const segment = reviewSegmentAtResult(segments, resultTime);
    if (!segment || sourceTime < segment.sourceStart || sourceTime >= segment.sourceEnd) return;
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
    sampled: Position | undefined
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
      !futureProvider && (this.sourceDiscontinuity || !this.latest().input.playing);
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
      if (predecessor) await predecessor;
      signal.throwIfAborted();
      const usingCompatibilitySource = this.sourceUnsupported;
      const freezeCandidate =
        !usingCompatibilitySource &&
        !args.transition &&
        sampled?.source?.kind === 'freeze' &&
        sampled.source.mediaTime === sourceTime &&
        sampled.resultTime === args.time &&
        this.canReuseFreezeSource();
      if (usingCompatibilitySource) {
        if (!html) throw new PendingPresentation();
        lease = await html.acquire([this.sourceDemand(sourceTime)], signal);
      } else {
        const sourceTimeGrid = this.pausedSourceGrid(args.time, sourceTime);
        lease = await provider.acquire(
          [
            sourceTimeGrid
              ? { ...this.sourceDemand(sourceTime), sourceTimeGrid }
              : this.sourceDemand(sourceTime),
          ],
          signal,
          freezeCandidate ? { discontinuity, sampleIdentity: true } : { discontinuity }
        );
      }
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

  private upcomingGpuBoundary(frame: RenderFrame) {
    if (!this.playing || !this.boundaryPlan) return;
    if (this.current?.scene.annotationEffects?.lane.enabled) return;
    const period = 1 / (frame.fps ?? 30);
    const candidate = this.boundaryPlan.boundaries.find(
      (boundary) =>
        boundary.kind !== 'gl' &&
        boundary.kind !== 'speed-exit' &&
        boundary.time >= frame.resultTime + period * 2 &&
        boundary.time <= frame.resultTime + SOURCE_PREPARATION_LEAD &&
        !this.warmedBoundaries.has(boundary)
    );
    if (!candidate) return;
    const resultTime = candidate.time + period / 2;
    const transition = this.latest().cut.read(resultTime, false);
    if (
      transition &&
      (transition.blend.plan.type === 'gl' || !transition.frames || !transition.lease?.active)
    )
      return;
    const claims = this.warmedBoundaries;
    claims.add(candidate);
    return {
      value: {
        resultTime,
        ...(transition?.frames
          ? { transition: { blend: transition.blend, frames: transition.frames } }
          : {}),
      },
      releaseClaim: () => claims.delete(candidate),
      release: transition?.lease?.retain(),
    };
  }

  private upcomingGlTransition(frame: RenderFrame) {
    if (!this.playing || !this.boundaryPlan) return;
    const period = 1 / (frame.fps ?? 30);
    for (const plan of this.boundaryPlan.transitions) {
      if (plan.type !== 'gl' || this.warmedBoundaries.has(plan)) continue;
      const start = plan.seam - plan.before;
      if (
        start >= frame.resultTime + period * 2 &&
        start <= frame.resultTime + SOURCE_PREPARATION_LEAD
      )
        return plan;
    }
    return undefined;
  }

  private cancelFixedCutPreparation() {
    if (!this.cutSidePreparation) return;
    this.cutSidePreparation.controller.abort();
    this.cutSidePreparation = undefined;
    this.renderer.clearFixedCutSides();
  }

  private prepareUpcomingCutSides(prepared: Prepared, frame: RenderFrame) {
    const snapshot = this.latest();
    const scene = this.current?.scene;
    if (
      !this.rollout.preparedScene ||
      !this.playing ||
      !snapshot.input.playing ||
      this.interacting ||
      this.sourceUnsupported ||
      !scene ||
      scene.webcam?.enabled ||
      frame.cameraTransform ||
      frame.recordingHistory ||
      frame.recordedCursorAt
    )
      return;

    const fps = frame.fps ?? 30;
    const minLead = 2 / fps;
    const plan = snapshot.cut.plans.find(
      (candidate) =>
        candidate.before > 0 &&
        candidate.after > 0 &&
        supportsPreparedReviewCutSide(candidate, scene) &&
        candidate.seam - frame.resultTime >= minLead &&
        candidate.seam - candidate.before <= frame.resultTime + SOURCE_PREPARATION_LEAD
    );
    if (!plan) return;
    if (this.cutSidePreparation?.plan !== plan) {
      this.cancelFixedCutPreparation();
      this.cutSidePreparation = {
        plan,
        controller: new AbortController(),
        side: 'before',
        pending: false,
      };
    }
    const preparation = this.cutSidePreparation;
    if (preparation.pending || preparation.side === 'done') return;
    const start = plan.seam - plan.before;
    const before = preparation.side === 'before' && start - frame.resultTime >= minLead;
    const time = before ? start + Math.min(plan.before / 2, 0.5 / fps) : plan.seam;
    const cut = snapshot.cut.read(time, false);
    if (!cut?.frames || cut.failed || cut.blend.plan !== plan) return;
    const transition = { blend: cut.blend, frames: cut.frames };
    if (snapshot.input.recordingHistory && needsTransitionRecordedCursor(scene, cut)) return;
    const release = cut.lease?.retain();
    if (!release) return;
    const work = this.renderer.prepareFixedCutSide(
      prepared,
      transition,
      fps,
      preparation.controller.signal
    );
    if (!work) {
      release();
      return;
    }
    preparation.side = before ? 'after' : 'done';
    preparation.pending = true;
    void work
      .catch(() => false)
      .finally(() => {
        preparation.pending = false;
        release();
      });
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
    const binding = this.latest().input.cut;
    const { canonical, backing } = description.dimensions;
    const previous = owner.description;
    if (
      binding?.file !== owner.file ||
      binding.renderedRange?.revision !== owner.revision ||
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
    const owner = this.renderedRange;
    this.renderedRange = undefined;
    owner?.video?.dispose();
    owner?.controller.abort();
    owner?.renderTurn?.resume();
    owner?.ready?.dispose();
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

  private warmRenderedRange(description: Description) {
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
      this.interacting ||
      input.assetsPending ||
      input.recordingHistory ||
      this.rendererPreference !== 'gpu' ||
      this.contextLost ||
      description.cameraTransform ||
      description.scene.outerFadePlan?.segments.some((segment) => segment.name !== 'main') ||
      description.scene.comments.some((comment) => !comment.renderToVideo)
    )
      return;
    const transition = cut.plans.find(
      (plan) =>
        plan.type === 'gl' &&
        plan.seam + plan.after > input.pausedResultTime &&
        plan.seam - plan.before < input.pausedResultTime + 4
    );
    if (!transition) return;
    const fps = description.fps ?? 30;
    const { start, frames } = reviewTransitionFrameSpan(transition, fps);
    if (frames < 1 || start < 0) return;
    const end = start + frames / fps;
    if (this.renderedRange?.start === start && this.renderedRange.end === end) return;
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
      description,
      controller: new AbortController(),
      start,
      end,
    };
    this.renderedRange = owner;
    void source
      .prepare(
        {
          start,
          frames,
          fps,
          dimensions: description.dimensions,
          ...(handoffFrames ? { handoffFrames } : {}),
        },
        owner.controller.signal,
        () => this.waitForRangeRenderTurn(owner, source.playback)
      )
      .then((ready) => {
        if (this.renderedRange === owner && !owner.controller.signal.aborted && ready) {
          owner.ready = ready;
          this.attachReadyVideo(owner);
        } else ready?.dispose();
      })
      .catch(() => undefined);
  }

  private waitForRangeRenderTurn(
    owner: PreparedRangeOwner,
    playback: ReviewPreviewRangeSource['playback']
  ) {
    if (owner.controller.signal.aborted || !(playback?.isBusy() ?? this.playing)) return;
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
    request: { deadlineSlots?: 3 | 4 },
    signal: AbortSignal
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
    const boundary = this.upcomingGpuBoundary(frame);
    const beforePresentationDraw = this.beforePresentationDraw(request, boundary?.releaseClaim);
    const preferences = this.latest().input.preferences;
    const effectPixelLimit =
      this.playing &&
      this.rendererPreference === 'gpu' &&
      preferences.rasterPreset === 'current' &&
      this.rollout.preparedScene &&
      this.rollout.readyImages
        ? (PREVIEW_EFFECT_PIXELS_AT_30_FPS * 30) / Math.max(30, frame.fps ?? 30)
        : undefined;
    const boundaryPlan = this.boundaryPlan;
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
    const presentationFrame = {
      ...frame,
      playback: this.playing,
      effectPixelLimit,
      pausedAtPlaybackQuality: !this.playing && preferences.pausedQuality === 'same',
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
    const renderLive = () =>
      this.renderer.renderPresentation(prepared, presentationFrame, signal, (size, backend) => {
        const host = this.latest().input.host.current;
        if (!host || this.disposed) throw new PendingPresentation();
        const resources = this.admission.resources;
        const deferImage =
          this.rollout.readyImages && reviewPreviewReadyFrameCapacity(size, 'image') !== undefined;
        const output = deferImage
          ? resources.deferredPresentationCanvas(size, backend)
          : resources.presentationCanvas(size, backend);
        try {
          if (!output.publishImage && output.canvas.parentElement !== host) {
            this.attachCanvas(host, output.canvas);
          }
          return output;
        } catch (error) {
          output.release();
          throw error;
        }
      });
    const completed = await reviewExportPhase(signal, 'compose', renderLive).finally(() =>
      boundary?.release?.()
    );
    if (completed.outputKind === 'gpu-surface' && !signal.aborted && !this.disposed) {
      this.prepareUpcomingCutSides(prepared, frame);
      const glTransition = this.upcomingGlTransition(frame);
      if (
        glTransition &&
        this.renderer.prepareGlTransition?.(prepared, glTransition.selection, signal)
      )
        this.warmedBoundaries.add(glTransition);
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
    previous?.release();
  }

  private publish(value: Publication, fromPreviousScene = false, displayTime?: number) {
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
      value.position.source.segmentId !== this.displaySegmentId(position, displayTime)
    )
      return false as const;
    const host = this.latest().input.host.current;
    if (!host) throw new PendingPresentation();
    this.publishCanvas(host, value);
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
    if (this.playing && cadenceRequested) this.publications.push(performance.now());
    if (!cadenceRequested) this.publications.length = 0;
    while (this.publications.length > 2 && this.publications[0]! < performance.now() - 1000)
      this.publications.shift();
    this.reportClock(this.playing && value.completed.geometry != null);
    this.latest().input.onGeometry?.(
      value.completed.geometry ?? null,
      value.completed.sourceTime,
      this.sourceIdentity
    );
    this.reportBounds(value.watermarkBounds);
    this.status('ready');
  }

  private onError = (error: unknown) => {
    this.waiting = error instanceof PendingPresentation;
    this.renderedRange?.video?.advance(undefined);
    this.reportDecodedSurface(null);
    this.reportClock(false);
    if (!this.waiting) {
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

  readonly ready = () => {
    if (!this.disposed && this.waiting) {
      this.waiting = false;
      this.reportClock(this.playing && !this.contextLost);
      this.scheduler.invalidate();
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
    return plan.segments.some((segment) => {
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
      return (
        Math.abs(nativeTime - frameTime) <= SOURCE_TIMESTAMP_TOLERANCE &&
        resultTime >= resultStart - frameDuration &&
        resultTime < resultEnd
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
    this.publications.length = 0;
    this.waiting = true;
    this.reportDecodedSurface(null);
    this.reportClock(false);
    this.scheduler.invalidate();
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
          this.scheduler.invalidate();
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
    this.scheduler.invalidate();
  }

  update(description: Description, generation: number, interacting: boolean, active = true) {
    generation = this.requestGeneration = Math.max(this.requestGeneration + 1, generation);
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
      } else {
        this.movementBase = null;
        this.movementInstance = null;
      }
    }
    const input = this.latest().input;
    const coalescing =
      active &&
      !input.playing &&
      interacting &&
      this.interacting &&
      this.current &&
      canCoalescePresentationInteraction(this.current, description);
    const deferFrames = !input.playing && !!input.deferFrames;
    this.pausedPosition =
      active && !input.playing && !deferFrames ? input.readPosition?.() : undefined;
    const adopted = this.scheduler.update({
      scene: description,
      generation: String(generation),
      visible: active && !deferFrames,
      playing: input.playing,
      interacting,
      frameRate:
        input.preferences.frameRate === 'current' ? null : Number(input.preferences.frameRate),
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
      this.renderer.dispose();
      this.installRenderer();
    }
    if (this.current !== description || this.sequence !== generation || !active || !input.playing) {
      if (active && input.playing && !interacting)
        this.renderer.cancelWarmAnnotations?.({ preserveCutInputs: true });
      else this.renderer.cancelWarmAnnotations?.();
      this.cancelFixedCutPreparation();
    }
    if (!coalescing && !adopted) {
      if (this.current !== description) {
        if (!this.retainReadyPreparedSource(description, input, active, interacting))
          this.releasePreparedSource();
        this.boundaryPlan = null;
        this.deadlineSample = null;
      }
      this.current = description;
      this.sequence = generation;
    }
    this.interacting = interacting;
    if (this.playing !== input.playing || !active) this.publications.length = 0;
    this.playing = active && input.playing;
    const range = this.renderedRange;
    if (
      range &&
      (!active ||
        interacting ||
        deferFrames ||
        input.assetsPending ||
        this.contextLost ||
        !this.matchesRenderedRange(range, description))
    )
      this.releaseRenderedRange();
    if (!this.playing && !input.cut?.renderedRange?.playback)
      this.renderedRange?.renderTurn?.resume();
    if (active && !deferFrames) this.warmRenderedRange(description);
    const videoRange = this.renderedRange;
    if (videoRange?.video)
      videoRange.video.advance(this.readReadyVideoClock(videoRange, input.readPosition?.()));
    if (!this.playing) {
      this.warmedBoundaries = new WeakSet();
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
    )
      this.releasePreparedSource();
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
    this.status(
      active ? ((deferFrames || adopted) && this.front ? 'ready' : 'pending') : 'inactive'
    );
  }

  retry() {
    this.diagnostics = createReviewExportDiagnostics({ destination: 'preview', route: 'render' });
    this.diagnosed = false;
    this.cancelSourceFrameCallback();
    this.waiting = false;
    this.scheduler.invalidate();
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
    this.admission.resources.dispose();
  }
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
  signal: AbortSignal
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
      playing: snapshot.input.playing,
      ...(snapshot.input.playing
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
