import { prepareProjectTitleFonts } from '../../../features/video/composition/draw/annotation-text-fonts';
import { resolveVideoSourceStyleFrame } from '../../../features/video/project/scene/source-style-frame';
import { createStyleRenderer } from './style-render';
import { prepareSourceJoin, sourceJoinAt, type SourceJoin } from './source-join';
import type { PreviewSceneSourceFrames } from './types';
import { createMaterializedRecordingFacts } from './materializer-history';
import { createNativeGlTrackCanvas } from './gl-track-canvas';
import { createGlTransitionCanvas } from '../../../features/video/composition/canvas/gl-transition';
import { createPreviewSourceProvider, type PreviewSourceProvider } from '../preview-source';
import { prepareNativePreviewSceneFrame } from './frame-plan';
import {
  captureMaterializedSources,
  createNativeCompositionPreparation,
  materializedJoinEndpoints,
  materializedSampleSource,
  resolveMaterializedOutputTree,
} from './materializer-join-plan';
import {
  createMaterializedGpuGraph,
  materializedSourceLayer,
  materializedGpuBlend,
} from './materializer-gpu-graph';
import { collectPreviewImageResourceDemand } from './image-resources';
import { getProjectSceneBackgroundImageAssetId } from '../../../features/video/project/scene/background';
import type {
  GpuPreviewOutput,
  GpuPreviewTargetFactory,
} from '../../../features/video/composition/canvas/preview-presentation';
import type { VideoPreviewRenderer } from '../../../features/video/preview/preferences';
import type {
  PreparedNativeMaterialization,
  PreviewSceneRenderInput,
  PreviewScenePresentation,
} from './types';
import { resolveVideoCompositionFrame } from '../../../features/video/composition/timeline/frame';
import { resolveVideoCompositionRenderPasses } from '../../../features/video/composition/timeline/render';
import { createMaterializerGpuComposer } from './materializer-gpu';
import { createMaterializerGpuOutputs } from './materializer-gpu-outputs';
import type { GpuPreviewLayer } from '../../../features/video/composition/canvas/gpu-preview';
import {
  presentationEnvelopeOpacity,
  resolveVideoProjectSceneEdgePlan,
} from '../../../features/video/project/scene/edge-fades';
import { createCompositionCutSampleSource } from '../../video-review/decoded-video-sample';
import type { VideoCompositionFrameSource } from '../../../features/video/composition/draw/media-source';
import { hasCameraMediaAt } from '../../../features/video/project/camera/animation';
import { createCompositionJoinEndpoints } from '../../../features/video/composition/canvas/join-endpoints';
import {
  drawCompositionColorOverlay,
  drawVideoProjectSceneEdges,
} from '../../../features/video/composition/canvas/scene-edges';
import { evaluateCompositionJoin } from '../../../features/video/project/scene/composition-join';
import {
  resolveVideoProjectCompositionJoinPlans,
  resolveActiveVideoProjectCompositionJoinPlan,
} from '../../../features/video/project/scene/joins';
import { createPreviewRenderResources } from '../../video-review/preview-render-resources';
import { createVideoProjectWatermarkRenderer } from '../../../features/video/composition/canvas/project-watermark';
import { createReviewSpatialSession } from '../../video-review/spatial-render-session';
import type { ReviewSpatialRenderer } from '../../../features/video/composition/canvas/spatial-renderer';
import { projectWindowHeaderImages } from '../../../features/video/composition/draw/window-header';
import type {
  VideoCompositionCameraState,
  VideoCompositionFrame,
} from '../../../features/video/composition/types';
import {
  getVideoClipSourceTime,
  isClipActiveAtTime,
  isVideoClip,
} from '../../../features/video/project/timeline';
import type { VideoProject } from '../../../features/video/project/types';
import { createEffectRuntimeSandboxExecutor } from '../effect-runtime-sandbox';
import type { EffectRuntimeSandboxExecutor } from '../../../contracts/effect-runtime/types';
import { PreviewGpuSerialFallback, renderNativeCompositionScene } from './render-scene';
import { createNativeGpuPreviewRenderer } from './gpu-preview';

import { createVideoProjectCaptionRenderer } from '../../video-review/project-captions';
import type { VideoEditorPreviewRasterSize } from './types';

const MEDIA_LOAD_TIMEOUT_MS = 2_000;
// Long-GOP UHD seeks exceeded two seconds in Chromium. Cancellation still interrupts this bounded wait.
const VIDEO_SEEK_TIMEOUT_MS = 5_000;
const MEDIA_READY_FOR_CURRENT_FRAME = 2;

export interface MaterializedPreviewFrame {
  canvas: HTMLCanvasElement;
  presentation: PreviewScenePresentation;
}

export interface VideoPreviewFrameMaterializer {
  readonly canvas: HTMLCanvasElement;
  /** Capture all source poses needed at this output time without waiting for a previous draw. */
  prepareFrame(input: PreviewSceneRenderInput): Promise<PreparedNativeMaterialization | undefined>;
  /** Returns completed pixels and their camera without choosing visible UI. Output acquisition is final-frame only. */
  renderFrameWithPresentation(
    time: number,
    signal: AbortSignal,
    cameraOverride?: VideoCompositionCameraState,
    acquireGpuOutput?: GpuPreviewTargetFactory,
    effectPreparation?: PreviewSceneRenderInput['effectPreparation'],
    onGpuSubmitted?: () => void
  ): Promise<MaterializedPreviewFrame>;
  /** Replaces composition only between frames; false requires a new resource owner. */
  updateProject(project: VideoProject): boolean;
  dispose(): void;
  renderFrame(
    time: number,
    signal: AbortSignal,
    cameraOverride?: VideoCompositionCameraState
  ): Promise<HTMLCanvasElement>;
}

type CapturedSources = NonNullable<Awaited<ReturnType<typeof captureMaterializedSources>>>;
type IsolatedDraw = { sources: CapturedSources; job: PreviewSceneRenderInput };
interface VideoPreviewMaterializerState {
  drawSources?: CapturedSources | undefined;
  disposed: boolean;
  gpuOutputs: ReturnType<typeof createMaterializerGpuOutputs>;
  effectPreparation: PreviewSceneRenderInput['effectPreparation'];
  playbackSampler: ReturnType<typeof createCompositionCutSampleSource> | null;
  sourceProvider: PreviewSourceProvider | null;
  playbackSamplerConversion: 'canvas' | 'native';
  gpuPreview: ReturnType<typeof createNativeGpuPreviewRenderer> | null;
  ownsGpuPreview: boolean;
  spatialRenderer: ReviewSpatialRenderer | null;
  transitionRenderer: ReturnType<typeof createNativeGlTrackCanvas> | null;
  stagingCanvas: HTMLCanvasElement | null;
  captionRenderer: ReturnType<typeof createVideoProjectCaptionRenderer>;
  history: ReturnType<typeof createMaterializedRecordingFacts>;
  watermarkRenderer: ReturnType<typeof createVideoProjectWatermarkRenderer>;
  effectRuntime: EffectRuntimeSandboxExecutor | null;
  imageBank: Record<string, HTMLImageElement>;
  videoRefs: Record<string, HTMLVideoElement | null>;
  videoSlots: { assetId: string; src: string; video: HTMLVideoElement }[];
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Preview preparation was cancelled', 'AbortError');
}

