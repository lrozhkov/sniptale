import { supportsMatte } from '../../features/video/review/annotation-effects/layer-style';
import { paintMatte } from '../../features/video/composition/draw/layer-mask';
import { reviewShapeAt } from '../../features/video/review/annotation-effects/shape';
import type { ReviewSpatialRenderer } from '../../features/video/composition/canvas/spatial-renderer';
import { cardSpatial } from '../../features/video/review/montage/carousel';
import {
  quickEditPlaneProjection,
  invertQuickEditProjection,
  projectQuickEditPoint,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  DEFAULT_CAMERA_APPEARANCE,
  cameraWindowFrame,
  cameraSilhouette,
} from '../../features/video/project/camera/appearance';
import { resolveCameraShadowVector } from '../../features/video/project/camera/shadow-direction';
import {
  drawMediaFrameShadow,
  traceCameraShape,
} from '../../features/video/composition/draw/media-shadow';
import { hasSceneBackgroundMotion } from '../../features/video/project/scene/background-motion';
import { hasSourceImageFilters } from '../../features/image-filters/contract';
import {
  SOURCE_IMAGE_FILTER_GPU_LIMIT,
  sourceImageFilterGpuBytes,
} from '../../features/image-filters/gpu';
import { compileSourceImageFilters } from '../../features/image-filters/plan';
import { sameReviewValue } from '../../features/video/review/history-value';
import { createGlTransitionCanvas } from '../../features/video/composition/canvas/gl-transition';
import type {
  RenderCanvasLease,
  RenderResources,
} from '../../features/video/composition/canvas/render-resources';
import { withSourceImageFilterCanvas } from '../../features/video/composition/canvas/source-image-filter';
import type { VideoCompositionFrameSource } from '../../features/video/composition/draw/media-source';
import { FULL_CAMERA_PANEL } from '../../features/video/project/camera/split';
import { fitVideoRect } from '../../features/video/review/geometry';
import {
  computeQuickEditSceneLayout,
  computeCompositionLayout,
  computeQuickEditSpatialWindow,
  sampleQuickEditWindow,
} from '../../features/video/review/advanced/scene';
import type {
  QuickEditSourceAppearance,
  QuickEditSourceStyleTransition,
} from '../../features/video/review/advanced/types';
import type { ReviewTransitionSettings } from '../../features/video/review/types';
import { GPU_PREVIEW_LIMITS } from '../../features/video/composition/canvas/gpu-preview-plan';
import type { PreviewSourceBinding } from '../video/preview-source';
import {
  createPreviewRenderResources,
  PreviewRenderResourceError,
} from './preview-render-resources';
import { reviewSplitCameraStyle } from './camera-split-screen';
import { paintReviewCutDissolve } from './cut-transition-frames';
import { createReviewPreviewStyleAssetCache } from './preview-source-style-assets';
import { drawReviewWebcam } from './render-webcam';
import { createReviewBackgroundPainter } from './scene-background';
import { drawReviewSceneFrame } from './scene-frame';
import type {
  SequenceObservation,
  SequenceFrame,
  SequenceLayerContext,
  SequenceLayerSample,
} from './sequence-frame-types';
import { privacyRegionsAt, protectRecording } from '../../features/video/composition/draw/privacy';
import { sequenceGraphicLane } from './sequence-graphics';
import { requiresLayerComposition } from '../../features/video/review/montage/materials';
import { createSequenceLayers } from './sequence-layer';
import { createSequenceFilters, filterRaster, type FilteredMaterial } from './sequence-filters';
import { reviewFittedWindowHeaderUrl, reviewWindowHeaderUrl } from './window-header';

type Layer = SequenceFrame['layers'][number];
type Sample = SequenceLayerSample;
type Size = { width: number; height: number };
type Drawable = Pick<VideoCompositionFrameSource, 'draw'>;
type Context = CanvasRenderingContext2D;
type Transition = ReviewTransitionSettings | QuickEditSourceStyleTransition;
type Gl = ReturnType<typeof createGlTransitionCanvas>;

function pixels(canvas: HTMLCanvasElement | ImageBitmap): Drawable {
  return { draw: (ctx, x, y, width, height) => ctx.drawImage(canvas, x, y, width, height) };
}

function clip(context: Context, x: number, y: number, width: number, height: number) {
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
}

/** The mask, inside stroke and shadow use the same projected silhouette as the layer. */
function projectedContour(
  layout: ReturnType<typeof computeCompositionLayout>,
  background: QuickEditSourceAppearance['background'],
  appearance: typeof DEFAULT_CAMERA_APPEARANCE,
  panel: Size
) {
  const { spatial, windowRect: base } = layout;
  if (!spatial?.fitWindow) return;
  const matrix = quickEditPlaneProjection(
    base,
    computeQuickEditSpatialWindow(layout, background),
    spatial
  );
  const { width, height } = base;
  const radius = (Math.min(width, height) * appearance.roundness) / 200;
  const points =
    appearance.shape !== 'rounded'
      ? cameraSilhouette(width, height, appearance)
      : [
          { x: width - radius, y: radius },
          { x: width - radius, y: height - radius },
          { x: radius, y: height - radius },
          { x: radius, y: radius },
        ].flatMap((center, index) => {
          if (!radius) return [center];
          return Array.from({ length: 25 }, (_, step) => {
            const angle = ((index - 1 + step / 24) * Math.PI) / 2;
            return {
              x: center.x + radius * Math.cos(angle),
              y: center.y + radius * Math.sin(angle),
            };
          });
        });
  const result = [];
  for (const point of points) {
    const mapped = projectQuickEditPoint(matrix, { x: base.x + point.x, y: base.y + point.y });
    if (!mapped) return;
    result.push({
      x: ((mapped.x - base.x) * panel.width) / Math.max(1, Math.round(panel.width)),
      y: ((mapped.y - base.y) * panel.height) / Math.max(1, Math.round(panel.height)),
    });
  }
  return result;
}

function plainWindow(size: Size, layer: Layer) {
  const { placement, source, appearance } = layer;
  return (
    !layer.clip.framing &&
    !layer.element?.border?.width &&
    !layer.card &&
    !layer.join &&
    !layer.transition &&
    !layer.decoration &&
    !placement.clip &&
    placement.x === 0 &&
    placement.y === 0 &&
    placement.width === 1 &&
    placement.height === 1 &&
    source.width === size.width &&
    source.height === size.height &&
    layer.crop.zoom === 1 &&
    !appearance.background.enabled &&
    !appearance.windowHeader
  );
}

function activeFilters(appearance: QuickEditSourceAppearance) {
  const stack = appearance.sourceFilters;
  return stack && hasSourceImageFilters(stack) ? stack : undefined;
}

function unchanged(size: Size, layer: Layer) {
  return plainWindow(size, layer) && !activeFilters(layer.appearance);
}

