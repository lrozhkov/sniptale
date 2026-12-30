import { Canvas2dFilterBackend, getFilterBackend, util, type FabricImage } from 'fabric';
import {
  isSharedSourceFilter,
  type EditorRasterEffect,
} from '../../../features/editor/document/effects';
import { isListFilter } from './registry';
import { createEditorRasterFilter } from './filter-catalog';
import type { LayerMask } from '../../../features/editor/document/layer-mask';
import { paintLayerMask, visitLayerMaskCoverage } from '../../objects/layer-mask';
import { RasterComputeError } from '../../raster-editing/compute';
import type { EditorRasterMetadata } from '../../../features/editor/document/raster-state';

export interface ApplyLayerMask {
  mask: LayerMask;
  admit: (image: FabricImage, metadata: EditorRasterMetadata, source: string) => boolean;
}

/** The accepted source has its visibility edits, but no frame, layer opacity or blend. */
export function applyMaskToSource(
  image: FabricImage,
  context: CanvasRenderingContext2D,
  mask: LayerMask
) {
  if (
    image.sniptaleLayerMask !== mask ||
    !mask.enabled ||
    image.sniptaleEffects?.some((effect) => effect.enabled)
  )
    throw new RasterComputeError('cancelled');
  const { width, height } = context.canvas;
  paintLayerMask(context, mask, { x: 0, y: 0, width, height }, 0);
}

/** Add the two complementary premultiplied planes. Keeping them on canvas avoids
 * unpremultiplying and rounding semi-transparent pixels at both endpoints. */
function blendFilterCoverage(
  base: CanvasRenderingContext2D,
  full: HTMLCanvasElement,
  mask: LayerMask
) {
  const { width, height } = full;
  const tile = util.createCanvasElement();
  try {
    visitLayerMaskCoverage(mask, { x: 0, y: 0, width, height }, (coverage, inset, x, y, w, h) => {
      tile.width = w;
      tile.height = h;
      const filtered = tile.getContext('2d');
      if (!filtered) throw new RasterComputeError('compute-failed');
      filtered.drawImage(full, x, y, w, h, 0, 0, w, h);
      filtered.globalCompositeOperation = mask.inverted ? 'destination-out' : 'destination-in';
      filtered.drawImage(coverage.canvas, inset, inset, w, h, 0, 0, w, h);
      base.save();
      try {
        base.beginPath();
        base.rect(x, y, w, h);
        base.clip();
        base.globalCompositeOperation = mask.inverted ? 'destination-in' : 'destination-out';
        base.drawImage(coverage.canvas, inset, inset, w, h, x, y, w, h);
        base.globalCompositeOperation = 'lighter';
        base.drawImage(tile, x, y);
      } finally {
        base.restore();
      }
    });
  } finally {
    tile.width = 0;
  }
}

/** Fabric retains the unmasked stack in _filteredEl. Only rebuild the adjustment plane on mask edits. */
export function maskedFilterOutput(
  image: FabricImage,
  effects: readonly EditorRasterEffect[],
  full: HTMLCanvasElement,
  mask: LayerMask | undefined
) {
  if (!mask?.enabled || !effects.some((effect) => effect.enabled && isListFilter(effect)))
    return full;
  const { width, height } = full;
  const canvas = util.createCanvasElement();
  canvas.width = width;
  canvas.height = height;
  const destination = canvas.getContext('2d');
  if (!destination) throw new RasterComputeError('compute-failed');
  const adjustments = effects.flatMap((effect) => {
    if (!effect.enabled || isListFilter(effect) || isSharedSourceFilter(effect)) return [];
    const filter = createEditorRasterFilter(effect);
    return filter && !filter.isNeutralState() ? [filter] : [];
  });
  if (adjustments.length) {
    const backend = effects.some((effect) => effect.enabled && isSharedSourceFilter(effect))
      ? new Canvas2dFilterBackend()
      : getFilterBackend();
    if (!backend.applyFilters(adjustments, image._originalElement, width, height, canvas))
      throw new RasterComputeError('compute-failed');
  } else destination.drawImage(image._originalElement, 0, 0, width, height);
  blendFilterCoverage(destination, full, mask);
  return canvas;
}
