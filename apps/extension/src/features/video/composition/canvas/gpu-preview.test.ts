// @vitest-environment jsdom
import {
  createGlTransitionSelection,
  GL_TRANSITIONS,
  GL_TRANSITION_RESOURCES,
  resolveGlTransition,
} from '../../project/transition/gl-catalog';
import { createSourceImageFilter } from '../../../image-filters/contract';
import { SOURCE_IMAGE_FILTER_SHADER } from '../../../image-filters/shader';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createGpuPreviewRenderer,
  GpuPreviewDeviceError,
  GPU_PREVIEW_UNIFORM_BYTES,
  type GpuPreviewGroup,
  type GpuPreviewLayer,
  type GpuPreviewRenderer,
} from './gpu-preview';
import * as glTransition from './gl-transition';
import { deferred, graphics } from './gpu-preview.test-support';
import { gpuPreviewShader } from './gpu-preview-shaders';
import { buildSpotlightCoverageTable } from './gpu-preview-spotlight';
import type { GpuPreviewSpotlightDimSource } from './gpu-preview-types';

const owners: GpuPreviewRenderer[] = [];
afterEach(() => {
  owners.splice(0).forEach((owner) => owner.dispose());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function owner(args?: Parameters<typeof createGpuPreviewRenderer>[0]) {
  const renderer = await createGpuPreviewRenderer(args);
  if (!renderer) throw new Error('Expected a GPU renderer.');
  owners.push(renderer);
  return renderer;
}

function raster(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 18;
  return canvas;
}

function layer(source: GpuPreviewLayer['source'] = raster()): GpuPreviewLayer {
  return {
    source,
    rect: { x: 0, y: 0, width: 32, height: 18 },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  };
}

function request(
  layers: readonly GpuPreviewLayer[] = [layer()],
  signal = new AbortController().signal
) {
  return { output: { width: 64, height: 36 }, logical: { width: 64, height: 36 }, layers, signal };
}

function group(layers: readonly GpuPreviewLayer[]): GpuPreviewGroup {
  return {
    kind: 'group',
    output: { width: 64, height: 36 },
    logical: { width: 64, height: 36 },
    layers,
  };
}

it('draws the four border strips in one call and leaves ordinary layers on their triangle', async () => {
  const g = graphics();
  const renderer = await owner();
  const ink = layer();
  const bounds = { x: 2, y: 2, width: 52, height: 28 };
  await renderer.render(
    request([
      layer(),
      {
        ...ink,
        rect: bounds,
        border: {
          bounds,
          width: 2,
          radius: 3,
          start: 0,
          end: 1,
          style: 'dashed',
          dashOffset: 1,
          perimeter: 155,
          windowClip: { rect: bounds, radius: 0 },
        },
      },
    ])
  );
  expect(g.pass.draw).toHaveBeenNthCalledWith(1, 3);
  expect(g.pass.draw).toHaveBeenNthCalledWith(2, 24);
});

it('retains the prepared artwork binding through a move and imports each new video frame', async () => {
  const g = graphics();
  const renderer = await owner();
  const art = layer();
  const paint = (x: number, revision: number) => ({
    ...request([
      layer(new VideoFrame(raster())),
      { ...art, rect: { ...art.rect, x }, cache: { key: 'title', revision } },
    ]),
    retainDraws: true as const,
  });
  await renderer.render(paint(0, 1));
  await renderer.render(paint(0, 1));
  await renderer.render(paint(3, 1));
  await renderer.render(paint(3, 2));
  expect(g.device.importExternalTexture).toHaveBeenCalledTimes(4);
  expect(g.device.createBindGroup).toHaveBeenCalledTimes(6);
  expect(g.queue.writeBuffer).toHaveBeenCalledTimes(3);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(2);
  const changed = g.queue.writeBuffer.mock.calls.at(-1)?.[2] as Float32Array;
  expect(changed[16]).toBe(3);
  // A draw through the generic path can overwrite either uniform slot.
  await renderer.render(request([layer(), layer()]));
  g.queue.writeBuffer.mockClear();
  await renderer.render(paint(3, 2));
  expect(g.queue.writeBuffer).toHaveBeenCalledTimes(2);
});

it('notifies submission once after queue submit while the completion fence remains pending', async () => {
  const g = graphics();
  const fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValue(fence.promise);
  const renderer = await owner();
  const submitted = vi.fn();
  const pending = renderer.render({ ...request(), onSubmitted: submitted });
  try {
    await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
    expect(submitted).toHaveBeenCalledOnce();
    expect(g.queue.submit.mock.invocationCallOrder[0]!).toBeLessThan(
      submitted.mock.invocationCallOrder[0]!
    );
    expect(g.transfer).not.toHaveBeenCalled();
  } finally {
    fence.resolve(undefined);
    await pending;
  }
});

it('requests optional timestamps and completes pixels without waiting for their readback', async () => {
  const g = graphics();
  Object.assign(g.adapter, { features: new Set(['timestamp-query']) });
  const query = { destroy: vi.fn() };
  Object.assign(g.device, { createQuerySet: vi.fn(() => query) });
  const map = deferred<void>();
  const read = {
    destroy: vi.fn(),
    mapAsync: vi.fn(() => map.promise),
    getMappedRange: () => new BigUint64Array([1_000_000n, 10_000_000n]).buffer,
    unmap: vi.fn(),
  };
  const buffer = g.device.createBuffer.getMockImplementation()!;
  g.device.createBuffer.mockImplementation((descriptor?: GPUBufferDescriptor) =>
    descriptor?.usage === 0x9 ? read : buffer()
  );
  const createEncoder = g.device.createCommandEncoder.getMockImplementation()!;
  const resolve = vi.fn(),
    copy = vi.fn();
  g.device.createCommandEncoder.mockImplementation(() => ({
    ...createEncoder(),
    resolveQuerySet: resolve,
    copyBufferToBuffer: copy,
  }));
  const renderer = await owner({ measureGpuWork: true });
  expect(renderer.measuresGpuWork).toBe(true);
  expect(g.adapter.requestDevice).toHaveBeenCalledWith({ requiredFeatures: ['timestamp-query'] });
  const observe = vi.fn(),
    skipped = vi.fn();
  await renderer.render({ ...request(), onGpuWork: observe });
  expect(g.transfer).toHaveBeenCalledOnce();
  expect(read.mapAsync).toHaveBeenCalledOnce();
  expect(observe).not.toHaveBeenCalled();
  await renderer.render({ ...request(), onGpuWork: skipped });
  expect(g.transfer).toHaveBeenCalledTimes(2);
  expect(resolve).toHaveBeenCalledOnce();
  expect(copy).toHaveBeenCalledOnce();
  expect(skipped).toHaveBeenCalledExactlyOnceWith(undefined);
  map.resolve(undefined);
  await vi.waitFor(() => expect(observe).toHaveBeenCalledWith(9));
  await renderer.render(request());
  expect(resolve).toHaveBeenCalledOnce();
  renderer.dispose();
  expect(query.destroy).toHaveBeenCalledOnce();
  expect(read.destroy).toHaveBeenCalledOnce();
});

it('defers quality readback until after fence and validation without blocking publish or next frame', async () => {
  const g = graphics();
  Object.assign(g.adapter, { features: new Set(['timestamp-query']) });
  const query = { destroy: vi.fn() };
  Object.assign(g.device, { createQuerySet: vi.fn(() => query) });
  const map = deferred<void>();
  const read = {
    destroy: vi.fn(),
    mapAsync: vi.fn(() => map.promise),
    getMappedRange: () => new BigUint64Array([1_000_000n, 10_000_000n]).buffer,
    unmap: vi.fn(),
  };
  const buffer = g.device.createBuffer.getMockImplementation()!;
  g.device.createBuffer.mockImplementation((descriptor?: GPUBufferDescriptor) =>
    descriptor?.usage === 0x9 ? read : buffer()
  );
  const createEncoder = g.device.createCommandEncoder.getMockImplementation()!;
  g.device.createCommandEncoder.mockImplementation(() => ({
    ...createEncoder(),
    resolveQuerySet: vi.fn(),
    copyBufferToBuffer: vi.fn(),
  }));
  const fence = deferred<void>();
  const validation = deferred<{ message: string } | null>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  g.device.popErrorScope.mockReturnValueOnce(validation.promise);

  const renderer = await owner({ measureGpuWork: true });
  const observe = vi.fn();
  const pending = renderer.render({ ...request(), onGpuWork: observe });
  try {
    await vi.waitFor(() => {
      expect(g.queue.onSubmittedWorkDone).toHaveBeenCalledOnce();
      expect(g.device.popErrorScope).toHaveBeenCalledOnce();
    });
    expect(read.mapAsync).not.toHaveBeenCalled();
    expect(g.transfer).not.toHaveBeenCalled();

    fence.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(read.mapAsync).not.toHaveBeenCalled();
    expect(g.transfer).not.toHaveBeenCalled();

    validation.resolve(null);
    await pending;
    expect(g.transfer).toHaveBeenCalledOnce();
    expect(read.mapAsync).toHaveBeenCalledOnce();
    expect(observe).not.toHaveBeenCalled();

    const skipped = vi.fn();
    await renderer.render({ ...request(), onGpuWork: skipped });
    expect(g.transfer).toHaveBeenCalledTimes(2);
    expect(read.mapAsync).toHaveBeenCalledOnce();
    expect(skipped).toHaveBeenCalledExactlyOnceWith(undefined);

    map.resolve();
    await vi.waitFor(() => expect(observe).toHaveBeenCalledExactlyOnceWith(9));
  } finally {
    fence.resolve();
    validation.resolve(null);
    map.resolve();
    await pending.catch(() => {});
  }
});

it.each(['validation', 'fence'] as const)(
  'does not start adaptive quality readback when %s fails',
  async (failureKind) => {
    const g = graphics();
    Object.assign(g.adapter, { features: new Set(['timestamp-query']) });
    const query = { destroy: vi.fn() };
    Object.assign(g.device, { createQuerySet: vi.fn(() => query) });
    const map = deferred<void>();
    const read = {
      destroy: vi.fn(),
      mapAsync: vi.fn(() => map.promise),
      getMappedRange: () => new BigUint64Array([1_000_000n, 10_000_000n]).buffer,
      unmap: vi.fn(),
    };
    const buffer = g.device.createBuffer.getMockImplementation()!;
    g.device.createBuffer.mockImplementation((descriptor?: GPUBufferDescriptor) =>
      descriptor?.usage === 0x9 ? read : buffer()
    );
    const createEncoder = g.device.createCommandEncoder.getMockImplementation()!;
    g.device.createCommandEncoder.mockImplementation(() => ({
      ...createEncoder(),
      resolveQuerySet: vi.fn(),
      copyBufferToBuffer: vi.fn(),
    }));
    const fence = deferred<void>();
    const validation = deferred<{ message: string } | null>();
    g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
    g.device.popErrorScope.mockReturnValueOnce(validation.promise);

    const renderer = await owner({ measureGpuWork: true });
    const observe = vi.fn();
    const pending = renderer.render({ ...request(), onGpuWork: observe });
    try {
      await vi.waitFor(() => {
        expect(g.queue.onSubmittedWorkDone).toHaveBeenCalledOnce();
        expect(g.device.popErrorScope).toHaveBeenCalledOnce();
      });
      expect(read.mapAsync).not.toHaveBeenCalled();
      if (failureKind === 'validation') {
        fence.resolve();
        validation.resolve({ message: 'invalid pass' });
        await expect(pending).rejects.toThrow('invalid pass');
      } else {
        fence.reject(new Error('queue lost'));
        validation.resolve(null);
        await expect(pending).rejects.toThrow('GPU preview queue failed.');
      }
      expect(read.mapAsync).not.toHaveBeenCalled();
      expect(observe).not.toHaveBeenCalled();

      if (failureKind === 'validation') {
        const nextObserve = vi.fn();
        await renderer.render({ ...request(), onGpuWork: nextObserve });
        expect(read.mapAsync).toHaveBeenCalledOnce();
        map.resolve();
        await vi.waitFor(() => expect(nextObserve).toHaveBeenCalledExactlyOnceWith(9));
      }
    } finally {
      fence.resolve();
      validation.resolve(null);
      map.resolve();
      await pending.catch(() => {});
    }
  }
);

function timestampProbe() {
  const g = graphics();
  Object.assign(g.adapter, { features: new Set(['timestamp-query']) });
  const createQuerySet = vi.fn(() => ({ destroy: vi.fn() }));
  Object.assign(g.device, { createQuerySet });
  const diagnosticMap = deferred<void>();
  const qualityMap = deferred<void>();
  const read = {
    destroy: vi.fn(),
    mapAsync: vi
      .fn()
      .mockReturnValueOnce(diagnosticMap.promise)
      .mockReturnValueOnce(qualityMap.promise),
    getMappedRange: () => new BigUint64Array([1_000_000n, 10_000_000n]).buffer,
    unmap: vi.fn().mockImplementationOnce(() => {
      diagnosticMap.reject(new DOMException('Unmapped', 'AbortError'));
    }),
  };
  const createBuffer = g.device.createBuffer.getMockImplementation()!;
  g.device.createBuffer.mockImplementation((descriptor?: GPUBufferDescriptor) =>
    descriptor?.usage === 0x9 ? read : createBuffer()
  );
  const createEncoder = g.device.createCommandEncoder.getMockImplementation()!;
  const resolveQueries = vi.fn();
  g.device.createCommandEncoder.mockImplementation(() => ({
    ...createEncoder(),
    resolveQuerySet: resolveQueries,
    copyBufferToBuffer: vi.fn(),
  }));
  return { g, read, createQuerySet, resolveQueries, diagnosticMap, qualityMap };
}

it.each(['pending', 'failed'] as const)(
  'preserves a quality timestamp after a %s diagnostic readback in the same slot',
  async (previous) => {
    const { g, read, createQuerySet, resolveQueries, diagnosticMap, qualityMap } = timestampProbe();
    const renderer = await owner({ measureGpuWork: true });
    const diagnostic = vi.fn();
    const quality = vi.fn();
    const ordinary = { ...request(), onGpuWork: diagnostic, diagnosticGpuWork: true as const };
    try {
      const originalFence = deferred<void>();
      g.queue.onSubmittedWorkDone.mockReturnValueOnce(originalFence.promise);
      const pending = renderer.render(ordinary);
      try {
        await vi.waitFor(() => expect(g.queue.onSubmittedWorkDone).toHaveBeenCalledOnce());
        expect(read.mapAsync).not.toHaveBeenCalled();
      } finally {
        originalFence.resolve();
        await pending;
      }
      expect(read.mapAsync).toHaveBeenCalledOnce();
      expect(g.transfer).toHaveBeenCalledOnce();
      if (previous === 'failed') {
        diagnosticMap.reject(new Error('Diagnostic map failed'));
        await vi.waitFor(() => expect(diagnostic).toHaveBeenCalledExactlyOnceWith(undefined));
      }
      const pendingQuality = renderer.render({ ...request(), onGpuWork: quality });
      await vi.waitFor(() => expect(read.mapAsync).toHaveBeenCalledTimes(2));
      expect(read.unmap).toHaveBeenCalledTimes(previous === 'pending' ? 1 : 0);
      expect(read.mapAsync).toHaveBeenCalledTimes(2);
      expect(createQuerySet).toHaveBeenCalledTimes(previous === 'pending' ? 1 : 2);
      expect(resolveQueries).toHaveBeenCalledTimes(2);
      expect(g.queue.submit).toHaveBeenCalledTimes(2);
      expect(quality).not.toHaveBeenCalled();
      qualityMap.resolve();
      await pendingQuality;
      expect(g.transfer).toHaveBeenCalledTimes(2);
    } finally {
      diagnosticMap.resolve();
      qualityMap.resolve();
    }
    await vi.waitFor(() => expect(quality).toHaveBeenCalledExactlyOnceWith(9));
    expect(diagnostic).toHaveBeenCalledTimes(previous === 'pending' ? 0 : 1);
  }
);

it('cancels a diagnostic map on another slot before registering a later frame fence', async () => {
  const { g, read, diagnosticMap } = timestampProbe();
  const firstFence = deferred<void>();
  const diagnosticFence = deferred<void>();
  const diagnosticCanceled = vi.fn();
  void diagnosticMap.promise.catch(diagnosticCanceled);
  const laterFence = vi.fn(() => {
    expect(read.unmap).toHaveBeenCalledOnce();
    return Promise.resolve();
  });
  g.queue.onSubmittedWorkDone
    .mockReturnValueOnce(firstFence.promise)
    .mockReturnValueOnce(diagnosticFence.promise)
    .mockImplementationOnce(laterFence);
  const renderer = await owner({ maximumInFlight: 2, measureGpuWork: true });
  const first = renderer.render(request());
  await vi.waitFor(() => expect(g.queue.onSubmittedWorkDone).toHaveBeenCalledOnce());
  const diagnostic = vi.fn();
  const second = renderer.render({
    ...request(),
    onGpuWork: diagnostic,
    diagnosticGpuWork: true,
  });
  try {
    await vi.waitFor(() => expect(g.queue.onSubmittedWorkDone).toHaveBeenCalledTimes(2));
    firstFence.resolve();
    diagnosticFence.resolve();
    await Promise.all([first, second]);
    expect(read.mapAsync).toHaveBeenCalledOnce();
    expect(read.unmap).not.toHaveBeenCalled();
    await renderer.render(request());
    expect(laterFence).toHaveBeenCalledOnce();
    expect(diagnosticCanceled).toHaveBeenCalledOnce();
    expect(diagnostic).not.toHaveBeenCalled();
    expect(g.queue.submit).toHaveBeenCalledTimes(3);
    expect(g.transfer).toHaveBeenCalledTimes(3);
  } finally {
    firstFence.resolve();
    diagnosticFence.resolve();
    diagnosticMap.resolve();
    await Promise.all([first, second]);
  }
});

it('reports pending quality readbacks at fence, excluding current, diagnostic, and unsubmitted queries', async () => {
  const g = graphics();
  Object.assign(g.adapter, { features: new Set(['timestamp-query']) });
  Object.assign(g.device, { createQuerySet: vi.fn(() => ({ destroy: vi.fn() })) });
  const slot0QualityMap = deferred<void>();
  const slot1DiagnosticMap = deferred<void>();
  const readBuffers = [
    {
      destroy: vi.fn(),
      mapAsync: vi.fn().mockReturnValueOnce(slot0QualityMap.promise),
      getMappedRange: () => new BigUint64Array([1_000_000n, 10_000_000n]).buffer,
      unmap: vi.fn(),
    },
    {
      destroy: vi.fn(),
      mapAsync: vi.fn().mockReturnValueOnce(slot1DiagnosticMap.promise),
      getMappedRange: () => new BigUint64Array([1_000_000n, 10_000_000n]).buffer,
      unmap: vi.fn().mockImplementationOnce(() => {
        slot1DiagnosticMap.reject(new DOMException('Unmapped', 'AbortError'));
      }),
    },
  ];
  let readIndex = 0;
  const createBuffer = g.device.createBuffer.getMockImplementation()!;
  g.device.createBuffer.mockImplementation((descriptor?: GPUBufferDescriptor) =>
    descriptor?.usage === 0x9 ? readBuffers[readIndex++]! : createBuffer()
  );
  const createEncoder = g.device.createCommandEncoder.getMockImplementation()!;
  g.device.createCommandEncoder.mockImplementation(() => ({
    ...createEncoder(),
    resolveQuerySet: vi.fn(),
    copyBufferToBuffer: vi.fn(),
  }));

  const renderer = await owner({ maximumInFlight: 2, measureGpuWork: true });
  const frame1Fence = deferred<void>();
  const frame2Fence = deferred<void>();
  g.queue.onSubmittedWorkDone
    .mockReturnValueOnce(frame1Fence.promise)
    .mockReturnValueOnce(frame2Fence.promise);

  const fenceStates: Array<{
    pendingQualityReadbacks: number;
    pendingPreparations: number;
    pendingMaterials: number;
    pendingPresentations: number;
  }> = [];
  const observeFenceState = (state: {
    pendingQualityReadbacks: number;
    pendingPreparations: number;
    pendingMaterials: number;
    pendingPresentations: number;
  }) => {
    fenceStates.push(state);
  };
  const quality = vi.fn();
  const diagnostic = vi.fn();

  // Frame 1 encodes a quality query on slot 0, waiting on its fence; counts must be explicit 0.
  const frame1 = renderer.render({
    ...request(),
    onGpuWork: quality,
    observeFenceState,
  });
  await vi.waitFor(() => expect(g.queue.onSubmittedWorkDone).toHaveBeenCalledTimes(1));
  expect(fenceStates).toEqual([
    {
      pendingQualityReadbacks: 0,
      pendingPreparations: 0,
      pendingMaterials: 0,
      pendingPresentations: 0,
    },
  ]);

  // Frame 2 overlaps on slot 1 while frame 1 is still encoded-but-not-mapped; counts must stay 0.
  const frame2 = renderer.render({
    ...request(),
    onGpuWork: diagnostic,
    diagnosticGpuWork: true,
    observeFenceState,
  });
  try {
    await vi.waitFor(() => expect(g.queue.onSubmittedWorkDone).toHaveBeenCalledTimes(2));
    expect(fenceStates).toEqual([
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 0,
      },
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 0,
      },
    ]);

    // Settle both fences: slot 0 starts quality mapAsync, slot 1 starts diagnostic mapAsync.
    frame1Fence.resolve();
    frame2Fence.resolve();
    await Promise.all([frame1, frame2]);
    expect(readBuffers[0]!.mapAsync).toHaveBeenCalledOnce();
    expect(readBuffers[1]!.mapAsync).toHaveBeenCalledOnce();

    // Frame 3 cancels slot 1 diagnostic map first, then observes exactly 1 pending quality readback.
    await renderer.render({
      ...request(),
      observeFenceState,
    });
    expect(readBuffers[1]!.unmap).toHaveBeenCalledOnce();
    expect(fenceStates).toEqual([
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 0,
      },
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 0,
      },
      {
        pendingQualityReadbacks: 1,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 0,
      },
    ]);

    // Once slot 0 quality mapAsync settles, the next frame observes explicit 0.
    slot0QualityMap.resolve();
    await vi.waitFor(() => expect(quality).toHaveBeenCalledExactlyOnceWith(9));
    await renderer.render({
      ...request(),
      observeFenceState,
    });
    expect(fenceStates).toEqual([
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 0,
      },
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 0,
      },
      {
        pendingQualityReadbacks: 1,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 0,
      },
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 0,
      },
    ]);

    // Throwing diagnostic observer must not fail rendering.
    await renderer.render({
      ...request(),
      observeFenceState: () => {
        throw new Error('observer failure');
      },
    });
    expect(diagnostic).not.toHaveBeenCalled();
  } finally {
    frame1Fence.resolve();
    frame2Fence.resolve();
    slot0QualityMap.resolve();
    slot1DiagnosticMap.resolve();
    await Promise.allSettled([frame1, frame2]);
  }
});

it('reports in-flight preparations, materials, and presentations at fence and zeros after release', async () => {
  const g = graphics();
  const renderer = await owner({ maximumInFlight: 2 });
  if (!renderer.prepareRasterProgram || !renderer.renderMaterial || !renderer.createSurface)
    throw new Error('Expected preparation, material, and presentation support.');
  const borderCode = gpuPreviewShader(false, false, false, {
    border: true,
    clip: false,
    tint: false,
  });
  const compileGate = deferred<void>();
  let borderCompileStarted = false;
  const originalCompile = g.device.createRenderPipelineAsync.getMockImplementation()!;
  g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    const module = g.device.createShaderModule.mock.calls.find(
      (_, index) =>
        g.device.createShaderModule.mock.results[index]!.value === descriptor.vertex.module
    )?.[0];
    if (module?.code === borderCode) {
      borderCompileStarted = true;
      await compileGate.promise;
    }
    return originalCompile(descriptor);
  });

  const materialFence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(materialFence.promise);

  const surface = renderer.createSurface(presentationCanvas().canvas);
  const observed: Array<{
    pendingQualityReadbacks: number;
    pendingPreparations: number;
    pendingMaterials: number;
    pendingPresentations: number;
  }> = [];
  const observeFenceState = (state: {
    pendingQualityReadbacks: number;
    pendingPreparations: number;
    pendingMaterials: number;
    pendingPresentations: number;
  }) => {
    observed.push(state);
  };

  const prep = renderer.prepareRasterProgram('border', new AbortController().signal);
  let pendingMaterial: ReturnType<NonNullable<GpuPreviewRenderer['renderMaterial']>> | undefined;
  let retainedMaterial:
    | Awaited<ReturnType<NonNullable<GpuPreviewRenderer['renderMaterial']>>>
    | undefined;
  try {
    await vi.waitFor(() => expect(borderCompileStarted).toBe(true));

    pendingMaterial = renderer.renderMaterial(request());
    await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(1));

    // Active presentation overlaps with 1 gated compilation and 1 unfinished material.
    await surface.present({ ...request(), observeFenceState });
    expect(observed).toEqual([
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 1,
        pendingMaterials: 1,
        pendingPresentations: 1,
      },
    ]);

    // After compilation and material complete, ready retained material is not counted as in flight.
    compileGate.resolve();
    await prep;
    materialFence.resolve();
    retainedMaterial = await pendingMaterial;

    await surface.present({
      ...request([layer(retainedMaterial.source)]),
      observeFenceState,
    });
    expect(observed).toEqual([
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 1,
        pendingMaterials: 1,
        pendingPresentations: 1,
      },
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 1,
      },
    ]);

    // Plain bitmap render with no active presentation reports explicit zeros across all four counts.
    (await renderer.render({ ...request(), observeFenceState })).close();
    expect(observed).toEqual([
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 1,
        pendingMaterials: 1,
        pendingPresentations: 1,
      },
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 1,
      },
      {
        pendingQualityReadbacks: 0,
        pendingPreparations: 0,
        pendingMaterials: 0,
        pendingPresentations: 0,
      },
    ]);
  } finally {
    compileGate.resolve();
    materialFence.resolve();
    await Promise.allSettled([prep, pendingMaterial]);
    retainedMaterial?.release();
    surface.dispose();
  }
});

it('keeps the existing device path if optional timestamp negotiation is refused', async () => {
  const g = graphics();
  Object.assign(g.adapter, { features: new Set(['timestamp-query']) });
  g.adapter.requestDevice.mockRejectedValueOnce(new Error('feature refused'));
  const renderer = await owner({ measureGpuWork: true });
  expect(renderer.measuresGpuWork).toBe(false);
  expect(g.adapter.requestDevice).toHaveBeenCalledTimes(2);
  const observe = vi.fn();
  await renderer.render({ ...request(), onGpuWork: observe });
  expect(g.transfer).toHaveBeenCalledOnce();
  expect(observe).not.toHaveBeenCalled();
});

it('drains submitted work and validation before retiring a throwing submission callback', async () => {
  const g = graphics();
  const fence = deferred<void>(),
    scope = deferred<GPUError | null>();
  g.queue.onSubmittedWorkDone.mockReturnValue(fence.promise);
  g.device.popErrorScope.mockReturnValue(scope.promise);
  const renderer = await owner();
  const failure = new Error('submission callback failed');
  const pending = renderer.render({
    ...request(),
    onSubmitted: () => {
      throw failure;
    },
  });
  let settled = false;
  void pending.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    }
  );
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
  renderer.dispose();
  expect(settled).toBe(false);
  expect(g.device.destroy).not.toHaveBeenCalled();
  fence.resolve(undefined);
  await vi.waitFor(() => expect(g.device.popErrorScope).toHaveBeenCalledOnce());
  expect(settled).toBe(false);
  expect(g.device.destroy).not.toHaveBeenCalled();
  scope.resolve(null);
  await expect(pending).rejects.toBe(failure);
  expect(g.transfer).not.toHaveBeenCalled();
  expect(renderer.allocatedBytes).toBe(0);
  expect(g.device.destroy).toHaveBeenCalledOnce();
});

it('uploads one borrowed unkeyed raster once across layers groups and alpha masks', async () => {
  const g = graphics();
  const renderer = await owner({ reserve: g.reserve });
  const source = raster();
  const masked = {
    ...layer(),
    alphaMask: { source, rect: layer(source).rect },
    operationClip: { source },
  };
  await renderer.render(request([layer(source), layer(group([layer(source)])), masked]));
  expect(
    g.queue.copyExternalImageToTexture.mock.calls.filter(([input]) => input.source === source)
  ).toHaveLength(1);
  expect(g.pass.draw).toHaveBeenCalledTimes(4);
  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
});

it('uploads a borrowed unkeyed raster again on the next frame', async () => {
  const g = graphics();
  const renderer = await owner();
  const source = raster();
  const input = request([layer(source), layer(source)]);
  await renderer.render(input);
  await renderer.render(input);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(2);
});

it('keeps explicit raster revisions separate from per-frame unkeyed sharing', async () => {
  const g = graphics();
  const renderer = await owner();
  const source = raster();
  const input = request([
    layer(source),
    layer(source),
    { ...layer(source), cache: { key: 'retained-raster', revision: 1 } },
  ]);
  await renderer.render(input);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(2);
  await renderer.render(input);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(3);
});

it('samples one retained background through advancing and reverse wave phases', async () => {
  const g = graphics();
  const renderer = await owner();
  const source = raster();
  const draw = (time: number, rasterHeight = 36) =>
    request([
      {
        ...layer(source),
        cache: { key: 'background-base', revision: source },
        backgroundWave: { time, amount: 0.5, rasterHeight },
      },
    ]);
  for (const time of [1, 2, 1]) await renderer.render(draw(time));
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
  expect(g.device.createShaderModule.mock.calls.map(([descriptor]) => descriptor.code)).toContain(
    gpuPreviewShader(false, false, false, { clip: false, tint: false, backgroundWave: true })
  );
  const phases = g.queue.writeBuffer.mock.calls.map((call) =>
    Array.from((call[2] as Float32Array).slice(28, 31))
  );
  expect(phases).toEqual([
    [1, 0.5, 36],
    [2, 0.5, 36],
    [1, 0.5, 36],
  ]);
  await expect(renderer.render(draw(1, 0))).rejects.toThrow('background sampling');
  expect(g.queue.submit).toHaveBeenCalledTimes(3);
});

function nativeFrames() {
  const frames: NativeFrame[] = [];
  const layout = [
    { offset: 0, stride: 32 },
    { offset: 576, stride: 32 },
  ];
  const copy = vi.fn<VideoFrame['copyTo']>(async () => layout);
  class NativeFrame {
    format: VideoPixelFormat;
    codedWidth: number;
    codedHeight: number;
    displayWidth: number;
    displayHeight: number;
    timestamp: number;
    duration: number;
    colorSpace: VideoColorSpaceInit;
    visibleRect: { x: number; y: number; width: number; height: number };
    close = vi.fn();
    clone = vi.fn(() => new NativeFrame());
    copyTo = copy;
    allocationSize = vi.fn(() => 864);
    constructor(_source?: unknown, init?: VideoFrameBufferInit) {
      this.format = init?.format ?? 'NV12';
      this.codedWidth = init?.codedWidth ?? 32;
      this.codedHeight = init?.codedHeight ?? 32;
      this.displayWidth = init?.displayWidth ?? 32;
      this.displayHeight = init?.displayHeight ?? 18;
      this.timestamp = init?.timestamp ?? 1_000_000;
      this.duration = init?.duration ?? 33_333;
      this.colorSpace = init?.colorSpace ?? { matrix: 'bt709', fullRange: false };
      this.visibleRect = {
        x: 0,
        y: 0,
        width: this.codedWidth,
        height: init ? this.codedHeight : 18,
      };
      frames.push(this);
    }
  }
  vi.stubGlobal('VideoFrame', NativeFrame);
  return { frames, copy, layout };
}

it('converts one borrowed padded NV12 source once on GPU without CPU copies', async () => {
  const g = graphics();
  const native = nativeFrames();
  const renderer = await owner({ reserve: g.reserve });
  const source = new VideoFrame(raster());
  const fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValue(fence.promise);
  const drawing = renderer.render(request([layer(source), layer(group([layer(source)]))]));
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
  expect(native.copy.mock.calls.length).toBe(0);
  expect(native.frames).toHaveLength(1);
  expect(native.frames[0]!.clone).not.toHaveBeenCalled();
  expect(g.device.importExternalTexture).toHaveBeenCalledExactlyOnceWith({ source });
  const nativeTarget = g.device.createTexture.mock.results.find(
    (result) => result.type === 'return' && result.value.width === 32 && result.value.height === 18
  )?.value;
  expect(nativeTarget).toBeDefined();
  expect(nativeTarget!.destroy).not.toHaveBeenCalled();
  expect(g.reserve).toHaveBeenCalledWith(32 * 18 * 4);
  expect(native.frames[0]!.close).not.toHaveBeenCalled();
  fence.resolve(undefined);
  expect(await drawing).toBe(g.bitmap);
  expect(native.frames[0]!.close).not.toHaveBeenCalled();
  renderer.dispose();
  expect(nativeTarget!.destroy).toHaveBeenCalledOnce();
  expect(renderer.allocatedBytes).toBe(0);
});

it.each(['NV12', 'I420'] as const)(
  'does not copy %s frames without affected native padding',
  async (format) => {
    const g = graphics();
    const native = nativeFrames();
    const renderer = await owner();
    const source = new VideoFrame(raster());
    native.frames[0]!.format = format;
    if (format === 'NV12') native.frames[0]!.codedHeight = 18;
    await renderer.render(request([layer(source)]));
    expect(g.device.importExternalTexture).toHaveBeenCalledWith({ source });
    expect(native.frames[0]!.clone).not.toHaveBeenCalled();
    expect(native.copy.mock.calls.length).toBe(0);
    expect(native.frames[0]!.close).not.toHaveBeenCalled();
  }
);

it.each(['abort', 'dispose', 'queue failure'] as const)(
  'retains native RGB storage through GPU settlement after %s',
  async (ending) => {
    const g = graphics();
    const native = nativeFrames();
    const renderer = await owner({ reserve: g.reserve });
    const source = new VideoFrame(raster());
    const controller = new AbortController();
    const fence = deferred<void>();
    g.queue.onSubmittedWorkDone.mockReturnValue(fence.promise);
    const outcome = renderer
      .render(request([layer(source)], controller.signal))
      .catch((error: unknown) => error);
    await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
    const target = g.device.createTexture.mock.results.find(
      (result) =>
        result.type === 'return' && result.value.width === 32 && result.value.height === 18
    )!.value;
    if (ending === 'abort') controller.abort();
    if (ending === 'dispose') renderer.dispose();
    expect(target.destroy).not.toHaveBeenCalled();
    if (ending === 'queue failure') fence.reject(new Error('Lost queue'));
    else fence.resolve(undefined);
    expect(await outcome).toBeInstanceOf(Error);
    expect(native.copy.mock.calls.length).toBe(0);
    expect(native.frames).toHaveLength(1);
    expect(native.frames[0]!.close).not.toHaveBeenCalled();
    expect(g.transfer).not.toHaveBeenCalled();
    renderer.dispose();
    expect(target.destroy).toHaveBeenCalledOnce();
    expect(renderer.allocatedBytes).toBe(0);
  }
);

it.each(['abort', 'import failure'] as const)(
  'preserves the borrowed native source on preparation %s',
  async (ending) => {
    const g = graphics();
    const native = nativeFrames();
    const renderer = await owner({ reserve: g.reserve });
    const source = new VideoFrame(raster());
    const controller = new AbortController();
    if (ending === 'abort') controller.abort();
    else
      g.device.importExternalTexture.mockImplementationOnce(() => {
        throw new Error('Native import failed');
      });
    await expect(renderer.render(request([layer(source)], controller.signal))).rejects.toThrow();
    expect(native.frames).toHaveLength(1);
    expect(native.frames[0]!.clone).not.toHaveBeenCalled();
    expect(native.frames[0]!.close).not.toHaveBeenCalled();
    expect(native.copy.mock.calls.length).toBe(0);
    expect(g.device.importExternalTexture).toHaveBeenCalledTimes(ending === 'abort' ? 0 : 1);
    expect(g.queue.submit).not.toHaveBeenCalled();
    expect(g.transfer).not.toHaveBeenCalled();
    renderer.dispose();
    expect(renderer.allocatedBytes).toBe(0);
  }
);

