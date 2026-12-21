import { perspectiveScale } from '@sniptale/runtime-contracts/video/spatial';
import type { QuickEditHomography } from './spatial-geometry';
import { roundedWindowClearance } from '../../project/window-geometry';
import { cameraTrajectoryBounds } from './camera-trajectory';
import type { CameraPanBounds, CameraTrajectory } from './camera-trajectory';
import type { CameraProjectionProof } from './camera-plan-proof';
import type { CameraSpatialRect as QuickEditRect } from '../../project/motion/spatial';

type Range = readonly [number, number];
type Derivatives = readonly [Range, Range, Range];
interface ProjectionJet {
  value: Range;
  derivatives: Derivatives;
  // Nominal derivatives freeze pan at its current pose. Follow terms contain at least one pan derivative.
  // Propagate those terms algebraically: subtracting two interval bounds loses their correlation.
  nominal?: Derivatives;
  follow?: Derivatives;
}
const ZERO: Range = [0, 0];
const zeros: Derivatives = [ZERO, ZERO, ZERO];
const range = (low: number, high = low): Range => {
  const error = 1e-12 * Math.max(1, Math.abs(low), Math.abs(high));
  return [low - error, high + error];
};
const plus = (a: Range, b: Range) => range(a[0] + b[0], a[1] + b[1]);
const negative = (a: Range): Range => [-a[1], -a[0]];
const times = (a: Range, b: Range) => {
  const p0 = a[0] * b[0],
    p1 = a[0] * b[1],
    p2 = a[1] * b[0],
    p3 = a[1] * b[1];
  return range(Math.min(p0, p1, p2, p3), Math.max(p0, p1, p2, p3));
};
const constant = (value: number): ProjectionJet => ({ value: [value, value], derivatives: zeros });
const boxed = (value: Range): ProjectionJet => ({ value, derivatives: zeros });
const stationary = (a: ProjectionJet) => a.derivatives === zeros;
const sumDerivatives = (a: Derivatives, b: Derivatives): Derivatives => [
  plus(a[0], b[0]),
  plus(a[1], b[1]),
  plus(a[2], b[2]),
];
const negativeDerivatives = (a: Derivatives): Derivatives => [
  negative(a[0]),
  negative(a[1]),
  negative(a[2]),
];
const add = (a: ProjectionJet, b: ProjectionJet): ProjectionJet =>
  stationary(a) && stationary(b)
    ? boxed(plus(a.value, b.value))
    : {
        value: plus(a.value, b.value),
        derivatives: [
          plus(a.derivatives[0], b.derivatives[0]),
          plus(a.derivatives[1], b.derivatives[1]),
          plus(a.derivatives[2], b.derivatives[2]),
        ],
        ...(a.follow || b.follow
          ? {
              nominal: sumDerivatives(a.nominal ?? a.derivatives, b.nominal ?? b.derivatives),
              follow: sumDerivatives(a.follow ?? zeros, b.follow ?? zeros),
            }
          : {}),
      };
const negate = (a: ProjectionJet): ProjectionJet =>
  stationary(a)
    ? boxed(negative(a.value))
    : {
        value: negative(a.value),
        derivatives: [
          negative(a.derivatives[0]),
          negative(a.derivatives[1]),
          negative(a.derivatives[2]),
        ],
        ...(a.follow
          ? {
              nominal: negativeDerivatives(a.nominal ?? a.derivatives),
              follow: negativeDerivatives(a.follow),
            }
          : {}),
      };
const subtract = (a: ProjectionJet, b: ProjectionJet) => add(a, negate(b));
const binomial = [[1], [1, 1], [1, 2, 1], [1, 3, 3, 1]];

