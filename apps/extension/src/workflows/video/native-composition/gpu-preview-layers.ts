import { liveRegionLayers } from '../../../features/video/composition/draw/live-region';
import { sourceImageFilterPlaneSize } from '../../../features/image-filters/contract';
import { sceneOverlayFrames } from '../../../features/video/composition/timeline/frame';
import { nativeCameraUsesDepth } from './frame-plan';
import type { SceneSpotlightMaterialSource } from '../../../features/video/composition/draw/spotlight-material';
import type { GlTrackNode } from '../../../features/video/project/transition/gl-track-plan';
import { resolveGpuPreviewGroupRasters } from '../../../features/video/composition/canvas/gpu-preview-plan';
import { projectInteriorGpuLayer } from '../../../features/video/composition/canvas/gpu-preview-bounds';
import { getCanvasPointsBounds } from '@sniptale/runtime-contracts/canvas-interactions';
import type {
  EffectRuntimeGpuPreparedComposition,
  EffectRuntimeGpuPreparedFrame,
  EffectRuntimeRenderedFrame,
} from '../../../features/video/composition/effect-runtime/runtime/types';
import {
  assertEffectRasterDimensions,
  EFFECT_RUNTIME_RESOURCE_LIMITS,
  EffectRuntimeResourceError,
} from '../../../features/video/composition/effect-runtime/runtime/resource-limits';
import type { EffectRuntimeInputComposition } from '../../../features/video/composition/effect-runtime/frame/inputs';
import {
  getFittedMediaWindowFrame,
  getFittedMediaContentFrame,
} from '../../../features/video/composition/draw/fitted-media';
import { roundedWindowRadius } from '../../../features/video/project/window-geometry';
import {
  createNativeGpuVideoLayerBuilder,
  nativeWindowRaster,
  windowMaterial,
  NATIVE_WINDOW_PADDING as PADDING,
  type NativeGpuSourceMaterial,
} from './gpu-preview-video';
import type {
  GpuPreviewGroup,
  GpuPreviewLayer,
} from '../../../features/video/composition/canvas/gpu-preview';
import type {
  VideoCompositionFrame,
  VideoCompositionCameraState,
  VideoCompositionVisualLayer,
} from '../../../features/video/composition/types';
import {
  isVideoCompositionFrameSource,
  type VideoCompositionMediaSource,
} from '../../../features/video/composition/draw/media-source';
import { resolveVideoSourceLensPaintBounds } from '../../../features/video/composition/draw/video';
import type { EffectRuntimeRenderedComposition } from '../../../features/video/composition/effect-runtime';
import {
  drawCompositionVisualLayer,
  drawTransitionOverlay,
  hasEffectRuntimeTransitionFrame,
} from '../../../features/video/composition/draw';
import {
  resolveEffectRuntimeVisualLayerFrame,
  resolveEffectRuntimeVisualLayers,
} from '../../../features/video/composition/draw/effect-runtime';
import {
  shouldLockVisualLayerToViewport,
  cameraForLayer,
  segmentVisualLayersByViewportLock,
} from '../../../features/video/composition/motion/layer-camera';
import {
  resolveOrderedVisualPassLayers,
  resolveVisualStateSourceSpotlights,
  splitVisualLayersForSourceSpotlights,
} from '../../../features/video/composition/visual-pass-layers';
import {
  motionCameraPlaneTransform,
  motionCameraProjection,
} from '../../../features/video/composition/motion/spatial';
import {
  invertQuickEditProjection,
  multiplyQuickEditProjections,
  projectQuickEditPoint,
  type QuickEditHomography,
} from '../../../features/video/composition/motion/spatial-geometry';
import {
  createSceneSpotlightMasks,
  type SceneSpotlightLayer,
} from '../../../features/video/composition/draw/spotlight';
import { resolveCompositionSceneSpotlights } from '../../../features/video/composition/draw/project-spotlight';
import {
  drawActionCompositionState,
  drawSceneActionCompositionStates,
  resolveActionCompositionPaintBounds,
} from '../../../features/video/composition/draw/effects/actions';
import {
  drawCursorCompositionState,
  resolveCursorCompositionPaintBounds,
} from '../../../features/video/composition/draw/effects/cursor';
import { resolveCompositionPaintBounds } from '../../../features/video/composition/draw/paint-bounds';

import {
  cameraSplitScreenInverse,
  resolveActiveCameraSplit,
} from '../../../features/video/composition/camera-split';
import { hasCameraSplitScreenTransform } from '../../../features/video/project/camera/split';
import type { resolveVideoCompositionRenderPasses } from '../../../features/video/composition/timeline/render';
import type { PreviewSceneRenderInput as Input } from './types';
import { resolvePreviewCompositionFrameSize } from './canvas';

