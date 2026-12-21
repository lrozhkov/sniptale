import { joinSeconds, parseCompositionJoinSettings } from '../project/scene/composition-join';
import { createReviewDisplayMap } from './timeline';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type {
  ReviewAnchor,
  ReviewTransitionEdit,
  ReviewEdit,
  ReviewTransitionSettings,
  ReviewTransitionFreezeStart,
} from './types';

/** One centisecond gives each side a nonempty interval without binding the tool to keyframes. */
export const REVIEW_TRANSITION_MIN_SIDE = 0.01;

/** Gallery cut presets start at half a second across both sides. */
export const reviewCutPortionSeconds = {
  initial: 0.25,
  max: joinSeconds.max,
  step: joinSeconds.step,
};

/** Parse Gallery scope separately from the shared Native join contract. */
export function parseReviewTransitionSettings(value: unknown): ReviewTransitionSettings | null {
  if (!isRecord(value)) return null;
  const { scope, ...effect } = value;
  if (scope !== undefined && scope !== 'scene' && scope !== 'video') return null;
  const settings = parseCompositionJoinSettings(effect);
  return settings && (scope === 'video' ? { ...settings, scope } : settings);
}

export function parseReviewTransitionEffect(value: unknown): ReviewTransitionEdit['effect'] | null {
  if (!isRecord(value)) return null;
  const settings = parseReviewTransitionSettings({ ...value, before: 1, after: 1 });
  return settings ? reviewTransitionEffect(settings) : null;
}

export function reviewTransitionEffect(settings: ReviewTransitionSettings) {
  const { before: _before, after: _after, ...effect } = settings;
  return effect;
}

/** Decode an optional hold-relative position without trusting stored coordinates. */
export function parseReviewTransitionFreezeStart(
  value: unknown
): ReviewTransitionFreezeStart | null {
  if (!isRecord(value)) return null;
  const { freezeId, offset } = value;
  return typeof freezeId === 'string' &&
    freezeId.length > 0 &&
    freezeId.length <= 256 &&
    typeof offset === 'number' &&
    Number.isFinite(offset) &&
    offset >= 0 &&
    offset <= 600
    ? { freezeId, offset }
    : null;
}

/** The rectangle keeps authored seconds on the display clock, including inserted time. */
export function reviewTransitionDisplayRange(
  edit: ReviewTransitionEdit,
  display: ReturnType<typeof createReviewDisplayMap>
) {
  const length = edit.end - edit.start;
  const hold =
    edit.freezeStart &&
    display.parts.find((part) => part.segment.freezeId === edit.freezeStart?.freezeId);
  const start = Math.min(
    display.duration - length,
    hold && edit.freezeStart
      ? hold.start + Math.min(edit.freezeStart.offset, hold.end - hold.start)
      : display.sourceToDisplay(edit.displaySourceStart ?? edit.start)
  );
  return { start, end: start + length, split: start + (edit.split - edit.start) };
}

export function validReviewTransitionSplit(start: number, split: number, end: number) {
  return (
    Number.isFinite(split) &&
    split - start >= REVIEW_TRANSITION_MIN_SIDE - 1e-9 &&
    end - split >= REVIEW_TRANSITION_MIN_SIDE - 1e-9
  );
}

export function createReviewTransition(args: {
  id: string;
  selection: ReviewAnchor;
  duration: number;
  edits: readonly ReviewEdit[];
  split?: number;
  effect?: ReviewTransitionEdit['effect'];
  freezeStart?: ReviewTransitionFreezeStart;
  displaySourceStart?: number;
}): ReviewTransitionEdit | null {
  if (args.selection.kind !== 'range') return null;
  const { start, end } = args.selection;
  const { displaySourceStart } = args;
  const split = args.split ?? start + (end - start) / 2;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end > args.duration ||
    (displaySourceStart !== undefined &&
      (args.freezeStart || !(displaySourceStart >= start && displaySourceStart <= end))) ||
    !validReviewTransitionSplit(start, split, end)
  )
    return null;
  const candidate: ReviewTransitionEdit = {
    id: args.id,
    kind: 'transition',
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
    split,
    effect: args.effect ?? { type: 'dissolve' },
    ...(args.freezeStart ? { freezeStart: args.freezeStart } : {}),
    ...(displaySourceStart === undefined ? {} : { displaySourceStart }),
  };
  return reviewTransitionPlacementOccupied(candidate, args.edits, args.duration) ? null : candidate;
}

/** Timing on the source and hold clocks defines where a plate is placed. */
export function sameReviewTransitionPlacement(
  left: ReviewTransitionEdit,
  right: ReviewTransitionEdit
) {
  return (
    left.start === right.start &&
    left.end === right.end &&
    left.displaySourceStart === right.displaySourceStart &&
    left.freezeStart?.freezeId === right.freezeStart?.freezeId &&
    left.freezeStart?.offset === right.freezeStart?.offset
  );
}

/** The command and history use the same occupied intervals on the display clock. */
export function reviewTransitionPlacementOccupied(
  candidate: ReviewTransitionEdit,
  edits: readonly ReviewEdit[],
  duration: number
) {
  const display = edits.some((edit) => edit.kind === 'freeze')
    ? createReviewDisplayMap(duration, edits)
    : null;
  const interval = display ? reviewTransitionDisplayRange(candidate, display) : candidate;
  return edits.some((edit) => {
    if (edit.kind !== 'transition' || edit.id === candidate.id) return false;
    const other = display ? reviewTransitionDisplayRange(edit, display) : edit;
    const tolerance = display ? 1e-9 : 0;
    return other.start < interval.end - tolerance && other.end > interval.start + tolerance;
  });
}

export function hasReviewTransitions(edits: readonly ReviewEdit[]) {
  return edits.some(
    (edit) => edit.kind === 'transition' || (edit.kind === 'cut' && edit.transition)
  );
}
