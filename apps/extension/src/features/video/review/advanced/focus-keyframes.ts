import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isBoundedNumber, isUnitInterval } from '../../project/validation/primitives';
import { parseMotionBlurSetting, type MotionBlurSetting } from '../../project/motion/blur';
import { cameraTransitionProgress } from '../../project/motion/transitions';
import {
  DEFAULT_CAMERA_PERSPECTIVE,
  cameraSpatialMotionPose,
  hasCameraPerspective,
  hasCursorComposition,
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
import type { QuickEditCameraTransform, QuickEditZoomRegion } from './types';

export const MAX_QUICK_EDIT_FOCUS_KEYS = 256;
export const MIN_FOCUS_KEY_GAP = 0.001;

type QuickEditFocusFamily = 'zoom' | 'spotlight' | 'lens' | 'border' | '3d';
export type QuickEditFocusKeyEasing = 'linear' | 'ease-in-out' | 'hold';

interface QuickEditFocusKeyBase {
  id: string;
  /** Normalized authored phase in [0, 1], strictly ascending across keys. */
  at: number;
  /** Outgoing curve to the next key; forbidden/omitted on the terminal key. */
  transition?: QuickEditFocusKeyEasing;
}

export type QuickEditSpotlightKeyPayload = Pick<
  QuickEditSpotlight,
  'area' | 'strength' | 'blur' | 'roundness'
> & {
  effect: 'dim' | 'blur';
};

export type QuickEditLensKeyPayload = Pick<
  QuickEditSpotlight,
  'area' | 'magnification' | 'lensOptics' | 'lensShape' | 'lensEdgeWidth' | 'roundness'
>;

export type QuickEditBorderKeyPayload = Pick<
  QuickEditBorder,
  'area' | 'color' | 'width' | 'roundness' | 'style'
>;

export interface QuickEditZoomFocusKey extends QuickEditFocusKeyBase {
  family: 'zoom';
  transform: QuickEditCameraTransform;
  /** Optional outgoing camera exposure to the next key; forbidden/omitted on the terminal key. */
  motionBlur?: MotionBlurSetting;
}

export interface QuickEditSpotlightFocusKey extends QuickEditFocusKeyBase {
  family: 'spotlight';
  spotlight: QuickEditSpotlightKeyPayload;
}

export interface QuickEditLensFocusKey extends QuickEditFocusKeyBase {
  family: 'lens';
  spotlight: QuickEditLensKeyPayload;
}

export interface QuickEditBorderFocusKey extends QuickEditFocusKeyBase {
  family: 'border';
  border: QuickEditBorderKeyPayload;
}

export interface QuickEditSpatialFocusKey extends QuickEditFocusKeyBase {
  family: '3d';
  perspective: CameraPerspective;
  depthOfField?: CameraDepthOfField;
  cursorComposition?: CursorCompositionSettings;
}

export type QuickEditFocusKey =
  | QuickEditZoomFocusKey
  | QuickEditSpotlightFocusKey
  | QuickEditLensFocusKey
  | QuickEditBorderFocusKey
  | QuickEditSpatialFocusKey;

const identity = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;

const isKeyEasing = (value: unknown): value is QuickEditFocusKeyEasing =>
  value === 'linear' || value === 'ease-in-out' || value === 'hold';

const hasOnlyKeys = (value: Record<string, unknown>, allowed: ReadonlySet<string>) =>
  Object.keys(value).every((key) => allowed.has(key));

const AREA_FIELDS = new Set(['x', 'y', 'width', 'height']);
const TRANSFORM_FIELDS = new Set(['scale', 'centerX', 'centerY']);
const MOTION_BLUR_FIELDS = new Set(['enabled', 'strength']);
const SPOTLIGHT_FIELDS = new Set(['area', 'effect', 'strength', 'blur', 'roundness']);
const LENS_FIELDS = new Set([
  'area',
  'magnification',
  'lensOptics',
  'lensShape',
  'lensEdgeWidth',
  'roundness',
]);
const BORDER_FIELDS = new Set(['area', 'color', 'width', 'roundness', 'style']);
const PERSPECTIVE_FIELDS = new Set(['enabled', 'rotateX', 'rotateY', 'rotateZ', 'strength']);
const DEPTH_FIELDS = new Set(['enabled', 'mode', 'x', 'y', 'width', 'softness', 'strength']);
const CURSOR_COMPOSITION_FIELDS = new Set(['mode', 'amount', 'smoothness']);

const KEY_FIELDS: Record<QuickEditFocusFamily, ReadonlySet<string>> = {
  zoom: new Set(['id', 'at', 'family', 'transition', 'transform', 'motionBlur']),
  spotlight: new Set(['id', 'at', 'family', 'transition', 'spotlight']),
  lens: new Set(['id', 'at', 'family', 'transition', 'spotlight']),
  border: new Set(['id', 'at', 'family', 'transition', 'border']),
  '3d': new Set([
    'id',
    'at',
    'family',
    'transition',
    'perspective',
    'depthOfField',
    'cursorComposition',
  ]),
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
    const base: QuickEditFocusKeyBase = {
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
): { from: T; to: T; t: number } | null {
  if (!keys.length) return null;
  const u = clamp01(phase);
  const first = keys[0]!;
  if (keys.length === 1 || u <= first.at) return { from: first, to: first, t: 0 };
  const last = keys[keys.length - 1]!;
  if (u >= last.at) return { from: last, to: last, t: 0 };
  let low = 0;
  let high = keys.length - 1;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (keys[mid]!.at <= u) low = mid;
    else high = mid;
  }
  const from = keys[low]!;
  const to = keys[low + 1]!;
  if (from.transition === 'hold') return { from, to: from, t: 0 };
  const span = to.at - from.at;
  const raw = span > 0 ? (u - from.at) / span : 1;
  const t = cameraTransitionProgress(raw, from.transition ?? 'ease-in-out');
  return { from, to, t };
}

function cameraTranslation(camera: QuickEditCameraTransform) {
  const offset = (center: number) =>
    Math.max(0, Math.min(camera.scale - 1, center * camera.scale - 0.5));
  return { x: offset(camera.centerX), y: offset(camera.centerY) };
}

function interpolateZoomCamera(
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
  return interpolateZoomCamera(span.from.transform, span.to.transform, span.t);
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
  if (from.effect !== to.effect || from.lensShape !== to.lensShape) {
    return { kind: 'blend', from, to, t: span.t };
  }
  const optics = to.lensOptics ?? from.lensOptics;
  return {
    kind: 'single',
    spotlight: {
      ...to,
      area: lerpArea(from.area, to.area, span.t),
      strength: lerp(from.strength, to.strength, span.t),
      blur: lerp(from.blur, to.blur, span.t),
      roundness: lerp(from.roundness, to.roundness, span.t),
      ...(from.effect === 'magnify'
        ? {
            ...(from.magnification === undefined && to.magnification === undefined
              ? {}
              : { magnification: lerp(from.magnification ?? 2, to.magnification ?? 2, span.t) }),
            ...(optics === undefined ? {} : { lensOptics: optics }),
            ...(from.lensEdgeWidth === undefined && to.lensEdgeWidth === undefined
              ? {}
              : { lensEdgeWidth: lerp(from.lensEdgeWidth ?? 8, to.lensEdgeWidth ?? 8, span.t) }),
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
  return {
    ...base,
    area: lerpArea(from.area, to.area, span.t),
    color: lerpHexRgba(from.color, to.color, span.t),
    width: lerp(from.width, to.width, span.t),
    roundness: lerp(from.roundness, to.roundness, span.t),
    style: from.style,
  };
}

function normalizeRollAngle(angle: number): number {
  const normalized = ((((angle + 180) % 360) + 360) % 360) - 180;
  return normalized === -180 && angle > 0 ? 180 : normalized;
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
  const rollDelta = ((((b.rotateZ - a.rotateZ + 540) % 360) + 360) % 360) - 180;
  return {
    enabled: true,
    rotateX: lerp(a.rotateX, b.rotateX, t),
    rotateY: lerp(a.rotateY, b.rotateY, t),
    rotateZ: normalizeRollAngle(a.rotateZ + rollDelta * t),
    strength: lerp(a.strength, b.strength, t),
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

/** Reports whether a 3D region has active cursor composition on any key or unkeyed fallback. */
export function quickEditSpatialHasCursorComposition(region: QuickEditZoomRegion): boolean {
  if (region.effect !== '3d') return hasCursorComposition(region.cursorComposition);
  const keys = region.keys?.filter((key): key is QuickEditSpatialFocusKey => key.family === '3d');
  if (!keys?.length) return hasCursorComposition(region.cursorComposition);
  return keys.some((key) =>
    hasCursorComposition(key.cursorComposition ?? region.cursorComposition)
  );
}

/** Reports whether a 3D region authors an explicit per-key cursor composition on any key. */
export function hasExplicitKeyed3dComposition(region: QuickEditZoomRegion): boolean {
  return (
    region.effect === '3d' &&
    Boolean(region.keys?.some((key) => key.family === '3d' && key.cursorComposition !== undefined))
  );
}

function sameCursorComposition(
  a: CursorCompositionSettings | undefined,
  b: CursorCompositionSettings | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.mode === b.mode && a.amount === b.amount && a.smoothness === b.smoothness;
}

function isEffectiveManualComposition(
  region: QuickEditZoomRegion,
  composition: CursorCompositionSettings | undefined,
  explicitKeyComposition: boolean
): boolean {
  return (
    composition === undefined ||
    composition.mode === 'off' ||
    (!region.cursorFocus &&
      hasCursorComposition(composition) &&
      (composition.mode === 'orbit' ||
        (!explicitKeyComposition && (composition.mode === 'left' || composition.mode === 'right'))))
  );
}

/** Evaluates 3D spatial keyframes at normalized authored phase u in [0, 1]. */
export function evaluateQuickEditSpatialKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number,
  projectPose?: (
    endpoint: QuickEditZoomRegion,
    weight: number,
    explicitComposition: boolean
  ) => QuickEditZoomRegion
): QuickEditZoomRegion {
  const keys = region.keys?.filter((key): key is QuickEditSpatialFocusKey => key.family === '3d');
  if (!keys?.length) return projectPose ? projectPose(region, 1, false) : region;
  const span = sampleQuickEditFocusKeySpan(keys, phase);
  if (!span) return projectPose ? projectPose(region, 1, false) : region;
  const {
    perspective: _perspective,
    depthOfField: _depth,
    cursorComposition: _composition,
    ...rest
  } = region;
  const fromExplicit = span.from.cursorComposition !== undefined;
  const toExplicit = span.to.cursorComposition !== undefined;
  const fromComposition = span.from.cursorComposition ?? region.cursorComposition;
  const toComposition = span.to.cursorComposition ?? region.cursorComposition;
  const materialize = (
    perspective: CameraPerspective,
    depthOfField: CameraDepthOfField | undefined,
    cursorComposition: CursorCompositionSettings | undefined
  ): QuickEditZoomRegion => ({
    ...rest,
    perspective,
    ...(depthOfField ? { depthOfField } : {}),
    ...(cursorComposition ? { cursorComposition } : {}),
  });
  const fromContextlessFixed =
    !region.cursorFocus &&
    fromExplicit &&
    (fromComposition?.mode === 'left' || fromComposition?.mode === 'right') &&
    hasCursorComposition(fromComposition);
  const toContextlessFixed =
    !region.cursorFocus &&
    toExplicit &&
    (toComposition?.mode === 'left' || toComposition?.mode === 'right') &&
    hasCursorComposition(toComposition);
  const measureManualEndpoints =
    hasExplicitKeyed3dComposition(region) &&
    isEffectiveManualComposition(region, fromComposition, fromExplicit) &&
    (hasCameraPerspective(span.from.perspective) || hasCameraPerspective(span.to.perspective));
  if (
    projectPose &&
    span.t > 0 &&
    span.t < 1 &&
    (!sameCursorComposition(fromComposition, toComposition) ||
      fromContextlessFixed !== toContextlessFixed ||
      measureManualEndpoints)
  ) {
    const from = projectPose(
      materialize(span.from.perspective, span.from.depthOfField, fromComposition),
      1 - span.t,
      fromExplicit
    );
    const to = projectPose(
      materialize(span.to.perspective, span.to.depthOfField, toComposition),
      span.t,
      toExplicit
    );
    return materialize(
      interpolateSpatialPerspective(
        from.perspective ?? DEFAULT_CAMERA_PERSPECTIVE,
        to.perspective ?? DEFAULT_CAMERA_PERSPECTIVE,
        span.t
      ),
      interpolateSpatialDepth(from.depthOfField, to.depthOfField, span.t),
      fromComposition
    );
  }
  const useTo = Boolean(projectPose) && span.t >= 1;
  const pose = materialize(
    interpolateSpatialPerspective(span.from.perspective, span.to.perspective, span.t),
    interpolateSpatialDepth(span.from.depthOfField, span.to.depthOfField, span.t),
    useTo ? toComposition : fromComposition
  );
  return projectPose ? projectPose(pose, 1, useTo ? toExplicit : fromExplicit) : pose;
}

/** Materializes legacy 3D A/B spatialMotion into explicit 3D keyframes for first keyframe edit. */
export function materializeLegacySpatialMotionKeys(
  region: QuickEditZoomRegion,
  createId: () => string
): QuickEditSpatialFocusKey[] {
  const startPerspective = region.perspective ?? { ...DEFAULT_CAMERA_PERSPECTIVE };
  const depth = () => (region.depthOfField ? { depthOfField: { ...region.depthOfField } } : {});
  const composition = () =>
    region.cursorComposition ? { cursorComposition: { ...region.cursorComposition } } : {};
  if (region.spatialMotion?.enabled) {
    return [
      {
        id: createId(),
        at: 0,
        family: '3d',
        transition: region.spatialMotion.easing,
        perspective: { ...startPerspective },
        ...depth(),
        ...composition(),
      },
      {
        id: createId(),
        at: 1,
        family: '3d',
        perspective: { ...region.spatialMotion.end },
        ...depth(),
        ...composition(),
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
      ...composition(),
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

/** Deletes one key; omits `keys` when empty and clears any dangling terminal transition. */
export function deleteQuickEditFocusKey(
  region: QuickEditZoomRegion,
  keyId: string
): QuickEditZoomRegion | null {
  const existing = region.keys;
  if (!existing?.length || !existing.some((item) => item.id === keyId)) return null;
  const remaining = stripTerminalTransition(existing.filter((item) => item.id !== keyId));
  if (!remaining.length) {
    const { keys: _keys, ...withoutKeys } = region;
    return withoutKeys;
  }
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
  const duration = slices[0]!.duration;
  let bestAt: number | null = null;
  let bestDistance = Infinity;
  for (let i = 0; i < slices.length; i++) {
    const slice = slices[i]!;
    if (!(slice.end > slice.start) || !(slice.rate > 0)) continue;
    const low = clamp01(slice.offset / duration);
    const rawHigh = clamp01((slice.offset + (slice.end - slice.start) * slice.rate) / duration);
    const isFinalEnd = i === slices.length - 1 && Math.abs(rawHigh - 1) <= 1e-7;
    const high = isFinalEnd ? 1 : Math.max(low, rawHigh - 1e-6);
    const winLow = Math.max(low, minAt);
    const winHigh = Math.min(high, maxAt);
    if (winLow > winHigh) continue;
    const candidate = Math.max(winLow, Math.min(winHigh, current.at));
    const distance = Math.abs(candidate - current.at);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestAt = candidate;
    }
  }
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
    ...(evaluated.cursorComposition
      ? { cursorComposition: { ...evaluated.cursorComposition } }
      : {}),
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
 * Inserts a new key at `phase` in one atomic region update:
 * - On an unkeyed region with legacy 3D A/B `spatialMotion`, materializes the legacy
 *   endpoints first (selecting the requested pre-existing endpoint on exact 0 or 1 without
 *   adding a third key, or inserting an interior key when separated by at least
 *   `MIN_FOCUS_KEY_GAP` from both ends).
 * - On any other unkeyed region, snapshots the pre-edit evaluated pose at normalized
 *   phases 0 and 1 atomically (selecting the requested endpoint on exact 0 or 1 without
 *   duplicating it, or inserting the interior key between them when separated by at least
 *   `MIN_FOCUS_KEY_GAP` from both ends).
 * - On an already-keyed region, inserts only the requested key without silently adding edges.
 */
export function authorQuickEditFocusKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number,
  createId: () => string
): { region: QuickEditZoomRegion; keyId: string } | null {
  if (!canAuthorQuickEditFocusKeyAtPhase(region, phase)) return null;
  const family = quickEditFocusType(region);
  const existing = region.keys ?? [];
  if (existing.length > 0) {
    const keyId = createId();
    const key = createQuickEditFocusKeyAtPhase(region, phase, keyId);
    if (!key) return null;
    const updated = insertQuickEditFocusKey(region, key);
    return updated ? { region: updated, keyId } : null;
  }
  if (family === '3d' && region.spatialMotion?.enabled) {
    const materialized = materializeLegacySpatialMotionKeys(region, createId);
    const { spatialMotion: _motion, ...withoutMotion } = region;
    if (phase === 0 || phase === 1) {
      const validated = parseQuickEditFocusKeys(materialized, family);
      if (!validated) return null;
      return {
        region: { ...withoutMotion, keys: validated },
        keyId: phase === 0 ? validated[0]!.id : validated[validated.length - 1]!.id,
      };
    }
    const base = { ...withoutMotion, keys: materialized };
    const keyId = createId();
    const key = createQuickEditFocusKeyAtPhase(base, phase, keyId);
    if (!key) return null;
    const updated = insertQuickEditFocusKey(base, key);
    return updated ? { region: updated, keyId } : null;
  }
  const startId = createId();
  const innerId = phase === 0 || phase === 1 ? null : createId();
  const endId = createId();
  const startKey = createQuickEditFocusKeyAtPhase(region, 0, startId);
  const innerKey = innerId ? createQuickEditFocusKeyAtPhase(region, phase, innerId) : null;
  const endKey = createQuickEditFocusKeyAtPhase(region, 1, endId);
  if (!startKey || !endKey || (innerId && !innerKey)) return null;
  const combined = innerKey ? [startKey, innerKey, endKey] : [startKey, endKey];
  const validated = parseQuickEditFocusKeys(combined, family);
  if (!validated) return null;
  return {
    region: { ...region, keys: validated },
    keyId: phase === 0 ? startId : phase === 1 ? endId : innerId!,
  };
}

/** Clones Focus keyframes with fresh unique IDs while preserving phase, transitions, and payloads. */
export function cloneQuickEditFocusKeys(
  keys: readonly QuickEditFocusKey[] | undefined,
  createId: () => string
): QuickEditFocusKey[] | undefined {
  return keys?.map((key) => ({ ...structuredClone(key), id: createId() }));
}
