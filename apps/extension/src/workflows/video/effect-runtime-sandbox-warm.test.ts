// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import type {
  EffectRuntimeFrameResult,
  EffectRuntimeModelPreparationResult,
  EffectRuntimeModelVerificationResult,
  EffectRuntimeRenderCommand,
  EffectRuntimeSceneResult,
} from '../../contracts/effect-runtime/types';
import { createEffectRuntimeFailure } from '../../contracts/effect-runtime/identity';
import { createReviewFramePreparationScheduler } from '../video-review/preview-frame-preparation';
import { createEffectRuntimeSandboxExecutor } from './effect-runtime-sandbox';
import { createSandboxRenderRequest, FakeImageBitmap } from './effect-runtime-sandbox.test-support';

type Manager = {
  dispose: ReturnType<typeof vi.fn<() => void>>;
  gpuFrameReuseContext: object;
  modelPreparationContext: object;
  isReusableIdle: ReturnType<typeof vi.fn<() => boolean>>;
  hasVerifiedModelInputs: ReturnType<
    typeof vi.fn<(request: EffectRuntimeRenderCommand) => boolean>
  >;
  preload: ReturnType<typeof vi.fn<() => void>>;
  prepareGpuFrame: ReturnType<
    typeof vi.fn<
      (
        request: EffectRuntimeRenderCommand,
        signal?: AbortSignal
      ) => Promise<EffectRuntimeSceneResult>
    >
  >;
  prepareModel: ReturnType<
    typeof vi.fn<
      (
        request: EffectRuntimeRenderCommand,
        signal?: AbortSignal,
        authorize?: () => boolean
      ) => Promise<EffectRuntimeModelPreparationResult> | undefined
    >
  >;
  prepareResidentGpuFrame: ReturnType<
    typeof vi.fn<
      (
        request: EffectRuntimeRenderCommand,
        signal: AbortSignal | undefined,
        admit: () => boolean
      ) => Promise<EffectRuntimeSceneResult> | undefined
    >
  >;
  verifyModelInputs: ReturnType<
    typeof vi.fn<
      (
        request: EffectRuntimeRenderCommand,
        signal?: AbortSignal
      ) => Promise<EffectRuntimeModelVerificationResult> | undefined
    >
  >;
  renderFrame: ReturnType<
    typeof vi.fn<(request: EffectRuntimeRenderCommand) => Promise<EffectRuntimeFrameResult>>
  >;
};
const io = vi.hoisted(() => ({ managers: [] as Manager[] }));
let receiptSequence = 0;
const modelCache = () => ({ revision: 0, sequence: ++receiptSequence });
vi.mock('./effect-runtime-sandbox-session', () => ({
  EFFECT_RUNTIME_SANDBOX_PAGE_PATH: 'sandbox',
  EffectRuntimeSandboxSessionManager: class {
    constructor() {
      const manager: Manager = {
        dispose: vi.fn(),
        gpuFrameReuseContext: {},
        modelPreparationContext: {},
        isReusableIdle: vi.fn(() => true),
        hasVerifiedModelInputs: vi.fn(() => false),
        preload: vi.fn(),
        prepareGpuFrame: vi.fn(async (request) => frame(request)),
        prepareResidentGpuFrame: vi.fn((request, _signal, admit) =>
          admit() ? Promise.resolve(frame(request)) : undefined
        ),
        prepareModel: vi.fn(async (request) => ({
          ...modelReceipt(request),
          kind: 'model-ready',
          modelCache: modelCache(),
        })),
        verifyModelInputs: vi.fn(async (request) => ({
          ...modelReceipt(request),
          kind: 'model-inputs-verified',
        })),
        renderFrame: vi.fn(async (request) => frame(request)),
      };
      io.managers.push(manager);
      return manager;
    }
  },
}));
function frame(request: EffectRuntimeRenderCommand): EffectRuntimeFrameResult {
  return {
    kind: 'frame',
    modelCache: modelCache(),
    bitmap: new FakeImageBitmap(request.renderWidth, request.renderHeight),
    width: request.renderWidth,
    height: request.renderHeight,
    effectInstanceId: request.effectInstanceId,
    requestId: request.requestId,
    sequenceId: request.sequenceId,
    snapshotId: request.snapshotId,
    acknowledged: {
      documentId: request.documentRef.id,
      assetSelectionId: request.assetSelectionRef.id,
    },
  };
}
function modelReceipt(request: EffectRuntimeRenderCommand) {
  return {
    effectInstanceId: request.effectInstanceId,
    requestId: request.requestId,
    sequenceId: request.sequenceId,
    snapshotId: request.snapshotId,
    acknowledged: {
      documentId: request.documentRef.id,
      assetSelectionId: request.assetSelectionRef.id,
    },
  };
}
function deferred() {
  let resolve!: (value: EffectRuntimeSceneResult) => void;
  const promise = new Promise<EffectRuntimeSceneResult>((accept) => (resolve = accept));
  return { promise, resolve };
}
beforeEach(() => {
  io.managers.splice(0);
  receiptSequence = 0;
});