function waitForImage(image: HTMLImageElement, signal: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  if (image.complete) {
    return image.naturalWidth > 0
      ? Promise.resolve()
      : Promise.reject(new Error('Preview media could not be decoded'));
  }
  return waitForMediaEvent(image, ['load'], signal);
}

function waitForMediaEvent(
  target: EventTarget,
  eventNames: readonly string[],
  signal: AbortSignal
): Promise<void> {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(
      () => settle(new Error('Preview media timed out')),
      MEDIA_LOAD_TIMEOUT_MS
    );
    const cleanup = () => {
      window.clearTimeout(timeoutId);
      eventNames.forEach((name) => target.removeEventListener(name, handleReady));
      target.removeEventListener('error', handleError);
      signal.removeEventListener('abort', handleAbort);
    };
    const settle = (error?: unknown) => {
      cleanup();
      if (error) reject(error);
      else resolve();
    };
    const handleReady = () => settle();
    const handleError = () => settle(new Error('Preview media could not be decoded'));
    const handleAbort = () =>
      settle(new DOMException('Preview preparation was cancelled', 'AbortError'));
    eventNames.forEach((name) => target.addEventListener(name, handleReady, { once: true }));
    target.addEventListener('error', handleError, { once: true });
    signal.addEventListener('abort', handleAbort, { once: true });
  });
}

function isDecodedFrameReady(
  video: HTMLVideoElement,
  targetTime: number,
  tolerance: number
): boolean {
  return (
    video.readyState >= MEDIA_READY_FOR_CURRENT_FRAME &&
    !video.seeking &&
    Math.abs(video.currentTime - targetTime) <= tolerance
  );
}

function seekVideoToDecodedTime(
  video: HTMLVideoElement,
  targetTime: number,
  tolerance: number,
  signal: AbortSignal
): Promise<void> {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(
      () => settle(new Error('Preview media timed out')),
      VIDEO_SEEK_TIMEOUT_MS
    );
    const pollId = window.setInterval(checkReady, 16);
    const cleanup = () => {
      window.clearTimeout(timeoutId);
      window.clearInterval(pollId);
      video.removeEventListener('seeked', checkReady);
      video.removeEventListener('loadeddata', checkReady);
      video.removeEventListener('timeupdate', checkReady);
      video.removeEventListener('error', handleError);
      signal.removeEventListener('abort', handleAbort);
    };
    const settle = (error?: unknown) => {
      cleanup();
      if (error) reject(error);
      else resolve();
    };
    const handleError = () => settle(new Error('Preview media could not be decoded'));
    const handleAbort = () =>
      settle(new DOMException('Preview preparation was cancelled', 'AbortError'));
    function checkReady(): void {
      if (isDecodedFrameReady(video, targetTime, tolerance)) settle();
    }
    video.addEventListener('seeked', checkReady);
    video.addEventListener('loadeddata', checkReady);
    video.addEventListener('timeupdate', checkReady);
    video.addEventListener('error', handleError, { once: true });
    signal.addEventListener('abort', handleAbort, { once: true });
    try {
      video.currentTime = targetTime;
    } catch (error) {
      settle(error);
      return;
    }
    queueMicrotask(checkReady);
  });
}

async function waitForDecodedVideoFrame(
  video: HTMLVideoElement,
  targetTime: number,
  fps: number,
  signal: AbortSignal
): Promise<void> {
  throwIfAborted(signal);
  if (video.readyState < MEDIA_READY_FOR_CURRENT_FRAME) {
    const ready = waitForMediaEvent(video, ['loadeddata', 'canplay'], signal);
    video.load();
    await ready;
  }
  const tolerance = 0.5 / Math.max(1, fps);
  if (Math.abs(video.currentTime - targetTime) > tolerance) {
    await seekVideoToDecodedTime(video, targetTime, tolerance, signal);
  }
  throwIfAborted(signal);
}

function createMaterializerSurface(
  ownerDocument: Document,
  rasterSize: VideoEditorPreviewRasterSize
) {
  const stage = ownerDocument.createElement('div');
  const canvas = ownerDocument.createElement('canvas');
  stage.style.cssText = [
    'position:fixed',
    'pointer-events:none',
    'opacity:0',
    'left:-100000px',
    'top:0',
    `width:${rasterSize.width}px`,
    `height:${rasterSize.height}px`,
  ].join(';');
  canvas.style.cssText = 'display:block;width:100%;height:100%';
  canvas.width = rasterSize.width;
  canvas.height = rasterSize.height;
  stage.append(canvas);
  ownerDocument.body.append(stage);
  return { canvas, stage };
}

function materializerMediaIdentity(project: VideoProject): string {
  return JSON.stringify({
    id: project.id,
    assets: project.assets.map(({ id, type }) => ({ id, type })),
    videos: project.clips.filter(isVideoClip).map((clip) => ({
      id: clip.id,
      assetId: clip.assetId,
      startTime: clip.startTime,
      duration: clip.duration,
      sourceStart: clip.sourceStart,
      sourceDuration: clip.sourceDuration,
      playbackRate: clip.playbackRate,
      playbackWindow: clip.playbackWindow,
      cameraTiming: clip.cameraTiming,
    })),
    headers: projectWindowHeaderImages(project),
  });
}

