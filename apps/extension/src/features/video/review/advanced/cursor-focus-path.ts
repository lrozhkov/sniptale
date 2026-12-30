import {
  reviewSegmentResultTime,
  reviewSegmentSourceTime,
  type ReviewTimeSegment,
} from '../time-segment';
import { sampleZoomFollow } from '../../project/motion/focus-keyframes';
import { windowHeaderGeometry } from '@sniptale/runtime-contracts/window-header';
import { hasCursorComposition, cameraPerspectiveWithCursor } from '../../project/motion/spatial';
import {
  createCursorOrientationPlan,
  evaluateCursorOrientation,
  smoothCursorCameraPreferences,
  type CursorOrientationPlan,
} from '../../composition/motion/cursor-orientation';
import { reviewRecordingWindow } from '../telemetry';
import { cropWindowCameraObservations as cropCameraObservations } from '../../composition/motion/window-camera-geometry';
import { resolveAuthoredCursorFocusPath } from '../../project/cursor-focus-path/authoring';
import {
  deriveRecordedCursorFocusPath,
  type RecordedCursorFacts,
} from '../../project/cursor-focus-path/recorded';
import type { CursorFocusPath } from '../../project/cursor-focus-path/types';
import { evaluateReviewCursorSegment, reviewCursorPreferenceWeight } from '../timeline-placement';
import {
  planWorkingZoneCamera,
  evaluateWorkingZoneCamera,
  type FollowCursorFrame,
  type WorkingZoneCameraGeometry,
  type WorkingZoneCameraPlan,
  type WorkingZoneCameraBoundaries,
} from '../../composition/motion/follow-cursor';
import { resolveCameraFollowPolicy } from '../../project/camera/cursor-policy';
import type { QuickEditCameraTransform, QuickEditZoomRegion } from './types';
import { fitQuickEditSourceCrop } from './canvas';

export type ReviewCursorFacts = RecordedCursorFacts;
/** Derived focus uses only the observations present in the disposable source window. */
export function deriveReviewCursorFocusPath(
  facts: Parameters<typeof deriveRecordedCursorFocusPath>[0],
  source: Parameters<typeof deriveRecordedCursorFocusPath>[1],
  observed = false,
  retainedKeyId?: string
) {
  const end = reviewRecordingWindow(facts)?.cursorEndSeconds;
  return deriveRecordedCursorFocusPath(
    facts,
    end === undefined ? source : { ...source, duration: Math.min(source.duration, end) },
    observed,
    retainedKeyId
  );
}

export function evaluateReviewCursorFocus(path: CursorFocusPath, sourceTime: number) {
  for (const segment of path.segments) {
    const point = evaluateReviewCursorSegment(segment, sourceTime, path.smoothing);
    if (point) return point;
  }
  return null;
}

const plans = new WeakMap<
  NonNullable<QuickEditZoomRegion['cursorFocus']>,
  WeakMap<
    WorkingZoneCameraGeometry,
    Map<string, { signature: string; plan: WorkingZoneCameraPlan }>
  >
>();

function reviewCameraObservationTimes(
  context: NonNullable<QuickEditZoomRegion['cursorFocus']>,
  run: ReviewTimeSegment,
  start: number,
  end: number,
  step: number
) {
  const sourceAt = (time: number) =>
    time === run.resultEnd && run.kind !== 'freeze'
      ? run.sourceEnd
      : reviewSegmentSourceTime(run, time);
  const times = new Map([
    [start, sourceAt(start)],
    [end, sourceAt(end)],
  ]);
  for (let time = start + step; time < end; time += step) times.set(time, sourceAt(time));
  for (const path of [context.path, context.observed]) {
    if (!path) continue;
    for (const segment of path.segments) {
      for (const sourceTime of [
        segment.start,
        segment.end,
        ...segment.keys.map((key) => key.time),
      ]) {
        if (run.kind === 'freeze' || sourceTime < run.sourceStart || sourceTime > run.sourceEnd)
          continue;
        const time = reviewSegmentResultTime(run, sourceTime);
        // A source knot keeps its captured clock; inverse arithmetic can cross its boundary.
        if (time >= start && time <= end) times.set(time, sourceTime);
      }
    }
  }
  return [...times].sort(([a], [b]) => a - b);
}

type ObservationCacheEntry = {
  key: string;
  observed: CursorFocusPath['segments'] | undefined;
  frames: readonly FollowCursorFrame[];
};
const observationFrames = new WeakMap<CursorFocusPath['segments'], ObservationCacheEntry[]>();

