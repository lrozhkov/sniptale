import { FabricImage, Pattern, Rect, type FabricObject, type TMat2D } from 'fabric';

import type { EditorFrameSettings } from '../../../features/editor/document/types';
import { setRasterPixelSource } from '../../raster-editing/pixel-projection';
import { isTransparentColor } from '../../document/model';
import {
  createBackgroundGradient,
  getBackgroundImageLayout,
  loadBackgroundImageElement,
  type BackgroundCanvasSize,
} from './geometry';
import {
  createAdvancedBackgroundImage,
  rasterizeBlurredBackground,
  resolveBackgroundRasterSize,
} from './raster';

function createSolidBackground(
  size: BackgroundCanvasSize,
  frame: EditorFrameSettings,
  preview = false
): FabricObject | null {
  if (frame.backgroundMode === 'color' && isTransparentColor(frame.backgroundColor)) {
    return null;
  }

  if (frame.backgroundMode === 'gradient') {
    const raster = createAdvancedBackgroundImage(size, frame, preview);
    if (raster) return raster;
  }

  return new Rect({
    fill:
      frame.backgroundMode === 'gradient'
        ? createBackgroundGradient(size, frame)
        : frame.backgroundColor,
    height: size.height,
    left: 0,
    originX: 'left',
    originY: 'top',
    strokeWidth: 0,
    top: 0,
    width: size.width,
  });
}

function createTiledImageBackground(
  size: BackgroundCanvasSize,
  source: HTMLImageElement | HTMLCanvasElement,
  retainedSource?: string,
  patternTransform?: TMat2D
): FabricObject {
  const pattern = new Pattern({
    source,
    repeat: 'repeat',
    ...(patternTransform ? { patternTransform } : {}),
  });
  if (retainedSource !== undefined) pattern.sourceToString = () => retainedSource;
  return new Rect({
    fill: pattern,
    height: size.height,
    left: 0,
    originX: 'left',
    originY: 'top',
    strokeWidth: 0,
    top: 0,
    width: size.width,
  });
}

async function createImageBackground(
  size: BackgroundCanvasSize,
  frame: EditorFrameSettings,
  patternTransform?: TMat2D,
  bitmap?: HTMLCanvasElement
) {
  if (!frame.backgroundImageData) {
    return null;
  }

  if (frame.backgroundImageFit === 'tile') {
    const element = bitmap ?? (await loadBackgroundImageElement(frame.backgroundImageData));
    return createTiledImageBackground(
      size,
      element,
      bitmap ? frame.backgroundImageData : undefined,
      patternTransform
    );
  }

  const image = bitmap
    ? new FabricImage(bitmap)
    : await FabricImage.fromURL(frame.backgroundImageData);
  if (bitmap) setRasterPixelSource(image, frame.backgroundImageData);
  image.set({
    ...getBackgroundImageLayout(frame.backgroundImageFit, size, image),
    originX: 'left',
    originY: 'top',
    strokeWidth: 0,
  });
  return image;
}

export async function createBackgroundLayer(
  size: BackgroundCanvasSize,
  frame: EditorFrameSettings,
  preview = false,
  bitmap?: HTMLCanvasElement
) {
  if (size.width <= 0 || size.height <= 0) {
    return null;
  }

  if (frame.backgroundBlurAmount === 0) {
    return frame.backgroundMode === 'image'
      ? createImageBackground(size, frame, undefined, bitmap)
      : createSolidBackground(size, frame, preview);
  }

  const rasterSize = resolveBackgroundRasterSize(size, preview);
  const finalRasterSize =
    preview && frame.backgroundImageFit === 'tile' ? resolveBackgroundRasterSize(size) : rasterSize;
  const tileTransform: TMat2D | undefined =
    preview && frame.backgroundImageFit === 'tile'
      ? [
          rasterSize.width / finalRasterSize.width,
          0,
          0,
          rasterSize.height / finalRasterSize.height,
          0,
          0,
        ]
      : undefined;
  const source =
    frame.backgroundMode === 'image'
      ? await createImageBackground(rasterSize, frame, tileTransform, bitmap)
      : createSolidBackground(rasterSize, frame, preview);
  if (!source) return null;
  return rasterizeBlurredBackground({
    amount: frame.backgroundBlurAmount,
    object: source,
    rasterSize,
    targetSize: size,
    ...(frame.backgroundMode === 'image' && frame.backgroundImageData
      ? { retainedSource: frame.backgroundImageData }
      : {}),
  });
}