it('adopts only completed standby work and retains its model through the first foreground request', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const warm = primary.createWarmExecutor!()!;
  const request = createSandboxRenderRequest();
  await warm.prepareGpuFrame!(request);
  warm.dispose();
  expect(io.managers[1]!.dispose).not.toHaveBeenCalled();
  await primary.prepareGpuFrame!({ ...request, requestId: 'foreground', time: 0.5 });
  expect(io.managers).toHaveLength(2);
  expect(io.managers[0]!.dispose).toHaveBeenCalledOnce();
  expect(io.managers[0]!.prepareGpuFrame).not.toHaveBeenCalled();
  expect(io.managers[1]!.prepareGpuFrame).toHaveBeenCalledTimes(2);
  warm.dispose();
  expect(io.managers[1]!.dispose).not.toHaveBeenCalled();
  primary.dispose();
  expect(io.managers[1]!.dispose).toHaveBeenCalledOnce();
});

it('does not wait for pending advisory work when a foreground request arrives', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const warm = primary.createWarmExecutor!()!;
  const request = createSandboxRenderRequest(),
    pending = deferred();
  io.managers[1]!.prepareGpuFrame.mockReturnValueOnce(pending.promise);
  const warming = warm.prepareGpuFrame!(request);
  await expect(
    primary.prepareGpuFrame!({ ...request, requestId: 'priority' })
  ).resolves.toMatchObject({ kind: 'frame' });
  expect(io.managers[1]!.dispose).toHaveBeenCalledOnce();
  expect(io.managers[0]!.prepareGpuFrame).toHaveBeenCalledOnce();
  pending.resolve(createEffectRuntimeFailure(request, 'crashed'));
  await warming;
  warm.dispose();
  primary.dispose();
  expect(io.managers[1]!.dispose).toHaveBeenCalledOnce();
});

it('honors an explicit standby gate before the first foreground request', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const warm = primary.createWarmExecutor!(() => false)!;
  const request = createSandboxRenderRequest();
  const pending = deferred();
  const standby = io.managers[1]!;
  standby.prepareGpuFrame.mockReturnValueOnce(pending.promise);
  const warming = warm.prepareGpuFrame!(request);
  try {
    const foreground = await primary.prepareGpuFrame!({ ...request, requestId: 'foreground' });
    expect(foreground.kind).toBe('frame');
    if (foreground.kind === 'frame') foreground.bitmap.close();
    expect(io.managers[0]!.prepareGpuFrame).toHaveBeenCalledOnce();
    expect(standby.dispose).not.toHaveBeenCalled();
    expect(io.managers).toHaveLength(2);
  } finally {
    pending.resolve(frame(request));
    const result = await warming;
    if (result.kind === 'frame') result.bitmap.close();
    warm.dispose();
    primary.dispose();
  }
  expect(standby.dispose).toHaveBeenCalledOnce();
});

it('keeps failed standby work out of the foreground session and failure budget', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene-plan' });
  const warm = primary.createWarmExecutor!()!;
  const request = createSandboxRenderRequest();
  io.managers[1]!.prepareGpuFrame.mockResolvedValueOnce(
    createEffectRuntimeFailure(request, 'resourceLimit')
  );
  await expect(warm.prepareGpuFrame!(request)).resolves.toMatchObject({ kind: 'error' });
  warm.dispose();
  await expect(primary.prepareGpuFrame!(request)).resolves.toMatchObject({ kind: 'frame' });
  expect(io.managers[0]!.dispose).not.toHaveBeenCalled();
  expect(io.managers[1]!.dispose).toHaveBeenCalledOnce();
  primary.dispose();
});

it('retains admission for two foreground requests after one atomic handoff', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const warm = primary.createWarmExecutor!()!;
  const request = createSandboxRenderRequest();
  await warm.prepareGpuFrame!(request);
  warm.dispose();
  const one = deferred(),
    two = deferred();
  io.managers[1]!.prepareGpuFrame.mockReturnValueOnce(one.promise).mockReturnValueOnce(two.promise);
  const first = primary.prepareGpuFrame!({ ...request, requestId: 'one' });
  const second = primary.prepareGpuFrame!({ ...request, requestId: 'two' });
  expect(io.managers[1]!.prepareGpuFrame).toHaveBeenCalledTimes(3);
  expect(io.managers[0]!.dispose).toHaveBeenCalledOnce();
  one.resolve(frame(request));
  two.resolve(frame(request));
  await Promise.all([first, second]);
  expect(primary.createWarmExecutor!()).toBeUndefined();
  primary.dispose();
});

it('does not replace an executor after it has served foreground work', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  await primary.prepareGpuFrame!(createSandboxRenderRequest());
  expect(primary.createWarmExecutor!()).toBeUndefined();
  expect(io.managers).toHaveLength(1);
  primary.dispose();
});

it('retires a pending child once on disposal and cannot recreate it afterward', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const warm = primary.createWarmExecutor!()!;
  const request = createSandboxRenderRequest(),
    pending = deferred();
  io.managers[1]!.prepareGpuFrame.mockReturnValueOnce(pending.promise);
  const warming = warm.prepareGpuFrame!(request);
  primary.dispose();
  warm.dispose();
  primary.dispose();
  pending.resolve(createEffectRuntimeFailure(request, 'crashed'));
  await warming;
  expect(io.managers[0]!.dispose).toHaveBeenCalledOnce();
  expect(io.managers[1]!.dispose).toHaveBeenCalledOnce();
  expect(primary.createWarmExecutor!()).toBeUndefined();
  primary.preload!();
  expect(io.managers).toHaveLength(2);
});

it.each([undefined, 'gpu-preview'] as const)(
  'does not expose standby acquisition for %s',
  (compositionBackend) => {
    const primary = createEffectRuntimeSandboxExecutor(
      compositionBackend ? { compositionBackend } : {}
    );
    expect(primary.createWarmExecutor).toBeUndefined();
    primary.dispose();
  }
);

