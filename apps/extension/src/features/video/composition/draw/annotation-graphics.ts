import { clearOfLabel, type FlatSource } from '../../project/motion/live-region';
import { attachedTitle } from '../../project/text/animated-title';
import { drawLiveRegion, type CanvasRegionSource } from './live-region';
import type { QuickEditZoomRegion } from '../../review/advanced/types';
import {
  projectReviewAnnotationEffect,
  activeReviewAnnotationSlice,
  resolveReviewAnnotationTextTime,
} from '../../review/annotation-effects/timing';
import { drawReviewAnnotationText } from './annotation-text';
import { rectangleTransform, type RectangleValues } from '../../project/motion/rectangle';
import type {
  ReviewAnnotationEffects,
  ReviewGraphic,
  ReviewShapeClip,
} from '../../review/annotation-effects/types';
import { reviewShapeAt } from '../../review/annotation-effects/shape';
import { findReviewTimeSegmentAtResultTime } from '../../review/visual-anchor';
import type { ReviewTimeSegment } from '../../review/time-segment';
import { drawShapeBody } from './shape';
import { graphicTypes } from '@sniptale/runtime-contracts/video/rectangle';

type Interval = { start: number; end: number; limit: number; clip: ReviewShapeClip };

function prepareIndex(shapes: readonly ReviewShapeClip[]) {
  const result: Interval[] = [];
  const source: Interval[] = [];
  const freezes = new Map<string, Interval[]>();
  for (const clip of shapes) {
    if (!clip.enabled) continue;
    if (!clip.visualAnchor) {
      result.push({ start: clip.start, end: clip.end, limit: 0, clip });
      continue;
    }
    for (const { start, end, freezeId } of clip.visualAnchor) {
      const interval = { start, end, limit: 0, clip };
      if (!freezeId) source.push(interval);
      else {
        const entries = freezes.get(freezeId);
        if (entries) entries.push(interval);
        else freezes.set(freezeId, [interval]);
      }
    }
  }
  for (const list of [result, source, ...freezes.values()]) {
    list.sort((a, b) => a.start - b.start);
    let limit = 0;
    for (const entry of list) entry.limit = limit = Math.max(limit, entry.end);
  }
  return { result, source, freezes };
}

const indices = new WeakMap<readonly ReviewShapeClip[], ReturnType<typeof prepareIndex>>();

function candidates(intervals: Interval[], at: number, found: Set<ReviewShapeClip>) {
  // Expand only the lookup by one tenth of a microsecond to cover round trips at speed boundaries.
  // The canonical projection below decides membership on the half-open result interval.
  const epsilon = 1e-7;
  let lo = 0,
    hi = intervals.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (intervals[mid]!.start <= at + epsilon) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo - 1; i >= 0 && intervals[i]!.limit >= at - epsilon; i--) {
    const entry = intervals[i]!;
    if (entry.end >= at - epsilon) found.add(entry.clip);
  }
}

/** Index immutable authored spans once, independent of the number of decoded frames. */
export function reviewGraphicsAt(
  lane: ReviewAnnotationEffects,
  time: number,
  segments?: readonly ReviewTimeSegment[],
  plane?: Size
): readonly ReviewGraphic[] {
  if (!lane.enabled) return [];
  const clips = lane.textClips ?? [];
  const shapes = lane.shapeClips;
  const bound = plane && clips.some((clip) => clip.parent);
  if (!shapes?.length) return bound ? clips.filter((c) => !c.parent) : clips;
  let index = indices.get(shapes);
  if (!index) {
    index = prepareIndex(shapes);
    indices.set(shapes, index);
  }
  const found = new Set<ReviewShapeClip>();
  candidates(index.result, time, found);
  if (segments) {
    const segment = findReviewTimeSegmentAtResultTime(segments, time);
    if (segment?.kind === 'freeze') {
      const entries = segment.freezeId && index.freezes.get(segment.freezeId);
      if (entries) candidates(entries, time - segment.resultStart, found);
    } else if (segment)
      candidates(
        index.source,
        segment.sourceStart + (time - segment.resultStart) * segment.rate,
        found
      );
  } else {
    for (const clip of shapes) if (clip.visualAnchor) found.add(clip);
  }
  if (!found.size) return bound ? clips.filter((c) => !c.parent) : clips;
  const frames = bound ? new Map<string, RectangleValues>() : undefined;
  const graphics: ReviewGraphic[] = [...clips];
  for (const clip of found) {
    const frame = reviewShapeAt(clip, time, segments);
    if (frame && frame.opacity > 0) frames?.set(clip.id, frame);
    if (frame && frame.opacity > 0)
      graphics.push({
        kind: clip.kind,
        ...(clip.strokeWidth === undefined ? {} : { strokeWidth: clip.strokeWidth }),
        attachment: 'viewport',
        frame,
        id: clip.id,
        order: clip.order,
      });
  }
  if (!frames || !plane) return graphics;
  return graphics.flatMap<ReviewGraphic>((clip) => {
    if ('kind' in clip || !clip.parent) return clip;
    const owner = frames.get(clip.parent.id);
    return owner ? (attachedTitle(clip, owner, plane) ?? []) : [];
  });
}

