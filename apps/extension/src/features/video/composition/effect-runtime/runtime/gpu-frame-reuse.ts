import type { AnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import {
  animationRuntimeFrameIndex,
  parseRuntimeAnimationFrame,
  verifyRuntimeAnimationSource,
} from '../../../../../contracts/effect-runtime/animation';
import { createEffectRuntimeGpuContentKey } from './gpu-frame-content';
import { prepareEffectRuntimeGpuFrameBatch, prepareEffectRuntimeGpuFramePlans } from './gpu-driver';
import { EffectRuntimeFrameError } from './frame-error';
import {
  EFFECT_RUNTIME_RESOURCE_LIMITS,
  assertEffectRasterDimensions,
  createEffectRuntimeGpuFrameLifetime,
} from './resource-limits';
import type { EffectRuntimeFramePlan, EffectRuntimeGpuPreparedFrame } from './types';

type Preparation = Parameters<typeof prepareEffectRuntimeGpuFramePlans>[0];
type Signature = { key: string; document: AnimationTemplate };
type Entry = {
  frame: EffectRuntimeGpuPreparedFrame;
  key: string | undefined;
  signature: string;
  source: string;
  bytes: number;
  readers: number;
  retired: boolean;
  released: boolean;
  cache: EffectRuntimeGpuPreparedFrame['rasterCache'];
};

type Batch = { controller: AbortController; flights: Flight[] };
type Flight = {
  plan: EffectRuntimeFramePlan;
  signature: Signature | null;
  key: string | undefined;
  batch: Batch;
  interests: number;
  settled: boolean;
  entry?: Entry;
  result: PromiseWithResolvers<Entry>;
};

/** Own submitted and completed canonical pixels independently of frame placement and consumer cancellation. */
export function createEffectRuntimeGpuFrameReuse() {
  const entries = new Map<string, Entry>();
  const live = new Map<string, Entry>();
  const flights = new Map<string, Flight>();
  const batches = new Set<Batch>();
  const desired = new Map<string, { sequence: number; key: string | undefined }>();
  let sequence = 0;
  const documents = new Map<
    string,
    { source: string; digest: string; document: AnimationTemplate }
  >();
  const contentKeys = new WeakMap<
    AnimationTemplate,
    ReturnType<typeof createEffectRuntimeGpuContentKey>
  >();
  const lifetime = new AbortController();
  let executor: Preparation['executor'] | undefined;
  let context: object | undefined;
  let identity: string | undefined;
  let retainedBytes = 0;
  let disposed = false;
  const finish = (entry: Entry) => {
    if (!entry.retired || entry.readers || entry.released) return;
    entry.released = true;
    if (entry.key !== undefined && live.get(entry.key) === entry) live.delete(entry.key);
    entry.frame.dispose();
  };
  const retire = (id: string) => {
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    retainedBytes -= entry.bytes;
    entry.retired = true;
    finish(entry);
  };
  const retiredContext = () => new Error('EFFECT_RUNTIME_GPU_FRAME_REUSE_CONTEXT_RETIRED');
  const clear = () => {
    for (const batch of batches) batch.controller.abort(retiredContext());
    flights.clear();
    desired.clear();
    for (const id of entries.keys()) retire(id);
    live.clear();
    documents.clear();
  };
  const borrow = (entry: Entry, plan: EffectRuntimeFramePlan): EffectRuntimeGpuPreparedFrame => {
    entry.readers++;
    const lifetime = createEffectRuntimeGpuFrameLifetime(() => {
      entry.readers--;
      finish(entry);
    });
    const { bitmapBounds: _bounds, rasterCache: _cache, ...frame } = entry.frame;
    return {
      ...frame,
      effectInstanceId: plan.effectInstanceId,
      snapshotId: plan.snapshotId,
      target: plan.target,
      kind: plan.kind,
      ...(plan.bitmapBounds ? { bitmapBounds: plan.bitmapBounds } : {}),
      ...(entry.cache ? { rasterCache: entry.cache } : {}),
      ...lifetime,
    };
  };
  const signature = async (
    plan: EffectRuntimeFramePlan,
    admitted?: NonNullable<Preparation['documents']>
  ): Promise<Signature | null> => {
    if (
      plan.kind !== 'standalone' ||
      (plan.target.kind !== 'scene' && plan.target.kind !== 'clip') ||
      plan.assets.length
    )
      return null;
    let prepared = documents.get(plan.effectInstanceId);
    if (prepared?.source !== plan.documentSource || prepared.digest !== plan.documentSha256) {
      const verified = admitted?.get(plan.effectInstanceId);
      if (
        verified &&
        (verified.source !== plan.documentSource || verified.sha256 !== plan.documentSha256)
      )
        throw new Error('EFFECT_RUNTIME_ANIMATION_SOURCE_REJECTED');
      const document =
        verified?.document ??
        (await verifyRuntimeAnimationSource(plan.documentSource, plan.documentSha256));
      if (!document || disposed || lifetime.signal.aborted) return null;
      prepared = { source: plan.documentSource, digest: plan.documentSha256, document };
      documents.set(plan.effectInstanceId, prepared);
    }
    const document = prepared.document;
    if (
      !document ||
      !parseRuntimeAnimationFrame(
        {
          controls: plan.controls,
          width: plan.dimensions.width,
          height: plan.dimensions.height,
          inputFrames: {},
          duration: plan.duration,
          time: plan.time,
          progress: plan.progress,
          fps: plan.fps,
          frameIndex: plan.frameIndex,
          ...(plan.sceneScale !== undefined ? { sceneScale: plan.sceneScale } : {}),
        },
        document
      )
    )
      return null;
    assertEffectRasterDimensions(plan.renderDimensions.width, plan.renderDimensions.height);
    let contentKey = contentKeys.get(document);
    if (!contentKey) {
      contentKey = createEffectRuntimeGpuContentKey(document);
      contentKeys.set(document, contentKey);
    }
    return {
      document,
      key: JSON.stringify([
        plan.documentSha256,
        plan.controls,
        plan.dimensions,
        plan.renderDimensions,
        plan.bitmapBounds,
        plan.sceneScale ? [plan.sceneScale.x, plan.sceneScale.y] : null,
        contentKey(animationRuntimeFrameIndex(document.animation, plan.time)),
      ]),
    };
  };
  const retireForBudget = (bytes: number, count: number) => {
    while (
      entries.size + count > EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterEntries ||
      retainedBytes + bytes > EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes
    ) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) return;
      retire(oldest);
    }
  };
  const rasterBytes = (plan: EffectRuntimeFramePlan) =>
    assertEffectRasterDimensions(plan.renderDimensions.width, plan.renderDimensions.height) * 4;
  const flightKey = (plan: EffectRuntimeFramePlan, content: Signature | null) =>
    content === null ? undefined : JSON.stringify([plan.effectInstanceId, content.key]);
  const forgetFlight = (flight: Flight) => {
    if (flight.key !== undefined && flights.get(flight.key) === flight) flights.delete(flight.key);
  };
  const rejectFlight = (flight: Flight, error: unknown) => {
    if (flight.settled) return;
    flight.settled = true;
    forgetFlight(flight);
    flight.result.reject(error);
  };
  const checkRuntime = (expectedExecutor: Preparation['executor'], expectedContext: object) => {
    if (
      disposed ||
      executor !== expectedExecutor ||
      context !== expectedContext ||
      expectedExecutor.gpuFrameReuseContext !== expectedContext
    )
      throw retiredContext();
  };
  const acceptFlight = (flight: Flight, frame: EffectRuntimeGpuPreparedFrame) => {
    const { plan, signature: content, key } = flight;
    if (flight.interests === 0 || flight.batch.controller.signal.aborted) {
      frame.dispose();
      rejectFlight(
        flight,
        flight.batch.controller.signal.reason ??
          new DOMException('Raster interest ended.', 'AbortError')
      );
      return;
    }
    const bytes =
      assertEffectRasterDimensions(frame.width, frame.height) * 4 + plan.documentSource.length * 2;
    const retained =
      content !== null &&
      frame.source instanceof ImageBitmap &&
      desired.get(plan.effectInstanceId)?.key === key &&
      bytes <= EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes;
    if (retained) {
      retire(plan.effectInstanceId);
      retireForBudget(bytes, 1);
      identity ??= crypto.randomUUID();
    }
    const entry: Entry = {
      frame,
      key: frame.source instanceof ImageBitmap ? key : undefined,
      signature: content?.key ?? '',
      source: plan.documentSource,
      bytes,
      // Hold one borrow until all waiting consumers take their own view or cancel.
      readers: 1,
      retired: !retained,
      released: false,
      cache: retained
        ? { key: `effect-content:${identity}:${plan.effectInstanceId}`, revision: {} }
        : frame.rasterCache,
    };
    if (entry.key !== undefined) live.set(entry.key, entry);
    if (retained) {
      entries.set(plan.effectInstanceId, entry);
      retainedBytes += bytes;
    }
    flight.entry = entry;
    flight.settled = true;
    forgetFlight(flight);
    flight.result.resolve(entry);
  };
  const joinFlight = async (
    flight: Flight,
    plan: EffectRuntimeFramePlan,
    signal: AbortSignal,
    check: () => void
  ) => {
    flight.interests++;
    let joined = true;
    const leave = () => {
      if (!joined) return;
      joined = false;
      if (--flight.interests !== 0) return;
      if (flight.entry) {
        flight.entry.readers--;
        finish(flight.entry);
      } else if (
        !flight.settled &&
        flight.batch.flights.every((work) => work.settled || !work.interests)
      ) {
        flight.batch.controller.abort(signal.reason);
      }
    };
    signal.addEventListener('abort', leave, { once: true });
    try {
      const entry = await flight.result.promise;
      check();
      return borrow(entry, plan);
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    } finally {
      signal.removeEventListener('abort', leave);
      leave();
    }
  };
  const startBatch = (batch: Batch, args: Preparation, expectedContext: object) => {
    if (!batch.flights.length) return;
    batches.add(batch);
    const byInstance = new Map(
      batch.flights.map((flight) => [flight.plan.effectInstanceId, flight])
    );
    const admitted = new Map(args.documents);
    for (const { plan, signature: content } of batch.flights)
      if (content)
        admitted.set(plan.effectInstanceId, {
          source: plan.documentSource,
          sha256: plan.documentSha256,
          document: content.document,
        });
    void prepareEffectRuntimeGpuFrameBatch(
      {
        ...args,
        plans: batch.flights.map(({ plan }) => plan),
        documents: admitted,
        signal: batch.controller.signal,
      },
      (frame) => {
        checkRuntime(args.executor, expectedContext);
        const flight = byInstance.get(frame.effectInstanceId);
        if (!flight) throw new Error('EFFECT_RUNTIME_GPU_FRAME_MISSING');
        acceptFlight(flight, frame);
      },
      (plan) => {
        const flight = byInstance.get(plan.effectInstanceId);
        if (flight?.interests) return true;
        if (flight) rejectFlight(flight, new DOMException('Raster interest ended.', 'AbortError'));
        return false;
      }
    )
      .then(
        () => {
          for (const flight of batch.flights)
            if (!flight.settled)
              rejectFlight(flight, new Error('EFFECT_RUNTIME_GPU_FRAME_MISSING'));
        },
        (error: unknown) => {
          for (const flight of batch.flights) rejectFlight(flight, error);
        }
      )
      .finally(() => batches.delete(batch));
  };
  return {
    async prepare(args: Preparation): Promise<ReadonlyMap<string, EffectRuntimeGpuPreparedFrame>> {
      if (disposed) throw new Error('EFFECT_RUNTIME_GPU_FRAME_REUSE_DISPOSED');
      args.signal?.throwIfAborted();
      const signal = args.signal
        ? AbortSignal.any([args.signal, lifetime.signal])
        : lifetime.signal;
      const nextContext = args.executor.gpuFrameReuseContext;
      if (!nextContext) {
        clear();
        executor = undefined;
        context = undefined;
        return prepareEffectRuntimeGpuFramePlans({ ...args, signal });
      }
      if (executor !== args.executor || context !== nextContext) {
        clear();
        executor = args.executor;
        context = nextContext;
      }
      const requestSequence = ++sequence;
      const active = new Set(args.plans.map((plan) => plan.effectInstanceId));
      for (const id of documents.keys()) if (!active.has(id)) documents.delete(id);
      const views = new Map<string, EffectRuntimeGpuPreparedFrame>();
      const check = () => {
        signal.throwIfAborted();
        checkRuntime(args.executor, nextContext);
      };
      const prepared: {
        plan: EffectRuntimeFramePlan;
        content: Signature | null;
        key: string | undefined;
      }[] = [];
      for (const plan of args.plans) {
        const content = await signature(plan, args.documents);
        check();
        prepared.push({ plan, content, key: flightKey(plan, content) });
      }
      const batch: Batch = { controller: new AbortController(), flights: [] };
      let failure: unknown;
      let failed = false;
      const pending: Promise<void>[] = [];
      try {
        for (const { plan, content, key } of prepared) {
          const last = desired.get(plan.effectInstanceId);
          const current = !last || last.sequence <= requestSequence;
          if (current) desired.set(plan.effectInstanceId, { sequence: requestSequence, key });
          const entry = key === undefined ? undefined : live.get(key);
          if (
            content !== null &&
            entry?.signature === content.key &&
            entry.source === plan.documentSource
          ) {
            views.set(plan.effectInstanceId, borrow(entry, plan));
            continue;
          }
          if (current) retire(plan.effectInstanceId);
          let flight = key === undefined ? undefined : flights.get(key);
          if (
            !flight ||
            flight.batch.controller.signal.aborted ||
            flight.plan.documentSource !== plan.documentSource
          ) {
            flight = {
              plan,
              signature: content,
              key,
              batch,
              interests: 0,
              settled: false,
              result: Promise.withResolvers<Entry>(),
            };
            batch.flights.push(flight);
            if (key !== undefined) flights.set(key, flight);
          }
          pending.push(
            joinFlight(flight, plan, signal, check).then(
              (view) => {
                views.set(plan.effectInstanceId, view);
              },
              (error: unknown) => {
                if (
                  !failed ||
                  (failure instanceof EffectRuntimeFrameError &&
                    failure.code === 'circuitOpen' &&
                    error instanceof EffectRuntimeFrameError &&
                    error.code !== 'circuitOpen')
                ) {
                  failed = true;
                  failure = error;
                }
              }
            )
          );
        }
        // Keep other useful completed resources unless actual incoming bytes or entries need their budget.
        const cacheable = batch.flights.filter(({ signature }) => signature !== null);
        retireForBudget(
          cacheable.reduce(
            (bytes, { plan }) => bytes + rasterBytes(plan) + plan.documentSource.length * 2,
            0
          ),
          cacheable.length
        );
        startBatch(batch, args, nextContext);
        await Promise.all(pending);
        if (failed) throw failure;
        check();
        const bitmapBytes = [...views.values()].reduce(
          (bytes, frame) =>
            bytes +
            (frame.source instanceof ImageBitmap
              ? assertEffectRasterDimensions(frame.width, frame.height) * 4
              : 0),
          0
        );
        if (bitmapBytes > EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes)
          throw new Error('EFFECT_RUNTIME_GPU_FRAME_REUSE_BUDGET');
        return new Map(
          args.plans.map((plan) => {
            const frame = views.get(plan.effectInstanceId);
            if (!frame) throw new Error('EFFECT_RUNTIME_GPU_FRAME_MISSING');
            return [plan.effectInstanceId, frame];
          })
        );
      } catch (error) {
        // Registration failures before physical submission must settle the claimed interests.
        if (!batches.has(batch)) for (const flight of batch.flights) rejectFlight(flight, error);
        await Promise.all(pending);
        for (const frame of views.values()) frame.dispose();
        throw error;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
      clear();
    },
  };
}