/** Retain native observation runs over a camera interval or a link gap. */
export function reviewCameraPlanObservations(region: QuickEditZoomRegion): FollowCursorFrame[] {
  const context = region.cursorFocus;
  if (!context) return [];
  const key = JSON.stringify({
    start: region.start,
    end: region.end,
    smoothing: context.path.smoothing,
    observedSmoothing: context.observed?.smoothing,
    timeMap: context.timeMap,
  });
  const entries = observationFrames.get(context.path.segments) ?? [];
  let retained = entries.find(
    (entry) => entry.key === key && entry.observed === context.observed?.segments
  );
  if (!retained) {
    retained = {
      key,
      observed: context.observed?.segments,
      frames: deriveCameraPlanObservations(region, context),
    };
    entries.push(retained);
    if (entries.length > 8) entries.shift();
    observationFrames.set(context.path.segments, entries);
  }
  const scene = context.scene;
  const crop = scene?.canvas?.crop;
  const frames =
    crop && scene
      ? cropCameraObservations(
          retained.frames,
          fitQuickEditSourceCrop(scene.source, scene.canvas!, crop)
        )
      : retained.frames.map((frame) => ({
          ...frame,
          ...(frame.actual ? { actual: { ...frame.actual } } : {}),
        }));
  return smoothCursorCameraPreferences(frames, region.cursorComposition);
}

/** Native path segments are immutable. Scene geometry is applied after source-clock derivation. */
function deriveCameraPlanObservations(
  region: QuickEditZoomRegion,
  context: NonNullable<QuickEditZoomRegion['cursorFocus']>
) {
  const runs = context.timeMap?.filter((run) => run.kind !== 'cut') ?? [
    {
      kind: 'keep' as const,
      resultStart: region.start,
      resultEnd: region.end,
      sourceStart: region.start,
      sourceEnd: region.end,
      rate: 1,
    },
  ];
  const frames: FollowCursorFrame[] = [];
  const step = Math.max(1 / 30, (region.end - region.start) / 18000);
  let continuity = 0;
  for (let index = 0; index < runs.length; index++) {
    const run = runs[index]!;
    const previous = runs[index - 1];
    if (
      previous &&
      (Math.abs(previous.resultEnd - run.resultStart) > 1e-9 ||
        Math.abs(previous.sourceEnd - run.sourceStart) > 1e-9)
    )
      continuity++;
    const start = Math.max(region.start, run.resultStart);
    const end = Math.min(region.end, run.resultEnd);
    if (end < start) continue;
    for (const [time, sourceTime] of reviewCameraObservationTimes(context, run, start, end, step)) {
      const observedPath = context.observed ?? context.path;
      const touching = observedPath.segments.filter(
        (segment) => segment.start <= sourceTime && segment.end >= sourceTime
      );
      // Both source endpoints own the same captured time; keep their independent constraints.
      for (const sourceSegment of touching.length ? touching : [undefined]) {
        const observed =
          context.observed && sourceSegment
            ? evaluateReviewCursorSegment(sourceSegment, sourceTime, context.observed.smoothing)
            : null;
        const preferredSegment =
          sourceSegment &&
          context.path.segments.find(
            (segment) =>
              segment.id === sourceSegment.id &&
              segment.start <= sourceTime &&
              segment.end >= sourceTime
          );
        const preferred =
          (preferredSegment
            ? evaluateReviewCursorSegment(preferredSegment, sourceTime, context.path.smoothing)
            : evaluateReviewCursorFocus(context.path, sourceTime)) ?? observed;
        if (!preferred) continue;
        const authoredSegment = context.path.segments.find(
          (segment) => segment.id === preferred.segmentId
        );
        const segmentId = `${observed?.segmentId ?? preferred.segmentId}:${continuity}`;
        const previousFrame = frames.at(-1);
        if (previousFrame?.time === time && previousFrame.segmentId === segmentId) continue;
        frames.push({
          x: preferred.x,
          y: preferred.y,
          time,
          ...(authoredSegment
            ? { preferenceWeight: reviewCursorPreferenceWeight(authoredSegment, sourceTime) }
            : {}),
          segmentId,
          ...(observed ? { actual: { x: observed.x, y: observed.y } } : {}),
        });
      }
    }
  }
  return frames;
}

