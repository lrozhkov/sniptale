import {
  backgroundFields,
  isBackgroundChannel,
  windowChannels,
  type BackgroundChannel,
} from '@sniptale/runtime-contracts/video/background';
import { windowValues, type WindowLayout } from './window-motion';
import { normalizePaintColor, type Gradient } from '@sniptale/foundation/paint';
import type { VideoSceneBackgroundMotion } from '../types/layout';
import { isBoundedNumber, isRecord } from '../validation/primitives';
import {
  interpolateNumber,
  lerpHexRgba,
  parsePropertyKeys,
  sampleProperty,
  type PropertyKey,
} from '../motion/property-keys';

type Keys = NonNullable<VideoSceneBackgroundMotion['keys']>;
export type { BackgroundChannel };
type Surface = {
  layout?: WindowLayout;
  color?: string;
  gradient?: Gradient;
  motion?: VideoSceneBackgroundMotion;
};
function scalarRule({ min, max }: { min: number; max: number }) {
  return {
    accepts: (v: unknown): v is number => isBoundedNumber(v, min, max),
    interpolate: interpolateNumber,
  };
}
const angleRule = scalarRule(backgroundFields.angle);
const colorRule = {
  accepts: (v: unknown): v is string => typeof v === 'string' && /^#[a-f0-9]{8}$/i.test(v),
  interpolate: lerpHexRgba,
};

export function parseBackgroundKeys(raw: unknown): Keys | null {
  if (!isRecord(raw)) return null;
  const keys: Keys = {};
  const ids = new Set<string>();
  for (const [field, entries] of Object.entries(raw)) {
    if (!isBackgroundChannel(field)) return null;
    if (
      field === 'firstColor' ||
      field === 'lastColor' ||
      field === 'solidColor' ||
      field === 'shadowColor'
    ) {
      const parsed = parsePropertyKeys(entries, 86400, colorRule);
      if (!parsed) return null;
      keys[field] = parsed;
    } else {
      const parsed = parsePropertyKeys(entries, 86400, scalarRule(backgroundFields[field]));
      if (!parsed) return null;
      keys[field] = parsed;
    }
    for (const key of keys[field]!) {
      if (ids.has(key.id)) return null;
      ids.add(key.id);
    }
  }
  return ids.size ? keys : null;
}

export function backgroundChannels(paint: Surface): BackgroundChannel[] {
  const channels = paintChannels(paint);
  return paint.layout ? [...channels, ...windowChannels] : channels;
}

function paintChannels(paint: Surface): BackgroundChannel[] {
  if (paint.gradient)
    return paint.gradient.type === 'radial'
      ? ['firstColor', 'lastColor']
      : ['firstColor', 'lastColor', 'angle'];
  return paint.color !== undefined ? ['solidColor'] : [];
}

/** Sample on the result clock before applying drift, waves or the Native gradient preset. */
export function sampleBackgroundPaint<T extends Surface>(paint: T, time: number): T {
  const keys = paint.motion?.keys;
  if (!keys || !paint.motion) return paint;
  const { keys: _keys, ...motion } = paint.motion;
  const gradient = paint.gradient;
  if (!gradient) {
    if (paint.color === undefined || !keys.solidColor) return { ...paint, motion };
    return {
      ...paint,
      motion,
      color: sampleProperty(paint.color, keys.solidColor, time, colorRule),
    };
  }
  const next = { ...gradient };
  if (keys.angle) {
    if (next.type === 'linear')
      next.angle = sampleProperty(next.angle, keys.angle, time, angleRule);
    if (next.type === 'conic')
      next.startAngle = sampleProperty(next.startAngle, keys.angle, time, angleRule);
  }
  if (keys.firstColor || keys.lastColor) {
    next.stops = gradient.stops.slice();
    const update = (index: number, curve: PropertyKey<string>[] | undefined) => {
      const stop = next.stops[index];
      if (stop && curve)
        next.stops[index] = { ...stop, color: sampleProperty(stop.color, curve, time, colorRule) };
    };
    update(0, keys.firstColor);
    update(next.stops.length - 1, keys.lastColor);
  }
  return { ...paint, motion, gradient: next };
}

export function backgroundValues(paint: Surface, time?: number) {
  const { color, gradient } = time === undefined ? paint : sampleBackgroundPaint(paint, time);
  const values: Partial<Record<BackgroundChannel, string | number>> = {};
  if (color !== undefined) values.solidColor = color;
  if (gradient) {
    values.firstColor = gradient.stops[0]!.color;
    values.lastColor = gradient.stops[gradient.stops.length - 1]!.color;
    if (gradient.type === 'linear') values.angle = gradient.angle;
    if (gradient.type === 'conic') values.angle = gradient.startAngle;
  }
  if (paint.layout)
    Object.assign(
      values,
      windowValues(paint.layout, time === undefined ? undefined : paint.motion?.keys, time)
    );
  return values;
}

type Change = {
  property: BackgroundChannel;
  at: number;
  value: string | number | null;
  transition?: PropertyKey<number>['transition'] | undefined;
};
export function editBackgroundKeys(
  paint: Surface,
  changes: readonly Change[]
): VideoSceneBackgroundMotion {
  const { keys: prior, ...preset } = paint.motion ?? { mode: 'none', speed: 50, intensity: 50 };
  const channels = backgroundChannels(paint);
  const draft: Partial<Record<BackgroundChannel, PropertyKey<number | string>[]>> = { ...prior };
  const touched = new Set<string>();
  for (const { property, at, value, transition } of changes) {
    const address = property + '/' + at;
    if (!channels.includes(property) || touched.has(address))
      throw new Error('invalid-background-channel-or-time');
    touched.add(address);
    const curve = draft[property] ?? [];
    const current = curve.find((k) => k.at === at);
    const next = curve.filter((k) => k !== current);
    if (value === null) {
      if (!current) throw new Error('background-key-not-found');
    } else {
      const normalized = typeof value === 'string' ? normalizePaintColor(value) : value;
      if (normalized == null) throw new Error('invalid-background-value');
      next.push({
        id: current?.id ?? crypto.randomUUID(),
        at,
        value: normalized,
        transition: transition ?? current?.transition ?? 'linear',
      });
      next.sort((a, b) => a.at - b.at);
    }
    if (next.length) draft[property] = next;
    else delete draft[property];
  }
  if (!Object.keys(draft).length) return preset;
  const keys = parseBackgroundKeys(draft);
  if (!keys) throw new Error('invalid-background-keys');
  return { ...preset, keys };
}
