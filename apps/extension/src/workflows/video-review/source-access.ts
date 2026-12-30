import { visibleReviewGraphics } from '../../features/video/review/advanced/effective';
import {
  projectReviewAnnotationEffect,
  projectReviewAnnotationTextClip,
} from '../../features/video/review/annotation-effects/timing';
import type { QuickEditAdvancedContent } from '../../features/video/review/advanced/types';
import { projectQuickEditSourceStyles } from '../../features/video/review/advanced/source-style';
import { projectReviewFocus } from '../../features/video/review/focus-edits';
import {
  reviewSegmentResultTime,
  shiftSpeedWindow,
  type ReviewTimeSegment,
} from '../../features/video/review/time-segment';
type Span = { start: number; end: number };

// Absorb round-off from timestamp + duration at an adjacent half-open frame boundary.
function earlier(start: number, end: number) {
  return end - start > 2 * Number.EPSILON * Math.max(start, end);
}

function obscures(stack: QuickEditAdvancedContent['sourceFilters']) {
  return stack?.filters.some(
    (f) => f.enabled && f.intensity > 0 && (f.kind === 'pixelate' || f.kind === 'blur')
  );
}

// A stored mask can still cover the source under either lane ownership rule.
export function sourceMasks(
  content: QuickEditAdvancedContent,
  segments: readonly ReviewTimeSegment[]
) {
  if (
    (!content.zoom.enabled && content.annotationEffects?.enabled === false) ||
    !content.zoom.regions.some((region) => region.spotlight)
  )
    return [];
  const regions = projectReviewFocus(content.zoom.regions, segments);
  const byId = new Map(regions.map((r) => [r.id, r]));
  return regions.flatMap((region) => {
    if (!region.spotlight || region.spotlight.effect === 'magnify') return [];
    const target = region.linkTo ? byId.get(region.linkTo) : undefined;
    return [{ start: region.start, end: Math.max(region.end, target?.start ?? 0) }];
  });
}

export function checkSourceAccess(
  content: QuickEditAdvancedContent,
  segments: readonly ReviewTimeSegment[],
  masks: Span[],
  slices: Span[],
  requested: number,
  trackingId?: string
) {
  const refuse = (reason: string) => {
    throw new Error('protected-source:' + reason + ':ms:' + Math.round(requested * 1000));
  };
  // A raw frame never has a tracking target. The tracker intersects both crops before drawing.
  if (content.canvas?.crop && !trackingId) refuse('crop');
  if (obscures(content.sourceFilters)) refuse('filter');
  const intersects = (span: Span) =>
    slices.some((s) => earlier(s.start, span.end) && earlier(span.start, s.end));
  const styles = projectQuickEditSourceStyles(content.sourceStyles, segments, content);
  if (styles.some((slice) => obscures(slice.appearance.sourceFilters) && intersects(slice)))
    refuse('filter');
  // Internal tracking reads a cropped video frame before any overlays. External
  // frame requests still require admission against the entire visible scene.
  if (trackingId) return;
  if (masks.some(intersects)) refuse('mask');
  // A temporary visibility change must not release a raw sample from a protected interval.
  if (
    content.annotationEffects?.shapeClips?.some(
      (clip) =>
        clip.privacy && projectReviewAnnotationTextClip(clip, segments).slices.some(intersects)
    )
  )
    refuse('overlay');
  // During a switch, protect a lifted source in either the old or the new visible state.
  const lane = visibleReviewGraphics(
    content.annotationEffects,
    true,
    content.zoom.enabled || !!content.annotationEffects?.enabled
  );
  if (!lane) return;
  for (const clip of lane.instances) {
    if (clip.enabled && projectReviewAnnotationEffect(clip, segments).slices.some(intersects))
      refuse('overlay');
  }
  for (const clips of [lane.textClips, lane.shapeClips]) {
    if (
      clips?.some(
        (clip) =>
          clip.enabled && projectReviewAnnotationTextClip(clip, segments).slices.some(intersects)
      )
    )
      refuse('overlay');
  }
}

/** Translate the motion and frame bounds together, in the decoder's subtraction order. */
export function physicalSegment(segment: ReviewTimeSegment, offset = 0): ReviewTimeSegment {
  if (!offset) return segment;
  return {
    ...segment,
    sourceStart: segment.sourceStart - offset,
    sourceEnd: segment.sourceEnd - offset,
    ...(segment.frameTime === undefined ? {} : { frameTime: segment.frameTime - offset }),
    ...(segment.ramp && { ramp: shiftSpeedWindow(segment.ramp, -offset) }),
  };
}

export function sourceFrameSlices(
  segments: readonly ReviewTimeSegment[],
  frameTime: number,
  frameDuration: number
) {
  return segments.flatMap((part) => {
    if (part.kind === 'cut') return [];
    if (part.kind === 'freeze')
      return part.frameTime !== undefined &&
        !earlier(part.frameTime, frameTime) &&
        earlier(part.frameTime, frameTime + frameDuration)
        ? [{ start: part.resultStart, end: part.resultEnd }]
        : [];
    const start = Math.max(frameTime, part.sourceStart);
    const end = Math.min(frameTime + frameDuration, part.sourceEnd);
    return earlier(start, end)
      ? [
          {
            start: reviewSegmentResultTime(part, start),
            end: reviewSegmentResultTime(part, end),
          },
        ]
      : [];
  });
}
