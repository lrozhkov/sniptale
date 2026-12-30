import type { FabricImage, FabricObject } from 'fabric';
import { isEditorImageBlendMode } from '../../features/editor/document/image-composition';
import {
  resolveEditorSourceImageGlowBlur,
  type EditorImageSettings,
} from '../../features/editor/document/image-types';
import { hexToRgba } from '../document/model';
import { clearLayerMaskPreview, paintLayerMask } from './layer-mask';
import { traceCanvasRoundedRect } from './canvas-rounded-rect';
import { createObjectFactoryStrokeDashArray } from './stroke-dash';

type ImageStyleRuntimeObject = FabricObject & {
  sniptaleBrowserHeader?: { image: CanvasImageSource; displayHeight: number } | undefined;
  getElement?: () => CanvasImageSource;
  filters?: FabricImage['filters'];
  cropX?: number;
  cropY?: number;
  sniptaleJoinedPlane?: { key: readonly unknown[]; canvas: HTMLCanvasElement } | undefined;
  sniptaleImageBaseRender?: (ctx: CanvasRenderingContext2D) => void;
  sniptaleImageRenderAttached?: boolean;
  _render?: (ctx: CanvasRenderingContext2D) => void;
};

function getBrowserHeaderLocalHeight(object: ImageStyleRuntimeObject): number {
  const header = object.sniptaleBrowserHeader;
  return header ? header.displayHeight / Math.max(0.001, Math.abs(object.scaleY ?? 1)) : 0;
}

function releaseJoinedPlane(runtime: ImageStyleRuntimeObject) {
  if (!runtime.sniptaleJoinedPlane) return;
  runtime.sniptaleJoinedPlane.canvas.width = 0;
  runtime.sniptaleJoinedPlane = undefined;
}

export function invalidateImagePlane(object: FabricObject): void {
  releaseJoinedPlane(object as ImageStyleRuntimeObject);
  clearLayerMaskPreview(object);
  object.set('dirty', true);
}

export function attachBrowserHeaderToImage(
  object: FabricObject,
  image: CanvasImageSource | null,
  displayHeight: number
): void {
  const runtimeObject = object as ImageStyleRuntimeObject;
  runtimeObject.sniptaleBrowserHeader = image ? { image, displayHeight } : undefined;
  invalidateImagePlane(object);
}

export function copyBrowserHeader(source: FabricObject, target: FabricObject) {
  const header = (source as ImageStyleRuntimeObject).sniptaleBrowserHeader;
  if (header) attachBrowserHeaderToImage(target, header.image, header.displayHeight);
}

function renderImageFrame(
  object: ImageStyleRuntimeObject,
  ctx: CanvasRenderingContext2D,
  settings: EditorImageSettings
): void {
  if (settings.strokeWidth <= 0) {
    return;
  }

  const width = Math.max(1, Math.round(object.width ?? 1));
  const height = Math.max(1, Math.round(object.height ?? 1));
  const headerHeight = getBrowserHeaderLocalHeight(object);
  const strokeInset = settings.strokeWidth / 2;

  ctx.save();
  clearCanvasShadow(ctx);
  ctx.strokeStyle = hexToRgba(settings.strokeColor, settings.strokeOpacity);
  ctx.lineWidth = settings.strokeWidth;
  if (typeof ctx.setLineDash === 'function') {
    ctx.setLineDash(
      createObjectFactoryStrokeDashArray(settings.strokeStyle, settings.strokeWidth, {
        dashDotGapMultiplier: 1.4,
        longDashGapMultiplier: 1.6,
        longDashLengthMultiplier: 4,
      }) ?? []
    );
  }
  traceCanvasRoundedRect(ctx, {
    height: height + headerHeight + settings.strokeWidth,
    left: -width / 2 - strokeInset,
    radius: Math.max(0, settings.radius) + strokeInset,
    top: -height / 2 - headerHeight - strokeInset,
    width: width + settings.strokeWidth,
  });
  ctx.stroke();
  ctx.restore();
}