it.each(['budget', 'reservation'] as const)(
  'refuses GPU native storage on %s failure without CPU allocation',
  async (failure) => {
    const g = graphics();
    const native = nativeFrames();
    const renderer = await owner({ reserve: g.reserve });
    const sources = [new VideoFrame(raster()), new VideoFrame(raster())];
    if (failure === 'budget')
      for (const frame of native.frames) {
        frame.displayWidth = 8192;
        frame.displayHeight = 8192;
      }
    else
      g.reserve.mockImplementation(() => {
        throw new Error('Reservation refused');
      });
    await expect(renderer.render(request(sources.map((source) => layer(source))))).rejects.toThrow(
      failure === 'budget' ? 'texture budget' : 'Reservation refused'
    );
    expect(native.copy.mock.calls.length).toBe(0);
    expect(native.frames).toHaveLength(2);
    for (const frame of native.frames) {
      expect(frame.clone).not.toHaveBeenCalled();
      expect(frame.close).not.toHaveBeenCalled();
    }
    expect(g.queue.submit).not.toHaveBeenCalled();
    expect(g.transfer).not.toHaveBeenCalled();
    renderer.dispose();
    expect(renderer.allocatedBytes).toBe(0);
  }
);

it('keeps the current preview when WebGPU or an adapter is unavailable', async () => {
  vi.stubGlobal('navigator', {});
  expect(await createGpuPreviewRenderer()).toBeNull();
  const { gpu, adapter } = graphics();
  gpu.requestAdapter.mockResolvedValue(null);
  expect(await createGpuPreviewRenderer()).toBeNull();
  expect(adapter.requestDevice).not.toHaveBeenCalled();
});

it('accepts fractional CSS scene dimensions while retaining integer output pixels', async () => {
  const g = graphics();
  const renderer = await owner();
  const frame = { ...request(), logical: { width: 678.5, height: 239.25 } };
  await expect(renderer.render(frame)).resolves.toBe(g.bitmap);
  await expect(renderer.render({ ...frame, output: { width: 64.5, height: 36 } })).rejects.toThrow(
    'dimensions'
  );
  await expect(
    renderer.render({ ...frame, logical: { width: Number.NaN, height: 36 } })
  ).rejects.toThrow('dimensions');
});

it('returns completed output without closing borrowed video or the returned bitmap', async () => {
  const { device, transfer, bitmap } = graphics();
  const renderer = await owner();
  const frame = new VideoFrame(raster());
  const result = await renderer.render(request([layer(frame)]));
  expect(device.importExternalTexture).toHaveBeenCalledWith({ source: frame });
  expect(device.queue.copyExternalImageToTexture).not.toHaveBeenCalled();
  expect(transfer).toHaveBeenCalledOnce();
  expect(result).toBe(bitmap);
  expect(frame.close).not.toHaveBeenCalled();
  renderer.dispose();
  expect(frame.close).not.toHaveBeenCalled();
  expect(bitmap.close).not.toHaveBeenCalled();
});

it('admits one frame in flight and reopens admission after completion', async () => {
  const { queue } = graphics();
  const fence = deferred<void>();
  queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  const renderer = await owner();
  const first = renderer.render(request());
  await expect(renderer.render(request())).rejects.toThrow('frame in flight');
  expect(queue.submit).toHaveBeenCalledOnce();
  fence.resolve();
  await first;
  await renderer.render(request());
  expect(queue.submit).toHaveBeenCalledTimes(2);
});

it('does not publish an aborted frame after the GPU fence', async () => {
  const { queue, transfer } = graphics();
  const fence = deferred<void>();
  queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  const renderer = await owner();
  const controller = new AbortController();
  const pending = renderer.render(request(undefined, controller.signal));
  await vi.waitFor(() => expect(queue.submit).toHaveBeenCalledOnce());
  controller.abort();
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  fence.resolve();
  await rejected;
  expect(transfer).not.toHaveBeenCalled();
  expect(queue.submit).toHaveBeenCalledOnce();
});

it('drains a pending frame before disposal and releases all admitted resources once', async () => {
  const { queue, device, reserve, transfer } = graphics();
  const fence = deferred<void>();
  queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  const renderer = await owner({ reserve });
  const pending = renderer.render(request());
  await vi.waitFor(() => expect(queue.submit).toHaveBeenCalledOnce());
  renderer.dispose();
  renderer.dispose();
  expect(device.destroy).not.toHaveBeenCalled();
  expect(renderer.allocatedBytes).toBeGreaterThan(0);
  const rejected = expect(pending).rejects.toThrow('disposed');
  fence.resolve();
  await rejected;
  expect(transfer).not.toHaveBeenCalled();
  expect(device.destroy).toHaveBeenCalledOnce();
  expect(renderer.allocatedBytes).toBe(0);
  for (const admission of reserve.mock.results) {
    expect(admission.value.release).toHaveBeenCalledOnce();
  }
});

it('reuses unchanged raster textures and replaces them when their revision changes', async () => {
  const { queue, device } = graphics();
  const renderer = await owner();
  const plane = layer();
  plane.cache = { key: 'background', revision: 1 };
  await renderer.render(request([plane]));
  const first = device.createTexture.mock.results[0]?.value;
  await renderer.render(request([plane]));
  expect(queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
  plane.cache = { key: 'background', revision: 2 };
  await renderer.render(request([plane]));
  expect(queue.copyExternalImageToTexture).toHaveBeenCalledTimes(2);
  expect(first?.destroy).toHaveBeenCalledOnce();
  renderer.dispose();
  expect(first?.destroy).toHaveBeenCalledOnce();
});

it('keeps the allocation for new bitmap revisions and discards a failed update before retry', async () => {
  const { queue, device } = graphics();
  class Bitmap {
    width = 32;
    height = 18;
  }
  vi.stubGlobal('ImageBitmap', Bitmap);
  const renderer = await owner();
  const newPlane = () => ({
    ...layer(new Bitmap() as ImageBitmap),
    cache: { key: 'title', revision: {} },
  });
  await renderer.render(request([newPlane()]));
  const texture = device.createTexture.mock.results[0]!.value;
  const next = newPlane();
  await renderer.render(request([next]));
  await renderer.render(request([next]));
  expect(device.createTexture).toHaveBeenCalledOnce();
  expect(queue.copyExternalImageToTexture).toHaveBeenCalledTimes(2);
  expect(texture.destroy).not.toHaveBeenCalled();

  const invalid = newPlane();
  device.popErrorScope.mockResolvedValueOnce({ message: 'invalid bitmap output' });
  await expect(renderer.render(request([invalid]))).rejects.toThrow('invalid bitmap output');
  expect(texture.destroy).toHaveBeenCalledOnce();
  await renderer.render(request([invalid]));
  expect(device.createTexture).toHaveBeenCalledTimes(2);
  expect(queue.copyExternalImageToTexture).toHaveBeenCalledTimes(4);
});

it('rejects device loss before publishing a pending frame', async () => {
  const { queue, lost, transfer } = graphics();
  const fence = deferred<void>();
  queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  const renderer = await owner();
  const pending = renderer.render(request());
  lost.resolve({ message: 'device removed' });
  fence.resolve();
  await expect(pending).rejects.toThrow('device removed');
  await expect(pending).rejects.toBeInstanceOf(GpuPreviewDeviceError);
  expect(transfer).not.toHaveBeenCalled();
  await expect(renderer.render(request())).rejects.toThrow('device removed');
});

it('balances GPU error scopes after an encoding failure and permits a later render', async () => {
  const { pass, device, queue, transfer } = graphics();
  const renderer = await owner();
  pass.draw.mockImplementationOnce(() => {
    throw new Error('encode failed');
  });
  await expect(renderer.render(request())).rejects.toThrow('encode failed');
  expect(queue.onSubmittedWorkDone).toHaveBeenCalledOnce();
  expect(device.popErrorScope).toHaveBeenCalledOnce();
  expect(transfer).not.toHaveBeenCalled();
  await renderer.render(request());
  expect(device.pushErrorScope).toHaveBeenCalledTimes(2);
  expect(device.popErrorScope).toHaveBeenCalledTimes(2);
  expect(transfer).toHaveBeenCalledOnce();
});

it('releases failed texture admission and retained resources on teardown', async () => {
  const { device, reserve } = graphics();
  const renderer = await owner({ reserve });
  device.createTexture.mockImplementationOnce(() => {
    throw new Error('allocation failed');
  });
  await expect(renderer.render(request())).rejects.toThrow('allocation failed');
  expect(reserve.mock.results.at(-1)?.value.release).toHaveBeenCalledOnce();
  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
  for (const admission of reserve.mock.results) {
    expect(admission.value.release).toHaveBeenCalledOnce();
  }
});

it('does not publish a validation-error frame', async () => {
  const { device, transfer } = graphics();
  const renderer = await owner();
  const validation = { message: 'invalid texture binding' };
  device.popErrorScope.mockResolvedValueOnce(validation);
  const pending = renderer.render(request());
  await expect(pending).rejects.toThrow('invalid texture binding');
  await expect(pending).rejects.toHaveProperty('name', 'GpuPreviewValidationError');
  await expect(pending).rejects.toHaveProperty('cause', validation);
  await expect(pending).rejects.not.toBeInstanceOf(GpuPreviewDeviceError);
  expect(transfer).not.toHaveBeenCalled();
  expect(device.popErrorScope).toHaveBeenCalledOnce();
});

it('reports a rejected GPU fence as a device failure and reopens frame admission after cleanup', async () => {
  const { queue, device, transfer } = graphics();
  const fence = deferred<void>();
  queue.onSubmittedWorkDone.mockReturnValue(fence.promise);
  const renderer = await owner();
  const pending = renderer.render(request());
  const rejected = expect(pending).rejects.toBeInstanceOf(GpuPreviewDeviceError);
  fence.reject(new Error('queue rejected work'));
  await rejected;
  expect(transfer).not.toHaveBeenCalled();
  expect(device.popErrorScope).toHaveBeenCalledOnce();
  expect(device.pushErrorScope).toHaveBeenCalledOnce();
  queue.onSubmittedWorkDone.mockResolvedValue(undefined);
  await renderer.render(request());
  expect(device.pushErrorScope).toHaveBeenCalledTimes(2);
  expect(device.popErrorScope).toHaveBeenCalledTimes(2);
  expect(transfer).toHaveBeenCalledOnce();
});

it('settles deferred disposal and ledger cleanup when a pending GPU fence rejects', async () => {
  const { queue, device, reserve, transfer } = graphics();
  const fence = deferred<void>();
  queue.onSubmittedWorkDone.mockReturnValue(fence.promise);
  const renderer = await owner({ reserve });
  const pending = renderer.render(request([layer(group([layer()]))]));
  const rejected = expect(pending).rejects.toBeInstanceOf(GpuPreviewDeviceError);
  await vi.waitFor(() => expect(queue.submit).toHaveBeenCalledOnce());
  renderer.dispose();
  expect(device.destroy).not.toHaveBeenCalled();
  expect(renderer.allocatedBytes).toBeGreaterThan(0);
  fence.reject(new Error('device queue stopped'));
  await rejected;
  expect(transfer).not.toHaveBeenCalled();
  expect(device.popErrorScope).toHaveBeenCalledOnce();
  expect(device.destroy).toHaveBeenCalledOnce();
  expect(renderer.allocatedBytes).toBe(0);
  for (const admission of reserve.mock.results)
    expect(admission.value.release).toHaveBeenCalledOnce();
});

it('keeps invalid scene planning errors separate from GPU availability failures', async () => {
  const { queue, device } = graphics();
  const renderer = await owner();
  const invalid = { ...layer(), rect: { x: 0, y: 0, width: 0, height: 18 } };
  const rejected = renderer.render(request([invalid]));
  await expect(rejected).rejects.toThrow('geometry is unavailable');
  await expect(rejected).rejects.not.toBeInstanceOf(GpuPreviewDeviceError);
  expect(device.pushErrorScope).not.toHaveBeenCalled();
  expect(queue.submit).not.toHaveBeenCalled();
});

it.each(['internal', 'validation'] as const)(
  'classifies lazy effect pipeline %s failure without masking shader validation',
  async (reason) => {
    const { device, queue, transfer } = graphics();
    class PipelineFailure extends Error {
      constructor(readonly reason: GPUPipelineErrorReason) {
        super(`Pipeline ${reason} failure`);
      }
    }
    vi.stubGlobal('GPUPipelineError', PipelineFailure);
    const renderer = await owner();
    const failed = new PipelineFailure(reason);
    device.createRenderPipelineAsync.mockRejectedValueOnce(failed);
    const pending = renderer.render(request([{ ...layer(), blur: 2 }]));
    if (reason === 'internal') {
      await expect(pending).rejects.toBeInstanceOf(GpuPreviewDeviceError);
      await expect(pending).rejects.toMatchObject({ cause: failed });
    } else {
      await expect(pending).rejects.toBe(failed);
      await expect(pending).rejects.not.toBeInstanceOf(GpuPreviewDeviceError);
    }
    expect(queue.submit).not.toHaveBeenCalled();
    expect(transfer).not.toHaveBeenCalled();
    expect(device.popErrorScope).toHaveBeenCalledOnce();
    await renderer.render(request());
    expect(transfer).toHaveBeenCalledOnce();
  }
);

it('completes nested render passes before sampling each group in its parent', async () => {
  const { device, commands, queue } = graphics();
  const renderer = await owner();
  const nested = group([layer(group([layer()]))]);
  await renderer.render(request([layer(nested)]));
  expect(commands).toEqual([
    'begin',
    'draw',
    'end',
    'begin',
    'draw',
    'end',
    'begin',
    'draw',
    'end',
  ]);
  const encoded = device.createCommandEncoder.mock.results[0];
  if (encoded?.type !== 'return') throw new Error('Expected an encoded frame.');
  const attachments = encoded.value.beginRenderPass.mock.calls.map(
    ([descriptor]) => Array.from(descriptor.colorAttachments)[0]?.view
  );
  const textures = device.createTexture.mock.results.map((entry) => entry.value);
  expect(attachments).toEqual([
    { textureId: textures[1]?.textureId },
    { textureId: textures[0]?.textureId },
    expect.objectContaining({ textureId: expect.any(Number) }),
  ]);
  expect(queue.submit).toHaveBeenCalledOnce();
  expect(device.queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
});

it('renders a shared group once and uses separate additive and source-over pipelines', async () => {
  const { device, pass } = graphics();
  const renderer = await owner();
  const shared = group([layer()]);
  await renderer.render(
    request([{ ...layer(shared), blend: 'add', opacity: 0.25 }, layer(shared)])
  );
  const encoder = device.createCommandEncoder.mock.results[0]?.value;
  expect(encoder?.beginRenderPass).toHaveBeenCalledTimes(2);
  expect(pass.draw).toHaveBeenCalledTimes(3);
  expect(device.queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
  const calls = device.createRenderPipelineAsync.mock.calls;
  const over = calls.findIndex(([descriptor]) =>
    Array.from(descriptor.fragment?.targets ?? []).some(
      (target) => target?.blend?.color.dstFactor === 'one-minus-src-alpha'
    )
  );
  const add = calls.findIndex(([descriptor]) =>
    Array.from(descriptor.fragment?.targets ?? []).some(
      (target) => target?.blend?.color.dstFactor === 'one'
    )
  );
  const pipelines = device.createRenderPipelineAsync.mock.results;
  expect(pass.setPipeline.mock.calls.map(([pipeline]) => pipeline)).toEqual([
    await pipelines[over]?.value,
    await pipelines[add]?.value,
    await pipelines[over]?.value,
  ]);
  const descriptors = [calls[over]?.[0], calls[add]?.[0]];
  expect(descriptors[0]?.fragment?.targets).toEqual([
    expect.objectContaining({
      blend: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
      },
    }),
  ]);
  expect(descriptors[1]?.fragment?.targets).toEqual([
    expect.objectContaining({
      blend: {
        color: { srcFactor: 'one', dstFactor: 'one' },
        alpha: { srcFactor: 'one', dstFactor: 'one' },
      },
    }),
  ]);
});

it('rejects cyclic groups before allocating or submitting a partial scene', async () => {
  const { device, queue, transfer } = graphics();
  const renderer = await owner();
  const cycle: GpuPreviewGroup = group([]);
  cycle.layers = [layer(cycle)];
  await expect(renderer.render(request([layer(cycle)]))).rejects.toThrow('cycle');
  expect(device.createTexture).not.toHaveBeenCalled();
  expect(device.createBuffer).not.toHaveBeenCalled();
  expect(queue.submit).not.toHaveBeenCalled();
  expect(transfer).not.toHaveBeenCalled();
});

it('enforces aggregate layer and group-depth limits before submission', async () => {
  const { queue } = graphics();
  const renderer = await owner();
  const video = new VideoFrame(raster());
  const many = (last: number) =>
    Array.from({ length: 8 }, (_, index) =>
      layer(group(Array.from({ length: index === 7 ? last : 64 }, () => layer(video))))
    );
  await renderer.render(request(many(56)));
  expect(queue.submit).toHaveBeenCalledOnce();
  await expect(renderer.render(request(many(57)))).rejects.toThrow('budget');
  expect(queue.submit).toHaveBeenCalledOnce();
  let deep = layer(video);
  for (let index = 0; index < 16; index++) deep = layer(group([deep]));
  await renderer.render(request([deep]));
  expect(queue.submit).toHaveBeenCalledTimes(2);
  await expect(renderer.render(request([layer(group([deep]))]))).rejects.toThrow('budget');
  expect(queue.submit).toHaveBeenCalledTimes(2);
});

it('reuses group targets, releases omitted targets and releases retained resources on disposal', async () => {
  const { device, reserve } = graphics();
  const renderer = await owner({ reserve });
  const plane = layer();
  plane.cache = { key: 'retained', revision: 1 };
  const nested = group([plane]);
  const scene = request([layer(nested)]);
  await renderer.render(scene);
  const target = device.createTexture.mock.results[0]?.value;
  const initialBytes = renderer.allocatedBytes;
  await renderer.render(scene);
  expect(device.createTexture).toHaveBeenCalledTimes(2);
  expect(renderer.allocatedBytes).toBe(initialBytes);
  expect(target?.destroy).not.toHaveBeenCalled();
  await renderer.render(request([plane]));
  expect(target?.destroy).toHaveBeenCalledOnce();
  expect(renderer.allocatedBytes).toBe(initialBytes - 64 * 36 * 4);
  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
  for (const admission of reserve.mock.results)
    expect(admission.value.release).toHaveBeenCalledOnce();
});

it('retains a group target during an in-flight frame and releases it after disposal drains', async () => {
  const { queue, reserve, device } = graphics();
  const fence = deferred<void>();
  queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  const renderer = await owner({ reserve });
  const pending = renderer.render(request([layer(group([layer()]))]));
  await vi.waitFor(() => expect(queue.submit).toHaveBeenCalledOnce());
  const target = device.createTexture.mock.results[0]?.value;
  renderer.dispose();
  expect(target?.destroy).not.toHaveBeenCalled();
  const rejected = expect(pending).rejects.toThrow('disposed');
  fence.resolve();
  await rejected;
  expect(target?.destroy).toHaveBeenCalledOnce();
  expect(renderer.allocatedBytes).toBe(0);
  for (const admission of reserve.mock.results)
    expect(admission.value.release).toHaveBeenCalledOnce();
});

it.each(['source', 'revision'] as const)(
  'rejects conflicting cache %s across groups before destroying retained textures',
  async (conflict) => {
    const { device, queue } = graphics();
    const renderer = await owner();
    const retained = layer();
    retained.cache = { key: 'shared-raster', revision: 1 };
    await renderer.render(request([retained]));
    const cached = device.createTexture.mock.results[0];
    if (cached?.type !== 'return') throw new Error('Expected a retained raster texture.');
    const replacement = layer(conflict === 'source' ? raster() : retained.source);
    replacement.cache = { key: 'shared-raster', revision: conflict === 'revision' ? 2 : 1 };
    await expect(renderer.render(request([retained, layer(group([replacement]))]))).rejects.toThrow(
      'cache key has conflicting sources'
    );
    expect(cached.value.destroy).not.toHaveBeenCalled();
    expect(queue.submit).toHaveBeenCalledOnce();
    expect(device.createTexture).toHaveBeenCalledOnce();
    await renderer.render(request([retained]));
    expect(queue.submit).toHaveBeenCalledTimes(2);
    expect(queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
  }
);

it.each([
  { edges: undefined, flags: 0 },
  { edges: ['bottom'] as const, flags: 8 },
  { edges: ['left', 'top', 'right', 'bottom'] as const, flags: 15 },
])(
  'packs source edge coverage $flags without changing mask or orientation coordinates',
  async ({ edges, flags }) => {
    const { device, queue } = graphics();
    const renderer = await owner();
    const frame = new VideoFrame(raster());
    const mask = raster();
    const maskRect = { x: -12, y: 4, width: 64, height: 36 };
    await renderer.render(
      request([
        {
          ...layer(frame),
          inverse: [2, 0, -3, 0, 2, -6, 0, 0, 1],
          orientation: { rotation: 90, flip: true },
          ...(edges ? { clampSourceEdges: edges } : {}),
          alphaMask: { source: mask, rect: maskRect },
        },
      ])
    );
    const entries = device.createBindGroup.mock.calls.at(-1)?.[0].entries;
    expect(entries && Array.from(entries).map((entry) => entry.binding)).toEqual([0, 1, 2, 3]);
    expect(queue.copyExternalImageToTexture).toHaveBeenCalledWith(
      { source: mask },
      expect.anything(),
      [mask.width, mask.height]
    );
    const values: unknown = queue.writeBuffer.mock.calls.at(-1)?.[2];
    if (!(values instanceof Float32Array)) throw new Error('Expected layer uniforms.');
    expect(Array.from(values.slice(0, 12))).toEqual([2, 0, -3, 0, 0, 2, -6, 0, 0, 0, 1, 0]);
    expect(Array.from(values.slice(72, 76))).toEqual([-12, 4, 64, 36]);
    expect(Array.from(values.slice(68, 72))).toEqual([expect.closeTo(0), 1, 1, flags]);
    expect(frame.close).not.toHaveBeenCalled();
  }
);

it.each([
  { primaries: 'smpte170m' as const, flags: 31 },
  { primaries: 'bt709' as const, flags: 15 },
  { primaries: undefined, flags: 15 },
])(
  'keeps borrowed frame facts while packing $primaries RGB interpretation with edge flags',
  async ({ primaries, flags }) => {
    const g = graphics();
    const native = nativeFrames();
    const renderer = await owner();
    const source = new VideoFrame(raster());
    const frame = native.frames[0]!;
    frame.format = 'I420';
    frame.colorSpace = {
      matrix: 'smpte170m',
      transfer: 'smpte170m',
      fullRange: false,
      ...(primaries ? { primaries } : {}),
    };
    const facts = {
      colorSpace: { ...frame.colorSpace },
      timestamp: frame.timestamp,
      duration: frame.duration,
      visibleRect: { ...frame.visibleRect },
    };
    await renderer.render(
      request([
        {
          ...layer(source),
          orientation: { rotation: 90, flip: true },
          clampSourceEdges: ['left', 'top', 'right', 'bottom'],
        },
      ])
    );
    const values: unknown = g.queue.writeBuffer.mock.calls.at(-1)?.[2];
    if (!(values instanceof Float32Array)) throw new Error('Expected layer uniforms.');
    expect(Array.from(values.slice(68, 72))).toEqual([expect.closeTo(0), 1, 1, flags]);
    expect({
      colorSpace: frame.colorSpace,
      timestamp: frame.timestamp,
      duration: frame.duration,
      visibleRect: frame.visibleRect,
    }).toEqual(facts);
    expect(g.device.importExternalTexture).toHaveBeenCalledExactlyOnceWith({ source });
    expect(native.frames).toHaveLength(1);
    expect(native.copy).not.toHaveBeenCalled();
    expect(frame.close).not.toHaveBeenCalled();
  }
);

it('restores D65 SMPTE-C primaries from linear BT709 without losing negative gamut coordinates', () => {
  // SMPTE-C xy (.63,.34), (.31,.595), (.155,.07), transformed into BT709 with D65 white.
  // These reference vectors include negative coordinates; clipping them prevents the inverse.
  const references = [
    { input: [0.939542063773, 0.017772223144, -0.001621599943], expected: [1, 0, 0] },
    { input: [0.05018135686, 0.965792862497, -0.00436974966], expected: [0, 1, 0] },
    { input: [0.010276579367, 0.01643491436, 1.005991349603], expected: [0, 0, 1] },
    { input: [1, 1, 1], expected: [1, 1, 1] },
  ];
  for (const effects of [false, true]) {
    const shader = gpuPreviewShader(true, effects);
    const matrix = shader.match(/let compatible = mat3x3f\(([\s\S]*?)\) \* externalSrgbToLinear/);
    if (!matrix) throw new Error('Expected external RGB gamut transform.');
    const columns = Array.from(matrix[1]!.matchAll(/vec3f\(([^)]+)\)/g), (column) =>
      column[1]!.split(',').map(Number)
    );
    expect(columns).toHaveLength(3);
    for (const { input, expected } of references) {
      for (let row = 0; row < 3; row++) {
        const restored = columns.reduce(
          (sum, column, index) => sum + column[row]! * input[index]!,
          0
        );
        expect(restored).toBeCloseTo(expected[row]!, 7);
      }
    }
  }
});

it('does not interpret raster color metadata as an external video gamut', async () => {
  const g = graphics();
  const renderer = await owner();
  const source = raster();
  Reflect.set(source, 'colorSpace', { primaries: 'smpte170m' });
  await renderer.render(request([layer(source)]));
  const values: unknown = g.queue.writeBuffer.mock.calls.at(-1)?.[2];
  if (!(values instanceof Float32Array)) throw new Error('Expected layer uniforms.');
  expect(values[71]).toBe(0);
  expect(g.device.importExternalTexture).not.toHaveBeenCalled();
});

it('interprets SMPTE170M once in the padded native conversion before RGB sampling', async () => {
  const g = graphics();
  const native = nativeFrames();
  const renderer = await owner();
  const source = new VideoFrame(raster());
  native.frames[0]!.colorSpace = {
    primaries: 'smpte170m',
    matrix: 'smpte170m',
    transfer: 'smpte170m',
    fullRange: true,
  };
  await renderer.render(request([layer(source)]));
  const values: unknown = g.queue.writeBuffer.mock.calls[0]?.[2];
  if (!(values instanceof Float32Array)) throw new Error('Expected native conversion uniforms.');
  expect(values[71]).toBe(16);
  expect(g.device.importExternalTexture).toHaveBeenCalledExactlyOnceWith({ source });
  expect(native.copy).not.toHaveBeenCalled();
  expect(native.frames).toHaveLength(1);
  expect(native.frames[0]!.close).not.toHaveBeenCalled();
});

it.each([null, true, 'bottom', ['unknown'], ['bottom', null]])(
  'rejects malformed source edge coverage before submission: %j',
  async (edges) => {
    const g = graphics();
    const renderer = await owner();
    const source = layer();
    Reflect.set(source, 'clampSourceEdges', edges);
    await expect(renderer.render(request([source]))).rejects.toThrow('source edges');
    expect(g.queue.submit).not.toHaveBeenCalled();
    expect(g.queue.copyExternalImageToTexture).not.toHaveBeenCalled();
  }
);

it('packs an exact source-plane rectangle without changing uniform storage', async () => {
  const { queue } = graphics();
  const renderer = await owner();
  const source = layer();
  source.clip = {
    rect: { x: 2.3, y: 3.7, width: 20, height: 12 },
    radius: 0,
    shape: 'hard-rect',
  };
  await renderer.render(request([source]));
  const values: unknown = queue.writeBuffer.mock.calls.at(-1)?.[2];
  if (!(values instanceof Float32Array)) throw new Error('Expected layer uniforms.');
  expect(values.byteLength).toBe(GPU_PREVIEW_UNIFORM_BYTES);
  expect(Array.from(values.slice(24, 28))).toEqual([0, 1, 1, 2]);
});

it('rejects rounded geometry for an exact source-plane rectangle', async () => {
  const g = graphics();
  const renderer = await owner();
  const source = layer();
  source.clip = { rect: source.rect, radius: 2, shape: 'hard-rect' };
  await expect(renderer.render(request([source]))).rejects.toThrow('geometry');
  expect(g.queue.submit).not.toHaveBeenCalled();
  expect(g.queue.copyExternalImageToTexture).not.toHaveBeenCalled();
});

it('retains cached alpha mask pixels across frames and replaces their revision once', async () => {
  const { device, queue } = graphics();
  const renderer = await owner();
  const frame = new VideoFrame(raster());
  const mask = raster();
  const plane: GpuPreviewLayer = {
    ...layer(frame),
    alphaMask: {
      source: mask,
      rect: { x: 0, y: 0, width: 32, height: 18 },
      cache: { key: 'video-mask', revision: 1 },
    },
  };
  await renderer.render(request([plane]));
  await renderer.render(request([plane]));
  expect(queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
  const first = device.createTexture.mock.results[0];
  if (first?.type !== 'return') throw new Error('Expected an alpha mask texture.');
  plane.alphaMask = {
    source: mask,
    rect: { x: 0, y: 0, width: 32, height: 18 },
    cache: { key: 'video-mask', revision: 2 },
  };
  await renderer.render(request([plane]));
  expect(queue.copyExternalImageToTexture).toHaveBeenCalledTimes(2);
  expect(first.value.destroy).toHaveBeenCalledOnce();
  renderer.dispose();
  expect(mask.width).toBe(32);
  expect(mask.height).toBe(18);
  expect(frame.close).not.toHaveBeenCalled();
});

it('validates alpha mask cache conflicts with ordinary rasters before allocation', async () => {
  const { device, queue } = graphics();
  const renderer = await owner();
  const color = { ...layer(), cache: { key: 'shared-mask', revision: 1 } };
  const masked: GpuPreviewLayer = {
    ...layer(new VideoFrame(raster())),
    alphaMask: {
      source: raster(),
      rect: { x: 0, y: 0, width: 32, height: 18 },
      cache: { key: 'shared-mask', revision: 1 },
    },
  };
  const pending = renderer.render(request([color, layer(group([masked]))]));
  await expect(pending).rejects.toThrow('cache key has conflicting sources');
  await expect(pending).rejects.not.toBeInstanceOf(GpuPreviewDeviceError);
  expect(device.createTexture).not.toHaveBeenCalled();
  expect(queue.submit).not.toHaveBeenCalled();
});

it('retains alpha mask resources through a pending frame and releases them after disposal drains', async () => {
  const { device, queue, reserve, transfer } = graphics();
  const fence = deferred<void>();
  const submitted = deferred<void>();
  queue.onSubmittedWorkDone.mockReturnValue(fence.promise);
  queue.submit.mockImplementation(() => {
    submitted.resolve();
  });
  const renderer = await owner({ reserve });
  const frame = new VideoFrame(raster());
  const pending = renderer.render(
    request([
      {
        ...layer(frame),
        alphaMask: { source: raster(), rect: { x: 0, y: 0, width: 32, height: 18 } },
      },
    ])
  );
  await submitted.promise;
  const mask = device.createTexture.mock.results[0];
  if (mask?.type !== 'return') throw new Error('Expected an alpha mask texture.');
  renderer.dispose();
  expect(mask.value.destroy).not.toHaveBeenCalled();
  const rejected = expect(pending).rejects.toThrow('disposed');
  fence.resolve();
  await rejected;
  expect(mask.value.destroy).toHaveBeenCalledOnce();
  expect(transfer).not.toHaveBeenCalled();
  expect(frame.close).not.toHaveBeenCalled();
  expect(renderer.allocatedBytes).toBe(0);
  for (const admission of reserve.mock.results)
    expect(admission.value.release).toHaveBeenCalledOnce();
});

it('keeps ordinary unmasked work on its existing pipeline family and bindings', async () => {
  const { device } = graphics();
  const renderer = await owner();
  await renderer.render(request());
  const pipelineCount = device.createRenderPipelineAsync.mock.calls.length;
  await renderer.render(request());
  expect(device.createRenderPipelineAsync).toHaveBeenCalledTimes(pipelineCount);
  expect(
    device.createBindGroup.mock.calls.every(
      ([descriptor]) => Array.from(descriptor.entries).length === 3
    )
  ).toBe(true);
});

it.each(['internal', 'validation'] as const)(
  'classifies lazy alpha-mask pipeline %s failure without masking invalid shaders',
  async (reason) => {
    const { device, queue, transfer } = graphics();
    class PipelineFailure extends Error {
      constructor(readonly reason: GPUPipelineErrorReason) {
        super(`Pipeline ${reason} failure`);
      }
    }
    vi.stubGlobal('GPUPipelineError', PipelineFailure);
    const renderer = await owner();
    const failed = new PipelineFailure(reason);
    device.createRenderPipelineAsync.mockRejectedValueOnce(failed);
    const pending = renderer.render(
      request([
        {
          ...layer(new VideoFrame(raster())),
          alphaMask: { source: raster(), rect: { x: 0, y: 0, width: 32, height: 18 } },
        },
      ])
    );
    if (reason === 'internal') {
      await expect(pending).rejects.toBeInstanceOf(GpuPreviewDeviceError);
      await expect(pending).rejects.toMatchObject({ cause: failed });
    } else {
      await expect(pending).rejects.toBe(failed);
      await expect(pending).rejects.not.toBeInstanceOf(GpuPreviewDeviceError);
    }
    expect(device.createTexture).not.toHaveBeenCalled();
    expect(queue.submit).not.toHaveBeenCalled();
    expect(transfer).not.toHaveBeenCalled();
    expect(device.popErrorScope).toHaveBeenCalledOnce();
  }
);

it('uses screen RGB and source-atop alpha coefficients without changing source-over', async () => {
  const mock = graphics();
  const renderer = await owner();
  await renderer.render(
    request([
      { ...layer(), blend: 'screen' },
      { ...layer(), blend: 'atop' },
    ])
  );
  const targets = mainPipelineCalls(mock).map(([descriptor]) => descriptor.fragment?.targets);
  expect(targets[0]).toEqual([
    {
      format: 'bgra8unorm',
      blend: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
      },
    },
  ]);
  expect(targets[1]).toEqual([
    {
      format: 'bgra8unorm',
      blend: {
        color: { srcFactor: 'dst-alpha', dstFactor: 'one-minus-src-alpha' },
        alpha: { srcFactor: 'dst-alpha', dstFactor: 'one-minus-src-alpha' },
      },
    },
  ]);
});

it('retains operation coverage separately from source alpha masks and tint uniforms', async () => {
  const mock = graphics();
  const renderer = await owner({ reserve: mock.reserve });
  const coverage = raster();
  const source = raster();
  const plan = request([
    {
      ...layer(source),
      tint: [0.2, 0.4, 0.6, 0.5],
      blend: 'mask',
      operationClip: { source: coverage, cache: { key: 'operation', revision: 1 } },
    },
  ]);
  await renderer.render(plan);
  expect(
    mock.device.createBindGroup.mock.calls.at(-1)?.[0].entries.map((entry) => entry.binding)
  ).toEqual([0, 1, 2, 4]);
  const values: unknown = mock.queue.writeBuffer.mock.calls.at(-1)?.[2];
  if (!(values instanceof Float32Array)) throw new Error('Expected layer uniforms.');
  expect([...values.slice(76, 80)]).toEqual([
    Math.fround(0.2),
    Math.fround(0.4),
    Math.fround(0.6),
    0.5,
  ]);
  expect(values[80]).toBe(1);
  await renderer.render(plan);
  expect(
    mock.queue.copyExternalImageToTexture.mock.calls.filter(([input]) => input.source === coverage)
  ).toHaveLength(1);
  await expect(
    renderer.render(
      request([
        {
          ...layer(),
          operationClip: { source: coverage, cache: { key: 'conflict', revision: 1 } },
        },
        { ...layer(source), cache: { key: 'conflict', revision: 1 } },
      ])
    )
  ).rejects.toThrow('conflicting');
  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
});

it.each(['internal', 'validation'] as const)(
  'classifies lazy CSS compute pipeline %s failure and balances the transaction',
  async (reason) => {
    const mock = graphics();
    class PipelineFailure extends Error {
      constructor(readonly reason: GPUPipelineErrorReason) {
        super(`Pipeline ${reason} failure`);
      }
    }
    vi.stubGlobal('GPUPipelineError', PipelineFailure);
    const failed = new PipelineFailure(reason);
    Object.assign(mock.device, {
      createComputePipelineAsync: vi.fn(async () => {
        throw failed;
      }),
    });
    const renderer = await owner({ reserve: mock.reserve });
    const pending = renderer.render(request([{ ...layer(), cssFilter: { blur: 8 } }]));
    if (reason === 'internal') await expect(pending).rejects.toBeInstanceOf(GpuPreviewDeviceError);
    else {
      await expect(pending).rejects.toBe(failed);
      await expect(pending).rejects.not.toBeInstanceOf(GpuPreviewDeviceError);
    }
    expect(mock.device.popErrorScope).toHaveBeenCalledOnce();
    expect(mock.queue.submit).not.toHaveBeenCalled();
    expect(mock.transfer).not.toHaveBeenCalled();
    expect(renderer.allocatedBytes).toBe(0);
    await expect(renderer.render(request())).resolves.toBe(mock.bitmap);
  }
);

it.each(['scope-first', 'fence-first'] as const)(
  'starts scope completion beside the submitted-work fence and waits for both: %s',
  async (order) => {
    const { device, queue, transfer, bitmap } = graphics();
    const fence = deferred<void>(),
      scope = deferred<{ message: string } | null>();
    queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
    device.popErrorScope.mockReturnValueOnce(scope.promise);
    const renderer = await owner();
    const pending = renderer.render(request());
    let settled = false;
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    try {
      await vi.waitFor(() => expect(device.popErrorScope).toHaveBeenCalledOnce());
      expect(queue.submit).toHaveBeenCalledOnce();
      if (order === 'scope-first') scope.resolve(null);
      else fence.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(settled).toBe(false);
      expect(transfer).not.toHaveBeenCalled();
      await expect(renderer.render(request())).rejects.toThrow('frame in flight');
      if (order === 'scope-first') fence.resolve();
      else scope.resolve(null);
      await expect(pending).resolves.toBe(bitmap);
      expect(transfer).toHaveBeenCalledOnce();
      expect(device.popErrorScope).toHaveBeenCalledOnce();
      expect(queue.onSubmittedWorkDone).toHaveBeenCalledOnce();
    } finally {
      fence.resolve();
      scope.resolve(null);
      await pending.catch(() => {});
    }
  }
);

it.each(['fence-reject', 'scope-reject', 'validation', 'sync-pop', 'both-reject'] as const)(
  'holds the opposite completion barrier before reporting %s',
  async (mode) => {
    const { device, queue, transfer } = graphics();
    const fence = deferred<void>(),
      scope = deferred<{ message: string } | null>();
    const fenceFailure = new Error('queue completion failed'),
      scopeFailure = new Error('scope completion failed');
    queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
    if (mode === 'sync-pop')
      device.popErrorScope.mockImplementationOnce(() => {
        throw scopeFailure;
      });
    else device.popErrorScope.mockReturnValueOnce(scope.promise);
    const renderer = await owner(),
      pending = renderer.render(request());
    let settled = false;
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    try {
      await vi.waitFor(() => expect(device.popErrorScope).toHaveBeenCalledOnce());
      if (mode === 'fence-reject' || mode === 'both-reject') fence.reject(fenceFailure);
      else if (mode === 'scope-reject') scope.reject(scopeFailure);
      else if (mode === 'validation') scope.resolve({ message: 'invalid submitted frame' });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(settled).toBe(false);
      expect(transfer).not.toHaveBeenCalled();
      await expect(renderer.render(request())).rejects.toThrow('frame in flight');
      if (mode === 'fence-reject') scope.resolve(null);
      else if (mode === 'both-reject') scope.reject(scopeFailure);
      else fence.resolve();
      if (mode === 'fence-reject' || mode === 'both-reject') {
        await expect(pending).rejects.toBeInstanceOf(GpuPreviewDeviceError);
        await expect(pending).rejects.toMatchObject({ cause: fenceFailure });
      } else if (mode === 'validation') {
        await expect(pending).rejects.toThrow('invalid submitted frame');
        await expect(pending).rejects.not.toBeInstanceOf(GpuPreviewDeviceError);
      } else await expect(pending).rejects.toBe(scopeFailure);
      expect(transfer).not.toHaveBeenCalled();
      expect(device.popErrorScope).toHaveBeenCalledOnce();
      expect(queue.onSubmittedWorkDone).toHaveBeenCalledOnce();
      await renderer.render(request());
      expect(transfer).toHaveBeenCalledOnce();
    } finally {
      fence.resolve();
      scope.resolve(null);
      await pending.catch(() => {});
    }
  }
);

it.each([
  ['abort', 'scope-first'],
  ['abort', 'fence-first'],
  ['dispose', 'scope-first'],
  ['dispose', 'fence-first'],
] as const)(
  'retains submitted resources until both barriers settle after %s (%s)',
  async (action, order) => {
    const { device, queue, reserve, transfer } = graphics();
    const fence = deferred<void>(),
      scope = deferred<{ message: string } | null>();
    queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
    device.popErrorScope.mockReturnValueOnce(scope.promise);
    const renderer = await owner({ reserve }),
      controller = new AbortController();
    const frame = new VideoFrame(raster());
    const pending = renderer.render(request([layer(frame)], controller.signal));
    let settled = false;
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    try {
      await vi.waitFor(() => expect(device.popErrorScope).toHaveBeenCalledOnce());
      if (action === 'abort') controller.abort();
      else {
        renderer.dispose();
        renderer.dispose();
      }
      if (order === 'scope-first') scope.resolve(null);
      else fence.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(settled).toBe(false);
      expect(transfer).not.toHaveBeenCalled();
      expect(device.destroy).not.toHaveBeenCalled();
      expect(renderer.allocatedBytes).toBeGreaterThan(0);
      expect(frame.close).not.toHaveBeenCalled();
      if (order === 'scope-first') fence.resolve();
      else scope.resolve(null);
      if (action === 'abort') await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      else await expect(pending).rejects.toThrow('disposed');
      expect(transfer).not.toHaveBeenCalled();
      expect(device.popErrorScope).toHaveBeenCalledOnce();
      renderer.dispose();
      expect(device.destroy).toHaveBeenCalledOnce();
      expect(renderer.allocatedBytes).toBe(0);
      for (const admission of reserve.mock.results)
        expect(admission.value.release).toHaveBeenCalledOnce();
      expect(frame.close).not.toHaveBeenCalled();
    } finally {
      fence.resolve();
      scope.resolve(null);
      await pending.catch(() => {});
      frame.close();
    }
  }
);

function fullGroup(source: GpuPreviewGroup): GpuPreviewLayer {
  return { ...layer(source), rect: { x: 0, y: 0, width: 64, height: 36 } };
}

it('omits the leading identity group target and copy while preserving later layer order', async () => {
  const g = graphics();
  const renderer = await owner();
  const child = raster(),
    later = raster();
  const leading = group([layer(child)]);
  const wrapped = fullGroup(leading);
  await renderer.render(request([wrapped, layer(later)]));
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(1);
  expect(g.pass.draw).toHaveBeenCalledTimes(2);
  expect(g.device.createTexture.mock.calls.map(([descriptor]) => descriptor.size)).toEqual([
    [32, 18],
    [32, 18],
  ]);
  expect(
    g.queue.copyExternalImageToTexture.mock.calls.map(([descriptor]) => descriptor.source)
  ).toEqual([child, later]);
  expect(wrapped.source).toBe(leading);
  expect(leading.layers).toHaveLength(1);
});

function writtenRectWidths(g: ReturnType<typeof graphics>) {
  return g.queue.writeBuffer.mock.calls.map((call) => {
    const values: unknown = call[2];
    if (!(values instanceof Float32Array)) throw new Error('Expected layer uniforms.');
    return values[18];
  });
}

it('keeps child blend commands on a transparent destination before subsequent parent layers', async () => {
  const g = graphics();
  const renderer = await owner();
  const blends = ['over', 'add', 'mask', 'erase', 'screen', 'atop'] as const;
  const leading = group(blends.map((blend) => ({ ...layer(), blend })));
  await renderer.render(request([fullGroup(leading), layer()]));
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(1);
  expect(g.pass.draw).toHaveBeenCalledTimes(7);
  const pipelines = await Promise.all(
    g.device.createRenderPipelineAsync.mock.results.slice(1).map((result) => result.value)
  );
  // Normalization visits the child blend commands in their preserved draw order.
  expect(g.pass.setPipeline.mock.calls.map((call) => call[0])).toEqual(
    [0, 1, 2, 3, 4, 5, 0].map((index) => pipelines[index])
  );
});

it('removes nested private leading copies without changing the source graph', async () => {
  const g = graphics();
  const renderer = await owner();
  const inner = group([layer()]);
  const outer = group([fullGroup(inner)]);
  await renderer.render(request([fullGroup(outer)]));
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(1);
  expect(g.pass.draw).toHaveBeenCalledOnce();
  expect(outer.layers[0]!.source).toBe(inner);
});

it('omits a same-grid leading group copy with cancelling integer source-plane offsets', async () => {
  const g = graphics();
  const renderer = await owner();
  const inner = group([layer()]);
  const copy: GpuPreviewLayer = {
    ...fullGroup(inner),
    rect: { x: -8, y: -12, width: 64, height: 36 },
    inverse: [1, 0, -8, 0, 1, -12, 0, 0, 1],
  };
  const outer = group([copy]);
  await renderer.render(request([layer(), fullGroup(outer)]));
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(2);
  expect(g.pass.draw).toHaveBeenCalledTimes(3);
  expect(outer.layers[0]).toBe(copy);
  expect(copy.source).toBe(inner);
});

it.each<{ name: string; inverse: GpuPreviewLayer['inverse']; x: number }>([
  { name: 'uncancelled offset', inverse: [1, 0, -7, 0, 1, -12, 0, 0, 1], x: -8 },
  { name: 'fractional offset', inverse: [1, 0, -8.25, 0, 1, -12, 0, 0, 1], x: -8.25 },
])('retains a group with $name', async ({ inverse, x }) => {
  const g = graphics();
  const renderer = await owner();
  const inner = group([layer()]);
  const outer = group([
    {
      ...fullGroup(inner),
      rect: { x, y: -12, width: 64, height: 36 },
      inverse,
    },
  ]);
  await renderer.render(request([layer(), fullGroup(outer)]));
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(3);
});

it('retains cancelling source offsets when logical and physical pixel grids differ', async () => {
  const g = graphics();
  const renderer = await owner();
  const inner = { ...group([layer()]), logical: { width: 32, height: 18 } };
  const copy: GpuPreviewLayer = {
    ...layer(inner),
    rect: { x: -8, y: -12, width: 32, height: 18 },
    inverse: [1, 0, -8, 0, 1, -12, 0, 0, 1],
  };
  const outer = { ...group([copy]), logical: inner.logical };
  await renderer.render(request([layer(), fullGroup(outer)]));
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(3);
});

it('aliases a pixel-copy wrapper without expanding its shared source group', async () => {
  const g = graphics();
  const renderer = await owner();
  const shared = group([layer()]);
  const copy: GpuPreviewLayer = {
    ...fullGroup(shared),
    rect: { x: -8, y: -12, width: 64, height: 36 },
    inverse: [1, 0, -8, 0, 1, -12, 0, 0, 1],
  };
  const wrapper = group([copy]);
  await renderer.render(request([layer(), fullGroup(wrapper), fullGroup(shared)]));
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(2);
  expect(g.pass.draw).toHaveBeenCalledTimes(4);
  expect(wrapper.layers[0]).toBe(copy);
  expect(copy.source).toBe(shared);
});

it('retains a group after an existing backdrop', async () => {
  const g = graphics();
  const renderer = await owner();
  await renderer.render(request([layer(), fullGroup(group([layer()]))]));
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(2);
  expect(writtenRectWidths(g)).toEqual([32, 32, 64]);
});

it('retains both references to a shared group instead of expanding its leading reference', async () => {
  const g = graphics();
  const renderer = await owner();
  const shared = group([layer()]);
  await renderer.render(request([fullGroup(shared), fullGroup(shared)]));
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(2);
  expect(writtenRectWidths(g)).toEqual([32, 64, 64]);
});

it('keeps isolation when leading expansion would exceed the parent layer limit', async () => {
  const g = graphics();
  const renderer = await owner();
  const leading = group(Array.from({ length: 64 }, () => layer()));
  await renderer.render(request([fullGroup(leading), layer()]));
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(2);
  expect(g.pass.draw).toHaveBeenCalledTimes(66);
});

const isolatedLeadingLayers: { name: string; patch: () => Partial<GpuPreviewLayer> }[] = [
  { name: 'opacity', patch: () => ({ opacity: 0.5 }) },
  { name: 'blend', patch: () => ({ blend: 'mask' }) },
  { name: 'rect', patch: () => ({ rect: { x: 0.25, y: 0, width: 64, height: 36 } }) },
  { name: 'inverse', patch: () => ({ inverse: [1, 0, 0.25, 0, 1, 0, 0, 0, 1] }) },
  {
    name: 'clip',
    patch: () => ({ clip: { rect: { x: 0, y: 0, width: 64, height: 36 }, radius: 0 } }),
  },
  { name: 'blur', patch: () => ({ blur: 0 }) },
  { name: 'orientation', patch: () => ({ orientation: { rotation: 0, flip: false } }) },
  { name: 'source edge coverage', patch: () => ({ clampSourceEdges: ['bottom'] }) },
  {
    name: 'alpha mask',
    patch: () => ({ alphaMask: { source: raster(), rect: { x: 0, y: 0, width: 32, height: 18 } } }),
  },
  { name: 'operation clip', patch: () => ({ operationClip: { source: raster() } }) },
  { name: 'tint', patch: () => ({ tint: [1, 1, 1, 1] }) },
  { name: 'CSS filter', patch: () => ({ cssFilter: { brightness: 1 } }) },
  {
    name: 'lens',
    patch: () => ({
      lens: {
        bounds: { x: 0, y: 0, width: 64, height: 36 },
        scale: 1,
        optics: 'flat',
        edgeWidth: 0,
        corner: 0,
      },
    }),
  },
  {
    name: 'depth',
    patch: () => ({
      depth: {
        window: { x: 0, y: 0, width: 64, height: 36 },
        frame: {
          rotation: [0, 0, 0, 1],
          perspective: 0,
          windowMotion: 0,
          lockBackground: false,
          focus: [],
        },
      },
    }),
  },
];
it.each(isolatedLeadingLayers)(
  'retains an isolated leading wrapper with $name',
  async ({ patch }) => {
    const g = graphics();
    const renderer = await owner();
    await renderer.render(request([{ ...fullGroup(group([layer()])), ...patch() }]));
    expect(g.commands.filter((command) => command === 'begin').length).toBeGreaterThanOrEqual(2);
  }
);

it.each(['output', 'logical'] as const)(
  'retains a leading group with different %s density',
  async (key) => {
    const g = graphics();
    const renderer = await owner();
    const leading = group([layer()]);
    leading[key] = { width: 32, height: 18 };
    await renderer.render(request([fullGroup(leading)]));
    expect(g.commands.filter((command) => command === 'begin')).toHaveLength(2);
  }
);

it('validates the original deeply nested graph before omitting any leading copies', async () => {
  const g = graphics();
  const renderer = await owner();
  let leading = group([layer()]);
  for (let index = 0; index < 17; index++) leading = group([fullGroup(leading)]);
  await expect(renderer.render(request([fullGroup(leading)]))).rejects.toThrow('layer budget');
  expect(g.device.createTexture).not.toHaveBeenCalled();
  expect(g.queue.submit).not.toHaveBeenCalled();
  expect(g.device.pushErrorScope).not.toHaveBeenCalled();
});

it('keeps the existing two completion barriers for an aborted leading native frame', async () => {
  const g = graphics();
  const native = nativeFrames();
  const renderer = await owner();
  const source = new VideoFrame(raster());
  native.frames[0]!.codedHeight = 18;
  const controller = new AbortController();
  const fence = deferred<void>(),
    validation = deferred<{ message: string } | null>();
  g.queue.onSubmittedWorkDone.mockReturnValue(fence.promise);
  g.device.popErrorScope.mockReturnValue(validation.promise);
  const pending = renderer.render(request([fullGroup(group([layer(source)]))], controller.signal));
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(1);
  expect(g.device.createTexture).not.toHaveBeenCalled();
  controller.abort();
  fence.resolve(undefined);
  await Promise.resolve();
  expect(g.transfer).not.toHaveBeenCalled();
  expect(native.frames[0]!.close).not.toHaveBeenCalled();
  validation.resolve(null);
  await rejected;
  expect(g.transfer).not.toHaveBeenCalled();
  expect(native.frames[0]!.close).not.toHaveBeenCalled();
});

it('overlaps two complete requests only after the first validation scope is popped', async () => {
  const g = graphics();
  const fences = [deferred<void>(), deferred<void>()];
  const scopes = [deferred<null>(), deferred<null>()];
  g.queue.onSubmittedWorkDone
    .mockReturnValueOnce(fences[0]!.promise)
    .mockReturnValueOnce(fences[1]!.promise);
  g.device.popErrorScope
    .mockReturnValueOnce(scopes[0]!.promise)
    .mockReturnValueOnce(scopes[1]!.promise);
  const renderer = await owner({ maximumInFlight: 2 });
  const first = renderer.render(request());
  const second = renderer.render(request());
  // Attach handlers before the unsupported baseline rejects the second request.
  const settled = Promise.allSettled([first, second]);
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(2));
  expect(g.adapter.requestDevice).toHaveBeenCalledOnce();
  expect(g.device.pushErrorScope).toHaveBeenCalledTimes(2);
  expect(g.device.popErrorScope).toHaveBeenCalledTimes(2);
  expect(g.device.pushErrorScope.mock.invocationCallOrder[1]).toBeGreaterThan(
    g.device.popErrorScope.mock.invocationCallOrder[0]!
  );
  await expect(renderer.render(request())).rejects.toThrow('frame in flight');
  scopes[1]!.resolve(null);
  fences[1]!.resolve();
  const secondBitmap = await second;
  expect(g.transfer).toHaveBeenCalledOnce();
  scopes[0]!.resolve(null);
  fences[0]!.resolve();
  expect(await first).not.toBe(secondBitmap);
  await settled;
  expect(
    g.device.createShaderModule.mock.calls.filter(([descriptor]) =>
      descriptor.code.includes('fn transparentTap(')
    )
  ).toHaveLength(1);
});

it.each([false, true])(
  'shares an immutable raster while two requests are pending, validation failure %s',
  async (fail) => {
    const g = graphics();
    const firstFence = deferred<void>();
    const firstScope = deferred<GPUError | null>();
    g.queue.onSubmittedWorkDone.mockReturnValueOnce(firstFence.promise);
    g.device.popErrorScope.mockReturnValueOnce(firstScope.promise);
    const renderer = await owner({ maximumInFlight: 2, reserve: g.reserve });
    const source = raster();
    const shared = {
      ...layer(source),
      cache: { key: 'window-shadow', revision: {}, deviceShared: true as const },
    };
    const first = renderer.render(request([shared]));
    const second = renderer.render(request([shared]));
    const settled = Promise.allSettled([first, second]);
    try {
      await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(2));
      expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
      expect(g.transfer).not.toHaveBeenCalled();
      const texture = g.queue.copyExternalImageToTexture.mock.calls[0]![1].texture;
      if (!fail) renderer.clearSharedRasters?.();
      expect(texture.destroy).not.toHaveBeenCalled();
      firstScope.resolve(fail ? { message: 'invalid shared upload' } : null);
      firstFence.resolve();
      expect((await settled).map((outcome) => outcome.status)).toEqual(
        fail ? ['rejected', 'rejected'] : ['fulfilled', 'fulfilled']
      );
      expect(g.transfer).toHaveBeenCalledTimes(fail ? 0 : 2);
      expect(texture.destroy).toHaveBeenCalledOnce();
      if (fail) {
        await renderer.render(request([shared]));
        expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(2);
      }
    } finally {
      firstScope.resolve(null);
      firstFence.resolve();
      await settled;
      renderer.dispose();
    }
    expect(renderer.allocatedBytes).toBe(0);
  }
);

