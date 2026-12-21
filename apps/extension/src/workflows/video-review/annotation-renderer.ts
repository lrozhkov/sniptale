import { shapeFrameCoverage } from '../../features/video/composition/effect-runtime/runtime/gpu-frame-content';
import { createEffectRuntimeGpuFrameReuse } from '../../features/video/composition/effect-runtime/runtime/gpu-frame-reuse';
import type { PreviewPerformanceObserver } from '../video/preview-performance-observation';
import {
  animationRuntimeDuration,
  animationRuntimeFrameIndex,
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
import type {
  EffectRuntimeRenderCommand,
  EffectRuntimeModelUseSchedule,
  EffectRuntimeSandboxExecutor,
  EffectRuntimeWarmAdoptionGate,
} from '../../contracts/effect-runtime/types';
import { EFFECT_RUNTIME_MODEL_CACHE_ENTRIES } from '../../contracts/effect-runtime/types';
import { createEffectRuntimeRenderMessage } from '../../features/video/composition/effect-runtime/runtime/request';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import { renderEffectRuntimeFramePlans } from '../../features/video/composition/effect-runtime/runtime/driver';
import {
  closeEffectRuntimeBitmap,
  createEffectRuntimeCompositionResourceLedger,
  createEffectRuntimeGpuFrameLedger,
  createEffectRuntimeGpuFrameLifetime,
  EffectRuntimeResourceError,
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
  resolveReviewAnnotationPhaseTiming,
  sampleReviewAnnotationEffect,
  resolveUpcomingReviewAnnotationEffectSlice,
} from '../../features/video/review/annotation-effects/timing';
import {
  reviewAnnotationEffectMatchesDocument,
  verifyReviewAnnotationEffectSnapshot,
} from '../../features/video/review/annotation-effects/validation';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffectSnapshot,
} from '../../features/video/review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import { createEffectRuntimeSandboxExecutor } from '../video/effect-runtime-sandbox';
import type { ReviewFrameSampleDemand } from './cut-transition-frames';
import {
  createReviewFramePreparationScheduler,
  type ReviewFramePreparation,
} from '../video/preview-frame-preparation';
import type { ReviewGpuAnnotationInputDemand } from './gpu-preview-annotations';
import { createReviewPreviewFrameExecution } from '../video/preview-frame-execution';
import { PreviewRenderResourceError } from './preview-render-resources';
import type { ReviewAnnotationScene } from './annotation-scene';

type Size = { width: number; height: number };
type Plane = ReviewAnnotationEffect['attachment'];
type Definition = Awaited<ReturnType<typeof verifyReviewAnnotationEffectSnapshot>>;
type ReviewGpuAnnotationPlan = NonNullable<ReturnType<typeof planReviewAnnotationFrame>>;
type ReviewGpuAnnotationBatch = {
  independent: boolean;
  entries: (ReviewGpuAnnotationPlan & {
    source: GpuPreviewLayer['source'];
    rasterCache?: GpuPreviewLayer['cache'];
  })[];
  release(): void;
  retain(): { release(): void };
};

