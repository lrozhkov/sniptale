import { isSequenceRate, MAX_SEQUENCE_RATE, MIN_SEQUENCE_RATE } from './speed';

/** A draft supplied to the clocks cannot be activated by fields from a saved project. */
export const speedRamp = Symbol('speedRamp');
export type RampInput = { readonly [speedRamp]?: SpeedRamp };

type Range = { sourceStart: number; sourceEnd: number };
type Edges = { inSeconds: number; outSeconds: number };
type Shape = Range &
  Edges & {
    curve: 'smooth' | 'linear';
    /** Source seconds before this recording, and the complete source length of the shared motion. */
    coverage?: Readonly<{ offset: number; length: number }>;
  };
type Target =
  | { mode: 'duration'; duration: number; holdSeconds?: number }
  | { mode: 'speed'; rate: number };

type Profile = Readonly<
  Shape & {
    seconds: number;
    rate: number;
    entryEnd: number;
    exitStart: number;
  }
>;

/** Serializable motion on the parent clock. The owner's rate is the plateau speed. */
export type StoredSpeedRamp = Shape & {
  version: 1;
  mode: Target['mode'];
  seconds: number;
  windowStart: number;
  windowEnd: number;
  requested?: Edges;
};

/** A slice retains its parent motion, independently of any holds on neighbouring clips. */
export interface SpeedWindow extends Range {
  readonly profile: Profile;
  readonly offset: number;
  readonly duration: number;
}

/** Window bounds and inspector locks do not change the parent's speed at a source sample. */
type ClockShape = { rate: number; ramp?: Shape & { seconds: number } };
export function sameSpeedMotion(a: ClockShape, b: ClockShape) {
  const x = a.ramp,
    y = b.ramp;
  return (
    a.rate === b.rate &&
    (x === y ||
      (!!x &&
        !!y &&
        x.sourceStart === y.sourceStart &&
        x.sourceEnd === y.sourceEnd &&
        x.coverage?.offset === y.coverage?.offset &&
        x.coverage?.length === y.coverage?.length &&
        x.seconds === y.seconds &&
        x.curve === y.curve &&
        x.inSeconds === y.inSeconds &&
        x.outSeconds === y.outSeconds))
  );
}

function check(condition: boolean) {
  if (!condition) throw new RangeError('invalid-speed-ramp');
}

// The physical range always belongs to this file. Only the curve extends past its edges.
function motionLength(shape: Shape) {
  return shape.coverage?.length ?? shape.sourceEnd - shape.sourceStart;
}

function motionStart(shape: Shape) {
  return shape.sourceStart - (shape.coverage?.offset ?? 0);
}

function motionEnd(shape: Shape) {
  return shape.coverage ? motionStart(shape) + shape.coverage.length : shape.sourceEnd;
}

function movingSeconds(target: Extract<Target, { mode: 'duration' }>) {
  const holds = target.holdSeconds ?? 0;
  check(holds >= 0 && target.duration > holds && Number.isFinite(target.duration));
  return target.duration - holds;
}

// Solve the two limiting central rates before fitting either edge.
function maximum(source: number, target: Target) {
  if (target.mode === 'speed') {
    check(isSequenceRate(target.rate));
    return (2 * source) / (1 + target.rate);
  }
  const time = movingSeconds(target);
  check(isSequenceRate(source / time));
  return Math.min(
    time,
    (2 * (MAX_SEQUENCE_RATE * time - source)) / (MAX_SEQUENCE_RATE - 1),
    (2 * (source - MIN_SEQUENCE_RATE * time)) / (1 - MIN_SEQUENCE_RATE)
  );
}

