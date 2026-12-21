import {
  reviewStandaloneHeldFrameTime,
  type reviewCutTransitionAt,
  type ReviewCutTransitionPlan,
} from '../../features/video/review/cuts';
import type { GlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import type { PreviewScene } from './preview-scene';

/** Decoded raster with its actual presentation timestamp; a seek request is not frame authority. */
export interface ReviewTransitionSample {
  timestamp: number;
  /** SDK orientation is separate from the owned VideoFrame clone. */
  readonly rotation?: 0 | 90 | 180 | 270;
  readonly flip?: boolean;
  /** Actual decoded payload accounting, available on native VideoSample instances. */
  allocationSize?(): number;
  /** Returns an owned frame clone; the GPU consumer closes it after completion. */
  toVideoFrame?(): VideoFrame;
  draw(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number
  ): void;
  close(): void;
}

type FrameSink = {
  getSample(time: number): Promise<ReviewTransitionSample | null>;
  samples(start: number, end: number): AsyncIterable<ReviewTransitionSample>;
  samplesAtTimestamps?(times: readonly number[]): AsyncIterable<ReviewTransitionSample | null>;
  /** Metadata-only presentation-order floor lookup at a physical PTS. */
  packetAt?(time: number): Promise<{ timestamp: number; duration: number } | null>;
};

export interface ReviewTransitionFrames {
  left: ReviewTransitionSample;
  right: ReviewTransitionSample;
}

/** A physical GL join can retain a side at the exact live working raster. */
export function supportsSampledReviewCutSide(plan: ReviewCutTransitionPlan): boolean {
  return plan.type === 'gl' && plan.scope !== 'video' && plan.sourceSplit === undefined;
}

/** Fixed scene pixels are reusable across a physical join with an independent moving side. */
export function supportsPreparedReviewCutSide(
  plan: ReviewCutTransitionPlan,
  scene: Pick<PreviewScene, 'annotationEffects' | 'sourceStyles'>
): boolean {
  if (plan.scope === 'video' || plan.sourceSplit !== undefined) return false;
  const lane = scene.annotationEffects?.lane;
  if (lane?.enabled && lane.shapeClips?.some((clip) => clip.enabled)) return false;
  if (plan.type === 'dissolve') {
    const text = lane?.enabled
      ? lane.textClips?.filter((clip) => clip.enabled && clip.text.trim())
      : undefined;
    if (
      text?.length &&
      (text.some((clip) => clip.attachment === 'content') ||
        lane?.instances.some((item) => item.enabled && item.attachment === 'viewport'))
    )
      return false;
    return (
      !!scene.sourceStyles?.length ||
      (!!lane?.enabled && lane.instances.some((item) => item.enabled))
    );
  }
  if (plan.type !== 'gl' || scene.sourceStyles?.length) return false;
  return !(
    lane?.enabled &&
    lane.textClips?.some(
      (clip) => clip.enabled && clip.attachment === 'viewport' && clip.text.trim()
    )
  );
}

/** Membership is checked after decoding, including range APIs that return a preceding frame. */
export function isReviewTransitionFrame(time: number, range: { start: number; end: number }) {
  return Number.isFinite(time) && time >= range.start && time < range.end;
}

export function reviewTransitionFrameKey(plan: ReviewCutTransitionPlan) {
  return JSON.stringify([plan.left, plan.right, plan.sourceSplit !== undefined]);
}

/** Native VideoFrame timestamps are represented in integer microseconds. */
function isReviewTransitionHoldFrame(time: number, frameTime: number) {
  return Number.isFinite(time) && Math.round(time * 1e6) === Math.round(frameTime * 1e6);
}

async function readReviewTransitionHold(sink: FrameSink, time: number, check: () => void) {
  check();
  const sample = await sink.getSample(time);
  let retained = false;
  try {
    check();
    retained = !!sample && isReviewTransitionHoldFrame(sample.timestamp, time);
    return retained ? sample : null;
  } finally {
    if (!retained) sample?.close();
  }
}

function standaloneTransitionIsland(plan: ReviewCutTransitionPlan) {
  return plan.sourceSplit === undefined
    ? undefined
    : { start: plan.left.start, end: plan.right.end };
}

function beforeEndpoint(value: number) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  view.setBigUint64(0, view.getBigUint64(0) - 1n);
  return view.getFloat64(0);
}

