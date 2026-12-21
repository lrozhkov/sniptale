import {
  cursorOrientationInterval,
  createCursorActivationPlan,
  cursorActivationAt,
  createWindowCursorProjection,
  type CursorOrientationPlan,
} from './cursor-orientation';
import {
  proveCameraPlan,
  type CameraPlanSpan,
  type CameraProofGeometry,
  type CameraProjectionProof,
} from './camera-plan-proof';
import {
  cameraTransitionDerivative,
  cameraTransitionProgress,
  type CameraTransition,
  type CameraTransitionType,
} from '../../project/motion/transitions';
import {
  cameraFollowMotionLimits,
  type ResolvedCameraFollowPolicy,
} from '../../project/camera/cursor-policy';
import {
  hasCameraPerspective as hasQuickEditPerspective,
  CURSOR_COMPOSITION_PERSPECTIVE_STRENGTH,
  type CameraSpatialRect,
  type CameraSpatialSettings,
} from '../../project/motion/spatial';
import {
  createCameraTrajectory,
  evaluateCameraTrajectory,
  evaluateCameraTrajectoryDerivative,
  cameraTrajectoryBounds,
} from './camera-trajectory';
import type { WorkingZoneCameraGeometry, FollowCursorFrame } from './follow-cursor';
import { cameraExpansionScales } from './follow-cursor';
import {
  boundQuickEditCameraMotion,
  boundQuickEditCameraProjection,
  type QuickEditCameraProjectionInterval,
} from './spatial-projection-bounds';
import {
  invertQuickEditProjection,
  projectQuickEditPoint,
  type QuickEditHomography,
} from './spatial-geometry';

function createWindowPhaseTrajectory(
  start: number,
  end: number,
  type: CameraTransitionType,
  entering: boolean
) {
  const sign = entering ? 1 : -1;
  const duration = end - start;
  const velocity = (progress: number) =>
    (sign * cameraTransitionDerivative(progress, type, 1)) / duration;
  const acceleration = (progress: number) =>
    (sign * cameraTransitionDerivative(progress, type, 2)) / duration ** 2;
  return createCameraTrajectory({
    start,
    end,
    from: { x: entering ? 0 : 1, y: 0 },
    to: { x: entering ? 1 : 0, y: 0 },
    fromVelocity: { x: velocity(0), y: 0 },
    toVelocity: { x: velocity(1), y: 0 },
    fromAcceleration: { x: acceleration(0), y: 0 },
    toAcceleration: { x: acceleration(1), y: 0 },
  });
}

function mergeWindowProjectionBounds(
  left: CameraProjectionProof,
  right: CameraProjectionProof
): CameraProjectionProof {
  const merge = (a: { low: number; high: number }, b: { low: number; high: number }) => ({
    low: Math.min(a.low, b.low),
    high: Math.max(a.high, b.high),
  });
  const raster =
    left.raster && right.raster ? merge(left.raster, right.raster) : (left.raster ?? right.raster);
  const viewport =
    left.viewport && right.viewport
      ? merge(left.viewport, right.viewport)
      : (left.viewport ?? right.viewport);
  return {
    pose: merge(left.pose, right.pose),
    denominator: merge(left.denominator, right.denominator),
    ...(raster ? { raster } : {}),
    ...(viewport ? { viewport } : {}),
  };
}

type WindowCameraClockInput = Pick<
  Parameters<typeof createWindowCameraGeometry>[0],
  'region' | 'connectedIn' | 'connectedOut' | 'phaseHoldAt' | 'orientationPlan' | 'policy'
>;

/** Build one finite nominal phase; connected and instantaneous phases have no continuous trajectory. */
function windowCameraPhase(input: WindowCameraClockInput, phase: 'enter' | 'exit') {
  const entering = phase === 'enter';
  const transition = input.region[phase];
  const connected = entering ? input.connectedIn : input.connectedOut;
  if (
    connected ||
    transition.type === 'none' ||
    transition.type === 'instant' ||
    transition.duration <= 0
  )
    return null;
  const start = entering ? input.region.start : input.region.end - transition.duration;
  return createWindowPhaseTrajectory(start, start + transition.duration, transition.type, entering);
}

