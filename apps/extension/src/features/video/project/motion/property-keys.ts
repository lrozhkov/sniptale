import type { QuickEditFocusKeyEasing } from '../types/interaction';
import { isBoundedNumber, isRecord } from '../validation/primitives';
import { cameraTransitionProgress } from './transitions';

export const MAX_PROPERTY_KEYS = 256;
export const isPropertyKeyId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;
export const isPropertyEasing = (value: unknown): value is QuickEditFocusKeyEasing =>
  value === 'linear' || value === 'ease-in-out' || value === 'hold';

export interface PropertyKey<T> {
  id: string;
  /** Seconds on the authored clock. A trim changes the clock mapping, not these times. */
  at: number;
  value: T;
  transition: QuickEditFocusKeyEasing;
}

type PropertyRule<T> = {
  accepts: (value: unknown) => value is T;
  interpolate?: (left: T, right: T, progress: number) => T;
};

export function parsePropertyKeys<T>(
  raw: unknown,
  duration: number,
  rule: PropertyRule<T>
): PropertyKey<T>[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_PROPERTY_KEYS) return null;
  const keys: PropertyKey<T>[] = [];
  const ids = new Set<string>();
  let previous = -1;
  for (const entry of raw) {
    const item: unknown = entry;
    if (!isRecord(item) || Object.keys(item).length !== 4 || !Object.hasOwn(item, 'value'))
      return null;
    const { id, at, value, transition } = item;
    if (
      !isPropertyKeyId(id) ||
      ids.has(id) ||
      !isBoundedNumber(at, 0, duration) ||
      at <= previous ||
      !isPropertyEasing(transition) ||
      (!rule.interpolate && transition !== 'hold') ||
      !rule.accepts(value)
    )
      return null;
    ids.add(id);
    keys.push({ id, at, value, transition });
    previous = at;
  }
  return keys;
}

/** Upper bound minus one. Returns -1 before the first key. */
export function propertyKeyAtOrBefore(keys: readonly { at: number }[], time: number) {
  let low = 0;
  let high = keys.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (keys[mid]!.at <= time) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

export function sampleProperty<T>(
  base: T,
  keys: readonly PropertyKey<T>[] | undefined,
  time: number,
  rule: PropertyRule<T>
): T {
  if (!keys?.length) return base;
  const index = propertyKeyAtOrBefore(keys, time);
  if (index < 0) return keys[0]!.value;
  const from = keys[index]!;
  const to = keys[index + 1];
  if (!to || from.at === time || from.transition === 'hold' || !rule.interpolate) return from.value;
  const raw = (time - from.at) / (to.at - from.at);
  return rule.interpolate(from.value, to.value, cameraTransitionProgress(raw, from.transition));
}

export const interpolateNumber = (from: number, to: number, t: number) => from + (to - from) * t;

type Point = { x: number; y: number };

export function interpolatePoint(from: Point, to: Point, t: number): Point {
  return { x: interpolateNumber(from.x, to.x, t), y: interpolateNumber(from.y, to.y, t) };
}

export function lerpHexRgba(fromHex: string, toHex: string, t: number): string {
  if (t <= 0) return fromHex;
  if (t >= 1) return toHex;
  let result = '#';
  for (let offset = 1; offset < 9; offset += 2) {
    const a = parseInt(fromHex.slice(offset, offset + 2), 16);
    const b = parseInt(toHex.slice(offset, offset + 2), 16);
    const channel = Math.max(0, Math.min(255, Math.round(interpolateNumber(a, b, t))));
    result += channel.toString(16).padStart(2, '0');
  }
  return result;
}

export function removePropertyKey<T>(base: T, keys: readonly PropertyKey<T>[], id: string) {
  const remaining = keys.filter((key) => key.id !== id);
  if (remaining.length === keys.length) throw new Error('missing-key');
  return remaining.length ? { base, keys: remaining } : { base: keys[0]!.value };
}

export function duplicatePropertyKeys<T>(keys: readonly PropertyKey<T>[]) {
  return keys.map((key) => ({
    ...key,
    id: crypto.randomUUID(),
    value: structuredClone(key.value),
  }));
}