function cropVideo(input: Drawable, crop: Layer['crop']): Drawable {
  if (crop.zoom === 1) return input;
  return {
    draw(ctx, x, y, width, height) {
      ctx.save();
      try {
        clip(ctx, x, y, width, height);
        input.draw(
          ctx,
          x + (width * (1 - crop.zoom) * (crop.panX + 1)) / 2,
          y + (height * (1 - crop.zoom) * (crop.panY + 1)) / 2,
          width * crop.zoom,
          height * crop.zoom
        );
      } finally {
        ctx.restore();
      }
    },
  };
}

function artwork(
  source: Size,
  canvas: Size,
  appearance: QuickEditSourceAppearance,
  framing: Parameters<typeof computeCompositionLayout>[1] | undefined
) {
  const { background, windowHeader } = appearance;
  const backgroundAssetId =
    background.enabled && background.type === 'image' ? background.assetId : null;
  if (!windowHeader) return { backgroundAssetId, header: null };
  const layout = computeCompositionLayout(
    {
      source,
      canvas,
      output: canvas,
      background,
      windowHeader,
      camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    },
    framing ?? { fit: 'contain', zoom: 1, panX: 0, panY: 0 }
  );
  const rect = layout.windowRect;
  const image = layout.visibleVideoRect ?? layout.videoRect;
  const backing = {
    width: Math.max(1, Math.ceil(rect.width)),
    height: Math.max(1, Math.ceil(image.y - rect.y)),
  };
  const url = framing?.clip
    ? reviewFittedWindowHeaderUrl(windowHeader, backing)
    : reviewWindowHeaderUrl(windowHeader, source.width, source.height);
  const key = JSON.stringify([url, backing.width, backing.height]);
  return {
    backgroundAssetId,
    header: {
      key,
      backing,
      createUrl: () => url,
    },
  };
}

function effectSize(size: Size, type: Transition['type']) {
  // The Review GL backend admits at most one UHD raster per endpoint.
  const scale =
    type === 'gl' ? Math.min(1, Math.sqrt((3840 * 2160) / (size.width * size.height))) : 1;
  return {
    width: Math.max(1, Math.floor(size.width * scale)),
    height: Math.max(1, Math.floor(size.height * scale)),
  };
}

