import { createEffectRuntimeGpuFrameReuse } from '../../features/video/composition/effect-runtime/runtime/gpu-frame-reuse';
import {
  animationRuntimeDuration,
  effectRuntimeFrameIndex,
  resolveRuntimeAnimationSceneScale,
} from '../../contracts/effect-runtime/animation';
import type { GpuPreviewLayer } from '../../features/video/composition/canvas/gpu-preview';
import { prepareEffectRuntimeGpuFramePlans } from '../../features/video/composition/effect-runtime/runtime/gpu-driver';
import { EffectRuntimeFrameError } from '../../features/video/composition/effect-runtime/runtime/frame-error';
import {
  resolveAnimationObjectRenderBounds,
  resolveAnimationObjectBitmapBounds,
  type AnimationTemplate,
} from '@sniptale/runtime-contracts/animation-template';
import type { EffectRuntimeSandboxExecutor } from '../../contracts/effect-runtime/types';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import { renderEffectRuntimeFramePlans } from '../../features/video/composition/effect-runtime/runtime/driver';
import {
  closeEffectRuntimeBitmap,
  createEffectRuntimeCompositionResourceLedger,
  createEffectRuntimeGpuFrameLedger,
  createEffectRuntimeGpuFrameLifetime,
} from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import type {
  EffectRuntimeFramePlan,
  EffectRuntimeRenderedFrameMap,
  EffectRuntimeGpuPreparedFrame,
} from '../../features/video/composition/effect-runtime/runtime/types';
import {
  resolveReviewAnnotationEffectBox,
  resolveReviewAnnotationEffectControls,
} from '../../features/video/review/annotation-effects/layout';
import {
  projectReviewAnnotationEffect,
  sampleReviewAnnotationEffect,
  resolveUpcomingReviewAnnotationEffectSlice,
} from '../../features/video/review/annotation-effects/timing';
import {
  reviewAnnotationEffectMatchesDocument,
  verifyReviewAnnotationEffectSnapshot,
} from '../../features/video/review/annotation-effects/validation';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffects,
  ReviewAnnotationEffectSnapshot,
} from '../../features/video/review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import { createEffectRuntimeSandboxExecutor } from '../video/effect-runtime-sandbox';

type Size = { width: number; height: number };
type Plane = ReviewAnnotationEffect['attachment'];
/** JSON-only scene capture shared by preview, normal/presentation export and probes. */
export interface ReviewAnnotationScene {
  lane: ReviewAnnotationEffects;
  snapshots: readonly ReviewAnnotationEffectSnapshot[];
  segments: readonly ReviewTimeSegment[];
  planes: Record<Plane, Size>;
}
type Definition = Awaited<ReturnType<typeof verifyReviewAnnotationEffectSnapshot>>;

/** Uses the complete main clock and SDK geometry before any sandbox or bitmap acquisition. */
export function planReviewAnnotationFrame(args: {
  snapshot: ReviewAnnotationEffectSnapshot;
  document: AnimationTemplate;
  instance: ReviewAnnotationEffect;
  segments: readonly ReviewTimeSegment[];
  time: number;
  plane: Size;
  density: Size;
  fps: number;
}) {
  const { instance, document, plane } = args;
  if (
    ![plane.width, plane.height, args.density.width, args.density.height, args.fps].every(
      (value) => Number.isFinite(value) && value > 0
    ) ||
    !Number.isFinite(args.time)
  )
    throw new Error('Annotation raster inputs are unavailable.');
  if (!instance.enabled) return null;
  if (!reviewAnnotationEffectMatchesDocument(instance, document))
    throw new Error('Annotation controls are unavailable.');
  const clock = sampleReviewAnnotationEffect(
    projectReviewAnnotationEffect(instance, args.segments),
    animationRuntimeDuration(document),
    args.time
  );
  if (!clock) return null;
  const box = resolveReviewAnnotationEffectBox(instance.transform, plane);
  const controls = resolveReviewAnnotationEffectControls(document, instance, plane);
  const sceneScale = resolveRuntimeAnimationSceneScale(document, box);
  const bounds = resolveAnimationObjectRenderBounds(document, controls, sceneScale);
  const bitmapBounds = resolveAnimationObjectBitmapBounds(document, bounds);
  const dimensions = { width: bounds.width, height: bounds.height };
  const renderDimensions = {
    width: Math.max(1, Math.ceil(box.width * bitmapBounds.width * args.density.width)),
    height: Math.max(1, Math.ceil(box.height * bitmapBounds.height * args.density.height)),
  };
  const plan: EffectRuntimeFramePlan = {
    assets: [],
    bitmapBounds,
    controls,
    dimensions,
    renderDimensions,
    ...(sceneScale ? { sceneScale } : {}),
    documentSha256: args.snapshot.sha256,
    documentSource: args.snapshot.source,
    duration: animationRuntimeDuration(document),
    effectInstanceId: instance.id,
    fps: args.fps,
    frameIndex: effectRuntimeFrameIndex(clock.time, args.fps),
    kind: 'standalone',
    progress: clock.progress,
    time: clock.time,
    snapshotId: args.snapshot.id,
    target: { kind: 'scene', clipId: instance.id },
  };
  return { instance, box, bitmapBounds, plan };
}

