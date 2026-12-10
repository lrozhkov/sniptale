import { state, contextFixture, argsFixture } from './render-export.test-support';
import { afterEach, expect, it, vi } from 'vitest';
import { writeReviewFrames } from './render-export';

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
afterEach(() => presentationMain.open.mockReset());

it('renders a read-only size probe without encoding audio or calling its output writer', async () => {
  const args = argsFixture({ frameRate: 30 });
  const add = vi.fn(async () => undefined);
  const before = state.configurations.length;
  const receipt = await writeReviewFrames({ ...args, frameProbe: { add } });
  expect(add).toHaveBeenCalledTimes(60);
  expect(args.writer.writeAt).not.toHaveBeenCalled();
  expect(state.configurations).toHaveLength(before);
  expect(receipt.audioPackets).toBe(0);
  for (const sample of state.drawn) expect(sample.close).toHaveBeenCalled();
});

it('uses preparedScene and gpu-surface output without 2D context for size estimation probes', async () => {
  const args = argsFixture({ frameRate: 2 });
  let activeGpuLeases = 0;
  const release = vi.fn(() => {
    activeGpuLeases--;
  });
  const main = {
    renderAtTime: vi.fn(
      async (
        _time: number,
        _signal?: AbortSignal,
        _options?: { output?: 'canvas2d' | 'gpu-surface' }
      ) => {
        activeGpuLeases++;
        return {
          canvas: { width: 320, height: 180 } as HTMLCanvasElement,
          outputKind: 'gpu-surface' as const,
          isRetiredProvider: () => false,
          retainedProviderBytes: () => 0,
          release,
        };
      }
    ),
    dispose: vi.fn(),
  };
  presentationMain.open.mockReset().mockResolvedValue(main);
  const probed: Array<[number, number, number, number]> = [];
  const add = vi.fn(async (sample: unknown) => {
    const item = sample as { timestamp: number; duration: number; width: number; height: number };
    probed.push([item.timestamp, item.duration, item.width, item.height]);
  });
  const before = state.configurations.length;
  const receipt = await writeReviewFrames({ ...args, frameProbe: { add } });
  expect(presentationMain.open).toHaveBeenCalledOnce();
  expect(presentationMain.open).toHaveBeenCalledWith(
    expect.objectContaining({ renderer: 'gpu', preparedScene: true })
  );
  expect(main.renderAtTime.mock.calls.map(([time, , options]) => [time, options])).toEqual([
    [0, { output: 'gpu-surface' }],
    [0.5, { output: 'gpu-surface' }],
    [1, { output: 'gpu-surface' }],
    [1.5, { output: 'gpu-surface' }],
  ]);
  expect(probed).toEqual([
    [0, 0.5, 320, 180],
    [0.5, 0.5, 320, 180],
    [1, 0.5, 320, 180],
    [1.5, 0.5, 320, 180],
  ]);
  expect(activeGpuLeases).toBe(0);
  expect(release).toHaveBeenCalledTimes(4);
  expect(main.dispose).toHaveBeenCalledOnce();
  expect(args.writer.writeAt).not.toHaveBeenCalled();
  expect(state.configurations).toHaveLength(before);
  expect(receipt.audioPackets).toBe(0);
  expect(receipt.videoPackets).toBe(4);
});

it('keeps size estimation probes on the canvas2d context path when detailEnhancement is enabled', async () => {
  const args = argsFixture({ frameRate: 2 });
  const release = vi.fn();
  const main = {
    renderAtTime: vi.fn(
      async (
        _time: number,
        _signal?: AbortSignal,
        _options?: { output?: 'canvas2d' | 'gpu-surface' }
      ) => ({
        canvas: { width: 320, height: 180 } as HTMLCanvasElement,
        context: contextFixture(),
        release,
      })
    ),
    dispose: vi.fn(),
  };
  presentationMain.open.mockReset().mockResolvedValue(main);
  const add = vi.fn(async () => undefined);
  const receipt = await writeReviewFrames({
    ...args,
    renderSettings: { quality: 'HIGH', frameRate: 0, detailEnhancement: 'bicubic-sharpen' },
    frameProbe: { add },
  });
  expect(presentationMain.open).toHaveBeenCalledOnce();
  const openInput = presentationMain.open.mock.calls[0]![0];
  expect(openInput.exportEnhancer).toBeDefined();
  expect(openInput.preparedScene).not.toBe(true);
  expect(
    main.renderAtTime.mock.calls.every(([, , options]) => options?.output !== 'gpu-surface')
  ).toBe(true);
  expect(add).toHaveBeenCalledTimes(4);
  expect(release).toHaveBeenCalledTimes(4);
  expect(main.dispose).toHaveBeenCalledOnce();
  expect(args.writer.writeAt).not.toHaveBeenCalled();
  expect(receipt.audioPackets).toBe(0);
});

it('keeps size estimation frameProbe strictly serial without overlapping next render', async () => {
  const args = argsFixture({ frameRate: 2 });
  const add0Entered = Promise.withResolvers<void>();
  const add0Gate = Promise.withResolvers<void>();
  const renderTimes: number[] = [];
  const release = vi.fn();
  const main = {
    renderAtTime: vi.fn(async (time: number) => {
      renderTimes.push(time);
      return {
        canvas: { width: 320, height: 180 } as HTMLCanvasElement,
        outputKind: 'gpu-surface' as const,
        isRetiredProvider: () => false,
        retainedProviderBytes: () => 0,
        release,
      };
    }),
    dispose: vi.fn(),
  };
  presentationMain.open.mockReset().mockResolvedValue(main);
  let addCalls = 0;
  const add = vi.fn(async () => {
    if (addCalls++ === 0) {
      add0Entered.resolve();
      await add0Gate.promise;
    }
  });

  let startedNextDuringProbe0 = false;
  try {
    const running = writeReviewFrames({ ...args, frameProbe: { add } });
    await add0Entered.promise;
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    startedNextDuringProbe0 = renderTimes.length > 1;
    add0Gate.resolve();
    const receipt = await running;
    expect(receipt.videoPackets).toBe(4);
  } finally {
    add0Gate.resolve();
  }

  const openInput = presentationMain.open.mock.calls[0]?.[0] as Record<string, unknown> & {
    maximumLeasedFrames?: 1 | 2;
  };
  expect(openInput.maximumLeasedFrames).not.toBe(2);
  expect(startedNextDuringProbe0).toBe(false);
  expect(renderTimes).toEqual([0, 0.5, 1, 1.5]);
  expect(release).toHaveBeenCalledTimes(4);
  expect(main.dispose).toHaveBeenCalledOnce();
});
