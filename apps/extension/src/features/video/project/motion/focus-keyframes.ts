import { validKeySpeed, type KeySpeed } from '@sniptale/runtime-contracts/video/rectangle';
import { defaultVirtualCamera, cameraAxes, travelCamera } from './virtual-camera';
import {
  MAX_PROPERTY_KEYS,
  speedProgress,
  speedWeights,
  interpolateNumber as lerp,
  isPropertyEasing,
  isPropertyKeyId,
  lerpHexRgba,
  propertyKeyAtOrBefore,
} from './property-keys';
import type {
  QuickEditCameraTransform,
  QuickEditSpotlightKeyPayload,
  QuickEditLensKeyPayload,
  QuickEditBorderKeyPayload,
  QuickEditZoomFocusKey,
  QuickEditSpotlightFocusKey,
  QuickEditLensFocusKey,
  QuickEditBorderFocusKey,
  QuickEditSpatialFocusKey,
  QuickEditFocusKey,
} from '../types/interaction';
export type {
  QuickEditCameraTransform,
  QuickEditFocusKeyEasing,
  QuickEditSpotlightKeyPayload,
  QuickEditLensKeyPayload,
  QuickEditBorderKeyPayload,
  QuickEditZoomFocusKey,
  QuickEditSpotlightFocusKey,
  QuickEditLensFocusKey,
  QuickEditBorderFocusKey,
  QuickEditSpatialFocusKey,
  QuickEditFocusKey,
} from '../types/interaction';
import { cameraTransitionProgress } from './transitions';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isBoundedNumber, isUnitInterval } from '../validation/primitives';
import { parseMotionBlurSetting } from './blur';

import {
  blendLens,
  hasCameraPerspective,
  parseCameraDepth,
  parseCameraPerspective,
  parseCursorCompositionSettings,
  type CameraDepthOfField,
  type CameraPerspective,
} from './spatial';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
  parseQuickEditBorder,
  parseQuickEditSpotlight,
  type QuickEditBorder,
  type QuickEditSpotlight,
} from '../scene/focus-appearance';
import {
  sampleFocusTrajectory,
  smoothFocusSpan,
  type FocusTrajectorySpan,
} from './focus-trajectory';
export const MAX_QUICK_EDIT_FOCUS_KEYS = MAX_PROPERTY_KEYS;
function usesLens(value: unknown): boolean {
  return isRecord(value) && ('camera' in value || 'travel' in value);
}

/** Use the same feature fence for the document, a linked slice and a restored history entry. */
export function usesCameraLens(region: unknown): boolean {
  if (!isRecord(region)) return false;
  const motion = region['spatialMotion'];
  const keys = region['keys'];
  return (
    usesLens(region['perspective']) ||
    (isRecord(motion) && usesLens(motion['end'])) ||
    (Array.isArray(keys) &&
      keys.length <= MAX_PROPERTY_KEYS &&
      keys.some((key) => isRecord(key) && usesLens(key['perspective'])))
  );
}

export function validCameraMode(region: Record<string, unknown>): boolean {
  return region['effect'] === '3d' || !usesCameraLens(region);
}

export const MIN_FOCUS_KEY_GAP = 0.001;

/** The sole discriminator for the retained focus collection. */
export function motionFocusFamily(region: {
  effect?: unknown;
  spotlight?: unknown;
  border?: unknown;
}) {
  return region.effect === '3d'
    ? '3d'
    : region.border
      ? 'border'
      : isRecord(region.spotlight) && region.spotlight['effect'] === 'magnify'
        ? 'lens'
        : region.spotlight
          ? 'spotlight'
          : 'zoom';
}

export function motionVisibilityFamily(family: ReturnType<typeof motionFocusFamily>) {
  return family === 'border' || family === 'spotlight' ? 'graphics' : 'view';
}

export function motionRegionFamily(region: Parameters<typeof motionFocusFamily>[0]) {
  return motionVisibilityFamily(motionFocusFamily(region));
}

type QuickEditFocusFamily = 'zoom' | 'spotlight' | 'lens' | 'border' | '3d';
export const isFocusKeyId = isPropertyKeyId;

const hasOnlyKeys = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));

