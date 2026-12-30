// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { graphics } from '../video/composition/canvas/gpu-preview.test-support';
import {
  createSourceImageFilterGpu,
  createSourceImageFilterGpuPrograms,
  sourceImageFilterGpuBytes,
  type SourceImageFilterReuseKey,
} from './gpu';
import { createSourceImageFilter } from './contract';
import { compileSourceImageFilters } from './plan';
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function fixture() {
  const mock = graphics();
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('Expected adapter.');
  const device = await adapter.requestDevice();
  const owner = await createSourceImageFilterGpu(device, mock.reserve);
  const source = device.createTexture({ size: [64, 48], format: 'rgba8unorm', usage: 4 });
  const program = compileSourceImageFilters(
    { version: 1, filters: [createSourceImageFilter('bloom', 'a')] },
    { width: 64, height: 48 }
  );
  return { mock, device, owner, source, program };
}
it('retains scratch and unique uniforms across completed frames without owning device or input', async () => {
  const { mock, device, owner, source, program } = await fixture();
  owner.beginFrame();
  const result = owner.encode(device.createCommandEncoder(), source, 'video', program);
  expect(result).not.toBe(source);
  expect(mock.pass.draw).toHaveBeenCalledTimes(program.steps.length);
  expect(new Set(mock.queue.writeBuffer.mock.calls.map(([buffer]) => buffer)).size).toBe(
    program.steps.length
  );
  expect(owner.allocatedBytes).toBe(program.scratchCount * 64 * 48 * 8 + program.steps.length * 64);
  expect(() => owner.encode(device.createCommandEncoder(), source, 'video', program)).toThrow();
  const allocations = mock.device.createTexture.mock.calls.length;
  owner.endFrame();
  owner.beginFrame();
  expect(owner.encode(device.createCommandEncoder(), source, 'video', program)).toBe(result);
  expect(mock.device.createTexture).toHaveBeenCalledTimes(allocations);
  owner.dispose();
  expect(owner.allocatedBytes).toBeGreaterThan(0);
  owner.endFrame();
  expect(owner.allocatedBytes).toBe(0);
  expect(mock.device.destroy).not.toHaveBeenCalled();
  const borrowed = mock.device.createTexture.mock.results[0];
  if (borrowed?.type !== 'return') throw new Error('Expected source.');
  expect(borrowed.value.destroy).not.toHaveBeenCalled();
  for (const result of mock.reserve.mock.results)
    if (result.type === 'return') expect(result.value.release).toHaveBeenCalledTimes(1);
});
it('reclaims prior UHD paths and surplus textures without releasing the active frame', async () => {
  const { device, owner } = await fixture();
  const size = { width: 3840, height: 2160 };
  const pixels = size.width * size.height;
  const source = device.createTexture({
    size: [size.width, size.height],
    format: 'rgba8unorm',
    usage: 4,
  });
  const mono = createSourceImageFilter('monochrome', 'a');
  const light = compileSourceImageFilters({ version: 1, filters: [mono] }, size);
  const heavy = compileSourceImageFilters(
    { version: 1, filters: [mono, createSourceImageFilter('blur', 'b')] },
    size
  );
  const encode = (key: string, program: typeof light) =>
    owner.encode(device.createCommandEncoder(), source, key, program);
  const bytes = sourceImageFilterGpuBytes(heavy, pixels);
  expect(bytes).toBe(3 * pixels * 8 + heavy.steps.length * 64);
  owner.beginFrame();
  encode('old', heavy);
  owner.endFrame(true);
  owner.beginFrame();
  encode('left', heavy);
  expect(owner.allocatedBytes).toBe(bytes);
  owner.endFrame(true);
  owner.beginFrame();
  const active = encode('left', light);
  encode('right', heavy);
  expect(owner.allocatedBytes).toBe(bytes + sourceImageFilterGpuBytes(light, pixels));
  expect(() => encode('extra', light)).toThrow();
  expect(active.destroy).not.toHaveBeenCalled();
  owner.endFrame(true);
  owner.dispose();
  expect(active.destroy).toHaveBeenCalledOnce();
  expect(owner.allocatedBytes).toBe(0);
});

