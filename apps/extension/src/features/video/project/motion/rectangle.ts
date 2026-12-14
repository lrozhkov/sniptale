import { canSnapKey } from '../../audio/rhythm';
import {
  liveFields,
  isLiveField,
  validKeySpeed,
  type KeySpeed,
} from '@sniptale/runtime-contracts/video/rectangle';
import {
  validNativeLive,
  acceptsLiveMotion,
  type NativeLiveRegion,
  type LiveValues,
} from './live-region';

import { rectangleFields, rectangleColor } from '@sniptale/runtime-contracts/video/rectangle';
import { isBoundedNumber, isRecord } from '../validation/primitives';
import {
  speedWeights,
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
  sourceX: scalar(liveFields.sourceX),
  sourceY: scalar(liveFields.sourceY),
  sourceWidth: scalar(liveFields.sourceWidth),
  sourceHeight: scalar(liveFields.sourceHeight),
  shadow: scalar(liveFields.shadow),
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

type AllValues = {
  [K in keyof typeof rectangleProperties]: (typeof rectangleProperties)[K]['initial'];
};
export type RectangleValues = Omit<AllValues, keyof LiveValues> & Partial<LiveValues>;
type RectangleKeys = {
  [K in keyof AllValues]?: PropertyKey<AllValues[K]>[];
};

export type RectangleMotion = {
  fullFrame: boolean;
  keys?: RectangleKeys;
};

export type NativeRectangleMotion = RectangleMotion & {
  live?: NativeLiveRegion;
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
    (value['live'] === undefined || validNativeLive(value['live'])) &&
    acceptsLiveMotion(value['live'] !== undefined, keys) &&
    (dormant === undefined || dormant === true) &&
    Object.keys(value).every((key) =>
      ['duration', 'id', 'enabled', 'fullFrame', 'dormant', 'keys', 'live'].includes(key)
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
      else frame[name] = sampleProperty(base[name]!, keys[name], time, rectangleProperties[name]);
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

interface RectangleTarget {
  transform: ReturnType<typeof rectangleTransform>;
  shapeType?: string;
  style: { fillColor: string; borderRadius: number; strokeColor?: string };
  rectangle?: NativeRectangleMotion;
}
export function nativeRectangleValues(
  clip: RectangleTarget,
  plane: { width: number; height: number },
  elapsed: number
) {
  const { transform, style } = clip;
  return sampleRectangle(
    {
      x: transform.x / plane.width,
      y: transform.y / plane.height,
      width: transform.width / plane.width,
      height: transform.height / plane.height,
      rotation: transform.rotation,
      opacity: transform.opacity,
      fill:
        clip.shapeType === 'LINE' || clip.shapeType === 'ARROW'
          ? (style.strokeColor ?? style.fillColor)
          : style.fillColor,
      radius: style.borderRadius,
      ...(clip.rectangle?.live ?? {}),
    },
    clip.rectangle ?? { fullFrame: false },
    elapsed
  );
}

export function setRectanglePoint(
  curve: PropertyKey<string | number>[],
  at: number,
  value: number | string,
  transition?: PropertyKey<number>['transition'],
  speed?: KeySpeed
) {
  const index = curve.findIndex((key) => key.at === at);
  const prev = curve[index];
  curve[index < 0 ? curve.length : index] = {
    at,
    value,
    id: prev?.id ?? crypto.randomUUID(),
    transition: speed ? 'ease-in-out' : (transition ?? prev?.transition ?? 'linear'),
    ...(speed
      ? { easeWeights: speedWeights(speed) }
      : prev?.easeWeights && !transition
        ? { easeWeights: prev.easeWeights }
        : {}),
  };
}

export interface RectanglePointEdit {
  previous: NativeRectangleMotion;
  speed?: KeySpeed | undefined;
  moveTo?: number;
  property: keyof RectangleValues;
  at: number;
  value: number | string | null;
  transition?: PropertyKey<number>['transition'] | undefined;
}

export function changeNativeRectangle<T extends RectangleTarget>(
  clip: T,
  plane: { width: number; height: number },
  edit: RectanglePointEdit
): T | null {
  const motion = clip.rectangle;
  if (!motion) return null;
  const { property, at, value, transition } = edit;
  if (
    (edit.speed !== undefined &&
      (!validKeySpeed(edit.speed) ||
        transition !== undefined ||
        value === null ||
        edit.moveTo !== undefined)) ||
    !isRectangleProperty(property) ||
    motion.dormant ||
    !motion.enabled ||
    (isLiveField(property) && !motion.live) ||
    (motion.live && property === 'fill') ||
    (motion.fullFrame && !isLiveField(property) && property !== 'fill' && property !== 'opacity') ||
    !isBoundedNumber(at, 0, motion.duration) ||
    JSON.stringify(motion) !== JSON.stringify(edit.previous)
  )
    return null;
  const { keys: prior, ...base } = motion;
  const keys = { ...prior };
  const curve: PropertyKey<number | string>[] = [...(keys[property] ?? [])];
  if (edit.moveTo !== undefined) {
    const index = curve.findIndex((k) => k.at === at);
    if (!canSnapKey(curve, index, motion.duration, edit.moveTo)) return null;
    curve[index] = { ...curve[index]!, at: edit.moveTo };
  } else if (value === null) {
    const index = curve.findIndex((k) => k.at === at);
    if (index < 0) return null;
    curve.splice(index, 1);
  } else {
    setRectanglePoint(curve, at, value, transition, edit.speed);
    curve.sort((a, b) => a.at - b.at);
  }
  delete keys[property];
  const next = { ...keys, ...(curve.length ? { [property]: curve } : {}) };
  const parsed = Object.keys(next).length ? parseRectangleKeys(next, motion.duration) : undefined;
  if (parsed === null) return null;
  const rectangle = parsed ? { ...base, keys: parsed } : base;
  if (JSON.stringify(rectangle) === JSON.stringify(motion)) return null;
  if (curve.length) return { ...clip, rectangle };
  // Keep the last sampled value on just this channel when it becomes static.
  const frame = nativeRectangleValues(clip, plane, at);
  if (isLiveField(property)) {
    const live = { ...motion.live!, [property]: frame[property]! };
    return validNativeLive(live) ? { ...clip, rectangle: { ...rectangle, live } } : null;
  }
  if (property === 'fill')
    return {
      ...clip,
      rectangle,
      style: {
        ...clip.style,
        ...(clip.shapeType === 'LINE' || clip.shapeType === 'ARROW'
          ? { strokeColor: frame.fill }
          : { fillColor: frame.fill }),
      },
    };
  if (property === 'radius')
    return { ...clip, rectangle, style: { ...clip.style, borderRadius: frame.radius } };
  return {
    ...clip,
    rectangle,
    transform: { ...clip.transform, [property]: rectangleTransform(frame, plane)[property] },
  };
}
