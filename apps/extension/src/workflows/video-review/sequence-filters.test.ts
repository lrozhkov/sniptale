import { afterEach, expect, it, vi } from 'vitest';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import * as gpu from '../../features/video/composition/canvas/gpu-preview';
import * as software from '../../features/video/composition/canvas/source-image-filter';
import { createSequenceFilters, filterRaster } from './sequence-filters';
import {
  createPreviewRenderResources,
  PreviewRenderResourceError,
} from './preview-render-resources';

afterEach(() => {
  vi.restoreAllMocks();
});

function setup() {
  const logical = { width: 3840, height: 2160 };
  const raster = filterRaster(logical, { width: 832, height: 468 }, 1.5);
  const release = vi.fn();
  const bytes = vi.fn(() => ({ release }));
  const filters = createSequenceFilters({ bytes, canvas: vi.fn() });
  const controller = new AbortController();
  const frame = { close: vi.fn() } as unknown as VideoFrame;
  const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
  const request = {
    stack: {
      version: 1 as const,
      filters: [
        createSourceImageFilter('sharpen', 'sharp'),
        createSourceImageFilter('grain', 'noise'),
      ],
    },
    logical,
    raster,
    projectTime: 4,
    signal: controller.signal,
    source: {
      sourceWidth: logical.width,
      sourceHeight: logical.height,
      toVideoFrame: () => frame,
      draw: vi.fn(),
    },
  };
  const render = vi.fn<gpu.GpuPreviewRenderer['render']>().mockResolvedValue(bitmap);
  const dispose = vi.fn();
  const open = vi
    .spyOn(gpu, 'createGpuPreviewRenderer')
    .mockResolvedValue({ allocatedBytes: 0, render, dispose });
  const fallback = vi
    .spyOn(software, 'acquireSourceImageFilterCanvas')
    .mockReturnValue({ canvas: {} as HTMLCanvasElement, release: vi.fn() });
  return {
    filters,
    request,
    controller,
    frame,
    bitmap,
    release,
    bytes,
    render,
    dispose,
    open,
    fallback,
  };
}

it('opens one filter device on demand and disposes it if the session closes before it arrives', async () => {
  const f = setup();
  const prepareSourcePrepass = vi.fn(async () => {});
  const gate = Promise.withResolvers<void>();
  f.open.mockReturnValueOnce(
    gate.promise.then(() => ({
      allocatedBytes: 0,
      prepareSourcePrepass,
      render: f.render,
      dispose: f.dispose,
    }))
  );
  const pending = f.filters.prepareDevice(f.controller.signal);
  expect(f.open).toHaveBeenCalledOnce();
  expect(f.render).not.toHaveBeenCalled();
  f.filters.dispose();
  gate.resolve();
  await pending;
  expect(f.dispose).toHaveBeenCalledOnce();
  expect(prepareSourcePrepass).not.toHaveBeenCalled();
});

it('keeps idle filter preparation optional and retries a refused program during real work', async () => {
  const f = setup();
  const prepareSourcePrepass = vi.fn(async () => {
    throw new Error('Compilation refused');
  });
  f.open.mockResolvedValue({
    allocatedBytes: 0,
    render: f.render,
    dispose: f.dispose,
    prepareSourcePrepass,
  });
  await f.filters.prepareDevice();
  expect(prepareSourcePrepass).not.toHaveBeenCalled();
  await f.filters.prepareDevice(f.controller.signal);
  expect(prepareSourcePrepass).toHaveBeenCalledExactlyOnceWith(f.controller.signal);
  expect(f.render).not.toHaveBeenCalled();
  const result = await f.filters.acquire(f.request, true);
  expect(f.open).toHaveBeenCalledOnce();
  expect(f.render).toHaveBeenCalledOnce();
  expect(f.fallback).not.toHaveBeenCalled();
  result.release();
  f.filters.dispose();
});

