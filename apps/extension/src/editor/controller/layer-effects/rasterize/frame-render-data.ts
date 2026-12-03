import type { Canvas, FabricObject } from 'fabric';
import { rasterizeFrameAnnotations } from '../../../../composition/frame-annotation-raster-client';
import { setFrameHiddenDuringCapture } from '../../../../features/highlighter/frame-annotation/capture-visibility';
import { resolveFrameSurface } from '../../../../features/highlighter/frame-surface';
import { createRuntimeMessagingTransport } from '../../../../platform/runtime-messaging';
import { readFrameAnnotationSnapshot } from '../../../frame-annotation/proxy';
import { resolveFrameRasterBounds } from './frame-raster-bounds';
import type { RasterizedEditorRenderData } from './render-data';

function transparentPixel(document: Document): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not encode transparent frame backdrop'));
    }, 'image/png');
  });
}

function findPaintedBounds(context: CanvasRenderingContext2D) {
  const { width, height } = context.canvas;
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  // Read strips so trimming a large projection does not add another full-size pixel buffer.
  for (let firstY = 0; firstY < height; firstY += 128) {
    const rows = Math.min(128, height - firstY);
    const { data } = context.getImageData(0, firstY, width, rows);
    for (let row = 0; row < rows; row++) {
      for (let x = 0; x < width; x++) {
        if (!data[(row * width + x) * 4 + 3]) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, firstY + row);
        bottom = Math.max(bottom, firstY + row);
      }
    }
  }
  return right < left ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** Render the visible frame decoration through the same owner used by document export. */
export async function renderFrameAnnotationForRasterLayer(
  canvas: Canvas,
  object: FabricObject,
  isCurrent: () => boolean
): Promise<RasterizedEditorRenderData | null> {
  if (object.visible === false) return null;
  const frame = readFrameAnnotationSnapshot(object);
  if (!frame) return null;
  const document = canvas.getElement().ownerDocument;
  const renderBounds = resolveFrameRasterBounds(canvas, frame);
  if (!renderBounds) return null;
  const { width, height } = renderBounds;
  const { decorationVisible } = resolveFrameSurface(frame);
  const appearance =
    frame.annotationKind || !frame.borderSettings
      ? frame
      : setFrameHiddenDuringCapture(frame, !decorationVisible);
  const snapshot = {
    ...frame,
    ...appearance,
    // A neutral focus keeps the original unbordered geometry for connectors and badges.
    ...(decorationVisible || frame.annotationKind
      ? { effectMode: 'border' as const }
      : {
          effectMode: 'focus' as const,
          focusSettings: { opacity: 0, blurAmount: 0, showBorder: false },
        }),
    x: frame.x - renderBounds.left,
    y: frame.y - renderBounds.top,
  };
  const baseImage = await transparentPixel(document);
  if (!isCurrent()) return null;
  const output = await rasterizeFrameAnnotations({
    transport: createRuntimeMessagingTransport(),
    input: { baseImage, width, height, snapshots: [snapshot] },
    isCurrent,
  });
  if (!isCurrent()) return null;
  const bitmap = await createImageBitmap(output.blob);
  const surface = document.createElement('canvas');
  const cropped = document.createElement('canvas');
  try {
    surface.width = bitmap.width;
    surface.height = bitmap.height;
    const context = surface.getContext('2d', { willReadFrequently: true });
    if (!context || !isCurrent()) return null;
    context.drawImage(bitmap, 0, 0);
    const bounds = findPaintedBounds(context);
    if (!bounds) return null;
    const scale = { x: width / bitmap.width, y: height / bitmap.height };
    cropped.width = bounds.width;
    cropped.height = bounds.height;
    const cropContext = cropped.getContext('2d');
    if (!cropContext) return null;
    cropContext.drawImage(
      surface,
      bounds.left,
      bounds.top,
      bounds.width,
      bounds.height,
      0,
      0,
      bounds.width,
      bounds.height
    );
    return {
      bounds: {
        left: renderBounds.left + bounds.left * scale.x,
        top: renderBounds.top + bounds.top * scale.y,
        width: bounds.width * scale.x,
        height: bounds.height * scale.y,
      },
      dataUrl: cropped.toDataURL('image/png'),
      scale,
    };
  } finally {
    bitmap.close();
    surface.width = 0;
    cropped.width = 0;
  }
}
