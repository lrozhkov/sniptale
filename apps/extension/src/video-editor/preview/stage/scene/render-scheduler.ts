import {
  createReviewPreviewPresentation,
  createReviewPresentationPaintClock,
  resolveBufferedSurfaceCapacity,
  ReviewObsoletePresentation,
} from '../../../../workflows/video/preview-presentation';
import { isPreviewFrameGpuIsolated } from '../../../../workflows/video/native-composition/source-frames';
import { createReviewFramePreparationScheduler } from '../../../../workflows/video/preview-frame-preparation';
import { arePreviewImageResourcesCurrent } from '../../../../workflows/video/native-composition/image-resources';
import type { GpuPreviewFramePresenter } from '../../../../features/video/composition/canvas/preview-presentation';
import type {
  PreviewScenePresentation,
  PreviewScenePreparedFrame,
  PreviewSceneImageResources,
} from './types';
import { resolvePreviewCompositionFrameSize } from '../../../../workflows/video/native-composition/canvas';
import { PreviewGpuSerialFallback, type renderPreviewScene } from './render-preview';
import type { VideoCompositionCameraState } from '../../../../features/video/composition/types';

export type PreviewSceneRenderJob = Parameters<typeof renderPreviewScene>[0] & {
  controller: AbortController;
  /** Continuous transport position sampled with this playback request. */
  transportTime?: number | undefined;
  transportEnd?: number | undefined;
  readAudioOutputDelay?: (() => number | undefined) | undefined;
  effectPreparationProject?: Parameters<typeof renderPreviewScene>[0]['project'] | undefined;
  /** Same frozen-time gesture permits ordered intermediate poses; hard context changes still abort. */
  transformInteraction?: { readonly clipId: string } | undefined;
  /** The mounted frontend receives the completed output; the producer receives only acquisition. */
  framePresenter?: GpuPreviewFramePresenter;
  onCameraPresented?: ((camera: VideoCompositionCameraState, time: number) => void) | undefined;
  isEffectRuntimeFrame: boolean;
  isPlaybackFrame: boolean;
  renderGeneration: number;
  /** The effect-runtime owner advances this value on retry. */
  runtimeVersion?: number;
  /** Resize invalidates geometry without changing the project identity. */
  layoutVersion?: number;
};

interface PreviewSceneRenderScheduler {
  dispose(): void;
  enqueue(job: PreviewSceneRenderJob): () => void;
}

type EffectPreparation = {
  context: NonNullable<PreviewSceneRenderJob['effectPreparation']>['context'];
  controller: AbortController;
  dimensions: string;
  ownerDocument: Document;
};

type DemandInterest = { withdrawn: boolean };
type JobResources = {
  interest: DemandInterest;
  images?: PreviewSceneImageResources;
  accepted: boolean;
  sourceInputsRetained: boolean;
  drawing: boolean;
  submitted: boolean;
  prepareAhead: boolean;
};

interface PreviewSceneRenderSchedulerOptions {
  maximumInFlight?: 1 | 2;
  canBuffer?(): boolean;
  /** Recognized GPU failure defers fallback until all admitted jobs drain. */
  retrySerial?: (error: unknown) => boolean;
  /** Undefined retains serial admission. A promise owns at most one reserved playback frame. */
  prepare?: (
    input: Parameters<typeof renderPreviewScene>[0]
  ) => Promise<PreviewScenePreparedFrame | undefined> | undefined;
  onError: (error: unknown) => void;
  onSuccess?: (
    job: PreviewSceneRenderJob,
    presentation?: PreviewScenePresentation
  ) => boolean | void;
  render: (job: Parameters<typeof renderPreviewScene>[0]) => ReturnType<typeof renderPreviewScene>;
}