/** Own nominal and automatic phase clocks independently of projection, including frozen-clock witnesses. */
function createWindowCameraClock(input: WindowCameraClockInput) {
  const { region } = input;
  const activationPlan = input.orientationPlan
    ? createCursorActivationPlan({
        start: region.start,
        end: region.end,
        enterDuration: region.enter.duration,
        exitDuration: region.exit.duration,
        amount: region.cursorComposition?.amount,
        movementDuration: input.policy.settings.transitionDuration,
        connectedIn: input.connectedIn,
        connectedOut: input.connectedOut,
      })
    : undefined;
  const enter = windowCameraPhase(input, 'enter');
  const exit = windowCameraPhase(input, 'exit');
  const exitStart = region.end - region.exit.duration;
  const phaseTrajectoryAt = (time: number) => {
    if (
      !input.connectedIn &&
      region.enter.duration > 0 &&
      time < region.start + region.enter.duration
    ) {
      if (region.enter.type === 'instant') return time <= region.start ? 0 : 1;
      if (enter) return enter;
    }
    if (!input.connectedOut && region.exit.duration > 0 && time > exitStart) {
      if (region.exit.type === 'instant') return 0;
      if (exit) return exit;
    }
    return 1;
  };
  const phaseAt = (time: number) => {
    const hold = input.phaseHoldAt;
    if (hold !== undefined && time >= hold) {
      const phase = phaseTrajectoryAt(hold);
      return typeof phase === 'number' ? phase : evaluateCameraTrajectory(phase, hold).x;
    }
    return phaseTrajectoryAt(time);
  };
  const instantBoundaries = [
    ...(!input.connectedIn && region.enter.type === 'instant' && region.enter.duration > 0
      ? [region.start]
      : []),
    ...(!input.connectedOut && region.exit.type === 'instant' && region.exit.duration > 0
      ? [exitStart]
      : []),
  ];
  const phaseValue = (time: number) => {
    const phase = phaseAt(time);
    return typeof phase === 'number' ? phase : evaluateCameraTrajectory(phase, time).x;
  };
  const minimumScale = (start: number, end: number, targetScale: number) => {
    const values = [phaseValue(start), phaseValue(end)];
    end = Math.min(end, input.phaseHoldAt ?? Infinity);
    for (const trajectory of [enter, exit]) {
      if (trajectory && start < trajectory.end && end > trajectory.start)
        values.push(
          cameraTrajectoryBounds(
            trajectory,
            Math.max(start, trajectory.start),
            Math.min(end, trajectory.end)
          ).minX
        );
    }
    return 1 + (targetScale - 1) * Math.max(0, Math.min(...values));
  };
  return {
    enter,
    exit,
    exitStart,
    activationPlan,
    phaseAt,
    phaseTrajectoryAt,
    phaseValue,
    instantBoundaries,
    minimumScale,
    breaks: [
      region.start,
      input.phaseHoldAt,
      enter?.end,
      exit?.start,
      ...(!input.connectedOut && region.exit.type === 'instant' ? [exitStart] : []),
      region.end,
      ...(activationPlan?.breaks ?? []),
    ].filter((time): time is number => time !== undefined),
  };
}

