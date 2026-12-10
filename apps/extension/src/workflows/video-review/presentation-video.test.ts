import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createNewWorkspacePresentationSettings } from '../../features/video/review/advanced/presentation';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { renderPresentationVideo } from './presentation-video';

const samples = vi.hoisted(
  () =>
    [] as {
      timestamp: number;
      duration: number;
      source: unknown;
      close: ReturnType<typeof vi.fn>;
    }[]
);
const faults = vi.hoisted(() => ({ sample: false, clone: false }));
vi.mock('mediabunny', () => ({
  VideoSample: class {
    timestamp: number;
    duration: number;
    close = vi.fn(() => {
      if (typeof VideoFrame !== 'undefined' && this.source instanceof VideoFrame)
        this.source.close();
    });
    constructor(
      readonly source: unknown,
      options: { timestamp: number; duration: number }
    ) {
      if (faults.sample) throw new Error('Sample construction failed');
      this.timestamp = options.timestamp;
      this.duration = options.duration;
      samples.push(this);
    }
  },
}));

const nativeFrames: NativeFrame[] = [];
class NativeFrame {
  readonly pixels: Uint8Array;
  close = vi.fn();
  constructor(source: { pixels: Uint8Array }) {
    this.pixels = source.pixels.slice();
    nativeFrames.push(this);
  }
  async copyTo(target: Uint8Array) {
    target.set(this.pixels);
  }
  clone() {
    if (faults.clone) throw new Error('Clone failed');
    return new NativeFrame(this);
  }
}
beforeEach(() => {
  nativeFrames.length = 0;
  faults.sample = faults.clone = false;
  vi.stubGlobal('VideoFrame', NativeFrame);
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup() {
  samples.length = 0;
  const settings = createNewWorkspacePresentationSettings();
  const planned = planReviewPresentationSequence({
    settings,
    mainDuration: 0.105,
    fragmentOffset: 4,
    includeBookends: true,
    rate: { numerator: 30, denominator: 1 },
  });
  if (!planned.ok) throw new Error('Expected plan.');
  const controller = new AbortController();
  const releases: Mock<() => void>[] = [];
  const render = vi.fn<
    (candidate?: { tick: number }) => Promise<{
      canvas: HTMLCanvasElement;
      context: CanvasRenderingContext2D;
      release: Mock<() => void>;
    }>
  >(async () => {
    const release = vi.fn<() => void>();
    releases.push(release);
    return { canvas: {} as HTMLCanvasElement, context: {} as CanvasRenderingContext2D, release };
  });
  return {
    args: {
      plan: planned.plan,
      renderer: { render },
      output: { add: vi.fn<(sample: { timestamp: number }) => Promise<void>>(async () => {}) },
      signal: controller.signal,
    },
    controller,
    releases,
    render,
  };
}

describe('presentation video draining', () => {
  it('preserves the global microsecond lattice and partial final duration', async () => {
    const { args, releases } = setup();
    expect(await renderPresentationVideo(args)).toBe(4);
    expect(samples.map((sample) => [sample.timestamp, sample.duration])).toEqual([
      [0, 0.033333],
      [0.033333, 0.033334],
      [0.066667, 0.033333],
      [0.1, 0.005],
    ]);
    expect(samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
  });
  it('probes a sparse interval on the original clock', async () => {
    const { args, render } = setup();
    expect(await renderPresentationVideo({ ...args, windows: [{ start: 0.09, end: 0.105 }] })).toBe(
      1
    );
    expect(samples[0]?.timestamp).toBe(0.1);
    expect(render).toHaveBeenCalledWith(expect.objectContaining({ tick: 3, timestampUs: 100000 }));
  });
  it('releases the current sample and composition when the output fails', async () => {
    const { args, releases, render } = setup();
    args.output.add.mockRejectedValueOnce(new Error('writer failed'));
    await expect(renderPresentationVideo(args)).rejects.toThrow('writer failed');
    expect(render).toHaveBeenCalledTimes(1);
    expect(samples[0]?.close).toHaveBeenCalledOnce();
    expect(releases[0]).toHaveBeenCalledOnce();
  });
  it('releases a late frame without submitting it after cancellation', async () => {
    const { args, controller, releases, render } = setup();
    const original = render.getMockImplementation()!;
    render.mockImplementationOnce(async () => {
      const frame = await original();
      controller.abort();
      return frame;
    });
    await expect(renderPresentationVideo(args)).rejects.toMatchObject({ name: 'AbortError' });
    expect(args.output.add).not.toHaveBeenCalled();
    expect(releases[0]).toHaveBeenCalledOnce();
  });
});

function adaptiveSetup(duration = 0.105) {
  const state = setup();
  const planned = planReviewPresentationSequence({
    settings: createNewWorkspacePresentationSettings(),
    mainDuration: duration,
    fragmentOffset: 4,
    includeBookends: true,
    rate: { numerator: 30, denominator: 1 },
  });
  if (!planned.ok) throw new Error('Expected plan');
  state.args.plan = planned.plan;
  const canvas = { width: 1, height: 1, pixels: new Uint8Array([10, 20, 30, 255]) };
  const context = { canvas } as unknown as CanvasRenderingContext2D;
  state.render.mockImplementation(async () => {
    const release = vi.fn<() => void>();
    state.releases.push(release);
    return { canvas: canvas as unknown as HTMLCanvasElement, context, release };
  });
  return { ...state, args: { ...state.args, adaptive: true }, canvas, context };
}
function assertReleased(releases: Mock<() => void>[]) {
  expect(nativeFrames.length).toBeGreaterThan(0);
  expect(nativeFrames.every((frame) => frame.close.mock.calls.length === 1)).toBe(true);
  expect(samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
}

it('coalesces static pixels while preserving endpoints and final partial duration', async () => {
  const { args, releases } = adaptiveSetup();
  expect(await renderPresentationVideo(args)).toBe(3);
  expect(samples.map(({ timestamp, duration }) => [timestamp, duration])).toEqual([
    [0, 0.033333],
    [0.033333, 0.066667],
    [0.1, 0.005],
  ]);
  expect(samples.every((sample) => sample.source instanceof NativeFrame)).toBe(true);
  assertReleased(releases);
});

it('retains a changed final-composition pixel rather than hiding it through adaptive merging', async () => {
  const { args, render, canvas, releases } = adaptiveSetup();
  const original = render.getMockImplementation()!;
  let calls = 0;
  render.mockImplementation(async () => {
    const frame = await original();
    canvas.pixels[0] = calls++ === 2 ? 99 : 10;
    return frame;
  });
  expect(await renderPresentationVideo(args)).toBe(4);
  expect(samples.map((sample) => (sample.source as NativeFrame).pixels[0])).toEqual([
    10, 10, 99, 10,
  ]);
  assertReleased(releases);
});

it('flushes a borrowed adaptive owner before switching composition contexts', async () => {
  const { args, render, releases } = adaptiveSetup();
  const original = render.getMockImplementation()!;
  let calls = 0;
  render.mockImplementation(async () => {
    const frame = await original();
    if (calls++ < 2) return frame;
    const canvas = { width: 1, height: 1, pixels: new Uint8Array([40, 50, 60, 255]) };
    return {
      ...frame,
      canvas: canvas as unknown as HTMLCanvasElement,
      context: { canvas } as unknown as CanvasRenderingContext2D,
    };
  });
  expect(await renderPresentationVideo(args)).toBe(4);
  expect(samples.map((sample) => (sample.source as NativeFrame).pixels[0])).toEqual([
    10, 10, 40, 40,
  ]);
  assertReleased(releases);
});

it('never bridges a sparse-window gap even when retained pixels match', async () => {
  const { args, releases } = adaptiveSetup(0.305);
  expect(
    await renderPresentationVideo({
      ...args,
      windows: [
        { start: 0.03, end: 0.07 },
        { start: 0.16, end: 0.2 },
      ],
    })
  ).toBe(2);
  expect(samples.map(({ timestamp, duration }) => [timestamp, duration])).toEqual([
    [0.033333, 0.066667],
    [0.166667, 0.033333],
  ]);
  assertReleased(releases);
});

it.each(['sample', 'clone', 'output'] as const)(
  'closes original, cloned and composition leases after %s failure',
  async (failure) => {
    const { args, releases } = adaptiveSetup();
    if (failure === 'sample') faults.sample = true;
    else if (failure === 'clone') faults.clone = true;
    else args.output.add.mockRejectedValueOnce(new Error('Output failed'));
    await expect(renderPresentationVideo(args)).rejects.toThrow();
    assertReleased(releases);
  }
);

it('releases the retained native frame when cancellation interrupts the next composition', async () => {
  const { args, controller, render, releases } = adaptiveSetup(0.205);
  const original = render.getMockImplementation()!;
  let calls = 0;
  render.mockImplementation(async () => {
    const frame = await original();
    if (++calls === 3) controller.abort();
    return frame;
  });
  await expect(renderPresentationVideo(args)).rejects.toMatchObject({ name: 'AbortError' });
  expect(args.output.add).toHaveBeenCalledOnce();
  assertReleased(releases);
});

it('closes both adaptive references when output cancels during backpressure', async () => {
  const { args, controller, releases } = adaptiveSetup();
  args.output.add.mockImplementation(async () => {
    controller.abort();
  });
  await expect(renderPresentationVideo(args)).rejects.toMatchObject({ name: 'AbortError' });
  assertReleased(releases);
});

it('does no work for empty windows and reports progress on the full sequence clock', async () => {
  const { args, render } = setup();
  expect(await renderPresentationVideo({ ...args, windows: [] })).toBe(0);
  expect(render).not.toHaveBeenCalled();
  const onProgress = vi.fn();
  await renderPresentationVideo({ ...args, windows: [{ start: 0.03, end: 0.07 }], onProgress });
  expect(onProgress.mock.calls.flat()).toEqual([66667 / 105000, 100000 / 105000]);
});

it('releases the newly acquired composition when flushing the previous context fails', async () => {
  const { args, render, releases } = adaptiveSetup();
  const original = render.getMockImplementation()!;
  let calls = 0;
  render.mockImplementation(async () => {
    const frame = await original();
    if (++calls < 3) return frame;
    const canvas = { width: 1, height: 1, pixels: new Uint8Array([40, 50, 60, 255]) };
    return {
      ...frame,
      canvas: canvas as unknown as HTMLCanvasElement,
      context: { canvas } as unknown as CanvasRenderingContext2D,
    };
  });
  args.output.add.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Flush failed'));
  await expect(renderPresentationVideo(args)).rejects.toThrow('Flush failed');
  expect(render).toHaveBeenCalledTimes(3);
  assertReleased(releases);
});

it('emits mixed gpu-surface and canvas2d frames in exact timing and retains leases through encode', async () => {
  const { args, releases } = setup();
  const canvases = [0, 1, 2, 3].map(
    (index) => ({ width: 320, height: 180, frameIndex: index }) as unknown as HTMLCanvasElement
  );
  let frameIndex = 0;
  const mixedRender = vi.fn(async () => {
    const index = frameIndex++;
    const release = vi.fn<() => void>();
    releases.push(release);
    if (index === 1 || index === 2) {
      return {
        canvas: canvases[index]!,
        outputKind: 'gpu-surface' as const,
        release,
      };
    }
    return {
      canvas: canvases[index]!,
      context: {} as CanvasRenderingContext2D,
      outputKind: 'canvas2d' as const,
      release,
    };
  });
  const enteredGpuEncode = Promise.withResolvers<void>();
  const finishGpuEncode = Promise.withResolvers<void>();
  let addIndex = 0;
  args.output.add.mockImplementation(async () => {
    if (addIndex++ === 1) {
      enteredGpuEncode.resolve();
      await finishGpuEncode.promise;
    }
  });

  const pending = renderPresentationVideo({
    ...args,
    renderer: { render: mixedRender } as unknown as typeof args.renderer,
  });
  await enteredGpuEncode.promise;
  // Direct gpu-surface lease and sample must stay alive while output.add is awaiting encode.
  expect(releases[0]).toHaveBeenCalledOnce();
  expect(releases[1]).not.toHaveBeenCalled();
  expect(samples[1]?.close).not.toHaveBeenCalled();
  expect(mixedRender).toHaveBeenCalledTimes(2);

  finishGpuEncode.resolve();
  expect(await pending).toBe(4);
  expect(samples.map((sample) => [sample.timestamp, sample.duration])).toEqual([
    [0, 0.033333],
    [0.033333, 0.033334],
    [0.066667, 0.033333],
    [0.1, 0.005],
  ]);
  expect(samples.map((sample) => sample.source)).toEqual(canvases);
  expect(samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
});

it('releases a direct gpu-surface lease and closes its sample when cancelled during pending encode', async () => {
  const { args, controller, releases } = setup();
  const gpuRender = vi.fn(async () => {
    const release = vi.fn<() => void>();
    releases.push(release);
    return {
      canvas: { width: 320, height: 180 } as HTMLCanvasElement,
      outputKind: 'gpu-surface' as const,
      release,
    };
  });
  const entered = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<void>();
  args.output.add.mockImplementationOnce(async () => {
    entered.resolve();
    await pending.promise;
  });

  const running = renderPresentationVideo({
    ...args,
    renderer: { render: gpuRender } as unknown as typeof args.renderer,
  });
  await entered.promise;
  controller.abort();
  expect(releases[0]).not.toHaveBeenCalled();
  expect(samples[0]?.close).not.toHaveBeenCalled();
  pending.resolve();
  await expect(running).rejects.toMatchObject({ name: 'AbortError' });
  expect(gpuRender).toHaveBeenCalledOnce();
  expect(samples[0]?.close).toHaveBeenCalledOnce();
  expect(releases[0]).toHaveBeenCalledOnce();
});

it('fails fast and releases the lease when adaptive presentation export lacks a 2D context', async () => {
  const { args, releases } = adaptiveSetup();
  const directGpuRender = vi.fn(async () => {
    const release = vi.fn<() => void>();
    releases.push(release);
    return {
      canvas: { width: 1, height: 1 } as HTMLCanvasElement,
      outputKind: 'gpu-surface' as const,
      release,
    };
  });
  await expect(
    renderPresentationVideo({
      ...args,
      renderer: { render: directGpuRender } as unknown as typeof args.renderer,
    })
  ).rejects.toThrow(/2D canvas context/i);
  expect(args.output.add).not.toHaveBeenCalled();
  expect(releases[0]).toHaveBeenCalledOnce();
});

async function flushPresentationMicrotasks(ticks = 8) {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve();
}

type PipelinePresentationVideoArgs = Parameters<typeof renderPresentationVideo>[0] & {
  overlap?: boolean;
  maximumInFlightCompose?: 1 | 2;
};

function runPresentationVideoPipeline(args: PipelinePresentationVideoArgs) {
  return renderPresentationVideo(args);
}

describe('bounded two-frame presentation video pipeline', () => {
  it('overlaps next presentation render during blocked output.add with at most two leases', async () => {
    const { args, releases } = setup();
    const add0Entered = Promise.withResolvers<void>();
    const add0Gate = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const renderTicks: number[] = [];
    const progress: number[] = [];
    const canvases = [0, 1, 2, 3].map(
      (index) => ({ width: 320, height: 180, frameIndex: index }) as unknown as HTMLCanvasElement
    );
    let activeLeases = 0;
    let peakLeases = 0;

    const mixedRender = vi.fn(async (candidate: { tick: number }) => {
      renderTicks.push(candidate.tick);
      if (candidate.tick === 1) await render1Gate.promise;
      activeLeases += 1;
      peakLeases = Math.max(peakLeases, activeLeases);
      const release = vi.fn(() => {
        activeLeases -= 1;
      });
      releases.push(release);
      if (candidate.tick === 1 || candidate.tick === 2) {
        return {
          canvas: canvases[candidate.tick]!,
          outputKind: 'gpu-surface' as const,
          release,
        };
      }
      return {
        canvas: canvases[candidate.tick]!,
        context: {} as CanvasRenderingContext2D,
        outputKind: 'canvas2d' as const,
        release,
      };
    });

    let addIndex = 0;
    args.output.add.mockImplementation(async () => {
      if (addIndex++ === 0) {
        add0Entered.resolve();
        await add0Gate.promise;
      }
    });

    const pending = runPresentationVideoPipeline({
      ...args,
      overlap: true,
      onProgress: (fraction) => progress.push(fraction),
      renderer: { render: mixedRender } as unknown as typeof args.renderer,
    });

    let startedTick1DuringAdd0 = false;
    let startedTick2BeforeRelease = false;
    let startedTick2AfterTick1Ready = false;
    let peakWhileBlocked = 0;
    try {
      await add0Entered.promise;
      await flushPresentationMicrotasks();
      startedTick1DuringAdd0 = renderTicks.includes(1);
      startedTick2BeforeRelease = renderTicks.includes(2);
      render1Gate.resolve();
      await flushPresentationMicrotasks();
      peakWhileBlocked = peakLeases;
      startedTick2AfterTick1Ready = renderTicks.includes(2);
    } finally {
      render1Gate.resolve();
      add0Gate.resolve();
    }

    expect(await pending).toBe(4);
    expect(startedTick1DuringAdd0).toBe(true);
    expect(startedTick2BeforeRelease).toBe(false);
    expect(startedTick2AfterTick1Ready).toBe(false);
    expect(peakWhileBlocked).toBe(2);
    expect(peakLeases).toBeLessThanOrEqual(2);
    expect(activeLeases).toBe(0);
    expect(samples.map((sample) => [sample.timestamp, sample.duration])).toEqual([
      [0, 0.033333],
      [0.033333, 0.033334],
      [0.066667, 0.033333],
      [0.1, 0.005],
    ]);
    expect(samples.map((sample) => sample.source)).toEqual(canvases);
    expect(samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
    expect(progress).toHaveLength(4);
    expect(progress.at(-1)).toBe(1);
  });

  it.each(['ready-lease', 'next-render-error'] as const)(
    'earliest output error wins over %s and releases leased frames once',
    async (nextOutcome) => {
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);
      const { args, releases } = setup();
      const add0Entered = Promise.withResolvers<void>();
      const add0Gate = Promise.withResolvers<'fail'>();
      const render1Gate = Promise.withResolvers<'ok' | 'fail'>();
      const renderTicks: number[] = [];
      let activeLeases = 0;

      const render = vi.fn(async (candidate: { tick: number }) => {
        renderTicks.push(candidate.tick);
        if (candidate.tick === 1) {
          const outcome = await render1Gate.promise;
          if (outcome === 'fail') throw new Error('presentation-render-1-failed');
        }
        activeLeases += 1;
        const release = vi.fn(() => {
          activeLeases -= 1;
        });
        releases.push(release);
        return {
          canvas: {} as HTMLCanvasElement,
          outputKind: 'gpu-surface' as const,
          release,
        };
      });

      args.output.add.mockImplementationOnce(async () => {
        add0Entered.resolve();
        await add0Gate.promise;
        throw new Error('presentation-audio-encode-0-failed');
      });

      const running = runPresentationVideoPipeline({
        ...args,
        overlap: true,
        renderer: { render } as unknown as typeof args.renderer,
      });

      let overlapped = false;
      try {
        await add0Entered.promise;
        await flushPresentationMicrotasks();
        overlapped = renderTicks.includes(1);
        render1Gate.resolve(nextOutcome === 'ready-lease' ? 'ok' : 'fail');
        await flushPresentationMicrotasks();
        add0Gate.resolve('fail');
        await expect(running).rejects.toThrow('presentation-audio-encode-0-failed');
        await flushPresentationMicrotasks();
      } finally {
        render1Gate.resolve('ok');
        add0Gate.resolve('fail');
        process.off('unhandledRejection', onUnhandled);
      }

      expect(overlapped).toBe(true);
      expect(activeLeases).toBe(0);
      expect(samples).toHaveLength(1);
      expect(samples[0]?.close).toHaveBeenCalledOnce();
      expect(releases).toHaveLength(nextOutcome === 'ready-lease' ? 2 : 1);
      expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
      expect(unhandled).toEqual([]);
    }
  );

  it('emits ready presentation frame before next render error surfaces without unhandled rejections', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const { args, releases } = setup();
    const add0Entered = Promise.withResolvers<void>();
    const add0Gate = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<'fail'>();
    const renderTicks: number[] = [];
    const emitted: number[] = [];

    const render = vi.fn(async (candidate: { tick: number }) => {
      renderTicks.push(candidate.tick);
      if (candidate.tick === 1) {
        await render1Gate.promise;
        throw new Error('presentation-next-render-failed');
      }
      const release = vi.fn<() => void>();
      releases.push(release);
      return {
        canvas: {} as HTMLCanvasElement,
        outputKind: 'gpu-surface' as const,
        release,
      };
    });

    args.output.add.mockImplementation(async (sample: { timestamp: number }) => {
      if (sample.timestamp === 0) {
        add0Entered.resolve();
        await add0Gate.promise;
      }
      emitted.push(sample.timestamp);
    });

    let settled = false;
    const running = runPresentationVideoPipeline({
      ...args,
      overlap: true,
      renderer: { render } as unknown as typeof args.renderer,
    });
    void running.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );

    let overlapped = false;
    let settledBeforeAdd0Finished = false;
    try {
      await add0Entered.promise;
      await flushPresentationMicrotasks();
      overlapped = renderTicks.includes(1);
      render1Gate.resolve('fail');
      await flushPresentationMicrotasks();
      settledBeforeAdd0Finished = settled;
      add0Gate.resolve();
      await expect(running).rejects.toThrow('presentation-next-render-failed');
      await flushPresentationMicrotasks();
    } finally {
      render1Gate.resolve('fail');
      add0Gate.resolve();
      process.off('unhandledRejection', onUnhandled);
    }

    expect(overlapped).toBe(true);
    expect(settledBeforeAdd0Finished).toBe(false);
    expect(emitted).toEqual([0]);
    expect(samples[0]?.close).toHaveBeenCalledOnce();
    expect(releases[0]).toHaveBeenCalledOnce();
    expect(unhandled).toEqual([]);
  });

  it('external abort during overlapped presentation encode releases both leases once', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const { args, controller, releases } = setup();
    const add0Entered = Promise.withResolvers<void>();
    const add0Gate = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const renderTicks: number[] = [];
    let activeLeases = 0;

    const render = vi.fn(async (candidate: { tick: number }) => {
      renderTicks.push(candidate.tick);
      if (candidate.tick === 1) await render1Gate.promise;
      activeLeases += 1;
      const release = vi.fn(() => {
        activeLeases -= 1;
      });
      releases.push(release);
      return {
        canvas: {} as HTMLCanvasElement,
        outputKind: 'gpu-surface' as const,
        release,
      };
    });

    args.output.add.mockImplementationOnce(async () => {
      add0Entered.resolve();
      await add0Gate.promise;
    });

    const running = runPresentationVideoPipeline({
      ...args,
      overlap: true,
      renderer: { render } as unknown as typeof args.renderer,
    });

    let overlapped = false;
    try {
      await add0Entered.promise;
      await flushPresentationMicrotasks();
      overlapped = renderTicks.includes(1);
      render1Gate.resolve();
      await flushPresentationMicrotasks();
      controller.abort();
      add0Gate.resolve();
      await expect(running).rejects.toMatchObject({ name: 'AbortError' });
      await flushPresentationMicrotasks();
    } finally {
      render1Gate.resolve();
      add0Gate.resolve();
      process.off('unhandledRejection', onUnhandled);
    }

    expect(overlapped).toBe(true);
    expect(activeLeases).toBe(0);
    expect(samples).toHaveLength(1);
    expect(samples[0]?.close).toHaveBeenCalledOnce();
    expect(releases).toHaveLength(2);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
    expect(unhandled).toEqual([]);
  });

  it('aborts overlapped future presentation render via child signal on current consumer rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const { args, releases } = setup();
    const add0Entered = Promise.withResolvers<void>();
    const add0Gate = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const encodeError = new Error('presentation-audio-encode-0-failed');
    const seenSignals: (AbortSignal | undefined)[] = [];
    let render1ObservedAbort: unknown = undefined;
    let activeLeases = 0;

    const render: Parameters<typeof renderPresentationVideo>[0]['renderer']['render'] = vi.fn(
      async (candidate, signal) => {
        seenSignals.push(signal);
        if (candidate.tick === 1) {
          signal?.addEventListener(
            'abort',
            () => {
              render1ObservedAbort = signal.reason;
            },
            { once: true }
          );
          await render1Gate.promise;
          signal?.throwIfAborted();
        }
        activeLeases += 1;
        const release = vi.fn(() => {
          activeLeases -= 1;
        });
        releases.push(release);
        return {
          canvas: {} as HTMLCanvasElement,
          outputKind: 'gpu-surface' as const,
          release,
        };
      }
    );

    args.output.add.mockImplementationOnce(async () => {
      add0Entered.resolve();
      await add0Gate.promise;
      throw encodeError;
    });

    const running = runPresentationVideoPipeline({
      ...args,
      overlap: true,
      renderer: { render },
    });

    let childAbortedBeforeFutureSettled = false;
    let lease0ReleasedDuringBlockedAdd = false;
    try {
      await add0Entered.promise;
      await flushPresentationMicrotasks();
      lease0ReleasedDuringBlockedAdd = (releases[0]?.mock.calls.length ?? 0) > 0;
      add0Gate.resolve();
      await flushPresentationMicrotasks();
      childAbortedBeforeFutureSettled =
        seenSignals[1]?.aborted === true && seenSignals[1]?.reason === encodeError;
      render1Gate.resolve();
      await expect(running).rejects.toBe(encodeError);
      await flushPresentationMicrotasks();
    } finally {
      add0Gate.resolve();
      render1Gate.resolve();
      process.off('unhandledRejection', onUnhandled);
    }

    expect(lease0ReleasedDuringBlockedAdd).toBe(false);
    expect(seenSignals[0]).toBeInstanceOf(AbortSignal);
    expect(seenSignals[1]).toBe(seenSignals[0]);
    expect(seenSignals[1]).not.toBe(args.signal);
    expect(args.signal.aborted).toBe(false);
    expect(childAbortedBeforeFutureSettled).toBe(true);
    expect(render1ObservedAbort).toBe(encodeError);
    expect(activeLeases).toBe(0);
    expect(samples).toHaveLength(1);
    expect(samples[0]?.close).toHaveBeenCalledOnce();
    expect(releases).toHaveLength(1);
    expect(releases[0]).toHaveBeenCalledOnce();
    expect(unhandled).toEqual([]);
  });

  it('keeps adaptive and sparse-window presentation draining strictly serial', async () => {
    const adaptive = adaptiveSetup();
    const adaptiveAddEntered = Promise.withResolvers<void>();
    const adaptiveAddGate = Promise.withResolvers<void>();
    const adaptiveRenderTicks: number[] = [];
    const originalAdaptiveRender = adaptive.render.getMockImplementation()!;
    adaptive.render.mockImplementation(async (candidate?: { tick: number }) => {
      if (candidate) adaptiveRenderTicks.push(candidate.tick);
      return originalAdaptiveRender(candidate);
    });
    adaptive.args.output.add.mockImplementationOnce(async () => {
      adaptiveAddEntered.resolve();
      await adaptiveAddGate.promise;
    });

    let adaptiveOverlapped = false;
    try {
      const running = runPresentationVideoPipeline({ ...adaptive.args, overlap: true });
      await adaptiveAddEntered.promise;
      await flushPresentationMicrotasks();
      // Tick 0 is an endpoint and flushes immediately; tick 1 must not start while tick 0 is encoding.
      adaptiveOverlapped = adaptiveRenderTicks.length > 1;
      adaptiveAddGate.resolve();
      await running;
    } finally {
      adaptiveAddGate.resolve();
    }
    expect(adaptiveOverlapped).toBe(false);
    assertReleased(adaptive.releases);

    const probe = setup();
    const probeAddEntered = Promise.withResolvers<void>();
    const probeAddGate = Promise.withResolvers<void>();
    const probeRenderTicks: number[] = [];
    const originalProbeRender = probe.render.getMockImplementation()!;
    probe.render.mockImplementation(async (candidate?: { tick: number }) => {
      if (candidate) probeRenderTicks.push(candidate.tick);
      return originalProbeRender(candidate);
    });
    probe.args.output.add.mockImplementationOnce(async () => {
      probeAddEntered.resolve();
      await probeAddGate.promise;
    });

    let probeOverlapped = false;
    try {
      const running = renderPresentationVideo({
        ...probe.args,
        windows: [{ start: 0, end: 0.105 }],
      });
      await probeAddEntered.promise;
      await flushPresentationMicrotasks();
      probeOverlapped = probeRenderTicks.length > 1;
      probeAddGate.resolve();
      await running;
    } finally {
      probeAddGate.resolve();
    }
    expect(probeOverlapped).toBe(false);
  });

  it('submits two presentation renders before first completes when maximumInFlightCompose is 2', async () => {
    const { args, releases } = setup();
    const render0Entered = Promise.withResolvers<void>();
    const render0Gate = Promise.withResolvers<void>();
    const render1Entered = Promise.withResolvers<void>();
    const render1Gate = Promise.withResolvers<void>();
    const add0Entered = Promise.withResolvers<void>();
    const add0Gate = Promise.withResolvers<void>();

    const renderTicks: number[] = [];
    let activeRenders = 0;
    let peakRenders = 0;
    let activeLeases = 0;
    let peakLeases = 0;
    const canvases = [0, 1, 2, 3].map(
      (index) => ({ width: 320, height: 180, frameIndex: index }) as unknown as HTMLCanvasElement
    );

    const parallelRender = vi.fn(async (candidate: { tick: number }) => {
      renderTicks.push(candidate.tick);
      activeRenders += 1;
      peakRenders = Math.max(peakRenders, activeRenders);
      try {
        if (candidate.tick === 0) {
          render0Entered.resolve();
          await render0Gate.promise;
        } else if (candidate.tick === 1) {
          render1Entered.resolve();
          await render1Gate.promise;
        }
      } finally {
        activeRenders -= 1;
      }
      activeLeases += 1;
      peakLeases = Math.max(peakLeases, activeLeases);
      const release = vi.fn(() => {
        activeLeases -= 1;
      });
      releases.push(release);
      return {
        canvas: canvases[candidate.tick]!,
        outputKind: 'gpu-surface' as const,
        release,
      };
    });

    let addIndex = 0;
    args.output.add.mockImplementation(async () => {
      if (addIndex++ === 0) {
        add0Entered.resolve();
        await add0Gate.promise;
      }
    });

    const running = runPresentationVideoPipeline({
      ...args,
      overlap: true,
      maximumInFlightCompose: 2,
      renderer: { render: parallelRender } as unknown as typeof args.renderer,
    });

    let bothSubmittedBefore0Done = false;
    let started3WhileBudgetFull = false;
    try {
      await render0Entered.promise;
      await Promise.race([render1Entered.promise, flushPresentationMicrotasks(32)]);
      bothSubmittedBefore0Done =
        renderTicks.includes(0) && renderTicks.includes(1) && peakRenders === 2;

      render0Gate.resolve();
      await add0Entered.promise;
      await flushPresentationMicrotasks(32);
      started3WhileBudgetFull = renderTicks.includes(3);
    } finally {
      render0Gate.resolve();
      render1Gate.resolve();
      add0Gate.resolve();
    }

    expect(await running).toBe(4);
    expect(bothSubmittedBefore0Done).toBe(true);
    expect(peakRenders).toBe(2);
    expect(started3WhileBudgetFull).toBe(false);
    expect(peakLeases).toBeLessThanOrEqual(3);
    expect(activeLeases).toBe(0);
    expect(samples.map((sample) => [sample.timestamp, sample.duration])).toEqual([
      [0, 0.033333],
      [0.033333, 0.033334],
      [0.066667, 0.033333],
      [0.1, 0.005],
    ]);
    expect(samples.map((sample) => sample.source)).toEqual(canvases);
    expect(samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
    expect(releases).toHaveLength(4);
    expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
  });
});