/** Maps exact Native transport requests to the shared frame owner. */
export function createPreviewSceneRenderScheduler(
  args: PreviewSceneRenderSchedulerOptions
): PreviewSceneRenderScheduler {
  let disposed = false;
  let latestJob: PreviewSceneRenderJob | undefined;
  let bufferEpoch = 0;
  let buffer:
    | { epoch: number; time: number; at: number; lastSample: number; end: number; capacity: number }
    | undefined;
  const liveTime = () =>
    buffer && Math.min(buffer.end, buffer.time + Math.max(0, performance.now() - buffer.at) / 1000);
  const bufferCapacity = (job: PreviewSceneRenderJob) => {
    const raster = job.previewRasterSize ?? resolvePreviewCompositionFrameSize(job);
    return raster
      ? resolveBufferedSurfaceCapacity(raster, job.framePresenter?.maximumPendingFrames ?? 0)
      : 0;
  };
  const canBuffer = (job: PreviewSceneRenderJob) =>
    Boolean(
      job.isPlaybackFrame &&
      job.transportTime !== undefined &&
      job.sourceRuntime?.selected &&
      bufferCapacity(job) >= 2 &&
      job.previewRenderer === 'gpu' &&
      args.canBuffer?.()
    );
  let effectPreparation: EffectPreparation | null = null;
  const preparationQueue = createReviewFramePreparationScheduler(undefined, undefined, () => true);
  const resources = new WeakMap<PreviewSceneRenderJob, JobResources>();
  const resource = (job: PreviewSceneRenderJob) => {
    let existing = resources.get(job);
    if (!existing) {
      existing = {
        interest: { withdrawn: false },
        accepted: false,
        sourceInputsRetained: false,
        drawing: false,
        submitted: false,
        prepareAhead: false,
      };
      resources.set(job, existing);
    }
    return existing;
  };
  const recordImages = (job: PreviewSceneRenderJob, images: PreviewSceneImageResources) => {
    if (disposed || job.controller.signal.aborted) return;
    resource(job).images = images;
    if (latestJob && !sameRenderingContext(job, latestJob, images)) job.controller.abort();
  };
  const input = (job: PreviewSceneRenderJob) =>
    renderInput(job, (images) => recordImages(job, images));
  const prepareEffectContext = (job: PreviewSceneRenderJob) => {
    const eligible =
      !!job.effectPreparationProject &&
      job.isPlaybackFrame &&
      job.previewRenderer === 'gpu' &&
      job.previewMode !== 'cache';
    const output = eligible
      ? (job.previewRasterSize ?? resolvePreviewCompositionFrameSize(job))
      : null;
    const dimensions = JSON.stringify([
      job.project.fps,
      job.project.width,
      job.project.height,
      output?.width,
      output?.height,
      job.renderGeneration,
      job.runtimeVersion,
      job.previewRenderer,
      job.previewMode,
      job.previewCacheBypass,
    ]);
    const preparation = effectPreparation;
    if (
      !eligible ||
      !output ||
      !preparation ||
      preparation.context.project !== job.effectPreparationProject ||
      preparation.dimensions !== dimensions ||
      preparation.ownerDocument !== job.canvas.ownerDocument
    ) {
      effectPreparation?.controller.abort();
      effectPreparation = null;
    }
    if (eligible && output) {
      preparationQueue.observe(job.currentTime);
      if (!effectPreparation) {
        const controller = new AbortController();
        effectPreparation = {
          controller,
          context: {
            project: job.effectPreparationProject!,
            signal: controller.signal,
            queue: preparationQueue,
          },
          dimensions,
          ownerDocument: job.canvas.ownerDocument,
        };
      }
      job.effectPreparation = {
        context: effectPreparation.context,
        project: job.project,
        time: job.currentTime,
      };
    } else delete job.effectPreparation;
  };

  type Completed = {
    presentation: Awaited<ReturnType<typeof renderPreviewScene>>;
    transferred: boolean;
  };
  const scheduler = createReviewPreviewPresentation<
    PreviewSceneRenderJob,
    PreviewSceneRenderJob,
    PreviewScenePreparedFrame | undefined,
    Completed
  >({
    ...createReviewPresentationPaintClock(),
    requestDriven: true,
    allowImmediateCapture: (job) => job.sourceRuntime?.selected === true,
    allowPreparedPlayingFrames: true,
    maximumInFlight: () => (args.maximumInFlight === 2 ? 3 : 2),
    maximumQueuedFrames: () => buffer?.capacity,
    canBufferPlayback: () => (buffer && latestJob && canBuffer(latestJob) ? true : undefined),
    bufferedDisplayClock: () => {
      const time = liveTime();
      return buffer && latestJob && time !== undefined
        ? {
            epoch: buffer.epoch,
            mapRevision: latestJob.renderGeneration,
            time: Math.max(0, time - (latestJob.readAudioOutputDelay?.() ?? 0)),
            fps: latestJob.project.fps,
          }
        : undefined;
    },
    createBufferedSample: () => {
      const time = liveTime();
      const latest = latestJob;
      const session = buffer;
      if (!latest || !session || time === undefined || !canBuffer(latest)) return undefined;
      const fps = latest.project.fps;
      const next = Math.max(Math.round(session.lastSample * fps) + 1, Math.floor(time * fps)) / fps;
      if (next >= session.end || next > time + session.capacity / fps) return undefined;
      session.lastSample = next;
      const controller = new AbortController();
      const job = {
        ...latest,
        currentTime: next,
        controller,
        signal: controller.signal,
        ...(latest.effectPreparation
          ? { effectPreparation: { ...latest.effectPreparation, time: next } }
          : {}),
      };
      return { scene: job, time: next };
    },
    now: () => performance.now(),
    sampleTime: (request) => request!.scene.currentTime,
    publicationReady: () => true,
    canCoalesceRequests(previous, next, active) {
      const compatible = (job: PreviewSceneRenderJob) =>
        sameRenderingContext(job, next, resource(job).images) &&
        ((job.isPlaybackFrame && next.isPlaybackFrame) || sameTransformInteraction(job, next));
      return active.length ? active.every(({ scene }) => compatible(scene)) : compatible(previous);
    },
    requestObsolete({ scene }, next) {
      return (
        resource(scene).prepareAhead &&
        !resource(scene).drawing &&
        scene.isPlaybackFrame &&
        !canRetainPreparation(scene, next, resource(scene).images)
      );
    },
    canReuseAdmittedInput({ scene }, next) {
      return (
        resource(scene).prepareAhead &&
        !resource(scene).drawing &&
        canRetainPreparation(scene, next, resource(scene).images)
      );
    },
    captureAheadOfCadence(job, active) {
      return !!args.prepare && active.length > 0 && resource(job).prepareAhead;
    },
    canAdmitRequest(job, active, draining) {
      if (
        job.sourceRuntime?.selected &&
        draining.some(
          ({ scene }) => scene.sourceRuntime === job.sourceRuntime && !resource(scene).drawing
        )
      )
        return false;
      const last = active.at(-1)?.scene;
      if (!last) return true;
      const previous = resource(last);
      if (
        !job.isPlaybackFrame ||
        (!previous.submitted && !(job.sourceRuntime?.selected && previous.sourceInputsRetained))
      )
        return false;
      if (!previous.drawing) return false;
      resource(job).prepareAhead = true;
      return true;
    },
    requireDrawSubmission: true,
    canShareDraw(job, frame) {
      return !!(
        args.maximumInFlight === 2 &&
        job.isPlaybackFrame &&
        job.acquireGpuOutput &&
        frame &&
        isPreviewFrameGpuIsolated(frame.input)
      );
    },
    onDiscardPending: (job) => job.controller.abort(),
    deferErrorsUntilDrain: true,
    async prepare({ scene: job }, signal) {
      resource(job).accepted = true;
      const cancelJob = () => job.controller.abort(signal.reason);
      const cancelRequest = () => scheduler.withdraw(job, true);
      signal.addEventListener('abort', cancelJob, { once: true });
      job.controller.signal.addEventListener('abort', cancelRequest, { once: true });
      if (job.controller.signal.aborted) cancelRequest();
      return {
        value: job,
        release() {
          signal.removeEventListener('abort', cancelJob);
          job.controller.signal.removeEventListener('abort', cancelRequest);
        },
      };
    },
    async capture(job) {
      const frame =
        job.sourceRuntime?.selected || resource(job).prepareAhead
          ? await args.prepare?.(input(job))
          : undefined;
      if (frame?.input.preparedFrame?.imageResources)
        resource(job).images = frame.input.preparedFrame.imageResources;
      if (job.sourceRuntime?.selected && args.prepare && !frame) {
        job.controller.abort();
        throw new ReviewObsoletePresentation();
      }
      return { value: frame, release: () => frame?.release() };
    },
    async render(job, frame, _request, _signal, _retainCapture, onSubmitted) {
      job.controller.signal.throwIfAborted();
      const current = resource(job);
      current.drawing = true;
      // A newer capture may replace a queued decoder request. Overlap only once this
      // draw owns all source leases, or after it submits the completed output.
      current.sourceInputsRetained = Boolean(
        frame?.input.preparedFrame?.sourceFrames || frame?.input.preparedMaterialization
      );
      const renderJob = frame?.input ?? input(job);
      const presentation = await args.render({
        ...renderJob,
        ...(job.previewRenderer === 'gpu' && job.previewMode !== 'cache'
          ? {
              onImageResourcesPrepared: (images: PreviewSceneImageResources) =>
                recordImages(job, images),
            }
          : {}),
        onGpuSubmitted() {
          if (job.controller.signal.aborted || disposed) return;
          renderJob.onGpuSubmitted?.();
          resource(job).submitted = true;
          onSubmitted?.();
          scheduler.wake();
        },
      });
      if (buffer && canBuffer(job) && presentation && !presentation.output)
        throw new PreviewGpuSerialFallback();
      const result: Completed = { presentation, transferred: false };
      return {
        value: result,
        release: () => {
          if (result.presentation && !result.transferred) result.presentation.output?.release();
        },
      };
    },
    publish(result, { scene: job }) {
      if (
        job.controller.signal.aborted ||
        result.presentation === false ||
        (latestJob && !sameRenderingContext(job, latestJob, resource(job).images))
      )
        return false;
      result.transferred = args.onSuccess?.(job, result.presentation || undefined) === true;
    },
    onError(error) {
      effectPreparation?.controller.abort();
      effectPreparation = null;
      const latest = latestJob;
      const retry = args.retrySerial?.(error) === true;
      if (!retry) args.onError(error);
      if (!disposed && latest && latestJob === latest) {
        const { interest, accepted } = resource(latest);
        if (!interest.withdrawn && (retry || !accepted)) {
          const controller = new AbortController();
          const replacement = { ...latest, controller, signal: controller.signal };
          resource(replacement).interest = interest;
          submit(replacement);
        }
      }
    },
  });

  const submit = (job: PreviewSceneRenderJob) => {
    prepareEffectContext(job);
    const previous = latestJob;
    latestJob = job;
    if (canBuffer(job)) {
      if (
        buffer &&
        previous &&
        job.transportTime! >= buffer.time &&
        buffer.end === Math.min(job.transportEnd ?? job.project.duration, job.project.duration) &&
        sameRenderingContext(previous, job)
      ) {
        if (job.transportTime! > buffer.time) {
          buffer.time = job.transportTime!;
          buffer.at = performance.now();
        }
        scheduler.wake();
        return;
      }
      buffer = {
        epoch: ++bufferEpoch,
        time: job.transportTime!,
        at: performance.now(),
        lastSample: job.currentTime,
        capacity: bufferCapacity(job),
        end: Math.min(job.transportEnd ?? job.project.duration, job.project.duration),
      };
    } else buffer = undefined;
    scheduler.update({
      scene: job,
      generation: JSON.stringify([
        job.renderGeneration,
        job.runtimeVersion,
        job.layoutVersion,
        buffer?.epoch,
      ]),
      visible: true,
      playing: job.isPlaybackFrame,
      interacting: isTransformInteractionJob(job),
      frameRate: job.isPlaybackFrame ? job.project.fps : null,
      detailedPaused: false,
      pausedTime: job.currentTime,
    });
  };

  return {
    dispose() {
      disposed = true;
      effectPreparation?.controller.abort();
      effectPreparation = null;
      scheduler.dispose();
    },
    enqueue(job) {
      if (disposed) {
        job.controller.abort();
        return () => undefined;
      }
      const interest = resource(job).interest;
      submit(job);
      return () => {
        interest.withdrawn = true;
        // A physical retry has its own controller but still belongs to this caller's request.
        const withdrawnJob =
          latestJob && resource(latestJob).interest === interest ? latestJob : job;
        if (latestJob === withdrawnJob && isTransformInteractionJob(withdrawnJob)) {
          scheduler.update({
            scene: withdrawnJob,
            generation: String(withdrawnJob.renderGeneration),
            visible: false,
            playing: false,
            interacting: false,
            frameRate: null,
            detailedPaused: false,
            pausedTime: withdrawnJob.currentTime,
          });
        } else {
          const retainsPose =
            latestJob &&
            latestJob !== withdrawnJob &&
            sameTransformInteraction(withdrawnJob, latestJob) &&
            sameRenderingContext(withdrawnJob, latestJob);
          scheduler.withdraw(withdrawnJob, !withdrawnJob.isPlaybackFrame && !retainsPose);
        }
      };
    },
  };
}

