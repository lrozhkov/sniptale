import { createSceneSpotlightMaterialOwner } from '../../features/video/composition/draw/spotlight-material';
import {
  glTransitionUniforms,
  type GlTransitionSelection,
} from '../../features/video/project/transition/gl-catalog';
import { createPreparedSourceBudget } from '../../features/video/composition/export-enhancement/prepared-source';
import type { ExportEnhancer } from '../../features/video/composition/export-enhancement/enhancer';
import { prepareReviewExportSourceSampling } from './export-source-sampling';
import { reviewSplitRasterAt } from './camera-split-screen';
import { reviewActiveAnnotationText } from './draw-annotation-text';
import type { VideoCompositionFrameSource } from '../../features/video/composition/draw/media-source';
import {
  reviewGpuAnnotationLayer,
  reviewGpuAnnotationGroup,
  reviewGpuAnnotationDensity,
} from './gpu-preview-annotations';
import { prepareEffectRuntimeGpuScene } from '../../features/video/composition/effect-runtime/render/gpu-plan';
import { createRetainedRasterMaterialOwner } from '../../features/video/composition/canvas/retained-raster-material';
import type { PreviewGpuCanvasFactory, PreviewGpuCanvasLease } from './preview-render-resources';
import { buildReviewGpuScene, reviewGpuStaticBackgroundDrift } from './gpu-preview-scene';
import type { PreviewRendererStatus } from '../../features/video/preview/preferences';
import {
  reviewGpuArtworkGeometry,
  reviewPresentedGeometry,
  type ReviewPresentedGeometry,
} from './gpu-preview-geometry';
import {
  createGpuPreviewRenderer,
  GpuPreviewDeviceError,
  type GpuPreviewGroup,
  type GpuPreviewLayer,
  type GpuPreviewRenderer,
} from '../../features/video/composition/canvas/gpu-preview';
import type {
  RenderCanvasLease,
  RenderResources,
} from '../../features/video/composition/canvas/render-resources';
import type { QuickEditHomography } from '../../features/video/composition/motion/spatial-geometry';
import { computeQuickEditSceneLayout } from '../../features/video/review/advanced/scene';
import type { QuickEditCameraTransform } from '../../features/video/review/advanced/types';
import { hasSceneBackgroundMotion } from '../../features/video/project/scene/background-motion';
import { resolveQuickEditShadow } from '../../features/video/review/advanced/shadow';
import { drawReviewSceneShadow } from './scene-shadow';
import type { PreviewScene, PreviewSceneDimensions } from './preview-scene';
import {
  resolveReviewPreviewBackgroundImage,
  resolveReviewPreviewHeaderImage,
  resolveReviewPreviewSceneAtTime,
  type ReviewPreviewStyleResources,
} from './preview-source-style';
import type { prepareReviewCaptions } from './render-captions';
import { createReviewBackgroundPainter } from './scene-background';
import {
  createReviewGpuPrimitives,
  reviewGpuFinishLayers,
  type reviewGpuContentLayers,
  type ReviewGpuCamera,
} from './gpu-preview-layers';
import { hasActiveReviewAnnotationEffectAt } from '../../features/video/review/annotation-effects/timing';
import {
  reviewCutTransitionResultTimes,
  reviewCutTransitionSides,
  type ReviewTransitionFrames,
  type ReviewTransitionSample,
} from './cut-transition-frames';
import type { reviewCutTransitionAt } from '../../features/video/review/cuts';

interface ReviewGpuRenderInput {
  scene: PreviewScene;
  dimensions: Dimensions;
  geometry: ReviewPresentedGeometry;
  frame: VideoFrame;
  exportEnhancer?: ExportEnhancer | undefined;
  freezeSampleIdentity?: object | undefined;
  sourceSample?: Pick<ReviewTransitionSample, 'timestamp' | 'draw'> | undefined;
  orientation?: VideoCompositionFrameSource['orientation'];
  sourceTime: number;
  context: CanvasRenderingContext2D;
  header: ImageBitmap | null;
  image: ImageBitmap | null;
  styleResources?: ReviewPreviewStyleResources | undefined;
  painter: ReturnType<typeof createReviewBackgroundPainter>;
  captions: Captions | null;
  signal: AbortSignal;
  fps?: number;
  camera?: ReviewGpuCamera;
  annotations?: Parameters<typeof reviewGpuContentLayers>[0]['annotations'];
  watermark?: Parameters<typeof reviewGpuFinishLayers>[0]['watermark'];
  admit?(bitmaps: readonly { width: number; height: number }[]): void;
  sceneAt?(resultTime: number, sourceTime: number): Promise<PreviewScene>;
  cameraOverride?: QuickEditCameraTransform;
  allowAnnotatedGlOverlap?: boolean;
  transition?: {
    blend: NonNullable<ReturnType<typeof reviewCutTransitionAt>>;
    frames: ReviewTransitionFrames;
    resultOffset?: number;
  };
}
type ReviewGpuSceneInput = Omit<ReviewGpuRenderInput, 'context'>;
type ReviewGpuPresentationInput = ReviewGpuSceneInput & {
  acquireOutput: PreviewGpuCanvasFactory;
  playback?: boolean;
};
type BitmapOutput = { kind: 'bitmap'; context: CanvasRenderingContext2D };
type PresentationOutput = {
  kind: 'presentation';
  acquireOutput: PreviewGpuCanvasFactory;
  playback: boolean;
};

/** Completed pixels retain their backend until publication releases this receipt. */
export interface ReviewGpuPresentedFrame {
  canvas: HTMLCanvasElement;
  release(): void;
  outputKind: 'gpu-surface';
  retainedProviderBytes(): number;
  isRetiredProvider(): boolean;
}

