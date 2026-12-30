import { labelAperture } from '../../features/video/project/motion/live-region';
import { arrowHeadSize } from '../../features/video/composition/draw/shape';
import { drawReviewGraphic } from '../../features/video/composition/draw/annotation-graphics';
import type { GpuPreviewLayer } from '../../features/video/composition/canvas/gpu-preview';
import { legacyReviewTextAppearance } from '../../features/video/review/annotation-effects/text-appearance';
import {
  reviewTextMotionCenter,
  reviewTextRevealUnit,
  sampleReviewAnnotationText,
  sampleReviewTextReveal,
} from '../../features/video/review/annotation-effects/text-animation';
import type {
  ReviewGraphic,
  ReviewAnnotationTextClip,
} from '../../features/video/review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import {
  prepareReviewAnnotationTextLayout,
  reviewAnnotationTextSelectionBounds,
} from '../../features/video/composition/draw/annotation-text-layout';
import {
  drawReviewAnnotationText,
  reviewAnnotationTextBlurPixels,
} from '../../features/video/composition/draw/annotation-text';
import type { ReviewGpuRasterPrimitives } from './preview-render-resources';

type Size = { width: number; height: number };
type Rect = Size & { x: number; y: number };
type Material = {
  key: string;
  rect: Rect;
  size: Size;
  ink: Rect;
  revealInk: Partial<Record<'word' | 'grapheme', Rect>>;
};
const measured = new WeakMap<
  ReviewAnnotationTextClip,
  { plane: Size; density: Size; material: Material | null }
>();

function measure(
  clip: ReviewAnnotationTextClip,
  plane: Size,
  density: Size,
  primitives: Pick<ReviewGpuRasterPrimitives, 'resources'>
) {
  const previous = measured.get(clip);
  if (
    previous &&
    previous.plane.width === plane.width &&
    previous.plane.height === plane.height &&
    previous.density.width === density.width &&
    previous.density.height === density.height
  )
    return previous.material;
  const appearance = clip.appearance ?? legacyReviewTextAppearance;
  const font = clip.fontSize * plane.height;
  const probe = primitives.resources.canvas('preview-gpu-annotation-measure', {
    width: 1,
    height: 1,
  });
  let material: Material | null = null;
  try {
    const layout = prepareReviewAnnotationTextLayout(
      probe.context,
      clip,
      clip.transform.width * plane.width,
      font,
      appearance
    );
    const bounds = reviewAnnotationTextSelectionBounds(layout, appearance, font);
    if (bounds) {
      const { shadow } = appearance;
      const padding =
        shadow.enabled && shadow.opacity > 0
          ? (4 * shadow.blur + Math.max(Math.abs(shadow.x), Math.abs(shadow.y))) * font
          : 0;
      const left = Math.floor((bounds.x - padding) * density.width) - 2;
      const top = Math.floor((bounds.y - padding) * density.height) - 2;
      const width = Math.ceil((bounds.x + bounds.width + padding) * density.width) + 2 - left;
      const height = Math.ceil((bounds.y + bounds.height + padding) * density.height) + 2 - top;
      if (
        width > 0 &&
        height > 0 &&
        width <= Math.ceil(plane.width * density.width) &&
        height <= Math.ceil(plane.height * density.height)
      ) {
        const rect = {
          x: left / density.width,
          y: top / density.height,
          width: width / density.width,
          height: height / density.height,
        };
        const revealInk: Material['revealInk'] = {};
        for (const phase of [clip.entrance, clip.exit]) {
          const unit = reviewTextRevealUnit(phase);
          if (!unit || revealInk[unit]) continue;
          const { ink } = layout.reveal(unit, probe.context);
          const unitBounds = reviewAnnotationTextSelectionBounds(layout, appearance, font, ink);
          if (unitBounds) revealInk[unit] = unitBounds;
        }
        material = {
          key: JSON.stringify([
            clip.text,
            clip.color,
            appearance,
            font,
            clip.transform.width * plane.width,
            density,
            rect,
          ]),
          rect,
          size: { width, height },
          ink: bounds,
          revealInk,
        };
      }
    }
  } finally {
    probe.release();
  }
  measured.set(clip, { plane, density, material });
  return material;
}