function solve(shape: Shape, target: Target, limit: number): Profile {
  const { sourceStart, sourceEnd, inSeconds, outSeconds } = shape;
  const source = motionLength(shape);
  const requested = inSeconds + outSeconds;
  // A rounded addition can exceed a touching boundary by one ULP (0.4 + 0.8 vs 1.2).
  check(
    inSeconds >= 0 &&
      outSeconds >= 0 &&
      Number.isFinite(requested) &&
      requested - limit <= Number.EPSILON * limit &&
      (shape.curve === 'linear' || shape.curve === 'smooth')
  );
  const sum = Math.min(requested, limit);
  const half = sum / 2;
  const seconds =
    target.mode === 'duration'
      ? movingSeconds(target)
      : sum === limit
        ? sum
        : (source - half) / target.rate + half;
  // Feasibility was proved above. Round-off at a fitted limit may put the ratio just outside.
  const rate =
    target.mode === 'speed'
      ? target.rate
      : Math.max(
          MIN_SEQUENCE_RATE,
          Math.min(MAX_SEQUENCE_RATE, (source - half) / (seconds - half))
        );
  check(Number.isFinite(seconds) && seconds > 0 && isSequenceRate(rate));
  const mean = (1 + rate) / 2;
  const entryEnd = motionStart(shape) + inSeconds * mean;
  const exitStart = seconds === sum ? entryEnd : motionEnd(shape) - outSeconds * mean;
  return {
    sourceStart,
    sourceEnd,
    curve: shape.curve,
    ...(shape.coverage && { coverage: { ...shape.coverage } }),
    inSeconds,
    outSeconds,
    seconds,
    rate,
    entryEnd,
    exitStart,
  };
}

function edgeDistance(profile: Profile, length: number, elapsed: number) {
  const u = elapsed / length;
  const mean = profile.curve === 'linear' ? u / 2 : u * u * (1 - u / 2);
  return elapsed * (1 + (profile.rate - 1) * mean);
}

// Edge speed is strictly positive. Stop when no representable time separates the bounds.
function edgeTime(profile: Profile, length: number, distance: number) {
  let left = 0;
  let right = length;
  while (left < right) {
    const mid = left + (right - left) / 2;
    if (mid === left || mid === right) break;
    const value = edgeDistance(profile, length, mid);
    if (value === distance) return mid;
    if (value < distance) left = mid;
    else right = mid;
  }
  return right;
}

function elapsedAt(profile: Profile, source: number) {
  const { seconds, entryEnd, exitStart, inSeconds, outSeconds, rate } = profile;
  const sourceStart = motionStart(profile),
    sourceEnd = motionEnd(profile);
  if (source <= sourceStart) return 0;
  if (source >= sourceEnd) return seconds;
  if (source === entryEnd) return inSeconds;
  if (source < entryEnd) return edgeTime(profile, inSeconds, source - sourceStart);
  if (source > exitStart) return seconds - edgeTime(profile, outSeconds, sourceEnd - source);
  if (source === exitStart) return seconds - outSeconds;
  return inSeconds + (source - entryEnd) / rate;
}

/** Instantaneous source seconds per moving second on the parent. */
export function motionRateAt(p: Profile, time: number) {
  check(time >= 0 && time <= p.seconds);
  if (time >= p.inSeconds && time <= p.seconds - p.outSeconds) return p.rate;
  const u = time < p.inSeconds ? time / p.inSeconds : (p.seconds - time) / p.outSeconds;
  const progress = p.curve === 'linear' ? u : u * u * (3 - 2 * u);
  return 1 + (p.rate - 1) * progress;
}

/** Seconds from the start of this moving slice. The end is a valid boundary. */
export function movingTimeAt(window: SpeedWindow, source: number): number {
  if (source === window.sourceStart) return 0;
  if (source === window.sourceEnd) return window.duration;
  check(source > window.sourceStart && source < window.sourceEnd);
  return elapsedAt(window.profile, source) - window.offset;
}

/** Absolute media coordinate. Only the decoder chooses a physical frame at an exclusive end. */
export function sourceAtMovingTime(window: SpeedWindow, elapsed: number): number {
  if (elapsed === 0) return window.sourceStart;
  if (elapsed === window.duration) return window.sourceEnd;
  check(elapsed > 0 && elapsed < window.duration);
  const p = window.profile;
  const t = window.offset + elapsed;
  if (t === p.inSeconds) return p.entryEnd;
  if (t < p.inSeconds) return motionStart(p) + edgeDistance(p, p.inSeconds, t);
  if (t === p.seconds - p.outSeconds) return p.exitStart;
  if (t > p.seconds - p.outSeconds)
    return motionEnd(p) - edgeDistance(p, p.outSeconds, p.seconds - t);
  return p.entryEnd + (t - p.inSeconds) * p.rate;
}