/** Media packet lookup rounds to the track timescale, so a float ULP can select the excluded packet. */
function beforeDecodedEndpoint(value: number, resolution: number | undefined) {
  if (resolution === undefined || !Number.isFinite(resolution) || resolution <= 0)
    return beforeEndpoint(value);
  const tick = Math.ceil(value * resolution) - 1;
  const time = tick / resolution;
  return Number.isSafeInteger(tick) && time < value ? time : beforeEndpoint(value);
}

/** A first-range lookup may directly probe the earliest possible container PTS. */
function firstDecodedEndpoint(value: number, resolution: number | undefined) {
  if (resolution === undefined || !Number.isFinite(resolution) || resolution <= 0) return value;
  let tick = Math.ceil(value * resolution);
  if (!Number.isSafeInteger(tick)) return value;
  // The multiplication may round a timestamp already on the grid to just above its tick.
  if ((tick - 1) / resolution >= value) tick--;
  const time = tick / resolution;
  return time >= value && (tick - 1) / resolution < value ? time : value;
}

/** Reads only actual retained timestamps. The caller owns the returned sample. */
export async function readRetainedTransitionSample<T extends ReviewTransitionSample>(
  sink: {
    getSample(time: number): Promise<T | null>;
    samples(start: number, end: number): AsyncIterable<T>;
  },
  range: { start: number; end: number },
  requestedTime: number | undefined,
  fallback: 'first' | 'last',
  check: () => void
): Promise<T | null> {
  let retained: T | null = null;
  try {
    check();
    if (requestedTime !== undefined) {
      retained = await sink.getSample(requestedTime);
      check();
      if (retained && isReviewTransitionFrame(retained.timestamp, range)) return retained;
      retained?.close();
      retained = null;
    }
    for await (const sample of sink.samples(range.start, range.end)) {
      try {
        check();
      } catch (error) {
        sample.close();
        throw error;
      }
      if (!isReviewTransitionFrame(sample.timestamp, range)) {
        sample.close();
        continue;
      }
      retained?.close();
      retained = sample;
      if (fallback === 'first') break;
    }
    check();
    return retained;
  } catch (error) {
    retained?.close();
    throw error;
  }
}

type RetainedLookup = {
  range: ReviewCutTransitionPlan['left'];
  requestedTime: number | undefined;
  fallback: 'first' | 'last';
};

/** The duration suggests a candidate; only a predecessor proof permits skipping the first range decode. */
async function resolveFirstPacketCandidate(
  sink: FrameSink,
  range: RetainedLookup['range'],
  resolution: number | undefined,
  check: () => void
) {
  const initial = firstDecodedEndpoint(range.start, resolution);
  if (!sink.packetAt || resolution === undefined || !Number.isFinite(resolution) || resolution <= 0)
    return initial;
  try {
    check();
    const prior = await sink.packetAt(initial);
    check();
    if (!prior || !Number.isFinite(prior.timestamp) || prior.timestamp >= range.start)
      return initial;
    if (!Number.isFinite(prior.duration) || prior.duration <= 0) return initial;
    const estimate = (Math.round((prior.timestamp + prior.duration) * resolution) + 1) / resolution;
    if (!isReviewTransitionFrame(estimate, range) || estimate <= initial) return initial;
    const candidate = await sink.packetAt(estimate);
    check();
    if (!candidate || !isReviewTransitionFrame(candidate.timestamp, range)) return initial;
    const tick = Math.round(candidate.timestamp * resolution);
    if (!Number.isSafeInteger(tick) || tick / resolution !== candidate.timestamp) return initial;
    const previousTime = (tick - 1) / resolution;
    if (previousTime >= candidate.timestamp) return initial;
    const previous = await sink.packetAt(previousTime);
    check();
    if (previous && !(previous.timestamp < range.start)) return initial;
    return candidate.timestamp;
  } catch {
    // Metadata is advisory. Preserve the original range reader, unless the request was cancelled.
    check();
    return initial;
  }
}