/** Admit native facts and sparse authoring against the exact consuming renderer geometry. */
export function resolveReviewCursorCameraPlan(
  region: QuickEditZoomRegion,
  geometry: WorkingZoneCameraGeometry,
  boundaries: WorkingZoneCameraBoundaries = {}
): WorkingZoneCameraPlan {
  const context = region.cursorFocus;
  if (!context)
    return {
      status: 'conflict',
      reason: 'unproven',
      interval: { start: region.start, end: region.end },
      time: region.start,
      fallback: { x: 0, y: 0 },
    };
  let geometries = plans.get(context);
  if (!geometries) {
    geometries = new WeakMap();
    plans.set(context, geometries);
  }
  let cached = geometries.get(geometry);
  if (!cached) {
    cached = new Map();
    geometries.set(geometry, cached);
  }
  const signature = `${region.start}:${region.end}:${region.transform.scale}:${region.transform.centerX}:${region.transform.centerY}:${context.path.smoothing}:${context.path.sensitivity}`;
  const key = `${region.id}:${JSON.stringify(boundaries)}`;
  const previous = cached.get(key);
  if (previous?.signature === signature) return previous.plan;
  const policy =
    context.policy ?? resolveCameraFollowPolicy({ legacySensitivity: context.path.sensitivity });
  const plan = planWorkingZoneCamera({
    frames: reviewCameraPlanObservations(region),
    ...(region.cursorComposition ? { tracking: 'continuous' as const } : {}),
    start: region.start,
    end: region.end,
    targetScale: region.transform.scale,
    geometry,
    policy,
    ...boundaries,
    fallback: {
      x:
        Math.max(
          0,
          Math.min(
            region.transform.scale - 1,
            region.transform.centerX * region.transform.scale - 0.5
          )
        ) * geometry.window.width,
      y:
        Math.max(
          0,
          Math.min(
            region.transform.scale - 1,
            region.transform.centerY * region.transform.scale - 0.5
          )
        ) * geometry.window.height,
    },
  });
  cached.set(key, { signature, plan });
  if (cached.size > 16) cached.delete(cached.keys().next().value ?? '');
  return plan;
}

/** Shared random-access adapter. An unresolved plan preserves a deterministic preview pose. */
export function evaluateReviewFollowCursor(
  region: QuickEditZoomRegion,
  time: number,
  camera: QuickEditCameraTransform,
  geometry?: WorkingZoneCameraGeometry,
  admittedPlan?: WorkingZoneCameraPlan
) {
  const context = region.cursorFocus;
  if (!context || context.path.mode !== 'follow' || !geometry) return camera;
  const plan = admittedPlan ?? resolveReviewCursorCameraPlan(region, geometry);
  const pan = evaluateWorkingZoneCamera(plan, time);
  const targetScale = plan.status === 'ready' ? plan.targetScale : region.transform.scale;
  const sampled = sampleZoomFollow(region.transform.scale, camera.scale, targetScale, pan);
  return {
    ...camera,
    scale: sampled.scale,
    centerX: (0.5 + sampled.pan.x / geometry.window.width) / sampled.scale,
    centerY: (0.5 + sampled.pan.y / geometry.window.height) / sampled.scale,
  };
}

/** Resolves immutable recording facts plus sparse project-owned authoring without writing on read. */
export function resolveReviewCursorFocusPath(
  facts: ReviewCursorFacts | null,
  source: { width: number; height: number; duration: number },
  authored: CursorFocusPath | undefined
) {
  return resolveAuthoredCursorFocusPath(deriveReviewCursorFocusPath(facts, source), authored);
}

/** Test the same captured source clock and coverage runs that feed camera observations. */
export function hasContinuousReviewCameraSource(
  context: NonNullable<QuickEditZoomRegion['cursorFocus']>,
  time: number
) {
  const before = context.timeMap?.find(
    (run) => run.kind !== 'cut' && run.resultStart < time && run.resultEnd >= time
  );
  const after = context.timeMap?.find(
    (run) => run.kind !== 'cut' && run.resultStart <= time && run.resultEnd > time
  );
  const sourceTime = before ? reviewSegmentSourceTime(before, time) : time;
  if (
    context.timeMap &&
    (!before || !after || Math.abs(sourceTime - reviewSegmentSourceTime(after, time)) > 1e-9)
  )
    return false;
  const observed = context.observed ?? context.path;
  if (
    observed.segments.length &&
    !observed.segments.some((segment) => segment.start < sourceTime && segment.end > sourceTime)
  )
    return false;
  return true;
}

const orientationPlans = new WeakMap<
  NonNullable<QuickEditZoomRegion['cursorFocus']>,
  Map<string, CursorOrientationPlan | undefined>
>();

