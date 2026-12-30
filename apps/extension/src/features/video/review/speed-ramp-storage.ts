import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { z } from 'zod';
import { sameReviewValue } from './history-equality';
import { SpeedRamp, type StoredSpeedRamp } from './speed-ramp';

/** Only a version-aware reader may opt in. JSON fields cannot change the reader. */
export const readSpeedRamps = Symbol('readSpeedRamps');
export type RampFormat = typeof readSpeedRamps;

const time = z.number().nonnegative();
const edges = { inSeconds: time, outSeconds: time };
const motion = z.object({
  curve: z.enum(['smooth', 'linear']),
  sourceStart: time,
  sourceEnd: time,
  seconds: time.positive(),
  coverage: z.strictObject({ offset: time, length: time.positive() }).exactOptional(),
  ...edges,
});
export const storedSpeedRamp = z.strictObject({
  version: z.literal(1),
  mode: z.enum(['speed', 'duration']),
  ...motion.shape,
  windowStart: time,
  windowEnd: time,
  requested: z.strictObject(edges).exactOptional(),
});

/** Validate against the enclosing source window, including a zero-width hold slice. */
export function parseSpeedRamp(
  value: unknown,
  rate: number,
  start: number,
  end: number,
  sourceDuration: number
): StoredSpeedRamp | null {
  const result = storedSpeedRamp.safeParse(value);
  if (!result.success || result.data.sourceEnd > sourceDuration) return null;
  try {
    SpeedRamp.restore(result.data, rate, start, end);
    return result.data;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/** Voiceover retains the derived window. Recompute every field and compare the entire input. */
export function parseSpeedWindow(value: unknown, rate: number, start: number, end: number) {
  if (!isRecord(value)) return null;
  const parsed = motion.safeParse(value['profile']);
  if (!parsed.success) return null;
  try {
    const expected = SpeedRamp.fromMotion(parsed.data, rate).window(start, end);
    return sameReviewValue(value, expected) ? expected : null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