it('rejects late advisory commands after foreground adoption without retiring its session', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const warm = primary.createWarmExecutor!()!,
    request = createSandboxRenderRequest();
  expect(warm.maximumWarmFrames).toBe(4);
  await warm.prepareGpuFrame!(request);
  await primary.prepareGpuFrame!({ ...request, requestId: 'foreground' });
  await expect(warm.prepareGpuFrame!(request)).resolves.toMatchObject({
    kind: 'error',
    code: 'stale',
  });
  expect(io.managers[1]!.prepareGpuFrame).toHaveBeenCalledTimes(2);
  warm.dispose();
  expect(io.managers[1]!.dispose).not.toHaveBeenCalled();
  primary.dispose();
  expect(io.managers[1]!.dispose).toHaveBeenCalledOnce();
});

it('adopts a completed later cohort only after the caller opens its boundary gate', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const request = createSandboxRenderRequest();
  let activate = false;
  const release = (result: EffectRuntimeSceneResult) => {
    if (result.kind === 'frame') result.bitmap.close();
  };
  try {
    release(await primary.prepareGpuFrame!(request));
    const warm = primary.createWarmExecutor!(() => activate);
    if (!warm) throw new Error('Later preparation requires an isolated child.');
    release(await warm.prepareGpuFrame!(request));
    warm.dispose();
    release(await primary.prepareGpuFrame!(request));
    expect(io.managers[0]!.prepareGpuFrame).toHaveBeenCalledTimes(2);
    expect(io.managers[0]!.dispose).not.toHaveBeenCalled();
    const reuseContext = primary.gpuFrameReuseContext;
    activate = true;
    release(await primary.prepareGpuFrame!(request));
    expect(io.managers[0]!.dispose).not.toHaveBeenCalled();
    expect(io.managers[1]!.prepareGpuFrame).toHaveBeenCalledTimes(2);
    expect(primary.gpuFrameReuseContext).toBe(reuseContext);
  } finally {
    primary.dispose();
  }
  expect(io.managers[0]!.dispose).toHaveBeenCalledOnce();
  expect(io.managers[1]!.dispose).toHaveBeenCalledOnce();
});

it('preserves a prepared manager reserved for an earlier foreground deadline', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const request = createSandboxRenderRequest();
  let adoption: true | 'reserved' = 'reserved';
  const previous = deferred();
  let inflight: Promise<EffectRuntimeSceneResult> | undefined;
  const close = (result: EffectRuntimeSceneResult) => {
    if (result.kind === 'frame') result.bitmap.close();
  };
  try {
    close(await primary.prepareGpuFrame!(request));
    const warm = primary.createWarmExecutor!(() => adoption)!;
    close(await warm.prepareGpuFrame!({ ...request, requestId: 'earlier-input' }));
    warm.dispose();

    expect(primary.createWarmExecutor!(() => false)).toBeUndefined();
    expect(io.managers).toHaveLength(2);
    io.managers[0]!.prepareGpuFrame.mockReturnValueOnce(previous.promise);
    inflight = primary.prepareGpuFrame!({ ...request, requestId: 'before-deadline' });
    expect(io.managers[0]!.prepareGpuFrame).toHaveBeenCalledTimes(2);

    adoption = true;
    expect(primary.createWarmExecutor!(() => false)).toBeUndefined();
    previous.resolve(frame(request));
    close(await inflight);
    inflight = undefined;
    close(await primary.prepareGpuFrame!({ ...request, requestId: 'at-deadline' }));
    expect(io.managers[1]!.prepareGpuFrame).toHaveBeenCalledTimes(2);
    const later = primary.createWarmExecutor!(() => false);
    expect(later).toBeDefined();
    later?.dispose();
  } finally {
    if (inflight) {
      previous.resolve(frame(request));
      close(await inflight);
    }
    primary.dispose();
  }
});

it('does not replace a manager while a foreground request still owns it', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const request = createSandboxRenderRequest();
  const inFlight = deferred();
  io.managers[0]!.prepareGpuFrame.mockReturnValueOnce(inFlight.promise);
  const completion = frame(request);
  let drained = false;
  const first = primary.prepareGpuFrame!(request);
  const warm = primary.createWarmExecutor!(() => true);
  if (!warm) throw new Error('Later preparation unavailable.');
  const release = (result: EffectRuntimeSceneResult) => {
    if (result.kind === 'frame') result.bitmap.close();
  };
  try {
    release(await warm.prepareGpuFrame!(request));
    warm.dispose();
    release(await primary.prepareGpuFrame!({ ...request, requestId: 'while-pending' }));
    expect(io.managers[0]!.dispose).not.toHaveBeenCalled();
    expect(io.managers[0]!.prepareGpuFrame).toHaveBeenCalledTimes(2);
    inFlight.resolve(completion);
    release(await first);
    drained = true;
    release(await primary.prepareGpuFrame!({ ...request, requestId: 'after-drain' }));
    expect(io.managers[0]!.dispose).not.toHaveBeenCalled();
    expect(io.managers[1]!.prepareGpuFrame).toHaveBeenCalledTimes(2);
  } finally {
    if (!drained) {
      inFlight.resolve(completion);
      release(await first);
    }
    primary.dispose();
  }
  expect(io.managers[0]!.dispose).toHaveBeenCalledOnce();
  expect(io.managers[1]!.dispose).toHaveBeenCalledOnce();
});