function multiply(a: ProjectionJet, b: ProjectionJet): ProjectionJet {
  if (stationary(a) && stationary(b)) return boxed(times(a.value, b.value));
  const av = [a.value, ...a.derivatives],
    bv = [b.value, ...b.derivatives];
  const derivatives: Range[] = [];
  for (let order = 1; order <= 3; order++) {
    let derivative = ZERO;
    for (let index = 0; index <= order; index++) {
      const coefficient = binomial[order]![index]!;
      derivative = plus(
        derivative,
        times([coefficient, coefficient], times(av[index]!, bv[order - index]!))
      );
    }
    derivatives.push(derivative);
  }
  return {
    value: times(a.value, b.value),
    derivatives: [derivatives[0]!, derivatives[1]!, derivatives[2]!],
    ...(a.follow || b.follow ? followProduct(a, b) : {}),
  };
}

function followProduct(a: ProjectionJet, b: ProjectionJet) {
  const nominal = multiply(
    { value: a.value, derivatives: a.nominal ?? a.derivatives },
    { value: b.value, derivatives: b.nominal ?? b.derivatives }
  ).derivatives;
  const an = [a.value, ...(a.nominal ?? a.derivatives)];
  const bv = [b.value, ...b.derivatives];
  const follow: Range[] = [];
  for (let order = 1; order <= 3; order++) {
    let derivative = ZERO;
    for (let index = 0; index <= order; index++) {
      const coefficient = binomial[order]![index]!;
      const da = index > 0 ? a.follow?.[index - 1] : undefined;
      const db = order > index ? b.follow?.[order - index - 1] : undefined;
      if (da)
        derivative = plus(
          derivative,
          times([coefficient, coefficient], times(da, bv[order - index]!))
        );
      if (db)
        derivative = plus(derivative, times([coefficient, coefficient], times(an[index]!, db)));
    }
    follow.push(derivative);
  }
  return { nominal, follow: [follow[0]!, follow[1]!, follow[2]!] as Derivatives };
}

function unary(a: ProjectionJet, value: Range, derivatives: Derivatives): ProjectionJet {
  if (stationary(a)) return boxed(value);
  const [a1, a2, a3] = a.derivatives;
  const [g1, g2, g3] = derivatives;
  return {
    value,
    derivatives: [
      times(g1, a1),
      plus(times(g1, a2), times(g2, times(a1, a1))),
      plus(
        plus(times(g1, a3), times([3, 3], times(g2, times(a1, a2)))),
        times(g3, times(times(a1, a1), a1))
      ),
    ],
    ...(a.follow ? followUnary(a, value, derivatives) : {}),
  };
}

function followUnary(a: ProjectionJet, value: Range, derivatives: Derivatives) {
  const n = a.nominal ?? a.derivatives;
  const d = a.follow!;
  const f = a.derivatives;
  const [g1, g2, g3] = derivatives;
  const follow: Derivatives = [
    times(g1, d[0]),
    plus(times(g1, d[1]), times(g2, times(d[0], plus(f[0], n[0])))),
    plus(
      plus(times(g1, d[2]), times([3, 3], times(g2, plus(times(d[0], f[1]), times(n[0], d[1]))))),
      times(g3, times(d[0], plus(plus(times(f[0], f[0]), times(f[0], n[0])), times(n[0], n[0]))))
    ),
  ];
  return {
    nominal: unary({ value: a.value, derivatives: n }, value, derivatives).derivatives,
    follow,
  };
}

function trigRange(value: Range, cosine: boolean): Range {
  if (value[1] - value[0] >= Math.PI * 2) return [-1, 1];
  const fn = cosine ? Math.cos : Math.sin;
  const values = [fn(value[0]), fn(value[1])];
  const origin = cosine ? 0 : Math.PI / 2;
  for (
    let index = Math.ceil((value[0] - origin) / Math.PI);
    origin + index * Math.PI <= value[1];
    index++
  )
    values.push(index % 2 === 0 ? 1 : -1);
  return range(Math.min(...values), Math.max(...values));
}
function sine(a: ProjectionJet) {
  const s = trigRange(a.value, false),
    c = trigRange(a.value, true);
  return unary(a, s, [c, negative(s), negative(c)]);
}
function cosine(a: ProjectionJet) {
  const s = trigRange(a.value, false),
    c = trigRange(a.value, true);
  return unary(a, c, [negative(s), negative(c), s]);
}
function reciprocal(a: ProjectionJet) {
  if (a.value[0] <= 0 && a.value[1] >= 0) return null;
  const value = range(1 / a.value[1], 1 / a.value[0]);
  const square = times(value, value),
    cube = times(square, value),
    fourth = times(cube, value);
  return unary(a, value, [negative(square), times([2, 2], cube), times([-6, -6], fourth)]);
}

