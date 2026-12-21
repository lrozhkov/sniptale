import {
  evaluateCursorMotion,
  type CursorMotion,
} from '../../features/video/project/cursor-motion';
import { projectReviewFocus } from '../../features/video/review/focus-edits';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createReviewFragment } from '../../features/video/review/fragment';
import type { ReviewEdit } from '../../features/video/review/types';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { projectReviewCursorMotions } from '../../features/video/review/timeline-placement';
import { anchorReviewVisual } from '../../features/video/review/visual-anchor';
import {
  projectReviewAnnotationEffect,
  sampleReviewAnnotationEffect,
} from '../../features/video/review/annotation-effects/timing';
import { planReviewCutTransitions, reviewCutTransitionAt } from '../../features/video/review/cuts';
import { expect, it, vi } from 'vitest';
import {
  createReviewTransitionFrames,
  isReviewTransitionFrame,
  paintReviewCutTransition,
  reviewCutTransitionResultTimes,
  reviewCutTransitionSides,
  upcomingReviewCutAnnotationInputs,
  planReviewCutAnnotationSamples,
  planUpcomingReviewCutSideInputs,
  paintReviewCutDissolve,
  paintReviewCutBlackout,
  type ReviewTransitionSample,
} from './cut-transition-frames';
import type { ReviewCutTransitionPlan } from '../../features/video/review/cuts';

const plan = {
  id: 'cut',
  type: 'dissolve',
  seam: 2,
  before: 0.5,
  after: 0.5,
  left: { start: 0, end: 2 },
  right: { start: 4, end: 6 },
} satisfies ReviewCutTransitionPlan;
it('declares the same exact physical join inputs and deadlines with or without retained material', () => {
  const gl: ReviewCutTransitionPlan = {
    ...plan,
    type: 'gl',
    selection: createGlTransitionSelection('BowTie')!,
    easing: 'LINEAR',
  };
  const frame = { resultTime: 1, fps: 30, cameraOverride: false, recordingHistory: false };
  const [plain] = planUpcomingReviewCutSideInputs([gl], {}, frame, 1.25);
  if (!plain) throw new Error('Expected the declared cut input.');
  expect(plain.reusable).toBe(true);
  expect(plain.sides).toEqual([
    { phase: 'before', probeTime: 1.5 + 0.5 / 30, time: 2, source: gl.right, firstUse: 1.5 },
    { phase: 'after', probeTime: 2, time: expect.any(Number), source: gl.left, firstUse: 2 },
  ]);
  expect(plain.sides[1]!.time).toBeLessThan(2);
  expect(2 - plain.sides[1]!.time).toBeLessThan(1e-12);
  expect(planReviewCutAnnotationSamples([gl])).toEqual(
    plain.sides.map(({ time, firstUse }) => ({ time, firstUse }))
  );
  const size = { width: 1280, height: 720 };
  const webcam = createQuickEditWebcam('camera', size, size);
  const camera = planUpcomingReviewCutSideInputs([gl], { webcam }, frame, 1.25)[0];
  const override = planUpcomingReviewCutSideInputs(
    [gl],
    {},
    { ...frame, cameraOverride: true },
    1.25
  )[0];
  const history = planUpcomingReviewCutSideInputs(
    [gl],
    {},
    { ...frame, recordingHistory: true },
    1.25
  )[0];
  for (const live of [camera, override, history]) {
    if (!live) throw new Error('Expected the live cut input.');
    expect(live.reusable).toBe(false);
    expect(live.sides).toEqual(plain.sides);
  }
  expect(planUpcomingReviewCutSideInputs([plan], {}, frame, 1.25)[0]).toMatchObject({
    reusable: false,
    sides: plain.sides,
  });
});

const frame = (timestamp: number): ReviewTransitionSample => ({
  timestamp,
  draw: vi.fn(),
  close: vi.fn(),
});

it('awaits each dissolve side before blending and propagates an asynchronous side failure', async () => {
  const target = {
    save: vi.fn(),
    restore: vi.fn(),
    drawImage: vi.fn(),
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
  } as unknown as CanvasRenderingContext2D;
  const canvas = {} as HTMLCanvasElement;
  const scratch = { canvas, context: target };
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const order: number[] = [];
  const painting = paintReviewCutDissolve(
    target,
    scratch,
    0.5,
    async (_context, _canvas, side) => {
      order.push(side);
      if (side === 0) await held;
    },
    canvas
  );
  expect(order).toEqual([0]);
  expect(target.drawImage).not.toHaveBeenCalled();
  finish();
  await painting;
  expect(order).toEqual([0, 1]);
  expect(target.drawImage).toHaveBeenCalledOnce();
  vi.mocked(target.drawImage).mockClear();
  await expect(
    paintReviewCutDissolve(
      target,
      scratch,
      0.5,
      async () => {
        throw new Error('side failed');
      },
      canvas
    )
  ).rejects.toThrow('side failed');
  expect(target.drawImage).not.toHaveBeenCalled();
});

it('rejects preceding excluded frames even when returned by the range decoder', async () => {
  const left = frame(1.9),
    excluded = frame(3.9),
    right = frame(4.1);
  const sink = {
    getSample: vi.fn(async (_time: number) => left),
    async *samples() {
      yield excluded;
      yield right;
    },
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal);
  const result = await owner.load(plan);
  expect(result).toEqual({ left, right });
  expect(sink.getSample.mock.calls[0]![0]).toBeLessThan(2);
  expect(excluded.close).toHaveBeenCalledOnce();
  expect(left.close).not.toHaveBeenCalled();
  expect(await owner.load(plan)).toBe(result);
  owner.dispose();
  expect(left.close).toHaveBeenCalledOnce();
  expect(right.close).toHaveBeenCalledOnce();
});