it('bypasses neutral stacks and releases unused paths after completion', async () => {
  const { device, owner, source, program } = await fixture();
  owner.beginFrame();
  expect(
    owner.encode(
      device.createCommandEncoder(),
      source,
      'neutral',
      compileSourceImageFilters({ version: 1, filters: [] }, { width: 64, height: 48 })
    )
  ).toBe(source);
  expect(owner.allocatedBytes).toBe(0);
  owner.encode(device.createCommandEncoder(), source, 'video', program);
  owner.endFrame();
  owner.beginFrame();
  owner.endFrame();
  expect(owner.allocatedBytes).toBe(0);
  owner.dispose();
});
it('releases partial allocation after refusal and permits a later retry', async () => {
  const { mock, device, owner, source, program } = await fixture();
  mock.device.createBuffer.mockImplementationOnce(() => {
    throw new Error('Allocation refused.');
  });
  owner.beginFrame();
  expect(() => owner.encode(device.createCommandEncoder(), source, 'video', program)).toThrow(
    'Allocation refused'
  );
  expect(owner.allocatedBytes).toBeGreaterThan(0);
  owner.endFrame();
  expect(owner.allocatedBytes).toBe(0);
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', program);
  owner.endFrame();
  owner.dispose();
  expect(owner.allocatedBytes).toBe(0);
});
function viewTextureId(value: unknown): number {
  if (typeof value === 'object' && value !== null && 'textureId' in value) {
    const id = value.textureId;
    if (typeof id === 'number') return id;
  }
  throw new Error('Expected mocked texture view.');
}
function pipelineEntryPoints(mock: ReturnType<typeof graphics>) {
  return mock.device.createRenderPipelineAsync.mock.calls.map(
    ([desc]) => desc.fragment?.entryPoint
  );
}
it('skips fused pipeline for Sharpen, Blur-only, and zero-radius Bloom', async () => {
  const { mock, device, owner, source } = await fixture();
  const zeroBloom = createSourceImageFilter('bloom', 'zero');
  if (zeroBloom.kind !== 'bloom') throw new Error('Expected Bloom.');
  zeroBloom.parameters.radius = 0;
  const programs = [
    createSourceImageFilter('sharpen', 's'),
    createSourceImageFilter('blur', 'b'),
    zeroBloom,
  ].map((entry) =>
    compileSourceImageFilters({ version: 1, filters: [entry] }, { width: 64, height: 48 }, 0, {
      fuseBloom: true,
    })
  );
  await owner.prepare(programs);
  expect(pipelineEntryPoints(mock)).toEqual(['fragment']);
  owner.beginFrame();
  programs.forEach((program, index) => {
    owner.encode(device.createCommandEncoder(), source, `p-${index}`, program);
  });
  const basePipeline = await mock.device.createRenderPipelineAsync.mock.results[0]?.value;
  expect(mock.pass.setPipeline.mock.calls.every(([pipeline]) => pipeline === basePipeline)).toBe(
    true
  );
  owner.endFrame();
  owner.dispose();
});
it('compiles fused Bloom lazily and encodes non-aliasing targets', async () => {
  const { mock, device, owner, source } = await fixture();
  const fused = compileSourceImageFilters(
    { version: 1, filters: [createSourceImageFilter('bloom', 'a')] },
    { width: 64, height: 48 },
    0,
    { fuseBloom: true }
  );
  expect(fused.steps).toHaveLength(5);
  expect(pipelineEntryPoints(mock)).toEqual(['fragment']);
  owner.beginFrame();
  expect(() => owner.encode(device.createCommandEncoder(), source, 'video', fused)).toThrow();
  expect(owner.allocatedBytes).toBe(0);
  owner.endFrame();
  await owner.prepare([fused]);
  await owner.prepare([fused]);
  expect(pipelineEntryPoints(mock)).toEqual(['fragment', 'fragmentKawaseBloom']);
  owner.beginFrame();
  const result = owner.encode(device.createCommandEncoder(), source, 'video', fused);
  expect(result).not.toBe(source);
  expect(mock.pass.draw).toHaveBeenCalledTimes(5);
  expect(owner.allocatedBytes).toBe(fused.scratchCount * 64 * 48 * 8 + fused.steps.length * 64);
  const basePipeline = await mock.device.createRenderPipelineAsync.mock.results[0]?.value;
  const fusedPipeline = await mock.device.createRenderPipelineAsync.mock.results[1]?.value;
  expect(mock.pass.setPipeline.mock.calls.map(([pipeline]) => pipeline)).toEqual([
    basePipeline,
    basePipeline,
    basePipeline,
    basePipeline,
    fusedPipeline,
  ]);
  const encoderResult = mock.device.createCommandEncoder.mock.results.at(-1);
  if (encoderResult?.type !== 'return') throw new Error('Expected encoder.');
  const passes = encoderResult.value.beginRenderPass.mock.calls;
  const binds = mock.device.createBindGroup.mock.calls;
  const sourceId = viewTextureId(source.createView());
  expect(passes).toHaveLength(5);
  expect(binds).toHaveLength(5);
  for (let i = 0; i < 5; i++) {
    const attachment = [...passes[i]![0].colorAttachments][0];
    const entries = [...binds[i]![0].entries];
    const outputId = viewTextureId(attachment?.view);
    const inputId = viewTextureId(entries[1]?.resource);
    const baseId = viewTextureId(entries[2]?.resource);
    expect(outputId).not.toBe(inputId);
    expect(outputId).not.toBe(baseId);
    if (i === 4) {
      expect(inputId).not.toBe(sourceId);
      expect(baseId).toBe(sourceId);
    }
  }
  owner.endFrame();
  owner.dispose();
  expect(owner.allocatedBytes).toBe(0);
});
it('retries fused Bloom compilation after failure', async () => {
  const { mock, device, owner, source } = await fixture();
  const fused = compileSourceImageFilters(
    { version: 1, filters: [createSourceImageFilter('bloom', 'a')] },
    { width: 64, height: 48 },
    0,
    { fuseBloom: true }
  );
  const blur = compileSourceImageFilters(
    { version: 1, filters: [createSourceImageFilter('blur', 'b')] },
    { width: 64, height: 48 },
    0,
    { fuseBloom: true }
  );
  mock.device.createRenderPipelineAsync.mockRejectedValueOnce(new Error('Compile failed.'));
  await expect(owner.prepare([fused])).rejects.toThrow('Compile failed.');
  owner.beginFrame();
  expect(() => owner.encode(device.createCommandEncoder(), source, 'fused', fused)).toThrow();
  owner.encode(device.createCommandEncoder(), source, 'blur', blur);
  owner.endFrame();
  await owner.prepare([fused]);
  expect(pipelineEntryPoints(mock)).toEqual([
    'fragment',
    'fragmentKawaseBloom',
    'fragmentKawaseBloom',
  ]);
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'fused', fused);
  expect(mock.pass.setPipeline.mock.calls.at(-1)?.[0]).toBe(
    await mock.device.createRenderPipelineAsync.mock.results[2]?.value
  );
  owner.endFrame();
  owner.dispose();
});
it('retries one failed advisory source-filter compile for both waiting frame slots', async () => {
  const mock = graphics();
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('Expected adapter.');
  const programs = createSourceImageFilterGpuPrograms(await adapter.requestDevice());
  const compiling = Promise.withResolvers<never>();
  mock.device.createRenderPipelineAsync.mockImplementationOnce(() => compiling.promise);
  const advisory = expect(programs.get('fragment', true)).rejects.toThrow('first compile');
  const foreground = Promise.all([programs.get('fragment'), programs.get('fragment')]);
  expect(mock.device.createRenderPipelineAsync).toHaveBeenCalledOnce();
  compiling.reject(new Error('first compile'));
  await advisory;
  const [first, second] = await foreground;
  expect(first).toBe(second);
  expect(mock.device.createRenderPipelineAsync).toHaveBeenCalledTimes(2);
});
it('rejects base pipeline validation failure with synchronous error scopes', async () => {
  const mock = graphics();
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('Expected adapter.');
  const device = await adapter.requestDevice();
  mock.device.popErrorScope.mockResolvedValueOnce({ message: 'invalid base shader' });
  await expect(createSourceImageFilterGpu(device, mock.reserve)).rejects.toThrow(
    'invalid base shader'
  );
  expect(mock.device.pushErrorScope).toHaveBeenCalledExactlyOnceWith('validation');
  expect(mock.device.popErrorScope).toHaveBeenCalledOnce();
  expect(mock.device.pushErrorScope.mock.invocationCallOrder[0]!).toBeLessThan(
    mock.device.createShaderModule.mock.invocationCallOrder[0]!
  );
  expect(mock.device.createRenderPipelineAsync.mock.invocationCallOrder[0]!).toBeLessThan(
    mock.device.popErrorScope.mock.invocationCallOrder[0]!
  );
});
it('retains the validated base shader on a fused Bloom validation failure', async () => {
  const { mock, device, owner, source } = await fixture();
  const fused = compileSourceImageFilters(
    { version: 1, filters: [createSourceImageFilter('bloom', 'a')] },
    { width: 64, height: 48 },
    0,
    { fuseBloom: true }
  );
  const blur = compileSourceImageFilters(
    { version: 1, filters: [createSourceImageFilter('blur', 'b')] },
    { width: 64, height: 48 },
    0,
    { fuseBloom: true }
  );
  mock.device.popErrorScope.mockResolvedValueOnce({ message: 'invalid fused shader' });
  await expect(owner.prepare([fused])).rejects.toThrow('invalid fused shader');
  owner.beginFrame();
  expect(() => owner.encode(device.createCommandEncoder(), source, 'fused', fused)).toThrow();
  owner.encode(device.createCommandEncoder(), source, 'blur', blur);
  owner.endFrame();
  await owner.prepare([fused]);
  expect(mock.device.createShaderModule).toHaveBeenCalledOnce();
  expect(pipelineEntryPoints(mock)).toEqual([
    'fragment',
    'fragmentKawaseBloom',
    'fragmentKawaseBloom',
  ]);
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'fused', fused);
  expect(mock.pass.setPipeline.mock.calls.at(-1)?.[0]).toBe(
    await mock.device.createRenderPipelineAsync.mock.results[2]?.value
  );
  owner.endFrame();
  owner.dispose();
});
function sharpenReuseKey(
  sampleToken: object,
  program: ReturnType<typeof compileSourceImageFilters>,
  overrides?: Partial<Extract<SourceImageFilterReuseKey, { staticProgram?: false }>>
): SourceImageFilterReuseKey {
  const step = program.steps[0]!;
  return {
    sampleToken,
    textureWidth: 64,
    textureHeight: 48,
    textureFormat: undefined,
    preparedNative: false,
    codedWidth: 64,
    codedHeight: 48,
    displayWidth: 64,
    displayHeight: 48,
    frameFormat: 'RGBA',
    timestamp: 4_000_000,
    duration: 33_333,
    hasVisibleRect: false,
    visibleX: 0,
    visibleY: 0,
    visibleWidth: 0,
    visibleHeight: 0,
    colorPrimaries: 'bt709',
    colorTransfer: 'bt709',
    colorMatrix: 'bt709',
    colorFullRange: false,
    strength: step.values[0]!,
    intensity: step.values[1]!,
    logicalWidth: program.logical.width,
    logicalHeight: program.logical.height,
    ...overrides,
  };
}
it('reuses a validated single-Sharpen output on matching key without extra passes or allocations', async () => {
  const { mock, device, owner, source } = await fixture();
  const sharpen = compileSourceImageFilters(
    { version: 1, filters: [createSourceImageFilter('sharpen', 's')] },
    { width: 64, height: 48 }
  );
  const token = Object.freeze({});
  const key = sharpenReuseKey(token, sharpen);
  owner.beginFrame();
  const first = owner.encode(device.createCommandEncoder(), source, 'video', sharpen, key);
  owner.endFrame(true);
  expect(mock.pass.draw).toHaveBeenCalledTimes(1);
  expect(mock.queue.writeBuffer).toHaveBeenCalledTimes(1);
  const allocations = mock.device.createTexture.mock.calls.length;
  const bytes = owner.allocatedBytes;

  owner.beginFrame();
  const second = owner.encode(device.createCommandEncoder(), source, 'video', sharpen, { ...key });
  owner.endFrame(true);
  expect(second).toBe(first);
  expect(mock.pass.draw).toHaveBeenCalledTimes(1);
  expect(mock.queue.writeBuffer).toHaveBeenCalledTimes(1);
  expect(mock.device.createTexture).toHaveBeenCalledTimes(allocations);
  expect(owner.allocatedBytes).toBe(bytes);
  owner.dispose();
  expect(owner.allocatedBytes).toBe(0);
});
it('invalidates retained Sharpen output after changes or failures', async () => {
  const { mock, device, owner, source } = await fixture();
  const filter = createSourceImageFilter('sharpen', 's');
  if (filter.kind !== 'sharpen') throw new Error('Expected Sharpen.');
  const sharpen = compileSourceImageFilters(
    { version: 1, filters: [filter] },
    { width: 64, height: 48 }
  );
  const token = Object.freeze({});
  const key = sharpenReuseKey(token, sharpen);

  // Default endFrame() and endFrame(false) never commit reuse.
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', sharpen, key);
  owner.endFrame();
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', sharpen, key);
  owner.endFrame(false);
  expect(mock.pass.draw).toHaveBeenCalledTimes(2);

  // Commit, hit once, then clear completed reuse on an incomplete frame.
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', sharpen, key);
  owner.endFrame(true);
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', sharpen, key);
  owner.endFrame(false);
  expect(mock.pass.draw).toHaveBeenCalledTimes(3);
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', sharpen, key);
  owner.endFrame(true);
  expect(mock.pass.draw).toHaveBeenCalledTimes(4);

  // Changed sample token, descriptor, or Sharpen program misses.
  const otherTokenKey = sharpenReuseKey(Object.freeze({}), sharpen);
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', sharpen, otherTokenKey);
  owner.endFrame(true);
  expect(mock.pass.draw).toHaveBeenCalledTimes(5);

  const otherColorKey = sharpenReuseKey(otherTokenKey.sampleToken, sharpen, {
    colorPrimaries: 'smpte170m',
  });
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', sharpen, otherColorKey);
  owner.endFrame(true);
  expect(mock.pass.draw).toHaveBeenCalledTimes(6);

  filter.parameters.strength = 0.9;
  const stronger = compileSourceImageFilters(
    { version: 1, filters: [filter] },
    { width: 64, height: 48 }
  );
  const strongerKey = sharpenReuseKey(otherTokenKey.sampleToken, stronger);
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', stronger, strongerKey);
  owner.endFrame(true);
  expect(mock.pass.draw).toHaveBeenCalledTimes(7);

  // Ineligible overwrite clears reuse so returning to the prior key recomputes.
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', stronger);
  owner.endFrame(true);
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', stronger, strongerKey);
  owner.endFrame(true);
  expect(mock.pass.draw).toHaveBeenCalledTimes(9);

  // Encode failure and resize drop the entry cleanly.
  mock.pass.draw.mockImplementationOnce(() => {
    throw new Error('encode failed');
  });
  owner.beginFrame();
  expect(() => owner.encode(device.createCommandEncoder(), source, 'video', stronger, key)).toThrow(
    'encode failed'
  );
  owner.endFrame(false);
  expect(owner.allocatedBytes).toBe(0);
  owner.dispose();
});

