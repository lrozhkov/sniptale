import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isBoundedNumber, isUnitInterval } from '../../project/validation/primitives';
import { parseMotionBlurSetting, type MotionBlurSetting } from '../../project/motion/blur';
import { cameraTransitionProgress } from '../../project/motion/transitions';
import {
  DEFAULT_CAMERA_PERSPECTIVE,
  cameraSpatialMotionPose,
  hasCameraPerspective,
  parseCameraDepth,
  parseCameraPerspective,
  parseCursorCompositionSettings,
  type CameraDepthOfField,
  type CameraPerspective,
  type CursorCompositionSettings,
} from '../../project/motion/spatial';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
  parseQuickEditBorder,
  parseQuickEditSpotlight,
  type QuickEditBorder,
  type QuickEditSpotlight,
} from '../../project/scene/focus-appearance';
import { projectSourceFocusPhases } from '../../project/motion/source-phase-projection';
import { projectReviewVisualRange } from '../timeline-placement';
import { projectReviewVisualAnchor, reviewVisualAnchorDuration } from '../visual-anchor';
import type { ReviewTimeSegment } from '../time-segment';
import { quickEditFocusType } from './focus-layout';
import {
  sampleFocusTrajectory,
  smoothFocusSpan,
  type FocusTrajectorySpan,
} from './focus-trajectory';
import type {
  QuickEditBorderFocusKey,
  QuickEditBorderKeyPayload,
  QuickEditCameraTransform,
  QuickEditFocusKey,
  QuickEditFocusKeyEasing,
  QuickEditLensFocusKey,
  QuickEditLensKeyPayload,
  QuickEditSpatialFocusKey,
  QuickEditSpotlightFocusKey,
  QuickEditSpotlightKeyPayload,
  QuickEditZoomFocusKey,
  QuickEditZoomRegion,
} from './types';
export type {
  QuickEditBorderFocusKey,
  QuickEditBorderKeyPayload,
  QuickEditFocusKey,
  QuickEditFocusKeyEasing,
  QuickEditLensFocusKey,
  QuickEditLensKeyPayload,
  QuickEditSpatialFocusKey,
  QuickEditSpotlightFocusKey,
  QuickEditSpotlightKeyPayload,
  QuickEditZoomFocusKey,
} from './types';

export const MAX_QUICK_EDIT_FOCUS_KEYS = 256;
export const MIN_FOCUS_KEY_GAP = 0.001;

type QuickEditFocusFamily = 'zoom' | 'spotlight' | 'lens' | 'border' | '3d';
const identity = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;

const isKeyEasing = (value: unknown): value is QuickEditFocusKeyEasing =>
  value === 'linear' || value === 'ease-in-out' || value === 'hold';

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

const KEY_FIELDS: Record<QuickEditFocusFamily, readonly string[]> = {
  zoom: ['id', 'at', 'family', 'transition', 'transform', 'motionBlur'],
  spotlight: ['id', 'at', 'family', 'transition', 'spotlight'],
  lens: ['id', 'at', 'family', 'transition', 'spotlight'],
  border: ['id', 'at', 'family', 'transition', 'border'],
  '3d': ['id', 'at', 'family', 'transition', 'perspective', 'depthOfField', 'cursorComposition'],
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
      !identity(raw['id']) ||
      ids.has(raw['id']) ||
      !isUnitInterval(raw['at']) ||
      raw['at'] <= previousAt
    )
      return null;
    const transition = raw['transition'];
    const isTerminal = index === value.length - 1;
    if (transition !== undefined && (isTerminal || !isKeyEasing(transition))) return null;
    const base = {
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
const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/** Unified normalized authored phase clock shared across all Focus families. */
export function evaluateQuickEditFocusPhase(
  region: Pick<
    QuickEditZoomRegion,
    'start' | 'end' | 'phaseClock' | 'spatialClock' | 'borderClock'
  >,
  time: number
): number {
  const clock = region.phaseClock ?? region.spatialClock ?? region.borderClock;
  const phaseTime = clock ? clock.offset + (time - region.start) * clock.rate : time - region.start;
  const duration = clock ? clock.duration : region.end - region.start;
  if (!(duration > 0) || !Number.isFinite(phaseTime)) return 0;
  return clamp01(phaseTime / duration);
}

/** Samples the active key span at normalized phase u in [0, 1] without extrapolation. */
function sampleQuickEditFocusKeySpan<T extends QuickEditFocusKey>(
  keys: readonly T[],
  phase: number
): FocusTrajectorySpan<T> | null {
  if (!keys.length) return null;
  const u = clamp01(phase);
  const first = keys[0]!;
  if (keys.length === 1 || u <= first.at) return { from: first, to: first, raw: 0, t: 0 };
  const last = keys[keys.length - 1]!;
  if (u >= last.at) return { from: last, to: last, raw: 0, t: 0 };
  let low = 0;
  let high = keys.length - 1;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (keys[mid]!.at <= u) low = mid;
    else high = mid;
  }
  const from = keys[low]!;
  const to = keys[low + 1]!;
  if (from.transition === 'hold') return { from, to: from, raw: 0, t: 0 };
  const span = to.at - from.at;
  const raw = span > 0 ? (u - from.at) / span : 1;
  const t = cameraTransitionProgress(raw, from.transition ?? 'ease-in-out');
  const previous =
    smoothFocusSpan(from) && low > 0 && smoothFocusSpan(keys[low - 1]!) ? keys[low - 1] : undefined;
  const next = smoothFocusSpan(from) && smoothFocusSpan(to) ? keys[low + 2] : undefined;
  return { from, to, raw, t, ...(previous ? { previous } : {}), ...(next ? { next } : {}) };
}