it('reads two compatible retained endpoint timestamps in one sparse decoder batch', async () => {
  const left = frame(1.967);
  const right = frame(4);
  const sink = {
    getSample: vi.fn(async () => left),
    samples: vi.fn(async function* () {
      yield right;
    }),
    samplesAtTimestamps: vi.fn(async function* (_times: readonly number[]) {
      yield left;
      yield right;
    }),
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal, 1000, {
    batch: true,
  });
  expect(await owner.load(plan)).toEqual({ left, right });
  expect(sink.samplesAtTimestamps).toHaveBeenCalledExactlyOnceWith([1.999, 4]);
  expect(sink.getSample).not.toHaveBeenCalled();
  expect(sink.samples).not.toHaveBeenCalled();
  owner.dispose();
  expect(left.close).toHaveBeenCalledOnce();
  expect(right.close).toHaveBeenCalledOnce();
});

it.each([
  [4.0005, 4.001],
  [2.007, 2.007],
])('uses the first admissible container tick at retained start %s', async (start, timestamp) => {
  const left = frame(1.967);
  const right = frame(timestamp);
  const shifted = { ...plan, right: { ...plan.right, start } };
  const sink = {
    getSample: vi.fn(async () => left),
    samples: vi.fn(async function* () {
      yield right;
    }),
    samplesAtTimestamps: vi.fn(async function* () {
      yield left;
      yield right;
    }),
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal, 1000, {
    batch: true,
  });
  expect(await owner.load(shifted)).toEqual({ left, right });
  expect(sink.samplesAtTimestamps).toHaveBeenCalledExactlyOnceWith([1.999, timestamp]);
  expect(sink.getSample).not.toHaveBeenCalled();
  expect(sink.samples).not.toHaveBeenCalled();
  owner.dispose();
  expect(left.close).toHaveBeenCalledOnce();
  expect(right.close).toHaveBeenCalledOnce();
});

it('resolves the first retained packet in presentation order before the sparse batch', async () => {
  const shifted = { ...plan, right: { ...plan.right, start: 2.85 } };
  const left = frame(1.967);
  const right = frame(2.867);
  const prior = { timestamp: 2.833, duration: 0.033 };
  const packetAt = vi.fn(async (time: number) =>
    time >= 2.867 ? { timestamp: 2.867, duration: 0.033 } : prior
  );
  const sink = {
    getSample: vi.fn(async () => left),
    samples: vi.fn(async function* () {
      yield right;
    }),
    samplesAtTimestamps: vi.fn(async function* (times: readonly number[]) {
      yield left;
      yield times[1] === 2.867 ? right : frame(2.833);
    }),
    packetAt,
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal, 1000, {
    batch: true,
  });
  expect(await owner.load(shifted)).toEqual({ left, right });
  expect(sink.samplesAtTimestamps).toHaveBeenCalledExactlyOnceWith([1.999, 2.867]);
  expect(packetAt.mock.calls).toEqual([[2.85], [expect.closeTo(2.867, 7)], [2.866]]);
  expect(sink.samples).not.toHaveBeenCalled();
  owner.dispose();
});

it('does not use a suggested packet that skips another retained presentation timestamp', async () => {
  const shifted = { ...plan, right: { ...plan.right, start: 2.85 } };
  const left = frame(1.967);
  const right = frame(2.867);
  const excluded = frame(2.833);
  const packetAt = vi.fn(async (time: number) => {
    if (time >= 2.9) return { timestamp: 2.9, duration: 0.033 };
    if (time >= 2.867) return { timestamp: 2.867, duration: 0.033 };
    return { timestamp: 2.833, duration: 0.067 };
  });
  const sink = {
    getSample: vi.fn(async () => left),
    samples: vi.fn(async function* () {
      yield right;
    }),
    samplesAtTimestamps: vi.fn(async function* () {
      yield left;
      yield excluded;
    }),
    packetAt,
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal, 1000, {
    batch: true,
  });
  expect(await owner.load(shifted)).toEqual({ left, right });
  expect(sink.samplesAtTimestamps).toHaveBeenCalledExactlyOnceWith([1.999, 2.85]);
  expect(packetAt).toHaveBeenCalledTimes(3);
  expect(sink.samples).toHaveBeenCalledExactlyOnceWith(2.85, 6);
  expect(excluded.close).toHaveBeenCalledOnce();
  owner.dispose();
});

it('falls back to the same sparse boundary when advisory packet metadata fails', async () => {
  const left = frame(1.967),
    right = frame(4);
  const sink = {
    getSample: vi.fn(async () => left),
    samples: vi.fn(async function* () {
      yield right;
    }),
    samplesAtTimestamps: vi.fn(async function* () {
      yield left;
      yield right;
    }),
    packetAt: vi.fn(async () => {
      throw new Error('metadata unavailable');
    }),
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal, 1000, {
    batch: true,
  });
  expect(await owner.load(plan)).toEqual({ left, right });
  expect(sink.samplesAtTimestamps).toHaveBeenCalledExactlyOnceWith([1.999, 4]);
  expect(sink.samples).not.toHaveBeenCalled();
  owner.dispose();
});

it('cancels a pending packet metadata lookup before starting its decoder batch', async () => {
  const entered = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<{ timestamp: number; duration: number } | null>();
  const sink = {
    getSample: vi.fn(async () => frame(1.967)),
    samples: vi.fn(async function* () {
      yield frame(4);
    }),
    samplesAtTimestamps: vi.fn(async function* () {
      yield frame(1.967);
      yield frame(4);
    }),
    packetAt: vi.fn(() => {
      entered.resolve();
      return pending.promise;
    }),
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal, 1000, {
    batch: true,
  });
  const loading = owner.load(plan);
  await entered.promise;
  owner.dispose();
  pending.resolve(null);
  await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
  expect(sink.samplesAtTimestamps).not.toHaveBeenCalled();
  expect(sink.samples).not.toHaveBeenCalled();
});