function trajectoryIntervalBounds(trajectory: CameraTrajectory, start: number, end: number) {
  return ([0, 1, 2, 3] as const).map((order) =>
    cameraTrajectoryBounds(trajectory, start, end, order)
  );
}

function trajectoryJet(
  bounds: readonly CameraPanBounds[],
  axis: 'x' | 'y',
  follow = false
): ProjectionJet {
  const values = bounds.map((value) =>
    axis === 'x' ? range(value.minX, value.maxX) : range(value.minY, value.maxY)
  );
  const derivatives: Derivatives = [values[1]!, values[2]!, values[3]!];
  return {
    value: values[0]!,
    derivatives,
    ...(follow ? { nominal: zeros, follow: derivatives } : {}),
  };
}

export interface QuickEditCameraProjectionInterval {
  start: number;
  end: number;
  window: QuickEditRect;
  video: QuickEditRect;
  output: { width: number; height: number };
  cornerRadius: number;
  planeTransform?: QuickEditHomography;
  planeTransition?: {
    from: QuickEditHomography;
    to: QuickEditHomography;
    phase: number | CameraTrajectory;
  };
  orbit?:
    | { angles: CameraTrajectory; phase?: number | CameraTrajectory }
    | { from: { x: number; y: number }; to: { x: number; y: number } };
  targetScale: number;
  phase: number | CameraTrajectory;
  /** A temporary fit can change scale/pan while retaining the authored spatial phase. */
  spatialPhase?: number | CameraTrajectory;
  /** Automatic fits must account for all projected movement, including their scale phase. */
  automaticMotion?: boolean;
  pan: CameraPanBounds;
  trajectory?: CameraTrajectory;
  windowWeight: 'window' | 'content' | 'spatial';
  perspective: { rotateX: number; rotateY: number; rotateZ: number; strength: number };
  /** Frozen rendered link endpoint; absence means the identity camera. */
  from?: {
    scale: number;
    pan: { x: number; y: number };
    perspective: { rotateX: number; rotateY: number; rotateZ: number; strength: number };
    windowMotion: number;
  };
  targetWindowMotion?: number;
  actual?: { from: { x: number; y: number }; to: { x: number; y: number } };
}

function projectionPhaseJet(
  phase: number | CameraTrajectory,
  start: number,
  end: number,
  motion: boolean
) {
  if (typeof phase === 'number') return constant(phase);
  const bounds = motion
    ? trajectoryIntervalBounds(phase, start, end)
    : [cameraTrajectoryBounds(phase, start, end)];
  return motion ? trajectoryJet(bounds, 'x') : boxed([bounds[0]!.minX, bounds[0]!.maxX]);
}

function cursorActivationJet(
  input: Pick<QuickEditCameraProjectionInterval, 'orbit' | 'start' | 'end'>,
  nominal: ProjectionJet,
  motion: boolean
) {
  return input.orbit && 'angles' in input.orbit && input.orbit.phase !== undefined
    ? projectionPhaseJet(input.orbit.phase, input.start, input.end, motion)
    : nominal;
}

