import type { AnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import {
  reviewAnnotationMagnetAnchors,
  reviewMagnetAlignment,
  type ReviewAnnotationGeometry,
  type ReviewMagnetAxisLock,
} from './annotation-effects-geometry';

type Point = { x: number; y: number };
type Axis = 'x' | 'y';
type Lock = ReviewMagnetAxisLock;
export type AnnotationMagnetLocks = Partial<Record<Axis, Lock>>;
export type AnnotationMagnetGuide = { start: Point; end: Point };
type Targets = Record<Axis, number[]>;
type Body = { instance: ReviewAnnotationEffect; document: AnimationTemplate };

/** Freeze alignment candidates once per gesture; the caller supplies temporally active peers. */
export function reviewAnnotationMagnetTargets(
  selected: ReviewAnnotationEffect,
  peers: readonly Body[],
  geometry: ReviewAnnotationGeometry
): Targets {
  const plane = geometry[selected.attachment];
  const targets = { x: [0, plane.width / 2, plane.width], y: [0, plane.height / 2, plane.height] };
  for (const peer of peers) {
    if (
      peer.instance.id === selected.id ||
      !peer.instance.enabled ||
      peer.instance.attachment !== selected.attachment
    )
      continue;
    const box = reviewAnnotationMagnetAnchors(peer.instance, peer.document, geometry);
    if (box) {
      targets.x.push(...box.x);
      targets.y.push(...box.y);
    }
  }
  return targets;
}

/** Alt temporarily inverts the shared magnet toggle without mutating persisted state. */
export function isReviewAnnotationMagnetActive(enabled: boolean, invertModifier = false): boolean {
  return enabled !== invertModifier;
}

/** Snap translation in CSS pixels, while storing placement and drawing guides on the shared plane. */
export function snapReviewAnnotation(
  args: Body & {
    geometry: ReviewAnnotationGeometry;
    size: { width: number; height: number };
    targets: Targets;
    locks: AnnotationMagnetLocks;
    /** Shared magnet toggle state; defaults to true when omitted. */
    enabled?: boolean;
    /** Temporary modifier (Alt) that inverts `enabled` without mutating persisted state. */
    bypass?: boolean;
  }
) {
  const { instance, document, geometry, size } = args;
  const transform = { ...instance.transform };
  const locks: AnnotationMagnetLocks = {};
  const guides: AnnotationMagnetGuide[] = [];
  const box = reviewAnnotationMagnetAnchors(instance, document, geometry);
  const active = isReviewAnnotationMagnetActive(args.enabled ?? true, Boolean(args.bypass));
  if (!active || !box || !(size.width > 0 && size.height > 0)) return { transform, locks, guides };
  for (const axis of ['x', 'y'] as const) {
    const snap = reviewMagnetAlignment(args, instance.attachment, box, axis);
    if (!snap) continue;
    const next = transform[axis] + snap.shift;
    if (!Number.isFinite(next) || Math.abs(next) > 16) continue;
    transform[axis] = next;
    locks[axis] = snap.lock;
    guides.push(snap.guide);
  }
  return { transform, locks, guides };
}
