import { resolveBufferedSurfaceCapacity } from '../../workflows/video/preview-presentation';
import { reviewGpuPreviewConcurrency } from '../../workflows/video-review/gpu-preview';
import { reviewGpuPreviewAllocation } from '../../workflows/video-review/gpu-preview-geometry';
import {
  createPreviewRenderResources,
  MAX_PREPARED_PREVIEW_SURFACES,
} from '../../workflows/video-review/preview-render-resources';
import {
  calculatePreviewRenderAllocation,
  resolvePreviewRenderAllocation,
  type PreviewQueuedFrames,
  type PreviewQueuedOutput,
  type PreviewRenderAllocationInput,
} from '../../workflows/video-review/preview-render-allocation';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import type { ReviewGpuPresentedFrame } from '../../workflows/video-review/gpu-preview';
import { previewTransitionBacking } from './preview-presentation-frame';
import type { Description } from './preview-presentation-state';

type Front = { canvas: HTMLCanvasElement } & (
  | { outputKind: 'canvas2d' }
  | Pick<
      ReviewGpuPresentedFrame,
      'outputKind' | 'retainedProviderBytes' | 'isRetiredProvider' | 'publishImage'
    >
);

const emptyAssets = (): PreviewRenderAllocationInput['assets'] => ({
  headerBitmap: null,
  backgroundBitmap: null,
  watermark: null,
  previousWatermarkCache: null,
});

/** Additional ready outputs are bounded at the measured publication raster. */
export function reviewPreviewReadyFrameCapacity(
  backing: { width: number; height: number },
  output: PreviewQueuedOutput = 'surface'
): PreviewQueuedFrames | undefined {
  const pixels = backing.width * backing.height;
  if (!Number.isSafeInteger(pixels) || backing.width <= 0 || backing.height <= 0) return;
  const budget = 128 * 1024 * 1024;
  if (output === 'image') {
    // Two work slots and two display slots share the raster budget with completed images.
    return ([12, 11, 10, 9, 8, 7, 6, 5] as const).find(
      (count) => (count + 4) * pixels * 4 <= budget
    );
  }
  const capacity = resolveBufferedSurfaceCapacity(backing, 7);
  return ([7, 6, 5] as const).find((count) => count <= capacity);
}

