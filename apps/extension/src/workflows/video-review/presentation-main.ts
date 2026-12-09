import type { ReviewRecordingRenderSource } from './recording-render';
import { createPresentationDecoder } from './presentation-decoder';
import {
  createPreviewSourceProvider,
  readPreviewSourceLeadingSampleTime,
  reviewSourceTimeOnGrid,
  type PreviewSourceBinding,
  type PreviewSourceLease,
} from '../video/preview-source';
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, type InputAudioTrack } from 'mediabunny';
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
import type { ExportEnhancer } from '../../features/video/composition/export-enhancement/enhancer';

export interface ReviewPresentationMainInput {
  /** Advisory preview shares the existing global presentation envelope. */
  outerFadePlan?: Scene['outerFadePlan'] | undefined;
  /** Frame consumers release endpoints after completion; sequential export can retain one pair. */
  transitionFrameRetention?: 'frame' | 'transition';
  renderer?: import('../../features/video/preview/preferences').VideoPreviewRenderer;
  /** The presentation consumer can select prepared GPU execution for its own render. */
  preparedScene?: boolean | undefined;
  /** Bounded export pipelines can hold one frame in encode while rendering the next. */
  maximumLeasedFrames?: 1 | 2;
  /** An advisory consumer owns an independent position in the common preview decoder. */
  advisorySourceUrl?: string;
  prepareTransitions?: boolean;
  exportEnhancer?: ExportEnhancer;
  recordingHistory?: ReviewRecordingRenderSource;
  file: Blob;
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
  private advisorySourceTime: number | undefined;
  private advisoryUnsupported = false;
  private camera: Camera | null = null;
  private resolution = 0;
  private leadingSampleTime: number | undefined;
  private disposed = false;
  private retired = false;
  private busy = false;
  private frameGeneration = 0;
  private readonly fronts = new Set<RenderOutput>();
  private liveOutput = false;
  private directGpuOutput = false;
  private sourceTime = 0;
  private resultTime = 0;
  private sourceBytes: number | null = null;
  private cameraBytes: number | null = null;
  private transitionBytes: readonly [number, number] | null = null;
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
    this.input = new Input({ source: new BlobSource(args.file), formats: ALL_FORMATS });
    this.advisoryProvider = args.advisorySourceUrl
      ? createPreviewSourceProvider({ preparedPlayback: true, bidirectional: true })
      : undefined;
    this.renderer = createReviewPreviewRenderer({
      resources: this.resources,
      renderer: args.renderer ?? 'legacy',
      preparedScene: args.preparedScene,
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
    const front = this.fronts.values().next().value;
    const retired = front?.outputKind === 'gpu-surface' && front.isRetiredProvider();
    return resolvePreviewRenderAllocation({
      scene: this.scene,
      dimensions: this.args.dimensions,
      resultTime: this.resultTime,
      sourceTime: this.sourceTime,
      sourceAllocationBytes: this.sourceBytes,
      sourceBacking: this.scene.source,
      camera: { retainedBytes: null, activeBytes: this.cameraBytes },
      transitionBytes: this.transitionBytes,
      previousFront: front ? { width: front.canvas.width, height: front.canvas.height } : null,
      ...((this.liveOutput || this.directGpuOutput) &&
      this.args.renderer === 'gpu' &&
      !this.args.exportEnhancer
        ? { outputKind: 'gpu-surface' }
        : {}),
      ...(front?.outputKind ? { previousFrontKind: front.outputKind } : {}),
      ...(retired ? { previousProviderBytes: front.retainedProviderBytes() } : {}),
      assets: this.assets,
    });
  };

  async open() {
    const signal = this.controller.signal;
    const video = await this.input.getPrimaryVideoTrack();
    signal.throwIfAborted();
    if (!video || video.codec !== this.args.index.videoCodec || !(await video.canDecode()))
      throw new QuickEditExportUnavailable(['video-encoder']);
    const source = { width: await video.getDisplayWidth(), height: await video.getDisplayHeight() };
    this.resolution = await video.getTimeResolution();
    if (
      ![source.width, source.height, this.resolution].every(
        (value) => Number.isFinite(value) && value > 0
      )
    )
      throw new Error('Invalid main source dimensions or time resolution');
    this.leadingSampleTime = await readPreviewSourceLeadingSampleTime(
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
      cursorMotions: effective.cursorMotions,
      recordedCursor: effective.recordedCursor,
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
    if (this.args.plannedCandidates || this.args.plannedMainTimes) {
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
  }

  private applyHistory(history: Awaited<ReturnType<ReviewRecordingRenderSource['read']>>) {
    const scene = this.scene!;
    const { zoomRegions, recordedCursor } = history.effective;
    if (
      scene.zoomRegions === zoomRegions &&
      scene.recordedCursor === recordedCursor &&
      scene.keys === history.keyCues &&
      scene.clicks === history.clickCues
    )
      return;
    this.scene = {
      ...scene,
      zoomRegions,
      recordedCursor,
      keys: history.keyCues,
      clicks: history.clickCues,
    };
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

  private mapTime(localTime: number) {
    const segment = this.segments.find(
      (part) => localTime >= part.resultStart && localTime < part.resultEnd
    );
    if (!Number.isFinite(localTime) || !segment) throw new Error('Invalid main source clock');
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
    const requested = segment.sourceStart + (localTime - segment.resultStart) * segment.rate;
    const sourceTime = reviewSourceTimeOnGrid(
      requested,
      segment.sourceStart,
      segment.sourceEnd,
      this.resolution
    );
    if (sourceTime === null) throw new Error('Main source interval has no representable tick');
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

  /** The mounted advisory consumer owns the completed live surface until replacement or handoff. */
  async renderAdvisoryAtTime(
    localTime: number,
    signal: AbortSignal,
    attach: (canvas: HTMLCanvasElement) => void
  ) {
    this.liveOutput = true;
    return this.renderFrame(
      this.mapTime(localTime),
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
      signal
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

  private async renderFrame<Output extends RenderOutput>(
    mapped: ReturnType<PresentationMain['mapTime']>,
    generation: number,
    draw: RenderPrepared<Output>,
    plannedTick?: number,
    useCameraSchedule = true,
    requestSignal?: AbortSignal,
    directGpuOutput = false
  ) {
    if (this.disposed || this.busy || this.fronts.size >= this.maxFronts())
      throw new Error('Main presentation frame is unavailable');
    this.busy = true;
    this.directGpuOutput = directGpuOutput;
    this.sourceTime = mapped.sourceTime;
    this.resultTime = mapped.resultTime;
    const signal = requestSignal
      ? AbortSignal.any([this.controller.signal, requestSignal])
      : this.controller.signal;
    const leases: { release(): void }[] = [];
    const retainTransition =
      this.args.transitionFrameRetention === 'transition' ||
      (this.args.transitionFrameRetention !== 'frame' && !!this.args.advisorySourceUrl);
    const blend = reviewCutTransitionAt(mapped.localTime, this.transitions);
    if (this.transitionPlan !== (blend?.plan ?? null)) this.releaseTransition();
    const awaitAnnotationRetirement =
      !this.args.advisorySourceUrl && Boolean(this.args.preparedScene && !this.args.exportEnhancer);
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
    try {
      signal.throwIfAborted();
      if (blend && !this.transitionFrames) {
        this.transitionFrames = createReviewTransitionFrames(
          this.transitionSink!,
          retainTransition ? this.controller.signal : signal,
          this.resolution
        );
        this.transitionPlan = blend.plan;
      }
      const fps = this.args.fps ?? this.args.index.frameRate ?? 30;
      let historyPrepared = false;
      if (this.args.recordingHistory) {
        const history = await this.args.recordingHistory.read(
          this.sourceTime,
          this.resultTime,
          { ...this.args.dimensions.backing, frameDuration: 1 / fps },
          signal
        );
        this.applyHistory(history);
        historyPrepared = true;
      }
      prepared = await this.renderer.prepare(
        this.scene!,
        this.args.dimensions,
        signal,
        this.scene!
      );
      signal.throwIfAborted();
      this.assets = prepared.allocationAssets;
      const readPrimary = async (): Promise<PrimaryCapture> => {
        const lease = this.args.advisorySourceUrl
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
        if (blend && !endpoints) throw new QuickEditExportUnavailable(['transition-frames']);
        return endpoints;
      };
      const prepareInputs = (transition?: Frame['transition']) => {
        const inputs = this.renderer.prepareFrameInputs(
          prepared!,
          {
            resultTime: this.resultTime,
            firstUse: this.resultTime,
            fps,
            ...(transition ? { transition } : {}),
          },
          signal
        );
        void inputs?.ready.catch(() => undefined);
        return inputs;
      };
      let endpoints: Awaited<ReturnType<typeof readEndpoints>>;
      if (this.args.advisorySourceUrl) {
        const webcam = this.args.effective.webcam;
        const inputs = planReviewPreviewFrameInputs(
          this.sourceTime,
          this.resultTime,
          webcam ? { settings: webcam, duration: this.camera?.duration } : undefined,
          blend ?? null
        );
        if (!blend) annotationInputs = prepareInputs();
        // All three inputs have an independent source lifetime; drain started work before reusing it.
        const [primary, transition, cameraRead] = await Promise.allSettled([
          readPrimary(),
          readEndpoints(),
          inputs.camera?.kind === 'sample'
            ? this.camera?.readFrame(
                this.sourceTime,
                this.resultTime,
                undefined,
                inputs.camera.sample
              )
            : null,
        ]);
        if (primary.status === 'fulfilled') primaryCapture = primary.value;
        if (cameraRead.status === 'fulfilled') camera = cameraRead.value ?? null;
        if (primary.status === 'rejected') throw primary.reason;
        if (transition.status === 'rejected') throw transition.reason;
        if (cameraRead.status === 'rejected') throw cameraRead.reason;
        endpoints = transition.value;
        if (blend && endpoints)
          annotationInputs = prepareInputs({
            blend,
            frames: endpoints,
            resultOffset: this.args.fragmentOffset,
          });
        await annotationInputs?.ready;
      } else if (awaitAnnotationRetirement) {
        if (!blend) annotationInputs = prepareInputs();
        // All three inputs have an independent source lifetime; drain started work before reusing it.
        const [primary, transition, cameraRead] = await Promise.allSettled([
          readPrimary(),
          readEndpoints(),
          this.camera
            ? this.camera.readFrame(
                this.sourceTime,
                this.resultTime,
                useCameraSchedule ? plannedTick : undefined
              )
            : null,
        ]);
        if (primary.status === 'fulfilled') primaryCapture = primary.value;
        if (cameraRead.status === 'fulfilled') camera = cameraRead.value ?? null;
        if (primary.status === 'rejected') throw primary.reason;
        if (transition.status === 'rejected') throw transition.reason;
        if (cameraRead.status === 'rejected') throw cameraRead.reason;
        endpoints = transition.value;
        if (blend && endpoints)
          annotationInputs = prepareInputs({
            blend,
            frames: endpoints,
            resultOffset: this.args.fragmentOffset,
          });
        await annotationInputs?.ready;
      } else {
        primaryCapture = await readPrimary();
        signal.throwIfAborted();
        endpoints = await readEndpoints();
        camera =
          (await this.camera?.readFrame(
            this.sourceTime,
            this.resultTime,
            useCameraSchedule ? plannedTick : undefined
          )) ?? null;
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
      this.sourceBytes = primaryBinding
        ? (raw?.allocationSize() ??
          primaryBinding.source.sourceWidth * primaryBinding.source.sourceHeight * 4)
        : primarySample!.allocationSize();
      this.cameraBytes = cameraSample?.allocationBytes() ?? null;
      this.transitionBytes = endpoints
        ? [endpoints.left.allocationSize!(), endpoints.right.allocationSize!()]
        : null;
      const orientation = primaryBinding
        ? primaryBinding.source.orientation
        : primarySample && { rotation: primarySample.rotation, flip: primarySample.flip };
      const frame: Frame = {
        ...(this.args.exportEnhancer ? { exportEnhancer: this.args.exportEnhancer } : {}),
        ...(this.args.recordingHistory ? { recordingHistory: this.args.recordingHistory } : {}),
        ...(historyPrepared ? { recordingHistoryPrepared: true as const } : {}),
        generation,
        fps,
        ...(annotationInputs ? { annotationInputs } : {}),
        sourceTime: this.sourceTime,
        resultTime: this.resultTime,
        source: {
          timestamp: primaryBinding?.timestamp ?? primarySample!.timestamp,
          backing: this.scene!.source,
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
      leases.push(this.resources.bytes('main-source', this.sourceBytes));
      if (this.cameraBytes !== null)
        leases.push(this.resources.bytes('main-camera', this.cameraBytes));
      if (this.transitionBytes && this.transitionReservations.length === 0)
        this.transitionReservations.push(
          this.resources.bytes('main-transition', this.transitionBytes[0] + this.transitionBytes[1])
        );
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
          if (this.fronts.delete(output) && this.disposed && this.canRetire()) this.retire();
        },
      };
    } catch (error) {
      hasPrimaryError = true;
      releaseUnpublishedOutput();
      if (
        !retainTransition ||
        !requestSignal?.aborted ||
        this.controller.signal.aborted ||
        this.transitionReservations.length === 0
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
        if (!retainTransition) this.releaseTransition();
        camera?.release();
      } finally {
        for (const lease of leases) lease.release();
        prepared?.release();
        this.sourceBytes = this.cameraBytes = null;
        this.directGpuOutput = false;
        this.busy = false;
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
      !this.busy && (this.maxFronts() === 1 || this.fronts.size === 0) && !this.hasActiveGpuFront()
    );
  }

  private releaseTransition() {
    this.transitionFrames?.dispose();
    this.transitionFrames = null;
    this.transitionPlan = null;
    this.transitionBytes = null;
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
    this.advisoryProvider?.dispose();
    this.resources.dispose();
    this.input.dispose();
    // Input disposal above terminates native decoding; pending iterator cleanup can reject on abort.
    void this.decoder?.dispose().catch(() => undefined);
    this.decoder = null;
  }
}