/** Exact declared retained bytes for admission; verification still checks actual source and resource bytes. */
export function reviewAnnotationPreparationBytes(scene: ReviewAnnotationScene) {
  if (!scene.lane.enabled) return 0;
  const ids = new Set(
    scene.lane.instances
      .filter((instance) => instance.enabled)
      .map((instance) => instance.snapshotId)
  );
  return scene.snapshots
    .filter((snapshot) => ids.has(snapshot.id))
    .reduce((sum, snapshot) => sum + snapshot.retainedByteLength, 0);
}

/** One prepared renderer owns verified bytes, sandbox and at most one admitted bitmap batch; no queue. */
export async function createReviewAnnotationRenderer(
  scene: ReviewAnnotationScene,
  deps: {
    resources: RenderResources;
    readAsset(reference: string, signal: AbortSignal): Promise<Blob | null>;
    signal: AbortSignal;
    createExecutor?: () => EffectRuntimeSandboxExecutor;
    createWarmExecutor?: (
      primary?: EffectRuntimeSandboxExecutor,
      canAdopt?: () => boolean
    ) => EffectRuntimeSandboxExecutor | undefined;
  }
) {
  const ids = scene.lane.enabled
    ? new Set(
        scene.lane.instances
          .filter((instance) => instance.enabled)
          .map((instance) => instance.snapshotId)
      )
    : new Set<string>();
  let captured: ReviewAnnotationScene | undefined = structuredClone({
    lane: {
      enabled: scene.lane.enabled,
      instances: scene.lane.instances.filter(
        (instance) => ids.has(instance.snapshotId) && instance.enabled
      ),
    },
    snapshots: scene.snapshots.filter((snapshot) => ids.has(snapshot.id)),
    segments: scene.segments,
    planes: scene.planes,
  });
  const definitions = new Map<string, Definition>();
  const reservations: { release(): void }[] = [];
  const ledger = createEffectRuntimeCompositionResourceLedger();
  const gpuFrameReuse = createEffectRuntimeGpuFrameReuse();
  let executor: EffectRuntimeSandboxExecutor | undefined;
  let disposed = false;
  let active = false;
  let foregroundTime = -Infinity;
  let geometryPreview: ReviewAnnotationEffect | null = null;
  const warmLookaheadSeconds = 2;
  const maximumWarmCohort = 4;
  let preparedCohort:
    | { key: string; executor: EffectRuntimeSandboxExecutor; context: object | undefined }
    | undefined;
  const releases = new Set<() => void>();
  const warmFrameLedger = createEffectRuntimeGpuFrameLedger((bytes) =>
    deps.resources.bytes('annotation-warm-plan-resources', bytes)
  );
  type CutInputSample = {
    time: number;
    key: string;
    cohort: ReturnType<typeof describe>;
    frames?: ReadonlyMap<string, EffectRuntimeGpuPreparedFrame>;
  };
  type CutInputPreparation = {
    cut: object;
    mapRevision: number;
    context: object;
    signal: AbortSignal;
    rasters: readonly object[];
    samples: readonly CutInputSample[];
    attempts: number;
    retry: boolean;
  };
  let cutInputs: CutInputPreparation | undefined;
  let warm:
    | {
        controller: AbortController;
        executor: EffectRuntimeSandboxExecutor;
        closed: boolean;
        start?: number;
        cutSample?: CutInputSample;
        frames: ReadonlyMap<string, EffectRuntimeGpuPreparedFrame> | undefined;
      }
    | undefined;
  let attempted:
    | {
        key: string;
        context: object;
        signal: AbortSignal;
        inputs: readonly object[];
        instances: readonly ReviewAnnotationEffect[];
        fps: number;
        start: number;
      }
    | undefined;
  let warmClock:
    | {
        time: number;
        context: object;
        signal: AbortSignal;
        inputs: readonly object[];
        instances: readonly ReviewAnnotationEffect[];
        fps: number;
      }
    | undefined;
  const disposeCutSamples = (samples: readonly CutInputSample[]) => {
    for (const { frames } of samples)
      if (frames) for (const frame of frames.values()) frame.dispose();
  };
  const clearCutInputs = () => {
    const inputs = cutInputs;
    cutInputs = undefined;
    if (!inputs) return;
    inputs.signal.removeEventListener('abort', clearCutInputs);
    if (warm && warm.start === undefined) cancelWarm();
    disposeCutSamples(inputs.samples);
  };
  const cancelWarm = (resetAttempt = false, options?: { preserveCutInputs?: boolean }) => {
    if (resetAttempt) {
      attempted = undefined;
      foregroundTime = -Infinity;
      warmClock = undefined;
      if (options?.preserveCutInputs) {
        if (warm && warm.start === undefined) return;
      } else clearCutInputs();
    }
    const flight = warm;
    warm = undefined;
    if (!flight) return;
    flight.controller.abort();
    if (flight.frames) for (const frame of flight.frames.values()) frame.dispose();
    flight.frames = undefined;
    if (!flight.closed) {
      flight.closed = true;
      flight.executor.dispose();
    }
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    gpuFrameReuse.dispose();
    cancelWarm(true);
    executor?.dispose();
    executor = undefined;
    for (const release of releases) release();
    for (const reservation of reservations.splice(0)) reservation.release();
    definitions.clear();
    captured = undefined;
  };
  try {
    deps.signal.throwIfAborted();
    const bytes = reviewAnnotationPreparationBytes(captured);
    if (bytes) reservations.push(deps.resources.bytes('annotation-immutable-sources', bytes));
    for (const id of ids) {
      const snapshot = captured.snapshots.find((entry) => entry.id === id);
      if (!snapshot) throw new Error('Annotation snapshot is unavailable.');
      const definition = await verifyReviewAnnotationEffectSnapshot(
        snapshot,
        async (reference, signal) => (await deps.readAsset(reference, signal)) ?? undefined,
        deps.signal
      );
      deps.signal.throwIfAborted();
      definitions.set(id, definition);
    }
  } catch (error) {
    dispose();
    throw error;
  }
  const describe = (
    time: number,
    density: Record<Plane, Size>,
    fps: number,
    instances?: readonly ReviewAnnotationEffect[]
  ) => {
    if (disposed || !captured) throw new Error('Annotation renderer is disposed.');
    const current = captured;
    if (!current.lane.enabled) return [];
    return [...(instances ?? current.lane.instances)]
      .sort((a, b) => a.order - b.order)
      .flatMap((instance) => {
        if (!instance.enabled) return [];
        const definition = definitions.get(instance.snapshotId);
        if (!definition) throw new Error('Annotation snapshot is unavailable.');
        const planned = planReviewAnnotationFrame({
          snapshot: definition.snapshot,
          document: definition.document,
          instance,
          segments: current.segments,
          time,
          plane: current.planes[instance.attachment],
          density: density[instance.attachment],
          fps,
        });
        if (!planned) return [];
        const frozen = geometryPreview?.id === instance.id ? geometryPreview : null;
        const renderDimensions = frozen
          ? {
              width: Math.max(
                1,
                Math.ceil(
                  frozen.transform.width *
                    current.planes[instance.attachment].width *
                    planned.bitmapBounds.width *
                    density[instance.attachment].width
                )
              ),
              height: Math.max(
                1,
                Math.ceil(
                  frozen.transform.height *
                    current.planes[instance.attachment].height *
                    planned.bitmapBounds.height *
                    density[instance.attachment].height
                )
              ),
            }
          : planned.plan.renderDimensions;
        return [
          { ...planned, plan: { ...planned.plan, renderDimensions, assets: definition.assets } },
        ];
      });
  };
  const documentsFor = (entries: ReturnType<typeof describe>) =>
    new Map(
      entries.map((entry) => {
        const definition = definitions.get(entry.instance.snapshotId);
        if (!definition) throw new Error('Annotation snapshot is unavailable.');
        return [
          entry.instance.id,
          {
            source: definition.snapshot.source,
            sha256: definition.snapshot.sha256,
            document: definition.document,
          },
        ];
      })
    );
  const cohortKey = (entries: ReturnType<typeof describe>) =>
    JSON.stringify(
      [...entries]
        .sort((a, b) => a.instance.id.localeCompare(b.instance.id))
        .map((entry) => [
          entry.instance.id,
          entry.plan.documentSha256,
          entry.plan.controls,
          entry.plan.dimensions,
          entry.plan.renderDimensions,
          entry.plan.bitmapBounds,
          entry.plan.sceneScale ? [entry.plan.sceneScale.x, entry.plan.sceneScale.y] : null,
          entry.instance.attachment,
        ])
    );
  const sampleKey = (entries: ReturnType<typeof describe>) =>
    JSON.stringify([
      cohortKey(entries),
      entries.map(({ plan }) => [
        plan.snapshotId,
        plan.time,
        plan.progress,
        plan.frameIndex,
        plan.fps,
      ]),
    ]);
  const warmCohort = (
    args: {
      instances?: readonly ReviewAnnotationEffect[];
      densityAt(time: number): Record<Plane, Size>;
      fps: number;
    },
    entry: ReturnType<typeof describe>[number],
    time: number
  ) => [
    entry,
    ...describe(time, args.densityAt(time), args.fps, args.instances)
      .filter((candidate) => candidate.instance.id !== entry.instance.id)
      .slice(0, maximumWarmCohort - 1),
  ];
  type WarmGpuPreparation = {
    time: number;
    fps: number;
    context: object;
    inputs?: readonly object[];
    signal: AbortSignal;
    instances?: readonly ReviewAnnotationEffect[];
    cutInputs?: {
      cut: object;
      mapRevision: number;
      times: readonly number[];
      rasters?: readonly { identity: object; densityAt(time: number): Record<Plane, Size> }[];
    };
    densityAt(time: number): Record<Plane, Size>;
    prepare(
      entry: ReturnType<typeof describe>[number] & { source: GpuPreviewLayer['source'] },
      time: number
    ): Promise<void> | void;
  };
  const matchesWarmInput = (
    args: WarmGpuPreparation,
    instances: readonly ReviewAnnotationEffect[]
  ) =>
    Boolean(
      attempted &&
      attempted.context === args.context &&
      attempted.signal === args.signal &&
      attempted.instances === instances &&
      attempted.fps === args.fps &&
      attempted.inputs.length === (args.inputs?.length ?? 0) &&
      attempted.inputs.every((value, index) => value === args.inputs?.[index])
    );
  const runWarmPreparation = async (
    args: WarmGpuPreparation,
    flight: NonNullable<typeof warm>,
    entry: ReturnType<typeof describe>[number],
    time: number
  ) => {
    const cancel = () => {
      if (warm === flight) cancelWarm();
    };
    args.signal.addEventListener('abort', cancel, { once: true });
    try {
      const cohort =
        flight.executor.maximumWarmFrames === maximumWarmCohort
          ? warmCohort(args, entry, time)
          : [entry];
      const frames = await prepareEffectRuntimeGpuFramePlans({
        executor: flight.executor,
        plans: cohort.map((candidate) => candidate.plan),
        documents: documentsFor(cohort),
        ledger: warmFrameLedger,
        signal: flight.controller.signal,
      });
      flight.frames = frames;
      flight.controller.signal.throwIfAborted();
      if (warm !== flight) return;
      const compilation = Promise.all(
        cohort.map((candidate) => {
          const frame = frames.get(candidate.instance.id);
          if (!frame) throw new Error('Annotation warm frame is unavailable.');
          return Promise.resolve(args.prepare({ ...candidate, source: frame.source }, time)).catch(
            () => undefined
          );
        })
      );
      // preparePipelines captures descriptors synchronously; no bitmap stays borrowed while it compiles.
      for (const prepared of frames.values()) prepared.dispose();
      flight.frames = undefined;
      await compilation;
    } catch {
      // Advisory execution does not change the foreground session or its failure policy.
    } finally {
      if (flight.frames) for (const prepared of flight.frames.values()) prepared.dispose();
      flight.frames = undefined;
      if (!flight.closed) {
        flight.closed = true;
        flight.executor.dispose();
      }
      args.signal.removeEventListener('abort', cancel);
      if (warm === flight) warm = undefined;
    }
  };
  const prepareCutInputs = async (
    inputs: CutInputPreparation,
    flight: NonNullable<typeof warm>
  ) => {
    const scheduled = inputs.samples;
    try {
      for (const sample of scheduled) {
        flight.controller.signal.throwIfAborted();
        const { cohort } = sample;
        if (
          !inputs.samples.includes(sample) ||
          sample.frames ||
          cohort.length > (flight.executor.maximumWarmFrames ?? 1)
        )
          continue;
        flight.cutSample = sample;
        const frames = await prepareEffectRuntimeGpuFramePlans({
          executor: flight.executor,
          plans: cohort.map((entry) => entry.plan),
          documents: documentsFor(cohort),
          ledger: warmFrameLedger,
          signal: flight.controller.signal,
        });
        if (
          cutInputs === inputs &&
          inputs.samples.includes(sample) &&
          !flight.controller.signal.aborted
        ) {
          sample.frames = frames;
        } else {
          for (const frame of frames.values()) frame.dispose();
        }
      }
    } catch (error) {
      // One early standby loss can be retried without changing foreground admission.
      inputs.retry =
        inputs.attempts === 1 &&
        !flight.controller.signal.aborted &&
        error instanceof EffectRuntimeFrameError &&
        (error.code === 'crashed' || error.code === 'stale');
    } finally {
      if (warm === flight) {
        if (inputs.samples.some((sample) => !scheduled.includes(sample))) {
          inputs.attempts = 0;
          inputs.retry = false;
        }
        cancelWarm();
      }
    }
  };
  const replaceCutSamples = (inputs: CutInputPreparation, samples: readonly CutInputSample[]) => {
    const previous = inputs.samples;
    const retained = samples.map(
      (sample) =>
        previous.find(({ time, key }) => time === sample.time && key === sample.key) ?? sample
    );
    inputs.samples = retained;
    if (warm?.cutSample && !retained.includes(warm.cutSample)) {
      cancelWarm();
      inputs.attempts = 0;
      inputs.retry = false;
    }
    if (
      (!warm || warm.start !== undefined) &&
      retained.some((sample) => !previous.includes(sample))
    ) {
      inputs.attempts = 0;
      inputs.retry = false;
    }
    disposeCutSamples(previous.filter((sample) => !retained.includes(sample)));
  };
  const reconcileCutInputs = (
    args: WarmGpuPreparation,
    demand: NonNullable<WarmGpuPreparation['cutInputs']>,
    sameWarmScope: boolean
  ): CutInputPreparation => {
    const previous = cutInputs;
    const sameCut =
      previous &&
      previous.cut === demand.cut &&
      previous.mapRevision === demand.mapRevision &&
      previous.context === args.context &&
      previous.signal === args.signal;
    const rasters = demand.rasters?.map(({ identity }) => identity) ?? [];
    if (
      sameCut &&
      sameWarmScope &&
      previous.rasters.length === rasters.length &&
      previous.rasters.every((value, index) => value === rasters[index])
    )
      return previous;
    const sampling = demand.rasters ?? [{ densityAt: args.densityAt }];
    const planned = sampling.flatMap(({ densityAt }) =>
      demand.times.flatMap((time) => {
        const cohort = describe(time, densityAt(time), args.fps, args.instances);
        return cohort.length && cohort.length <= maximumWarmCohort
          ? [{ time, key: sampleKey(cohort), cohort }]
          : [];
      })
    );
    const samples = planned.filter(
      ({ time, key }, index) =>
        planned.findIndex((sample) => sample.time === time && sample.key === key) === index
    );
    if (sameCut) {
      // The admitted raster set can change while an exact sample is still needed.
      replaceCutSamples(previous, samples);
      previous.rasters = rasters;
      return previous;
    }
    clearCutInputs();
    cutInputs = {
      cut: demand.cut,
      mapRevision: demand.mapRevision,
      context: args.context,
      signal: args.signal,
      rasters,
      samples,
      attempts: 0,
      retry: false,
    };
    args.signal.addEventListener('abort', clearCutInputs, { once: true });
    return cutInputs;
  };
  const warmCutInputs = (
    args: WarmGpuPreparation,
    demand: NonNullable<WarmGpuPreparation['cutInputs']>,
    sameWarmScope: boolean
  ): boolean => {
    const inputs = reconcileCutInputs(args, demand, sameWarmScope);
    if (!inputs.samples.some((sample) => !sample.frames)) return false;
    if (warm && warm.start === undefined) return true;
    if (inputs.attempts && !inputs.retry) return false;
    if (inputs.retry) {
      const deadline = args.time + 2 / args.fps;
      if (!inputs.samples.some(({ time, frames }) => time >= deadline && !frames)) return false;
    }
    cancelWarm();
    inputs.attempts++;
    inputs.retry = false;
    const isolated = deps.createWarmExecutor?.(executor, () => false);
    if (!isolated?.prepareGpuFrame) {
      isolated?.dispose();
      return false;
    }
    const flight = {
      controller: new AbortController(),
      executor: isolated,
      closed: false,
      frames: undefined,
    };
    warm = flight;
    void prepareCutInputs(inputs, flight);
    return true;
  };
  let gpuLedger: ReturnType<typeof createEffectRuntimeGpuFrameLedger> | undefined;
  const owner = {
    cancelWarm,
    warmUpcomingGpu(args: WarmGpuPreparation): void {
      try {
        if (
          disposed ||
          !captured ||
          !captured.lane.enabled ||
          !deps.createWarmExecutor ||
          args.signal.aborted ||
          !Number.isFinite(args.time)
        )
          return;
        const instances = args.instances ?? captured.lane.instances;
        const sameWarmScope = Boolean(
          warmClock &&
          warmClock.context === args.context &&
          warmClock.signal === args.signal &&
          warmClock.instances === instances &&
          warmClock.fps === args.fps &&
          warmClock.inputs.length === (args.inputs?.length ?? 0) &&
          warmClock.inputs.every((value, index) => value === args.inputs?.[index])
        );
        if (sameWarmScope && warmClock && args.time < warmClock.time) return;
        warmClock = {
          time: args.time,
          context: args.context,
          signal: args.signal,
          inputs: args.inputs ?? [],
          instances,
          fps: args.fps,
        };
        if (args.cutInputs) {
          if (warmCutInputs(args, args.cutInputs, sameWarmScope)) return;
        } else clearCutInputs();
        const unchanged = matchesWarmInput(args, instances);
        if (
          unchanged &&
          attempted &&
          args.time < attempted.start &&
          attempted.start <= args.time + warmLookaheadSeconds
        )
          return;
        const next = resolveUpcomingReviewAnnotationEffectSlice(
          instances,
          captured.segments,
          args.time,
          warmLookaheadSeconds
        );
        if (!next || !(args.fps > 0) || !Number.isFinite(args.fps)) {
          cancelWarm();
          return;
        }
        // The first positive presentation tick avoids an exactly-zero authored reveal without scanning frames.
        const first = Math.ceil(next.start * args.fps) / args.fps;
        const time = first + 1 / args.fps < next.end ? first + 1 / args.fps : first;
        if (time >= next.end) return;
        const entry = describe(time, args.densityAt(time), args.fps, [next.instance])[0];
        if (!entry) return;
        const plan = entry.plan;
        const key = JSON.stringify([
          plan.documentSha256,
          plan.snapshotId,
          plan.effectInstanceId,
          plan.controls,
          plan.dimensions,
          plan.renderDimensions,
          plan.bitmapBounds,
          plan.sceneScale ? [plan.sceneScale.x, plan.sceneScale.y] : null,
          plan.time,
          plan.progress,
          plan.fps,
          entry.instance.attachment,
        ]);
        if (unchanged && attempted?.key === key) return;
        cancelWarm();
        attempted = {
          key,
          context: args.context,
          signal: args.signal,
          inputs: args.inputs ?? [],
          instances,
          fps: args.fps,
          start: next.start,
        };
        if (
          executor &&
          preparedCohort?.executor === executor &&
          preparedCohort.context === executor.gpuFrameReuseContext &&
          preparedCohort.key === cohortKey(warmCohort(args, entry, time))
        )
          return;
        const attempt = attempted;
        const isolated = deps.createWarmExecutor(
          executor,
          () => !disposed && attempted === attempt && foregroundTime >= next.start
        );
        if (!isolated?.prepareGpuFrame) {
          if (!isolated) attempted = undefined;
          isolated?.dispose();
          return;
        }
        const flight: NonNullable<typeof warm> = {
          controller: new AbortController(),
          executor: isolated,
          closed: false,
          start: next.start,
          frames: undefined,
        };
        warm = flight;
        void runWarmPreparation(args, flight, entry, time);
      } catch {
        cancelWarm();
      }
    },
    /** Unknown executors remain serial until their explicit capability is available. */
    get maximumInFlight(): 1 | 2 {
      return executor?.prepareGpuFrame && executor.maximumGpuFramesInFlight === 2 ? 2 : 1;
    },
    describe,
    createFrameScope: ledger.createFrameScope,
    /** Freeze only texture sampling density during a complete geometry gesture, never image placement. */
    setGeometryPreview(instance: ReviewAnnotationEffect | null) {
      geometryPreview = instance;
    },
    counters: ledger.snapshot,
    dispose,
    async prepareGpu(
      time: number,
      density: Record<Plane, Size>,
      fps: number,
      signal: AbortSignal,
      instances?: readonly ReviewAnnotationEffect[],
      options?: { advanceClock?: boolean }
    ) {
      signal.throwIfAborted();
      const advanceClock = options?.advanceClock !== false;
      if (advanceClock && Number.isFinite(time) && time > foregroundTime) foregroundTime = time;
      const planned = describe(time, density, fps, instances);
      if (advanceClock && warm?.start !== undefined && foregroundTime >= warm.start) cancelWarm();
      executor ??= (deps.createExecutor ?? createEffectRuntimeSandboxExecutor)();
      if (!executor.prepareGpuFrame) {
        const legacy = await owner.render(time, density, fps, signal, instances);
        return {
          ...legacy,
          independent: false,
          entries: legacy.entries.map((entry) => ({ ...entry, source: entry.bitmap })),
        };
      }
      gpuLedger ??= createEffectRuntimeGpuFrameLedger(
        (bytes) => deps.resources.bytes('annotation-gpu-plan-resources', bytes),
        owner.maximumInFlight
      );
      if (!planned.length) {
        let released = false;
        const release = () => {
          released = true;
        };
        return {
          independent: true,
          entries: [],
          release,
          retain() {
            if (released || disposed) throw new Error('Annotation GPU batch is released.');
            return { release() {} };
          },
        };
      }
      const candidates = cutInputs?.samples.filter(
        (sample) => sample.time === time && sample.frames
      );
      const key = candidates?.length ? sampleKey(planned) : undefined;
      const sample = candidates?.find((candidate) => candidate.key === key);
      let frames: ReadonlyMap<string, EffectRuntimeGpuPreparedFrame>;
      if (sample?.frames) {
        frames = new Map(
          [...sample.frames].map(([id, frame]) => {
            const lease = frame.retain();
            return [id, { ...frame, ...createEffectRuntimeGpuFrameLifetime(lease.release) }];
          })
        );
      } else {
        frames = await gpuFrameReuse.prepare({
          executor,
          plans: planned.map((entry) => entry.plan),
          documents: documentsFor(planned),
          ledger: gpuLedger,
          signal,
        });
        preparedCohort = {
          key: cohortKey(planned),
          executor,
          context: executor.gpuFrameReuseContext,
        };
      }
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        releases.delete(release);
        for (const frame of frames.values()) frame.dispose();
      };
      releases.add(release);
      try {
        signal.throwIfAborted();
        if (disposed) throw new Error('Annotation renderer is disposed.');
        return {
          independent: true,
          entries: planned.map((entry) => {
            const frame = frames.get(entry.instance.id);
            if (!frame) throw new Error('Annotation GPU frame is unavailable.');
            return {
              ...entry,
              source: frame.source,
              ...(frame.rasterCache ? { rasterCache: frame.rasterCache } : {}),
            };
          }),
          release,
          retain() {
            if (released || disposed) throw new Error('Annotation GPU batch is released.');
            const borrows = [...frames.values()].map((frame) => frame.retain());
            return {
              release() {
                for (const borrow of borrows.splice(0)) borrow.release();
              },
            };
          },
        };
      } catch (error) {
        release();
        throw error;
      }
    },
    /** A consumer can borrow a batch through its GPU fence; disposal waits for those borrows. */
    async render(
      time: number,
      density: Record<Plane, Size>,
      fps: number,
      signal: AbortSignal,
      instances?: readonly ReviewAnnotationEffect[],
      resourceScope = ledger.createFrameScope()
    ) {
      signal.throwIfAborted();
      if (active) throw new Error('Annotation bitmap batch is already admitted.');
      const planned = describe(time, density, fps, instances);
      active = true;
      const frameReservations: { release(): void }[] = [];
      let frames: EffectRuntimeRenderedFrameMap | undefined;
      let released = false;
      let releaseRequested = false;
      let borrowers = 0;
      const releaseWhenReady = () => {
        if (released || !releaseRequested || borrowers > 0) return;
        released = true;
        if (frames) for (const frame of frames.values()) closeEffectRuntimeBitmap(frame.bitmap);
        for (const reservation of frameReservations.splice(0)) reservation.release();
        releases.delete(release);
        active = false;
      };
      const release = () => {
        releaseRequested = true;
        releaseWhenReady();
      };
      const retain = () => {
        if (releaseRequested || disposed) throw new Error('Annotation bitmap batch is released.');
        borrowers += 1;
        let returned = false;
        return {
          release() {
            if (returned) return;
            returned = true;
            borrowers -= 1;
            releaseWhenReady();
          },
        };
      };
      // A cancelled frame releases its late output; the prepared owner retains the sandbox.
      releases.add(release);
      try {
        for (const { plan } of planned)
          frameReservations.push(
            deps.resources.bytes(
              'annotation-output-bitmap',
              plan.renderDimensions.width * plan.renderDimensions.height * 4
            )
          );
        if (planned.length) {
          executor ??= (deps.createExecutor ?? createEffectRuntimeSandboxExecutor)();
          frames = await renderEffectRuntimeFramePlans({
            executor,
            plans: planned.map(({ plan }) => plan),
            inputMaterializer: {
              materializeTargetSource: async () => {
                throw new Error('Standalone annotation expected.');
              },
              materializeTransitionInputs: async () => {
                throw new Error('Standalone annotation expected.');
              },
            },
            resourceScope,
            signal,
          });
          if (released) {
            for (const frame of frames.values()) closeEffectRuntimeBitmap(frame.bitmap);
            frames = undefined;
          }
        }
        signal.throwIfAborted();
        if (disposed) throw new Error('Annotation renderer is disposed.');
        return {
          entries: planned.map((entry) => {
            const frame = frames?.get(entry.instance.id);
            if (!frame) throw new Error('Annotation bitmap is unavailable.');
            if (
              frame.width !== entry.plan.renderDimensions.width ||
              frame.height !== entry.plan.renderDimensions.height
            )
              throw new Error('Annotation bitmap dimensions are unavailable.');
            return { ...entry, bitmap: frame.bitmap };
          }),
          release,
          retain,
        };
      } catch (error) {
        release();
        throw error;
      }
    },
  };
  return owner;
}

/** Draws body and external handle bounds in the chosen unprojected plane; the common scene owns clipping/projection. */
export function drawReviewAnnotationFrame(
  context: Pick<
    CanvasRenderingContext2D,
    'save' | 'restore' | 'translate' | 'rotate' | 'drawImage'
  >,
  entry: {
    instance: ReviewAnnotationEffect;
    bitmap: ImageBitmap;
    bitmapBounds: { x: number; y: number; width: number; height: number };
  },
  target: { x: number; y: number; width: number; height: number }
) {
  const { transform } = entry.instance;
  const width = transform.width * target.width,
    height = transform.height * target.height;
  context.save();
  try {
    context.translate(
      target.x + transform.x * target.width + width / 2,
      target.y + transform.y * target.height + height / 2
    );
    context.rotate(transform.rotation);
    context.drawImage(
      entry.bitmap,
      (entry.bitmapBounds.x - 0.5) * width,
      (entry.bitmapBounds.y - 0.5) * height,
      entry.bitmapBounds.width * width,
      entry.bitmapBounds.height * height
    );
  } finally {
    context.restore();
  }
}
