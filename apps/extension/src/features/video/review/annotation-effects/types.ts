import type { ShapeParent } from '../../project/motion/shape-parent';
import type { GraphicKind } from '@sniptale/runtime-contracts/video/rectangle';
import type { RectangleValues, RectangleMotion } from '../../project/motion/rectangle';
import type { ReviewTextAppearance } from './text-appearance';
import type { ReviewVisualPlacement } from '../visual-anchor';
/** Canonical plane fractions; rotation is clockwise radians around the body centre. */
export interface ReviewAnnotationEffectTransform {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

const REVIEW_ANNOTATION_PHASE_KEYS = ['enter', 'hold', 'exit'] as const;
export type ReviewAnnotationPhaseKey = (typeof REVIEW_ANNOTATION_PHASE_KEYS)[number];
export const REVIEW_ANNOTATION_PHASE_TEMPO_MIN = 0.25;
export const REVIEW_ANNOTATION_PHASE_TEMPO_MAX = 4;

/** Optional per-phase playback tempo multipliers; omitted or 1 means 1x. */
export interface ReviewAnnotationPhaseTempo {
  enter?: number | undefined;
  hold?: number | undefined;
  exit?: number | undefined;
}

/** Source-time annotation independent from the catalog and disposable timeline rows. */
export interface ReviewAnnotationEffect extends ReviewVisualPlacement {
  id: string;
  snapshotId: string;
  enabled: boolean;
  start: number;
  end: number;
  timeDomain?: 'result';
  attachment: 'content' | 'viewport';
  transform: ReviewAnnotationEffectTransform;
  controls: Record<string, string | number>;
  /** Canonical scene anchors; whole-object transforms carry them, while handle edits remain independent. */
  anchors?: Record<string, { x: number; y: number }>;
  phaseTempo?: ReviewAnnotationPhaseTempo | undefined;
  order: number;
}

export const REVIEW_TEXT_TRANSITIONS = [
  'none',
  'fade',
  'slide',
  'pop',
  'zoom',
  'bounce',
  'wipe',
  'words',
  'letters',
  'tracking',
  'typewriter',
  'blur',
  'cascade',
  'rise',
  'squeeze',
] as const;

export const REVIEW_TEXT_LOOPS = [
  'none',
  'shine',
  'pulse',
  'sway',
  'float',
  'breathe',
  'flicker',
] as const;

export const REVIEW_TEXT_DIRECTIONS = ['left', 'right', 'up', 'down'] as const;

const fraction = { min: 0, max: 1, step: 0.01, unit: 'fraction' } as const;
const seconds = { min: 0, max: 30, step: 0.05, unit: 'seconds' } as const;

/** A stored field can be inactive for the current preset and become active again later. */
export const textTransitionFields = {
  preset: { initial: 'none', values: REVIEW_TEXT_TRANSITIONS },
  duration: { ...seconds, initial: 0.35 },
  direction: { initial: 'up', values: REVIEW_TEXT_DIRECTIONS, activeFor: ['slide'] },
  distance: {
    ...fraction,
    initial: 0.15,
    activeFor: ['slide', 'bounce', 'tracking', 'blur', 'cascade', 'rise'],
  },
  stagger: { ...fraction, initial: 0.6, activeFor: ['words', 'letters', 'cascade'] },
} as const;

export const textLoopFields = {
  preset: { initial: 'none', values: REVIEW_TEXT_LOOPS },
  period: { ...seconds, min: 0.1, initial: 1.6 },
  amount: { ...fraction, initial: 0.35 },
} as const;

export function textMotionActive(
  field: { readonly initial: string | number; readonly activeFor?: readonly string[] },
  preset: string
) {
  return field.activeFor ? field.activeFor.includes(preset) : preset !== 'none';
}

type ReviewTextTransitionPreset = (typeof REVIEW_TEXT_TRANSITIONS)[number];
type ReviewTextLoopPreset = (typeof REVIEW_TEXT_LOOPS)[number];
type ReviewTextDirection = (typeof REVIEW_TEXT_DIRECTIONS)[number];

/** Authored timing is preserved when a transition has to fit a shorter render interval. */
export interface ReviewTextTransition {
  preset: ReviewTextTransitionPreset;
  duration: number;
  direction: ReviewTextDirection;
  distance: number;
  stagger: number;
}

/** An optional motion sampled in seconds elapsed since the end of the entrance. */
export interface ReviewTextLoop {
  preset: ReviewTextLoopPreset;
  period: number;
  amount: number;
}

/** Native text on the result clock, optionally anchored to source frames across edits. */
export interface ReviewAnnotationTextClip extends ReviewVisualPlacement {
  id: string;
  enabled: boolean;
  text: string;
  start: number;
  end: number;
  /** An absent attachment preserves the original viewport placement. */
  attachment?: ReviewAnnotationEffect['attachment'];
  parent?: ShapeParent;
  clipToBox?: true;
  transform: ReviewAnnotationEffectTransform;
  color: string;
  fontSize: number;
  appearance?: ReviewTextAppearance;
  order: number;
  entrance: ReviewTextTransition;
  loop: ReviewTextLoop;
  exit: ReviewTextTransition;
}

export interface ReviewShapeClip extends ReviewVisualPlacement, RectangleValues, RectangleMotion {
  id: string;
  enabled: boolean;
  kind: GraphicKind;
  strokeWidth?: number;
  order: number;
}

// Shared aggregate limit for projected text and shape spans during editing and parsing.
export const MAX_TOTAL_TEXT_ANCHOR_SPANS = 16_384;

/** Authored lane; disabled content remains editable and retained by history. */
export interface ReviewAnnotationEffects {
  enabled: boolean;
  instances: ReviewAnnotationEffect[];
  textClips?: ReviewAnnotationTextClip[];
  shapeClips?: ReviewShapeClip[];
}

/** JSON resource descriptor; bytes belong to the existing project-asset authority. */
export interface ReviewAnnotationEffectAsset {
  id: string;
  assetId: string;
  kind: 'image' | 'svg';
  mimeType: string;
  byteLength: number;
  sha256: string;
}

/** Immutable verified source outside history; history stores snapshot identities only. */
export interface ReviewAnnotationEffectSnapshot {
  id: string;
  schemaVersion: 'sniptale.animation.v1';
  kind: 'standalone';
  documentId: string;
  sha256: string;
  source: string;
  retainedByteLength: number;
  assets: ReviewAnnotationEffectAsset[];
}

/** Reserves a shared order, compacting exhausted values without changing the stacking order. */
export function prepareReviewAnnotationAppend(
  lane: ReviewAnnotationEffects = { enabled: true, instances: [] },
  count = 1
): { lane: ReviewAnnotationEffects; order: number } {
  const clips = [...lane.instances, ...(lane.textClips ?? []), ...(lane.shapeClips ?? [])];
  const order = Math.max(-1, ...clips.map((item) => item.order)) + 1;
  if (Number.isSafeInteger(order + (count - 1))) return { lane, order };

  clips.sort((a, b) => a.order - b.order);
  const orders = new Map(clips.map((clip, index) => [clip.id, index]));
  const reorder = <Clip extends { id: string; order: number }>(clip: Clip): Clip => ({
    ...clip,
    order: orders.get(clip.id) ?? clip.order,
  });
  return {
    lane: {
      ...lane,
      instances: lane.instances.map(reorder),
      ...(lane.shapeClips ? { shapeClips: lane.shapeClips.map(reorder) } : {}),
      ...(lane.textClips ? { textClips: lane.textClips.map(reorder) } : {}),
    },
    order: clips.length,
  };
}

type RectangleFrame = {
  kind: GraphicKind;
  strokeWidth?: number;
  attachment: 'viewport';
  id: string;
  order: number;
  frame: RectangleValues;
};
export type ReviewGraphic = ReviewAnnotationTextClip | RectangleFrame;

export function removeReviewGraphics(
  lane: ReviewAnnotationEffects,
  ids: ReadonlySet<string>
): ReviewAnnotationEffects {
  return {
    ...lane,
    instances: lane.instances.filter((clip) => !ids.has(clip.id)),
    ...(lane.shapeClips ? { shapeClips: lane.shapeClips.filter((clip) => !ids.has(clip.id)) } : {}),
    ...(lane.textClips
      ? {
          textClips: lane.textClips
            .filter((clip) => !ids.has(clip.id))
            .map((clip) => {
              if (!clip.parent || !ids.has(clip.parent.id)) return clip;
              const { parent: _, ...rest } = clip;
              return { ...rest, clipToBox: true as const };
            }),
        }
      : {}),
  };
}