/** Exact resources of one accepted output frame, independent of its primary decode. */
export interface ReviewAnnotationGpuFrameInputs {
  readonly ready: Promise<void>;
  prepareGpu(
    time: number,
    density: Record<Plane, Size>,
    fps: number,
    signal: AbortSignal,
    instances?: readonly ReviewAnnotationEffect[],
    options?: { advanceClock?: boolean }
  ): Promise<ReviewGpuAnnotationBatch>;
  release(): Promise<void>;
}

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
  if (!reviewAnnotationEffectMatchesDocument(instance, document, args.snapshot.sha256))
    throw new Error('Annotation controls are unavailable.');
  const clock = sampleReviewAnnotationEffect(
    projectReviewAnnotationEffect(instance, args.segments),
    animationRuntimeDuration(document),
    args.time,
    resolveReviewAnnotationPhaseTiming(document, instance.phaseTempo, args.snapshot.sha256)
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
    scheduler?: ReturnType<typeof createReviewFramePreparationScheduler>;
    createWarmExecutor?: (
      primary?: EffectRuntimeSandboxExecutor,
      canAdopt?: EffectRuntimeWarmAdoptionGate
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
  const definitions = new Map<
    string,
    Definition & { coverage: ReturnType<typeof shapeFrameCoverage> }
  >();
  const reservations: { release(): void }[] = [];
  const ledger = createEffectRuntimeCompositionResourceLedger();
  const gpuFrameReuse = createEffectRuntimeGpuFrameReuse();
  let executor: EffectRuntimeSandboxExecutor | undefined;
  let disposed = false;
  let active = false;
  let foregroundTime = -Infinity;
  let geometryPreview: ReviewAnnotationEffect | null = null;
  const scheduler =
    deps.scheduler ?? createReviewFramePreparationScheduler((dispatch) => dispatch());
  let dispatchScope = {};
  const warmLookaheadSeconds = 2;
  // Model construction can compete with current-frame preparation. During Play,
  // leave a longer lead than raster preparation without starting distant models.
  const liveModelLookaheadSeconds = 4;
  const maximumWarmCohort = 4;
  let preparedCohort:
    | { key: string; executor: EffectRuntimeSandboxExecutor; context: object | undefined }
    | undefined;
  const releases = new Set<() => void>();
  const warmFrameLedger = createEffectRuntimeGpuFrameLedger((bytes) =>
    deps.resources.bytes('annotation-warm-plan-resources', bytes)
  );
  type CutFrames = ReadonlyMap<string, EffectRuntimeGpuPreparedFrame>;
  type RequiredCutSample = {
    controller: AbortController;
    work: Promise<CutFrames | undefined>;
    readers: number;
  };
  type CutInputSample = Omit<ReviewFrameSampleDemand, 'firstUse'> & {
    firstUse: number;
    key: string;
    cohort: ReturnType<typeof describe>;
    frames?: CutFrames;
    required?: RequiredCutSample;
    retentionRefused?: boolean;
    commands?: readonly EffectRuntimeRenderCommand[];
    commandTask?: Promise<void>;
  };
  type CutInputPreparation = {
    cut: object;
    mapRevision: number;
    context: object;
    signal: AbortSignal;
    rasters: readonly object[];
    demands: readonly ReviewFrameSampleDemand[];
    samples: readonly CutInputSample[];
    attemptedSamples: Set<CutInputSample>;
    observedTime: number;
    attempts: number;
    retry: boolean;
  };
  let cutInputs: CutInputPreparation | undefined;
  type WarmFlight = {
    controller: AbortController;
    executor: EffectRuntimeSandboxExecutor;
    closed: boolean;
    start?: number;
    cutSample?: CutInputSample;
    residentOnly?: true;
    work?: Promise<void>;
    frames: ReadonlyMap<string, EffectRuntimeGpuPreparedFrame> | undefined;
  };
  let warm: WarmFlight | undefined;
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
        playback: boolean;
      }
    | undefined;
  const disposeCutSamples = (samples: readonly CutInputSample[]) => {
    for (const { frames, required } of samples) {
      required?.controller.abort();
      if (frames) for (const frame of frames.values()) frame.dispose();
    }
  };
  const clearCutInputs = () => {
    const inputs = cutInputs;
    cutInputs = undefined;
    if (!inputs) return;
    inputs.signal.removeEventListener('abort', clearCutInputs);
    if (warm && warm.start === undefined) cancelWarm();
    disposeCutSamples(inputs.samples);
  };
  const resetWarmSchedule = () => {
    const previous = dispatchScope;
    dispatchScope = {};
    scheduler.replaceQueued(previous, []);
  };
  const cancelWarm = (resetAttempt = false, options?: { preserveCutInputs?: boolean }) => {
    if (resetAttempt) {
      const preserve = options?.preserveCutInputs && warm && warm.start === undefined;
      if (preserve) {
        if (cutInputs && warmClock)
          scheduler.replaceQueued(dispatchScope, exactWarmJobs(cutInputs, warmClock.fps));
      } else resetWarmSchedule();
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
      definitions.set(id, { ...definition, coverage: shapeFrameCoverage(definition.document) });
    }
  } catch (error) {
    dispose();
    throw error;
  }
  const planEntries = (
    purpose: 'model' | 'raster',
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
        if (
          purpose === 'raster' &&
          definition.coverage &&
          !definition.coverage(
            animationRuntimeFrameIndex(definition.document.animation, planned.plan.time)
          )
        )
          return [];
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
  const describe = (
    time: number,
    density: Record<Plane, Size>,
    fps: number,
    instances?: readonly ReviewAnnotationEffect[]
  ) => planEntries('raster', time, density, fps, instances);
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
  const cutSampleAt = (time: number, planned: ReturnType<typeof describe>) => {
    const candidates = cutInputs?.samples.filter((sample) => sample.time === time);
    if (!candidates?.length) return;
    const key = sampleKey(planned);
    return candidates.find((candidate) => candidate.key === key);
  };
  const gpuBatch = (
    planned: ReturnType<typeof describe>,
    frames: ReadonlyMap<string, EffectRuntimeGpuPreparedFrame>,
    signal?: AbortSignal
  ) => {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      releases.delete(release);
      for (const frame of frames.values()) frame.dispose();
    };
    releases.add(release);
    try {
      signal?.throwIfAborted();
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
  };
  const borrowCutBatch = (
    planned: ReturnType<typeof describe>,
    frames: ReadonlyMap<string, EffectRuntimeGpuPreparedFrame>
  ) =>
    gpuBatch(
      planned,
      new Map(
        [...frames].map(([id, frame]) => {
          const lease = frame.retain();
          return [id, { ...frame, ...createEffectRuntimeGpuFrameLifetime(lease.release) }];
        })
      )
    );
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
    preparationSignal?: AbortSignal;
    playback?: boolean;
    performanceObserver?: PreviewPerformanceObserver;
    modelSamples?: readonly ReviewFrameSampleDemand[];
    instances?: readonly ReviewAnnotationEffect[];
    cutInputs?: {
      cut: object;
      mapRevision: number;
      samples: readonly ReviewFrameSampleDemand[];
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
    flight: WarmFlight,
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
      // The GPU owner captures descriptors synchronously; compilation needs no live sandbox inputs.
      for (const candidate of cohort) {
        const frame = frames.get(candidate.instance.id);
        if (!frame) throw new Error('Annotation warm frame is unavailable.');
        void Promise.resolve(args.prepare({ ...candidate, source: frame.source }, time)).catch(
          () => undefined
        );
      }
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
  const retainCutFrames = (
    inputs: CutInputPreparation,
    sample: CutInputSample,
    frames: CutFrames,
    signal: AbortSignal
  ) => {
    if (
      cutInputs === inputs &&
      inputs.samples.includes(sample) &&
      !signal.aborted &&
      !sample.frames
    ) {
      sample.frames = frames;
      return true;
    }
    return false;
  };
  const startRequiredCutSample = (
    inputs: CutInputPreparation,
    sample: CutInputSample,
    primary: EffectRuntimeSandboxExecutor,
    requiredLedger: ReturnType<typeof createEffectRuntimeGpuFrameLedger>
  ): RequiredCutSample => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, inputs.signal]);
    const total = createEffectRuntimeGpuFrameLedger();
    const limit = total.createFrameScope();
    const standby = warmFrameLedger.createFrameScope();
    const required = requiredLedger.createFrameScope();
    const reserve = (rasters: readonly ImageBitmap[]) => {
      if (!sample.retentionRefused) {
        try {
          return standby.reserve(rasters);
        } catch (error) {
          if (
            !(
              error instanceof EffectRuntimeResourceError ||
              error instanceof PreviewRenderResourceError
            )
          )
            throw error;
          sample.retentionRefused = true;
        }
      }
      return required.reserve(rasters);
    };
    const work = prepareEffectRuntimeGpuFramePlans({
      executor: primary,
      plans: sample.cohort.map(({ plan }) => plan),
      documents: documentsFor(sample.cohort),
      ledger: {
        ...total,
        createFrameScope: () => ({
          reserve(rasters) {
            const allowance = limit.reserve(rasters);
            try {
              const ownership = reserve(rasters);
              return {
                release() {
                  allowance.release();
                  ownership.release();
                },
              };
            } catch (error) {
              allowance.release();
              throw error;
            }
          },
        }),
      },
      signal,
    }).then(
      (frames) => {
        if (!sample.retentionRefused) retainCutFrames(inputs, sample, frames, signal);
        return frames;
      },
      (error: unknown) => {
        if (!signal.aborted) throw error;
        return undefined;
      }
    );
    const flight = { controller, work, readers: 0 };
    sample.required = flight;
    return flight;
  };
  const requireCutSample = async (
    inputs: CutInputPreparation,
    sample: CutInputSample,
    primary: EffectRuntimeSandboxExecutor,
    requiredLedger: ReturnType<typeof createEffectRuntimeGpuFrameLedger>,
    planned: ReturnType<typeof describe>,
    signal: AbortSignal
  ) => {
    const flight =
      sample.required ?? startRequiredCutSample(inputs, sample, primary, requiredLedger);
    flight.readers++;
    let frames: CutFrames | undefined;
    try {
      frames = await flight.work;
      signal.throwIfAborted();
      if (frames && inputs === cutInputs && inputs.samples.includes(sample))
        return borrowCutBatch(planned, frames);
    } finally {
      if (--flight.readers === 0) {
        delete sample.required;
        if (frames && frames !== sample.frames)
          for (const frame of frames.values()) frame.dispose();
      }
    }
  };
  const prepareCutInput = async (
    inputs: CutInputPreparation,
    flight: WarmFlight,
    sample: CutInputSample,
    isPending: (sample: CutInputSample) => boolean
  ) => {
    inputs.attemptedSamples.add(sample);
    flight.cutSample = sample;
    try {
      flight.controller.signal.throwIfAborted();
      const { cohort } = sample;
      if (cohort.length <= (flight.executor.maximumWarmFrames ?? 1)) {
        const frames = await prepareEffectRuntimeGpuFramePlans({
          executor: flight.executor,
          plans: cohort.map((entry) => entry.plan),
          documents: documentsFor(cohort),
          ledger: warmFrameLedger,
          signal: flight.controller.signal,
        });
        if (!retainCutFrames(inputs, sample, frames, flight.controller.signal))
          for (const frame of frames.values()) frame.dispose();
      }
    } catch (error) {
      // One early standby loss can be retried without changing foreground admission.
      inputs.retry =
        inputs.attempts === 1 &&
        !flight.controller.signal.aborted &&
        error instanceof EffectRuntimeFrameError &&
        (error.code === 'crashed' || error.code === 'stale');
      if (inputs.retry) inputs.attemptedSamples.delete(sample);
      if (warm === flight) cancelWarm();
    } finally {
      if (warm === flight) {
        delete flight.cutSample;
        if (flight.residentOnly || !inputs.samples.some(isPending)) cancelWarm();
      }
    }
  };
  const replaceCutSamples = (inputs: CutInputPreparation, samples: readonly CutInputSample[]) => {
    const previous = inputs.samples;
    const retained = samples.map((sample) => {
      const existing = previous.find(({ time, key }) => time === sample.time && key === sample.key);
      if (!existing) return sample;
      existing.firstUse = sample.firstUse;
      return existing;
    });
    inputs.samples = retained;
    for (const sample of inputs.attemptedSamples)
      if (!retained.includes(sample)) inputs.attemptedSamples.delete(sample);
    if (warm?.cutSample && !retained.includes(warm.cutSample)) {
      cancelWarm();
      inputs.attempts = 0;
      inputs.retry = false;
      inputs.attemptedSamples.clear();
    }
    if (
      (!warm || warm.start !== undefined) &&
      retained.some((sample) => !previous.includes(sample))
    ) {
      inputs.attempts = 0;
      inputs.retry = false;
      inputs.attemptedSamples.clear();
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
    if (sameCut) previous.observedTime = Math.max(previous.observedTime, args.time);
    const rasters = demand.rasters?.map(({ identity }) => identity) ?? [];
    if (
      sameCut &&
      sameWarmScope &&
      previous.rasters.length === rasters.length &&
      previous.rasters.every((value, index) => value === rasters[index]) &&
      previous.demands.length === demand.samples.length &&
      previous.demands.every(
        ({ time, firstUse }, index) =>
          time === demand.samples[index]?.time && firstUse === demand.samples[index]?.firstUse
      )
    )
      return previous;
    const sampling = demand.rasters ?? [{ densityAt: args.densityAt }];
    const planned = sampling.flatMap(({ densityAt }) =>
      demand.samples.flatMap((sample) => {
        const cohort = describe(sample.time, densityAt(sample.time), args.fps, args.instances);
        return cohort.length && cohort.length <= maximumWarmCohort
          ? [{ ...sample, key: sampleKey(cohort), cohort }]
          : [];
      })
    );
    planned.sort((left, right) => left.firstUse - right.firstUse);
    const samples = planned.filter(
      ({ time, key }, index) =>
        planned.findIndex((sample) => sample.time === time && sample.key === key) === index
    );
    if (sameCut) {
      // The admitted raster set can change while an exact sample is still needed.
      replaceCutSamples(previous, samples);
      previous.rasters = rasters;
      previous.demands = demand.samples;
      return previous;
    }
    clearCutInputs();
    cutInputs = {
      cut: demand.cut,
      mapRevision: demand.mapRevision,
      context: args.context,
      signal: args.signal,
      rasters,
      demands: demand.samples,
      samples,
      attemptedSamples: new Set(),
      observedTime: args.time,
      attempts: 0,
      retry: false,
    };
    args.signal.addEventListener('abort', clearCutInputs, { once: true });
    return cutInputs;
  };
  type WarmJob = Omit<ReviewFramePreparation, 'scope'>;
  type ModelPreparation = {
    result?: EffectRuntimeRenderCommand;
    building?: true;
    failed?: true;
    attemptedContext?: object;
    prepared?: true;
    verificationKey: object;
    verifiedContext?: object;
    refusedVerificationContext?: object;
  };
  const modelPreparations = new WeakMap<ReviewAnnotationEffect, ModelPreparation>();
  type ModelUse = ReviewFrameSampleDemand & { instance: ReviewAnnotationEffect; end: number };
  const modelUseWindows = new WeakMap<
    readonly ReviewAnnotationEffect[],
    {
      segments: ReviewAnnotationScene['segments'];
      samples: readonly ReviewFrameSampleDemand[] | undefined;
      fps: number;
      demands: readonly ModelUse[];
      uses: EffectRuntimeModelUseSchedule['uses'];
    }
  >();
  const modelUses = (
    instances: readonly ReviewAnnotationEffect[],
    segments: ReviewAnnotationScene['segments'],
    samples: readonly ReviewFrameSampleDemand[] | undefined,
    fps: number
  ) => {
    const known = modelUseWindows.get(instances);
    if (known?.segments === segments && known.samples === samples && known.fps === fps)
      return known;
    const demands = instances.flatMap((instance): ModelUse[] => {
      if (!instance.enabled) return [];
      const projection = projectReviewAnnotationEffect(instance, segments);
      if (!(projection.duration > 0)) return [];
      const { slices } = projection;
      return [
        ...slices.map(({ start, end }) => ({ instance, time: start, firstUse: start, end })),
        ...(samples ?? [])
          .filter(({ time }) => slices.some(({ start, end }) => start <= time && time < end))
          .map((sample) => ({ ...sample, instance, end: sample.firstUse + 1 / fps })),
      ];
    });
    demands.sort((left, right) => left.firstUse - right.firstUse);
    const uses = demands.map(({ instance, firstUse, end }) => ({
      effectInstanceId: instance.id,
      start: firstUse,
      end,
    }));
    const result = { segments, samples, fps, demands, uses };
    modelUseWindows.set(instances, result);
    return result;
  };
  const modelAttemptComplete = (
    preparation: ModelPreparation,
    primary: EffectRuntimeSandboxExecutor
  ) =>
    preparation.attemptedContext === primary.modelPreparationContext &&
    (!preparation.prepared ||
      !preparation.result ||
      !primary.hasPreparedModel ||
      primary.hasPreparedModel(preparation.result));

  const modelWarmJobs = (
    args: WarmGpuPreparation,
    instances: readonly ReviewAnnotationEffect[],
    segments: ReviewAnnotationScene['segments'],
    primary: EffectRuntimeSandboxExecutor,
    interest?: AbortSignal
  ): WarmJob[] => {
    const now = Math.max(args.time, scheduler.observedTime);
    const projected = modelUses(
      instances,
      segments,
      args.modelSamples ?? args.cutInputs?.samples,
      args.fps
    );
    const windows = {
      revision: projected,
      fps: args.fps,
      uses: projected.uses,
      observedTime: () =>
        Number.isFinite(scheduler.observedTime) ? scheduler.observedTime : args.time,
    };
    primary.observeModelUses?.(windows);
    const inputs = new Map<ReviewAnnotationEffect, ReviewFrameSampleDemand>();
    const active = new Set(
      projected.demands
        .filter(({ firstUse, end }) => firstUse <= now && now < end)
        .map(({ instance }) => instance)
    );
    const capacity = Math.max(0, EFFECT_RUNTIME_MODEL_CACHE_ENTRIES - active.size);
    const lookahead = args.playback
      ? liveModelLookaheadSeconds
      : interest
        ? Infinity
        : warmLookaheadSeconds;
    for (const demand of projected.demands) {
      if (inputs.size >= capacity) break;
      if (demand.firstUse <= now || active.has(demand.instance) || inputs.has(demand.instance))
        continue;
      if (demand.firstUse > now + lookahead) break;
      inputs.set(demand.instance, demand);
    }

    return [...inputs].flatMap(([instance, { time, firstUse }]) => {
      let preparation = modelPreparations.get(instance);
      if (!preparation) {
        preparation = { verificationKey: {} };
        modelPreparations.set(instance, preparation);
      }
      const context = primary.modelPreparationContext;
      if (preparation.failed || modelAttemptComplete(preparation, primary)) return [];
      const jobs: WarmJob[] = [];
      if (
        !interest &&
        primary.verifyModelInputs &&
        preparation.verifiedContext !== context &&
        preparation.refusedVerificationContext !== context
      ) {
        jobs.push({
          key: preparation.verificationKey,
          signal: args.signal,
          firstUse,
          tryStart: () =>
            startModelPreparation(preparation, primary, instance, args, time, args.signal),
        });
      }
      if (interest) {
        const schedule: EffectRuntimeModelUseSchedule = { ...windows, firstUse };
        jobs.push({
          key: preparation,
          signal: interest,
          firstUse,
          tryStart: () =>
            startModelPreparation(preparation, primary, instance, args, time, interest, schedule),
        });
      }
      return jobs;
    });
  };

  const startModelPreparation = (
    preparation: ModelPreparation,
    primary: EffectRuntimeSandboxExecutor,
    instance: ReviewAnnotationEffect,
    args: WarmGpuPreparation,
    time: number,
    interest: AbortSignal,
    schedule?: EffectRuntimeModelUseSchedule
  ): ReturnType<WarmJob['tryStart']> => {
    const verifyOnly = schedule === undefined;
    const context = primary.modelPreparationContext;
    if (
      !context ||
      primary !== executor ||
      preparation.failed ||
      modelAttemptComplete(preparation, primary)
    )
      return false;
    if (verifyOnly) {
      if (
        preparation.verifiedContext === context ||
        preparation.refusedVerificationContext === context
      )
        return false;
    }
    if (!preparation.result) {
      if (preparation.building) return;
      // The first sample identifies the model even when no layer is visible yet.
      const entry = planEntries('model', time, args.densityAt(time), args.fps, [instance])[0];
      const definition = definitions.get(instance.snapshotId);
      if (!entry || !definition) return false;
      preparation.building = true;
      void createEffectRuntimeRenderMessage({
        plan: entry.plan,
        verifiedDocument: {
          source: definition.snapshot.source,
          sha256: definition.snapshot.sha256,
          document: definition.document,
        },
        inputFrames: {},
        requestId: crypto.randomUUID(),
        sequenceId: 0,
      })
        .then(
          (command) => {
            preparation.result = command;
          },
          () => {
            preparation.failed = true;
          }
        )
        .finally(scheduler.retry);
      return;
    }
    const signal = AbortSignal.any([args.signal, interest]);
    if (verifyOnly) {
      return primary.verifyModelInputs?.(preparation.result, signal)?.then((result) => {
        if (signal.aborted || primary.modelPreparationContext !== context) return;
        if (result.kind === 'model-inputs-verified') preparation.verifiedContext = context;
        else if (result.code !== 'stale') preparation.refusedVerificationContext = context;
      });
    }
    if (!primary.prepareModel) return;
    const finish = args.performanceObserver?.('annotationModel');
    let result: ReturnType<NonNullable<typeof primary.prepareModel>>;
    try {
      result = primary.prepareModel(preparation.result, signal, schedule);
    } catch (error) {
      finish?.(signal.aborted ? 'aborted' : 'failed');
      throw error;
    }
    if (!result) {
      finish?.('discarded');
      return;
    }
    return result.then(
      (result) => {
        const stale = signal.aborted || primary.modelPreparationContext !== context;
        finish?.(
          stale
            ? 'aborted'
            : result.kind === 'model-ready'
              ? 'completed'
              : result.kind === 'error' && result.code === 'stale'
                ? 'discarded'
                : 'failed'
        );
        if (!stale && (result.kind !== 'error' || result.code !== 'stale')) {
          preparation.attemptedContext = context;
          if (result.kind === 'model-ready') preparation.prepared = true;
          else delete preparation.prepared;
        }
      },
      (error: unknown) => {
        finish?.(signal.aborted ? 'aborted' : 'failed');
        throw error;
      }
    );
  };

  const exactWarmJobs = (inputs: CutInputPreparation, fps: number): WarmJob[] => {
    const primary = executor;
    if (primary?.borrowResidentFrameExecutor) return residentExactWarmJobs(inputs, primary);
    const { attempts, retry } = inputs;
    if (attempts && !retry && (!warm || warm.start !== undefined)) return [];
    const hasTime = (firstUse: number) =>
      firstUse > scheduler.observedTime &&
      ((!retry && inputs.attempts < 2) || firstUse >= inputs.observedTime + 2 / fps);
    const isPending = (sample: CutInputSample) =>
      !sample.frames &&
      !sample.required &&
      !inputs.attemptedSamples.has(sample) &&
      Number.isFinite(sample.firstUse) &&
      hasTime(sample.firstUse);
    const samples = inputs.samples.filter(isPending).sort((a, b) => a.firstUse - b.firstUse);
    const releaseIdleFlight = () => {
      if (
        cutInputs === inputs &&
        warm &&
        warm.start === undefined &&
        !warm.cutSample &&
        !inputs.samples.some(isPending)
      )
        cancelWarm();
    };
    releaseIdleFlight();
    return samples.map((sample) => ({
      key: sample,
      signal: inputs.signal,
      firstUse: sample.firstUse,
      rendersPixels: true,
      tryStart() {
        if (cutInputs !== inputs || !inputs.samples.includes(sample) || !isPending(sample))
          return false;
        if (warm) {
          if (warm.start !== undefined || warm.cutSample) return;
          return prepareCutInput(inputs, warm, sample, isPending);
        }
        if (inputs.attempts !== attempts || (attempts && !retry)) return false;
        if (sample !== inputs.samples.find(isPending)) return;
        const isolated = deps.createWarmExecutor?.(executor, () => false);
        if (!isolated) return;
        inputs.attempts++;
        inputs.retry = false;
        if (!isolated.prepareGpuFrame) {
          isolated.dispose();
          return false;
        }
        const flight = {
          controller: new AbortController(),
          executor: isolated,
          closed: false,
          frames: undefined,
        };
        warm = flight;
        return prepareCutInput(inputs, flight, sample, isPending);
      },
      release: releaseIdleFlight,
    }));
  };

  const residentExactWarmJobs = (
    inputs: CutInputPreparation,
    primary: EffectRuntimeSandboxExecutor
  ): WarmJob[] => {
    const pending = (sample: CutInputSample) =>
      !sample.frames &&
      !sample.required &&
      !inputs.attemptedSamples.has(sample) &&
      sample.firstUse > scheduler.observedTime;
    return inputs.samples.filter(pending).map((sample) => ({
      key: sample,
      signal: inputs.signal,
      firstUse: sample.firstUse,
      rendersPixels: true,
      tryStart(admit) {
        if (cutInputs !== inputs || !inputs.samples.includes(sample) || !pending(sample))
          return false;
        if (warm) return;
        if (!sample.commands) {
          if (!sample.commandTask) {
            const documents = documentsFor(sample.cohort);
            sample.commandTask = Promise.all(
              sample.cohort.map(({ plan }, sequenceId) => {
                const verifiedDocument = documents.get(plan.effectInstanceId);
                return createEffectRuntimeRenderMessage({
                  plan,
                  ...(verifiedDocument ? { verifiedDocument } : {}),
                  inputFrames: {},
                  requestId: crypto.randomUUID(),
                  sequenceId,
                });
              })
            )
              .then(
                (commands) => {
                  sample.commands = commands;
                },
                () => {
                  inputs.attemptedSamples.add(sample);
                }
              )
              .finally(scheduler.retry);
          }
          return;
        }
        const mayUse = () =>
          cutInputs === inputs &&
          inputs.samples.includes(sample) &&
          !inputs.signal.aborted &&
          sample.firstUse > scheduler.observedTime &&
          (admit?.() ?? true);
        const borrowed = primary.borrowResidentFrameExecutor?.(sample.commands, mayUse);
        if (!borrowed) return;
        const flight: WarmFlight = {
          controller: new AbortController(),
          executor: borrowed,
          closed: false,
          frames: undefined,
          residentOnly: true,
        };
        warm = flight;
        const work = prepareCutInput(inputs, flight, sample, pending);
        flight.work = work;
        return work;
      },
    }));
  };
  const annotationWarmJob = (
    args: WarmGpuPreparation,
    instances: readonly ReviewAnnotationEffect[],
    segments: ReviewAnnotationScene['segments']
  ): WarmJob | undefined => {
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
      segments,
      args.time,
      warmLookaheadSeconds
    );
    if (!next || !(args.fps > 0) || !Number.isFinite(args.fps)) return;
    return {
      key: next.instance,
      signal: args.signal,
      firstUse: next.start,
      rendersPixels: true,
      tryStart() {
        if (foregroundTime >= next.start) return false;
        if (warm) return;
        // Sample the first positive presentation tick so a zero-progress reveal can declare its layers.
        const first = Math.ceil(next.start * args.fps) / args.fps;
        const time = first + 1 / args.fps < next.end ? first + 1 / args.fps : first;
        if (time >= next.end) return false;
        const entry = describe(time, args.densityAt(time), args.fps, [next.instance])[0];
        if (!entry) return false;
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
        if (unchanged && attempted?.key === key) return false;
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
          return false;
        const attempt = attempted;
        const isolated = deps.createWarmExecutor?.(executor, () => {
          if (
            disposed ||
            args.signal.aborted ||
            attempted !== attempt ||
            foregroundTime >= next.end
          )
            return false;
          return foregroundTime >= next.start ? true : 'reserved';
        });
        if (!isolated?.prepareGpuFrame) {
          if (!isolated) {
            attempted = undefined;
            return;
          }
          isolated.dispose();
          return false;
        }
        const flight: WarmFlight = {
          controller: new AbortController(),
          executor: isolated,
          closed: false,
          start: next.start,
          frames: undefined,
        };
        warm = flight;
        return runWarmPreparation(args, flight, entry, time);
      },
    };
  };
  let gpuLedger: ReturnType<typeof createEffectRuntimeGpuFrameLedger> | undefined;
  const frameInputSlots = createReviewPreviewFrameExecution(2);
  const advanceForeground = (time: number) => {
    if (Number.isFinite(time) && time > foregroundTime) foregroundTime = time;
    if (warm?.start !== undefined && foregroundTime >= warm.start) cancelWarm();
  };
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
        if (
          sameWarmScope &&
          warmClock &&
          args.time < warmClock.time &&
          warmClock.playback === Boolean(args.playback)
        )
          return;
        warmClock = {
          time: args.time,
          context: args.context,
          signal: args.signal,
          inputs: args.inputs ?? [],
          instances,
          fps: args.fps,
          playback: Boolean(args.playback),
        };
        const inputs = args.cutInputs
          ? reconcileCutInputs(args, args.cutInputs, sameWarmScope)
          : undefined;
        if (!inputs) clearCutInputs();
        if (!sameWarmScope) {
          resetWarmSchedule();
          if (warm?.start !== undefined) cancelWarm();
        }
        const primary = executor;
        const prepareModels = primary?.prepareModel && primary.modelPreparationContext;
        scheduler.replaceQueued(
          dispatchScope,
          [
            ...(inputs ? exactWarmJobs(inputs, args.fps) : []),
            ...(primary && prepareModels
              ? modelWarmJobs(args, instances, captured.segments, primary, args.preparationSignal)
              : [annotationWarmJob(args, instances, captured.segments)]),
          ].filter((job) => job !== undefined)
        );
      } catch {
        cancelWarm();
      }
    },
    /** Unknown executors remain serial until their explicit capability is available. */
    get maximumInFlight(): 1 | 2 {
      return executor?.prepareGpuFrame && executor.maximumGpuFramesInFlight === 2 ? 2 : 1;
    },
    describe,
    createGpuFrameInputs(
      demands: readonly ReviewGpuAnnotationInputDemand[],
      callerSignal: AbortSignal
    ): ReviewAnnotationGpuFrameInputs | undefined {
      if (disposed || callerSignal.aborted || !captured?.lane.enabled) return;
      executor ??= (deps.createExecutor ?? createEffectRuntimeSandboxExecutor)();
      if (!executor.prepareGpuFrame) return;
      const controller = new AbortController();
      const signal = AbortSignal.any([callerSignal, controller.signal]);
      const requests = new Map<string, Promise<ReviewGpuAnnotationBatch>>();
      const retained = new Set<ReviewGpuAnnotationBatch>();
      let slot: Promise<() => void> | undefined;
      let tail = Promise.resolve();
      let retirement: Promise<void> | undefined;
      let readers = 0;
      const idle = Promise.withResolvers<void>();
      const borrowBatch = (batch: ReviewGpuAnnotationBatch) => {
        const borrow = batch.retain();
        readers++;
        let released = false;
        return {
          release() {
            if (released) return;
            released = true;
            try {
              borrow.release();
            } finally {
              if (--readers === 0 && signal.aborted) idle.resolve();
            }
          },
        };
      };
      const launch = (
        demand: ReviewGpuAnnotationInputDemand,
        planned: ReturnType<typeof describe>
      ) => {
        const key = sampleKey(planned);
        const known = requests.get(key);
        if (known) return known;
        const pending = tail.then(async () => {
          signal.throwIfAborted();
          if (planned.length) {
            slot ??= frameInputSlots.acquire(owner.maximumInFlight === 1, signal);
            await slot;
          }
          signal.throwIfAborted();
          const batch = await owner.prepareGpu(
            demand.time,
            demand.density,
            demand.fps,
            signal,
            demand.instances,
            { advanceClock: false, planned }
          );
          if (signal.aborted) {
            batch.release();
            signal.throwIfAborted();
          }
          retained.add(batch);
          return batch;
        });
        requests.set(key, pending);
        tail = pending.then(
          () => {},
          () => {}
        );
        return pending;
      };
      const release = () => {
        if (retirement) return retirement;
        controller.abort();
        releases.delete(release);
        for (const batch of retained) batch.release();
        retained.clear();
        if (readers === 0) idle.resolve();
        retirement = tail.then(async () => {
          await idle.promise;
          const releaseSlot = await slot?.catch(() => undefined);
          releaseSlot?.();
        });
        return retirement;
      };
      releases.add(release);
      const ready = Promise.allSettled(
        [...demands]
          .sort((a, b) => a.firstUse - b.firstUse)
          .map((demand) => {
            try {
              return launch(
                demand,
                describe(demand.time, demand.density, demand.fps, demand.instances)
              );
            } catch (error) {
              return Promise.reject(error);
            }
          })
      ).then(() => {});
      return {
        ready,
        async prepareGpu(time, density, fps, interest, instances, options) {
          signal.throwIfAborted();
          interest.throwIfAborted();
          if (options?.advanceClock !== false) advanceForeground(time);
          const planned = describe(time, density, fps, instances);
          const demand = {
            time,
            firstUse: time,
            density,
            fps,
            ...(instances ? { instances } : {}),
          };
          const batch = await launch(demand, planned);
          signal.throwIfAborted();
          interest.throwIfAborted();
          const entries = new Map(batch.entries.map((entry) => [entry.instance.id, entry]));
          const current = planned.map((entry) => {
            const source = entries.get(entry.instance.id);
            if (!source) throw new Error('Annotation GPU input is unavailable.');
            return { ...source, ...entry };
          });
          const borrow = borrowBatch(batch);
          return {
            ...batch,
            entries: current,
            retain: () => borrowBatch(batch),
            release: borrow.release,
          };
        },
        release,
      };
    },
    createFrameScope: ledger.createFrameScope,
    /** Freeze only texture sampling density during a complete geometry gesture, never image placement. */
    setGeometryPreview(instance: ReviewAnnotationEffect | null) {
      geometryPreview = instance;
    },
    counters: ledger.snapshot,
    dispose,
    /** A ready exact input uses retained storage and no required sandbox slot. */
    borrowReadyCutGpu(
      time: number,
      density: Record<Plane, Size>,
      fps: number,
      instances?: readonly ReviewAnnotationEffect[]
    ): ReviewGpuAnnotationBatch | undefined {
      if (disposed || !cutInputs || cutInputs.signal.aborted) return;
      const planned = describe(time, density, fps, instances);
      const sample = cutSampleAt(time, planned);
      if (sample?.frames) return borrowCutBatch(planned, sample.frames);
    },
    async prepareGpu(
      time: number,
      density: Record<Plane, Size>,
      fps: number,
      signal: AbortSignal,
      instances?: readonly ReviewAnnotationEffect[],
      options?: { advanceClock?: boolean; planned?: ReturnType<typeof describe> }
    ): Promise<ReviewGpuAnnotationBatch> {
      signal.throwIfAborted();
      if (options?.advanceClock !== false) advanceForeground(time);
      const planned = options?.planned ?? describe(time, density, fps, instances);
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
      const inputs = cutInputs;
      const sample = cutSampleAt(time, planned);
      if (sample && warm?.residentOnly && warm.cutSample === sample && warm.work) {
        // The physical raster is already in flight. Do not request the same sample a second time.
        await warm.work;
        signal.throwIfAborted();
      }
      if (sample?.frames && inputs === cutInputs && inputs?.samples.includes(sample))
        return borrowCutBatch(planned, sample.frames);
      if (sample && inputs && (sample.required || !sample.retentionRefused)) {
        const batch = await requireCutSample(inputs, sample, executor, gpuLedger, planned, signal);
        if (batch) return batch;
      }
      const frames = await gpuFrameReuse.prepare({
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
      return gpuBatch(planned, frames, signal);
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