function renderInput(
  job: PreviewSceneRenderJob,
  onImages?: (resources: PreviewSceneImageResources) => void
): Parameters<typeof renderPreviewScene>[0] {
  const {
    controller: _controller,
    transformInteraction: _interaction,
    framePresenter: _presenter,
    runtimeVersion: _runtime,
    layoutVersion: _layout,
    effectPreparationProject: _provenance,
    transportTime: _transportTime,
    transportEnd: _transportEnd,
    readAudioOutputDelay: _audioClock,
    ...input
  } = job;
  return {
    ...input,
    signal: job.controller.signal,
    ...(job.previewRenderer === 'gpu' && job.previewMode !== 'cache' && onImages
      ? { onImageResourcesPrepared: onImages }
      : {}),
  };
}

function isTransformInteractionJob(job: PreviewSceneRenderJob) {
  return (
    !!job.transformInteraction &&
    !job.isPlaybackFrame &&
    job.previewRenderer === 'gpu' &&
    job.previewCacheBypass === true
  );
}

function sameTransformInteraction(previous: PreviewSceneRenderJob, next: PreviewSceneRenderJob) {
  if (
    !isTransformInteractionJob(previous) ||
    !isTransformInteractionJob(next) ||
    previous.transformInteraction !== next.transformInteraction ||
    previous.currentTime !== next.currentTime
  )
    return false;
  if (previous.project === next.project) return true;
  const before = previous.project;
  const after = next.project;
  // Hydrated cursor/history and every other non-pose value must still agree.
  const keys = Reflect.ownKeys(before);
  if (
    keys.length !== Reflect.ownKeys(after).length ||
    !keys.every(
      (key) =>
        Object.hasOwn(after, key) &&
        (key === 'clips' || Object.is(Reflect.get(before, key), Reflect.get(after, key)))
    )
  )
    return false;
  if (before.clips.length !== after.clips.length) return false;
  return before.clips.every((clip, index) => {
    const candidate = after.clips[index];
    if (clip === candidate) return true;
    if (!candidate || clip.id !== previous.transformInteraction?.clipId || candidate.id !== clip.id)
      return false;
    const fields = Object.keys(clip);
    return (
      fields.length === Object.keys(candidate).length &&
      fields.every(
        (key) =>
          Object.hasOwn(candidate, key) &&
          (key === 'transform' || Object.is(Reflect.get(clip, key), Reflect.get(candidate, key)))
      )
    );
  });
}