/** A session borrows media and owns only the cached artwork, GL state and intermediate rasters. */
export function createSequenceDrawing(args: {
  preview?: 'player' | 'advisory';
  resources?: RenderResources;
  useGpu?: () => boolean;
  readAsset?: ((assetId: string, signal: AbortSignal) => Promise<Blob | null>) | undefined;
}) {
  // Layers are sampled before the publication renderer admits its scene. Bound that
  // separate lifetime: at most four concurrent composites, two transition sides,
  // a filter, a graphics plane and foreground/background scratch. Allocate on demand.
  const owned = args.resources
    ? undefined
    : createPreviewRenderResources({
        maximumCanvases: 4 * (1 + 2 + 1 + 1 + 2),
        maximumManagedBytes: 256 * 1024 * 1024,
      });
  const pool = args.resources ?? owned!;
  // The pool evicts unused canvases first. If that is insufficient, drop only
  // idle sequence caches and repeat the refused allocation once.
  function admit<T>(allocate: () => T): T {
    try {
      return allocate();
    } catch (error) {
      if (!(error instanceof PreviewRenderResourceError)) throw error;
      const releasedMasks = layers.releaseIdleMasks();
      const releasedFilters = filters.releaseIdle();
      if (!releasedFilters && !releasedMasks) throw error;
      return allocate();
    }
  }
  const resources: RenderResources = {
    canvas: (...args) => admit(() => pool.canvas(...args)),
    bytes: (...args) => admit(() => pool.bytes(...args)),
  };
  const filters = createSequenceFilters(resources);
  const readAsset = args.readAsset ?? (async () => null);
  const assets = createReviewPreviewStyleAssetCache({ resources, readAsset });
  const layers = createSequenceLayers(resources, readAsset, args.preview);
  const painter = createReviewBackgroundPainter(resources);
  // The painter retains one blur or motion raster. Keep both sides warm while
  // crossfading, including the first ordinary frame after the incoming key.
  type Backdrop = NonNullable<SequenceFrame['backdrop']>;
  const backdrops = new Map<Backdrop, typeof painter>();
  function backdropPainter(background: Backdrop) {
    let owner = backdrops.get(background);
    if (owner) backdrops.delete(background);
    else {
      if (backdrops.size === 2) {
        const oldest = backdrops.keys().next().value!;
        backdrops.get(oldest)!.dispose();
        backdrops.delete(oldest);
      }
      owner = createReviewBackgroundPainter(resources);
    }
    backdrops.set(background, owner);
    return owner;
  }
  const lifetime = new AbortController();
  let idleGl: Gl | undefined;
  function surface(role: string, size: Size) {
    const lease = resources.canvas(role, size, { alpha: true });
    lease.context.clearRect(0, 0, size.width, size.height);
    return lease;
  }

  // Preserve the canvas route for software rendering, but allocate it only on demand.
  function nativeStack(
    frame: SequenceFrame,
    size: Size,
    media: (sample: Sample) => VideoCompositionFrameSource,
    hasEffects: (sample: Sample) => boolean,
    bindings: ReadonlyMap<string, PreviewSourceBinding>,
    requiresFilteredRaster: boolean,
    observation?: SequenceObservation
  ) {
    type Stack = Exclude<PreviewSourceBinding['playback'], 'raster' | undefined>;
    const planes: Stack['planes'][number][] = [];
    for (const layer of frame.layers) {
      if (layer.opacity <= 0) continue;
      const join = layer.join;
      if (
        layer.element ||
        layer.presenter ||
        !plainWindow(layer.source, join ? { ...layer, join: null } : layer)
      )
        return;
      if (
        join &&
        (planes.length ||
          layer.opacity !== 1 ||
          join.join.settings.type !== 'dissolve' ||
          (join.join.settings.scope === 'video' &&
            join.left.source.width * join.right.source.height !==
              join.right.source.width * join.left.source.height))
      )
        return;
      const weight = join ? Math.min(1, Math.max(0, join.blend.incoming)) : 0;
      for (const sample of join ? [join.left, join.right] : [layer]) {
        if (
          sample.appearance.background.enabled ||
          sample.appearance.windowHeader ||
          hasEffects(sample)
        )
          return;
        const source = media(sample);
        if (!source.toVideoFrame || source.orientation?.rotation || source.orientation?.flip)
          return;
        const incoming = sample === join?.right;
        const stack = activeFilters(sample.appearance);
        // Finish local filters before a join or a scene filter requests a raster.
        // This avoids a CPU readback or sharing shader scratch with the parent.
        if (stack && requiresFilteredRaster) return;
        const reuseToken = bindings.get(sample.clip.id)?.sampleIdentity;
        planes.push({
          source,
          ...(stack && {
            imageFilters: {
              stack,
              projectTime: frame.time,
              logical: { width: sample.source.width, height: sample.source.height },
              ...(reuseToken && { reuseToken, reuseMode: 'static-program' as const }),
            },
          }),
          rect: fitVideoRect(size, sample.source),
          opacity: join ? (incoming ? weight : 1 - weight) : layer.opacity,
          blend: incoming ? 'add' : 'over',
        });
      }
    }
    if (
      (!planes[0]?.imageFilters && planes.length < 2) ||
      planes.length > GPU_PREVIEW_LIMITS.layersPerPass
    )
      return;
    // A native group holds every filtered plane simultaneously. Use decoded sizes
    // before adaptive downsampling. Oversized groups use the sequential layer pass.
    if (planes.length > 1) {
      let bytes = 0;
      for (const { imageFilters, source } of planes) {
        if (!imageFilters) continue;
        const { stack, logical, projectTime } = imageFilters;
        const program = compileSourceImageFilters(stack, logical, projectTime);
        bytes += sourceImageFilterGpuBytes(program, source.sourceWidth * source.sourceHeight);
        if (bytes > SOURCE_IMAGE_FILTER_GPU_LIMIT) return;
      }
    }
    for (const plane of planes) if (plane.imageFilters) observation?.filter('plane', size);
    let fallback: RenderCanvasLease | undefined;
    function raster() {
      if (fallback) return fallback.canvas;
      const lease = surface('sequence-composite', size);
      const ctx = lease.context;
      try {
        ctx.save();
        try {
          for (const { source, rect, opacity, blend, imageFilters } of planes) {
            ctx.globalAlpha = opacity;
            ctx.globalCompositeOperation = blend === 'add' ? 'lighter' : 'source-over';
            if (imageFilters) {
              const raster = filterRaster(imageFilters.logical, size);
              observation?.filter('planeFallback', raster);
              withSourceImageFilterCanvas(
                {
                  ...imageFilters,
                  raster,
                  resources,
                  paint: (target, raster) => source.draw(target, 0, 0, raster.width, raster.height),
                },
                (canvas) => ctx.drawImage(canvas, rect.x, rect.y, rect.width, rect.height)
              );
            } else source.draw(ctx, rect.x, rect.y, rect.width, rect.height);
          }
        } finally {
          ctx.restore();
        }
        fallback = lease;
        return lease.canvas;
      } catch (error) {
        lease.release();
        throw error;
      }
    }
    const source: VideoCompositionFrameSource = {
      sourceWidth: size.width,
      sourceHeight: size.height,
      draw: (ctx, x, y, w, h) => ctx.drawImage(raster(), x, y, w, h),
      toVideoFrame: () => new VideoFrame(raster(), { timestamp: Math.round(frame.time * 1e6) }),
    };
    return { source, playback: { size, planes }, release: () => fallback?.release() };
  }

  async function blend(
    size: Size,
    effect: Transition,
    phase: { progress: number; black: number; before: boolean },
    signal: AbortSignal,
    draw: (target: Context, size: Size, side: 0 | 1) => Promise<void>,
    publish: (output: Drawable) => Promise<void>
  ) {
    const raster = effectSize(size, effect.type);
    const first = surface('sequence-transition', raster);
    const { context, canvas } = first;
    let second: RenderCanvasLease | undefined;
    try {
      if (effect.type === 'fade-black') {
        await draw(context, raster, phase.before ? 0 : 1);
        context.save();
        try {
          context.globalAlpha = phase.black;
          context.globalCompositeOperation = 'source-atop';
          context.fillStyle = effect.color ?? '#000000';
          context.fillRect(0, 0, raster.width, raster.height);
        } finally {
          context.restore();
        }
      } else {
        second = surface('sequence-incoming', raster);
        if (effect.type === 'gl') {
          await draw(context, raster, 0);
          await draw(second.context, raster, 1);
          signal.throwIfAborted();
          const gl =
            idleGl ??
            createGlTransitionCanvas({
              ownerDocument: canvas.ownerDocument,
              reserve: (bytes) => resources.bytes('sequence-gl-transition', bytes),
            });
          idleGl = undefined;
          try {
            await gl.render({
              context,
              from: canvas,
              to: second.canvas,
              ...raster,
              selection: effect.selection,
              ratio: size.width / size.height,
              progress: phase.progress,
              signal,
            });
          } finally {
            // An overlapping render can return its own backend while this one is busy.
            if (lifetime.signal.aborted || idleGl) gl.dispose();
            else idleGl = gl;
          }
        } else {
          await paintReviewCutDissolve(
            context,
            second,
            phase.progress,
            (ctx, _canvas, side) => draw(ctx, raster, side),
            canvas,
            true
          );
        }
      }
      signal.throwIfAborted();
      await publish(pixels(canvas));
    } finally {
      second?.release();
      first.release();
    }
  }

  // The same decoded picture may contribute to several display ticks. Cache
  // only its scaled pixels, before any animated overlays, framing or transitions.
  const scaled = new Map<string, { identity: object; lease: RenderCanvasLease }>();
  function dropScaled(id: string) {
    scaled.get(id)?.lease.release();
    scaled.delete(id);
  }
  function clearScaled() {
    for (const id of scaled.keys()) dropScaled(id);
  }
  function scaledInput(
    id: string,
    source: VideoCompositionFrameSource,
    identity: object
  ): Drawable {
    return {
      draw(ctx, x, y, w, h) {
        const width = Math.ceil(w),
          height = Math.ceil(h);
        if (!(
          width > 0 &&
          height > 0 &&
          width * height <= 1280 * 720 &&
          width < source.sourceWidth &&
          height < source.sourceHeight
        ))
          return source.draw(ctx, x, y, w, h);
        const cached = scaled.get(id);
        if (
          cached?.identity === identity &&
          cached.lease.canvas.width === width &&
          cached.lease.canvas.height === height
        ) {
          ctx.drawImage(cached.lease.canvas, x, y, w, h);
          return;
        }
        dropScaled(id);
        if (scaled.size >= 3) dropScaled(scaled.keys().next().value!);
        let lease: RenderCanvasLease;
        try {
          lease = surface('sequence-scale', { width, height });
        } catch (error) {
          if (!(error instanceof PreviewRenderResourceError)) throw error;
          clearScaled();
          return source.draw(ctx, x, y, w, h);
        }
        try {
          source.draw(lease.context, 0, 0, width, height);
        } catch (error) {
          lease.release();
          throw error;
        }
        scaled.set(id, { identity, lease });
        ctx.drawImage(lease.canvas, x, y, w, h);
      },
    };
  }

  async function draw(
    frame: SequenceFrame,
    size: Size,
    bindings: ReadonlyMap<string, PreviewSourceBinding>,
    request: AbortSignal,
    layerContext?: SequenceLayerContext,
    fps = 30,
    playbackCanvas?: Size,
    observation?: SequenceObservation,
    requiresFilteredRaster = false
  ): Promise<{
    source: VideoCompositionFrameSource;
    playback?: PreviewSourceBinding['playback'];
    release(): void;
  }> {
    const signal = AbortSignal.any([lifetime.signal, request]);
    signal.throwIfAborted();
    const reuse = !!playbackCanvas && fps > 30;
    if (!reuse) clearScaled();
    layers.beginFrame(layerContext, !!playbackCanvas);
    // Match excludeLayerVisuals. Simple timelines are protected by the outer scene instead.
    const protectedInputs = new Map<Sample, VideoCompositionFrameSource>();
    if (
      layerContext &&
      !layerContext.eventsOnly &&
      layerContext.content?.annotationEffects?.shapeClips?.some(
        (clip) => clip.enabled && clip.privacy
      ) &&
      requiresLayerComposition(layerContext.sequence)
    ) {
      for (const layer of frame.layers) {
        for (const sample of layer.join ? [layer.join.left, layer.join.right] : [layer]) {
          const regions = privacyRegionsAt(sequenceGraphicLane(sample), 0);
          if (!regions.length) continue;
          const bound = bindings.get(sample.clip.id);
          if (!bound) throw new Error('Missing privacy sample.');
          const { source, appearance } = sample;
          const cell = {
            x: layer.placement.x * size.width,
            y: layer.placement.y * size.height,
            width: layer.placement.width * size.width,
            height: layer.placement.height * size.height,
          };
          const panel = layer.element
            ? cameraWindowFrame(
                cell,
                layer.decoration?.appearance.shape ?? DEFAULT_CAMERA_APPEARANCE.shape
              )
            : cell;
          const crop =
            layer.element && panel.width > 0 && panel.height > 0
              ? computeCompositionLayout(
                  {
                    source,
                    canvas: panel,
                    output: panel,
                    background: sampleQuickEditWindow(appearance.background, frame.time),
                    windowHeader: appearance.windowHeader,
                    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
                  },
                  { ...layer.crop, fit: layer.element.fit, clip: sample.clip.framing }
                ).sourceCrop
              : sample.clip.framing?.crop;
          // Draw-only input prevents the native stack from retaining an unprotected decoder token.
          protectedInputs.set(sample, {
            sourceWidth: source.width,
            sourceHeight: source.height,
            draw(ctx, x, y, w, h) {
              const protectedFrame = protectRecording(
                bound.source,
                source,
                regions,
                resources,
                crop
              );
              try {
                ctx.drawImage(protectedFrame.canvas, x, y, w, h);
              } finally {
                protectedFrame.release();
              }
            },
          });
        }
      }
    }
    function media(sample: Sample) {
      const protectedInput = protectedInputs.get(sample);
      if (protectedInput) return protectedInput;
      const bound = bindings.get(sample.clip.id);
      if (!bound) throw new Error('Missing layer sample.');
      return bound.source;
    }
    function drawable(sample: Sample): Drawable {
      const source = media(sample);
      const token =
        reuse && !protectedInputs.has(sample) && bindings.get(sample.clip.id)?.sampleIdentity;
      return token ? scaledInput(sample.clip.id, source, token) : source;
    }
    const styles = layerContext?.sequence.tracks.some((t) => t.layerStyle)
      ? new Map(layerContext.sequence.tracks.map((t) => [t.id, t.layerStyle]))
      : undefined;
    const first = frame.layers[0];
    const pausedSample =
      !playbackCanvas &&
      frame.layers.length === 1 &&
      first &&
      !first.join &&
      !first.transition &&
      !protectedInputs.has(first) &&
      activeFilters(first.appearance)
        ? bindings.get(first.clip.id)?.sampleIdentity
        : undefined;
    if (!pausedSample) filters.clearPaused();
    const firstPlan = first && layers.plan(first, frame.time, layerContext);
    if (
      !frame.backdrop &&
      !frame.backdropTransition &&
      frame.layers.length === 1 &&
      first &&
      !styles &&
      !firstPlan &&
      first.opacity === 1 &&
      unchanged(playbackCanvas ?? size, first)
    )
      return { source: media(first), release() {} };

    if (
      !styles &&
      playbackCanvas &&
      !frame.backdrop &&
      !frame.backdropTransition &&
      !frame.screen
    ) {
      const stack = nativeStack(
        frame,
        size,
        media,
        (sample) => !!layers.plan(sample, frame.time, layerContext),
        bindings,
        requiresFilteredRaster,
        observation
      );
      if (stack) return stack;
    }

    let sharedSample: Sample | undefined;
    let sharedResult: FilteredMaterial | undefined;
    async function filter(
      sample: Sample,
      appearance: QuickEditSourceAppearance,
      paint: (input: Drawable) => void,
      density = 1.5
    ) {
      const stack = activeFilters(appearance);
      if (!stack) return paint(drawable(sample));
      if (sharedResult && sample === sharedSample) {
        observation?.filter('shared', sharedResult.canvas);
        return paint(pixels(sharedResult.canvas));
      }
      const { width, height } = sample.source;
      const logical = { width, height };
      const raster = playbackCanvas ? filterRaster(logical, size, density) : logical;
      const acquire = () =>
        filters.acquire(
          {
            source: media(sample),
            sampleIdentity: sample === first ? pausedSample : undefined,
            stack,
            logical,
            raster,
            projectTime: frame.time,
            signal,
            observation,
          },
          !!args.useGpu?.()
        );
      const result = await (observation
        ? observation.measure('sequenceFilter', acquire)
        : acquire());
      try {
        signal.throwIfAborted();
        if (sample === sharedSample) sharedResult = result;
        paint(pixels(result.canvas));
      } finally {
        if (sharedResult !== result) result.release();
      }
    }

    function withMaterial(
      sample: Sample,
      appearance: QuickEditSourceAppearance,
      paint: (input: Drawable) => void
    ) {
      const plan = sample === first ? firstPlan : layers.plan(sample, frame.time, layerContext);
      return layers.draw(
        sample,
        frame.time,
        plan,
        signal,
        (render, density) => filter(sample, appearance, render, density),
        paint,
        fps,
        undefined,
        !!playbackCanvas
      );
    }

    // A rounded window still covers two full strips. A lower pane clipped entirely
    // inside either strip cannot contribute pixels, even if its own shadow can.
    const cover =
      !styles &&
      playbackCanvas &&
      frame.layers.findLast((layer, index) => {
        const box = layer.placement;
        const shape = layer.decoration?.appearance;
        return (
          index > 0 &&
          !layer.clip.framing &&
          layer.element?.fit === 'cover' &&
          layer.source.recording?.role === 'display' &&
          !layer.clip.still &&
          layer.opacity === 1 &&
          !layer.card &&
          !layer.join &&
          !layer.transition &&
          !layer.appearance.windowHeader &&
          !layer.appearance.background.enabled &&
          !activeFilters(layer.appearance) &&
          (!shape || shape.shape === 'rounded') &&
          !box.clip &&
          box.x === 0 &&
          box.y === 0 &&
          box.width === 1 &&
          box.height === 1 &&
          !layers.plan(layer, frame.time, layerContext)?.regions.length
        );
      });
    const coveredUntil = cover ? frame.layers.indexOf(cover) : 0;
    const inset = cover
      ? Math.ceil(
          (Math.min(size.width, size.height) * (cover.decoration?.appearance.roundness ?? 0)) / 200
        ) + 1
      : 0;

    type Stack = Exclude<PreviewSourceBinding['playback'], 'raster' | undefined>;
    const deferred: {
      mask?: Stack['mask'];
      plane?: Stack['planes'][number];
      surface?: RenderCanvasLease;
      foreground?: RenderCanvasLease;
      paint?: () => void;
    } = {};
    // The session reuses its scratch canvas on the next draw. A published plane
    // needs a separate lease until the presentation consumer retires the frame.
    function project(
      ctx: Context,
      getOutline: () => Parameters<typeof traceCameraShape>[1] | undefined
    ) {
      return (renderer: ReviewSpatialRenderer): ReviewSpatialRenderer => ({
        ...renderer,
        surface(kind, width, height) {
          if (kind !== 'plane' || deferred.surface) return renderer.surface(kind, width, height);
          try {
            deferred.surface = surface('sequence-projection', { width, height });
            return deferred.surface;
          } catch (error) {
            if (!(error instanceof PreviewRenderResourceError)) throw error;
            return renderer.surface(kind, width, height);
          }
        },
        draw(target, request) {
          const matrix =
            request.projection ??
            quickEditPlaneProjection(request.base, request.target, request.frame);
          const inverse = invertQuickEditProjection(matrix);
          const box = getOutline();
          if (
            target !== ctx ||
            !box?.contour ||
            !inverse ||
            request.source !== deferred.surface?.canvas ||
            !request.frame.fitWindow
          ) {
            renderer.draw(target, request);
            return;
          }
          deferred.plane = {
            source: canvasSource(request.source),
            rect: request.sourceRect,
            opacity: 1,
            blend: 'over',
            inverse,
            clip: { rect: request.base, radius: 0 },
          };
          deferred.paint = () => {
            ctx.save();
            try {
              traceCameraShape(ctx, box, DEFAULT_CAMERA_APPEARANCE);
              ctx.clip();
              renderer.draw(ctx, request);
            } finally {
              ctx.restore();
            }
          };
        },
      });
    }
    function nextTarget() {
      if (!deferred.plane) return lease.context;
      try {
        deferred.foreground ??= surface('sequence-foreground', size);
        return deferred.foreground.context;
      } catch (error) {
        if (!(error instanceof PreviewRenderResourceError)) throw error;
        deferred.paint?.();
        delete deferred.paint;
        delete deferred.plane;
        deferred.surface?.release();
        delete deferred.surface;
        return lease.context;
      }
    }
    async function paintLayer(context: Context, layer: Layer) {
      const { placement, join, transition, decoration } = layer;
      const cell = {
        x: placement.x * size.width,
        y: placement.y * size.height,
        width: placement.width * size.width,
        height: placement.height * size.height,
      };
      const appearance = decoration?.appearance ?? DEFAULT_CAMERA_APPEARANCE;
      const panel = layer.element ? cameraWindowFrame(cell, appearance.shape) : cell;
      const peer =
        decoration &&
        frame.layers.find(
          (item) => item.ownerId === layer.trackId && item.trackId !== layer.trackId
        );
      const screen = layer.ownerId === layer.trackId ? peer?.placement : placement;
      const camera =
        !layer.element && decoration && reviewSplitCameraStyle(decoration, screen ?? null);
      const framedJoin = join && (join.left.clip.framing || join.right.clip.framing);
      const layerFraming = layer.element
        ? {
            ...layer.crop,
            fit: layer.element.fit,
            clip: layer.clip.framing,
          }
        : undefined;

      const panelPlan =
        layerFraming && !join && !transition
          ? layer === first
            ? firstPlan
            : layers.plan(layer, frame.time, layerContext)
          : undefined;
      const deferOutline = panelPlan?.regions.some((region) => region.effect === '3d');
      async function scene(
        ctx: Context,
        output: Size,
        sample: Sample,
        appearance = sample.appearance,
        mixed?: Drawable
      ) {
        signal.throwIfAborted();
        const { source } = sample;
        const background = sampleQuickEditWindow(appearance.background, frame.time);
        const framing = layerFraming && { ...layerFraming, clip: sample.clip.framing };
        const demand = artwork(source, output, appearance, framing);
        const lease =
          demand.header || demand.backgroundAssetId
            ? await assets.acquire([demand], signal)
            : undefined;
        try {
          signal.throwIfAborted();
          const image =
            demand.backgroundAssetId && lease?.resources.backgrounds.get(demand.backgroundAssetId);
          const headerImage = demand.header && lease?.resources.headers.get(demand.header.key);
          if ((demand.backgroundAssetId && !image) || (demand.header && !headerImage))
            throw new Error('Missing layer appearance.');
          if (!camera && !mixed) {
            const plan =
              panelPlan ??
              (sample === first ? firstPlan : layers.plan(sample, frame.time, layerContext));
            if (plan) {
              const prepareTarget = (layout?: Parameters<typeof projectedContour>[0]) => {
                if (deferOutline)
                  beginOutline(
                    layout &&
                      projectedContour(
                        layout,
                        background,
                        decoration?.appearance ?? DEFAULT_CAMERA_APPEARANCE,
                        panel
                      )
                  );
                return ctx;
              };
              const result = await layers.draw(
                sample,
                frame.time,
                plan,
                signal,
                (render, density) => filter(sample, appearance, render, density),
                (raster, layout) => {
                  raster.draw(prepareTarget(layout), 0, 0, output.width, output.height);
                },
                fps,
                {
                  output,
                  windowHeader: appearance.windowHeader,
                  background,
                  backgroundPainter: painter,
                  image: image || null,
                  headerImage,
                  framing,
                  crop: (input) => (framing ? input : cropVideo(input, layer.crop)),
                  projection:
                    framing &&
                    !styles &&
                    deferOutline &&
                    ctx.canvas === canvas &&
                    !deferred.surface &&
                    !layer.element?.border?.width &&
                    !join &&
                    !transition &&
                    !decoration &&
                    !placement.clip
                      ? project(ctx, () => outline)
                      : undefined,
                  // A transition endpoint already owns a cleared, isolated raster.
                  // Its material does not need another full-size transparent copy.
                  direct:
                    (ctx !== context &&
                      ctx.canvas.width === output.width &&
                      ctx.canvas.height === output.height) ||
                    (!join &&
                      !transition &&
                      !layer.card &&
                      layer.opacity === 1 &&
                      !appearance.windowHeader &&
                      !decoration &&
                      !placement.clip &&
                      panel.x === 0 &&
                      panel.y === 0 &&
                      panel.width === ctx.canvas.width &&
                      panel.height === ctx.canvas.height)
                      ? prepareTarget
                      : undefined,
                },
                !!playbackCanvas
              );
              if (result !== 'plain') return;
            }
          }
          const paint = (input: Drawable) => {
            if (camera && !background.enabled && !appearance.windowHeader) {
              drawReviewWebcam(ctx, output, camera, FULL_CAMERA_PANEL, source, input, layer.crop);
              return;
            }
            const geometry = {
              source,
              canvas: output,
              output,
              background,
              windowHeader: appearance.windowHeader,
              camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
            };
            const layout = framing
              ? computeCompositionLayout(geometry, framing)
              : computeQuickEditSceneLayout(geometry);
            if (layout.windowRect.width <= 0 || layout.windowRect.height <= 0) return;
            // The cell already clips the material. Avoid resampling fractional crop sizes
            // through an extra window raster while the split is moving.
            if (framing && !appearance.windowHeader && !background.enabled) {
              const { x, y, width, height } = layout.videoTransform;
              // The top material can remain a native texture even over a complex scene.
              // Its shadow was painted below it. A later stroke or effect needs isolation.
              if (
                playbackCanvas &&
                !framing.clip &&
                !styles &&
                layer === frame.layers.at(-1) &&
                layer.opacity === 1 &&
                !layer.card &&
                !join &&
                !transition &&
                !placement.clip &&
                !layer.element?.border?.width &&
                !activeFilters(appearance) &&
                !mixed &&
                outline &&
                !outline.contour &&
                decoration &&
                ctx.canvas === canvas
              ) {
                const sampleSource = media(sample);
                if (
                  sampleSource.toVideoFrame &&
                  !sampleSource.orientation?.rotation &&
                  !sampleSource.orientation?.flip
                ) {
                  const mirrored = !!decoration.mirrored;
                  const box = outline;
                  const maskRect = {
                    x: panel.x + box.x,
                    y: panel.y + box.y,
                    width: box.width,
                    height: box.height,
                  };
                  deferred.mask = {
                    key: JSON.stringify([
                      maskRect,
                      decoration.appearance.shape,
                      decoration.appearance.roundness,
                    ]),
                    paint(target) {
                      target.save();
                      try {
                        target.fillStyle = '#fff';
                        traceCameraShape(target, maskRect, decoration.appearance);
                        target.clip();
                        target.fillRect(maskRect.x, maskRect.y, maskRect.width, maskRect.height);
                      } finally {
                        target.restore();
                      }
                    },
                  };
                  deferred.plane = {
                    source: sampleSource,
                    rect: {
                      x: panel.x + (mirrored ? panel.width - x - width : x),
                      y: panel.y + y,
                      width,
                      height,
                    },
                    opacity: 1,
                    blend: 'over',
                    orientation: { rotation: 0, flip: mirrored },
                  };
                  deferred.paint = () => {
                    ctx.save();
                    try {
                      ctx.translate(panel.x, panel.y);
                      traceCameraShape(ctx, box, decoration.appearance);
                      ctx.clip();
                      if (mirrored) {
                        ctx.translate(panel.width, 0);
                        ctx.scale(-1, 1);
                      }
                      const rect = layout.windowRect;
                      clip(ctx, rect.x, rect.y, rect.width, rect.height);
                      input.draw(ctx, x, y, width, height);
                    } finally {
                      ctx.restore();
                    }
                  };
                  return;
                }
              }
              ctx.save();
              try {
                const rect = layout.windowRect;
                clip(ctx, rect.x, rect.y, rect.width, rect.height);
                input.draw(ctx, x, y, width, height);
              } finally {
                ctx.restore();
              }
              return;
            }
            const drawable: Drawable = camera
              ? {
                  draw(target, x, y, width, height) {
                    target.save();
                    try {
                      target.translate(x, y);
                      drawReviewWebcam(
                        target,
                        { width, height },
                        camera,
                        FULL_CAMERA_PANEL,
                        source,
                        input,
                        layer.crop
                      );
                    } finally {
                      target.restore();
                    }
                  },
                }
              : framing
                ? input
                : cropVideo(input, layer.crop);
            drawReviewSceneFrame(ctx, {
              canvas: output,
              layout,
              background,
              planeOnly: !background.enabled,
              backgroundPainter: painter,
              image: image || null,
              headerImage,
              resources,
              currentTime: frame.time,
              sample: { draw: (target, x, y, w, h) => drawable.draw(target, x, y, w, h) },
            });
          };
          if (mixed) paint(mixed);
          else if (camera) await withMaterial(sample, appearance, paint);
          else await filter(sample, appearance, paint);
        } finally {
          lease?.release();
        }
      }

      const visible = placement.clip;
      if (visible)
        clip(
          context,
          visible.x * size.width,
          visible.y * size.height,
          visible.width * size.width,
          visible.height * size.height
        );
      // Shadow scale and automatic direction use the whole output and the actual window position.
      if (
        camera &&
        !join &&
        !transition &&
        !layer.appearance.background.enabled &&
        !layer.appearance.windowHeader
      ) {
        return withMaterial(layer, layer.appearance, (input) =>
          drawReviewWebcam(context, size, camera, placement, layer.source, input, layer.crop)
        );
      }
      context.translate(panel.x, panel.y);
      let outline: Parameters<typeof traceCameraShape>[1] | undefined;
      function beginOutline(
        contour?: ReturnType<typeof projectedContour>,
        target = context,
        cell: Size = panel,
        sample: Sample = layer
      ) {
        if (!layerFraming) return;
        let boundary: Parameters<typeof traceCameraShape>[1] = computeCompositionLayout(
          {
            source: sample.source,
            canvas: cell,
            output: cell,
            background: sample.appearance.background,
            windowHeader: sample.appearance.windowHeader,
            camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
          },
          { ...layerFraming, clip: sample.clip.framing }
        ).windowRect;
        if (!boundary.width || !boundary.height) {
          clip(target, 0, 0, 0, 0);
          return;
        }
        if (decoration?.mirrored && sample.clip.framing)
          boundary = { ...boundary, x: cell.width - boundary.x - boundary.width };
        if (contour) {
          const width = boundary.width;
          boundary = {
            ...boundary,
            contour: decoration?.mirrored
              ? contour.map((point) => ({ ...point, x: width - point.x }))
              : contour,
          };
        }
        if (decoration?.shadow?.intensity) {
          drawMediaFrameShadow(
            target,
            decoration.shadow.intensity,
            undefined,
            boundary,
            Math.min(size.width, size.height) / 720,
            appearance,
            true,
            decoration.shadow.color,
            0,
            resolveCameraShadowVector(
              decoration.shadowDirection,
              {
                ...boundary,
                x: panel.x + boundary.x,
                y: panel.y + boundary.y,
              },
              size
            )
          );
        }
        traceCameraShape(target, boundary, appearance);
        target.clip();
        if (decoration?.mirrored) {
          target.translate(cell.width, 0);
          target.scale(-1, 1);
        }
        if (target === context) outline = boundary;
        return boundary;
      }
      function strokeBorder(target: Context, cell: Size, boundary: typeof outline) {
        const border = layer.element?.border;
        if (boundary && border?.width) {
          if (decoration?.mirrored) {
            target.translate(cell.width, 0);
            target.scale(-1, 1);
          }
          traceCameraShape(target, boundary, appearance);
          target.lineWidth =
            border.width * 2 * (playbackCanvas ? size.width / playbackCanvas.width : 1);
          target.strokeStyle = border.color;
          target.stroke();
        }
      }
      if (framedJoin) {
        // Each endpoint clips and decorates its own image before interpolation.
        clip(context, 0, 0, panel.width, panel.height);
      } else if (layerFraming) {
        if (!deferOutline) beginOutline();
      } else if (!camera || layer.appearance.background.enabled)
        clip(context, 0, 0, panel.width, panel.height);
      if (
        coveredUntil &&
        !layer.card &&
        outline &&
        !deferOutline &&
        frame.layers.indexOf(layer) < coveredUntil
      ) {
        const x = panel.x + outline.x;
        const y = panel.y + outline.y;
        if (
          (x >= inset && x + outline.width <= size.width - inset) ||
          (y >= inset && y + outline.height <= size.height - inset)
        )
          return;
      }
      const consume = async (input: Drawable) =>
        input.draw(context, 0, 0, panel.width, panel.height);
      if (join) {
        const { settings } = join.join;
        const phase = {
          progress: join.blend.incoming,
          black: join.blend.black,
          before: join.blend.beforeSeam,
        };
        const sides = [join.left, join.right] as const;
        // Plain dissolve endpoints need only one isolated premultiplied surface.
        // More complex scenes still composite each side before interpolation.
        if (
          playbackCanvas &&
          settings.type === 'dissolve' &&
          settings.scope !== 'video' &&
          !layerFraming &&
          !decoration &&
          layer.crop.zoom === 1 &&
          sides.every(
            (side) =>
              !side.appearance.background.enabled &&
              !side.appearance.windowHeader &&
              !activeFilters(side.appearance) &&
              !layers.plan(side, frame.time, layerContext)
          )
        ) {
          const raster = effectSize(panel, settings.type);
          const mix = surface('sequence-transition', raster);
          try {
            const ctx = mix.context;
            ctx.save();
            try {
              const weight = Math.min(1, Math.max(0, phase.progress));
              for (const [index, side] of sides.entries()) {
                const rect = fitVideoRect(raster, side.source);
                ctx.globalAlpha = index ? weight : 1 - weight;
                ctx.globalCompositeOperation = index ? 'lighter' : 'source-over';
                drawable(side).draw(ctx, rect.x, rect.y, rect.width, rect.height);
              }
            } finally {
              ctx.restore();
            }
            context.drawImage(mix.canvas, 0, 0, panel.width, panel.height);
          } finally {
            mix.release();
          }
        } else if (settings.scope === 'video' && !framedJoin) {
          await blend(
            playbackCanvas ? filterRaster(layer.source, size) : layer.source,
            settings,
            phase,
            signal,
            async (ctx, raster, side) => {
              const sample = sides[side];
              const rect = fitVideoRect(raster, sample.source);
              await withMaterial(sample, sample.appearance, (input) =>
                input.draw(ctx, rect.x, rect.y, rect.width, rect.height)
              );
            },
            (mixed) => scene(context, panel, layer, layer.appearance, mixed)
          );
        } else {
          await blend(
            panel,
            settings,
            phase,
            signal,
            async (ctx, output, side) => {
              const sample = sides[side];
              if (!framedJoin) return scene(ctx, output, sample);
              ctx.save();
              try {
                const boundary = beginOutline(undefined, ctx, output, sample);
                if (!boundary) return;
                await scene(ctx, output, sample);
                strokeBorder(ctx, output, boundary);
              } finally {
                ctx.restore();
              }
            },
            consume
          );
        }
      } else if (transition) {
        const phase = {
          progress: transition.progress,
          black: transition.fadeOpacity,
          before: transition.beforeMidpoint,
        };
        // A style edge can change the window while retaining the exact same source pixels.
        if (
          transition.effect.type !== 'fade-black' &&
          activeFilters(transition.from) &&
          sameReviewValue(transition.from.sourceFilters, transition.to.sourceFilters)
        )
          sharedSample = layer;
        try {
          await blend(
            panel,
            transition.effect,
            phase,
            signal,
            (ctx, output, side) =>
              scene(ctx, output, layer, side ? transition.to : transition.from),
            consume
          );
        } finally {
          sharedResult?.release();
          sharedResult = undefined;
          sharedSample = undefined;
        }
      } else {
        await scene(context, panel, layer);
      }
      strokeBorder(context, panel, outline);
    }

    // Turn the completed window once, including local camera, chrome, mask and shadow.
    async function paintCard(context: Context, layer: Layer) {
      const effect = layer.card;
      const spatial = cardSpatial(effect);
      if (!effect || (!spatial && !effect.dim && !effect.blur)) return paintLayer(context, layer);
      const { x, y, width, height } = layer.placement;
      const panel = cameraWindowFrame(
        {
          x: x * size.width,
          y: y * size.height,
          width: width * size.width,
          height: height * size.height,
        },
        layer.decoration?.appearance.shape ?? 'rounded'
      );
      const bleed = Math.ceil(Math.min(size.width, size.height) * 0.08);
      const base = { ...panel, x: bleed, y: bleed };
      const output = {
        width: Math.ceil(panel.width) + 2 * bleed,
        height: Math.ceil(panel.height) + 2 * bleed,
      };
      const card = surface('sequence-carousel', output);
      try {
        card.context.save();
        try {
          card.context.translate(bleed - panel.x, bleed - panel.y);
          await paintLayer(card.context, layer);
        } finally {
          card.context.restore();
        }
        signal.throwIfAborted();
        context.translate(panel.x - bleed, panel.y - bleed);
        if (effect.dim || effect.blur)
          context.filter = 'brightness(' + (100 - effect.dim) + '%) blur(' + effect.blur + 'px)';
        if (!spatial) return context.drawImage(card.canvas, 0, 0);
        layers.projectCard(context, {
          source: card.canvas,
          sourceRect: { x: 0, y: 0, ...output },
          output,
          base,
          target: base,
          frame: spatial,
        });
      } finally {
        card.release();
      }
    }

    async function paintBackdrop(
      context: Context,
      background: NonNullable<SequenceFrame['backdrop']>
    ) {
      const { width, height } = size;
      const id = background.enabled && background.type === 'image' ? background.assetId : null;
      const images = id
        ? await assets.acquire([{ backgroundAssetId: id, header: null }], signal)
        : undefined;
      try {
        signal.throwIfAborted();
        backdropPainter(background).draw(context, {
          width,
          height,
          background: sampleQuickEditWindow(background, frame.time),
          currentTime: frame.time,
          image: (id && images?.resources.backgrounds.get(id)) || null,
        });
      } finally {
        images?.release();
      }
    }

    const lease = surface('sequence-composite', size);
    const { canvas, context } = lease;
    function canvasSource(image: HTMLCanvasElement): VideoCompositionFrameSource {
      return {
        sourceWidth: image.width,
        sourceHeight: image.height,
        ...pixels(image),
        toVideoFrame: () => new VideoFrame(image, { timestamp: Math.round(frame.time * 1e6) }),
      };
    }
    function release() {
      deferred.foreground?.release();
      deferred.surface?.release();
      lease.release();
    }
    try {
      if (frame.screen) {
        const { x, y, width, height } = frame.screen;
        context.save();
        context.translate(x * size.width, y * size.height);
        context.scale(width, height);
        clip(context, 0, 0, size.width, size.height);
      }
      try {
        if (frame.backdrop) await paintBackdrop(context, frame.backdrop);
        const fade = frame.backdropTransition;
        if (fade) {
          // A missing override reveals the shared canvas. Fade the completed paint once,
          // including image transparency, rather than fading each painter operation.
          context.save();
          try {
            context.globalAlpha = fade.opacity;
            const to = fade.to;
            const fill = !to
              ? null
              : !to.enabled
                ? '#000000'
                : to.type === 'solid' &&
                    !to.motion?.keys?.solidColor &&
                    /^#[0-9a-f]{6}(ff)?$/i.test(to.color)
                  ? to.color
                  : null;
            if (fill) {
              context.fillStyle = fill;
              context.fillRect(0, 0, size.width, size.height);
            } else if (
              to?.enabled &&
              to.type !== 'solid' &&
              (to.layout.blur ?? 0) > 0 &&
              !hasSceneBackgroundMotion(to.motion)
            ) {
              // The blurred cache already contains the complete opaque paint.
              await paintBackdrop(context, to);
            } else if (to) {
              const target = surface('sequence-backdrop', size);
              try {
                await paintBackdrop(target.context, to);
                context.drawImage(target.canvas, 0, 0);
              } finally {
                target.release();
              }
            } else {
              context.globalCompositeOperation = 'destination-out';
              context.fillStyle = '#000000';
              context.fillRect(0, 0, size.width, size.height);
            }
          } finally {
            context.restore();
          }
        }
      } finally {
        if (frame.screen) context.restore();
      }
      for (const layer of frame.layers) {
        if (layer.opacity <= 0) continue;
        const context = nextTarget();
        context.save();
        try {
          if (layer.opacity < 1) context.globalAlpha *= layer.opacity;
          const style = styles?.get(layer.trackId);
          if (style) {
            const window = surface('sequence-layer-style', size);
            try {
              window.context.save();
              try {
                await paintCard(window.context, layer);
              } finally {
                window.context.restore();
              }
              if (style.mask) {
                const mask = style.mask;
                const shape = layerContext?.content?.annotationEffects?.shapeClips?.find(
                  (s) => s.id === mask.sourceId && s.graphicTrack === null && supportsMatte(s)
                );
                const values = shape && reviewShapeAt(shape, frame.time);
                if (values && shape) {
                  window.context.save();
                  try {
                    window.context.globalCompositeOperation = mask.inverted
                      ? 'destination-out'
                      : 'destination-in';
                    paintMatte(
                      window.context,
                      {
                        kind: shape.kind,
                        id: shape.id,
                        attachment: 'viewport',
                        frame: values,
                        order: shape.order,
                      },
                      playbackCanvas ?? size,
                      size,
                      '#fff',
                      mask.feather
                    );
                  } finally {
                    window.context.restore();
                  }
                } else if (shape && !mask.inverted) continue;
              }
              context.globalCompositeOperation = style.blend ?? 'source-over';
              context.drawImage(window.canvas, 0, 0);
            } finally {
              window.release();
            }
            continue;
          }
          // An unmodified full-size base can be painted directly under the camera.
          // Preserve the material pass whenever it has its own overlays or motion.
          if (layer === first && !firstPlan && unchanged(size, layer)) {
            media(layer).draw(context, 0, 0, size.width, size.height);
            continue;
          }
          const clip = layer.laneSample?.clip ?? layer.clip;
          if (
            layer.opacity < 1 &&
            (layer.presenter || clip.fadeIn || clip.fadeOut) &&
            !unchanged(size, layer)
          ) {
            // Fade the finished window once, including its background, chrome and local effects.
            const window = surface('sequence-clip-fade', size);
            try {
              window.context.save();
              try {
                await paintCard(window.context, layer);
              } finally {
                window.context.restore();
              }
              context.drawImage(window.canvas, 0, 0);
            } finally {
              window.release();
            }
          } else await paintCard(context, layer);
        } finally {
          context.restore();
        }
      }
      signal.throwIfAborted();
      const source = canvasSource(canvas);
      if (deferred.plane) {
        const full = { x: 0, y: 0, ...size };
        const planes: Stack['planes'][number][] = [
          { source, rect: full, opacity: 1, blend: 'over' },
          deferred.plane,
        ];
        if (deferred.foreground)
          planes.push({
            source: canvasSource(deferred.foreground.canvas),
            rect: full,
            opacity: 1,
            blend: 'over',
          });
        const finish = () => {
          if (deferred.paint) {
            deferred.paint();
            if (deferred.foreground) context.drawImage(deferred.foreground.canvas, 0, 0);
            delete deferred.paint;
          }
          return canvas;
        };
        return {
          source: {
            ...source,
            draw: (ctx, x, y, w, h) => ctx.drawImage(finish(), x, y, w, h),
            toVideoFrame: () =>
              new VideoFrame(finish(), { timestamp: Math.round(frame.time * 1e6) }),
          },
          playback: { size, planes, ...(deferred.mask ? { mask: deferred.mask } : {}) },
          release,
        };
      }
      return {
        source,
        ...(playbackCanvas ? { playback: 'raster' as const } : {}),
        release,
      };
    } catch (error) {
      release();
      throw error;
    }
  }

  return {
    draw,
    prepareSpatial(context: SequenceLayerContext) {
      if (!lifetime.signal.aborted) layers.prepareSpatial(context);
    },
    prepareFilters(sequence: SequenceLayerContext['sequence'], idle = false) {
      if (lifetime.signal.aborted || !args.useGpu?.()) return;
      const needsFilter = sequence.tracks.some(
        (track) =>
          track.visible &&
          !track.styleHidden &&
          (activeFilters(track.appearance) ||
            track.clips.some(
              ({ appearance }) =>
                appearance?.sourceFilters && hasSourceImageFilters(appearance.sourceFilters)
            ) ||
            track.styles.some(
              ({ appearance }) =>
                appearance.sourceFilters && hasSourceImageFilters(appearance.sourceFilters)
            ))
      );
      return needsFilter ? filters.prepareDevice(idle ? lifetime.signal : undefined) : undefined;
    },
    dispose() {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      clearScaled();
      idleGl?.dispose();
      idleGl = undefined;
      layers.dispose();
      filters.dispose();
      assets.dispose();
      painter.dispose();
      for (const owner of backdrops.values()) owner.dispose();
      backdrops.clear();
      owned?.dispose();
    },
  };
}
