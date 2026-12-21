import type { GpuPreviewLayer } from '../../features/video/composition/canvas/gpu-preview';
import type { reviewCutTransitionAt } from '../../features/video/review/cuts';
import type { QuickEditCameraTransform } from '../../features/video/review/advanced/types';
import type { PreviewScene, PreviewSceneDimensions } from './preview-scene';
import { reviewPresentedGeometry } from './gpu-preview-geometry';
import {
  resolveReviewPreviewSceneAtTime,
  resolveReviewPreviewSceneForSlice,
  resolveReviewPreviewStyleTransitionAtTime,
} from './preview-source-style';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';

/** A raw EffectV1 frame retains its physical density and complete external logical bounds. */
export function reviewGpuAnnotationLayer(
  entry: {
    instance: Pick<ReviewAnnotationEffect, 'transform'>;
    bitmap?: ImageBitmap;
    rasterCache?: GpuPreviewLayer['cache'];
    bitmapBounds: { x: number; y: number; width: number; height: number };
  },
  target: { x: number; y: number; width: number; height: number },
  source?: GpuPreviewLayer['source']
): GpuPreviewLayer {
  const raster = source ?? entry.bitmap;
  if (!raster) throw new Error('Annotation GPU source is unavailable.');
  const { transform } = entry.instance;
  const width = transform.width * target.width;
  const height = transform.height * target.height;
  const x = target.x + transform.x * target.width + width / 2;
  const y = target.y + transform.y * target.height + height / 2;
  const cosine = Math.cos(transform.rotation),
    sine = Math.sin(transform.rotation);
  return {
    source: raster,
    ...(entry.rasterCache ? { cache: entry.rasterCache } : {}),
    rect: {
      x: (entry.bitmapBounds.x - 0.5) * width,
      y: (entry.bitmapBounds.y - 0.5) * height,
      width: entry.bitmapBounds.width * width,
      height: entry.bitmapBounds.height * height,
    },
    inverse: [cosine, sine, -cosine * x - sine * y, -sine, cosine, sine * x - cosine * y, 0, 0, 1],
  };
}

/** Shared attachment wrapper; callers own the coverage source and every entry source. */
export function reviewGpuAnnotationGroup(
  entries: readonly (Parameters<typeof reviewGpuAnnotationLayer>[0] & {
    source: GpuPreviewLayer['source'];
  })[],
  target: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
  inverse: GpuPreviewLayer['inverse'],
  operationClip: NonNullable<GpuPreviewLayer['operationClip']>
): GpuPreviewLayer {
  return {
    source: {
      kind: 'group',
      output: size,
      logical: size,
      layers: entries.map((entry) => ({
        ...reviewGpuAnnotationLayer(entry, target, entry.source),
        operationClip,
      })),
    },
    rect: { x: 0, y: 0, ...size },
    inverse,
  };
}

/** Use the future camera geometry without capturing a future media frame. */
export function reviewGpuAnnotationDensity(
  source: { width: number; height: number },
  dimensions: {
    canonical: { width: number; height: number };
    backing: { width: number; height: number };
  },
  video: { width: number; height: number }
) {
  return {
    content: {
      width: ((video.width / source.width) * dimensions.backing.width) / dimensions.canonical.width,
      height:
        ((video.height / source.height) * dimensions.backing.height) / dimensions.canonical.height,
    },
    viewport: {
      width: dimensions.backing.width / dimensions.canonical.width,
      height: dimensions.backing.height / dimensions.canonical.height,
    },
  };
}

export interface ReviewGpuAnnotationInputDemand {
  readonly time: number;
  readonly firstUse: number;
  readonly density: ReturnType<typeof reviewGpuAnnotationDensity>;
  readonly fps: number;
  readonly instances?: readonly ReviewAnnotationEffect[];
}