const AREA_FIELDS: readonly string[] = ['x', 'y', 'width', 'height'];
const TRANSFORM_FIELDS: readonly string[] = ['scale', 'centerX', 'centerY'];
const MOTION_BLUR_FIELDS: readonly string[] = ['enabled', 'strength'];
const SPOTLIGHT_FIELDS: readonly string[] = ['area', 'effect', 'strength', 'blur', 'roundness'];
const LENS_FIELDS: readonly string[] = [
  'area',
  'magnification',
  'lensOptics',
  'lensShape',
  'lensEdgeWidth',
  'roundness',
];
const BORDER_FIELDS: readonly string[] = ['area', 'color', 'width', 'roundness', 'style'];
const PERSPECTIVE_FIELDS: readonly string[] = [
  'camera',
  'travel',
  'enabled',
  'rotateX',
  'rotateY',
  'rotateZ',
  'strength',
];
const DEPTH_FIELDS: readonly string[] = [
  'enabled',
  'mode',
  'x',
  'y',
  'width',
  'softness',
  'strength',
];
const CURSOR_COMPOSITION_FIELDS: readonly string[] = ['mode', 'amount', 'smoothness'];

export function usesFocusSpeed(region: unknown) {
  return (
    isRecord(region) &&
    Array.isArray(region['keys']) &&
    region['keys'].some((k: unknown) => isRecord(k) && k['speed'] !== undefined)
  );
}

function parseSpeed(value: unknown): KeySpeed | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ['start', 'end'])) return null;
  const { start, end } = value;
  if (typeof start !== 'number' || typeof end !== 'number' || !validKeySpeed({ start, end }))
    return null;
  return { start, end };
}

const KEY_FIELDS: Record<QuickEditFocusFamily, readonly string[]> = {
  zoom: ['id', 'at', 'family', 'transition', 'speed', 'transform', 'motionBlur'],
  spotlight: ['id', 'at', 'family', 'transition', 'speed', 'spotlight'],
  lens: ['id', 'at', 'family', 'transition', 'speed', 'spotlight'],
  border: ['id', 'at', 'family', 'transition', 'speed', 'border'],
  '3d': [
    'id',
    'at',
    'family',
    'transition',
    'speed',
    'perspective',
    'depthOfField',
    'cursorComposition',
  ],
};

function parseZoomKeyTransform(value: unknown): QuickEditCameraTransform | null {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, TRANSFORM_FIELDS) ||
    !isBoundedNumber(value['scale'], 1, 4) ||
    !isUnitInterval(value['centerX']) ||
    !isUnitInterval(value['centerY'])
  )
    return null;
  return { scale: value['scale'], centerX: value['centerX'], centerY: value['centerY'] };
}

function parseSpotlightKeyPayload(value: unknown): QuickEditSpotlightKeyPayload | null {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, SPOTLIGHT_FIELDS) ||
    !isRecord(value['area']) ||
    !hasOnlyKeys(value['area'], AREA_FIELDS) ||
    (value['effect'] !== 'dim' && value['effect'] !== 'blur')
  )
    return null;
  const parsed = parseQuickEditSpotlight({ ...value, reveal: 'fade', exitReveal: 'fade' });
  if (!parsed || (parsed.effect !== 'dim' && parsed.effect !== 'blur')) return null;
  return {
    area: parsed.area,
    effect: parsed.effect,
    strength: parsed.strength,
    blur: parsed.blur,
    roundness: parsed.roundness,
  };
}

function parseLensKeyPayload(value: unknown): QuickEditLensKeyPayload | null {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, LENS_FIELDS) ||
    !isRecord(value['area']) ||
    !hasOnlyKeys(value['area'], AREA_FIELDS)
  )
    return null;
  const defaults = createQuickEditSpotlight();
  const parsed = parseQuickEditSpotlight({
    ...value,
    effect: 'magnify',
    strength: defaults.strength,
    blur: defaults.blur,
    reveal: 'fade',
    exitReveal: 'fade',
  });
  if (!parsed) return null;
  return {
    area: parsed.area,
    ...(parsed.magnification === undefined ? {} : { magnification: parsed.magnification }),
    ...(parsed.lensOptics === undefined ? {} : { lensOptics: parsed.lensOptics }),
    ...(parsed.lensShape === undefined ? {} : { lensShape: parsed.lensShape }),
    ...(parsed.lensEdgeWidth === undefined ? {} : { lensEdgeWidth: parsed.lensEdgeWidth }),
    roundness: parsed.roundness,
  };
}