export function createNativeCompositionMaterializer(options: {
  assetUrls: Record<string, string>;
  readAsset: (asset: VideoProject['assets'][number]) => Promise<Blob | null>;
  sceneOutput?: PreviewSceneRenderInput['sceneOutput'];
  assertCaptions?: PreviewSceneRenderInput['assertCaptions'];
  /** Required ordered frames retain their stream; random preview requests keep discontinuity. */
  sourceDiscontinuity?: boolean;
  /** Borrow the mounted device and endpoint renderer for the duration of a Live session. */
  gpuPreview?: PreviewSceneRenderInput['gpuPreview'];
  /** The mounted editor retains ownership of its existing annotation session. */
  effectRuntimeExecutor?: PreviewSceneRenderInput['effectRuntimeExecutor'];
  /** A mounted preview or derived cache can sample output at a different rate than its source placements. */
  sourceTimelineFps?: number | undefined;
  /** The source owner retains enhanced demand passes until this frame completes. */
  prepareSources?: (
    input: PreviewSceneRenderInput,
    passes: ReturnType<typeof resolveVideoCompositionRenderPasses>,
    fallback?: 'first' | 'last',
    sourceJoin?: SourceJoin
  ) => Promise<import('./types').PreviewSceneSourceFrames>;
  /** Live can preserve the source when archived camera facts are confirmed missing. */
  allowLiveHistoryFallback?: boolean;
  requireGpu?: boolean;
  sampleFps?: number;
  previewRenderer?: VideoPreviewRenderer;
  ownerDocument: Document;
  project: VideoProject;
  rasterSize: VideoEditorPreviewRasterSize;
}): VideoPreviewFrameMaterializer {
  let params = {
    ...options,
    rasterSize: { width: options.rasterSize.width, height: options.rasterSize.height },
  };
  const mediaIdentity = materializerMediaIdentity(params.project);
  let busy = false;
  let isolatedDraws = 0;
  let joinPlans = resolveVideoProjectCompositionJoinPlans(params.project);
  let hydrating = Promise.resolve();
  const preparation = createNativeCompositionPreparation();
  const { canvas, stage } = createMaterializerSurface(params.ownerDocument, params.rasterSize);
  const state = createMaterializerMediaState(params);
  const presentation = createMaterializedJoinPresentation(params, state, canvas, stage, joinPlans);

  const renderFrameWithPresentation = async (
    time: number,
    signal: AbortSignal,
    cameraOverride?: VideoCompositionCameraState,
    acquireGpuOutput?: GpuPreviewTargetFactory,
    effectPreparation?: PreviewSceneRenderInput['effectPreparation'],
    onGpuSubmitted?: () => void,
    sources?: CapturedSources
  ): Promise<MaterializedPreviewFrame> => {
    if (busy || isolatedDraws) throw new Error('Composition frame is already being materialized.');
    state.effectPreparation = effectPreparation;
    state.drawSources = sources;
    busy = true;
    try {
      return await presentation.renderFrameWithPresentation(
        time,
        signal,
        cameraOverride,
        acquireGpuOutput,
        onGpuSubmitted
      );
    } finally {
      state.drawSources = undefined;
      busy = false;
    }
  };

  return {
    canvas,
    async prepareFrame(input) {
      if (!input.sourceRuntime?.selected) return undefined;
      const project = params.project;
      const signal = input.signal ?? new AbortController().signal;
      const assertCurrent = () => {
        signal.throwIfAborted();
        if (state.disposed || project !== params.project || project !== input.project)
          throw new DOMException('Preview composition changed', 'AbortError');
      };
      assertCurrent();
      preparation.observe(
        {
          ...input,
          imageBank: state.imageBank,
          prepareImages: (frames, futureSignal) =>
            prepareMaterializedImages(
              state.imageBank,
              frames,
              futureSignal ?? signal,
              project,
              params
            ),
        },
        joinPlans,
        (futureSignal) => state.history.prepareCamera(project, futureSignal)
      );
      const sources = await captureMaterializedSources(
        input,
        joinPlans,
        params.sampleFps ?? project.fps,
        (times) => {
          // The recording-events reader admits one history query at a time. Decoding and drawing are independent.
          const reading = hydrating.then(async () => {
            const projects = new Map<number, VideoProject>();
            for (const time of times) {
              assertCurrent();
              projects.set(time, await state.history.prepare(project, time, signal));
            }
            assertCurrent();
            return projects;
          });
          hydrating = reading.then(
            () => undefined,
            () => undefined
          );
          return reading;
        }
      );
      if (!sources) return undefined;
      try {
        assertCurrent();
      } catch (error) {
        sources.release();
        throw error;
      }
      let released = false;
      const gpuIsolated = Boolean(
        input.gpuOnly &&
        input.isPlaybackFrame &&
        input.acquireGpuOutput &&
        params.gpuPreview?.acquireCompositionBackend &&
        sources.canShareGpuDraw()
      );
      return {
        gpuIsolated,
        async draw(job, drawSignal) {
          drawSignal.throwIfAborted();
          assertCurrent();
          if (released || job.project !== project || job.currentTime !== input.currentTime)
            throw new DOMException('Preview composition changed', 'AbortError');
          if (gpuIsolated) {
            if (!job.gpuOnly || !job.acquireGpuOutput) throw new PreviewGpuSerialFallback();
            isolatedDraws++;
            try {
              return await presentation.drawIsolated(
                { sources, job },
                drawSignal,
                job.acquireGpuOutput
              );
            } finally {
              isolatedDraws--;
            }
          }
          return renderFrameWithPresentation(
            input.currentTime,
            drawSignal,
            job.cameraOverride,
            job.acquireGpuOutput,
            job.effectPreparation,
            job.onGpuSubmitted,
            sources
          );
        },
        release() {
          if (released) return;
          released = true;
          sources.release();
        },
      };
    },
    updateProject(project) {
      if (state.disposed) return false;
      if (project === params.project) return true;
      if (busy || isolatedDraws) return false;
      if (materializerMediaIdentity(project) !== mediaIdentity) return false;
      params = { ...params, project };
      const plans = resolveVideoProjectCompositionJoinPlans(project);
      joinPlans = plans;
      presentation.updateProject(project, plans);
      return true;
    },
    dispose: () => {
      preparation.clear();
      presentation.dispose();
      disposeMaterializer(state, stage);
    },
    async renderFrame(time, signal, cameraOverride) {
      return (await renderFrameWithPresentation(time, signal, cameraOverride)).canvas;
    },
    renderFrameWithPresentation,
  };
}