const intervalObservationCache = new WeakMap<
  NonNullable<QuickEditZoomRegion['cursorFocus']>,
  Map<string, CursorFocusPath | null>
>();

type ReviewCursorObservationInput = Pick<
  NonNullable<QuickEditZoomRegion['cursorFocus']>,
  'path' | 'observed' | 'timeMap'
>;

function cursorPathHasIntervalObservations(
  path: CursorFocusPath,
  timeMap: ReviewCursorObservationInput['timeMap'],
  start: number,
  end: number
): boolean {
  if (!path.segments.length) return false;
  const runs = timeMap?.filter((run) => run.kind !== 'cut' && run.rate > 0) ?? [
    {
      kind: 'keep' as const,
      resultStart: start,
      resultEnd: end,
      sourceStart: start,
      sourceEnd: end,
      rate: 1,
    },
  ];
  for (const run of runs) {
    if (run.resultEnd <= start || run.resultStart >= end) continue;
    for (const segment of path.segments) {
      if (!segment.keys.length) continue;
      const segSourceLow = Math.max(run.sourceStart, segment.start);
      const segSourceHigh = Math.min(run.sourceEnd, segment.end);
      if (segSourceHigh < segSourceLow) continue;
      const segResultLow = reviewSegmentResultTime(run, segSourceLow);
      const segResultHigh = reviewSegmentResultTime(run, segSourceHigh);
      const overlaps =
        segResultHigh > segResultLow
          ? segResultHigh > start && segResultLow < end
          : segResultLow >= start && segResultLow < end;
      if (!overlaps) continue;
      const overlapResultLow = Math.max(start, segResultLow);
      const probeSourceLow = Math.max(
        segSourceLow,
        Math.min(segSourceHigh, reviewSegmentSourceTime(run, overlapResultLow))
      );
      const probe = evaluateReviewCursorSegment(segment, probeSourceLow, 0);
      if (probe && Number.isFinite(probe.x) && Number.isFinite(probe.y)) return true;
      if (segSourceHigh > probeSourceLow) {
        const overlapResultHigh = Math.min(end, segResultHigh);
        const probeSourceHigh = Math.max(
          segSourceLow,
          Math.min(segSourceHigh, reviewSegmentSourceTime(run, overlapResultHigh))
        );
        const probeEnd = evaluateReviewCursorSegment(segment, probeSourceHigh, 0);
        if (probeEnd && Number.isFinite(probeEnd.x) && Number.isFinite(probeEnd.y)) return true;
      }
    }
  }
  return false;
}

function reviewCursorObservationPath(
  input: ReviewCursorObservationInput,
  start: number,
  end: number
): CursorFocusPath | null {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  if (
    input.observed &&
    cursorPathHasIntervalObservations(input.observed, input.timeMap, start, end)
  )
    return input.observed;
  return cursorPathHasIntervalObservations(input.path, input.timeMap, start, end)
    ? input.path
    : null;
}

/** Recorded observations take priority where they overlap; authored keys cover other intervals. */
export function hasReviewCursorObservationsInInterval(
  input: ReviewCursorObservationInput,
  start: number,
  end: number
): boolean {
  return reviewCursorObservationPath(input, start, end) !== null;
}

function cachedReviewCursorObservationPath(
  context: QuickEditZoomRegion['cursorFocus'],
  start: number,
  end: number
): CursorFocusPath | null {
  if (!context) return null;
  let byInterval = intervalObservationCache.get(context);
  if (!byInterval) {
    byInterval = new Map();
    intervalObservationCache.set(context, byInterval);
  }
  const key = `${start}:${end}`;
  const cached = byInterval.get(key);
  if (cached !== undefined) return cached;
  const result = reviewCursorObservationPath(context, start, end);
  byInterval.set(key, result);
  if (byInterval.size > 64) byInterval.delete(byInterval.keys().next().value ?? '');
  return result;
}

export function hasReviewCursorContextObservations(
  context: QuickEditZoomRegion['cursorFocus'],
  start: number,
  end: number
): boolean {
  return cachedReviewCursorObservationPath(context, start, end) !== null;
}

