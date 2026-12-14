import { rectangleFields, rectangleColor } from '@sniptale/runtime-contracts/video/rectangle';
import { isBoundedNumber, isRecord } from '../validation/primitives';
import {
  interpolateNumber,
  lerpHexRgba,
  parsePropertyKeys,
  sampleProperty,
  type PropertyKey,
} from './property-keys';

function scalar(rule: typeof rectangleFields.x) {
  return {
    ...rule,
    accepts: (value: unknown): value is number => isBoundedNumber(value, rule.min, rule.max),
    interpolate: interpolateNumber,
  };
}

export const rectangleProperties = {
  x: scalar(rectangleFields.x),
  y: scalar(rectangleFields.y),
  width: scalar(rectangleFields.width),
  height: scalar(rectangleFields.height),
  rotation: scalar(rectangleFields.rotation),
  radius: scalar(rectangleFields.radius),
  opacity: scalar(rectangleFields.opacity),
  fill: {
    ...rectangleFields.fill,
    accepts: (value: unknown): value is string =>
      typeof value === 'string' && rectangleColor.test(value),
    interpolate: lerpHexRgba,
  },
};

export type RectangleValues = {
  [K in keyof typeof rectangleProperties]: (typeof rectangleProperties)[K]['initial'];
};
type RectangleKeys = {
  [K in keyof RectangleValues]?: PropertyKey<RectangleValues[K]>[];
};

export type RectangleMotion = {
  fullFrame: boolean;
  keys?: RectangleKeys;
};

export type NativeRectangleMotion = RectangleMotion & {
  id: string;
  duration: number;
  enabled: boolean;
  dormant?: true;
};

export function parseRectangleKeys(raw: unknown, duration: number): RectangleKeys | null {
  if (!isRecord(raw) || !Object.keys(raw).length) return null;
  const keys: RectangleKeys = {};
  const ids = new Set<string>();
  for (const [field, values] of Object.entries(raw)) {
    if (!isRectangleProperty(field)) return null;
    if (field === 'fill') {
      const curve = parsePropertyKeys(values, duration, rectangleProperties.fill);
      if (!curve) return null;
      keys.fill = curve;
    } else {
      const curve = parsePropertyKeys(values, duration, rectangleProperties[field]);
      if (!curve) return null;
      keys[field] = curve;
    }
    for (const { id } of keys[field]!) {
      if (ids.has(id)) return null;
      ids.add(id);
    }
  }
  return keys;
}

export function isRectangleProperty(field: string): field is keyof RectangleValues {
  return Object.hasOwn(rectangleProperties, field);
}

export function validNativeRectangle(value: unknown): value is NativeRectangleMotion {
  if (!isRecord(value)) return false;
  const { duration, id, enabled, fullFrame, dormant, keys } = value;
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 256 &&
    id.trim() === id &&
    isBoundedNumber(duration, Number.MIN_VALUE, 86400) &&
    typeof enabled === 'boolean' &&
    typeof fullFrame === 'boolean' &&
    (dormant === undefined || dormant === true) &&
    Object.keys(value).every((key) =>
      ['duration', 'id', 'enabled', 'fullFrame', 'dormant', 'keys'].includes(key)
    ) &&
    (keys === undefined || !!parseRectangleKeys(keys, duration))
  );
}

export function sampleRectangle(
  base: RectangleValues,
  motion: RectangleMotion,
  time: number
): RectangleValues {
  const { keys, fullFrame } = motion;
  if (!keys && !fullFrame) return base;
  const frame = { ...base };
  if (keys) {
    for (const name in keys) {
      if (!isRectangleProperty(name)) continue;
      if (name === 'fill')
        frame.fill = sampleProperty(base.fill, keys.fill, time, rectangleProperties.fill);
      else frame[name] = sampleProperty(base[name], keys[name], time, rectangleProperties[name]);
    }
  }
  if (fullFrame) {
    frame.x = frame.y = frame.rotation = frame.radius = 0;
    frame.width = frame.height = 1;
  }
  return frame;
}

export function rectangleTransform(
  frame: RectangleValues,
  plane: { width: number; height: number }
) {
  return {
    x: frame.x * plane.width,
    y: frame.y * plane.height,
    width: frame.width * plane.width,
    height: frame.height * plane.height,
    opacity: frame.opacity,
    rotation: frame.rotation,
  };
}
export const MAX_RECTANGLE_KEYS = 16384;
export function rectangleKeyCount(motion: RectangleMotion) {
  return motion.keys ? Object.values(motion.keys).reduce((sum, curve) => sum + curve.length, 0) : 0;
}
