// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createNativeEffectPreparation } from './effect-preparation';
import type { PreviewSceneRenderInput } from './types';
import type {
  EffectRuntimeGpuPlanResult,
  EffectRuntimeSceneResult,
  EffectRuntimeRenderCommand,
  EffectRuntimeSandboxExecutor,
} from '../../../contracts/effect-runtime/types';
import type { GpuPreviewRenderer } from '../../../features/video/composition/canvas/gpu-preview';
import {
  createProject,
  createVideoClip,
} from '../../../features/video/project/timeline/project-meta.test.helpers';
import { resolveVideoCompositionFrame } from '../../../features/video/composition/timeline/frame';
const io = vi.hoisted(() => ({ wrap: vi.fn() }));
vi.mock('./gpu-preview-layers', () => ({ buildNativeGpuEffectLayer: io.wrap }));
class Bitmap implements ImageBitmap {
  close = vi.fn();
  constructor(
    readonly width = 8,
    readonly height = 4
  ) {}
}
beforeEach(() => {
  vi.stubGlobal('ImageBitmap', Bitmap);
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor(
        public width: number,
        public height: number
      ) {}
    }
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
function fixture() {
  const project = createProject([
    createVideoClip({ id: 'source', duration: 5, sourceDuration: 5 }),
  ]);
  const contextController = new AbortController();
  const frameController = new AbortController();
  const context = { project, signal: contextController.signal };
  const primary = { preload: vi.fn(), dispose: vi.fn(), renderFrame: vi.fn() };
  const input: PreviewSceneRenderInput = {
    project: { ...project },
    currentTime: 1,
    canvas: document.createElement('canvas'),
    stage: null,
    videoRefs: { current: {} },
    imageBank: {},
    previewRasterSize: { width: 8, height: 4 },
    previewRenderer: 'gpu',
    signal: frameController.signal,
    effectPreparation: { context, project, time: 1 },
    effectRuntimeExecutor: vi.fn(() => primary),
  };
  input.effectPreparation!.project = input.project;
  const documentSource = JSON.stringify({
    format: 'sniptale-animation',
    version: 1,
    id: 'native-preparation',
    label: { en: 'Native preparation' },
    controls: [],
    bindings: [],
    resources: [],
    animation: { v: '5.12.2', w: 8, h: 4, fr: 30, ip: 0, op: 30, assets: [], layers: [] },
  });
  const documentSha256 = createHash('sha256').update(documentSource).digest('hex');
  const plan = {
    effectInstanceId: 'annotation',
    snapshotId: 'effect:' + documentSha256,
    documentSha256,
    documentSource,
    assets: [],
    controls: {},
    dimensions: { width: 8, height: 4 },
    renderDimensions: { width: 8, height: 4 },
    duration: 1,
    fps: 30,
    frameIndex: 3,
    progress: 0.1,
    time: 0.1,
    kind: 'standalone' as const,
    target: { kind: 'scene' as const, clipId: 'annotation' },
  };
  const candidate = {
    onset: 2,
    time: 2 + 1 / 30,
    plan,
    layer: resolveVideoCompositionFrame(project, 2).visualLayers[0]!,
    fullFrame: false as const,
    logical: { width: 8, height: 4 },
    output: { width: 8, height: 4 },
  };
  io.wrap.mockImplementation(({ frame }) => ({
    source: frame.source,
    rect: { x: 0, y: 0, width: 8, height: 4 },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  }));
  const bitmap = new Bitmap();
  const packet = (
    request: EffectRuntimeRenderCommand,
    bitmaps = [bitmap]
  ): EffectRuntimeGpuPlanResult => ({
    kind: 'gpu-plan',
    effectInstanceId: request.effectInstanceId,
    requestId: request.requestId,
    snapshotId: request.snapshotId,
    sequenceId: request.sequenceId,
    acknowledged: {
      documentId: request.documentRef.id,
      assetSelectionId: request.assetSelectionRef.id,
    },
    width: 8,
    height: 4,
    logicalWidth: 8,
    logicalHeight: 4,
    rootPass: 0,
    inputResources: {},
    resources: bitmaps.map((bitmap, id) => ({
      id,
      kind: 'primitive',
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
    })),
    passes: [{ id: 0, width: 8, height: 4, logicalWidth: 8, logicalHeight: 4, operations: [] }],
  });
  const executor = {
    dispose: vi.fn(),
    renderFrame: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => packet(request)),
  } satisfies EffectRuntimeSandboxExecutor;
  const create = vi.fn(() => executor);
  const preparePipelines = vi.fn<NonNullable<GpuPreviewRenderer['preparePipelines']>>(
    async () => {}
  );
  const provider: GpuPreviewRenderer = {
    allocatedBytes: 0,
    render: vi.fn(),
    dispose: vi.fn(),
    preparePipelines,
  };
  const owner = createNativeEffectPreparation(create);
  const declared = { ...candidate, startupBatch: [candidate] };
  const start = (request = input, signal = contextController.signal, plan = declared) =>
    owner.start(request, provider, plan, signal);
  return {
    owner,
    primary,
    input,
    context,
    contextController,
    frameController,
    create,
    executor,
    bitmap,
    packet,
    provider,
    preparePipelines,
    candidate: declared,
    start,
  };
}