it.each([false, true])(
  'prepares an immutable raster without acquiring a frame slot, validation failure %s',
  async (fail) => {
    const g = graphics();
    const fence = deferred<void>();
    const validation = deferred<GPUError | null>();
    g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
    g.device.popErrorScope.mockReturnValueOnce(validation.promise);
    const renderer = await owner({ reserve: g.reserve });
    const contextCount = g.contexts.length;
    const source = raster();
    const revision = {};
    const signal = new AbortController().signal;
    const prepared = renderer.prepareSharedRaster!(source, revision, signal);
    try {
      await vi.waitFor(() => expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledOnce());
      expect(g.contexts).toHaveLength(contextCount);
      expect(g.queue.submit).not.toHaveBeenCalled();
      expect(g.transfer).not.toHaveBeenCalled();
      validation.resolve(fail ? { message: 'invalid prepared upload' } : null);
      fence.resolve();
      await expect(prepared).resolves.toBe(!fail);
      const shared = {
        ...layer(source),
        cache: { key: 'window-shadow', revision, deviceShared: true as const },
      };
      await renderer.render(request([shared]));
      expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(fail ? 2 : 1);
    } finally {
      validation.resolve(null);
      fence.resolve();
      await prepared;
      renderer.dispose();
    }
    expect(renderer.allocatedBytes).toBe(0);
  }
);

it('keeps two private outputs, uniforms and textures until each complete request settles', async () => {
  const g = graphics();
  const fences = [deferred<void>(), deferred<void>()];
  const scopes = [deferred<null>(), deferred<null>()];
  fences.forEach((fence) => g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise));
  scopes.forEach((scope) => g.device.popErrorScope.mockReturnValueOnce(scope.promise));
  const renderer = await owner({ maximumInFlight: 2, reserve: g.reserve });
  const first = renderer.render(request());
  const secondRequest = { ...request(), output: { width: 128, height: 72 } };
  const second = renderer.render(secondRequest);
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(2));
  expect(g.contexts).toHaveLength(2);
  expect(g.queue.writeBuffer.mock.calls[0]![0]).not.toBe(g.queue.writeBuffer.mock.calls[1]![0]);
  expect(g.device.createTexture).toHaveBeenCalledTimes(2);
  const expectedBytes = 64 * 36 * 8 + 128 * 72 * 8 + 2 * (32 * 18 * 4 + GPU_PREVIEW_UNIFORM_BYTES);
  expect(renderer.allocatedBytes).toBe(expectedBytes);
  expect(g.reserve.mock.calls.reduce((sum, call) => sum + call[0], 0)).toBe(expectedBytes);
  fences[1]!.resolve();
  scopes[1]!.resolve(null);
  expect(await second).toMatchObject({ width: 128, height: 72 });
  // Reuse the completed slot while the oldest request still owns its surface and uniforms.
  expect(await renderer.render(secondRequest)).toBe(g.bitmaps[1]);
  expect(g.contexts).toHaveLength(2);
  expect(g.transfer).toHaveBeenCalledTimes(2);
  fences[0]!.resolve();
  scopes[0]!.resolve(null);
  expect(await first).toBe(g.bitmap);
  expect(g.bitmap).toMatchObject({ width: 64, height: 36 });
  renderer.dispose();
  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
  expect(g.device.destroy).toHaveBeenCalledOnce();
  for (const result of g.reserve.mock.results) expect(result.value.release).toHaveBeenCalledOnce();
  for (const result of g.device.createTexture.mock.results)
    expect(result.value.destroy).toHaveBeenCalledOnce();
  for (const result of g.device.createBuffer.mock.results)
    expect(result.value.destroy).toHaveBeenCalledOnce();
  for (const context of g.contexts) expect(context.unconfigure).toHaveBeenCalledTimes(2);
});

it.each(['queue', 'validation', 'sync-pop'] as const)(
  'keeps the failing slot borrowed until its other barrier settles without rejecting its peer: %s',
  async (mode) => {
    const g = graphics();
    const fence = deferred<void>();
    const scope = deferred<null>();
    g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
    if (mode === 'sync-pop')
      g.device.popErrorScope.mockImplementationOnce(() => {
        throw new Error('validation failed');
      });
    else g.device.popErrorScope.mockReturnValueOnce(scope.promise);
    const renderer = await owner({ maximumInFlight: 2 });
    const source = new VideoFrame(raster());
    const first = renderer.render(request([layer(source)]));
    const outcome = first.then(
      () => 'fulfilled',
      () => 'rejected'
    );
    let settled = false;
    void outcome.then(() => {
      settled = true;
    });
    if (mode === 'queue') fence.reject(new Error('queue failed'));
    else if (mode === 'validation') scope.reject(new Error('validation failed'));
    expect(await renderer.render(request())).toBe(g.bitmaps[1]);
    expect(settled).toBe(false);
    expect(source.close).not.toHaveBeenCalled();
    if (mode === 'queue') scope.resolve(null);
    else fence.resolve();
    expect(await outcome).toBe('rejected');
    expect(g.transfer).toHaveBeenCalledOnce();
    expect(source.close).not.toHaveBeenCalled();
    expect(await renderer.render(request())).toBe(g.bitmap);
  }
);

it.each(['abort', 'loss', 'dispose'] as const)(
  'waits for both private slots before cleanup and never publishes after %s',
  async (action) => {
    const g = graphics();
    const fences = [deferred<void>(), deferred<void>()];
    const scopes = [deferred<null>(), deferred<null>()];
    fences.forEach((fence) => g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise));
    scopes.forEach((scope) => g.device.popErrorScope.mockReturnValueOnce(scope.promise));
    const renderer = await owner({ maximumInFlight: 2, reserve: g.reserve });
    const controller = new AbortController();
    const sources = [new VideoFrame(raster()), new VideoFrame(raster())];
    const pending = sources.map((source) =>
      renderer.render(request([layer(source)], controller.signal))
    );
    const outcomes = Promise.allSettled(pending);
    await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(2));
    if (action === 'abort') controller.abort();
    else if (action === 'loss') g.lost.resolve({ message: 'lost both slots' });
    else renderer.dispose();
    scopes[0]!.resolve(null);
    fences[1]!.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(g.transfer).not.toHaveBeenCalled();
    expect(g.device.destroy).not.toHaveBeenCalled();
    expect(renderer.allocatedBytes).toBeGreaterThan(0);
    scopes[1]!.resolve(null);
    await pending[1]!.catch(() => {});
    expect(g.device.destroy).not.toHaveBeenCalled();
    fences[0]!.resolve();
    const result = await outcomes;
    expect(result.map((entry) => entry.status)).toEqual(['rejected', 'rejected']);
    if (action === 'loss')
      for (const entry of result)
        if (entry.status === 'rejected') expect(entry.reason).toBeInstanceOf(GpuPreviewDeviceError);
    expect(g.transfer).not.toHaveBeenCalled();
    renderer.dispose();
    expect(renderer.allocatedBytes).toBe(0);
    expect(g.device.destroy).toHaveBeenCalledOnce();
    for (const source of sources) expect(source.close).not.toHaveBeenCalled();
    for (const result of g.reserve.mock.results)
      expect(result.value.release).toHaveBeenCalledOnce();
  }
);

it('retains the device scope stack during asynchronous pipeline preparation and cancels a waiting slot', async () => {
  const g = graphics();
  const native = nativeFrames();
  const renderer = await owner({ maximumInFlight: 2 });
  const readyPipeline = g.device.createRenderPipelineAsync.mock.results[0]!.value;
  const pipeline = deferred<Awaited<typeof readyPipeline>>();
  g.device.createRenderPipelineAsync.mockReturnValueOnce(pipeline.promise);
  const source = new VideoFrame(raster());
  const first = renderer.render(
    request([
      {
        ...layer(source),
        lens: {
          bounds: { x: 0, y: 0, width: 32, height: 18 },
          scale: 2,
          optics: 'flat',
          edgeWidth: 0,
          corner: 'circle',
        },
      },
    ])
  );
  const controller = new AbortController();
  const second = renderer.render(request([], controller.signal));
  const secondOutcome = second.catch((error: unknown) => error);
  await Promise.resolve();
  expect(g.device.pushErrorScope).toHaveBeenCalledOnce();
  expect(g.device.popErrorScope).not.toHaveBeenCalled();
  expect(g.contexts).toHaveLength(1);
  controller.abort();
  pipeline.resolve(await readyPipeline);
  await first;
  expect(await secondOutcome).toMatchObject({ name: 'AbortError' });
  expect(g.device.pushErrorScope).toHaveBeenCalledOnce();
  expect(g.contexts).toHaveLength(1);
  expect(native.copy.mock.calls.length).toBe(0);
});

it('recovers slot capacity after lazy slot initialization fails without destroying the active device', async () => {
  const g = graphics();
  const fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  const renderer = await owner({ maximumInFlight: 2 });
  const first = renderer.render(request());
  vi.spyOn(OffscreenCanvas.prototype, 'getContext').mockReturnValueOnce(null);
  try {
    await expect(renderer.render(request())).rejects.toThrow('GPU preview surface is unavailable');
    expect(g.device.destroy).not.toHaveBeenCalled();
    expect(g.contexts[1]!.configure).not.toHaveBeenCalled();
    await expect(renderer.render(request())).resolves.toBe(g.bitmaps[2]);
  } finally {
    fence.resolve();
    await first;
    renderer.dispose();
  }
  expect(g.device.destroy).toHaveBeenCalledOnce();
});

it('keeps the encoding lock until failure cleanup actually invokes popErrorScope', async () => {
  const g = graphics();
  const fence = deferred<void>();
  const scope = deferred<null>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  g.device.popErrorScope.mockReturnValueOnce(scope.promise);
  g.queue.copyExternalImageToTexture.mockImplementationOnce(() => {
    throw new Error('upload failed');
  });
  const renderer = await owner({ maximumInFlight: 2 });
  const first = renderer.render(request()).catch((error: unknown) => error);
  const second = renderer.render(request());
  await Promise.resolve();
  await Promise.resolve();
  expect(g.device.pushErrorScope).toHaveBeenCalledOnce();
  expect(g.device.popErrorScope).not.toHaveBeenCalled();
  expect(g.contexts).toHaveLength(1);
  fence.resolve();
  expect(await second).toBe(g.bitmaps[1]);
  expect(g.device.pushErrorScope.mock.invocationCallOrder[1]).toBeGreaterThan(
    g.device.popErrorScope.mock.invocationCallOrder[0]!
  );
  scope.resolve(null);
  expect(await first).toMatchObject({ message: 'upload failed' });
});

it('reuses and evicts native RGB targets only after their own two barriers settle', async () => {
  const g = graphics();
  const native = nativeFrames();
  const fences = [deferred<void>(), deferred<void>()];
  const scopes = [deferred<null>(), deferred<null>()];
  fences.forEach((fence) => g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise));
  scopes.forEach((scope) => g.device.popErrorScope.mockReturnValueOnce(scope.promise));
  const renderer = await owner({ maximumInFlight: 2, reserve: g.reserve });
  const sources = [new VideoFrame(raster()), new VideoFrame(raster())];
  const first = renderer.render(request([layer(sources[0]!)]));
  const second = renderer.render(request([layer(sources[1]!)]));
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(2));
  const targets = g.device.createTexture.mock.results
    .filter(
      (result) =>
        result.type === 'return' && result.value.width === 32 && result.value.height === 18
    )
    .map((result) => result.value);
  expect(targets).toHaveLength(2);
  expect(targets[0]).not.toBe(targets[1]);
  expect(
    g.device.importExternalTexture.mock.calls.map(([descriptor]) => descriptor.source)
  ).toEqual(sources);
  expect(native.copy.mock.calls.length).toBe(0);
  const initialBytes = renderer.allocatedBytes;
  scopes[1]!.resolve(null);
  fences[1]!.resolve();
  await second;
  expect(targets[1]!.destroy).not.toHaveBeenCalled();
  await renderer.render(request([]));
  expect(targets[1]!.destroy).toHaveBeenCalledOnce();
  expect(targets[0]!.destroy).not.toHaveBeenCalled();
  expect(renderer.allocatedBytes).toBe(initialBytes - 32 * 18 * 4);
  fences[0]!.resolve();
  await Promise.resolve();
  expect(targets[0]!.destroy).not.toHaveBeenCalled();
  scopes[0]!.resolve(null);
  await first;
  await renderer.render(request([]));
  expect(targets[0]!.destroy).toHaveBeenCalledOnce();
  for (const source of sources) expect(source.close).not.toHaveBeenCalled();
  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
});

function presentationCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 36;
  const view = { destination: true };
  const context = {
    configure: vi.fn(),
    unconfigure: vi.fn(),
    getCurrentTexture: vi.fn(() => ({ createView: () => view })),
  };
  const getContext = vi.fn(() => context);
  Object.defineProperty(canvas, 'getContext', { value: getContext });
  return { canvas, context, getContext, view };
}

it.each([0, -1, 1.5, 9, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER])(
  'rejects invalid presentation surface limit %s before device allocation',
  async (maximumPresentationSurfaces) => {
    const g = graphics();
    await expect(createGpuPreviewRenderer({ maximumPresentationSurfaces })).rejects.toThrow(
      'presentation surface limit is invalid'
    );
    expect(navigator.gpu.requestAdapter).not.toHaveBeenCalled();
    expect(g.adapter.requestDevice).not.toHaveBeenCalled();
  }
);

it.each([1, 2, 3, 4, 5, 6, 7, 8])(
  'admits exactly %s explicit presentation surfaces and recovers released capacity',
  async (maximumPresentationSurfaces) => {
    graphics();
    const renderer = await owner({ maximumPresentationSurfaces });
    const surfaces = Array.from({ length: maximumPresentationSurfaces }, () =>
      renderer.createSurface!(presentationCanvas().canvas)
    );
    expect(() => renderer.createSurface!(presentationCanvas().canvas)).toThrow('surface capacity');
    surfaces[0]!.dispose();
    expect(() => renderer.createSurface!(presentationCanvas().canvas)).not.toThrow();
  }
);

it.each([0, -1, 1.5, 512 * 1024 * 1024 + 1, Number.NaN, Number.POSITIVE_INFINITY])(
  'rejects invalid presentation byte limit %s before device allocation',
  async (maximumPresentationBytes) => {
    const g = graphics();
    await expect(createGpuPreviewRenderer({ maximumPresentationBytes })).rejects.toThrow(
      'presentation byte limit is invalid'
    );
    expect(navigator.gpu.requestAdapter).not.toHaveBeenCalled();
    expect(g.adapter.requestDevice).not.toHaveBeenCalled();
  }
);

it.each([1, 512 * 1024 * 1024])(
  'accepts the presentation byte limit boundary %s',
  async (maximumPresentationBytes) => {
    graphics();
    await expect(owner({ maximumPresentationBytes })).resolves.toBeDefined();
  }
);

it.each([1, 2] as const)(
  'preserves the default presentation surface limit for %s GPU jobs',
  async (maximumInFlight) => {
    graphics();
    const renderer = await owner({ maximumInFlight });
    for (let index = 0; index < maximumInFlight + 1; index++)
      renderer.createSurface!(presentationCanvas().canvas);
    expect(() => renderer.createSurface!(presentationCanvas().canvas)).toThrow('surface capacity');
  }
);

it('retains five presentation surfaces without admitting a second GPU job', async () => {
  const g = graphics();
  const renderer = await owner({ maximumInFlight: 1, maximumPresentationSurfaces: 5 });
  const outputs = Array.from({ length: 5 }, () => presentationCanvas());
  const surfaces = outputs.map((output) => renderer.createSurface!(output.canvas));
  expect(() => renderer.createSurface!(presentationCanvas().canvas)).toThrow('surface capacity');
  for (const surface of surfaces) await surface.present(request());
  expect(outputs.every((output) => output.context.getCurrentTexture.mock.calls.length === 1)).toBe(
    true
  );
  const fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  const pending = surfaces[0]!.present(request());
  try {
    await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(6));
    await expect(surfaces[1]!.present(request())).rejects.toThrow('frame in flight');
    await expect(renderer.render(request())).rejects.toThrow('frame in flight');
    expect(g.queue.submit).toHaveBeenCalledTimes(6);
  } finally {
    fence.resolve();
    await pending;
  }
  await surfaces[1]!.present(request());
  expect(g.queue.submit).toHaveBeenCalledTimes(7);
});