function staticProgramKey(
  sampleToken: object,
  program: ReturnType<typeof compileSourceImageFilters>,
  overrides?: Partial<Extract<SourceImageFilterReuseKey, { staticProgram: true }>>
): SourceImageFilterReuseKey {
  return {
    sampleToken,
    textureWidth: 64,
    textureHeight: 48,
    textureFormat: undefined,
    preparedNative: true,
    codedWidth: 64,
    codedHeight: 56,
    displayWidth: 64,
    displayHeight: 48,
    frameFormat: 'NV12',
    timestamp: 4_000_000,
    duration: 33_333,
    hasVisibleRect: true,
    visibleX: 0,
    visibleY: 0,
    visibleWidth: 64,
    visibleHeight: 48,
    colorPrimaries: 'bt709',
    colorTransfer: 'bt709',
    colorMatrix: 'bt709',
    colorFullRange: false,
    logicalWidth: program.logical.width,
    logicalHeight: program.logical.height,
    staticProgram: true,
    programResult: program.result,
    programScratchCount: program.scratchCount,
    programSteps: program.steps,
    ...overrides,
  };
}

it('reuses validated multistep static programs via tryReuse and encode', async () => {
  const { mock, device, owner, source } = await fixture();
  const program = compileSourceImageFilters(
    {
      version: 1,
      filters: [
        createSourceImageFilter('blur', 'b'),
        createSourceImageFilter('bloom', 'bl'),
        createSourceImageFilter('sharpen', 's'),
      ],
    },
    { width: 64, height: 48 },
    1,
    { fuseBloom: true }
  );
  await owner.prepare([program]);
  expect(program.scratchCount).toBeGreaterThan(1);
  expect(program.result).not.toBe(0);
  const token = Object.freeze({});
  const key = staticProgramKey(token, program);

  owner.beginFrame();
  expect(owner.tryReuse('video', 64, 48, undefined, program, key)).toBeUndefined();
  const unvalidated = owner.encode(device.createCommandEncoder(), source, 'video', program, key);
  owner.endFrame(false);
  expect(unvalidated).toBeDefined();

  owner.beginFrame();
  expect(owner.tryReuse('video', 64, 48, undefined, program, key)).toBeUndefined();
  const warm = owner.encode(device.createCommandEncoder(), source, 'video', program, key);
  owner.endFrame(true);
  const drawsAfterWarm = mock.pass.draw.mock.calls.length;
  const writesAfterWarm = mock.queue.writeBuffer.mock.calls.length;
  const texturesAfterWarm = mock.device.createTexture.mock.calls.length;
  const bytesAfterWarm = owner.allocatedBytes;

  owner.beginFrame();
  const hit = owner.tryReuse('video', 64, 48, undefined, program, { ...key });
  owner.endFrame(true);
  expect(hit).toBe(warm);
  expect(mock.pass.draw).toHaveBeenCalledTimes(drawsAfterWarm);
  expect(mock.queue.writeBuffer).toHaveBeenCalledTimes(writesAfterWarm);
  expect(mock.device.createTexture).toHaveBeenCalledTimes(texturesAfterWarm);
  expect(owner.allocatedBytes).toBe(bytesAfterWarm);

  // encode() also reuses on the aliased-frame path.
  owner.beginFrame();
  const encodeHit = owner.encode(device.createCommandEncoder(), source, 'video', program, {
    ...key,
  });
  owner.endFrame(true);
  expect(encodeHit).toBe(warm);
  expect(mock.pass.draw).toHaveBeenCalledTimes(drawsAfterWarm);

  owner.dispose();
  expect(owner.allocatedBytes).toBe(0);
});