function createMaterializedJoinPresentation(
  params: Parameters<typeof createNativeCompositionMaterializer>[0],
  state: VideoPreviewMaterializerState,
  canvas: HTMLCanvasElement,
  stage: HTMLDivElement,
  plans: ReturnType<typeof resolveVideoProjectCompositionJoinPlans>,
  sceneEdges: 'include' | 'omit' = 'include'
): {
  dispose(): void;
  drawIsolated(
    frame: IsolatedDraw,
    signal: AbortSignal,
    acquire: GpuPreviewTargetFactory
  ): Promise<MaterializedPreviewFrame>;
  renderFrameWithPresentation(
    time: number,
    signal: AbortSignal,
    cameraOverride?: VideoCompositionCameraState,
    acquireGpuOutput?: GpuPreviewTargetFactory,
    onGpuSubmitted?: () => void
  ): Promise<MaterializedPreviewFrame>;
  updateProject(
    project: VideoProject,
    plans: ReturnType<typeof resolveVideoProjectCompositionJoinPlans>
  ): void;
} {
  const resources = createPreviewRenderResources({
    maximumCanvases: 2,
    maximumManagedBytes: params.rasterSize.width * params.rasterSize.height * 20 + 32768,
    createCanvas: () => params.ownerDocument.createElement('canvas'),
  });
  let cutSampler: ReturnType<typeof createCompositionCutSampleSource> | undefined;
  let glJoin: ReturnType<typeof createGlTransitionCanvas> | undefined;
  let cutSamplerConversion: 'canvas' | 'native' = 'canvas';
  let cutPlan: ReturnType<typeof resolveVideoProjectCompositionJoinPlans>[number] | undefined;
  let cutPlans = plans.filter(({ boundary }) => boundary.sampling === 'cut');
  let nestedCuts: ReturnType<typeof createMaterializedJoinPresentation> | undefined;
  let nestedOutputs: ReturnType<typeof createMaterializerGpuOutputs> | undefined;
  const releaseNestedCuts = () => {
    const previous = nestedCuts;
    const outputs = nestedOutputs;
    nestedCuts = undefined;
    nestedOutputs = undefined;
    try {
      previous?.dispose();
    } finally {
      outputs?.dispose();
    }
  };
  let disposed = false;
  let cameraOverride: VideoCompositionCameraState | undefined;
  let busy = false;
  let drawingGraphs = 0;
  let directSamples = false;
  const colors = createMaterializedJoinColors(params.ownerDocument, params.rasterSize);
  const graph = createMaterializedGpuGraph(params.rasterSize, colors.layer);
  const gpuComposer = createMaterializerGpuComposer(
    params.rasterSize,
    () => disposed || state.disposed,
    params.previewRenderer,
    params.gpuPreview
  );
  let styleRenderer: ReturnType<typeof createStyleRenderer> | undefined;
  const settleRetirement = () => {
    if (disposed && !busy && !drawingGraphs) {
      styleRenderer?.dispose();
      resources.dispose();
      colors.dispose();
    }
  };
  const setCompositionCamera = (camera: VideoCompositionCameraState | undefined) => {
    if (cameraOverride !== camera) {
      endpoints.clear();
      graph.clear();
      cameraOverride = camera;
    }
  };
  const renderMaterializedFrame = async (...args: Parameters<typeof renderMaterializedScene>) => {
    const [
      options,
      media,
      target,
      stage,
      time,
      signal,
      camera,
      edges,
      acquire,
      endpoint,
      submitted,
      consume,
      frame,
    ] = args;
    const captured = (frame?.sources ?? media.drawSources)?.leafAt(time, endpoint?.fallback);
    if (!captured) {
      const current = resolveVideoSourceStyleFrame(options.project, time);
      if (!current.edge && current.project === options.project)
        return renderMaterializedScene(...args);
    }
    const style =
      captured?.style ??
      resolveVideoSourceStyleFrame(
        await media.history.prepare(options.project, time, signal),
        time
      );
    if (!style.edge) {
      return renderMaterializedScene(
        options,
        media,
        target,
        stage,
        time,
        signal,
        camera,
        edges,
        acquire,
        endpoint,
        submitted,
        consume,
        frame,
        style.project
      );
    }
    const context = target.getContext('2d');
    if (!context) throw new Error('Style transition surface is unavailable.');
    styleRenderer ??= createStyleRenderer(options.ownerDocument, options.rasterSize);
    const result = await styleRenderer.draw(style, context, signal, async (view, surface, side) => {
      const completed = await renderMaterializedScene(
        options,
        media,
        surface.canvas,
        stage,
        time,
        signal,
        camera,
        'omit',
        undefined,
        endpoint,
        undefined,
        undefined,
        frame,
        view,
        side
      );
      return completed.presentation;
    });
    throwIfAborted(signal);
    if (edges !== 'omit')
      drawVideoProjectSceneEdges(
        context,
        options.project,
        time,
        undefined,
        options.sampleFps ?? options.project.fps
      );
    if (acquire) {
      const output = await gpuComposer.present(
        [materializedSourceLayer(target, options.rasterSize)],
        signal,
        acquire,
        submitted
      );
      if (output) return { canvas: output.canvas, presentation: { ...result, output } };
    }
    return { canvas: target, presentation: result };
  };
  let outputTime = 0;
  const renderLeaf = async (
    time: number,
    signal: AbortSignal,
    fallback?: 'first' | 'last',
    target?: GpuPreviewTargetFactory,
    consume?: PreviewSceneRenderInput['consumeGpuFrame'],
    frame?: IsolatedDraw,
    sourceJoin?: SourceJoin,
    applyEdges = false
  ) => {
    if (frame || !fallback || state.drawSources || params.prepareSources)
      return renderMaterializedFrame(
        params,
        state,
        canvas,
        stage,
        time,
        signal,
        frame ? frame.job.cameraOverride : cameraOverride,
        applyEdges ? 'apply' : 'omit',
        target,
        fallback ? { fallback, sourceJoin } : undefined,
        undefined,
        consume,
        frame
      );
    const conversion = state.gpuPreview?.acceptsNativeFrames ? 'native' : 'canvas';
    if (cutSamplerConversion !== conversion) {
      cutSampler?.dispose();
      cutSampler = undefined;
      cutSamplerConversion = conversion;
    }
    cutSampler ??= createCompositionCutSampleSource({
      conversion,
      project: params.project,
      sourceTimelineFps: params.sourceTimelineFps,
      sourceUrl: (clip) => params.assetUrls[clip.assetId],
    });
    const source = cutSampler;
    try {
      return await renderMaterializedFrame(
        params,
        state,
        canvas,
        stage,
        time,
        signal,
        cameraOverride,
        applyEdges ? 'apply' : 'omit',
        target,
        { source, fallback, sourceJoin },
        undefined,
        consume
      );
    } catch (error) {
      if (cutSampler === source) cutSampler = undefined;
      source.dispose();
      throw error;
    }
  };
  const renderSample = async (time: number, signal: AbortSignal) => {
    const join = cutPlan && sourceJoinAt(cutPlan, outputTime, time);
    if (join)
      return renderLeaf(
        join.time,
        signal,
        join.time < join.plan.seam ? 'last' : 'first',
        directSamples ? state.gpuOutputs.acquire : undefined,
        undefined,
        undefined,
        join
      );
    const sample = materializedSampleSource(cutPlan, cutPlans, time);
    if (!sample.nested)
      return renderLeaf(
        time,
        signal,
        sample.fallback,
        directSamples ? state.gpuOutputs.acquire : undefined
      );
    nestedCuts ??= createMaterializedJoinPresentation(
      params,
      state,
      canvas,
      stage,
      cutPlans,
      'omit'
    );
    if (directSamples) nestedOutputs ??= createMaterializerGpuOutputs(params.ownerDocument);
    return nestedCuts.renderFrameWithPresentation(
      time,
      signal,
      cameraOverride,
      directSamples ? nestedOutputs?.acquire : undefined
    );
  };
  const endpoints = createCompositionJoinEndpoints({
    resources,
    size: params.rasterSize,
    compose: ({ context, outgoing, incoming, incomingWeight, sampling, signal }) => {
      const rect = { x: 0, y: 0, ...params.rasterSize };
      const inverse = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
      return gpuComposer.compose(
        context,
        [
          { source: outgoing, rect, inverse, opacity: sampling === 'cut' ? 1 : 1 - incomingWeight },
          {
            source: incoming,
            rect,
            inverse,
            opacity: incomingWeight,
            blend: sampling === 'cut' ? 'over' : 'add',
          },
        ],
        signal
      );
    },
    renderSample: async (time, signal) => {
      const frame = await renderSample(time, signal);
      const output = frame.presentation.output;
      return output
        ? { canvas: output.canvas, release: () => output.release(), retained: true }
        : { canvas: frame.canvas, release() {} };
    },
  });
  const presentationLayers = (
    source: GpuPreviewLayer['source'],
    time: number,
    transition?: { color: string; opacity: number }
  ) => {
    const layers = [materializedSourceLayer(source, params.rasterSize)];
    if (transition && transition.opacity > 0)
      layers.push(colors.layer(transition.color, transition.opacity));
    if (sceneEdges !== 'omit') {
      const edgePlan = resolveVideoProjectSceneEdgePlan(
        params.project,
        params.sampleFps ?? params.project.fps
      );
      const opacity = presentationEnvelopeOpacity(edgePlan.visualEnvelope, time);
      if (opacity > 0)
        layers.push(
          colors.layer(
            time >= edgePlan.visualEnvelope.fadeIn ? edgePlan.endColor : edgePlan.color,
            opacity
          )
        );
    }
    return layers;
  };
  const renderGraph = (
    root: CapturedSources['root'],
    signal: AbortSignal,
    acquire: GpuPreviewTargetFactory,
    onSubmitted?: () => void,
    frame?: IsolatedDraw
  ) => {
    let submittedLeaf: (() => void) | undefined;
    return gpuComposer.present(
      (renderer, submit) =>
        graph.draw(
          root,
          renderer,
          signal,
          async (scene, consume) => {
            let consumed = false;
            const output = await renderLeaf(
              scene.time,
              signal,
              scene.fallback,
              undefined,
              async (device, group, submitted) => {
                if (device !== renderer) throw new Error('Composition scene device changed.');
                consumed = true;
                submittedLeaf = submitted;
                try {
                  await consume(group);
                } finally {
                  submittedLeaf = undefined;
                }
              },
              frame,
              scene.sourceJoin
            );
            if (!consumed) await consume(output.canvas);
          },
          (source) => submit(presentationLayers(source, root.time))
        ),
      signal,
      acquire,
      () => {
        submittedLeaf?.();
        onSubmitted?.();
      }
    );
  };
  const renderGpuJoinFrame = async (
    plan: NonNullable<ReturnType<typeof resolveActiveVideoProjectCompositionJoinPlan>>,
    time: number,
    blend: NonNullable<ReturnType<typeof evaluateCompositionJoin>>,
    signal: AbortSignal,
    acquireGpuOutput: GpuPreviewTargetFactory,
    onGpuSubmitted?: () => void
  ): Promise<GpuPreviewOutput | undefined> => {
    let output: GpuPreviewOutput | undefined;
    let handedOff = false;
    try {
      if (params.gpuPreview?.acquireCompositionBackend) {
        const root =
          state.drawSources?.root ??
          resolveMaterializedOutputTree(plans, params.sampleFps ?? params.project.fps, time);
        return await renderGraph(root, signal, acquireGpuOutput, onGpuSubmitted);
      }
      const samples = materializedJoinEndpoints(plan, params.sampleFps ?? params.project.fps, time);
      if (samples) {
        await endpoints.withEndpoints(
          {
            key: plan,
            ...samples,
            incomingWeight: blend.incoming,
            ...(plan.boundary.sampling === 'cut' ? { sampling: 'cut' as const } : {}),
          },
          signal,
          async ({ outgoing, incoming, incomingWeight }) => {
            const source = materializedGpuBlend(
              plan,
              incomingWeight,
              outgoing,
              incoming,
              params.rasterSize
            );
            output = await gpuComposer.present(
              presentationLayers(source, time),
              signal,
              acquireGpuOutput,
              onGpuSubmitted
            );
          }
        );
      } else {
        endpoints.clear();
        const sample = await renderSample(time, signal);
        try {
          output = await gpuComposer.present(
            presentationLayers(sample.canvas, time, {
              color: plan.boundary.transition?.color ?? '#000000',
              opacity: blend.black,
            }),
            signal,
            acquireGpuOutput,
            onGpuSubmitted
          );
        } finally {
          sample.presentation.output?.release();
        }
      }
      handedOff = true;
      return output;
    } finally {
      if (!handedOff) output?.release();
    }
  };
  return {
    async drawIsolated(frame, signal, acquire) {
      signal.throwIfAborted();
      if (disposed || state.disposed) throw new DOMException('Composition changed', 'AbortError');
      const { job, sources } = frame;
      const time = sources.root.time;
      const camera =
        job.cameraOverride ?? resolveVideoCompositionFrame(sources.projectAt(time), time).camera;
      setCompositionCamera(job.cameraOverride);
      drawingGraphs++;
      try {
        if (sources.root.kind === 'scene') {
          graph.retireUnused();
          return await renderMaterializedFrame(
            params,
            state,
            canvas,
            stage,
            time,
            signal,
            job.cameraOverride,
            'apply',
            acquire,
            sources.root.fallback
              ? { fallback: sources.root.fallback, sourceJoin: sources.root.sourceJoin }
              : undefined,
            job.onGpuSubmitted,
            undefined,
            frame
          );
        }
        const output = await renderGraph(sources.root, signal, acquire, job.onGpuSubmitted, frame);
        if (!output) throw new PreviewGpuSerialFallback();
        return {
          canvas: output.canvas,
          presentation: {
            camera,
            time,
            facts: sources.projectAt(time),
            ...recordingHistoryIssues(state, sources.projects),
            renderer: { backend: 'gpu' },
            output,
          },
        };
      } finally {
        drawingGraphs--;
        settleRetirement();
      }
    },
    updateProject(project, nextPlans) {
      params = { ...params, project };
      plans = nextPlans;
      cutPlans = plans.filter(({ boundary }) => boundary.sampling === 'cut');
      graph.clear();
      endpoints.clear();
      releaseNestedCuts();
      colors.dispose();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      graph.clear();
      endpoints.dispose();
      releaseNestedCuts();
      cutSampler?.dispose();
      gpuComposer.dispose();
      glJoin?.dispose();
      glJoin = undefined;
      settleRetirement();
    },
    async renderFrameWithPresentation(
      time: number,
      signal: AbortSignal,
      nextCamera?: VideoCompositionCameraState,
      acquireGpuOutput?: GpuPreviewTargetFactory,
      onGpuSubmitted?: () => void
    ) {
      throwIfAborted(signal);
      if (disposed || state.disposed)
        throw new DOMException('Preview preparation was cancelled', 'AbortError');
      if (busy) throw new Error('Composition frame is already being materialized.');
      setCompositionCamera(nextCamera);
      busy = true;
      directSamples = !!acquireGpuOutput && params.previewRenderer !== 'legacy';
      let completedOutput: GpuPreviewOutput | undefined;
      try {
        outputTime = time;
        const plan = resolveActiveVideoProjectCompositionJoinPlan(plans, time);
        cutPlan = plan?.boundary.sampling === 'cut' ? plan : undefined;
        if (cutPlan || !plan) {
          releaseNestedCuts();
        }
        if (!cutPlan) {
          cutSampler?.dispose();
          cutSampler = undefined;
        }
        if (!plan) {
          endpoints.clear();
          graph.clear();
          return await renderMaterializedFrame(
            params,
            state,
            canvas,
            stage,
            time,
            signal,
            cameraOverride,
            sceneEdges === 'omit' ? 'omit' : undefined,
            acquireGpuOutput,
            undefined,
            onGpuSubmitted
          );
        }
        if (plan.boundary.scope === 'video') {
          endpoints.clear();
          graph.clear();
          const root = resolveMaterializedOutputTree(
            plans,
            params.sampleFps ?? params.project.fps,
            time
          );
          if (root.kind !== 'scene' || !root.sourceJoin)
            throw new Error('Missing source transition.');
          return await renderLeaf(
            time,
            signal,
            root.fallback,
            acquireGpuOutput,
            undefined,
            undefined,
            root.sourceJoin,
            sceneEdges !== 'omit'
          );
        }
        // A continuous transition retains footage, while the camera and decorations keep moving.
        if (plan.boundary.point && plan.boundary.point.clock !== 'splice') endpoints.clear();
        const facts =
          state.drawSources?.projectAt(time) ??
          (await state.history.prepare(params.project, time, signal));
        const framePresentation: PreviewScenePresentation = {
          camera: cameraOverride ?? resolveVideoCompositionFrame(facts, time).camera,
          time,
          facts,
          ...recordingHistoryIssues(state, state.drawSources?.projects ?? [facts]),
        };
        const blend = evaluateCompositionJoin(
          time,
          plan.seam,
          plan.before,
          plan.after,
          plan.boundary.transition?.type === 'gl' ? plan.boundary.transition.easing : 'LINEAR'
        )!;
        if (directSamples && acquireGpuOutput) {
          completedOutput = await renderGpuJoinFrame(
            plan,
            time,
            blend,
            signal,
            acquireGpuOutput,
            onGpuSubmitted
          );
          throwIfAborted(signal);
          if (disposed || state.disposed)
            throw new DOMException('Preview preparation was cancelled', 'AbortError');
          if (completedOutput) {
            const output = completedOutput;
            framePresentation.output = output;
            framePresentation.renderer = { backend: 'gpu' };
            completedOutput = undefined;
            return { canvas: output.canvas, presentation: framePresentation };
          }
          // Only GPU absence/device failure reaches the established Canvas compatibility path.
          directSamples = false;
          endpoints.clear();
          graph.clear();
        }
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Preview frame context is unavailable.');
        const samples = materializedJoinEndpoints(
          plan,
          params.sampleFps ?? params.project.fps,
          time
        );
        if (samples && plan.boundary.transition?.type === 'gl') {
          const selection = plan.boundary.transition.selection;
          await endpoints.withEndpoints(
            {
              key: plan,
              ...samples,
              incomingWeight: blend.incoming,
              ...(cutPlan ? { sampling: 'cut' as const } : {}),
            },
            signal,
            async ({ outgoing, incoming }) => {
              glJoin ??= createGlTransitionCanvas({
                ownerDocument: params.ownerDocument,
                reserve: (bytes) => resources.bytes('native-gl-transition', bytes),
              });
              await glJoin.render({
                context,
                from: outgoing,
                to: incoming,
                ...params.rasterSize,
                selection,
                progress: blend.incoming,
                ratio: params.rasterSize.width / params.rasterSize.height,
                signal,
              });
            }
          );
        } else if (samples) {
          await endpoints.draw(
            context,
            {
              key: plan,
              ...(cutPlan ? { sampling: 'cut' as const } : {}),
              ...samples,
              incomingWeight: blend.incoming,
            },
            signal
          );
        } else {
          endpoints.clear();
          await renderSample(time, signal);
        }
        throwIfAborted(signal);
        if (state.disposed)
          throw new DOMException('Preview preparation was cancelled', 'AbortError');
        const artwork = params.ownerDocument.createElement('canvas');
        artwork.width = params.rasterSize.width;
        artwork.height = params.rasterSize.height;
        try {
          const overlay = artwork.getContext('2d');
          if (!overlay) throw new Error('Composition edge artwork is unavailable.');
          if (plan.boundary.transition?.type === 'fade-black')
            drawCompositionColorOverlay(
              overlay,
              blend.black,
              plan.boundary.transition?.color ?? '#000000'
            );
          if (sceneEdges !== 'omit')
            drawVideoProjectSceneEdges(
              overlay,
              params.project,
              time,
              undefined,
              params.sampleFps ?? params.project.fps
            );
          const rect = { x: 0, y: 0, ...params.rasterSize };
          const inverse = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
          const gpuComposed = await gpuComposer.compose(
            context,
            [
              { source: canvas, rect, inverse },
              { source: artwork, rect, inverse },
            ],
            signal
          );
          if (!gpuComposed) context.drawImage(artwork, 0, 0);
          framePresentation.renderer = gpuComposed
            ? { backend: 'gpu' }
            : {
                backend: 'legacy',
                ...(params.previewRenderer !== 'legacy'
                  ? { fallback: gpuComposer.fallbackReason }
                  : {}),
              };
        } finally {
          artwork.width = artwork.height = 0;
        }
        return { canvas, presentation: framePresentation };
      } catch (error) {
        endpoints.clear();
        graph.clear();
        throw error;
      } finally {
        completedOutput?.release();
        directSamples = false;
        busy = false;
        settleRetirement();
      }
    },
  };
}

