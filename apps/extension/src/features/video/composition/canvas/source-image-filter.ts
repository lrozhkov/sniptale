import { prepareSourceImageFilterReadback } from '../../../image-filters/reference';
import {
  SourceImageFilterError,
  type SourceImageFilterSize,
} from '../../../image-filters/contract';
import type { RenderCanvasLease, RenderResources } from './render-resources';

type SourceImageFilterCanvasArgs = {
  stack: unknown;
  logical: SourceImageFilterSize;
  projectTime?: number | undefined;
  raster: SourceImageFilterSize;
  paint(context: CanvasRenderingContext2D, size: SourceImageFilterSize): void;
  resources?: RenderResources | undefined;
  ownerDocument?: Document | null | undefined;
};

/** Canvas fallback. The caller releases this filtered source after the last dependent draw. */
export function acquireSourceImageFilterCanvas(
  args: SourceImageFilterCanvasArgs
): Pick<RenderCanvasLease, 'canvas' | 'release'> {
  const { width, height } = args.raster;
  const readback = prepareSourceImageFilterReadback(
    args.stack,
    args.raster,
    args.logical,
    args.projectTime ?? 0
  );
  const reservation = args.resources?.bytes('source-image-filter-working', readback.bytes);
  let lease: RenderCanvasLease | undefined;
  try {
    if (args.resources)
      lease = args.resources.canvas(
        'source-image-filter',
        { width, height },
        { alpha: true, colorSpace: 'srgb', willReadFrequently: true }
      );
    else {
      const owner = args.ownerDocument ?? (typeof document === 'undefined' ? null : document);
      if (!owner) throw new SourceImageFilterError();
      const canvas = owner.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', {
        alpha: true,
        colorSpace: 'srgb',
        willReadFrequently: true,
      });
      if (!context) {
        canvas.width = canvas.height = 0;
        throw new SourceImageFilterError();
      }
      lease = {
        canvas,
        context,
        release() {
          canvas.width = canvas.height = 0;
        },
      };
    }
    const { context } = lease;
    context.reset?.();
    context.save();
    try {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalAlpha = 1;
      context.globalCompositeOperation = 'source-over';
      context.filter = 'none';
      context.clearRect(0, 0, width, height);
      args.paint(context, { width, height });
    } finally {
      context.restore();
    }
    const input = context.getImageData(0, 0, width, height);
    input.data.set(readback.apply(input.data));
    context.putImageData(input, 0, 0);
    return lease;
  } catch (error) {
    lease?.release();
    throw error;
  } finally {
    reservation?.release();
  }
}

/** Release the temporary source immediately after a synchronous consumer returns. */
export function withSourceImageFilterCanvas(
  args: SourceImageFilterCanvasArgs,
  consume: (canvas: HTMLCanvasElement) => void
): void {
  const lease = acquireSourceImageFilterCanvas(args);
  try {
    consume(lease.canvas);
  } finally {
    lease.release();
  }
}
