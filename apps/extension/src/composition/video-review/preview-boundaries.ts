import type { ReviewCutTransitionPlan } from '../../features/video/review/cuts';
import { fitQuickEditZoomTransitions } from '../../features/video/review/advanced/zoom';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';

interface ReviewPreviewBoundary {
  kind: 'cut' | 'speed-exit' | ReviewCutTransitionPlan['type'] | 'effect-entry' | 'effect-exit';
  time: number;
  incoming?: { time: number; segmentId: string };
}

const SEQUENTIAL_PREVIEW_RATE_LIMIT = 4;

export function reviewIncomingSourceKind(
  previous: ReviewTimeSegment | undefined,
  next: ReviewTimeSegment | undefined
) {
  if (!next || next.kind === 'cut' || next.kind === 'freeze') return;
  if (previous?.kind === 'cut') return 'cut';
  if (
    previous?.kind === 'speed' &&
    previous.rate > SEQUENTIAL_PREVIEW_RATE_LIMIT &&
    next.rate < previous.rate
  )
    return 'speed-exit';
}

/** Use the existing result grid and limit predecoding to a complete, bounded speed interval. */
export function reviewSpeedFrameTimes(segment: ReviewTimeSegment, fps: number, limit: number) {
  const first = reviewPlaybackFrameIndex(segment.resultStart, fps);
  const end = reviewPlaybackFrameIndex(segment.resultEnd, fps);
  const count = end - first;
  if (count < 1 || count > limit) return [];
  return Array.from({ length: count }, (_, index) => (first + index) / fps).filter(
    (time) => time >= segment.resultStart && time < segment.resultEnd
  );
}

function followsSource(segment: ReviewTimeSegment) {
  if (segment.kind !== 'freeze') return segment.kind !== 'cut';
  return (
    segment.frameTime !== undefined &&
    segment.frameDuration !== undefined &&
    Math.abs(segment.frameTime - segment.sourceStart) <= segment.frameDuration + 0.000001
  );
}

/** Rate edits and local holds share a decoder and a result-time frame grid across their boundaries. */
export function reviewPlaybackSpans(segments: readonly ReviewTimeSegment[]) {
  const spans = new Map<ReviewTimeSegment, { resultStart: number; resultEnd: number }>();
  let prior: ReviewTimeSegment | undefined;
  let span: { resultStart: number; resultEnd: number } | undefined;
  for (const segment of segments) {
    const continuous =
      prior &&
      followsSource(prior) &&
      followsSource(segment) &&
      prior.sourceEnd === segment.sourceStart &&
      prior.resultEnd === segment.resultStart;
    if (!span || !continuous)
      span = { resultStart: segment.resultStart, resultEnd: segment.resultEnd };
    else span.resultEnd = segment.resultEnd;
    spans.set(segment, span);
    prior = segment;
  }
  return spans;
}

/** Locate render boundaries on the result clock and independent decode positions on the source clock. */
export function buildReviewPreviewBoundaries(
  segments: readonly ReviewTimeSegment[],
  transitions: readonly ReviewCutTransitionPlan[],
  regions: readonly QuickEditZoomRegion[]
): readonly ReviewPreviewBoundary[] {
  const boundaries: ReviewPreviewBoundary[] = [];
  for (const plan of transitions) {
    if (plan.sourceSplit !== undefined) boundaries.push({ kind: plan.type, time: plan.seam });
    if (plan.before > 0) boundaries.push({ kind: plan.type, time: plan.seam - plan.before });
    if (plan.after > 0) boundaries.push({ kind: plan.type, time: plan.seam + plan.after });
  }
  for (let index = 1; index < segments.length; index++) {
    const previous = segments[index - 1]!;
    const next = segments[index]!;
    const sourceKind = reviewIncomingSourceKind(previous, next);
    if (!sourceKind) continue;
    const time = next.resultStart;
    boundaries.push({
      kind:
        sourceKind === 'cut'
          ? (transitions.find((plan) => plan.seam === time)?.type ?? sourceKind)
          : sourceKind,
      time,
      incoming: { time: next.sourceStart, segmentId: `video:${index}` },
    });
  }
  for (const region of regions) {
    const { enter, exit } = fitQuickEditZoomTransitions(region, region.end - region.start);
    boundaries.push({ kind: 'effect-entry', time: region.start });
    if (enter.duration > 0)
      boundaries.push({ kind: 'effect-entry', time: region.start + enter.duration });
    if (exit.duration > 0)
      boundaries.push({ kind: 'effect-exit', time: region.end - exit.duration });
    boundaries.push({ kind: 'effect-exit', time: region.end });
  }
  return boundaries.sort((a, b) => a.time - b.time);
}