function parseBorderKeyPayload(value: unknown): QuickEditBorderKeyPayload | null {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, BORDER_FIELDS) ||
    !isRecord(value['area']) ||
    !hasOnlyKeys(value['area'], AREA_FIELDS)
  )
    return null;
  const defaults = createQuickEditBorder();
  const parsed = parseQuickEditBorder({
    ...value,
    reveal: defaults.reveal,
    exitReveal: defaults.exitReveal,
    loop: defaults.loop,
    motion: defaults.motion,
    period: defaults.period,
    segmentPercent: defaults.segmentPercent,
  });
  if (!parsed) return null;
  return {
    area: parsed.area,
    color: parsed.color,
    width: parsed.width,
    roundness: parsed.roundness,
    style: parsed.style,
  };
}

/** Strict bounded parser for family-discriminated Focus keyframes. */
export function parseQuickEditFocusKeys(
  value: unknown,
  expectedFamily: QuickEditFocusFamily
): QuickEditFocusKey[] | undefined | null {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_QUICK_EDIT_FOCUS_KEYS)
    return null;
  const keys: QuickEditFocusKey[] = [];
  const ids = new Set<string>();
  let previousAt = -1;
  const allowedFields = KEY_FIELDS[expectedFamily];
  for (let index = 0; index < value.length; index++) {
    const raw: unknown = value[index];
    if (
      !isRecord(raw) ||
      !hasOnlyKeys(raw, allowedFields) ||
      raw['family'] !== expectedFamily ||
      !isFocusKeyId(raw['id']) ||
      ids.has(raw['id']) ||
      !isUnitInterval(raw['at']) ||
      raw['at'] <= previousAt
    )
      return null;
    const transition = raw['transition'];
    const isTerminal = index === value.length - 1;
    if (transition !== undefined && (isTerminal || !isPropertyEasing(transition))) return null;
    const speed = raw['speed'] === undefined ? undefined : parseSpeed(raw['speed']);
    if (speed === null || (speed && (isTerminal || transition === 'hold'))) return null;
    const base = {
      ...(speed ? { speed } : {}),
      id: raw['id'],
      at: raw['at'],
      ...(transition !== undefined ? { transition } : {}),
    };
    if (expectedFamily === 'zoom') {
      const transform = parseZoomKeyTransform(raw['transform']);
      if (!transform) return null;
      const rawMotionBlur = raw['motionBlur'];
      if (
        rawMotionBlur !== undefined &&
        (isTerminal || !isRecord(rawMotionBlur) || !hasOnlyKeys(rawMotionBlur, MOTION_BLUR_FIELDS))
      )
        return null;
      const motionBlur = parseMotionBlurSetting(rawMotionBlur);
      if (motionBlur === null) return null;
      keys.push({
        ...base,
        family: 'zoom',
        transform,
        ...(motionBlur ? { motionBlur } : {}),
      });
    } else if (expectedFamily === 'spotlight') {
      const spotlight = parseSpotlightKeyPayload(raw['spotlight']);
      if (!spotlight) return null;
      keys.push({ ...base, family: 'spotlight', spotlight });
    } else if (expectedFamily === 'lens') {
      const spotlight = parseLensKeyPayload(raw['spotlight']);
      if (!spotlight) return null;
      keys.push({ ...base, family: 'lens', spotlight });
    } else if (expectedFamily === 'border') {
      const border = parseBorderKeyPayload(raw['border']);
      if (!border) return null;
      keys.push({ ...base, family: 'border', border });
    } else {
      const rawPerspective = raw['perspective'];
      const rawDepth = raw['depthOfField'];
      const rawComposition = raw['cursorComposition'];
      if (!isRecord(rawPerspective) || !hasOnlyKeys(rawPerspective, PERSPECTIVE_FIELDS))
        return null;
      if (rawDepth !== undefined && (!isRecord(rawDepth) || !hasOnlyKeys(rawDepth, DEPTH_FIELDS)))
        return null;
      if (
        rawComposition !== undefined &&
        (!isRecord(rawComposition) || !hasOnlyKeys(rawComposition, CURSOR_COMPOSITION_FIELDS))
      )
        return null;
      const perspective = parseCameraPerspective(rawPerspective);
      const depthOfField = parseCameraDepth(rawDepth);
      const cursorComposition = parseCursorCompositionSettings(rawComposition);
      if (!perspective || depthOfField === null || cursorComposition === null) return null;
      keys.push({
        ...base,
        family: '3d',
        perspective,
        ...(depthOfField ? { depthOfField } : {}),
        ...(cursorComposition ? { cursorComposition } : {}),
      });
    }
    ids.add(base.id);
    previousAt = base.at;
  }
  return keys;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/** The speed curve controls progress on the outgoing path. Held and final keys have no curve. */
