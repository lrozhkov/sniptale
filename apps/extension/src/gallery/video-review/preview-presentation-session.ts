import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { createLogger } from '@sniptale/platform/observability/logger';
import { canCoalescePresentationInteraction } from './preview-presentation-state';
import type { VideoPreviewRenderer } from '../../features/video/preview/preferences';
import { prepareReviewCameraPlans } from '../../features/video/review/advanced/camera-plan-preparation';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import { quickEditMotionBlurCameras } from '../../features/video/review/advanced/motion-blur';
import type { QuickEditCameraTransform } from '../../features/video/review/advanced/types';
import { createEffectRuntimeSandboxExecutor } from '../../workflows/video/effect-runtime-sandbox';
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
import {
  hasReviewPreviewSourceFilters,
  resolveReviewPreviewSceneAtTime,
} from '../../workflows/video-review/preview-source-style';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import {
  quickEditWebcamFrameAt,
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
import { buildReviewTimeMap, reviewSegmentSourceTime } from '../../features/video/review/timeline';
import {
  buildReviewPreviewBoundaries,
  nearestReviewCut,
  nextReviewCutDeadline,
} from './preview-boundaries';
import { createPresentationAdmission } from './preview-presentation-admission';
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
type Boundaries = ReturnType<typeof buildReviewPreviewBoundaries>;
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
};
const SOURCE_PREPARATION_LEAD = 1;
const SOURCE_HANDOFF_WINDOW = 0.25;
const CUT_DEADLINE_WINDOW = 0.9;
const CUT_RENDER_LEAD = 0.126;
const TRANSITION_RENDER_LEAD = 0.175;
const DEFOCUS_SEAM_PRIORITY_WINDOW = 0.09;
const DEFOCUS_SEAM_LEAD_EPSILON = 1e-6;
// Millisecond-quantized PTS can round 30 FPS source times up by half a tick.
const SOURCE_TIMESTAMP_TOLERANCE = 0.0005;
type CameraSource = ReturnType<typeof createReviewWebcamPreviewSource>;
const logger = createLogger({ namespace: 'video-review.preview' });
class PendingPresentation extends Error {
  constructor(readonly retryAfterCapture = false) {
    super();
  }
}
type Publication = {
  completed: PresentedFrame;
  prepared: Prepared;
  position?: ReturnType<NonNullable<PresentationInput['readPosition']>> | undefined;
  decodedGpuSource: boolean;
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
  private readonly decodedSourceFrames = new WeakSet<RenderFrame>();
  private readonly requestPositions = new WeakMap<
    object,
    ReturnType<NonNullable<PresentationInput['readPosition']>>
  >();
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
  } | null = null;
  private preparedSource: PreparedSourcePosition | null = null;
  private deadlineSample: Position | null = null;
  private readonly deadlineRequests = new WeakSet<object>();
  private readonly skippedRequests = new WeakSet<object>();
  private warmedBoundaries = new WeakSet<Boundaries[number]>();
  private sourceReady = false;
  private sourceUnsupported = false;
  private sourceDiscontinuity = true;
  private clockSample: { sourceTime: number; resultTime: number; position?: Position } | null =
    null;
  private sourceFrameCallback: number | null = null;
  private renderer: Renderer;
  private rendererPreference: VideoPreviewRenderer;
  private readonly scheduler: ReturnType<
    typeof createReviewPreviewPresentation<Description, Prepared, RenderFrame, Publication>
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
      this.maximumInFlight
    );
    this.rendererPreference = this.latest().input.preferences.renderer ?? 'gpu';
    this.renderer = this.createRenderer();
    this.scheduler = createReviewPreviewPresentation({
      ...createReviewPresentationPaintClock(),
      allowPreparedPlayingFrames: true,
      canCoalesceInteraction: canCoalescePresentationInteraction,
      canAdoptPlayingScene: this.canAdoptPlayingScene,
      maximumInFlight: (description) =>
        description.renderer === 'legacy' ? 1 : this.maximumInFlight(description.scene),
      now: () => performance.now(),
      sampleTime: this.sampleTime,
      fillPlaybackDeadlines: this.fillPlaybackDeadlines,
      canCapture: (request) => !this.skippedRequests.has(request),
      publicationReady: this.publicationReady,
      prepare: this.prepare,
      capture: this.capture,
      render: this.render,
      publish: (value, _request, fromPreviousScene) => this.publish(value, fromPreviousScene),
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
          this.releasePreparedSource();
          this.reportDecodedSurface(null);
          this.reportClock(false);
          this.scheduler.invalidate();
          this.status('failed');
        }
      },
    });
  }

  private sampleTime = (request?: object) => {
    let position = this.latest().input.readPosition?.();
    if (position) {
      if (!position.source || position.resultTime === null) throw new PendingPresentation();
      const liveResult = position.resultTime;
      this.prepareIncomingSource(position);
      if (request) {
        position = this.sampleCutDeadline(request, position, liveResult);
        this.requestPositions.set(request, position);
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

  private publicationReady = (request: { time: number }) => {
    if (!this.deadlineRequests.has(request)) return;
    const live = this.latest().input.readPosition?.();
    const sampled = this.requestPositions.get(request);
    if (
      !live ||
      !sampled ||
      live.epoch !== sampled.epoch ||
      live.mapRevision !== sampled.mapRevision ||
      live.resultTime === null
    )
      return true;
    return live.resultTime >= request.time;
  };

  private deadlineCut(resultTime: number) {
    if (
      this.front?.outputKind !== 'gpu-surface' ||
      this.rendererPreference !== 'gpu' ||
      this.current?.scene.webcam?.enabled ||
      this.sourceUnsupported
    )
      return;
    const plan = this.boundaryPlan;
    if (plan) return nearestReviewCut(plan.boundaries, resultTime, CUT_DEADLINE_WINDOW);
  }

  private fillPlaybackDeadlines = (): 3 | 4 | undefined => {
    if (!this.boundaryPlan || this.front?.outputKind !== 'gpu-surface') return;
    const time = this.latest().input.readPosition?.().resultTime;
    const cut = time == null ? undefined : this.deadlineCut(time);
    if (cut) return cut.kind === 'cut' ? 3 : 4;
  };

  private prioritizeDefocusSeam(
    plan: NonNullable<ManualPresentationSession['boundaryPlan']>,
    cut: Boundaries[number],
    live: Position,
    proposedTime: number,
    fps: number,
    validLast: number | null
  ) {
    const resultTime = live.resultTime;
    if (
      cut.kind !== 'gl' ||
      resultTime === null ||
      !Number.isFinite(fps) ||
      fps <= 0 ||
      resultTime >= cut.time ||
      proposedTime >= cut.time ||
      cut.time - resultTime > DEFOCUS_SEAM_PRIORITY_WINDOW ||
      proposedTime - resultTime > 1 / fps + DEFOCUS_SEAM_LEAD_EPSILON ||
      (validLast !== null && validLast >= cut.time)
    )
      return null;
    const snapshot = this.latest();
    const input = snapshot.input;
    if (
      !this.playing ||
      !input.playing ||
      this.interacting ||
      input.interacting ||
      !this.sourceReady ||
      (this.current ? hasReviewPreviewSourceFilters(this.current.scene) : false) ||
      hasReviewPreviewSourceFilters(input.scene)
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
    if (
      !plan.transitions.some(
        (transition) =>
          transition.type === 'gl' &&
          transition.seam === cut.time &&
          transition.selection.name === 'DefocusBlur'
      )
    )
      return null;
    const seamIndex = plan.segments.findIndex(
      (segment) =>
        segment.kind !== 'cut' && segment.resultStart <= cut.time && cut.time < segment.resultEnd
    );
    const seamSegment = plan.segments[seamIndex];
    if (!seamSegment || seamSegment.kind === 'freeze' || `video:${seamIndex}` !== targetSegmentId)
      return null;
    const seamBlend = snapshot.cut.read(cut.time, false);
    if (
      !seamBlend ||
      seamBlend.failed ||
      !seamBlend.frames ||
      !seamBlend.lease?.active ||
      seamBlend.blend.plan.type !== 'gl' ||
      seamBlend.blend.plan.seam !== cut.time ||
      seamBlend.blend.plan.selection.name !== 'DefocusBlur'
    )
      return null;
    return { time: cut.time, index: seamIndex, blend: seamBlend };
  }

  private sampleCutDeadline(request: object, live: Position, resultTime: number): Position {
    const last = this.deadlineSample;
    const validLast =
      last?.epoch === live.epoch && last.mapRevision === live.mapRevision ? last.resultTime : null;
    const plan = this.boundaryPlan;
    const cut = this.deadlineCut(resultTime);
    if (plan?.mapRevision === live.mapRevision && cut) {
      this.deadlineRequests.add(request);
      const fps = this.current?.fps ?? 30;
      const lead = cut.kind === 'cut' ? CUT_RENDER_LEAD : TRANSITION_RENDER_LEAD;
      const proposedTime = nextReviewCutDeadline(resultTime, cut.time, fps, lead, validLast);
      if (proposedTime === null) {
        this.skippedRequests.add(request);
        return live;
      }
      const proposedIndex = plan.segments.findIndex(
        (segment) =>
          segment.kind !== 'cut' &&
          segment.resultStart <= proposedTime &&
          proposedTime < segment.resultEnd
      );
      const proposedSegment = plan.segments[proposedIndex];
      const promoted =
        proposedSegment &&
        proposedSegment.kind !== 'freeze' &&
        proposedSegment.resultEnd === cut.time &&
        live.source?.kind === 'video' &&
        live.source.segmentId === `video:${proposedIndex}`
          ? this.prioritizeDefocusSeam(plan, cut, live, proposedTime, fps, validLast)
          : null;
      const time = promoted?.time ?? proposedTime;
      const index = promoted?.index ?? proposedIndex;
      const segment = plan.segments[index];
      const blend = promoted?.blend ?? this.latest().cut.read(time, false);
      if (segment && segment.kind !== 'freeze' && (!blend || blend.frames)) {
        const segmentId = `video:${index}`;
        if (
          segmentId === live.source?.segmentId ||
          (this.preparedSource?.ready &&
            this.preparedSource.boundary.incoming?.segmentId === segmentId)
        ) {
          const sourceTime = reviewSegmentSourceTime(segment, time);
          const mediaTime =
            sourceTime + SOURCE_TIMESTAMP_TOLERANCE < segment.sourceEnd
              ? sourceTime + SOURCE_TIMESTAMP_TOLERANCE
              : sourceTime;
          const sampled: Position = {
            ...live,
            resultTime: time,
            source: { kind: 'video', sourceTime, mediaTime, segmentId },
          };
          this.deadlineSample = sampled;
          return sampled;
        }
      }
    }
    if (validLast !== null && resultTime <= validLast) this.skippedRequests.add(request);
    else this.deadlineSample = null;
    return live;
  }

  private prepare = async (
    request: { scene: Description; generation: string; time: number },
    signal: AbortSignal
  ) => {
    const position = this.latest().input.readPosition?.();
    if (position) this.requestPositions.set(request, { ...position });
    if (position && (!position.source || position.resultTime === null))
      throw new PendingPresentation();
    if (this.contextLost) throw new Error('Preview context lost');
    if (this.latest().input.backgroundPending) throw new PendingPresentation();
    const rendererPreference = request.scene.renderer ?? 'gpu';
    if (this.rendererPreference !== rendererPreference) {
      // The presentation scheduler drains the previous render before preparing this scene.
      this.renderer.dispose();
      this.resetSource();
      this.rendererPreference = rendererPreference;
      this.renderer = this.createRenderer();
      this.admission.resetAssets();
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
    const transition = this.latest().cut.read(this.resultTime);
    if (transition?.failed) throw new Error('Transition preview unavailable');
    if (transition && (!transition.frames || !transition.lease?.active))
      throw new PendingPresentation();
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
        this.renderer.prepare(this.rendererScene(current.scene), current.dimensions, signal)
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
      input.backgroundPending ||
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
    const transition = cut.read(time, liveResult == null || liveResult >= time);
    if (transition?.failed) throw new Error('Transition preview unavailable');
    if (transition && (!transition.frames || !transition.lease?.active))
      throw new PendingPresentation();
    if (request) {
      const input = this.latest().input;
      const sampled = this.requestPositions.get(request);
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
    if (!borrow) return this.captureFrame(description, video, prepared, time, transition, signal);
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
      const captured = this.captureFrame(description, video, prepared, time, transition, signal);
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

  private captureFrame(
    description: Description,
    video: HTMLVideoElement,
    prepared: Prepared,
    time: number,
    transition: Parameters<typeof captureReviewPreviewFrame>[0]['transition'],
    signal: AbortSignal
  ) {
    const sourceTime = this.latest().input.playing
      ? this.clockSample?.resultTime === time
        ? this.clockSample.sourceTime
        : video.currentTime
      : description.sourceTime;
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
      return primary ?? this.captureDecoded(args, sourceTime, signal);
    }
    return (async () => {
      let captured = primary;
      let camera: Awaited<ReturnType<typeof capturePresentationCamera>>;
      const evidence = this.cameraEvidence;
      try {
        camera = await capturePresentationCamera(
          snapshot,
          sourceTime,
          time,
          cameraState,
          cameraSource,
          this.admission.cameraResources,
          signal
        );
        signal.throwIfAborted();
        if (this.disposed || this.cameraSource !== cameraSource) throw new PendingPresentation();
        captured ??= await this.captureDecoded(args, sourceTime, signal);
        signal.throwIfAborted();
        const primaryFrame = captured;
        const cameraFrame = camera;
        captured = undefined;
        camera = undefined;
        const result = attachReviewPreviewCamera(primaryFrame, cameraFrame);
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

  private releasePreparedSource(disposal: 'cancel' | 'drain' = 'cancel') {
    const prepared = this.preparedSource;
    this.preparedSource = null;
    prepared?.controller.abort();
    if (!prepared) return;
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
    if (
      previous?.kind !== 'cut' ||
      !next ||
      next.kind === 'cut' ||
      next.kind === 'freeze' ||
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
      now < prepared.boundary.time - SOURCE_PREPARATION_LEAD ||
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
    if (!this.matchesPreparedSource(prepared, input, binding, segments)) return false;
    prepared.retainedAcrossRefresh = true;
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
        mapRevision: position.mapRevision,
        edits,
        duration,
        regions,
        transitions: cut.plans,
        boundaries: buildReviewPreviewBoundaries(segments, cut.plans, regions),
      };
    }
    const prepared = this.preparedSource;
    if (
      prepared &&
      this.boundaryPlan &&
      this.matchesPreparation(prepared, position) &&
      this.matchesPreparedSource(prepared, input, binding, this.boundaryPlan.segments) &&
      now <= prepared.boundary.time + SOURCE_HANDOFF_WINDOW
    )
      return;
    this.releasePreparedSource();
    const boundary = this.boundaryPlan?.boundaries.find(
      (item) => item.incoming && item.time > now && item.time <= now + SOURCE_PREPARATION_LEAD
    );
    if (!boundary?.incoming) return;
    const demand = this.sourceDemand(boundary.incoming.time);
    const owner: PreparedSourcePosition = {
      boundary,
      provider: createPreviewSourceProvider(),
      controller: new AbortController(),
      sourceIdentity: input.sourceIdentity,
      file: binding.file,
      demand,
      mapRevision: position.mapRevision,
      epoch: position.epoch,
      seekRevision: input.seekRevision,
      ready: false,
      retainedAcrossRefresh: false,
    };
    this.preparedSource = owner;
    void owner.provider.acquire([demand], owner.controller.signal).then(
      (lease) => {
        if (this.preparedSource === owner) owner.ready = lease !== null;
        lease?.release();
      },
      () => {
        // A speculative decoder failure leaves the current decoder responsible for capture.
      }
    );
  }

  private promotePreparedSource(time: number) {
    const prepared = this.preparedSource;
    if (!prepared?.ready) return;
    const position = this.clockSample?.position;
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
    this.preparedSource = null;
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
    const duration = this.video?.duration;
    // Native duration rounds to microseconds; the accepted endpoint retains container precision.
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
    const provider = (this.sourceProvider ??= createPreviewSourceProvider());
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
    signal: AbortSignal
  ) {
    this.promotePreparedSource(sourceTime);
    const incoming = this.preparedSource;
    const sampled = this.clockSample?.position;
    const futureProvider =
      incoming?.ready &&
      sampled?.source?.mediaTime === sourceTime &&
      sampled.resultTime === args.time &&
      sampled.source.segmentId === incoming.boundary.incoming?.segmentId &&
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
      } else
        lease = await provider.acquire(
          [this.sourceDemand(sourceTime)],
          signal,
          freezeCandidate ? { discontinuity, sampleIdentity: true } : { discontinuity }
        );
      signal.throwIfAborted();
      if (
        this.disposed ||
        (this.sourceProvider !== provider &&
          this.preparedSource?.provider !== provider &&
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
        boundary.time >= frame.resultTime + period * 2 &&
        boundary.time <= frame.resultTime + SOURCE_PREPARATION_LEAD &&
        !this.warmedBoundaries.has(boundary)
    );
    if (!candidate) return;
    const resultTime = candidate.time + period / 2;
    const transition = this.latest().cut.read(resultTime, false);
    if (transition && (!transition.frames || !transition.lease?.active)) return;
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

  private upcomingAnnotatedGlTransition(frame: RenderFrame) {
    if (!this.playing || !this.boundaryPlan || !this.current?.scene.annotationEffects?.lane.enabled)
      return;
    const period = 1 / (frame.fps ?? 30);
    for (const candidate of this.boundaryPlan.boundaries) {
      if (
        candidate.kind !== 'gl' ||
        candidate.time < frame.resultTime + period * 2 ||
        candidate.time > frame.resultTime + SOURCE_PREPARATION_LEAD ||
        this.warmedBoundaries.has(candidate)
      )
        continue;
      const plan = this.boundaryPlan.transitions.find(
        (entry) => entry.type === 'gl' && candidate.time === entry.seam - entry.before
      );
      if (plan?.type === 'gl') return { boundary: candidate, selection: plan.selection };
    }
    return undefined;
  }

  private beforePresentationDraw(
    request: object,
    releaseWarmupClaim?: () => void
  ): (() => void) | undefined {
    if (!this.playing || this.interacting || this.rendererPreference !== 'gpu') return undefined;
    if (!this.deadlineRequests.has(request)) return undefined;
    const sampled = this.requestPositions.get(request);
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

  private render = async (
    prepared: Prepared,
    frame: RenderFrame,
    request: { deadlineSlots?: 3 | 4 },
    signal: AbortSignal
  ) => {
    const boundary = this.upcomingGpuBoundary(frame);
    const beforePresentationDraw = this.beforePresentationDraw(request, boundary?.releaseClaim);
    const presentationFrame = {
      ...frame,
      playback: this.playing,
      ...(request.deadlineSlots ? { deadlineSlots: request.deadlineSlots } : {}),
      ...(boundary ? { boundary: boundary.value } : {}),
      ...(beforePresentationDraw ? { beforePresentationDraw } : {}),
    };
    const completed = await reviewExportPhase(signal, 'compose', () =>
      this.renderer.renderPresentation(prepared, presentationFrame, signal, (size, backend) => {
        const host = this.latest().input.host.current;
        if (!host || this.disposed) throw new PendingPresentation();
        const output = this.admission.resources.presentationCanvas(size, backend);
        try {
          if (output.canvas.parentElement !== host) {
            this.attachCanvas(host, output.canvas);
          }
          return output;
        } catch (error) {
          output.release();
          throw error;
        }
      })
    ).finally(() => boundary?.release?.());
    if (completed.outputKind === 'gpu-surface' && !signal.aborted && !this.disposed) {
      const glTransition = this.upcomingAnnotatedGlTransition(frame);
      if (
        glTransition &&
        this.renderer.prepareGlTransition?.(prepared, glTransition.selection, signal)
      )
        this.warmedBoundaries.add(glTransition.boundary);
    }
    let transferred = false;
    return {
      value: {
        completed,
        prepared,
        position: this.requestPositions.get(request),
        decodedGpuSource: this.decodedSourceFrames.has(frame),
        retain() {
          transferred = true;
        },
      },
      release() {
        if (!transferred) completed.release();
      },
    };
  };

  private attachCanvas(host: HTMLDivElement, canvas: HTMLCanvasElement) {
    canvas.className = 'pointer-events-none absolute inset-0 h-full w-full';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.opacity = '0';
    canvas.style.willChange = 'opacity';
    canvas.style.backgroundColor = '#000';
    host.appendChild(canvas);
  }

  private publishCanvas(host: HTMLDivElement, value: Publication) {
    const canvas = value.completed.canvas;
    const previous = this.front;
    if (canvas.parentElement !== host) this.attachCanvas(host, canvas);
    canvas.style.opacity = '1';
    canvas.dataset['previewFront'] = 'true';
    if (previous && previous.canvas !== canvas) {
      previous.canvas.style.opacity = '0';
      previous.canvas.dataset['previewFront'] = 'false';
    }
    // The deadline queue can retain one output beyond the two ordinary WebGPU requests.
    const ordinaryHidden = this.rendererPreference === 'gpu' ? 2 : 1;
    const maximumHidden = this.fillPlaybackDeadlines() ?? ordinaryHidden;
    let hidden = 0;
    for (const child of [...host.children])
      if (
        child !== canvas &&
        (!(child instanceof HTMLCanvasElement) ||
          child.width !== canvas.width ||
          child.height !== canvas.height ||
          hidden++ >= maximumHidden)
      )
        child.remove();
    this.front = value.completed;
    value.retain();
    previous?.release();
  }

  private publish(value: Publication, fromPreviousScene = false) {
    const gpuSurface =
      value.completed.outputKind === 'gpu-surface' && value.completed.renderer?.backend === 'gpu';
    if (fromPreviousScene && (!value.decodedGpuSource || !gpuSurface)) return false as const;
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
      value.position.source.segmentId !== position?.source?.segmentId
    )
      return false as const;
    const host = this.latest().input.host.current;
    if (!host) throw new PendingPresentation();
    this.publishCanvas(host, value);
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
      value.decodedGpuSource &&
      gpuSurface &&
      !this.current?.scene?.webcam?.enabled &&
      !input.scene?.webcam?.enabled &&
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
    this.reportBounds(value.prepared.watermarkBounds);
    this.status('ready');
  }

  private onError = (error: unknown) => {
    this.waiting = error instanceof PendingPresentation;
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
    const captured = this.clockSample?.position;
    // The decoded preview follows the transport. Correcting its native audio element cannot
    // invalidate a frame request from the same transport command and map.
    if (
      this.playing &&
      this.rendererPreference === 'gpu' &&
      this.sourceReady &&
      !this.sourceUnsupported &&
      position?.source &&
      captured?.epoch === position.epoch &&
      captured.mapRevision === position.mapRevision &&
      (!this.video?.paused || (input.playing && this.isFreezeEntryNativeSeek(position)))
    )
      return;
    if (
      this.preparedSource &&
      (!position || !this.matchesPreparation(this.preparedSource, position))
    )
      this.releasePreparedSource();
    this.sourceDiscontinuity = true;
    this.renderer.cancelWarmAnnotations?.();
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
          this.ready();
        },
        ready: (visible) => {
          if (this.disposed) return;
          this.cameraState = { ...this.cameraState, ready: visible };
          this.reportCamera(this.cameraState);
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
    if (this.current !== description || this.sequence !== generation || !active || !input.playing)
      this.renderer.cancelWarmAnnotations?.();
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
      description.scene?.webcam?.enabled ||
      input.scene?.webcam?.enabled ||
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
    this.renderer = this.createRenderer();
    this.admission.resetAssets();
    this.contextLost = false;
    this.reportClock(this.playing);
    this.status('pending');
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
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

/** Camera readiness is independent of the atomic source-frame lease and native transport. */
async function capturePresentationCamera(
  snapshot: PresentationSnapshot,
  sourceTime: number,
  resultTime: number,
  state: PresentationCameraState,
  source: CameraSource | null,
  resources: RenderResources,
  signal: AbortSignal
) {
  const binding = snapshot.input.webcam;
  if (!binding) return undefined;
  if (state.phase === 'failed') throw new Error('Camera preview unavailable');
  if (state.phase !== 'ready' || !source) throw new PendingPresentation();
  const mapped = quickEditWebcamFrameAt(binding.settings, sourceTime, state.duration, resultTime);
  if (!mapped) return undefined;
  const screen = quickEditWebcamScreenPlacementAt(binding.settings, sourceTime, resultTime);
  const split = screen.width < 1 || screen.height < 1 || !!screen.clip || !!screen.cameraOverlay;
  const selected =
    !binding.disabled && ['webcam', 'webcam-position'].includes(binding.editor.selection.kind);
  const result = await source.captureFrame(
    {
      sourceTime,
      resultTime,
      settings: binding.settings,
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
