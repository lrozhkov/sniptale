import { cardSpatial } from '../../features/video/review/montage/carousel';
import {
  quickEditPlaneProjection,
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
import type { PreviewSourceBinding } from '../video/preview-source';
import { createPreviewRenderResources } from './preview-render-resources';
import { reviewSplitCameraStyle } from './camera-split-screen';
import { paintReviewCutDissolve } from './cut-transition-frames';
import { createReviewPreviewStyleAssetCache } from './preview-source-style-assets';
import { drawReviewWebcam } from './render-webcam';
import { createReviewBackgroundPainter } from './scene-background';
import { drawReviewSceneFrame } from './scene-frame';
import type {
  SequenceFrame,
  SequenceLayerContext,
  SequenceLayerSample,
} from './sequence-frame-types';
import { createSequenceLayers } from './sequence-layer';
import { reviewWindowHeaderUrl } from './window-header';

type Layer = SequenceFrame['layers'][number];
type Sample = SequenceLayerSample;
type Size = { width: number; height: number };
type Drawable = Pick<VideoCompositionFrameSource, 'draw'>;
type Context = CanvasRenderingContext2D;
type Transition = ReviewTransitionSettings | QuickEditSourceStyleTransition;
type Gl = ReturnType<typeof createGlTransitionCanvas>;

function pixels(canvas: HTMLCanvasElement): Drawable {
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

function unchanged(size: Size, layer: Layer) {
  const { placement, source, appearance } = layer;
  return (
    !layer.element &&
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
    !appearance.windowHeader &&
    (!appearance.sourceFilters || !hasSourceImageFilters(appearance.sourceFilters))
  );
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
  const url = reviewWindowHeaderUrl(windowHeader, source.width, source.height);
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
  resources?: RenderResources;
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
  const resources = args.resources ?? owned!;
  const readAsset = args.readAsset ?? (async () => null);
  const assets = createReviewPreviewStyleAssetCache({ resources, readAsset });
  const layers = createSequenceLayers(resources, readAsset);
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

  async function draw(
    frame: SequenceFrame,
    size: Size,
    bindings: ReadonlyMap<string, PreviewSourceBinding>,
    request: AbortSignal,
    layerContext?: SequenceLayerContext,
    fps = 30
  ): Promise<{ source: VideoCompositionFrameSource; release(): void }> {
    const signal = AbortSignal.any([lifetime.signal, request]);
    signal.throwIfAborted();
    function media(sample: Sample) {
      const bound = bindings.get(sample.clip.id);
      if (!bound) throw new Error('Missing layer sample.');
      return bound.source;
    }
    const first = frame.layers[0];
    const firstPlan = first && layers.plan(first, frame.time, layerContext);
    if (
      !frame.backdrop &&
      !frame.backdropTransition &&
      frame.layers.length === 1 &&
      first &&
      !firstPlan &&
      unchanged(size, first)
    )
      return { source: media(first), release() {} };

    function filter(
      sample: Sample,
      appearance: QuickEditSourceAppearance,
      paint: (input: Drawable) => void
    ) {
      const input = media(sample);
      if (!appearance.sourceFilters || !hasSourceImageFilters(appearance.sourceFilters))
        return paint(input);
      withSourceImageFilterCanvas(
        {
          stack: appearance.sourceFilters,
          projectTime: frame.time,
          logical: sample.source,
          raster: sample.source,
          resources,
          paint: (ctx, raster) => input.draw(ctx, 0, 0, raster.width, raster.height),
        },
        (canvas) => paint(pixels(canvas))
      );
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
        (render) => filter(sample, appearance, render),
        paint,
        fps
      );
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
      const framing = layer.element
        ? {
            ...layer.crop,
            fit: layer.element.fit,
          }
        : undefined;

      const panelPlan =
        framing && !join && !transition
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
              await layers.draw(
                sample,
                frame.time,
                plan,
                signal,
                (render) => filter(sample, appearance, render),
                (raster, layout) => {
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
                  raster.draw(ctx, 0, 0, output.width, output.height);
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
                }
              );
              return;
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
            // The cell already clips the material. Avoid resampling fractional crop sizes
            // through an extra window raster while the split is moving.
            if (framing && !appearance.windowHeader && !background.enabled) {
              const { x, y, width, height } = layout.videoTransform;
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
          else filter(sample, appearance, paint);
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
      function beginOutline(contour?: ReturnType<typeof projectedContour>) {
        if (!framing) return;
        outline = computeCompositionLayout(
          {
            source: layer.source,
            canvas: panel,
            output: panel,
            background: layer.appearance.background,
            windowHeader: layer.appearance.windowHeader,
            camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
          },
          framing
        ).windowRect;
        if (contour) {
          const width = outline.width;
          outline = {
            ...outline,
            contour: decoration?.mirrored
              ? contour.map((point) => ({ ...point, x: width - point.x }))
              : contour,
          };
        }
        if (decoration?.shadow?.intensity) {
          drawMediaFrameShadow(
            context,
            decoration.shadow.intensity,
            undefined,
            outline,
            Math.min(size.width, size.height) / 720,
            appearance,
            true,
            decoration.shadow.color,
            0,
            resolveCameraShadowVector(
              decoration.shadowDirection,
              {
                ...outline,
                x: panel.x + outline.x,
                y: panel.y + outline.y,
              },
              size
            )
          );
        }
        traceCameraShape(context, outline, appearance);
        context.clip();
        if (decoration?.mirrored) {
          context.translate(panel.width, 0);
          context.scale(-1, 1);
        }
      }
      if (framing) {
        if (!deferOutline) beginOutline();
      } else if (!camera || layer.appearance.background.enabled)
        clip(context, 0, 0, panel.width, panel.height);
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
        if (settings.scope === 'video') {
          await blend(
            layer.source,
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
            (ctx, output, side) => scene(ctx, output, sides[side]),
            consume
          );
        }
      } else if (transition) {
        const phase = {
          progress: transition.progress,
          black: transition.fadeOpacity,
          before: transition.beforeMidpoint,
        };
        await blend(
          panel,
          transition.effect,
          phase,
          signal,
          (ctx, output, side) => scene(ctx, output, layer, side ? transition.to : transition.from),
          consume
        );
      } else {
        await scene(context, panel, layer);
      }
      const border = layer.element?.border;
      if (outline && border?.width) {
        if (decoration?.mirrored) {
          context.translate(panel.width, 0);
          context.scale(-1, 1);
        }
        traceCameraShape(context, outline, appearance);
        context.lineWidth = border.width * 2;
        context.strokeStyle = border.color;
        context.stroke();
      }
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
      for (const layer of frame.layers) {
        context.save();
        try {
          if (layer.opacity < 1) context.globalAlpha *= layer.opacity;
          await paintCard(context, layer);
        } finally {
          context.restore();
        }
      }
      signal.throwIfAborted();
      const source: VideoCompositionFrameSource = {
        sourceWidth: size.width,
        sourceHeight: size.height,
        ...pixels(canvas),
        toVideoFrame: () => new VideoFrame(canvas, { timestamp: Math.round(frame.time * 1e6) }),
      };
      return { source, release: lease.release };
    } catch (error) {
      lease.release();
      throw error;
    }
  }

  return {
    draw,
    dispose() {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      idleGl?.dispose();
      idleGl = undefined;
      layers.dispose();
      assets.dispose();
      painter.dispose();
      for (const owner of backdrops.values()) owner.dispose();
      backdrops.clear();
      owned?.dispose();
    },
  };
}