function focusTrajectoryDuration(region: QuickEditZoomRegion) {
  return (
    (region.phaseClock ?? region.spatialClock ?? region.borderClock)?.duration ??
    region.end - region.start
  );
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

/** Evaluates a zoom region's camera transform at normalized authored phase u in [0, 1]. */
export function evaluateQuickEditZoomKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number
): QuickEditCameraTransform {
  const zoomKeys = region.keys?.filter(
    (key): key is QuickEditZoomFocusKey => key.family === 'zoom'
  );
  if (!zoomKeys?.length) return region.transform;
  const span = sampleQuickEditFocusKeySpan(zoomKeys, phase);
  if (!span) return region.transform;
  if ((!span.previous && !span.next) || span.t <= 0 || span.t >= 1)
    return interpolateZoomCamera(span.from.transform, span.to.transform, span.t);
  const values = sampleFocusTrajectory(
    span,
    focusTrajectoryDuration(region),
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

function lerpArea(
  from: QuickEditSpotlight['area'],
  to: QuickEditSpotlight['area'],
  t: number
): QuickEditSpotlight['area'] {
  return {
    x: lerp(from.x, to.x, t),
    y: lerp(from.y, to.y, t),
    width: lerp(from.width, to.width, t),
    height: lerp(from.height, to.height, t),
  };
}

function sampleFocusArea<T extends QuickEditFocusKey>(
  region: QuickEditZoomRegion,
  span: FocusTrajectorySpan<T>,
  read: (key: T) => QuickEditSpotlight['area']
): QuickEditSpotlight['area'] {
  const values = sampleFocusTrajectory(
    span,
    focusTrajectoryDuration(region),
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
export function evaluateQuickEditSpotlightKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number
):
  | { kind: 'single'; spotlight: QuickEditSpotlight }
  | { kind: 'blend'; from: QuickEditSpotlight; to: QuickEditSpotlight; t: number }
  | null {
  const base = region.spotlight;
  if (!base) return null;
  const family = quickEditFocusType(region);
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
  const area = sampleFocusArea(region, span, (key) => key.spotlight.area);
  if (from.effect !== to.effect || from.lensShape !== to.lensShape) {
    return span.previous || span.next
      ? { kind: 'blend', from: { ...from, area }, to: { ...to, area }, t: span.t }
      : { kind: 'blend', from, to, t: span.t };
  }
  const optics = to.lensOptics ?? from.lensOptics;
  const [strength, blur, roundness, magnification, lensEdgeWidth] = sampleFocusTrajectory(
    span,
    focusTrajectoryDuration(region),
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

function lerpHexRgba(fromHex: string, toHex: string, t: number): string {
  if (t <= 0) return fromHex;
  if (t >= 1) return toHex;
  let result = '#';
  for (let offset = 1; offset < 9; offset += 2) {
    const a = parseInt(fromHex.slice(offset, offset + 2), 16);
    const b = parseInt(toHex.slice(offset, offset + 2), 16);
    const channel = Math.max(0, Math.min(255, Math.round(lerp(a, b, t))));
    result += channel.toString(16).padStart(2, '0');
  }
  return result;
}

/** Evaluates border keyframes at normalized phase u in [0, 1]; discrete style switches at t >= 1. */
export function evaluateQuickEditBorderKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number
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
  const [width, roundness] = sampleFocusTrajectory(span, focusTrajectoryDuration(region), (key) => [
    key.border.width,
    key.border.roundness,
  ])!;
  return {
    ...base,
    area: sampleFocusArea(region, span, (key) => key.border.area),
    color: lerpHexRgba(from.color, to.color, span.t),
    width: width!,
    roundness: roundness!,
    style: from.style,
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
  const rollDelta = shortestRollDelta(a.rotateZ, b.rotateZ);
  return {
    enabled: true,
    rotateX: lerp(a.rotateX, b.rotateX, t),
    rotateY: lerp(a.rotateY, b.rotateY, t),
    rotateZ: normalizeRollAngle(a.rotateZ + rollDelta * t),
    strength: lerp(a.strength, b.strength, t),
  };
}

function sampleSpatialPerspective(
  region: QuickEditZoomRegion,
  span: FocusTrajectorySpan<QuickEditSpatialFocusKey>
): CameraPerspective {
  const original = interpolateSpatialPerspective(
    span.from.perspective,
    span.to.perspective,
    span.t
  );
  if ((!span.previous && !span.next) || span.t <= 0 || span.t >= 1 || !original.enabled)
    return original;
  const roll = (key: QuickEditSpatialFocusKey) =>
    key.perspective.enabled ? key.perspective.rotateZ : 0;
  const fromRoll = roll(span.from);
  const toRoll = fromRoll + shortestRollDelta(fromRoll, roll(span.to));
  const values = sampleFocusTrajectory(span, focusTrajectoryDuration(region), (key) => {
    const p = key.perspective;
    const angle =
      key === span.next
        ? toRoll + shortestRollDelta(roll(span.to), roll(key))
        : key === span.previous
          ? fromRoll - shortestRollDelta(roll(key), fromRoll)
          : fromRoll + shortestRollDelta(fromRoll, roll(key));
    return [
      p.enabled ? p.rotateX : 0,
      p.enabled ? p.rotateY : 0,
      angle,
      p.enabled ? p.strength : 0,
    ];
  })!;
  const [rotateX, rotateY, rotateZ, strength] = values;
  return {
    enabled: true,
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
  region: QuickEditZoomRegion,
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
  const values = sampleFocusTrajectory(span, focusTrajectoryDuration(region), (key) => {
    const depth = key.depthOfField;
    return depth?.enabled && depth.mode === original.mode
      ? [depth.x, depth.y, depth.width, depth.softness, depth.strength]
      : null;
  });
  if (!values) return original;
  const [x, y, width, softness, strength] = values;
  return { ...original, x: x!, y: y!, width: width!, softness: softness!, strength: strength! };
}

/** Interpolates manual 3D pose. Automatic composition belongs to the interval. */
export function evaluateQuickEditSpatialKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number,
  projectPose?: (pose: QuickEditZoomRegion, keepPerspectiveWindow: boolean) => QuickEditZoomRegion
): QuickEditZoomRegion {
  const keys = region.keys?.filter((key): key is QuickEditSpatialFocusKey => key.family === '3d');
  const span = keys && sampleQuickEditFocusKeySpan(keys, phase);
  if (!span) return projectPose ? projectPose(region, false) : region;
  const { depthOfField: _depth, ...rest } = region;
  const { from, to, t } = span;
  const depthOfField = sampleSpatialDepth(region, span);
  const pose: QuickEditZoomRegion = {
    ...rest,
    perspective: sampleSpatialPerspective(region, span),
    ...(depthOfField ? { depthOfField } : {}),
  };
  // A pose can cross the neutral angle inside a span with spatial endpoints.
  const keepPerspectiveWindow =
    t > 0 &&
    t < 1 &&
    hasCameraPerspective(from.perspective) &&
    hasCameraPerspective(to.perspective);
  return projectPose ? projectPose(pose, keepPerspectiveWindow) : pose;
}

/** Materializes legacy 3D A/B spatialMotion into explicit 3D keyframes for first keyframe edit. */
export function materializeLegacySpatialMotionKeys(
  region: QuickEditZoomRegion,
  createId: () => string
): QuickEditSpatialFocusKey[] {
  const startPerspective = region.perspective ?? { ...DEFAULT_CAMERA_PERSPECTIVE };
  const depth = () => (region.depthOfField ? { depthOfField: { ...region.depthOfField } } : {});
  if (region.spatialMotion?.enabled) {
    return [
      {
        id: createId(),
        at: 0,
        family: '3d',
        transition: region.spatialMotion.easing,
        perspective: { ...startPerspective },
        ...depth(),
      },
      {
        id: createId(),
        at: 1,
        family: '3d',
        perspective: { ...region.spatialMotion.end },
        ...depth(),
      },
    ];
  }
  return [
    {
      id: createId(),
      at: 0,
      family: '3d',
      perspective: { ...startPerspective },
      ...depth(),
    },
  ];
}

function stripTerminalTransition(keys: readonly QuickEditFocusKey[]): QuickEditFocusKey[] {
  return keys.map((key, index) => {
    if (index < keys.length - 1) return key;
    const hasTransition = key.transition !== undefined;
    const hasMotionBlur = key.family === 'zoom' && key.motionBlur !== undefined;
    if (!hasTransition && !hasMotionBlur) return key;
    if (key.family === 'zoom') {
      const { transition: _transition, motionBlur: _motionBlur, ...terminal } = key;
      return terminal;
    }
    const { transition: _transition, ...terminal } = key;
    return terminal;
  });
}

/** Inserts one family-consistent key in ascending phase order without crossing or mutating globals. */
export function insertQuickEditFocusKey(
  region: QuickEditZoomRegion,
  key: QuickEditFocusKey
): QuickEditZoomRegion | null {
  const family = quickEditFocusType(region);
  if (key.family !== family || !isUnitInterval(key.at)) return null;
  const existing = region.keys ?? [];
  if (existing.length >= MAX_QUICK_EDIT_FOCUS_KEYS) return null;
  if (existing.some((item) => item.id === key.id || Math.abs(item.at - key.at) < MIN_FOCUS_KEY_GAP))
    return null;
  const combined = stripTerminalTransition([...existing, key].toSorted((a, b) => a.at - b.at));
  const validated = parseQuickEditFocusKeys(combined, family);
  if (!validated) return null;
  const { spatialMotion: _motion, ...rest } = region;
  return {
    ...(region.spatialMotion?.enabled ? rest : region),
    keys: validated,
  };
}

export type QuickEditFocusKeyPatch = {
  transition?: QuickEditFocusKeyEasing | null;
  motionBlur?: MotionBlurSetting | null;
  transform?: QuickEditCameraTransform;
  spotlight?: QuickEditSpotlightKeyPayload | QuickEditLensKeyPayload;
  border?: QuickEditBorderKeyPayload;
  perspective?: CameraPerspective;
  depthOfField?: CameraDepthOfField | null;
  cursorComposition?: CursorCompositionSettings | null;
};

/** Updates one key's payload or outgoing transition while preserving unrelated keys and globals. */
export function updateQuickEditFocusKey(
  region: QuickEditZoomRegion,
  keyId: string,
  patch: QuickEditFocusKeyPatch
): QuickEditZoomRegion | null {
  const existing = region.keys;
  if (!existing?.length) return null;
  const index = existing.findIndex((item) => item.id === keyId);
  if (index < 0) return null;
  const current = existing[index]!;
  const isTerminal = index === existing.length - 1;
  if (isTerminal && patch.transition !== undefined && patch.transition !== null) return null;
  if (patch.motionBlur !== undefined && current.family !== 'zoom') return null;
  if (isTerminal && patch.motionBlur !== undefined && patch.motionBlur !== null) return null;
  const {
    transition: patchTransition,
    motionBlur: patchMotionBlur,
    depthOfField: patchDepth,
    cursorComposition: patchComposition,
    ...payloadPatch
  } = patch;
  const nextBase: Record<string, unknown> = { ...current, ...payloadPatch };
  if (patchTransition === null) {
    delete nextBase['transition'];
  } else if (patchTransition !== undefined) {
    nextBase['transition'] = patchTransition;
  }
  if (patchMotionBlur === null) {
    delete nextBase['motionBlur'];
  } else if (patchMotionBlur !== undefined) {
    nextBase['motionBlur'] = patchMotionBlur;
  }
  if (patchDepth === null) {
    delete nextBase['depthOfField'];
  } else if (patchDepth !== undefined) {
    nextBase['depthOfField'] = patchDepth;
  }
  if (patchComposition === null) {
    delete nextBase['cursorComposition'];
  } else if (patchComposition !== undefined) {
    nextBase['cursorComposition'] = patchComposition;
  }
  const nextKeys = existing.map((item, i) => (i === index ? nextBase : item));
  const validated = parseQuickEditFocusKeys(nextKeys, quickEditFocusType(region));
  if (!validated) return null;
  return { ...region, keys: validated };
}

/** Moves one key within [0, 1] without crossing its adjacent keys. */
export function moveQuickEditFocusKey(
  region: QuickEditZoomRegion,
  keyId: string,
  nextAt: number
): QuickEditZoomRegion | null {
  const existing = region.keys;
  if (!existing?.length || !isUnitInterval(nextAt)) return null;
  const index = existing.findIndex((item) => item.id === keyId);
  if (index < 0) return null;
  const minAt = index > 0 ? existing[index - 1]!.at + MIN_FOCUS_KEY_GAP : 0;
  const maxAt = index < existing.length - 1 ? existing[index + 1]!.at - MIN_FOCUS_KEY_GAP : 1;
  if (nextAt < minAt || nextAt > maxAt) return null;
  const nextKeys = existing.map((item, i) => (i === index ? { ...item, at: nextAt } : item));
  const validated = parseQuickEditFocusKeys(nextKeys, quickEditFocusType(region));
  if (!validated) return null;
  return { ...region, keys: validated };
}

/**
 * Deletes one interior key; protects boundary keys at exact 0 or 1, omits `keys` when no
 * interior key remains, and clears any dangling terminal transition on remaining keys.
 */
export function deleteQuickEditFocusKey(
  region: QuickEditZoomRegion,
  keyId: string
): QuickEditZoomRegion | null {
  const existing = region.keys;
  if (!existing?.length) return null;
  const target = existing.find((item) => item.id === keyId);
  if (!target || target.at === 0 || target.at === 1) return null;
  const filtered = existing.filter((item) => item.id !== keyId);
  if (!filtered.some((item) => item.at > 0 && item.at < 1)) {
    const { keys: _keys, ...withoutKeys } = region;
    return withoutKeys;
  }
  const remaining = stripTerminalTransition(filtered);
  const validated = parseQuickEditFocusKeys(remaining, quickEditFocusType(region));
  if (!validated) return null;
  return { ...region, keys: validated };
}

interface VisiblePhaseSlice {
  start: number;
  end: number;
  offset: number;
  rate: number;
  duration: number;
}

function visibleFocusPhaseSlices(
  region: QuickEditZoomRegion,
  segments?: readonly ReviewTimeSegment[]
): VisiblePhaseSlice[] {
  if (region.dormant) return [];
  if (!segments) {
    const clock = region.phaseClock ?? region.spatialClock ?? region.borderClock;
    const duration = clock?.duration ?? region.end - region.start;
    return duration > 0
      ? [
          {
            start: region.start,
            end: region.end,
            offset: clock?.offset ?? 0,
            rate: clock?.rate ?? 1,
            duration,
          },
        ]
      : [];
  }
  if (region.visualAnchor) {
    const duration = reviewVisualAnchorDuration(region.visualAnchor);
    if (!(duration > 0)) return [];
    return projectReviewVisualAnchor(region.visualAnchor, segments).map((slice) => ({
      start: slice.start,
      end: slice.end,
      offset: slice.offset,
      rate: slice.rate,
      duration,
    }));
  }
  const anchor = region.timeDomain === 'result' ? undefined : region.sourceAnchor;
  if (!anchor) {
    const duration = region.end - region.start;
    return duration > 0
      ? [{ start: region.start, end: region.end, offset: 0, rate: 1, duration }]
      : [];
  }
  if (segments.some((part) => part.kind === 'freeze')) {
    const range = projectReviewVisualRange(anchor, segments);
    if (!range || !(range.end > range.start)) return [];
    return [
      {
        start: range.start,
        end: range.end,
        offset: 0,
        rate: 1,
        duration: range.end - range.start,
      },
    ];
  }
  const sourceSpans = segments.flatMap((part) =>
    part.kind === 'cut'
      ? []
      : [
          {
            sourceStart: part.sourceStart,
            sourceEnd: part.sourceEnd,
            start: part.resultStart,
            end: part.resultEnd,
            rate: part.rate,
          },
        ]
  );
  const duration = anchor.end - anchor.start;
  if (!(duration > 0)) return [];
  return projectSourceFocusPhases(
    { sourceStart: anchor.start, sourceEnd: anchor.end, enter: region.enter, exit: region.exit },
    sourceSpans,
    { splitAtRates: true }
  ).map((span) => ({
    start: span.start,
    end: span.end,
    offset: span.sourceStart - anchor.start,
    rate: span.rate,
    duration,
  }));
}

/**
 * Resolves a key's normalized authored phase to its exact presented result time,
 * or null when hidden by a Cut or removed Freeze.
 */
export function resolveQuickEditFocusKeyPresentedTime(
  region: QuickEditZoomRegion,
  keyAt: number,
  segments?: readonly ReviewTimeSegment[]
): number | null {
  if (!isUnitInterval(keyAt)) return null;
  const slices = visibleFocusPhaseSlices(region, segments);
  if (!slices.length) return null;
  const duration = slices[0]!.duration;
  const phaseTime = keyAt * duration;
  const eps = 1e-9;
  for (let index = 0; index < slices.length; index++) {
    const slice = slices[index]!;
    if (!(slice.end > slice.start) || !(slice.rate > 0)) continue;
    const sliceEndOffset = slice.offset + (slice.end - slice.start) * slice.rate;
    const atFinalEnd =
      keyAt >= 1 - eps &&
      index === slices.length - 1 &&
      Math.abs(sliceEndOffset - duration) <= 1e-7 &&
      Math.abs(phaseTime - sliceEndOffset) <= 1e-7;
    if (phaseTime >= slice.offset - eps && (phaseTime < sliceEndOffset - eps || atFinalEnd)) {
      const raw = slice.start + (phaseTime - slice.offset) / slice.rate;
      return Math.min(slice.end - 1e-6, Math.max(slice.start, raw));
    }
  }
  return null;
}

function nearestVisibleFocusPhase(
  slices: ReturnType<typeof visibleFocusPhaseSlices>,
  input: {
    minAt: number;
    maxAt: number;
    preferred: number;
    measureFrom: number;
    endInset: number;
    acceptFinalEnd?: boolean;
    accepts?(phase: number): boolean;
  }
): number | null {
  const duration = slices[0]!.duration;
  let bestAt: number | null = null;
  let bestDistance = Infinity;
  for (const [index, slice] of slices.entries()) {
    if (!(slice.end > slice.start) || !(slice.rate > 0)) continue;
    const low = clamp01(slice.offset / duration);
    const rawHigh = clamp01((slice.offset + (slice.end - slice.start) * slice.rate) / duration);
    const finalEnd =
      input.acceptFinalEnd && index === slices.length - 1 && Math.abs(rawHigh - 1) <= 1e-7;
    const high = finalEnd ? 1 : Math.max(low, rawHigh - input.endInset);
    const winLow = Math.max(low, input.minAt);
    const winHigh = Math.min(high, input.maxAt);
    if (winLow > winHigh) continue;
    const candidate = Math.max(winLow, Math.min(winHigh, input.preferred));
    if (input.accepts && !input.accepts(candidate)) continue;
    const distance = Math.abs(candidate - input.measureFrom);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestAt = candidate;
    }
  }
  return bestAt;
}

/** Moves an unreachable key (hidden by a cut/removed freeze) to the nearest visible phase in its window. */
export function recoverUnreachableFocusKey(
  region: QuickEditZoomRegion,
  keyId: string,
  segments?: readonly ReviewTimeSegment[]
): QuickEditZoomRegion | null {
  const existing = region.keys;
  if (!existing?.length) return null;
  const index = existing.findIndex((item) => item.id === keyId);
  if (index < 0) return null;
  const current = existing[index]!;
  if (resolveQuickEditFocusKeyPresentedTime(region, current.at, segments) !== null) return region;
  const slices = visibleFocusPhaseSlices(region, segments);
  if (!slices.length) return null;
  const minAt = index > 0 ? existing[index - 1]!.at + MIN_FOCUS_KEY_GAP : 0;
  const maxAt = index < existing.length - 1 ? existing[index + 1]!.at - MIN_FOCUS_KEY_GAP : 1;
  if (minAt > maxAt) return null;
  const bestAt = nearestVisibleFocusPhase(slices, {
    minAt,
    maxAt,
    preferred: current.at,
    measureFrom: current.at,
    endInset: 1e-6,
    acceptFinalEnd: true,
  });
  return bestAt === null ? null : moveQuickEditFocusKey(region, keyId, bestAt);
}

/**
 * Inverts a visible presented result time back to normalized authored phase in [0, 1]
 * using the same visible phase slices as `resolveQuickEditFocusKeyPresentedTime`.
 */
export function resolveQuickEditFocusPhaseAtResultTime(
  region: QuickEditZoomRegion,
  resultTime: number,
  segments?: readonly ReviewTimeSegment[]
): number | null {
  if (!Number.isFinite(resultTime)) return null;
  const slices = visibleFocusPhaseSlices(region, segments);
  if (!slices.length) return null;
  const duration = slices[0]!.duration;
  if (!(duration > 0)) return null;
  const eps = 1e-9;
  for (let index = 0; index < slices.length; index++) {
    const slice = slices[index]!;
    if (!(slice.end > slice.start) || !(slice.rate > 0)) continue;
    const isFinal = index === slices.length - 1;
    if (
      resultTime >= slice.start - eps &&
      (resultTime < slice.end - eps || (isFinal && resultTime <= slice.end + eps))
    ) {
      const clampedResult = Math.max(slice.start, Math.min(slice.end, resultTime));
      const phaseTime = slice.offset + (clampedResult - slice.start) * slice.rate;
      return clamp01(phaseTime / duration);
    }
  }
  return null;
}

/** Samples the current family pose at `phase` into a family-consistent keyframe payload. */
export function createQuickEditFocusKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number,
  id: string
): QuickEditFocusKey | null {
  if (!isUnitInterval(phase) || !identity(id)) return null;
  const family = quickEditFocusType(region);
  if (family === 'zoom') {
    return {
      id,
      at: phase,
      family: 'zoom',
      transform: { ...evaluateQuickEditZoomKeyAtPhase(region, phase) },
    };
  }
  if (family === 'spotlight') {
    const base = region.spotlight ?? createQuickEditSpotlight();
    const evaluated = evaluateQuickEditSpotlightKeyAtPhase(region, phase);
    if (evaluated?.kind === 'blend') {
      const effectSource = evaluated.t >= 0.5 ? evaluated.to : evaluated.from;
      return {
        id,
        at: phase,
        family: 'spotlight',
        spotlight: {
          area: lerpArea(evaluated.from.area, evaluated.to.area, evaluated.t),
          effect: effectSource.effect === 'blur' ? 'blur' : 'dim',
          strength: lerp(evaluated.from.strength, evaluated.to.strength, evaluated.t),
          blur: lerp(evaluated.from.blur, evaluated.to.blur, evaluated.t),
          roundness: lerp(evaluated.from.roundness, evaluated.to.roundness, evaluated.t),
        },
      };
    }
    const source = evaluated?.kind === 'single' ? evaluated.spotlight : base;
    return {
      id,
      at: phase,
      family: 'spotlight',
      spotlight: {
        area: { ...source.area },
        effect: source.effect === 'blur' ? 'blur' : 'dim',
        strength: source.strength,
        blur: source.blur,
        roundness: source.roundness,
      },
    };
  }
  if (family === 'lens') {
    const base = region.spotlight ?? createQuickEditSpotlight();
    const evaluated = evaluateQuickEditSpotlightKeyAtPhase(region, phase);
    if (evaluated?.kind === 'blend') {
      const discrete = evaluated.t >= 0.5 ? evaluated.to : evaluated.from;
      return {
        id,
        at: phase,
        family: 'lens',
        spotlight: {
          area: lerpArea(evaluated.from.area, evaluated.to.area, evaluated.t),
          ...(evaluated.from.magnification === undefined && evaluated.to.magnification === undefined
            ? {}
            : {
                magnification: lerp(
                  evaluated.from.magnification ?? 2,
                  evaluated.to.magnification ?? 2,
                  evaluated.t
                ),
              }),
          ...(discrete.lensOptics === undefined ? {} : { lensOptics: discrete.lensOptics }),
          ...(discrete.lensShape === undefined ? {} : { lensShape: discrete.lensShape }),
          ...(evaluated.from.lensEdgeWidth === undefined && evaluated.to.lensEdgeWidth === undefined
            ? {}
            : {
                lensEdgeWidth: lerp(
                  evaluated.from.lensEdgeWidth ?? 8,
                  evaluated.to.lensEdgeWidth ?? 8,
                  evaluated.t
                ),
              }),
          roundness: lerp(evaluated.from.roundness, evaluated.to.roundness, evaluated.t),
        },
      };
    }
    const source = evaluated?.kind === 'single' ? evaluated.spotlight : base;
    return {
      id,
      at: phase,
      family: 'lens',
      spotlight: {
        area: { ...source.area },
        ...(source.magnification === undefined ? {} : { magnification: source.magnification }),
        ...(source.lensOptics === undefined ? {} : { lensOptics: source.lensOptics }),
        ...(source.lensShape === undefined ? {} : { lensShape: source.lensShape }),
        ...(source.lensEdgeWidth === undefined ? {} : { lensEdgeWidth: source.lensEdgeWidth }),
        roundness: source.roundness,
      },
    };
  }
  if (family === 'border') {
    const evaluated = evaluateQuickEditBorderKeyAtPhase(region, phase);
    return {
      id,
      at: phase,
      family: 'border',
      border: {
        area: { ...evaluated.area },
        color: evaluated.color,
        width: evaluated.width,
        roundness: evaluated.roundness,
        style: evaluated.style,
      },
    };
  }
  const evaluated = region.keys?.length
    ? evaluateQuickEditSpatialKeyAtPhase(region, phase)
    : region.spatialMotion?.enabled
      ? cameraSpatialMotionPose(region, phase)
      : region;
  const perspective = evaluated.perspective ?? { ...DEFAULT_CAMERA_PERSPECTIVE };
  return {
    id,
    at: phase,
    family: '3d',
    perspective: { ...perspective },
    ...(evaluated.depthOfField ? { depthOfField: { ...evaluated.depthOfField } } : {}),
  };
}

/**
 * Reports whether a keyframe can be authored at `phase` on `region` under the shared
 * key-cap, minimum-gap, and first-key boundary framing rules.
 */
export function canAuthorQuickEditFocusKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number
): boolean {
  if (!isUnitInterval(phase)) return false;
  const existing = region.keys ?? [];
  if (existing.length >= MAX_QUICK_EDIT_FOCUS_KEYS) return false;
  if (existing.length > 0) {
    return !existing.some((item) => Math.abs(item.at - phase) < MIN_FOCUS_KEY_GAP);
  }
  if (phase === 0 || phase === 1) return true;
  return phase >= MIN_FOCUS_KEY_GAP && phase <= 1 - MIN_FOCUS_KEY_GAP;
}

/**
 * Resolves the legal interior phase in [MIN_FOCUS_KEY_GAP, 1 - MIN_FOCUS_KEY_GAP]
 * for authoring the first Focus key on an unkeyed region.
 * Exact interval edges (0 or 1) map to the closest legal interior phase (and when
 * `segments` is supplied, the closest visible legal interior phase).
 */
export function resolveQuickEditFirstFocusKeyPhase(
  region: QuickEditZoomRegion,
  phase: number,
  segments?: readonly ReviewTimeSegment[]
): number | null {
  if (!isUnitInterval(phase)) return null;
  if (phase > 0 && phase < 1) {
    return phase >= MIN_FOCUS_KEY_GAP && phase <= 1 - MIN_FOCUS_KEY_GAP ? phase : null;
  }
  const target = phase === 0 ? MIN_FOCUS_KEY_GAP : 1 - MIN_FOCUS_KEY_GAP;
  if (!segments) return target;
  if (resolveQuickEditFocusKeyPresentedTime(region, target, segments) !== null) {
    return target;
  }
  const slices = visibleFocusPhaseSlices(region, segments);
  if (!slices.length) return null;
  const duration = slices[0]!.duration;
  if (!(duration > 0)) return null;
  return nearestVisibleFocusPhase(slices, {
    minAt: MIN_FOCUS_KEY_GAP,
    maxAt: 1 - MIN_FOCUS_KEY_GAP,
    preferred: target,
    measureFrom: phase,
    endInset: Math.max(1e-6, (2 * 1e-9) / duration),
    accepts: (candidate) =>
      resolveQuickEditFocusKeyPresentedTime(region, candidate, segments) !== null,
  });
}

/**
 * Inserts a new key at `phase` in one atomic region update:
 * - On an unkeyed region with legacy 3D A/B `spatialMotion`, materializes the legacy
 *   endpoints and inserts an interior key (mapping exact 0 or 1 to the closest legal
 *   interior phase) while preserving the legacy curve semantics.
 * - On any other unkeyed region, snapshots the pre-edit evaluated pose at normalized
 *   phases 0 and 1 and inserts an interior key (mapping exact 0 or 1 to the closest legal
 *   interior phase), selecting the interior key.
 * - On an already-keyed region, inserts only the requested key without silently adding edges.
 */
export function authorQuickEditFocusKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number,
  createId: () => string,
  segments?: readonly ReviewTimeSegment[]
): { region: QuickEditZoomRegion; keyId: string } | null {
  if (!canAuthorQuickEditFocusKeyAtPhase(region, phase)) return null;
  const family = quickEditFocusType(region);
  const existing = region.keys ?? [];
  if (existing.length > 0) {
    const keyId = createId();
    const duration = visibleFocusPhaseSlices(region, segments)[0]?.duration;
    // Sample with the same authored duration as the projected scene; never store its derived clock.
    const samplingRegion =
      duration === undefined
        ? region
        : {
            ...region,
            phaseClock: { duration, offset: 0, rate: 1, enter: region.enter, exit: region.exit },
          };
    const key = createQuickEditFocusKeyAtPhase(samplingRegion, phase, keyId);
    if (!key) return null;
    const updated = insertQuickEditFocusKey(region, key);
    return updated ? { region: updated, keyId } : null;
  }
  const interiorPhase = resolveQuickEditFirstFocusKeyPhase(region, phase);
  if (interiorPhase === null) return null;
  if (family === '3d' && region.spatialMotion?.enabled) {
    const materialized = materializeLegacySpatialMotionKeys(region, createId);
    const { spatialMotion: _motion, ...withoutMotion } = region;
    const base = { ...withoutMotion, keys: materialized };
    const keyId = createId();
    const sampled = createQuickEditFocusKeyAtPhase(base, interiorPhase, keyId);
    if (!sampled) return null;
    const key: QuickEditFocusKey = {
      ...sampled,
      transition: region.spatialMotion.easing,
    };
    const updated = insertQuickEditFocusKey(base, key);
    return updated ? { region: updated, keyId } : null;
  }
  const startId = createId();
  const innerId = createId();
  const endId = createId();
  const startKey = createQuickEditFocusKeyAtPhase(region, 0, startId);
  const innerKey = createQuickEditFocusKeyAtPhase(region, interiorPhase, innerId);
  const endKey = createQuickEditFocusKeyAtPhase(region, 1, endId);
  if (!startKey || !innerKey || !endKey) return null;
  const validated = parseQuickEditFocusKeys([startKey, innerKey, endKey], family);
  if (!validated) return null;
  return {
    region: { ...region, keys: validated },
    keyId: innerId,
  };
}

/** Clones Focus keyframes with fresh unique IDs while preserving phase, transitions, and payloads. */
export function cloneQuickEditFocusKeys(
  keys: readonly QuickEditFocusKey[] | undefined,
  createId: () => string
): QuickEditFocusKey[] | undefined {
  return keys?.map((key) => ({ ...structuredClone(key), id: createId() }));
}
