import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  CURSOR_MOTION_SHAPES,
  cursorMotionSegment,
  type CursorMotionShape,
} from '../../project/cursor-motion';
import { evaluateReviewCursorSegment } from '../timeline-placement';
import { resolveRecordingTarget } from '../../project/recording-target';
import type { CursorTrajectoryDescriptor } from '../../project/cursor-trajectory/types';
import type { RecordingActionEvent, VideoProjectCursorSample } from '../../project/types';
import { isBoundedNumber } from '../../project/validation/primitives';
import { reviewRecordingWindow } from '../telemetry';
import type { RecordedCursorFacts } from '../../project/cursor-focus-path/recorded';
import type {
  QuickEditCursorAppearance,
  QuickEditCursorAppearanceMode,
  QuickEditCursorAppearanceSet,
  QuickEditCursorMotion,
  ProjectedCursorMotion,
  QuickEditCursorMotionInherit,
} from './types';

export type ReviewCursorRecordedFacts = RecordedCursorFacts & {
  cursorTrajectory?: CursorTrajectoryDescriptor | undefined;
};

type ReviewCursorHistoryStatus = 'none' | 'loading' | 'ready' | 'partial' | 'unavailable';

export interface ReviewCursorHistoryCapability {
  status: ReviewCursorHistoryStatus;
  /** True when the recording declares usable separable cursor observations (even while loading/partial). */
  hasRecordedTrack: boolean;
  /** True when the source video already has a baked-in system cursor (`embedded-fallback`). */
  embeddedFallback: boolean;
  /** True when track-level recorded cursor rendering ('dynamic' / 'fixed') is eligible. */
  canRenderRecordedOverlay: boolean;
}

export interface ResolvedReviewCursorStyle {
  shape: CursorMotionShape;
  size: number;
  color: string;
  outline: string;
  shadow: boolean;
}

interface ResolvedReviewCursorFrame {
  /** Normalized source-frame coordinates [0, 1]. */
  x: number;
  y: number;
  style: ResolvedReviewCursorStyle;
  origin: 'authored' | 'recorded';
  motionId?: string;
}

interface ResolveReviewCursorFrameInput {
  /** Effective (projected & track-gated) authored cursor motions, if cursor track is active. */
  cursorMotions?: readonly ProjectedCursorMotion[] | undefined;
  /** Effective track cursor appearance, if cursor track is active. */
  cursorAppearance?: QuickEditCursorAppearance | undefined;
  /** Bounded recorded cursor facts for the current frame/window (null/undefined when unavailable). */
  recordedFacts?: ReviewCursorRecordedFacts | null | undefined;
  /** Recorded source time; undefined/non-finite during intro/outro/non-source intervals. */
  sourceTime?: number | undefined;
  /** Result timeline time for result-domain authored clips. */
  resultTime: number;
}

export const MIN_QUICK_EDIT_CURSOR_APPEARANCE_SIZE = 12;
export const MAX_QUICK_EDIT_CURSOR_APPEARANCE_SIZE = 160;

/** Starting fixed style matching the ordinary CursorMotion authoring palette. */
export const DEFAULT_QUICK_EDIT_CURSOR_STYLE = Object.freeze({
  shape: 'arrow' as const,
  size: 48,
  color: '#000000',
  outline: '#ffffff',
  shadow: true,
});

const appearanceFields: readonly string[] = [
  'mode',
  'set',
  'shape',
  'size',
  'color',
  'outline',
  'shadow',
];

function isCursorAppearanceMode(value: unknown): value is QuickEditCursorAppearanceMode {
  return value === 'inherit' || value === 'dynamic' || value === 'fixed';
}

function isCursorAppearanceSet(value: unknown): value is QuickEditCursorAppearanceSet {
  return value === 'apple';
}

