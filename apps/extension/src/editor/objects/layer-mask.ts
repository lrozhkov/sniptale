import type { FabricImage, FabricObject } from 'fabric';
import {
  layerMaskBoundary,
  type LayerMask,
  type PixelMaskBitmap,
  type PixelLayerMask,
} from '../../features/editor/document/layer-mask';
import { assertRasterSize, type PixelBounds } from '../document/model/raster-geometry';

// The immutable bitmap, not its URL or layer ID, owns this disposable projection.
const surfaces = new WeakMap<PixelMaskBitmap, { surface: HTMLCanvasElement; bytes: Uint8Array }>();

export function pixelMaskProjection(bitmap: PixelMaskBitmap) {
  const projection = surfaces.get(bitmap);
  if (!projection) throw new Error('Layer mask pixels are unavailable');
  return projection;
}

/** Populate the native mask once, then update only dirty rectangles of a private gesture. */
export function projectPixelMask(bitmap: PixelMaskBitmap, bytes: Uint8Array, dirty?: PixelBounds) {
  if (bytes.length !== assertRasterSize(bitmap)) throw new RangeError('Invalid mask dimensions');
  const surface = dirty ? pixelMaskProjection(bitmap).surface : document.createElement('canvas');
  if (!dirty) {
    surface.width = bitmap.width;
    surface.height = bitmap.height;
  }
  const ctx = surface.getContext('2d');
  if (!ctx) throw new Error('Layer mask surface is unavailable');
  const { x, y, width, height } = dirty ?? {
    x: 0,
    y: 0,
    width: bitmap.width,
    height: bitmap.height,
  };
  const lineCount = Math.min(height, 256);
  const buffer = ctx.createImageData(width, lineCount);
  buffer.data.fill(255);
  for (let row = 0; row < height; row += lineCount) {
    const lines = Math.min(lineCount, height - row);
    for (let i = 0; i < lines; i++) {
      const offset = (row + i + y) * bitmap.width + x;
      for (let j = 0; j < width; j++) buffer.data[4 * (i * width + j) + 3] = bytes[offset + j]!;
    }
    ctx.putImageData(buffer, x, y + row, 0, 0, width, lines);
  }
  surfaces.set(bitmap, { surface, bytes });
}

function drawPixelMask(ctx: CanvasRenderingContext2D, mask: PixelLayerMask, x: number, y: number) {
  ctx.save();
  try {
    ctx.translate(x, y);
    ctx.transform(...mask.shape.matrix);
    ctx.drawImage(pixelMaskProjection(mask.shape.bitmap).surface, 0, 0);
  } finally {
    ctx.restore();
  }
}

/** Rasterize the final contour in native pixels with enough space for the blur outside each tile. */
export function visitLayerMaskCoverage(
  mask: LayerMask,
  bounds: PixelBounds,
  visit: (
    ctx: CanvasRenderingContext2D,
    inset: number,
    x: number,
    y: number,
    width: number,
    height: number
  ) => void
) {
  assertRasterSize(bounds);
  const rings = mask.kind === 'vector' ? layerMaskBoundary(mask.shape) : [];
  if (!rings || (mask.kind === 'vector' && !rings.length))
    throw new Error('Invalid layer mask geometry');
  const inset = mask.feather ? Math.ceil(3 * mask.feather) + 1 : 0;
  const tile = 2048;
  const surface = document.createElement('canvas');
  surface.width = Math.min(tile, bounds.width) + 2 * inset;
  surface.height = Math.min(tile, bounds.height) + 2 * inset;
  try {
    const ctx = surface.getContext('2d');
    if (!ctx) throw new Error('Mask coverage is unavailable');
    if (mask.feather) {
      if (!('filter' in ctx)) throw new Error('Layer mask blur is unavailable');
      ctx.filter = 'blur(' + mask.feather + 'px)';
    }
    ctx.fillStyle = '#fff';
    for (let y = 0; y < bounds.height; y += tile)
      for (let x = 0; x < bounds.width; x += tile) {
        ctx.clearRect(0, 0, surface.width, surface.height);
        if (mask.kind === 'pixel')
          drawPixelMask(ctx, mask, inset - bounds.x - x, inset - bounds.y - y);
        else {
          ctx.beginPath();
          for (const ring of rings) {
            ring.forEach((point, index) => {
              const px = point.x + inset - bounds.x - x;
              const py = point.y + inset - bounds.y - y;
              if (!index) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            });
            ctx.closePath();
          }
          ctx.fill('evenodd');
        }
        visit(
          ctx,
          inset,
          x,
          y,
          Math.min(tile, bounds.width - x),
          Math.min(tile, bounds.height - y)
        );
      }
  } finally {
    surface.width = 0;
  }
}

