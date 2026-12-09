import { argsFixture, contextFixture, state } from './render-export.test-support';
import { afterEach, expect, it, vi } from 'vitest';
import { writeReviewFrames } from './render-export';

const frames = vi.hoisted(() => ({
  rows: [] as Array<[number, number]>,
  budgets: [] as unknown[],
  contexts: [] as unknown[],
  beforeAdd: null as null | ((time: number, duration: number) => Promise<void>),
  flush: vi.fn(),
  dispose: vi.fn(),
}));
const presentationMain = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./presentation-main', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./presentation-main')>();
  return {
    createReviewPresentationMain: (
      ...args: Parameters<typeof actual.createReviewPresentationMain>
    ) =>
      presentationMain.open.getMockImplementation()
        ? presentationMain.open(...args)
        : actual.createReviewPresentationMain(...args),
  };
});
afterEach(() => {
  presentationMain.open.mockReset();
  frames.beforeAdd = null;
});
vi.mock('../../features/video/project/export/adaptive-frames', () => ({
  createAdaptiveComparisonBudget: () => ({}),
  createAdaptiveFrameWriter: (...inputs: unknown[]) => {
    frames.contexts.push(inputs[0]);
    frames.budgets.push(inputs[3]);
    return {
      add: async (time: number, duration: number) => {
        if (frames.beforeAdd) await frames.beforeAdd(time, duration);
        frames.rows.push([time, duration]);
      },
      flush: frames.flush,
      dispose: frames.dispose,
    };
  },
}));

it('keeps rounded adjacent cut/speed windows contiguous, clips the tail and flushes each window', async () => {
  frames.rows = [];
  frames.budgets = [];
  frames.flush.mockReset();
  frames.dispose.mockReset();
  const args = argsFixture();
  args.index.duration = 0.419;
  args.edits = [
    {
      id: 'speed',
      kind: 'speed',
      start: 0.137,
      end: 0.217,
      requestedStart: 0.137,
      requestedEnd: 0.217,
      rate: 2,
      audio: 'mute',
    },
    {
      id: 'cut',
      kind: 'cut',
      start: 0.301,
      end: 0.339,
      requestedStart: 0.301,
      requestedEnd: 0.339,
    },
  ];
  await writeReviewFrames({
    ...args,
    renderSettings: { quality: 'HIGH', frameRate: 60, frameRateMode: 'adaptive' },
  });
  expect(frames.rows[0]![0]).toBe(0);
  for (let i = 1; i < frames.rows.length; i++)
    expect(frames.rows[i]![0]).toBe(frames.rows[i - 1]![0] + frames.rows[i - 1]![1]);
  const last = frames.rows.at(-1)!;
  expect(last[0] + last[1]).toBe(341_000);
  expect(frames.rows.every(([, duration]) => duration > 0 && duration <= 16667)).toBe(true);
  expect(frames.budgets).toHaveLength(4);
  expect(frames.budgets[0]).toBeDefined();
  expect(new Set(frames.budgets).size).toBe(1);
  expect(frames.flush).toHaveBeenCalledTimes(4);
  expect(frames.dispose).toHaveBeenCalledTimes(4);
  expect(state.encoded).toHaveLength(0);
});

it('disposes the pending adaptive writer when completion encoding fails', async () => {
  frames.dispose.mockReset();
  frames.flush.mockRejectedValueOnce(new Error('encoder failed'));
  await expect(
    writeReviewFrames({
      ...argsFixture(),
      renderSettings: { quality: 'HIGH', frameRate: 60, frameRateMode: 'adaptive' },
    })
  ).rejects.toThrow('encoder failed');
  expect(frames.dispose).toHaveBeenCalledOnce();
});

it('does not emit a tail which rounds to zero microseconds', async () => {
  frames.rows = [];
  const args = argsFixture();
  args.index.duration = 1 + 0.0000001;
  await writeReviewFrames({
    ...args,
    renderSettings: { quality: 'HIGH', frameRate: 60, frameRateMode: 'adaptive' },
  });
  expect(frames.rows.every(([, duration]) => duration > 0)).toBe(true);
  const last = frames.rows.at(-1)!;
  expect(last[0] + last[1]).toBe(1_000_000);
});

