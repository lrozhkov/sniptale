import {
  anchorReviewVisualSource,
  focusAnchorDuration,
  projectReviewVisualAnchor,
  resultAtVisualPhase,
  visualPhaseAt,
} from './visual-anchor';
import type {
  QuickEditCursorMotion,
  ProjectedCursorMotion,
  QuickEditZoomRegion,
} from './advanced/types';
import {
  reviewSegmentResultTime,
  reviewSegmentSourceTime,
  type ReviewTimeSegment,
} from './time-segment';
import { setProjectedWebcamMedia, type QuickEditWebcam } from './advanced/webcam';
import { usesIndependentReviewCameraTime } from './timeline';
import {
  anchorReviewWebcam,
  hasReviewWebcamAnchors,
  projectAnchoredReviewWebcam,
  reviewWebcamWorkFitsSegments,
} from './webcam-anchors';
import { cursorMotionSegment, withCursorMotionPath } from '../project/cursor-motion';
import type {
  CursorFocusPath,
  CursorFocusKey,
  CursorFocusSegment,
} from '../project/cursor-focus-path/types';
import {
  evaluateCursorFocusSegment,
  cursorFocusPreferenceWeight,
} from '../project/cursor-focus-path/evaluator';

// Authored values and time maps are immutable; playback must retain projected object identities.
const cursorPathProjections = new WeakMap<
  CursorFocusPath,
  WeakMap<readonly ReviewTimeSegment[], CursorFocusPath>
>();
const webcamProjections = new WeakMap<
  QuickEditWebcam,
  WeakMap<readonly ReviewTimeSegment[], QuickEditWebcam>
>();
const cursorMotionProjections = new WeakMap<
  readonly QuickEditCursorMotion[],
  WeakMap<readonly ReviewTimeSegment[], ProjectedCursorMotion[]>
>();

/** Recorded observations hold their captured position while the project clock keeps advancing. */
export function projectReviewCursorPath(
  path: CursorFocusPath | undefined,
  map?: readonly ReviewTimeSegment[]
): CursorFocusPath | undefined {
  if (!path || !map) return path;
  let projections = cursorPathProjections.get(path);
  const cached = projections?.get(map);
  if (cached) return cached;
  const projected: CursorFocusPath = {
    ...path,
    segments: path.segments.flatMap((segment) =>
      map.flatMap((part, index) => {
        if (part.kind === 'cut') return [];
        const hold = part.kind === 'freeze';
        const start = hold
          ? (part.frameTime ?? part.sourceStart)
          : Math.max(segment.start, part.sourceStart);
        const end = hold ? start : Math.min(segment.end, part.sourceEnd);
        if (start < segment.start || start > segment.end || (!hold && end <= start)) return [];
        const first = evaluateCursorFocusSegment(segment, start, path.smoothing);
        const last = hold ? first : evaluateCursorFocusSegment(segment, end, path.smoothing);
        if (!first || !last) return [];
        const resultStart = hold ? part.resultStart : reviewSegmentResultTime(part, start);
        const resultEnd = hold ? part.resultEnd : reviewSegmentResultTime(part, end);
        const clock = part.ramp
          ? projectReviewVisualAnchor(anchorReviewVisualSource(segment), [part])[0]
          : undefined;
        const keys: CursorFocusKey[] = [
          {
            id: `${segment.id}:${index}:start`,
            time: resultStart,
            x: first.x,
            y: first.y,
            anchor: 'boundary',
            interpolation: hold ? 'hold' : 'linear',
          },
          ...(!hold
            ? segment.keys
                .filter((key) => key.time > start && key.time < end)
                .map((key) => ({
                  ...key,
                  time: reviewSegmentResultTime(part, key.time),
                }))
            : []),
          {
            id: `${segment.id}:${index}:end`,
            time: resultEnd,
            x: last.x,
            y: last.y,
            anchor: 'boundary',
            interpolation: 'linear',
          },
        ];
        return [
          {
            ...segment,
            id: `${segment.id}:result:${index}`,
            binding: { kind: 'project' as const },
            start: resultStart,
            end: resultEnd,
            ...(clock && { projection: { clock, source: segment } }),
            keys,
          },
        ];
      })
    ),
  };
  if (!projections) {
    projections = new WeakMap();
    cursorPathProjections.set(path, projections);
  }
  projections.set(map, projected);
  return projected;
}