function clearCanvasShadow(ctx: CanvasRenderingContext2D): void {
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

function renderOuterSourceImageShadow(
  object: ImageStyleRuntimeObject,
  ctx: CanvasRenderingContext2D,
  settings: EditorImageSettings
): void {
  if (!object.shadow) return;
  const width = Math.max(1, Math.round(object.width ?? 1));
  const height = Math.max(1, Math.round(object.height ?? 1));
  const headerHeight = getBrowserHeaderLocalHeight(object);
  const radius = Math.min(Math.max(0, settings.radius), width / 2, height / 2);
  const margin = Math.max(
    256,
    resolveEditorSourceImageGlowBlur(settings, Math.min(width, height)) * 4 + settings.strokeWidth
  );

  ctx.save();
  ctx.beginPath();
  ctx.rect(
    -width / 2 - margin,
    -height / 2 - headerHeight - margin,
    width + margin * 2,
    height + headerHeight + margin * 2
  );
  ctx.roundRect(-width / 2, -height / 2 - headerHeight, width, height + headerHeight, radius);
  ctx.clip('evenodd');
  ctx.beginPath();
  ctx.roundRect(-width / 2, -height / 2 - headerHeight, width, height + headerHeight, radius);
  ctx.fillStyle = '#000000';
  ctx.fill();
  ctx.restore();
}

function renderClippedImageContent(
  object: ImageStyleRuntimeObject,
  ctx: CanvasRenderingContext2D,
  settings: EditorImageSettings
): void {
  const width = Math.max(1, Math.round(object.width ?? 1));
  const height = Math.max(1, Math.round(object.height ?? 1));
  const headerHeight = getBrowserHeaderLocalHeight(object);
  const radius = Math.min(Math.max(0, settings.radius), width / 2, height / 2);

  const renderContent = () => {
    const plane = getJoinedImagePlane(object, width, height, headerHeight);
    if (plane) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(-width / 2, -height / 2 - headerHeight, width, height + headerHeight);
      ctx.clip();
      ctx.drawImage(plane, -width / 2, -height / 2 - Math.ceil(headerHeight));
      ctx.restore();
    } else {
      if (object.sniptaleBrowserHeader) {
        ctx.drawImage(
          object.sniptaleBrowserHeader.image,
          -width / 2,
          -height / 2 - headerHeight,
          width,
          headerHeight
        );
      }
      object.sniptaleImageBaseRender?.(ctx);
    }
  };

  if (radius <= 0 || typeof ctx.clip !== 'function') {
    renderContent();
    return;
  }

  ctx.save();
  traceCanvasRoundedRect(ctx, {
    height: height + headerHeight,
    left: -width / 2,
    radius,
    top: -height / 2 - headerHeight,
    width,
  });
  ctx.clip();
  renderContent();
  ctx.restore();
}

/** Cache one source plane so fractional zoom samples across, rather than against, the internal join. */
function getJoinedImagePlane(
  object: ImageStyleRuntimeObject,
  width: number,
  height: number,
  headerHeight: number
) {
  const header = object.sniptaleBrowserHeader;
  const mask = object.sniptaleLayerMask?.enabled ? object.sniptaleLayerMask : undefined;
  if (!mask && (!header || headerHeight <= 0)) {
    releaseJoinedPlane(object);
    return null;
  }
  const key = [
    header?.image,
    mask,
    object.getElement?.(),
    object.filters,
    width,
    height,
    headerHeight,
    object.cropX,
    object.cropY,
  ];
  const cached = object.sniptaleJoinedPlane;
  if (cached && key.every((value, index) => value === cached.key[index])) return cached.canvas;
  releaseJoinedPlane(object);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.ceil(height + headerHeight);
  const context = canvas.getContext('2d');
  if (!context) {
    canvas.width = 0;
    if (mask) throw new Error('Masked image plane is unavailable');
    return null;
  }
  // SVG edges antialias, while the source bitmap edge snaps to a pixel row.
  // Align their shared boundary to an integer row, retaining the fractional top inset.
  const join = Math.ceil(headerHeight);
  try {
    context.save();
    context.translate(width / 2, join + height / 2);
    object.sniptaleImageBaseRender?.(context);
    context.restore();
    if (mask)
      paintLayerMask(
        context,
        mask,
        { x: object.cropX ?? 0, y: object.cropY ?? 0, width, height },
        join
      );
    if (header && headerHeight > 0)
      context.drawImage(header.image, 0, join - headerHeight, width, headerHeight);
  } catch (error) {
    canvas.width = 0;
    throw error;
  }
  object.sniptaleJoinedPlane = { key, canvas };
  return canvas;
}

