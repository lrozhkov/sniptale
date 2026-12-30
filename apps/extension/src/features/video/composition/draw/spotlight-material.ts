import { createRetainedRasterMaterialOwner } from '../canvas/retained-raster-material';
import type { RenderResources } from '../canvas/render-resources';
import {
  createSceneSpotlightGpuDimMaterial,
  createSceneSpotlightMasks,
  supportsSceneSpotlightGpuMaterial,
  type SceneSpotlightApertureBorrow,
  type SceneSpotlightLayer,
  type SceneSpotlightMasks,
  type SceneSpotlightMaterial,
} from './spotlight';

type Size = { width: number; height: number };
type MaterialMode = 'stock' | 'playback' | 'gpu-dim' | 'gpu-masks';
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
  const createApertureOwner = () =>
    createRetainedRasterMaterialOwner<
      Pick<ReturnType<SceneSpotlightApertureBorrow>, 'canvas' | 'cache'>
    >();
  const apertures = new Map<
    Parameters<SceneSpotlightApertureBorrow>[0],
    {
      geometry: string;
      identity: object;
      owner: ReturnType<typeof createApertureOwner>;
    }
  >();
  const unmanaged = {};
  let disposed = false;
  const clearApertures = () => {
    for (const { owner } of apertures.values()) owner.dispose();
    apertures.clear();
  };
  const acquireMaterial = (
    mode: MaterialMode,
    output: Size,
    frames: readonly SceneSpotlightLayer[],
    resources?: RenderResources
  ): SceneSpotlightMaterial => {
    if (disposed) throw new Error('Spotlight material owner is disposed.');
    const supported =
      mode === 'gpu-masks'
        ? supportsSceneSpotlightGpuMaterial(frames)
        : mode === 'gpu-dim' && isGpuDimEligible(frames);
    const effectiveMode = supported || mode === 'playback' ? mode : 'stock';
    const bytesPerPixel = effectiveMode === 'gpu-masks' && frames.length === 2 ? 16 : 8;
    const bytes =
      Math.max(1, Math.round(output.width)) *
      Math.max(1, Math.round(output.height)) *
      bytesPerPixel;
    const prepare = () =>
      effectiveMode === 'stock' || effectiveMode === 'playback'
        ? createSceneSpotlightMasks(output, frames, resources, effectiveMode)
        : createSceneSpotlightGpuDimMaterial(output, frames, resources);
    const retainable = Number.isSafeInteger(bytes) && bytes <= MAXIMUM_RETAINED_BYTES;
    const paired = retainable && effectiveMode === 'gpu-masks' && frames.length === 2;
    if (!paired) clearApertures();
    if (!retainable) return prepare();
    const identity = resources ?? unmanaged;
    const borrowAperture: SceneSpotlightApertureBorrow = (role, geometry, allocate) => {
      const previous = apertures.get(role);
      const owner =
        previous?.geometry === geometry && previous.identity === identity
          ? previous.owner
          : createApertureOwner();
      const lease = owner.borrow(identity, geometry, () => {
        const { canvas, release } = allocate();
        return {
          value: {
            canvas,
            cache: { key: `spotlight:aperture:${crypto.randomUUID()}`, revision: {} },
          },
          release,
        };
      });
      if (previous?.owner !== owner) {
        apertures.set(role, { geometry, identity, owner });
        previous?.owner.dispose();
      }
      return { ...lease.value, release: lease.release };
    };
    const lease = retained.borrow(identity, contentKey(effectiveMode, output, frames), () => {
      const materialKey = crypto.randomUUID();
      const revision = {};
      const masks = paired
        ? createSceneSpotlightGpuDimMaterial(output, frames, resources, borrowAperture)
        : prepare();
      const dim = { key: `spotlight:${materialKey}:dim`, revision };
      const blur = { key: `spotlight:${materialKey}:blur`, revision };
      const value: SceneSpotlightMaterial =
        'kind' in masks && masks.kind === 'gpu-dim'
          ? {
              ...masks,
              cache: {
                dim: { key: `spotlight:${materialKey}:gpu-dim`, revision },
              },
            }
          : 'kind' in masks
            ? { ...masks, cache: { ...(masks.dim ? { dim } : {}), blur } }
            : {
                ...masks,
                cache: { dim, blur },
              };
      return {
        value,
        release: masks.dispose,
      };
    });
    return { ...lease.value, dispose: lease.release };
  };
  return {
    releaseIdle: retained.releaseIdle,
    /** Read a completed exact mask pair without replacing the producer's current material. */
    borrowStock(
      output: Size,
      frames: readonly SceneSpotlightLayer[],
      resources: RenderResources
    ): SceneSpotlightMasks | undefined {
      const lease = retained.borrowExisting(resources, contentKey('stock', output, frames));
      if (!lease) return;
      return { ...(lease.value as SceneSpotlightMasks), dispose: lease.release };
    },
    acquire(
      output: Size,
      frames: readonly SceneSpotlightLayer[],
      resources?: RenderResources
    ): SceneSpotlightMasks {
      return acquireMaterial('stock', output, frames, resources) as SceneSpotlightMasks;
    },
    /** Canvas playback may composite a single opening directly. Keep exact export masks separate. */
    acquirePlayback(
      output: Size,
      frames: readonly SceneSpotlightLayer[],
      resources?: RenderResources
    ): SceneSpotlightMasks {
      return acquireMaterial('playback', output, frames, resources) as SceneSpotlightMasks;
    },
    acquireGpuDim(
      output: Size,
      frames: readonly SceneSpotlightLayer[],
      resources?: RenderResources
    ): SceneSpotlightMaterial {
      return acquireMaterial('gpu-dim', output, frames, resources);
    },
    acquireGpuMasks(
      output: Size,
      frames: readonly SceneSpotlightLayer[],
      resources?: RenderResources
    ): SceneSpotlightMaterial {
      return acquireMaterial('gpu-masks', output, frames, resources);
    },
    dispose() {
      disposed = true;
      retained.dispose();
      clearApertures();
    },
  };
}

export type SceneSpotlightGpuMaterialSource = ReturnType<
  typeof createSceneSpotlightMaterialOwner
>['acquireGpuDim'];
