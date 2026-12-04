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
export function reviewSpeedFrameTimes(
  segment: ReviewTimeSegment,
  origin: number,
  fps: number,
  limit: number
) {
  const first = Math.ceil((segment.resultStart - origin) * fps - 1e-8);
  const end = Math.ceil((segment.resultEnd - origin) * fps - 1e-8);
  const count = end - first;
  if (count < 1 || count > limit) return [];
  return Array.from({ length: count }, (_, index) => origin + (first + index) / fps).filter(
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

/** Use the cut's exact phase for every frame whose result time belongs to the transition. */
export function reviewTransitionFrameSpan(transition: ReviewCutTransitionPlan, fps: number) {
  const first = Math.ceil(-transition.before * fps - 0.000001);
  const end = Math.ceil(transition.after * fps - 0.000001);
  return { start: transition.seam + first / fps, frames: end - first };
}

export function nextReviewPlaybackDeadline(
  current: number,
  origin: number,
  fps: number,
  lead: number,
  previous: number | null,
  transitions: readonly ReviewCutTransitionPlan[]
) {
  const ordinary = nextReviewCutDeadline(current, origin, fps, lead, previous);
  if (!transitions.length) return ordinary;
  // Two grids at this rate can disagree by less than one frame at the lookahead limit.
  const candidate =
    ordinary ?? nextReviewCutDeadline(current, origin, fps, lead + 1 / fps, previous);
  if (candidate === null) return ordinary;
  const earliest = previous === null ? current : Math.max(previous, current - 0.5 / fps);
  for (const transition of transitions) {
    const end = transition.seam + transition.after;
    if (
      transition.seam === origin ||
      candidate < transition.seam - transition.before ||
      earliest >= end
    )
      continue;
    const { start } = reviewTransitionFrameSpan(transition, fps);
    // Keep an eligible ordinary tick at entry when the first aligned phase leaves a frame gap.
    if (ordinary !== null && start - ordinary > 0.5 / fps) return ordinary;
    const beforeFirst = start - 1 / fps;
    const aligned = nextReviewCutDeadline(
      current,
      transition.seam,
      fps,
      lead,
      Math.max(previous ?? beforeFirst, beforeFirst)
    );
    if (candidate < end || (aligned !== null && aligned < end)) return aligned;
  }
  return ordinary;
}