/** Style endpoints and their physical annotation density use the same pose as composition. */
export function reviewGpuStyleAnnotationGeometry(
  scene: PreviewScene,
  dimensions: PreviewSceneDimensions,
  annotationDimensions: PreviewSceneDimensions,
  time: number,
  style: NonNullable<ReturnType<typeof resolveReviewPreviewStyleTransitionAtTime>>,
  cameraOverride?: QuickEditCameraTransform
) {
  const sideScenes = [
    resolveReviewPreviewSceneForSlice(scene, style.fromSlice, time),
    resolveReviewPreviewSceneForSlice(scene, style.toSlice, time),
  ] as const;
  const sidePoses = [
    reviewPresentedGeometry(sideScenes[0], dimensions, time, cameraOverride),
    reviewPresentedGeometry(sideScenes[1], dimensions, time, cameraOverride),
  ] as const;
  const densities = [
    reviewGpuAnnotationDensity(
      sideScenes[0].source,
      annotationDimensions,
      sidePoses[0].layout.videoTransform
    ),
    reviewGpuAnnotationDensity(
      sideScenes[1].source,
      annotationDimensions,
      sidePoses[1].layout.videoTransform
    ),
  ] as const;
  const sameDensity =
    densities[0].content.width === densities[1].content.width &&
    densities[0].content.height === densities[1].content.height &&
    densities[0].viewport.width === densities[1].viewport.width &&
    densities[0].viewport.height === densities[1].viewport.height;
  return { sideScenes, sidePoses, densities, sameDensity };
}

export function reviewGpuStyleAnnotationInstances(scene: PreviewScene) {
  const lane = scene.annotationEffects?.lane;
  const instances = lane?.enabled ? lane.instances : [];
  return {
    viewport: instances.filter(
      (instance) => instance.enabled && instance.attachment === 'viewport'
    ),
    content: instances.filter((instance) => instance.enabled && instance.attachment === 'content'),
  };
}

/** The accepted frame owns its moving package inputs; retained fixed cut samples have a separate lifetime. */
export function planReviewGpuAnnotationInputs(args: {
  scene: PreviewScene;
  dimensions: PreviewSceneDimensions;
  transitionDimensions: PreviewSceneDimensions;
  resultTime: number;
  firstUse: number;
  fps: number;
  transition: ReturnType<typeof reviewCutTransitionAt>;
  cameraOverride?: QuickEditCameraTransform;
}): ReviewGpuAnnotationInputDemand[] {
  const {
    scene,
    dimensions,
    transitionDimensions,
    resultTime,
    firstUse,
    fps,
    transition,
    cameraOverride,
  } = args;
  const lane = scene.annotationEffects?.lane;
  if (!lane?.enabled || !lane.instances.some((instance) => instance.enabled)) return [];
  const style = transition ? null : resolveReviewPreviewStyleTransitionAtTime(scene, resultTime);
  const current =
    style?.transition.type === 'fade-black'
      ? resolveReviewPreviewSceneForSlice(
          scene,
          style.beforeMidpoint ? style.fromSlice : style.toSlice,
          resultTime
        )
      : resolveReviewPreviewSceneAtTime(scene, resultTime);
  const geometry = reviewPresentedGeometry(current, dimensions, resultTime, cameraOverride);
  const demand = (
    density: ReviewGpuAnnotationInputDemand['density'],
    instances: readonly ReviewAnnotationEffect[] = lane.instances
  ): ReviewGpuAnnotationInputDemand => ({ time: resultTime, firstUse, fps, density, instances });
  const currentDensity = reviewGpuAnnotationDensity(
    current.source,
    dimensions,
    geometry.layout.videoTransform
  );
  if (!style) {
    const raster =
      transition && transition.plan.scope !== 'video' && transition.plan.type !== 'fade-black'
        ? transitionDimensions
        : dimensions;
    return [
      demand(reviewGpuAnnotationDensity(current.source, raster, geometry.layout.videoTransform)),
    ];
  }
  const { viewport, content } = reviewGpuStyleAnnotationInstances(scene);
  if (style.transition.type === 'fade-black')
    return [demand(currentDensity, viewport.length && !content.length ? viewport : lane.instances)];
  const { densities, sameDensity } = reviewGpuStyleAnnotationGeometry(
    scene,
    dimensions,
    transitionDimensions,
    resultTime,
    style,
    cameraOverride
  );
  if (viewport.length && !content.length) return [demand(currentDensity, viewport)];
  if (sameDensity) return [demand(densities[0])];
  const instances = viewport.length ? content : lane.instances;
  return [
    ...densities.map((density) => demand(density, instances)),
    ...(viewport.length ? [demand(currentDensity, viewport)] : []),
  ];
}
