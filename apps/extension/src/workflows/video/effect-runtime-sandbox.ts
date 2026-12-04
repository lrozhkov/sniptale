import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime';
import type {
  EffectRuntimeFrameFailure,
  EffectRuntimeRenderCommand,
  EffectRuntimeSandboxExecutor,
  EffectRuntimeSceneResult,
} from '../../contracts/effect-runtime/types';
import { createEffectRuntimeFailure } from '../../contracts/effect-runtime/identity';
import { EffectRuntimeSandboxSessionManager } from './effect-runtime-sandbox-session';

export { EFFECT_RUNTIME_SANDBOX_PAGE_PATH } from './effect-runtime-sandbox-session';

export type { EffectRuntimeSandboxExecutor } from '../../contracts/effect-runtime/types';

export function createEffectRuntimeSandboxExecutor(
  args: {
    ownerDocument?: Document;
    timeoutMs?: number;
    compositionBackend?: 'gpu-preview' | 'gpu-scene' | 'gpu-scene-plan';
  } = {}
): EffectRuntimeSandboxExecutor {
  const ownerDocument = args.ownerDocument ?? document;
  const loadTimeoutMs = resolveTimeout(
    args.timeoutMs,
    EFFECT_RUNTIME_RESOURCE_LIMITS.sandboxLoadTimeoutMs
  );
  const requestTimeoutMs = resolveTimeout(
    args.timeoutMs,
    EFFECT_RUNTIME_RESOURCE_LIMITS.sandboxRequestTimeoutMs
  );
  const createManager = () =>
    new EffectRuntimeSandboxSessionManager(ownerDocument, {
      loadTimeoutMs,
      requestTimeoutMs,
      ...(args.compositionBackend ? { compositionBackend: args.compositionBackend } : {}),
    });
  let manager = createManager();
  let observedFrameContext = manager.gpuFrameReuseContext;
  let frameReuseContext = {};
  let disposed = false;
  let foregroundUsed = false;
  let foregroundPending = 0;
  type WarmSession = {
    manager: EffectRuntimeSandboxSessionManager;
    pending: number;
    ready: boolean;
    closed: boolean;
    retired: boolean;
    adopted: boolean;
    canAdopt?: () => boolean;
  };
  let standby: WarmSession | undefined;
  let recycled: EffectRuntimeSandboxSessionManager | undefined;
  const retire = (warm: WarmSession | undefined) => {
    if (!warm || warm.retired || warm.adopted) return;
    warm.retired = true;
    if (standby === warm) standby = undefined;
    warm.manager.dispose();
  };
  const takeReusableManager = (
    canAdopt?: () => boolean
  ): EffectRuntimeSandboxSessionManager | undefined => {
    let reusable: EffectRuntimeSandboxSessionManager | undefined;
    if (
      canAdopt &&
      standby?.canAdopt &&
      standby.ready &&
      !standby.pending &&
      !standby.retired &&
      !standby.adopted &&
      standby.manager.isReusableIdle()
    ) {
      const detached = standby;
      detached.closed = true;
      detached.retired = true;
      standby = undefined;
      reusable = detached.manager;
    } else {
      retire(standby);
    }
    if (recycled) {
      const candidate = recycled;
      recycled = undefined;
      if (!reusable && canAdopt && candidate.isReusableIdle()) reusable = candidate;
      else candidate.dispose();
    }
    return reusable;
  };
  const foreground = () => {
    if (!disposed) {
      const warm = standby;
      const eligible = warm && (warm.canAdopt ? warm.canAdopt() : !foregroundUsed);
      if (eligible && foregroundPending === 0) {
        if (
          warm.ready &&
          !warm.pending &&
          !warm.retired &&
          (!warm.canAdopt || warm.manager.isReusableIdle())
        ) {
          standby = undefined;
          warm.adopted = true;
          const outgoing = manager;
          manager = warm.manager;
          // Completed pixels and immutable metadata belong to the parent, not the replaced worker.
          observedFrameContext = manager.gpuFrameReuseContext;
          if (warm.canAdopt && !recycled && outgoing.isReusableIdle()) recycled = outgoing;
          else outgoing.dispose();
        } else retire(warm);
      }
      foregroundUsed = true;
    }
    return manager;
  };
  const runForeground = async <T>(
    run: (owner: EffectRuntimeSandboxSessionManager) => Promise<T>
  ): Promise<T> => {
    const owner = foreground();
    foregroundPending++;
    try {
      return await run(owner);
    } finally {
      foregroundPending--;
    }
  };
  const createWarmExecutor = (
    canAdopt?: () => boolean
  ): EffectRuntimeSandboxExecutor | undefined => {
    if (disposed || (foregroundUsed && !canAdopt) || (standby && !standby.closed)) return undefined;
    const warm: WarmSession = {
      manager: takeReusableManager(canAdopt) ?? createManager(),
      pending: 0,
      ready: false,
      closed: false,
      retired: false,
      adopted: false,
      ...(canAdopt ? { canAdopt } : {}),
    };
    standby = warm;
    warm.manager.preload();
    const run = async <T extends EffectRuntimeSceneResult>(
      request: EffectRuntimeRenderCommand,
      render: () => Promise<T>,
      signal?: AbortSignal
    ): Promise<T | EffectRuntimeFrameFailure> => {
      if (warm.closed || warm.retired || warm.adopted)
        return createEffectRuntimeFailure(request, 'stale');
      warm.pending++;
      warm.ready = false;
      try {
        const result = await render();
        if (
          (warm.canAdopt && signal?.aborted) ||
          (result.kind === 'error' &&
            (result.code === 'cacheMiss' || result.rendererReset !== true))
        )
          retire(warm);
        else if (result.kind !== 'error' && !warm.retired) warm.ready = true;
        return result;
      } catch (error) {
        retire(warm);
        throw error;
      } finally {
        warm.pending--;
      }
    };
    return {
      maximumConcurrentPreparationRequests: EFFECT_RUNTIME_RESOURCE_LIMITS.maxQueueDepth,
      maximumGpuFramesInFlight: 2,
      maximumWarmFrames: 4,
      preload: () => {
        if (!warm.closed && !warm.retired && !warm.adopted) warm.manager.preload();
      },
      prepareGpuFrame: (request, signal) =>
        run(request, () => warm.manager.prepareGpuFrame(request, signal), signal),
      renderFrame: (request) => run(request, () => warm.manager.renderFrame(request)),
      dispose: () => {
        if (warm.closed) return;
        warm.closed = true;
        // The parent retains only idle successful startup state; foreground never waits for it.
        if (!warm.ready || warm.pending || (warm.canAdopt && !warm.manager.isReusableIdle()))
          retire(warm);
      },
    };
  };
  const scene =
    args.compositionBackend === 'gpu-scene' || args.compositionBackend === 'gpu-scene-plan';
  if (scene) manager.preload();
  return {
    get gpuFrameReuseContext() {
      if (!scene || disposed) return undefined;
      const current = manager.gpuFrameReuseContext;
      if (current !== observedFrameContext) {
        observedFrameContext = current;
        frameReuseContext = {};
      }
      return current ? frameReuseContext : undefined;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      retire(standby);
      if (recycled) {
        const parked = recycled;
        recycled = undefined;
        parked.dispose();
      }
      manager.dispose();
    },
    ...(scene
      ? {
          maximumConcurrentPreparationRequests: EFFECT_RUNTIME_RESOURCE_LIMITS.maxQueueDepth,
          maximumGpuFramesInFlight: 2 as const,
          createWarmExecutor,
          preload: () => {
            if (!disposed) manager.preload();
          },
          prepareGpuFrame: (request: EffectRuntimeRenderCommand, signal?: AbortSignal) =>
            runForeground((owner) => owner.prepareGpuFrame(request, signal)),
        }
      : {}),
    renderFrame: (request) => runForeground((owner) => owner.renderFrame(request)),
  };
}

function resolveTimeout(explicitTimeoutMs: number | undefined, maximumTimeoutMs: number): number {
  return Math.min(maximumTimeoutMs, Math.max(1, explicitTimeoutMs ?? maximumTimeoutMs));
}
