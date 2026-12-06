import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime';
import type {
  EffectRuntimeFrameFailure,
  EffectRuntimeModelCacheReceipt,
  EffectRuntimeModelPreparationResult,
  EffectRuntimeModelUseSchedule,
  EffectRuntimeRenderCommand,
  EffectRuntimeSandboxExecutor,
  EffectRuntimeSceneResult,
  EffectRuntimeWarmAdoptionGate,
} from '../../contracts/effect-runtime/types';
import {
  createEffectRuntimeFailure,
  getEffectRuntimeIdentity,
} from '../../contracts/effect-runtime/identity';
import { closeEffectRuntimeBitmaps } from '../../contracts/effect-runtime/bitmap-lifetime';
import { EFFECT_RUNTIME_MODEL_CACHE_ENTRIES } from '../../contracts/effect-runtime/types';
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
  let modelSchedule: Omit<EffectRuntimeModelUseSchedule, 'firstUse'> | undefined;
  const scheduledModels = new Map<string, string | null>();
  const observeModelUses = (schedule: Omit<EffectRuntimeModelUseSchedule, 'firstUse'>) => {
    if (modelSchedule?.revision !== schedule.revision) scheduledModels.clear();
    modelSchedule = schedule;
  };
  let longestModelPreparationMs = 0;
  const requiredByManager = new WeakMap<EffectRuntimeSandboxSessionManager, number>();
  const preparingModels = new WeakSet<EffectRuntimeSandboxSessionManager>();
  const preparingModelKeys = new Set<string>();
  const residentRasters = new WeakSet<EffectRuntimeSandboxSessionManager>();
  const modelReceipts = new WeakMap<
    EffectRuntimeSandboxSessionManager,
    {
      context: object | undefined;
      entries: Map<string, string>;
      receipt?: EffectRuntimeModelCacheReceipt;
      barrier: object;
    }
  >();
  const modelKey = (command: EffectRuntimeRenderCommand) =>
    JSON.stringify([
      command.effectInstanceId,
      command.documentRef.id,
      command.assetSelectionRef.id,
      command.controls,
      command.sceneScale ?? null,
      command.width,
      command.height,
    ]);
  const rasterKey = (command: EffectRuntimeRenderCommand) =>
    JSON.stringify([
      modelKey(command),
      command.snapshotId,
      command.renderWidth,
      command.renderHeight,
      command.duration,
      command.fps,
      command.frameIndex,
      command.time,
      command.progress,
    ]);
  const observeModel = (command: EffectRuntimeRenderCommand) => {
    if (!modelSchedule) return;
    const key = modelKey(command);
    const previous = scheduledModels.get(command.effectInstanceId);
    // A variant within the same scene may use either actor. Protect both until the next revision.
    scheduledModels.set(
      command.effectInstanceId,
      previous === undefined || previous === key ? key : null
    );
  };
  const modelResidency = (owner: EffectRuntimeSandboxSessionManager) => {
    const context = owner.modelPreparationContext;
    let retained = modelReceipts.get(owner);
    if (!retained || retained.context !== context) {
      retained = { context, entries: new Map(), barrier: {} };
      modelReceipts.set(owner, retained);
    }
    return retained;
  };
  const residentModels = (owner: EffectRuntimeSandboxSessionManager) =>
    modelResidency(owner).entries;
  const rememberModel = (
    owner: EffectRuntimeSandboxSessionManager,
    command: EffectRuntimeRenderCommand,
    result: EffectRuntimeSceneResult | EffectRuntimeModelPreparationResult,
    context: object | undefined,
    barrier: object
  ) => {
    if (args.compositionBackend !== 'gpu-scene' || owner.modelPreparationContext !== context)
      return;
    const retained = modelResidency(owner);
    const receipt =
      result.kind === 'frame' || result.kind === 'model-ready' ? result.modelCache : undefined;
    if (!receipt) {
      retained.entries.clear();
      // A failure or an unconfirmed result can follow a physical cache mutation. Old pending
      // replies cannot re-establish residency until a request admitted after this failure succeeds.
      retained.barrier = {};
      return;
    }
    if (retained.receipt && receipt.sequence <= retained.receipt.sequence) return;
    if (retained.receipt?.revision !== receipt.revision) retained.entries.clear();
    retained.receipt = receipt;
    if (retained.barrier !== barrier) return;
    const key = modelKey(command);
    for (const [previous, instance] of retained.entries) {
      if (instance === command.effectInstanceId) retained.entries.delete(previous);
    }
    while (retained.entries.size >= EFFECT_RUNTIME_MODEL_CACHE_ENTRIES)
      retained.entries.delete(retained.entries.keys().next().value!);
    retained.entries.set(key, command.effectInstanceId);
  };
  type WarmSession = {
    manager: EffectRuntimeSandboxSessionManager;
    pending: number;
    pendingModels: Map<string, number>;
    verifyingModel: boolean;
    ready: boolean;
    closed: boolean;
    retired: boolean;
    adopted: boolean;
    reserved: boolean;
    canAdopt?: EffectRuntimeWarmAdoptionGate;
  };
  let standby: WarmSession | undefined;
  let recycled: EffectRuntimeSandboxSessionManager | undefined;
  const standbyReady = () => {
    const warm = standby;
    return warm?.closed &&
      !warm.retired &&
      !warm.adopted &&
      warm.ready &&
      warm.canAdopt?.() === false
      ? warm
      : undefined;
  };
  const standbyFor = (command: EffectRuntimeRenderCommand) => {
    const warm = standbyReady();
    return warm && residentModels(warm.manager).has(modelKey(command)) ? warm : undefined;
  };
  const nextRequiredTime = (owner: EffectRuntimeSandboxSessionManager, now: number) => {
    const spare = standbyReady();
    const retained = spare ? residentModels(spare.manager) : undefined;
    const primaryModels = residentModels(manager);
    const spareEffects = new Set(retained?.values() ?? []);
    let earliest = Infinity;
    for (const use of modelSchedule?.uses ?? []) {
      if (use.end <= now) continue;
      const key = scheduledModels.get(use.effectInstanceId);
      const usesSpare = key ? retained?.has(key) : spareEffects.has(use.effectInstanceId);
      const usesPrimary = !key || !usesSpare || primaryModels.has(key) || (spare?.pending ?? 0) > 0;
      if ((owner === manager && usesPrimary) || (owner === spare?.manager && usesSpare))
        earliest = Math.min(earliest, Math.max(now, use.start));
    }
    return earliest;
  };
  const modelLead = () => longestModelPreparationMs / 1000 + 1 / (modelSchedule?.fps ?? 30);
  const hasPreparationWindow = (
    owner: EffectRuntimeSandboxSessionManager,
    schedule: EffectRuntimeModelUseSchedule
  ) => {
    const now = modelSchedule?.observedTime();
    const { firstUse, revision } = schedule;
    if (
      disposed ||
      modelSchedule?.revision !== revision ||
      now === undefined ||
      !Number.isFinite(now) ||
      firstUse <= now
    )
      return false;
    if (owner !== manager && (standby?.manager !== owner || standby.retired || standby.adopted))
      return false;
    const required = nextRequiredTime(owner, now);
    if (required <= now) return false;
    // The nearest group itself needs this model; a later group must leave enough time for earlier work.
    return required >= firstUse || (longestModelPreparationMs > 0 && required > now + modelLead());
  };
  const canPrepareOn = (
    owner: EffectRuntimeSandboxSessionManager,
    schedule: EffectRuntimeModelUseSchedule
  ) => owner.isReusableIdle() && hasPreparationWindow(owner, schedule);
  const retire = (warm: WarmSession | undefined) => {
    if (!warm || warm.retired || warm.adopted) return;
    warm.retired = true;
    if (standby === warm) standby = undefined;
    warm.manager.dispose();
  };
  const takeReusableManager = (
    canAdopt?: EffectRuntimeWarmAdoptionGate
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
      const eligible = warm && (warm.canAdopt ? warm.canAdopt() === true : !foregroundUsed);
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
  const runForeground = async <T extends EffectRuntimeSceneResult>(
    command: EffectRuntimeRenderCommand,
    run: (owner: EffectRuntimeSandboxSessionManager) => Promise<T>
  ): Promise<T> => {
    const primary = foreground();
    observeModel(command);
    const spare = modelSchedule ? standbyFor(command) : undefined;
    const primaryReady = spare && residentModels(primary).has(modelKey(command));
    const useSpare =
      spare &&
      !spare.pending &&
      !preparingModels.has(spare.manager) &&
      (!primaryReady ||
        preparingModels.has(primary) ||
        (requiredByManager.get(spare.manager) ?? 0) < (requiredByManager.get(primary) ?? 0));
    const owner = useSpare ? spare.manager : primary;
    foregroundPending++;
    requiredByManager.set(owner, (requiredByManager.get(owner) ?? 0) + 1);
    try {
      const { context, barrier } = modelResidency(owner);
      const frameContext = owner.gpuFrameReuseContext;
      const result = await run(owner);
      rememberModel(owner, command, result, context, barrier);
      // Both physical actors obey the logical required-frame recovery contract.
      if (owner !== manager && owner.gpuFrameReuseContext !== frameContext) frameReuseContext = {};
      return result;
    } finally {
      foregroundPending--;
      requiredByManager.set(owner, requiredByManager.get(owner)! - 1);
    }
  };
  const openStandby = (canAdopt: EffectRuntimeWarmAdoptionGate | undefined, closed = false) => {
    const warm: WarmSession = {
      manager: takeReusableManager(canAdopt) ?? createManager(),
      pending: 0,
      pendingModels: new Map(),
      verifyingModel: false,
      ready: false,
      closed,
      retired: false,
      adopted: false,
      reserved: false,
      ...(canAdopt ? { canAdopt } : {}),
    };
    standby = warm;
    warm.manager.preload();
    return warm;
  };
  const createWarmExecutor = (
    canAdopt?: EffectRuntimeWarmAdoptionGate
  ): EffectRuntimeSandboxExecutor | undefined => {
    if (disposed || (foregroundUsed && !canAdopt) || (standby && !standby.closed)) return undefined;
    if (standby) {
      if (
        standby.pending ||
        standby.verifyingModel ||
        residentRasters.has(standby.manager) ||
        (requiredByManager.get(standby.manager) ?? 0)
      )
        return undefined;
      if (standby.reserved && standby.canAdopt?.() !== false && standby.manager.isReusableIdle())
        return undefined;
      const now = modelSchedule?.observedTime();
      if (now !== undefined && nextRequiredTime(standby.manager, now) <= now + modelLead())
        return undefined;
    }
    const warm = openStandby(canAdopt);
    const run = async <T extends EffectRuntimeSceneResult>(
      request: EffectRuntimeRenderCommand,
      render: () => Promise<T>,
      signal?: AbortSignal
    ): Promise<T | EffectRuntimeFrameFailure> => {
      if (warm.closed || warm.retired || warm.adopted)
        return createEffectRuntimeFailure(request, 'stale');
      warm.pending++;
      const key = modelKey(request);
      warm.pendingModels.set(key, (warm.pendingModels.get(key) ?? 0) + 1);
      warm.ready = false;
      try {
        const { context, barrier } = modelResidency(warm.manager);
        const result = await render();
        rememberModel(warm.manager, request, result, context, barrier);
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
        const remaining = warm.pendingModels.get(key)! - 1;
        if (remaining) warm.pendingModels.set(key, remaining);
        else warm.pendingModels.delete(key);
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
        else warm.reserved = warm.canAdopt?.() === 'reserved';
      },
    };
  };
  const hasPreparedModel = (command: EffectRuntimeRenderCommand) =>
    !disposed && (residentModels(manager).has(modelKey(command)) || !!standbyFor(command));
  const residentFrameOwner = (command: EffectRuntimeRenderCommand) => {
    const spare = standbyFor(command);
    const availableSpare =
      spare && !spare.pending && !spare.verifyingModel ? spare.manager : undefined;
    return [manager, availableSpare].find(
      (owner): owner is EffectRuntimeSandboxSessionManager =>
        !!owner &&
        residentModels(owner).has(modelKey(command)) &&
        !residentRasters.has(owner) &&
        !preparingModels.has(owner) &&
        !(requiredByManager.get(owner) ?? 0) &&
        owner.isReusableIdle()
    );
  };
  const borrowResidentFrameExecutor = (
    commands: readonly EffectRuntimeRenderCommand[],
    admit: () => boolean
  ): EffectRuntimeSandboxExecutor | undefined => {
    if (
      disposed ||
      !commands.length ||
      !admit() ||
      commands.some((command) => !residentFrameOwner(command))
    )
      return;
    const allowed = new Set(commands.map(rasterKey));
    let closed = false;
    return {
      maximumWarmFrames: 4,
      prepareGpuFrame: async (command, signal) => {
        const key = modelKey(command);
        if (closed || disposed || signal?.aborted || !admit() || !allowed.has(rasterKey(command))) {
          closeEffectRuntimeBitmaps(command.inputFrames);
          return createEffectRuntimeFailure(command, 'stale');
        }
        const owner = residentFrameOwner(command);
        if (!owner) {
          closeEffectRuntimeBitmaps(command.inputFrames);
          return createEffectRuntimeFailure(command, 'stale');
        }
        const { context, barrier } = modelResidency(owner);
        const frameContext = owner.gpuFrameReuseContext;
        const canSubmit = () =>
          !closed &&
          !disposed &&
          !signal?.aborted &&
          admit() &&
          (owner === manager || standbyFor(command)?.manager === owner) &&
          owner.modelPreparationContext === context &&
          residentModels(owner).has(key) &&
          !(requiredByManager.get(owner) ?? 0);
        const work = owner.prepareResidentGpuFrame(command, signal, canSubmit);
        if (!work) {
          closeEffectRuntimeBitmaps(command.inputFrames);
          return createEffectRuntimeFailure(command, 'stale');
        }
        residentRasters.add(owner);
        try {
          const result = await work;
          if (result.kind !== 'error' || result.code !== 'stale')
            rememberModel(owner, command, result, context, barrier);
          if (owner !== manager && owner.gpuFrameReuseContext !== frameContext)
            frameReuseContext = {};
          return result;
        } finally {
          residentRasters.delete(owner);
        }
      },
      renderFrame: (command) => {
        closeEffectRuntimeBitmaps(command.inputFrames);
        return Promise.resolve(createEffectRuntimeFailure(command, 'stale'));
      },
      dispose: () => {
        closed = true;
      },
    };
  };
  const preparedModelReceipt = (
    command: EffectRuntimeRenderCommand
  ): EffectRuntimeModelPreparationResult => ({
    ...getEffectRuntimeIdentity(command),
    kind: 'model-ready',
    acknowledged: {
      documentId: command.documentRef.id,
      assetSelectionId: command.assetSelectionRef.id,
    },
  });
  const measureModel = (
    owner: EffectRuntimeSandboxSessionManager,
    command: EffectRuntimeRenderCommand,
    signal?: AbortSignal,
    schedule?: EffectRuntimeModelUseSchedule
  ) => {
    const started = performance.now();
    const { context, barrier } = modelResidency(owner);
    const work =
      schedule === undefined
        ? owner.prepareModel(command, signal)
        : owner.prepareModel(command, signal, () => hasPreparationWindow(owner, schedule));
    if (!work) return;
    preparingModels.add(owner);
    return work
      .then((result) => {
        if (result.kind !== 'error')
          longestModelPreparationMs = Math.max(
            longestModelPreparationMs,
            performance.now() - started
          );
        rememberModel(owner, command, result, context, barrier);
        return result;
      })
      .finally(() => preparingModels.delete(owner));
  };
  const prepareModel = (
    command: EffectRuntimeRenderCommand,
    signal?: AbortSignal,
    schedule?: EffectRuntimeModelUseSchedule
  ): Promise<EffectRuntimeModelPreparationResult> | undefined => {
    if (disposed || signal?.aborted) return;
    const key = modelKey(command);
    if (preparingModelKeys.has(key)) return;
    const track = (work: Promise<EffectRuntimeModelPreparationResult> | undefined) => {
      if (!work) return;
      preparingModelKeys.add(key);
      return work.finally(() => preparingModelKeys.delete(key));
    };
    if (!schedule) return track(measureModel(manager, command, signal));
    observeModelUses(schedule);
    observeModel(command);
    if (schedule.firstUse <= schedule.observedTime()) return;
    if (hasPreparedModel(command)) return Promise.resolve(preparedModelReceipt(command));
    const preparing = standby;
    if (
      preparing &&
      !preparing.retired &&
      !preparing.adopted &&
      (preparing.pendingModels.has(key) ||
        (!preparing.closed && residentModels(preparing.manager).has(key)))
    )
      return;
    const availableSpare = (spare: WarmSession) =>
      spare.closed &&
      !spare.retired &&
      !spare.adopted &&
      spare.canAdopt?.() === false &&
      !spare.pending &&
      !spare.verifyingModel &&
      spare.manager.isReusableIdle();
    const prepareOnSpare = (spare: WarmSession) => {
      if (
        signal?.aborted ||
        disposed ||
        standby !== spare ||
        !canPrepareOn(spare.manager, schedule)
      )
        return;
      const work = measureModel(spare.manager, command, signal, schedule);
      if (!work) return;
      spare.pending++;
      return work
        .then((result) => {
          if (result.kind === 'model-ready' && standby === spare) spare.ready = true;
          return result;
        })
        .finally(() => {
          spare.pending--;
        });
    };
    // Prefer a checked physical owner before materializing the same immutable inputs elsewhere.
    if (
      standby &&
      availableSpare(standby) &&
      standby.manager.hasVerifiedModelInputs(command) &&
      !manager.hasVerifiedModelInputs(command) &&
      canPrepareOn(standby.manager, schedule)
    )
      return track(prepareOnSpare(standby));
    if (canPrepareOn(manager, schedule))
      return track(measureModel(manager, command, signal, schedule));
    const spare = standby ?? openStandby(() => false, true);
    if (!availableSpare(spare)) return;
    if (spare.manager.hasVerifiedModelInputs(command)) return track(prepareOnSpare(spare));
    const verification = spare.manager.verifyModelInputs(command, signal);
    if (!verification) return;
    spare.verifyingModel = true;
    return track(
      verification.then(
        async (verified) => {
          spare.verifyingModel = false;
          if (verified.kind === 'error') return verified;
          return prepareOnSpare(spare) ?? createEffectRuntimeFailure(command, 'stale');
        },
        (error: unknown) => {
          spare.verifyingModel = false;
          throw error;
        }
      )
    );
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
    get modelPreparationContext() {
      return !disposed && args.compositionBackend === 'gpu-scene'
        ? manager.modelPreparationContext
        : undefined;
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
            runForeground(request, (owner) => owner.prepareGpuFrame(request, signal)),
          ...(args.compositionBackend === 'gpu-scene'
            ? {
                verifyModelInputs: (request: EffectRuntimeRenderCommand, signal?: AbortSignal) =>
                  manager.verifyModelInputs(request, signal),
                observeModelUses,
                hasPreparedModel,
                prepareModel,
                borrowResidentFrameExecutor,
              }
            : {}),
        }
      : {}),
    renderFrame: (request) => runForeground(request, (owner) => owner.renderFrame(request)),
  };
}

function resolveTimeout(explicitTimeoutMs: number | undefined, maximumTimeoutMs: number): number {
  return Math.min(maximumTimeoutMs, Math.max(1, explicitTimeoutMs ?? maximumTimeoutMs));
}