it('reuses closed ready standby across canAdopt and isolates old facade', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const request = createSandboxRenderRequest();
  const release = (result: EffectRuntimeSceneResult) => {
    if (result.kind === 'frame') result.bitmap.close();
  };
  try {
    release(await primary.prepareGpuFrame!(request));
    const firstWarm = primary.createWarmExecutor!(() => false)!;
    release(await firstWarm.prepareGpuFrame!(request));
    firstWarm.dispose();
    const secondWarm = primary.createWarmExecutor!(() => true)!;
    expect(io.managers).toHaveLength(2);
    expect(io.managers[1]!.dispose).not.toHaveBeenCalled();
    await expect(firstWarm.prepareGpuFrame!(request)).resolves.toMatchObject({
      kind: 'error',
      code: 'stale',
    });
    const preloadCount = io.managers[1]!.preload.mock.calls.length;
    firstWarm.preload!();
    firstWarm.dispose();
    expect(io.managers[1]!.preload).toHaveBeenCalledTimes(preloadCount);
    expect(io.managers[1]!.dispose).not.toHaveBeenCalled();
    release(await secondWarm.prepareGpuFrame!({ ...request, requestId: 'cohort-2' }));
    secondWarm.dispose();
    release(await primary.prepareGpuFrame!({ ...request, requestId: 'adopt-cohort-2' }));
    expect(io.managers[1]!.prepareGpuFrame).toHaveBeenCalledTimes(3);
  } finally {
    primary.dispose();
  }
  expect(io.managers[0]!.dispose).toHaveBeenCalledOnce();
  expect(io.managers[1]!.dispose).toHaveBeenCalledOnce();
});

it('recycles healthy idle outgoing manager on canAdopt and caps at two', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const request = createSandboxRenderRequest();
  const release = (result: EffectRuntimeSceneResult) => {
    if (result.kind === 'frame') result.bitmap.close();
  };
  try {
    release(await primary.prepareGpuFrame!(request));
    const reuseContext = primary.gpuFrameReuseContext;
    const warm1 = primary.createWarmExecutor!(() => true)!;
    release(await warm1.prepareGpuFrame!({ ...request, requestId: 'warm-1' }));
    warm1.dispose();
    release(await primary.prepareGpuFrame!({ ...request, requestId: 'fg-1' }));
    expect(io.managers[0]!.dispose).not.toHaveBeenCalled();
    expect(primary.gpuFrameReuseContext).toBe(reuseContext);
    const warm2 = primary.createWarmExecutor!(() => true)!;
    expect(io.managers).toHaveLength(2);
    release(await warm2.prepareGpuFrame!({ ...request, requestId: 'warm-2' }));
    warm2.dispose();
    release(await primary.prepareGpuFrame!({ ...request, requestId: 'fg-2' }));
    expect(io.managers).toHaveLength(2);
    expect(io.managers[0]!.prepareGpuFrame).toHaveBeenCalledTimes(3);
    expect(io.managers[1]!.dispose).not.toHaveBeenCalled();
    expect(primary.gpuFrameReuseContext).toBe(reuseContext);
  } finally {
    primary.dispose();
  }
  expect(io.managers[0]!.dispose).toHaveBeenCalledOnce();
  expect(io.managers[1]!.dispose).toHaveBeenCalledOnce();
});

it('drops failed, cancelled, or unhealthy managers without reuse', async () => {
  const primary = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const request = createSandboxRenderRequest();
  const release = (result: EffectRuntimeSceneResult) => {
    if (result.kind === 'frame') result.bitmap.close();
  };
  try {
    release(await primary.prepareGpuFrame!(request));
    io.managers[0]!.isReusableIdle.mockReturnValue(false);
    const warm1 = primary.createWarmExecutor!(() => true)!;
    release(await warm1.prepareGpuFrame!({ ...request, requestId: 'warm-1' }));
    warm1.dispose();
    release(await primary.prepareGpuFrame!({ ...request, requestId: 'adopt-1' }));
    expect(io.managers[0]!.dispose).toHaveBeenCalledOnce();

    const aborted = new AbortController();
    const pending = deferred();
    const warm2 = primary.createWarmExecutor!(() => true)!;
    expect(io.managers).toHaveLength(3);
    io.managers[2]!.prepareGpuFrame.mockReturnValueOnce(pending.promise);
    const inFlightWarm = warm2.prepareGpuFrame!(
      { ...request, requestId: 'warm-abort' },
      aborted.signal
    );
    aborted.abort();
    pending.resolve(frame(request));
    release(await inFlightWarm);
    warm2.dispose();
    expect(io.managers[2]!.dispose).toHaveBeenCalledOnce();

    const fgContext = primary.gpuFrameReuseContext;
    const warm3 = primary.createWarmExecutor!(() => true)!;
    expect(io.managers).toHaveLength(4);
    io.managers[3]!.prepareGpuFrame.mockResolvedValueOnce(
      createEffectRuntimeFailure(request, 'resourceLimit')
    );
    await expect(
      warm3.prepareGpuFrame!({ ...request, requestId: 'warm-fail' })
    ).resolves.toMatchObject({
      kind: 'error',
      code: 'resourceLimit',
    });
    warm3.dispose();
    expect(io.managers[3]!.dispose).toHaveBeenCalledOnce();
    expect(primary.gpuFrameReuseContext).toBe(fgContext);

    const warm4 = primary.createWarmExecutor!(() => true)!;
    release(await warm4.prepareGpuFrame!({ ...request, requestId: 'warm-retry' }));
    warm4.dispose();
    release(await primary.prepareGpuFrame!({ ...request, requestId: 'adopt-retry' }));
    expect(io.managers[1]!.dispose).not.toHaveBeenCalled();
    const warm5 = primary.createWarmExecutor!(() => true)!;
    expect(io.managers).toHaveLength(5);
    warm5.dispose();
    expect(io.managers[1]!.dispose).toHaveBeenCalledOnce();
  } finally {
    primary.dispose();
  }
  expect(io.managers[4]!.dispose).toHaveBeenCalledOnce();
});