function sameRenderingContext(
  previous: PreviewSceneRenderJob,
  next: PreviewSceneRenderJob,
  images?: PreviewSceneImageResources
) {
  const interaction = sameTransformInteraction(previous, next);
  return (
    previous.sourceRuntime === next.sourceRuntime &&
    previous.renderGeneration === next.renderGeneration &&
    previous.runtimeVersion === next.runtimeVersion &&
    previous.layoutVersion === next.layoutVersion &&
    (interaction || previous.project === next.project) &&
    (interaction || previous.renderRevision === next.renderRevision) &&
    previous.previewRenderer === next.previewRenderer &&
    previous.previewMode === next.previewMode &&
    (previous.previewRasterSize === next.previewRasterSize ||
      (interaction &&
        previous.previewRasterSize?.width === next.previewRasterSize?.width &&
        previous.previewRasterSize?.height === next.previewRasterSize?.height)) &&
    previous.previewCacheBypass === next.previewCacheBypass &&
    previous.canvas === next.canvas &&
    previous.stage === next.stage &&
    previous.framePresenter === next.framePresenter &&
    previous.readAudioOutputDelay === next.readAudioOutputDelay &&
    previous.acquireGpuOutput === next.acquireGpuOutput &&
    (interaction || previous.onCameraPresented === next.onCameraPresented) &&
    previous.videoRefs === next.videoRefs &&
    (images
      ? arePreviewImageResourcesCurrent(images, next.imageBank)
      : previous.imageBank === next.imageBank) &&
    previous.assetUrls === next.assetUrls
  );
}

function canRetainPreparation(
  previous: PreviewSceneRenderJob,
  next: PreviewSceneRenderJob,
  images?: PreviewSceneImageResources
) {
  return (
    previous.isPlaybackFrame &&
    next.isPlaybackFrame &&
    next.currentTime >= previous.currentTime &&
    next.currentTime - previous.currentTime <= 2 / previous.project.fps &&
    sameRenderingContext(previous, next, images)
  );
}
