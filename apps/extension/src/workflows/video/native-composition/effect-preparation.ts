import { createReviewFramePreparationScheduler } from '../preview-frame-preparation';
import type { EffectRuntimeSandboxExecutor } from '../../../contracts/effect-runtime/types';
import type {
  GpuPreviewRenderer,
  GpuPreviewLayer,
} from '../../../features/video/composition/canvas/gpu-preview';
import { prepareEffectRuntimeGpuFramePlans } from '../../../features/video/composition/effect-runtime/runtime/gpu-driver';
import { createEffectRuntimeGpuFrameLedger } from '../../../features/video/composition/effect-runtime/runtime/resource-limits';
import type { EffectRuntimeGpuPreparedFrame } from '../../../features/video/composition/effect-runtime/runtime/types';
import { resolvePreviewCompositionFrameSize } from './canvas';
import { resolveUpcomingNativeEffect, resolveUpcomingNativeEffectOnset } from './frame-plan';
import { buildNativeGpuEffectLayer } from './gpu-preview-layers';
import type { PreviewSceneRenderInput } from './types';

type Frames = ReadonlyMap<string, EffectRuntimeGpuPreparedFrame>;
type Candidate = NonNullable<ReturnType<typeof resolveUpcomingNativeEffect>>;
type Flight = {
  controller: AbortController;
  executor: EffectRuntimeSandboxExecutor;
  frames: Frames | undefined;
  onset: number;
  closed: boolean;
};
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;

/** Own the nondrawing marker while the backend captures requirements from borrowed sources. */
function prepareNativeEffectPipelines(
  gpu: GpuPreviewRenderer,
  candidate: Pick<Candidate, 'layer' | 'logical' | 'output' | 'fullFrame'>,
  frame: EffectRuntimeGpuPreparedFrame,
  signal: AbortSignal
): Promise<void> {
  const marker = new OffscreenCanvas(1, 1);
  try {
    const plane = {
      x: -128,
      y: -128,
      width: candidate.logical.width + 256,
      height: candidate.logical.height + 256,
    };
    const mask: GpuPreviewLayer = { source: marker, rect: plane, inverse: identity };
    const annotation = buildNativeGpuEffectLayer({
      layer: candidate.layer,
      frame,
      fullFrame: candidate.fullFrame,
      plane,
      mask: () => mask,
    });
    return gpu.preparePipelines!({
      output: candidate.output,
      logical: candidate.logical,
      // Foreground annotations follow scene content; keep their group non-leading without future media.
      layers: [
        { source: marker, rect: { x: 0, y: 0, width: 1, height: 1 }, inverse: identity },
        annotation,
      ],
      signal,
    });
  } finally {
    // The marker is borrowed only through synchronous descriptor capture.
    marker.width = marker.height = 0;
  }
}

function preloadNativeEffectTransport(
  input: Pick<PreviewSceneRenderInput, 'effectRuntimeExecutor'>
): EffectRuntimeSandboxExecutor | undefined {
  try {
    const primary =
      typeof input.effectRuntimeExecutor === 'function'
        ? input.effectRuntimeExecutor()
        : input.effectRuntimeExecutor;
    primary?.preload?.();
    return primary;
  } catch {
    // Primary readiness failure must not prevent the isolated pipeline preparation.
  }
}