it.each([3.967, 4.1])(
  'rejects a non-exact first-right batch timestamp %s and preserves the original first retained sample',
  async (timestamp) => {
    const left = frame(1.967);
    const wrong = frame(timestamp);
    const excluded = frame(3.95);
    const right = frame(4.033);
    const sink = {
      getSample: vi.fn(async () => left),
      samples: vi.fn(async function* () {
        yield excluded;
        yield right;
      }),
      samplesAtTimestamps: vi.fn(async function* () {
        yield left;
        yield wrong;
      }),
    };
    const owner = createReviewTransitionFrames(sink, new AbortController().signal, 1000, {
      batch: true,
    });
    expect(await owner.load(plan)).toEqual({ left, right });
    expect(sink.samplesAtTimestamps).toHaveBeenCalledOnce();
    expect(sink.samples).toHaveBeenCalledExactlyOnceWith(4, 6);
    expect(sink.getSample).not.toHaveBeenCalled();
    expect(wrong.close).toHaveBeenCalledOnce();
    expect(excluded.close).toHaveBeenCalledOnce();
    owner.dispose();
    expect(left.close).toHaveBeenCalledOnce();
    expect(right.close).toHaveBeenCalledOnce();
  }
);

it('retries an excluded left batch candidate with the last retained range sample', async () => {
  const excluded = frame(2);
  const earlier = frame(1.8);
  const left = frame(1.967);
  const right = frame(4.1);
  const withRightTime = { ...plan, right: { ...plan.right, frameTime: 4.15 } };
  const sink = {
    getSample: vi.fn(async () => excluded),
    samples: vi.fn(async function* () {
      yield earlier;
      yield left;
    }),
    samplesAtTimestamps: vi.fn(async function* () {
      yield excluded;
      yield right;
    }),
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal, 1000, {
    batch: true,
  });
  expect(await owner.load(withRightTime)).toEqual({ left, right });
  expect(sink.samplesAtTimestamps).toHaveBeenCalledExactlyOnceWith([1.999, 4.15]);
  expect(sink.samples).toHaveBeenCalledExactlyOnceWith(0, 2);
  expect(sink.getSample).not.toHaveBeenCalled();
  expect(excluded.close).toHaveBeenCalledOnce();
  expect(earlier.close).toHaveBeenCalledOnce();
  owner.dispose();
  expect(left.close).toHaveBeenCalledOnce();
  expect(right.close).toHaveBeenCalledOnce();
});

it('closes both the accepted first batch sample and a late second sample after disposal', async () => {
  const left = frame(1.967);
  const right = frame(4);
  const pending = Promise.withResolvers<ReviewTransitionSample>();
  const entered = Promise.withResolvers<void>();
  const sink = {
    getSample: vi.fn(async () => left),
    samples: vi.fn(async function* () {
      yield right;
    }),
    samplesAtTimestamps: vi.fn(async function* () {
      yield left;
      entered.resolve();
      yield await pending.promise;
    }),
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal, 1000, {
    batch: true,
  });
  const loading = owner.load(plan);
  await entered.promise;
  owner.dispose();
  pending.resolve(right);
  await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
  expect(left.close).toHaveBeenCalledOnce();
  expect(right.close).toHaveBeenCalledOnce();
  expect(sink.getSample).not.toHaveBeenCalled();
  expect(sink.samples).not.toHaveBeenCalled();
});

it('releases accepted sparse samples and propagates a subsequent decoder failure', async () => {
  const left = frame(1.967);
  const failure = new Error('decoder stopped');
  const sink = {
    getSample: vi.fn(async () => left),
    samples: vi.fn(async function* () {
      yield frame(4);
    }),
    samplesAtTimestamps: vi.fn(async function* () {
      yield left;
      throw failure;
    }),
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal, 1000, {
    batch: true,
  });
  await expect(owner.load(plan)).rejects.toBe(failure);
  expect(left.close).toHaveBeenCalledOnce();
  expect(sink.getSample).not.toHaveBeenCalled();
  expect(sink.samples).not.toHaveBeenCalled();
  owner.dispose();
  expect(left.close).toHaveBeenCalledOnce();
});

it('refuses empty or excluded intervals and releases partially acquired frames', async () => {
  const bad = frame(2);
  const sink = {
    getSample: vi.fn(async (_time: number) => bad),
    async *samples() {
      yield frame(4);
    },
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal);
  expect(await owner.load(plan)).toBeNull();
  expect(sink.getSample.mock.calls[0]![0]).toBeLessThan(2);
  expect(bad.close).toHaveBeenCalledOnce();
  owner.dispose();
  expect(isReviewTransitionFrame(NaN, plan.left)).toBe(false);
  expect(isReviewTransitionFrame(4, plan.right)).toBe(true);
  expect(isReviewTransitionFrame(6, plan.right)).toBe(false);
});

it('closes a late decoder result after disposal instead of publishing obsolete frames', async () => {
  let resolve!: (value: ReviewTransitionSample) => void;
  const decoded = new Promise<ReviewTransitionSample>((done) => {
    resolve = done;
  });
  const late = frame(1);
  const owner = createReviewTransitionFrames(
    {
      getSample: () => decoded,
      async *samples() {
        yield frame(4);
      },
    },
    new AbortController().signal
  );
  const loading = owner.load(plan);
  owner.dispose();
  resolve(late);
  await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
  expect(late.close).toHaveBeenCalledOnce();
});