function nominalCameraJets(input: QuickEditCameraProjectionInterval, motion: boolean) {
  const g = projectionPhaseJet(input.phase, input.start, input.end, motion);
  const panBounds =
    motion && input.trajectory
      ? trajectoryIntervalBounds(input.trajectory, input.start, input.end)
      : null;
  const pan = (axis: 'x' | 'y') =>
    panBounds
      ? trajectoryJet(panBounds, axis, true)
      : boxed(axis === 'x' ? [input.pan.minX, input.pan.maxX] : [input.pan.minY, input.pan.maxY]);
  const startScale = input.from?.scale ?? 1;
  const translation = (axis: 'x' | 'y') => {
    const start = constant(input.from?.pan[axis] ?? 0);
    return add(start, multiply(g, subtract(pan(axis), start)));
  };
  const tx = translation('x'),
    ty = translation('y');
  const scale = add(constant(startScale), multiply(constant(input.targetScale - startScale), g));
  const startWeight = input.from?.windowMotion ?? 0;
  const spatial =
    input.spatialPhase === undefined
      ? g
      : projectionPhaseJet(input.spatialPhase, input.start, input.end, motion);
  const activation = cursorActivationJet(input, spatial, motion);
  const weight =
    input.windowWeight === 'window'
      ? constant(1)
      : input.windowWeight === 'content'
        ? constant(0)
        : add(
            constant(startWeight),
            multiply(constant((input.targetWindowMotion ?? 1) - startWeight), activation)
          );
  const k = add(constant(1), multiply(weight, subtract(scale, constant(1))));
  const inverseK = reciprocal(k);
  if (!inverseK) return null;
  return { g, tx, ty, scale, weight, k, inverseK, translation };
}

function cameraSourceCoordinate(
  input: QuickEditCameraProjectionInterval,
  motion: boolean,
  axis: 'x' | 'y'
) {
  const { window: windowRect, video } = input;
  const size = axis === 'x' ? 'width' : 'height';
  const actual = !motion ? input.actual : undefined;
  const p: Range = actual
    ? [Math.min(actual.from[axis], actual.to[axis]), Math.max(actual.from[axis], actual.to[axis])]
    : [0, 1];
  return add(constant(video[axis] - windowRect[axis]), multiply(boxed(p), constant(video[size])));
}

function cameraRasterCoordinate(
  input: QuickEditCameraProjectionInterval,
  motion: boolean,
  jets: NonNullable<ReturnType<typeof nominalCameraJets>>,
  axis: 'x' | 'y'
) {
  const { window: windowRect } = input;
  const size = axis === 'x' ? 'width' : 'height';
  const translation = axis === 'x' ? jets.tx : jets.ty;
  const source = cameraSourceCoordinate(input, motion, axis);
  const q =
    input.windowWeight === 'window'
      ? source
      : multiply(
          subtract(
            multiply(jets.scale, source),
            multiply(subtract(constant(1), jets.weight), translation)
          ),
          jets.inverseK
        );
  // Tighten visible values. Keep derivatives for the source transform.
  if (motion || !input.actual)
    q.value = [Math.max(0, q.value[0]), Math.min(windowRect[size], q.value[1])];
  return q;
}

function unrotatedOutputCoordinate(
  input: QuickEditCameraProjectionInterval,
  motion: boolean,
  jets: NonNullable<ReturnType<typeof nominalCameraJets>>,
  axis: 'x' | 'y'
) {
  const { window: windowRect } = input;
  const source = cameraSourceCoordinate(input, motion, axis);
  return add(
    constant(windowRect[axis]),
    subtract(multiply(jets.scale, source), axis === 'x' ? jets.tx : jets.ty)
  );
}