it('reuses an exact standby sample by model identity without repeating its physical load', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const early = { ...createSandboxRenderRequest(), effectInstanceId: 'early' };
  const future = { ...early, effectInstanceId: 'future' };
  let now = 1.2;
  const signal = new AbortController().signal;
  const schedule = {
    revision: {},
    firstUse: 3,
    fps: 30,
    observedTime: () => now,
    uses: [
      { effectInstanceId: early.effectInstanceId, start: 1, end: 2.9 },
      { effectInstanceId: future.effectInstanceId, start: 3, end: 4 },
    ],
  };
  const warm = executor.createWarmExecutor!(() => false)!;
  const primary = io.managers[0]!;
  const standby = io.managers[1]!;
  const pending = deferred();
  standby.prepareGpuFrame.mockReturnValueOnce(pending.promise);
  const warming = warm.prepareGpuFrame!(future);
  try {
    expect(executor.prepareModel!(future, signal, schedule)).toBeUndefined();
    expect(primary.prepareModel).not.toHaveBeenCalled();
    pending.resolve(frame(future));
    const result = await warming;
    if (result.kind === 'frame') result.bitmap.close();
    warm.dispose();
    await expect(executor.prepareModel!(future, signal, schedule)).resolves.toMatchObject({
      kind: 'model-ready',
    });
    expect(primary.prepareModel).not.toHaveBeenCalled();
    expect(standby.prepareModel).not.toHaveBeenCalled();
    now = 3;
    const required = await executor.prepareGpuFrame!({ ...future, requestId: 'visible', time: 1 });
    if (required.kind === 'frame') required.bitmap.close();
    expect(standby.prepareGpuFrame).toHaveBeenCalledTimes(2);
    const changed = await executor.prepareGpuFrame!({
      ...future,
      controls: { changed: 1 },
      requestId: 'changed',
    });
    if (changed.kind === 'frame') changed.bitmap.close();
    expect(primary.prepareGpuFrame).toHaveBeenCalledOnce();

    const completedContext = executor.gpuFrameReuseContext;
    standby.prepareGpuFrame.mockImplementationOnce(async (request) => {
      standby.modelPreparationContext = {};
      standby.gpuFrameReuseContext = {};
      return createEffectRuntimeFailure(request, 'crashed');
    });
    await expect(
      executor.prepareGpuFrame!({ ...future, requestId: 'failed' })
    ).resolves.toMatchObject({
      kind: 'error',
      code: 'crashed',
    });
    expect(executor.gpuFrameReuseContext).not.toBe(completedContext);
    expect(executor.hasPreparedModel!(future)).toBe(false);
    const recovered = await executor.prepareGpuFrame!({
      ...future,
      requestId: 'required-recovery',
    });
    if (recovered.kind === 'frame') recovered.bitmap.close();
    expect(primary.prepareGpuFrame).toHaveBeenCalledTimes(2);

    now = 4.1;
    expect(executor.createWarmExecutor!(() => false)).toBeDefined();
    expect(io.managers).toHaveLength(2);
  } finally {
    pending.resolve(frame(future));
    warm.dispose();
    executor.dispose();
  }
});

it('protects earlier required frames while an available second executor prepares a future model', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const early = { ...createSandboxRenderRequest(), effectInstanceId: 'early' };
  const future = { ...early, effectInstanceId: 'future' };
  const initial = await executor.prepareGpuFrame!(early);
  if (initial.kind === 'frame') initial.bitmap.close();
  let now = 1.5;
  const plan = {
    revision: {},
    firstUse: 3,
    fps: 30,
    observedTime: () => now,
    uses: [
      { effectInstanceId: early.effectInstanceId, start: 1, end: 2.5 },
      { effectInstanceId: future.effectInstanceId, start: 3, end: 4 },
    ],
  };
  const entered = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<EffectRuntimeModelPreparationResult>();
  const signal = new AbortController().signal;
  const warm = executor.createWarmExecutor!(() => false)!;
  const spare = io.managers[1]!;
  const other = await warm.prepareGpuFrame!({ ...future, effectInstanceId: 'previous-input' });
  if (other.kind === 'frame') other.bitmap.close();
  warm.dispose();
  spare.prepareModel.mockImplementationOnce(() => {
    entered.resolve();
    return finish.promise;
  });
  let preparing: ReturnType<NonNullable<typeof executor.prepareModel>>;
  try {
    preparing = executor.prepareModel!(future, signal, plan);
    expect(preparing).toBeDefined();
    expect(io.managers[0]!.prepareModel).not.toHaveBeenCalled();
    await entered.promise;
    expect(executor.createWarmExecutor!(() => false)).toBeUndefined();
    const required = await executor.prepareGpuFrame!({ ...early, requestId: 'visible' });
    if (required.kind === 'frame') required.bitmap.close();
    expect(io.managers[0]!.prepareGpuFrame).toHaveBeenCalledTimes(2);
    finish.resolve({ ...modelReceipt(future), kind: 'model-ready', modelCache: modelCache() });
    await expect(preparing).resolves.toMatchObject({ kind: 'model-ready' });
    now = 3;
    const next = await executor.prepareGpuFrame!({ ...future, requestId: 'future-visible' });
    if (next.kind === 'frame') next.bitmap.close();
    expect(spare.prepareGpuFrame).toHaveBeenCalledTimes(2);
    expect(io.managers).toHaveLength(2);
  } finally {
    finish.resolve({ ...modelReceipt(future), kind: 'model-ready', modelCache: modelCache() });
    executor.dispose();
  }
});

