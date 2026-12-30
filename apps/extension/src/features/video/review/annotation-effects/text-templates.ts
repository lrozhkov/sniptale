import { z } from 'zod';
import { createReviewAnnotationTextClip } from './text-animation';
import {
  legacyReviewTextAppearance,
  reviewTextAppearanceSchema,
  textFontSize,
} from './text-appearance';
import type { ReviewAnnotationTextClip } from './types';
import { textLoopSchema, textTransitionSchema } from './validation';

// Freeze the original wire keys. Later motion fields belong to sparse tool snapshots.
const v1Transition = textTransitionSchema.pick({
  preset: true,
  direction: true,
  duration: true,
  distance: true,
  stagger: true,
});
const v1Loop = textLoopSchema.pick({ preset: true, period: true, amount: true });
const transition = z.strictObject(v1Transition.shape);
export const reviewTextTemplateSchema = z.strictObject({
  version: z.literal(1),
  color: z.string().regex(/^#[0-9a-f]{6}$/iu),
  fontSize: z.number().min(textFontSize.min).max(textFontSize.max),
  appearance: reviewTextAppearanceSchema,
  entrance: transition,
  loop: z.strictObject(v1Loop.shape),
  exit: transition,
});

export type ReviewTextTemplate = z.infer<typeof reviewTextTemplateSchema>;

/** A template contains appearance and motion only. It has no project or clip identity. */
export function parseReviewTextTemplate(raw: unknown): ReviewTextTemplate | null {
  const parsed = reviewTextTemplateSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const v1Capture = z.object({
  ...reviewTextTemplateSchema.shape,
  version: z.literal(1).default(1),
  appearance: reviewTextAppearanceSchema.prefault(legacyReviewTextAppearance),
  entrance: v1Transition,
  loop: v1Loop,
  exit: v1Transition,
});

/** Project only v1 settings from an admitted clip for legacy consumers. */
export function captureReviewTextTemplate(clip: ReviewAnnotationTextClip): ReviewTextTemplate {
  return v1Capture.parse(clip);
}

export function applyReviewTextTemplate(
  clip: ReviewAnnotationTextClip,
  template: ReviewTextTemplate
): ReviewAnnotationTextClip {
  const parsed = parseReviewTextTemplate(template);
  if (!parsed) return clip;
  const { version: _version, entrance, loop, exit, ...style } = parsed;
  return {
    ...clip,
    ...style,
    entrance: { ...clip.entrance, ...entrance },
    loop: { ...clip.loop, ...loop },
    exit: { ...clip.exit, ...exit },
  };
}

const defaults = captureReviewTextTemplate(createReviewAnnotationTextClip('', '', 0, 1, 0));
const clean: ReviewTextTemplate = {
  ...defaults,
  color: '#fffdf9',
  appearance: {
    ...legacyReviewTextAppearance,
    family: 'golos',
    outline: { ...legacyReviewTextAppearance.outline, enabled: false },
    shadow: { ...legacyReviewTextAppearance.shadow, enabled: true, opacity: 0.7, blur: 0.13 },
  },
};
const block: ReviewTextTemplate = {
  ...clean,
  appearance: {
    ...clean.appearance,
    background: { ...clean.appearance.background, mode: 'block' },
    shadow: { ...clean.appearance.shadow, enabled: false },
  },
  entrance: { ...clean.entrance, preset: 'fade', duration: 0.28 },
  exit: { ...clean.exit, preset: 'fade', duration: 0.25 },
};
const marker: ReviewTextTemplate = {
  ...block,
  color: '#231b13',
  appearance: {
    ...block.appearance,
    weight: 700,
    background: {
      ...block.appearance.background,
      mode: 'marker',
      color: '#ffdf73',
      opacity: 1,
      paddingX: 0.17,
      paddingY: 0.035,
    },
  },
  entrance: { ...clean.entrance, preset: 'cascade', duration: 0.42, distance: 0.32 },
};

const editorial: ReviewTextTemplate = {
  ...clean,
  color: '#fff8ec',
  fontSize: 0.088,
  appearance: {
    ...clean.appearance,
    family: 'literata',
    weight: 500,
    lineHeight: 1.3,
    letterSpacing: 0.065,
    shadow: { ...clean.appearance.shadow, opacity: 0.72, blur: 0.14 },
  },
  entrance: { ...clean.entrance, preset: 'fade', duration: 0.38 },
  exit: { ...clean.exit, preset: 'fade', duration: 0.32 },
};
const terminal: ReviewTextTemplate = {
  ...block,
  color: '#adf2c5',
  appearance: {
    ...block.appearance,
    family: 'jetbrains-mono',
    weight: 500,
    lineHeight: 1.22,
    background: {
      ...block.appearance.background,
      color: '#111c19',
      opacity: 0.94,
      radius: 0.18,
    },
  },
  entrance: { ...clean.entrance, preset: 'typewriter', duration: 0.48 },
};
const poster: ReviewTextTemplate = {
  ...clean,
  color: '#ff9566',
  fontSize: 0.117,
  appearance: {
    ...clean.appearance,
    family: 'oswald',
    weight: 700,
    lineHeight: 1.12,
    letterSpacing: 0.02,
    outline: { enabled: true, color: '#251417', opacity: 0.95, width: 0.075 },
    shadow: { ...clean.appearance.shadow, x: 0.035, y: 0.08, opacity: 0.7, blur: 0.12 },
  },
  entrance: { ...clean.entrance, preset: 'pop', duration: 0.33 },
  exit: { ...clean.exit, preset: 'fade', duration: 0.22 },
};

export const REVIEW_TEXT_TEMPLATE_IDS = [
  'clean',
  'block',
  'marker',
  'editorial',
  'terminal',
  'poster',
] as const;
export const reviewBuiltinTextTemplates = {
  clean,
  block,
  marker,
  editorial,
  terminal,
  poster,
} satisfies Record<(typeof REVIEW_TEXT_TEMPLATE_IDS)[number], ReviewTextTemplate>;