const identity: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
type Captions = Awaited<ReturnType<typeof prepareReviewCaptions>>;
type Dimensions = PreviewSceneDimensions;

function hasReachableMagnifyCue(scene: PreviewScene): boolean {
  return scene.clicks.some(
    (cue) =>
      !cue.gesture &&
      cue.settings.effect === 'magnify' &&
      Number.isFinite(cue.start) &&
      Number.isFinite(cue.end) &&
      cue.end > cue.start &&
      Number.isFinite(cue.settings.magnification ?? 1.6) &&
      (cue.settings.magnification ?? 1.6) > 1
  );
}

/** Request-owned artwork permits authored camera and overlay motion between pending frames. */
export function reviewGpuPreviewConcurrency(
  scene: PreviewScene,
  annotationMaximumInFlight: 1 | 2 = 1,
  allowCameraCaptureOverlap = false
): 1 | 2 {
  const plan = scene.outerFadePlan;
  return (scene.webcam?.enabled && !allowCameraCaptureOverlap) ||
    (annotationMaximumInFlight !== 2 &&
      scene.annotationEffects?.lane.enabled &&
      scene.annotationEffects.lane.instances.some((instance) => instance.enabled)) ||
    (plan &&
      (plan.segments.some(
        (segment) => segment.name !== 'main' || segment.content.kind !== 'main'
      ) ||
        (plan.joins?.length ?? 0) > 0))
    ? 1
    : 2;
}

/** Live GL preview can overlap only when both endpoint scenes require at most one raster batch. */
export function canShareReviewGpuGlTransition(args: {
  scene: PreviewScene;
  transition: NonNullable<ReviewGpuRenderInput['transition']>;
  resultTime: number;
  annotationMaximumInFlight?: 1 | 2;
  presentation: boolean;
  playback: boolean;
  exportEnhancer?: boolean;
  camera?: boolean;
  cameraOverride?: boolean;
  recordingHistory?: boolean;
  boundary?: boolean;
}): boolean {
  if (
    !args.presentation ||
    !args.playback ||
    args.exportEnhancer ||
    args.camera ||
    args.cameraOverride ||
    args.recordingHistory ||
    args.boundary ||
    args.transition.blend.plan.type !== 'gl' ||
    args.transition.blend.plan.scope === 'video' ||
    args.annotationMaximumInFlight !== 2 ||
    reviewGpuPreviewConcurrency(args.scene, args.annotationMaximumInFlight) !== 2
  )
    return false;
  const annotations = args.scene.annotationEffects;
  if (!annotations?.lane.enabled) return false;
  const times = reviewCutTransitionResultTimes(
    args.transition.blend,
    args.resultTime,
    args.transition.resultOffset
  );
  if (!times) return false;
  let activeEndpoints = 0;
  for (const time of new Set(times)) {
    if (hasActiveReviewAnnotationEffectAt(annotations.lane, annotations.segments, time)) {
      activeEndpoints++;
      if (activeEndpoints > 1) return false;
    }
  }
  return true;
}