function createMaterializedJoinColors(ownerDocument: Document, size: VideoEditorPreviewRasterSize) {
  const sources = new Map<string, HTMLCanvasElement>();
  const key = crypto.randomUUID();
  return {
    layer(color: string, opacity: number): GpuPreviewLayer {
      let source = sources.get(color);
      if (!source) {
        source = ownerDocument.createElement('canvas');
        source.width = source.height = 1;
        const context = source.getContext('2d');
        if (!context) throw new Error('Composition color source is unavailable.');
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        sources.set(color, source);
      }
      return {
        source,
        opacity,
        rect: { x: 0, y: 0, ...size },
        inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        clampSourceEdges: ['left', 'top', 'right', 'bottom'],
        cache: { key: `native-join-color:${key}:${color}`, revision: source },
      };
    },
    dispose() {
      for (const source of sources.values()) source.width = source.height = 0;
      sources.clear();
    },
  };
}

function createMaterializerMediaState(
  params: Parameters<typeof createNativeCompositionMaterializer>[0]
): VideoPreviewMaterializerState {
  const state: VideoPreviewMaterializerState = {
    disposed: false,
    gpuOutputs: createMaterializerGpuOutputs(params.ownerDocument),
    ownsGpuPreview: !params.gpuPreview,
    effectPreparation: undefined,
    playbackSampler: null,
    playbackSamplerConversion: 'canvas',
    sourceProvider: null,
    gpuPreview:
      params.previewRenderer === 'legacy'
        ? null
        : (params.gpuPreview ??
          createNativeGpuPreviewRenderer(undefined, {
            maximumPresentationSurfaces: 5,
            maximumPresentationBytes: Math.max(
              256 * 1024 * 1024,
              params.rasterSize.width * params.rasterSize.height * 8 * 5
            ),
            createPreparationExecutor: (ownerDocument) =>
              createEffectRuntimeSandboxExecutor({
                ownerDocument,
                compositionBackend: 'gpu-scene-plan',
              }),
          })),
    spatialRenderer: null,
    transitionRenderer: null,
    stagingCanvas: null,
    captionRenderer: createVideoProjectCaptionRenderer(),
    history: createMaterializedRecordingFacts({
      output: params.sceneOutput,
      allowLiveHistoryFallback: params.allowLiveHistoryFallback,
    }),
    watermarkRenderer: createVideoProjectWatermarkRenderer(params.readAsset),
    effectRuntime: null,
    imageBank: {},
    videoRefs: {},
    videoSlots: [],
  };
  return state;
}