export function focusIntervalSpeed(
  keys: readonly QuickEditFocusKey[],
  index: number
): KeySpeed | null {
  const key = keys[index],
    next = keys[index + 1];
  if (!key || !next || key.transition === 'hold') return null;
  if (key.speed) return key.speed;
  const path =
    key.transition === 'linear' ||
    (index > 0 && smoothFocusSpan(keys[index - 1]!)) ||
    (keys[index + 2] && smoothFocusSpan(next));
  return path ? { start: 1, end: 1 } : { start: 0, end: 0 };
}

/** Samples the active key span at normalized phase u in [0, 1] without extrapolation. */
export function sampleQuickEditFocusKeySpan<T extends QuickEditFocusKey>(
  keys: readonly T[],
  phase: number
): FocusTrajectorySpan<T> | null {
  if (!keys.length) return null;
  const u = clamp01(phase);
  const first = keys[0]!;
  if (keys.length === 1 || !(u > first.at)) return { from: first, to: first, raw: 0, t: 0 };
  const last = keys[keys.length - 1]!;
  if (u >= last.at) return { from: last, to: last, raw: 0, t: 0 };
  const low = propertyKeyAtOrBefore(keys, u);
  const from = keys[low]!;
  const to = keys[low + 1]!;
  if (from.transition === 'hold') return { from, to: from, raw: 0, t: 0 };
  const span = to.at - from.at;
  const raw = span > 0 ? (u - from.at) / span : 1;
  const progress = from.speed ? speedProgress(raw, speedWeights(from.speed)) : raw;
  const previous =
    smoothFocusSpan(from) && low > 0 && smoothFocusSpan(keys[low - 1]!) ? keys[low - 1] : undefined;
  const next = smoothFocusSpan(from) && smoothFocusSpan(to) ? keys[low + 2] : undefined;
  // Multi-key trajectories use their own ramps. Retiming changes the sample, not the knots.
  const t =
    from.speed && !previous && !next
      ? progress
      : cameraTransitionProgress(progress, from.transition ?? 'ease-in-out');
  return {
    from,
    to,
    raw: progress,
    t,
    ...(previous ? { previous } : {}),
    ...(next ? { next } : {}),
  };
}

function normalizeRollAngle(angle: number): number {
  const normalized = ((((angle + 180) % 360) + 360) % 360) - 180;
  return normalized === -180 && angle > 0 ? 180 : normalized;
}

function shortestRollDelta(from: number, to: number): number {
  return ((((to - from + 540) % 360) + 360) % 360) - 180;
}

function interpolateSpatialPerspective(
  from: CameraPerspective,
  to: CameraPerspective,
  t: number
): CameraPerspective {
  if (t <= 0) return from;
  if (t >= 1) return to;
  if (!from.enabled && !to.enabled) {
    return { enabled: false, rotateX: 0, rotateY: 0, rotateZ: 0, strength: 0 };
  }
  const a = from.enabled
    ? from
    : { enabled: false, rotateX: 0, rotateY: 0, rotateZ: 0, strength: 0 };
  const b = to.enabled ? to : { enabled: false, rotateX: 0, rotateY: 0, rotateZ: 0, strength: 0 };
  if (from.travel || to.travel) return travelCamera(from, to, t);
  const rollDelta = shortestRollDelta(a.rotateZ, b.rotateZ);
  return {
    enabled: true,
    ...blendLens(from, to, t),
    rotateX: lerp(a.rotateX, b.rotateX, t),
    rotateY: lerp(a.rotateY, b.rotateY, t),
    rotateZ: normalizeRollAngle(a.rotateZ + rollDelta * t),
    strength: lerp(a.strength, b.strength, t),
  };
}