/** A discontinuity witness records one-sided phase jets; it does not change the camera pose. */
function windowCameraClockDiscontinuities(
  input: WindowCameraClockInput,
  clock: ReturnType<typeof createWindowCameraClock>,
  targetScale: number
) {
  const { region } = input;
  const { enter, exit, exitStart, phaseTrajectoryAt } = clock;
  if (targetScale === 1 && !hasQuickEditPerspective(region.perspective) && !input.orientationPlan)
    return [];
  const times: number[] = [];
  const hold = input.phaseHoldAt;
  if (hold !== undefined) {
    const phase = phaseTrajectoryAt(hold);
    if (
      typeof phase !== 'number' &&
      [1, 2].some(
        (order) =>
          Math.abs(evaluateCameraTrajectoryDerivative(phase, hold, order === 1 ? 1 : 2).x) > 1e-9
      )
    )
      times.push(hold);
  }
  for (const phase of [enter, exit]) {
    if (!phase) continue;
    for (const time of [phase.start, phase.end])
      if (
        [1, 2].some(
          (order) =>
            Math.abs(evaluateCameraTrajectoryDerivative(phase, time, order === 1 ? 1 : 2).x) > 1e-9
        )
      )
        times.push(time);
  }
  if (!enter && !input.connectedIn) times.push(region.start);
  if (!exit && !input.connectedOut)
    times.push(region.exit.type === 'instant' && region.exit.duration > 0 ? exitStart : region.end);
  return times;
}