function projectWindowInterval(input: QuickEditCameraProjectionInterval, motion: boolean) {
  const { window: windowRect } = input;
  const jets = nominalCameraJets(input, motion);
  if (!jets) return null;
  const { g, tx, ty, weight, k } = jets;
  const qx = cameraRasterCoordinate(input, motion, jets, 'x'),
    qy = cameraRasterCoordinate(input, motion, jets, 'y');
  if (qx.value[0] > qx.value[1] || qy.value[0] > qy.value[1]) return null;
  if (
    !input.orbit &&
    input.perspective.rotateX === 0 &&
    input.perspective.rotateY === 0 &&
    input.perspective.rotateZ === 0 &&
    (!input.from ||
      (input.from.perspective.rotateX === 0 &&
        input.from.perspective.rotateY === 0 &&
        input.from.perspective.rotateZ === 0))
  ) {
    return {
      qx,
      qy,
      denominator: constant(1),
      outX: unrotatedOutputCoordinate(input, motion, jets, 'x'),
      outY: unrotatedOutputCoordinate(input, motion, jets, 'y'),
    };
  }
  const center = (origin: number, size: number, translation: ProjectionJet) =>
    add(subtract(constant(origin), multiply(weight, translation)), multiply(k, constant(size / 2)));
  return projectPlaneJets(
    input,
    g,
    qx,
    qy,
    k,
    center(windowRect.x, windowRect.width, tx),
    center(windowRect.y, windowRect.height, ty),
    motion
  );
}

function projectInterval(input: QuickEditCameraProjectionInterval, motion: boolean) {
  const result = projectWindowInterval(input, motion);
  const plane = input.planeTransform;
  const transition = input.planeTransition;
  if (!result || (!plane && !transition)) return result;
  const affine = (matrix: QuickEditHomography) =>
    matrix.every(Number.isFinite) && matrix[6] === 0 && matrix[7] === 0 && matrix[8] === 1;
  if (
    (plane && !affine(plane)) ||
    (transition && (!affine(transition.from) || !affine(transition.to)))
  )
    return null;
  const phase = transition && projectionPhaseJet(transition.phase, input.start, input.end, motion);
  const coefficient = (index: number) =>
    transition && phase
      ? add(
          constant(transition.from[index]!),
          multiply(phase, constant(transition.to[index]! - transition.from[index]!))
        )
      : constant(plane![index]!);
  const determinant = subtract(
    multiply(coefficient(0), coefficient(4)),
    multiply(coefficient(1), coefficient(3))
  ).value;
  if (determinant[0] <= 1e-12 && determinant[1] >= -1e-12) return null;
  const coordinate = (offset: 0 | 3) =>
    add(
      add(
        multiply(coefficient(offset), result.outX),
        multiply(coefficient(offset + 1), result.outY)
      ),
      coefficient(offset + 2)
    );
  return { ...result, outX: coordinate(0), outY: coordinate(3) };
}