function sampleSpatialPerspective(
  duration: number,
  span: FocusTrajectorySpan<QuickEditSpatialFocusKey>
): CameraPerspective {
  const original = interpolateSpatialPerspective(
    span.from.perspective,
    span.to.perspective,
    span.t
  );
  if ((!span.previous && !span.next) || span.t <= 0 || span.t >= 1 || !original.enabled)
    return original;
  if (original.travel) return original;
  const roll = (key: QuickEditSpatialFocusKey) =>
    key.perspective.enabled ? (key.perspective.rotateZ ?? 0) : 0;
  const fromRoll = roll(span.from);
  const toRoll = fromRoll + shortestRollDelta(fromRoll, roll(span.to));
  const values = sampleFocusTrajectory(span, duration, (key) => {
    const p = key.perspective;
    const angle =
      key === span.next
        ? toRoll + shortestRollDelta(roll(span.to), roll(key))
        : key === span.previous
          ? fromRoll - shortestRollDelta(roll(key), fromRoll)
          : fromRoll + shortestRollDelta(fromRoll, roll(key));
    const lens = original.camera ? (p.camera ?? defaultVirtualCamera()) : undefined;
    return [
      p.enabled ? p.rotateX : 0,
      p.enabled ? p.rotateY : 0,
      angle,
      p.enabled ? p.strength : 0,
      ...(lens ? cameraAxes.map((axis) => lens[axis]) : []),
    ];
  })!;
  const [rotateX, rotateY, rotateZ, strength] = values;
  const camera = original.camera && { ...original.camera };
  if (camera) {
    for (const [i, axis] of cameraAxes.entries()) camera[axis] = values[i + 4]!;
  }
  return {
    enabled: true,
    ...(camera ? { camera } : {}),
    rotateX: rotateX!,
    rotateY: rotateY!,
    rotateZ: normalizeRollAngle(rotateZ!),
    strength: strength!,
  };
}

function interpolateSpatialDepth(
  from: CameraDepthOfField | undefined,
  to: CameraDepthOfField | undefined,
  t: number
): CameraDepthOfField | undefined {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const fromEnabled = Boolean(from?.enabled);
  const toEnabled = Boolean(to?.enabled);
  if (!fromEnabled && !toEnabled) return from ?? to;
  if (fromEnabled && toEnabled && from!.mode === to!.mode) {
    return {
      enabled: true,
      mode: from!.mode,
      x: lerp(from!.x, to!.x, t),
      y: lerp(from!.y, to!.y, t),
      width: lerp(from!.width, to!.width, t),
      softness: lerp(from!.softness, to!.softness, t),
      strength: lerp(from!.strength, to!.strength, t),
    };
  }
  if (fromEnabled && !toEnabled) {
    return { ...from!, strength: from!.strength * (1 - t) };
  }
  if (!fromEnabled && toEnabled) {
    return { ...to!, strength: to!.strength * t };
  }
  // Mode switch ('area' <-> 'depth') holds the outgoing mode until the target key is reached.
  return from;
}

function sampleSpatialDepth(
  duration: number,
  span: FocusTrajectorySpan<QuickEditSpatialFocusKey>
): CameraDepthOfField | undefined {
  const { from, to, t } = span;
  const original = interpolateSpatialDepth(from.depthOfField, to.depthOfField, t);
  if (
    (!span.previous && !span.next) ||
    t <= 0 ||
    t >= 1 ||
    !original?.enabled ||
    !from.depthOfField?.enabled ||
    !to.depthOfField?.enabled ||
    from.depthOfField.mode !== to.depthOfField.mode
  )
    return original;
  const values = sampleFocusTrajectory(span, duration, (key) => {
    const depth = key.depthOfField;
    return depth?.enabled && depth.mode === original.mode
      ? [depth.x, depth.y, depth.width, depth.softness, depth.strength]
      : null;
  });
  if (!values) return original;
  const [x, y, width, softness, strength] = values;
  return { ...original, x: x!, y: y!, width: width!, softness: softness!, strength: strength! };
}

export function sampleSpatialFocusKeys(
  keys: readonly QuickEditFocusKey[],
  phase: number,
  duration: number
) {
  const spatial = keys.filter((key): key is QuickEditSpatialFocusKey => key.family === '3d');
  const span = sampleQuickEditFocusKeySpan(spatial, phase);
  if (!span) return null;
  const { from, to, t } = span;
  const depthOfField = sampleSpatialDepth(duration, span);
  return {
    perspective: sampleSpatialPerspective(duration, span),
    ...(depthOfField ? { depthOfField } : {}),
    keepPerspectiveWindow:
      t > 0 &&
      t < 1 &&
      hasCameraPerspective(from.perspective) &&
      hasCameraPerspective(to.perspective),
  };
}