/** Camera pixels use source time; authored placement and visibility use project time. */
export function projectReviewWebcam(
  webcam: QuickEditWebcam | undefined,
  segments?: readonly ReviewTimeSegment[]
): QuickEditWebcam | undefined {
  if (!webcam) return undefined;
  if (!segments) return webcam;
  let projections = webcamProjections.get(webcam);
  const cached = projections?.get(segments);
  if (cached) return cached;
  const anchored = hasReviewWebcamAnchors(webcam);
  const independent = usesIndependentReviewCameraTime(segments);
  const sourceNeedsProjection =
    !anchored &&
    webcam.timeDomain !== 'result' &&
    (independent || segments.some((segment) => segment.kind === 'freeze'));
  const authored = sourceNeedsProjection ? anchorReviewWebcam(webcam, segments) : webcam;
  if (
    !authored ||
    ((anchored || sourceNeedsProjection) && !reviewWebcamWorkFitsSegments(authored, segments))
  )
    return undefined;
  const projected =
    anchored || (sourceNeedsProjection && hasReviewWebcamAnchors(authored))
      ? projectAnchoredReviewWebcam(authored, segments)
      : sourceNeedsProjection || independent
        ? { ...authored, timeDomain: 'result' as const }
        : authored;
  if (independent) setProjectedWebcamMedia(projected, segments);
  if (!projections) {
    projections = new WeakMap();
    webcamProjections.set(webcam, projections);
  }
  projections.set(segments, projected);
  return projected;
}

/** Authored movement follows the visual interval, including held video frames. */
export function projectReviewCursorMotions(
  motions: readonly QuickEditCursorMotion[] | undefined,
  segments?: readonly ReviewTimeSegment[]
): ProjectedCursorMotion[] | undefined {
  if (!motions) return undefined;
  if (!segments) return [...motions];
  let projections = cursorMotionProjections.get(motions);
  const cached = projections?.get(segments);
  if (cached) return cached;
  const sourceCurve =
    segments.some((part) => part.ramp) && !segments.some((part) => part.kind === 'freeze');
  const projected = motions.flatMap<ProjectedCursorMotion>((motion) => {
    const anchor =
      motion.visualAnchor ??
      (sourceCurve && motion.timeDomain !== 'result'
        ? anchorReviewVisualSource(motion)
        : undefined);
    if (anchor) {
      const { visualAnchor: _anchor, ...authored } = motion;
      return projectReviewVisualAnchor(anchor, segments).map((slice, index) => {
        const start = resultAtVisualPhase(slice, 0);
        const duration = motion.end - motion.start;
        return {
          ...authored,
          id: index === 0 ? motion.id : `${motion.id}:slice:${index}`,
          start: slice.start,
          end: slice.end,
          timeDomain: 'result' as const,
          phaseClock: {
            start,
            end: slice.motion
              ? resultAtVisualPhase(slice, duration)
              : start + duration / slice.rate,
          },
          ...(slice.motion && {
            projection: { clock: slice, source: cursorMotionSegment(motion) },
          }),
        };
      });
    }
    if (motion.timeDomain === 'result') return [motion];
    const range = projectReviewVisualRange(motion, segments);
    return range ? [{ ...motion, ...range, timeDomain: 'result' as const }] : [];
  });
  if (!projections) {
    projections = new WeakMap();
    cursorMotionProjections.set(motions, projections);
  }
  projections.set(segments, projected);
  return projected;
}

type ReviewCursorSegment = CursorFocusSegment & Pick<ProjectedCursorMotion, 'projection'>;

/** Result-time knots locate constraints. Interpolation still runs on the original spline. */
export function withReviewCursorMotionPath(
  path: CursorFocusPath | undefined,
  motions: readonly ProjectedCursorMotion[] | undefined
) {
  const resolved = withCursorMotionPath(path, motions);
  if (!resolved || !motions?.some((motion) => motion.enabled && motion.projection)) return resolved;
  const byId = new Map(
    motions.filter((motion) => motion.enabled).map((motion) => [motion.id, motion.projection])
  );
  return {
    ...resolved,
    segments: resolved.segments.map((segment): ReviewCursorSegment => {
      const projection = byId.get(segment.id);
      if (!projection) return segment;
      const { source, clock } = projection;
      return {
        ...segment,
        projection,
        keys: source.keys.map((key) => ({
          ...key,
          time: resultAtVisualPhase(clock, key.time - source.start),
        })),
      };
    }),
  };
}

function cursorSourceTime(
  { clock, source }: NonNullable<ProjectedCursorMotion['projection']>,
  time: number
) {
  return Math.max(source.start, Math.min(source.end, source.start + visualPhaseAt(clock, time)));
}