it('uses permitted endpoints instead of painting a stale frame from the removed interval', () => {
  const calls: { time: number; alpha: number }[] = [];
  const context = {
    globalAlpha: 1,
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const raster = (timestamp: number) => ({
    ...frame(timestamp),
    draw: vi.fn(() => {
      calls.push({ time: timestamp, alpha: context.globalAlpha });
    }),
  });
  const left = raster(1.9),
    right = raster(4.1),
    excluded = raster(3);
  paintReviewCutTransition(
    context,
    { width: 10, height: 10 },
    reviewCutTransitionAt(2, [plan])!,
    { left, right },
    excluded
  );
  expect(excluded.draw).not.toHaveBeenCalled();
  expect(calls).toEqual([
    { time: 1.9, alpha: 1 },
    { time: 4.1, alpha: 0.5 },
  ]);
  expect(context.restore).toHaveBeenCalledOnce();
  calls.length = 0;
  paintReviewCutTransition(
    context,
    { width: 10, height: 10 },
    reviewCutTransitionAt(2, [{ ...plan, type: 'fade-black' }])!,
    { left, right },
    excluded
  );
  expect(calls).toEqual([{ time: 4.1, alpha: 1 }]);
  expect(context.globalAlpha).toBe(1);
});

it('releases the left sample when the right interval is empty or decoding fails', async () => {
  const left = frame(1.9);
  const owner = createReviewTransitionFrames(
    {
      getSample: async () => left,
      async *samples() {
        yield* [];
      },
    },
    new AbortController().signal
  );
  expect(await owner.load(plan)).toBeNull();
  expect(left.close).toHaveBeenCalledOnce();
  owner.dispose();
  const second = frame(1.9);
  const failed = createReviewTransitionFrames(
    {
      getSample: async () => second,
      async *samples() {
        yield await Promise.reject(new Error('decoder failed'));
      },
    },
    new AbortController().signal
  );
  await expect(failed.load(plan)).rejects.toThrow('decoder failed');
  expect(second.close).toHaveBeenCalledOnce();
  failed.dispose();
});

it('recovers the last retained VFR frame when packet lookup rounds onto the excluded boundary', async () => {
  const excluded = frame(2),
    earlier = frame(0.7),
    last = frame(1.83),
    right = frame(4.12);
  const owner = createReviewTransitionFrames(
    {
      getSample: async () => excluded,
      async *samples(start) {
        if (start === 0) {
          yield earlier;
          yield last;
        } else yield right;
      },
    },
    new AbortController().signal
  );
  expect(await owner.load(plan)).toEqual({ left: last, right });
  expect(excluded.close).toHaveBeenCalledOnce();
  expect(earlier.close).toHaveBeenCalledOnce();
  expect(last.close).not.toHaveBeenCalled();
  owner.dispose();
  expect(last.close).toHaveBeenCalledOnce();
  expect(right.close).toHaveBeenCalledOnce();
});

it.each([1_000, 90_000, 1_000_000])(
  'requests a retained endpoint tick without scanning its range at %s ticks per second',
  async (resolution) => {
    const excluded = frame(2),
      last = frame(1.83),
      right = frame(4.12);
    const samples = vi.fn(async function* (start: number) {
      yield start === 0 ? last : right;
    });
    const owner = createReviewTransitionFrames(
      {
        getSample: async (time) =>
          Math.round(time * resolution) / resolution >= 2 ? excluded : last,
        samples,
      },
      new AbortController().signal,
      resolution
    );
    expect(await owner.load(plan)).toEqual({ left: last, right });
    expect(samples.mock.calls).toEqual([[4, 6]]);
    expect(excluded.close).not.toHaveBeenCalled();
    owner.dispose();
    expect(last.close).toHaveBeenCalledOnce();
    expect(right.close).toHaveBeenCalledOnce();
  }
);

it('releases a cached pair when another cut takes ownership and rejects aborted acquisition', async () => {
  const first = [frame(1.9), frame(4)];
  const second = [frame(5.9), frame(8)];
  const controller = new AbortController();
  const owner = createReviewTransitionFrames(
    {
      getSample: async (time) => (time < 3 ? first[0]! : second[0]!),
      async *samples(start) {
        yield start < 5 ? first[1]! : second[1]!;
      },
    },
    controller.signal
  );
  await owner.load(plan);
  await owner.load({
    ...plan,
    id: 'second',
    left: { start: 4, end: 6 },
    right: { start: 8, end: 10 },
  });
  for (const sample of first) expect(sample.close).toHaveBeenCalledOnce();
  for (const sample of second) expect(sample.close).not.toHaveBeenCalled();
  controller.abort();
  await expect(owner.load(plan)).rejects.toMatchObject({ name: 'AbortError' });
  for (const sample of second) expect(sample.close).toHaveBeenCalledOnce();
  owner.dispose();
  for (const sample of [...first, ...second]) expect(sample.close).toHaveBeenCalledOnce();
});

it('keeps the admitted moving side undimmed for final scene blackout without borrowing the other side', () => {
  const fills: number[] = [];
  const context = {
    globalAlpha: 1,
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: () => fills.push(context.globalAlpha),
  } as unknown as CanvasRenderingContext2D;
  const left = frame(1.9),
    right = frame(4),
    moving = frame(1.75);
  const fade = { ...plan, type: 'fade-black' as const };
  paintReviewCutTransition(
    context,
    { width: 10, height: 10 },
    reviewCutTransitionAt(1.75, [fade])!,
    { left, right },
    moving
  );
  expect(moving.draw).toHaveBeenCalledOnce();
  expect(left.draw).not.toHaveBeenCalled();
  expect(right.draw).not.toHaveBeenCalled();
  expect(fills).toEqual([1]);
  fills.length = 0;
  paintReviewCutTransition(
    context,
    { width: 10, height: 10 },
    reviewCutTransitionAt(2.25, [fade])!,
    { left, right },
    frame(4.25)
  );
  expect(fills).toEqual([1]);
});

it('blacks out full output coordinates once, leaving dissolve untouched', () => {
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D;
  const size = { width: 1280, height: 800 };
  paintReviewCutBlackout(context, size, reviewCutTransitionAt(1.75, [plan]));
  expect(context.fillRect).not.toHaveBeenCalled();
  for (const [time, alpha] of [
    [1.75, 0.5],
    [2, 1],
    [2.25, 0.5],
  ]) {
    paintReviewCutBlackout(
      context,
      size,
      reviewCutTransitionAt(time!, [{ ...plan, type: 'fade-black' }])
    );
    expect(context.globalAlpha).toBe(alpha);
    expect(context.setTransform).toHaveBeenLastCalledWith(1, 0, 0, 1, 0, 0);
    expect(context.fillRect).toHaveBeenLastCalledWith(0, 0, 1280, 800);
  }
  expect(context.restore).toHaveBeenCalledTimes(3);
  expect(context.fillStyle).toBe('#000000');
  paintReviewCutBlackout(
    context,
    size,
    reviewCutTransitionAt(2, [{ ...plan, type: 'fade-black', color: '#abcdef' }])
  );
  expect(context.fillStyle).toBe('#abcdef');
});

it('retains decoded allocation metadata on the same bounded endpoint samples', async () => {
  const left = { ...frame(1.9), allocationSize: () => 1234 };
  const right = { ...frame(4.1), allocationSize: () => 5678 };
  const owner = createReviewTransitionFrames(
    {
      getSample: async () => left,
      async *samples() {
        yield right;
      },
    },
    new AbortController().signal
  );
  const loaded = await owner.load(plan);
  expect(loaded?.left.allocationSize?.()).toBe(1234);
  expect(loaded?.right.allocationSize?.()).toBe(5678);
  owner.dispose();
  expect(left.close).toHaveBeenCalledOnce();
  expect(right.close).toHaveBeenCalledOnce();
});

it('holds independent seam clocks in fragment exports and rejects a moving frame from the cut', () => {
  const endpoints = { left: frame(1.9), right: frame(4) };
  const blend = reviewCutTransitionAt(2.1, [plan])!;
  const sides = reviewCutTransitionSides(blend, endpoints, frame(3), 12.1, 10);
  expect(sides[0].sample).toBe(endpoints.left);
  expect(sides[0].resultTime).toBeLessThan(12);
  expect(sides[0].resultTime).toBeCloseTo(12, 12);
  expect(sides[1]).toEqual({ sample: endpoints.right, resultTime: 12.1 });
});

it('restores the dissolve compositor context and leaves source lifetime with the caller', () => {
  const target = {
    save: vi.fn(),
    restore: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const canvas = { width: 640, height: 360 } as HTMLCanvasElement;
  const scratch = { canvas, context: target };
  const draw = vi.fn();
  paintReviewCutDissolve(target, scratch, 0.5, draw, canvas);
  expect(draw.mock.calls.map((call) => call[2])).toEqual([0, 1]);
  expect(target.drawImage).toHaveBeenCalledWith(canvas, 0, 0);
  expect(target.restore).toHaveBeenCalledOnce();
  vi.mocked(target.drawImage).mockImplementationOnce(() => {
    throw new Error('paint failed');
  });
  expect(() => paintReviewCutDissolve(target, scratch, 0.5, draw, canvas)).toThrow('paint failed');
  expect(target.restore).toHaveBeenCalledTimes(2);
});

it('decodes both adjoining freeze frames and keeps each decorated side on the result clock', async () => {
  const [heldPlan] = planReviewCutTransitions(10, [
    {
      id: 'cut',
      kind: 'cut',
      start: 4,
      end: 6,
      requestedStart: 4,
      requestedEnd: 6,
      transition: { type: 'dissolve', before: 0.5, after: 0.5 },
    },
    ...[4, 6].map((at) => ({
      id: `hold-${at}`,
      kind: 'freeze' as const,
      start: at,
      end: at,
      requestedStart: at,
      requestedEnd: at,
      duration: 1,
      frameTime: at - 0.04,
      frameDuration: 0.04,
    })),
  ]);
  const left = frame(3.96),
    right = frame(5.96);
  const sink = {
    getSample: vi.fn(async (time: number) => (time === 3.96 ? left : right)),
    async *samples() {
      yield frame(6.04);
    },
  };
  const owner = createReviewTransitionFrames(sink, new AbortController().signal);
  try {
    const endpoints = await owner.load(heldPlan!);
    expect(endpoints).toEqual({ left, right });
    expect(sink.getSample.mock.calls).toEqual([[3.96], [5.96]]);
    for (const time of [heldPlan!.seam - 0.25, heldPlan!.seam + 0.25]) {
      const blend = reviewCutTransitionAt(time, [heldPlan!])!;
      const sides = reviewCutTransitionSides(blend, endpoints!, frame(6.04), time);
      expect(sides.map((side) => side.sample)).toEqual([left, right]);
      expect(sides[blend.beforeSeam ? 0 : 1].resultTime).toBe(time);
    }
  } finally {
    owner.dispose();
  }
  expect(left.close).toHaveBeenCalledOnce();
  expect(right.close).toHaveBeenCalledOnce();
});

it('keeps each CUT transition side on its authored visual phase', () => {
  const original = buildReviewTimeMap(6, []);
  const edits = [
    { id: 'cut', kind: 'cut' as const, start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
  ];
  const map = buildReviewTimeMap(6, edits);
  const range = { start: 1, end: 5, timeDomain: 'result' as const };
  const motion: CursorMotion = {
    ...range,
    id: 'cursor',
    enabled: true,
    shape: 'arrow',
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'linear',
    points: [
      { id: 'a', at: 0, x: 0, y: 0 },
      { id: 'b', at: 1, x: 1, y: 1 },
    ],
  };
  const motions = projectReviewCursorMotions([anchorReviewVisual(motion, original)], map);
  const focus = projectReviewFocus(
    [
      anchorReviewVisual(
        {
          ...createQuickEditZoomRegion({ id: 'focus', at: 1, duration: 4 }),
          ...range,
        },
        original
      ),
    ],
    map
  );
  const annotation = projectReviewAnnotationEffect(anchorReviewVisual(range, original), map);
  expect(focus.map((slice) => [slice.start, slice.end, slice.phaseClock?.offset])).toEqual([
    [1, 2, 0],
    [2, 3, 3],
  ]);
  const blend = reviewCutTransitionAt(1.75, [plan])!;
  const sides = reviewCutTransitionSides(
    blend,
    { left: frame(1.9), right: frame(4) },
    frame(1.75),
    1.75
  );
  expect(sides.map((side) => side.sample.timestamp)).toEqual([1.75, 4]);
  for (const [index, side] of sides.entries()) {
    const expected = index === 0 ? 0.1875 : 0.75;
    expect(evaluateCursorMotion(motions, side.sample.timestamp, side.resultTime)?.x).toBeCloseTo(
      expected,
      8
    );
    expect(
      sampleReviewAnnotationEffect(annotation, range.end - range.start, side.resultTime)?.progress
    ).toBeCloseTo(expected, 8);
  }
});

it('projects canonical transition endpoint result times with resultOffset and rejects non-finite inputs', () => {
  const endpoints = { left: frame(1.9), right: frame(4) };
  const before = reviewCutTransitionAt(1.75, [plan])!;
  const after = reviewCutTransitionAt(2.1, [plan])!;
  const beforeTimes = reviewCutTransitionResultTimes(before, 11.75, 10);
  const afterTimes = reviewCutTransitionResultTimes(after, 12.1, 10);
  expect(beforeTimes).toEqual(
    reviewCutTransitionSides(before, endpoints, frame(1.75), 11.75, 10).map(
      (side) => side.resultTime
    )
  );
  expect(afterTimes).toEqual(
    reviewCutTransitionSides(after, endpoints, frame(4.1), 12.1, 10).map((side) => side.resultTime)
  );
  expect(afterTimes![0]).toBeLessThan(12);
  expect(afterTimes![0]).toBeCloseTo(12, 12);
  expect(afterTimes![1]).toBe(12.1);
  const fade = reviewCutTransitionAt(2.1, [{ ...plan, type: 'fade-black' }])!;
  expect(reviewCutTransitionResultTimes(fade, 12.1, 10)).toEqual([12.1]);
  expect(reviewCutTransitionResultTimes(after, Number.NaN, 0)).toBeNull();
  expect(reviewCutTransitionResultTimes(after, 2.1, Infinity)).toBeNull();
  expect(
    reviewCutTransitionResultTimes({ ...after, plan: { ...plan, seam: 0 } }, 0.1, 0)
  ).toBeNull();
});

it('declares only the fixed annotation samples of an upcoming physical cut', () => {
  const pending = upcomingReviewCutAnnotationInputs([plan], 0.6, 1)!;
  expect(planReviewCutAnnotationSamples([plan])).toEqual(pending.samples);
  expect(pending.cut).toBe(plan);
  const before = reviewCutTransitionAt(1.75, [plan])!;
  const after = reviewCutTransitionAt(2.1, [plan])!;
  expect(pending.samples).toEqual([
    { time: reviewCutTransitionResultTimes(before, 1.75)![1], firstUse: 2 - plan.before },
    { time: reviewCutTransitionResultTimes(after, 2.1)![0], firstUse: 2 },
  ]);
  expect(upcomingReviewCutAnnotationInputs([plan], 2.1, 1)).toEqual(pending);
  expect(upcomingReviewCutAnnotationInputs([plan], 0.4, 1)).toBeUndefined();
  expect(upcomingReviewCutAnnotationInputs([plan], 2.5, 1)).toBeUndefined();
  expect(upcomingReviewCutAnnotationInputs([{ ...plan, after: 0 }], 1, 1)?.samples).toEqual(
    pending.samples.slice(0, 1)
  );
  expect(upcomingReviewCutAnnotationInputs([{ ...plan, before: 0 }], 1, 1)?.samples).toEqual(
    pending.samples.slice(1)
  );
  expect(
    upcomingReviewCutAnnotationInputs(
      [
        { ...plan, sourceSplit: 2 },
        { ...plan, type: 'fade-black' },
        { ...plan, scope: 'video' },
      ],
      1,
      1
    )
  ).toBeUndefined();
});

it('uses the decoded frame covering a standalone split and keeps other layers on the live clock', async () => {
  const standalone = { ...plan, sourceSplit: 2, right: { start: 2, end: 6 } };
  const covering = { timestamp: 1.98, draw: vi.fn(), close: vi.fn() };
  const sink = {
    getSample: vi.fn(async () => ({ ...covering, close: vi.fn() })),
    samples: vi.fn(async function* () {
      yield covering;
    }),
  };
  const provider = createReviewTransitionFrames(sink, new AbortController().signal);
  const frames = await provider.load(standalone);
  expect(sink.getSample.mock.calls).toHaveLength(2);
  expect(sink.samples).not.toHaveBeenCalled();
  expect(frames?.right.timestamp).toBe(1.98);
  const blend = reviewCutTransitionAt(2.01, [standalone])!;
  expect(reviewCutTransitionResultTimes(blend, 2.01)).toEqual([2.01, 2.01]);
  expect(reviewCutTransitionSides(blend, frames!, covering, 2.01)).toMatchObject([
    { resultTime: 2.01 },
    { sample: covering, resultTime: 2.01 },
  ]);
  provider.dispose();
});

it.each(['before', 'after'] as const)(
  'uses only admitted endpoint frames when the fragment is %s the split',
  async (side) => {
    const earlier = { timestamp: 1.3, draw: vi.fn(), close: vi.fn() };
    const later = { timestamp: 1.6, draw: vi.fn(), close: vi.fn() };
    const excluded = { timestamp: 1.2, draw: vi.fn(), close: vi.fn() };
    const sink = {
      getSample: vi.fn(async () => ({ ...excluded })),
      samples: async function* () {
        yield { ...excluded };
        yield { ...earlier };
        yield { ...later };
      },
    };
    const provider = createReviewTransitionFrames(sink, new AbortController().signal);
    const split = side === 'before' ? 1.75 : 1.25;
    const frames = await provider.load({
      ...plan,
      sourceSplit: 2,
      left: { start: 1.25, end: split },
      right: { start: split, end: 1.75 },
    });
    expect(frames?.left.timestamp).toBe(earlier.timestamp);
    expect(frames?.right.timestamp).toBe(side === 'before' ? later.timestamp : earlier.timestamp);
    expect(excluded.close).toHaveBeenCalled();
    provider.dispose();
  }
);

it.each([
  {
    firstCutStart: 0,
    firstCutEnd: 4,
    lastCutStart: 8,
    lastCutEnd: 10,
    start: 1,
    split: 2,
    end: 4,
    held: 3.98,
    fragment: { start: 1.5, end: 2.01 },
  },
  {
    firstCutStart: 2,
    firstCutEnd: 4,
    lastCutStart: 4,
    lastCutEnd: 10,
    start: 4,
    split: 7,
    end: 10,
    held: 3,
    fragment: { start: 2.5, end: 3.5 },
  },
])('pins both endpoints when the only retained splice side is the hold at $held', async (shape) => {
  const edits: ReviewEdit[] = [
    {
      id: 'first-cut',
      kind: 'cut',
      start: shape.firstCutStart,
      end: shape.firstCutEnd,
      requestedStart: shape.firstCutStart,
      requestedEnd: shape.firstCutEnd,
    },
    {
      id: 'last-cut',
      kind: 'cut',
      start: shape.lastCutStart,
      end: shape.lastCutEnd,
      requestedStart: shape.lastCutStart,
      requestedEnd: shape.lastCutEnd,
    },
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      frameTime: shape.held,
      frameDuration: 0.04,
      duration: 2,
    },
    {
      id: 'join',
      kind: 'transition',
      start: shape.start,
      split: shape.split,
      end: shape.end,
      requestedStart: shape.start,
      requestedEnd: shape.end,
      effect: { type: 'dissolve' },
    },
  ];
  const planned = planReviewCutTransitions(10, edits)[0]!;
  const fragment = createReviewFragment({
    duration: 10,
    boundaries: [],
    edits,
    snapToKeyframes: false,
    selection: { kind: 'range', start: 4, end: 4, result: shape.fragment },
  })!;
  const fragmentPlan = reviewCutTransitionAt(
    0.25,
    planReviewCutTransitions(10, fragment.edits, { edits, offset: fragment.result.start })
  )?.plan;
  expect(fragmentPlan).toMatchObject({
    id: planned.id,
    left: { frameTime: shape.held },
    right: { frameTime: shape.held },
  });
  const left = frame(shape.held);
  const right = frame(shape.held);
  const wrong = frame(shape.held + 0.015);
  const sink = {
    getSample: vi.fn(async (_time: number): Promise<ReviewTransitionSample | null> => null),
    async *samples() {
      yield wrong;
    },
  };
  sink.getSample
    .mockImplementationOnce(async (time) => (time === shape.held ? left : wrong))
    .mockImplementationOnce(async (time) => (time === shape.held ? right : wrong));
  const owner = createReviewTransitionFrames(sink, new AbortController().signal);
  try {
    expect(await owner.load(planned)).toEqual({ left, right });
    expect(await owner.load(fragmentPlan!)).toEqual({ left, right });
    expect(sink.getSample.mock.calls).toEqual([[shape.held], [shape.held]]);
  } finally {
    owner.dispose();
  }
  expect(left.close).toHaveBeenCalledOnce();
  expect(right.close).toHaveBeenCalledOnce();

  const neighboring = frame(shape.held + 0.015);
  sink.getSample.mockResolvedValueOnce(neighboring);
  const unavailable = createReviewTransitionFrames(sink, new AbortController().signal);
  try {
    expect(await unavailable.load(fragmentPlan!)).toBeNull();
    expect(neighboring.close).toHaveBeenCalledOnce();
  } finally {
    unavailable.dispose();
  }
});

it('admits the authorized hold PTS only during its visible interval in a mixed fragment', () => {
  const edits: ReviewEdit[] = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 3,
      end: 3,
      requestedStart: 3,
      requestedEnd: 3,
      frameTime: 2.98,
      frameDuration: 0.04,
      duration: 2,
    },
    {
      id: 'join',
      kind: 'transition',
      start: 2,
      split: 3,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
      effect: { type: 'dissolve' },
    },
  ];
  const fragment = createReviewFragment({
    duration: 6,
    boundaries: [],
    edits,
    snapToKeyframes: false,
    selection: { kind: 'range', start: 3, end: 3.5, result: { start: 3.5, end: 5.5 } },
  })!;
  const plans = planReviewCutTransitions(6, fragment.edits, {
    edits,
    offset: fragment.result.start,
  });
  const frames = { left: frame(2.98), right: frame(2.98) };
  const sampledHold = frame(2.98);
  const adjacent = frame(2.985);
  const endpoint = (at: number, moving: ReviewTransitionSample) => {
    const blend = reviewCutTransitionAt(at, plans)!;
    return reviewCutTransitionSides(blend, frames, moving, at, fragment.result.start)[
      blend.beforeSeam ? 0 : 1
    ].sample;
  };
  expect(endpoint(0.25, sampledHold)).toBe(sampledHold);
  expect(endpoint(0.25, adjacent)).toBe(frames.right);
  expect(endpoint(1.5, sampledHold)).toBe(frames.right);
  const retained = frame(3.1);
  expect(endpoint(1.55, retained)).toBe(retained);
});

