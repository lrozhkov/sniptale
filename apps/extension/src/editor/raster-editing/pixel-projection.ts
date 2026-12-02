import { FabricImage, util } from 'fabric';
import type { EditorRasterEffect } from '../../features/editor/document/effects';
import { prepareEditorRasterEffects } from '../controller/layer-effects/raster-effects';
import { composeRasterPixels, type RasterPixelData } from './pixels';

const rasterPixelSources = new WeakMap<FabricImage['_originalElement'], string>();
const rasterPixelImages = new WeakSet<FabricImage>();

/** Reuse the canonical source when Fabric serializes a canvas-backed projection. */
export function setRasterPixelSource(image: FabricImage, src: string) {
  rasterPixelSources.set(image._originalElement, src);
  if (rasterPixelImages.has(image)) return;
  rasterPixelImages.add(image);
  const getSrc = image.getSrc;
  image.getSrc = function (filtered) {
    const source = rasterPixelSources.get(filtered ? this.getElement() : this._originalElement);
    return source ?? getSrc.call(this, filtered);
  };
}
/** Project accepted pixels without a PNG round trip. The retained metadata stays with its owner. */
export async function prepareRasterPixelSource(
  pixels: RasterPixelData,
  effects: readonly EditorRasterEffect[],
  signal?: AbortSignal
): Promise<FabricImage> {
  signal?.throwIfAborted();
  const element = util.createCanvasElement();
  element.width = pixels.width;
  element.height = pixels.height;
  const context = element.getContext('2d');
  if (!context) throw new Error('Raster pixel context is unavailable');
  const imageData = context.createImageData(pixels.width, pixels.height);
  imageData.data.set(
    pixels.visibility === null && pixels.key === null ? pixels.color : composeRasterPixels(pixels)
  );
  context.putImageData(imageData, 0, 0);
  const image = new FabricImage(element);
  try {
    await prepareEditorRasterEffects(image, effects, signal);
    signal?.throwIfAborted();
    return image;
  } catch (error) {
    image.dispose();
    throw error;
  }
}
