import type {
  SourceImageFilterSize as Size,
  SourceImageFilterStack,
} from '../../features/image-filters/contract';
import { compileSourceImageFilters } from '../../features/image-filters/plan';
import {
  createGpuPreviewRenderer,
  GpuPreviewDeviceError,
  type GpuPreviewRenderer,
} from '../../features/video/composition/canvas/gpu-preview';
import { acquireSourceImageFilterCanvas } from '../../features/video/composition/canvas/source-image-filter';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import type { VideoCompositionFrameSource } from '../../features/video/composition/draw/media-source';
import { PreviewRenderResourceError } from './preview-render-resources';
import type { SequenceObservation } from './sequence-frame-types';

/** Cap playback work, keeping the logical sampling coordinates of the original material. */
export function filterRaster(logical: Size, output: Size, density = 1) {
  const scale = Math.min(
    1,
    density * Math.sqrt((output.width * output.height) / (logical.width * logical.height))
  );
  // Snap round-off at an integral pixel before flooring the working size. Two
  // relative epsilons cover the ratio, square root and density products.
  const dimension = (pixels: number) => {
    const scaled = pixels * scale;
    return Math.max(1, Math.floor(scaled + 2 * Number.EPSILON * scaled));
  };
  return {
    width: dimension(logical.width),
    height: dimension(logical.height),
  };
}

interface FilterRequest {
  source: VideoCompositionFrameSource;
  stack: SourceImageFilterStack;
  logical: Size;
  raster: Size;
  projectTime: number;
  signal: AbortSignal;
  observation?: SequenceObservation | undefined;
  /** Exact paused or advisory decoder sample. Never a completed composition. */
  sampleIdentity?: object | undefined;
}

/** An already filtered source can feed both sides of a style transition. */
export interface FilteredMaterial {
  canvas: HTMLCanvasElement | ImageBitmap;
  release(): void;
}

/**
 * Decorated layers need filtered pixels before their local Canvas paint. Keep that pass
 * independent of the publication slot, which may still be presenting an earlier frame.
 */
