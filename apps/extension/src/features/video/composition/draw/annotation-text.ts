import { layerSource, type Matte } from './layer-mask';
import type { LayerStyle } from '../../review/annotation-effects/layer-style';
import { labelAperture } from '../../project/motion/live-region';
import {
  legacyReviewTextAppearance,
  reviewTextCssColor,
  type ReviewTextAppearance,
} from '../../review/annotation-effects/text-appearance';
import {
  prepareReviewAnnotationTextLayout,
  reviewAnnotationTextBackgroundRect,
} from './annotation-text-layout';
import {
  reviewTextMotionCenter,
  reviewTextRevealUnit,
  sampleReviewAnnotationText,
  sampleReviewTextReveal,
} from '../../review/annotation-effects/text-animation';
import { resolveReviewAnnotationTextTime } from '../../review/annotation-effects/timing';
import type {
  ReviewAnnotationTextClip,
  ReviewGraphic,
} from '../../review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../review/time-segment';

type Size = { width: number; height: number };

/** Canvas filter blur uses destination pixels independently of the text transform. */
export function reviewAnnotationTextBlurPixels(
  blur: number,
  fontSize: number,
  outputScale: number
) {
  return blur * fontSize * outputScale;
}

/** Conservative bounds for visible glyphs in the rotated text box's own coordinates. */
function localViewport(
  plane: Size,
  x: number,
  y: number,
  angle: number,
  scaleX: number,
  scaleY: number
) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = plane.width / 2 - x;
  const dy = plane.height / 2 - y;
  const centerX = (dx * cos + dy * sin) / scaleX;
  const centerY = (dy * cos - dx * sin) / scaleY;
  const radiusX = (plane.width * Math.abs(cos) + plane.height * Math.abs(sin)) / (2 * scaleX);
  const radiusY = (plane.height * Math.abs(cos) + plane.width * Math.abs(sin)) / (2 * scaleY);
  return {
    left: centerX - radiusX,
    top: centerY - radiusY,
    right: centerX + radiusX,
    bottom: centerY + radiusY,
  };
}

function shineColor(color: string, strength: number) {
  const target = [255, 212, 124];
  const channels = target.map((channel, index) => {
    const original = Number.parseInt(color.slice(1 + index * 2, 3 + index * 2), 16);
    return Math.round(original + (channel - original) * strength);
  });
  return `rgb(${channels.join(' ')})`;
}

