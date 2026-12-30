import { connectorWidth } from '@sniptale/runtime-contracts/video/rectangle';
import { arrowHeadSize } from '../../features/video/composition/draw/shape';
import {
  MAX_RECTANGLE_KEYS,
  rectangleKeyCount,
  sampleRectangle,
  transformRectanglePose,
  validRectangleOuterTransform,
  type RectangleOuterTransform,
} from '../../features/video/project/motion/rectangle';
import { attachedTitle } from '../../features/video/project/text/animated-title';
import { isBoundedNumber } from '../../features/video/project/validation/primitives';
import { parseGraphicGroups } from '../../features/video/review/annotation-effects/graphic-groups';
import { transformReviewAnnotationAnchors } from '../../features/video/review/annotation-effects/layout';
import { resolveReviewAnnotationTextTime } from '../../features/video/review/annotation-effects/timing';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffects,
  ReviewAnnotationEffectTransform,
  ReviewAnnotationTextClip,
  ReviewGraphicGroup,
  ReviewShapeClip,
} from '../../features/video/review/annotation-effects/types';
import { annotationLimits } from '../../features/video/review/annotation-effects/validation';
import { reviewTitlePlacement, tryShapePose } from './annotation-effects-geometry';
import type { ReviewAnnotationControls } from './annotation-effects-editor';
import type { GraphicFrame } from './graphic-frame';
import type { Delta } from './graphic-layout';

type Binding = Pick<ReviewAnnotationControls, 'time' | 'segments'>;
type Graphic = ReviewShapeClip | ReviewAnnotationEffect | ReviewAnnotationTextClip;

export type GraphicChange = {
  plane: GraphicFrame['plane'];
  outer: RectangleOuterTransform;
  persistent: boolean;
  keyIds?: Map<string, string>;
};

function transformPoint({ x, y }: Delta, outer: RectangleOuterTransform) {
  const angle = (outer.rotation * Math.PI) / 180;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return {
    x: outer.x + outer.scale * (x * c - (y * s) / outer.aspect),
    y: outer.y + outer.scale * (y * c + x * s * outer.aspect),
  };
}

/** Express the change between two oriented frames as one plane-space similarity. */
export function frameTransform(frame: GraphicFrame, next: GraphicFrame): RectangleOuterTransform {
  const outer = {
    x: next.pose.x,
    y: next.pose.y,
    scale: next.pose.scale / frame.pose.scale,
    rotation: next.pose.rotation - frame.pose.rotation,
    aspect: frame.plane.width / frame.plane.height,
  };
  return { ...outer, ...transformPoint({ x: -frame.pose.x, y: -frame.pose.y }, outer) };
}

function composeOuter(clip: ReviewShapeClip, outer: RectangleOuterTransform) {
  const previous = clip.outer;
  if (!previous) return { ...outer, rotation: outer.rotation % 360 };
  // Two rotations in different pixel aspects can require shear. Translation stays available.
  const rotated = outer.rotation % 180 !== 0;
  if (
    rotated &&
    previous.rotation % 180 !== 0 &&
    Math.abs(previous.aspect / outer.aspect - 1) > 1e-12
  )
    return null;
  return {
    ...transformPoint(previous, outer),
    scale: previous.scale * outer.scale,
    rotation: (previous.rotation + outer.rotation) % 360,
    aspect: rotated ? outer.aspect : previous.aspect,
  };
}

export function scaledStyle<T extends Graphic>(clip: T, scale: number): T | null {
  const mask = clip.layerStyle?.mask;
  if (scale === 1 || !mask?.feather) return clip;
  const feather = mask.feather * scale;
  return isBoundedNumber(feather, 0, 64)
    ? { ...clip, layerStyle: { ...clip.layerStyle, mask: { ...mask, feather } } }
    : null;
}

function scaleConnector(clip: ReviewShapeClip, scale: number) {
  if (scale === 1 || clip.strokeWidth === undefined) return clip;
  const strokeWidth = clip.strokeWidth * scale;
  if (!isBoundedNumber(strokeWidth, connectorWidth.min, connectorWidth.max)) return null;
  const { headSize: oldSize, ...rest } = clip;
  if (clip.kind !== 'arrow') return { ...rest, strokeWidth };
  // The ten-pixel minimum applies to newly drawn arrows. A scaled head can be smaller.
  const headSize = (oldSize ?? arrowHeadSize(clip.strokeWidth)) * scale;
  if (!isBoundedNumber(headSize, Number.MIN_VALUE, 320)) return null;
  return Math.abs(headSize - arrowHeadSize(strokeWidth)) < 1e-12
    ? { ...rest, strokeWidth }
    : { ...rest, strokeWidth, headSize };
}