it('keeps logical sampling and bounds the decorated playback pass at the requested density', async () => {
  const f = setup();
  const { logical, raster, stack, projectTime } = f.request;
  expect(raster).toEqual({ width: 1248, height: 702 });
  expect(filterRaster(logical, logical, 2)).toEqual(logical);
  await f.filters.prepareDevice();
  const result = await f.filters.acquire(f.request, true);
  expect(f.open).toHaveBeenCalledOnce();
  expect(f.render).toHaveBeenCalledWith(
    expect.objectContaining({
      logical,
      output: raster,
      sourceRasterPixelLimit: raster.width * raster.height,
      layers: [
        expect.objectContaining({ source: f.frame, imageFilters: { stack, logical, projectTime } }),
      ],
    })
  );
  expect(f.frame.close).toHaveBeenCalledOnce();
  expect(f.bytes).toHaveBeenCalledWith('sequence-filter-image', raster.width * raster.height * 4);
  expect(f.fallback).not.toHaveBeenCalled();
  expect(f.release).not.toHaveBeenCalled();
  result.release();
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  expect(f.release).toHaveBeenCalledOnce();
  f.filters.dispose();
});

it('protects busy GPU work and keeps the transferred bitmap charged until release', async () => {
  const f = setup();
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<ImageBitmap>();
  const image = f.request.raster.width * f.request.raster.height * 4;
  const pool = createPreviewRenderResources({
    maximumManagedBytes: image + 100,
    maximumCanvases: 1,
  });
  const filters = createSequenceFilters(pool);
  f.open.mockImplementation(async (options) => {
    const gpuBytes = options!.reserve!(100);
    return {
      allocatedBytes: 100,
      dispose: () => gpuBytes.release(),
      render() {
        started.resolve();
        return gate.promise;
      },
    };
  });
  const pending = filters.acquire(f.request, true);
  await started.promise;
  const borrow = () => pool.bytes('mask', 101);
  expect(filters.releaseIdle()).toBe(false);
  expect(borrow).toThrow(PreviewRenderResourceError);
  expect(pool.counters.managedBytes).toBe(image + 100);
  gate.resolve(f.bitmap);
  const result = await pending;
  expect(filters.releaseIdle()).toBe(true);
  expect(filters.releaseIdle()).toBe(false);
  expect(borrow).toThrow(PreviewRenderResourceError);
  expect(pool.counters.managedBytes).toBe(image);
  expect(f.bitmap.close).not.toHaveBeenCalled();
  result.release();
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  borrow().release();
  expect(pool.counters.managedBytes).toBe(0);
  filters.dispose();
  pool.dispose();
});

it('closes a cancelled bitmap after GPU completion and never borrows a queued stale frame', async () => {
  const f = setup();
  const gate = Promise.withResolvers<ImageBitmap>();
  const started = Promise.withResolvers<void>();
  f.render.mockImplementationOnce(() => {
    started.resolve();
    return gate.promise;
  });
  const first = f.filters.acquire(f.request, true);
  await started.promise;
  const second = f.filters.acquire(f.request, true);
  f.controller.abort();
  expect(f.frame.close).not.toHaveBeenCalled();
  gate.resolve(f.bitmap);
  await Promise.all(
    [first, second].map((task) => expect(task).rejects.toMatchObject({ name: 'AbortError' }))
  );
  expect(f.render).toHaveBeenCalledOnce();
  expect(f.frame.close).toHaveBeenCalledOnce();
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  expect(f.release).toHaveBeenCalledOnce();
  expect(f.fallback).not.toHaveBeenCalled();
  f.filters.dispose();
});

it('keeps just the idle paused sample charged and protects a borrowed filter result', async () => {
  const f = setup();
  const filter = vi.fn();
  const request = {
    ...f.request,
    sampleIdentity: {},
    observation: { filter, measure: vi.fn() },
    stack: { version: 1 as const, filters: [createSourceImageFilter('monochrome', 'a')] },
  };
  (await f.filters.acquire(request, true)).release();
  expect(f.bitmap.close).not.toHaveBeenCalled();
  expect(f.release).not.toHaveBeenCalled();
  const borrowed = await f.filters.acquire(
    { ...request, stack: structuredClone(request.stack), projectTime: 5 },
    true
  );
  expect(borrowed.canvas).toBe(f.bitmap);
  expect(f.render).toHaveBeenCalledOnce();
  expect(filter.mock.calls).toEqual([
    ['gpu', request.raster],
    ['shared', request.raster],
  ]);
  expect(f.filters.releaseIdle()).toBe(false);
  borrowed.release();
  expect(f.filters.releaseIdle()).toBe(true);
  expect(f.filters.releaseIdle()).toBe(false);
  f.filters.dispose();
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  expect(f.release).toHaveBeenCalledOnce();
});