export function evaluateReviewCursorSegment(
  segment: ReviewCursorSegment,
  time: number,
  smoothing: number,
  projection = segment.projection
) {
  if (!projection) return evaluateCursorFocusSegment(segment, time, smoothing);
  if (time < segment.start || time > segment.end) return null;
  const point = evaluateCursorFocusSegment(
    projection.source,
    cursorSourceTime(projection, time),
    smoothing
  );
  return point && { ...point, segmentId: segment.id };
}

export function reviewCursorPreferenceWeight(segment: ReviewCursorSegment, time: number) {
  const { projection } = segment;
  return projection
    ? cursorFocusPreferenceWeight(projection.source, cursorSourceTime(projection, time))
    : cursorFocusPreferenceWeight(segment, time);
}

/** Key placement and camera rendering must agree about the same authored clock. */
export function projectReviewFocusClock(
  region: QuickEditZoomRegion,
  segments: readonly ReviewTimeSegment[]
) {
  if (region.visualAnchor)
    return {
      duration: focusAnchorDuration(region),
      slices: projectReviewVisualAnchor(region.visualAnchor, segments),
    };
  const anchor = region.timeDomain === 'result' ? undefined : region.sourceAnchor;
  // Legacy source intervals containing holds keep the continuous inserted-time policy.
  if (
    !anchor ||
    !segments.some((part) => part.ramp) ||
    segments.some((part) => part.kind === 'freeze')
  )
    return;
  return {
    duration: anchor.end - anchor.start,
    slices: projectReviewVisualAnchor(anchorReviewVisualSource(anchor), segments),
  };
}

/** Visual intervals include inserted video time while their recorded source anchors stay immutable. */
export function projectReviewVisualRange(
  range: { start: number; end: number },
  segments: readonly ReviewTimeSegment[]
) {
  const spans = segments.flatMap((part) => {
    if (part.kind === 'cut') return [];
    if (part.kind === 'freeze')
      return range.start <= part.sourceStart && part.sourceStart < range.end
        ? [{ start: part.resultStart, end: part.resultEnd }]
        : [];
    const start = Math.max(range.start, part.sourceStart);
    const end = Math.min(range.end, part.sourceEnd);
    return end > start
      ? [
          {
            start: reviewSegmentResultTime(part, start),
            end: reviewSegmentResultTime(part, end),
          },
        ]
      : [];
  });
  return spans.length ? { start: spans[0]!.start, end: spans.at(-1)!.end } : null;
}

/** Result-time boundaries retain their position inside an inserted frame when video edits change. */
export function retimeReviewResultRange(
  range: { start: number; end: number },
  before: readonly ReviewTimeSegment[],
  after: readonly ReviewTimeSegment[]
) {
  const boundary = (time: number, end: boolean) => {
    const previous = before.find(
      (part) =>
        part.kind !== 'cut' &&
        (end
          ? time > part.resultStart && time <= part.resultEnd
          : time >= part.resultStart && time < part.resultEnd)
    );
    if (!previous) {
      const oldEnd = before.at(-1)?.resultEnd ?? 0;
      return Math.max(0, (after.at(-1)?.resultEnd ?? 0) + time - oldEnd);
    }
    if (previous.kind === 'freeze') {
      const next = after.find(
        (part) => part.freezeId === previous.freezeId && part.kind === 'freeze'
      );
      if (next)
        return (
          next.resultStart +
          Math.min(time - previous.resultStart, next.resultEnd - next.resultStart)
        );
    }
    const source =
      previous.kind === 'freeze' ? previous.sourceStart : reviewSegmentSourceTime(previous, time);
    const next = after.find(
      (part) =>
        part.kind !== 'freeze' &&
        (end
          ? source > part.sourceStart && source <= part.sourceEnd
          : source >= part.sourceStart && source < part.sourceEnd)
    );
    return next
      ? next.kind === 'cut'
        ? next.resultStart
        : reviewSegmentResultTime(next, source)
      : source <= 0
        ? 0
        : (after.at(-1)?.resultEnd ?? 0);
  };
  return { start: boundary(range.start, false), end: boundary(range.end, true) };
}

/** Points inside removed video time disappear with that time instead of leaking onto its boundary. */
export function retimeReviewResultPoint(
  time: number,
  before: readonly ReviewTimeSegment[],
  after: readonly ReviewTimeSegment[]
) {
  const owner = before.find(
    (part) => part.kind === 'freeze' && time >= part.resultStart && time < part.resultEnd
  );
  if (owner) {
    const retained = after.find(
      (part) => part.kind === 'freeze' && part.freezeId === owner.freezeId
    );
    if (!retained || time - owner.resultStart >= retained.resultEnd - retained.resultStart)
      return null;
  }
  return retimeReviewResultRange({ start: time, end: time + 1e-7 }, before, after).start;
}