/** Translation in units of the unscaled camera window; clamping prevents empty camera edges. */
export function cameraTranslation(camera: QuickEditCameraTransform) {
  const offset = (center: number) =>
    Math.max(0, Math.min(camera.scale - 1, center * camera.scale - 0.5));
  return { x: offset(camera.centerX), y: offset(camera.centerY) };
}

/** Interpolates rendered translation before recovering a window-space center. */
export function interpolateZoomCamera(
  from: QuickEditCameraTransform,
  to: QuickEditCameraTransform,
  progress: number
): QuickEditCameraTransform {
  if (progress <= 0) return from;
  if (progress >= 1) return to;
  const scale = lerp(from.scale, to.scale, progress);
  const start = cameraTranslation(from);
  const end = cameraTranslation(to);
  return {
    scale,
    centerX: (lerp(start.x, end.x, progress) + 0.5) / scale,
    centerY: (lerp(start.y, end.y, progress) + 0.5) / scale,
  };
}

export function sampleZoomFocusKeys(
  keys: readonly QuickEditFocusKey[],
  phase: number,
  duration: number
) {
  const zoomKeys = keys.filter((key): key is QuickEditZoomFocusKey => key.family === 'zoom');
  if (!zoomKeys?.length) return null;
  const span = sampleQuickEditFocusKeySpan(zoomKeys, phase);
  if (!span) return null;
  if ((!span.previous && !span.next) || span.t <= 0 || span.t >= 1)
    return interpolateZoomCamera(span.from.transform, span.to.transform, span.t);
  const values = sampleFocusTrajectory(
    span,
    duration,
    (key) => {
      const { x, y } = cameraTranslation(key.transform);
      return [key.transform.scale, x, y];
    },
    ([scale, x, y]) => x! >= 0 && y! >= 0 && x! <= scale! - 1 && y! <= scale! - 1
  )!;
  const [scale, x, y] = values;
  const maxOffset = Math.max(0, scale! - 1);
  return {
    scale: scale!,
    centerX: (Math.max(0, Math.min(maxOffset, x!)) + 0.5) / scale!,
    centerY: (Math.max(0, Math.min(maxOffset, y!)) + 0.5) / scale!,
  };
}

/** Rescale the admitted follow path with the authored zoom, without fitting a new path per frame. */
export function sampleZoomFollow(
  nominal: number,
  authored: number,
  admitted: number,
  pan: { x: number; y: number }
) {
  const progress = nominal > 1 ? (authored - 1) / (nominal - 1) : 1;
  return {
    scale: 1 + (admitted - 1) * progress,
    pan: { x: progress * pan.x, y: progress * pan.y },
  };
}

function sampleFocusArea<T extends QuickEditFocusKey>(
  duration: number,
  span: FocusTrajectorySpan<T>,
  read: (key: T) => QuickEditSpotlight['area']
): QuickEditSpotlight['area'] {
  const values = sampleFocusTrajectory(
    span,
    duration,
    (key) => {
      const { x, y, width, height } = read(key);
      return [x, y, width, height];
    },
    ([x, y, width, height]) =>
      x! >= 0 &&
      y! >= 0 &&
      width! >= 0.01 &&
      height! >= 0.01 &&
      x! + width! <= 1.0000001 &&
      y! + height! <= 1.0000001
  )!;
  const [x, y, width, height] = values;
  return { x: x!, y: y!, width: width!, height: height! };
}

export function materializeSpotlightFromKey(
  base: QuickEditSpotlight,
  key: QuickEditSpotlightFocusKey | QuickEditLensFocusKey
): QuickEditSpotlight {
  if (key.family === 'spotlight') {
    return {
      area: { ...key.spotlight.area },
      effect: key.spotlight.effect,
      strength: key.spotlight.strength,
      blur: key.spotlight.blur,
      roundness: key.spotlight.roundness,
      reveal: base.reveal,
      exitReveal: base.exitReveal,
    };
  }
  return {
    area: { ...key.spotlight.area },
    effect: 'magnify',
    ...(key.spotlight.magnification === undefined
      ? {}
      : { magnification: key.spotlight.magnification }),
    ...(key.spotlight.lensOptics === undefined ? {} : { lensOptics: key.spotlight.lensOptics }),
    ...(key.spotlight.lensShape === undefined ? {} : { lensShape: key.spotlight.lensShape }),
    ...(key.spotlight.lensEdgeWidth === undefined
      ? {}
      : { lensEdgeWidth: key.spotlight.lensEdgeWidth }),
    strength: base.strength,
    blur: base.blur,
    roundness: key.spotlight.roundness,
    reveal: base.reveal,
    exitReveal: base.exitReveal,
  };
}

