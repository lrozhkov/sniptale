import type { LayerStyle } from './layer-style';
import { followShape, type ShapeParent } from '../../project/motion/shape-parent';
import type { GraphicKind } from '@sniptale/runtime-contracts/video/rectangle';
import {
  sampleRectangle,
  type RectangleValues,
  type RectangleMotion,
} from '../../project/motion/rectangle';
import type { ReviewTextAppearance } from './text-appearance';
import { resolveReviewVisualAnchorTime, type ReviewVisualPlacement } from '../visual-anchor';
import type { ReviewTimeSegment } from '../time-segment';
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

interface GraphicPlacement extends ReviewVisualPlacement {
  layerStyle?: LayerStyle;
  /** null pins the graphic to the output. A changed video id requests a new sequence binding. */
  graphicTrack?: string | null;
}

interface CanvasGraphics {
  enabled: boolean;
  visible: boolean;
  locked: boolean;
}

/** Source-time annotation independent from the catalog and disposable timeline rows. */
export interface ReviewAnnotationEffect extends GraphicPlacement {
  binding?: 'timeline' | 'recording';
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
  direction: { initial: 'up', values: REVIEW_TEXT_DIRECTIONS, activeFor: ['slide'] },
  duration: { ...seconds, initial: 0.35 },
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

export type TextMotionFields = Readonly<
  Record<
    string,
    | { readonly initial: number; readonly min: number; readonly max: number }
    | { readonly initial: string; readonly values: readonly string[] }
  >
>;

export type TextMotionValues<Fields extends TextMotionFields> = {
  -readonly [Key in keyof Fields]: Fields[Key] extends {
    readonly values: readonly (infer Choice)[];
  }
    ? Choice
    : number;
};

/** Authored timing is preserved when a transition has to fit a shorter render interval. */
export type ReviewTextTransition = TextMotionValues<typeof textTransitionFields>;

/** An optional motion sampled in seconds elapsed since the end of the entrance. */
export type ReviewTextLoop = TextMotionValues<typeof textLoopFields>;

/** Native text on the result clock, optionally anchored to source frames across edits. */
export interface ReviewAnnotationTextClip extends GraphicPlacement {
  binding?: 'timeline' | 'recording';
  /** Seconds outside this piece retained for the original entrance, loop and exit. */
  phaseIn?: number;
  phaseOut?: number;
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
  /** Clockwise rotation of directional motion in radians, applied after local animation. */
  motionRotation?: number;
  order: number;
  entrance: ReviewTextTransition;
  loop: ReviewTextLoop;
  exit: ReviewTextTransition;
}

export interface ReviewShapeClip extends GraphicPlacement, RectangleValues, RectangleMotion {
  binding?: 'timeline' | 'recording';
  id: string;
  enabled: boolean;
  kind: GraphicKind;
  /** A source-space rectangle. It protects the recording before any derived view samples it. */
  privacy?: { mode: 'blur' | 'cover'; blurRadius: number };
  strokeWidth?: number;
  headSize?: number;
  order: number;
}

/** Current frame in plane fractions, centred at (x, y). The clips own the rendered pose. */
export interface ReviewGraphicGroup {
  id: string;
  name: string;
  members: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  /** Clockwise degrees and cumulative uniform scale since grouping. */
  rotation: number;
  scale: number;
}

// Shared aggregate limit for projected text and shape spans during editing and parsing.
export const MAX_TOTAL_TEXT_ANCHOR_SPANS = 16_384;

/** Authored lane; disabled content remains editable and retained by history. */
export interface ReviewAnnotationEffects {
  /** Derived from sequence tracks at render time. */
  trackMattes?: ReadonlySet<string>;
  canvasGraphics?: CanvasGraphics;
  enabled: boolean;
  instances: ReviewAnnotationEffect[];
  textClips?: ReviewAnnotationTextClip[];
  shapeClips?: ReviewShapeClip[];
  graphicGroups?: ReviewGraphicGroup[];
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

type Graphic = ReviewShapeClip | ReviewAnnotationTextClip | ReviewAnnotationEffect;

export function graphicAttachment(clip: Graphic): 'content' | 'viewport' {
  if ('kind' in clip) return clip.privacy ? 'content' : 'viewport';
  return clip.attachment ?? 'viewport';
}

export function sharesStack(a: Graphic, b: Graphic) {
  const privacy = 'kind' in a && !!a.privacy;
  return (
    privacy === ('kind' in b && !!b.privacy) && (!privacy || a.graphicTrack === b.graphicTrack)
  );
}

function graphics(lane: ReviewAnnotationEffects) {
  return [...lane.instances, ...(lane.textClips ?? []), ...(lane.shapeClips ?? [])];
}

export function annotationOrderBounds(lane: ReviewAnnotationEffects, id?: string) {
  const clips = graphics(lane);
  const target = id && clips.find((clip) => clip.id === id);
  const orders = clips.filter((clip) => !target || sharesStack(clip, target)).map((c) => c.order);
  return {
    back: orders.length ? Math.min(...orders) : 0,
    front: orders.length ? Math.max(...orders) : 0,
  };
}

/** Move into a shared slot. Rotate occupied slots without renumbering gaps. */
export function moveAnnotationLayer(
  lane: ReviewAnnotationEffects,
  id: string,
  order: number
): ReviewAnnotationEffects {
  if (!Number.isSafeInteger(order) || order < 0) throw Error('invalid-layer-order');
  const all = graphics(lane);
  const item = all.find((c) => c.id === id);
  if (!item) throw Error('missing-item');
  const target = all.find((c) => c.order === order);
  if (target && !sharesStack(item, target)) throw Error('invalid-layer-order');
  const clips = all.filter((c) => sharesStack(item, c)).sort((a, b) => a.order - b.order);
  const from = clips.indexOf(item);
  const to = clips.findIndex((c) => c.order === order);
  if (from === to) return lane;
  const orders = new Map([[id, order]]);
  if (to >= 0) {
    const step = Math.sign(to - from);
    for (let i = from; i !== to; i += step) orders.set(clips[i + step]!.id, clips[i]!.order);
  }
  return orderedLane(lane, orders);
}

/** Reuse only the visible owner's slots. A stale drag must never reorder a newer stack. */
export function reorderGraphicLayers(
  lane: ReviewAnnotationEffects,
  before: readonly string[],
  after: readonly string[]
): ReviewAnnotationEffects {
  const members = new Set(before);
  if (
    before.length !== after.length ||
    members.size !== before.length ||
    new Set(after).size !== before.length ||
    after.some((id) => !members.has(id)) ||
    after.every((id, index) => id === before[index])
  )
    return lane;
  const stack = graphics(lane)
    .filter((clip) => members.has(clip.id))
    .sort((a, b) => b.order - a.order);
  if (stack.length !== before.length || stack.some((item, index) => item.id !== before[index]))
    return lane;
  if (
    stack.some(
      (item) =>
        !sharesStack(item, stack[0]!) || graphicAttachment(item) !== graphicAttachment(stack[0]!)
    )
  )
    return lane;
  return orderedLane(lane, new Map(after.map((id, index) => [id, stack[index]!.order])));
}

function orderedLane(
  lane: ReviewAnnotationEffects,
  orders: ReadonlyMap<string, number>
): ReviewAnnotationEffects {
  const sort = <T extends { id: string; order: number }>(items: T[]) =>
    items
      .map((c) => {
        const order = orders.get(c.id);
        return order === undefined || order === c.order ? c : { ...c, order };
      })
      .sort((a, b) => a.order - b.order);
  return {
    ...lane,
    instances: sort(lane.instances),
    ...(lane.shapeClips ? { shapeClips: sort(lane.shapeClips) } : {}),
    ...(lane.textClips ? { textClips: sort(lane.textClips) } : {}),
  };
}

/** Reserves a shared order, compacting exhausted values without changing the stacking order. */
export function prepareReviewAnnotationAppend(
  lane: ReviewAnnotationEffects = { enabled: true, instances: [] },
  count = 1
): { lane: ReviewAnnotationEffects; order: number } {
  const clips = graphics(lane);
  const order = Math.max(-1, ...clips.map((item) => item.order)) + 1;
  if (Number.isSafeInteger(order + (count - 1))) return { lane, order };

  clips.sort((a, b) => a.order - b.order);
  const orders = new Map(clips.map((clip, index) => [clip.id, index]));
  return {
    lane: orderedLane(lane, orders),
    order: clips.length,
  };
}

type RectangleFrame = {
  matteOnly?: boolean;
  layerStyle?: LayerStyle;
  kind: GraphicKind;
  strokeWidth?: number;
  headSize?: number;
  attachment: 'viewport';
  id: string;
  order: number;
  frame: RectangleValues;
};
export type ReviewGraphic = ReviewAnnotationTextClip | RectangleFrame;

/** Removing the penultimate member dissolves the group. Never reset a survivor's pose. */
export function remainingGraphicGroups(
  groups: readonly ReviewGraphicGroup[],
  removed: ReadonlySet<string>
) {
  return groups.flatMap((group) => {
    const members = group.members.filter((id) => !removed.has(id));
    if (members.length < 2) return [];
    return [members.length === group.members.length ? group : { ...group, members }];
  });
}

export function removeReviewGraphics(
  lane: ReviewAnnotationEffects,
  ids: ReadonlySet<string>,
  pose?: {
    time: number;
    segments?: readonly ReviewTimeSegment[] | undefined;
    viewport: { width: number; height: number };
  }
): ReviewAnnotationEffects {
  function detach<T extends GraphicPlacement>(clip: T): T {
    const style = clip.layerStyle;
    const source = style?.mask?.sourceId ?? style?.combine?.sourceId;
    if (!source || !ids.has(source)) return clip;
    const copy = { ...clip };
    if (style?.blend) copy.layerStyle = { blend: style.blend };
    else delete copy.layerStyle;
    return copy;
  }
  function detachTitle(clip: ReviewAnnotationTextClip): ReviewAnnotationTextClip {
    if (!clip.parent || !ids.has(clip.parent.id)) return clip;
    const { parent, ...rest } = clip;
    const detached = { ...rest, clipToBox: true as const };
    const source = lane.shapeClips?.find((item) => item.id === parent.id);
    if (!source || !pose) return detached;
    const elapsed =
      source.visualAnchor && pose.segments
        ? resolveReviewVisualAnchorTime(source.visualAnchor, pose.segments, pose.time)
        : pose.time - source.start;
    const frame = sampleRectangle(source, source, Math.max(0, elapsed ?? 0));
    return followShape(detached, parent.pose, frame, pose.viewport);
  }
  const { graphicGroups, ...rest } = lane;
  const groups = graphicGroups && remainingGraphicGroups(graphicGroups, ids);
  return {
    ...rest,
    ...(groups?.length ? { graphicGroups: groups } : {}),
    instances: lane.instances.filter((clip) => !ids.has(clip.id)).map(detach),
    ...(lane.shapeClips
      ? { shapeClips: lane.shapeClips.filter((clip) => !ids.has(clip.id)).map(detach) }
      : {}),
    ...(lane.textClips
      ? {
          textClips: lane.textClips
            .filter((clip) => !ids.has(clip.id))
            .map(detach)
            .map(detachTitle),
        }
      : {}),
  };
}