/** Renders the same authored frame to the CPU output or a GPU overlay texture. */
export function drawReviewAnnotationText(
  context: CanvasRenderingContext2D,
  clip: ReviewAnnotationTextClip,
  time: number,
  plane: Size,
  output: Size & { x?: number; y?: number; opacity?: number; layerBlur?: number },
  segments?: readonly ReviewTimeSegment[],
  localMaterial = false
) {
  const sample = sampleReviewAnnotationText(clip, time, segments);
  if (!sample || !clip.text.trim()) return;
  const { motion, reveal } = sample;
  const opacityMultiplier = output.opacity ?? 1;
  const layerBlur = output.layerBlur ?? 0;
  const { transform } = clip;
  const width = transform.width * plane.width;
  const height = transform.height * plane.height;
  const fontSize = clip.fontSize * plane.height;
  const appearance = clip.appearance ?? legacyReviewTextAppearance;
  const { x, y } = localMaterial ? { x: 0, y: 0 } : reviewTextMotionCenter(clip, motion, plane);
  const angle = localMaterial ? 0 : transform.rotation + motion.rotation;
  const viewport = localMaterial
    ? { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }
    : localViewport(plane, x, y, angle, motion.scaleX, motion.scaleY);
  context.save();
  try {
    if (output.x || output.y) context.translate(output.x ?? 0, output.y ?? 0);
    context.scale(output.width / plane.width, output.height / plane.height);
    if (clip.parent || clip.clipToBox) {
      const area = labelAperture(transform, plane);
      context.beginPath();
      context.rect(area.x, area.y, area.width, area.height);
      context.clip();
    }
    context.translate(x, y);
    context.rotate(angle);
    context.scale(motion.scaleX, motion.scaleY);
    context.lineJoin = 'round';
    context.shadowColor = 'transparent';
    const { outline, background } = appearance;
    const stroke = outline.enabled && outline.width > 0 && outline.opacity > 0;
    if (stroke) {
      context.lineWidth = fontSize * outline.width;
      context.strokeStyle = reviewTextCssColor(outline.color, outline.opacity);
    }
    const layout = prepareReviewAnnotationTextLayout(context, clip, width, fontSize, appearance);
    const { lines, lineHeight } = layout;
    const firstLine = -((lines.length - 1) * lineHeight) / 2;
    const unit = reveal ? reviewTextRevealUnit(reveal.transition) : null;
    const parts =
      unit && reveal
        ? layout.reveal(unit, context).parts.map((part, index, units) => ({
            ...part,
            state: sampleReviewTextReveal(reveal, index, units.length),
          }))
        : null;
    if (motion.wipe < 1) {
      const vertical = reveal?.transition.preset === 'rise';
      const extentX = clip.appearance ? background.paddingX * fontSize : 0;
      const extentY = clip.appearance ? background.paddingY * fontSize : 0;
      const maskHeight = Math.max(height, lines.length * lineHeight + extentY * 2);
      const maskWidth = width + fontSize * 0.12 + extentX * 2;
      context.beginPath();
      context.rect(
        -maskWidth / 2,
        -maskHeight / 2,
        maskWidth * (vertical ? 1 : motion.wipe),
        maskHeight * (vertical ? motion.wipe : 1)
      );
      context.clip();
    }
    if (background.mode !== 'none' && background.opacity > 0) {
      const rows = parts ? new Map<number, number>() : null;
      for (const part of parts ?? []) {
        rows?.set(part.row, Math.max(rows.get(part.row) ?? 0, part.state.opacity));
      }
      paintTextBackground(
        context,
        appearance,
        layout,
        fontSize,
        motion.opacity * opacityMultiplier,
        rows,
        viewport,
        layerBlur
      );
    }
    context.fillStyle = clip.color;
    if (motion.shine > 0) {
      const centre = (motion.shinePosition - 0.5) * width * 1.4;
      const radius = width * 0.22;
      const shine = context.createLinearGradient(centre - radius, 0, centre + radius, 0);
      shine.addColorStop(0, clip.color);
      shine.addColorStop(0.5, shineColor(clip.color, motion.shine));
      shine.addColorStop(1, clip.color);
      context.fillStyle = shine;
    }
    const { shadow } = appearance;
    const shadowColor =
      shadow.enabled && shadow.opacity > 0
        ? reviewTextCssColor(shadow.color, shadow.opacity)
        : 'transparent';
    const shadowExtent =
      shadowColor === 'transparent'
        ? 0
        : Math.max(Math.abs(shadow.x), Math.abs(shadow.y)) + shadow.blur * 4;
    if (shadowExtent > 0) {
      const dx = shadow.x * fontSize * motion.scaleX;
      const dy = shadow.y * fontSize * motion.scaleY;
      const scaleX = output.width / plane.width;
      const scaleY = output.height / plane.height;
      // Canvas shadows operate in destination pixels and do not follow the current transform.
      context.shadowOffsetX = (dx * Math.cos(angle) - dy * Math.sin(angle)) * scaleX;
      context.shadowOffsetY = (dx * Math.sin(angle) + dy * Math.cos(angle)) * scaleY;
      context.shadowBlur =
        shadow.blur * fontSize * (motion.scaleX * scaleX + motion.scaleY * scaleY);
    }
    const paint = (
      text: string,
      x: number,
      y: number,
      advance: number,
      opacity: number,
      blur: number
    ) => {
      const padding =
        fontSize * (2 + shadowExtent + (4 * blur) / Math.min(motion.scaleX, motion.scaleY));
      if (
        opacity <= 0 ||
        y + padding < viewport.top ||
        y - padding > viewport.bottom ||
        x + advance + padding < viewport.left ||
        x - padding > viewport.right
      )
        return;
      context.globalAlpha = opacity * opacityMultiplier;
      context.filter =
        blur > 0 || layerBlur > 0
          ? `blur(${reviewAnnotationTextBlurPixels(blur, fontSize, output.height / plane.height) + layerBlur}px)`
          : 'none';
      if (stroke) {
        context.shadowColor = 'transparent';
        context.strokeText(text, x, y);
      }
      context.shadowColor = shadowColor;
      context.fillText(text, x, y);
    };
    if (parts) {
      for (const { text, row, x, width, state } of parts) {
        paint(
          text,
          x,
          firstLine + row * lineHeight + state.y * fontSize,
          width,
          motion.opacity * state.opacity,
          motion.blur + state.blur
        );
      }
      return;
    }
    context.letterSpacing = `${(appearance.letterSpacing + motion.tracking) * fontSize}px`;
    for (const [index, line] of lines.entries()) {
      const advance = motion.tracking ? context.measureText(line.text).width : line.width;
      const x =
        line.x +
        (line.width - advance) *
          (appearance.align === 'center' ? 0.5 : Number(appearance.align === 'right'));
      paint(line.text, x, firstLine + index * lineHeight, advance, motion.opacity, motion.blur);
    }
  } finally {
    context.restore();
  }
}

