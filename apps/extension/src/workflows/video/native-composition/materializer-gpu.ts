import type { VideoPreviewRenderer } from '../../../features/video/preview/preferences';
import {
  createGpuPreviewRenderer,
  GpuPreviewDeviceError,
  type GpuPreviewRenderer,
  type GpuPreviewLayer,
} from '../../../features/video/composition/canvas/gpu-preview';
import type {
  GpuPreviewOutput,
  GpuPreviewTarget,
  GpuPreviewTargetFactory,
} from '../../../features/video/composition/canvas/preview-presentation';
import type {
  NativeCompositionBackendLease,
  NativeGpuPreviewRenderer,
  VideoEditorPreviewRasterSize,
} from './types';
/** Owns GPU availability and completion for materialized endpoint composition. */
export function createMaterializerGpuComposer(
  rasterSize: VideoEditorPreviewRasterSize,
  isCancelled: () => boolean,
  rendererPreference: VideoPreviewRenderer = 'gpu',
  mounted?: Pick<NativeGpuPreviewRenderer, 'acquireCompositionBackend' | 'fallbackReason'>
) {
  let joinGpu: Promise<GpuPreviewRenderer | null> | null = null;
  let joinGpuUnavailable = false;
  let backend: GpuPreviewRenderer | null = null;
  let disposed = false;
  let active = 0;
  let publicationHolds = 0;
  let fallback: 'unavailable' | 'device-failed' = 'unavailable';
  const settleRetirement = () => {
    if (active || publicationHolds || (!disposed && !joinGpuUnavailable)) return;
    const retired = backend;
    backend = null;
    retired?.dispose();
  };
  const assertCurrent = (signal: AbortSignal) => {
    signal.throwIfAborted();
    if (disposed || isCancelled())
      throw new DOMException('Preview preparation was cancelled', 'AbortError');
  };
  const acquireBackend = async (
    signal: AbortSignal
  ): Promise<NativeCompositionBackendLease | null> => {
    if (mounted?.acquireCompositionBackend) {
      const lease = await mounted.acquireCompositionBackend(signal);
      if (!lease) {
        joinGpuUnavailable = true;
        fallback = mounted.fallbackReason ?? 'unavailable';
      }
      return lease;
    }
    joinGpu ??= createGpuPreviewRenderer();
    backend = await joinGpu;
    if (!backend) joinGpuUnavailable = true;
    return backend ? { renderer: backend, release() {} } : null;
  };
  const deviceFailed = (
    error: unknown,
    signal: AbortSignal,
    lease?: NativeCompositionBackendLease | null
  ) => {
    assertCurrent(signal);
    if (!(error instanceof GpuPreviewDeviceError)) throw error;
    lease?.reportDeviceFailure?.();
    joinGpuUnavailable = true;
    fallback = 'device-failed';
  };
  const compose = async (
    context: CanvasRenderingContext2D,
    layers: readonly GpuPreviewLayer[],
    signal: AbortSignal
  ) => {
    assertCurrent(signal);
    if (rendererPreference === 'legacy' || joinGpuUnavailable) return false;
    active++;
    let bitmap: ImageBitmap | undefined;
    let lease: NativeCompositionBackendLease | null = null;
    try {
      lease = await acquireBackend(signal);
      assertCurrent(signal);
      if (!lease) return false;
      bitmap = await lease.renderer.render({
        output: rasterSize,
        logical: rasterSize,
        layers,
        signal,
      });
      assertCurrent(signal);
      context.save();
      try {
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.globalAlpha = 1;
        context.globalCompositeOperation = 'copy';
        context.filter = 'none';
        context.shadowColor = 'transparent';
        context.shadowBlur = context.shadowOffsetX = context.shadowOffsetY = 0;
        context.drawImage(bitmap, 0, 0);
      } finally {
        context.restore();
      }
      return true;
    } catch (error) {
      deviceFailed(error, signal, lease);
      return false;
    } finally {
      try {
        bitmap?.close();
      } finally {
        lease?.release();
        active--;
        settleRetirement();
      }
    }
  };
  /** Presents into a caller-owned target; the caller retains all sources through completion. */
  const present = async (
    composition:
      | readonly GpuPreviewLayer[]
      | ((
          renderer: GpuPreviewRenderer,
          submit: (layers: readonly GpuPreviewLayer[]) => Promise<void>
        ) => Promise<void>),
    signal: AbortSignal,
    acquire: GpuPreviewTargetFactory,
    onSubmitted?: () => void
  ): Promise<GpuPreviewOutput | undefined> => {
    assertCurrent(signal);
    if (rendererPreference === 'legacy' || joinGpuUnavailable) return undefined;
    active++;
    const pending: { target?: GpuPreviewTarget } = {};
    let lease: NativeCompositionBackendLease | null = null;
    try {
      lease = await acquireBackend(signal);
      assertCurrent(signal);
      if (!lease) return undefined;
      const renderer = lease.renderer;
      const submit = async (layers: readonly GpuPreviewLayer[]) => {
        assertCurrent(signal);
        const target = acquire(rasterSize, renderer);
        pending.target = target;
        await target.surface.present({
          output: rasterSize,
          logical: rasterSize,
          layers,
          signal,
          ...(onSubmitted ? { onSubmitted } : {}),
        });
      };
      if (typeof composition === 'function') await composition(renderer, submit);
      else await submit(composition);
      assertCurrent(signal);
      const target = pending.target;
      if (!target) throw new Error('Missing composition output.');
      publicationHolds++;
      delete pending.target;
      const publishedLease = lease;
      lease = null;
      let released = false;
      return {
        canvas: target.canvas,
        release() {
          if (released) return;
          released = true;
          try {
            target.release();
          } finally {
            publishedLease.release();
            publicationHolds--;
            settleRetirement();
          }
        },
      };
    } catch (error) {
      deviceFailed(error, signal, lease);
      return undefined;
    } finally {
      try {
        pending.target?.release();
      } finally {
        lease?.release();
        active--;
        settleRetirement();
      }
    }
  };
  return {
    compose,
    present,
    get fallbackReason() {
      return fallback;
    },
    dispose() {
      disposed = true;
      settleRetirement();
    },
  };
}