/** Sample cursor geometry before crop visibility filtering. */
function reviewOrientationObservations(
  path: CursorFocusPath,
  timeMap: ReviewCursorObservationInput['timeMap']
) {
  if (!path.segments.length) return [];
  const start = Math.min(...path.segments.map((segment) => segment.start));
  const end = Math.max(...path.segments.map((segment) => segment.end));
  const runs = timeMap?.filter((run) => run.kind !== 'cut' && run.rate > 0) ?? [
    {
      kind: 'keep' as const,
      resultStart: start,
      resultEnd: end,
      sourceStart: start,
      sourceEnd: end,
      rate: 1,
    },
  ];
  const frames: { time: number; x: number; y: number; segmentId: string }[] = [];
  let continuity = 0;
  for (let index = 0; index < runs.length; index++) {
    const run = runs[index]!,
      previous = runs[index - 1];
    if (
      previous &&
      (previous.sourceEnd !== run.sourceStart || previous.resultEnd !== run.resultStart)
    )
      continuity++;
    for (const segment of path.segments) {
      const low = Math.max(run.sourceStart, segment.start),
        high = Math.min(run.sourceEnd, segment.end);
      if (high < low) continue;
      const times = new Set([
        low,
        high,
        ...segment.keys.map((key) => key.time).filter((time) => time > low && time < high),
      ]);
      for (const sourceTime of [...times].sort((a, b) => a - b)) {
        const point = evaluateReviewCursorSegment(segment, sourceTime, 0);
        if (!point) continue;
        frames.push({
          time: reviewSegmentResultTime(run, sourceTime),
          x: point.x,
          y: point.y,
          segmentId: `${segment.id}:${continuity}`,
        });
      }
    }
  }
  return frames;
}

/** History belongs to the continuous source run, independently of the active camera region. */
export function resolveReviewCursorOrientation(region: QuickEditZoomRegion) {
  const settings = region.cursorComposition;
  if (!settings || !hasCursorComposition(settings)) return undefined;
  const context = region.cursorFocus;
  if (!context) return undefined;
  const path =
    region.effect === '3d'
      ? cachedReviewCursorObservationPath(context, region.start, region.end)
      : (context.observed ?? context.path);
  if (!path) return undefined;
  const fixed3d = region.effect === '3d' && (settings.mode === 'left' || settings.mode === 'right');
  let plans = orientationPlans.get(context);
  if (!plans) {
    plans = new Map();
    orientationPlans.set(context, plans);
  }
  const key = JSON.stringify({
    settings,
    scene: context.scene,
    timeMap: context.timeMap,
    start: region.start,
    end: region.end,
  });
  if (plans.has(key)) {
    const existing = plans.get(key);
    plans.delete(key);
    plans.set(key, existing);
    return existing;
  }
  const observations = fixed3d ? [] : reviewOrientationObservations(path, context.timeMap);
  const scene = context.scene;
  const crop = scene?.canvas?.crop
    ? fitQuickEditSourceCrop(scene.source, scene.canvas, scene.canvas.crop)
    : { x: 0, y: 0, width: 1, height: 1 };
  const header = scene?.windowHeader
    ? windowHeaderGeometry(scene.windowHeader, scene.source).height
    : 0;
  const plan = createCursorOrientationPlan({
    settings,
    observations: observations.map((frame) => ({
      ...frame,
      x: (frame.x - crop.x) / crop.width,
      y: scene
        ? (header + (frame.y - crop.y) * scene.source.height) /
          (header + crop.height * scene.source.height)
        : frame.y,
    })),
    start: region.start,
    end: region.end,
  });
  plans.set(key, plan);
  if (plans.size > 64) plans.delete(plans.keys().next().value ?? '');
  return plan;
}

/** Apply a disposable cursor pose while retaining every authored manual property. */
export function reviewCursorSpatialSettings(
  region: QuickEditZoomRegion,
  time: number,
  base = false
): QuickEditZoomRegion {
  const has3dCursorContext =
    region.effect === '3d' &&
    hasReviewCursorContextObservations(region.cursorFocus, region.start, region.end);
  if (
    region.effect === '3d' &&
    has3dCursorContext &&
    region.cursorComposition?.mode !== undefined &&
    region.cursorComposition.mode !== 'off' &&
    !hasCursorComposition(region.cursorComposition)
  ) {
    const {
      perspective: _perspective,
      depthOfField: _depth,
      spatialMotion: _motion,
      ...flat
    } = region;
    return flat;
  }
  const plan = resolveReviewCursorOrientation(region);
  if (
    !region.cursorComposition ||
    !region.cursorFocus ||
    (region.effect === '3d' && (!has3dCursorContext || region.cursorComposition.mode === 'off'))
  )
    return region;
  const { perspective: _perspective, depthOfField: _depth, ...retained } = region;
  return {
    ...retained,
    ...cameraPerspectiveWithCursor(
      region,
      base ? { x: 0, y: 0 } : evaluateCursorOrientation(plan, time)
    ),
  };
}