function disposeMaterializer(state: VideoPreviewMaterializerState, stage: HTMLDivElement): void {
  if (state.disposed) return;
  state.disposed = true;
  const spatial = state.spatialRenderer;
  state.spatialRenderer = null;
  spatial?.dispose();
  state.transitionRenderer?.dispose();
  state.transitionRenderer = null;
  if (state.stagingCanvas) {
    state.stagingCanvas.width = 0;
    state.stagingCanvas.height = 0;
  }
  state.stagingCanvas = null;
  state.videoSlots.forEach(({ video }) => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  });
  state.videoSlots = [];
  state.videoRefs = {};
  state.effectRuntime?.dispose();
  state.playbackSampler?.dispose();
  state.playbackSampler = null;
  state.sourceProvider?.dispose();
  state.sourceProvider = null;
  state.gpuOutputs.dispose();
  if (state.ownsGpuPreview) state.gpuPreview?.dispose();
  state.captionRenderer.clear();
  state.history.dispose();
  state.watermarkRenderer.clear();
  state.effectRuntime = null;
  stage.remove();
}

function recordingHistoryIssues(
  state: VideoPreviewMaterializerState,
  projects: readonly VideoProject[]
) {
  const issues = projects.map(state.history.issue);
  const camera = issues.find((issue) => issue?.camera)?.camera;
  const recording = issues.find((issue) => issue?.recording)?.recording;
  return camera || recording
    ? { historyFailures: { ...(camera ? { camera } : {}), ...(recording ? { recording } : {}) } }
    : {};
}