/** One sparse pass can share decode work. Every returned sample still needs its own range proof. */
async function readSparseTransitionSamples(
  sink: FrameSink,
  lookups: readonly [RetainedLookup, RetainedLookup],
  timeResolution: number | undefined,
  check: () => void
) {
  if (!sink.samplesAtTimestamps) return;
  const candidate = async (lookup: RetainedLookup) =>
    lookup.requestedTime ??
    (lookup.fallback === 'first'
      ? await resolveFirstPacketCandidate(sink, lookup.range, timeResolution, check)
      : NaN);
  const times = [await candidate(lookups[0]), await candidate(lookups[1])] as const;
  if (!times.every(Number.isFinite) || times[0] > times[1]) return;
  const selected: [ReviewTransitionSample | null, ReviewTransitionSample | null] = [null, null];
  let index: 0 | 1 = 0;
  try {
    check();
    for await (const sample of sink.samplesAtTimestamps(times)) {
      try {
        check();
      } catch (error) {
        sample?.close();
        throw error;
      }
      const lookup = lookups[index];
      if (
        sample &&
        isReviewTransitionFrame(sample.timestamp, lookup.range) &&
        (lookup.requestedTime !== undefined || sample.timestamp === times[index])
      ) {
        selected[index] = sample;
      } else {
        sample?.close();
      }
      if (index === 1) break;
      index = 1;
    }
    check();
    return selected;
  } catch (error) {
    for (const sample of selected) sample?.close();
    throw error;
  }
}

/** Owns at most one endpoint pair; the caller owns the sink's Input and cancels it on teardown. */
export function createReviewTransitionFrames(
  sink: FrameSink,
  signal: AbortSignal,
  timeResolution?: number,
  options: { batch?: boolean } = {}
) {
  let generation = 0;
  let disposed = false;
  let retained: ReviewTransitionFrames | null = null;
  let request: { key: string; promise: Promise<ReviewTransitionFrames | null> } | null = null;
  const release = () => {
    retained?.left.close();
    retained?.right.close();
    retained = null;
  };
  const load = (plan: ReviewCutTransitionPlan) => {
    const key = reviewTransitionFrameKey(plan);
    if (request?.key === key && !disposed) return request.promise;
    release();
    const revision = ++generation;
    const acquire = async () => {
      const owned: ReviewTransitionSample[] = [];
      const current = () => {
        signal.throwIfAborted();
        if (disposed || generation !== revision) throw new DOMException('Aborted', 'AbortError');
      };
      try {
        current();
        const heldFrameTime = reviewStandaloneHeldFrameTime(plan);
        const acquireSide = (lookup: RetainedLookup, skipDirect: boolean) =>
          heldFrameTime === undefined
            ? readRetainedTransitionSample(
                sink,
                lookup.range,
                skipDirect ? undefined : lookup.requestedTime,
                lookup.fallback,
                current
              )
            : readReviewTransitionHold(sink, heldFrameTime, current);
        const retainedIsland = standaloneTransitionIsland(plan);
        const emptyLeft = retainedIsland && plan.left.end === retainedIsland.start;
        const emptyRight = retainedIsland && plan.right.start === retainedIsland.end;
        const leftLookup: RetainedLookup = {
          range: retainedIsland ?? plan.left,
          requestedTime: emptyLeft
            ? undefined
            : (plan.left.frameTime ?? beforeDecodedEndpoint(plan.left.end, timeResolution)),
          fallback: retainedIsland ? 'first' : 'last',
        };
        const rightLookup: RetainedLookup = {
          range: retainedIsland ?? plan.right,
          requestedTime: retainedIsland
            ? emptyRight
              ? beforeDecodedEndpoint(retainedIsland.end, timeResolution)
              : plan.right.start
            : plan.right.frameTime,
          fallback: emptyRight ? 'last' : 'first',
        };
        const batch =
          options.batch && heldFrameTime === undefined
            ? await readSparseTransitionSamples(
                sink,
                [leftLookup, rightLookup],
                timeResolution,
                current
              )
            : undefined;
        if (batch) for (const sample of batch) if (sample) owned.push(sample);
        const left = batch?.[0] ?? (await acquireSide(leftLookup, !!batch));
        if (!left) return null;
        if (!batch?.[0]) owned.push(left);
        const right = batch?.[1] ?? (await acquireSide(rightLookup, !!batch));
        if (!right) return null;
        if (!batch?.[1]) owned.push(right);
        current();
        retained = { left, right };
        owned.length = 0;
        return retained;
      } finally {
        for (const sample of owned) sample.close();
      }
    };
    const promise = acquire();
    request = { key, promise };
    return promise;
  };
  return {
    load,
    dispose() {
      disposed = true;
      generation++;
      request = null;
      release();
    },
  };
}

