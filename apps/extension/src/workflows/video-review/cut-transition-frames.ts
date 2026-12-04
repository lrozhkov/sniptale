import {
  reviewStandaloneHeldFrameTime,
  type reviewCutTransitionAt,
  type ReviewCutTransitionPlan,
} from '../../features/video/review/cuts';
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
};

export interface ReviewTransitionFrames {
  left: ReviewTransitionSample;
  right: ReviewTransitionSample;
}

/** Fixed scene pixels are reusable across a physical join with an independent moving side. */
export function supportsPreparedReviewCutSide(
  plan: ReviewCutTransitionPlan,
  scene: Pick<PreviewScene, 'annotationEffects' | 'sourceStyles'>
): boolean {
  if (plan.scope === 'video' || plan.sourceSplit !== undefined) return false;
  const lane = scene.annotationEffects?.lane;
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

/** Owns at most one endpoint pair; the caller owns the sink's Input and cancels it on teardown. */
export function createReviewTransitionFrames(sink: FrameSink, signal: AbortSignal) {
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
        const acquireSide = (
          range: ReviewCutTransitionPlan['left'],
          requestedTime: number | undefined,
          fallback: 'first' | 'last'
        ) =>
          heldFrameTime === undefined
            ? readRetainedTransitionSample(sink, range, requestedTime, fallback, current)
            : readReviewTransitionHold(sink, heldFrameTime, current);
        const retainedIsland = standaloneTransitionIsland(plan);
        const emptyLeft = retainedIsland && plan.left.end === retainedIsland.start;
        const emptyRight = retainedIsland && plan.right.start === retainedIsland.end;
        const left = await acquireSide(
          retainedIsland ?? plan.left,
          emptyLeft ? undefined : (plan.left.frameTime ?? beforeEndpoint(plan.left.end)),
          retainedIsland ? 'first' : 'last'
        );
        if (!left) return null;
        owned.push(left);
        const right = await acquireSide(
          retainedIsland ?? plan.right,
          retainedIsland
            ? emptyRight
              ? beforeEndpoint(retainedIsland.end)
              : plan.right.start
            : plan.right.frameTime,
          emptyRight ? 'last' : 'first'
        );
        if (!right) return null;
        owned.push(right);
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

/** Result-clock annotation inputs that stay fixed while the other side of a cut moves. */
export function upcomingReviewCutAnnotationInputs(
  plans: readonly ReviewCutTransitionPlan[],
  time: number,
  lead: number
) {
  const cut = plans.find(
    (plan) =>
      plan.type !== 'fade-black' &&
      plan.scope !== 'video' &&
      plan.sourceSplit === undefined &&
      plan.seam > 0 &&
      (plan.before > 0 || plan.after > 0) &&
      plan.seam - plan.before <= time + lead &&
      time < plan.seam + plan.after
  );
  if (!cut) return undefined;
  const times = [];
  if (cut.before > 0) times.push(cutTransitionSideTimes(true, time, cut.seam)[1]);
  if (cut.after > 0) times.push(cutTransitionSideTimes(false, time, cut.seam)[0]);
  return { cut, times };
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
  canvas: HTMLCanvasElement
): Promise<void>;
export function paintReviewCutDissolve(
  target: CanvasRenderingContext2D,
  scratch: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D },
  incoming: number,
  draw: (context: CanvasRenderingContext2D, canvas: HTMLCanvasElement, side: 0 | 1) => void,
  canvas: HTMLCanvasElement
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
  canvas: HTMLCanvasElement
) {
  const blend = () => {
    target.save();
    try {
      target.globalCompositeOperation = 'source-over';
      target.globalAlpha = incoming;
      target.drawImage(scratch.canvas, 0, 0);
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