it('rejects grain, unknown steps, key mismatches, and failed frames for static reuse', async () => {
  const { mock, device, owner, source } = await fixture();
  const sharpen = compileSourceImageFilters(
    { version: 1, filters: [createSourceImageFilter('sharpen', 's')] },
    { width: 64, height: 48 }
  );
  const token = Object.freeze({});
  const staticKey = staticProgramKey(token, sharpen);
  const glKey = sharpenReuseKey(token, sharpen);

  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'video', sharpen, staticKey);
  owner.endFrame(true);
  expect(mock.pass.draw).toHaveBeenCalledTimes(1);

  // GL-sharpen key cannot cross-match static-program key, and field changes miss.
  owner.beginFrame();
  expect(owner.tryReuse('video', 64, 48, undefined, sharpen, glKey)).toBeUndefined();
  expect(
    owner.tryReuse(
      'video',
      64,
      48,
      undefined,
      sharpen,
      staticProgramKey(token, sharpen, { preparedNative: false })
    )
  ).toBeUndefined();
  expect(
    owner.tryReuse(
      'video',
      64,
      48,
      undefined,
      sharpen,
      staticProgramKey(token, sharpen, { duration: 16_667 })
    )
  ).toBeUndefined();
  expect(
    owner.tryReuse(
      'video',
      64,
      48,
      'bgra8unorm',
      sharpen,
      staticProgramKey(token, sharpen, { textureFormat: 'bgra8unorm' })
    )
  ).toBeUndefined();
  // Incomplete frame clears completedReuseKey even after a tryReuse hit.
  expect(owner.tryReuse('video', 64, 48, undefined, sharpen, staticKey)).toBeDefined();
  owner.endFrame(false);

  owner.beginFrame();
  expect(owner.tryReuse('video', 64, 48, undefined, sharpen, staticKey)).toBeUndefined();
  owner.endFrame(true);

  // Active grain never caches.
  const grain = compileSourceImageFilters(
    { version: 1, filters: [createSourceImageFilter('grain', 'g')] },
    { width: 64, height: 48 },
    1
  );
  const grainKey = staticProgramKey(token, grain);
  owner.beginFrame();
  owner.encode(device.createCommandEncoder(), source, 'grain', grain, grainKey);
  owner.endFrame(true);
  owner.beginFrame();
  expect(owner.tryReuse('grain', 64, 48, undefined, grain, grainKey)).toBeUndefined();
  owner.endFrame(true);

  // Unknown step kind is rejected by the static allowlist.
  const unknownProgram = {
    ...sharpen,
    steps: [
      {
        ...sharpen.steps[0]!,
        kind: 'custom-time-effect' as unknown as (typeof sharpen.steps)[number]['kind'],
      },
    ],
  };
  const unknownKey = staticProgramKey(token, unknownProgram);
  owner.beginFrame();
  expect(owner.tryReuse('video', 64, 48, undefined, unknownProgram, unknownKey)).toBeUndefined();
  owner.endFrame(true);
  owner.dispose();
});