function paintTextBackground(
  context: CanvasRenderingContext2D,
  { background }: ReviewTextAppearance,
  layout: ReturnType<typeof prepareReviewAnnotationTextLayout>,
  fontSize: number,
  opacity: number,
  visibleRows: ReadonlyMap<number, number> | null,
  viewport: ReturnType<typeof localViewport>,
  layerBlur: number
) {
  if (layout.width <= 0 || opacity <= 0) return;
  context.fillStyle = background.color;
  context.filter = layerBlur > 0 ? `blur(${layerBlur}px)` : 'none';
  if (background.mode === 'block') {
    context.globalAlpha = opacity * background.opacity;
    const { x, y, width, height } = reviewAnnotationTextBackgroundRect(
      layout,
      background,
      fontSize
    );
    context.beginPath();
    context.roundRect(
      x,
      y,
      width,
      height,
      Math.min(background.radius * fontSize, height / 2, width / 2)
    );
    context.fill();
    return;
  }
  for (const [row, line] of layout.lines.entries()) {
    const rowOpacity = visibleRows ? (visibleRows.get(row) ?? 0) : 1;
    if (rowOpacity <= 0 || line.width <= 0) continue;
    const { x, y, width, height } = reviewAnnotationTextBackgroundRect(
      layout,
      background,
      fontSize,
      row
    );
    if (y > viewport.bottom || y + height < viewport.top) continue;
    context.globalAlpha = opacity * rowOpacity * background.opacity;
    context.fillRect(x, y, width, height);
  }
}

/** Both backends composite text and package graphics in authored stacking order per plane. */
export function reviewAnnotationLayers<T extends { instance: { order: number } }>(
  packages: readonly T[],
  clips: readonly ReviewGraphic[],
  time: number,
  attachment: NonNullable<ReviewAnnotationTextClip['attachment']> = 'viewport',
  segments?: readonly ReviewTimeSegment[]
) {
  const layers = [
    ...packages.map((frame) => ({ kind: 'package' as const, order: frame.instance.order, frame })),
    ...reviewActiveAnnotationText(clips, time, attachment, segments).map((clip) => ({
      kind: 'kind' in clip ? clip.kind : ('text' as const),
      order: clip.order,
      clip,
    })),
  ].sort((a, b) => a.order - b.order);
  type Entry = (typeof layers)[number] & { matte?: Matte };
  let used: Set<string> | undefined;
  for (const entry of layers) {
    if (entry.kind !== 'package' && 'kind' in entry.clip && entry.clip.matteOnly) {
      used ??= new Set();
      used.add(entry.clip.id);
    }
    const target: { layerStyle?: LayerStyle; order: number } =
      entry.kind === 'package' ? entry.frame.instance : entry.clip;
    const id = layerSource(target.layerStyle);
    if (!id || attachment === 'content') continue;
    const matte = clips.find(
      (item): item is Matte =>
        'kind' in item &&
        item.id === id &&
        item.frame.sourceX === undefined &&
        (item.kind === 'rectangle' || item.kind === 'ellipse') &&
        !layerSource(item.layerStyle)
    );
    if (!matte) continue;
    (entry as Entry).matte = matte;
    used ??= new Set();
    used.add(id);
  }
  return (
    used ? layers.filter((item) => item.kind === 'package' || !used.has(item.clip.id)) : layers
  ) as Entry[];
}

export function reviewActiveAnnotationText(
  clips: readonly ReviewGraphic[],
  time: number,
  attachment: NonNullable<ReviewAnnotationTextClip['attachment']> = 'viewport',
  segments?: readonly ReviewTimeSegment[]
) {
  return clips
    .filter(
      (clip) =>
        (clip.attachment ?? 'viewport') === attachment &&
        ('kind' in clip ||
          (clip.enabled &&
            !!clip.text.trim() &&
            resolveReviewAnnotationTextTime(clip, time, segments) !== null))
    )
    .sort((a, b) => a.order - b.order);
}
