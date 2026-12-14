import {
  hasSourceImageFilters,
  type SourceImageFilterStack,
} from '../../../image-filters/contract';
import { withSourceImageFilterCanvas } from '../canvas/source-image-filter';
import type { RenderResources } from '../canvas/render-resources';
import { liveSourceRect, type LiveValues } from '../../project/motion/live-region';
import { uncropMediaSourceRect, type MediaSourceCrop } from '../../project/media-crop';
import type { GpuPreviewLayer } from '../canvas/gpu-preview';
import type { QuickEditHomography } from '../motion/spatial-geometry';
import type { VideoCompositionFrameSource } from './media-source';

type Rect = MediaSourceCrop;
type Size = Pick<Rect, 'width' | 'height'>;
interface RegionSource extends Size {
  isolateSample?: boolean | undefined;
  crop?: MediaSourceCrop | undefined;
}
export interface CanvasRegionSource extends RegionSource {
  sample: Pick<VideoCompositionFrameSource, 'draw'>;
  filters?: SourceImageFilterStack | undefined;
  time: number;
  resources?: RenderResources | undefined;
}
export interface GpuRegionSource extends RegionSource {
  picture: Pick<GpuPreviewLayer, 'source' | 'orientation' | 'imageFilters'>;
}

export function regionRotation(box: Rect, degrees: number): QuickEditHomography {
  const angle = (degrees * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  return [c, s, x - c * x - s * y, -s, c, y + s * x - c * y, 0, 0, 1];
}

function shadow(context: CanvasRenderingContext2D, box: Rect, radius: number, amount: number) {
  const { x, y, width, height } = box;
  context.save();
  try {
    const scale = Math.hypot(context.getTransform().a, context.getTransform().b);
    context.shadowBlur = 16 * scale;
    context.shadowOffsetY = 6 * scale;
    context.shadowColor = 'rgba(0,0,0,' + amount + ')';
    context.fillStyle = '#000';
    context.beginPath();
    context.roundRect(x, y, width, height, radius);
    const outline = new Path2D();
    outline.rect(x - 48, y - 48, width + 96, height + 96);
    outline.roundRect(x, y, width, height, radius);
    context.clip(outline, 'evenodd');
    context.fill();
  } finally {
    context.restore();
  }
}

// Isolate the allowed pixels at native density before the destination clip is antialiased.
function paintCrop(
  context: CanvasRenderingContext2D,
  source: CanvasRegionSource,
  area: Rect,
  box: Rect,
  draw: CanvasRegionSource['sample']['draw']
) {
  const x = Math.floor(area.x * source.width),
    y = Math.floor(area.y * source.height);
  const width = Math.ceil((area.x + area.width) * source.width) - x,
    height = Math.ceil((area.y + area.height) * source.height) - y;
  const lease = source.resources?.canvas('live-region-crop', { width, height });
  const canvas = lease?.canvas ?? context.canvas.ownerDocument.createElement('canvas');
  try {
    if (!lease) {
      canvas.width = width;
      canvas.height = height;
    }
    const target = lease?.context ?? canvas.getContext('2d');
    if (!target) throw Error('live-region-canvas');
    target.reset();
    draw(target, -x, -y, source.width, source.height);
    context.drawImage(
      canvas,
      area.x * source.width - x,
      area.y * source.height - y,
      area.width * source.width,
      area.height * source.height,
      box.x,
      box.y,
      box.width,
      box.height
    );
  } finally {
    if (lease) lease.release();
    else canvas.width = canvas.height = 0;
  }
}

export function drawLiveRegion(
  context: CanvasRenderingContext2D,
  source: CanvasRegionSource,
  frame: Partial<LiveValues>,
  box: Rect,
  radius: number
) {
  const area = liveSourceRect(frame, source, source.crop);
  if (!area) return;
  const full = uncropMediaSourceRect(box, area);
  context.save();
  try {
    if (frame.shadow) shadow(context, box, radius, frame.shadow);
    context.beginPath();
    context.roundRect(box.x, box.y, box.width, box.height, radius);
    context.clip();
    if (source.filters && hasSourceImageFilters(source.filters)) {
      const size = { width: source.width, height: source.height };
      withSourceImageFilterCanvas(
        {
          stack: source.filters,
          logical: size,
          raster: size,
          projectTime: source.time,
          resources: source.resources,
          ownerDocument: context.canvas.ownerDocument,
          paint: (target, s) => source.sample.draw(target, 0, 0, s.width, s.height),
        },
        (canvas) =>
          source.crop || source.isolateSample
            ? paintCrop(context, source, area, box, (ctx, ...rect) =>
                ctx.drawImage(canvas, ...rect)
              )
            : context.drawImage(canvas, full.x, full.y, full.width, full.height)
      );
    } else if (source.crop || source.isolateSample)
      paintCrop(context, source, area, box, source.sample.draw.bind(source.sample));
    else source.sample.draw(context, full.x, full.y, full.width, full.height);
  } finally {
    context.restore();
  }
}

/** Borrow the source and its filter descriptor. Only the small shadow needs an artwork raster. */
export function liveRegionLayers(
  source: GpuRegionSource,
  frame: Partial<LiveValues>,
  box: Rect,
  radius: number,
  inverse: QuickEditHomography,
  opacity: number,
  raster: (
    size: Size,
    draw: (context: CanvasRenderingContext2D) => void
  ) => Pick<GpuPreviewLayer, 'source' | 'cache'>
): GpuPreviewLayer[] {
  const area = liveSourceRect(frame, source, source.crop);
  if (!area || opacity <= 0 || box.width <= 0 || box.height <= 0) return [];
  const layers: GpuPreviewLayer[] = [];
  const amount = frame.shadow;
  if (amount) {
    const bounds = { x: box.x - 40, y: box.y - 40, width: box.width + 80, height: box.height + 80 };
    const scale = Math.min(1, 768 / Math.max(bounds.width, bounds.height));
    const size = {
      width: Math.ceil(bounds.width * scale),
      height: Math.ceil(bounds.height * scale),
    };
    const image = raster(size, (ctx) => {
      ctx.save();
      try {
        ctx.scale(size.width / bounds.width, size.height / bounds.height);
        shadow(ctx, { ...box, x: 40, y: 40 }, radius, amount);
      } finally {
        ctx.restore();
      }
    });
    layers.push({ ...image, rect: bounds, inverse, opacity });
  }
  const { source: video, imageFilters, orientation } = source.picture;
  // A soft edge can sample outside the box by half a destination pixel. Isolate the
  // requested UV range first. The outer pass can then sample only that region.
  if (source.crop || source.isolateSample) {
    const output = {
      width: Math.ceil(Math.min(source.width * area.width, box.width)),
      height: Math.ceil(Math.min(source.height * area.height, box.height)),
    };
    const local = { x: 0, y: 0, ...output };
    const inner: GpuPreviewLayer = {
      source: video,
      ...(imageFilters ? { imageFilters } : {}),
      ...(orientation ? { orientation } : {}),
      rect: uncropMediaSourceRect(local, area),
      inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    };
    layers.push({
      source: { kind: 'group', logical: output, output, layers: [inner] },
      rect: box,
      clip: { rect: box, radius },
      inverse,
      opacity,
      clampSourceEdges: ['left', 'top', 'right', 'bottom'],
    });
    return layers;
  }
  layers.push({
    source: video,
    ...(imageFilters ? { imageFilters } : {}),
    ...(orientation ? { orientation } : {}),
    rect: uncropMediaSourceRect(box, area),
    clip: { rect: box, radius },
    inverse,
    opacity,
  });
  return layers;
}
