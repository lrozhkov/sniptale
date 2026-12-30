import { graphicGroupFor } from '../annotation-effects/graphic-groups';
import {
  legacyReviewTextAppearance,
  reviewTextAppearanceSchema,
  reviewTextWeightRange,
  type ReviewTextAppearance,
} from '../annotation-effects/text-appearance';
import {
  parseReviewTextTemplate,
  reviewTextTemplateSchema,
  type ReviewTextTemplate,
} from '../annotation-effects/text-templates';
import type {
  ReviewAnnotationEffects,
  ReviewAnnotationTextClip,
} from '../annotation-effects/types';
import {
  annotationTransformSchema,
  parseTextClip,
  textLoopSchema,
  textTransitionSchema,
} from '../annotation-effects/validation';
import { sameReviewValue } from '../history-equality';
import {
  templateSettings,
  type TemplateAdapter,
  type TemplateFields,
  type TemplateSnapshot,
} from './contract';
import {
  applyBlend,
  blendSchema,
  graphicGroupSchema,
  type GraphicGroupFields,
  graphicTarget,
  placementFields,
} from './graphics';

const textFields = {
  ...placementFields,
  text: 'preserve',
  attachment: 'preserve',
  phaseIn: 'preserve',
  phaseOut: 'preserve',
  parent: 'preserve',
  clipToBox: 'preserve',
  motionRotation: 'preserve',
  transform: 'position',
  fontSize: 'font',
  color: 'paint',
  appearance: 'appearance',
  entrance: 'motion',
  loop: 'motion',
  exit: 'motion',
} satisfies TemplateFields<
  ReviewAnnotationTextClip,
  'preserve' | 'position' | 'blend' | 'font' | 'paint' | 'appearance' | 'motion'
>;

const appearanceFields = {
  version: 'preserve',
  family: 'font',
  weight: 'font',
  align: 'font',
  lineHeight: 'font',
  letterSpacing: 'font',
  background: 'paint',
  outline: 'paint',
  shadow: 'paint',
} satisfies TemplateFields<ReviewTextAppearance, 'preserve' | 'font' | 'paint'>;

type TextSettings<Group extends string> = GraphicGroupFields<
  typeof textFields & typeof appearanceFields,
  Group
>;

const appearance = reviewTextAppearanceSchema.shape;
const font = graphicGroupSchema({
  fontSize: reviewTextTemplateSchema.shape.fontSize,
  family: appearance.family,
  weight: appearance.weight.min(1).max(1000),
  align: appearance.align,
  lineHeight: appearance.lineHeight,
  letterSpacing: appearance.letterSpacing,
} satisfies TextSettings<'font'>).refine(({ family, weight }) => {
  if (family === undefined || weight === undefined) return true;
  const { minWeight, maxWeight } = reviewTextWeightRange(family);
  return minWeight <= weight && weight <= maxWeight;
});
const transition = graphicGroupSchema(textTransitionSchema.shape);
const groups = graphicGroupSchema({
  font,
  paint: graphicGroupSchema({
    color: reviewTextTemplateSchema.shape.color,
    background: graphicGroupSchema(appearance.background.shape),
    outline: graphicGroupSchema(appearance.outline.shape),
    shadow: graphicGroupSchema(appearance.shadow.shape),
  } satisfies TextSettings<'paint'>),
  motion: graphicGroupSchema({
    entrance: transition,
    loop: graphicGroupSchema(textLoopSchema.shape),
    exit: transition,
  } satisfies TextSettings<'motion'>),
  position: graphicGroupSchema(annotationTransformSchema.shape),
  blend: blendSchema,
});

/** Both legacy templates and admitted clips yield independent, schema-checked values. */
export function textSnapshot(
  source: ReviewTextTemplate | ReviewAnnotationTextClip
): TemplateSnapshot {
  const style = source.appearance ?? legacyReviewTextAppearance;
  const settings = groups.parse({
    font: {
      ...templateSettings(source, textFields, 'font'),
      ...templateSettings(style, appearanceFields, 'font'),
    },
    paint: {
      ...templateSettings(source, textFields, 'paint'),
      ...templateSettings(style, appearanceFields, 'paint'),
    },
    motion: templateSettings(source, textFields, 'motion'),
  });
  return { version: 1, tool: 'text', groups: settings };
}

/** A sparse setting or a newer group cannot be represented in the strict v1 library. */
export function asTextTemplate(snapshot: TemplateSnapshot): ReviewTextTemplate | null {
  if (snapshot.tool !== 'text' || snapshot.version !== 1) return null;
  const parsed = groups.safeParse(snapshot.groups);
  if (!parsed.success) return null;
  const { font, paint, motion, blend, position } = parsed.data;
  if (!font || !paint || !motion || blend || position) return null;
  const { fontSize, ...typography } = font;
  const { color, ...ink } = paint;
  return parseReviewTextTemplate({
    version: 1,
    color,
    fontSize,
    appearance: { version: 1, ...typography, ...ink },
    ...motion,
  });
}

function canPosition(lane: ReviewAnnotationEffects, clip: ReviewAnnotationTextClip) {
  return !clip.parent && clip.attachment !== 'content' && !graphicGroupFor(lane, clip.id);
}

function editText(
  clip: ReviewAnnotationTextClip,
  value: TemplateSnapshot,
  lane: ReviewAnnotationEffects
) {
  const parsed = groups.safeParse(value.groups);
  if (!parsed.success) return null;
  const { font, paint, motion, position, blend } = parsed.data;
  if (position && !canPosition(lane, clip)) return null;
  const next = { ...applyBlend(clip, blend) };
  if (font || paint) {
    const { fontSize, ...typography } = font ?? {};
    const previous = clip.appearance ?? legacyReviewTextAppearance;
    const style = {
      ...previous,
      ...typography,
      background: { ...previous.background, ...paint?.background },
      outline: { ...previous.outline, ...paint?.outline },
      shadow: { ...previous.shadow, ...paint?.shadow },
    };
    if (!sameReviewValue(previous, style)) next.appearance = style;
    if (fontSize !== undefined) next.fontSize = fontSize;
    if (paint?.color !== undefined) next.color = paint.color;
  }
  if (motion?.entrance) next.entrance = { ...clip.entrance, ...motion.entrance };
  if (motion?.loop) next.loop = { ...clip.loop, ...motion.loop };
  if (motion?.exit) next.exit = { ...clip.exit, ...motion.exit };
  if (position) next.transform = { ...clip.transform, ...position };
  // Validate the merged family and weight even when an older template supplied only one.
  return parseTextClip(next) ? next : null;
}

/** Directional motion keeps the receiver's group rotation and the clock of the retained piece. */
export const textAdapter: TemplateAdapter = {
  tools: ['text'],
  parse(value) {
    if (value.tool !== 'text' || value.version !== 1) return null;
    const parsed = groups.safeParse(value.groups);
    return parsed.success ? { version: 1, tool: 'text', groups: parsed.data } : null;
  },
  targets(content) {
    const lane = content.annotationEffects;
    if (!lane?.textClips) return [];
    return lane.textClips.map((clip) => {
      const snapshot = textSnapshot(clip);
      const settings = {
        ...snapshot.groups,
        blend: { blend: clip.layerStyle?.blend ?? null },
        ...(canPosition(lane, clip)
          ? { position: annotationTransformSchema.parse(clip.transform) }
          : {}),
      };
      return graphicTarget(
        lane,
        'textClips',
        clip,
        { ...snapshot, groups: settings },
        ['position', 'blend'],
        editText
      );
    });
  },
};