function cutTransitionSideTimes(
  beforeSeam: boolean,
  resultTime: number,
  seam: number
): readonly [number, number] {
  return beforeSeam ? [resultTime, seam] : [beforeEndpoint(seam), resultTime];
}

/** The exact sample time and the first result time when that sample is visible. */
export interface ReviewFrameSampleDemand {
  readonly time: number;
  readonly firstUse: number;
}

/** A fixed side has an authored result sample, admitted source range, and a first visible use. */
interface ReviewCutSideInput extends ReviewFrameSampleDemand {
  readonly phase: 'before' | 'after';
  readonly probeTime: number;
  readonly source: ReviewCutTransitionPlan['left'];
}

/** Declare both fixed content inputs even when the compositor must render them live. */
export function planUpcomingReviewCutSideInputs(
  plans: readonly ReviewCutTransitionPlan[],
  scene: Pick<PreviewScene, 'annotationEffects' | 'sourceStyles' | 'webcam'>,
  frame: { resultTime: number; fps: number; cameraOverride: boolean; recordingHistory: boolean },
  lead: number
) {
  const { resultTime, fps } = frame;
  const earliest = resultTime + 2 / fps;
  return plans.flatMap((plan) => {
    if (
      !supportsCutAnnotationSamples(plan) ||
      plan.seam < earliest ||
      plan.seam - plan.before > resultTime + lead
    )
      return [];
    const sides: ReviewCutSideInput[] = cutFixedSamples(plan)
      .filter((sample) => sample.firstUse >= earliest)
      .map((sample) => ({
        ...sample,
        probeTime:
          sample.phase === 'before'
            ? sample.firstUse + Math.min(plan.before / 2, 0.5 / fps)
            : sample.firstUse,
      }));
    const reusable =
      plan.before > 0 &&
      plan.after > 0 &&
      !scene.webcam?.enabled &&
      !frame.cameraOverride &&
      !frame.recordingHistory &&
      (supportsPreparedReviewCutSide(plan, scene) || supportsSampledReviewCutSide(plan));
    return [{ plan, sides, reusable }];
  });
}

export interface ReviewCutProgramDependency {
  readonly key: object;
  readonly selection: GlTransitionSelection;
  readonly firstUse: number;
}

/** A transition program becomes visible at the start of its incoming blend interval. */
export function upcomingReviewCutPrograms(
  plans: readonly ReviewCutTransitionPlan[],
  earliest: number,
  latest: number
): ReviewCutProgramDependency[] {
  const programs: ReviewCutProgramDependency[] = [];
  for (const plan of plans) {
    if (plan.type !== 'gl') continue;
    const firstUse = plan.seam - plan.before;
    if (firstUse >= earliest && firstUse <= latest)
      programs.push({ key: plan, selection: plan.selection, firstUse });
  }
  return programs;
}

/** Result-clock annotation inputs that stay fixed while the other side of a cut moves. */
function supportsCutAnnotationSamples(plan: ReviewCutTransitionPlan) {
  return (
    plan.type !== 'fade-black' &&
    plan.scope !== 'video' &&
    plan.sourceSplit === undefined &&
    plan.seam > 0 &&
    (plan.before > 0 || plan.after > 0)
  );
}