/** Find the active deadline grid when nearby cuts have overlapping preparation windows. */
export function nearestReviewCut(
  boundaries: readonly ReviewPreviewBoundary[],
  current: number,
  window: number
) {
  let nearest: ReviewPreviewBoundary | undefined;
  let distance = window;
  for (const boundary of boundaries) {
    if (!boundary.incoming || boundary.kind === 'speed-exit') continue;
    const offset = Math.abs(boundary.time - current);
    if (offset <= distance) {
      nearest = boundary;
      distance = offset;
    } else if (boundary.time > current) break;
  }
  return nearest;
}

/** Continue the cut-aligned cadence while a deadline is reachable within the preparation window. */
export function nextReviewCutDeadline(
  current: number,
  cut: number,
  fps: number,
  lead: number,
  previous: number | null
): number | null {
  const lastCandidate = Math.floor((current + lead - cut) * fps);
  // Keep the next sample through display jitter, then catch up if half its interval has elapsed.
  const firstReachable = Math.ceil((current - cut) * fps - 0.5);
  const next =
    previous === null
      ? Math.floor((current - cut) * fps) + 1
      : Math.max(Math.floor((previous - cut) * fps + 0.000001) + 1, firstReachable);
  // Preserve the first incoming frame even if a display tick runs just past the cut.
  if (previous !== null && previous < cut && next > 0 && current < cut + 1 / fps) return cut;
  return next <= lastCandidate ? cut + next / fps : null;
}

/** The output cadence is independent of the source or the transition that consumes a frame. */
function reviewPlaybackFrameIndex(time: number, fps: number) {
  const index = Math.ceil(time * fps - 0.000001);
  // The rounded index may denote a sample just before an authored boundary.
  return index / fps < time ? index + 1 : index;
}

export function reviewPlaybackFrameAtOrAfter(time: number, fps: number) {
  return reviewPlaybackFrameIndex(time, fps) / fps;
}

/** First lattice sample of an interval can be needed at its authored start. */
export function reviewPlaybackFirstUse(
  segment: ReviewTimeSegment | undefined,
  time: number,
  fps: number
) {
  if (
    segment &&
    segment.resultStart > 0 &&
    segment.resultStart < time &&
    time < segment.resultEnd &&
    reviewPlaybackFrameAtOrAfter(segment.resultStart, fps) === time
  )
    return segment.resultStart;
}

/** A prepared range covers the same output lattice as a live composition. */
export function reviewTransitionFrameSpan(transition: ReviewCutTransitionPlan, fps: number) {
  const first = reviewPlaybackFrameIndex(transition.seam - transition.before, fps);
  const end = reviewPlaybackFrameIndex(transition.seam + transition.after, fps);
  return { start: first / fps, frames: end - first };
}

export function nextReviewPlaybackDeadline(
  current: number,
  fps: number,
  lead: number,
  previous: number | null,
  transitions: readonly ReviewCutTransitionPlan[]
) {
  let next = nextReviewCutDeadline(current, 0, fps, lead, previous);
  const earliest = previous === null ? current : Math.max(previous, current - 0.5 / fps);
  for (const transition of transitions) {
    const start = transition.seam - transition.before;
    const end = transition.seam + transition.after;
    if (earliest >= end || start > current + lead || end <= start) continue;
    if (reviewTransitionFrameSpan(transition, fps).frames > 0) continue;
    // A supported event shorter than one output tick may contain no lattice sample.
    // Keep one meaningful internal phase, not a second grid for the rest of the effect.
    const sample = (start + end) / 2;
    if (sample > earliest && sample <= current + lead && (next === null || sample < next))
      next = sample;
  }
  return next;
}
