interface TrajectoryKey {
  at: number;
  transition?: 'linear' | 'ease-in-out' | 'hold';
}

export interface FocusTrajectorySpan<T extends TrajectoryKey> {
  from: T;
  to: T;
  previous?: T;
  next?: T;
  raw: number;
  t: number;
}

type Vector = readonly number[];
type ReadVector<T> = (key: T) => Vector | null;
type Admissible = (position: Vector) => boolean;

const RAMP_SECONDS = 0.12;

export function smoothFocusSpan(key: TrajectoryKey): boolean {
  return key.transition === undefined || key.transition === 'ease-in-out';
}

/** Short authored-time acceleration ramps leave the middle of a long span at a steady velocity. */
function ramp(duration: number, span: number): number {
  return Math.min(span / 4, RAMP_SECONDS / duration);
}

function tangent(before: Vector, at: Vector, after: Vector, left: number, right: number) {
  return at.map((value, index) => {
    const incoming = (value - before[index]!) / left;
    const outgoing = (after[index]! - value) / right;
    if (incoming * outgoing <= 0) return 0;
    // A common knot derivative, bounded by both secants, cannot overshoot a reversal.
    return Math.sign(incoming) * Math.min(Math.abs(incoming), Math.abs(outgoing));
  });
}

/** Keep both adjacent control points inside the convex geometry domain. */
function limitTangent(
  point: Vector,
  velocity: Vector,
  beforeRamp: number,
  afterRamp: number,
  admissible?: Admissible
): Vector {
  if (!admissible) return velocity;
  const fits = (scale: number) =>
    admissible(point.map((value, i) => value - (velocity[i]! * beforeRamp * scale) / 2)) &&
    admissible(point.map((value, i) => value + (velocity[i]! * afterRamp * scale) / 2));
  if (fits(1)) return velocity;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (fits(mid)) low = mid;
    else high = mid;
  }
  return velocity.map((value) => value * low);
}

function knotVelocity<T extends TrajectoryKey>(
  before: T | undefined,
  key: T,
  after: T | undefined,
  read: ReadVector<T>,
  duration: number,
  admissible?: Admissible
): Vector {
  const point = read(key)!;
  const left = before && read(before);
  const right = after && read(after);
  if (!before || !after || !left || !right) return point.map(() => 0);
  const leftSpan = key.at - before.at;
  const rightSpan = after.at - key.at;
  if (!(leftSpan > 0 && rightSpan > 0)) return point.map(() => 0);
  return limitTangent(
    point,
    tangent(left, point, right, leftSpan, rightSpan),
    ramp(duration, leftSpan),
    ramp(duration, rightSpan),
    admissible
  );
}

function integratedSmoothstep(u: number) {
  return u * u * u * (1 - u / 2);
}

/** A continuous velocity ramp (zero acceleration at its endpoints), then a linear core. */
function sampleComponent(
  from: number,
  to: number,
  startVelocity: number,
  endVelocity: number,
  span: number,
  edge: number,
  time: number
) {
  const speed = (to - from - (edge * (startVelocity + endVelocity)) / 2) / (span - edge);
  if (time < edge) {
    const u = time / edge;
    return from + edge * (startVelocity * u + (speed - startVelocity) * integratedSmoothstep(u));
  }
  if (time > span - edge) {
    const u = (span - time) / edge;
    return to - edge * (endVelocity * u + (speed - endVelocity) * integratedSmoothstep(u));
  }
  return from + (edge * (startVelocity + speed)) / 2 + (time - edge) * speed;
}

/** Two-key and explicitly linear/held spans retain the existing authored curve. */
export function sampleFocusTrajectory<T extends TrajectoryKey>(
  span: FocusTrajectorySpan<T>,
  duration: number,
  read: ReadVector<T>,
  admissible?: Admissible
): Vector | null {
  const from = read(span.from);
  const to = read(span.to);
  if (!from || !to) return null;
  if ((!span.previous && !span.next) || !(duration > 0) || !Number.isFinite(duration)) {
    return from.map((value, i) => value + (to[i]! - value) * span.t);
  }
  const length = span.to.at - span.from.at;
  const edge = ramp(duration, length);
  const start = knotVelocity(span.previous, span.from, span.to, read, duration, admissible);
  const end = knotVelocity(span.from, span.to, span.next, read, duration, admissible);
  return from.map((value, i) =>
    sampleComponent(value, to[i]!, start[i]!, end[i]!, length, edge, span.raw * length)
  );
}