/** Shared decorated-window geometry; each editor owns its topology and observations. */
export function createWindowCameraGeometry(input: {
  orientationPlan?: CursorOrientationPlan;
  output: { width: number; height: number };
  window: CameraSpatialRect;
  video: CameraSpatialRect;
  cornerRadius: number;
  planeTransform?: QuickEditHomography;
  intervalPlane?: (
    start: number,
    end: number
  ) => Pick<QuickEditCameraProjectionInterval, 'planeTransform' | 'planeTransition'> | null;
  planeBreaks?: readonly number[];
  phaseHoldAt?: number;
  windowWeight: 'window' | 'content' | 'spatial';
  region: CameraSpatialSettings & {
    start: number;
    end: number;
    enter: CameraTransition;
    exit: CameraTransition;
  };
  connectedIn: boolean;
  connectedOut: boolean;
  policy: ResolvedCameraFollowPolicy;
}): WorkingZoneCameraGeometry {
  const { region } = input;
  const clock = createWindowCameraClock(input);
  const { activationPlan, phaseAt, phaseValue, instantBoundaries, minimumScale } = clock;
  const windowWeight = input.windowWeight;
  const { perspective, at: projectionAt } = createWindowCursorProjection({
    ...input,
    ...(activationPlan ? { activationPlan } : {}),
  });
  const outputPlane = (time: number) => {
    const plane = input.intervalPlane?.(time, time);
    const transition = plane?.planeTransition;
    const phase =
      transition &&
      (typeof transition.phase === 'number'
        ? transition.phase
        : evaluateCameraTrajectory(transition.phase, time).x);
    const value = (index: number) =>
      transition && typeof phase === 'number'
        ? transition.from[index]! + (transition.to[index]! - transition.from[index]!) * phase
        : 0;
    const matrix: QuickEditHomography | undefined = transition
      ? [value(0), value(1), value(2), value(3), value(4), value(5), 0, 0, 1]
      : (plane?.planeTransform ?? input.planeTransform);
    const inversePlane = matrix && invertQuickEditProjection(matrix);
    const outputCorners = inversePlane
      ? [
          [0, 0],
          [input.output.width, 0],
          [input.output.width, input.output.height],
          [0, input.output.height],
        ].flatMap(([x, y]) => {
          const point = projectQuickEditPoint(inversePlane, { x: x!, y: y! });
          return point ? [point] : [];
        })
      : [];
    const outputBounds =
      outputCorners.length === 4
        ? {
            left: Math.min(...outputCorners.map((point) => point.x)),
            right: Math.max(...outputCorners.map((point) => point.x)),
            top: Math.min(...outputCorners.map((point) => point.y)),
            bottom: Math.max(...outputCorners.map((point) => point.y)),
          }
        : { left: 0, right: input.output.width, top: 0, bottom: input.output.height };
    const outputCenter = inversePlane
      ? projectQuickEditPoint(inversePlane, {
          x: input.output.width / 2,
          y: input.output.height / 2,
        })
      : { x: input.output.width / 2, y: input.output.height / 2 };
    return { outputBounds, outputCenter };
  };
  const interval = (
    start: number,
    end: number,
    targetScale: number
  ): Omit<QuickEditCameraProjectionInterval, 'pan'> | null => {
    // Proof cells must split where the camera clock stops.
    if (input.phaseHoldAt !== undefined && start < input.phaseHoldAt && end > input.phaseHoldAt)
      return null;
    const orbit = cursorOrientationInterval(input.orientationPlan, start, end);
    if (orbit === null) return null;
    const plane = input.intervalPlane?.(start, end);
    if (input.intervalPlane && !plane) return null;
    return {
      start,
      end,
      targetScale,
      window: input.window,
      video: input.video,
      output: input.output,
      cornerRadius: input.cornerRadius,
      ...(input.planeTransform ? { planeTransform: input.planeTransform } : {}),
      perspective,
      ...(orbit
        ? {
            orbit: {
              angles: orbit,
              ...(activationPlan
                ? { phase: cursorActivationAt(activationPlan, (start + end) / 2) }
                : {}),
            },
          }
        : {}),
      windowWeight,
      phase: phaseAt((start + end) / 2),
      ...plane,
    };
  };
  return {
    supportsObservationBounds: true,
    viewport: { ...input.output },
    window: { width: input.window.width, height: input.window.height },
    breaks: [
      ...clock.breaks,
      ...(input.planeBreaks ?? []),
      ...(input.orientationPlan?.breaks ?? []),
    ],
    discontinuities(targetScale) {
      return windowCameraClockDiscontinuities(input, clock, targetScale);
    },
    panDomain: (targetScale) => ({
      minX: 0,
      minY: 0,
      maxX: (targetScale - 1) * input.window.width,
      maxY: (targetScale - 1) * input.window.height,
    }),
    pointPanBounds(frame, targetScale, marginFraction = 0) {
      const { outputBounds } = outputPlane(frame.time);
      const domain = {
        minX: 0,
        minY: 0,
        maxX: (targetScale - 1) * input.window.width,
        maxY: (targetScale - 1) * input.window.height,
      };
      if (!frame.actual) return domain;
      const progress = phaseValue(frame.time);
      if (progress <= 1e-12) return domain;
      const scale = 1 + (targetScale - 1) * progress;
      const native = {
        x: input.video.x + frame.actual.x * input.video.width,
        y: input.video.y + frame.actual.y * input.video.height,
      };
      if (
        windowWeight !== 'window' &&
        (hasQuickEditPerspective(region.perspective) || input.orientationPlan)
      )
        return null;
      const point =
        windowWeight === 'window'
          ? projectQuickEditPoint(projectionAt(progress, scale, frame.time), native)
          : {
              x: input.window.x + scale * (native.x - input.window.x),
              y: input.window.y + scale * (native.y - input.window.y),
            };
      if (!point) return null;
      const mx = input.output.width * marginFraction,
        my = input.output.height * marginFraction;
      const bounds = {
        minX: Math.max(domain.minX, (point.x - outputBounds.right + mx) / progress),
        maxX: Math.min(domain.maxX, (point.x - outputBounds.left - mx) / progress),
        minY: Math.max(domain.minY, (point.y - outputBounds.bottom + my) / progress),
        maxY: Math.min(domain.maxY, (point.y - outputBounds.top - my) / progress),
      };
      if (windowWeight === 'content') {
        bounds.minX = Math.max(
          bounds.minX,
          (scale * (native.x - input.window.x) - input.window.width) / progress
        );
        bounds.maxX = Math.min(bounds.maxX, (scale * (native.x - input.window.x)) / progress);
        bounds.minY = Math.max(
          bounds.minY,
          (scale * (native.y - input.window.y) - input.window.height) / progress
        );
        bounds.maxY = Math.min(bounds.maxY, (scale * (native.y - input.window.y)) / progress);
      }
      return bounds;
    },
    preferredPan(frame, targetScale) {
      const { outputCenter } = outputPlane(frame.time);
      const basePoint = {
        x: input.video.x + frame.x * input.video.width,
        y: input.video.y + frame.y * input.video.height,
      };
      if (windowWeight === 'content') {
        const inverse = invertQuickEditProjection(projectionAt(1, 1, frame.time));
        const desired =
          inverse &&
          projectQuickEditPoint(inverse, { x: input.output.width / 2, y: input.output.height / 2 });
        return desired
          ? {
              x: targetScale * (basePoint.x - input.window.x) - desired.x + input.window.x,
              y: targetScale * (basePoint.y - input.window.y) - desired.y + input.window.y,
            }
          : { x: 0, y: 0 };
      }
      const projected = projectQuickEditPoint(projectionAt(1, targetScale, frame.time), basePoint);
      return projected
        ? {
            x: projected.x - (outputCenter?.x ?? input.output.width / 2),
            y: projected.y - (outputCenter?.y ?? input.output.height / 2),
          }
        : { x: 0, y: 0 };
    },
    clearanceBounds({ start, end, targetScale, pan, actual, actualIsBounds }) {
      const current = interval(start, end, targetScale);
      if (!current) return null;
      let bounds = boundQuickEditCameraProjection({
        ...current,
        pan,
        ...(actual ? { actual } : {}),
      });
      if (!bounds) return null;
      // Proof cells split at breaks; closed cells also contain the exact instant-jump endpoint.
      for (const time of instantBoundaries) {
        if (time < start || time > end) continue;
        const edge = interval(time, time, targetScale);
        if (!edge) return null;
        const fraction = end > start ? (time - start) / (end - start) : 0;
        const point = actual && {
          x: actual.from.x + (actual.to.x - actual.from.x) * fraction,
          y: actual.from.y + (actual.to.y - actual.from.y) * fraction,
        };
        const endpoint = boundQuickEditCameraProjection({
          ...edge,
          pan,
          ...(actualIsBounds && actual
            ? { actual }
            : point
              ? { actual: { from: point, to: point } }
              : {}),
        });
        if (!endpoint) return null;
        bounds = mergeWindowProjectionBounds(bounds, endpoint);
      }
      return bounds;
    },
    motionBounds({ start, end, targetScale, trajectory, pan }) {
      const current = interval(start, end, targetScale);
      return current
        ? boundQuickEditCameraMotion({ ...current, pan, ...(trajectory ? { trajectory } : {}) })
        : null;
    },
    motionLimits(start, end, targetScale) {
      return cameraFollowMotionLimits(input.policy, {
        viewportWidth: input.output.width,
        viewportHeight: input.output.height,
        windowWidth: input.window.width,
        windowHeight: input.window.height,
        minimumScale: minimumScale(start, end, targetScale),
      });
    },
  };
}

