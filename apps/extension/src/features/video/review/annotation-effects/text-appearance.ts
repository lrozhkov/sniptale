import { z } from 'zod';
import { isLibraryFont, type LibraryFont } from '@sniptale/runtime-contracts/validation/text';

/** Geometry is expressed in em, except font size which is a fraction of the output height. */
const color = z.string().regex(/^#[0-9a-f]{6}$/iu);

export const REVIEW_TEXT_FONT_FAMILIES = [
  'golos',
  'literata',
  'jetbrains-mono',
  'oswald',
  'legacy',
] as const;

export const reviewTextTypefaces = {
  golos: { minWeight: 400, maxWeight: 900 },
  literata: { minWeight: 200, maxWeight: 900 },
  'jetbrains-mono': { minWeight: 100, maxWeight: 800 },
  oswald: { minWeight: 200, maxWeight: 700 },
  legacy: { minWeight: 400, maxWeight: 900 },
} satisfies Record<
  (typeof REVIEW_TEXT_FONT_FAMILIES)[number],
  {
    minWeight: number;
    maxWeight: number;
  }
>;

export const textFontSize = {
  min: 0.005,
  max: 0.5,
  step: 0.005,
  unit: 'fraction-of-height',
} as const;

export const textAppearanceRanges = {
  lineHeight: { min: 0.8, max: 3, step: 0.01, unit: 'ratio' },
  letterSpacing: { min: -0.05, max: 0.35, step: 0.01, unit: 'em' },
  'background.opacity': { min: 0, max: 1, step: 0.01, unit: 'fraction' },
  'background.paddingX': { min: 0, max: 2, step: 0.01, unit: 'em' },
  'background.paddingY': { min: 0, max: 2, step: 0.01, unit: 'em' },
  'background.radius': { min: 0, max: 2, step: 0.01, unit: 'em' },
  'outline.opacity': { min: 0, max: 1, step: 0.01, unit: 'fraction' },
  'outline.width': { min: 0, max: 0.25, step: 0.01, unit: 'em' },
  'shadow.opacity': { min: 0, max: 1, step: 0.01, unit: 'fraction' },
  'shadow.blur': { min: 0, max: 1, step: 0.01, unit: 'em' },
  'shadow.x': { min: -1, max: 1, step: 0.01, unit: 'em' },
  'shadow.y': { min: -1, max: 1, step: 0.01, unit: 'em' },
} as const;

function numeric(key: keyof typeof textAppearanceRanges) {
  const { min, max } = textAppearanceRanges[key];
  return z.number().min(min).max(max);
}

const familySchema = z.union([
  z.enum(REVIEW_TEXT_FONT_FAMILIES),
  z.custom<LibraryFont>(isLibraryFont),
]);

/** Project validation is independent of the currently installed font files. */
export function reviewTextWeightRange(family: z.infer<typeof familySchema>) {
  return isLibraryFont(family) ? { minWeight: 1, maxWeight: 1000 } : reviewTextTypefaces[family];
}

export const reviewTextAppearanceSchema = z
  .strictObject({
    version: z.literal(1),
    family: familySchema,
    weight: z.number().int(),
    align: z.enum(['left', 'center', 'right']),
    lineHeight: numeric('lineHeight'),
    letterSpacing: numeric('letterSpacing'),
    background: z.strictObject({
      mode: z.enum(['none', 'block', 'marker']),
      color,
      opacity: numeric('background.opacity'),
      paddingX: numeric('background.paddingX'),
      paddingY: numeric('background.paddingY'),
      radius: numeric('background.radius'),
    }),
    outline: z.strictObject({
      enabled: z.boolean(),
      color,
      opacity: numeric('outline.opacity'),
      width: numeric('outline.width'),
    }),
    shadow: z.strictObject({
      enabled: z.boolean(),
      color,
      opacity: numeric('shadow.opacity'),
      blur: numeric('shadow.blur'),
      x: numeric('shadow.x'),
      y: numeric('shadow.y'),
    }),
  })
  .refine(({ family, weight }) => {
    const { minWeight, maxWeight } = reviewTextWeightRange(family);
    return weight >= minWeight && weight <= maxWeight;
  });

export type ReviewTextAppearance = z.infer<typeof reviewTextAppearanceSchema>;

export function parseReviewTextAppearance(value: unknown): ReviewTextAppearance | null {
  const parsed = reviewTextAppearanceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const legacyReviewTextAppearance: ReviewTextAppearance = {
  version: 1,
  family: 'legacy',
  weight: 600,
  align: 'center',
  lineHeight: 1.2,
  letterSpacing: 0,
  background: {
    mode: 'none',
    color: '#101218',
    opacity: 0.78,
    paddingX: 0.4,
    paddingY: 0.18,
    radius: 0.23,
  },
  outline: { enabled: true, color: '#000000', opacity: 0.65, width: 0.06 },
  shadow: { enabled: false, color: '#000000', opacity: 0.5, blur: 0.17, x: 0, y: 0.07 },
};

export function reviewTextCssColor(hex: string, opacity: number) {
  const red = Number.parseInt(hex.slice(1, 3), 16);
  const green = Number.parseInt(hex.slice(3, 5), 16);
  const blue = Number.parseInt(hex.slice(5, 7), 16);
  return `rgba(${red}, ${green}, ${blue}, ${opacity})`;
}

export function textAppearanceField(key: string, style: ReviewTextAppearance) {
  const [group, field] = key.split('.');
  const reason =
    group === 'background' && field !== 'mode'
      ? style.background.mode === 'none'
        ? 'background-disabled'
        : field === 'radius' && style.background.mode !== 'block'
          ? 'requires-block'
          : undefined
      : (group === 'shadow' || group === 'outline') && field !== 'enabled' && !style[group].enabled
        ? group + '-disabled'
        : undefined;
  const state = { active: !reason, ...(reason ? { reason } : {}) };
  if (key === 'family')
    return { ...state, values: REVIEW_TEXT_FONT_FAMILIES, weights: reviewTextTypefaces };
  if (key === 'weight') {
    const { minWeight: min, maxWeight: max } = reviewTextWeightRange(style.family);
    return { ...state, min, max, step: 1 };
  }
  if (key === 'align') return { ...state, values: reviewTextAppearanceSchema.shape.align.options };
  if (key === 'background.mode')
    return { ...state, values: reviewTextAppearanceSchema.shape.background.shape.mode.options };
  if (field === 'enabled') return { ...state, values: [true, false] };
  if (field === 'color') return { ...state, format: '#RRGGBB' };
  if (Object.hasOwn(textAppearanceRanges, key))
    return { ...state, ...textAppearanceRanges[key as keyof typeof textAppearanceRanges] };
  return state;
}