function animatedTextInk(
  clip: ReviewAnnotationTextClip,
  { motion }: NonNullable<ReturnType<typeof sampleReviewAnnotationText>>,
  ink: Rect,
  plane: Size,
  density: Size,
  additionalBlur = 0
): Rect {
  const { transform } = clip;
  const angle = transform.rotation + motion.rotation;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const { x, y } = reviewTextMotionCenter(clip, motion, plane);
  const localX = (ink.x + ink.width / 2) * motion.scaleX;
  const localY = (ink.y + ink.height / 2) * motion.scaleY;
  const centerX = (x + localX * cosine - localY * sine) * density.width;
  const centerY = (y + localX * sine + localY * cosine) * density.height;
  const halfWidth = (ink.width * motion.scaleX) / 2;
  const halfHeight = (ink.height * motion.scaleY) / 2;
  const radiusX = (halfWidth * Math.abs(cosine) + halfHeight * Math.abs(sine)) * density.width;
  const radiusY = (halfWidth * Math.abs(sine) + halfHeight * Math.abs(cosine)) * density.height;
  const { shadow } = clip.appearance ?? legacyReviewTextAppearance;
  // Canvas shadows use destination pixels. Bound blur and offset using the largest axis scale.
  const rasterScale =
    Math.max(density.width, density.height) * Math.max(motion.scaleX, motion.scaleY);
  const shadowPadding =
    shadow.enabled && shadow.opacity > 0
      ? (8 * shadow.blur + Math.hypot(shadow.x, shadow.y)) *
        clip.fontSize *
        plane.height *
        rasterScale
      : 0;
  const blurPadding =
    4 *
    reviewAnnotationTextBlurPixels(
      motion.blur + additionalBlur,
      clip.fontSize * plane.height,
      density.height
    );
  const pad = 2 + shadowPadding + blurPadding;
  return {
    x: centerX - radiusX - pad,
    y: centerY - radiusY - pad,
    width: 2 * (radiusX + pad),
    height: 2 * (radiusY + pad),
  };
}

type Shape = Extract<ReviewGraphic, { kind: string }>;

/** Leave one raster pixel for the antialiased edge outside the rotated body and connector ends. */
function figureHalfSize(clip: Shape, plane: Size, density: Size) {
  const { width, height, rotation } = clip.frame;
  const angle = (rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(angle)),
    s = Math.abs(Math.sin(angle));
  const cap =
    clip.kind === 'arrow' || clip.kind === 'line' ? Math.max(1, clip.strokeWidth ?? 1) / 2 : 0;
  const head = clip.kind === 'arrow' ? (clip.headSize ?? arrowHeadSize(clip.strokeWidth ?? 1)) : 0;
  const padX = Math.max(cap, head * (c + s / 2));
  const padY = Math.max(cap, head * (s + c / 2));
  return {
    halfWidth:
      ((c * width * plane.width + s * height * plane.height) * density.width) / 2 +
      1 +
      padX * density.width,
    halfHeight:
      ((s * width * plane.width + c * height * plane.height) * density.height) / 2 +
      1 +
      padY * density.height,
  };
}

/** Keep a complete local raster even when the pointer takes one end outside the viewport. */
export function preparedReviewShapeLayer(
  clip: Shape,
  plane: Size,
  backing: Size,
  time: number,
  primitives: Pick<ReviewGpuRasterPrimitives, 'material'>
): GpuPreviewLayer | null {
  const density = { width: backing.width / plane.width, height: backing.height / plane.height };
  const { halfWidth, halfHeight } = figureHalfSize(clip, plane, density);
  const size = { width: Math.ceil(2 * halfWidth), height: Math.ceil(2 * halfHeight) };
  if (size.width > backing.width || size.height > backing.height) return null;
  const { x, y, width, height, rotation, radius, opacity, fill } = clip.frame;
  const dx = (x + width / 2) * backing.width - size.width / 2;
  const dy = (y + height / 2) * backing.height - size.height / 2;
  const role = 'preview-gpu-figure:' + clip.id;
  const key = JSON.stringify([
    plane,
    backing,
    clip.kind,
    clip.strokeWidth,
    clip.headSize,
    width,
    height,
    rotation,
    radius,
    opacity,
    fill,
  ]);
  const ink = primitives.material(role, key, size, (ctx) =>
    drawReviewGraphic(ctx, clip, time, plane, { ...backing, x: -dx, y: -dy })
  );
  return {
    source: ink.source,
    rect: {
      x: dx / density.width,
      y: dy / density.height,
      width: size.width / density.width,
      height: size.height / density.height,
    },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    ...(ink.revision ? { cache: { key: role, revision: ink.revision } } : {}),
  };
}

