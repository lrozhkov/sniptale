import {
  hasSourceImageFilters,
  sourceImageFilterPlaneSize,
} from '../../features/image-filters/contract';
import { projectCursorArtwork } from '../../features/video/project/cursor-motion/paint';
import { resolveReviewCursorFrame } from '../../features/video/review/advanced/cursor-appearance';
import {
  GPU_PREVIEW_LIMITS,
  resolveGpuPreviewGroupRasters,
} from '../../features/video/composition/canvas/gpu-preview-plan';
import { preparedSourceGpuLayers } from '../../features/video/composition/export-enhancement/prepared-source';
import type { ReviewExportSamplingFrame } from './export-source-sampling';
import type {
  GpuPreviewGroup,
  GpuPreviewLayer,
} from '../../features/video/composition/canvas/gpu-preview';
import type { QuickEditHomography } from '../../features/video/composition/motion/spatial-geometry';
import { computeQuickEditSceneCamera } from '../../features/video/review/advanced/scene';
import type { QuickEditCameraTransform } from '../../features/video/review/advanced/types';
import { quickEditMotionBlurCameras } from '../../features/video/review/advanced/motion-blur';
import {
  evaluateSceneBackgroundMotion,
  hasBackgroundPaintKeys,
  hasSceneBackgroundMotion,
  sceneBackgroundDriftRect,
} from '../../features/video/project/scene/background-motion';
import type { PreviewScene, PreviewSceneDimensions } from './preview-scene';
import { prepareReviewMotionMaterial } from './prepared-motion-material';
import type { createReviewBackgroundPainter } from './scene-background';
import {
  reviewGpuContentLayers,
  reviewGpuSpotlightLayers,
  type ReviewGpuPrimitives,
} from './gpu-preview-layers';
import {
  reviewGpuSourcePlane,
  reviewPresentedGeometry,
  reviewPresentedStageProjection,
  type ReviewPresentedGeometry,
} from './gpu-preview-geometry';
const identity: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const videoTopTextureEdge = { 0: 'top', 90: 'left', 180: 'bottom', 270: 'right' } as const;
export const uniformBackgroundEdges = ['left', 'top', 'right', 'bottom'] as const;

/** Transform sampled background pixels into the same window space in both scene executors. */
export function reviewGpuBackgroundInverse(
  layout: ReviewPresentedGeometry['layout'],
  background: PreviewScene['background']
): QuickEditHomography {
  const motion = computeQuickEditSceneCamera(layout, background);
  if (layout.spatial?.lockBackground || motion.backgroundScale === 1) return identity;
  const scale = motion.backgroundScale;
  return [1 / scale, 0, -motion.x / scale, 0, 1 / scale, -motion.y / scale, 0, 0, 1];
}

/** Admit a retained base only when drift is the sole time-dependent paint operation. */
export function reviewGpuStaticBackgroundDrift(background: PreviewScene['background']) {
  return background.enabled &&
    background.type !== 'solid' &&
    (background.layout.blur ?? 0) === 0 &&
    background.motion?.mode === 'drift' &&
    !hasBackgroundPaintKeys(background.motion) &&
    hasSceneBackgroundMotion(background.motion)
    ? background.motion
    : null;
}

/** The wave changes sampling, not the static (possibly blurred) base artwork. */
export function reviewGpuStaticBackgroundWave(background: PreviewScene['background']) {
  return background.enabled &&
    background.type !== 'solid' &&
    background.motion?.mode === 'waves' &&
    !hasBackgroundPaintKeys(background.motion) &&
    hasSceneBackgroundMotion(background.motion)
    ? background.motion
    : null;
}

export function reviewGpuBackgroundWaveSampling(
  motion: NonNullable<ReturnType<typeof reviewGpuStaticBackgroundWave>>,
  time: number,
  rasterHeight: number
) {
  const frame = evaluateSceneBackgroundMotion(motion, time);
  return { time: frame.time, amount: frame.amount, rasterHeight };
}

/** Keep the authored wave raster before applying the surrounding camera transform. */
export function reviewGpuBackgroundWaveGroup(args: {
  source: HTMLCanvasElement;
  cache: NonNullable<GpuPreviewLayer['cache']>;
  logical: PreviewSceneDimensions['canonical'];
  raster: PreviewSceneDimensions['backing'];
  motion: NonNullable<ReturnType<typeof reviewGpuStaticBackgroundWave>>;
  time: number;
}): GpuPreviewGroup {
  return {
    kind: 'group',
    output: args.raster,
    logical: args.logical,
    layers: [
      {
        source: args.source,
        cache: args.cache,
        rect: { x: 0, y: 0, ...args.logical },
        inverse: identity,
        backgroundWave: reviewGpuBackgroundWaveSampling(args.motion, args.time, args.raster.height),
      },
    ],
  };
}