/** Clip native linear observations without joining separate visible visits across discarded pixels. */
export function cropWindowCameraObservations(
  frames: readonly FollowCursorFrame[],
  crop: CameraSpatialRect
) {
  const result: FollowCursorFrame[] = [];
  let visit = 0;
  let previousEnd = -Infinity;
  let previousSegment = '';
  for (let index = 0; index < frames.length; index++) {
    const a = frames[index]!;
    const next = frames[index + 1];
    const b = next?.segmentId === a.segmentId ? next : a;
    const from = a.actual ?? a;
    const to = b.actual ?? b;
    let low = 0,
      high = 1;
    for (const axis of ['x', 'y'] as const) {
      const start = crop[axis];
      const end = start + (axis === 'x' ? crop.width : crop.height);
      const delta = to[axis] - from[axis];
      if (delta === 0) {
        if (from[axis] < start || from[axis] > end) high = -1;
      } else {
        const left = (start - from[axis]) / delta;
        const right = (end - from[axis]) / delta;
        low = Math.max(low, Math.min(left, right));
        high = Math.min(high, Math.max(left, right));
      }
    }
    if (low > high) continue;
    const startTime = a.time + (b.time - a.time) * low;
    if (previousSegment !== a.segmentId || Math.abs(previousEnd - startTime) > 1e-9) visit++;
    const segmentId = `${a.segmentId}:crop:${visit}`;
    for (const fraction of [low, high]) {
      const mix = (left: number, right: number) => left + (right - left) * fraction;
      const time = mix(a.time, b.time);
      if (result.at(-1)?.time === time && result.at(-1)?.segmentId === segmentId) continue;
      const { actual: _actual, ...base } = a;
      result.push({
        ...base,
        time,
        segmentId,
        x: mix(a.x, b.x),
        y: mix(a.y, b.y),
        ...(a.actual && b.actual ? { actual: { x: mix(from.x, to.x), y: mix(from.y, to.y) } } : {}),
      });
    }
    previousEnd = a.time + (b.time - a.time) * high;
    previousSegment = a.segmentId;
  }
  return result;
}

