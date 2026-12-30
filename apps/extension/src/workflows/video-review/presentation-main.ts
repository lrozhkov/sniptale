import { excludeLayerVisuals } from '../../features/video/review/montage/layer-content';
import { canvasCursorMotions } from '../../features/video/review/montage/events';
import { createSequenceDrawing } from './sequence-draw';
import {
  acquireSequenceFrame,
  previewClipResize,
  type ClipResizePreview,
  type ReviewSequenceExecution,
} from './sequence-frames';
import { originalSource, type ReviewOriginal } from './original-source';
import type { ReviewRecordingRenderSource } from './recording-render';
import { createPresentationDecoder } from './presentation-decoder';
import {
  createPreviewSourceProvider,
  isolatedSourceOpener,
  readPreviewSourceLeadingSampleTime,
  reviewSourceTimeOnGrid,
  type PreviewSourceBinding,
  type PreviewSourceLease,
} from '../video/preview-source';
import { ALL_FORMATS, Input, VideoSampleSink, type InputAudioTrack } from 'mediabunny';
import type { PresentationCandidate } from '../../features/video/review/presentation-sequence';
import type { ReviewEdit } from '../../features/video/review/types';
import { buildReviewTimeMap, reviewSegmentSourceTime } from '../../features/video/review/timeline';
import { projectQuickEditSourceStyles } from '../../features/video/review/advanced/source-style';
import type { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import type { CanvasCommentExport } from '../../features/video/review/comments';
import type { ReviewClickCue } from '../../features/video/review/click-animation';
import type { ReviewKeyCue } from '../../features/video/review/key-animation';
import { planReviewCutTransitions, reviewCutTransitionAt } from '../../features/video/review/cuts';
import { createReviewDecodedSampleSink } from './decoded-video-sample';
import { createReviewTransitionFrames } from './cut-transition-frames';
import { createReviewWebcamRenderer } from './render-webcam';
import { createReviewPreviewRenderer } from './render-preview';
import { prepareReviewExportFonts, prepareReviewTitleFonts } from './render-fonts';
import { resolveReviewPreviewStyleTransitionAtTime } from './preview-source-style';
import { planReviewPreviewFrameInputs } from './preview-frame-inputs';
import { createPreviewRenderResources } from './preview-render-resources';
import { resolvePreviewRenderAllocation } from './preview-render-allocation';
import type { PreviewRenderAllocationInput } from './preview-render-allocation';
import type { ReviewMediaIndex } from './media-index';
import { QuickEditExportUnavailable } from './export-unavailable';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';

type Renderer = ReturnType<typeof createReviewPreviewRenderer>;
type PresentedOutput = Awaited<ReturnType<Renderer['renderPresentation']>>;
type CanvasOutput = Awaited<ReturnType<Renderer['render']>>;
type RenderOutput = PresentedOutput | CanvasOutput;
type RenderPrepared<Output extends RenderOutput> = (
  prepared: Parameters<Renderer['render']>[0],
  frame: Parameters<Renderer['render']>[1],
  signal: AbortSignal
) => Promise<Output>;
type Scene = Parameters<Renderer['prepare']>[0];
export type ReviewAdvisorySceneOverride = Partial<
  Pick<Scene, 'zoomRegions' | 'annotationEffects' | 'cursorMotions' | 'webcam'>
> & { clipResize?: ClipResizePreview };
type Frame = Parameters<Renderer['render']>[1];
type SampleSink = ReturnType<typeof createReviewDecodedSampleSink>;
type Camera = Awaited<ReturnType<typeof createReviewWebcamRenderer>>;
type PrimaryCapture =
  | { binding: PreviewSourceBinding; lease: PreviewSourceLease; sample?: never }
  | {
      sample: NonNullable<Awaited<ReturnType<SampleSink['getSample']>>>;
      lease?: never;
      binding?: never;
    };
interface ActiveRenderJob {
  readonly id: number;
  readonly scene: Scene;
  readonly sourceTime: number;
  readonly resultTime: number;
  readonly sourceBytes: number | null;
  readonly cameraBytes: number | null;
  readonly transitionBytes: readonly [number, number] | null;
  readonly directGpuOutput: boolean;
  readonly parallelEligible: boolean;
}
import type { ExportEnhancer } from '../../features/video/composition/export-enhancement/enhancer';

export interface ReviewPresentationMainInput {
  montage?: ReviewSequenceExecution;
  /** Strict outputs require the selected interval or sampled picture. Live preview may recover. */
  requiredFonts?: 'range' | 'bookend' | { time: number };
  /** Advisory preview shares the existing global presentation envelope. */
  outerFadePlan?: Scene['outerFadePlan'] | undefined;
  /** Frame consumers release endpoints after completion; sequential export can retain one pair. */
  transitionFrameRetention?: 'frame' | 'transition';
  renderer?: import('../../features/video/preview/preferences').VideoPreviewRenderer;
  /** The presentation consumer can select prepared GPU execution for its own render. */
  preparedScene?: boolean | undefined;
  cacheExportShadow?: boolean;
  /** Bounded export pipelines can hold one frame in encode while rendering the next. */
  maximumLeasedFrames?: 1 | 2;
  /** Strict CFR GPU exports can overlap up to two same-scene compositions in flight. */
  maximumInFlight?: 1 | 2;
  /** An advisory consumer owns an independent position in the common preview decoder. */
  advisorySourceUrl?: string;
  /** Only a speculative open may prepare the paused layer's spatial renderer. */
  idlePreparation?: boolean;
  prepareTransitions?: boolean;
  /** Strict exports admit all endpoints used by their output schedule before rendering. */
  validateTransitionEndpoints?: boolean;
  exportEnhancer?: ExportEnhancer;
  recordingHistory?: ReviewRecordingRenderSource;
  file: ReviewOriginal<Blob>;
  index: ReviewMediaIndex;
  edits: readonly ReviewEdit[];
  /** Full source edits keep standalone transition timing across temporary fragment cuts. */
  transitionFragment?: { edits: readonly ReviewEdit[]; offset: number };
  captionTimeMap?: readonly ReviewTimeSegment[];
  effectSnapshots?: readonly ReviewAnnotationEffectSnapshot[];
  fps?: number;
  /** Repeatable export/preview lattice; sparse probes supply only their selected candidates. */
  plannedCandidates?: () => Iterable<PresentationCandidate>;
  /** Cached presentation joins replace these whole main compositions with endpoints. */
  skipCameraSchedule?: (candidate: PresentationCandidate) => boolean;
  /** Repeatable ordinary-export output times, before the fragment offset; not source PTS. */
  plannedMainTimes?: () => Iterable<number>;
  effective: ReturnType<typeof resolveQuickEditEffectiveState>;
  comments?: readonly CanvasCommentExport[];
  clickCues?: readonly ReviewClickCue[];
  keyCues?: readonly ReviewKeyCue[];
  fragmentOffset: number;
  dimensions: Parameters<Renderer['prepare']>[1];
  readAsset(assetId: string): Promise<Blob | null>;
  signal: AbortSignal;
}

/** One offline decoder lifetime; pixels use the same prepared scene as manual preview. */
export async function createReviewPresentationMain(args: ReviewPresentationMainInput) {
  args.signal.throwIfAborted();
  const owner = new PresentationMain(args);
  try {
    await owner.open();
    return {
      render: ((
        candidate: PresentationCandidate,
        options?: {
          heldMainLocalTime?: number;
          cameraEndpoint?: true;
          output?: 'canvas2d' | 'gpu-surface';
          signal?: AbortSignal;
        }
      ) => owner.render(candidate, options)) as PresentationMain['render'],
      renderAtTime: ((
        localTime: number,
        signal?: AbortSignal,
        options?: { output?: 'canvas2d' | 'gpu-surface' }
      ) => owner.renderAtTime(localTime, signal, options)) as PresentationMain['renderAtTime'],
      renderAdvisoryAtTime: owner.renderAdvisoryAtTime.bind(owner),
      get readingAdvisorySource() {
        return owner.readingAdvisorySource;
      },
      /** Borrowed from the same Input; expires on disposal or cancellation. */
      audioTrack: owner.audioTrack,
      dispose: owner.dispose,
    };
  } catch (error) {
    owner.dispose();
    throw error;
  }
}

class PresentationMain {
  audioTrack: InputAudioTrack | null = null;
  private readonly input: Input;
  private readonly controller = new AbortController();
  private readonly resources = createPreviewRenderResources({
    maximumManagedBytes: 1,
    maximumCanvases: 1,
  });
  private readonly segments;
  private readonly transitions;
  private readonly renderer: Renderer;
  private scene: Scene | null = null;
  private sink: SampleSink | null = null;
  private transitionSink: SampleSink | null = null;
  private decoder: ReturnType<typeof createPresentationDecoder> | null = null;
  private readonly advisoryProvider;
  private readonly drawing;
  private advisorySourceTime: number | undefined;
  private advisoryUnsupported = false;
  private camera: Camera | null = null;
  private resolution = 0;
  private leadingSampleTime: number | undefined;
  private readonly maxInFlight: 1 | 2;
  private disposed = false;
  private retired = false;
  private capturing = false;
  private capturingJob: ActiveRenderJob | null = null;
  private nextJobId = 0;
  private frameGeneration = 0;
  private readonly activeJobs = new Set<ActiveRenderJob>();
  private readonly captureQueue: Array<() => void> = [];
  private readonly stateWaiters = new Set<() => void>();
  private readonly fronts = new Set<RenderOutput>();
  private liveOutput = false;
  private retainedTransitionBytes: readonly [number, number] | null = null;
  private transitionFrames: ReturnType<typeof createReviewTransitionFrames> | null = null;
  private transitionPlan: ReturnType<typeof planReviewCutTransitions>[number] | null = null;
  private transitionReservations: { release(): void }[] = [];
  private assets: PreviewRenderAllocationInput['assets'] = {
    headerBitmap: null,
    backgroundBitmap: null,
    watermark: null,
    previousWatermarkCache: null,
  };

  constructor(private readonly args: ReviewPresentationMainInput) {
    this.maxInFlight =
      args.maximumInFlight === 2 &&
      args.renderer === 'gpu' &&
      Boolean(args.preparedScene) &&
      !args.exportEnhancer &&
      !args.advisorySourceUrl
        ? 2
        : 1;
    this.segments = buildReviewTimeMap(args.index.duration, args.edits).filter(
      (part) => part.kind !== 'cut'
    );
    if (!this.segments.length || !Number.isFinite(args.fragmentOffset) || args.fragmentOffset < 0)
      throw new Error('Invalid main presentation range');
    this.transitions = planReviewCutTransitions(
      args.index.duration,
      args.edits,
      args.transitionFragment
    );
    this.input = new Input({ source: originalSource(args.file), formats: ALL_FORMATS });
    this.drawing = args.montage
      ? createSequenceDrawing({
          readAsset: args.readAsset,
          ...(args.advisorySourceUrl ? { preview: 'advisory' as const } : {}),
          // The mounted hover reader has its own decoder position. Keep the full
          // logical raster for handoff and leave the export pixel path unchanged.
          useGpu: () => !!args.advisorySourceUrl && args.renderer === 'gpu' && !args.exportEnhancer,
        })
      : undefined;
    this.advisoryProvider =
      args.advisorySourceUrl || args.montage
        ? createPreviewSourceProvider({
            preparedPlayback: true,
            bidirectional: true,
            ...(args.montage?.isolatedSource
              ? { open: isolatedSourceOpener(args.montage.isolatedSource) }
              : {}),
          })
        : undefined;
    this.renderer = createReviewPreviewRenderer({
      resources: this.resources,
      renderer: args.renderer ?? 'legacy',
      preparedScene: args.preparedScene,
      cacheExportShadow: args.cacheExportShadow === true,
      ...(this.maxInFlight === 2 ? { maximumInFlight: 2 } : {}),
      ...(args.prepareTransitions ? { prepareTransitions: true } : {}),
      ...(args.exportEnhancer ? { exportEnhancer: args.exportEnhancer } : {}),
      readAsset: args.readAsset,
      allocation: {
        describe: this.graph,
        replaceLimits: (limits) => this.resources.replaceLimits(limits),
      },
    });
    args.signal.addEventListener('abort', this.dispose, { once: true });
  }

  private graph = () => {
    if (!this.scene) throw new Error('Main presentation is not ready');
    let front: RenderOutput | undefined;
    let previousProviderBytes: number | undefined;
    for (const candidate of this.fronts) {
      if (!front) front = candidate;
      if (candidate.outputKind === 'gpu-surface' && candidate.isRetiredProvider()) {
        front = candidate;
        previousProviderBytes = candidate.retainedProviderBytes();
        break;
      }
    }
    let totalSourceBytes = 0;
    let hasSourceBytes = false;
    let totalCameraBytes = 0;
    let hasCameraBytes = false;
    let transitionBytes: readonly [number, number] | null = null;
    let directGpu = false;
    let scene = this.scene;
    let resultTime = 0;
    let sourceTime = 0;
    for (const job of this.activeJobs) {
      if (job.sourceBytes !== null) {
        totalSourceBytes += job.sourceBytes;
        hasSourceBytes = true;
      }
      if (job.cameraBytes !== null) {
        totalCameraBytes += job.cameraBytes;
        hasCameraBytes = true;
      }
      if (job.transitionBytes) transitionBytes = job.transitionBytes;
      if (job.directGpuOutput) directGpu = true;
      scene = job.scene;
      resultTime = job.resultTime;
      sourceTime = job.sourceTime;
    }
    if (this.capturingJob) {
      if (this.capturingJob.sourceBytes !== null) {
        totalSourceBytes += this.capturingJob.sourceBytes;
        hasSourceBytes = true;
      }
      if (this.capturingJob.cameraBytes !== null) {
        totalCameraBytes += this.capturingJob.cameraBytes;
        hasCameraBytes = true;
      }
      if (this.capturingJob.transitionBytes) transitionBytes = this.capturingJob.transitionBytes;
      if (this.capturingJob.directGpuOutput) directGpu = true;
      scene = this.capturingJob.scene;
      resultTime = this.capturingJob.resultTime;
      sourceTime = this.capturingJob.sourceTime;
    }
    return resolvePreviewRenderAllocation({
      scene,
      dimensions: this.args.dimensions,
      resultTime,
      sourceTime,
      sourceAllocationBytes: hasSourceBytes ? totalSourceBytes : null,
      sourceBacking: scene.source,
      camera: { retainedBytes: null, activeBytes: hasCameraBytes ? totalCameraBytes : null },
      transitionBytes: transitionBytes ?? this.retainedTransitionBytes,
      previousFront: front ? { width: front.canvas.width, height: front.canvas.height } : null,
      ...(this.maxInFlight === 2 ? { maximumInFlight: 2 } : {}),
      ...((this.liveOutput || directGpu) &&
      this.args.renderer === 'gpu' &&
      !this.args.exportEnhancer
        ? { outputKind: 'gpu-surface' }
        : {}),
      ...(front?.outputKind ? { previousFrontKind: front.outputKind } : {}),
      ...(previousProviderBytes !== undefined ? { previousProviderBytes } : {}),
      assets: this.assets,
    });
  };

  async open() {
    const signal = this.controller.signal;
    // Both devices belong to this hover session. Start them with metadata reads,
    // before the queue commits to the source position of the first frame.
    const warmGpu =
      this.args.advisorySourceUrl && this.args.renderer === 'gpu' && !this.args.exportEnhancer;
    const device = warmGpu ? this.renderer.prepareDevice() : undefined;
    // A later style can be the only filter consumer. Only its acquire waits for this device.
    if (warmGpu && this.args.montage) {
      void this.drawing?.prepareFilters(this.args.montage.sequence, this.args.idlePreparation);
      if (this.args.idlePreparation && this.args.montage.layerContext)
        this.drawing?.prepareSpatial(this.args.montage.layerContext);
    }
    const video = await this.input.getPrimaryVideoTrack();
    signal.throwIfAborted();
    if (!video || video.codec !== this.args.index.videoCodec || !(await video.canDecode()))
      throw new QuickEditExportUnavailable(['video-encoder']);
    const source = this.args.montage?.canvas ?? {
      width: await video.getDisplayWidth(),
      height: await video.getDisplayHeight(),
    };
    this.resolution = this.args.montage ? 1000000 : await video.getTimeResolution();
    if (
      ![source.width, source.height, this.resolution].every(
        (value) => Number.isFinite(value) && value > 0
      )
    )
      throw new Error('Invalid main source dimensions or time resolution');
    this.leadingSampleTime = this.args.montage
      ? 0
      : await readPreviewSourceLeadingSampleTime(
          video,
          this.args.index.duration,
          signal,
          this.resolution
        );
    signal.throwIfAborted();
    const audio = await this.input.getPrimaryAudioTrack();
    signal.throwIfAborted();
    this.audioTrack = audio;
    const effective = this.args.effective;
    const documentSegments =
      this.args.captionTimeMap ?? buildReviewTimeMap(this.args.index.duration, this.args.edits);
    if (
      this.args.fragmentOffset > 0 &&
      (effective.captions || effective.annotationEffects || effective.sourceStyles?.length) &&
      !this.args.captionTimeMap
    )
      throw new Error('Fragment overlays require the full document time map.');
    const sourceStyles = effective.sourceStyles?.length
      ? projectQuickEditSourceStyles(effective.sourceStyles, documentSegments, {
          background: effective.background,
          ...(effective.windowHeader ? { windowHeader: effective.windowHeader } : {}),
          ...(effective.sourceFilters ? { sourceFilters: effective.sourceFilters } : {}),
        })
      : undefined;
    this.scene = {
      ...(this.args.outerFadePlan ? { outerFadePlan: this.args.outerFadePlan } : {}),
      source,
      sourceFilters: effective.sourceFilters,
      ...(sourceStyles?.length ? { sourceStyles } : {}),
      ...(effective.canvas ? { canvas: effective.canvas } : {}),
      background: effective.background,
      windowHeader: effective.windowHeader,
      watermark: effective.watermark,
      webcam: effective.webcam,
      cursorAppearance: effective.cursorAppearance,
      cursorMotions: canvasCursorMotions(
        this.args.montage?.layerContext?.sequence,
        effective.cursorMotions
      ),
      recordedCursor: this.args.montage?.layerContext ? undefined : effective.recordedCursor,
      zoomRegions: effective.zoomRegions,
      comments: (this.args.comments ?? []).filter((comment) => comment.renderToVideo),
      keys: this.args.keyCues ?? [],
      clicks: this.args.clickCues ?? [],
      ...(effective.annotationEffects
        ? {
            annotationEffects: {
              lane: effective.annotationEffects,
              snapshots: this.args.effectSnapshots ?? [],
              segments: documentSegments,
            },
          }
        : {}),
      ...(effective.captions
        ? {
            captions: {
              document: effective.text,
              settings: effective.captions,
              segments: documentSegments,
            },
          }
        : {}),
    };
    this.scene = excludeLayerVisuals(this.scene, this.args.montage?.sequence);
    const { montage, requiredFonts, fragmentOffset: start } = this.args;
    if (requiredFonts) {
      const range =
        requiredFonts === 'range'
          ? { start, end: start + this.segments.at(-1)!.resultEnd }
          : requiredFonts;
      await prepareReviewExportFonts(
        { ...effective, annotationEffects: this.scene.annotationEffects?.lane },
        documentSegments,
        range,
        signal,
        montage && { montage, positions: this.plannedPositions() }
      );
    } else {
      const layerTitles = montage?.layerContext?.content?.annotationEffects?.textClips;
      if (layerTitles?.length) await prepareReviewTitleFonts(layerTitles, signal);
    }
    this.sink = createReviewDecodedSampleSink(
      new VideoSampleSink(video),
      signal,
      await video.getDecoderConfig()
    );
    this.transitionSink = createReviewDecodedSampleSink(
      new VideoSampleSink(video),
      signal,
      await video.getDecoderConfig()
    );
    if (this.args.validateTransitionEndpoints && this.transitions.length)
      await this.validateTransitionEndpoints(signal);
    if (!this.args.montage && (this.args.plannedCandidates || this.args.plannedMainTimes)) {
      this.decoder = createPresentationDecoder(this.sink, () => this.plannedSourceTimes(), signal);
    }
    if (effective.webcam) {
      const camera = await createReviewWebcamRenderer(
        effective.webcam,
        this.args.readAsset,
        signal,
        this.decoder ? () => this.plannedPositions(true) : undefined
      );
      if (signal.aborted) {
        camera.dispose();
        signal.throwIfAborted();
      }
      this.camera = camera;
    }
    signal.throwIfAborted();
    if (this.args.recordingHistory) {
      const history = await this.args.recordingHistory.read(
        this.segments[0]!.sourceStart,
        this.args.fragmentOffset,
        {
          ...this.args.dimensions.backing,
          frameDuration: 1 / (this.args.fps ?? this.args.index.frameRate ?? 30),
        },
        signal
      );
      this.applyHistory(history);
    }
    if (effective.captions) {
      this.scene = { ...this.scene, webcamDuration: this.camera?.duration };
      if (this.args.fragmentOffset > 0 && !this.args.captionTimeMap)
        throw new Error('Fragment captions require the full document time map.');
      const prepared = await this.renderer.prepare(this.scene, this.args.dimensions, signal);
      try {
        // Caption layout conflicts are advisory in Gallery export/preview;
        // font and asset errors still throw from prepare().
        this.assets = prepared.allocationAssets;
      } finally {
        prepared.release();
      }
    }
    if (device) {
      await device;
      signal.throwIfAborted();
    }
  }

  private resolveHistoryScene(
    history: Awaited<ReturnType<ReviewRecordingRenderSource['read']>>
  ): Scene {
    const scene = this.scene!;
    const { zoomRegions, recordedCursor } = history.effective;
    if (
      scene.zoomRegions === zoomRegions &&
      scene.recordedCursor === recordedCursor &&
      scene.keys === history.keyCues &&
      scene.clicks === history.clickCues
    )
      return scene;
    return {
      ...scene,
      zoomRegions,
      recordedCursor,
      keys: history.keyCues,
      clicks: history.clickCues,
    };
  }

  private applyHistory(history: Awaited<ReturnType<ReviewRecordingRenderSource['read']>>) {
    this.scene = excludeLayerVisuals(
      this.resolveHistoryScene(history),
      this.args.montage?.sequence
    );
  }

  private applyAdvisorySceneOverride(scene: Scene, override?: ReviewAdvisorySceneOverride): Scene {
    if (!override) return scene;
    const zoomRegions =
      override.zoomRegions !== undefined ? override.zoomRegions : scene.zoomRegions;
    const annotationEffects =
      'annotationEffects' in override ? override.annotationEffects : scene.annotationEffects;
    const cursorMotions =
      'cursorMotions' in override ? override.cursorMotions : scene.cursorMotions;
    const webcam = 'webcam' in override ? override.webcam : scene.webcam;
    if (
      zoomRegions === scene.zoomRegions &&
      annotationEffects === scene.annotationEffects &&
      cursorMotions === scene.cursorMotions &&
      webcam === scene.webcam
    )
      return scene;
    const {
      annotationEffects: _annotationEffects,
      cursorMotions: _cursorMotions,
      webcam: _webcam,
      ...rest
    } = scene;
    return {
      ...rest,
      zoomRegions,
      ...(annotationEffects !== undefined ? { annotationEffects } : {}),
      ...(cursorMotions !== undefined ? { cursorMotions } : {}),
      ...(webcam !== undefined ? { webcam } : {}),
    };
  }

  private transitionUnavailable(plan: ReturnType<typeof planReviewCutTransitions>[number]) {
    const edit = this.args.edits.find((item) => item.id === plan.id);
    return new QuickEditExportUnavailable(['transition-frames'], [], [], {
      resultTime: plan.seam + this.args.fragmentOffset,
      sourceStart: edit?.start ?? plan.left.end,
      sourceEnd: edit?.end ?? plan.right.start,
    });
  }

  private async validateTransitionEndpoints(signal: AbortSignal) {
    const needed = new Set<ReturnType<typeof planReviewCutTransitions>[number]>();
    for (const position of this.plannedPositions()) {
      signal.throwIfAborted();
      const blend = reviewCutTransitionAt(position.localTime, this.transitions);
      if (blend) needed.add(blend.plan);
    }
    const frames = createReviewTransitionFrames(this.transitionSink!, signal, this.resolution);
    try {
      for (const plan of needed) {
        if (!(await frames.load(plan))) throw this.transitionUnavailable(plan);
      }
    } finally {
      frames.dispose();
    }
  }

  private *plannedSourceTimes() {
    for (const position of this.plannedPositions())
      yield { tick: position.tick, time: position.sampleTime };
  }

  private *plannedPositions(forCamera = false) {
    if (this.args.plannedMainTimes) {
      let tick = 0;
      for (const time of this.args.plannedMainTimes())
        yield { ...this.mapTime(time), tick: tick++ };
      return;
    }
    for (const candidate of this.args.plannedCandidates?.() ?? []) {
      if (
        candidate.segment !== 'main' ||
        candidate.mapping.kind !== 'main' ||
        candidate.mapping.holdLast ||
        (forCamera && this.args.skipCameraSchedule?.(candidate))
      )
        continue;
      yield { ...this.map(candidate, undefined), tick: candidate.tick };
    }
  }

  private map(candidate: PresentationCandidate, heldMainLocalTime: number | undefined) {
    const mapping = candidate.mapping;
    if (candidate.segment !== 'main' || mapping.kind !== 'main')
      throw new Error('Expected a main presentation candidate');
    const localTime = mapping.holdLast ? heldMainLocalTime : mapping.mainLocalTime;
    if (localTime === undefined || !Number.isFinite(localTime) || localTime < 0)
      throw new Error('A held main frame requires its last valid output clock');
    if (
      !Number.isFinite(mapping.globalMainTime) ||
      mapping.globalMainTime !== this.args.fragmentOffset + mapping.mainLocalTime
    )
      throw new Error('Invalid main presentation clock');
    return this.mapTime(localTime);
  }

  private montageTime(resultTime: number, localTime = resultTime - this.args.fragmentOffset) {
    return {
      sampleTime: resultTime,
      sourceTime: resultTime,
      sourceTimeGrid: undefined,
      resultTime,
      localTime,
    };
  }

  private mapTime(localTime: number) {
    const segment = this.segments.find(
      (part) => localTime >= part.resultStart && localTime < part.resultEnd
    );
    if (!Number.isFinite(localTime) || !segment) throw new Error('Invalid main source clock');
    if (this.args.montage) return this.montageTime(this.args.fragmentOffset + localTime, localTime);
    if (segment.kind === 'freeze') {
      const sourceTime = reviewSegmentSourceTime(segment, localTime);
      return {
        sampleTime: sourceTime,
        sourceTime,
        sourceTimeGrid: undefined,
        resultTime: this.args.fragmentOffset + localTime,
        localTime,
      };
    }
    const requested = reviewSegmentSourceTime(segment, localTime);
    const sourceTime = reviewSourceTimeOnGrid(
      requested,
      segment.sourceStart,
      segment.sourceEnd,
      this.resolution
    );
    if (sourceTime === null) {
      // A sub-tick remainder between a freeze and a cut can still be covered by
      // the original sample. Never round into the cut or borrow across a gap.
      const hold = this.segments[this.segments.indexOf(segment) - 1];
      if (
        hold?.kind !== 'freeze' ||
        hold.sourceEnd !== segment.sourceStart ||
        hold.frameTime === undefined ||
        hold.frameDuration === undefined ||
        hold.frameTime > requested ||
        requested >= hold.frameTime + hold.frameDuration
      )
        throw new Error('Main source interval has no representable tick');
      return {
        sampleTime: hold.frameTime,
        sourceTime: requested,
        sourceTimeGrid: undefined,
        resultTime: this.args.fragmentOffset + localTime,
        localTime,
      };
    }
    // Capture encoders can place the first video sample one frame after the media origin.
    // Decode that sample only inside the retained interval; scene and audio clocks keep their origin.
    const sampleTime =
      this.leadingSampleTime !== undefined &&
      sourceTime < this.leadingSampleTime &&
      this.leadingSampleTime < segment.sourceEnd
        ? this.leadingSampleTime
        : sourceTime;
    return {
      sampleTime,
      sourceTime,
      sourceTimeGrid: { start: segment.sourceStart, end: segment.sourceEnd },
      resultTime: this.args.fragmentOffset + localTime,
      localTime,
    };
  }

  /**
   * Caller releases the output before another candidate; decoder samples close after paint.
   * A held candidate requires the last non-held main clock from the frozen output lattice.
   */
  render(
    candidate: PresentationCandidate,
    options?: {
      heldMainLocalTime?: number;
      cameraEndpoint?: true;
      output?: 'canvas2d';
      signal?: AbortSignal;
    }
  ): Promise<CanvasOutput>;
  render(
    candidate: PresentationCandidate,
    options: {
      heldMainLocalTime?: number;
      cameraEndpoint?: true;
      output: 'gpu-surface';
      signal?: AbortSignal;
    }
  ): Promise<RenderOutput>;
  render(
    candidate: PresentationCandidate,
    options?: {
      heldMainLocalTime?: number;
      cameraEndpoint?: true;
      output?: 'canvas2d' | 'gpu-surface';
      signal?: AbortSignal;
    }
  ): Promise<RenderOutput>;
  async render(
    candidate: PresentationCandidate,
    options: {
      heldMainLocalTime?: number;
      cameraEndpoint?: true;
      output?: 'canvas2d' | 'gpu-surface';
      signal?: AbortSignal;
    } = {}
  ): Promise<RenderOutput> {
    const directGpu =
      options.output === 'gpu-surface' &&
      !options.cameraEndpoint &&
      this.args.renderer === 'gpu' &&
      !this.args.exportEnhancer;
    return this.renderFrame(
      this.map(candidate, options.heldMainLocalTime),
      candidate.tick,
      directGpu ? this.renderDirectPresentation : this.renderCanvas,
      candidate.tick,
      !options.cameraEndpoint && candidate.mapping.kind === 'main' && !candidate.mapping.holdLast,
      options.signal,
      directGpu
    );
  }

  /** Ordinary export preserves the original segment-relative frame schedule. */
  renderAtTime(
    localTime: number,
    signal?: AbortSignal,
    options?: { output?: 'canvas2d' }
  ): Promise<CanvasOutput>;
  renderAtTime(
    localTime: number,
    signal: AbortSignal | undefined,
    options: { output: 'gpu-surface' }
  ): Promise<RenderOutput>;
  renderAtTime(
    localTime: number,
    signal?: AbortSignal,
    options?: { output?: 'canvas2d' | 'gpu-surface' }
  ): Promise<RenderOutput>;
  async renderAtTime(
    localTime: number,
    signal?: AbortSignal,
    options?: { output?: 'canvas2d' | 'gpu-surface' }
  ): Promise<RenderOutput> {
    const generation = ++this.frameGeneration;
    const directGpu =
      options?.output === 'gpu-surface' &&
      this.args.renderer === 'gpu' &&
      !this.args.exportEnhancer;
    return this.renderFrame(
      this.mapTime(localTime),
      generation,
      directGpu ? this.renderDirectPresentation : this.renderCanvas,
      this.args.plannedMainTimes ? generation - 1 : undefined,
      true,
      signal,
      directGpu
    );
  }

  private renderCanvas: RenderPrepared<CanvasOutput> = (prepared, frame, signal) =>
    this.renderer.render(prepared, frame, signal);

  private renderDirectPresentation: RenderPrepared<PresentedOutput> = (prepared, frame, signal) =>
    this.renderer.renderPresentation(prepared, frame, signal, (size, backend) =>
      this.resources.presentationCanvas(size, backend)
    );

  get readingAdvisorySource() {
    return this.advisoryProvider?.readingInteractiveSample === true;
  }

  /** The mounted advisory consumer owns the completed live surface until replacement or handoff. */
  async renderAdvisoryAtTime(
    localTime: number,
    signal: AbortSignal,
    attach: (canvas: HTMLCanvasElement) => void,
    sceneOverride?: ReviewAdvisorySceneOverride
  ) {
    this.liveOutput = true;
    // The draft can extend past the saved timeline. Sample video and overlays at the same edge.
    const resize =
      this.args.montage && sceneOverride?.clipResize
        ? previewClipResize(this.args.montage, sceneOverride.clipResize)
        : undefined;
    return this.renderFrame(
      resize ? this.montageTime(resize.time) : this.mapTime(localTime),
      ++this.frameGeneration,
      (prepared, frame, interest) =>
        this.renderer.renderPresentation(prepared, frame, interest, (size, backend) => {
          const lease = this.resources.presentationCanvas(size, backend);
          try {
            attach(lease.canvas);
          } catch (error) {
            lease.release();
            throw error;
          }
          return {
            ...lease,
            release() {
              lease.canvas.remove();
              lease.release();
            },
          };
        }),
      undefined,
      true,
      signal,
      false,
      sceneOverride,
      resize?.execution
    );
  }

  private async readAdvisorySource(
    mapped: ReturnType<PresentationMain['mapTime']>,
    signal: AbortSignal
  ) {
    const url = this.args.advisorySourceUrl;
    if (!url || !this.advisoryProvider || this.advisoryUnsupported) return null;
    const lease = await this.advisoryProvider.acquire(
      [
        {
          id: 'source',
          url,
          time: mapped.sampleTime,
          rangeStart: 0,
          rangeEnd: this.args.index.duration,
          holdEnd: true,
          ...(mapped.sourceTimeGrid ? { sourceTimeGrid: mapped.sourceTimeGrid } : {}),
        },
      ],
      signal,
      {
        sampleIdentity: true,
        interactiveSeek: true,
        discontinuity:
          this.advisorySourceTime === undefined || mapped.sampleTime < this.advisorySourceTime,
      }
    );
    if (signal.aborted) {
      lease?.release();
      signal.throwIfAborted();
    }
    if (!lease) this.advisoryUnsupported = true;
    else this.advisorySourceTime = mapped.sampleTime;
    return lease;
  }

  private notifyStateChange() {
    for (const wake of [...this.stateWaiters]) wake();
  }

  private hasActiveSceneMismatch(scene: Scene): boolean {
    for (const job of this.activeJobs) {
      if (job.scene !== scene) return true;
    }
    return false;
  }

  private waitForCondition(predicate: () => boolean, signal: AbortSignal): Promise<void> {
    if (predicate()) return Promise.resolve();
    if (this.disposed) return Promise.reject(new Error('Main presentation frame is unavailable'));
    signal.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        this.stateWaiters.delete(check);
        signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(signal.reason);
      };
      const check = () => {
        if (this.disposed) {
          cleanup();
          reject(new Error('Main presentation frame is unavailable'));
          return;
        }
        if (signal.aborted) {
          onAbort();
          return;
        }
        if (predicate()) {
          cleanup();
          resolve();
        }
      };
      this.stateWaiters.add(check);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private acquireCaptureGate(signal: AbortSignal): Promise<void> {
    if (!this.capturing && this.captureQueue.length === 0) {
      this.capturing = true;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        const index = this.captureQueue.indexOf(grant);
        if (index !== -1) this.captureQueue.splice(index, 1);
        signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(signal.reason);
      };
      const grant = () => {
        signal.removeEventListener('abort', onAbort);
        if (this.disposed) {
          reject(new Error('Main presentation frame is unavailable'));
          this.grantNextCapture();
          return;
        }
        if (signal.aborted) {
          reject(signal.reason);
          this.grantNextCapture();
          return;
        }
        this.capturing = true;
        resolve();
      };
      this.captureQueue.push(grant);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private grantNextCapture() {
    if (this.capturing) return;
    const next = this.captureQueue.shift();
    if (next) next();
  }

  private async renderFrame<Output extends RenderOutput>(
    mapped: ReturnType<PresentationMain['mapTime']>,
    generation: number,
    draw: RenderPrepared<Output>,
    plannedTick?: number,
    useCameraSchedule = true,
    requestSignal?: AbortSignal,
    directGpuOutput = false,
    sceneOverride?: ReviewAdvisorySceneOverride,
    montage = this.args.montage
  ) {
    const signal = requestSignal
      ? AbortSignal.any([this.controller.signal, requestSignal])
      : this.controller.signal;
    const jobId = ++this.nextJobId;
    const sourceTime = mapped.sourceTime;
    const resultTime = mapped.resultTime;
    const leases: { release(): void }[] = [];
    const retainTransition =
      this.args.transitionFrameRetention === 'transition' ||
      (this.args.transitionFrameRetention !== 'frame' && !!this.args.advisorySourceUrl);
    const blend = reviewCutTransitionAt(mapped.localTime, this.transitions);
    const awaitAnnotationRetirement =
      !this.args.advisorySourceUrl && Boolean(this.args.preparedScene && !this.args.exportEnhancer);
    let holdsCaptureGate = false;
    let activeJob: ActiveRenderJob | undefined;
    let camera: Awaited<ReturnType<Camera['readFrame']>> = null;
    let primaryCapture: PrimaryCapture | undefined;
    let annotationInputs: Frame['annotationInputs'];
    let annotationInputsReleased = false;
    let unpublishedOutput: Output | undefined;
    let outputReleased = false;
    let hasPrimaryError = false;
    let raw: VideoFrame | undefined;
    let cameraRaw: VideoFrame | undefined;
    let prepared: Awaited<ReturnType<Renderer['prepare']>> | undefined;
    const releaseAnnotationInputs = () => {
      if (!annotationInputs || annotationInputsReleased) return undefined;
      annotationInputsReleased = true;
      return annotationInputs.release();
    };
    const releaseUnpublishedOutput = () => {
      if (!unpublishedOutput || outputReleased) return;
      outputReleased = true;
      unpublishedOutput.release();
    };
    const releaseCaptureGate = () => {
      if (!holdsCaptureGate) return;
      holdsCaptureGate = false;
      if (this.capturingJob?.id === jobId) this.capturingJob = null;
      this.capturing = false;
      this.grantNextCapture();
      if (this.disposed && this.canRetire()) this.retire();
    };
    try {
      if (this.maxInFlight === 2) {
        if (this.disposed) throw new Error('Main presentation frame is unavailable');
        signal.throwIfAborted();
        await this.acquireCaptureGate(signal);
        holdsCaptureGate = true;
        if (this.disposed) throw new Error('Main presentation frame is unavailable');
        signal.throwIfAborted();
        await this.waitForCondition(
          () =>
            this.activeJobs.size < this.maxInFlight && this.activeJobs.size + this.fronts.size < 3,
          signal
        );
      } else {
        if (
          this.disposed ||
          this.capturing ||
          this.activeJobs.size > 0 ||
          this.fronts.size >= this.maxFronts()
        )
          throw new Error('Main presentation frame is unavailable');
        this.capturing = true;
        holdsCaptureGate = true;
      }
      signal.throwIfAborted();
      const initialCaptureJob: ActiveRenderJob = {
        id: jobId,
        scene: this.scene!,
        sourceTime,
        resultTime,
        sourceBytes: null,
        cameraBytes: null,
        transitionBytes: null,
        directGpuOutput,
        parallelEligible: false,
      };
      this.capturingJob = initialCaptureJob;
      const fps = this.args.fps ?? this.args.index.frameRate ?? 30;
      let historyPrepared = false;
      let nextScene = this.scene!;
      let sceneChanged = false;
      if (this.args.recordingHistory) {
        const history = await this.args.recordingHistory.read(
          sourceTime,
          resultTime,
          { ...this.args.dimensions.backing, frameDuration: 1 / fps },
          signal
        );
        nextScene = this.resolveHistoryScene(history);
        sceneChanged = nextScene !== this.scene!;
        historyPrepared = true;
      }
      const jobScene = excludeLayerVisuals(
        this.applyAdvisorySceneOverride(nextScene, sceneOverride),
        montage?.sequence
      );
      const styleTransition = Boolean(
        resolveReviewPreviewStyleTransitionAtTime(jobScene, resultTime)
      );
      const hasActiveDifferentScene = this.hasActiveSceneMismatch(jobScene);
      const preBarrier =
        this.maxInFlight === 1 ||
        !directGpuOutput ||
        sceneChanged ||
        jobScene !== nextScene ||
        hasActiveDifferentScene ||
        Boolean(blend) ||
        styleTransition ||
        Boolean(this.camera) ||
        Boolean(jobScene.webcam?.enabled);
      if (preBarrier && this.activeJobs.size > 0) {
        await this.waitForCondition(() => this.activeJobs.size === 0, signal);
        signal.throwIfAborted();
      }
      if (sceneChanged) this.scene = nextScene;
      this.capturingJob = {
        ...initialCaptureJob,
        scene: jobScene,
      };
      if (this.transitionPlan !== (blend?.plan ?? null)) this.releaseTransition();
      if (blend && !this.transitionFrames) {
        this.transitionFrames = createReviewTransitionFrames(
          this.transitionSink!,
          retainTransition ? this.controller.signal : signal,
          this.resolution
        );
        this.transitionPlan = blend.plan;
      }
      prepared = await this.renderer.prepare(jobScene, this.args.dimensions, signal, jobScene);
      signal.throwIfAborted();
      this.assets = prepared.allocationAssets;
      const parallelEligible =
        this.maxInFlight === 2 &&
        !preBarrier &&
        this.renderer.maximumInFlight(jobScene, resultTime) === 2;
      if (!parallelEligible && this.activeJobs.size > 0) {
        await this.waitForCondition(() => this.activeJobs.size === 0, signal);
        signal.throwIfAborted();
      }
      const readPrimary = async (): Promise<PrimaryCapture> => {
        const lease = montage
          ? await acquireSequenceFrame(
              montage,
              this.drawing!,
              this.advisoryProvider!,
              resultTime,
              signal,
              this.args.advisorySourceUrl
                ? { interactiveSeek: true, sampleIdentity: true }
                : { discontinuity: false },
              fps
            )
          : this.args.advisorySourceUrl
            ? await this.readAdvisorySource(mapped, signal)
            : null;
        if (lease) {
          const binding = lease.bindings.get('source');
          if (!binding) {
            lease.release();
            throw new Error('Source frame is unavailable.');
          }
          return { binding, lease };
        }
        const sample = await (this.decoder
          ? this.decoder.read(plannedTick, mapped.sampleTime)
          : this.sink!.getSample(mapped.sampleTime));
        if (!sample) throw new Error('Source frame is unavailable.');
        return { sample };
      };
      const readEndpoints = async () => {
        const endpoints = blend ? await this.transitionFrames!.load(blend.plan) : null;
        signal.throwIfAborted();
        if (blend && !endpoints) throw this.transitionUnavailable(blend.plan);
        return endpoints;
      };
      const prepareInputs = (transition?: Frame['transition']) => {
        const inputs = this.renderer.prepareFrameInputs(
          prepared!,
          {
            resultTime,
            firstUse: resultTime,
            fps,
            ...(transition ? { transition } : {}),
          },
          signal
        );
        void inputs?.ready.catch(() => undefined);
        return inputs;
      };
      const readParallelInputs = async (
        readCamera: () =>
          | ReturnType<NonNullable<typeof this.camera>['readFrame']>
          | null
          | undefined
      ) => {
        if (!blend) annotationInputs = prepareInputs();
        // All three inputs have an independent source lifetime; drain started work before reusing it.
        const [primary, transition, cameraRead] = await Promise.allSettled([
          readPrimary(),
          readEndpoints(),
          readCamera() ?? null,
        ]);
        if (primary.status === 'fulfilled') primaryCapture = primary.value;
        if (cameraRead.status === 'fulfilled') camera = cameraRead.value ?? null;
        if (primary.status === 'rejected') throw primary.reason;
        if (transition.status === 'rejected') throw transition.reason;
        if (cameraRead.status === 'rejected') throw cameraRead.reason;
        const resolvedEndpoints = transition.value;
        if (blend && resolvedEndpoints)
          annotationInputs = prepareInputs({
            blend,
            frames: resolvedEndpoints,
            resultOffset: this.args.fragmentOffset,
          });
        await annotationInputs?.ready;
        return resolvedEndpoints;
      };
      const readPlannedCamera = () => {
        const webcam = jobScene.webcam;
        const inputs = planReviewPreviewFrameInputs(
          sourceTime,
          resultTime,
          webcam ? { settings: webcam, duration: this.camera?.duration } : undefined,
          blend ?? null
        );
        return inputs.camera?.kind === 'sample'
          ? this.camera?.readFrame(sourceTime, resultTime, undefined, inputs.camera.sample)
          : null;
      };
      const hasWebcamOverride = sceneOverride !== undefined && 'webcam' in sceneOverride;
      let endpoints: Awaited<ReturnType<typeof readEndpoints>>;
      if (this.args.advisorySourceUrl) {
        endpoints = await readParallelInputs(readPlannedCamera);
      } else if (awaitAnnotationRetirement) {
        endpoints = await readParallelInputs(() =>
          hasWebcamOverride
            ? readPlannedCamera()
            : this.camera
              ? this.camera.readFrame(
                  sourceTime,
                  resultTime,
                  useCameraSchedule ? plannedTick : undefined
                )
              : null
        );
      } else {
        primaryCapture = await readPrimary();
        signal.throwIfAborted();
        endpoints = await readEndpoints();
        camera =
          (await (hasWebcamOverride
            ? readPlannedCamera()
            : this.camera?.readFrame(
                sourceTime,
                resultTime,
                useCameraSchedule ? plannedTick : undefined
              ))) ?? null;
      }
      signal.throwIfAborted();
      // The read functions commit their leases only after the exact sample has been obtained.
      if (!primaryCapture) throw new Error('Source frame is unavailable.');
      const { binding: primaryBinding, sample: primarySample } = primaryCapture;
      const cameraSample = camera;
      if (this.args.renderer === 'gpu' && typeof VideoFrame !== 'undefined') {
        raw = primaryBinding
          ? primaryBinding.source.toVideoFrame?.()
          : primarySample!.toVideoFrame();
        if (cameraSample?.toVideoFrame) cameraRaw = cameraSample.toVideoFrame();
      }
      const sourceBytes = primaryBinding
        ? (raw?.allocationSize() ??
          primaryBinding.source.sourceWidth * primaryBinding.source.sourceHeight * 4)
        : primarySample!.allocationSize();
      const cameraBytes = cameraSample?.allocationBytes() ?? null;
      const transitionBytes: readonly [number, number] | null = endpoints
        ? [endpoints.left.allocationSize!(), endpoints.right.allocationSize!()]
        : null;
      activeJob = {
        id: jobId,
        scene: jobScene,
        sourceTime,
        resultTime,
        sourceBytes,
        cameraBytes,
        transitionBytes,
        directGpuOutput,
        parallelEligible,
      };
      this.capturingJob = null;
      this.activeJobs.add(activeJob);
      const orientation = primaryBinding
        ? primaryBinding.source.orientation
        : primarySample && { rotation: primarySample.rotation, flip: primarySample.flip };
      const omitRecordingHistory =
        this.maxInFlight === 2 && historyPrepared && !blend && !styleTransition;
      const frame: Frame = {
        ...(this.args.exportEnhancer ? { exportEnhancer: this.args.exportEnhancer } : {}),
        ...(this.args.recordingHistory && !omitRecordingHistory
          ? { recordingHistory: this.args.recordingHistory }
          : {}),
        ...(historyPrepared ? { recordingHistoryPrepared: true as const } : {}),
        generation,
        fps,
        ...(annotationInputs ? { annotationInputs } : {}),
        sourceTime,
        resultTime,
        source: {
          timestamp: primaryBinding?.timestamp ?? primarySample!.timestamp,
          ...(this.args.advisorySourceUrl && primaryBinding?.sampleIdentity
            ? { pausedSampleIdentity: primaryBinding.sampleIdentity }
            : {}),
          backing: jobScene.source,
          draw: primaryBinding
            ? primaryBinding.source.draw.bind(primaryBinding.source)
            : primarySample!.draw.bind(primarySample),
          ...(raw
            ? {
                videoFrame: () => raw!,
                ...(orientation ? { orientation } : {}),
              }
            : {}),
        },
        ...(cameraSample
          ? {
              camera: {
                representedMediaTime: cameraSample.representedMediaTime,
                generation,
                source: cameraSample.source,
                placement: cameraSample.placement,
                ...(cameraSample.crop ? { crop: cameraSample.crop } : {}),
                drawable: cameraRaw
                  ? {
                      draw: cameraSample.drawable.draw.bind(cameraSample.drawable),
                      videoFrame: () => cameraRaw!,
                      ...(cameraSample.orientation
                        ? { orientation: cameraSample.orientation }
                        : {}),
                    }
                  : cameraSample.drawable,
              },
            }
          : {}),
        ...(blend && endpoints
          ? { transition: { blend, frames: endpoints, resultOffset: this.args.fragmentOffset } }
          : {}),
      };
      this.renderer.admit(prepared, frame);
      leases.push(this.resources.bytes('main-source', sourceBytes));
      if (cameraBytes !== null) leases.push(this.resources.bytes('main-camera', cameraBytes));
      if (transitionBytes && this.transitionReservations.length === 0) {
        this.retainedTransitionBytes = transitionBytes;
        this.transitionReservations.push(
          this.resources.bytes('main-transition', transitionBytes[0] + transitionBytes[1])
        );
      }
      if (parallelEligible) releaseCaptureGate();
      const output = await draw(prepared, frame, signal);
      unpublishedOutput = output;
      if (signal.aborted) {
        releaseUnpublishedOutput();
        signal.throwIfAborted();
      }
      if (awaitAnnotationRetirement) {
        await releaseAnnotationInputs();
        if (signal.aborted) {
          releaseUnpublishedOutput();
          signal.throwIfAborted();
        }
      }
      unpublishedOutput = undefined;
      this.fronts.add(output);
      let released = false;
      return {
        ...output,
        release: () => {
          if (released) return;
          released = true;
          output.release();
          const deleted = this.fronts.delete(output);
          if (deleted) this.notifyStateChange();
          if (deleted && this.disposed && this.canRetire()) this.retire();
        },
      };
    } catch (error) {
      hasPrimaryError = true;
      releaseUnpublishedOutput();
      if (
        !activeJob?.parallelEligible &&
        (!retainTransition ||
          !requestSignal?.aborted ||
          this.controller.signal.aborted ||
          this.transitionReservations.length === 0)
      )
        this.releaseTransition();
      throw error;
    } finally {
      try {
        cameraRaw?.close();
        raw?.close();
        primaryCapture?.sample?.close();
        primaryCapture?.lease?.release();
        if (awaitAnnotationRetirement) {
          if (annotationInputs && !annotationInputsReleased) {
            try {
              await releaseAnnotationInputs();
            } catch {
              // Preserve the primary failure while still completing all cleanup and retirement.
            }
          }
        } else {
          void releaseAnnotationInputs();
        }
        if (!retainTransition && !activeJob?.parallelEligible) this.releaseTransition();
        camera?.release();
      } finally {
        for (const lease of leases) lease.release();
        prepared?.release();
        if (activeJob) this.activeJobs.delete(activeJob);
        releaseCaptureGate();
        this.notifyStateChange();
        if (this.disposed && this.canRetire()) this.retire();
        if (!hasPrimaryError) signal.throwIfAborted();
      }
    }
  }

  dispose = () => {
    if (this.disposed) return;
    this.disposed = true;
    this.args.signal.removeEventListener('abort', this.dispose);
    this.controller.abort();
    this.notifyStateChange();
    if (this.canRetire()) this.retire();
  };

  private maxFronts(): 1 | 2 {
    return this.liveOutput ? 2 : (this.args.maximumLeasedFrames ?? 1);
  }

  private hasActiveGpuFront() {
    for (const front of this.fronts) if (front.outputKind === 'gpu-surface') return true;
    return false;
  }

  private canRetire() {
    return (
      !this.capturing &&
      this.activeJobs.size === 0 &&
      (this.maxFronts() === 1 || this.fronts.size === 0) &&
      !this.hasActiveGpuFront()
    );
  }

  private releaseTransition() {
    this.transitionFrames?.dispose();
    this.transitionFrames = null;
    this.transitionPlan = null;
    this.retainedTransitionBytes = null;
    for (const lease of this.transitionReservations) lease.release();
    this.transitionReservations = [];
  }

  private retire() {
    if (this.retired) return;
    this.retired = true;
    this.releaseTransition();
    this.camera?.dispose();
    for (const front of this.fronts) front.release();
    this.fronts.clear();
    this.renderer.dispose();
    this.drawing?.dispose();
    this.advisoryProvider?.dispose();
    this.resources.dispose();
    this.input.dispose();
    // Input disposal above terminates native decoding; pending iterator cleanup can reject on abort.
    void this.decoder?.dispose().catch(() => undefined);
    this.decoder = null;
  }
}
