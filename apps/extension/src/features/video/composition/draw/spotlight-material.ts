import { createRetainedRasterMaterialOwner } from '../canvas/retained-raster-material';
import type { RenderResources } from '../canvas/render-resources';
import {
  createSceneSpotlightGpuDimMaterial,
  createSceneSpotlightMasks,
  type SceneSpotlightLayer,
  type SceneSpotlightMasks,
  type SceneSpotlightMaterial,
} from './spotlight';

type Size = { width: number; height: number };
type MaterialMode = 'stock' | 'gpu-dim';
const MAXIMUM_RETAINED_BYTES = 64 * 1024 * 1024;

function isGpuDimEligible(frames: readonly SceneSpotlightLayer[]) {
  return frames.length === 1 && frames[0]!.dim > 0 && frames[0]!.blur === 0;
}

function contentKey(mode: MaterialMode, output: Size, frames: readonly SceneSpotlightLayer[]) {
  return JSON.stringify([
    mode,
    output.width,
    output.height,
    frames.map((frame) => [
      frame.opening,
      frame.radius,
      frame.dim,
      frame.blur,
      frame.arcMix,
      frame.protectionOpening,
      frame.protectionRadius,
      frame.presence,
      frame.openingClipProgress,
      frame.clip,
      frame.projection,
      frame.blend,
    ]),
  ]);
}

/** Own one immutable mask pair; callers hold a borrow until their GPU reads complete. */
export function createSceneSpotlightMaterialOwner() {
  const retained = createRetainedRasterMaterialOwner<SceneSpotlightMaterial>();
  const unmanaged = {};
  let disposed = false;
  const acquireMaterial = (
    mode: MaterialMode,
    output: Size,
    frames: readonly SceneSpotlightLayer[],
    resources?: RenderResources
  ): SceneSpotlightMaterial => {
    if (disposed) throw new Error('Spotlight material owner is disposed.');
    const effectiveMode: MaterialMode =
      mode === 'gpu-dim' && isGpuDimEligible(frames) ? 'gpu-dim' : 'stock';
    const bytes =
      Math.max(1, Math.round(output.width)) * Math.max(1, Math.round(output.height)) * 8;
    if (!Number.isSafeInteger(bytes) || bytes > MAXIMUM_RETAINED_BYTES)
      return effectiveMode === 'gpu-dim'
        ? createSceneSpotlightGpuDimMaterial(output, frames, resources)
        : createSceneSpotlightMasks(output, frames, resources);
    const lease = retained.borrow(
      resources ?? unmanaged,
      contentKey(effectiveMode, output, frames),
      () => {
        const identity = crypto.randomUUID();
        const revision = {};
        const masks =
          effectiveMode === 'gpu-dim'
            ? createSceneSpotlightGpuDimMaterial(output, frames, resources)
            : createSceneSpotlightMasks(output, frames, resources);
        const value: SceneSpotlightMaterial =
          'kind' in masks && masks.kind === 'gpu-dim'
            ? {
                ...masks,
                cache: {
                  dim: { key: `spotlight:${identity}:gpu-dim`, revision },
                },
              }
            : {
                ...masks,
                cache: {
                  dim: { key: `spotlight:${identity}:dim`, revision },
                  blur: { key: `spotlight:${identity}:blur`, revision },
                },
              };
        return {
          value,
          release: masks.dispose,
        };
      }
    );
    return { ...lease.value, dispose: lease.release };
  };
  return {
    acquire(
      output: Size,
      frames: readonly SceneSpotlightLayer[],
      resources?: RenderResources
    ): SceneSpotlightMasks {
      return acquireMaterial('stock', output, frames, resources) as SceneSpotlightMasks;
    },
    acquireGpuDim(
      output: Size,
      frames: readonly SceneSpotlightLayer[],
      resources?: RenderResources
    ): SceneSpotlightMaterial {
      return acquireMaterial('gpu-dim', output, frames, resources);
    },
    dispose() {
      disposed = true;
      retained.dispose();
    },
  };
}

export type SceneSpotlightMaterialSource = ReturnType<
  typeof createSceneSpotlightMaterialOwner
>['acquire'];

export type SceneSpotlightGpuMaterialSource = ReturnType<
  typeof createSceneSpotlightMaterialOwner
>['acquireGpuDim'];