it('refuses physical preparation after held verification passes its first-use deadline', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const early = { ...createSandboxRenderRequest(), effectInstanceId: 'early' };
  const future = { ...early, effectInstanceId: 'future' };
  const initial = await executor.prepareGpuFrame!(early);
  if (initial.kind === 'frame') initial.bitmap.close();
  let now = 1.5;
  const scheduler = createReviewFramePreparationScheduler(
    () => {},
    () => now
  );
  scheduler.observe(now);
  const plan = {
    revision: {},
    firstUse: 3,
    fps: 30,
    observedTime: () => scheduler.observedTime,
    uses: [
      { effectInstanceId: early.effectInstanceId, start: 1, end: 2.5 },
      { effectInstanceId: future.effectInstanceId, start: 3, end: 4 },
    ],
  };
  const warm = executor.createWarmExecutor!(() => false)!;
  const spare = io.managers[1]!;
  const other = await warm.prepareGpuFrame!({ ...future, effectInstanceId: 'other' });
  if (other.kind === 'frame') other.bitmap.close();
  warm.dispose();
  const verified = Promise.withResolvers<EffectRuntimeModelVerificationResult>();
  spare.verifyModelInputs.mockReturnValueOnce(verified.promise);
  try {
    const preparing = executor.prepareModel!(future, undefined, plan);
    expect(preparing).toBeDefined();
    expect(spare.verifyModelInputs).toHaveBeenCalledOnce();
    now = 3.1;
    verified.resolve({ ...modelReceipt(future), kind: 'model-inputs-verified' });
    await expect(preparing).resolves.toMatchObject({ kind: 'error', code: 'stale' });
    expect(spare.prepareModel).not.toHaveBeenCalled();
  } finally {
    verified.resolve({ ...modelReceipt(future), kind: 'model-inputs-verified' });
    executor.dispose();
  }
});

it('refuses a delayed physical grant after the first use or schedule revision changes', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const request = createSandboxRenderRequest();
  let now = 1;
  const plan = {
    revision: {},
    firstUse: 3,
    fps: 30,
    observedTime: () => now,
    uses: [],
  };
  const parent = io.managers[0]!;
  let authorize: (() => boolean) | undefined;
  const held = Promise.withResolvers<EffectRuntimeModelPreparationResult>();
  parent.prepareModel.mockImplementationOnce((_request, _signal, grant) => {
    authorize = grant;
    return held.promise;
  });
  try {
    const preparing = executor.prepareModel!(request, undefined, plan);
    expect(authorize?.()).toBe(true);
    now = 3;
    expect(authorize?.()).toBe(false);
    now = 1;
    executor.observeModelUses?.({ ...plan, revision: {} });
    expect(authorize?.()).toBe(false);
    held.resolve(createEffectRuntimeFailure(request, 'stale'));
    await expect(preparing).resolves.toMatchObject({ kind: 'error', code: 'stale' });
  } finally {
    held.resolve(createEffectRuntimeFailure(request, 'stale'));
    executor.dispose();
  }
});

it('invalidates old physical model receipts on weighted eviction below the entry-count limit', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const parent = io.managers[0]!;
  const first = { ...createSandboxRenderRequest(), effectInstanceId: 'instance-0' };
  try {
    for (let index = 0; index < 5; index++) {
      const request = { ...first, effectInstanceId: `instance-${index}` };
      parent.prepareGpuFrame.mockImplementationOnce(async () => ({
        ...frame(request),
        modelCache: { revision: index === 4 ? 1 : 0, sequence: index + 1 },
      }));
      const result = await executor.prepareGpuFrame!(request);
      if (result.kind === 'frame') result.bitmap.close();
      expect(executor.hasPreparedModel!(request)).toBe(true);
    }
    expect(executor.hasPreparedModel!(first)).toBe(false);
    expect(executor.hasPreparedModel!({ ...first, effectInstanceId: 'instance-4' })).toBe(true);
    const plan = { revision: {}, firstUse: 5, fps: 30, observedTime: () => 1, uses: [] };
    parent.prepareModel.mockImplementationOnce(async () => ({
      ...modelReceipt(first),
      kind: 'model-ready',
      modelCache: { revision: 2, sequence: 6 },
    }));
    await expect(executor.prepareModel!(first, undefined, plan)).resolves.toMatchObject({
      kind: 'model-ready',
    });
    expect(parent.prepareModel).toHaveBeenCalledOnce();
    expect(executor.hasPreparedModel!(first)).toBe(true);
  } finally {
    executor.dispose();
  }
});