/** Only an isolated image plane can be passed here, before the header or scene decorations. */
export function paintLayerMask(
  content: CanvasRenderingContext2D,
  mask: LayerMask,
  bounds: PixelBounds,
  top: number
) {
  if (!mask.enabled) return;
  visitLayerMaskCoverage(mask, bounds, (coverage, inset, x, y, w, h) => {
    content.save();
    try {
      content.beginPath();
      content.rect(x, top + y, w, h);
      content.clip();
      content.globalCompositeOperation = mask.inverted ? 'destination-out' : 'destination-in';
      content.drawImage(coverage.canvas, inset, inset, w, h, x, top + y, w, h);
    } finally {
      content.restore();
    }
  });
}

/** Read the same coverage for baking or copying. No image content enters the mask surface. */
export function readLayerMaskAlpha(mask: LayerMask, bounds: PixelBounds) {
  const values = new Uint8Array(assertRasterSize(bounds));
  if (!mask.enabled) return values.fill(255);
  visitLayerMaskCoverage(mask, bounds, (ctx, inset, x, y, w, h) => {
    const data = ctx.getImageData(inset, inset, w, h).data;
    for (let row = 0; row < h; row++)
      for (let col = 0; col < w; col++) {
        const alpha = data[4 * (row * w + col) + 3]!;
        values[(row + y) * bounds.width + col + x] = mask.inverted ? 255 - alpha : alpha;
      }
  });
  return values;
}

const previews = new WeakMap<
  FabricObject,
  { inputs: unknown[]; content: string | null; mask: string | null }
>();

/** A live layer can outlast the bitmap that was used to draw its thumbnails. */
export function clearLayerMaskPreview(image: FabricObject) {
  previews.delete(image);
}

/** Supply small accepted thumbnails only. A blocked canvas can still show the layer controls. */
export function layerMaskPreviews(image: FabricImage, mask: LayerMask) {
  const { width, height, cropX, cropY } = image;
  const inputs = [image.getElement(), image.filters, width, height, cropX, cropY, mask];
  const known = previews.get(image);
  if (known && inputs.every((v, i) => known.inputs[i] === v)) return known;
  const next: { inputs: unknown[]; content: string | null; mask: string | null } = {
    inputs,
    content: null,
    mask: null,
  };
  const thumbnail = document.createElement('canvas');
  thumbnail.width = thumbnail.height = 32;
  try {
    const ctx = thumbnail.getContext('2d');
    if (ctx && width > 0 && height > 0) {
      const scale = Math.min(32 / width, 32 / height);
      ctx.translate((32 - width * scale) / 2, (32 - height * scale) / 2);
      ctx.scale(scale, scale);
      ctx.drawImage(image.getElement(), cropX, cropY, width, height, 0, 0, width, height);
      next.content = thumbnail.toDataURL();
      ctx.fillStyle = mask.inverted ? '#fff' : '#000';
      ctx.fillRect(0, 0, width, height);
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.clip();
      if (mask.feather) ctx.filter = 'blur(' + mask.feather * scale + 'px)';
      if (mask.kind === 'pixel') {
        if (mask.inverted) ctx.globalCompositeOperation = 'difference';
        drawPixelMask(ctx, mask, -cropX, -cropY);
      } else {
        ctx.fillStyle = mask.inverted ? '#000' : '#fff';
        ctx.beginPath();
        for (const ring of layerMaskBoundary(mask.shape) ?? []) {
          ring.forEach(({ x, y }, i) =>
            i ? ctx.lineTo(x - cropX, y - cropY) : ctx.moveTo(x - cropX, y - cropY)
          );
          ctx.closePath();
        }
        ctx.fill('evenodd');
      }
      next.mask = thumbnail.toDataURL();
    }
  } catch {
    next.content = null;
    next.mask = null;
  } finally {
    thumbnail.width = 0;
  }
  previews.set(image, next);
  return next;
}