it.each([
  { allowance: undefined, admitted: 4 },
  { allowance: 3840 * 2160 * 8 * 5, admitted: 5 },
  { allowance: 3840 * 2160 * 8 * 5 - 1, admitted: 4 },
])(
  'bounds retained 4K presentation storage with allowance $allowance',
  async ({ allowance, admitted }) => {
    const g = graphics();
    const renderer = await owner({
      maximumPresentationSurfaces: 5,
      reserve: g.reserve,
      ...(allowance !== undefined ? { maximumPresentationBytes: allowance } : {}),
    });
    const baselineBytes = renderer.allocatedBytes;
    const outputs = Array.from({ length: 5 }, () => {
      const output = presentationCanvas();
      output.canvas.width = 3840;
      output.canvas.height = 2160;
      return output;
    });
    const surfaces = outputs.map((output) => renderer.createSurface!(output.canvas));
    const frame = {
      ...request([]),
      output: { width: 3840, height: 2160 },
      logical: { width: 3840, height: 2160 },
    };
    for (const surface of surfaces.slice(0, admitted)) await surface.present(frame);
    expect(renderer.allocatedBytes - baselineBytes).toBe(3840 * 2160 * 8 * admitted);
    expect(g.queue.submit).toHaveBeenCalledTimes(admitted);
    if (admitted < surfaces.length) {
      const reservations = g.reserve.mock.calls.length;
      await expect(surfaces[admitted]!.present(frame)).rejects.toThrow('storage budget');
      expect(outputs[admitted]!.context.configure).not.toHaveBeenCalled();
      expect(g.reserve).toHaveBeenCalledTimes(reservations);
      expect(g.queue.submit).toHaveBeenCalledTimes(admitted);
      expect(renderer.allocatedBytes - baselineBytes).toBe(3840 * 2160 * 8 * admitted);
    }
  }
);

it('presents directly to a leased GPU canvas without creating a bitmap and retains both barriers', async () => {
  const g = graphics();
  const destination = presentationCanvas();
  const renderer = await owner({ reserve: g.reserve });
  expect(renderer.createSurface).toBeTypeOf('function');
  if (!renderer.createSurface) throw new Error('Expected direct presentation capability.');
  const surface = renderer.createSurface(destination.canvas);
  const fence = deferred<void>();
  const scope = deferred<null>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  g.device.popErrorScope.mockReturnValueOnce(scope.promise);
  const complete = vi.fn();
  const pending = surface.present(request()).then(complete, (error: unknown) => error);
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
  expect(destination.getContext).toHaveBeenCalledWith('webgpu');
  expect(g.context.configure).not.toHaveBeenCalled();
  expect(g.transfer).not.toHaveBeenCalled();
  expect(
    g.device.createCommandEncoder.mock.results[0]!.value.beginRenderPass.mock.calls[0]![0]
  ).toMatchObject({ colorAttachments: [{ view: destination.view }] });
  renderer.dispose();
  expect(destination.context.unconfigure).not.toHaveBeenCalled();
  expect(g.device.destroy).not.toHaveBeenCalled();
  fence.resolve();
  await Promise.resolve();
  expect(complete).not.toHaveBeenCalled();
  scope.resolve(null);
  expect(await pending).toBeInstanceOf(Error);
  expect(complete).not.toHaveBeenCalled();
  expect(destination.context.unconfigure).toHaveBeenCalledOnce();
  expect(g.device.destroy).toHaveBeenCalledOnce();
  expect(renderer.allocatedBytes).toBe(0);
});

it('keeps direct destinations isolated and preserves ordinary bitmap output on the same backend', async () => {
  const g = graphics();
  const renderer = await owner({ maximumInFlight: 2 });
  if (!renderer.createSurface) throw new Error('Expected direct presentation capability.');
  const outputs = [presentationCanvas(), presentationCanvas()];
  const surfaces = outputs.map((output) => renderer.createSurface!(output.canvas));
  const fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  const first = surfaces[0]!.present(request());
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
  await surfaces[1]!.present(request());
  expect(g.transfer).not.toHaveBeenCalled();
  expect(outputs.every((output) => output.context.getCurrentTexture.mock.calls.length === 1)).toBe(
    true
  );
  expect(await renderer.render(request())).toBe(g.bitmaps[1]);
  expect(g.transfer).toHaveBeenCalledOnce();
  fence.resolve();
  await first;
  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
});

it('does not classify retirement of one direct destination as device failure', async () => {
  const g = graphics();
  const renderer = await owner();
  if (!renderer.createSurface) throw new Error('Expected direct presentation capability.');
  const surface = renderer.createSurface(presentationCanvas().canvas);
  surface.dispose();
  const failure = await surface.present(request()).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);
  expect(failure).not.toBeInstanceOf(GpuPreviewDeviceError);
  expect(await renderer.render(request())).toBe(g.bitmap);
});

it.each(['scope-first', 'fence-first'] as const)(
  'hands the completed GPU image to the frontend only after both barriers: %s',
  async (order) => {
    const g = graphics(),
      fence = deferred<void>(),
      scope = deferred<{ message: string } | null>();
    g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
    g.device.popErrorScope.mockReturnValueOnce(scope.promise);
    const renderer = await owner();
    const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
    const accept = vi.fn();
    Object.defineProperty(canvas, 'getContext', {
      value: vi.fn(() => ({ transferFromImageBitmap: accept })),
    });
    const surface = renderer.createSurface!(canvas, { offscreen: true });
    const pending = surface.present(request());
    await vi.waitFor(() => expect(g.device.popErrorScope).toHaveBeenCalledOnce());
    if (order === 'scope-first') scope.resolve(null);
    else fence.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(accept).not.toHaveBeenCalled();
    expect(g.transfer).not.toHaveBeenCalled();
    if (order === 'scope-first') fence.resolve();
    else scope.resolve(null);
    await pending;
    expect(g.transfer).toHaveBeenCalledOnce();
    const bitmap = g.bitmaps[1]!;
    expect(accept).toHaveBeenCalledExactlyOnceWith(bitmap);
    expect(bitmap.close).toHaveBeenCalledOnce();
    renderer.dispose();
    expect(g.device.destroy).not.toHaveBeenCalled();
    expect(renderer.allocatedBytes).toBeGreaterThan(0);
    surface.releaseImage?.();
    expect(accept.mock.calls.at(-1)).toEqual([null]);
    expect(g.device.destroy).toHaveBeenCalledOnce();
    expect(renderer.allocatedBytes).toBe(0);
    surface.dispose();
  }
);

it('separates encoding, queue, validation, and image handoff without changing publication order', async () => {
  const g = graphics();
  const fence = deferred<void>();
  const validation = deferred<GPUError | null>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  g.device.popErrorScope.mockReturnValueOnce(validation.promise);
  const renderer = await owner();
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
  const accept = vi.fn();
  Object.defineProperty(canvas, 'getContext', {
    value: vi.fn(() => ({ transferFromImageBitmap: accept })),
  });
  const surface = renderer.createSurface!(canvas, { offscreen: true });
  const stages = new Map<string, ReturnType<typeof vi.fn>>();
  const pending = surface.present({
    ...request(),
    observePhase(phase: string) {
      const finish = vi.fn();
      stages.set(phase, finish);
      return finish;
    },
  });
  try {
    await vi.waitFor(() => expect(g.device.popErrorScope).toHaveBeenCalledOnce());
    expect(stages.get('gpuEncode')).toHaveBeenCalledExactlyOnceWith('completed');
    expect(stages.get('gpuFence')).not.toHaveBeenCalled();
    expect(stages.get('gpuValidation')).not.toHaveBeenCalled();
    fence.resolve();
    await vi.waitFor(() => expect(stages.get('gpuFence')).toHaveBeenCalledWith('completed'));
    expect(stages.get('gpuValidation')).not.toHaveBeenCalled();
    expect(stages.has('gpuHandoff')).toBe(false);
    expect(accept).not.toHaveBeenCalled();
  } finally {
    fence.resolve();
    validation.resolve(null);
    await pending;
  }
  expect(stages.get('gpuValidation')).toHaveBeenCalledExactlyOnceWith('completed');
  expect(stages.get('gpuHandoff')).toHaveBeenCalledExactlyOnceWith('completed');
  expect(accept).toHaveBeenCalledOnce();
});

it('reports failed validation without letting diagnostic callbacks change the GPU outcome', async () => {
  const g = graphics();
  const fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  g.device.popErrorScope.mockResolvedValueOnce({ message: 'invalid GPU output' });
  const renderer = await owner();
  const report = vi.fn(() => {
    throw new Error('diagnostic receiver failed');
  });
  const failure = renderer
    .render({
      ...request(),
      observePhase(phase) {
        if (phase === 'gpuEncode') throw new Error('diagnostic receiver unavailable');
        if (phase === 'gpuValidation') return report;
      },
    })
    .catch((error: unknown) => error);
  try {
    await vi.waitFor(() => expect(report).toHaveBeenCalledExactlyOnceWith('failed'));
    expect(g.transfer).not.toHaveBeenCalled();
  } finally {
    fence.resolve();
    expect(await failure).toMatchObject({ message: 'invalid GPU output' });
  }
});

it('reports same-frame fence and validation barriers across interleaved frames without mixing', async () => {
  const g = graphics();
  const fenceA = deferred<void>();
  const fenceB = deferred<void>();
  const validationA = deferred<GPUError | null>();
  const validationB = deferred<GPUError | null>();
  g.queue.onSubmittedWorkDone
    .mockReturnValueOnce(fenceA.promise)
    .mockReturnValueOnce(fenceB.promise);
  g.device.popErrorScope
    .mockReturnValueOnce(validationA.promise)
    .mockReturnValueOnce(validationB.promise);
  const renderer = await owner({ maximumInFlight: 2 });
  const barriersA: [string, string][] = [];
  const barriersB: [string, string][] = [];
  const submittedA = deferred<void>();
  const pendingA = renderer.render({
    ...request(),
    onSubmitted: () => submittedA.resolve(),
    observeBarriers(barrier, outcome) {
      barriersA.push([barrier, outcome]);
    },
  });
  await submittedA.promise;
  await vi.waitFor(() => expect(g.device.popErrorScope).toHaveBeenCalledTimes(1));
  const pendingB = renderer.render({
    ...request(),
    observeBarriers(barrier, outcome) {
      barriersB.push([barrier, outcome]);
    },
  });
  try {
    await vi.waitFor(() => expect(g.device.popErrorScope).toHaveBeenCalledTimes(2));
    expect(barriersA).toEqual([]);
    expect(barriersB).toEqual([]);

    // Release validation first on frame A; frame A fence and both frame B barriers stay pending.
    validationA.resolve(null);
    await vi.waitFor(() => expect(barriersA).toEqual([['validation', 'completed']]));
    expect(barriersB).toEqual([]);

    // Release fence first on frame B; frame A fence and frame B validation stay pending.
    fenceB.resolve();
    await vi.waitFor(() => expect(barriersB).toEqual([['fence', 'completed']]));
    expect(barriersA).toEqual([['validation', 'completed']]);

    // Finish remaining barriers in reverse order.
    fenceA.resolve();
    await pendingA;
    expect(barriersA).toEqual([
      ['validation', 'completed'],
      ['fence', 'completed'],
    ]);
    expect(barriersB).toEqual([['fence', 'completed']]);

    validationB.resolve(null);
    await pendingB;
    expect(barriersB).toEqual([
      ['fence', 'completed'],
      ['validation', 'completed'],
    ]);
  } finally {
    fenceA.resolve();
    fenceB.resolve();
    validationA.resolve(null);
    validationB.resolve(null);
    await Promise.allSettled([pendingA, pendingB]);
  }
});

it('preserves barrier failure propagation when observeBarriers throws or a barrier rejects', async () => {
  const g = graphics();
  const fence1 = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence1.promise);
  g.device.popErrorScope.mockResolvedValueOnce({ message: 'invalid barrier output' });
  const renderer = await owner();
  const seen1: [string, string][] = [];
  const validationFailure = renderer
    .render({
      ...request(),
      observeBarriers(barrier, outcome) {
        seen1.push([barrier, outcome]);
        throw new Error('barrier observer failed');
      },
    })
    .catch((error: unknown) => error);
  try {
    await vi.waitFor(() => expect(seen1).toEqual([['validation', 'failed']]));
    fence1.resolve();
    expect(await validationFailure).toMatchObject({ message: 'invalid barrier output' });
    expect(seen1).toEqual([
      ['validation', 'failed'],
      ['fence', 'completed'],
    ]);
  } finally {
    fence1.resolve();
  }

  const fence2 = deferred<void>();
  const validation2 = deferred<GPUError | null>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence2.promise);
  g.device.popErrorScope.mockReturnValueOnce(validation2.promise);
  const seen2: [string, string][] = [];
  const fenceFailure = renderer
    .render({
      ...request(),
      observeBarriers(barrier, outcome) {
        seen2.push([barrier, outcome]);
      },
    })
    .catch((error: unknown) => error);
  await vi.waitFor(() => expect(g.device.popErrorScope).toHaveBeenCalledTimes(2));
  fence2.reject(new Error('queue stalled'));
  await vi.waitFor(() => expect(seen2).toEqual([['fence', 'failed']]));
  validation2.resolve(null);
  expect(await fenceFailure).toBeInstanceOf(GpuPreviewDeviceError);
  expect(seen2).toEqual([
    ['fence', 'failed'],
    ['validation', 'completed'],
  ]);
});

it('returns a completed image without touching or retaining the work surface frontend', async () => {
  const g = graphics();
  const fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  const renderer = await owner();
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
  const accept = vi.fn();
  Object.defineProperty(canvas, 'getContext', {
    value: vi.fn(() => ({ transferFromImageBitmap: accept })),
  });
  const surface = renderer.createSurface!(canvas, { offscreen: true });
  const captured = surface.capture!(request());
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
  expect(g.transfer).not.toHaveBeenCalled();
  fence.resolve();
  const bitmap = await captured;
  expect(bitmap).toBe(g.bitmaps[1]);
  expect(accept).not.toHaveBeenCalled();
  expect(bitmap.close).not.toHaveBeenCalled();
  surface.releaseImage?.();
  renderer.dispose();
  expect(g.device.destroy).toHaveBeenCalledOnce();
  expect(accept).not.toHaveBeenCalled();
  bitmap.close();
});

it('finishes device retirement when frontend disposes its last transferred image surface', async () => {
  const g = graphics(),
    renderer = await owner();
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
  const accept = vi.fn();
  Object.defineProperty(canvas, 'getContext', {
    value: vi.fn(() => ({ transferFromImageBitmap: accept })),
  });
  const surface = renderer.createSurface!(canvas, { offscreen: true });
  await surface.present(request());
  renderer.dispose();
  expect(g.device.destroy).not.toHaveBeenCalled();
  surface.dispose();
  expect(g.device.destroy).toHaveBeenCalledOnce();
  expect(renderer.allocatedBytes).toBe(0);
});

it('omits overwritten backdrop and decoration behind a full opaque video plane', async () => {
  const g = graphics();
  const native = nativeFrames();
  const renderer = await owner();
  const video = new VideoFrame(raster());
  native.frames[0]!.codedHeight = 18;
  const backdrop = raster(),
    decoration = raster();
  const plane: GpuPreviewLayer = {
    ...layer(video),
    rect: { x: 0, y: 0, width: 64, height: 36 },
    clip: { rect: { x: 0, y: 0, width: 64, height: 36 }, radius: 0 },
  };
  const window = group([layer(decoration), plane]);
  const input = request([layer(backdrop), fullGroup(window)]);
  await renderer.render(input);
  expect(g.commands.filter((command) => command === 'begin')).toHaveLength(1);
  expect(g.pass.draw).toHaveBeenCalledOnce();
  expect(g.queue.copyExternalImageToTexture).not.toHaveBeenCalled();
  expect(g.device.importExternalTexture).toHaveBeenCalledOnce();
  expect(input.layers).toHaveLength(2);
  expect(window.layers).toEqual([layer(decoration), plane]);
  expect(video.close).not.toHaveBeenCalled();
});

it.each<VideoPixelFormat | null>(['RGBA', 'BGRA', 'I420A', null])(
  'retains the backdrop for video with unproven opaque format %s',
  async (format) => {
    const g = graphics();
    const native = nativeFrames();
    const renderer = await owner();
    const video = new VideoFrame(raster());
    Object.defineProperty(native.frames[0]!, 'format', { value: format });
    const backdrop = raster();
    await renderer.render(
      request([
        layer(backdrop),
        fullGroup(group([{ ...layer(video), rect: fullGroup(group([])).rect }])),
      ])
    );
    expect(
      g.queue.copyExternalImageToTexture.mock.calls.some(([entry]) => entry.source === backdrop)
    ).toBe(true);
    expect(g.commands.filter((command) => command === 'begin')).toHaveLength(2);
  }
);

it('validates malformed hidden input before eliminating opaque occlusion', async () => {
  const g = graphics();
  const native = nativeFrames();
  const renderer = await owner();
  const video = new VideoFrame(raster());
  native.frames[0]!.codedHeight = 18;
  const invalid = { ...layer(), rect: { x: 0, y: 0, width: 0, height: 18 } };
  await expect(
    renderer.render(request([invalid, { ...layer(video), rect: fullGroup(group([])).rect }]))
  ).rejects.toThrow();
  expect(g.queue.submit).not.toHaveBeenCalled();
});

it.each(isolatedLeadingLayers)(
  'keeps a nonleading opaque group isolated when its wrapper has $name',
  async ({ patch }) => {
    const g = graphics();
    const native = nativeFrames();
    const renderer = await owner();
    const video = new VideoFrame(raster());
    native.frames[0]!.codedHeight = 18;
    const backdrop = raster();
    const opaque = group([{ ...layer(video), rect: { x: 0, y: 0, width: 64, height: 36 } }]);
    await renderer.render(request([layer(backdrop), { ...fullGroup(opaque), ...patch() }]));
    expect(
      g.queue.copyExternalImageToTexture.mock.calls.some(([entry]) => entry.source === backdrop)
    ).toBe(true);
  }
);

const uncertainOpaqueCoverage: { name: string; patch: Partial<GpuPreviewLayer> }[] = [
  { name: 'partial plane', patch: { rect: { x: 1, y: 0, width: 63, height: 36 } } },
  { name: 'translation', patch: { inverse: [1, 0, 1, 0, 1, 0, 0, 0, 1] } },
  { name: 'opacity', patch: { opacity: 0.5 } },
  { name: 'additive blend', patch: { blend: 'add' } },
  { name: 'orientation', patch: { orientation: { rotation: 90, flip: false } } },
  {
    name: 'rounded clip',
    patch: { clip: { rect: { x: 0, y: 0, width: 64, height: 36 }, radius: 4 } },
  },
  {
    name: 'ellipse',
    patch: { clip: { rect: { x: 0, y: 0, width: 64, height: 36 }, radius: 0, shape: 'ellipse' } },
  },
];
it.each(uncertainOpaqueCoverage)(
  'retains the backdrop with $name on native video',
  async ({ patch }) => {
    const g = graphics();
    const native = nativeFrames();
    const renderer = await owner();
    const video = new VideoFrame(raster());
    native.frames[0]!.codedHeight = 18;
    const backdrop = raster();
    const plane = { ...layer(video), rect: { x: 0, y: 0, width: 64, height: 36 }, ...patch };
    await renderer.render(request([layer(backdrop), fullGroup(group([plane]))]));
    expect(
      g.queue.copyExternalImageToTexture.mock.calls.some(([entry]) => entry.source === backdrop)
    ).toBe(true);
  }
);

it('retains the backdrop when a mask follows the opaque plane', async () => {
  const g = graphics();
  const native = nativeFrames();
  const renderer = await owner();
  const video = new VideoFrame(raster());
  native.frames[0]!.codedHeight = 18;
  const backdrop = raster();
  const plane = { ...layer(video), rect: { x: 0, y: 0, width: 64, height: 36 } };
  await renderer.render(
    request([layer(backdrop), fullGroup(group([plane, { ...layer(), blend: 'mask' }]))])
  );
  expect(
    g.queue.copyExternalImageToTexture.mock.calls.some(([entry]) => entry.source === backdrop)
  ).toBe(true);
});

function mainPipelineCalls(g: ReturnType<typeof graphics>) {
  return g.device.createRenderPipelineAsync.mock.calls.filter(([descriptor]) =>
    Array.from(descriptor.fragment?.targets ?? []).some((target) => !!target?.blend)
  );
}

it('creates only the used ordinary variant and reuses it across both pending slots', async () => {
  const g = graphics();
  const renderer = await owner({ maximumInFlight: 2 });
  expect(mainPipelineCalls(g)).toHaveLength(0);
  const fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  const submitted = deferred<void>();
  const first = renderer.render({ ...request(), onSubmitted: () => submitted.resolve() });
  await submitted.promise;
  await renderer.render(request());
  expect(mainPipelineCalls(g)).toHaveLength(1);
  fence.resolve();
  await first;
  await renderer.render(request());
  expect(mainPipelineCalls(g)).toHaveLength(1);
});

it('does not compile an unused failing blend and reports it only when requested', async () => {
  const g = graphics();
  const original = g.device.createRenderPipelineAsync.getMockImplementation()!;
  const failure = new Error('unused atop variant');
  g.device.createRenderPipelineAsync.mockImplementation((descriptor) => {
    const targets = Array.from(descriptor.fragment?.targets ?? []);
    return targets.some((target) => target?.blend?.color.srcFactor === 'dst-alpha')
      ? Promise.reject(failure)
      : original(descriptor);
  });
  const renderer = await owner();
  await renderer.render(request());
  expect(mainPipelineCalls(g)).toHaveLength(1);
  await expect(renderer.render(request([{ ...layer(), blend: 'atop' }]))).rejects.toBe(failure);
  await renderer.render(request());
  expect(mainPipelineCalls(g)).toHaveLength(2);
});

it('starts all required variant compilations together before encoding', async () => {
  const g = graphics();
  const renderer = await owner();
  const original = g.device.createRenderPipelineAsync.getMockImplementation()!;
  const gates = [deferred<void>(), deferred<void>()];
  const started = deferred<void>();
  let calls = 0;
  g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    const index = calls++;
    if (calls === 2) started.resolve();
    await gates[index]!.promise;
    return original(descriptor);
  });
  const pending = renderer.render(
    request([
      layer(),
      { ...layer(), alphaMask: { source: raster(), rect: { x: 0, y: 0, width: 32, height: 18 } } },
    ])
  );
  await Promise.race([started.promise, pending]);
  expect(calls).toBe(2);
  expect(g.queue.submit).not.toHaveBeenCalled();
  gates[1]!.resolve();
  gates[0]!.resolve();
  await pending;
  expect(mainPipelineCalls(g)).toHaveLength(2);
});

it.each(['over', 'add', 'mask', 'erase', 'screen', 'atop'] as const)(
  'keeps every used source and shader flag distinct for blend %s',
  async (blend) => {
    const g = graphics();
    const renderer = await owner();
    const expectedBlend: Record<typeof blend, GPUBlendState> = {
      over: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
      },
      add: {
        color: { srcFactor: 'one', dstFactor: 'one' },
        alpha: { srcFactor: 'one', dstFactor: 'one' },
      },
      mask: {
        color: { srcFactor: 'zero', dstFactor: 'src-alpha' },
        alpha: { srcFactor: 'zero', dstFactor: 'src-alpha' },
      },
      erase: {
        color: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' },
        alpha: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' },
      },
      screen: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
      },
      atop: {
        color: { srcFactor: 'dst-alpha', dstFactor: 'one-minus-src-alpha' },
        alpha: { srcFactor: 'dst-alpha', dstFactor: 'one-minus-src-alpha' },
      },
    };
    for (let flags = 0; flags < 32; flags++) {
      const external = !!(flags & 1),
        effects = !!(flags & 2),
        masked = !!(flags & 4),
        clip = !!(flags & 8),
        tint = !!(flags & 16);
      const input = request([
        {
          ...layer(external ? new VideoFrame(raster()) : raster()),
          blend,
          ...(effects
            ? {
                lens: {
                  bounds: { x: 0, y: 0, width: 32, height: 18 },
                  scale: 2,
                  optics: 'flat' as const,
                  edgeWidth: 0,
                  corner: 'circle' as const,
                },
              }
            : {}),
          ...(masked
            ? { alphaMask: { source: raster(), rect: { x: 0, y: 0, width: 32, height: 18 } } }
            : {}),
          ...(clip ? { operationClip: { source: raster() } } : {}),
          ...(tint ? { tint: [0.2, 0.4, 0.6, 0.5] as const } : {}),
        },
      ]);
      await renderer.render(input);
      const compiled = await Promise.all(
        g.device.createRenderPipelineAsync.mock.results.map((result) => result.value)
      );
      const selected = g.pass.setPipeline.mock.lastCall![0];
      const descriptor =
        g.device.createRenderPipelineAsync.mock.calls[compiled.indexOf(selected)]![0];
      expect(Array.from(descriptor.fragment!.targets)[0]!.blend).toEqual(expectedBlend[blend]);
      const moduleIndex = g.device.createShaderModule.mock.results.findIndex(
        (result) => result.value === descriptor.vertex.module
      );
      expect(g.device.createShaderModule.mock.calls[moduleIndex]![0].code).toBe(
        gpuPreviewShader(external, effects, masked, { clip, tint })
      );
      const count = mainPipelineCalls(g).length;
      await renderer.render(input);
      expect(mainPipelineCalls(g)).toHaveLength(count);
    }
    expect(mainPipelineCalls(g)).toHaveLength(32);
  }
);

it.each(['native', 'blur', 'depth', 'css'] as const)(
  'compiles the external conversion and RGB sampling variants required by %s',
  async (kind) => {
    const g = graphics();
    const native = nativeFrames();
    const renderer = await owner();
    const source = new VideoFrame(raster());
    if (kind !== 'native') native.frames[0]!.codedHeight = 18;
    const input = layer(source);
    if (kind === 'blur') input.blur = 2;
    if (kind === 'css') input.cssFilter = { brightness: 1.1 };
    if (kind === 'depth')
      input.depth = {
        window: { x: 0, y: 0, width: 32, height: 18 },
        frame: {
          rotation: [0, 0, 0, 1],
          perspective: 0,
          windowMotion: 0,
          lockBackground: false,
          focus: [],
        },
      };
    await renderer.render(request([input]));
    const calls = mainPipelineCalls(g);
    expect(calls).toHaveLength(2);
    const shaders = calls.map(([descriptor]) => {
      const index = g.device.createShaderModule.mock.results.findIndex(
        (result) => result.value === descriptor.vertex.module
      );
      return g.device.createShaderModule.mock.calls[index]![0].code;
    });
    expect(shaders).toContain(gpuPreviewShader(true, false, false));
    expect(shaders).toContain(gpuPreviewShader(false, kind === 'blur' || kind === 'depth', false));
    expect(native.copy).not.toHaveBeenCalled();
    expect(native.frames[0]!.close).not.toHaveBeenCalled();
  }
);

function prepareOnly(renderer: GpuPreviewRenderer, input = request()) {
  if (!renderer.preparePipelines) throw new Error('Expected nondrawing pipeline preparation.');
  return renderer.preparePipelines(input);
}

it('prepares used pipelines without uploads, rendering, output, or source borrowing after return', async () => {
  const g = graphics();
  const renderer = await owner({ reserve: g.reserve });
  const source = raster();
  const input = request([{ ...layer(source), operationClip: { source } }]);
  const pending = prepareOnly(renderer, input);
  Object.defineProperty(source, 'width', {
    get: () => {
      throw new Error('source released');
    },
  });
  await pending;
  expect(mainPipelineCalls(g)).toHaveLength(1);
  expect(g.device.createTexture).not.toHaveBeenCalled();
  expect(g.device.createBuffer).not.toHaveBeenCalled();
  expect(g.device.createCommandEncoder).not.toHaveBeenCalled();
  expect(g.queue.copyExternalImageToTexture).not.toHaveBeenCalled();
  expect(g.queue.submit).not.toHaveBeenCalled();
  expect(g.queue.onSubmittedWorkDone).not.toHaveBeenCalled();
  expect(g.context.configure).not.toHaveBeenCalled();
  expect(g.transfer).not.toHaveBeenCalled();
  expect(g.reserve).not.toHaveBeenCalled();
  await renderer.render(request([{ ...layer(), operationClip: { source: raster() } }]));
  expect(mainPipelineCalls(g)).toHaveLength(1);
});

it('prepares CSS compute programs from the graph and reuses them across occupied slots', async () => {
  const g = graphics();
  const renderer = await owner({ maximumInFlight: 2, reserve: g.reserve });
  const compute = vi.fn(async (_descriptor: GPUComputePipelineDescriptor) => ({
    getBindGroupLayout: vi.fn(() => ({})),
  }));
  Object.assign(g.device, { createComputePipelineAsync: compute });
  await prepareOnly(renderer);
  expect(compute).not.toHaveBeenCalled();
  const input = () => request([{ ...layer(), cssFilter: { brightness: 0.75 } }]);
  await prepareOnly(renderer, input());
  expect(compute.mock.calls.map(([descriptor]) => descriptor.compute.entryPoint)).toEqual([
    'prefix',
    'output',
  ]);
  expect(g.device.createTexture).not.toHaveBeenCalled();
  expect(g.device.createBuffer).not.toHaveBeenCalled();
  expect(g.queue.submit).not.toHaveBeenCalled();
  const fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  const first = renderer.render(input());
  const second = renderer.render(input());
  const settled = Promise.allSettled([first, second]);
  try {
    await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(2));
    expect(compute).toHaveBeenCalledTimes(2);
  } finally {
    fence.resolve();
    await settled;
    renderer.dispose();
  }
  expect((await settled).map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
});

it('keeps CSS preparation alive until both programs settle and retries a failed program', async () => {
  const g = graphics();
  const renderer = await owner();
  const failure = new Error('CSS prefix failed');
  const compute = g.device.createComputePipelineAsync;
  const actual = compute.getMockImplementation()!;
  const output = deferred<Awaited<ReturnType<typeof actual>>>();
  compute.mockRejectedValueOnce(failure).mockReturnValueOnce(output.promise);
  const input = () => request([{ ...layer(), cssFilter: { brightness: 0.75 } }]);
  const pending = prepareOnly(renderer, input());
  let settled = false;
  const outcome = pending.catch((error: unknown) => {
    settled = true;
    return error;
  });
  await vi.waitFor(() => expect(compute).toHaveBeenCalledTimes(2));
  await renderer.render(request());
  expect(g.queue.submit).toHaveBeenCalledOnce();
  expect(settled).toBe(false);
  output.resolve(await actual(compute.mock.calls[1]![0]));
  expect(await outcome).toBe(failure);
  await prepareOnly(renderer, input());
  expect(compute).toHaveBeenCalledTimes(4);
  await renderer.render(input());
  expect(compute).toHaveBeenCalledTimes(4);
  renderer.dispose();
});

it('allows unrelated foreground rendering while advisory pipeline compilation is pending', async () => {
  const g = graphics();
  const renderer = await owner();
  const compile = deferred<void>();
  const original = g.device.createRenderPipelineAsync.getMockImplementation()!;
  g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    const module = g.device.createShaderModule.mock.calls.find(
      (_, i) => g.device.createShaderModule.mock.results[i]!.value === descriptor.vertex.module
    )?.[0];
    if (module?.code === gpuPreviewShader(false, false, false, { clip: false, tint: true }))
      await compile.promise;
    return original(descriptor);
  });
  const pending = prepareOnly(renderer, request([{ ...layer(), tint: [1, 1, 1, 0.5] }]));
  await vi.waitFor(() => expect(g.device.popErrorScope).toHaveBeenCalledOnce());
  await renderer.render(request());
  expect(g.queue.submit).toHaveBeenCalledOnce();
  compile.resolve();
  await pending;
  await renderer.render(request([{ ...layer(), tint: [1, 1, 1, 0.5] }]));
  expect(mainPipelineCalls(g)).toHaveLength(2);
});

it('retains the device through both advisory compilation and validation settlement after disposal', async () => {
  const g = graphics();
  const renderer = await owner();
  const compile = deferred<void>(),
    validation = deferred<{ message: string } | null>();
  const original = g.device.createRenderPipelineAsync.getMockImplementation()!;
  g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    await compile.promise;
    return original(descriptor);
  });
  g.device.popErrorScope.mockReturnValue(validation.promise);
  const pending = prepareOnly(renderer);
  const result = expect(pending).rejects.toThrow('GPU preview is disposed.');
  await vi.waitFor(() => expect(g.device.popErrorScope).toHaveBeenCalledOnce());
  renderer.dispose();
  expect(g.device.destroy).not.toHaveBeenCalled();
  compile.resolve();
  await Promise.resolve();
  expect(g.device.destroy).not.toHaveBeenCalled();
  validation.resolve(null);
  await result;
  expect(g.device.destroy).toHaveBeenCalledOnce();
});

it('keeps advisory validation failure isolated from unrelated foreground variants', async () => {
  const g = graphics();
  const renderer = await owner();
  g.device.popErrorScope.mockResolvedValueOnce({ message: 'invalid advisory shader' });
  await expect(prepareOnly(renderer)).rejects.toThrow('invalid advisory shader');
  await renderer.render(request([{ ...layer(), tint: [1, 1, 1, 0.5] }]));
  expect(g.queue.submit).toHaveBeenCalledOnce();
});

it('rejects invalid and aborted advisory graphs before pipeline work', async () => {
  const g = graphics();
  const renderer = await owner();
  const abort = new AbortController();
  abort.abort();
  expect(() => prepareOnly(renderer, request([], abort.signal))).toThrow();
  expect(() => prepareOnly(renderer, { ...request(), output: { width: 0, height: 36 } })).toThrow();
  expect(mainPipelineCalls(g)).toHaveLength(0);
  expect(g.device.pushErrorScope).not.toHaveBeenCalled();
});

it('snapshots queued advisory sources and drops an aborted launch without GPU work', async () => {
  const g = graphics();
  const renderer = await owner();
  const compile = deferred<void>();
  const original = g.device.createRenderPipelineAsync.getMockImplementation()!;
  g.device.createRenderPipelineAsync.mockImplementationOnce(async (descriptor) => {
    await compile.promise;
    return original(descriptor);
  });
  const foreground = renderer.render(request());
  await vi.waitFor(() => expect(mainPipelineCalls(g)).toHaveLength(1));
  const source = raster();
  const abort = new AbortController();
  const pending = prepareOnly(
    renderer,
    request([{ ...layer(source), tint: [1, 1, 1, 0.5] }], abort.signal)
  );
  const result = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  Object.defineProperty(source, 'width', {
    get: () => {
      throw new Error('released while queued');
    },
  });
  abort.abort();
  compile.resolve();
  await foreground;
  await result;
  expect(mainPipelineCalls(g)).toHaveLength(1);
  expect(g.queue.submit).toHaveBeenCalledOnce();
});

it('keeps advisory compilation owned when starting validation settlement throws', async () => {
  const g = graphics();
  const renderer = await owner();
  const compile = deferred<void>();
  const original = g.device.createRenderPipelineAsync.getMockImplementation()!;
  g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    await compile.promise;
    return original(descriptor);
  });
  const failure = new Error('validation settlement unavailable');
  g.device.popErrorScope.mockImplementationOnce(() => {
    throw failure;
  });
  const pending = prepareOnly(renderer);
  const result = expect(pending).rejects.toBe(failure);
  renderer.dispose();
  expect(g.device.destroy).not.toHaveBeenCalled();
  compile.resolve();
  await result;
  expect(g.device.destroy).toHaveBeenCalledOnce();
});

function paintSource(fill = '#ff0000'): GpuPreviewLayer['source'] {
  return {
    kind: 'paint',
    width: 32,
    height: 18,
    paint: {
      path: [],
      draw: { op: 'fillRect', args: [0, 0, 32, 18] },
      transform: [1, 0, 0, 1, 0, 0],
      style: {
        fill,
        stroke: '#000000',
        font: '10px sans-serif',
        lineWidth: 1,
        lineCap: 'butt',
        lineJoin: 'miter',
        miterLimit: 10,
        textAlign: 'start',
        textBaseline: 'alphabetic',
        direction: 'inherit',
      },
    },
  };
}

it('retains primitive pixels across fresh operand packets and placement changes', async () => {
  const g = graphics();
  const paint = { setTransform: vi.fn(), beginPath: vi.fn(), fillRect: vi.fn() };
  const original = OffscreenCanvas.prototype.getContext;
  vi.spyOn(OffscreenCanvas.prototype, 'getContext').mockImplementation(function (
    this: OffscreenCanvas,
    type: string
  ) {
    return type === '2d'
      ? (paint as unknown as OffscreenCanvasRenderingContext2D)
      : original.call(this, type as 'webgpu');
  } as typeof original);
  const renderer = await owner();
  await renderer.render(request([layer(paintSource())]));
  expect(paint.fillRect).toHaveBeenCalledTimes(1);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(1);
  await renderer.render(
    request([
      { ...layer(paintSource()), opacity: 0.4, rect: { x: 8, y: 5, width: 32, height: 18 } },
    ])
  );
  expect(paint.fillRect).toHaveBeenCalledTimes(1);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(1);
  await renderer.render(request([layer(paintSource('#00ff00'))]));
  expect(paint.fillRect).toHaveBeenCalledTimes(2);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(2);
});