function paintImage(
  target: ImageStyleRuntimeObject,
  ctx: CanvasRenderingContext2D,
  settings: EditorImageSettings
) {
  if (target.sniptaleType === 'source-image' && target.shadow) {
    renderOuterSourceImageShadow(target, ctx, settings);
    ctx.save();
    clearCanvasShadow(ctx);
    renderClippedImageContent(target, ctx, settings);
    renderImageFrame(target, ctx, settings);
    ctx.restore();
    return;
  }
  renderClippedImageContent(target, ctx, settings);
  renderImageFrame(target, ctx, settings);
}

/** Compose the styled layer in device pixels. Fabric already set the final blend and alpha. */
function paintIsolatedImage(
  target: ImageStyleRuntimeObject,
  ctx: CanvasRenderingContext2D,
  settings: EditorImageSettings
) {
  const { a, b, c, d, e, f } = ctx.getTransform();
  const w = target.width / 2 + settings.strokeWidth;
  const h = target.height / 2 + settings.strokeWidth + getBrowserHeaderLocalHeight(target);
  const pad = 2 + 3 * ctx.shadowBlur;
  const dx = Math.abs(a) * w + Math.abs(c) * h + pad + Math.abs(ctx.shadowOffsetX);
  const dy = Math.abs(b) * w + Math.abs(d) * h + pad + Math.abs(ctx.shadowOffsetY);
  const left = Math.max(0, Math.floor(e - dx));
  const top = Math.max(0, Math.floor(f - dy));
  const width = Math.min(ctx.canvas.width, Math.ceil(e + dx)) - left;
  const height = Math.min(ctx.canvas.height, Math.ceil(f + dy)) - top;
  if (width <= 0 || height <= 0) return;
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  const layer = surface.getContext('2d');
  if (!layer) throw new Error('Image layer context is unavailable');
  ctx.save();
  try {
    layer.setTransform(a, b, c, d, e - left, f - top);
    layer.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
    layer.shadowBlur = ctx.shadowBlur;
    layer.shadowColor = ctx.shadowColor;
    layer.shadowOffsetX = ctx.shadowOffsetX;
    layer.shadowOffsetY = ctx.shadowOffsetY;
    paintImage(target, layer, settings);
    ctx.resetTransform();
    clearCanvasShadow(ctx);
    ctx.drawImage(surface, left, top);
  } finally {
    ctx.restore();
    surface.width = 0;
  }
}

export function attachImageStyleRenderer(
  object: FabricObject,
  readSettings: (object: FabricObject) => EditorImageSettings
): void {
  const runtimeObject = object as ImageStyleRuntimeObject;
  if (runtimeObject.sniptaleImageRenderAttached || typeof runtimeObject._render !== 'function') {
    return;
  }

  runtimeObject.sniptaleImageBaseRender = runtimeObject._render.bind(runtimeObject);
  runtimeObject._render = function renderImageStyleObject(ctx: CanvasRenderingContext2D) {
    const target = this as ImageStyleRuntimeObject;
    const settings = readSettings(target);
    if (
      (target.sniptaleType === 'image' || target.sniptaleType === 'source-image') &&
      target.sniptaleRole !== 'background' &&
      (target.shadow || settings.strokeWidth > 0 || target.sniptaleBrowserHeader) &&
      isEditorImageBlendMode(ctx.globalCompositeOperation) &&
      (ctx.globalCompositeOperation !== 'source-over' || ctx.globalAlpha !== 1)
    )
      paintIsolatedImage(target, ctx, settings);
    else paintImage(target, ctx, settings);
  };
  runtimeObject.sniptaleImageRenderAttached = true;
}