/** In-memory editing state. Only the resolved motion window is passed to the clocks. */
export class SpeedRamp {
  private constructor(
    readonly profile: Profile,
    readonly mode: Target['mode'],
    readonly requested: Readonly<Edges>
  ) {}

  static create(shape: Shape, target: Target) {
    const { sourceStart, sourceEnd, inSeconds, outSeconds } = shape;
    check(sourceStart >= 0 && sourceStart < sourceEnd && Number.isFinite(sourceEnd));
    if (shape.coverage) {
      const { offset, length } = shape.coverage;
      const available = sourceEnd - sourceStart;
      // The placed endpoints and the offset each come from absolute file coordinates.
      const rounding = 4 * Number.EPSILON * Math.max(length, sourceEnd);
      check(
        Number.isFinite(length) &&
          offset >= 0 &&
          offset < length &&
          length > available &&
          offset + available <= length + rounding &&
          Number.isFinite(motionEnd(shape))
      );
    }
    const limit = maximum(motionLength(shape), target);
    return new SpeedRamp(solve(shape, target, limit), target.mode, { inSeconds, outSeconds });
  }

  /** A change of lock preserves both numbers. One of the two exact solves must reproduce them. */
  static fromMotion(data: Shape & { seconds: number }, rate: number) {
    check(isSequenceRate(rate));
    const goals: Target[] = [
      { mode: 'speed', rate },
      { mode: 'duration', duration: data.seconds },
    ];
    for (const goal of goals) {
      try {
        const ramp = SpeedRamp.create(data, goal);
        if (ramp.profile.rate === rate && ramp.profile.seconds === data.seconds) return ramp;
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    }
    throw new RangeError('invalid-speed-ramp');
  }

  static restore(data: StoredSpeedRamp, rate: number, start: number, end: number) {
    check(data.version === 1 && (data.mode === 'speed' || data.mode === 'duration'));
    const motion = SpeedRamp.fromMotion(data, rate);
    const requested = data.requested ?? motion.requested;
    check(
      requested.inSeconds >= data.inSeconds &&
        requested.outSeconds >= data.outSeconds &&
        Number.isFinite(requested.inSeconds + requested.outSeconds)
    );
    const window = motion.window(start, end);
    check(window.offset === data.windowStart && elapsedAt(motion.profile, end) === data.windowEnd);
    return new SpeedRamp(motion.profile, data.mode, requested);
  }

  /** Keep the parent clock on every split. Re-adding duration to offset may lose one ULP. */
  store(start = this.profile.sourceStart, end = this.profile.sourceEnd): StoredSpeedRamp {
    const { sourceStart, sourceEnd, curve, inSeconds, outSeconds, seconds } = this.profile;
    const window = this.window(start, end);
    return {
      version: 1,
      sourceStart,
      sourceEnd,
      curve,
      inSeconds,
      outSeconds,
      seconds,
      mode: this.mode,
      ...(this.profile.coverage && { coverage: { ...this.profile.coverage } }),
      windowStart: window.offset,
      windowEnd: elapsedAt(this.profile, end),
      ...(this.requested.inSeconds !== inSeconds || this.requested.outSeconds !== outSeconds
        ? { requested: { ...this.requested } }
        : {}),
    };
  }

  /** Reuse the motion over the part a confirmed member captured. Never read beyond that file. */
  forRecording(first: number, sourceStart: number, sourceEnd: number) {
    const p = this.profile;
    const rounding = 4 * Number.EPSILON * Math.max(p.sourceEnd, sourceEnd);
    check(
      first >= p.sourceStart &&
        first < p.sourceEnd &&
        first + (sourceEnd - sourceStart) <= p.sourceEnd + rounding
    );
    const coverage = {
      offset: first - p.sourceStart + (p.coverage?.offset ?? 0),
      length: motionLength(p),
    };
    const shape = { ...p, sourceStart, sourceEnd, coverage };
    const motion = SpeedRamp.fromMotion(shape, p.rate);
    return new SpeedRamp(motion.profile, this.mode, this.requested);
  }

  /** Translate a parent to another file clock. Exact outer samples avoid re-adding a rounded offset. */
  translate(
    delta: number,
    sourceStart = this.profile.sourceStart + delta,
    sourceEnd = this.profile.sourceEnd + delta
  ) {
    const p = this.profile;
    const rounding = 4 * Number.EPSILON * Math.max(p.sourceEnd, sourceEnd);
    check(
      Math.abs(sourceStart - (p.sourceStart + delta)) <= rounding &&
        Math.abs(sourceEnd - (p.sourceEnd + delta)) <= rounding
    );
    if (sourceStart === p.sourceStart && sourceEnd === p.sourceEnd) return this;
    const shape = { ...p, sourceStart, sourceEnd };
    const translated =
      sourceEnd - sourceStart === p.sourceEnd - p.sourceStart
        ? SpeedRamp.fromMotion(shape, p.rate)
        : SpeedRamp.create(shape, { mode: 'speed', rate: p.rate });
    return new SpeedRamp(translated.profile, this.mode, this.requested);
  }

  private target(mode: Target['mode']): Target {
    return mode === 'speed'
      ? { mode, rate: this.profile.rate }
      : { mode, duration: this.profile.seconds };
  }

  /** Locking the other quantity must not restore previously shortened transitions. */
  lock(mode: Target['mode']) {
    return mode === this.mode ? this : new SpeedRamp(this.profile, mode, this.requested);
  }

  /** Both curves have the same integrated distance over a complete edge. */
  withCurve(curve: Shape['curve']) {
    check(curve === 'linear' || curve === 'smooth');
    return curve === this.profile.curve
      ? this
      : new SpeedRamp({ ...this.profile, curve }, this.mode, this.requested);
  }

  resize(goal: Target, range: Range = this.profile) {
    const { sourceStart, sourceEnd } = range;
    const p = this.profile;
    const source = sourceEnd - sourceStart;
    const oldLimit = maximum(motionLength(p), this.target(goal.mode));
    const limit = maximum(source, goal);
    const edges = limit > oldLimit ? this.requested : p;
    const sum = edges.inSeconds + edges.outSeconds;
    const fit = sum > limit;
    // Subtracting a rounded entry can put the exit above its own request.
    const inSeconds = fit
      ? Math.min(edges.inSeconds, (edges.inSeconds / sum) * limit)
      : edges.inSeconds;
    const outSeconds = fit ? Math.min(edges.outSeconds, limit - inSeconds) : edges.outSeconds;
    const shape = { sourceStart, sourceEnd, curve: p.curve, inSeconds, outSeconds };
    const accepted = SpeedRamp.create(shape, goal);
    return new SpeedRamp(accepted.profile, goal.mode, this.requested);
  }

  drag(edge: keyof Edges, seconds: number) {
    check(Number.isFinite(seconds));
    const p = this.profile;
    const target = this.target(this.mode);
    const fixed = edge === 'inSeconds' ? p.outSeconds : p.inSeconds;
    const room = maximum(motionLength(p), target) - fixed;
    const value = Math.max(0, Math.min(seconds, room));
    const accepted = SpeedRamp.create({ ...p, [edge]: value }, target);
    return new SpeedRamp(accepted.profile, this.mode, { ...this.requested, [edge]: value });
  }

  rateAt(time: number) {
    return motionRateAt(this.profile, time);
  }

  window(sourceStart: number, sourceEnd: number): SpeedWindow {
    const profile = this.profile;
    check(
      sourceStart >= profile.sourceStart &&
        sourceStart <= sourceEnd &&
        sourceEnd <= profile.sourceEnd
    );
    const offset = elapsedAt(profile, sourceStart);
    const duration = elapsedAt(profile, sourceEnd) - offset;
    check(sourceStart === sourceEnd || duration > 0);
    return { profile, sourceStart, sourceEnd, offset, duration };
  }
}