/** One Gallery preview session owns its GPU resources and failure fallback. */
export function createReviewGpuPreview(args: {
  resources: RenderResources;
  reserve(bytes: number): { release(): void };
  maximumInFlight?: 1 | 2;
  maximumPresentationSurfaces?: 5;
  allowEarlyEffectsWarm?: boolean;
}) {
  let renderer: GpuPreviewRenderer | null = null;
  let initialization: Promise<GpuPreviewRenderer | null> | null = null;
  let disabled = false;
  let fallbackReason: PreviewRendererStatus['fallback'];
  let disposed = false;
  let active = 0;
  let publicationHolds = 0;
  const failedProviders = new WeakSet<GpuPreviewRenderer>();
  const warmedEffectsProviders = new WeakSet<GpuPreviewRenderer>();
  const fixedSampleTokens = new WeakMap<
    ReviewTransitionSample,
    WeakMap<NonNullable<PreviewScene['sourceFilters']>, object>
  >();
  const fixedSampleToken = (
    sample: ReviewTransitionSample,
    filters: NonNullable<PreviewScene['sourceFilters']>
  ) => {
    let byFilters = fixedSampleTokens.get(sample);
    let token = byFilters?.get(filters);
    if (!token) {
      if (!byFilters) {
        byFilters = new WeakMap();
        fixedSampleTokens.set(sample, byFilters);
      }
      token = Object.freeze({});
      byFilters.set(filters, token);
    }
    return token;
  };
  const freezeStyleTokens = new WeakMap<
    object,
    WeakMap<NonNullable<PreviewScene['sourceFilters']>, object>
  >();
  const freezeStyleToken = (
    identity: object,
    filters: NonNullable<PreviewScene['sourceFilters']>
  ) => {
    let byFilters = freezeStyleTokens.get(identity);
    let token = byFilters?.get(filters);
    if (!token) {
      if (!byFilters) {
        byFilters = new WeakMap();
        freezeStyleTokens.set(identity, byFilters);
      }
      token = Object.freeze({});
      byFilters.set(filters, token);
    }
    return token;
  };
  let activeScene: PreviewScene | null = null;
  let activeDimensions: Dimensions | null = null;
  let activePainter: ReturnType<typeof createReviewBackgroundPainter> | null = null;
  let activeHeader: ImageBitmap | null = null;
  let activeImage: ImageBitmap | null = null;
  let activeWatermark: Parameters<typeof reviewGpuFinishLayers>[0]['watermark'] | undefined;
  let activeAnnotations: ReviewGpuSceneInput['annotations'] = undefined;
  let overlapSafe = false;
  let sceneReleased = false;
  let artworkRevision = 0;
  let coverage = createRetainedRasterMaterialOwner<HTMLCanvasElement>();
  let spotlightMaterials = createSceneSpotlightMaterialOwner();
  const lifetime = new AbortController();
  let sceneLifetime = new AbortController();
  type Artwork = {
    painter: ReturnType<typeof createReviewBackgroundPainter>;
    background: RenderCanvasLease;
    decoration: RenderCanvasLease | null;
    overlay: RenderCanvasLease | null;
    rect: { x: number; y: number; width: number; height: number };
    key: string;
    backgroundRevision: number;
    image: ImageBitmap | null;
    captionKey: string;
    captionOwner: Captions | null;
    captionRevision: number;
  };
  const slots: { active: boolean; artwork: Artwork | null }[] = Array.from(
    { length: args.maximumInFlight ?? 1 },
    () => ({ active: false, artwork: null })
  );
  const clearSlot = (slot: (typeof slots)[number]) => {
    slot.artwork?.painter.dispose();
    slot.artwork?.background.release();
    slot.artwork?.decoration?.release();
    slot.artwork?.overlay?.release();
    slot.artwork = null;
  };
  const clear = () => {
    spotlightMaterials.dispose();
    spotlightMaterials = createSceneSpotlightMaterialOwner();
    coverage.dispose();
    coverage = createRetainedRasterMaterialOwner<HTMLCanvasElement>();
    for (const slot of slots) clearSlot(slot);
    sceneReleased = false;
  };
  const disposeRetiredRenderer = () => {
    if (!disposed || active || publicationHolds) return;
    const provider = renderer;
    renderer = null;
    provider?.dispose();
  };
  const warmUpcoming = (input: ReviewGpuSceneInput, provider: GpuPreviewRenderer) => {
    if (!provider.preparePipelines || !input.annotations || input.signal.aborted || disposed)
      return;
    try {
      input.annotations.warmUpcomingGpu({
        time: input.geometry.resultTime,
        fps: input.fps ?? 30,
        ...(input.scene.annotationEffects
          ? { instances: input.scene.annotationEffects.lane.instances }
          : {}),
        context: provider,
        inputs: [input.scene, input.dimensions],
        signal: sceneLifetime.signal,
        densityAt(time) {
          const futureScene = resolveReviewPreviewSceneAtTime(input.scene, time);
          const future = reviewPresentedGeometry(futureScene, input.dimensions, time);
          return reviewGpuAnnotationDensity(
            futureScene.source,
            input.dimensions,
            future.layout.videoTransform
          );
        },
        prepare(entry, time) {
          const futureScene = resolveReviewPreviewSceneAtTime(input.scene, time);
          const future = reviewPresentedGeometry(futureScene, input.dimensions, time);
          const base = computeQuickEditSceneLayout({
            ...futureScene,
            output: input.dimensions.canonical,
            camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
          });
          const marker = new OffscreenCanvas(1, 1);
          let reservation: { release(): void } | undefined;
          try {
            reservation = args.resources.bytes('annotation-warm-coverage', 4);
            const full = { x: 0, y: 0, ...input.dimensions.canonical };
            const annotation =
              entry.instance.attachment === 'content'
                ? reviewGpuAnnotationGroup(
                    [entry],
                    base.videoRect,
                    input.dimensions.canonical,
                    future.inverse,
                    { source: marker }
                  )
                : reviewGpuAnnotationLayer(entry, full, entry.source);
            // Real annotations follow scene content. Keep their non-leading group topology without future media.
            return provider.preparePipelines!({
              output: input.dimensions.backing,
              logical: input.dimensions.canonical,
              layers: [
                {
                  source: marker,
                  rect: { x: 0, y: 0, width: 1, height: 1 },
                  inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
                },
                annotation,
              ],
              signal: sceneLifetime.signal,
            });
          } finally {
            marker.width = 0;
            marker.height = 0;
            reservation?.release();
          }
        },
      });
    } catch {
      // Preparation is advisory; foreground publication already succeeded.
    }
  };
  function execute(
    input: ReviewGpuSceneInput,
    output: BitmapOutput | { kind: 'pipelines' }
  ): Promise<boolean>;
  function execute(
    input: ReviewGpuSceneInput,
    output: PresentationOutput
  ): Promise<false | ReviewGpuPresentedFrame>;
  async function execute(
    input: ReviewGpuSceneInput,
    output: BitmapOutput | PresentationOutput | { kind: 'pipelines' }
  ): Promise<boolean | ReviewGpuPresentedFrame> {
    if (disabled || disposed) return false;
    const { scene, dimensions, geometry } = input;
    // Caption layout is immutable; each request slot owns its caption canvas and GPU texture.
    const canShareTransition =
      !input.transition ||
      (output.kind === 'presentation' &&
        (!input.annotations ||
          (output.playback &&
            input.allowAnnotatedGlOverlap === true &&
            input.transition.blend.plan.type === 'gl' &&
            !input.exportEnhancer)));
    const safe =
      reviewGpuPreviewConcurrency(scene, input.annotations?.maximumInFlight) === 2 &&
      !input.camera &&
      canShareTransition &&
      !input.cameraOverride &&
      (!input.annotations || input.annotations.maximumInFlight === 2);
    if (
      active &&
      (active >= (args.maximumInFlight ?? 1) ||
        sceneReleased ||
        !overlapSafe ||
        !safe ||
        activeScene !== scene ||
        activeDimensions !== dimensions ||
        activePainter !== input.painter ||
        activeHeader !== input.header ||
        activeImage !== input.image ||
        activeWatermark !== input.watermark ||
        activeAnnotations !== input.annotations)
    )
      throw new Error('GPU preview overlap is unavailable.');
    if (!active) {
      activeScene = scene;
      activeDimensions = dimensions;
      activePainter = input.painter;
      activeHeader = input.header;
      activeImage = input.image;
      activeWatermark = input.watermark;
      activeAnnotations = input.annotations;
      overlapSafe = safe;
    }
    const slot = slots.find((candidate) => !candidate.active);
    if (!slot) throw new Error('GPU preview overlap is unavailable.');
    slot.active = true;
    const sceneSignal = sceneLifetime.signal;
    const signal = AbortSignal.any([input.signal, lifetime.signal, sceneSignal]);
    active++;
    const useGpuSpotlightDim =
      output.kind === 'presentation' && output.playback && !input.exportEnhancer;
    const primitives = createReviewGpuPrimitives(
      args.resources,
      (role, key, size, paint) =>
        coverage.borrow(args.resources, JSON.stringify([role, key, size]), () => {
          const raster = args.resources.canvas(role, size);
          try {
            paint(raster.context);
            return { value: raster.canvas, release: () => raster.release() };
          } catch (error) {
            raster.release();
            throw error;
          }
        }),
      useGpuSpotlightDim ? spotlightMaterials.acquireGpuDim : spotlightMaterials.acquire
    );
    const ownedFrames: VideoFrame[] = [];
    const endpointOutputs: { bitmap: ImageBitmap; release(): void }[] = [];
    const annotationHolds: { release(): void; independent: boolean }[] = [];
    let sharedAnnotationBatch:
      | Awaited<ReturnType<NonNullable<typeof input.annotations>['prepareGpu']>>
      | undefined;
    let acquiredOutput: PreviewGpuCanvasLease | null = null;
    let preparedEffects: Awaited<ReturnType<typeof prepareEffectRuntimeGpuScene>> | undefined;
    const releaseAnnotations = (start: number) => {
      for (const hold of annotationHolds.splice(start)) hold.release();
    };
    try {
      initialization ??= createGpuPreviewRenderer({
        reserve: args.reserve,
        maximumInFlight: args.maximumInFlight ?? 1,
        ...(args.maximumPresentationSurfaces
          ? { maximumPresentationSurfaces: args.maximumPresentationSurfaces }
          : {}),
      });
      try {
        renderer = await initialization;
      } catch (error) {
        if (signal.aborted || !(error instanceof GpuPreviewDeviceError)) throw error;
        disabled = true;
        fallbackReason = 'device-failed';
        return false;
      }
      signal.throwIfAborted();
      if (!renderer || disposed) {
        disabled = true;
        fallbackReason = 'unavailable';
        return false;
      }
      if (output.kind === 'presentation' && !renderer.createSurface) {
        fallbackReason = 'unavailable';
        return false;
      }
      const currentScene = resolveReviewPreviewSceneAtTime(scene, geometry.resultTime);
      const currentImage = resolveReviewPreviewBackgroundImage(
        currentScene,
        scene,
        input.styleResources,
        input.image
      );
      const currentHeader = resolveReviewPreviewHeaderImage(
        scene,
        currentScene,
        dimensions,
        input.styleResources,
        input.header
      );
      const {
        scale,
        background,
        base,
        decor: decorRect,
      } = reviewGpuArtworkGeometry(currentScene, dimensions);
      const drift = reviewGpuStaticBackgroundDrift(currentScene.background);
      const paintDensity = drift
        ? Math.min(1, 2048 / Math.max(dimensions.backing.width, dimensions.backing.height))
        : 1;
      const paintSize = {
        width: Math.max(1, Math.round(dimensions.backing.width * paintDensity)),
        height: Math.max(1, Math.round(dimensions.backing.height * paintDensity)),
      };
      const key = JSON.stringify([
        dimensions,
        background,
        base.videoRect,
        base.windowRect,
        decorRect,
      ]);
      if (!slot.artwork || slot.artwork.key !== key) {
        clearSlot(slot);
        const retained: RenderCanvasLease[] = [];
        try {
          const bg = args.resources.canvas('preview-gpu-background', paintSize);
          retained.push(bg);
          const decoration = resolveQuickEditShadow(background, scale)
            ? args.resources.canvas('preview-gpu-decoration', decorRect)
            : null;
          if (decoration) {
            retained.push(decoration);
            const ctx = decoration.context;
            ctx.translate(-decorRect.x, -decorRect.y);
            const radius = background.enabled ? background.layout.cornerRadius : 0;
            drawReviewSceneShadow(ctx, background, base.windowRect, radius, scale);
          }
          slot.artwork = {
            painter: createReviewBackgroundPainter(args.resources),
            background: bg,
            decoration,
            overlay: null,
            rect: decorRect,
            key,
            backgroundRevision: 0,
            image: null,
            captionKey: '',
            captionOwner: null,
            captionRevision: 0,
          };
        } catch (error) {
          for (const lease of retained) lease.release();
          throw error;
        }
      }
      const art = slot.artwork;
      if (
        art.backgroundRevision === 0 ||
        art.image !== currentImage ||
        (currentScene.background.enabled &&
          hasSceneBackgroundMotion(currentScene.background.motion) &&
          !drift)
      ) {
        const bgScale = paintSize.width / (currentScene.canvas?.width ?? currentScene.source.width);
        const { motion: _motion, ...basePaint } = currentScene.background;
        const backgroundPaint = drift ? basePaint : currentScene.background;
        const paint = backgroundPaint.enabled
          ? {
              ...backgroundPaint,
              layout: {
                ...backgroundPaint.layout,
                cornerRadius: backgroundPaint.layout.cornerRadius * bgScale,
                blur: (backgroundPaint.layout.blur ?? 0) * bgScale,
              },
            }
          : backgroundPaint;
        art.painter.draw(art.background.context, {
          background: paint,
          image: currentImage,
          ...paintSize,
          currentTime: geometry.resultTime,
        });
        art.image = currentImage;
        art.backgroundRevision = ++artworkRevision;
      }
      const captionKey =
        input.captions?.plan.cues
          .filter((cue) => cue.start <= geometry.resultTime && geometry.resultTime < cue.end)
          .map((cue) => cue.id)
          .join('|') ?? '';
      if (
        captionKey &&
        (art.captionOwner !== input.captions ||
          art.captionKey !== captionKey ||
          art.captionRevision === 0)
      ) {
        art.overlay ??= args.resources.canvas('preview-gpu-captions', dimensions.backing);
        const ctx = art.overlay.context;
        ctx.clearRect(0, 0, dimensions.backing.width, dimensions.backing.height);
        ctx.save();
        ctx.scale(
          dimensions.backing.width / dimensions.canonical.width,
          dimensions.backing.height / dimensions.canonical.height
        );
        input.captions?.draw(ctx, geometry.resultTime);
        ctx.restore();
        art.captionRevision = ++artworkRevision;
      }
      art.captionOwner = input.captions;
      art.captionKey = captionKey;
      const full = { x: 0, y: 0, ...dimensions.canonical };
      const radius = background.enabled ? background.layout.cornerRadius : 0;
      const caption: GpuPreviewLayer | undefined =
        captionKey && art.overlay
          ? {
              source: art.overlay.canvas,
              rect: full,
              inverse: identity,
              cache: { key: 'captions', revision: art.captionRevision },
            }
          : undefined;
      const lane = scene.annotationEffects?.lane;
      const transformMain =
        input.transition?.blend.plan.type === 'gl' ||
        reviewSplitRasterAt(
          scene.webcam,
          input.sourceTime,
          !!input.camera,
          dimensions.backing,
          geometry.resultTime
        );
      const finalAnnotationText =
        transformMain && lane?.enabled
          ? reviewActiveAnnotationText(lane.textClips ?? [], geometry.resultTime, 'viewport')
          : [];
      const { annotations } = input;
      const sceneAnnotations: ReviewGpuSceneInput['annotations'] =
        output.kind === 'pipelines' && annotations
          ? {
              ...annotations,
              prepareGpu: (time, density, fps, prepareSignal, instances) =>
                annotations.prepareGpu(time, density, fps, prepareSignal, instances, {
                  advanceClock: false,
                }),
            }
          : annotations;
      const sceneInputs = {
        dimensions,
        playback: output.kind === 'presentation' && output.playback && !input.exportEnhancer,
        base,
        radius,
        header: currentHeader,
        artwork: {
          background: art.background.canvas,
          decoration: art.decoration?.canvas ?? null,
          rect: art.rect,
          backgroundRevision: art.backgroundRevision,
          retainedDrift: drift !== null,
          backgroundSettings: currentScene.background,
          backgroundImage: currentImage,
          decorationRevision: art,
        },
        painter: art.painter,
        image: currentImage,
        resultTime: geometry.resultTime,
        omitAnnotationText: finalAnnotationText.length > 0,
        primitives,
        cameraOverride: input.cameraOverride,
        fps: input.fps,
        annotations: sceneAnnotations,
        retainAnnotationBatch(
          batch: Awaited<ReturnType<NonNullable<typeof input.annotations>['prepareGpu']>>
        ) {
          annotationHolds.push({ ...batch.retain(), independent: batch.independent });
        },
        admit: input.admit,
        signal,
      };
      const moving: Pick<ReviewTransitionSample, 'timestamp' | 'draw' | 'toVideoFrame'> = {
        timestamp: input.sourceSample?.timestamp ?? input.frame.timestamp / 1e6,
        draw(context, x, y, width, height) {
          if (!input.sourceSample) throw new Error('Enhanced GPU source pixels are unavailable.');
          input.sourceSample.draw(context, x, y, width, height);
        },
      };
      const samplingBudget = createPreparedSourceBudget();
      const buildScene = async (
        sceneInput: Parameters<typeof buildReviewGpuScene>[0],
        sample: Pick<ReviewTransitionSample, 'timestamp' | 'draw'>
      ) => {
        const current = sceneInput.scene;
        const sampling = input.exportEnhancer
          ? await prepareReviewExportSourceSampling({
              enhancer: input.exportEnhancer,
              budget: samplingBudget,
              scene: {
                sourceSize: current.source,
                sourceFilters: current.sourceFilters,
                ...(current.canvas ? { baseCanvas: current.canvas } : {}),
                windowHeader: current.windowHeader,
                background: current.background,
                zoomRegions: current.zoomRegions,
                clickCues: current.clicks,
                sceneScale:
                  dimensions.canonical.width / (current.canvas?.width ?? current.source.width),
              },
              output: dimensions.backing,
              sample,
              sourceTime: sceneInput.sourceTime,
              resultTime: sceneInput.geometry.resultTime,
              signal,
              ...(input.cameraOverride ? { camera: sceneInput.geometry.camera } : {}),
            })
          : null;
        if (sampling) primitives.retain({ release: sampling.dispose });
        return buildReviewGpuScene({ ...sceneInput, sampling });
      };
      let main: GpuPreviewGroup;
      if (input.transition && input.transition.blend.plan.type !== 'fade-black') {
        const transition = input.transition.blend;
        if (
          transition.plan.type === 'gl' &&
          !glTransitionUniforms(
            transition.plan.selection,
            transition.incoming,
            dimensions.canonical.width / dimensions.canonical.height
          )
        )
          throw new Error('GL transition settings are unavailable.');
        const sides = reviewCutTransitionSides(
          input.transition.blend,
          input.transition.frames,
          moving,
          geometry.resultTime,
          input.transition.resultOffset
        );
        // Identical result clocks and scene geometry sample the same annotation pixels on both sides.
        // The render owns this batch until both endpoint graphs finish borrowing it.
        let sharedAnnotationPlans:
          | ReturnType<NonNullable<typeof sceneAnnotations>['describe']>
          | undefined;
        const endpointAnnotations =
          sceneAnnotations && !input.sceneAt && sides[0].resultTime === sides[1].resultTime
            ? {
                ...sceneAnnotations,
                describe(...params: Parameters<typeof sceneAnnotations.describe>) {
                  sharedAnnotationPlans ??= sceneAnnotations.describe(...params);
                  return sharedAnnotationPlans;
                },
                async prepareGpu(...params: Parameters<typeof sceneAnnotations.prepareGpu>) {
                  sharedAnnotationBatch ??= await sceneAnnotations.prepareGpu(...params);
                  return { ...sharedAnnotationBatch, release() {} };
                },
              }
            : sceneAnnotations;
        const allowFixedSourceFilterReuse =
          output.kind === 'presentation' && !input.exportEnhancer && transition.plan.type === 'gl';
        const fixedSideIndex = transition.beforeSeam ? 1 : 0;
        const expectedFixedSample = transition.beforeSeam
          ? input.transition.frames.right
          : input.transition.frames.left;
        const sources: Array<GpuPreviewGroup | ImageBitmap> = [];
        for (const [sideIndex, side] of sides.entries()) {
          const frame = side.sample === moving ? input.frame : side.sample.toVideoFrame?.();
          if (!frame) throw new Error('Transition GPU pixels are unavailable.');
          if (frame !== input.frame) ownedFrames.push(frame);
          const historyScene =
            (await input.sceneAt?.(side.resultTime, side.sample.timestamp)) ?? scene;
          const sideScene = resolveReviewPreviewSceneAtTime(historyScene, side.resultTime);
          const sideImage = resolveReviewPreviewBackgroundImage(
            sideScene,
            historyScene,
            input.styleResources,
            input.image
          );
          const sideHeader = resolveReviewPreviewHeaderImage(
            historyScene,
            sideScene,
            dimensions,
            input.styleResources,
            input.header
          );
          const sameAppearance =
            sideScene.background === currentScene.background &&
            sideScene.windowHeader === currentScene.windowHeader &&
            sideImage === currentImage;
          const sideArt = sameAppearance
            ? { base, scale, background, decor: decorRect }
            : reviewGpuArtworkGeometry(sideScene, dimensions);
          const sideRadius = sideArt.background.enabled
            ? sideArt.background.layout.cornerRadius
            : 0;
          const sideDecoration = sameAppearance
            ? sceneInputs.artwork.decoration
            : resolveQuickEditShadow(sideArt.background, sideArt.scale)
              ? primitives.raster('preview-gpu-transition-decoration', sideArt.decor, (ctx) => {
                  ctx.translate(-sideArt.decor.x, -sideArt.decor.y);
                  drawReviewSceneShadow(
                    ctx,
                    sideArt.background,
                    sideArt.base.windowRect,
                    sideRadius,
                    sideArt.scale
                  );
                })
              : null;
          const sideArtwork = sameAppearance
            ? sceneInputs.artwork
            : {
                ...sceneInputs.artwork,
                decoration: sideDecoration,
                rect: sideArt.decor,
                decorationRevision: sideDecoration ?? sideArt.decor,
              };
          const sourceFilterReuseToken =
            sideScene.sourceFilters &&
            allowFixedSourceFilterReuse &&
            sideIndex === fixedSideIndex &&
            side.sample !== moving &&
            side.sample === expectedFixedSample &&
            frame !== input.frame
              ? fixedSampleToken(expectedFixedSample, sideScene.sourceFilters)
              : undefined;
          const pose = reviewPresentedGeometry(
            sideScene,
            dimensions,
            side.resultTime,
            input.cameraOverride
          );
          const firstHold = annotationHolds.length;
          const endpoint = await buildScene(
            {
              ...sceneInputs,
              base: sideArt.base,
              radius: sideRadius,
              header: sideHeader,
              image: sideImage,
              artwork: sideArtwork,
              source: frame,
              scene: sideScene,
              geometry: pose,
              annotations: endpointAnnotations,
              sourceTime: side.sample.timestamp,
              orientation:
                side.sample === moving
                  ? input.orientation
                  : { rotation: side.sample.rotation ?? 0, flip: side.sample.flip ?? false },
              ...(sourceFilterReuseToken ? { sourceFilterReuseToken } : {}),
            },
            side.sample
          );
          if (annotationHolds.slice(firstHold).every((hold) => hold.independent))
            sources.push(endpoint);
          else {
            const reservation = args.resources.bytes(
              'preview-gpu-annotation-endpoint',
              dimensions.backing.width * dimensions.backing.height * 4
            );
            let retained = false;
            try {
              const bitmap = await renderer.render({
                output: dimensions.backing,
                logical: dimensions.canonical,
                layers: endpoint.layers,
                signal,
              });
              endpointOutputs.push({ bitmap, release: () => reservation.release() });
              retained = true;
              signal.throwIfAborted();
              sources.push(bitmap);
            } finally {
              if (!retained) reservation.release();
              // Each endpoint fence ends its raw annotation borrow before the next batch admission.
              releaseAnnotations(firstHold);
            }
          }
        }
        main = {
          kind: 'group',
          output: dimensions.backing,
          logical: dimensions.canonical,
          ...(transition.plan.type === 'gl'
            ? {
                composition: {
                  kind: 'gl-transition' as const,
                  selection: transition.plan.selection,
                  progress: transition.incoming,
                },
              }
            : {}),
          layers: scopeTransitionEndpointCaches(sources).map((source, index) => ({
            source,
            rect: full,
            inverse: identity,
            opacity: transition.plan.type === 'gl' || index === 0 ? 1 : transition.incoming,
          })),
        };
      } else {
        let source = input.frame;
        let sourceTime = input.sourceTime;
        let orientation = input.orientation;
        let selectedSample: Pick<ReviewTransitionSample, 'timestamp' | 'draw'> = moving;
        if (input.transition) {
          const sides = reviewCutTransitionSides(
            input.transition.blend,
            input.transition.frames,
            moving,
            geometry.resultTime,
            input.transition.resultOffset
          );
          const sample = sides[input.transition.blend.beforeSeam ? 0 : 1].sample;
          selectedSample = sample;
          if (sample !== moving) {
            const frame = sample.toVideoFrame?.();
            if (!frame) throw new Error('Transition GPU pixels are unavailable.');
            source = frame;
            ownedFrames.push(frame);
            sourceTime = sample.timestamp;
            orientation = { rotation: sample.rotation ?? 0, flip: sample.flip ?? false };
          }
        }
        const freezeReuseToken =
          !input.transition &&
          output.kind === 'presentation' &&
          output.playback &&
          !input.exportEnhancer &&
          currentScene.sourceFilters &&
          source === input.frame &&
          input.freezeSampleIdentity &&
          typeof input.freezeSampleIdentity === 'object'
            ? scene.sourceStyles?.length
              ? freezeStyleToken(input.freezeSampleIdentity, currentScene.sourceFilters)
              : input.freezeSampleIdentity
            : undefined;
        main = await buildScene(
          {
            ...sceneInputs,
            source,
            scene: currentScene,
            geometry,
            sourceTime,
            orientation,
            ...(freezeReuseToken
              ? {
                  sourceFilterReuseToken: freezeReuseToken,
                  sourceFilterReuseMode: 'static-program' as const,
                }
              : {}),
          },
          selectedSample
        );
      }
      const layers = reviewGpuFinishLayers({
        scene,
        dimensions,
        main,
        sourceTime: input.sourceTime,
        resultTime: geometry.resultTime,
        primitives,
        finalAnnotationText,
        ...(caption ? { caption } : {}),
        watermark: input.watermark ?? null,
        ...(input.camera ? { camera: input.camera } : {}),
        ...(input.transition?.blend.plan.type === 'fade-black'
          ? {
              blackout: {
                opacity: input.transition.blend.black,
                color: input.transition.blend.plan.color ?? '#000000',
              },
            }
          : {}),
      });
      preparedEffects = await prepareEffectRuntimeGpuScene({
        layers,
        gpu: renderer,
        signal,
        boundTextures: !!input.exportEnhancer,
      });
      const request = {
        output: dimensions.backing,
        logical: dimensions.canonical,
        layers: preparedEffects.layers,
        signal,
      };
      if (output.kind === 'presentation') {
        const provider = renderer;
        const lease = output.acquireOutput(dimensions.backing, provider);
        acquiredOutput = lease;
        await lease.surface.present(request);
        signal.throwIfAborted();
        if (
          args.allowEarlyEffectsWarm &&
          !input.exportEnhancer &&
          !disposed &&
          !warmedEffectsProviders.has(provider) &&
          provider.warmRasterEffectsPipeline &&
          hasReachableMagnifyCue(input.scene)
        ) {
          warmedEffectsProviders.add(provider);
          provider.warmRasterEffectsPipeline();
        }
        warmUpcoming(input, provider);
        publicationHolds++;
        acquiredOutput = null;
        let released = false;
        return {
          canvas: lease.canvas,
          outputKind: 'gpu-surface',
          retainedProviderBytes: () => (released ? 0 : provider.allocatedBytes),
          isRetiredProvider: () => disposed || failedProviders.has(provider),
          release() {
            if (released) return;
            released = true;
            try {
              lease.release();
            } finally {
              publicationHolds--;
              disposeRetiredRenderer();
            }
          },
        };
      }
      if (output.kind === 'pipelines') {
        if (!renderer.preparePipelines) return false;
        // The device builds immutable variants from the descriptors before any texture borrow ends.
        void renderer.preparePipelines(request).catch(() => {});
        return true;
      }
      const bitmap = await renderer.render(request);
      try {
        signal.throwIfAborted();
        output.context.drawImage(bitmap, 0, 0);
        warmUpcoming(input, renderer);
      } finally {
        bitmap.close();
      }
      return true;
    } catch (error) {
      // A shared device failure sends every pending request through the same Canvas fallback.
      if (
        disabled &&
        fallbackReason === 'device-failed' &&
        !disposed &&
        !input.signal.aborted &&
        !sceneSignal.aborted
      )
        return false;
      if (signal.aborted || !(error instanceof GpuPreviewDeviceError)) throw error;
      if (renderer) failedProviders.add(renderer);
      renderer?.dispose();
      renderer = null;
      disabled = true;
      fallbackReason = 'device-failed';
      sceneReleased = true;
      lifetime.abort();
      return false;
    } finally {
      preparedEffects?.release();
      try {
        acquiredOutput?.release();
      } finally {
        releaseAnnotations(0);
        sharedAnnotationBatch?.release();
        for (const output of endpointOutputs) {
          output.bitmap.close();
          output.release();
        }
        primitives.dispose();
        for (const frame of ownedFrames) frame.close();
        slot.active = false;
        active--;
        if (!active) {
          activeScene = null;
          activeDimensions = null;
          activePainter = null;
          activeHeader = null;
          activeImage = null;
          activeWatermark = undefined;
          activeAnnotations = undefined;
          overlapSafe = false;
          if (disposed || sceneReleased) clear();
        }
        disposeRetiredRenderer();
      }
    }
  }
  return {
    get fallbackReason() {
      return fallbackReason;
    },
    get allocatedBytes() {
      return renderer?.allocatedBytes ?? 0;
    },
    render(input: ReviewGpuRenderInput) {
      return execute(input, { kind: 'bitmap', context: input.context });
    },
    /** Compile the sampled graph against the live device without acquiring a presentation surface. */
    prepareBoundaryPipelines(input: ReviewGpuSceneInput) {
      return execute(input, { kind: 'pipelines' });
    },
    /** Start advisory GL shader compilation on the active GPU device without acquiring a frame slot. */
    prepareGlTransition(selection: GlTransitionSelection, signal: AbortSignal): boolean {
      if (disabled || disposed || !renderer?.prepareGlTransition || signal.aborted) return false;
      const combined = AbortSignal.any([signal, lifetime.signal, sceneLifetime.signal]);
      if (combined.aborted) return false;
      try {
        void renderer.prepareGlTransition(selection, combined).catch(() => {});
        return true;
      } catch {
        return false;
      }
    },
    /** The caller attaches each nonfront destination before the GPU writes its completed image. */
    renderPresentation(input: ReviewGpuPresentationInput) {
      return execute(input, {
        kind: 'presentation',
        acquireOutput: input.acquireOutput,
        playback: input.playback === true,
      });
    },
    releaseScene() {
      sceneLifetime.abort();
      sceneLifetime = new AbortController();
      // Borrowed artwork remains valid until the active GPU transaction settles.
      if (active) sceneReleased = true;
      else clear();
    },
    dispose() {
      disposed = true;
      lifetime.abort();
      if (!active) clear();
      disposeRetiredRenderer();
    },
  };
}