it('keeps adaptive frame-rate exports on the canvas2d context path without requesting gpu-surface', async () => {
  frames.rows = [];
  frames.contexts = [];
  const context = contextFixture();
  const release = vi.fn();
  const main = {
    renderAtTime: vi.fn(
      async (
        _time: number,
        _signal?: AbortSignal,
        _options?: { output?: 'canvas2d' | 'gpu-surface' }
      ) => ({
        canvas: { width: 320, height: 180 } as HTMLCanvasElement,
        context,
        release,
      })
    ),
    dispose: vi.fn(),
  };
  presentationMain.open.mockReset().mockResolvedValue(main);
  const args = argsFixture();
  args.index.duration = 4 / 60;
  await writeReviewFrames({
    ...args,
    renderSettings: { quality: 'HIGH', frameRate: 60, frameRateMode: 'adaptive' },
  });
  expect(presentationMain.open).toHaveBeenCalledOnce();
  expect(presentationMain.open).toHaveBeenCalledWith(
    expect.objectContaining({ renderer: 'gpu', preparedScene: true })
  );
  expect(
    main.renderAtTime.mock.calls.every(([, , options]) => options?.output !== 'gpu-surface')
  ).toBe(true);
  expect(frames.contexts).toEqual([context]);
  expect(release).toHaveBeenCalledTimes(4);
  expect(main.dispose).toHaveBeenCalledOnce();
});

it('fails fast if an adaptive export frame arrives without a 2D context', async () => {
  frames.rows = [];
  frames.contexts = [];
  const release = vi.fn();
  const main = {
    renderAtTime: vi.fn(async () => ({
      canvas: { width: 320, height: 180 } as HTMLCanvasElement,
      outputKind: 'gpu-surface' as const,
      release,
    })),
    dispose: vi.fn(),
  };
  presentationMain.open.mockReset().mockResolvedValue(main);
  await expect(
    writeReviewFrames({
      ...argsFixture(),
      renderSettings: { quality: 'HIGH', frameRate: 60, frameRateMode: 'adaptive' },
    })
  ).rejects.toThrow('Adaptive frame export requires a 2D canvas context.');
  expect(release).toHaveBeenCalledOnce();
  expect(main.dispose).toHaveBeenCalledOnce();
  expect(frames.rows).toEqual([]);
});

it('keeps adaptive frame-rate export strictly serial while frame encode is blocked', async () => {
  frames.rows = [];
  frames.contexts = [];
  const add0Entered = Promise.withResolvers<void>();
  const add0Gate = Promise.withResolvers<void>();
  const context = contextFixture();
  const release = vi.fn();
  const renderTimes: number[] = [];
  const main = {
    renderAtTime: vi.fn(async (time: number) => {
      renderTimes.push(time);
      return {
        canvas: { width: 320, height: 180 } as HTMLCanvasElement,
        context,
        release,
      };
    }),
    dispose: vi.fn(),
  };
  presentationMain.open.mockReset().mockResolvedValue(main);
  frames.beforeAdd = async (timeUs: number) => {
    if (timeUs === 0) {
      add0Entered.resolve();
      await add0Gate.promise;
    }
  };

  const args = argsFixture();
  args.index.duration = 4 / 60;
  let startedNextDuringAdd0 = false;
  try {
    const running = writeReviewFrames({
      ...args,
      renderSettings: { quality: 'HIGH', frameRate: 60, frameRateMode: 'adaptive' },
    });
    await add0Entered.promise;
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    startedNextDuringAdd0 = renderTimes.length > 1;
    add0Gate.resolve();
    await running;
  } finally {
    add0Gate.resolve();
  }

  const openInput = presentationMain.open.mock.calls[0]?.[0] as Record<string, unknown> & {
    maximumLeasedFrames?: 1 | 2;
  };
  expect(openInput.maximumLeasedFrames).not.toBe(2);
  expect(startedNextDuringAdd0).toBe(false);
  expect(renderTimes).toHaveLength(4);
  expect(release).toHaveBeenCalledTimes(4);
  expect(main.dispose).toHaveBeenCalledOnce();
});