it('rejects malformed primitive operands before changing texture ownership', async () => {
  const g = graphics();
  const renderer = await owner();
  const allocations = g.device.createTexture.mock.calls.length;
  const source = paintSource();
  if (!('kind' in source) || source.kind !== 'paint') throw new Error('Missing paint');
  source.paint.draw = { op: 'fillRect', args: [0, 0, Number.NaN, 18] };
  await expect(renderer.render(request([layer(source)]))).rejects.toThrow('paint operands');
  expect(g.device.createTexture).toHaveBeenCalledTimes(allocations);
  expect(g.queue.copyExternalImageToTexture).not.toHaveBeenCalled();
});

it('keeps materialized paint alive through aborted GPU completion', async () => {
  const g = graphics(),
    fence = deferred<void>();
  const paint = { setTransform: vi.fn(), beginPath: vi.fn(), fillRect: vi.fn() };
  const original = OffscreenCanvas.prototype.getContext;
  vi.spyOn(OffscreenCanvas.prototype, 'getContext').mockImplementation(function (
    this: OffscreenCanvas,
    type: string
  ) {
    return type === '2d'
      ? (paint as unknown as OffscreenCanvasRenderingContext2D)
      : original.call(this, type as 'webgpu');
  } as typeof original);
  const renderer = await owner();
  g.queue.onSubmittedWorkDone.mockReturnValue(fence.promise);
  const controller = new AbortController();
  const pending = renderer.render(request([layer(paintSource())], controller.signal));
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
  const uploaded = g.queue.copyExternalImageToTexture.mock.calls[0]![0].source as OffscreenCanvas;
  controller.abort();
  expect([uploaded.width, uploaded.height]).toEqual([32, 18]);
  fence.resolve();
  await rejected;
  expect([uploaded.width, uploaded.height]).toEqual([0, 0]);
});

it('prepares a pyramid per unfiltered group and refreshes dynamic groups next frame', async () => {
  const g = graphics();
  const renderer = await owner();
  const shared = group([layer()]);
  const other = group([layer()]);
  const layers = [
    { ...layer(shared), blur: 1 },
    { ...layer(shared), blur: 2 },
    { ...layer(other), blur: 1 },
  ];
  (await renderer.render(request(layers))).close();
  const pyramids = g.device.createTexture.mock.calls.filter(([d]) => (d.mipLevelCount ?? 1) > 1);
  expect(pyramids).toHaveLength(2);
  const expectedDraws = 2 + 3 + pyramids.reduce((sum, [d]) => sum + d.mipLevelCount!, 0);
  expect(g.pass.draw).toHaveBeenCalledTimes(expectedDraws);
  (await renderer.render(request(layers))).close();
  expect(g.pass.draw).toHaveBeenCalledTimes(2 * expectedDraws);
  renderer.dispose();
});

it('reuses completed static-group mips while preserving group drawing and invalidating edits', async () => {
  const g = graphics(),
    renderer = await owner();
  const child = { ...layer(), cache: { key: 'static', revision: {} } };
  const input = { ...layer(group([child])), blur: 1 };
  (await renderer.render(request([input]))).close();
  expect(g.pass.draw).toHaveBeenCalledTimes(9);
  (await renderer.render(request([input]))).close();
  expect(g.pass.draw).toHaveBeenCalledTimes(11);
  child.opacity = 0.5;
  (await renderer.render(request([input]))).close();
  expect(g.pass.draw).toHaveBeenCalledTimes(20);
  (await renderer.render(request([input]))).close();
  expect(g.pass.draw).toHaveBeenCalledTimes(22);
});

it.each(['encode', 'validation', 'cancel'] as const)(
  'does not accept changed mip contents after %s failure',
  async (failure) => {
    const g = graphics(),
      renderer = await owner();
    const child = { ...layer(), cache: { key: 'static', revision: {} } };
    const input = { ...layer(group([child])), blur: 1 };
    (await renderer.render(request([input]))).close();
    child.opacity = 0.5;
    const controller = new AbortController();
    const fence = deferred<void>();
    if (failure === 'encode') {
      let draws = 0;
      g.pass.draw.mockImplementation(() => {
        if (++draws === 2) throw new Error('partial mip encode');
      });
    } else if (failure === 'validation')
      g.device.popErrorScope.mockResolvedValueOnce({ message: 'invalid mip output' });
    else g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
    const pending = renderer.render(request([input], controller.signal));
    const rejected = expect(pending).rejects.toThrow(
      failure === 'cancel'
        ? /abort/i
        : failure === 'encode'
          ? 'partial mip encode'
          : 'invalid mip output'
    );
    if (failure === 'cancel') {
      await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(2));
      controller.abort();
      fence.resolve();
    }
    await rejected;
    g.pass.draw.mockImplementation(() => {});
    const before = g.pass.draw.mock.calls.length;
    (await renderer.render(request([input]))).close();
    expect(g.pass.draw.mock.calls.length - before).toBe(9);
  }
);

it.each([
  {
    scenario: 'verified Intel Gen9',
    info: { vendor: 'intel', architecture: 'gen-9', isFallbackAdapter: false },
    fused: true,
  },
  {
    scenario: 'fallback with the same adapter identity',
    info: { vendor: 'intel', architecture: 'gen-9', isFallbackAdapter: true },
    fused: false,
  },
  {
    scenario: 'another hardware architecture',
    info: { vendor: 'intel', architecture: 'gen-12', isFallbackAdapter: false },
    fused: false,
  },
  { scenario: 'adapter without identity', info: undefined, fused: false },
])('selects the exact Bloom plan for $scenario', async ({ info, fused }) => {
  const g = graphics();
  const adapter = await g.gpu.requestAdapter();
  if (info && adapter) Object.assign(adapter, { info });
  const renderer = await owner();
  const input: GpuPreviewLayer = {
    ...layer(),
    imageFilters: {
      stack: { version: 1, filters: [createSourceImageFilter('bloom', 'bloom')] },
      logical: { width: 64, height: 36 },
    },
  };

  (await renderer.render(request([input]))).close();
  const pipelines = g.device.createRenderPipelineAsync.mock.calls.map(
    ([descriptor]) => descriptor.fragment?.entryPoint
  );
  expect(pipelines.includes('fragmentKawaseBloom')).toBe(fused);
  renderer.dispose();
});

it.each(['css', 'image'] as const)(
  'regenerates mips after changing an outer %s filter on a static group',
  async (kind) => {
    const g = graphics(),
      renderer = await owner();
    const child = { ...layer(), cache: { key: 'static', revision: {} } };
    const input: GpuPreviewLayer = { ...layer(group([child])), blur: 1 };
    const color = createSourceImageFilter('color', 'outer');
    if (color.kind !== 'color') throw new Error('Expected color filter.');
    color.parameters.brightness = 0.75;
    if (kind === 'css') input.cssFilter = { brightness: 0.75 };
    else
      input.imageFilters = {
        stack: { version: 1, filters: [color] },
        logical: { width: 64, height: 36 },
      };
    (await renderer.render(request([input]))).close();
    const first = g.pass.draw.mock.calls.length;
    if (kind === 'css') input.cssFilter = { brightness: 0.5 };
    else color.parameters.brightness = 0.5;
    (await renderer.render(request([input]))).close();
    expect(g.pass.draw.mock.calls.length - first).toBe(first);
  }
);

function glTransitionFixture(g: ReturnType<typeof graphics>, name?: string) {
  const writeTexture = vi.fn();
  Object.assign(g.queue, { writeTexture });
  const descriptor = GL_TRANSITIONS.find((item) =>
    name ? item.name === name : item.textures.length > 0
  )!;
  const selection = createGlTransitionSelection(descriptor.name)!;
  const wgsl = new TextEncoder().encode(`// gl-transition:${descriptor.name}\n`);
  const hex = (sha: string) =>
    Uint8Array.from(sha.match(/../gu)!.map((byte) => Number.parseInt(byte, 16))).buffer;
  const digests = new Map<number, string>([
    [wgsl.byteLength, descriptor.implementation.wgsl.sha256],
  ]);
  const assets = new Map<string, Uint8Array<ArrayBuffer>>([
    [descriptor.implementation.wgsl.path, wgsl],
  ]);
  if (descriptor.geometry) {
    for (const [phase, asset] of [
      ['compute', descriptor.geometry.compute],
      ['fragment', descriptor.geometry.fragment],
    ] as const) {
      const code = new TextEncoder().encode(`// gl-transition:${descriptor.name}:${phase}\n`);
      assets.set(asset.path, code);
      digests.set(code.byteLength, asset.sha256);
    }
  }
  for (const name of descriptor.textures) {
    const resource = GL_TRANSITION_RESOURCES.find((entry) => entry.name === name)!;
    const pixels = new Uint8Array(resource.width * resource.height * 4);
    assets.set(resource.path, pixels);
    digests.set(pixels.byteLength, resource.sha256);
  }
  const digest = vi.fn(async (_algorithm: AlgorithmIdentifier, data: BufferSource) => {
    const length = data.byteLength;
    const expected = digests.get(length);
    if (!expected) throw new Error('Unexpected GL asset digest.');
    return hex(expected);
  });
  vi.stubGlobal('crypto', { subtle: { digest } });
  const fetcher = vi.fn(async (input: URL | RequestInfo) => {
    const path = new URL(String(input)).pathname.slice(1);
    const bytes = assets.get(path);
    if (!bytes) return new Response(null, { status: 404 });
    return new Response(bytes);
  });
  vi.stubGlobal('fetch', fetcher);
  const transitionGroup = (source = raster()): GpuPreviewGroup => ({
    kind: 'group',
    output: { width: 64, height: 36 },
    logical: { width: 64, height: 36 },
    layers: [layer(source), layer(source)],
    composition: { kind: 'gl-transition', selection, progress: 0.5 },
  });
  const glShaderCalls = () =>
    g.device.createShaderModule.mock.calls.filter(([descriptor]) =>
      descriptor.code.includes(`// gl-transition:${resolveGlTransition(selection)!.name}`)
    );
  return { descriptor, selection, wgsl, writeTexture, fetcher, transitionGroup, glShaderCalls };
}

it('retains the BloomDissolve mix raster in its frame slot only while the transition is active', async () => {
  const g = graphics();
  const gl = glTransitionFixture(g, 'BloomDissolve');
  const renderer = await owner({ prepareTransitions: true });
  const transition = gl.transitionGroup();
  const bloomFrame = request([layer(transition)]);
  const mixAllocations = () =>
    g.device.createTexture.mock.calls.flatMap(([description], index) =>
      Reflect.get(description, 'usage') === (0x04 | 0x08)
        ? [g.device.createTexture.mock.results[index]!.value]
        : []
    );
  try {
    (await renderer.render(bloomFrame)).close();
    expect(mixAllocations()).toHaveLength(1);
    const mixed = mixAllocations()[0]!;
    expect(mixed.destroy).not.toHaveBeenCalled();
    (await renderer.render(bloomFrame)).close();
    expect(mixAllocations()).toEqual([mixed]);
    expect(mixed.destroy).not.toHaveBeenCalled();
    const mixPasses = g.device.createCommandEncoder.mock.results.flatMap(({ value }) => {
      const encoder: ReturnType<typeof g.device.createCommandEncoder> = value;
      return encoder.beginComputePass.mock.results.map(({ value: pass }) => pass);
    });
    expect(mixPasses).toHaveLength(2);
    for (const pass of mixPasses) expect(pass.dispatchWorkgroups).toHaveBeenCalledWith(8, 5);
    (await renderer.render(request([layer()]))).close();
    expect(mixed.destroy).toHaveBeenCalledOnce();
  } finally {
    renderer.dispose();
  }
});

it.each([
  ['full-frame', 3],
  ['shared-sides', 2],
  ['side-opacity', 4],
  ['side-clip', 4],
  ['output-opacity', 4],
  ['output-overlay', 4],
  ['compatibility', 6],
] as const)('uses the required GL render targets for %s', async (scenario, passes) => {
  const g = graphics();
  const gl = glTransitionFixture(g);
  const renderer = await owner({ prepareTransitions: scenario !== 'compatibility' });
  const full = { x: 0, y: 0, width: 64, height: 36 };
  const left = group([layer(), layer()]);
  const right = scenario === 'shared-sides' ? left : group([layer(), layer()]);
  const transition = gl.transitionGroup();
  transition.layers = [
    {
      ...layer(left),
      rect: full,
      ...(scenario === 'side-opacity' ? { opacity: 0.6 } : {}),
      ...(scenario === 'side-clip' ? { clip: { rect: full, radius: 3 } } : {}),
    },
    { ...layer(right), rect: full },
  ];
  const root = {
    ...layer(transition),
    rect: full,
    opacity: scenario === 'output-opacity' ? 0.5 : 1,
  };
  const layers = scenario === 'output-overlay' ? [root, layer()] : [root];
  (await renderer.render(request(layers))).close();
  expect(g.pass.end).toHaveBeenCalledTimes(passes);
  expect(g.queue.submit).toHaveBeenCalledOnce();
});

it.each([false, true])(
  'samples a full fixed GL bitmap directly only when there is no clip (%s)',
  async (clip) => {
    const g = graphics();
    const gl = glTransitionFixture(g);
    class Bitmap {
      width = 64;
      height = 36;
    }
    vi.stubGlobal('ImageBitmap', Bitmap);
    const source = new Bitmap() as ImageBitmap;
    const renderer = await owner({ prepareTransitions: true });
    const full = { x: 0, y: 0, width: 64, height: 36 };
    const transition = gl.transitionGroup();
    transition.layers = [
      {
        ...layer(source),
        rect: full,
        cache: { key: 'preview-fixed-cut-endpoint', revision: source },
        ...(clip ? { clip: { rect: full, radius: 3 } } : {}),
      },
      { ...layer(group([layer()])), rect: full },
    ];
    (await renderer.render(request([{ ...layer(transition), rect: full }]))).close();
    expect(g.pass.end).toHaveBeenCalledTimes(clip ? 3 : 2);
  }
);

it('warms GL shaders without retaining sources or uploading lookup textures', async () => {
  const g = graphics();
  const gl = glTransitionFixture(g);
  const renderer = await owner({ reserve: g.reserve });
  const source = raster();
  const pending = prepareOnly(renderer, request([layer(gl.transitionGroup(source))]));
  Object.defineProperty(source, 'width', {
    get: () => {
      throw new Error('source released');
    },
  });
  await pending;
  expect(gl.glShaderCalls()).toHaveLength(1);
  expect(g.device.createTexture).not.toHaveBeenCalled();
  expect(gl.writeTexture).not.toHaveBeenCalled();
  expect(g.device.createBuffer).not.toHaveBeenCalled();
  expect(g.queue.submit).not.toHaveBeenCalled();
  expect(g.reserve).not.toHaveBeenCalled();
  await renderer.render(request([layer(gl.transitionGroup())]));
  expect(gl.glShaderCalls()).toHaveLength(1);
  expect(gl.writeTexture).toHaveBeenCalledTimes(gl.descriptor.textures.length);
  expect(g.queue.submit).toHaveBeenCalledOnce();
});

it('renders unrelated frames during pending GL asset loads and compilation', async () => {
  const g = graphics();
  const gl = glTransitionFixture(g);
  const renderer = await owner();
  const fetchGate = deferred<Response>();
  const compileGate = deferred<void>();
  gl.fetcher.mockImplementationOnce(() => fetchGate.promise);
  const originalCompile = g.device.createRenderPipelineAsync.getMockImplementation()!;
  g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    const module = g.device.createShaderModule.mock.calls.find(
      (_, index) =>
        g.device.createShaderModule.mock.results[index]!.value === descriptor.vertex.module
    )?.[0];
    if (module?.code.includes(`// gl-transition:${gl.descriptor.name}`)) await compileGate.promise;
    return originalCompile(descriptor);
  });
  const pending = renderer.prepareGlTransition!(gl.selection, new AbortController().signal);
  await vi.waitFor(() => expect(gl.fetcher).toHaveBeenCalledOnce());
  expect(g.device.pushErrorScope.mock.calls.length).toBe(g.device.popErrorScope.mock.calls.length);
  await renderer.render(request());
  expect(g.queue.submit).toHaveBeenCalledOnce();
  fetchGate.resolve(new Response(gl.wgsl));
  await vi.waitFor(() => expect(gl.glShaderCalls()).toHaveLength(1));
  expect(g.device.pushErrorScope.mock.calls.length).toBe(g.device.popErrorScope.mock.calls.length);
  await renderer.render(request());
  expect(g.queue.submit).toHaveBeenCalledTimes(2);
  compileGate.resolve();
  await pending;
});

it('shares in-flight advisory GL assets with foreground rendering', async () => {
  const g = graphics();
  const gl = glTransitionFixture(g);
  const renderer = await owner();
  const fetchGate = deferred<Response>();
  const defaultFetch = gl.fetcher.getMockImplementation()!;
  gl.fetcher.mockImplementation((input) => {
    const path = new URL(String(input)).pathname.slice(1);
    return path === gl.descriptor.implementation.wgsl.path
      ? fetchGate.promise
      : defaultFetch(input);
  });
  const advisory = renderer.prepareGlTransition!(gl.selection, new AbortController().signal);
  await vi.waitFor(() => expect(gl.fetcher).toHaveBeenCalledOnce());
  const foreground = renderer.render(request([layer(gl.transitionGroup())]));
  await Promise.resolve();
  fetchGate.resolve(new Response(gl.wgsl));
  await Promise.all([foreground, advisory]);
  const wgslFetches = gl.fetcher.mock.calls.filter(
    ([input]) => new URL(String(input)).pathname.slice(1) === gl.descriptor.implementation.wgsl.path
  );
  expect(wgslFetches).toHaveLength(1);
  expect(gl.glShaderCalls()).toHaveLength(1);
  expect(g.queue.submit).toHaveBeenCalledOnce();
});

it('blocks same-program foreground until GL validation settles and retries after rejection', async () => {
  const g = graphics();
  const gl = glTransitionFixture(g);
  const foregroundJoined = deferred<void>();
  const createTransitionGpu = glTransition.createGlTransitionGpu;
  vi.spyOn(glTransition, 'createGlTransitionGpu').mockImplementation((args) => {
    const backend = createTransitionGpu(args);
    return {
      ...backend,
      prepare(selection) {
        const prepared = backend.prepare(selection);
        foregroundJoined.resolve();
        return prepared;
      },
    };
  });
  const renderer = await owner();
  const scope = deferred<{ message: string } | null>();
  g.device.popErrorScope.mockReturnValueOnce(scope.promise);
  const advisory = renderer.prepareGlTransition!(gl.selection, new AbortController().signal);
  await vi.waitFor(() => expect(g.device.popErrorScope).toHaveBeenCalledOnce());
  const foreground = renderer.render(request([layer(gl.transitionGroup())]));
  await foregroundJoined.promise;
  expect(g.queue.submit).not.toHaveBeenCalled();
  expect(gl.fetcher).toHaveBeenCalledTimes(1);
  const advisoryError = expect(advisory).rejects.toMatchObject({
    name: 'GpuPreviewValidationError',
    message: 'invalid GL shader',
  });
  const foregroundError = expect(foreground).rejects.toMatchObject({
    name: 'GpuPreviewValidationError',
    message: 'invalid GL shader',
  });
  scope.resolve({ message: 'invalid GL shader' });
  await Promise.all([advisoryError, foregroundError]);
  expect(g.queue.submit).not.toHaveBeenCalled();
  await renderer.render(request());
  expect(g.queue.submit).toHaveBeenCalledOnce();
  await renderer.render(request([layer(gl.transitionGroup())]));
  expect(gl.glShaderCalls()).toHaveLength(2);
  expect(g.queue.submit).toHaveBeenCalledTimes(2);
});

it('releases a late GL reservation when another transition in the frame fails', async () => {
  const g = graphics();
  const gl = glTransitionFixture(g);
  const first = deferred<void>();
  const second = deferred<void>();
  const bothStarted = deferred<void>();
  const release = vi.fn();
  const failure = new Error('first transition failed');
  const createTransitionGpu = glTransition.createGlTransitionGpu;
  vi.spyOn(glTransition, 'createGlTransitionGpu').mockImplementation((args) => {
    const backend = createTransitionGpu(args);
    let started = 0;
    return {
      ...backend,
      async prepare(selection, frame) {
        if (++started === 1) {
          await first.promise;
        } else {
          bothStarted.resolve();
          await second.promise;
          frame!.retain({ release });
        }
        return backend.prepare(selection);
      },
    };
  });
  const renderer = await owner();
  const result = renderer.render(
    request([layer(gl.transitionGroup()), layer(gl.transitionGroup())])
  );
  const refusal = expect(result).rejects.toBe(failure);
  await bothStarted.promise;
  first.reject(failure);
  // Flush the rejected preparation and any slot cleanup before admitting its sibling.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  second.resolve();
  await refusal;
  expect(release).toHaveBeenCalledOnce();
  expect(g.queue.submit).not.toHaveBeenCalled();
});

it('preserves the original GL compiler rejection and retries on the same GPU', async () => {
  const g = graphics();
  const gl = glTransitionFixture(g);
  class PipelineFailure extends Error {
    readonly reason = 'internal';
  }
  vi.stubGlobal('GPUPipelineError', PipelineFailure);
  const renderer = await owner();
  const failure = new PipelineFailure('transition compilation failed');
  const original = g.device.createRenderPipelineAsync.getMockImplementation()!;
  let rejectGl = true;
  g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    if (rejectGl && descriptor.fragment?.entryPoint === 'main') {
      rejectGl = false;
      throw failure;
    }
    return original(descriptor);
  });

  const transition = request([layer(gl.transitionGroup())]);
  await expect(renderer.render(transition)).rejects.toBe(failure);
  expect(g.queue.submit).not.toHaveBeenCalled();
  (await renderer.render(request())).close();
  (await renderer.render(transition)).close();
  expect(g.queue.submit).toHaveBeenCalledTimes(2);
});

it('preserves typed device loss while a foreground GL shader is loading', async () => {
  const g = graphics();
  const gl = glTransitionFixture(g);
  const renderer = await owner();
  const fetchGate = deferred<Response>();
  gl.fetcher.mockImplementationOnce(() => fetchGate.promise);
  const pending = renderer.render(request([layer(gl.transitionGroup())]));
  await vi.waitFor(() => expect(gl.fetcher).toHaveBeenCalledOnce());
  g.lost.resolve({ message: 'device removed' });
  await g.lost.promise;
  fetchGate.resolve(new Response(gl.wgsl));

  await expect(pending).rejects.toMatchObject({
    name: 'GpuPreviewDeviceError',
    message: 'device removed',
  });
  expect(g.queue.submit).not.toHaveBeenCalled();
  expect(gl.glShaderCalls()).toHaveLength(0);
});

it('coordinates device disposal with pending advisory GL asset load without compiling after disposal', async () => {
  const g = graphics();
  const gl = glTransitionFixture(g);
  const renderer = await owner();
  const fetchGate = deferred<Response>();
  gl.fetcher.mockImplementationOnce(() => fetchGate.promise);
  const pending = renderer.prepareGlTransition!(gl.selection, new AbortController().signal);
  const rejected = expect(pending).rejects.toThrow('GPU preview is disposed.');
  await vi.waitFor(() => expect(gl.fetcher).toHaveBeenCalledOnce());
  renderer.dispose();
  expect(g.device.destroy).not.toHaveBeenCalled();
  fetchGate.resolve(new Response(gl.wgsl));
  await rejected;
  expect(gl.glShaderCalls()).toHaveLength(0);
  expect(g.device.destroy).toHaveBeenCalledOnce();
});

function filterShaderCalls(g: ReturnType<typeof graphics>) {
  return g.device.createShaderModule.mock.calls.filter(
    ([descriptor]) => descriptor.code === SOURCE_IMAGE_FILTER_SHADER
  );
}

function filterPipelineCalls(g: ReturnType<typeof graphics>) {
  return g.device.createRenderPipelineAsync.mock.calls.filter(([descriptor]) => {
    const index = g.device.createShaderModule.mock.results.findIndex(
      (result) => result.type === 'return' && result.value === descriptor.vertex.module
    );
    return (
      index >= 0 &&
      g.device.createShaderModule.mock.calls[index]?.[0].code === SOURCE_IMAGE_FILTER_SHADER
    );
  });
}

function filterLayer(
  filters: NonNullable<GpuPreviewLayer['imageFilters']>['stack']['filters']
): GpuPreviewLayer {
  return {
    ...layer(),
    imageFilters: {
      stack: { version: 1, filters },
      logical: { width: 64, height: 36 },
    },
  };
}

async function enableGen9Adapter(g: ReturnType<typeof graphics>) {
  const adapter = await g.gpu.requestAdapter();
  if (!adapter) throw new Error('Expected adapter.');
  Object.assign(adapter, {
    info: { vendor: 'intel', architecture: 'gen-9', isFallbackAdapter: false },
  });
}

it.each([
  { kind: 'color', fuseBloom: true, entries: [] },
  { kind: 'sepia', fuseBloom: true, entries: ['fragment'] },
  { kind: 'bloom', fuseBloom: false, entries: ['fragment'] },
  { kind: 'bloom', fuseBloom: true, entries: ['fragment', 'fragmentKawaseBloom'] },
] as const)(
  'prepares exact $kind graph programs (fusion $fuseBloom) without pixel work',
  async ({ kind, fuseBloom, entries }) => {
    const g = graphics();
    if (fuseBloom) await enableGen9Adapter(g);
    const renderer = await owner({ reserve: g.reserve });
    const input = request([filterLayer([createSourceImageFilter(kind, kind)])]);
    await prepareOnly(renderer, input);
    expect(filterPipelineCalls(g).map(([descriptor]) => descriptor.fragment?.entryPoint)).toEqual(
      entries
    );
    expect(g.device.createTexture).not.toHaveBeenCalled();
    expect(g.device.createBuffer).not.toHaveBeenCalled();
    expect(g.queue.submit).not.toHaveBeenCalled();
    expect(g.reserve).not.toHaveBeenCalled();
    (await renderer.render(input)).close();
    expect(filterPipelineCalls(g).map(([descriptor]) => descriptor.fragment?.entryPoint)).toEqual(
      entries
    );
  }
);

it('waits for source-filter compilation and declines dependent work after cancellation', async () => {
  const g = graphics();
  await enableGen9Adapter(g);
  const renderer = await owner();
  const compilation = deferred<void>();
  const original = g.device.createRenderPipelineAsync.getMockImplementation()!;
  g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    if (
      filterPipelineCalls(g).some(([call]) => call === descriptor) &&
      descriptor.fragment?.entryPoint === 'fragment'
    ) {
      await compilation.promise;
    }
    return original(descriptor);
  });
  const controller = new AbortController();
  const pending = prepareOnly(
    renderer,
    request([filterLayer([createSourceImageFilter('bloom', 'bloom')])], controller.signal)
  );
  const settled = vi.fn();
  const outcome = pending.then(settled, settled);
  try {
    await vi.waitFor(() => expect(filterPipelineCalls(g)).toHaveLength(1));
    controller.abort();
    expect(settled).not.toHaveBeenCalled();
    expect(g.queue.submit).not.toHaveBeenCalled();
  } finally {
    compilation.resolve();
    controller.abort();
  }
  await outcome;
  expect(settled).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'AbortError' }));
  expect(filterPipelineCalls(g).map(([descriptor]) => descriptor.fragment?.entryPoint)).toEqual([
    'fragment',
  ]);
});

it('shares source-filter programs across slots and keeps scratch ownership separate', async () => {
  const g = graphics();
  await enableGen9Adapter(g);
  const fences = [deferred<void>(), deferred<void>()];
  g.queue.onSubmittedWorkDone
    .mockReturnValueOnce(fences[0]!.promise)
    .mockReturnValueOnce(fences[1]!.promise);
  const renderer = await owner({ maximumInFlight: 2, reserve: g.reserve });
  const scratchTextures = () =>
    g.device.createTexture.mock.calls.flatMap(([descriptor], index) => {
      if (descriptor.format !== 'rgba16float') return [];
      const result = g.device.createTexture.mock.results[index];
      return result?.type === 'return' ? [result.value] : [];
    });
  const first = renderer.render(
    request([filterLayer([createSourceImageFilter('bloom', 'slot-a')])])
  );
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
  const firstScratch = scratchTextures();
  expect(firstScratch.length).toBeGreaterThan(0);

  const second = renderer.render(
    request([filterLayer([createSourceImageFilter('bloom', 'slot-b')])])
  );
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(2));
  const secondScratch = scratchTextures().slice(firstScratch.length);
  expect(secondScratch.length).toBe(firstScratch.length);
  expect(filterShaderCalls(g)).toHaveLength(1);
  expect(filterPipelineCalls(g).map(([descriptor]) => descriptor.fragment?.entryPoint)).toEqual([
    'fragment',
    'fragmentKawaseBloom',
  ]);
  expect(g.device.pushErrorScope.mock.calls.length).toBe(g.device.popErrorScope.mock.calls.length);

  fences[1]!.resolve();
  expect(await second).toBe(g.bitmaps[1]);
  // Reuse the completed second slot for a plain frame while the first slot stays in flight.
  expect(await renderer.render(request())).toBe(g.bitmaps[1]);
  for (const texture of secondScratch) expect(texture.destroy).toHaveBeenCalledOnce();
  for (const texture of firstScratch) expect(texture.destroy).not.toHaveBeenCalled();

  fences[0]!.resolve();
  expect(await first).toBe(g.bitmap);
  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
  for (const texture of [...firstScratch, ...secondScratch])
    expect(texture.destroy).toHaveBeenCalledOnce();
  for (const admission of g.reserve.mock.results)
    expect(admission.value.release).toHaveBeenCalledOnce();
});

it('compiles source-filter programs only when an active pass needs them', async () => {
  const g = graphics();
  await enableGen9Adapter(g);
  const renderer = await owner({ maximumInFlight: 2 });
  const disabled = createSourceImageFilter('blur', 'off');
  disabled.enabled = false;
  (await renderer.render(request())).close();
  (await renderer.render(request([filterLayer([disabled])]))).close();
  expect(filterShaderCalls(g)).toHaveLength(0);
  expect(filterPipelineCalls(g)).toHaveLength(0);

  const fences = [deferred<void>(), deferred<void>()];
  g.queue.onSubmittedWorkDone
    .mockReturnValueOnce(fences[0]!.promise)
    .mockReturnValueOnce(fences[1]!.promise);
  const first = renderer.render(
    request([filterLayer([createSourceImageFilter('blur', 'plain-a')])])
  );
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(3));
  const second = renderer.render(
    request([filterLayer([createSourceImageFilter('blur', 'plain-b')])])
  );
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(4));
  fences[0]!.resolve();
  fences[1]!.resolve();
  await Promise.all([first, second]);
  expect(filterShaderCalls(g)).toHaveLength(1);
  expect(filterPipelineCalls(g).map(([descriptor]) => descriptor.fragment?.entryPoint)).toEqual([
    'fragment',
  ]);
});

it.each(['compile', 'validation'] as const)(
  'retries a source-filter %s failure and retains the validated base shader',
  async (mode) => {
    const g = graphics();
    await enableGen9Adapter(g);
    const renderer = await owner({ maximumInFlight: 2 });
    const originalCompile = g.device.createRenderPipelineAsync.getMockImplementation()!;
    const originalPop = g.device.popErrorScope.getMockImplementation()!;
    let failBase = true;
    let failFused = false;
    let pendingValidationError: { message: string } | null = null;
    g.device.createRenderPipelineAsync.mockImplementation((descriptor) => {
      const index = g.device.createShaderModule.mock.results.findIndex(
        (result) => result.type === 'return' && result.value === descriptor.vertex.module
      );
      const isFilter =
        index >= 0 &&
        g.device.createShaderModule.mock.calls[index]?.[0].code === SOURCE_IMAGE_FILTER_SHADER;
      if (isFilter && failBase && descriptor.fragment?.entryPoint === 'fragment') {
        failBase = false;
        if (mode === 'compile') return Promise.reject(new Error('base filter compile failed'));
        pendingValidationError = { message: 'base filter validation failed' };
      }
      if (isFilter && failFused && descriptor.fragment?.entryPoint === 'fragmentKawaseBloom') {
        failFused = false;
        if (mode === 'compile') return Promise.reject(new Error('fused filter compile failed'));
        pendingValidationError = { message: 'fused filter validation failed' };
      }
      return originalCompile(descriptor);
    });
    g.device.popErrorScope.mockImplementation(() => {
      if (pendingValidationError) {
        const error = pendingValidationError;
        pendingValidationError = null;
        return Promise.resolve(error);
      }
      return originalPop();
    });

    const baseAttempt = renderer.render(
      request([filterLayer([createSourceImageFilter('blur', 'b1')])])
    );
    await expect(baseAttempt).rejects.toThrow(
      mode === 'compile' ? 'base filter compile failed' : 'base filter validation failed'
    );
    if (mode === 'validation') {
      await expect(baseAttempt).rejects.toHaveProperty('name', 'GpuPreviewValidationError');
      await expect(baseAttempt).rejects.not.toBeInstanceOf(GpuPreviewDeviceError);
    }
    expect(g.queue.submit).not.toHaveBeenCalled();

    (
      await renderer.render(request([filterLayer([createSourceImageFilter('blur', 'b2')])]))
    ).close();
    expect(g.queue.submit).toHaveBeenCalledOnce();
    expect(filterShaderCalls(g)).toHaveLength(2);
    expect(filterPipelineCalls(g).map(([descriptor]) => descriptor.fragment?.entryPoint)).toEqual([
      'fragment',
      'fragment',
    ]);

    failFused = true;
    const fusedAttempt = renderer.render(
      request([filterLayer([createSourceImageFilter('bloom', 'f1')])])
    );
    await expect(fusedAttempt).rejects.toThrow(
      mode === 'compile' ? 'fused filter compile failed' : 'fused filter validation failed'
    );
    if (mode === 'validation') {
      await expect(fusedAttempt).rejects.toHaveProperty('name', 'GpuPreviewValidationError');
      await expect(fusedAttempt).rejects.not.toBeInstanceOf(GpuPreviewDeviceError);
    }
    expect(g.queue.submit).toHaveBeenCalledOnce();

    // Already validated base remains reusable without recompiling after a fused-only failure.
    (
      await renderer.render(request([filterLayer([createSourceImageFilter('blur', 'b3')])]))
    ).close();
    expect(g.queue.submit).toHaveBeenCalledTimes(2);
    expect(filterShaderCalls(g)).toHaveLength(2);
    expect(filterPipelineCalls(g).map(([descriptor]) => descriptor.fragment?.entryPoint)).toEqual([
      'fragment',
      'fragment',
      'fragmentKawaseBloom',
    ]);

    (
      await renderer.render(request([filterLayer([createSourceImageFilter('bloom', 'f2')])]))
    ).close();
    expect(g.queue.submit).toHaveBeenCalledTimes(3);
    expect(filterShaderCalls(g)).toHaveLength(2);
    expect(filterPipelineCalls(g).map(([descriptor]) => descriptor.fragment?.entryPoint)).toEqual([
      'fragment',
      'fragment',
      'fragmentKawaseBloom',
      'fragmentKawaseBloom',
    ]);
    expect(g.device.pushErrorScope.mock.calls.length).toBe(
      g.device.popErrorScope.mock.calls.length
    );
  }
);

it('reports a device failure for an internal source-filter compile error', async () => {
  const g = graphics();
  class PipelineFailure extends Error {
    readonly reason = 'internal';
  }
  vi.stubGlobal('GPUPipelineError', PipelineFailure);
  const renderer = await owner({ maximumInFlight: 2 });
  const failure = new PipelineFailure('filter device pipeline failed');
  const originalCompile = g.device.createRenderPipelineAsync.getMockImplementation()!;
  g.device.createRenderPipelineAsync.mockImplementation((descriptor) => {
    const index = g.device.createShaderModule.mock.results.findIndex(
      (result) => result.type === 'return' && result.value === descriptor.vertex.module
    );
    const isFilter =
      index >= 0 &&
      g.device.createShaderModule.mock.calls[index]?.[0].code === SOURCE_IMAGE_FILTER_SHADER;
    if (isFilter && descriptor.fragment?.entryPoint === 'fragment') return Promise.reject(failure);
    return originalCompile(descriptor);
  });
  const pending = renderer.render(request([filterLayer([createSourceImageFilter('blur', 'b')])]));
  await expect(pending).rejects.toBeInstanceOf(GpuPreviewDeviceError);
  await expect(pending).rejects.toMatchObject({ cause: failure });
  expect(g.queue.submit).not.toHaveBeenCalled();
  expect(g.device.pushErrorScope.mock.calls.length).toBe(g.device.popErrorScope.mock.calls.length);
});