/** Scope conflicting endpoint artwork while retaining one upload for shared immutable rasters. */
function scopeTransitionEndpointCaches(
  roots: readonly (GpuPreviewGroup | ImageBitmap)[]
): (GpuPreviewGroup | ImageBitmap)[] {
  const owners = new Map<
    string,
    {
      source: GpuPreviewLayer['source'];
      revision: NonNullable<GpuPreviewLayer['cache']>['revision'];
    }
  >();
  const conflicts = new Set<string>();
  const visited = new WeakSet<GpuPreviewGroup>();
  const observe = (raster: Pick<GpuPreviewLayer, 'source' | 'cache'>) => {
    if (!raster.cache) return;
    const previous = owners.get(raster.cache.key);
    if (
      previous &&
      (previous.source !== raster.source || previous.revision !== raster.cache.revision)
    )
      conflicts.add(raster.cache.key);
    else owners.set(raster.cache.key, { source: raster.source, revision: raster.cache.revision });
  };
  const collect = (group: GpuPreviewGroup) => {
    if (visited.has(group)) return;
    visited.add(group);
    for (const layer of group.layers) {
      observe(layer);
      if (layer.alphaMask) observe(layer.alphaMask);
      if (layer.operationClip) observe(layer.operationClip);
      if ('kind' in layer.source && layer.source.kind === 'group') collect(layer.source);
    }
  };
  for (const root of roots) if ('kind' in root && root.kind === 'group') collect(root);
  if (!conflicts.size) return [...roots];
  return roots.map((root, side) => {
    if (!('kind' in root && root.kind === 'group')) return root;
    const groups = new WeakMap<GpuPreviewGroup, GpuPreviewGroup>();
    const cache = (value: NonNullable<GpuPreviewLayer['cache']>) =>
      conflicts.has(value.key)
        ? { ...value, key: JSON.stringify(['cut-endpoint', side, value.key]) }
        : value;
    const group = (source: GpuPreviewGroup): GpuPreviewGroup => {
      const known = groups.get(source);
      if (known) return known;
      const scoped: GpuPreviewGroup = { ...source, layers: [] };
      groups.set(source, scoped);
      scoped.layers = source.layers.map((layer) => ({
        ...layer,
        source:
          'kind' in layer.source && layer.source.kind === 'group'
            ? group(layer.source)
            : layer.source,
        ...(layer.cache ? { cache: cache(layer.cache) } : {}),
        ...(layer.alphaMask?.cache
          ? { alphaMask: { ...layer.alphaMask, cache: cache(layer.alphaMask.cache) } }
          : {}),
        ...(layer.operationClip?.cache
          ? { operationClip: { ...layer.operationClip, cache: cache(layer.operationClip.cache) } }
          : {}),
      }));
      return scoped;
    };
    return group(root);
  });
}