/** One provider prepares an advisory cohort; its executor owns startup-session handoff. */
export function createNativeEffectPreparation(
  createExecutor?: (ownerDocument: Document) => EffectRuntimeSandboxExecutor,
  requestTurn?: (dispatch: () => void) => void
) {
  let disposed = false;
  let flight: Flight | null = null;
  let context: NonNullable<PreviewSceneRenderInput['effectPreparation']>['context'] | undefined;
  let provider: GpuPreviewRenderer | undefined;
  let dimensions = '';
  let scope: { controller: AbortController; signal: AbortSignal } | undefined;
  const scheduler = createReviewFramePreparationScheduler(requestTurn, undefined, () => !flight);
  const attempted = new Set<string>();
  const releaseFrames = (current: Flight) => {
    if (current.frames) for (const frame of current.frames.values()) frame.dispose();
    current.frames = undefined;
  };
  const close = (current: Flight) => {
    releaseFrames(current);
    if (!current.closed) {
      current.closed = true;
      current.executor.dispose();
    }
  };
  const cancel = () => {
    const previous = flight;
    flight = null;
    if (previous) {
      previous.controller.abort();
      close(previous);
    }
  };
  const retireScope = () => {
    scope?.controller.abort();
    scope = undefined;
    cancel();
    attempted.clear();
  };
  const run = async (
    input: PreviewSceneRenderInput,
    gpu: GpuPreviewRenderer,
    candidate: Candidate,
    current: Flight
  ) => {
    const signal = input.effectPreparation!.context.signal;
    const abort = () => {
      if (flight === current) cancel();
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      const candidates =
        current.executor.maximumWarmFrames === 4 ? candidate.startupBatch : [candidate];
      const frames = await prepareEffectRuntimeGpuFramePlans({
        executor: current.executor,
        plans: candidates.map((entry) => entry.plan),
        ledger: createEffectRuntimeGpuFrameLedger(),
        signal: current.controller.signal,
      });
      current.frames = frames;
      current.controller.signal.throwIfAborted();
      signal.throwIfAborted();
      if (flight !== current) return;
      const compilation = Promise.all(
        candidates.map((entry) => {
          const frame = frames.get(entry.plan.effectInstanceId);
          if (!frame) throw new Error('Native effect warm frame is unavailable.');
          return prepareNativeEffectPipelines(gpu, entry, frame, current.controller.signal).catch(
            () => undefined
          );
        })
      );
      releaseFrames(current);
      await compilation;
    } catch {
      // Advisory failure never changes publication, the primary executor, or its failure budget.
    } finally {
      close(current);
      signal.removeEventListener('abort', abort);
      if (flight === current) flight = null;
    }
  };
  return {
    update(input: PreviewSceneRenderInput, gpu: GpuPreviewRenderer) {
      const preparation = input.effectPreparation;
      if (
        disposed ||
        !createExecutor ||
        !gpu.preparePipelines ||
        !preparation ||
        preparation.context.signal.aborted ||
        input.previewRenderer === 'legacy' ||
        input.previewMode === 'cache'
      ) {
        retireScope();
        return;
      }
      const project = preparation.project;
      const output =
        input.previewRasterSize ?? resolvePreviewCompositionFrameSize({ ...input, project });
      if (!output) {
        retireScope();
        return;
      }
      const nextDimensions = JSON.stringify([
        project.fps,
        project.width,
        project.height,
        output.width,
        output.height,
      ]);
      if (
        !scope ||
        context !== preparation.context ||
        provider !== gpu ||
        dimensions !== nextDimensions
      ) {
        retireScope();
        const controller = new AbortController();
        scope = {
          controller,
          signal: AbortSignal.any([controller.signal, preparation.context.signal]),
        };
        context = preparation.context;
        provider = gpu;
        dimensions = nextDimensions;
      }
      if (flight && preparation.time >= flight.onset) cancel();
      if (!preparation.context.queue) scheduler.observe(preparation.time);
      try {
        const onset = resolveUpcomingNativeEffectOnset(project, preparation.time);
        if (!onset) return;
        const key = JSON.stringify([onset.clipId, onset.effectInstanceId, onset.onset, onset.time]);
        if (attempted.has(key)) return;
        attempted.add(key);
        const interest = scope;
        (preparation.context.queue ?? scheduler).offer({
          key: onset,
          scope: interest,
          signal: interest.signal,
          firstUse: onset.onset,
          rendersPixels: true,
          tryStart(admit) {
            if (disposed || scope !== interest || interest.signal.aborted) return false;
            if (flight || admit?.() === false) return undefined;
            const candidate = resolveUpcomingNativeEffect({
              ...input,
              project,
              currentTime: preparation.time,
            });
            if (!candidate || candidate.onset !== onset.onset) return false;
            const primary = preloadNativeEffectTransport(input);
            const executor =
              primary?.createWarmExecutor?.() ?? createExecutor(input.canvas.ownerDocument);
            const current: Flight = {
              controller: new AbortController(),
              executor,
              frames: undefined,
              onset: candidate.onset,
              closed: false,
            };
            flight = current;
            return run(input, gpu, candidate, current);
          },
        });
      } catch {
        cancel();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      retireScope();
    },
  };
}