export function changeGraphicShape(clip: ReviewShapeClip, change: GraphicChange, binding: Binding) {
  if (clip.fullFrame) return null;
  const { outer, persistent, keyIds } = change;
  const animated = (['x', 'y', 'width', 'height', 'rotation', 'radius'] as const).some(
    (field) => clip.keys?.[field]
  );
  let next: ReviewShapeClip | null;
  if (persistent && (animated || clip.outer)) {
    const composed = composeOuter(clip, outer);
    if (!composed || !validRectangleOuterTransform(composed, clip)) return null;
    next = { ...clip, outer: composed };
  } else {
    const clock = resolveReviewAnnotationTextTime(clip, binding.time, binding.segments);
    if (!clock && !persistent) return null;
    const at = clock?.elapsed ?? 0;
    const frame = sampleRectangle(clip, clip, at);
    const pose = transformRectanglePose(frame, outer);
    next = tryShapePose(clip, at, pose, true, keyIds);
  }
  const scaled = next && scaleConnector(next, outer.scale);
  return scaled && scaledStyle(scaled, outer.scale);
}

function transformBox(box: ReviewAnnotationEffectTransform, outer: RectangleOuterTransform) {
  const center = transformPoint({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, outer);
  const width = box.width * outer.scale,
    height = box.height * outer.scale;
  const x = outer.rotation ? center.x - width / 2 : outer.x + box.x * outer.scale,
    y = outer.rotation ? center.y - height / 2 : outer.y + box.y * outer.scale;
  const rotation = outer.rotation
    ? (box.rotation + (outer.rotation * Math.PI) / 180) % (2 * Math.PI)
    : box.rotation;
  return isBoundedNumber(x, ...annotationLimits.position) &&
    isBoundedNumber(y, ...annotationLimits.position) &&
    isBoundedNumber(width, ...annotationLimits.extent) &&
    isBoundedNumber(height, ...annotationLimits.extent) &&
    isBoundedNumber(rotation, ...annotationLimits.rotation)
    ? { x, y, width, height, rotation }
    : null;
}

function changeEffect(clip: ReviewAnnotationEffect, { outer, plane }: GraphicChange) {
  const transform = transformBox(clip.transform, outer);
  if (!transform) return null;
  const anchors = transformReviewAnnotationAnchors(clip, transform, plane);
  if (
    anchors &&
    Object.values(anchors).some(
      ({ x, y }) =>
        !isBoundedNumber(x, ...annotationLimits.position) ||
        !isBoundedNumber(y, ...annotationLimits.position)
    )
  )
    return null;
  return scaledStyle({ ...clip, transform, ...(anchors ? { anchors } : {}) }, outer.scale);
}

function sameChange(a: RectangleOuterTransform, b: RectangleOuterTransform) {
  return (
    Math.abs(a.x - b.x) < 1e-12 &&
    Math.abs(a.y - b.y) < 1e-12 &&
    a.scale === b.scale &&
    a.rotation === b.rotation
  );
}

export function rotateTextMotion(clip: ReviewAnnotationTextClip, degrees: number) {
  if (!degrees) return clip;
  const motionRotation = ((clip.motionRotation ?? 0) + (degrees * Math.PI) / 180) % (2 * Math.PI);
  return { ...clip, motionRotation };
}

/** A hidden parent's independent size curves must still admit its label at their extrema. */
function titleSizeFits(clip: ReviewAnnotationTextClip, shape: ReviewShapeClip) {
  const reference = clip.parent!.pose;
  const widths = shape.keys?.width?.map((key) => key.value) ?? [shape.width];
  const heights = shape.keys?.height?.map((key) => key.value) ?? [shape.height];
  const scale = shape.outer?.scale ?? 1;
  for (const bound of [Math.min, Math.max]) {
    const ratio =
      scale *
      Math.sqrt((bound(...widths) / reference.width) * (bound(...heights) / reference.height));
    if (
      !isBoundedNumber(clip.fontSize * ratio, ...annotationLimits.fontSize) ||
      !isBoundedNumber(clip.transform.width * ratio, ...annotationLimits.extent) ||
      !isBoundedNumber(clip.transform.height * ratio, ...annotationLimits.extent)
    )
      return false;
  }
  return true;
}

function changeTitle(
  clip: ReviewAnnotationTextClip,
  changes: ReadonlyMap<string, GraphicChange>,
  shapes: ReviewShapeClip[] | undefined,
  binding: Binding
) {
  const change = changes.get(clip.id);
  const parent = clip.parent && changes.get(clip.parent.id);
  if (!change && !parent) return clip;
  if (parent && (!change || sameChange(parent.outer, change.outer))) {
    // The title already inherits the entire box, font and angle from the sampled parent.
    const shape = shapes?.find((item) => item.id === clip.parent!.id);
    if (!shape) return null;
    if (parent.outer.scale !== 1 && !titleSizeFits(clip, shape)) return null;
    const clock = resolveReviewAnnotationTextTime(shape, binding.time, binding.segments);
    if (clock && !attachedTitle(clip, sampleRectangle(shape, shape, clock.elapsed), parent.plane))
      return null;
    return scaledStyle(rotateTextMotion(clip, parent.outer.rotation), parent.outer.scale);
  }
  if (!change) return null;
  const placed = reviewTitlePlacement(clip, shapes, binding.time, binding.segments, change.plane);
  if (!placed) return null;
  // Alignment can move a label and its parent by different translations.
  const outer = parent
    ? {
        ...change.outer,
        x: change.outer.x - parent.outer.x,
        y: change.outer.y - parent.outer.y,
      }
    : change.outer;
  const transform = transformBox(placed.transform, outer);
  const fontSize = placed.fontSize * outer.scale;
  if (!transform || !isBoundedNumber(fontSize, ...annotationLimits.fontSize)) return null;
  return scaledStyle(
    rotateTextMotion({ ...placed, transform, fontSize }, outer.rotation),
    outer.scale
  );
}

function changeGroup(group: ReviewGraphicGroup, { outer }: GraphicChange) {
  return {
    ...group,
    ...transformPoint(group, outer),
    width: group.width * outer.scale,
    height: group.height * outer.scale,
    rotation: (group.rotation + outer.rotation) % 360,
    scale: group.scale * outer.scale,
  };
}

/** Keep unrelated objects and their curves by reference throughout a pointer gesture. */
function mapEdits<T>(original: T[], change: (item: T) => T | null): T[] | null {
  let edited: T[] | undefined;
  for (const [index, item] of original.entries()) {
    const next = change(item);
    if (!next) return null;
    if (next !== item) {
      edited ??= original.slice();
      edited[index] = next;
    }
  }
  return edited ?? original;
}

export function applyGraphicPoses(
  lane: ReviewAnnotationEffects,
  changes: ReadonlyMap<string, GraphicChange>,
  binding: Binding
): ReviewAnnotationEffects | null {
  const pending = new Set(changes.keys());
  let changed = false;
  for (const { outer } of changes.values())
    if (outer.x || outer.y || outer.rotation || outer.scale !== 1) changed = true;
  if (!changed) return lane;
  const locked = (clip: Graphic) => lane.canvasGraphics?.locked && clip.graphicTrack === null;
  const next = { ...lane };
  if (lane.shapeClips) {
    const shapes = mapEdits(lane.shapeClips, (clip) => {
      const change = changes.get(clip.id);
      if (!change) return clip;
      pending.delete(clip.id);
      return locked(clip) ? null : changeGraphicShape(clip, change, binding);
    });
    if (!shapes) return null;
    if (
      shapes !== lane.shapeClips &&
      shapes.reduce((sum, shape) => sum + rectangleKeyCount(shape), 0) > MAX_RECTANGLE_KEYS
    )
      return null;
    next.shapeClips = shapes;
  }
  if (lane.textClips) {
    const titles = mapEdits(lane.textClips, (clip) => {
      if (!pending.delete(clip.id) && !(clip.parent && changes.has(clip.parent.id))) return clip;
      return locked(clip) ? null : changeTitle(clip, changes, next.shapeClips, binding);
    });
    if (!titles) return null;
    next.textClips = titles;
  }
  const instances = mapEdits(lane.instances, (clip) => {
    const change = changes.get(clip.id);
    if (!change) return clip;
    pending.delete(clip.id);
    return locked(clip) ? null : changeEffect(clip, change);
  });
  if (!instances || pending.size) return null;
  next.instances = instances;
  if (lane.graphicGroups) {
    const groups = mapEdits(lane.graphicGroups, (group) => {
      const change = changes.get(group.members[0]!);
      if (!change?.persistent) return group;
      if (!group.members.every((id) => changes.get(id) === change)) return null;
      return changeGroup(group, change);
    });
    if (!groups || (groups !== lane.graphicGroups && !parseGraphicGroups(groups, next)))
      return null;
    next.graphicGroups = groups;
  }
  return next;
}
