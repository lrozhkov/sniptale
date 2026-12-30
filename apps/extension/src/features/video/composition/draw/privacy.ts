import { rectangleTransform, type RectangleValues } from '../../project/motion/rectangle';
import { reviewShapeAt } from '../../review/annotation-effects/shape';
import type {
  ReviewAnnotationEffects,
  ReviewShapeClip,
} from '../../review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../review/time-segment';
import type { QuickEditRect } from '../../review/advanced/types';
import { drawEdgePaddedBlur } from '../canvas/edge-padded-blur';
import type { RenderResources } from '../canvas/render-resources';
import type { VideoCompositionFrameSource } from './media-source';

type Region = NonNullable<ReviewShapeClip['privacy']> & { frame: RectangleValues; order: number };
type Size = { width: number; height: number };

export function privacyRegionsAt(
  lane: ReviewAnnotationEffects,
  time: number,
  segments?: readonly ReviewTimeSegment[]
): Region[] {
  const regions: Region[] = [];
  if (lane.enabled) {
    for (const clip of lane.shapeClips ?? []) {
      if (!clip.privacy) continue;
      const frame = reviewShapeAt(clip, time, segments);
      if (frame) regions.push({ ...clip.privacy, frame, order: clip.order });
    }
  }
  return regions;
}

function trace(ctx: CanvasRenderingContext2D, box: ReturnType<typeof rectangleTransform>) {
  ctx.beginPath();
  ctx.save();
  ctx.translate(box.x + box.width / 2, box.y + box.height / 2);
  ctx.rotate((box.rotation * Math.PI) / 180);
  // Round outwards. For a rotated edge a pixel centre is at most sqrt(0.5) from a corner.
  const pad = box.rotation % 180 ? Math.SQRT1_2 : 0;
  ctx.rect(-box.width / 2 - pad, -box.height / 2 - pad, box.width + 2 * pad, box.height + 2 * pad);
  ctx.restore();
}

function regionBox(region: Region, size: Size) {
  const box = rectangleTransform(region.frame, size);
  if (box.rotation % 180) return box;
  const x = Math.floor(box.x);
  const y = Math.floor(box.y);
  return {
    ...box,
    x,
    y,
    width: Math.ceil(box.x + box.width) - x,
    height: Math.ceil(box.y + box.height) - y,
  };
}

function blur(
  ctx: CanvasRenderingContext2D,
  image: HTMLCanvasElement,
  region: Region,
  crop: QuickEditRect,
  resources: RenderResources
) {
  const box = regionBox(region, image);
  const radius = region.blurRadius;
  const angle = (box.rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const dx = (box.width * c + box.height * s) / 2 + 3 * radius + 2;
  const dy = (box.height * c + box.width * s) / 2 + 3 * radius + 2;
  const x = Math.max(0, Math.ceil(crop.x * image.width - 0.5), Math.floor(cx - dx));
  const y = Math.max(0, Math.ceil(crop.y * image.height - 0.5), Math.floor(cy - dy));
  const right = Math.min(
    image.width,
    Math.ceil((crop.x + crop.width) * image.width - 0.5),
    Math.ceil(cx + dx)
  );
  const bottom = Math.min(
    image.height,
    Math.ceil((crop.y + crop.height) * image.height - 0.5),
    Math.ceil(cy + dy)
  );
  const width = right - x;
  const height = bottom - y;
  if (width <= 0 || height <= 0) return;
  const tile = resources.canvas('privacy.kernel', { width, height });
  ctx.save();
  try {
    tile.context.clearRect(0, 0, width, height);
    tile.context.drawImage(image, x, y, width, height, 0, 0, width, height);
    if (!('filter' in ctx) || tile.context.isContextLost?.())
      throw Error('Privacy blur unavailable.');
    trace(ctx, box);
    ctx.clip();
    ctx.translate(x, y);
    ctx.filter = 'blur(1px)';
    if (!ctx.filter.startsWith('blur(')) throw Error('Privacy blur unavailable.');
    drawEdgePaddedBlur(ctx, tile.canvas, null, radius, resources);
  } finally {
    ctx.restore();
    tile.release();
  }
}

/** Work once in display-oriented recording pixels, before filters, camera and secondary views. */
export function protectRecording(
  source: Pick<VideoCompositionFrameSource, 'draw'>,
  size: Size,
  regions: readonly Region[],
  resources: RenderResources,
  crop: QuickEditRect = { x: 0, y: 0, width: 1, height: 1 }
) {
  const output = resources.canvas('privacy.source', size);
  const { canvas, context } = output;
  try {
    context.clearRect(0, 0, size.width, size.height);
    context.save();
    try {
      source.draw(context, 0, 0, size.width, size.height);
    } finally {
      context.restore();
    }
    const covers = regions.filter((r) => r.mode === 'cover').sort((a, b) => a.order - b.order);
    const blurs = regions
      .filter((r) => r.mode === 'blur')
      .sort((a, b) => a.blurRadius - b.blurRadius);
    function paintCovers() {
      for (const region of covers) {
        trace(context, regionBox(region, size));
        context.fillStyle = region.frame.fill;
        context.fill();
      }
    }
    paintCovers();
    if (blurs.length) {
      // All kernels sample the same covered image. The largest radius wins in overlaps.
      const base = blurs.length > 1 ? resources.canvas('privacy.covered', size) : undefined;
      try {
        if (base) {
          base.context.clearRect(0, 0, size.width, size.height);
          base.context.drawImage(canvas, 0, 0);
          if (base.context.isContextLost?.()) throw Error('Privacy source unavailable.');
        }
        for (const region of blurs) blur(context, base?.canvas ?? canvas, region, crop, resources);
      } finally {
        base?.release();
      }
      paintCovers();
    }
    if (context.isContextLost?.()) throw Error('Privacy source unavailable.');
    return output;
  } catch (error) {
    output.release();
    throw error;
  }
}