function cutFixedSamples(cut: ReviewCutTransitionPlan) {
  const samples: Omit<ReviewCutSideInput, 'probeTime'>[] = [];
  if (cut.before > 0)
    samples.push({
      phase: 'before',
      time: cutTransitionSideTimes(true, cut.seam, cut.seam)[1],
      source: cut.right,
      firstUse: cut.seam - cut.before,
    });
  if (cut.after > 0)
    samples.push({
      phase: 'after',
      time: cutTransitionSideTimes(false, cut.seam, cut.seam)[0],
      source: cut.left,
      firstUse: cut.seam,
    });
  return samples;
}

function cutAnnotationSamples(cut: ReviewCutTransitionPlan): ReviewFrameSampleDemand[] {
  return cutFixedSamples(cut).map(({ time, firstUse }) => ({ time, firstUse }));
}

/** Exact model uses are declared for the montage, independent of the raster preparation horizon. */
export function planReviewCutAnnotationSamples(plans: readonly ReviewCutTransitionPlan[]) {
  return plans.filter(supportsCutAnnotationSamples).flatMap(cutAnnotationSamples);
}

export function upcomingReviewCutAnnotationInputs(
  plans: readonly ReviewCutTransitionPlan[],
  time: number,
  lead: number
) {
  const cut = plans.find(
    (plan) =>
      supportsCutAnnotationSamples(plan) &&
      plan.seam - plan.before <= time + lead &&
      time < plan.seam + plan.after
  );
  return cut ? { cut, samples: cutAnnotationSamples(cut) } : undefined;
}

export type ReviewCutAnnotationInputs = NonNullable<
  ReturnType<typeof upcomingReviewCutAnnotationInputs>
> & { mapRevision: number };

/** Canonical rendered endpoint result times for a transition, or null when timing inputs are invalid. */
export function reviewCutTransitionResultTimes(
  blend: NonNullable<ReturnType<typeof reviewCutTransitionAt>>,
  resultTime: number,
  resultOffset = 0
): readonly [number] | readonly [number, number] | null {
  if (!Number.isFinite(resultTime) || !Number.isFinite(resultOffset)) return null;
  const seam = blend.plan.seam + resultOffset;
  if (!Number.isFinite(seam)) return null;
  if (blend.plan.type === 'fade-black') return [resultTime];
  if (!blend.beforeSeam && !(seam > 0)) return null;
  return blend.plan.sourceSplit === undefined
    ? cutTransitionSideTimes(blend.beforeSeam, resultTime, seam)
    : [resultTime, resultTime];
}

/** Each side holds its own retained source frame and result-clock camera at the seam. */
export function reviewCutTransitionSides(
  blend: NonNullable<ReturnType<typeof reviewCutTransitionAt>>,
  frames: ReviewTransitionFrames,
  moving: Pick<ReviewTransitionSample, 'timestamp' | 'draw' | 'toVideoFrame' | 'rotation' | 'flip'>,
  resultTime: number,
  resultOffset = 0
) {
  const seam = blend.plan.seam + resultOffset;
  const current = selectReviewCutTransitionSource(blend, frames, moving);
  const [leftTime, rightTime] =
    blend.plan.sourceSplit === undefined
      ? cutTransitionSideTimes(blend.beforeSeam, resultTime, seam)
      : [resultTime, resultTime];
  return [
    {
      sample: blend.beforeSeam ? current : frames.left,
      resultTime: leftTime,
    },
    {
      sample: blend.beforeSeam ? frames.right : current,
      resultTime: rightTime,
    },
  ] as const;
}