it('invalidates paused pixels for decoder, orientation, filter, size and grain changes', async () => {
  const f = setup();
  const stack = { version: 1 as const, filters: [createSourceImageFilter('monochrome', 'a')] };
  const request = { ...f.request, sampleIdentity: {}, stack };
  const oriented = {
    ...request,
    source: { ...request.source, orientation: { rotation: 90 as const, flip: false } },
  };
  const filtered = {
    ...oriented,
    stack: { version: 1 as const, filters: [createSourceImageFilter('sepia', 'b')] },
  };
  const logical = { ...filtered, logical: { width: 1920, height: 1080 } };
  const raster = { ...logical, raster: { width: 320, height: 180 } };
  const noisy = { ...raster, stack: f.request.stack };
  const inputs = [
    { ...request, sampleIdentity: {} },
    request,
    oriented,
    filtered,
    logical,
    raster,
    noisy,
    { ...noisy, projectTime: 5 },
  ];
  for (const input of inputs) (await f.filters.acquire(input, false)).release();
  expect(f.fallback).toHaveBeenCalledTimes(inputs.length);
  expect(f.fallback).toHaveBeenLastCalledWith(
    expect.objectContaining({ logical: logical.logical, raster: raster.raster, projectTime: 5 })
  );
  expect(f.filters.releaseIdle()).toBe(false);
  f.filters.dispose();
});

it('does not repopulate the paused cache when the last draw retires after cancellation', async () => {
  const f = setup();
  const request = {
    ...f.request,
    sampleIdentity: {},
    stack: { version: 1 as const, filters: [createSourceImageFilter('monochrome', 'a')] },
  };
  const borrowed = await f.filters.acquire(request, true);
  f.controller.abort();
  f.filters.clearPaused();
  expect(f.bitmap.close).not.toHaveBeenCalled();
  borrowed.release();
  expect(f.filters.releaseIdle()).toBe(false);
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  expect(f.release).toHaveBeenCalledOnce();
  f.filters.dispose();
});

it('uses the same stack on device loss and admits a fresh GPU on retry', async () => {
  const f = setup();
  f.render.mockRejectedValueOnce(new gpu.GpuPreviewDeviceError());
  (await f.filters.acquire(f.request, true)).release();
  expect(f.fallback).toHaveBeenCalledWith(
    expect.objectContaining({
      logical: f.request.logical,
      raster: f.request.raster,
      projectTime: 4,
      stack: f.request.stack,
    })
  );
  expect(f.dispose).toHaveBeenCalledOnce();
  expect(f.release).toHaveBeenCalledOnce();
  (await f.filters.acquire(f.request, true)).release();
  expect(f.open).toHaveBeenCalledTimes(2);
  expect(f.render).toHaveBeenCalledTimes(2);
  expect(f.fallback).toHaveBeenCalledOnce();
  f.filters.dispose();
});

it('keeps validation failures visible and releases the input and result capacity', async () => {
  const f = setup();
  f.render.mockRejectedValueOnce(Error('invalid filter'));
  await expect(f.filters.acquire(f.request, true)).rejects.toThrow('invalid filter');
  expect(f.fallback).not.toHaveBeenCalled();
  expect(f.frame.close).toHaveBeenCalledOnce();
  expect(f.release).toHaveBeenCalledOnce();
  f.filters.dispose();
});

it('retains authored filters after an allocation refusal without opening GPU for software mode', async () => {
  const f = setup();
  const filter = vi.fn();
  const request = { ...f.request, observation: { filter, measure: vi.fn() } };
  (await f.filters.acquire(request, false)).release();
  expect(f.open).not.toHaveBeenCalled();
  f.bytes.mockImplementationOnce(() => {
    throw new PreviewRenderResourceError();
  });
  (await f.filters.acquire(request, true)).release();
  expect(f.render).not.toHaveBeenCalled();
  expect(f.fallback).toHaveBeenCalledTimes(2);
  expect(filter.mock.calls).toEqual([
    ['software', request.raster],
    ['budgetFallback', request.raster],
  ]);
  f.filters.dispose();
});