it('coordinates abort and disposal while shared source-filter compilation is pending', async () => {
  const g1 = graphics();
  const renderer1 = await owner({ maximumInFlight: 2, reserve: g1.reserve });
  const gate1 = deferred<void>();
  const originalCompile1 = g1.device.createRenderPipelineAsync.getMockImplementation()!;
  g1.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    const index = g1.device.createShaderModule.mock.results.findIndex(
      (result) => result.type === 'return' && result.value === descriptor.vertex.module
    );
    const isFilter =
      index >= 0 &&
      g1.device.createShaderModule.mock.calls[index]?.[0].code === SOURCE_IMAGE_FILTER_SHADER;
    if (isFilter && descriptor.fragment?.entryPoint === 'fragment') await gate1.promise;
    return originalCompile1(descriptor);
  });
  const controller = new AbortController();
  const aborted = renderer1.render(
    request([filterLayer([createSourceImageFilter('blur', 'aborted')])], controller.signal)
  );
  await vi.waitFor(() => expect(filterPipelineCalls(g1)).toHaveLength(1));
  controller.abort();
  gate1.resolve();
  await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });
  expect(g1.queue.submit).not.toHaveBeenCalled();
  expect(g1.transfer).not.toHaveBeenCalled();
  expect(renderer1.allocatedBytes).toBe(0);
  (
    await renderer1.render(request([filterLayer([createSourceImageFilter('blur', 'recovered')])]))
  ).close();
  expect(filterShaderCalls(g1)).toHaveLength(1);
  expect(filterPipelineCalls(g1)).toHaveLength(1);
  expect(g1.queue.submit).toHaveBeenCalledOnce();
  renderer1.dispose();

  const g2 = graphics();
  const renderer2 = await owner({ maximumInFlight: 2, reserve: g2.reserve });
  const gate2 = deferred<void>();
  const originalCompile2 = g2.device.createRenderPipelineAsync.getMockImplementation()!;
  g2.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    const index = g2.device.createShaderModule.mock.results.findIndex(
      (result) => result.type === 'return' && result.value === descriptor.vertex.module
    );
    const isFilter =
      index >= 0 &&
      g2.device.createShaderModule.mock.calls[index]?.[0].code === SOURCE_IMAGE_FILTER_SHADER;
    if (isFilter && descriptor.fragment?.entryPoint === 'fragment') await gate2.promise;
    return originalCompile2(descriptor);
  });
  const disposedRender = renderer2.render(
    request([filterLayer([createSourceImageFilter('blur', 'disposed')])])
  );
  const rejected = expect(disposedRender).rejects.toThrow('disposed');
  await vi.waitFor(() => expect(filterPipelineCalls(g2)).toHaveLength(1));
  renderer2.dispose();
  expect(g2.device.destroy).not.toHaveBeenCalled();
  gate2.resolve();
  await rejected;
  expect(g2.queue.submit).not.toHaveBeenCalled();
  expect(renderer2.allocatedBytes).toBe(0);
  expect(g2.device.destroy).toHaveBeenCalledOnce();
});

function fixedSharpenGlRequest(
  selection: NonNullable<ReturnType<typeof createGlTransitionSelection>>,
  options: {
    reuseToken?: object;
    fixedFilters?: NonNullable<GpuPreviewLayer['imageFilters']>['stack']['filters'];
    progress?: number;
    alphaMask?: GpuPreviewLayer['alphaMask'];
    gl?: boolean;
    signal?: AbortSignal;
  } = {}
) {
  const movingFilters = [createSourceImageFilter('sharpen', 'moving')];
  const fixedFilters = options.fixedFilters ?? [createSourceImageFilter('sharpen', 'fixed')];
  const movingLayer: GpuPreviewLayer = {
    ...layer(new VideoFrame(raster())),
    imageFilters: {
      stack: { version: 1, filters: movingFilters },
      logical: { width: 32, height: 18 },
    },
  };
  const fixedLayer: GpuPreviewLayer = {
    ...layer(new VideoFrame(raster())),
    imageFilters: {
      stack: { version: 1, filters: fixedFilters },
      logical: { width: 32, height: 18 },
      ...(options.reuseToken ? { reuseToken: options.reuseToken } : {}),
    },
    ...(options.alphaMask ? { alphaMask: options.alphaMask } : {}),
  };
  const compositionGroup: GpuPreviewGroup = {
    kind: 'group',
    output: { width: 64, height: 36 },
    logical: { width: 64, height: 36 },
    layers: [movingLayer, fixedLayer],
    ...(options.gl === false
      ? {}
      : {
          composition: {
            kind: 'gl-transition' as const,
            selection,
            progress: options.progress ?? 0.4,
          },
        }),
  };
  return request([layer(compositionGroup)], options.signal);
}

it('reuses a fixed plane only for a single Sharpen on GL presentation', async () => {
  const g = graphics();
  nativeFrames();
  const gl = glTransitionFixture(g);
  const renderer = await owner({ reserve: g.reserve });
  const surface = renderer.createSurface!(presentationCanvas().canvas);
  const token = Object.freeze({});

  await surface.present(fixedSharpenGlRequest(gl.selection, { reuseToken: token, progress: 0.3 }));
  const firstDraws = g.pass.draw.mock.calls.length;
  const firstWrites = g.queue.writeBuffer.mock.calls.length;
  const allocations = g.device.createTexture.mock.calls.length;

  await surface.present(fixedSharpenGlRequest(gl.selection, { reuseToken: token, progress: 0.6 }));
  expect(g.pass.draw.mock.calls.length - firstDraws).toBe(firstDraws - 1);
  expect(g.queue.writeBuffer.mock.calls.length - firstWrites).toBe(firstWrites - 1);
  expect(g.device.createTexture).toHaveBeenCalledTimes(allocations);

  // Downstream mask change still reuses the fixed source-plane Sharpen pass.
  const beforeMask = g.pass.draw.mock.calls.length;
  await surface.present(
    fixedSharpenGlRequest(gl.selection, {
      reuseToken: token,
      progress: 0.7,
      alphaMask: { source: raster(), rect: { x: 0, y: 0, width: 32, height: 18 } },
    })
  );
  expect(g.pass.draw.mock.calls.length - beforeMask).toBe(firstDraws - 1);

  // Changed Sharpen strength or any grain entry in the stack recomputes.
  const stronger = createSourceImageFilter('sharpen', 'fixed');
  if (stronger.kind !== 'sharpen') throw new Error('Expected Sharpen.');
  stronger.parameters.strength = 0.9;
  const beforeStrength = g.pass.draw.mock.calls.length;
  await surface.present(
    fixedSharpenGlRequest(gl.selection, { reuseToken: token, fixedFilters: [stronger] })
  );
  expect(g.pass.draw.mock.calls.length - beforeStrength).toBe(firstDraws);

  const neutralSepia = { ...createSourceImageFilter('sepia', 'neutral'), intensity: 0 };
  const beforeSecond = g.pass.draw.mock.calls.length;
  await surface.present(
    fixedSharpenGlRequest(gl.selection, {
      reuseToken: token,
      fixedFilters: [stronger, neutralSepia],
    })
  );
  expect(g.pass.draw.mock.calls.length - beforeSecond).toBe(firstDraws);

  await surface.present(
    fixedSharpenGlRequest(gl.selection, { reuseToken: token, fixedFilters: [stronger] })
  );
  const disabledGrain = createSourceImageFilter('grain', 'grain');
  disabledGrain.enabled = false;
  const beforeGrain = g.pass.draw.mock.calls.length;
  await surface.present(
    fixedSharpenGlRequest(gl.selection, {
      reuseToken: token,
      fixedFilters: [stronger, disabledGrain],
    })
  );
  expect(g.pass.draw.mock.calls.length - beforeGrain).toBe(firstDraws);

  // Re-warm on presentation, then verify bitmap render() and non-GL groups never reuse.
  await surface.present(fixedSharpenGlRequest(gl.selection, { reuseToken: token }));
  const beforeBitmap = g.pass.draw.mock.calls.length;
  (await renderer.render(fixedSharpenGlRequest(gl.selection, { reuseToken: token }))).close();
  expect(g.pass.draw.mock.calls.length - beforeBitmap).toBe(firstDraws);

  const beforeNonGl1 = g.pass.draw.mock.calls.length;
  await surface.present(fixedSharpenGlRequest(gl.selection, { reuseToken: token, gl: false }));
  const nonGlDraws = g.pass.draw.mock.calls.length - beforeNonGl1;
  const beforeNonGl2 = g.pass.draw.mock.calls.length;
  await surface.present(fixedSharpenGlRequest(gl.selection, { reuseToken: token, gl: false }));
  expect(g.pass.draw.mock.calls.length - beforeNonGl2).toBe(nonGlDraws);
});

it('keeps fixed-side single-Sharpen reuse isolated across concurrent slots', async () => {
  const g = graphics();
  nativeFrames();
  const gl = glTransitionFixture(g);
  const renderer = await owner({ maximumInFlight: 2, reserve: g.reserve });
  const surfaces = [
    renderer.createSurface!(presentationCanvas().canvas),
    renderer.createSurface!(presentationCanvas().canvas),
  ];
  const token = Object.freeze({});
  const slot0Fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(slot0Fence.promise);

  const slot0Warm = surfaces[0]!.present(
    fixedSharpenGlRequest(gl.selection, { reuseToken: token })
  );
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
  const coldDraws = g.pass.draw.mock.calls.length;

  // Slot 1 warms independently while Slot 0 is in flight, then hits on its own second frame.
  await surfaces[1]!.present(fixedSharpenGlRequest(gl.selection, { reuseToken: token }));
  expect(g.pass.draw.mock.calls.length - coldDraws).toBe(coldDraws);
  const beforeSlot1Hit = g.pass.draw.mock.calls.length;
  await surfaces[1]!.present(fixedSharpenGlRequest(gl.selection, { reuseToken: token }));
  expect(g.pass.draw.mock.calls.length - beforeSlot1Hit).toBe(coldDraws - 1);

  slot0Fence.resolve();
  await slot0Warm;
  const beforeSlot0Hit = g.pass.draw.mock.calls.length;
  await surfaces[0]!.present(fixedSharpenGlRequest(gl.selection, { reuseToken: token }));
  expect(g.pass.draw.mock.calls.length - beforeSlot0Hit).toBe(coldDraws - 1);
});

it.each(['encode', 'validation', 'cancel'] as const)(
  'invalidates fixed-side single-Sharpen reuse after %s failure',
  async (failure) => {
    const g = graphics();
    nativeFrames();
    const gl = glTransitionFixture(g);
    const renderer = await owner();
    const surface = renderer.createSurface!(presentationCanvas().canvas);
    const token = Object.freeze({});

    await surface.present(fixedSharpenGlRequest(gl.selection, { reuseToken: token }));
    const coldDraws = g.pass.draw.mock.calls.length;

    const controller = new AbortController();
    const fence = deferred<void>();
    if (failure === 'encode') {
      let count = 0;
      g.pass.draw.mockImplementation(() => {
        if (++count === 3) throw new Error('partial sharpen encode');
      });
    } else if (failure === 'validation') {
      g.device.popErrorScope.mockResolvedValueOnce({ message: 'invalid sharpen output' });
    } else {
      g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
    }

    const failed = surface.present(
      fixedSharpenGlRequest(gl.selection, { reuseToken: token, signal: controller.signal })
    );
    const rejected = expect(failed).rejects.toThrow(
      failure === 'cancel'
        ? /abort/i
        : failure === 'encode'
          ? 'partial sharpen encode'
          : 'invalid sharpen output'
    );
    if (failure === 'cancel') {
      await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(2));
      controller.abort();
      fence.resolve();
    }
    await rejected;
    g.pass.draw.mockImplementation(() => {});

    const beforeRecovery = g.pass.draw.mock.calls.length;
    await surface.present(fixedSharpenGlRequest(gl.selection, { reuseToken: token }));
    expect(g.pass.draw.mock.calls.length - beforeRecovery).toBe(coldDraws);

    const beforeHit = g.pass.draw.mock.calls.length;
    await surface.present(fixedSharpenGlRequest(gl.selection, { reuseToken: token }));
    expect(g.pass.draw.mock.calls.length - beforeHit).toBe(coldDraws - 1);
  }
);

function staticFreezeRequest(
  filters: NonNullable<GpuPreviewLayer['imageFilters']>['stack']['filters'],
  options: {
    reuseToken?: object;
    frame?: VideoFrame;
    projectTime?: number;
    alphaMask?: GpuPreviewLayer['alphaMask'];
    extraLayers?: readonly GpuPreviewLayer[];
    signal?: AbortSignal;
  } = {}
) {
  const frame = options.frame ?? new VideoFrame(raster());
  const mainLayer: GpuPreviewLayer = {
    ...layer(frame),
    imageFilters: {
      stack: { version: 1, filters },
      logical: { width: 32, height: 18 },
      ...(options.projectTime === undefined ? {} : { projectTime: options.projectTime }),
      ...(options.reuseToken
        ? { reuseToken: options.reuseToken, reuseMode: 'static-program' as const }
        : {}),
    },
    ...(options.alphaMask ? { alphaMask: options.alphaMask } : {}),
  };
  return request([mainLayer, ...(options.extraLayers ?? [])], options.signal);
}

it('reuses static source filter programs across single and multistep passes on both slots', async () => {
  const g = graphics();
  nativeFrames();
  const renderer = await owner({ maximumInFlight: 2, reserve: g.reserve });
  const surfaces = [
    renderer.createSurface!(presentationCanvas().canvas),
    renderer.createSurface!(presentationCanvas().canvas),
  ];
  const token = Object.freeze({});
  const blurBloom = [createSourceImageFilter('blur', 'b'), createSourceImageFilter('bloom', 'bl')];
  const slot0Fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(slot0Fence.promise);

  const slot0Warm = surfaces[0]!.present(
    staticFreezeRequest(blurBloom, { reuseToken: token, projectTime: 1 })
  );
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
  const coldDraws = g.pass.draw.mock.calls.length;
  expect(coldDraws).toBeGreaterThan(3);

  await surfaces[1]!.present(staticFreezeRequest(blurBloom, { reuseToken: token, projectTime: 1 }));
  expect(g.pass.draw.mock.calls.length - coldDraws).toBe(coldDraws);
  const allocations = g.device.createTexture.mock.calls.length;
  const bytes = renderer.allocatedBytes;

  // Slot 1 hits with only the final composite draw (0 native copy draws, 0 filter draws).
  const beforeSlot1Hit = g.pass.draw.mock.calls.length;
  await surfaces[1]!.present(
    staticFreezeRequest(blurBloom, {
      reuseToken: token,
      projectTime: 2,
      alphaMask: { source: raster(), rect: { x: 0, y: 0, width: 32, height: 18 } },
    })
  );
  expect(g.pass.draw.mock.calls.length - beforeSlot1Hit).toBe(1);
  expect(renderer.allocatedBytes).toBeGreaterThanOrEqual(bytes);

  slot0Fence.resolve();
  await slot0Warm;
  const beforeSlot0Hit = g.pass.draw.mock.calls.length;
  await surfaces[0]!.present(staticFreezeRequest(blurBloom, { reuseToken: token, projectTime: 2 }));
  expect(g.pass.draw.mock.calls.length - beforeSlot0Hit).toBe(1);
  expect(g.device.createTexture.mock.calls.length).toBeLessThanOrEqual(allocations + 1);

  // Disabled grain preserves static reuse when the effective compiled program is identical.
  const disabledGrain = createSourceImageFilter('grain', 'g');
  disabledGrain.enabled = false;
  const beforeDisabledGrain = g.pass.draw.mock.calls.length;
  await surfaces[0]!.present(
    staticFreezeRequest([...blurBloom, disabledGrain], { reuseToken: token, projectTime: 3 })
  );
  expect(g.pass.draw.mock.calls.length - beforeDisabledGrain).toBe(1);

  // Active grain never reuses and always executes native copy + filter passes.
  const activeGrain = createSourceImageFilter('grain', 'g-on');
  const beforeGrain1 = g.pass.draw.mock.calls.length;
  await surfaces[0]!.present(
    staticFreezeRequest([...blurBloom, activeGrain], { reuseToken: token, projectTime: 4 })
  );
  const grainDraws = g.pass.draw.mock.calls.length - beforeGrain1;
  const beforeGrain2 = g.pass.draw.mock.calls.length;
  await surfaces[0]!.present(
    staticFreezeRequest([...blurBloom, activeGrain], { reuseToken: token, projectTime: 4.1 })
  );
  expect(g.pass.draw.mock.calls.length - beforeGrain2).toBe(grainDraws);

  // Single-pass Sharpen warms and hits, then misses on changed duration or token.
  const sharpen = [createSourceImageFilter('sharpen', 's')];
  const beforeSharpenWarm = g.pass.draw.mock.calls.length;
  await surfaces[0]!.present(staticFreezeRequest(sharpen, { reuseToken: token }));
  const sharpenCold = g.pass.draw.mock.calls.length - beforeSharpenWarm;
  const beforeSharpenHit = g.pass.draw.mock.calls.length;
  await surfaces[0]!.present(staticFreezeRequest(sharpen, { reuseToken: token }));
  expect(g.pass.draw.mock.calls.length - beforeSharpenHit).toBe(1);

  const differentDuration = new VideoFrame(raster());
  Object.assign(differentDuration, { duration: 16_667 });
  const beforeDurationMiss = g.pass.draw.mock.calls.length;
  await surfaces[0]!.present(
    staticFreezeRequest(sharpen, { reuseToken: token, frame: differentDuration })
  );
  expect(g.pass.draw.mock.calls.length - beforeDurationMiss).toBe(sharpenCold);

  const beforeTokenMiss = g.pass.draw.mock.calls.length;
  await surfaces[0]!.present(staticFreezeRequest(sharpen, { reuseToken: Object.freeze({}) }));
  expect(g.pass.draw.mock.calls.length - beforeTokenMiss).toBe(sharpenCold);
});

it('never reuses a static filtered source across different physical raster demands', async () => {
  const g = graphics();
  nativeFrames();
  const renderer = await owner({ reserve: g.reserve });
  const surface = renderer.createSurface!(presentationCanvas().canvas);
  const token = Object.freeze({});
  const filters = [createSourceImageFilter('sharpen', 's')];
  const draw = staticFreezeRequest(filters, { reuseToken: token });
  const small = { ...draw, sourceRasterPixelLimit: 16 * 9 };
  const count = async (input: Parameters<typeof surface.present>[0]) => {
    const before = g.pass.draw.mock.calls.length;
    await surface.present(input);
    return g.pass.draw.mock.calls.length - before;
  };
  expect(await count(small)).toBe(3);
  expect(await count(small)).toBe(1);
  expect(await count(draw)).toBe(3);
  expect(await count(draw)).toBe(1);
  expect(await count(small)).toBe(3);
});

it('skips cropped NV12 native copy only for sole non-GL static-program consumers', async () => {
  const g = graphics();
  nativeFrames();
  const renderer = await owner({ reserve: g.reserve });
  const surface = renderer.createSurface!(presentationCanvas().canvas);
  const token = Object.freeze({});
  const sharpen = [createSourceImageFilter('sharpen', 's')];

  // Sole cropped NV12 consumer: warm = native(1) + sharpen(1) + final(1) = 3; hit = final(1).
  await surface.present(staticFreezeRequest(sharpen, { reuseToken: token }));
  expect(g.pass.draw).toHaveBeenCalledTimes(3);
  const beforeSoleHit = g.pass.draw.mock.calls.length;
  await surface.present(staticFreezeRequest(sharpen, { reuseToken: token }));
  expect(g.pass.draw.mock.calls.length - beforeSoleHit).toBe(1);

  // Aliased cropped NV12 (filtered + unfiltered layer): native(1) must still run, sharpen skipped.
  const aliasedToken = Object.freeze({});
  const sharedFrame = new VideoFrame(raster());
  const beforeAliasedWarm = g.pass.draw.mock.calls.length;
  await surface.present(
    staticFreezeRequest(sharpen, {
      reuseToken: aliasedToken,
      frame: sharedFrame,
      extraLayers: [layer(sharedFrame)],
    })
  );
  const aliasedWarmDraws = g.pass.draw.mock.calls.length - beforeAliasedWarm;
  expect(aliasedWarmDraws).toBe(4);
  const beforeAliasedHit = g.pass.draw.mock.calls.length;
  await surface.present(
    staticFreezeRequest(sharpen, {
      reuseToken: aliasedToken,
      frame: sharedFrame,
      extraLayers: [layer(sharedFrame)],
    })
  );
  expect(g.pass.draw.mock.calls.length - beforeAliasedHit).toBe(3);

  // Shared GpuPreviewGroup referencing one VideoFrame twice deduplicates as count === 1.
  const sharedGroupToken = Object.freeze({});
  const wrapped = group([
    {
      ...layer(new VideoFrame(raster())),
      imageFilters: {
        stack: { version: 1, filters: sharpen },
        logical: { width: 32, height: 18 },
        reuseToken: sharedGroupToken,
        reuseMode: 'static-program',
      },
    },
  ]);
  const sharedGroupReq = () => request([layer(wrapped), { ...layer(wrapped), opacity: 0.5 }]);
  const beforeSharedGroupWarm = g.pass.draw.mock.calls.length;
  await surface.present(sharedGroupReq());
  const sharedGroupWarmDraws = g.pass.draw.mock.calls.length - beforeSharedGroupWarm;
  const beforeSharedGroupHit = g.pass.draw.mock.calls.length;
  await surface.present(sharedGroupReq());
  expect(g.pass.draw.mock.calls.length - beforeSharedGroupHit).toBe(sharedGroupWarmDraws - 2);

  // Conservative alias behavior on direct non-native VideoFrame (needsNativeRgbSource === false):
  // sole consumer skips decoded copy + sharpen; aliased consumer keeps decoded copy and reuses sharpen.
  const directFrame = () => Object.assign(new VideoFrame(raster()), { format: 'RGBA' as const });
  const directToken = Object.freeze({});
  const beforeDirectWarm = g.pass.draw.mock.calls.length;
  await surface.present(
    staticFreezeRequest(sharpen, { reuseToken: directToken, frame: directFrame() })
  );
  expect(g.pass.draw.mock.calls.length - beforeDirectWarm).toBe(3);
  const beforeDirectHit = g.pass.draw.mock.calls.length;
  await surface.present(
    staticFreezeRequest(sharpen, { reuseToken: directToken, frame: directFrame() })
  );
  expect(g.pass.draw.mock.calls.length - beforeDirectHit).toBe(1);

  const aliasedDirectToken = Object.freeze({});
  const sharedDirect = directFrame();
  const beforeAliasedDirectWarm = g.pass.draw.mock.calls.length;
  await surface.present(
    staticFreezeRequest(sharpen, {
      reuseToken: aliasedDirectToken,
      frame: sharedDirect,
      extraLayers: [layer(sharedDirect)],
    })
  );
  expect(g.pass.draw.mock.calls.length - beforeAliasedDirectWarm).toBe(4);
  const beforeAliasedDirectHit = g.pass.draw.mock.calls.length;
  await surface.present(
    staticFreezeRequest(sharpen, {
      reuseToken: aliasedDirectToken,
      frame: sharedDirect,
      extraLayers: [layer(sharedDirect)],
    })
  );
  expect(g.pass.draw.mock.calls.length - beforeAliasedDirectHit).toBe(3);
});

it.each(['encode', 'validation', 'cancel'] as const)(
  'invalidates static-program reuse after %s failure and clears on disposal',
  async (failure) => {
    const g = graphics();
    nativeFrames();
    const renderer = await owner({ reserve: g.reserve });
    const surface = renderer.createSurface!(presentationCanvas().canvas);
    const token = Object.freeze({});
    const sharpen = [createSourceImageFilter('sharpen', 's')];

    await surface.present(staticFreezeRequest(sharpen, { reuseToken: token }));
    const coldDraws = g.pass.draw.mock.calls.length;

    const controller = new AbortController();
    const fence = deferred<void>();
    if (failure === 'encode') {
      g.pass.draw.mockImplementationOnce(() => {
        throw new Error('static filter encode failed');
      });
    } else if (failure === 'validation') {
      g.device.popErrorScope.mockResolvedValueOnce({ message: 'invalid static filter output' });
    } else {
      g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
    }

    const failed = surface.present(
      staticFreezeRequest(sharpen, { reuseToken: token, signal: controller.signal })
    );
    const rejected = expect(failed).rejects.toThrow(
      failure === 'cancel'
        ? /abort/i
        : failure === 'encode'
          ? 'static filter encode failed'
          : 'invalid static filter output'
    );
    if (failure === 'cancel') {
      await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(2));
      controller.abort();
      fence.resolve();
    }
    await rejected;
    g.pass.draw.mockImplementation(() => {});

    const beforeRecovery = g.pass.draw.mock.calls.length;
    await surface.present(staticFreezeRequest(sharpen, { reuseToken: token }));
    expect(g.pass.draw.mock.calls.length - beforeRecovery).toBe(coldDraws);

    const beforeHit = g.pass.draw.mock.calls.length;
    await surface.present(staticFreezeRequest(sharpen, { reuseToken: token }));
    expect(g.pass.draw.mock.calls.length - beforeHit).toBe(1);

    renderer.dispose();
    expect(renderer.allocatedBytes).toBe(0);
  }
);

it('prepares the video filter pass without pixels and reuses all programs on its first draw', async () => {
  const g = graphics();
  nativeFrames();
  const renderer = await owner();
  const signal = new AbortController().signal;
  g.device.createRenderPipelineAsync.mockClear();
  g.device.createTexture.mockClear();
  await renderer.prepareSourcePrepass!(signal);
  expect(g.device.createRenderPipelineAsync).toHaveBeenCalledTimes(3);
  expect(g.device.createTexture).not.toHaveBeenCalled();
  expect(g.device.importExternalTexture).not.toHaveBeenCalled();
  expect(g.queue.submit).not.toHaveBeenCalled();
  const source = new VideoFrame(raster());
  const filtered = filterLayer([createSourceImageFilter('sharpen', 'first')]);
  const image = await renderer.render(request([{ ...filtered, source }], signal));
  image.close();
  source.close();
  expect(g.queue.submit).toHaveBeenCalledOnce();
  expect(g.device.createRenderPipelineAsync).toHaveBeenCalledTimes(3);
});

it('shares early source-filter compilation across requests and holds the device until it settles', async () => {
  const g = graphics();
  const renderer = await owner();
  g.device.createRenderPipelineAsync.mockClear();
  g.device.createTexture.mockClear();
  const gate = deferred<void>();
  const compile = g.device.createRenderPipelineAsync.getMockImplementation()!;
  g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    await gate.promise;
    return compile(descriptor);
  });
  try {
    const first = renderer.prepareSourceImageFilterPipeline!();
    const second = renderer.prepareSourceImageFilterPipeline!();
    expect(g.device.createShaderModule).toHaveBeenCalledWith({ code: SOURCE_IMAGE_FILTER_SHADER });
    expect(g.device.createRenderPipelineAsync).toHaveBeenCalledOnce();
    expect(g.device.createTexture).not.toHaveBeenCalled();
    renderer.dispose();
    expect(g.device.destroy).not.toHaveBeenCalled();
    gate.resolve();
    await Promise.all([first, second]);
    expect(g.device.destroy).toHaveBeenCalledOnce();
  } finally {
    gate.resolve();
  }
});

it.each([false, true])(
  'precompiles only the supported active Bloom entry point, fusion %s',
  async (fused) => {
    const g = graphics();
    const adapter = await g.gpu.requestAdapter();
    if (fused && adapter)
      Object.assign(adapter, {
        info: { vendor: 'intel', architecture: 'gen-9', isFallbackAdapter: false },
      });
    const renderer = await owner();
    g.device.createRenderPipelineAsync.mockClear();
    g.device.createTexture.mockClear();
    await Promise.all([
      renderer.prepareSourceImageFilterPipeline!(true),
      renderer.prepareSourceImageFilterPipeline!(true),
    ]);
    expect(
      g.device.createRenderPipelineAsync.mock.calls.map(([desc]) => desc.fragment?.entryPoint)
    ).toEqual(fused ? ['fragment', 'fragmentKawaseBloom'] : ['fragment']);
    expect(g.device.createTexture).not.toHaveBeenCalled();
  }
);

it('warms the procedural border program once without textures and reuses it on the first drawn border', async () => {
  const g = graphics();
  const renderer = await owner();
  const compiled = g.device.createRenderPipelineAsync.mock.calls.length;
  const textures = g.device.createTexture.mock.calls.length;
  renderer.warmBorderPipeline?.();
  renderer.warmBorderPipeline?.();
  expect(g.device.createRenderPipelineAsync).toHaveBeenCalledTimes(compiled);
  const code = gpuPreviewShader(false, false, false, { border: true, clip: false, tint: false });
  await vi.waitFor(() => expect(g.device.createShaderModule).toHaveBeenCalledWith({ code }));
  expect(g.device.createRenderPipelineAsync).toHaveBeenCalledTimes(compiled + 1);
  expect(g.device.createTexture).toHaveBeenCalledTimes(textures);
  const bounds = { x: 2, y: 2, width: 52, height: 28 };
  await renderer.render(
    request([
      {
        ...layer(),
        rect: bounds,
        border: {
          bounds,
          width: 2,
          radius: 3,
          start: 0,
          end: 1,
          style: 'dashed',
          dashOffset: 1,
          perimeter: 155,
          windowClip: { rect: bounds, radius: 0 },
        },
      },
    ])
  );
  expect(g.device.createRenderPipelineAsync).toHaveBeenCalledTimes(compiled + 1);
  expect(g.pass.draw).toHaveBeenCalledWith(24);
  renderer.dispose();
});

it('warms the direct alpha mask for external video and reuses it on the first masked frame', async () => {
  const g = graphics();
  const renderer = await owner();
  const compiled = g.device.createRenderPipelineAsync.mock.calls.length;
  const textures = g.device.createTexture.mock.calls.length;
  renderer.warmMaskedVideoPipeline?.();
  renderer.warmMaskedVideoPipeline?.();
  expect(g.device.createRenderPipelineAsync).toHaveBeenCalledTimes(compiled);
  const code = gpuPreviewShader(true, false, true);
  await vi.waitFor(() => expect(g.device.createShaderModule).toHaveBeenCalledWith({ code }));
  expect(g.device.createRenderPipelineAsync).toHaveBeenCalledTimes(compiled + 1);
  expect(g.device.createTexture).toHaveBeenCalledTimes(textures);

  const video = new VideoFrame(raster());
  await renderer.render(
    request([
      {
        ...layer(video),
        alphaMask: {
          source: raster(),
          rect: { x: 0, y: 0, width: 64, height: 36 },
        },
      },
    ])
  );
  expect(g.device.createRenderPipelineAsync).toHaveBeenCalledTimes(compiled + 1);
  expect(g.device.importExternalTexture).toHaveBeenCalledOnce();
  video.close();
  renderer.dispose();
});

it.each([undefined, 'alpha-mask'] as const)(
  'deduplicates advisory raster-effects compilation for %s without delaying another draw',
  async (masking) => {
    const g = graphics();
    const renderer = await owner();
    expect(renderer.warmRasterEffectsPipeline).toBeTypeOf('function');
    const effectsCode = gpuPreviewShader(false, true, masking === 'alpha-mask');
    const effectsGate = deferred<void>();
    const originalCompile = g.device.createRenderPipelineAsync.getMockImplementation()!;
    let effectsCompiles = 0;
    g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
      const module = g.device.createShaderModule.mock.calls.find(
        (_, index) =>
          g.device.createShaderModule.mock.results[index]!.value === descriptor.vertex.module
      )?.[0];
      if (module?.code === effectsCode) {
        effectsCompiles++;
        await effectsGate.promise;
      }
      return originalCompile(descriptor);
    });

    renderer.warmRasterEffectsPipeline!(masking);
    renderer.warmRasterEffectsPipeline!(masking);
    expect(effectsCompiles).toBe(0);
    expect(g.device.pushErrorScope).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(effectsCompiles).toBe(1));
    expect(g.device.pushErrorScope).not.toHaveBeenCalled();
    expect(g.device.popErrorScope).not.toHaveBeenCalled();

    await renderer.render(request());
    expect(g.queue.submit).toHaveBeenCalledOnce();

    const lensLayer: GpuPreviewLayer = {
      ...layer(),
      ...(masking === 'alpha-mask'
        ? { alphaMask: { source: raster(), rect: { x: 0, y: 0, width: 32, height: 18 } } }
        : {}),
      lens: {
        bounds: { x: 0, y: 0, width: 32, height: 18 },
        scale: 1.6,
        optics: 'flat',
        edgeWidth: 0,
        corner: 'circle',
      },
    };
    const foregroundLens = renderer.render(request([lensLayer]));
    await Promise.resolve();
    expect(effectsCompiles).toBe(1);

    effectsGate.resolve();
    await foregroundLens;
    expect(g.queue.submit).toHaveBeenCalledTimes(2);

    renderer.warmRasterEffectsPipeline!(masking);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await renderer.render(request([lensLayer]));
    expect(effectsCompiles).toBe(1);
  }
);

it('evicts only a rejected advisory raster-effects entry for foreground retry and disposes safely', async () => {
  const effectsCode = gpuPreviewShader(false, true, false, { clip: false, tint: false });
  const lensLayer = (): GpuPreviewLayer => ({
    ...layer(),
    lens: {
      bounds: { x: 0, y: 0, width: 32, height: 18 },
      scale: 1.6,
      optics: 'flat',
      edgeWidth: 0,
      corner: 'circle',
    },
  });

  // 1. Rejected advisory compile evicts only its own entry; ordinary cache stays intact and foreground retries.
  const g1 = graphics();
  const renderer1 = await owner();
  await renderer1.render(request());
  const ordinaryCompilesBefore = g1.device.createRenderPipelineAsync.mock.calls.length;
  const originalCompile1 = g1.device.createRenderPipelineAsync.getMockImplementation()!;
  let effectsAttempts = 0;
  g1.device.createRenderPipelineAsync.mockImplementation((descriptor) => {
    const module = g1.device.createShaderModule.mock.calls.find(
      (_, index) =>
        g1.device.createShaderModule.mock.results[index]!.value === descriptor.vertex.module
    )?.[0];
    if (module?.code === effectsCode) {
      effectsAttempts++;
      if (effectsAttempts === 1) return Promise.reject(new Error('transient advisory failure'));
    }
    return originalCompile1(descriptor);
  });
  renderer1.warmRasterEffectsPipeline!();
  await vi.waitFor(() => expect(effectsAttempts).toBe(1));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await renderer1.render(request());
  expect(g1.device.createRenderPipelineAsync).toHaveBeenCalledTimes(ordinaryCompilesBefore + 1);
  await renderer1.render(request([lensLayer()]));
  expect(effectsAttempts).toBe(2);
  renderer1.dispose();

  // 2. Disposal before the scheduled task fires destroys immediately without compiling.
  const g2 = graphics();
  const renderer2 = await owner();
  const compilesBefore2 = g2.device.createRenderPipelineAsync.mock.calls.length;
  renderer2.warmRasterEffectsPipeline!();
  renderer2.dispose();
  expect(g2.device.destroy).toHaveBeenCalledOnce();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(g2.device.createRenderPipelineAsync).toHaveBeenCalledTimes(compilesBefore2);

  // 3. Disposal while advisory compile is in flight waits for settlement before destroying the device.
  const g3 = graphics();
  const renderer3 = await owner();
  const inFlightGate = deferred<void>();
  const originalCompile3 = g3.device.createRenderPipelineAsync.getMockImplementation()!;
  let started3 = false;
  g3.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    const module = g3.device.createShaderModule.mock.calls.find(
      (_, index) =>
        g3.device.createShaderModule.mock.results[index]!.value === descriptor.vertex.module
    )?.[0];
    if (module?.code === effectsCode) {
      started3 = true;
      await inFlightGate.promise;
    }
    return originalCompile3(descriptor);
  });
  renderer3.warmRasterEffectsPipeline!();
  await vi.waitFor(() => expect(started3).toBe(true));
  renderer3.dispose();
  expect(g3.device.destroy).not.toHaveBeenCalled();
  inFlightGate.reject(new Error('cancelled during dispose'));
  await vi.waitFor(() => expect(g3.device.destroy).toHaveBeenCalledOnce());
});

