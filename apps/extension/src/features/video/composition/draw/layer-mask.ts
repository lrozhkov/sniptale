import { rectangleTransform } from '../../project/motion/rectangle';
import type { ReviewGraphic } from '../../review/annotation-effects/types';
import type { LayerStyle } from '../../review/annotation-effects/layer-style';

export type Matte = Extract<ReviewGraphic, { kind: string }>;
type Size = { width: number; height: number };
export function layerSource(style: LayerStyle | undefined) {
  return style?.mask?.sourceId ?? style?.combine?.sourceId;
}

export function paintMatte(
  ctx: CanvasRenderingContext2D,
  source: Matte | undefined,
  plane: Size,
  size: Size,
  fill = '#fff',
  feather = 0
) {
  if (!source) return;
  const box = rectangleTransform(source.frame, plane);
  const { width, height } = box;
  ctx.save();
  try {
    ctx.scale(size.width / plane.width, size.height / plane.height);
    ctx.translate(box.x + width / 2, box.y + height / 2);
    ctx.rotate((box.rotation * Math.PI) / 180);
    if (feather) ctx.filter = 'blur(' + (feather * size.width) / plane.width + 'px)';
    ctx.fillStyle = fill;
    ctx.beginPath();
    if (source.kind === 'ellipse') ctx.ellipse(0, 0, width / 2, height / 2, 0, 0, 2 * Math.PI);
    else ctx.roundRect(-width / 2, -height / 2, width, height, source.frame.radius);
    ctx.fill();
  } finally {
    ctx.restore();
  }
}

export function paintCombination(
  ctx: CanvasRenderingContext2D,
  base: Matte,
  source: Matte | undefined,
  plane: Size,
  size: Size
) {
  const operation = base.layerStyle?.combine?.operation;
  if (!operation || (!source && operation === 'intersect')) return;
  ctx.save();
  try {
    paintMatte(ctx, base, plane, size);
    if (source) {
      ctx.globalCompositeOperation = (
        {
          union: 'source-over',
          subtract: 'destination-out',
          intersect: 'destination-in',
          xor: 'xor',
        } as const
      )[operation];
      paintMatte(ctx, source, plane, size);
    }
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = base.frame.fill;
    ctx.globalAlpha = base.frame.opacity;
    ctx.fillRect(0, 0, size.width, size.height);
  } finally {
    ctx.restore();
  }
}

/** Isolate destination-in/out so a mask cannot clear the video underneath. */
export function drawStyledLayer(
  ctx: CanvasRenderingContext2D,
  resources: import('../canvas/render-resources').RenderResources | undefined,
  style: LayerStyle | undefined,
  matte: Matte | undefined,
  plane: Size,
  size: Size,
  draw: (context: CanvasRenderingContext2D) => void,
  base?: Matte
) {
  if (!style) {
    draw(ctx);
    return;
  }
  ctx.save();
  try {
    if (style.blend) ctx.globalCompositeOperation = style.blend;
    if (!style.mask && !style.combine) {
      draw(ctx);
      return;
    }
    if (!matte && style.mask) {
      if (style.mask.inverted) draw(ctx);
      return;
    }
    const lease = resources?.canvas('review-layer-style', size, { alpha: true });
    try {
      const temp = lease?.canvas ?? document.createElement('canvas');
      if (!lease) {
        temp.width = size.width;
        temp.height = size.height;
      }
      const isolated = lease?.context ?? temp.getContext('2d');
      if (!isolated) throw new Error('Layer surface unavailable');
      if (style.combine && base) paintCombination(isolated, base, matte, plane, size);
      else {
        draw(isolated);
        if (style.mask) {
          isolated.globalCompositeOperation = style.mask.inverted
            ? 'destination-out'
            : 'destination-in';
          paintMatte(isolated, matte, plane, size, '#fff', style.mask.feather);
        }
      }
      ctx.drawImage(temp, 0, 0);
    } finally {
      lease?.release();
    }
  } finally {
    ctx.restore();
  }
}

/** Round outwards in backing pixels and keep a transparent texel for linear filtering. */
export function figureBounds(shape: Matte, matte: Matte | undefined, backing: Size) {
  const full = { x: 0, y: 0, ...backing };
  if (shape.kind === 'arrow' || shape.kind === 'line') return full;
  const operation = shape.layerStyle?.combine?.operation;
  const figures =
    matte && (operation === 'union' || operation === 'xor') ? [shape, matte] : [shape];
  let x = backing.width,
    y = backing.height,
    right = 0,
    bottom = 0;
  for (const { frame } of figures) {
    const angle = (frame.rotation * Math.PI) / 180;
    const c = Math.abs(Math.cos(angle)),
      s = Math.abs(Math.sin(angle));
    const width = frame.width * backing.width,
      height = frame.height * backing.height;
    const cx = frame.x * backing.width + width / 2,
      cy = frame.y * backing.height + height / 2;
    const dx = (c * width + s * height) / 2 + 2,
      dy = (s * width + c * height) / 2 + 2;
    x = Math.min(x, Math.max(0, Math.floor(cx - dx)));
    y = Math.min(y, Math.max(0, Math.floor(cy - dy)));
    right = Math.max(right, Math.min(backing.width, Math.ceil(cx + dx)));
    bottom = Math.max(bottom, Math.min(backing.height, Math.ceil(cy + dy)));
  }
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : full;
}