function isCursorMotionShape(value: unknown): value is CursorMotionShape {
  return typeof value === 'string' && (CURSOR_MOTION_SHAPES as readonly string[]).includes(value);
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

/**
 * Pure default computation for Gallery cursor track appearance when the persisted
 * field is absent. Storage and baselines never materialize this default on load.
 */
export function createDefaultQuickEditCursorAppearance(
  hasUsableRecordedCursor: boolean
): QuickEditCursorAppearance {
  return {
    mode: hasUsableRecordedCursor ? 'inherit' : 'fixed',
    set: 'apple',
    shape: DEFAULT_QUICK_EDIT_CURSOR_STYLE.shape,
    size: DEFAULT_QUICK_EDIT_CURSOR_STYLE.size,
    color: DEFAULT_QUICK_EDIT_CURSOR_STYLE.color,
    outline: DEFAULT_QUICK_EDIT_CURSOR_STYLE.outline,
    shadow: DEFAULT_QUICK_EDIT_CURSOR_STYLE.shadow,
  };
}

/** Resolves stored track appearance or falls back to the computed default without mutating state. */
export function resolveEffectiveQuickEditCursorAppearance(
  stored: QuickEditCursorAppearance | undefined,
  hasUsableRecordedCursor: boolean
): QuickEditCursorAppearance {
  return stored ?? createDefaultQuickEditCursorAppearance(hasUsableRecordedCursor);
}

/** True when a Gallery cursor-motion clip inherits appearance from the cursor track. */
export function isQuickEditCursorMotionAppearanceInherited(
  motion: Pick<QuickEditCursorMotion, 'inherit'>
): boolean {
  return motion.inherit?.appearance === true;
}

/** True when a Gallery cursor-motion clip inherits its path from recorded cursor observations. */
export function isQuickEditCursorMotionPathInherited(
  motion: Pick<QuickEditCursorMotion, 'inherit'>
): boolean {
  return motion.inherit?.path === true;
}

/** Strictly parses Gallery cursor track appearance, rejecting unknown fields and out-of-range values. */
export function parseQuickEditCursorAppearance(value: unknown): QuickEditCursorAppearance | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (
    keys.length !== appearanceFields.length ||
    keys.some((key) => !appearanceFields.includes(key))
  )
    return null;
  const { mode, set, shape, size, color, outline, shadow } = value;
  if (
    !isCursorAppearanceMode(mode) ||
    !isCursorAppearanceSet(set) ||
    !isCursorMotionShape(shape) ||
    !isBoundedNumber(
      size,
      MIN_QUICK_EDIT_CURSOR_APPEARANCE_SIZE,
      MAX_QUICK_EDIT_CURSOR_APPEARANCE_SIZE
    ) ||
    !isHexColor(color) ||
    !isHexColor(outline) ||
    typeof shadow !== 'boolean'
  )
    return null;
  return { mode, set, shape, size, color, outline, shadow };
}

/**
 * Strictly parses Gallery-only cursor-motion inheritance flags.
 * Absent (`undefined`) means explicit custom style and path; empty or unknown keys are rejected.
 */
export function parseQuickEditCursorMotionInherit(
  value: unknown
): QuickEditCursorMotionInherit | undefined | null {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length === 0) return null;
  const inherit: QuickEditCursorMotionInherit = {};
  for (const key of keys) {
    if (value[key] !== true) return null;
    if (key === 'appearance') inherit.appearance = true;
    else if (key === 'path') inherit.path = true;
    else return null;
  }
  return inherit;
}

const DYNAMIC_CLICK_LEAD_SECONDS = 0.12;
const DYNAMIC_CLICK_TRAIL_SECONDS = 0.18;
const DYNAMIC_DRAG_MIN_HOLD_SECONDS = 0.12;
const DYNAMIC_DRAG_MIN_DISTANCE_SQ = 0.0001;
const DYNAMIC_MAX_HOLD_SECONDS = 10;

const POINTER_TARGET_KINDS: readonly string[] = [
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'select',
  'listbox',
  'combobox',
  'slider',
  'tab',
  'menuitem',
];

/** True when a recorded cursor sample has a finite, visible, observed normalized point. */
function isObservedRecordedCursorSample(
  sample: VideoProjectCursorSample
): sample is VideoProjectCursorSample & { recordingPoint: { x: number; y: number } } {
  return (
    sample.visible &&
    sample.recordingPoint !== undefined &&
    sample.recordingPoint !== null &&
    Number.isFinite(sample.time) &&
    Number.isFinite(sample.recordingPoint.x) &&
    Number.isFinite(sample.recordingPoint.y) &&
    (sample.observation === undefined || sample.observation === 'observed')
  );
}

