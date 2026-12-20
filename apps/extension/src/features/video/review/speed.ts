/** Presets shared by the picker and preset-only source-edit commands. */
export const REVIEW_SPEED_RATES = [0.0625, 0.125, 0.25, 0.5, 0.75, 1.25, 1.5, 2, 4, 8, 16] as const;
export type ReviewSpeedRate = (typeof REVIEW_SPEED_RATES)[number];

export const MIN_SEQUENCE_RATE = Math.min(...REVIEW_SPEED_RATES);
export const MAX_SEQUENCE_RATE = Math.max(...REVIEW_SPEED_RATES);

/** Stretching a clip can produce any finite ratio within the supported playback range. */
export function isSequenceRate(value: unknown): value is number {
  return typeof value === 'number' && value >= MIN_SEQUENCE_RATE && value <= MAX_SEQUENCE_RATE;
}

export function isReviewSpeedRate(value: unknown): value is ReviewSpeedRate {
  return REVIEW_SPEED_RATES.some((rate) => rate === value);
}
