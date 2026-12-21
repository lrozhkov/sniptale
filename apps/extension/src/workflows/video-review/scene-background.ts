import { sampleBackgroundPaint } from '../../features/video/project/scene/background-keys';
import type {
  RenderCanvasLease,
  RenderResources,
} from '../../features/video/composition/canvas/render-resources';
import type { QuickEditBackgroundSettings } from '../../features/video/review/advanced/types';
import { drawSceneGradient } from '../../features/video/project/scene/background-gradient-canvas';
import { drawEdgePaddedBlur } from '../../features/video/composition/canvas/edge-padded-blur';
import { hasSceneBackgroundMotion } from '../../features/video/project/scene/background-motion';
import {
  drawSceneBackgroundMotion,
  releaseSceneBackgroundMotionRaster,
  getSceneBackgroundMotionRasterSize,
} from '../../features/video/project/scene/background-motion-canvas';

type BackgroundPaint = {
  currentTime?: number | undefined;
  background: QuickEditBackgroundSettings;
  image: (CanvasImageSource & { width: number; height: number }) | null;
  width: number;
  height: number;
};
const rasters = new WeakMap<
  CanvasRenderingContext2D,
  {
    key: string;
    image: BackgroundPaint['image'];
    raster: HTMLCanvasElement;
  }
>();

function sampled(args: BackgroundPaint): BackgroundPaint {
  if (!args.background.motion?.keys) return args;
  return { ...args, background: sampleBackgroundPaint(args.background, args.currentTime ?? 0) };
}

/** Static paint only: edge-safe filtering is cached per render target, before camera transforms. */
export function drawReviewBackgroundPaint(
  context: CanvasRenderingContext2D,
  args: BackgroundPaint,
  cacheOwner = context
) {
  args = sampled(args);
  const { background, image, width, height } = args;
  if (paintMotion(context, args, cacheOwner)) return;
  releaseSceneBackgroundMotionRaster(cacheOwner);
  const blur = background.enabled ? (background.layout.blur ?? 0) : 0;
  if (!background.enabled || background.type === 'solid' || blur <= 0) {
    rasters.delete(cacheOwner);
    drawPaint(context, args);
    return;
  }
  const key = JSON.stringify([width, height, background]);
  let cached = rasters.get(cacheOwner);
  if (!cached || cached.key !== key || cached.image !== image) {
    const documentRef = cacheOwner.canvas.ownerDocument ?? document;
    const scale = Math.min(1, 2048 / Math.max(width, height));
    const source = documentRef.createElement('canvas');
    source.width = Math.max(1, Math.round(width * scale));
    source.height = Math.max(1, Math.round(height * scale));
    const sourceContext = source.getContext('2d');
    const raster = documentRef.createElement('canvas');
    raster.width = source.width;
    raster.height = source.height;
    const target = raster.getContext('2d');
    if (!sourceContext || !target) throw new Error('Background compositor is unavailable.');
    drawPaint(sourceContext, { ...args, width: source.width, height: source.height });
    drawEdgePaddedBlur(target, source, documentRef.createElement('canvas'), blur * scale);
    cached = { key, image, raster };
    rasters.set(cacheOwner, cached);
  }
  context.drawImage(cached.raster, 0, 0, width, height);
}