/** Bind the original source plane and its adjacent header edge in both scene executors. */
export function reviewGpuVideoFiltering({
  scene,
  geometry,
  base,
  header,
  orientation,
  sourceFilterReuseToken,
  sourceFilterReuseMode,
}: Pick<
  Parameters<typeof buildReviewGpuScene>[0],
  | 'scene'
  | 'geometry'
  | 'base'
  | 'header'
  | 'orientation'
  | 'sourceFilterReuseToken'
  | 'sourceFilterReuseMode'
>): Pick<GpuPreviewLayer, 'imageFilters' | 'clampSourceEdges'> {
  const stack = scene.sourceFilters;
  if (!stack) return {};
  const visibleVideo = base.visibleVideoRect ?? base.videoRect;
  const clampTop = header && base.videoRect.y === visibleVideo.y && hasSourceImageFilters(stack);
  return {
    imageFilters: {
      stack,
      projectTime: geometry.resultTime,
      logical: sourceImageFilterPlaneSize(scene.source, orientation?.rotation),
      ...(sourceFilterReuseToken ? { reuseToken: sourceFilterReuseToken } : {}),
      ...(sourceFilterReuseToken && sourceFilterReuseMode
        ? { reuseMode: sourceFilterReuseMode }
        : {}),
    },
    // The adjacent header owns the other side of this filtered texture edge.
    ...(clampTop ? { clampSourceEdges: [videoTopTextureEdge[orientation?.rotation ?? 0]] } : {}),
  };
}

/** Build the full-canvas background layer in window space for both ordinary and split scenes. */
export function buildReviewGpuBackgroundLayer(
  args: Pick<
    Parameters<typeof buildReviewGpuScene>[0],
    | 'scene'
    | 'geometry'
    | 'dimensions'
    | 'artwork'
    | 'painter'
    | 'image'
    | 'resultTime'
    | 'primitives'
  >
): GpuPreviewLayer {
  const {
    scene: currentScene,
    geometry: currentGeometry,
    dimensions,
    artwork,
    painter,
    image,
    resultTime,
    primitives,
  } = args;
  const full = { x: 0, y: 0, ...dimensions.canonical };
  const bgInverse = reviewGpuBackgroundInverse(currentGeometry.layout, currentScene.background);
  const sameArtworkBackground =
    artwork.backgroundSettings === currentScene.background &&
    (artwork.backgroundImage === undefined || artwork.backgroundImage === image);
  const drift =
    artwork.retainedDrift && sameArtworkBackground
      ? reviewGpuStaticBackgroundDrift(currentScene.background)
      : null;
  const wave =
    artwork.retainedWaveRaster && sameArtworkBackground
      ? reviewGpuStaticBackgroundWave(currentScene.background)
      : null;
  const animatedEndpoint =
    currentScene.background.enabled &&
    hasSceneBackgroundMotion(currentScene.background.motion) &&
    currentGeometry.resultTime !== resultTime;
  const needsEndpointPaint =
    !sameArtworkBackground ||
    (!drift &&
      !wave &&
      (animatedEndpoint || artwork.retainedDrift || Boolean(artwork.retainedWaveRaster)));
  const endpointBackground = needsEndpointPaint
    ? primitives.raster('preview-gpu-transition-background', dimensions.backing, (context) => {
        const bgScale =
          dimensions.backing.width / (currentScene.canvas?.width ?? currentScene.source.width);
        const paint = currentScene.background.enabled
          ? {
              ...currentScene.background,
              layout: {
                ...currentScene.background.layout,
                cornerRadius: currentScene.background.layout.cornerRadius * bgScale,
                blur: (currentScene.background.layout.blur ?? 0) * bgScale,
              },
            }
          : currentScene.background;
        painter.draw(context, {
          background: paint,
          image: image,
          ...dimensions.backing,
          currentTime: currentGeometry.resultTime,
        });
      })
    : artwork.background;
  const waveGroup =
    wave && artwork.retainedWaveRaster
      ? reviewGpuBackgroundWaveGroup({
          source: artwork.background,
          cache: { key: 'background', revision: artwork.backgroundRevision },
          logical: dimensions.canonical,
          raster: artwork.retainedWaveRaster,
          motion: wave,
          time: currentGeometry.resultTime,
        })
      : undefined;
  return {
    source: waveGroup ?? endpointBackground,
    rect: drift
      ? sceneBackgroundDriftRect(
          evaluateSceneBackgroundMotion(drift, currentGeometry.resultTime),
          dimensions.canonical.width,
          dimensions.canonical.height
        )
      : full,
    inverse: bgInverse,
    ...(!needsEndpointPaint && artwork.uniformBackground
      ? { clampSourceEdges: uniformBackgroundEdges }
      : {}),
    ...(drift ? { clip: { rect: full, radius: 0, shape: 'hard-rect' as const } } : {}),
    ...(needsEndpointPaint || waveGroup
      ? {}
      : { cache: { key: 'background', revision: artwork.backgroundRevision } }),
  };
}