/** Bound the same frozen window endpoints for Gallery and multitrack camera links. */
export function createWindowCameraLinkGeometry(input: {
  output: { width: number; height: number };
  window: CameraSpatialRect;
  video: CameraSpatialRect;
  cornerRadius: number;
  planeTransform?: QuickEditHomography;
  intervalPlane?: (
    start: number,
    end: number
  ) => Pick<QuickEditCameraProjectionInterval, 'planeTransform' | 'planeTransition'> | null;
  planeBreaks?: readonly number[];
  windowWeight: QuickEditCameraProjectionInterval['windowWeight'];
  type: CameraTransitionType;
  from: {
    end: number;
    scale: number;
    pan: { x: number; y: number };
    perspective?: CameraSpatialSettings['perspective'];
    cursorOffset?: { x: number; y: number };
  };
  to: {
    start: number;
    scale: number;
    pan: { x: number; y: number };
    perspective?: CameraSpatialSettings['perspective'];
    cursorOffset?: { x: number; y: number };
  };
  policy: ResolvedCameraFollowPolicy;
  /** Automatic pieces count their complete motion; authored nominal phases keep existing limits. */
  automaticPhase?: ReturnType<typeof createCameraTrajectory>;
  /** The original linked spatial clock survives a temporary scale/pan fit. */
  spatialPhase?: number | ReturnType<typeof createCameraTrajectory>;
}) {
  const start = input.from.end,
    end = input.to.start;
  const phase =
    input.automaticPhase ??
    (input.type === 'instant' || input.type === 'none'
      ? 1
      : createWindowPhaseTrajectory(start, end, input.type, true));
  const perspective = (
    value: CameraSpatialSettings['perspective'],
    cursorOffset: { x: number; y: number } | undefined
  ) =>
    !value?.camera && ((cursorOffset && value?.enabled) || hasQuickEditPerspective(value))
      ? {
          rotateX: value.rotateX,
          rotateY: value.rotateY,
          rotateZ: value.rotateZ,
          strength: value.strength,
        }
      : {
          rotateX: 0,
          rotateY: 0,
          rotateZ: 0,
          strength: cursorOffset ? CURSOR_COMPOSITION_PERSPECTIVE_STRENGTH : 0,
        };
  const interval = (
    a: number,
    b: number,
    pan: QuickEditCameraProjectionInterval['pan']
  ): QuickEditCameraProjectionInterval => ({
    start: a,
    end: b,
    window: input.window,
    video: input.video,
    output: input.output,
    cornerRadius: input.cornerRadius,
    ...(input.planeTransform ? { planeTransform: input.planeTransform } : {}),
    targetScale: input.to.scale,
    phase: input.type === 'instant' && b === start ? 0 : phase,
    ...(input.spatialPhase === undefined ? {} : { spatialPhase: input.spatialPhase }),
    automaticMotion: input.automaticPhase !== undefined,
    pan,
    windowWeight: input.windowWeight,
    perspective: perspective(input.to.perspective, input.to.cursorOffset),
    ...(input.from.cursorOffset || input.to.cursorOffset
      ? {
          orbit: {
            from: input.from.cursorOffset ?? { x: 0, y: 0 },
            to: input.to.cursorOffset ?? { x: 0, y: 0 },
          },
        }
      : {}),
    targetWindowMotion:
      hasQuickEditPerspective(input.to.perspective) || input.to.cursorOffset ? 1 : 0,
    from: {
      scale: input.from.scale,
      pan: input.from.pan,
      perspective: perspective(input.from.perspective, input.from.cursorOffset),
      windowMotion:
        hasQuickEditPerspective(input.from.perspective) || input.from.cursorOffset ? 1 : 0,
    },
  });
  const geometry: CameraProofGeometry = {
    breaks: [start, end, ...(input.planeBreaks ?? [])],
    clearanceBounds({ start: a, end: b, pan, actual }) {
      const plane = input.intervalPlane?.(a, b);
      if (input.intervalPlane && !plane) return null;
      const current = boundQuickEditCameraProjection({
        ...plane,
        ...interval(a, b, pan),
        ...(actual ? { actual } : {}),
      });
      if (!current || input.type !== 'instant' || a !== start || b === start) return current;
      const previous = boundQuickEditCameraProjection({
        ...interval(start, start, pan),
        ...input.intervalPlane?.(start, start),
        phase: 0,
        ...(actual ? { actual: { from: actual.from, to: actual.from } } : {}),
      });
      if (!previous) return null;
      return mergeWindowProjectionBounds(current, previous);
    },
    motionBounds({ start: a, end: b, pan }) {
      const plane = input.intervalPlane?.(a, b);
      if (input.intervalPlane && !plane) return null;
      return boundQuickEditCameraMotion({ ...interval(a, b, pan), ...plane });
    },
  };
  return {
    input,
    geometry,
    limits: cameraFollowMotionLimits(input.policy, {
      viewportWidth: input.output.width,
      viewportHeight: input.output.height,
      windowWidth: input.window.width,
      windowHeight: input.window.height,
      minimumScale: Math.min(input.from.scale, input.to.scale),
    }),
  };
}