/** Dissolve decorated scenes after each side has applied its own camera and focus effects. */
export function paintReviewCutDissolve(
  target: CanvasRenderingContext2D,
  scratch: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D },
  incoming: number,
  draw: (
    context: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    side: 0 | 1
  ) => Promise<void>,
  canvas: HTMLCanvasElement,
  transparentEndpoints?: boolean
): Promise<void>;
export function paintReviewCutDissolve(
  target: CanvasRenderingContext2D,
  scratch: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D },
  incoming: number,
  draw: (context: CanvasRenderingContext2D, canvas: HTMLCanvasElement, side: 0 | 1) => void,
  canvas: HTMLCanvasElement,
  transparentEndpoints?: boolean
): void;
export function paintReviewCutDissolve(
  target: CanvasRenderingContext2D,
  scratch: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D },
  incoming: number,
  draw: (
    context: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    side: 0 | 1
  ) => void | Promise<void>,
  canvas: HTMLCanvasElement,
  transparentEndpoints = false
) {
  const blend = () => {
    target.save();
    try {
      if (transparentEndpoints) {
        const progress = Math.min(1, Math.max(0, incoming));
        target.setTransform?.(1, 0, 0, 1, 0, 0);
        if (progress >= 1) {
          target.clearRect(0, 0, canvas.width, canvas.height);
          target.globalCompositeOperation = 'source-over';
          target.globalAlpha = 1;
          target.drawImage(scratch.canvas, 0, 0);
        } else if (progress > 0) {
          // Premultiplied weighted interpolation: (1 - p) * outgoing + p * incoming.
          target.globalCompositeOperation = 'destination-in';
          target.globalAlpha = 1 - progress;
          target.fillStyle = '#000000';
          target.fillRect(0, 0, canvas.width, canvas.height);
          target.globalCompositeOperation = 'lighter';
          target.globalAlpha = progress;
          target.drawImage(scratch.canvas, 0, 0);
        }
      } else {
        target.globalCompositeOperation = 'source-over';
        target.globalAlpha = incoming;
        target.drawImage(scratch.canvas, 0, 0);
      }
    } finally {
      target.restore();
    }
  };
  const second = () => {
    const completed = draw(scratch.context, scratch.canvas, 1);
    return completed ? completed.then(blend) : blend();
  };
  const completed = draw(target, canvas, 0);
  return completed ? completed.then(second) : second();
}

/** Blends only admitted source rasters; camera, background, overlays and audio stay with callers. */
export function paintReviewCutTransition(
  context: CanvasRenderingContext2D,
  size: { width: number; height: number },
  blend: NonNullable<ReturnType<typeof reviewCutTransitionAt>>,
  frames: ReviewTransitionFrames,
  moving: Pick<ReviewTransitionSample, 'timestamp' | 'draw'>
) {
  const before = blend.beforeSeam;
  const current = selectReviewCutTransitionSource(blend, frames, moving);
  const draw = (frame: Pick<ReviewTransitionSample, 'draw'>) =>
    frame.draw(context, 0, 0, size.width, size.height);
  context.save();
  try {
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
    context.fillStyle = '#000000';
    context.fillRect(0, 0, size.width, size.height);
    if (blend.plan.type === 'fade-black') {
      draw(current);
    } else {
      draw(before ? current : frames.left);
      context.globalAlpha = blend.incoming;
      draw(before ? frames.right : current);
    }
  } finally {
    context.restore();
  }
}

/** The retained endpoint, not the requested timestamp, owns the source pixels. */
export function selectReviewCutTransitionSource<
  T extends Pick<ReviewTransitionSample, 'timestamp' | 'draw'>,
>(
  blend: NonNullable<ReturnType<typeof reviewCutTransitionAt>>,
  frames: ReviewTransitionFrames,
  moving: T
): T | ReviewTransitionSample {
  const range =
    blend.plan.movingRange ??
    standaloneTransitionIsland(blend.plan) ??
    (blend.beforeSeam ? blend.plan.left : blend.plan.right);
  const heldFrameTime =
    blend.heldFrameTime ??
    (blend.plan.movingRange ? undefined : reviewStandaloneHeldFrameTime(blend.plan));
  const admitted =
    heldFrameTime === undefined
      ? isReviewTransitionFrame(moving.timestamp, range)
      : isReviewTransitionHoldFrame(moving.timestamp, heldFrameTime);
  return admitted ? moving : blend.beforeSeam ? frames.left : frames.right;
}

/** Apply after all scene layers so header, background and overlays share one fade. */
export function paintReviewCutBlackout(
  context: CanvasRenderingContext2D,
  size: { width: number; height: number },
  blend: ReturnType<typeof reviewCutTransitionAt>
) {
  if (!blend || blend.plan.type !== 'fade-black' || blend.black <= 0) return;
  context.save();
  try {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = 'source-over';
    context.globalAlpha = blend.black;
    context.fillStyle = blend.plan.color ?? '#000000';
    context.fillRect(0, 0, size.width, size.height);
  } finally {
    context.restore();
  }
}