/** Enclose the existing text painter's output on its original integer pixel grid. */
export function preparedReviewTextBatchBounds(args: {
  clips: readonly ReviewGraphic[];
  time: number;
  segments?: readonly ReviewTimeSegment[] | undefined;
  plane: Size;
  target: Size & { x?: number; y?: number };
  backing: Size;
  primitives: Pick<ReviewGpuRasterPrimitives, 'resources'>;
}): Rect | null {
  const { clips, time, segments, plane, target, backing, primitives } = args;
  const density = { width: target.width / plane.width, height: target.height / plane.height };
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const clip of clips) {
    if ('kind' in clip) {
      const { x, y, width, height } = clip.frame;
      const { halfWidth, halfHeight } = figureHalfSize(clip, plane, density);
      const cx = (x + width / 2) * target.width,
        cy = (y + height / 2) * target.height;
      left = Math.min(left, cx - halfWidth);
      right = Math.max(right, cx + halfWidth);
      top = Math.min(top, cy - halfHeight);
      bottom = Math.max(bottom, cy + halfHeight);
      continue;
    }
    if (clip.parent || clip.clipToBox) {
      // Animated ink cannot escape the aperture. No glyph measurement is needed for allocation.
      const area = labelAperture(clip.transform, plane);
      left = Math.min(left, area.x * density.width - 1);
      top = Math.min(top, area.y * density.height - 1);
      right = Math.max(right, (area.x + area.width) * density.width + 1);
      bottom = Math.max(bottom, (area.y + area.height) * density.height + 1);
      continue;
    }
    const sample = sampleReviewAnnotationText(clip, time, segments);
    if (!sample || sample.motion.tracking) return null;
    const material = measure(clip, plane, density, primitives);
    if (!material) return null;
    const { reveal } = sample;
    const unit = reveal ? reviewTextRevealUnit(reveal.transition) : null;
    const localInk = unit ? material.revealInk[unit] : material.ink;
    if (!localInk) return null;
    // At zero reveal progress no word has eased in. Its displacement and blur are maximal.
    const hidden = reveal && unit ? sampleReviewTextReveal({ ...reveal, progress: 0 }, 0, 1) : null;
    const offset = (hidden?.y ?? 0) * clip.fontSize * plane.height;
    const sweep = {
      ...localInk,
      y: localInk.y + Math.min(0, offset),
      height: localInk.height + Math.abs(offset),
    };
    const ink = animatedTextInk(clip, sample, sweep, plane, density, hidden?.blur);
    left = Math.min(left, ink.x);
    top = Math.min(top, ink.y);
    right = Math.max(right, ink.x + ink.width);
    bottom = Math.max(bottom, ink.y + ink.height);
  }
  // Align to small tiles so an animated subpixel edge can reuse the same raster dimensions.
  const tile = 16;
  const offsetX = target.x ?? 0;
  const offsetY = target.y ?? 0;
  const x = Math.max(0, Math.floor((left + offsetX) / tile) * tile);
  const y = Math.max(0, Math.floor((top + offsetY) / tile) * tile);
  const width = Math.min(Math.ceil(backing.width), Math.ceil((right + offsetX) / tile) * tile) - x;
  const height =
    Math.min(Math.ceil(backing.height), Math.ceil((bottom + offsetY) / tile) * tile) - y;
  return width > 0 &&
    height > 0 &&
    width * height < Math.ceil(backing.width) * Math.ceil(backing.height)
    ? { x, y, width, height }
    : null;
}

/** Separate glyph coverage from the authored position, rotation and attachment. */
export function preparedReviewTextLayer(args: {
  clip: ReviewAnnotationTextClip;
  time: number;
  segments?: readonly ReviewTimeSegment[] | undefined;
  plane: Size;
  target: Rect;
  density: Size;
  primitives: Pick<ReviewGpuRasterPrimitives, 'material' | 'resources'>;
}): GpuPreviewLayer | null {
  const { clip, plane, target, density, primitives } = args;
  const sample = sampleReviewAnnotationText(clip, args.time, args.segments);
  if (!sample || sample.reveal) return null;
  // A local texture resamples fractional marker edges when a reveal settles. Keep the
  // same destination-aligned raster throughout the clip for these hard-edged rows.
  if (
    clip.appearance?.background.mode === 'marker' &&
    (reviewTextRevealUnit(clip.entrance) || reviewTextRevealUnit(clip.exit))
  )
    return null;
  const { motion } = sample;
  if (
    motion.opacity !== 1 ||
    motion.wipe !== 1 ||
    motion.tracking !== 0 ||
    motion.shine !== 0 ||
    motion.blur !== 0 ||
    motion.scaleX !== 1 ||
    motion.scaleY !== 1
  )
    return null;
  const material = measure(clip, plane, density, primitives);
  if (!material) return null;
  const role = 'preview-gpu-annotation-text-material:' + clip.id;
  const ink = primitives.material(role, material.key, material.size, (context) => {
    drawReviewAnnotationText(
      context,
      clip,
      args.time,
      plane,
      {
        x: -material.rect.x * density.width,
        y: -material.rect.y * density.height,
        width: plane.width * density.width,
        height: plane.height * density.height,
      },
      args.segments,
      true
    );
  });
  const { transform } = clip;
  const sx = target.width / plane.width,
    sy = target.height / plane.height;
  const center = reviewTextMotionCenter(clip, motion, plane);
  const x = target.x / sx + center.x;
  const y = target.y / sy + center.y;
  const angle = transform.rotation + motion.rotation;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return {
    source: ink.source,
    rect: material.rect,
    inverse: [c / sx, s / sy, -c * x - s * y, -s / sx, c / sy, s * x - c * y, 0, 0, 1],
    ...(ink.revision ? { cache: { key: role, revision: ink.revision } } : {}),
  };
}