/** Native observation runs remain separate while the authored camera gap uses frozen endpoints. */
export function proveWindowCameraGap(input: {
  adapter: ReturnType<typeof createWindowCameraLinkGeometry>;
  start: number;
  end: number;
  targetScale: number;
  toPan: { x: number; y: number };
  policy: ResolvedCameraFollowPolicy;
  observations: Parameters<typeof proveCameraPlan>[0]['observations'];
}) {
  const { adapter, observations, toPan } = input;
  const spans: CameraPlanSpan[] = [];
  let cursor = input.start;
  for (let index = 0; index < observations.length; index++) {
    const current = observations[index]!,
      next = observations[index + 1];
    if (next?.segmentId === current.segmentId) continue;
    const end = Math.min(next?.time ?? input.end, input.end);
    if (end < cursor) continue;
    if (end > cursor || spans.length === 0)
      spans.push({ kind: 'hold', pan: toPan, start: cursor, end, segmentId: current.segmentId });
    cursor = end;
    if (cursor >= input.end) break;
  }
  if (!spans.length)
    spans.push({ kind: 'hold', pan: toPan, start: input.start, end: input.end, segmentId: '' });
  return proveCameraPlan({
    spans,
    observations,
    geometry: adapter.geometry,
    targetScale: input.targetScale,
    limits: adapter.limits,
    preservePointer: input.policy.settings.preservePointer,
  });
}

