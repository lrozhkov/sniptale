// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import type {
  EffectRuntimeFrameResult,
  EffectRuntimeRenderCommand,
  EffectRuntimeSceneResult,
} from '../../contracts/effect-runtime/types';
import { createEffectRuntimeFailure } from '../../contracts/effect-runtime/identity';
import { createEffectRuntimeSandboxExecutor } from './effect-runtime-sandbox';
import { createSandboxRenderRequest, FakeImageBitmap } from './effect-runtime-sandbox.test-support';

type Manager = {
  dispose: ReturnType<typeof vi.fn<() => void>>;
  gpuFrameReuseContext: object;
  isReusableIdle: ReturnType<typeof vi.fn<() => boolean>>;
  preload: ReturnType<typeof vi.fn<() => void>>;
  prepareGpuFrame: ReturnType<
    typeof vi.fn<
      (
        request: EffectRuntimeRenderCommand,
        signal?: AbortSignal
      ) => Promise<EffectRuntimeSceneResult>
    >
  >;
  renderFrame: ReturnType<
    typeof vi.fn<(request: EffectRuntimeRenderCommand) => Promise<EffectRuntimeFrameResult>>
  >;
};
const io = vi.hoisted(() => ({ managers: [] as Manager[] }));
vi.mock('./effect-runtime-sandbox-session', () => ({
  EFFECT_RUNTIME_SANDBOX_PAGE_PATH: 'sandbox',
  EffectRuntimeSandboxSessionManager: class {
    constructor() {
      const manager: Manager = {
        dispose: vi.fn(),
        gpuFrameReuseContext: {},
        isReusableIdle: vi.fn(() => true),
        preload: vi.fn(),
        prepareGpuFrame: vi.fn(async (request) => frame(request)),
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
function deferred() {
  let resolve!: (value: EffectRuntimeSceneResult) => void;
  const promise = new Promise<EffectRuntimeSceneResult>((accept) => (resolve = accept));
  return { promise, resolve };
}
beforeEach(() => io.managers.splice(0));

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