/** Owns the retained blurred background for one prepared preview session. */
export function createReviewBackgroundPainter(resources: RenderResources) {
  const motionOwner = {};
  let cached: { key: string; image: BackgroundPaint['image']; lease: RenderCanvasLease } | null =
    null;
  let disposed = false;
  const clear = () => {
    cached?.lease.release();
    cached = null;
  };
  return {
    /** Geometry only; the painter retains exclusive ownership of its cache lease. */
    get retainedCacheSize() {
      const motion = getSceneBackgroundMotionRasterSize(motionOwner);
      if (motion) return motion;
      return cached
        ? { width: cached.lease.canvas.width, height: cached.lease.canvas.height }
        : null;
    },
    draw(context: CanvasRenderingContext2D, args: BackgroundPaint) {
      if (disposed) throw new Error('Background painter is disposed.');
      args = sampled(args);
      if (paintMotion(context, args, motionOwner, resources)) {
        clear();
        return;
      }
      releaseSceneBackgroundMotionRaster(motionOwner);
      const { background, image, width, height } = args;
      const blur = background.enabled ? (background.layout.blur ?? 0) : 0;
      if (!background.enabled || background.type === 'solid' || blur <= 0) {
        clear();
        drawPaint(context, args, resources);
        return;
      }
      const key = JSON.stringify([width, height, background]);
      if (!cached || cached.key !== key || cached.image !== image) {
        const scale = Math.min(1, 2048 / Math.max(width, height));
        const size = {
          width: Math.max(1, Math.round(width * scale)),
          height: Math.max(1, Math.round(height * scale)),
        };
        const source = resources.canvas('background-source', size);
        let replacement: RenderCanvasLease | undefined;
        try {
          replacement = resources.canvas('background-cache', size);
          drawPaint(source.context, { ...args, ...size }, resources);
          drawEdgePaddedBlur(replacement.context, source.canvas, null, blur * scale, resources);
          clear();
          cached = { key, image, lease: replacement };
          replacement = undefined;
        } finally {
          replacement?.release();
          source.release();
        }
      }
      context.drawImage(cached.lease.canvas, 0, 0, width, height);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clear();
      releaseSceneBackgroundMotionRaster(motionOwner);
    },
  };
}

function paintMotion(
  context: CanvasRenderingContext2D,
  args: BackgroundPaint,
  cacheOwner: object = context,
  resources?: RenderResources
) {
  const background = args.background;
  if (
    !background.enabled ||
    background.type === 'solid' ||
    !hasSceneBackgroundMotion(background.motion)
  )
    return false;
  const { motion, ...paint } = background;
  if (!motion) return false;
  drawSceneBackgroundMotion({
    context,
    cacheOwner,
    motion,
    currentTime: args.currentTime ?? 0,
    width: args.width,
    height: args.height,
    paintKey: JSON.stringify(paint),
    image: args.image,
    ...(resources
      ? {
          acquire: (width: number, height: number) =>
            resources.canvas('background-cache', { width, height }),
        }
      : {}),
    paint: (target, width, height) => {
      if (!resources) {
        drawReviewBackgroundPaint(target, { ...args, background: paint, width, height });
        return;
      }
      const blur = paint.layout.blur ?? 0;
      if (blur <= 0) {
        drawPaint(target, { ...args, background: paint, width, height }, resources);
        return;
      }
      const source = resources.canvas('background-source', { width, height });
      try {
        drawPaint(source.context, { ...args, background: paint, width, height }, resources);
        drawEdgePaddedBlur(target, source.canvas, null, (blur * width) / args.width, resources);
      } finally {
        source.release();
      }
    },
  });
  return true;
}

function drawPaint(
  context: CanvasRenderingContext2D,
  { background, image, width, height }: BackgroundPaint,
  resources?: RenderResources
) {
  context.fillStyle = '#000000';
  context.fillRect(0, 0, width, height);
  if (!background.enabled) return;
  if (background.type === 'solid') {
    context.fillStyle = background.color;
    context.fillRect(0, 0, width, height);
  } else if (background.type === 'gradient') {
    drawSceneGradient(
      context,
      background.gradient,
      width,
      height,
      resources
        ? {
            backing: {
              width: Math.max(1, Math.ceil(width)),
              height: Math.max(1, Math.ceil(height)),
            },
            resources,
          }
        : undefined
    );
  } else if (image) {
    const scale =
      background.imageFit === 'cover'
        ? Math.max(width / image.width, height / image.height)
        : Math.min(width / image.width, height / image.height);
    const drawWidth = image.width * scale;
    const drawHeight = image.height * scale;
    context.drawImage(
      image,
      (width - drawWidth) / 2,
      (height - drawHeight) / 2,
      drawWidth,
      drawHeight
    );
  }
}