it('interpolates transparent dissolve endpoints in premultiplied alpha while keeping opaque fast path', () => {
  type Pixel = [number, number, number, number];
  const surfaces = new WeakMap<HTMLCanvasElement, Pixel[]>();
  const parseHex = (color: string): Pixel => [
    parseInt(color.slice(1, 3), 16) / 255,
    parseInt(color.slice(3, 5), 16) / 255,
    parseInt(color.slice(5, 7), 16) / 255,
    1,
  ];
  const blendPixel = (dst: Pixel, src: Pixel, op: string, alpha: number): Pixel => {
    const sr = src[0] * alpha;
    const sg = src[1] * alpha;
    const sb = src[2] * alpha;
    const sa = src[3] * alpha;
    if (op === 'destination-in') return [dst[0] * sa, dst[1] * sa, dst[2] * sa, dst[3] * sa];
    if (op === 'lighter') {
      return [
        Math.min(1, dst[0] + sr),
        Math.min(1, dst[1] + sg),
        Math.min(1, dst[2] + sb),
        Math.min(1, dst[3] + sa),
      ];
    }
    const inv = 1 - sa;
    return [sr + dst[0] * inv, sg + dst[1] * inv, sb + dst[2] * inv, sa + dst[3] * inv];
  };
  const createSurface = (width: number) => {
    const pixels: Pixel[] = Array.from({ length: width }, () => [0, 0, 0, 0]);
    const canvas = { width, height: 1 } as unknown as HTMLCanvasElement;
    surfaces.set(canvas, pixels);
    const ops: string[] = [];
    const stack: { alpha: number; op: string; fill: string }[] = [];
    let state = { alpha: 1, op: 'source-over', fill: '#000000' };
    const context = {
      get globalAlpha() {
        return state.alpha;
      },
      set globalAlpha(value: number) {
        state.alpha = value;
      },
      get globalCompositeOperation() {
        return state.op;
      },
      set globalCompositeOperation(value: string) {
        state.op = value;
      },
      get fillStyle() {
        return state.fill;
      },
      set fillStyle(value: string) {
        state.fill = value;
      },
      save: () => stack.push({ ...state }),
      restore: () => {
        state = stack.pop() ?? state;
      },
      setTransform: vi.fn(),
      clearRect: (x: number, _y: number, w: number) => {
        for (let i = Math.max(0, x); i < Math.min(width, x + w); i++) pixels[i] = [0, 0, 0, 0];
      },
      fillRect: (x: number, _y: number, w: number) => {
        ops.push(state.op);
        const src = parseHex(state.fill);
        for (let i = Math.max(0, x); i < Math.min(width, x + w); i++) {
          pixels[i] = blendPixel(pixels[i]!, src, state.op, state.alpha);
        }
      },
      drawImage: (source: HTMLCanvasElement) => {
        ops.push(state.op);
        const srcPixels = surfaces.get(source)!;
        for (let i = 0; i < width; i++) {
          pixels[i] = blendPixel(pixels[i]!, srcPixels[i]!, state.op, state.alpha);
        }
      },
    } as unknown as CanvasRenderingContext2D;
    return { canvas, context, pixels, ops };
  };
  const paintSides = (ctx: CanvasRenderingContext2D, _canvas: HTMLCanvasElement, side: 0 | 1) => {
    ctx.clearRect(0, 0, 4, 1);
    if (side === 0) {
      // x=0 outgoing-only, x=1 overlap, x=2..3 transparent
      ctx.fillStyle = '#ff0000';
      ctx.fillRect(0, 0, 2, 1);
    } else {
      // x=0 transparent, x=1 overlap, x=2 incoming-only, x=3 transparent
      ctx.fillStyle = '#0000ff';
      ctx.fillRect(1, 0, 1, 1);
      ctx.fillStyle = '#00ff00';
      ctx.fillRect(2, 0, 1, 1);
    }
  };
  const overBackground = (fg: Pixel, bg: Pixel): Pixel => blendPixel(bg, fg, 'source-over', 1);
  const bg: Pixel = [20 / 255, 40 / 255, 80 / 255, 1];
  const expectPixel = (actual: Pixel, expected: Pixel) => {
    for (let c = 0; c < 4; c++) expect(actual[c]).toBeCloseTo(expected[c]!, 5);
  };

  for (const progress of [0, 0.5, 1] as const) {
    const target = createSurface(4);
    const scratch = createSurface(4);
    paintReviewCutDissolve(target.context, scratch, progress, paintSides, target.canvas, true);
    const outWeight = 1 - progress;
    const inWeight = progress;
    expectPixel(target.pixels[0]!, [outWeight, 0, 0, outWeight]);
    expectPixel(target.pixels[1]!, [outWeight, 0, inWeight, 1]);
    expectPixel(target.pixels[2]!, [0, inWeight, 0, inWeight]);
    expectPixel(target.pixels[3]!, [0, 0, 0, 0]);
    expectPixel(overBackground(target.pixels[0]!, bg), [
      outWeight + bg[0] * inWeight,
      bg[1] * inWeight,
      bg[2] * inWeight,
      1,
    ]);
    expectPixel(overBackground(target.pixels[2]!, bg), [
      bg[0] * outWeight,
      inWeight + bg[1] * outWeight,
      bg[2] * outWeight,
      1,
    ]);
  }

  // Ordinary opaque path omits destination-in/lighter and stays on source-over.
  const opaqueTarget = createSurface(4);
  const opaqueScratch = createSurface(4);
  paintReviewCutDissolve(opaqueTarget.context, opaqueScratch, 0.5, paintSides, opaqueTarget.canvas);
  expect(opaqueTarget.ops).not.toContain('destination-in');
  expect(opaqueTarget.ops).not.toContain('lighter');
  expect(opaqueTarget.ops).toContain('source-over');
});
