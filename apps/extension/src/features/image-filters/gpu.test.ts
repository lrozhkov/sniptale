// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { graphics } from '../video/composition/canvas/gpu-preview.test-support';
import { createSourceImageFilterGpu } from './gpu';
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