/** Pixel-space camera knots retain the exact frozen link endpoints. */
export interface WindowCameraLinkFit {
  phases: readonly ReturnType<typeof createCameraTrajectory>[];
  window: { width: number; height: number };
  poses: readonly { time: number; scale: number; pan: { x: number; y: number } }[];
}

/** Evaluate exactly the piecewise interpolation admitted by the gap proof. */
export function evaluateWindowCameraLinkFit(fit: WindowCameraLinkFit, time: number) {
  const first = fit.poses[0]!;
  const last = fit.poses.at(-1)!;
  if (time <= first.time) return first;
  if (time >= last.time) return last;
  const index = fit.poses.findIndex((pose) => pose.time > time);
  const from = fit.poses[index - 1]!,
    to = fit.poses[index]!;
  const progress = evaluateCameraTrajectory(fit.phases[index - 1]!, time).x;
  const mix = (a: number, b: number) => a + (b - a) * progress;
  return {
    time,
    scale: mix(from.scale, to.scale),
    pan: { x: mix(from.pan.x, to.pan.x), y: mix(from.pan.y, to.pan.y) },
  };
}

/** Fit only a proved temporary interior expansion; the nominal plan remains the failure result. */
export function planWindowCameraGap(input: Parameters<typeof proveWindowCameraGap>[0]) {
  const nominal = proveWindowCameraGap(input);
  if (nominal.status === 'proven') return { ...nominal, fit: undefined };
  const original = input.adapter.input;
  const duration = input.end - input.start;
  if (!(duration > 0) || original.type === 'instant' || original.type === 'none') return nominal;
  const spatialPhase =
    original.spatialPhase ??
    createWindowPhaseTrajectory(input.start, input.end, original.type, true);
  const from = { time: input.start, scale: original.from.scale, pan: original.from.pan };
  const to = { time: input.end, scale: original.to.scale, pan: original.to.pan };
  for (const scale of cameraExpansionScales(Math.max(from.scale, to.scale), input.policy).filter(
    (value) => value <= Math.min(from.scale, to.scale)
  )) {
    for (const factor of [1, 1.5, 2, 3]) {
      const ramp = Math.min(input.policy.settings.transitionDuration * factor, duration / 2);
      if (!(ramp > 0)) continue;
      const interior = (time: number) => {
        const progress = cameraTransitionProgress((time - input.start) / duration, original.type);
        const nominalScale = from.scale + (to.scale - from.scale) * progress;
        const ratio = nominalScale > 1 ? (scale - 1) / (nominalScale - 1) : 0;
        return {
          time,
          scale,
          pan: {
            x: (from.pan.x + (to.pan.x - from.pan.x) * progress) * ratio,
            y: (from.pan.y + (to.pan.y - from.pan.y) * progress) * ratio,
          },
        };
      };
      const poses = [
        from,
        interior(input.start + ramp),
        ...(ramp < duration / 2 ? [interior(input.end - ramp)] : []),
        to,
      ];
      const phases = poses.slice(1).map((target, index) =>
        createCameraTrajectory({
          start: poses[index]!.time,
          end: target.time,
          from: { x: 0, y: 0 },
          to: { x: 1, y: 0 },
        })
      );
      const fit: WindowCameraLinkFit = { phases, poses, window: original.window };
      const proven = poses.slice(1).every((target, index) => {
        const source = poses[index]!;
        const adapter = createWindowCameraLinkGeometry({
          ...original,
          automaticPhase: phases[index]!,
          spatialPhase,
          from: { ...original.from, end: source.time, scale: source.scale, pan: source.pan },
          to: { ...original.to, start: target.time, scale: target.scale, pan: target.pan },
        });
        const result = proveWindowCameraGap({
          ...input,
          adapter,
          start: source.time,
          end: target.time,
          targetScale: target.scale,
          toPan: target.pan,
        });
        return result.status === 'proven';
      });
      if (proven) return { status: 'proven' as const, fit };
      if (ramp === duration / 2) break;
    }
  }
  return nominal;
}