function activeTitle(c: ReviewGraphic, at: number, segments?: readonly ReviewTimeSegment[]) {
  return (
    'text' in c &&
    c.enabled &&
    !!c.text.trim() &&
    !!resolveReviewAnnotationTextTime(c, at, segments)
  );
}

export function needsLabelIsolation(
  graphics: readonly ReviewGraphic[],
  at: number,
  segments?: readonly ReviewTimeSegment[]
) {
  return graphics.some(
    (c) => 'text' in c && (c.parent || c.clipToBox) && activeTitle(c, at, segments)
  );
}

export function reviewRegionBlocked(
  graphics: readonly ReviewGraphic[],
  regions: readonly QuickEditZoomRegion[],
  at: number,
  lane?: ReviewAnnotationEffects,
  segments?: readonly ReviewTimeSegment[],
  flat?: FlatSource
) {
  if (!graphics.some((c) => 'kind' in c && c.frame.sourceX !== undefined)) return false;
  if (flat && needsLabelIsolation(graphics, at, segments)) {
    const lifts = graphics.filter((c) => 'kind' in c && c.frame.sourceX !== undefined);
    const lift = lifts[0];
    if (
      lifts.length === 1 &&
      lift &&
      'kind' in lift &&
      !regions.some((r) => {
        if (r.dormant || r.start > at) return false;
        if (at < r.end) return true;
        if (!r.linkTo) return false;
        const target = regions.find((t) => t.id === r.linkTo);
        return !target || at < target.start;
      })
    ) {
      graphics = graphics.filter(
        (c) =>
          !(
            'text' in c &&
            (c.clipToBox || c.parent?.id === lift.id) &&
            c.attachment !== 'content' &&
            clearOfLabel(lift.frame, c.transform, flat)
          )
      );
    }
  }
  return reviewRegionMasked(graphics, regions, at, lane, segments);
}

/** The picker must respect masks even when the lifted layer itself is transparent. */
export function reviewRegionMasked(
  graphics: readonly ReviewGraphic[],
  regions: readonly QuickEditZoomRegion[],
  at: number,
  lane?: ReviewAnnotationEffects,
  segments?: readonly ReviewTimeSegment[]
) {
  if (
    graphics.some((c) =>
      'kind' in c ? c.frame.sourceX === undefined : activeTitle(c, at, segments)
    )
  )
    return true;
  if (
    lane?.instances.some(
      (c) =>
        c.enabled &&
        activeReviewAnnotationSlice(projectReviewAnnotationEffect(c, segments ?? []), at)
    )
  )
    return true;
  return regions.some((r) => {
    if (!r.spotlight || r.spotlight.effect === 'magnify' || r.dormant || at < r.start) return false;
    return at < r.end || (!!r.linkTo && regions.some((t) => t.id === r.linkTo && at < t.start));
  });
}

type Size = { width: number; height: number };
function drawReviewRectangle(
  context: CanvasRenderingContext2D,
  clip: Extract<ReviewGraphic, { frame: RectangleValues }>,
  plane: Size,
  output: Size & { x?: number; y?: number; opacity?: number },
  live?: CanvasRegionSource
) {
  const { frame } = clip;
  const box = rectangleTransform(frame, plane);
  context.save();
  try {
    context.translate(output.x ?? 0, output.y ?? 0);
    context.scale(output.width / plane.width, output.height / plane.height);
    context.translate(box.x + box.width / 2, box.y + box.height / 2);
    context.rotate((box.rotation * Math.PI) / 180);
    context.globalAlpha *= box.opacity * (output.opacity ?? 1);
    if (frame.sourceX !== undefined) {
      if (live)
        drawLiveRegion(
          context,
          live,
          frame,
          { x: -box.width / 2, y: -box.height / 2, width: box.width, height: box.height },
          frame.radius
        );
      return;
    }
    drawShapeBody(
      context,
      {
        shapeType: graphicTypes[clip.kind],
        style: {
          fillColor: frame.fill,
          strokeColor: frame.fill,
          strokeWidth: clip.strokeWidth ?? 0,
          borderRadius: frame.radius,
        },
      },
      -box.width / 2,
      -box.height / 2,
      box.width,
      box.height,
      false
    );
  } finally {
    context.restore();
  }
}

export function drawReviewGraphic(
  context: CanvasRenderingContext2D,
  clip: ReviewGraphic,
  time: number,
  plane: Size,
  output: Size & { x?: number; y?: number; opacity?: number; layerBlur?: number },
  segments?: readonly ReviewTimeSegment[],
  live?: CanvasRegionSource
) {
  if ('kind' in clip) drawReviewRectangle(context, clip, plane, output, live);
  else drawReviewAnnotationText(context, clip, time, plane, output, segments);
}