function projectPlaneJets(
  input: Pick<
    QuickEditCameraProjectionInterval,
    'window' | 'perspective' | 'from' | 'orbit' | 'start' | 'end' | 'spatialPhase'
  >,
  g: ProjectionJet,
  qx: ProjectionJet,
  qy: ProjectionJet,
  k: ProjectionJet,
  centerX: ProjectionJet,
  centerY: ProjectionJet,
  motion = false
) {
  const windowRect = input.window;
  const spatial =
    input.spatialPhase === undefined
      ? g
      : projectionPhaseJet(input.spatialPhase, input.start, input.end, motion);
  const activation = cursorActivationJet(input, spatial, motion);
  const angle = (axis: 'rotateX' | 'rotateY' | 'rotateZ') => {
    const start = input.from?.perspective[axis] ?? 0;
    const delta = input.perspective[axis] - start;
    const arc = axis === 'rotateZ' ? ((delta + 540) % 360) - 180 : delta;
    let angle = add(constant(start), multiply(constant(arc), activation));
    if (input.orbit && axis !== 'rotateZ') {
      const coordinate = axis === 'rotateX' ? 'x' : 'y';
      const orbit = input.orbit;
      const offset =
        'angles' in orbit
          ? (() => {
              const bounds = motion
                ? trajectoryIntervalBounds(orbit.angles, input.start, input.end)
                : [cameraTrajectoryBounds(orbit.angles, input.start, input.end)];
              return motion
                ? trajectoryJet(bounds, coordinate)
                : boxed(
                    coordinate === 'x'
                      ? [bounds[0]!.minX, bounds[0]!.maxX]
                      : [bounds[0]!.minY, bounds[0]!.maxY]
                  );
            })()
          : add(
              constant(orbit.from[coordinate]),
              multiply(spatial, constant(orbit.to[coordinate] - orbit.from[coordinate]))
            );
      const contribution = 'angles' in orbit ? multiply(activation, offset) : offset;
      // The complete cursor contribution, including its phase envelope, is added follow movement.
      angle = add(angle, { ...contribution, nominal: zeros, follow: contribution.derivatives });
    }
    return multiply(constant(Math.PI / 180), angle);
  };
  const ax = angle('rotateX'),
    ay = angle('rotateY'),
    az = angle('rotateZ');
  const sx = sine(ax),
    cx = cosine(ax);
  const sy = sine(ay),
    cy = cosine(ay);
  const sz = sine(az),
    cz = cosine(az);
  const r00 = multiply(cz, cy),
    r01 = subtract(multiply(multiply(cz, sy), sx), multiply(sz, cx));
  const r10 = multiply(sz, cy),
    r11 = add(multiply(multiply(sz, sy), sx), multiply(cz, cx));
  const r20 = negate(sy),
    r21 = multiply(cy, sx);
  const x = subtract(qx, constant(windowRect.width / 2)),
    y = subtract(qy, constant(windowRect.height / 2));
  const startStrength = input.from?.perspective.strength ?? 0;
  const focal = multiply(
    constant(perspectiveScale / Math.hypot(windowRect.width, windowRect.height)),
    add(
      constant(startStrength),
      multiply(constant(input.perspective.strength - startStrength), activation)
    )
  );
  const denominator = subtract(
    constant(1),
    multiply(focal, add(multiply(r20, x), multiply(r21, y)))
  );
  const inverseDenominator = reciprocal(denominator);
  if (!inverseDenominator) return null;
  const outX = add(
    centerX,
    multiply(multiply(k, add(multiply(r00, x), multiply(r01, y))), inverseDenominator)
  );
  const outY = add(
    centerY,
    multiply(multiply(k, add(multiply(r10, x), multiply(r11, y))), inverseDenominator)
  );
  return { qx, qy, outX, outY, denominator };
}

/** Conservative real raster and output bounds, including nominal phases and projective tilt. */
export function boundQuickEditCameraProjection(
  input: QuickEditCameraProjectionInterval
): CameraProjectionProof | null {
  const result = projectInterval(input, false);
  if (!result) return null;
  const poseLow = Math.min(
    input.pan.minX,
    input.pan.minY,
    (input.targetScale - 1) * input.window.width - input.pan.maxX,
    (input.targetScale - 1) * input.window.height - input.pan.maxY
  );
  const poseHigh = Math.min(
    input.pan.maxX,
    input.pan.maxY,
    (input.targetScale - 1) * input.window.width - input.pan.minX,
    (input.targetScale - 1) * input.window.height - input.pan.minY
  );
  const { outX, outY } = result;
  return {
    pose: { low: poseLow, high: poseHigh },
    denominator: { low: result.denominator.value[0], high: result.denominator.value[1] },
    ...(input.actual
      ? {
          raster: roundedWindowClearance(
            result.qx.value,
            result.qy.value,
            input.window.width,
            input.window.height,
            input.cornerRadius
          ),
          viewport: {
            low: Math.min(
              outX.value[0],
              outY.value[0],
              input.output.width - outX.value[1],
              input.output.height - outY.value[1]
            ),
            high: Math.min(
              outX.value[1],
              outY.value[1],
              input.output.width - outX.value[0],
              input.output.height - outY.value[0]
            ),
          },
        }
      : {}),
  };
}