it('executes the declared sample once and releases packet pixels before compilation settles', async () => {
  const f = fixture();
  const compile = Promise.withResolvers<void>();
  f.preparePipelines.mockImplementation(() => compile.promise);
  const execution = f.start();
  await vi.waitFor(() => expect(f.preparePipelines).toHaveBeenCalledOnce());
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  expect(f.start()).toBeUndefined();
  expect(f.create).toHaveBeenCalledExactlyOnceWith(document);
  expect(f.primary.preload).toHaveBeenCalledOnce();
  f.frameController.abort();
  expect(f.executor.dispose).not.toHaveBeenCalled();
  compile.resolve();
  await execution;
  expect(f.executor.dispose).toHaveBeenCalledOnce();
  f.owner.dispose();
});

it.each(['deadline', 'dispose'] as const)(
  'closes late isolated output after %s without compiling it',
  async (reason) => {
    const f = fixture();
    const response = Promise.withResolvers<EffectRuntimeGpuPlanResult>();
    f.executor.prepareGpuFrame.mockReturnValue(response.promise);
    const execution = f.start();
    await vi.waitFor(() => expect(f.executor.prepareGpuFrame).toHaveBeenCalledOnce());
    if (reason === 'deadline') f.contextController.abort();
    else f.owner.dispose();
    expect(f.executor.dispose).toHaveBeenCalledOnce();
    response.resolve(f.packet(f.executor.prepareGpuFrame.mock.calls[0]![0]));
    await execution;
    expect(f.bitmap.close).toHaveBeenCalledOnce();
    expect(f.preparePipelines).not.toHaveBeenCalled();
    f.owner.dispose();
  }
);

it('rejects a packet above the existing 128 MiB bound', async () => {
  const f = fixture();
  const bitmaps = Array.from({ length: 17 }, () => new Bitmap(1904, 1072));
  f.executor.prepareGpuFrame.mockImplementation(async (request) => f.packet(request, bitmaps));
  await f.start();
  expect(f.executor.dispose).toHaveBeenCalledOnce();
  expect(f.preparePipelines).not.toHaveBeenCalled();
  for (const bitmap of bitmaps) expect(bitmap.close).toHaveBeenCalledOnce();
  f.owner.dispose();
});

it.each(['untrusted', 'expired', 'cache', 'legacy'] as const)(
  'does not start an executor for %s requests',
  (kind) => {
    const f = fixture();
    const owner = kind === 'untrusted' ? createNativeEffectPreparation() : f.owner;
    const input = { ...f.input };
    if (kind === 'expired') f.contextController.abort();
    if (kind === 'cache') input.previewMode = 'cache';
    if (kind === 'legacy') input.previewRenderer = 'legacy';
    expect(owner.start(input, f.provider, f.candidate, f.contextController.signal)).toBe(false);
    expect(f.create).not.toHaveBeenCalled();
    expect(f.input.effectRuntimeExecutor).not.toHaveBeenCalled();
    owner.dispose();
    f.owner.dispose();
  }
);