/**
 * Classifies recorded cursor history support for gating track appearance modes and overlays.
 * Embedded-fallback captures never admit a duplicate recorded overlay even if coordinates exist.
 */
export function resolveReviewCursorHistoryCapability(
  facts: ReviewCursorRecordedFacts | null | undefined,
  history?: {
    initialLoading?: boolean;
    incomplete?: boolean;
    failed?: boolean;
  }
): ReviewCursorHistoryCapability {
  const embeddedFallback = facts?.cursorTrack?.captureMode === 'embedded-fallback';
  if (!facts || embeddedFallback || facts.cursorTrack?.captureMode !== 'separate') {
    return {
      status: 'none',
      hasRecordedTrack: false,
      embeddedFallback,
      canRenderRecordedOverlay: false,
    };
  }
  const trajectory = facts.cursorTrajectory;
  const hasInlineObserved = facts.cursorTrack.samples.some(isObservedRecordedCursorSample);
  if (trajectory) {
    const hasPlayableTrack = trajectory.totalSamples > 0 || hasInlineObserved;
    const hasArchive = trajectory.totalBlocks > 0 || hasPlayableTrack;
    if (!hasArchive) {
      return {
        status: history?.failed || trajectory.state === 'unavailable' ? 'unavailable' : 'none',
        hasRecordedTrack: false,
        embeddedFallback: false,
        canRenderRecordedOverlay: false,
      };
    }
    const status: ReviewCursorHistoryStatus =
      history?.failed || trajectory.state === 'unavailable'
        ? 'unavailable'
        : history?.initialLoading
          ? 'loading'
          : history?.incomplete || trajectory.state === 'incomplete'
            ? 'partial'
            : hasPlayableTrack
              ? 'ready'
              : 'none';
    return {
      status,
      hasRecordedTrack: hasPlayableTrack,
      embeddedFallback: false,
      canRenderRecordedOverlay: hasPlayableTrack,
    };
  }
  return {
    status: hasInlineObserved ? 'ready' : 'none',
    hasRecordedTrack: hasInlineObserved,
    embeddedFallback: false,
    canRenderRecordedOverlay: hasInlineObserved,
  };
}

/** True when the recording declares usable separable cursor observations. */
export function hasUsableRecordedCursorTrack(
  facts: ReviewCursorRecordedFacts | null | undefined
): boolean {
  return resolveReviewCursorHistoryCapability(facts).canRenderRecordedOverlay;
}

/** True when track-level cursor appearance actively renders a separable recorded cursor overlay. */
export function hasActiveReviewRecordedCursorOverlay(
  cursorAppearance: QuickEditCursorAppearance | undefined,
  facts: ReviewCursorRecordedFacts | null | undefined
): boolean {
  return (
    cursorAppearance !== undefined &&
    cursorAppearance.mode !== 'inherit' &&
    hasUsableRecordedCursorTrack(facts)
  );
}

function findLastSampleAtOrBefore(
  samples: readonly VideoProjectCursorSample[],
  sourceTime: number
): number {
  let low = 0;
  let high = samples.length - 1;
  let result = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (samples[mid]!.time <= sourceTime) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return result;
}

/**
 * Evaluates normalized [0, 1] recorded cursor position at `sourceTime` from bounded observations.
 * Returns null for embedded-fallback captures, gaps, hidden/outside/paused states, and out-of-window times.
 */
