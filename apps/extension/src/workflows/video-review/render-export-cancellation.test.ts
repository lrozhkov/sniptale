import { afterEach, expect, it, vi } from 'vitest';
import { state, argsFixture } from './render-export.test-support';
import * as mediaOutput from './media-output';
import { writeReviewFrames } from './render-export';
import * as sampling from './export-source-sampling';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { ExportEnhancementError } from '../../features/video/composition/export-enhancement/enhancer';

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

it('cancels a pending encoder admission before waiting for its rejection', async () => {
  const args = argsFixture();
  const controller = new AbortController();
  const entered = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<void>();
  const createOutput = mediaOutput.createReviewMediaOutput;
  const cancel = vi.fn(async () => pending.reject(controller.signal.reason));
  const factory = vi
    .spyOn(mediaOutput, 'createReviewMediaOutput')
    .mockImplementationOnce((input) => {
      const tracks = createOutput(input);
      tracks.output.cancel = cancel;
      tracks.video.source.add = vi.fn(async () => {
        entered.resolve();
        await pending.promise;
      });
      return tracks;
    });
  const rendering = writeReviewFrames({ ...args, signal: controller.signal });
  const rejected = expect(rendering).rejects.toMatchObject({ name: 'AbortError' });
  try {
    await entered.promise;
    controller.abort();
    expect(cancel).toHaveBeenCalledOnce();
  } finally {
    pending.reject(controller.signal.reason);
    await rejected;
    factory.mockRestore();
  }
  expect(state.encoded).toHaveLength(0);
  for (const sample of state.drawn) expect(sample.close).toHaveBeenCalledOnce();
});

it('releases an output acquired while aborting before encoding starts', async () => {
  const args = argsFixture();
  const controller = new AbortController();
  const createOutput = mediaOutput.createReviewMediaOutput;
  const cancel = vi.fn(async () => undefined);
  const start = vi.fn(async () => undefined);
  const factory = vi
    .spyOn(mediaOutput, 'createReviewMediaOutput')
    .mockImplementationOnce((input) => {
      const tracks = createOutput(input);
      tracks.output.cancel = cancel;
      tracks.output.start = start;
      controller.abort();
      return tracks;
    });
  try {
    await expect(writeReviewFrames({ ...args, signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  } finally {
    factory.mockRestore();
  }
});

it('stops the selected algorithm on failure, drains its owner and never encodes a stale frame', async () => {
  const args = argsFixture();
  args.advanced.ui.mode = 'advanced';
  args.advanced.ui.tracks.zoom = true;
  args.advanced.zoom.enabled = true;
  args.advanced.zoom.regions = [createQuickEditZoomRegion({ id: 'source', at: 0, duration: 2 })];
  args.advanced.zoom.regions[0]!.enter.duration = 0;
  args.advanced.zoom.regions[0]!.exit.duration = 0;
  const error = new ExportEnhancementError('clark-x2', 'device-lost');
  const enhancer = {
    withEnhancedRegion: vi.fn(async () => {
      throw error;
    }),
    dispose: vi.fn(async () => undefined),
  };
  const factory = vi.spyOn(sampling, 'createReviewExportSampling').mockReturnValueOnce(enhancer);
  try {
    await expect(writeReviewFrames(args)).rejects.toMatchObject({ stage: 'compose', cause: error });
    expect(enhancer.withEnhancedRegion).toHaveBeenCalled();
    expect(enhancer.dispose).toHaveBeenCalledOnce();
    expect(state.encoded).toHaveLength(0);
    for (const sample of state.drawn) expect(sample.close).toHaveBeenCalledOnce();
  } finally {
    factory.mockRestore();
  }
});

it('releases an active direct gpu-surface lease before retiring on abort during videoOut.add', async () => {
  const args = argsFixture({ frameRate: 2 });
  const controller = new AbortController();
  const entered = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<void>();
  const events: string[] = [];
  let activeGpuLeases = 0;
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
          release: vi.fn(() => {
            activeGpuLeases--;
            events.push('release');
          }),
        };
      }
    ),
    dispose: vi.fn(() => {
      events.push('dispose');
    }),
  };
  presentationMain.open.mockReset().mockResolvedValue(main);
  const createOutput = mediaOutput.createReviewMediaOutput;
  const cancel = vi.fn(async () => pending.reject(controller.signal.reason));
  const factory = vi
    .spyOn(mediaOutput, 'createReviewMediaOutput')
    .mockImplementationOnce((input) => {
      const tracks = createOutput(input);
      tracks.output.cancel = cancel;
      tracks.video.source.add = vi.fn(async () => {
        entered.resolve();
        await pending.promise;
      });
      return tracks;
    });
  const rendering = writeReviewFrames({ ...args, signal: controller.signal });
  const rejected = expect(rendering).rejects.toMatchObject({ name: 'AbortError' });
  try {
    await entered.promise;
    expect(activeGpuLeases).toBeGreaterThanOrEqual(1);
    expect(activeGpuLeases).toBeLessThanOrEqual(3);
    controller.abort();
    expect(cancel).toHaveBeenCalledOnce();
  } finally {
    pending.reject(controller.signal.reason);
    await rejected;
    factory.mockRestore();
  }
  expect(presentationMain.open).toHaveBeenCalledWith(
    expect.objectContaining({ renderer: 'gpu', preparedScene: true })
  );
  const renderedCount = main.renderAtTime.mock.calls.length;
  expect(renderedCount).toBeGreaterThanOrEqual(1);
  expect(renderedCount).toBeLessThanOrEqual(3);
  expect(
    main.renderAtTime.mock.calls.every(([, , options]) => options?.output === 'gpu-surface')
  ).toBe(true);
  expect(activeGpuLeases).toBe(0);
  expect(events).toEqual([...Array(renderedCount).fill('release'), 'dispose']);
  expect(state.encoded).toHaveLength(0);
});

