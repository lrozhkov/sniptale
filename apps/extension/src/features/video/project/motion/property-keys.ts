import { validKeySpeed, type KeySpeed } from '@sniptale/runtime-contracts/video/rectangle';
import type { QuickEditFocusKeyEasing } from '../types/interaction';
import { isBoundedNumber, isRecord } from '../validation/primitives';
import { cameraTransitionProgress } from './transitions';

export const MAX_PROPERTY_KEYS = 256;
export const isPropertyKeyId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;
export const propertyEasings = Object.freeze([
  'linear',
  'ease-in-out',
  'hold',
] as const satisfies readonly QuickEditFocusKeyEasing[]);
export const isPropertyEasing = (value: unknown): value is QuickEditFocusKeyEasing =>
  propertyEasings.some((easing) => easing === value);

// Two roundings on the 24-hour project clock. This is less than 40 picoseconds.
const KEY_TIME_EPSILON = 2 * Number.EPSILON * 86400;
type EaseWeights = [number, number, number];

export interface PropertyKey<T> {
  id: string;
  /** Seconds on the local clock of this curve. */
  at: number;
  value: T;
  transition: QuickEditFocusKeyEasing;
  /** Normalized coefficients of the derivative L(1-t) + Rt + Ct(1-t) after a trim. */
  easeWeights?: EaseWeights;
}

/** Cubic Bézier controls (1/3, start/3), (2/3, 1-end/3). Time is linear.
 * Integrating the stored speed polynomial gives the same curve after a trim. */
export function speedWeights(speed: KeySpeed): EaseWeights {
  if (!validKeySpeed(speed)) throw new Error('invalid-key-speed');
  const { start, end } = speed;
  const curvature = 3 * (2 - (start + end));
  const scale = Math.max(start, end, curvature);
  return [start / scale, end / scale, curvature / scale];
}

export function speedProgress(raw: number, weights: EaseWeights) {
  const [left, right, curvature] = weights;
  const middle = curvature / 6;
  const fraction =
    (raw * (left * (1 - raw / 2) + (right * raw) / 2 + middle * raw * (3 - 2 * raw))) /
    ((left + right) / 2 + middle);
  return Math.min(1, fraction);
}

export function keySpeed(
  key: Pick<PropertyKey<unknown>, 'transition' | 'easeWeights'>
): KeySpeed | null {
  if (key.transition === 'hold') return null;
  if (key.transition === 'linear') return { start: 1, end: 1 };
  const [a, b, c] = key.easeWeights ?? [0, 0, 1];
  const area = (a + b) / 2 + c / 6;
  const start = a / area;
  return { start, end: Math.min(b / area, 2 - start) };
}

/** Editing only. A paused media clock can lose a fraction of a microsecond on seek. */
export function editablePropertyKey<T extends readonly { at: number }[]>(
  keys: T | undefined,
  time: number
): T[number] | undefined {
  let closest: T[number] | undefined;
  let distance = 1e-6;
  if (!keys) return undefined;
  for (const key of keys) {
    const delta = Math.abs(key.at - time);
    if (delta === 0) return key;
    if (delta < distance) {
      closest = key;
      distance = delta;
    }
  }
  return closest;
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
    if (
      !isRecord(item) ||
      Object.keys(item).some(
        (field) => !['id', 'at', 'value', 'transition', 'easeWeights'].includes(field)
      ) ||
      !Object.hasOwn(item, 'value')
    )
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
    const key: PropertyKey<T> = { id, at, value, transition };
    if (Object.hasOwn(item, 'easeWeights')) {
      const weights = item['easeWeights'];
      if (
        transition !== 'ease-in-out' ||
        !Array.isArray(weights) ||
        weights.length !== 3 ||
        !isBoundedNumber(weights[0], 0, 1) ||
        !isBoundedNumber(weights[1], 0, 1) ||
        !isBoundedNumber(weights[2], 0, 1) ||
        Math.max(weights[0], weights[1], weights[2]) !== 1
      )
        return null;
      key.easeWeights = [weights[0], weights[1], weights[2]];
    }
    ids.add(id);
    keys.push(key);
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
  if (!to || from.at === time) return from.value;
  if (to.at - time <= KEY_TIME_EPSILON) return to.value;
  if (from.transition === 'hold' || !rule.interpolate) return from.value;
  const raw = (time - from.at) / (to.at - from.at);
  if (from.transition === 'ease-in-out' && from.easeWeights) {
    return rule.interpolate(from.value, to.value, speedProgress(raw, from.easeWeights));
  }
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

// Subtraction of a decimal origin can place an exact edge just beyond its key.
function keyBoundary(keys: readonly { at: number }[], edge: number, origin: number) {
  const local = edge - origin;
  const index = propertyKeyAtOrBefore(keys, local);
  const tolerance = KEY_TIME_EPSILON;
  const prev = keys[index],
    next = keys[index + 1];
  if (prev && local - prev.at <= tolerance) return prev.at;
  if (next && next.at - local <= tolerance) return next.at;
  return local;
}

function retainedEase<T>(
  key: PropertyKey<T>,
  stop: number,
  at: number,
  end: number
): EaseWeights | undefined {
  if (at === key.at && end >= stop) return key.easeWeights;
  const [left, right, curvature] = key.easeWeights ?? [0, 0, 1];
  // Restrict the derivative to the visible interval before normalizing. This avoids
  // subtracting nearly equal eased values on successive cuts near a flat endpoint.
  const slope = (time: number) => {
    const t = (time - key.at) / (stop - key.at);
    const rest = (stop - time) / (stop - key.at);
    return left * rest + right * t + curvature * t * rest;
  };
  const last = Math.min(stop, end);
  const a = slope(at),
    b = slope(last);
  const c = curvature * ((last - at) / (stop - key.at)) ** 2;
  const scale = Math.max(a, b, c);
  if (!scale) throw new Error('invalid-key-range');
  return [a / scale, b / scale, c / scale];
}

/** Relocate the two surrounding keys to the cut edges without restarting a smooth transition. */
export function slicePropertyKeys<T>(
  keys: readonly PropertyKey<T>[],
  resultStart: number,
  resultEnd: number,
  rule: PropertyRule<T>,
  origin = 0
): PropertyKey<T>[] {
  if (
    !keys.length ||
    !Number.isFinite(resultStart) ||
    !Number.isFinite(resultEnd) ||
    !Number.isFinite(origin) ||
    resultStart < origin ||
    resultStart >= resultEnd
  )
    throw new Error('invalid-key-range');
  const start = keyBoundary(keys, resultStart, origin);
  const end = keyBoundary(keys, resultEnd, origin);
  const first = Math.max(0, propertyKeyAtOrBefore(keys, start));
  const tail = propertyKeyAtOrBefore(keys, end);
  const last = keys[tail]?.at === end ? tail : Math.min(keys.length - 1, tail + 1);
  const result: PropertyKey<T>[] = [];
  for (let i = first; i <= last; i++) {
    const source = keys[i]!;
    const at = Math.max(start, Math.min(end, source.at));
    const key: PropertyKey<T> = {
      id: source.id,
      at:
        at === start
          ? 0
          : at === end
            ? resultEnd - resultStart
            : resultStart === origin
              ? at
              : origin + at - resultStart,
      value: source.at === at ? source.value : sampleProperty(source.value, keys, at, rule),
      transition: source.transition,
    };
    if (i < last && source.transition === 'ease-in-out') {
      const weights = retainedEase(source, keys[i + 1]!.at, at, end);
      if (weights) key.easeWeights = weights;
    }
    result.push(key);
  }
  return result;
}