/** Bound added follow movement, including its cross derivatives with authored nominal phases. */
export function boundQuickEditCameraMotion(input: QuickEditCameraProjectionInterval) {
  if (!input.trajectory && !input.orbit && !input.automaticMotion)
    return { speed: 0, acceleration: 0, jerk: 0 };
  const result = projectInterval(input, true);
  if (!result) return null;
  const norm = (order: 0 | 1 | 2) => {
    const x = (
      input.automaticMotion ||
      (typeof input.phase === 'number' && !input.planeTransition && !input.orbit)
        ? result.outX.derivatives
        : (result.outX.follow ?? zeros)
    )[order];
    const y = (
      input.automaticMotion ||
      (typeof input.phase === 'number' && !input.planeTransition && !input.orbit)
        ? result.outY.derivatives
        : (result.outY.follow ?? zeros)
    )[order];
    return Math.hypot(
      Math.max(Math.abs(x[0]), Math.abs(x[1])),
      Math.max(Math.abs(y[0]), Math.abs(y[1]))
    );
  };
  return { speed: norm(0), acceleration: norm(1), jerk: norm(2) };
}

/** Scene-plane projection with an independent reference; source raster clipping belongs to the caller. */
export function boundCameraPlaneProjection(input: {
  start: number;
  end: number;
  phase: number | CameraTrajectory;
  targetScale: number;
  pan: CameraPanBounds;
  perspective: QuickEditCameraProjectionInterval['perspective'];
  orbit?: QuickEditCameraProjectionInterval['orbit'];
  trajectory?: CameraTrajectory;
  motion?: boolean;
  reference: QuickEditRect;
  source: { x: Range; y: Range };
  output: { width: number; height: number };
  offset: { x: number; y: number };
}):
  | (Pick<CameraProjectionProof, 'denominator' | 'viewport'> & {
      speed: number;
      acceleration: number;
      jerk: number;
    })
  | null {
  const g = projectionPhaseJet(input.phase, input.start, input.end, input.motion === true);
  const scale = add(constant(1), multiply(constant(input.targetScale - 1), g));
  const { reference } = input;
  const center = (axis: 'x' | 'y', size: 'width' | 'height') =>
    subtract(
      add(
        constant(input.offset[axis]),
        multiply(scale, constant(reference[axis] + reference[size] / 2))
      ),
      multiply(
        g,
        input.motion && input.trajectory
          ? trajectoryJet(
              trajectoryIntervalBounds(input.trajectory, input.start, input.end),
              axis,
              true
            )
          : boxed(
              axis === 'x' ? [input.pan.minX, input.pan.maxX] : [input.pan.minY, input.pan.maxY]
            )
      )
    );
  const result = projectPlaneJets(
    {
      window: reference,
      perspective: input.perspective,
      start: input.start,
      end: input.end,
      ...(input.orbit ? { orbit: input.orbit } : {}),
    },
    g,
    subtract(boxed(input.source.x), constant(reference.x)),
    subtract(boxed(input.source.y), constant(reference.y)),
    scale,
    center('x', 'width'),
    center('y', 'height'),
    input.motion
  );
  if (!result) return null;
  const norm = (order: 0 | 1 | 2) => {
    const x = (result.outX.follow ?? zeros)[order],
      y = (result.outY.follow ?? zeros)[order];
    return Math.hypot(Math.max(...x.map(Math.abs)), Math.max(...y.map(Math.abs)));
  };
  return {
    speed: norm(0),
    acceleration: norm(1),
    jerk: norm(2),
    denominator: { low: result.denominator.value[0], high: result.denominator.value[1] },
    viewport: {
      low: Math.min(
        result.outX.value[0],
        result.outY.value[0],
        input.output.width - result.outX.value[1],
        input.output.height - result.outY.value[1]
      ),
      high: Math.min(
        result.outX.value[1],
        result.outY.value[1],
        input.output.width - result.outX.value[0],
        input.output.height - result.outY.value[0]
      ),
    },
  };
}