it('invalidates pending readiness on an unconfirmed result and accepts a later physical receipt', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const owner = io.managers[0]!;
  const initial = { ...createSandboxRenderRequest(), effectInstanceId: 'initial' };
  const delayed = { ...initial, effectInstanceId: 'delayed' };
  const unconfirmed = { ...initial, effectInstanceId: 'unconfirmed' };
  const recovered = { ...initial, effectInstanceId: 'recovered' };
  const held = Promise.withResolvers<EffectRuntimeSceneResult>();
  try {
    const ready = await executor.prepareGpuFrame!(initial);
    if (ready.kind === 'frame') ready.bitmap.close();
    expect(executor.hasPreparedModel!(initial)).toBe(true);
    owner.prepareGpuFrame.mockReturnValueOnce(held.promise);
    const pending = executor.prepareGpuFrame!(delayed);
    owner.prepareGpuFrame.mockImplementationOnce(async () =>
      createEffectRuntimeFailure(unconfirmed, 'stale')
    );
    await expect(executor.prepareGpuFrame!(unconfirmed)).resolves.toMatchObject({ kind: 'error' });
    expect(executor.hasPreparedModel!(initial)).toBe(false);
    held.resolve(frame(delayed));
    const late = await pending;
    if (late.kind === 'frame') late.bitmap.close();
    expect(executor.hasPreparedModel!(delayed)).toBe(false);
    const result = await executor.prepareGpuFrame!(recovered);
    if (result.kind === 'frame') result.bitmap.close();
    expect(executor.hasPreparedModel!(recovered)).toBe(true);
    const changed = { ...recovered, controls: { changed: 1 } };
    const variant = await executor.prepareGpuFrame!(changed);
    if (variant.kind === 'frame') variant.bitmap.close();
    expect(executor.hasPreparedModel!(changed)).toBe(true);
    expect(executor.hasPreparedModel!(recovered)).toBe(false);
  } finally {
    held.resolve(createEffectRuntimeFailure(delayed, 'stale'));
    executor.dispose();
  }
});

it('does not resurrect model readiness from a late receipt preceding cache invalidation', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const owner = io.managers[0]!;
  const old = { ...createSandboxRenderRequest(), effectInstanceId: 'old' };
  const current = { ...old, effectInstanceId: 'current' };
  const held = Promise.withResolvers<EffectRuntimeSceneResult>();
  owner.prepareGpuFrame.mockReturnValueOnce(held.promise);
  owner.prepareGpuFrame.mockImplementationOnce(async () => ({
    ...frame(current),
    modelCache: { revision: 1, sequence: 2 },
  }));
  const pending = executor.prepareGpuFrame!(old);
  try {
    const ready = await executor.prepareGpuFrame!(current);
    if (ready.kind === 'frame') ready.bitmap.close();
    const late = { ...frame(old), modelCache: { revision: 0, sequence: 1 } };
    held.resolve(late);
    const result = await pending;
    if (result.kind === 'frame') result.bitmap.close();
    expect(executor.hasPreparedModel!(old)).toBe(false);
    expect(executor.hasPreparedModel!(current)).toBe(true);
  } finally {
    held.resolve(createEffectRuntimeFailure(old, 'stale'));
    executor.dispose();
  }
});

it('uses both resident executors when a shared model would queue behind a unique standby model', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const shared = { ...createSandboxRenderRequest(), effectInstanceId: 'shared' };
  const unique = { ...shared, effectInstanceId: 'unique' };
  let now = 1;
  executor.observeModelUses?.({
    revision: {},
    fps: 30,
    observedTime: () => now,
    uses: [
      { effectInstanceId: shared.effectInstanceId, start: 2, end: 4 },
      { effectInstanceId: unique.effectInstanceId, start: 2, end: 4 },
    ],
  });
  const initial = await executor.prepareGpuFrame!(shared);
  if (initial.kind === 'frame') initial.bitmap.close();
  const warm = executor.createWarmExecutor!(() => false)!;
  for (const request of [shared, unique]) {
    const result = await warm.prepareGpuFrame!(request);
    if (result.kind === 'frame') result.bitmap.close();
  }
  warm.dispose();
  now = 2;
  const primary = io.managers[0]!;
  const standby = io.managers[1]!;
  const pending = deferred();
  standby.prepareGpuFrame.mockReturnValueOnce(pending.promise);
  const required = executor.prepareGpuFrame!({ ...unique, requestId: 'unique-required' });
  try {
    const parallel = await executor.prepareGpuFrame!({ ...shared, requestId: 'shared-required' });
    if (parallel.kind === 'frame') parallel.bitmap.close();
    expect(primary.prepareGpuFrame).toHaveBeenCalledTimes(2);
    expect(standby.prepareGpuFrame).toHaveBeenCalledTimes(3);
  } finally {
    pending.resolve(frame(unique));
    const result = await required;
    if (result.kind === 'frame') result.bitmap.close();
    executor.dispose();
  }
});

it('borrows the existing model for an exact advisory raster without replacing a session', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const command = createSandboxRenderRequest();
  const primary = io.managers[0]!;
  let admitted = true;
  const admit = () => admitted;
  const exact = { ...command, requestId: 'exact', time: 0.75, progress: 0.375, frameIndex: 22 };
  try {
    expect(executor.borrowResidentFrameExecutor?.([exact], admit)).toBeUndefined();
    expect(io.managers).toHaveLength(1);
    const ready = await executor.prepareGpuFrame!(command);
    if (ready.kind === 'frame') ready.bitmap.close();
    primary.isReusableIdle.mockReturnValueOnce(false);
    expect(executor.borrowResidentFrameExecutor?.([exact], admit)).toBeUndefined();
    const borrowed = executor.borrowResidentFrameExecutor?.([exact], admit);
    expect(borrowed).toBeDefined();
    const result = await borrowed!.prepareGpuFrame!(exact);
    if (result.kind === 'frame') result.bitmap.close();
    expect(result.kind).toBe('frame');
    expect(primary.prepareResidentGpuFrame).toHaveBeenCalledOnce();
    expect(primary.prepareGpuFrame).toHaveBeenCalledOnce();
    expect(io.managers).toHaveLength(1);
    admitted = false;
    await expect(
      borrowed!.prepareGpuFrame!({ ...exact, requestId: 'late' })
    ).resolves.toMatchObject({
      kind: 'error',
      code: 'stale',
    });
    borrowed!.dispose();
    expect(primary.dispose).not.toHaveBeenCalled();
    const visible = await executor.prepareGpuFrame!({ ...exact, requestId: 'required' });
    if (visible.kind === 'frame') visible.bitmap.close();
    expect(visible.kind).toBe('frame');
    expect(io.managers).toHaveLength(1);
  } finally {
    executor.dispose();
  }
});