export function createSequenceFilters(resources: RenderResources) {
  let opening: Promise<GpuPreviewRenderer | null> | undefined;
  let idle: GpuPreviewRenderer | undefined;
  let tail = Promise.resolve();
  let generation = 0;
  let retained: { identity: object; key: string; material: FilteredMaterial } | undefined;
  function clearPaused() {
    generation++;
    const previous = retained;
    retained = undefined;
    previous?.material.release();
    return !!previous;
  }
  function retire() {
    const pending = opening;
    const ready = idle;
    opening = undefined;
    idle = undefined;
    if (ready) return ready.dispose();
    void pending?.then(
      (renderer) => renderer?.dispose(),
      () => undefined
    );
  }

  function initialize() {
    opening ??= createGpuPreviewRenderer({
      reserve: (bytes) => resources.bytes('sequence-filter-gpu', bytes),
    });
    return opening;
  }

  async function render(request: FilterRequest): Promise<FilteredMaterial | undefined> {
    request.signal.throwIfAborted();
    const pending = initialize();
    idle = undefined;
    const renderer = await pending;
    if (!renderer) return;
    try {
      request.signal.throwIfAborted();
      return await renderBitmap(renderer, request);
    } finally {
      if (pending === opening) idle = renderer;
    }
  }

  async function renderBitmap(renderer: GpuPreviewRenderer, request: FilterRequest) {
    const { source, signal, logical, raster, stack, projectTime } = request;
    const result = resources.bytes('sequence-filter-image', raster.width * raster.height * 4);
    try {
      // sample.draw applies media orientation. Preserve those coordinates for spatial
      // filters even when the decoder cannot expose an upright native frame.
      const frame =
        !source.orientation?.rotation && !source.orientation?.flip
          ? source.toVideoFrame?.()
          : undefined;
      const input = frame ? undefined : resources.canvas('sequence-filter-input', raster);
      try {
        if (input) {
          input.context.clearRect(0, 0, raster.width, raster.height);
          source.draw(input.context, 0, 0, raster.width, raster.height);
        }
        const bitmap = await renderer.render({
          output: raster,
          logical,
          sourceRasterPixelLimit: raster.width * raster.height,
          signal,
          layers: [
            {
              source: frame ?? input!.canvas,
              rect: { x: 0, y: 0, ...logical },
              inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
              imageFilters: { stack, logical, projectTime },
            },
          ],
        });
        return {
          canvas: bitmap,
          release() {
            bitmap.close();
            result.release();
          },
        };
      } finally {
        frame?.close();
        input?.release();
      }
    } catch (error) {
      result.release();
      throw error;
    }
  }

  return {
    clearPaused,
    // Keep the original promise so the first acquire applies the normal failure policy.
    async prepareDevice(idleSignal?: AbortSignal) {
      const pending = initialize();
      try {
        const device = await pending;
        if (idleSignal && !idleSignal.aborted && pending === opening)
          await device?.prepareSourcePrepass?.(idleSignal);
      } catch {
        // A required draw can retry an advisory program or select its usual fallback.
      }
    },
    // Transferred bitmaps have separate leases and remain valid after slot retirement.
    releaseIdle() {
      const released = retained ? clearPaused() : false;
      if (!idle?.allocatedBytes) return released;
      retire();
      return true;
    },
    async acquire(request: FilterRequest, gpu: boolean): Promise<FilteredMaterial> {
      const { source, logical, raster, stack, projectTime, signal, sampleIdentity } = request;
      signal.throwIfAborted();
      const program = sampleIdentity && compileSourceImageFilters(stack, logical, projectTime);
      const key =
        program && !program.steps.some((step) => step.kind === 'grain')
          ? JSON.stringify([
              gpu,
              program,
              raster,
              source.sourceWidth,
              source.sourceHeight,
              source.orientation,
            ])
          : undefined;
      // Only an idle result can change hands. A late release cannot repopulate a retired slot.
      const previous = retained;
      retained = undefined;
      const ticket = ++generation;
      const lend = (material: FilteredMaterial): FilteredMaterial => {
        if (!sampleIdentity || !key) return material;
        let active = true;
        return {
          canvas: material.canvas,
          release() {
            if (!active) return;
            active = false;
            if (ticket === generation && !signal.aborted)
              retained = { identity: sampleIdentity, key, material };
            else material.release();
          },
        };
      };
      if (previous && previous.identity === sampleIdentity && previous.key === key) {
        request.observation?.filter('shared', raster);
        return lend(previous.material);
      }
      previous?.material.release();
      let budgetRefused = false;
      if (gpu) {
        // One slot bounds transient textures across overlapping scene acquisitions.
        const job = tail.then(async () => {
          try {
            return await render(request);
          } catch (error) {
            budgetRefused = error instanceof PreviewRenderResourceError;
            if (!(error instanceof GpuPreviewDeviceError || budgetRefused)) throw error;
            retire();
            signal.throwIfAborted();
            return undefined;
          }
        });
        tail = job.then(
          () => undefined,
          () => undefined
        );
        const filtered = await job;
        if (filtered) {
          if (signal.aborted) filtered.release();
          signal.throwIfAborted();
          request.observation?.filter('gpu', raster);
          return lend(filtered);
        }
      }
      signal.throwIfAborted();
      request.observation?.filter(
        !gpu ? 'software' : budgetRefused ? 'budgetFallback' : 'deviceFallback',
        raster
      );
      const fallback = acquireSourceImageFilterCanvas({
        stack,
        logical,
        projectTime,
        raster,
        resources,
        paint: (ctx, size) => source.draw(ctx, 0, 0, size.width, size.height),
      });
      return gpu ? fallback : lend(fallback);
    },
    dispose() {
      clearPaused();
      retire();
    },
  };
}