async function renderMaterializedScene(
  params: Parameters<typeof createNativeCompositionMaterializer>[0],
  state: VideoPreviewMaterializerState,
  canvas: HTMLCanvasElement,
  stage: HTMLDivElement,
  time: number,
  signal: AbortSignal,
  cameraOverride?: VideoCompositionCameraState,
  sceneEdges: 'apply' | 'omit' = 'apply',
  acquireGpuOutput?: GpuPreviewTargetFactory,
  endpointSource?: {
    source?: ReturnType<typeof createCompositionCutSampleSource>;
    sourceJoin?: SourceJoin | undefined;
    fallback: 'first' | 'last';
  },
  onGpuSubmitted?: () => void,
  consumeGpuFrame?: PreviewSceneRenderInput['consumeGpuFrame'],
  frame?: IsolatedDraw,
  view?: VideoProject,
  side = 0
): Promise<MaterializedPreviewFrame> {
  const assertActive = () => {
    throwIfAborted(signal);
    if (state.disposed) throw new DOMException('Preview preparation was cancelled', 'AbortError');
  };
  const fonts = prepareProjectTitleFonts(params.project.clips, signal);
  if (fonts) {
    await fonts;
    assertActive();
  }
  const sources = frame?.sources ?? state.drawSources;
  const effectPreparation = frame ? frame.job.effectPreparation : state.effectPreparation;
  const captured = sources?.leafAt(time, endpointSource?.fallback, side);
  const sourceRoute = endpointSource
    ? { kind: 'endpoint' as const, ...endpointSource }
    : typeof VideoDecoder !== 'undefined' && typeof VideoFrame !== 'undefined'
      ? { kind: 'canonical' as const }
      : { kind: 'compatibility' as const };
  let decodedVideoFrames: ReadonlyMap<string, VideoCompositionFrameSource> | undefined;
  let sampled:
    | Awaited<ReturnType<ReturnType<typeof createCompositionCutSampleSource>['sample']>>
    | undefined;
  let joinedCanvas: PreviewSceneSourceFrames | undefined;
  let completedOutput: GpuPreviewOutput | undefined;
  let prepared: Awaited<ReturnType<typeof prepareNativePreviewSceneFrame>>;
  let handedOff = false;
  try {
    assertActive();
    if (
      sourceRoute.kind === 'compatibility' &&
      !captured &&
      !params.prepareSources &&
      params.project.clips.some(
        (clip) => clip.type === 'VIDEO' && clip.playbackWindow && isClipActiveAtTime(clip, time)
      )
    ) {
      const conversion = state.gpuPreview?.acceptsNativeFrames ? 'native' : 'canvas';
      if (state.playbackSamplerConversion !== conversion) {
        state.playbackSampler?.dispose();
        state.playbackSampler = null;
        state.playbackSamplerConversion = conversion;
      }
      state.playbackSampler ??= createCompositionCutSampleSource({
        conversion,
        project: params.project,
        sourceTimelineFps: params.sourceTimelineFps,
        sourceUrl: (clip) => params.assetUrls[clip.assetId],
      });
      sampled = await state.playbackSampler.sample(time, signal, 'last', params.project);
      decodedVideoFrames = sampled.media;
    }
    assertActive();
    if (
      sourceRoute.kind === 'compatibility' &&
      !decodedVideoFrames &&
      !captured &&
      !params.prepareSources
    )
      await prepareMaterializedVideos(params, state, stage, time, signal);
    else state.videoRefs = {};
    assertActive();
    const renderProject =
      view ??
      sources?.projectAt(time) ??
      (await state.history.prepare(params.project, time, signal));
    assertActive();
    let input: PreviewSceneRenderInput = {
      assetUrls: params.assetUrls,
      ...(params.sceneOutput ? { sceneOutput: params.sceneOutput } : {}),
      ...(params.assertCaptions ? { assertCaptions: params.assertCaptions } : {}),
      ...(frame?.job.isPlaybackFrame || (params.sourceDiscontinuity === false && !endpointSource)
        ? { isPlaybackFrame: true }
        : {}),
      ...(acquireGpuOutput ? { acquireGpuOutput, deferFrameEvent: true } : {}),
      ...(consumeGpuFrame ? { consumeGpuFrame, deferFrameEvent: true } : {}),
      ...(onGpuSubmitted ? { onGpuSubmitted } : {}),
      previewRenderer: params.previewRenderer ?? 'gpu',
      ...(state.gpuPreview ? { gpuPreview: state.gpuPreview } : {}),
      sampleFps: params.sampleFps ?? params.project.fps,
      ...(sceneEdges === 'omit' ? { sceneEdges } : {}),
      captionRenderer: state.captionRenderer,
      watermarkRenderer: state.watermarkRenderer,
      stagingCanvas: () => {
        assertActive();
        state.stagingCanvas ??= params.ownerDocument.createElement('canvas');
        return state.stagingCanvas;
      },
      transitionRenderer: () => {
        assertActive();
        state.transitionRenderer ??= createNativeGlTrackCanvas(params.ownerDocument);
        return state.transitionRenderer;
      },
      spatialRenderer: () => {
        assertActive();
        if (state.spatialRenderer) return state.spatialRenderer;
        const renderer: ReviewSpatialRenderer = createReviewSpatialSession(() => {
          if (state.spatialRenderer !== renderer) return;
          state.spatialRenderer = null;
          renderer.dispose();
        });
        state.spatialRenderer = renderer;
        return renderer;
      },
      ...(cameraOverride ? { cameraOverride } : {}),
      canvas,
      currentTime: time,
      effectRuntimeExecutor: () => {
        assertActive();
        const mounted = params.effectRuntimeExecutor;
        if (mounted) return typeof mounted === 'function' ? mounted() : mounted;
        state.effectRuntime ??= createEffectRuntimeSandboxExecutor({
          ownerDocument: params.ownerDocument,
          ...(params.previewRenderer === 'legacy' ? {} : { compositionBackend: 'gpu-scene' }),
        });
        return state.effectRuntime;
      },
      imageBank: state.imageBank,
      prepareImages: (frames) =>
        prepareMaterializedImages(state.imageBank, frames, signal, renderProject, params),
      previewRasterSize: params.rasterSize,
      project: renderProject,
      ...(effectPreparation ? { effectPreparation } : {}),
      signal,
      stage,
      videoRefs: { current: state.videoRefs },
      ...(decodedVideoFrames ? { decodedVideoFrames } : {}),
      ...(sourceRoute.kind === 'endpoint' && sourceRoute.source
        ? {
            prepareSourceFrames: async (passes) => {
              sampled = await sourceRoute.source!.sample(
                time,
                signal,
                sourceRoute.fallback,
                renderProject,
                [
                  { frame: passes.overlayFrame, time },
                  ...passes.visualPasses.map((pass) => ({ frame: pass.frame, time: pass.time })),
                ]
              );
              const lease = sampled;
              return {
                nominal: lease.media,
                bindings: lease.bindings,
                media: lease.forFrame,
                release: () => {
                  if (sampled === lease) sampled = undefined;
                  lease.release();
                },
              };
            },
          }
        : {}),
    };
    const join = endpointSource?.sourceJoin;
    if (join && (captured || !params.prepareSources)) {
      const currentInput = input;
      const prepare = async (passes: ReturnType<typeof resolveVideoCompositionRenderPasses>) => {
        const current = captured
          ? captured.frames
          : await currentInput.prepareSourceFrames!(passes);
        const peerTime = join.peerTime;
        let peer: PreviewSceneSourceFrames | undefined;
        try {
          if (peerTime !== undefined) {
            const fallback = peerTime < join.plan.seam ? 'last' : 'first';
            if (sources) peer = sources.leafAt(peerTime, fallback).frames;
            else {
              const lease = await endpointSource.source!.sample(
                peerTime,
                signal,
                fallback,
                renderProject
              );
              peer = {
                nominal: lease.media,
                bindings: lease.bindings,
                media: lease.forFrame,
                release: lease.release,
              };
            }
          }
        } catch (error) {
          current.release();
          throw error;
        }
        return prepareSourceJoin(renderProject, join, current, peer, params.ownerDocument, signal);
      };
      input = { ...input, prepareSourceFrames: prepare };
    }
    if (join && typeof VideoFrame === 'undefined' && !params.prepareSources) {
      joinedCanvas = await input.prepareSourceFrames!(
        resolveVideoCompositionRenderPasses(renderProject, time)
      );
      input = { ...input, decodedVideoFrames: joinedCanvas.nominal };
    } else if (captured || params.prepareSources || join) {
      input = {
        ...input,
        ...(frame || params.requireGpu ? { gpuOnly: true } : {}),
        prepareSourceFrames:
          join && (captured || !params.prepareSources)
            ? input.prepareSourceFrames!
            : captured
              ? async () => captured.frames
              : (passes) => params.prepareSources!(input, passes, endpointSource?.fallback, join),
      };
      prepared = await prepareNativePreviewSceneFrame(
        input,
        captured ? { passes: captured.passes } : {}
      );
      assertActive();
      if (!prepared) throw new Error('Enhanced source preparation is unavailable.');
      input = prepared.input;
    } else if (sourceRoute.kind === 'endpoint') {
      if (typeof VideoFrame === 'undefined') {
        const passes = resolveVideoCompositionRenderPasses(renderProject, time);
        const bindings = await input.prepareSourceFrames!(passes);
        input = { ...input, decodedVideoFrames: bindings.nominal };
      } else {
        prepared = await prepareNativePreviewSceneFrame(input);
        assertActive();
        if (!prepared) throw new Error('Preview endpoint source preparation is unavailable');
        input = prepared.input;
      }
    } else if (sourceRoute.kind === 'canonical') {
      state.sourceProvider ??= createPreviewSourceProvider();
      const provider = state.sourceProvider;
      provider.retainSources(new Set(Object.values(params.assetUrls)));
      let unsupported = false;
      prepared = await prepareNativePreviewSceneFrame({
        ...input,
        sourceRuntime: {
          selected: true,
          timelineFps: params.sourceTimelineFps,
          async acquire(demands, requestSignal, options) {
            const lease = await provider.acquire(demands, requestSignal, options);
            try {
              assertActive();
              if (lease === null) unsupported = true;
              return lease;
            } catch (error) {
              lease?.release();
              throw error;
            }
          },
        },
      });
      assertActive();
      if (prepared) input = prepared.input;
      else {
        if (!unsupported) throw new Error('Preview source preparation is unavailable');
        await prepareMaterializedVideos(params, state, stage, time, signal);
        assertActive();
        input = { ...input, videoRefs: { current: state.videoRefs } };
      }
    }
    const drawn = await renderNativeCompositionScene(input);
    if (drawn) completedOutput = drawn.output;
    assertActive();
    if (!drawn) throw new Error('Preview frame is unavailable.');
    handedOff = true;
    return {
      canvas: completedOutput?.canvas ?? canvas,
      presentation: {
        ...drawn,
        facts: renderProject,
        ...recordingHistoryIssues(state, [renderProject]),
      },
    };
  } catch (error) {
    state.playbackSampler?.dispose();
    state.playbackSampler = null;
    throw error;
  } finally {
    let samplesReleased = false;
    try {
      try {
        prepared?.release();
      } finally {
        if (joinedCanvas) joinedCanvas.release();
        else sampled?.release();
      }
      samplesReleased = true;
    } finally {
      if (!handedOff || !samplesReleased) completedOutput?.release();
    }
  }
}