it('releases a direct gpu-surface lease and cancels output when videoOut.add rejects', async () => {
  const args = argsFixture({ frameRate: 2 });
  const events: string[] = [];
  let activeGpuLeases = 0;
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
          release: vi.fn(() => {
            activeGpuLeases--;
            events.push('release');
          }),
        };
      }
    ),
    dispose: vi.fn(() => {
      events.push('dispose');
    }),
  };
  presentationMain.open.mockReset().mockResolvedValue(main);
  const createOutput = mediaOutput.createReviewMediaOutput;
  const cancel = vi.fn(async () => undefined);
  const factory = vi
    .spyOn(mediaOutput, 'createReviewMediaOutput')
    .mockImplementationOnce((input) => {
      const tracks = createOutput(input);
      tracks.output.cancel = cancel;
      tracks.video.source.add = vi.fn(async () => {
        throw new Error('encoder-backpressure-failed');
      });
      return tracks;
    });
  try {
    await expect(writeReviewFrames(args)).rejects.toThrow('encoder-backpressure-failed');
  } finally {
    factory.mockRestore();
  }
  expect(presentationMain.open).toHaveBeenCalledWith(
    expect.objectContaining({ renderer: 'gpu', preparedScene: true })
  );
  const renderedCount = main.renderAtTime.mock.calls.length;
  expect(renderedCount).toBeGreaterThanOrEqual(1);
  expect(renderedCount).toBeLessThanOrEqual(3);
  expect(
    main.renderAtTime.mock.calls.every(([, , options]) => options?.output === 'gpu-surface')
  ).toBe(true);
  expect(activeGpuLeases).toBe(0);
  expect(events).toEqual([...Array(renderedCount).fill('release'), 'dispose']);
  expect(cancel).toHaveBeenCalledOnce();
  expect(state.encoded).toHaveLength(0);
});

it('releases all three overlapped leases once without unhandled rejections on external abort', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  const args = argsFixture({ frameRate: 2 });
  const controller = new AbortController();
  const encode0Entered = Promise.withResolvers<void>();
  const encode0Gate = Promise.withResolvers<'abort'>();
  const render1Gate = Promise.withResolvers<void>();
  const releases: ReturnType<typeof vi.fn>[] = [];
  const renderTimes: number[] = [];
  let activeLeases = 0;

  const main = {
    renderAtTime: vi.fn(async (time: number) => {
      renderTimes.push(time);
      if (time === 0.5) await render1Gate.promise;
      activeLeases += 1;
      const release = vi.fn(() => {
        activeLeases -= 1;
      });
      releases.push(release);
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

  const createOutput = mediaOutput.createReviewMediaOutput;
  const cancel = vi.fn(async () => {
    encode0Gate.resolve('abort');
  });
  const factory = vi
    .spyOn(mediaOutput, 'createReviewMediaOutput')
    .mockImplementationOnce((input) => {
      const tracks = createOutput(input);
      tracks.output.cancel = cancel;
      tracks.video.source.add = vi.fn(async () => {
        encode0Entered.resolve();
        await encode0Gate.promise;
        throw controller.signal.reason;
      });
      return tracks;
    });

  let overlapped = false;
  const rendering = writeReviewFrames({ ...args, signal: controller.signal });
  const rejected = expect(rendering).rejects.toMatchObject({ name: 'AbortError' });
  try {
    await encode0Entered.promise;
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    overlapped = renderTimes.includes(0.5);
    render1Gate.resolve();
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    controller.abort();
    await rejected;
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  } finally {
    render1Gate.resolve();
    encode0Gate.resolve('abort');
    factory.mockRestore();
    process.off('unhandledRejection', onUnhandled);
  }

  expect(overlapped).toBe(true);
  expect(renderTimes).toEqual([0, 0.5, 1]);
  expect(activeLeases).toBe(0);
  expect(releases).toHaveLength(3);
  expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
  expect(main.dispose).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
  expect(state.encoded).toHaveLength(0);
  expect(unhandled).toEqual([]);
});