it('retains the physical executor slot until a cancelled compilation settles', async () => {
  const f = fixture();
  const compile = Promise.withResolvers<void>();
  f.preparePipelines.mockReturnValueOnce(compile.promise);
  const execution = f.start();
  await vi.waitFor(() => expect(f.preparePipelines).toHaveBeenCalledOnce());
  const signal = f.preparePipelines.mock.calls[0]![0].signal;
  expect(f.bitmap.close).toHaveBeenCalledOnce();
  f.contextController.abort();
  expect(signal.aborted).toBe(true);
  expect(f.executor.dispose).toHaveBeenCalledOnce();
  expect(f.start(f.input, new AbortController().signal)).toBeUndefined();
  compile.reject(new Error('retired compilation'));
  await execution;
  expect(f.primary.dispose).not.toHaveBeenCalled();
  f.owner.dispose();
});

it.each(['getter', 'object'] as const)(
  'preloads the %s primary once before isolated preparation without owning its cleanup',
  async (kind) => {
    const f = fixture();
    if (kind === 'object') f.input.effectRuntimeExecutor = f.primary;
    f.create.mockImplementation(() => {
      expect(f.primary.preload).toHaveBeenCalledOnce();
      return f.executor;
    });
    await f.start();
    expect(f.preparePipelines).toHaveBeenCalledOnce();
    expect(f.primary.preload).toHaveBeenCalledOnce();
    expect(f.primary.renderFrame).not.toHaveBeenCalled();
    f.owner.dispose();
    expect(f.primary.dispose).not.toHaveBeenCalled();
  }
);

it.each(['getter', 'preload', 'missing'] as const)(
  'keeps isolated preparation after optional primary %s failure or absence',
  async (kind) => {
    const f = fixture();
    if (kind === 'getter')
      f.input.effectRuntimeExecutor = () => {
        throw new Error('getter failed');
      };
    if (kind === 'preload')
      f.primary.preload.mockImplementation(() => {
        throw new Error('preload failed');
      });
    if (kind === 'missing')
      f.input.effectRuntimeExecutor = { dispose: vi.fn(), renderFrame: vi.fn() };
    await f.start();
    expect(f.preparePipelines).toHaveBeenCalledOnce();
    expect(f.primary.dispose).not.toHaveBeenCalled();
    f.owner.dispose();
  }
);

it('prepares four startup bitmap frames through the primary capability', async () => {
  const f = fixture();
  const entries = Array.from({ length: 4 }, (_, index) => ({
    ...f.candidate,
    plan: { ...f.candidate.plan, effectInstanceId: index ? 'startup-' + index : 'annotation' },
  }));
  const bitmaps: Bitmap[] = [];
  const warm: EffectRuntimeSandboxExecutor = {
    maximumWarmFrames: 4,
    dispose: vi.fn(),
    renderFrame: vi.fn(),
    prepareGpuFrame: vi.fn(
      async (request: EffectRuntimeRenderCommand): Promise<EffectRuntimeSceneResult> => {
        const bitmap = new Bitmap();
        bitmaps.push(bitmap);
        return {
          kind: 'frame',
          bitmap,
          width: 8,
          height: 4,
          effectInstanceId: request.effectInstanceId,
          requestId: request.requestId,
          snapshotId: request.snapshotId,
          sequenceId: request.sequenceId,
          acknowledged: {
            documentId: request.documentRef.id,
            assetSelectionId: request.assetSelectionRef.id,
          },
        };
      }
    ),
  };
  Object.assign(f.primary, { createWarmExecutor: vi.fn(() => warm) });
  const compilation = Promise.withResolvers<void>();
  f.preparePipelines.mockImplementation(() => compilation.promise);
  const execution = f.start(f.input, f.contextController.signal, {
    ...f.candidate,
    startupBatch: entries,
  });
  await vi.waitFor(() => expect(f.preparePipelines).toHaveBeenCalledTimes(4));
  expect(f.create).not.toHaveBeenCalled();
  expect(warm.prepareGpuFrame).toHaveBeenCalledTimes(4);
  expect(bitmaps).toHaveLength(4);
  for (const bitmap of bitmaps) expect(bitmap.close).toHaveBeenCalledOnce();
  compilation.resolve();
  await execution;
  f.owner.dispose();
  expect(warm.dispose).toHaveBeenCalledOnce();
});
