import type { VideoProjectShapeClip } from '../../project/types/index';
import { drawRoundedRectPath } from './shared';

export function drawShapeCompositionLayer(
  context: CanvasRenderingContext2D,
  clip: VideoProjectShapeClip,
  x: number,
  y: number,
  width: number,
  height: number,
  loadedImages: Record<string, HTMLImageElement> = {}
): void {
  drawShapeBody(context, clip, x, y, width, height, true);
  drawShapeEmbeddedAsset(context, clip, x, y, width, height, loadedImages);
}

type ShapeBody = Pick<VideoProjectShapeClip, 'shapeType' | 'style'> & {
  rectangle?: { headSize?: number };
};

export function drawShapeBody(
  context: CanvasRenderingContext2D,
  clip: ShapeBody,
  x: number,
  y: number,
  width: number,
  height: number,
  outline: boolean
) {
  if (clip.shapeType === 'LINE' || clip.shapeType === 'ARROW') {
    drawConnectorShapeCompositionLayer(context, clip, x, y, width, height);
    return;
  }

  context.beginPath();
  if (clip.shapeType === 'ELLIPSE') {
    context.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
  } else {
    drawRoundedRectPath(context, x, y, width, height, clip.style.borderRadius);
  }

  context.fillStyle = clip.style.fillColor;
  context.fill();
  if (outline) {
    context.lineWidth = clip.style.strokeWidth;
    context.strokeStyle = clip.style.strokeColor;
    context.stroke();
  }
}

function drawShapeEmbeddedAsset(
  context: CanvasRenderingContext2D,
  clip: VideoProjectShapeClip,
  x: number,
  y: number,
  width: number,
  height: number,
  loadedImages: Record<string, HTMLImageElement>
): void {
  const embeddedAsset = clip.embeddedAsset;
  const image = embeddedAsset ? loadedImages[embeddedAsset.assetId] : null;
  if (!embeddedAsset || !image) {
    return;
  }

  const scaleX = width / Math.max(1, clip.transform.width);
  const scaleY = height / Math.max(1, clip.transform.height);
  const placement = embeddedAsset.placement;

  context.save();
  context.globalAlpha *= embeddedAsset.opacity ?? 1;
  context.drawImage(
    image,
    x + placement.x * scaleX,
    y + placement.y * scaleY,
    placement.width * scaleX,
    placement.height * scaleY
  );
  context.restore();
}

export function arrowHeadSize(strokeWidth: number) {
  return Math.max(10, strokeWidth * 3);
}

function drawConnectorShapeCompositionLayer(
  context: CanvasRenderingContext2D,
  clip: ShapeBody,
  x: number,
  y: number,
  width: number,
  height: number
): void {
  const strokeWidth = Math.max(1, clip.style.strokeWidth);
  const centerY = y + height / 2;
  context.beginPath();
  if (clip.shapeType !== 'ARROW') {
    context.lineCap = 'round';
    context.lineWidth = strokeWidth;
    context.strokeStyle = clip.style.strokeColor;
    context.moveTo(x, centerY);
    context.lineTo(x + width, centerY);
    context.stroke();
    return;
  }

  // Both subpaths wind clockwise. A single nonzero fill applies alpha once, even
  // where the round cap overlaps the head or the shaft shrinks to a dot.
  const size = clip.rectangle?.headSize ?? arrowHeadSize(strokeWidth);
  const tip = x + width;
  const end = Math.max(x, tip - size * 0.65);
  const radius = strokeWidth / 2;
  context.fillStyle = clip.style.strokeColor;
  context.moveTo(x, centerY - radius);
  context.arc(end, centerY, radius, -Math.PI / 2, Math.PI / 2);
  context.arc(x, centerY, radius, Math.PI / 2, 1.5 * Math.PI);
  context.closePath();
  context.moveTo(tip, centerY);
  context.lineTo(tip - size, centerY + size / 2);
  context.lineTo(tip - size, centerY - size / 2);
  context.closePath();
  context.fill();
}