it.each(['legacy warm', 'managed raster', 'managed graph'] as const)(
  '%s: retries a rejected advisory raster program on foreground',
  async (route) => {
    const g = graphics();
    class PipelineFailure extends Error {
      constructor(readonly reason: GPUPipelineErrorReason) {
        super(`Pipeline ${reason} failure`);
      }
    }
    vi.stubGlobal('GPUPipelineError', PipelineFailure);
    const renderer = await owner();
    const effectsCode = gpuPreviewShader(false, true, false, { clip: false, tint: false });
    const advisoryGate = deferred<void>();
    const originalCompile = g.device.createRenderPipelineAsync.getMockImplementation()!;
    let effectsAttempts = 0;
    g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
      const module = g.device.createShaderModule.mock.calls.find(
        (_, index) =>
          g.device.createShaderModule.mock.results[index]!.value === descriptor.vertex.module
      )?.[0];
      if (module?.code === effectsCode) {
        effectsAttempts++;
        if (effectsAttempts === 1) await advisoryGate.promise;
      }
      return originalCompile(descriptor);
    });
    const lensLayer = (): GpuPreviewLayer => ({
      ...layer(),
      lens: {
        bounds: { x: 0, y: 0, width: 32, height: 18 },
        scale: 1.6,
        optics: 'flat',
        edgeWidth: 0,
        corner: 'circle',
      },
    });

    const advisory =
      route === 'managed raster'
        ? renderer.prepareRasterProgram!('raster-effects', new AbortController().signal)
        : route === 'managed graph'
          ? prepareOnly(renderer, request([lensLayer()]))
          : undefined;
    const advisoryOutcome = advisory?.then(
      () => null,
      (error: unknown) => error
    );
    if (route === 'legacy warm') renderer.warmRasterEffectsPipeline!();
    await vi.waitFor(() => expect(effectsAttempts).toBe(1));

    await renderer.render(request());
    expect(g.queue.submit).toHaveBeenCalledOnce();

    const scopes = g.device.pushErrorScope.mock.calls.length;
    const foreground = renderer.render(request([lensLayer()]));
    const foregroundOutcome = foreground.then(
      () => null,
      (error: unknown) => error
    );
    await vi.waitFor(() => expect(g.device.pushErrorScope).toHaveBeenCalledTimes(scopes + 1));
    expect(effectsAttempts).toBe(1);
    expect(g.queue.submit).toHaveBeenCalledOnce();

    advisoryGate.reject(new PipelineFailure('internal'));
    if (advisoryOutcome) expect(await advisoryOutcome).toBeInstanceOf(Error);
    expect(await foregroundOutcome).toBeNull();
    expect(effectsAttempts).toBe(2);
    expect(g.queue.submit).toHaveBeenCalledTimes(2);

    await renderer.render(request([lensLayer()]));
    expect(effectsAttempts).toBe(2);
    expect(g.queue.submit).toHaveBeenCalledTimes(3);
  }
);

it('does not retry a joined advisory raster-effects compile after foreground abort', async () => {
  const g = graphics();
  const renderer = await owner();
  const effectsCode = gpuPreviewShader(false, true, false, { clip: false, tint: false });
  const advisoryGate = deferred<void>();
  const originalCompile = g.device.createRenderPipelineAsync.getMockImplementation()!;
  let effectsAttempts = 0;
  g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
    const module = g.device.createShaderModule.mock.calls.find(
      (_, index) =>
        g.device.createShaderModule.mock.results[index]!.value === descriptor.vertex.module
    )?.[0];
    if (module?.code === effectsCode) {
      effectsAttempts++;
      if (effectsAttempts === 1) await advisoryGate.promise;
    }
    return originalCompile(descriptor);
  });
  const lensLayer: GpuPreviewLayer = {
    ...layer(),
    lens: {
      bounds: { x: 0, y: 0, width: 32, height: 18 },
      scale: 1.6,
      optics: 'flat',
      edgeWidth: 0,
      corner: 'circle',
    },
  };

  renderer.warmRasterEffectsPipeline!();
  await vi.waitFor(() => expect(effectsAttempts).toBe(1));

  const controller = new AbortController();
  const foreground = renderer.render(request([lensLayer], controller.signal));
  const settled = expect(foreground).rejects.toThrow(/abort/i);
  await Promise.resolve();
  expect(effectsAttempts).toBe(1);

  controller.abort();
  advisoryGate.reject(new Error('transient advisory failure'));
  await settled;
  expect(effectsAttempts).toBe(1);
  expect(g.queue.submit).not.toHaveBeenCalled();
});

it.each([true, false])(
  'uses the planned physical material extent for padded native=%s source filters',
  async (padded) => {
    const g = graphics();
    nativeFrames();
    const renderer = await owner({ reserve: g.reserve });
    const frame = padded
      ? new VideoFrame(raster())
      : new VideoFrame(new Uint8Array(32 * 18 * 4), {
          format: 'RGBA',
          codedWidth: 32,
          codedHeight: 18,
          timestamp: 0,
        });
    const imageFilters = {
      stack: { version: 1 as const, filters: [createSourceImageFilter('blur', 'blur')] },
      logical: { width: 32, height: 18 },
    };
    const draw = request([{ ...layer(frame), imageFilters }]);
    await renderer.render({ ...draw, sourceRasterPixelLimit: 16 * 9 });
    const filteredSizes = g.device.createTexture.mock.calls
      .filter(([desc]) => desc.format === 'rgba16float')
      .map(([desc]) => desc.size);
    expect(filteredSizes.length).toBeGreaterThan(0);
    expect(
      filteredSizes.every((size) => Array.isArray(size) && size[0] === 16 && size[1] === 9)
    ).toBe(true);
    const uniforms = g.queue.writeBuffer.mock.calls
      .map(([, , data]) => data)
      .filter((data): data is ArrayBuffer => data instanceof ArrayBuffer && data.byteLength === 64)
      .map((data) => [...new Float32Array(data).slice(0, 4)]);
    expect(uniforms).toContainEqual([16, 9, 32, 18]);
    const beforeFull = g.device.createTexture.mock.calls.length;
    await renderer.render(draw);
    expect(
      g.device.createTexture.mock.calls
        .slice(beforeFull)
        .some(
          ([desc]) =>
            desc.format === 'rgba16float' &&
            Array.isArray(desc.size) &&
            desc.size[0] === 32 &&
            desc.size[1] === 18
        )
    ).toBe(true);
  }
);

it('shares source filters across placements of the same prepared frame', async () => {
  const g = graphics();
  nativeFrames();
  const renderer = await owner({ reserve: g.reserve });
  const filters = [createSourceImageFilter('blur', 'b'), createSourceImageFilter('bloom', 'bl')];
  const frame = new VideoFrame(raster());
  const sharedDescriptor: NonNullable<GpuPreviewLayer['imageFilters']> = {
    stack: { version: 1, filters },
    logical: { width: 32, height: 18 },
    projectTime: 7.538,
  };

  // Measure single-layer filter graph draws on one prepared native VideoFrame.
  const beforeBaseline = g.pass.draw.mock.calls.length;
  await renderer.render(request([{ ...layer(frame), imageFilters: sharedDescriptor }]));
  const singleFilterDraws = g.pass.draw.mock.calls.length - beforeBaseline - 2;
  expect(singleFilterDraws).toBeGreaterThan(3);

  // Two path-distinct placements (main projected + lens original group) sharing exact frame & descriptor.
  const projectedMain: GpuPreviewLayer = {
    ...layer(frame),
    rect: { x: 4, y: 2, width: 48, height: 27 },
    inverse: [0.75, 0, 2, 0, 0.75, 1, 0, 0, 1],
    imageFilters: sharedDescriptor,
  };
  const originalGroup = group([
    {
      ...layer(frame),
      rect: { x: 0, y: 0, width: 32, height: 18 },
      imageFilters: sharedDescriptor,
    },
  ]);
  const lensOverlay: GpuPreviewLayer = {
    ...layer(originalGroup),
    rect: { x: 8, y: 4, width: 24, height: 14 },
    lens: {
      bounds: { x: 8, y: 4, width: 24, height: 14 },
      scale: 1.6,
      optics: 'flat',
      edgeWidth: 0,
      corner: 'circle',
    },
  };

  const beforeShared = g.pass.draw.mock.calls.length;
  const beforeImports = g.device.importExternalTexture.mock.calls.length;
  const beforeBindGroups = g.device.createBindGroup.mock.calls.length;
  const beforeWrites = g.queue.writeBuffer.mock.calls.length;
  await renderer.render(request([projectedMain, lensOverlay]));
  const sharedDraws = g.pass.draw.mock.calls.length - beforeShared;
  expect(g.device.importExternalTexture.mock.calls.length - beforeImports).toBe(1);
  // 1 native copy + 1x filter graph + 1 original group draw + 2 final placement draws (main + lens).
  expect(sharedDraws).toBe(singleFilterDraws + 4);

  // Both filtered placements bind the exact same filtered texture view while keeping distinct geometry uniforms.
  const filterTextureIds = new Set(
    g.device.createTexture.mock.calls
      .map(([desc], index) =>
        desc.format === 'rgba16float'
          ? (g.device.createTexture.mock.results[index]?.value as { textureId: number } | undefined)
              ?.textureId
          : undefined
      )
      .filter((id): id is number => id !== undefined)
  );
  const sampledFilteredTextureIds = g.device.createBindGroup.mock.calls
    .slice(beforeBindGroups)
    .map(([desc]) => {
      const entries = Array.from(desc.entries);
      // Preview layer bind groups have sampler at binding 1 and source view at binding 2.
      const sourceEntry = entries.find((entry) => entry.binding === 2);
      const resource = sourceEntry?.resource as { textureId?: number } | undefined;
      return entries.length === 3 &&
        resource?.textureId !== undefined &&
        filterTextureIds.has(resource.textureId)
        ? resource.textureId
        : undefined;
    })
    .filter((id): id is number => id !== undefined);
  expect(sampledFilteredTextureIds).toHaveLength(2);
  expect(sampledFilteredTextureIds[0]).toBe(sampledFilteredTextureIds[1]);

  // Distinct layer uniforms written for original group placement vs projected main placement.
  const previewWrites = g.queue.writeBuffer.mock.calls
    .slice(beforeWrites)
    .map(([, , data]) => data)
    .filter((data): data is Float32Array => data instanceof Float32Array);
  expect(previewWrites.length).toBeGreaterThanOrEqual(4);
  expect(
    previewWrites.some((values) => values[0] === 0.75 && values[16] === 4 && values[18] === 48)
  ).toBe(true);
  expect(
    previewWrites.some((values) => values[0] === 1 && values[16] === 0 && values[18] === 32)
  ).toBe(true);

  // Next frame does not reuse across requests (no inter-frame memo retention).
  const beforeNextFrame = g.pass.draw.mock.calls.length;
  await renderer.render(request([projectedMain, lensOverlay]));
  expect(g.pass.draw.mock.calls.length - beforeNextFrame).toBe(singleFilterDraws + 4);

  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
});

it('shares decoded copy and source filters across placements of the same direct VideoFrame', async () => {
  const g = graphics();
  nativeFrames();
  const renderer = await owner({ reserve: g.reserve });
  const filters = [createSourceImageFilter('blur', 'b'), createSourceImageFilter('bloom', 'bl')];
  const directFrame = Object.assign(new VideoFrame(raster()), { format: 'RGBA' as const });
  const sharedDescriptor: NonNullable<GpuPreviewLayer['imageFilters']> = {
    stack: { version: 1, filters },
    logical: { width: 32, height: 18 },
    projectTime: 7.538,
  };

  // Measure single-layer filter graph draws on one unprepared direct VideoFrame.
  const beforeBaseline = g.pass.draw.mock.calls.length;
  await renderer.render(request([{ ...layer(directFrame), imageFilters: sharedDescriptor }]));
  const singleFilterDraws = g.pass.draw.mock.calls.length - beforeBaseline - 2;
  expect(singleFilterDraws).toBeGreaterThan(3);

  const placementA: GpuPreviewLayer = {
    ...layer(directFrame),
    rect: { x: 4, y: 2, width: 48, height: 27 },
    inverse: [0.75, 0, 2, 0, 0.75, 1, 0, 0, 1],
    opacity: 0.75,
    imageFilters: sharedDescriptor,
  };
  const placementB: GpuPreviewLayer = {
    ...layer(directFrame),
    rect: { x: 8, y: 4, width: 24, height: 14 },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    opacity: 0.5,
    imageFilters: sharedDescriptor,
  };

  const beforeShared = g.pass.draw.mock.calls.length;
  const beforeImports = g.device.importExternalTexture.mock.calls.length;
  const beforeBindGroups = g.device.createBindGroup.mock.calls.length;
  const beforeWrites = g.queue.writeBuffer.mock.calls.length;
  await renderer.render(request([placementA, placementB]));
  // 1 decoded copy + 1x filter graph + 2 final placement draws.
  expect(g.device.importExternalTexture.mock.calls.length - beforeImports).toBe(1);
  expect(g.pass.draw.mock.calls.length - beforeShared).toBe(1 + singleFilterDraws + 2);

  // Both placements bind the exact same filtered texture view while keeping distinct layer uniforms.
  const filterTextureIds = new Set(
    g.device.createTexture.mock.calls
      .map(([desc], index) =>
        desc.format === 'rgba16float'
          ? (g.device.createTexture.mock.results[index]?.value as { textureId: number } | undefined)
              ?.textureId
          : undefined
      )
      .filter((id): id is number => id !== undefined)
  );
  const sampledFilteredTextureIds = g.device.createBindGroup.mock.calls
    .slice(beforeBindGroups)
    .map(([desc]) => {
      const entries = Array.from(desc.entries);
      const sourceEntry = entries.find((entry) => entry.binding === 2);
      const resource = sourceEntry?.resource as { textureId?: number } | undefined;
      return entries.length === 3 &&
        resource?.textureId !== undefined &&
        filterTextureIds.has(resource.textureId)
        ? resource.textureId
        : undefined;
    })
    .filter((id): id is number => id !== undefined);
  expect(sampledFilteredTextureIds).toHaveLength(2);
  expect(sampledFilteredTextureIds[0]).toBe(sampledFilteredTextureIds[1]);

  const previewWrites = g.queue.writeBuffer.mock.calls
    .slice(beforeWrites)
    .map(([, , data]) => data)
    .filter((data): data is Float32Array => data instanceof Float32Array);
  expect(
    previewWrites.some(
      (values) => values[0] === 0.75 && values[16] === 4 && values[18] === 48 && values[25] === 0.75
    )
  ).toBe(true);
  expect(
    previewWrites.some(
      (values) => values[0] === 1 && values[16] === 8 && values[18] === 24 && values[25] === 0.5
    )
  ).toBe(true);

  // Next frame encodes independently (no cross-frame retention).
  const beforeNextFrame = g.pass.draw.mock.calls.length;
  const beforeNextImports = g.device.importExternalTexture.mock.calls.length;
  await renderer.render(request([placementA, placementB]));
  expect(g.device.importExternalTexture.mock.calls.length - beforeNextImports).toBe(1);
  expect(g.pass.draw.mock.calls.length - beforeNextFrame).toBe(1 + singleFilterDraws + 2);

  // Mixed filtered + unfiltered placements of the same direct VideoFrame:
  // filtered placements share 1 decoded copy + 1 filter graph, while unfiltered retains external texture pipeline.
  const unfilteredPlacement: GpuPreviewLayer = {
    ...layer(directFrame),
    rect: { x: 12, y: 6, width: 16, height: 9 },
  };
  const beforeMixedDraws = g.pass.draw.mock.calls.length;
  const beforeMixedImports = g.device.importExternalTexture.mock.calls.length;
  const beforeMixedWrites = g.queue.writeBuffer.mock.calls.length;
  await renderer.render(request([placementA, placementB, unfilteredPlacement]));
  // The decoded copy and the unfiltered placement share the external input.
  expect(g.device.importExternalTexture.mock.calls.length - beforeMixedImports).toBe(1);
  // 1 decoded copy + 1x filter graph + 3 final placement draws.
  expect(g.pass.draw.mock.calls.length - beforeMixedDraws).toBe(1 + singleFilterDraws + 3);

  const pipelineForShader = async (code: string) => {
    const index = g.device.createRenderPipelineAsync.mock.calls.findIndex(([desc]) => {
      const module = g.device.createShaderModule.mock.calls.find(
        (_, modIndex) =>
          g.device.createShaderModule.mock.results[modIndex]?.value === desc.vertex.module
      )?.[0];
      return module?.code === code;
    });
    expect(index).toBeGreaterThanOrEqual(0);
    return await g.device.createRenderPipelineAsync.mock.results[index]!.value;
  };
  const sampled2dPipeline = await pipelineForShader(
    gpuPreviewShader(false, false, false, { clip: false, tint: false })
  );
  const externalPipeline = await pipelineForShader(
    gpuPreviewShader(true, false, false, { clip: false, tint: false })
  );
  const finalPipelines = g.pass.setPipeline.mock.calls.slice(-3).map(([pipeline]) => pipeline);
  expect(finalPipelines).toEqual([sampled2dPipeline, sampled2dPipeline, externalPipeline]);

  // Unfiltered direct placement must not inherit preparedFrames edge clamping (flags === 0).
  const mixedWrites = g.queue.writeBuffer.mock.calls
    .slice(beforeMixedWrites)
    .map(([, , data]) => data)
    .filter((data): data is Float32Array => data instanceof Float32Array);
  const unfilteredUniform = mixedWrites.find(
    (values) => values[16] === 12 && values[17] === 6 && values[18] === 16 && values[19] === 9
  );
  expect(unfilteredUniform).toBeDefined();
  expect(unfilteredUniform![71]).toBe(0);

  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
});

it('keeps frame-local filters separate for distinct inputs and descriptors', async () => {
  const g = graphics();
  nativeFrames();
  const renderer = await owner({ reserve: g.reserve });
  const filters = [createSourceImageFilter('blur', 'b'), createSourceImageFilter('bloom', 'bl')];
  const frameA = new VideoFrame(raster());
  const frameB = new VideoFrame(raster());
  const descriptorA: NonNullable<GpuPreviewLayer['imageFilters']> = {
    stack: { version: 1, filters },
    logical: { width: 32, height: 18 },
    projectTime: 7.538,
  };
  const descriptorB: NonNullable<GpuPreviewLayer['imageFilters']> = {
    stack: { version: 1, filters },
    logical: { width: 32, height: 18 },
    projectTime: 7.538,
  };

  const beforeBaseline = g.pass.draw.mock.calls.length;
  await renderer.render(request([{ ...layer(frameA), imageFilters: descriptorA }]));
  const singleFilterDraws = g.pass.draw.mock.calls.length - beforeBaseline - 2;
  expect(singleFilterDraws).toBeGreaterThan(3);

  // Same VideoFrame + same clocks/stack, but distinct descriptor objects -> 2x filter graphs.
  const beforeDistinctDescriptors = g.pass.draw.mock.calls.length;
  await renderer.render(
    request([
      { ...layer(frameA), imageFilters: descriptorA },
      { ...layer(frameA), rect: { x: 4, y: 2, width: 32, height: 18 }, imageFilters: descriptorB },
    ])
  );
  expect(g.pass.draw.mock.calls.length - beforeDistinctDescriptors).toBe(
    1 + singleFilterDraws * 2 + 2
  );

  // Distinct prepared VideoFrames + same shared descriptor & clocks -> 2x native copies + 2x filter graphs.
  const beforeDistinctFrames = g.pass.draw.mock.calls.length;
  await renderer.render(
    request([
      { ...layer(frameA), imageFilters: descriptorA },
      { ...layer(frameB), rect: { x: 4, y: 2, width: 32, height: 18 }, imageFilters: descriptorA },
    ])
  );
  expect(g.pass.draw.mock.calls.length - beforeDistinctFrames).toBe(2 + singleFilterDraws * 2 + 2);

  // Same direct VideoFrame + distinct descriptors -> 2x decoded copies + 2x filter graphs.
  const directA = Object.assign(new VideoFrame(raster()), { format: 'RGBA' as const });
  const directB = Object.assign(new VideoFrame(raster()), { format: 'RGBA' as const });
  const beforeDirectDescriptors = g.pass.draw.mock.calls.length;
  const beforeDirectDescriptorImports = g.device.importExternalTexture.mock.calls.length;
  await renderer.render(
    request([
      { ...layer(directA), imageFilters: descriptorA },
      {
        ...layer(directA),
        rect: { x: 4, y: 2, width: 32, height: 18 },
        imageFilters: descriptorB,
      },
    ])
  );
  expect(g.device.importExternalTexture.mock.calls.length - beforeDirectDescriptorImports).toBe(1);
  expect(g.pass.draw.mock.calls.length - beforeDirectDescriptors).toBe(
    2 + singleFilterDraws * 2 + 2
  );

  // Distinct direct VideoFrames + same shared descriptor -> 2x decoded copies + 2x filter graphs.
  const beforeDirectFrames = g.pass.draw.mock.calls.length;
  const beforeDirectFrameImports = g.device.importExternalTexture.mock.calls.length;
  await renderer.render(
    request([
      { ...layer(directA), imageFilters: descriptorA },
      {
        ...layer(directB),
        rect: { x: 4, y: 2, width: 32, height: 18 },
        imageFilters: descriptorA,
      },
    ])
  );
  expect(g.device.importExternalTexture.mock.calls.length - beforeDirectFrameImports).toBe(2);
  expect(g.pass.draw.mock.calls.length - beforeDirectFrames).toBe(2 + singleFilterDraws * 2 + 2);

  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
});

it('preserves failure cleanup and recovers after encode failure with shared frame-local source filters', async () => {
  const g = graphics();
  nativeFrames();
  const renderer = await owner({ reserve: g.reserve });
  const filters = [createSourceImageFilter('blur', 'b'), createSourceImageFilter('bloom', 'bl')];
  const frame = new VideoFrame(raster());
  const sharedDescriptor: NonNullable<GpuPreviewLayer['imageFilters']> = {
    stack: { version: 1, filters },
    logical: { width: 32, height: 18 },
    projectTime: 7.538,
  };
  const sharedScene = () =>
    request([
      { ...layer(frame), imageFilters: sharedDescriptor },
      {
        ...layer(frame),
        rect: { x: 6, y: 3, width: 24, height: 14 },
        imageFilters: sharedDescriptor,
      },
    ]);

  const beforeBaseline = g.pass.draw.mock.calls.length;
  await renderer.render(request([{ ...layer(frame), imageFilters: sharedDescriptor }]));
  const singleFilterDraws = g.pass.draw.mock.calls.length - beforeBaseline - 2;

  // Fail during the final placement draw after the shared filter graph has encoded and memoized.
  const pushesBeforeFailure = g.device.pushErrorScope.mock.calls.length;
  const popsBeforeFailure = g.device.popErrorScope.mock.calls.length;
  let drawsInFailedFrame = 0;
  g.pass.draw.mockImplementation(() => {
    drawsInFailedFrame++;
    if (drawsInFailedFrame === singleFilterDraws + 3) {
      throw new Error('composite draw failed after memoized filter');
    }
  });
  await expect(renderer.render(sharedScene())).rejects.toThrow(
    'composite draw failed after memoized filter'
  );
  g.pass.draw.mockImplementation(() => {});
  expect(g.device.pushErrorScope.mock.calls.length - pushesBeforeFailure).toBe(1);
  expect(g.device.popErrorScope.mock.calls.length - popsBeforeFailure).toBe(1);
  expect(g.device.pushErrorScope.mock.calls.length).toBe(g.device.popErrorScope.mock.calls.length);

  // Subsequent frame recovers cleanly with 1 native copy + 1x filter graph + 2 placement draws.
  const beforeRecovery = g.pass.draw.mock.calls.length;
  await renderer.render(sharedScene());
  expect(g.pass.draw.mock.calls.length - beforeRecovery).toBe(singleFilterDraws + 3);

  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
  for (const admission of g.reserve.mock.results) {
    expect(admission.value.release).toHaveBeenCalledOnce();
  }
});

it('uploads compact spotlight-dim apertures with independent coverage tables in one submit', async () => {
  const g = graphics();
  const renderer = await owner({ reserve: g.reserve });
  const makeAperture = (width: number, height: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  };
  const makeSpotlightSource = (
    region: { x: number; y: number; width: number; height: number },
    dim: number
  ): GpuPreviewSpotlightDimSource => ({
    kind: 'spotlight-dim',
    width: 64,
    height: 36,
    aperture: makeAperture(64, 36),
    region,
    ...buildSpotlightCoverageTable(dim, 1, region),
  });
  const first = makeSpotlightSource({ x: 8, y: 6, width: 16, height: 12 }, 0.6);
  const second = makeSpotlightSource({ x: 30, y: 10, width: 14, height: 10 }, 0.4);
  const fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValue(fence.promise);
  const pending = renderer.render(request([layer(first), layer(second)]));
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(2);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenNthCalledWith(
    1,
    { source: first.aperture, origin: [8, 6] },
    expect.objectContaining({ premultipliedAlpha: true }),
    [16, 12]
  );
  expect(g.queue.copyExternalImageToTexture).toHaveBeenNthCalledWith(
    2,
    { source: second.aperture, origin: [30, 10] },
    expect.objectContaining({ premultipliedAlpha: true }),
    [14, 10]
  );
  const tableWrites = g.queue.writeBuffer.mock.calls.filter(
    ([, , , , byteLength]) => byteLength === 288
  );
  expect(tableWrites).toHaveLength(2);
  expect(tableWrites[0]![0]).not.toBe(tableWrites[1]![0]);
  expect(g.pass.setScissorRect).toHaveBeenCalledWith(8, 6, 16, 12);
  expect(g.pass.setScissorRect).toHaveBeenCalledWith(30, 10, 14, 10);
  const inputTextures = g.device.createTexture.mock.results
    .map((entry) => entry.value)
    .filter(
      (tex) => (tex.width === 16 && tex.height === 12) || (tex.width === 14 && tex.height === 10)
    );
  expect(inputTextures).toHaveLength(2);
  for (const tex of inputTextures) expect(tex.destroy).not.toHaveBeenCalled();
  fence.resolve(undefined);
  await pending;
  for (const tex of inputTextures) expect(tex.destroy).toHaveBeenCalledOnce();
  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
});

it('binds both cropped apertures and retains the expanded lookup through submission', async () => {
  const g = graphics();
  const renderer = await owner({ reserve: g.reserve });
  const size = { width: 64, height: 36 };
  const region = { x: 8, y: 6, width: 24, height: 21 };
  const aperture = Object.assign(document.createElement('canvas'), size);
  const protection = Object.assign(document.createElement('canvas'), size);
  const source: GpuPreviewSpotlightDimSource = {
    kind: 'spotlight-dim',
    ...size,
    region,
    aperture,
    protection,
    ...buildSpotlightCoverageTable(12, 1, region, { radius: 12, protectionPresence: 0.6 }),
  };
  const fence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValue(fence.promise);
  const pending = renderer.render(request([layer(source)]));
  try {
    await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledOnce());
    const uploads = g.queue.copyExternalImageToTexture.mock.calls;
    expect(uploads.map(([input, , extent]) => [input.source, input.origin, extent])).toEqual([
      [aperture, [8, 6], [24, 21]],
      [protection, [8, 6], [24, 21]],
    ]);
    expect(g.queue.writeBuffer.mock.calls.some(([, , , , bytes]) => bytes === 65568)).toBe(true);
    expect(g.pass.setScissorRect).toHaveBeenCalledWith(8, 6, 24, 21);
    const inputs = g.device.createTexture.mock.results
      .map((entry) => entry.value)
      .filter((texture) => texture.width === 24 && texture.height === 21);
    expect(inputs).toHaveLength(2);
    for (const texture of inputs) expect(texture.destroy).not.toHaveBeenCalled();
    fence.resolve(undefined);
    await pending;
    for (const texture of inputs) expect(texture.destroy).toHaveBeenCalledOnce();
  } finally {
    fence.resolve(undefined);
    renderer.dispose();
    await pending;
  }
  expect(renderer.allocatedBytes).toBe(0);
});

it('retains a cropped aperture across changed scissor bounds and replaces failed uploads', async () => {
  const g = graphics();
  const renderer = await owner({ reserve: g.reserve });
  const size = { width: 64, height: 36 };
  const aperture = Object.assign(document.createElement('canvas'), size);
  const protection = Object.assign(document.createElement('canvas'), size);
  const fixed = { x: 8, y: 6, width: 12, height: 10 };
  const frame = (region: GpuPreviewSpotlightDimSource['region'], revision: number) => {
    const source = {
      kind: 'spotlight-dim' as const,
      ...size,
      region,
      aperture,
      protection,
      apertureCrop: { region: fixed, cache: { key: 'fixed-aperture', revision } },
      ...buildSpotlightCoverageTable(0.6, 1, region, {
        protectionPresence: 0.6,
        openingCrop: fixed,
      }),
    };
    return request([layer(source)]);
  };
  const first = { x: 8, y: 6, width: 24, height: 21 };
  const next = { ...first, x: 4, width: 28 };
  try {
    await renderer.render(frame(first, 1));
    await renderer.render(frame(next, 1));
    expect(
      g.queue.copyExternalImageToTexture.mock.calls
        .filter(([input]) => input.source === aperture)
        .map(([input, , extent]) => [input.origin, extent])
    ).toEqual([
      [
        [8, 6],
        [12, 10],
      ],
    ]);
    expect(g.pass.setScissorRect).toHaveBeenCalledWith(4, 6, 28, 21);
    g.device.popErrorScope.mockResolvedValueOnce({ message: 'invalid upload' });
    await expect(renderer.render(frame(next, 2))).rejects.toThrow('invalid upload');
    await renderer.render(frame(next, 2));
    expect(
      g.queue.copyExternalImageToTexture.mock.calls.filter(([input]) => input.source === aperture)
    ).toHaveLength(3);
  } finally {
    renderer.dispose();
  }
  expect(renderer.allocatedBytes).toBe(0);
});

it('falls back to materialized stock dim instead of raw aperture on pipeline or admission refusal', async () => {
  const createMockCanvasContext = () => {
    const putImageData = vi.fn();
    const fillRect = vi.fn();
    const mockCtx = {
      globalCompositeOperation: 'source-over',
      fillStyle: '',
      fillRect,
      getImageData: vi.fn(() => ({
        data: new Uint8ClampedArray(4 * 4 * 4).fill(255),
        width: 4,
        height: 4,
      })),
      createImageData: vi.fn((w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
        width: w,
        height: h,
      })),
      putImageData,
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      mockCtx as unknown as CanvasRenderingContext2D
    );
    return { mockCtx, putImageData, fillRect };
  };
  const makePositiveReserve = (
    baseReserve: ReturnType<typeof graphics>['reserve'],
    refuseBytes?: number
  ) =>
    vi.fn((bytes: number) => {
      if (!Number.isSafeInteger(bytes) || bytes <= 0)
        throw new Error(`Expected positive integer bytes, got ${bytes}.`);
      if (refuseBytes !== undefined && bytes === refuseBytes)
        throw new Error(`Refused reservation for ${bytes} bytes.`);
      return baseReserve(bytes);
    });
  const makeSpotlightSource = (region: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): { aperture: HTMLCanvasElement; source: GpuPreviewSpotlightDimSource } => {
    const aperture = document.createElement('canvas');
    aperture.width = 16;
    aperture.height = 12;
    return {
      aperture,
      source: {
        kind: 'spotlight-dim',
        width: 16,
        height: 12,
        aperture,
        region,
        ...buildSpotlightCoverageTable(0.5, 1, region),
      },
    };
  };

  // 1. Pipeline refusal with positive region: reserves full output and positive scratch.
  {
    const g = graphics();
    const positiveReserve = makePositiveReserve(g.reserve);
    const baseCreatePipeline = g.device.createRenderPipelineAsync.getMockImplementation()!;
    g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
      if (descriptor.vertex.entryPoint === 'vs') throw new Error('coverage shader unsupported');
      return baseCreatePipeline(descriptor);
    });
    const renderer = await owner({ reserve: positiveReserve });
    const { aperture, source } = makeSpotlightSource({ x: 2, y: 2, width: 4, height: 4 });
    const { putImageData } = createMockCanvasContext();
    await renderer.render(request([layer(source)]));
    expect(g.queue.submit).toHaveBeenCalledOnce();
    expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
    const uploaded = g.queue.copyExternalImageToTexture.mock.calls[0]![0].source;
    expect(uploaded).not.toBe(aperture);
    expect(putImageData).toHaveBeenCalledOnce();
    const writtenPixels = putImageData.mock.calls[0]![0].data as Uint8ClampedArray;
    expect(writtenPixels[3]).toBe(0);
    expect(positiveReserve).toHaveBeenCalledWith(16 * 12 * 4);
    expect(positiveReserve).toHaveBeenCalledWith(4 * 4 * 8);
    renderer.dispose();
    expect(renderer.allocatedBytes).toBe(0);
    for (const admission of g.reserve.mock.results)
      expect(admission.value.release).toHaveBeenCalledOnce();
  }

  // 2. Pipeline refusal with empty region: skips zero scratch admission under positive-bytes allocator.
  {
    const g = graphics();
    const positiveReserve = makePositiveReserve(g.reserve);
    const baseCreatePipeline = g.device.createRenderPipelineAsync.getMockImplementation()!;
    g.device.createRenderPipelineAsync.mockImplementation(async (descriptor) => {
      if (descriptor.vertex.entryPoint === 'vs') throw new Error('coverage shader unsupported');
      return baseCreatePipeline(descriptor);
    });
    const renderer = await owner({ reserve: positiveReserve });
    const { aperture, source } = makeSpotlightSource({ x: 0, y: 0, width: 0, height: 0 });
    const { putImageData, fillRect } = createMockCanvasContext();
    await renderer.render(request([layer(source)]));
    expect(g.queue.submit).toHaveBeenCalledOnce();
    expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
    const uploaded = g.queue.copyExternalImageToTexture.mock.calls[0]![0].source;
    expect(uploaded).not.toBe(aperture);
    expect(fillRect).toHaveBeenCalledWith(0, 0, 16, 12);
    expect(putImageData).not.toHaveBeenCalled();
    expect(positiveReserve).not.toHaveBeenCalledWith(0);
    expect(
      positiveReserve.mock.calls.filter(([bytes]) => bytes === 16 * 12 * 4).length
    ).toBeGreaterThanOrEqual(2);
    renderer.dispose();
    expect(renderer.allocatedBytes).toBe(0);
    for (const admission of g.reserve.mock.results)
      expect(admission.value.release).toHaveBeenCalledOnce();
  }

  // 3. Compact GPU input reserve refusal for positive region: falls back to CPU dim without raw aperture.
  {
    const g = graphics();
    const compactInputBytes = 4 * 4 * 4;
    const positiveReserve = makePositiveReserve(g.reserve, compactInputBytes);
    const renderer = await owner({ reserve: positiveReserve });
    const { aperture, source } = makeSpotlightSource({ x: 2, y: 2, width: 4, height: 4 });
    const { putImageData } = createMockCanvasContext();
    await renderer.render(request([layer(source)]));
    expect(
      g.device.createRenderPipelineAsync.mock.calls.some(
        ([descriptor]) => descriptor.vertex.entryPoint === 'vs'
      )
    ).toBe(true);
    expect(positiveReserve).toHaveBeenCalledWith(compactInputBytes);
    expect(positiveReserve).toHaveBeenCalledWith(4 * 4 * 8);
    expect(g.queue.submit).toHaveBeenCalledOnce();
    expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
    const uploaded = g.queue.copyExternalImageToTexture.mock.calls[0]![0].source;
    expect(uploaded).not.toBe(aperture);
    expect(putImageData).toHaveBeenCalledOnce();
    const writtenPixels = putImageData.mock.calls[0]![0].data as Uint8ClampedArray;
    expect(writtenPixels[3]).toBe(0);
    renderer.dispose();
    expect(renderer.allocatedBytes).toBe(0);
    for (const admission of g.reserve.mock.results)
      expect(admission.value.release).toHaveBeenCalledOnce();
  }
});