type Passes = ReturnType<typeof resolveVideoCompositionRenderPasses>;
type Layer = VideoCompositionVisualLayer;
const IDENTITY: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function integerArtworkBounds(bounds: GpuPreviewLayer['rect'] | null) {
  if (
    !bounds ||
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  )
    return null;
  const x = Math.floor(bounds.x),
    y = Math.floor(bounds.y);
  const right = Math.ceil(bounds.x + bounds.width),
    bottom = Math.ceil(bounds.y + bounds.height);
  if (!Number.isFinite(right) || !Number.isFinite(bottom) || right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

function layerProjection(layer: Layer): QuickEditHomography {
  const state = layer.renderState;
  const angle = (layer.rotation * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const x = layer.x + layer.width / 2,
    y = layer.y + layer.height / 2;
  const a = state.scaleX * c,
    b = -state.scaleX * s,
    d = state.scaleY * s,
    e = state.scaleY * c;
  return [
    a,
    b,
    x + state.translateX - a * x - b * y,
    d,
    e,
    y + state.translateY - d * x - e * y,
    0,
    0,
    1,
  ];
}

/** Describes ordered GPU work; vector artwork and alpha masks never read back video pixels. */
export async function buildNativeGpuPreviewLayers(args: {
  preparedScene?: boolean;
  borderInk?: (color: string) => GpuPreviewLayer;
  spotlightMaterial?: SceneSpotlightMaterialSource;
  sourceMask?: NativeGpuSourceMaterial;
  sourceDecoration?: NativeGpuSourceMaterial;
  sourceHeader?: NativeGpuSourceMaterial;
  annotationMask?: NativeGpuSourceMaterial;
  snapshotGroup?: (group: GpuPreviewGroup) => Promise<ImageBitmap>;
  inputComposition?: EffectRuntimeInputComposition;
  input: Input;
  passes: Passes;
  sources: ReadonlyMap<string, VideoFrame>;
  sourceForFrame?: (
    frame: Pick<VideoCompositionFrame, 'visualLayers'>,
    time: number,
    layers?: readonly Layer[],
    demand?: string
  ) => {
    frames: ReadonlyMap<string, VideoFrame>;
    media: ReadonlyMap<string, VideoCompositionMediaSource>;
    sourceRasterScale?: (clipId: string) => number | undefined;
  };
  media: ReadonlyMap<string, VideoCompositionMediaSource>;
  effects?: EffectRuntimeRenderedComposition | EffectRuntimeGpuPreparedComposition;
  background: GpuPreviewLayer | null;
  viewportBorders?: readonly GpuPreviewLayer[];
}) {
  const { input, passes } = args;
  const logical = args.inputComposition?.dimensions ?? {
    width: input.project.width,
    height: input.project.height,
  };
  const output =
    args.inputComposition?.renderDimensions ?? resolvePreviewCompositionFrameSize(input) ?? logical;
  const retained: Array<{ release(): void }> = [];
  let sourceDensity = 1;
  const dense = (layers: readonly GpuPreviewLayer[], futureScale = 1) =>
    resolveGpuPreviewGroupRasters({ layers, output, logical, sourceDensity, futureScale });
  let snapshotBytes = 0;
  let snapshotEntries = 0;
  const snapshot = async (group: GpuPreviewGroup, futureScale = 1) => {
    const prepared = dense(
      [{ source: group, rect: { x: 0, y: 0, ...group.logical }, inverse: IDENTITY }],
      futureScale
    )[0]!.source;
    if (!('kind' in prepared) || prepared.kind !== 'group')
      throw new Error('GPU exposure group is unavailable.');
    group = prepared;
    const bytes = assertEffectRasterDimensions(group.output.width, group.output.height) * 4;
    if (
      snapshotBytes + bytes > EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes ||
      snapshotEntries >= EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterEntries
    )
      throw new EffectRuntimeResourceError();
    if (!args.snapshotGroup) throw new Error('GPU exposure snapshot capability is unavailable.');
    snapshotBytes += bytes;
    snapshotEntries++;
    const bitmap = await args.snapshotGroup(group);
    retained.push({
      release() {
        bitmap.close();
        snapshotBytes -= bytes;
        snapshotEntries--;
      },
    });
    return bitmap;
  };
  const release = () => {
    for (const resource of retained.splice(0)) resource.release();
  };
  const measure = input.canvas.ownerDocument.createElement('canvas');
  measure.width = measure.height = 1;
  const metrics = measure.getContext('2d');
  if (!metrics) throw new Error('Preview geometry metrics are unavailable.');
  let paintBounds: ReturnType<typeof resolveCompositionPaintBounds>;
  try {
    const layers = [passes.overlayFrame, ...passes.visualPasses.map((pass) => pass.frame)].flatMap(
      (frame) => frame.visualLayers
    );
    const sourceFeedbackBounds = new Map<Layer, GpuPreviewLayer['rect']>();
    for (const layer of layers) {
      if (layer.kind !== 'video') continue;
      const owner = passes.visualPasses.find((pass) => pass.frame.visualLayers.includes(layer));
      const selected = args.sourceForFrame?.(
        owner?.frame ?? passes.overlayFrame,
        owner?.time ?? input.currentTime,
        [layer]
      );
      const borrowed = (selected?.media ?? args.media).get(layer.clipId),
        frame = (selected?.frames ?? args.sources).get(layer.clipId);
      const source =
        borrowed instanceof HTMLVideoElement || isVideoCompositionFrameSource(borrowed)
          ? borrowed
          : frame
            ? { sourceWidth: frame.displayWidth, sourceHeight: frame.displayHeight }
            : null;
      if (!source) continue;
      const bounds = resolveVideoSourceLensPaintBounds(layer, source, 1, input.imageBank);
      if (bounds) sourceFeedbackBounds.set(layer, bounds);
    }
    paintBounds = resolveCompositionPaintBounds({
      context: metrics,
      layers,
      output: logical,
      rasterScale: 1,
      sourceFeedbackBounds,
      ...(args.inputComposition
        ? { frames: args.inputComposition.frames }
        : args.effects
          ? { frames: args.effects.overlayFrames }
          : {}),
    });
  } finally {
    measure.width = measure.height = 0;
  }
  const extraBounds = passes.overlayFrame.actions.flatMap((action) => {
    const bounds = integerArtworkBounds(resolveActionCompositionPaintBounds(action, 1));
    return bounds ? [bounds] : [];
  });
  const cursors = sceneOverlayFrames(passes.overlayFrame).flatMap(({ cursor, camera }) => {
    if (!cursor?.visible) return [];
    const bounds = integerArtworkBounds(resolveCursorCompositionPaintBounds(cursor));
    if (bounds) extraBounds.push(bounds);
    return [{ cursor, camera, bounds }];
  });
  const left = Math.floor(Math.min(-PADDING, paintBounds.x, ...extraBounds.map((rect) => rect.x)));
  const top = Math.floor(Math.min(-PADDING, paintBounds.y, ...extraBounds.map((rect) => rect.y)));
  const right = Math.ceil(
    Math.max(
      logical.width + PADDING,
      paintBounds.x + paintBounds.width,
      ...extraBounds.map((rect) => rect.x + rect.width)
    )
  );
  const bottom = Math.ceil(
    Math.max(
      logical.height + PADDING,
      paintBounds.y + paintBounds.height,
      ...extraBounds.map((rect) => rect.y + rect.height)
    )
  );
  const plane = { x: left, y: top, width: right - left, height: bottom - top };
  const raster = (
    paint: (context: CanvasRenderingContext2D) => void,
    padded = false,
    artworkBounds?: GpuPreviewLayer['rect'] | null
  ): GpuPreviewLayer => {
    const bounds = artworkBounds ?? (padded ? plane : { x: 0, y: 0, ...logical });
    const canvas = input.canvas.ownerDocument.createElement('canvas');
    const size = nativeWindowRaster(input.project, bounds);
    canvas.width = size.width;
    canvas.height = size.height;
    retained.push({
      release() {
        canvas.width = canvas.height = 0;
      },
    });
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Preview artwork is unavailable.');
    if (size.width < bounds.width || size.height < bounds.height)
      context.scale(size.width / bounds.width, size.height / bounds.height);
    context.translate(-bounds.x, -bounds.y);
    paint(context);
    return { source: canvas, rect: bounds, inverse: IDENTITY };
  };
  const groupBounds = (padded: boolean, artworkBounds?: GpuPreviewLayer['rect']) => {
    if (!artworkBounds) return padded ? plane : { x: 0, y: 0, ...logical };
    const roi = integerArtworkBounds(artworkBounds);
    if (!roi) return plane;
    const x = Math.max(roi.x, plane.x),
      y = Math.max(roi.y, plane.y);
    const right = Math.min(roi.x + roi.width, plane.x + plane.width),
      bottom = Math.min(roi.y + roi.height, plane.y + plane.height);
    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : plane;
  };
  const group = (
    layers: readonly GpuPreviewLayer[],
    padded = false,
    artworkBounds?: GpuPreviewLayer['rect']
  ): GpuPreviewGroup => {
    const bounds = groupBounds(padded, artworkBounds);
    const translate: QuickEditHomography = [1, 0, bounds.x, 0, 1, bounds.y, 0, 0, 1];
    return {
      kind: 'group',
      output: padded || artworkBounds ? nativeWindowRaster(input.project, bounds) : output,
      logical: { width: bounds.width, height: bounds.height },
      layers:
        padded || artworkBounds
          ? layers.map((layer) => ({
              ...layer,
              inverse: multiplyQuickEditProjections(layer.inverse, translate),
            }))
          : layers,
    };
  };
  const groupLayer = (
    layers: readonly GpuPreviewLayer[],
    padded = false,
    artworkBounds?: GpuPreviewLayer['rect']
  ): GpuPreviewLayer => ({
    source: group(layers, padded, artworkBounds),
    rect: groupBounds(padded, artworkBounds),
    inverse: IDENTITY,
  });
  const cameraLayers = (
    layers: readonly GpuPreviewLayer[],
    camera: VideoCompositionCameraState,
    sharp = false
  ): GpuPreviewLayer[] => {
    const projection = motionCameraProjection(camera) ?? [
      camera.scale,
      0,
      -camera.viewportX * camera.scale,
      0,
      camera.scale,
      -camera.viewportY * camera.scale,
      0,
      0,
      1,
    ];
    const inverse = invertQuickEditProjection(projection);
    if (!inverse) throw new Error('Preview projection is unavailable.');
    const spatial = camera.spatial;
    const depth = !sharp && nativeCameraUsesDepth(camera);
    // Over is pointwise under the same homography; masks/erase/add retain their isolated target.
    if (!depth && layers.every((layer) => layer.blend === undefined || layer.blend === 'over')) {
      return layers.map((layer) => ({
        ...layer,
        inverse: multiplyQuickEditProjections(layer.inverse, inverse),
      }));
    }
    const transform = motionCameraPlaneTransform(camera);
    const planeInverse = transform ? invertQuickEditProjection(transform) : null;
    return [
      {
        ...groupLayer(layers, true),
        inverse,
        ...(depth && spatial
          ? {
              depth: {
                frame: spatial,
                window: spatial.reference,
                ...(planeInverse ? { planeInverse } : {}),
              },
            }
          : {}),
      },
    ];
  };
  const spotlight = (
    layers: readonly GpuPreviewLayer[],
    frames: readonly (SceneSpotlightLayer & { sourceDemand?: string })[],
    blurBackdrop?: readonly GpuPreviewLayer[]
  ): GpuPreviewLayer[] => {
    if (!frames.length) return [...layers];
    const snapshot = groupLayer(layers);
    const result = [snapshot];
    for (const frame of frames) {
      if (!frame.lens || frame.lens.scale <= 1) continue;
      const opening = frame.opening;
      const points = [
        { x: opening.x, y: opening.y },
        { x: opening.x + opening.width, y: opening.y },
        { x: opening.x + opening.width, y: opening.y + opening.height },
        { x: opening.x, y: opening.y + opening.height },
      ].map((point) => (frame.projection ? projectQuickEditPoint(frame.projection, point) : point));
      if (points.some((point) => !point)) throw new Error('Lens projection is unavailable.');
      const bounds = getCanvasPointsBounds(points.map((point) => point!));
      const mask = createSceneSpotlightMasks(logical, [
        {
          ...frame,
          dim: 1,
          blur: 0,
          protectionOpening: frame.opening,
          protectionRadius: frame.radius,
          presence: 1,
        },
      ]);
      retained.push({ release: mask.dispose });
      const openingMask = raster((context) => {
        context.fillStyle = '#fff';
        context.fillRect(0, 0, logical.width, logical.height);
        context.globalCompositeOperation = 'destination-out';
        context.drawImage(mask.dim, 0, 0);
      });
      const lens: GpuPreviewLayer = {
        ...(frame.sourceDemand
          ? groupLayer(video.forDemand(blurBackdrop ?? layers, frame.sourceDemand))
          : blurBackdrop
            ? groupLayer(blurBackdrop)
            : snapshot),
        ...(sourceDensity > 1
          ? {
              clip: {
                rect: {
                  x: bounds.x - (2 * logical.width) / mask.dim.width,
                  y: bounds.y - (2 * logical.height) / mask.dim.height,
                  width: bounds.width + (4 * logical.width) / mask.dim.width,
                  height: bounds.height + (4 * logical.height) / mask.dim.height,
                },
                radius: 0,
                shape: 'hard-rect' as const,
              },
            }
          : {}),
        lens: {
          bounds,
          scale: frame.lens.scale,
          optics: frame.lens.optics,
          edgeWidth: frame.lens.edgeWidth ?? 8,
          corner:
            frame.lens.shape === 'circle'
              ? 'circle'
              : Math.min(
                  1,
                  frame.radius / Math.max(0.001, Math.min(opening.width, opening.height) / 2)
                ),
        },
      };
      result.push(groupLayer([lens, { ...openingMask, blend: 'mask' }]));
    }
    const masked = frames.filter((frame) => frame.dim > 0 || frame.blur > 0);
    if (!masked.length) return result;
    const masks = (args.spotlightMaterial ?? createSceneSpotlightMasks)(logical, masked);
    retained.push({ release: masks.dispose });
    if (masks.radius > 0)
      result.push(
        groupLayer([
          { ...(blurBackdrop ? groupLayer(blurBackdrop) : snapshot), blur: masks.radius },
          {
            source: masks.blur,
            ...(masks.cache ? { cache: masks.cache.blur } : {}),
            rect: { x: 0, y: 0, ...logical },
            inverse: IDENTITY,
            blend: 'mask',
          },
        ])
      );
    if (frames.some((frame) => frame.dim > 0))
      result.push({
        source: masks.dim,
        ...(masks.cache ? { cache: masks.cache.dim } : {}),
        rect: { x: 0, y: 0, ...logical },
        inverse: IDENTITY,
      });
    return result;
  };

  const video = createNativeGpuVideoLayerBuilder({
    preparedScene: args.preparedScene === true,
    ...(args.borderInk ? { borderInk: args.borderInk } : {}),
    select: (layer, frame, time, demand) =>
      args.sourceForFrame?.(frame, time, [layer], demand) ?? {
        frames: args.sources,
        media: args.media,
      },
    imageBank: input.imageBank,
    density: (value) => {
      sourceDensity = Math.max(sourceDensity, value);
    },
    inverse: (layer) => invertQuickEditProjection(layerProjection(layer)),
    raster,
    groupLayer,
    spotlight,
    ownerDocument: input.canvas.ownerDocument,
    plane,
    retain: (lease) => retained.push(lease),
    ...(args.sourceMask ? { sourceMask: windowMaterial(input.project, args.sourceMask) } : {}),
    ...(args.sourceDecoration
      ? { sourceDecoration: windowMaterial(input.project, args.sourceDecoration) }
      : {}),
    ...(args.sourceHeader ? { sourceHeader: args.sourceHeader } : {}),
  });
  const annotationMask = args.annotationMask && windowMaterial(input.project, args.annotationMask);
  const paintLayers = (
    layers: readonly Layer[],
    frames:
      | ReadonlyMap<string, EffectRuntimeRenderedFrame | EffectRuntimeGpuPreparedFrame>
      | undefined,
    frameActionOwners?: ReadonlySet<string>,
    sourceFrame = args.inputComposition?.scene?.frame ?? passes.overlayFrame,
    sourceTime = args.inputComposition?.time ?? input.currentTime
  ) => {
    const drawn = new Set<string>();
    const content: GpuPreviewLayer[] = [];
    const sharp: GpuPreviewLayer[] = [];
    const explicitActions = new Set([
      ...(frameActionOwners ?? []),
      ...layers.filter((layer) => layer.effectActionsOnly).map((layer) => layer.clipId),
    ]);
    for (const layer of layers) {
      const selected = resolveEffectRuntimeVisualLayerFrame<
        EffectRuntimeRenderedFrame | EffectRuntimeGpuPreparedFrame
      >(frames, layer);
      const repeated = selected?.deduplicationKey && drawn.has(selected.deduplicationKey);
      if (selected?.deduplicationKey) drawn.add(selected.deduplicationKey);
      let body: GpuPreviewLayer[];
      if (selected) {
        const frame = selected.frame;
        if (input.preparedFrame?.sourceFrames?.sampling)
          sourceDensity = Math.max(
            sourceDensity,
            frame.width / frame.logicalWidth,
            frame.height / frame.logicalHeight
          );
        if ('retain' in frame && !repeated) retained.push(frame.retain());
        if (repeated) body = [];
        else
          body = [
            buildNativeGpuEffectLayer({
              preparedScene: args.preparedScene === true,
              layer,
              frame,
              fullFrame: selected.fullFrame,
              plane,
              planeRaster: nativeWindowRaster(input.project, plane),
              mask(key, paint) {
                const coverage = annotationMask?.(input.canvas.ownerDocument, plane, key, paint);
                if (coverage) retained.push(coverage);
                return coverage?.layer ?? raster(paint, true);
              },
            }),
          ];
      } else if (layer.kind === 'shape' && layer.clip.rectangle?.live) {
        const owner = layer.sampleOwner;
        if (!owner) continue;
        const selectedSource = args.sourceForFrame?.(sourceFrame, sourceTime, [owner]) ?? {
          frames: args.sources,
          media: args.media,
        };
        const source = selectedSource.frames.get(owner.clipId);
        const original = selectedSource.media.get(owner.clipId);
        const inverse = invertQuickEditProjection(layerProjection(layer));
        if (!source || !inverse) continue;
        const borrowed = isVideoCompositionFrameSource(original) ? original : undefined;
        const orientation = borrowed?.orientation;
        const size = {
          width: borrowed?.sourceWidth ?? source.displayWidth,
          height: borrowed?.sourceHeight ?? source.displayHeight,
        };
        const stack = owner.clip.sourceFilters;
        const picture = {
          source,
          ...(orientation ? { orientation } : {}),
          ...(stack
            ? {
                imageFilters: {
                  stack,
                  projectTime: sourceTime,
                  logical: sourceImageFilterPlaneSize(size, orientation?.rotation),
                },
              }
            : {}),
        };
        body = liveRegionLayers(
          { ...size, picture, crop: owner.clip.sourceCrop, isolateSample: layer.isolateSample },
          layer.clip.rectangle.live,
          { x: layer.x, y: layer.y, width: layer.width, height: layer.height },
          layer.clip.style.borderRadius,
          inverse,
          layer.opacity,
          (size, paint) => ({ source: raster(paint, false, { x: 0, y: 0, ...size }).source })
        );
      } else
        body =
          layer.kind === 'video'
            ? video({ ...layer, actions: [] }, layer, sourceFrame, sourceTime)
            : [
                raster(
                  (context) =>
                    drawCompositionVisualLayer(context, layer, 1, 1, input.imageBank, args.media),
                  true
                ),
              ];
      if (!layer.effectActionsOnly) {
        content.push(...body);
        if (sharp.length) sharp.push({ ...groupLayer(body, true), blend: 'erase' });
      }
      if (
        layer.kind === 'video' &&
        (layer.actions?.length || (layer.deferSourceBorders && layer.borders?.length)) &&
        (layer.effectActionsOnly || !explicitActions.has(layer.clipId))
      ) {
        sharp.push(...video({ ...layer, effectActionsOnly: true }, layer, sourceFrame, sourceTime));
      }
    }
    return { content, sharp };
  };
  const mergeSharp = (painted: ReturnType<typeof paintLayers>) => {
    if (!painted.sharp.length) return painted.content;
    let bounds: GpuPreviewLayer['rect'] | undefined;
    if (
      painted.sharp.every(
        (layer) =>
          !layer.blur &&
          !layer.cssFilter &&
          !layer.depth &&
          layer.inverse.every((value, index) => value === IDENTITY[index])
      )
    ) {
      const x = Math.min(...painted.sharp.map((layer) => layer.rect.x)) - 2;
      const y = Math.min(...painted.sharp.map((layer) => layer.rect.y)) - 2;
      bounds = {
        x,
        y,
        width: Math.max(...painted.sharp.map((layer) => layer.rect.x + layer.rect.width)) - x + 2,
        height: Math.max(...painted.sharp.map((layer) => layer.rect.y + layer.rect.height)) - y + 2,
      };
    }
    return [...painted.content, groupLayer(painted.sharp, true, bounds)];
  };
  const sceneSpotlights = (
    project: Parameters<typeof resolveCompositionSceneSpotlights>[0]['project'],
    frame: Parameters<typeof resolveCompositionSceneSpotlights>[0]['frame'],
    afterClipId?: string
  ) =>
    (frame.sceneSpotlights ?? [])
      .filter((state) => state.afterClipId === afterClipId)
      .flatMap((state) =>
        resolveCompositionSceneSpotlights({
          project,
          frame: { ...frame, sceneSpotlights: [state] },
          images: input.imageBank,
          viewport: { x: 0, y: 0, ...logical },
          composition: { x: 0, y: 0, scale: 1 },
          transform: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
        }).map((resolved) => ({ ...resolved, sourceDemand: `sceneLens:${state.id}` }))
      );
  const sceneMasks = (
    layers: readonly GpuPreviewLayer[],
    afterClipId?: string,
    frame = passes.overlayFrame,
    backdrop?: readonly GpuPreviewLayer[]
  ) =>
    spotlight(
      layers,
      sceneSpotlights(input.project, frame, afterClipId),
      backdrop ? [...backdrop, ...layers] : undefined
    );
  try {
    if (args.inputComposition) {
      const request = args.inputComposition;
      const members = new Set(request.layers.map((layer) => layer.clipId));
      let result: GpuPreviewLayer[] = [];
      const selected = resolveEffectRuntimeVisualLayers([...request.layers], request.frames);
      const segments =
        request.applyCamera && request.camera
          ? segmentVisualLayersByViewportLock(selected, request.camera)
          : [{ isLocked: true, layers: selected }];
      for (const segment of segments)
        for (const part of splitVisualLayersForSourceSpotlights(
          segment.layers,
          request.applyCamera ? request.scene?.frame.sceneSpotlights : undefined
        )) {
          const painted = paintLayers(part.layers, request.frames);
          const items = mergeSharp(painted);
          result.push(
            ...(!segment.isLocked && request.camera
              ? cameraLayers(items, cameraForLayer(request.camera, part.layers[0]))
              : items)
          );
          if (part.afterClipId && request.scene) {
            const scene = request.scene;
            const idx = scene.frame.visualLayers.findIndex(
              (layer) => layer.clipId === part.afterClipId
            );
            const lower = scene.frame.visualLayers
              .slice(0, Math.max(0, idx))
              .filter((layer) => !members.has(layer.clipId))
              .map((layer) => (layer.kind === 'video' ? { ...layer, actions: [] } : layer));
            const lowerLayers = resolveEffectRuntimeVisualLayers(lower, request.frames);
            const lowerSegments = request.camera
              ? segmentVisualLayersByViewportLock(lowerLayers, request.camera)
              : [{ isLocked: true, layers: lowerLayers }];
            const underlay: GpuPreviewLayer[] = args.background ? [args.background] : [];
            for (const lowerSegment of lowerSegments) {
              const lowerPaint = mergeSharp(paintLayers(lowerSegment.layers, request.frames));
              underlay.push(
                ...(!lowerSegment.isLocked && request.camera
                  ? cameraLayers(lowerPaint, cameraForLayer(request.camera, lowerSegment.layers[0]))
                  : lowerPaint)
              );
            }
            underlay.push(...result);
            result = spotlight(
              result,
              sceneSpotlights(scene.project, scene.frame, part.afterClipId),
              underlay
            );
          }
        }
      return { layers: dense(result), release };
    }
    const split = resolveActiveCameraSplit(
      input.project,
      input.currentTime,
      passes.overlayFrame.visualLayers
    );
    const splitTransformsScreen = hasCameraSplitScreenTransform(split?.screen);
    let layers: GpuPreviewLayer[] =
      !splitTransformsScreen && args.background ? [args.background] : [];
    const orderedLayers = resolveEffectRuntimeVisualLayers(
      passes.overlayFrame.visualLayers.filter((layer) => layer.clipId !== split?.clipId),
      args.effects?.overlayFrames
    );
    const renderOrdered = async (
      stateLayers: Layer[],
      initial: GpuPreviewLayer[],
      sceneFrame = passes.overlayFrame,
      backdrop?: readonly GpuPreviewLayer[]
    ): Promise<GpuPreviewLayer[]> => {
      let composed = initial;
      // Explicit source feedback can follow a viewport-locked group in another camera segment.
      const frameActionOwners = new Set(
        stateLayers.filter((layer) => layer.effectActionsOnly).map((layer) => layer.clipId)
      );
      const segments = segmentVisualLayersByViewportLock(stateLayers, passes.overlayFrame.camera);
      for (const segment of segments)
        for (const part of splitVisualLayersForSourceSpotlights(
          segment.layers,
          sceneFrame.sceneSpotlights
        )) {
          if (segment.isLocked)
            composed.push(
              ...mergeSharp(
                paintLayers(part.layers, args.effects?.overlayFrames, frameActionOwners)
              )
            );
          else {
            const exposure: GpuPreviewLayer[] = [];
            for (const pass of passes.visualPasses) {
              await args.effects?.prepareVisualPass?.(pass.time);
              const frameLayers = paintLayers(
                resolveOrderedVisualPassLayers(part.layers, pass.frame.visualLayers),
                args.effects?.framesByTime.get(pass.time),
                frameActionOwners,
                pass.frame,
                pass.time
              );
              const camera = cameraForLayer(pass.frame.camera, part.layers[0]);
              const projected = cameraLayers(frameLayers.content, camera);
              if (frameLayers.sharp.length)
                projected.push(...cameraLayers(frameLayers.sharp, camera, true));
              if (passes.visualPasses.length === 1 && pass.alpha === 1) exposure.push(...projected);
              else {
                const exposureLayer: GpuPreviewLayer = {
                  ...groupLayer(projected),
                  opacity: pass.alpha,
                  blend: passes.visualPasses.length > 1 ? 'add' : 'over',
                };
                if (
                  args.effects?.prepareVisualPass &&
                  !('kind' in args.effects) &&
                  passes.visualPasses.length > 1 &&
                  pass.time !== input.currentTime
                ) {
                  if (!('kind' in exposureLayer.source) || exposureLayer.source.kind !== 'group')
                    throw new Error('GPU exposure group is unavailable.');
                  const group = exposureLayer.source;
                  exposureLayer.source = await snapshot(group);
                  if (input.preparedFrame?.sourceFrames?.sampling) {
                    const variants = new Map<string, GpuPreviewLayer>();
                    for (const state of sceneFrame.sceneSpotlights ?? []) {
                      const id = `sceneLens:${state.id}`;
                      if (
                        !sceneSpotlights(input.project, sceneFrame, state.afterClipId).some(
                          (frame) => frame.sourceDemand === id && frame.lens && frame.lens.scale > 1
                        )
                      )
                        continue;
                      const futureLens = sceneSpotlights(
                        input.project,
                        sceneFrame,
                        state.afterClipId
                      ).find((frame) => frame.sourceDemand === id)?.lens;
                      const source = await snapshot(
                        {
                          ...group,
                          layers: video.forDemand(group.layers, id),
                        },
                        futureLens?.scale ?? 1
                      );
                      variants.set(id, { ...exposureLayer, source });
                    }
                    if (variants.size) video.retainDemandSnapshots(exposureLayer, variants);
                  }
                }
                exposure.push(exposureLayer);
              }
            }
            if (passes.visualPasses.length === 1 && passes.visualPasses[0]?.alpha === 1)
              composed.push(...exposure);
            else composed.push(groupLayer(exposure));
          }
          if (part.afterClipId)
            composed = sceneMasks(composed, part.afterClipId, sceneFrame, backdrop);
        }
      return composed;
    };
    const trackPlans = passes.overlayFrame.glTrackPlans;
    if (!trackPlans?.size) layers = await renderOrdered(orderedLayers, layers);
    else {
      const tracks = new Map<string, Layer[]>();
      for (const layer of orderedLayers) {
        const members = tracks.get(layer.clip.trackId) ?? [];
        members.push(layer);
        tracks.set(layer.clip.trackId, members);
      }
      for (const [trackId, trackLayers] of tracks) {
        const plan = trackPlans.get(trackId);
        if (!plan) {
          layers = await renderOrdered(trackLayers, layers);
          continue;
        }
        const backdrop = [...layers];
        const cache = new Map<GlTrackNode, GpuPreviewLayer>();
        const build = async (node: GlTrackNode): Promise<GpuPreviewLayer> => {
          const previous = cache.get(node);
          if (previous) return previous;
          let result: GpuPreviewLayer;
          if (node.kind === 'gl') {
            const before = await build(node.before);
            const after = await build(node.after);
            result = groupLayer([before, after]);
            if (!('kind' in result.source) || result.source.kind !== 'group')
              throw new Error('GL track output group is unavailable.');
            result.source.composition = {
              kind: 'gl-transition',
              selection: node.junction.selection,
              progress: node.junction.progress,
            };
          } else {
            const members = new Set(node.clipIds);
            const selected = trackLayers.filter((layer) => members.has(layer.clipId));
            const states = resolveVisualStateSourceSpotlights(
              selected,
              passes.overlayFrame.sceneSpotlights
            );
            const frame = {
              ...passes.overlayFrame,
              visualLayers: selected,
              sceneSpotlights: states,
            };
            const stateLayers = await renderOrdered(selected, [], frame, backdrop);
            for (const id of node.clipIds) {
              const cursor = passes.overlayFrame.sourceCursors?.get(id);
              if (!cursor?.visible) continue;
              const artwork = raster(
                (context) => drawCursorCompositionState(context, cursor),
                true,
                integerArtworkBounds(resolveCursorCompositionPaintBounds(cursor))
              );
              const owner = selected.find((layer) => layer.clipId === id);
              stateLayers.push(
                ...(owner && shouldLockVisualLayerToViewport(owner, passes.overlayFrame.camera)
                  ? [artwork]
                  : cameraLayers(
                      [artwork],
                      cameraForLayer(passes.overlayFrame.camera, owner),
                      true
                    ))
              );
            }
            result = groupLayer(stateLayers);
          }
          cache.set(node, result);
          return result;
        };
        layers.push(await build(plan));
      }
    }
    const overlays: GpuPreviewLayer[] = [];
    for (const pass of passes.visualPasses) {
      if (!pass.transitionOverlays.length) continue;
      await args.effects?.prepareVisualPass?.(pass.time);
      overlays.push(
        raster((context) => {
          for (const overlay of pass.transitionOverlays)
            if (
              !hasEffectRuntimeTransitionFrame(
                args.effects?.framesByTime.get(pass.time),
                overlay.transitionId
              )
            )
              drawTransitionOverlay(context, overlay, logical.width, logical.height, pass.alpha);
        })
      );
    }
    layers.push(...overlays);
    layers = sceneMasks(layers);
    if (args.viewportBorders) layers.push(...args.viewportBorders);
    for (const action of passes.overlayFrame.actions) {
      const artwork = raster(
        (context) =>
          action.renderKind === 'keystroke'
            ? drawSceneActionCompositionStates(context, [action], passes.overlayFrame.camera, {
                offsetX: 0,
                offsetY: 0,
                scaleX: 1,
                scaleY: 1,
              })
            : drawActionCompositionState(context, action, null, 1),
        true,
        action.renderKind === 'keystroke'
          ? null
          : integerArtworkBounds(resolveActionCompositionPaintBounds(action, 1))
      );
      layers.push(
        ...(action.renderKind === 'keystroke'
          ? [artwork]
          : cameraLayers([artwork], passes.overlayFrame.camera, true))
      );
    }
    for (const { cursor, camera, bounds } of cursors)
      layers.push(
        ...cameraLayers(
          [raster((context) => drawCursorCompositionState(context, cursor), true, bounds)],
          camera,
          true
        )
      );
    if (split) {
      const cameraLayers = mergeSharp(paintLayers([split.layer], args.effects?.overlayFrames));
      if (splitTransformsScreen) {
        const screen = split.screen;
        const inverse = cameraSplitScreenInverse(screen, logical);
        const screenLayer: GpuPreviewLayer = { ...groupLayer(layers), inverse };
        const clippedScreen = screen.clip
          ? groupLayer([
              screenLayer,
              {
                ...raster((context) => {
                  context.fillStyle = '#fff';
                  context.fillRect(
                    screen.clip!.x * logical.width,
                    screen.clip!.y * logical.height,
                    screen.clip!.width * logical.width,
                    screen.clip!.height * logical.height
                  );
                }),
                blend: 'mask',
              },
            ])
          : screenLayer;
        layers = [...(args.background ? [args.background] : []), clippedScreen, ...cameraLayers];
      } else {
        layers = [...layers, ...cameraLayers];
      }
      if (
        passes.overlayFrame.sceneSpotlights?.some(
          (state) => state.afterClipId === undefined || state.afterClipId === split.clipId
        )
      ) {
        const masked = sceneMasks(sceneMasks(layers), split.clipId);
        const cameraMask = raster((context) => {
          context.fillStyle = '#fff';
          context.fillRect(
            split.camera.x * logical.width,
            split.camera.y * logical.height,
            split.camera.width * logical.width,
            split.camera.height * logical.height
          );
        });
        layers.push(groupLayer([...masked, { ...cameraMask, blend: 'mask' }]));
      }
    }
    return { layers: dense(layers), release };
  } catch (error) {
    release();
    throw error;
  }
}

type EffectAttachment = NonNullable<Extract<Layer, { kind: 'effect' }>['sourceAttachment']>;

function nativeEffectCoverage(attachment: EffectAttachment) {
  const { owner, mapping, innerTransform } = attachment;
  const window = getFittedMediaWindowFrame(mapping),
    content = getFittedMediaContentFrame(mapping);
  const placement: QuickEditHomography = [
    content.width / mapping.sourceWidth,
    0,
    content.x,
    0,
    content.height / mapping.sourceHeight,
    content.y,
    0,
    0,
    1,
  ];
  const inverse = invertQuickEditProjection(
    multiplyQuickEditProjections(innerTransform ?? IDENTITY, placement)
  );
  const ownerInverse = invertQuickEditProjection(layerProjection(owner));
  if (!inverse || !ownerInverse) throw new Error('Attached effect projection is unavailable.');
  const radius = roundedWindowRadius(window.width, window.height, mapping.windowCornerRadius ?? 0);
  const crop = mapping.sourceCrop;
  const cropRect = crop && {
    x: content.x + crop.x * content.width,
    y: content.y + crop.y * content.height,
    width: crop.width * content.width,
    height: crop.height * content.height,
  };
  return {
    inverse,
    ownerInverse,
    opacity: owner.opacity,
    clips: [{ rect: window, radius }, ...(cropRect ? [{ rect: cropRect, radius: 0 }] : [])],
    key: JSON.stringify([
      window,
      mapping.windowCornerRadius ?? 0,
      mapping.sourceCrop ? [mapping.sourceCrop, content] : null,
    ]),
    paint(context: CanvasRenderingContext2D) {
      context.fillStyle = '#fff';
      context.beginPath();
      context.roundRect(window.x, window.y, window.width, window.height, radius);
      context.fill();
      if (cropRect) {
        context.globalCompositeOperation = 'destination-in';
        context.fillRect(cropRect.x, cropRect.y, cropRect.width, cropRect.height);
      }
    },
  };
}

/** Shared SDK placement and attachment graph. The caller owns every source and mask lease. */
export function buildNativeGpuEffectLayer(args: {
  preparedScene?: boolean;
  layer: Layer;
  frame: EffectRuntimeRenderedFrame | EffectRuntimeGpuPreparedFrame;
  fullFrame: boolean;
  plane: GpuPreviewLayer['rect'];
  planeRaster?: GpuPreviewGroup['output'];
  mask(key: string, paint: (context: CanvasRenderingContext2D) => void): GpuPreviewLayer;
}): GpuPreviewLayer {
  const { layer, frame, plane } = args;
  const source = 'source' in frame ? frame.source : frame.bitmap;
  if (args.fullFrame)
    return {
      source,
      rect: { x: 0, y: 0, width: frame.logicalWidth, height: frame.logicalHeight },
      inverse: IDENTITY,
    };
  const bounds = frame.bitmapBounds ?? { x: 0, y: 0, width: 1, height: 1 };
  const inverse = invertQuickEditProjection(layerProjection(layer));
  if (!inverse) throw new Error('Effect bitmap projection is unavailable.');
  const local: GpuPreviewLayer = {
    source,
    ...('rasterCache' in frame && frame.rasterCache ? { cache: frame.rasterCache } : {}),
    rect: {
      x: layer.x + bounds.x * layer.width,
      y: layer.y + bounds.y * layer.height,
      width: bounds.width * layer.width,
      height: bounds.height * layer.height,
    },
    inverse,
    opacity: layer.opacity,
  };
  let body = local;
  if (layer.kind === 'effect' && layer.sourceAttachment) {
    const coverage = nativeEffectCoverage(layer.sourceAttachment);
    const posed = {
      ...local,
      inverse: multiplyQuickEditProjections(local.inverse, coverage.inverse),
    };
    if (args.preparedScene && !layer.renderState.blurAmount) {
      const direct = projectInteriorGpuLayer(posed, coverage.ownerInverse, [
        ...coverage.clips,
        { rect: plane, radius: 0 },
      ]);
      if (direct) return { ...direct, opacity: layer.opacity * coverage.opacity };
    }
    const mask = args.mask(coverage.key, coverage.paint);
    body = {
      ...nativeEffectPaddedLayer([posed, { ...mask, blend: 'mask' }], plane, args.planeRaster),
      inverse: coverage.ownerInverse,
      opacity: coverage.opacity,
    };
  }
  return layer.renderState.blurAmount > 0
    ? {
        ...nativeEffectPaddedLayer([body], plane, args.planeRaster),
        cssFilter: { blur: layer.renderState.blurAmount, brightness: 1, saturate: 1 },
      }
    : body;
}

function nativeEffectPaddedLayer(
  layers: readonly GpuPreviewLayer[],
  plane: GpuPreviewLayer['rect'],
  output: GpuPreviewGroup['output'] = {
    width: Math.ceil(plane.width),
    height: Math.ceil(plane.height),
  }
): GpuPreviewLayer {
  const translate: QuickEditHomography = [1, 0, plane.x, 0, 1, plane.y, 0, 0, 1];
  return {
    source: {
      kind: 'group',
      output,
      logical: { width: plane.width, height: plane.height },
      layers: layers.map((item) => ({
        ...item,
        inverse: multiplyQuickEditProjections(item.inverse, translate),
      })),
    },
    rect: plane,
    inverse: IDENTITY,
  };
}