async function prepareMaterializedVideos(
  params: Parameters<typeof createNativeCompositionMaterializer>[0],
  state: VideoPreviewMaterializerState,
  stage: HTMLDivElement,
  time: number,
  signal: AbortSignal
): Promise<void> {
  const project = params.project;
  const activeVideos = project.clips
    .filter(isVideoClip)
    .filter((clip) => isClipActiveAtTime(clip, time) && hasCameraMediaAt(project, clip, time));
  const sources = activeVideos.map((clip) => {
    const src = params.assetUrls[clip.assetId];
    if (!src) throw new Error(`Preview video source is unavailable for clip ${clip.id}`);
    return { clip, src };
  });
  const used = new Set<HTMLVideoElement>();
  const refs: VideoPreviewMaterializerState['videoRefs'] = {};
  // Reserve surviving clips before new clips can reuse their source slots.
  for (const { clip, src } of sources) {
    const prior = state.videoRefs[clip.id];
    const slot = state.videoSlots.find(
      (entry) => entry.video === prior && entry.assetId === clip.assetId && entry.src === src
    );
    if (slot) {
      refs[clip.id] = slot.video;
      used.add(slot.video);
    }
  }
  for (const { clip, src } of sources) {
    if (refs[clip.id]) continue;
    let slot =
      state.videoSlots.find(
        (entry) => !used.has(entry.video) && entry.assetId === clip.assetId && entry.src === src
      ) ?? state.videoSlots.find((entry) => !used.has(entry.video));
    if (!slot) {
      const video = params.ownerDocument.createElement('video');
      Object.assign(video, { defaultMuted: true, muted: true, playsInline: true, preload: 'auto' });
      video.style.cssText = 'position:absolute;width:1px;height:1px;pointer-events:none';
      stage.append(video);
      slot = { assetId: clip.assetId, src, video };
      video.src = src;
      state.videoSlots.push(slot);
    } else if (slot.src !== src) {
      slot.video.pause();
      slot.video.src = src;
    }
    slot.assetId = clip.assetId;
    slot.src = src;
    refs[clip.id] = slot.video;
    used.add(slot.video);
  }
  state.videoRefs = refs;
  for (const { clip } of sources) {
    throwIfAborted(signal);
    if (state.disposed) throw new DOMException('Preview preparation was cancelled', 'AbortError');
    const video = refs[clip.id]!;
    video.pause();
    await waitForDecodedVideoFrame(
      video,
      getVideoClipSourceTime(clip, time, params.sourceTimelineFps ?? project.fps),
      project.fps,
      signal
    );
  }
}

async function prepareMaterializedImages(
  imageBank: Record<string, HTMLImageElement>,
  frames: readonly VideoCompositionFrame[],
  signal: AbortSignal,
  project: VideoProject,
  params: Pick<
    Parameters<typeof createNativeCompositionMaterializer>[0],
    'assetUrls' | 'ownerDocument'
  >
): Promise<void> {
  const demand = collectPreviewImageResourceDemand(frames);
  const keys = new Set([...demand.assets, ...demand.headers.keys()]);
  const background = getProjectSceneBackgroundImageAssetId(project);
  if (background) keys.add(background);
  const headerSources = new Map(
    projectWindowHeaderImages(project, [...demand.headers.values()]).map(({ key, src }) => [
      key,
      src,
    ])
  );
  await Promise.all(
    [...keys].map((key) => {
      let image = imageBank[key];
      if (!image) {
        const source = headerSources.get(key) ?? params.assetUrls[key];
        if (!source) return undefined;
        image = params.ownerDocument.createElement('img');
        image.src = source;
        imageBank[key] = image;
      }
      return image ? waitForImage(image, signal) : undefined;
    })
  );
}