export function evaluateRecordedCursorPosition(
  facts: ReviewCursorRecordedFacts | null | undefined,
  sourceTime: number
): { x: number; y: number } | null {
  if (!facts || !Number.isFinite(sourceTime) || facts.cursorTrack?.captureMode !== 'separate')
    return null;
  const samples = facts.cursorTrack.samples;
  if (!samples.length) return null;
  const knownEndSeconds = reviewRecordingWindow(facts)?.cursorEndSeconds;
  if (knownEndSeconds !== undefined && sourceTime > knownEndSeconds) return null;
  const index = findLastSampleAtOrBefore(samples, sourceTime);
  if (index < 0) return null;
  const previous = samples[index]!;
  if (!isObservedRecordedCursorSample(previous)) return null;
  if (previous.time === sourceTime) {
    return { x: previous.recordingPoint.x, y: previous.recordingPoint.y };
  }
  const next = samples[index + 1];
  if (next) {
    if (
      previous.captureSegment !== next.captureSegment ||
      previous.observationClockId !== next.observationClockId
    )
      return null;
    if (isObservedRecordedCursorSample(next) && next.time > previous.time) {
      const progress = (sourceTime - previous.time) / (next.time - previous.time);
      return {
        x:
          previous.recordingPoint.x +
          (next.recordingPoint.x - previous.recordingPoint.x) * progress,
        y:
          previous.recordingPoint.y +
          (next.recordingPoint.y - previous.recordingPoint.y) * progress,
      };
    }
    return { x: previous.recordingPoint.x, y: previous.recordingPoint.y };
  }
  return { x: previous.recordingPoint.x, y: previous.recordingPoint.y };
}

function resolvedClickUpPoint(data: RecordingActionEvent['data']): { x: number; y: number } | null {
  const legacyX = data['recordingUpX'];
  const legacyY = data['recordingUpY'];
  if (
    typeof legacyX === 'number' &&
    typeof legacyY === 'number' &&
    Number.isFinite(legacyX) &&
    Number.isFinite(legacyY)
  ) {
    return { x: legacyX, y: legacyY };
  }
  const archiveX = data['upX'];
  const archiveY = data['upY'];
  if (isBoundedNumber(archiveX, 0, 1) && isBoundedNumber(archiveY, 0, 1)) {
    return { x: archiveX, y: archiveY };
  }
  return null;
}

/**
 * Deterministically maps confirmed recorded pointer events and bounded target semantics to
 * an Apple cursor shape. Ordinary movement without confirmed interaction facts returns `'arrow'`.
 */
export function resolveDynamicCursorShape(
  facts: ReviewCursorRecordedFacts | null | undefined,
  sourceTime: number
): CursorMotionShape {
  if (!facts || !Number.isFinite(sourceTime)) return 'arrow';
  let bestTarget: { shape: 'text' | 'pointer'; distance: number } | null = null;
  for (const event of facts.actionEvents) {
    if (event.kind !== 'CLICK' || !Number.isFinite(event.time)) continue;
    const rawUp = event.data['upTime'];
    const upTime =
      typeof rawUp === 'number' && Number.isFinite(rawUp) && rawUp > event.time ? rawUp : undefined;
    let holdEnd: number | undefined;
    if (event.data['completion'] === 'released' && upTime !== undefined) {
      const holdDuration = upTime - event.time;
      const upPoint = resolvedClickUpPoint(event.data);
      const moved =
        event.recordingPoint !== undefined &&
        event.recordingPoint !== null &&
        upPoint !== null &&
        (upPoint.x - event.recordingPoint.x) ** 2 + (upPoint.y - event.recordingPoint.y) ** 2 >=
          DYNAMIC_DRAG_MIN_DISTANCE_SQ;
      const dragGesture =
        event.data['gestureType'] === 'drag' || event.data['gestureType'] === 'native-drag';
      if (holdDuration >= DYNAMIC_DRAG_MIN_HOLD_SECONDS || moved || dragGesture) {
        holdEnd = Math.min(upTime, event.time + DYNAMIC_MAX_HOLD_SECONDS);
      }
    } else if (Number.isFinite(event.duration) && event.duration >= DYNAMIC_DRAG_MIN_HOLD_SECONDS) {
      holdEnd = event.time + Math.min(event.duration, DYNAMIC_MAX_HOLD_SECONDS);
    }
    if (holdEnd !== undefined && sourceTime >= event.time && sourceTime <= holdEnd) {
      return 'grab';
    }
    const windowStart = event.time - DYNAMIC_CLICK_LEAD_SECONDS;
    const windowEnd = Math.max(
      event.time + DYNAMIC_CLICK_TRAIL_SECONDS,
      upTime !== undefined
        ? Math.min(upTime + DYNAMIC_CLICK_TRAIL_SECONDS, event.time + DYNAMIC_MAX_HOLD_SECONDS)
        : event.time + DYNAMIC_CLICK_TRAIL_SECONDS
    );
    if (sourceTime < windowStart || sourceTime > windowEnd) continue;
    const target = resolveRecordingTarget(event.data);
    if (target.source === 'unknown' || target.kind === 'unknown') continue;
    const candidateShape: 'text' | 'pointer' | null =
      target.kind === 'text-field' || target.kind === 'number-field'
        ? 'text'
        : POINTER_TARGET_KINDS.includes(target.kind)
          ? 'pointer'
          : null;
    if (!candidateShape) continue;
    const distance = Math.abs(sourceTime - event.time);
    if (
      !bestTarget ||
      distance < bestTarget.distance ||
      (distance === bestTarget.distance && candidateShape === 'text' && bestTarget.shape !== 'text')
    ) {
      bestTarget = { shape: candidateShape, distance };
    }
  }
  return bestTarget?.shape ?? 'arrow';
}