/** The ledger owns all overlapping source, camera, transition and front-buffer reservations. */
export function createPresentationAdmission(
  transport: () => { playing: boolean; video: HTMLVideoElement | null },
  description: () => Description | null,
  time: () => number,
  front: () => Front | null,
  maximumInFlight: (scene: Description['scene']) => 1 | 2 | 3 | 4 = reviewGpuPreviewConcurrency,
  maximumQueuedFrames?: typeof reviewPreviewReadyFrameCapacity,
  queuedOutput: PreviewQueuedOutput = 'surface'
) {
  const resources = createPreviewRenderResources({
    maximumManagedBytes: 1,
    maximumCanvases: 1,
    maximumPresentationSurfaces: maximumQueuedFrames ? MAX_PREPARED_PREVIEW_SURFACES : 5,
  });
  const sourceFrames = new Map<symbol, number>();
  let retainedCameraBytes: number | null = null;
  const activeCameraFrames = new Map<symbol, number>();
  const transitionPairs = new Map<symbol, readonly [number, number]>();
  let assets = emptyAssets();
  const graph = () => {
    const current = description();
    const resultTime = time();
    const previousFront = front();
    const previousFrontKind =
      previousFront?.outputKind === 'gpu-surface' && previousFront.publishImage
        ? 'bitmap'
        : previousFront?.outputKind;
    const { playing, video } = transport();
    if (!current) throw new Error('Preview description unavailable');
    const transitionBytes = transitionPairs.size
      ? [...transitionPairs.values()].reduce(
          ([left, right], [nextLeft, nextRight]) => [left + nextLeft, right + nextRight] as const,
          [0, 0] as readonly [number, number]
        )
      : null;
    const gpuOutput =
      current.renderer !== 'legacy' && typeof navigator !== 'undefined' && !!navigator.gpu;
    const queuedCapacity = gpuOutput
      ? maximumQueuedFrames?.(current.dimensions.backing, queuedOutput)
      : undefined;
    return resolvePreviewRenderAllocation({
      scene: current.scene,
      dimensions: current.dimensions,
      resultTime,
      ...(current.cameraTransform ? { cameraTransform: current.cameraTransform } : {}),
      maximumInFlight: current.renderer === 'legacy' ? 1 : maximumInFlight(current.scene),
      ...(queuedCapacity ? { maximumQueuedFrames: queuedCapacity, queuedOutput } : {}),
      sourceAllocationBytes: sourceFrames.size
        ? [...sourceFrames.values()].reduce((sum, bytes) => sum + bytes, 0)
        : null,
      sourceTime: playing && video ? video.currentTime : current.sourceTime,
      sourceBacking: previewTransitionBacking(current, resultTime),
      camera: {
        retainedBytes: retainedCameraBytes,
        activeBytes: activeCameraFrames.size
          ? [...activeCameraFrames.values()].reduce((sum, bytes) => sum + bytes, 0)
          : null,
      },
      transitionBytes,
      previousFront: previousFront
        ? { width: previousFront.canvas.width, height: previousFront.canvas.height }
        : null,
      outputKind: gpuOutput ? 'gpu-surface' : 'canvas2d',
      ...(previousFrontKind ? { previousFrontKind } : {}),
      previousProviderBytes:
        previousFront?.outputKind === 'gpu-surface' && previousFront.isRetiredProvider()
          ? previousFront.retainedProviderBytes()
          : 0,
      assets,
    });
  };
  const admit = () => {
    const limits = calculatePreviewRenderAllocation(graph());
    const current = description();
    const gpu =
      current && typeof navigator !== 'undefined' && navigator.gpu
        ? reviewGpuPreviewAllocation(
            current.scene,
            current.dimensions,
            current.renderer === 'legacy' ? 1 : 2
          )
        : { maximumManagedBytes: 0, maximumCanvases: 0 };
    resources.replaceLimits({
      maximumManagedBytes: limits.maximumManagedBytes + gpu.maximumManagedBytes,
      maximumCanvases: limits.maximumCanvases + gpu.maximumCanvases,
    });
  };
  const cameraResources: RenderResources = {
    canvas: (role, size, options) => resources.canvas(role, size, options),
    bytes(role, count) {
      const previousRetained = retainedCameraBytes;
      const identity = Symbol();
      if (role === 'webcam.retained') retainedCameraBytes = count;
      if (role === 'webcam.active') activeCameraFrames.set(identity, count);
      try {
        admit();
        const lease = resources.bytes(role, count);
        return {
          release() {
            lease.release();
            if (role === 'webcam.retained') retainedCameraBytes = null;
            activeCameraFrames.delete(identity);
          },
        };
      } catch (error) {
        retainedCameraBytes = previousRetained;
        activeCameraFrames.delete(identity);
        throw error;
      }
    },
  };
  return {
    resources,
    graph,
    cameraResources,
    resetAssets() {
      assets = emptyAssets();
    },
    replaceAssets(next: PreviewRenderAllocationInput['assets']) {
      assets = next;
    },
    stageReadyImage(size: Description['dimensions']['backing'], image: ImageBitmap) {
      admit();
      return resources.stageImage(size, image);
    },
    reserveSource(bytes: number, next: PreviewRenderAllocationInput['assets']) {
      const identity = Symbol();
      sourceFrames.set(identity, bytes);
      assets = next;
      try {
        admit();
        const reservation = resources.bytes('preview-source-frame', bytes);
        return {
          release() {
            reservation.release();
            sourceFrames.delete(identity);
          },
        };
      } catch (error) {
        sourceFrames.delete(identity);
        throw error;
      }
    },
    retainEndpoints(bytes: readonly [number, number]) {
      if (!description()) throw new Error('Preview endpoint admission unavailable');
      const identity = Symbol();
      transitionPairs.set(identity, bytes);
      let reservation: { release(): void };
      try {
        admit();
        reservation = resources.bytes('preview-transition-endpoints', bytes[0] + bytes[1]);
      } catch (error) {
        transitionPairs.delete(identity);
        throw error;
      }
      return {
        release() {
          reservation.release();
          transitionPairs.delete(identity);
        },
      };
    },
  };
}
