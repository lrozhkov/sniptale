import {
  parseCompositionJoinSettings,
  type CompositionJoinSettings,
} from '../project/scene/composition-join';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { ReviewAnchor, ReviewTransitionEdit, ReviewEdit } from './types';

/** One centisecond gives each side a nonempty interval without binding the tool to keyframes. */
export const REVIEW_TRANSITION_MIN_SIDE = 0.01;

export function parseReviewTransitionEffect(value: unknown): ReviewTransitionEdit['effect'] | null {
  if (!isRecord(value)) return null;
  const settings = parseCompositionJoinSettings({ ...value, before: 1, after: 1 });
  return settings ? reviewTransitionEffect(settings) : null;
}

export function reviewTransitionEffect(settings: CompositionJoinSettings) {
  const { before: _before, after: _after, ...effect } = settings;
  return effect;
}

/** A later cut or freeze can mask the effect without destroying its authored interval. */
export function reviewTransitionBlocked(
  range: { start: number; end: number },
  edits: readonly ReviewEdit[]
) {
  return edits.some((edit) =>
    edit.kind === 'cut'
      ? edit.start < range.end && edit.end > range.start
      : edit.kind === 'freeze' && edit.start > range.start && edit.start < range.end
  );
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
}): ReviewTransitionEdit | null {
  if (args.selection.kind !== 'range') return null;
  const { start, end } = args.selection;
  const split = args.split ?? start + (end - start) / 2;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end > args.duration ||
    !validReviewTransitionSplit(start, split, end) ||
    reviewTransitionBlocked({ start, end }, args.edits) ||
    args.edits.some((edit) => edit.kind === 'transition' && edit.start < end && edit.end > start)
  )
    return null;
  return {
    id: args.id,
    kind: 'transition',
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
    split,
    effect: args.effect ?? { type: 'dissolve' },
  };
}

export function hasReviewTransitions(edits: readonly ReviewEdit[]) {
  return edits.some(
    (edit) => edit.kind === 'transition' || (edit.kind === 'cut' && edit.transition)
  );
}