it('drains Spotlight input before releasing on encode failure and skips unrelated compilation', async () => {
  const g = graphics();
  const renderer = await owner({ reserve: g.reserve });
  await renderer.render(request([layer()]));
  expect(
    g.device.createRenderPipelineAsync.mock.calls.some(
      ([descriptor]) => descriptor.vertex.entryPoint === 'vs'
    )
  ).toBe(false);

  const aperture = document.createElement('canvas');
  aperture.width = 64;
  aperture.height = 36;
  const region = { x: 4, y: 4, width: 12, height: 10 };
  const source: GpuPreviewSpotlightDimSource = {
    kind: 'spotlight-dim',
    width: 64,
    height: 36,
    aperture,
    region,
    ...buildSpotlightCoverageTable(0.6, 1, region),
  };
  const cachedSpotlight: GpuPreviewLayer = {
    ...layer(source),
    cache: { key: 'spotlight-mask', revision: 1 },
  };
  const fence = deferred<void>();
  const scope = deferred<{ message: string } | null>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  g.device.popErrorScope.mockReturnValueOnce(scope.promise);
  let copyCount = 0;
  g.queue.copyExternalImageToTexture.mockImplementation(() => {
    copyCount++;
    if (copyCount === 2) throw new Error('second upload failed');
  });
  const pending = renderer.render(request([cachedSpotlight, layer(raster())]));
  await vi.waitFor(() => expect(g.queue.onSubmittedWorkDone).toHaveBeenCalledTimes(2));
  const inputTexture = g.device.createTexture.mock.results
    .map((entry) => entry.value)
    .find((tex) => tex.width === 12 && tex.height === 10);
  const failedResultTexture = g.device.createTexture.mock.results
    .map((entry) => entry.value)
    .find((tex) => tex.width === 64 && tex.height === 36);
  expect(inputTexture).toBeDefined();
  expect(failedResultTexture).toBeDefined();
  expect(inputTexture!.destroy).not.toHaveBeenCalled();
  expect(failedResultTexture!.destroy).not.toHaveBeenCalled();
  fence.resolve(undefined);
  await vi.waitFor(() => expect(g.device.popErrorScope).toHaveBeenCalledTimes(2));
  expect(inputTexture!.destroy).not.toHaveBeenCalled();
  expect(failedResultTexture!.destroy).not.toHaveBeenCalled();
  scope.resolve(null);
  await expect(pending).rejects.toThrow('second upload failed');
  expect(inputTexture!.destroy).toHaveBeenCalledOnce();
  expect(failedResultTexture!.destroy).toHaveBeenCalledOnce();

  // Retry same key/source/revision re-encodes mask once (preserving within-encode dedup), then reuses cache.
  g.queue.copyExternalImageToTexture.mockImplementation(() => {});
  const copiesBeforeRetry = g.queue.copyExternalImageToTexture.mock.calls.length;
  const scissorsBeforeRetry = g.pass.setScissorRect.mock.calls.length;
  const texturesBeforeRetry = g.device.createTexture.mock.results.length;
  await renderer.render(request([cachedSpotlight, cachedSpotlight]));
  expect(g.queue.copyExternalImageToTexture.mock.calls.length - copiesBeforeRetry).toBe(1);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenLastCalledWith(
    { source: aperture, origin: [4, 4] },
    expect.objectContaining({ premultipliedAlpha: true }),
    [12, 10]
  );
  expect(
    g.pass.setScissorRect.mock.calls
      .slice(scissorsBeforeRetry)
      .filter(([x, y, w, h]) => x === 4 && y === 4 && w === 12 && h === 10)
  ).toHaveLength(1);
  const validResultTexture = g.device.createTexture.mock.results
    .slice(texturesBeforeRetry)
    .map((entry) => entry.value)
    .find((tex) => tex.width === 64 && tex.height === 36);
  expect(validResultTexture).toBeDefined();
  expect(validResultTexture!.destroy).not.toHaveBeenCalled();

  // Valid cache reuse on next frame avoids re-uploading or re-encoding coverage.
  const copiesBeforeReuse = g.queue.copyExternalImageToTexture.mock.calls.length;
  const scissorsBeforeReuse = g.pass.setScissorRect.mock.calls.length;
  await renderer.render(request([cachedSpotlight]));
  expect(g.queue.copyExternalImageToTexture.mock.calls.length).toBe(copiesBeforeReuse);
  expect(
    g.pass.setScissorRect.mock.calls
      .slice(scissorsBeforeReuse)
      .filter(([x, y, w, h]) => x === 4 && y === 4 && w === 12 && h === 10)
  ).toHaveLength(0);

  // Unrelated failure must not invalidate an older valid cached Spotlight mask.
  g.queue.copyExternalImageToTexture.mockImplementationOnce(() => {
    throw new Error('unrelated later upload failed');
  });
  await expect(renderer.render(request([cachedSpotlight, layer(raster())]))).rejects.toThrow(
    'unrelated later upload failed'
  );
  expect(validResultTexture!.destroy).not.toHaveBeenCalled();
  const copiesAfterUnrelatedFailure = g.queue.copyExternalImageToTexture.mock.calls.length;
  await renderer.render(request([cachedSpotlight]));
  expect(g.queue.copyExternalImageToTexture.mock.calls.length).toBe(copiesAfterUnrelatedFailure);

  // Validation error invalidates a newly GPU-generated revision so identical retry re-encodes it.
  const rev2Spotlight: GpuPreviewLayer = {
    ...layer(source),
    cache: { key: 'spotlight-mask', revision: 2 },
  };
  const texturesBeforeRev2 = g.device.createTexture.mock.results.length;
  g.device.popErrorScope.mockResolvedValueOnce({ message: 'coverage validation failed' });
  await expect(renderer.render(request([rev2Spotlight]))).rejects.toThrow(
    'coverage validation failed'
  );
  const failedRev2Texture = g.device.createTexture.mock.results
    .slice(texturesBeforeRev2)
    .map((entry) => entry.value)
    .find((tex) => tex.width === 64 && tex.height === 36);
  expect(failedRev2Texture).toBeDefined();
  expect(failedRev2Texture!.destroy).toHaveBeenCalledOnce();
  const copiesBeforeRev2Retry = g.queue.copyExternalImageToTexture.mock.calls.length;
  await renderer.render(request([rev2Spotlight]));
  expect(g.queue.copyExternalImageToTexture.mock.calls.length - copiesBeforeRev2Retry).toBe(1);

  renderer.dispose();
  expect(renderer.allocatedBytes).toBe(0);
  for (const admission of g.reserve.mock.results)
    expect(admission.value.release).toHaveBeenCalledOnce();
});

it('retains a completed composition on its device without bitmap transfer or reupload', async () => {
  const g = graphics();
  const renderer = await owner({ maximumInFlight: 2 });
  if (!renderer.renderMaterial) throw new Error('Expected a same-device material renderer.');
  const material = await renderer.renderMaterial(request());
  expect(g.transfer).not.toHaveBeenCalled();
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
  const fence = deferred<void>();
  const validation = deferred<GPUError | null>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(fence.promise);
  g.device.popErrorScope.mockReturnValueOnce(validation.promise);
  const rendered = renderer.render(request([layer(material.source)]));
  await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(2));
  const retained = g.device.createTexture.mock.results[0]!.value;
  material.release();
  expect(retained.destroy).not.toHaveBeenCalled();
  fence.resolve(undefined);
  expect(retained.destroy).not.toHaveBeenCalled();
  validation.resolve(null);
  await rendered;
  expect(retained.destroy).toHaveBeenCalledOnce();
  expect(g.transfer).toHaveBeenCalledOnce();
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledOnce();
  await expect(renderer.render(request([layer(material.source)]))).rejects.toThrow('material');
});

it('rejects foreign GPU material and retires failed material allocation', async () => {
  const g = graphics();
  const renderer = await owner();
  if (!renderer.renderMaterial) throw new Error('Expected a same-device material renderer.');
  const material = await renderer.renderMaterial(request());
  const foreign = await owner();
  const submitted = g.queue.submit.mock.calls.length;
  await expect(foreign.render(request([layer(material.source)]))).rejects.toThrow('material');
  expect(g.queue.submit).toHaveBeenCalledTimes(submitted);
  material.release();
  const baseline = renderer.allocatedBytes;
  g.device.popErrorScope.mockResolvedValueOnce({ message: 'material validation failed' });
  await expect(renderer.renderMaterial(request())).rejects.toThrow('material validation failed');
  expect(renderer.allocatedBytes).toBeLessThanOrEqual(baseline);
});

it('bounds retained device materials and returns their budget on release', async () => {
  const g = graphics();
  const renderer = await owner();
  if (!renderer.renderMaterial) throw new Error('Expected a same-device material renderer.');
  const large = { ...request([]), output: { width: 8192, height: 8192 } };
  const material = await renderer.renderMaterial(large);
  await expect(renderer.renderMaterial(request())).rejects.toThrow('material budget');
  expect(g.queue.submit).toHaveBeenCalledOnce();
  material.release();
  const next = await renderer.renderMaterial(request());
  next.release();
  expect(g.queue.submit).toHaveBeenCalledTimes(2);
});

it('compiles the declared raster program without frame textures and shares it with the actual draw', async () => {
  const g = graphics();
  const renderer = await owner();
  const compiled = g.device.createRenderPipelineAsync.mock.calls.length;
  const textures = g.device.createTexture.mock.calls.length;
  const signal = new AbortController().signal;
  await Promise.all([
    renderer.prepareRasterProgram!('border', signal),
    renderer.prepareRasterProgram!('border', signal),
  ]);
  expect(g.device.createRenderPipelineAsync).toHaveBeenCalledTimes(compiled + 1);
  expect(g.device.createTexture).toHaveBeenCalledTimes(textures);
  const bounds = { x: 2, y: 2, width: 52, height: 28 };
  await renderer.render(
    request([
      {
        ...layer(),
        rect: bounds,
        border: {
          bounds,
          width: 2,
          radius: 3,
          start: 0,
          end: 1,
          style: 'dashed',
          dashOffset: 1,
          perimeter: 155,
          windowClip: { rect: bounds, radius: 0 },
        },
      },
    ])
  );
  expect(g.device.createRenderPipelineAsync).toHaveBeenCalledTimes(compiled + 1);
  renderer.dispose();
});

function videoFrameWithFormat(
  format: string | null | undefined,
  displayWidth: number,
  displayHeight: number
): VideoFrame {
  return Object.assign(new VideoFrame(raster()), {
    format,
    displayWidth,
    displayHeight,
    codedWidth: displayWidth,
    codedHeight: displayHeight,
  });
}

it('culls backgroundWave behind rounded opaque I420 video and skips fully occluded waves', async () => {
  const g = graphics();
  const renderer = await owner();
  const size = { width: 1904, height: 1072 };
  const bgRaster = document.createElement('canvas');
  bgRaster.width = 1904;
  bgRaster.height = 1072;
  const headerRaster = document.createElement('canvas');
  headerRaster.width = 1750;
  headerRaster.height = 88;
  const cursorRaster = document.createElement('canvas');
  cursorRaster.width = 44;
  cursorRaster.height = 44;
  const windowClip = { rect: { x: 77.4, y: 40, width: 1749.2, height: 992 }, radius: 12 };
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;

  await renderer.render({
    output: size,
    logical: size,
    signal: new AbortController().signal,
    layers: [
      {
        source: bgRaster,
        rect: { x: 0, y: 0, ...size },
        inverse: identity,
        backgroundWave: { time: 3.1, amount: 0.5, rasterHeight: size.height },
      },
      {
        source: headerRaster,
        rect: { x: 77.4, y: 40, width: 1749.2, height: 88 },
        inverse: identity,
        clip: windowClip,
      },
      {
        source: videoFrameWithFormat('I420', 1904, 984),
        rect: { x: 77.4, y: 128, width: 1749.2, height: 904 },
        inverse: identity,
        clip: windowClip,
      },
      {
        source: cursorRaster,
        rect: { x: 548, y: 441, width: 44, height: 44 },
        inverse: identity,
        clip: windowClip,
      },
    ],
  });

  // 4 strips for backgroundWave + 1 header + 1 video + 1 cursor = 7 draws, 4 pipelines/bindGroups.
  expect(g.pass.setPipeline).toHaveBeenCalledTimes(4);
  expect(g.pass.setBindGroup).toHaveBeenCalledTimes(4);
  expect(g.pass.setScissorRect).toHaveBeenCalledTimes(7);
  expect(g.pass.draw).toHaveBeenCalledTimes(7);
  const waveStrips = g.pass.setScissorRect.mock.calls.slice(0, 4);
  const wavePixels = waveStrips.reduce((sum, [, , w, h]) => sum + w * h, 0);
  expect(wavePixels).toBe(size.width * size.height - 1746 * 891);
  expect(wavePixels).toBeLessThan(size.width * size.height * 0.25);

  // Fully covering zoomed opaque video skips backgroundWave completely (0 wave draws).
  g.pass.setPipeline.mockClear();
  g.pass.setBindGroup.mockClear();
  g.pass.setScissorRect.mockClear();
  g.pass.draw.mockClear();
  await renderer.render({
    output: size,
    logical: size,
    signal: new AbortController().signal,
    layers: [
      {
        source: bgRaster,
        rect: { x: 0, y: 0, ...size },
        inverse: identity,
        backgroundWave: { time: 3.2, amount: 0.5, rasterHeight: size.height },
      },
      {
        source: videoFrameWithFormat('I420', 1904, 984),
        rect: { x: -40, y: -40, width: 1984, height: 1152 },
        inverse: identity,
        clip: { rect: { x: -40, y: -40, width: 1984, height: 1152 }, radius: 12 },
      },
    ],
  });
  expect(g.pass.setPipeline).toHaveBeenCalledTimes(1);
  expect(g.pass.setScissorRect).toHaveBeenCalledTimes(1);
  expect(g.pass.draw).toHaveBeenCalledTimes(1);
});

it('culls only expensive backgroundWave behind opaque NV12 video and leaves non-wave draws unchanged', async () => {
  const g = graphics();
  const renderer = await owner();
  const size = { width: 1280, height: 720 };
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
  const bgRaster = document.createElement('canvas');
  bgRaster.width = 1280;
  bgRaster.height = 720;
  const shadowRaster = document.createElement('canvas');
  shadowRaster.width = 1120;
  shadowRaster.height = 600;
  const annotationRaster = document.createElement('canvas');
  annotationRaster.width = 120;
  annotationRaster.height = 60;
  const shadowLayer: GpuPreviewLayer = {
    source: shadowRaster,
    rect: { x: 80, y: 60, width: 1120, height: 600 },
    inverse: identity,
  };
  const videoLayer: GpuPreviewLayer = {
    source: videoFrameWithFormat('NV12', 1280, 720),
    rect: { x: 100, y: 80, width: 1080, height: 560 },
    inverse: identity,
    clip: { rect: { x: 100, y: 80, width: 1080, height: 560 }, radius: 10 },
  };
  const annotationLayer: GpuPreviewLayer = {
    source: annotationRaster,
    rect: { x: 300, y: 200, width: 120, height: 60 },
    inverse: identity,
  };

  // Plain non-wave background and shadow stay at 1 draw each (no extra draw-call overhead).
  await renderer.render({
    output: size,
    logical: size,
    signal: new AbortController().signal,
    layers: [
      { source: bgRaster, rect: { x: 0, y: 0, ...size }, inverse: identity },
      shadowLayer,
      videoLayer,
      annotationLayer,
    ],
  });
  expect(g.pass.setScissorRect).toHaveBeenCalledTimes(4);
  expect(g.pass.draw).toHaveBeenCalledTimes(4);
  expect(g.pass.setScissorRect.mock.calls[0]).toEqual([0, 0, size.width, size.height]);

  // Expensive backgroundWave is split into 4 strips while non-wave shadow remains 1 unchanged draw.
  g.pass.setScissorRect.mockClear();
  g.pass.draw.mockClear();
  await renderer.render({
    output: size,
    logical: size,
    signal: new AbortController().signal,
    layers: [
      {
        source: bgRaster,
        rect: { x: 0, y: 0, ...size },
        inverse: identity,
        backgroundWave: { time: 1.5, amount: 0.5, rasterHeight: size.height },
      },
      shadowLayer,
      videoLayer,
      annotationLayer,
    ],
  });

  // 4 strips for backgroundWave + 1 shadow + 1 video + 1 annotation = 7 draws.
  expect(g.pass.setScissorRect).toHaveBeenCalledTimes(7);
  expect(g.pass.draw).toHaveBeenCalledTimes(7);
  const wavePixels = g.pass.setScissorRect.mock.calls
    .slice(0, 4)
    .reduce((sum, [, , w, h]) => sum + w * h, 0);
  expect(wavePixels).toBeLessThan(size.width * size.height * 0.4);
});

it('keeps full backgroundWave for 3D, ellipse, alpha, blend, RGBA, filter, mask, or transition', async () => {
  const g = graphics();
  const selection = createGlTransitionSelection(GL_TRANSITIONS[0]!.name)!;
  vi.spyOn(glTransition, 'createGlTransitionGpu').mockReturnValue({
    prepareProgram: vi.fn(async () => ({}) as never),
    prepare: vi.fn(async () => ({}) as never),
    encode: vi.fn(() => ({ release: vi.fn() })),
    dispose: vi.fn(),
  });
  const renderer = await owner();
  const size = { width: 640, height: 360 };
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
  const bgRaster = document.createElement('canvas');
  bgRaster.width = 640;
  bgRaster.height = 360;
  const bgLayer: GpuPreviewLayer = {
    source: bgRaster,
    rect: { x: 0, y: 0, ...size },
    inverse: identity,
    backgroundWave: { time: 1, amount: 0.4, rasterHeight: size.height },
  };
  const baseVideo: GpuPreviewLayer = {
    source: videoFrameWithFormat('I420', 640, 360),
    rect: { x: 40, y: 40, width: 560, height: 280 },
    inverse: identity,
    clip: { rect: { x: 40, y: 40, width: 560, height: 280 }, radius: 8 },
  };

  const unculledVariants: GpuPreviewLayer[][] = [
    [bgLayer, { ...baseVideo, inverse: [1, 0, 0, 0, 1, 0, 0.001, 0, 1] }],
    [bgLayer, { ...baseVideo, clip: { rect: baseVideo.rect, radius: 8, shape: 'ellipse' } }],
    [bgLayer, { ...baseVideo, opacity: 0.9 }],
    [bgLayer, { ...baseVideo, blend: 'screen' }],
    [bgLayer, { ...baseVideo, source: videoFrameWithFormat('RGBA', 640, 360) }],
    [bgLayer, { ...baseVideo, blur: 4 }],
    [bgLayer, { ...baseVideo, cssFilter: { blur: 4 } }],
    [
      bgLayer,
      {
        ...baseVideo,
        imageFilters: {
          stack: { version: 1, filters: [createSourceImageFilter('sepia', 'f1')] },
          logical: size,
        },
      },
    ],
    [
      bgLayer,
      {
        source: raster(),
        rect: { x: 100, y: 100, width: 50, height: 50 },
        inverse: identity,
        blend: 'mask',
      },
      baseVideo,
    ],
    [
      bgLayer,
      {
        source: {
          kind: 'group',
          output: size,
          logical: size,
          composition: { kind: 'gl-transition', selection, progress: 0.5 },
          layers: [
            { source: raster(), rect: { x: 0, y: 0, ...size }, inverse: identity },
            baseVideo,
          ],
        },
        rect: { x: 0, y: 0, ...size },
        inverse: identity,
      },
    ],
  ];

  for (const layers of unculledVariants) {
    g.pass.setScissorRect.mockClear();
    g.commands.length = 0;
    await renderer.render({
      output: size,
      logical: size,
      signal: new AbortController().signal,
      layers,
    });
    const lastBegin = g.commands.lastIndexOf('begin');
    const mainPassDraws = g.commands.slice(lastBegin).filter((cmd) => cmd === 'draw').length;
    const mainPassScissors = g.pass.setScissorRect.mock.calls.slice(-mainPassDraws);
    // Main pass must keep 1 draw per layer with un-culled full viewport [0, 0, 640, 360] for backgroundWave.
    expect(mainPassScissors).toHaveLength(layers.length);
    expect(mainPassScissors[0]).toEqual([0, 0, size.width, size.height]);
  }
});

it('preserves full destinationCoverage for a trailing mask after culling an earlier backgroundWave', async () => {
  const g = graphics();
  const renderer = await owner();
  const size = { width: 640, height: 360 };
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
  const bgRaster = document.createElement('canvas');
  bgRaster.width = 640;
  bgRaster.height = 360;

  await renderer.render({
    output: size,
    logical: size,
    signal: new AbortController().signal,
    layers: [
      {
        source: bgRaster,
        rect: { x: 0, y: 0, ...size },
        inverse: identity,
        backgroundWave: { time: 1, amount: 0.4, rasterHeight: size.height },
      },
      {
        source: videoFrameWithFormat('I420', 640, 360),
        rect: { x: 40, y: 40, width: 560, height: 280 },
        inverse: identity,
        clip: { rect: { x: 40, y: 40, width: 560, height: 280 }, radius: 8 },
      },
      {
        source: raster(),
        rect: { x: 100, y: 100, width: 20, height: 20 },
        inverse: identity,
        blend: 'mask',
      },
    ],
  });

  // 4 strips for backgroundWave + 1 video + 1 mask = 6 draws; mask keeps full destinationCoverage.
  expect(g.pass.setScissorRect).toHaveBeenCalledTimes(6);
  expect(g.pass.setScissorRect.mock.calls.at(-1)).toEqual([0, 0, size.width, size.height]);
});

it('imports one external texture per VideoFrame within a submission only', async () => {
  const g = graphics();
  const renderer = await owner();
  const a = new VideoFrame(raster());
  const b = new VideoFrame(raster());
  try {
    const area = { ...layer(a), clip: { rect: { x: 1, y: 1, width: 20, height: 10 }, radius: 2 } };
    const frame = request([layer(a), area, layer(b), { ...area, opacity: 0.75 }, layer(b)]);
    for (let pass = 1; pass <= 2; pass++) {
      const image = await renderer.render(frame);
      image.close();
      expect(g.device.importExternalTexture).toHaveBeenCalledTimes(2 * pass);
      expect(g.device.importExternalTexture.mock.calls.at(-2)?.[0].source).toBe(a);
      expect(g.device.importExternalTexture.mock.calls.at(-1)?.[0].source).toBe(b);
      expect(g.pass.draw).toHaveBeenCalledTimes(5 * pass);
    }
  } finally {
    a.close();
    b.close();
    renderer.dispose();
  }
});

it('reports shared-origin relative device timing across both slots only when recordGpuTiming is set', async () => {
  const g = graphics();
  Object.assign(g.adapter, { features: new Set(['timestamp-query']) });
  const createQuerySet = vi.fn(() => ({ destroy: vi.fn() }));
  Object.assign(g.device, { createQuerySet });
  const slot0Map1 = deferred<void>();
  const slot0Map2 = deferred<void>();
  const slot1Map = deferred<void>();
  const readBuffers = [
    {
      destroy: vi.fn(),
      mapAsync: vi
        .fn()
        .mockReturnValueOnce(slot0Map1.promise)
        .mockReturnValueOnce(slot0Map2.promise),
      getMappedRange: () => new BigUint64Array([5_000_000_000n, 5_009_000_000n]).buffer,
      unmap: vi.fn(),
    },
    {
      destroy: vi.fn(),
      mapAsync: vi.fn().mockReturnValueOnce(slot1Map.promise),
      getMappedRange: () => new BigUint64Array([5_015_000_000n, 5_021_000_000n]).buffer,
      unmap: vi.fn(),
    },
  ];
  let readIndex = 0;
  const createBuffer = g.device.createBuffer.getMockImplementation()!;
  g.device.createBuffer.mockImplementation((descriptor?: GPUBufferDescriptor) =>
    descriptor?.usage === 0x9 ? readBuffers[readIndex++]! : createBuffer()
  );
  const resolveQuerySet = vi.fn();
  const copyBufferToBuffer = vi.fn();
  const createEncoder = g.device.createCommandEncoder.getMockImplementation()!;
  g.device.createCommandEncoder.mockImplementation(() => ({
    ...createEncoder(),
    resolveQuerySet,
    copyBufferToBuffer,
  }));

  const renderer = await owner({ maximumInFlight: 2, measureGpuWork: true });
  const frame1Fence = deferred<void>();
  const frame2Fence = deferred<void>();
  g.queue.onSubmittedWorkDone
    .mockReturnValueOnce(frame1Fence.promise)
    .mockReturnValueOnce(frame2Fence.promise);

  const slot0Work = vi.fn();
  const slot1Work = vi.fn();
  const frame1 = renderer.render({
    ...request(),
    onGpuWork: slot0Work,
    recordGpuTiming: true,
  });
  await vi.waitFor(() => expect(g.queue.onSubmittedWorkDone).toHaveBeenCalledTimes(1));
  const frame2 = renderer.render({
    ...request(),
    onGpuWork: slot1Work,
    recordGpuTiming: true,
  });
  try {
    await vi.waitFor(() => expect(g.queue.onSubmittedWorkDone).toHaveBeenCalledTimes(2));
    frame1Fence.resolve();
    frame2Fence.resolve();
    const [img1, img2] = await Promise.all([frame1, frame2]);
    img1.close();
    img2.close();

    slot0Map1.resolve();
    await vi.waitFor(() =>
      expect(slot0Work).toHaveBeenCalledExactlyOnceWith(9, { startMs: 0, endMs: 9 })
    );
    slot1Map.resolve();
    await vi.waitFor(() =>
      expect(slot1Work).toHaveBeenCalledExactlyOnceWith(6, { startMs: 15, endMs: 21 })
    );
    expect(createQuerySet).toHaveBeenCalledTimes(2);
    expect(resolveQuerySet).toHaveBeenCalledTimes(2);
    expect(copyBufferToBuffer).toHaveBeenCalledTimes(2);

    // Without recordGpuTiming, onGpuWork receives only the scalar duration (1 argument).
    const scalarOnly = vi.fn();
    const img3 = await renderer.render({
      ...request(),
      onGpuWork: scalarOnly,
    });
    img3.close();
    slot0Map2.resolve();
    await vi.waitFor(() => expect(scalarOnly).toHaveBeenCalledExactlyOnceWith(9));
  } finally {
    frame1Fence.resolve();
    frame2Fence.resolve();
    slot0Map1.resolve();
    slot0Map2.resolve();
    slot1Map.resolve();
    await Promise.allSettled([frame1, frame2]);
  }
});

it('counts deviceShared raster creation and upload via recordGpuTransfer on first borrow, skips on hit', async () => {
  const g = graphics();
  const renderer = await owner();
  const sharedSource = raster();
  const revisionA = {};
  const revisionB = {};
  const transfers: Array<['upload' | 'texture', number]> = [];
  const observePhase = Object.assign(() => undefined, {
    recordGpuTransfer: (kind: 'upload' | 'texture', bytes: number) => {
      transfers.push([kind, bytes]);
    },
  });
  const sharedLayer = (revision: object): GpuPreviewLayer => ({
    ...layer(sharedSource),
    cache: { key: 'shared-bg', revision, deviceShared: true },
  });

  (
    await renderer.render({
      ...request([sharedLayer(revisionA)]),
      observePhase,
    })
  ).close();
  expect(transfers).toEqual([
    ['texture', 32 * 18 * 4],
    ['upload', 32 * 18 * 4],
  ]);

  transfers.length = 0;
  (
    await renderer.render({
      ...request([sharedLayer(revisionA)]),
      observePhase,
    })
  ).close();
  expect(transfers).toEqual([]);

  // Without observePhase, shared raster upload still succeeds with no observer callbacks.
  (await renderer.render(request([sharedLayer(revisionB)]))).close();
  expect(transfers).toEqual([]);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(2);
});

it('reports presentation mode and acquireTexture/handoff steps only when observePresentation is set', async () => {
  const g = graphics();
  const renderer = await owner();

  const offscreenCanvas = document.createElement('canvas');
  offscreenCanvas.width = 64;
  offscreenCanvas.height = 36;
  const bitmapContext = { transferFromImageBitmap: vi.fn() };
  vi.spyOn(offscreenCanvas, 'getContext').mockImplementation(((kind: string) =>
    kind === 'bitmaprenderer' ? bitmapContext : null) as HTMLCanvasElement['getContext']);
  const offscreenSurface = renderer.createSurface!(offscreenCanvas, { offscreen: true });

  const directCanvas = document.createElement('canvas');
  directCanvas.width = 64;
  directCanvas.height = 36;
  const directContext = {
    configure: vi.fn(),
    unconfigure: vi.fn(),
    getCurrentTexture: vi.fn(() => g.contexts[0]!.getCurrentTexture()),
  };
  vi.spyOn(directCanvas, 'getContext').mockImplementation(((kind: string) =>
    kind === 'webgpu' ? directContext : null) as HTMLCanvasElement['getContext']);
  const directSurface = renderer.createSurface!(directCanvas, { offscreen: false });

  const offscreenEvents: string[] = [];
  await offscreenSurface.present({
    ...request(),
    observePresentation: {
      mode(mode) {
        offscreenEvents.push(`mode:${mode}`);
      },
      begin(step) {
        offscreenEvents.push(`begin:${step}`);
        return (outcome) => {
          offscreenEvents.push(`end:${step}:${outcome}`);
        };
      },
    },
  });
  expect(offscreenEvents).toEqual([
    'mode:offscreen-bitmap',
    'begin:acquireTexture',
    'end:acquireTexture:completed',
    'begin:handoff',
    'end:handoff:completed',
  ]);

  const captureEvents: string[] = [];
  const captured = await offscreenSurface.capture!({
    ...request(),
    observePresentation: {
      mode(mode) {
        captureEvents.push(`mode:${mode}`);
      },
      begin(step) {
        captureEvents.push(`begin:${step}`);
        return (outcome) => {
          captureEvents.push(`end:${step}:${outcome}`);
        };
      },
    },
  });
  captured.close();
  expect(captureEvents).toEqual([
    'mode:offscreen-bitmap',
    'begin:acquireTexture',
    'end:acquireTexture:completed',
    'begin:handoff',
    'end:handoff:completed',
  ]);

  const directEvents: string[] = [];
  await directSurface.present({
    ...request(),
    observePresentation: {
      mode(mode) {
        directEvents.push(`mode:${mode}`);
      },
      begin(step) {
        directEvents.push(`begin:${step}`);
        return (outcome) => {
          directEvents.push(`end:${step}:${outcome}`);
        };
      },
    },
  });
  expect(directEvents).toEqual([
    'mode:direct-canvas',
    'begin:acquireTexture',
    'end:acquireTexture:completed',
  ]);

  // Observer off: no clock reads or presentation observer callbacks.
  const nowSpy = vi.spyOn(performance, 'now');
  await directSurface.present(request());
  expect(nowSpy).not.toHaveBeenCalled();

  offscreenSurface.dispose();
  directSurface.dispose();
});

it('reuses same-size transient slot textures on each upload and replaces on resize or failure', async () => {
  const g = graphics();
  const renderer = await owner({ reserve: g.reserve, maximumInFlight: 2 });
  const transfers: Array<['upload' | 'texture', number]> = [];
  const observePhase = Object.assign(() => undefined, {
    recordGpuTransfer: (kind: 'upload' | 'texture', bytes: number) => {
      transfers.push([kind, bytes]);
    },
  });
  const canvasA = raster();
  const canvasB = raster();
  const bytes32x18 = 32 * 18 * 4;

  // Initial allocation on slot 0.
  (await renderer.render({ ...request([layer(canvasA)]), observePhase })).close();
  const tex0 = g.device.createTexture.mock.results[0]!.value;
  expect(g.device.createTexture).toHaveBeenCalledTimes(1);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(1);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenLastCalledWith(
    { source: canvasA },
    { texture: tex0, premultipliedAlpha: true },
    [32, 18]
  );
  expect(transfers).toEqual([
    ['texture', bytes32x18],
    ['upload', bytes32x18],
  ]);
  const baselineBytes = renderer.allocatedBytes;

  // Same-size transient canvas update after slot retirement reuses tex0 and uploads new content.
  transfers.length = 0;
  (await renderer.render({ ...request([layer(canvasB)]), observePhase })).close();
  expect(g.device.createTexture).toHaveBeenCalledTimes(1);
  expect(tex0.destroy).not.toHaveBeenCalled();
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(2);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenLastCalledWith(
    { source: canvasB },
    { texture: tex0, premultipliedAlpha: true },
    [32, 18]
  );
  expect(transfers).toEqual([['upload', bytes32x18]]);
  expect(renderer.allocatedBytes).toBe(baselineBytes);

  // Re-rendering the same transient canvas instance still uploads its pixels every draw.
  transfers.length = 0;
  (await renderer.render({ ...request([layer(canvasB)]), observePhase })).close();
  expect(g.device.createTexture).toHaveBeenCalledTimes(1);
  expect(tex0.destroy).not.toHaveBeenCalled();
  expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(3);
  expect(transfers).toEqual([['upload', bytes32x18]]);

  // Concurrent second in-flight slot keeps its own texture (no cross-slot sharing).
  const fence0 = deferred<void>();
  const fence1 = deferred<void>();
  g.queue.onSubmittedWorkDone
    .mockReturnValueOnce(fence0.promise)
    .mockReturnValueOnce(fence1.promise);
  const pending0 = renderer.render(request([layer(canvasA)]));
  let pending1: Promise<ImageBitmap> | undefined;
  try {
    await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(4));
    pending1 = renderer.render(request([layer(canvasB)]));
    await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(5));
    expect(g.device.createTexture).toHaveBeenCalledTimes(2);
    const tex1 = g.device.createTexture.mock.results[1]!.value;
    expect(tex1).not.toBe(tex0);
    expect(tex0.destroy).not.toHaveBeenCalled();
    expect(g.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(5);
    expect(g.queue.copyExternalImageToTexture).toHaveBeenNthCalledWith(
      4,
      { source: canvasA },
      { texture: tex0, premultipliedAlpha: true },
      [32, 18]
    );
    expect(g.queue.copyExternalImageToTexture).toHaveBeenNthCalledWith(
      5,
      { source: canvasB },
      { texture: tex1, premultipliedAlpha: true },
      [32, 18]
    );
    fence0.resolve();
    fence1.resolve();
    const [img0, img1] = await Promise.all([pending0, pending1]);
    img0.close();
    img1.close();
  } finally {
    fence0.resolve();
    fence1.resolve();
    await Promise.allSettled([pending0, pending1]);
  }
  const tex1 = g.device.createTexture.mock.results[1]!.value;

  // Resize drops the old transient texture and allocates a new one with updated diagnostics.
  const larger = document.createElement('canvas');
  larger.width = 40;
  larger.height = 20;
  const bytes40x20 = 40 * 20 * 4;
  transfers.length = 0;
  (await renderer.render({ ...request([layer(larger)]), observePhase })).close();
  expect(tex0.destroy).toHaveBeenCalledOnce();
  expect(g.device.createTexture).toHaveBeenCalledTimes(3);
  const tex2 = g.device.createTexture.mock.results[2]!.value;
  expect(transfers).toEqual([
    ['texture', bytes40x20],
    ['upload', bytes40x20],
  ]);
  expect(g.queue.copyExternalImageToTexture).toHaveBeenLastCalledWith(
    { source: larger },
    { texture: tex2, premultipliedAlpha: true },
    [40, 20]
  );

  // Validation failure during in-place transient update discards tex2 and recovers on retry.
  const larger2 = document.createElement('canvas');
  larger2.width = 40;
  larger2.height = 20;
  g.device.popErrorScope.mockResolvedValueOnce({ message: 'transient validation failed' });
  await expect(renderer.render(request([layer(larger2)]))).rejects.toThrow(
    'transient validation failed'
  );
  expect(tex2.destroy).toHaveBeenCalledOnce();
  transfers.length = 0;
  (await renderer.render({ ...request([layer(larger2)]), observePhase })).close();
  expect(g.device.createTexture).toHaveBeenCalledTimes(4);
  const tex3 = g.device.createTexture.mock.results[3]!.value;
  expect(transfers).toEqual([
    ['texture', bytes40x20],
    ['upload', bytes40x20],
  ]);

  // Aborting while an in-place transient update is in flight holds tex3 through the fence, then discards it.
  const abortFence = deferred<void>();
  g.queue.onSubmittedWorkDone.mockReturnValueOnce(abortFence.promise);
  const controller = new AbortController();
  const aborted = renderer.render(request([layer(larger2)], controller.signal));
  try {
    await vi.waitFor(() => expect(g.queue.submit).toHaveBeenCalledTimes(9));
    controller.abort();
    expect(tex3.destroy).not.toHaveBeenCalled();
    abortFence.resolve();
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });
    expect(tex3.destroy).toHaveBeenCalledOnce();
  } finally {
    abortFence.resolve();
    await aborted.catch(() => {});
  }

  // Omitting the transient layer evicts its retained texture; disposal releases all reservations once.
  (await renderer.render(request([layer(larger2)]))).close();
  expect(g.device.createTexture).toHaveBeenCalledTimes(5);
  const tex4 = g.device.createTexture.mock.results[4]!.value;
  (await renderer.render(request([]))).close();
  expect(tex4.destroy).toHaveBeenCalledOnce();
  renderer.dispose();
  expect(tex1.destroy).toHaveBeenCalledOnce();
  expect(renderer.allocatedBytes).toBe(0);
  for (const admission of g.reserve.mock.results) {
    expect(admission.value.release).toHaveBeenCalledOnce();
  }
});