/** Build one borrowed endpoint scene; the caller owns frames, primitives and GPU publication. */
export async function buildReviewGpuScene(args: {
  source: VideoFrame | GpuPreviewGroup;
  sampling?: ReviewExportSamplingFrame | null;
  scene: PreviewScene;
  geometry: ReviewPresentedGeometry;
  sourceTime: number;
  orientation?: GpuPreviewLayer['orientation'];
  sourceFilterReuseToken?: object | undefined;
  sourceFilterReuseMode?: NonNullable<GpuPreviewLayer['imageFilters']>['reuseMode'];
  dimensions: PreviewSceneDimensions;
  /** Ordinary live composition can omit an isolated full-weight window pass. */
  directLiveWindow?: boolean;
  /** Omit the full-canvas background so a camera split can warp only the primary foreground. */
  omitBackground?: boolean;
  /** Defer spotlights until after stationary background + split foreground composition. */
  omitSpotlights?: boolean;
  /** Announced annotation material raster, independent of the scalable draw target. */
  annotationDimensions?: PreviewSceneDimensions;
  playback?: boolean;
  prepareViewportText?: boolean;
  shareMotionMaterial?: boolean;
  base: ReviewPresentedGeometry['layout'];
  radius: number;
  header: ImageBitmap | null;
  artwork: Readonly<{
    background: HTMLCanvasElement;
    decoration: HTMLCanvasElement | null;
    rect: { x: number; y: number; width: number; height: number };
    backgroundRevision: number;
    uniformBackground?: boolean;
    retainedDrift: boolean;
    retainedWaveRaster?: PreviewSceneDimensions['backing'];
    backgroundSettings: PreviewScene['background'];
    backgroundImage?: ImageBitmap | null;
    decorationRevision: object;
    sharedDecoration?: boolean;
  }>;
  painter: ReturnType<typeof createReviewBackgroundPainter>;
  image: ImageBitmap | null;
  resultTime: number;
  omitAnnotationText: boolean;
  flatSample?: boolean;
  primitives: ReviewGpuPrimitives;
  cameraOverride?: QuickEditCameraTransform | undefined;
  fps?: number | undefined;
  annotations?: Parameters<typeof reviewGpuContentLayers>[0]['annotations'] | undefined;
  retainAnnotationBatch?:
    | Parameters<typeof reviewGpuContentLayers>[0]['retainAnnotationBatch']
    | undefined;
  admit?: Parameters<typeof reviewGpuContentLayers>[0]['admit'] | undefined;
  signal: AbortSignal;
}) {
  const {
    source,
    scene: currentScene,
    geometry: currentGeometry,
    sourceTime,
    orientation,
    dimensions,
    base,
    radius,
    header,
    artwork,
    resultTime,
    primitives,
    cameraOverride,
    fps,
    annotations,
    retainAnnotationBatch,
    admit,
    signal,
  } = args;
  const full = { x: 0, y: 0, ...dimensions.canonical };
  const bg = args.omitBackground ? null : buildReviewGpuBackgroundLayer(args);
  const resolvedCursor = resolveReviewCursorFrame({
    cursorMotions: currentScene.cursorMotions,
    cursorAppearance: currentScene.cursorAppearance,
    recordedFacts: currentScene.recordedCursor,
    sourceTime,
    resultTime: currentGeometry.resultTime,
  });
  const cursor = projectCursorArtwork(resolvedCursor, base.videoRect, currentScene.source.height);
  const visibleVideo = base.visibleVideoRect ?? base.videoRect;
  const originalLayers: GpuPreviewLayer[] = [
    ...(artwork.decoration
      ? [
          {
            source: artwork.decoration,
            rect: artwork.rect,
            inverse: identity,
            cache: {
              key: 'decoration',
              revision: artwork.decorationRevision,
              ...(artwork.sharedDecoration ? { deviceShared: true as const } : {}),
            },
          },
        ]
      : []),
    ...(header
      ? [
          {
            source: header,
            rect: {
              x: base.windowRect.x,
              y: base.windowRect.y,
              width: base.windowRect.width,
              height: visibleVideo.y - base.windowRect.y,
            },
            inverse: identity,
            clampSourceEdges: ['bottom'] as const,
            clip: { rect: base.windowRect, radius },
            cache: { key: 'header', revision: header },
          },
        ]
      : []),
    {
      source,
      ...reviewGpuVideoFiltering(args),
      rect: base.videoRect,
      inverse: identity,
      ...(orientation ? { orientation } : {}),
      clip: { rect: base.windowRect, radius },
    },
  ];
  const picture = originalLayers.at(-1)!;
  if (cursor)
    originalLayers.push({
      source: cursor.canvas,
      rect: cursor.rect,
      inverse: identity,
      clip: { rect: base.windowRect, radius },
      cache: { key: 'authored-cursor', revision: cursor.canvas },
    });
  const sourceExposures = new WeakMap<GpuPreviewLayer, number>();
  const original: GpuPreviewGroup = {
    kind: 'group',
    logical: dimensions.canonical,
    output: dimensions.canonical,
    layers: originalLayers,
  };
  const samples = cameraOverride
    ? [{ camera: currentGeometry.camera, alpha: 1 }]
    : quickEditMotionBlurCameras(currentScene.zoomRegions, currentGeometry.resultTime, {
        ...currentScene,
        output: dimensions.canonical,
      });
  const exposure: GpuPreviewLayer[] = [];
  const motionRaster =
    args.playback && samples.length > 1
      ? {
          width: Math.min(dimensions.backing.width, dimensions.canonical.width),
          height: Math.min(dimensions.backing.height, dimensions.canonical.height),
        }
      : dimensions.canonical;
  const singleExposure = samples.length === 1 && samples[0]!.alpha === 1;
  for (const [exposureIndex, sample] of samples.entries()) {
    const pose = reviewPresentedGeometry(
      currentScene,
      dimensions,
      currentGeometry.resultTime,
      sample.camera
    );
    const focus = pose.camera.spatial?.focus.some(
      (entry) => entry.settings.enabled && entry.weight > 0
    );
    const plane = reviewGpuSourcePlane(pose.layout, currentScene.background);
    const planeLayers = originalLayers.map((layer) => {
      if (cursor && resolvedCursor && layer.source === cursor.canvas)
        return {
          ...layer,
          rect: projectCursorArtwork(resolvedCursor, plane.video, currentScene.source.height)!.rect,
          clip: { rect: plane.clip, radius: radius * plane.clipScale },
        };
      if (layer.source === artwork.decoration)
        return { ...layer, rect: plane.shadowRect(artwork.rect) };
      if (layer.source === source)
        return {
          ...layer,
          rect: plane.video,
          clip: { rect: plane.clip, radius: radius * plane.clipScale },
        };
      if (layer.source === header)
        return {
          ...layer,
          rect: plane.header,
          clip: { rect: plane.clip, radius: radius * plane.clipScale },
        };
      return layer;
    });
    for (const layer of planeLayers)
      if (layer.source === source) sourceExposures.set(layer, exposureIndex);
    const planeSource: GpuPreviewGroup = {
      ...original,
      output: focus ? motionRaster : original.output,
      layers: planeLayers,
    };
    if (focus || samples.length > 1)
      exposure.push({
        source: planeSource,
        rect: full,
        inverse: plane.outerInverse,
        ...(focus ? { depth: { frame: pose.camera.spatial!, window: base.windowRect } } : {}),
        opacity: sample.alpha,
        ...(singleExposure ? {} : { blend: 'add' as const }),
      });
    else
      for (const layer of planeLayers) {
        const projected = {
          ...layer,
          inverse: plane.outerInverse,
          opacity: sample.alpha,
          ...(samples.length > 1 ? { blend: 'add' as const } : {}),
        };
        if (layer.source === source) sourceExposures.set(projected, exposureIndex);
        exposure.push(projected);
      }
  }
  const window: GpuPreviewGroup = {
    kind: 'group',
    output: dimensions.backing,
    logical: dimensions.canonical,
    layers:
      args.shareMotionMaterial &&
      !args.sampling &&
      !cameraOverride &&
      !(currentScene.sourceFilters && hasSourceImageFilters(currentScene.sourceFilters))
        ? prepareReviewMotionMaterial(exposure, dimensions)
        : exposure,
  };
  const rawMain: GpuPreviewGroup = {
    kind: 'group',
    output: dimensions.backing,
    logical: dimensions.canonical,
    layers: bg
      ? [bg, { source: window, rect: full, inverse: identity }]
      : [{ source: window, rect: full, inverse: identity }],
  };
  let sourceDensity = 1;
  const sampled = (
    root: GpuPreviewGroup,
    demandFor: (index: number) => string
  ): GpuPreviewGroup => {
    const sampling = args.sampling;
    if (!sampling) return root;
    const groups = new WeakMap<GpuPreviewGroup, { group: GpuPreviewGroup; density: number }>();
    const visit = (group: GpuPreviewGroup): { group: GpuPreviewGroup; density: number } => {
      const retained = groups.get(group);
      if (retained) return retained;
      let density = 0;
      const layers = group.layers.flatMap((layer): GpuPreviewLayer[] => {
        if (layer.source === source) {
          const id = demandFor(sourceExposures.get(layer) ?? 0);
          // A lens outside the source aperture retains the header and artwork, without video.
          if (!sampling.plan.demands.some((demand) => demand.id === id)) return [];
          const prepared = preparedSourceGpuLayers(
            sampling.sampling,
            id,
            layer.rect,
            currentScene.sourceFilters,
            currentGeometry.resultTime
          );
          if (!prepared) return [layer];
          density = Math.max(density, prepared.density);
          const { orientation: _orientation, ...placement } = layer;
          return prepared.layers.map((tile) => ({
            ...placement,
            ...tile,
            inverse: layer.inverse,
            ...(layer.clip ? { clip: layer.clip } : {}),
          }));
        }
        if ('kind' in layer.source && layer.source.kind === 'group') {
          const child = visit(layer.source);
          density = Math.max(density, child.density);
          return [{ ...layer, source: child.group }];
        }
        return [layer];
      });
      const result = {
        group: {
          ...group,
          layers,
        },
        density,
      };
      groups.set(group, result);
      return result;
    };
    const result = visit(root);
    sourceDensity = Math.max(sourceDensity, result.density);
    return result.group;
  };
  const main = sampled(rawMain, (index) => `body:${index}`);
  const focused = args.omitSpotlights
    ? main
    : reviewGpuSpotlightLayers({
        scene: currentScene,
        dimensions,
        geometry: currentGeometry,
        source: main,
        sourceForLens: (index) =>
          sampled(rawMain, (exposure) => `scene:${index}${exposure ? `:${exposure}` : ''}`),
        projection: reviewPresentedStageProjection(currentGeometry, dimensions.canonical),
        primitives,
      });
  const contentPlane = reviewGpuSourcePlane(currentGeometry.layout, currentScene.background);
  const overlays = await reviewGpuContentLayers({
    scene: currentScene,
    dimensions,
    ...(args.annotationDimensions ? { annotationDimensions: args.annotationDimensions } : {}),
    base,
    geometry: currentGeometry,
    annotationTextTime: resultTime,
    includeAnnotationText: !args.omitAnnotationText,
    flatSample: args.flatSample === true,
    prepareViewportText: args.prepareViewportText === true,
    sourceTime,
    fps: fps ?? 30,
    original,
    picture,
    originalForLens: (index) => sampled(original, () => `click:${index}`),
    primitives,
    annotations: annotations ?? null,
    ...(retainAnnotationBatch ? { retainAnnotationBatch } : {}),
    admit: admit ?? (() => {}),
    signal,
    sourceClip: {
      rect: contentPlane.sourceClip,
      radius: (radius * contentPlane.clipScale) / contentPlane.innerScale,
    },
  });
  let mainLayers =
    focused === main ? main.layers : [{ source: focused, rect: full, inverse: identity }];
  if (
    args.directLiveWindow &&
    !args.sampling &&
    focused === main &&
    singleExposure &&
    window.layers.every((layer) => !layer.blend || layer.blend === 'over') &&
    (bg ? 1 : 0) +
      window.layers.length +
      overlays.contentLayers.length +
      overlays.viewportLayers.length <=
      GPU_PREVIEW_LIMITS.layersPerPass
  ) {
    // Full-weight source-over layers do not need a separate transparent destination.
    mainLayers = bg ? [bg, ...window.layers] : [...window.layers];
  }
  return {
    kind: 'group' as const,
    output: dimensions.backing,
    logical: dimensions.canonical,
    layers: resolveGpuPreviewGroupRasters({
      layers: [...mainLayers, ...overlays.contentLayers, ...overlays.viewportLayers],
      output: dimensions.backing,
      logical: dimensions.canonical,
      sourceDensity,
    }),
  };
}
