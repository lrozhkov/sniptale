import { isUnitInterval } from '../../project/validation/primitives';
import type { MotionBlurSetting } from '../../project/motion/blur';
import {
  MAX_QUICK_EDIT_FOCUS_KEYS,
  MIN_FOCUS_KEY_GAP,
  parseQuickEditFocusKeys,
  isFocusKeyId,
  sampleSpotlightFocusKeys,
  sampleBorderFocusKeys,
  sampleSpatialFocusKeys,
  sampleZoomFocusKeys,
} from '../../project/motion/focus-keyframes';
export { MAX_QUICK_EDIT_FOCUS_KEYS, MIN_FOCUS_KEY_GAP, parseQuickEditFocusKeys };
import {
  DEFAULT_CAMERA_PERSPECTIVE,
  cameraSpatialMotionPose,
  type CameraDepthOfField,
  type CameraPerspective,
  type CursorCompositionSettings,
} from '../../project/motion/spatial';
import {
  createQuickEditSpotlight,
  type QuickEditBorder,
  type QuickEditSpotlight,
} from '../../project/scene/focus-appearance';
import { projectSourceFocusPhases } from '../../project/motion/source-phase-projection';
import { projectReviewVisualRange } from '../timeline-placement';
import { projectReviewVisualAnchor, reviewVisualAnchorDuration } from '../visual-anchor';
import type { ReviewTimeSegment } from '../time-segment';
import { quickEditFocusType } from './focus-layout';
import type {
  QuickEditBorderKeyPayload,
  QuickEditCameraTransform,
  QuickEditFocusKey,
  QuickEditFocusKeyEasing,
  QuickEditLensKeyPayload,
  QuickEditSpatialFocusKey,
  QuickEditSpotlightKeyPayload,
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

function focusTrajectoryDuration(region: QuickEditZoomRegion) {
  return (
    (region.phaseClock ?? region.spatialClock ?? region.borderClock)?.duration ??
    region.end - region.start
  );
}

export { cameraTranslation, interpolateZoomCamera } from '../../project/motion/focus-keyframes';

/** Evaluates a zoom region's camera transform at normalized authored phase u in [0, 1]. */
export function evaluateQuickEditZoomKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number
): QuickEditCameraTransform {
  return region.keys?.length
    ? (sampleZoomFocusKeys(region.keys, phase, focusTrajectoryDuration(region)) ?? region.transform)
    : region.transform;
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

export { materializeSpotlightFromKey } from '../../project/motion/focus-keyframes';

export function evaluateQuickEditSpotlightKeyAtPhase(region: QuickEditZoomRegion, phase: number) {
  return sampleSpotlightFocusKeys(region, phase, focusTrajectoryDuration(region));
}

export function evaluateQuickEditBorderKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number
): QuickEditBorder {
  return sampleBorderFocusKeys(region, phase, focusTrajectoryDuration(region));
}

/** Interpolates manual 3D pose. Automatic composition belongs to the interval. */
export function evaluateQuickEditSpatialKeyAtPhase(
  region: QuickEditZoomRegion,
  phase: number,
  projectPose?: (pose: QuickEditZoomRegion, keepPerspectiveWindow: boolean) => QuickEditZoomRegion
): QuickEditZoomRegion {
  const sampled =
    region.keys && sampleSpatialFocusKeys(region.keys, phase, focusTrajectoryDuration(region));
  if (!sampled) return projectPose ? projectPose(region, false) : region;
  const { depthOfField: _depth, ...rest } = region;
  const { keepPerspectiveWindow, ...settings } = sampled;
  const pose = { ...rest, ...settings };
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
    if (!hasTransition && !hasMotionBlur && !key.speed) return key;
    if (key.family === 'zoom') {
      const { speed: _speed, transition: _transition, motionBlur: _motionBlur, ...terminal } = key;
      return terminal;
    }
    const { speed: _speed, transition: _transition, ...terminal } = key;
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
  speed?: import('@sniptale/runtime-contracts/video/rectangle').KeySpeed | null;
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
    speed: patchSpeed,
    motionBlur: patchMotionBlur,
    depthOfField: patchDepth,
    cursorComposition: patchComposition,
    ...payloadPatch
  } = patch;
  const nextBase: Record<string, unknown> = { ...current, ...payloadPatch };
  if (patchSpeed === null || patchTransition !== undefined) delete nextBase['speed'];
  if (patchSpeed) nextBase['speed'] = patchSpeed;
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
  if (!isUnitInterval(phase) || !isFocusKeyId(id)) return null;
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