/**
 * Evaluates spotlight or lens keyframes at normalized authored phase u in [0, 1].
 * Returns either a single resolved spotlight (when continuous) or a two-endpoint
 * blend span (when dim/blur or lens shape/optics cross-blend).
 */
export function sampleSpotlightFocusKeys(
  region: {
    keys?: readonly QuickEditFocusKey[];
    spotlight?: QuickEditSpotlight;
    border?: QuickEditBorder;
  },
  phase: number,
  duration: number
):
  | { kind: 'single'; spotlight: QuickEditSpotlight }
  | { kind: 'blend'; from: QuickEditSpotlight; to: QuickEditSpotlight; t: number }
  | null {
  const base = region.spotlight;
  if (!base) return null;
  const family = motionFocusFamily(region);
  if (family !== 'spotlight' && family !== 'lens') return { kind: 'single', spotlight: base };
  const keys = region.keys?.filter(
    (key): key is QuickEditSpotlightFocusKey | QuickEditLensFocusKey => key.family === family
  );
  if (!keys?.length) return { kind: 'single', spotlight: base };
  const span = sampleQuickEditFocusKeySpan(keys, phase);
  if (!span) return { kind: 'single', spotlight: base };
  const from = materializeSpotlightFromKey(base, span.from);
  if (span.t <= 0 || span.from === span.to) return { kind: 'single', spotlight: from };
  const to = materializeSpotlightFromKey(base, span.to);
  if (span.t >= 1) return { kind: 'single', spotlight: to };
  const area = sampleFocusArea(duration, span, (key) => key.spotlight.area);
  if (from.effect !== to.effect || from.lensShape !== to.lensShape) {
    return span.previous || span.next
      ? { kind: 'blend', from: { ...from, area }, to: { ...to, area }, t: span.t }
      : { kind: 'blend', from, to, t: span.t };
  }
  const optics = to.lensOptics ?? from.lensOptics;
  const [strength, blur, roundness, magnification, lensEdgeWidth] = sampleFocusTrajectory(
    span,
    duration,
    (key) => {
      const value = materializeSpotlightFromKey(base, key);
      return [
        value.strength,
        value.blur,
        value.roundness,
        value.magnification ?? 2,
        value.lensEdgeWidth ?? 8,
      ];
    }
  )!;
  return {
    kind: 'single',
    spotlight: {
      ...to,
      area,
      strength: strength!,
      blur: blur!,
      roundness: roundness!,
      ...(from.effect === 'magnify'
        ? {
            ...(from.magnification === undefined && to.magnification === undefined
              ? {}
              : { magnification: magnification! }),
            ...(optics === undefined ? {} : { lensOptics: optics }),
            ...(from.lensEdgeWidth === undefined && to.lensEdgeWidth === undefined
              ? {}
              : { lensEdgeWidth: lensEdgeWidth! }),
          }
        : {}),
    },
  };
}

/** Evaluates border keyframes at normalized phase u in [0, 1]; discrete style switches at t >= 1. */
export function sampleBorderFocusKeys(
  region: {
    keys?: readonly QuickEditFocusKey[];
    spotlight?: QuickEditSpotlight;
    border?: QuickEditBorder;
  },
  phase: number,
  duration: number
): QuickEditBorder {
  const base = region.border!;
  const keys = region.keys?.filter(
    (key): key is QuickEditBorderFocusKey => key.family === 'border'
  );
  if (!keys?.length) return base;
  const span = sampleQuickEditFocusKeySpan(keys, phase);
  if (!span) return base;
  const from = span.from.border;
  if (span.t <= 0 || span.from === span.to) return { ...base, ...from };
  const to = span.to.border;
  if (span.t >= 1) return { ...base, ...to };
  const [width, roundness] = sampleFocusTrajectory(span, duration, (key) => [
    key.border.width,
    key.border.roundness,
  ])!;
  return {
    ...base,
    area: sampleFocusArea(duration, span, (key) => key.border.area),
    color: lerpHexRgba(from.color, to.color, span.t),
    width: width!,
    roundness: roundness!,
    style: from.style,
  };
}