it('borrows resident spare pixels without replacing the owner and refuses a retired model generation', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const command = createSandboxRenderRequest();
  const warm = executor.createWarmExecutor!(() => false)!;
  const primary = io.managers[0]!;
  const standby = io.managers[1]!;
  try {
    const preflight = await warm.prepareGpuFrame!(command);
    if (preflight.kind === 'frame') preflight.bitmap.close();
    warm.dispose();
    const exact = { ...command, requestId: 'exact-on-spare' };
    const borrow = executor.borrowResidentFrameExecutor?.([exact], () => true);
    expect(borrow).toBeDefined();
    const prepared = await borrow!.prepareGpuFrame!(exact);
    if (prepared.kind === 'frame') prepared.bitmap.close();
    expect(standby.prepareResidentGpuFrame).toHaveBeenCalledOnce();
    expect(primary.prepareResidentGpuFrame).not.toHaveBeenCalled();
    standby.modelPreparationContext = {};
    await expect(
      borrow!.prepareGpuFrame!({ ...exact, requestId: 'expired-generation' })
    ).resolves.toMatchObject({ kind: 'error', code: 'stale' });
    expect(standby.prepareResidentGpuFrame).toHaveBeenCalledOnce();
    expect(executor.borrowResidentFrameExecutor?.([exact], () => true)).toBeUndefined();
    borrow!.dispose();
    expect(standby.dispose).not.toHaveBeenCalled();
    expect(io.managers).toHaveLength(2);
  } finally {
    warm.dispose();
    executor.dispose();
  }
});

it('keeps one physical owner for the in-flight model after a new scheduling observation', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const command = createSandboxRenderRequest();
  const primary = io.managers[0]!;
  const done = Promise.withResolvers<EffectRuntimeModelPreparationResult>();
  primary.prepareModel.mockReturnValueOnce(done.promise);
  const plan = {
    revision: {},
    firstUse: 3,
    fps: 30,
    observedTime: () => 1,
    uses: [{ effectInstanceId: command.effectInstanceId, start: 3, end: 4 }],
  };
  try {
    const first = executor.prepareModel!(command, undefined, plan);
    expect(first).toBeDefined();
    primary.isReusableIdle.mockReturnValue(false);
    expect(
      executor.prepareModel!({ ...command, requestId: 'same-model' }, undefined, plan)
    ).toBeUndefined();
    expect(io.managers).toHaveLength(1);
    done.resolve({ ...modelReceipt(command), kind: 'model-ready', modelCache: modelCache() });
    await expect(first).resolves.toMatchObject({ kind: 'model-ready' });
  } finally {
    done.resolve(createEffectRuntimeFailure(command, 'stale'));
    executor.dispose();
  }
});

it('uses the already checked physical owner when its model window becomes available', async () => {
  const executor = createEffectRuntimeSandboxExecutor({ compositionBackend: 'gpu-scene' });
  const early = { ...createSandboxRenderRequest(), effectInstanceId: 'early' };
  const future = { ...early, effectInstanceId: 'future' };
  const primary = io.managers[0]!;
  const warm = executor.createWarmExecutor!(() => false)!;
  const spare = io.managers[1]!;
  let now = 1.5;
  const plan = {
    revision: {},
    firstUse: 3,
    fps: 30,
    observedTime: () => now,
    uses: [
      { effectInstanceId: early.effectInstanceId, start: 1, end: 2.5 },
      { effectInstanceId: future.effectInstanceId, start: 3, end: 4 },
    ],
  };
  try {
    const required = await warm.prepareGpuFrame!(early);
    if (required.kind === 'frame') required.bitmap.close();
    warm.dispose();
    primary.isReusableIdle.mockReturnValue(false);
    await expect(executor.prepareModel!(future, undefined, plan)).resolves.toMatchObject({
      kind: 'error',
      code: 'stale',
    });
    expect(spare.verifyModelInputs).toHaveBeenCalledOnce();
    expect(spare.prepareModel).not.toHaveBeenCalled();
    spare.hasVerifiedModelInputs.mockReturnValue(true);
    expect(executor.prepareModel!(future, undefined, plan)).toBeUndefined();
    expect(spare.verifyModelInputs).toHaveBeenCalledOnce();
    now = 2.6;
    primary.isReusableIdle.mockReturnValue(true);
    await expect(executor.prepareModel!(future, undefined, plan)).resolves.toMatchObject({
      kind: 'model-ready',
    });
    expect(spare.verifyModelInputs).toHaveBeenCalledOnce();
    expect(spare.prepareModel).toHaveBeenCalledOnce();
    expect(primary.prepareModel).not.toHaveBeenCalled();
  } finally {
    warm.dispose();
    executor.dispose();
  }
});