/**
 * Shared per-frame cursor resolver for Canvas2D, GPU, and export.
 * Preserves existing `evaluateCursorMotion` ordering/timing while supporting independent
 * clip inheritance and optional separable recorded track rendering without double cursors.
 */
export function resolveReviewCursorFrame(
  input: ResolveReviewCursorFrameInput
): ResolvedReviewCursorFrame | null {
  const { cursorMotions, cursorAppearance, recordedFacts, sourceTime, resultTime } = input;
  const hasRecorded = hasUsableRecordedCursorTrack(recordedFacts);
  const finiteSourceTime =
    sourceTime !== undefined && Number.isFinite(sourceTime) ? sourceTime : undefined;
  const clock = (motion: QuickEditCursorMotion) =>
    motion.timeDomain === 'result' ? resultTime : (finiteSourceTime ?? resultTime);
  const activeMotion = cursorMotions?.find(
    (motion) => motion.enabled && clock(motion) >= motion.start && clock(motion) < motion.end
  );
  if (activeMotion) {
    let position: { x: number; y: number } | null;
    if (isQuickEditCursorMotionPathInherited(activeMotion)) {
      position =
        finiteSourceTime !== undefined
          ? evaluateRecordedCursorPosition(recordedFacts, finiteSourceTime)
          : null;
    } else {
      const evaluated = evaluateReviewCursorSegment(
        cursorMotionSegment(activeMotion),
        clock(activeMotion),
        0.5,
        activeMotion.projection
      );
      position = evaluated ? { x: evaluated.x, y: evaluated.y } : null;
    }
    if (!position) return null;
    let style: ResolvedReviewCursorStyle;
    if (isQuickEditCursorMotionAppearanceInherited(activeMotion)) {
      const track = resolveEffectiveQuickEditCursorAppearance(cursorAppearance, hasRecorded);
      const canUseDynamicShape =
        track.mode === 'dynamic' &&
        hasRecorded &&
        finiteSourceTime !== undefined &&
        evaluateRecordedCursorPosition(recordedFacts, finiteSourceTime) !== null;
      style = {
        shape: canUseDynamicShape
          ? resolveDynamicCursorShape(recordedFacts, finiteSourceTime)
          : track.shape,
        size: track.size,
        color: track.color,
        outline: track.outline,
        shadow: track.shadow,
      };
    } else {
      style = {
        shape: activeMotion.shape,
        size: activeMotion.size,
        color: activeMotion.color,
        outline: activeMotion.outline,
        shadow: activeMotion.shadow,
      };
    }
    return {
      x: position.x,
      y: position.y,
      style,
      origin: 'authored',
      motionId: activeMotion.id,
    };
  }
  if (!cursorAppearance || cursorAppearance.mode === 'inherit' || finiteSourceTime === undefined) {
    return null;
  }
  const recordedPosition = evaluateRecordedCursorPosition(recordedFacts, finiteSourceTime);
  if (!recordedPosition) return null;
  return {
    x: recordedPosition.x,
    y: recordedPosition.y,
    style: {
      shape:
        cursorAppearance.mode === 'dynamic'
          ? resolveDynamicCursorShape(recordedFacts, finiteSourceTime)
          : cursorAppearance.shape,
      size: cursorAppearance.size,
      color: cursorAppearance.color,
      outline: cursorAppearance.outline,
      shadow: cursorAppearance.shadow,
    },
    origin: 'recorded',
  };
}
