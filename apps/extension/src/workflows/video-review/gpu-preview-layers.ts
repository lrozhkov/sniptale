import {
  figureBounds,
  paintCombination,
  paintMatte,
} from '../../features/video/composition/draw/layer-mask';
import type { LayerStyle } from '../../features/video/review/annotation-effects/layer-style';
import {
  drawReviewGraphic,
  reviewGraphicsAt,
} from '../../features/video/composition/draw/annotation-graphics';
import {
  liveRegionLayers,
  regionRotation,
  type GpuRegionSource,
} from '../../features/video/composition/draw/live-region';
import { rectangleTransform } from '../../features/video/project/motion/rectangle';
import { projectInteriorGpuLayer } from '../../features/video/composition/canvas/gpu-preview-bounds';
import type { SceneSpotlightGpuMaterialSource } from '../../features/video/composition/draw/spotlight-material';
import { getCanvasPointsBounds } from '@sniptale/runtime-contracts/canvas-interactions';
import { GPU_PREVIEW_LIMITS } from '../../features/video/composition/canvas/gpu-preview-plan';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import { projectedOpening } from '../../features/video/composition/draw/spotlight';
import type { VideoCompositionFrameSource } from '../../features/video/composition/draw/media-source';
import type { RetainedRasterMaterialLease } from '../../features/video/composition/canvas/retained-raster-material';
import { parseColor } from '@sniptale/foundation/color';
import type {
  GpuPreviewGroup,
  GpuPreviewLayer,
} from '../../features/video/composition/canvas/gpu-preview';
import type { GpuPreviewRgbaSource } from '../../features/video/composition/canvas/gpu-preview-types';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import { cameraContentFrame } from '../../features/video/project/camera/appearance';
import { resolveCameraShadowVector } from '../../features/video/project/camera/shadow-direction';
import {
  traceCameraShape,
  drawMediaFrameShadow,
} from '../../features/video/composition/draw/media-shadow';
import { drawSceneBorders } from '../../features/video/composition/draw/border';
import {
  createSceneSpotlightMasks,
  type SceneSpotlightLayer,
} from '../../features/video/composition/draw/spotlight';
import {
  multiplyQuickEditProjections,
  projectQuickEditPoint,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  hasCameraSplitScreenTransform,
  type CameraScreenPanel,
} from '../../features/video/project/camera/split';
import { cameraSplitScreenInverse } from '../../features/video/composition/camera-split';
import { evaluateQuickEditBordersAtTime } from '../../features/video/review/advanced/border';
import { evaluateQuickEditSpotlightsAtTime } from '../../features/video/review/advanced/focus';
import {
  computeQuickEditSourceWindowTransform,
  computeQuickEditSceneCamera,
  computeQuickEditSpatialWindow,
} from '../../features/video/review/advanced/scene';
import {
  quickEditWebcamBounds,
  type QuickEditWebcam,
  type QuickEditWebcamPlacement,
} from '../../features/video/review/advanced/webcam';
import { evaluateReviewClicks } from '../../features/video/review/click-animation';
import { isCanvasCommentVisibleAt } from '../../features/video/review/comments';
import {
  presentationMainColor,
  presentationMainColorOpacity,
} from '../../features/video/review/presentation-sequence';
import { drawReviewComments } from './render-comments';
import { drawReviewClicks } from './render-click-animation';
import {
  drawPointerFeedbackLensShadow,
  pointerFeedbackLensPaintBounds,
} from '../../features/video/composition/draw/pointer-feedback';
import { activeReviewKeys, drawReviewKeys } from './render-key-animation';
import {
  preparedArtworkBounds,
  preparedClickBounds,
  preparedReviewComments,
  preparedReviewKey,
} from './prepared-feedback';
import { type createReviewAnnotationRenderer } from './annotation-renderer';
import { reviewAnnotationLayers } from '../../features/video/composition/draw/annotation-text';
import type { ReviewGraphic } from '../../features/video/review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import { reviewGpuAnnotationLayer, reviewGpuAnnotationDensity } from './gpu-preview-annotations';
import { reviewSplitScreenAt, reviewSplitCameraStyle } from './camera-split-screen';
import type { WatermarkRenderer } from '../../features/video/composition/canvas/watermark';
import type { PreviewScene, PreviewSceneDimensions } from './preview-scene';
import type { ReviewPresentedGeometry } from './gpu-preview-geometry';
import {
  preparedReviewShapeLayer,
  preparedReviewTextBatchBounds,
  preparedReviewTextLayer,
} from './prepared-annotation-text';

type Rect = { x: number; y: number; width: number; height: number };
type Size = { width: number; height: number };
const identity: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Ledger and texture cache role for the camera silhouette. */
export const reviewGpuCameraMaskRole = 'preview-gpu-camera-mask';
export const reviewGpuSplitMaskRole = 'preview-gpu-split-mask';
export const reviewGpuCameraShadowRole = 'preview-gpu-camera-shadow';

/** Existing camera capture authority lends pixels until GPU completion. */
export interface ReviewGpuCamera {
  source: Size;
  placement: QuickEditWebcamPlacement;
  crop?: Pick<QuickEditWebcam['appearance'], 'zoom' | 'panX' | 'panY'>;
  drawable: Pick<VideoCompositionFrameSource, 'orientation'> & { videoFrame?(): VideoFrame };
}

/** Raster primitives are tracked by the existing ledger and never read source video pixels. */
export function createReviewGpuPrimitives(
  resources: RenderResources,
  acquireMaterial?: (
    role: string,
    key: string | object,
    size: Size,
    paint: (context: CanvasRenderingContext2D) => void
  ) => RetainedRasterMaterialLease<HTMLCanvasElement>,
  acquireSpotlight?: SceneSpotlightGpuMaterialSource
) {
  const leases: { release(): void }[] = [];
  const raster = (role: string, size: Size, draw: (context: CanvasRenderingContext2D) => void) => {
    const lease = resources.canvas(role, {
      width: Math.max(1, Math.ceil(size.width)),
      height: Math.max(1, Math.ceil(size.height)),
    });
    leases.push(lease);
    draw(lease.context);
    return lease.canvas;
  };
  return {
    raster,
    spotlight(output: Size, frames: readonly SceneSpotlightLayer[]) {
      return (acquireSpotlight ?? createSceneSpotlightMasks)(output, frames, resources);
    },
    material(
      role: string,
      key: string | object,
      size: Size,
      paint: (context: CanvasRenderingContext2D) => void
    ) {
      if (!acquireMaterial) return { source: raster(role, size, paint), revision: {} };
      const material = acquireMaterial(role, key, size, paint);
      leases.push(material);
      return { source: material.value, revision: material.revision };
    },
    retain(lease: { release(): void }) {
      leases.push(lease);
    },
    resources,
    dispose() {
      for (const lease of leases.splice(0)) lease.release();
    },
  };
}
export type ReviewGpuPrimitives = ReturnType<typeof createReviewGpuPrimitives>;

function texture(source: HTMLCanvasElement, rect: Rect, inverse = identity): GpuPreviewLayer {
  return { source, rect, inverse };
}

function clickPaintBounds(bounds: Rect, padding: number): Rect {
  const x = Math.floor(bounds.x - padding);
  const y = Math.floor(bounds.y - padding);
  const right = Math.ceil(bounds.x + bounds.width + padding);
  const bottom = Math.ceil(bounds.y + bounds.height + padding);
  return { x, y, width: right - x, height: bottom - y };
}
/** Uniform fields sample only texel centres, outside the source-edge antialiasing ramp. */
function uniformViewportLayer(
  source: HTMLCanvasElement | GpuPreviewRgbaSource,
  output: Size,
  cache?: GpuPreviewLayer['cache']
): GpuPreviewLayer {
  return {
    source,
    rect: { x: 0, y: 0, ...output },
    inverse: [0.5, 0, output.width / 4, 0, 0.5, output.height / 4, 0, 0, 1],
    ...(cache ? { cache } : {}),
  };
}
/** Premultiplied 2x2 RGBA8 fill matching 2D canvas source-over composition without a 2D context. */
export function reviewGpuSolidFillSource(
  fills: readonly { color: string; opacity: number }[]
): { source: GpuPreviewRgbaSource; revision: string } | null {
  let r = 0,
    g = 0,
    b = 0,
    a = 0;
  for (const fill of fills) {
    if (!Number.isFinite(fill.opacity) || fill.opacity <= 0) continue;
    const parsed = parseColor(fill.color);
    if (!parsed) return null;
    const srcA = parsed.alpha * Math.min(1, fill.opacity);
    if (srcA <= 0) continue;
    const inv = 1 - srcA;
    r = (parsed.red / 255) * srcA + r * inv;
    g = (parsed.green / 255) * srcA + g * inv;
    b = (parsed.blue / 255) * srcA + b * inv;
    a = srcA + a * inv;
  }
  const rb = Math.round(Math.min(1, Math.max(0, r)) * 255);
  const gb = Math.round(Math.min(1, Math.max(0, g)) * 255);
  const bb = Math.round(Math.min(1, Math.max(0, b)) * 255);
  const ab = Math.round(Math.min(1, Math.max(0, a)) * 255);
  return {
    source: {
      kind: 'rgba-data',
      width: 2,
      height: 2,
      data: new Uint8Array([rb, gb, bb, ab, rb, gb, bb, ab, rb, gb, bb, ab, rb, gb, bb, ab]),
    },
    revision: `${rb},${gb},${bb},${ab}`,
  };
}
function group(
  layers: readonly GpuPreviewLayer[],
  dimensions: PreviewSceneDimensions
): GpuPreviewGroup {
  return { kind: 'group', logical: dimensions.canonical, output: dimensions.backing, layers };
}

/** Source crop excludes the header from content objects; borders keep the decorated window. */
function clipCroppedContent(
  context: CanvasRenderingContext2D,
  layout: ReviewPresentedGeometry['layout']
) {
  const visible = layout.visibleVideoRect;
  if (!layout.sourceCrop || !visible) return;
  context.beginPath();
  context.rect(visible.x, visible.y, visible.width, visible.height);
  context.clip();
}

function gpuAnnotationStack<T extends { instance: { order: number } }>(
  attachment: 'viewport' | 'content',
  layers: ReturnType<typeof reviewAnnotationLayers<T>>,
  primitives: ReviewGpuPrimitives,
  time: number,
  plane: Size,
  backing: Size,
  textTarget: Size & { x?: number; y?: number },
  logicalTarget: Rect,
  packageLayer: (frame: T) => GpuPreviewLayer,
  segments?: readonly ReviewTimeSegment[],
  preparedText?: { target: Rect; density: Size; movingGraphics?: boolean | undefined },
  live?: GpuRegionSource
) {
  const stack: GpuPreviewLayer[] = [];
  const denseGesture =
    preparedText?.movingGraphics && layers.length > EFFECT_RUNTIME_RESOURCE_LIMITS.maxLiveCanvases;
  let mattes: Map<string, ReturnType<ReviewGpuPrimitives['material']>> | undefined;
  const textRun: ReviewGraphic[] = [];
  const flushText = () => {
    if (!textRun.length) return;
    const bounds =
      preparedText &&
      preparedReviewTextBatchBounds({
        clips: textRun,
        time,
        segments,
        plane,
        target: textTarget,
        backing,
        primitives,
      });
    const target = bounds
      ? { ...textTarget, x: (textTarget.x ?? 0) - bounds.x, y: (textTarget.y ?? 0) - bounds.y }
      : textTarget;
    const raster = primitives.raster(
      'preview-gpu-annotation-text',
      bounds || backing,
      (context) => {
        for (const clip of textRun) drawReviewGraphic(context, clip, time, plane, target, segments);
      }
    );
    const sx = logicalTarget.width / Math.ceil(backing.width);
    const sy = logicalTarget.height / Math.ceil(backing.height);
    stack.push(
      texture(
        raster,
        bounds
          ? {
              x: logicalTarget.x + bounds.x * sx,
              y: logicalTarget.y + bounds.y * sy,
              width: bounds.width * sx,
              height: bounds.height * sy,
            }
          : logicalTarget
      )
    );
    textRun.length = 0;
  };
  for (const layer of layers) {
    const owner: { order: number; layerStyle?: LayerStyle } =
      layer.kind === 'package' ? layer.frame.instance : layer.clip;
    const style = owner.layerStyle;
    if (style) flushText();
    const first = stack.length;
    const finish = () => {
      if (!style || stack.length === first) return;
      const mask = style.mask;
      if (mask && attachment === 'viewport') {
        const children = stack.splice(first);
        const role =
          'preview-gpu-matte:' +
          JSON.stringify([
            mask.sourceId,
            mask.feather,
            plane.width,
            plane.height,
            backing.width,
            backing.height,
          ]);
        mattes ??= new Map();
        let material = mattes.get(role);
        if (!material) {
          material = primitives.material(
            role,
            JSON.stringify([plane, layer.matte, mask.feather]),
            backing,
            (ctx) => paintMatte(ctx, layer.matte, plane, backing, '#fff', mask.feather)
          );
          mattes.set(role, material);
        }
        children.push({
          ...texture(material.source, logicalTarget),
          blend: mask.inverted ? 'erase' : 'mask',
          ...(material.revision ? { cache: { key: role, revision: material.revision } } : {}),
        });
        stack.push({
          source: { kind: 'group', logical: plane, output: backing, layers: children },
          rect: logicalTarget,
          inverse: identity,
        });
      }
      if (style.blend) {
        for (let i = first; i < stack.length; i++) stack[i]!.blend = style.blend;
      }
    };
    if (
      style &&
      layer.kind !== 'package' &&
      'kind' in layer.clip &&
      layer.clip.frame.sourceX === undefined
    ) {
      const shape = layer.clip;
      const role = 'preview-gpu-figure:' + shape.id;
      const bounds = figureBounds(shape, layer.matte, backing);
      const sx = logicalTarget.width / backing.width,
        sy = logicalTarget.height / backing.height;
      const rect = {
        x: logicalTarget.x + bounds.x * sx,
        y: logicalTarget.y + bounds.y * sy,
        width: bounds.width * sx,
        height: bounds.height * sy,
      };
      const material = primitives.material(
        role,
        JSON.stringify([plane, backing, shape, layer.matte]),
        bounds,
        (ctx) => {
          ctx.save();
          try {
            ctx.translate(-bounds.x, -bounds.y);

            if (style.combine) paintCombination(ctx, shape, layer.matte, plane, backing);
            else if (!style.mask || style.mask.inverted || layer.matte) {
              drawReviewGraphic(ctx, shape, time, plane, textTarget, segments);
              if (!style.mask) return;
              ctx.save();
              try {
                ctx.globalCompositeOperation = style.mask.inverted
                  ? 'destination-out'
                  : 'destination-in';
                paintMatte(ctx, layer.matte, plane, backing, '#fff', style.mask.feather);
              } finally {
                ctx.restore();
              }
            }
          } finally {
            ctx.restore();
          }
        }
      );
      stack.push({
        ...texture(material.source, rect),
        ...(style.blend ? { blend: style.blend } : {}),
        ...(material.revision ? { cache: { key: role, revision: material.revision } } : {}),
      });
      continue;
    }
    if (layer.kind !== 'package') {
      if ('kind' in layer.clip && layer.clip.frame.sourceX !== undefined) {
        if (!live) continue;
        flushText();
        const { frame, id } = layer.clip;
        const box = rectangleTransform(frame, plane);
        stack.push(
          ...liveRegionLayers(
            live,
            frame,
            box,
            frame.radius,
            regionRotation(box, box.rotation),
            box.opacity,
            (size, paint) => {
              const role = 'preview-gpu-region-shadow:' + id;
              const material = primitives.material(
                role,
                JSON.stringify([box.width, box.height, frame.radius, frame.shadow]),
                size,
                paint
              );
              return {
                source: material.source,
                ...(material.revision ? { cache: { key: role, revision: material.revision } } : {}),
              };
            }
          )
        );
        finish();
        continue;
      }
      // Dense stacks stay in their ordered batch instead of displacing every material each tick.
      const figure =
        preparedText?.movingGraphics &&
        !denseGesture &&
        'kind' in layer.clip &&
        !style &&
        preparedReviewShapeLayer(layer.clip, plane, backing, time, primitives);
      const text =
        preparedText &&
        !denseGesture &&
        layers.length <= GPU_PREVIEW_LIMITS.layersPerPass - 16 &&
        !('kind' in layer.clip) &&
        !layer.clip.parent &&
        !layer.clip.clipToBox &&
        preparedReviewTextLayer({
          ...preparedText,
          clip: layer.clip,
          primitives,
          plane,
          time,
          segments,
        });
      const material = figure || text;
      if (material) {
        flushText();
        stack.push(material);
      } else {
        textRun.push(layer.clip);
        if (style) flushText();
      }
    } else {
      flushText();
      stack.push(packageLayer(layer.frame));
    }
    finish();
  }
  flushText();
  return stack;
}

/** Builds the same ordered screen-plane layers for the live side and a retained dissolve side. */
export function reviewGpuViewportAnnotationLayers(args: {
  packages?: readonly (Parameters<typeof reviewGpuAnnotationLayer>[0] & {
    instance: { order: number };
    source: GpuPreviewLayer['source'];
  })[];
  clips: readonly ReviewGraphic[];
  primitives: ReviewGpuPrimitives;
  dimensions: PreviewSceneDimensions;
  time: number;
  segments?: readonly ReviewTimeSegment[] | undefined;
  preparedDensity?: Size | undefined;
  movingGraphics?: boolean | undefined;
  live?: GpuRegionSource | undefined;
}) {
  const { packages = [], clips, primitives, dimensions, time, segments, preparedDensity } = args;
  const full = { x: 0, y: 0, ...dimensions.canonical };
  return gpuAnnotationStack<(typeof packages)[number]>(
    'viewport',
    reviewAnnotationLayers(packages, clips, time, 'viewport', segments),
    primitives,
    time,
    dimensions.canonical,
    dimensions.backing,
    dimensions.backing,
    full,
    (frame) => reviewGpuAnnotationLayer(frame, full, frame.source),
    segments,
    preparedDensity
      ? { target: full, density: preparedDensity, movingGraphics: args.movingGraphics }
      : undefined,
    args.live
  );
}

/** Draw sharp authored content in the original plane; GPU alone applies camera projection. */
export async function reviewGpuContentLayers(args: {
  scene: PreviewScene;
  dimensions: PreviewSceneDimensions;
  annotationDimensions?: PreviewSceneDimensions;
  base: ReviewPresentedGeometry['layout'];
  geometry: ReviewPresentedGeometry;
  annotationTextTime?: number;
  includeAnnotationText?: boolean;
  preparedWindow?: boolean;
  movingGraphics?: boolean;
  prepareViewportText?: boolean;
  sourceTime: number;
  fps: number;
  original: GpuPreviewGroup;
  picture?: GpuPreviewLayer;
  originalForLens?: (index: number) => GpuPreviewGroup;
  primitives: ReviewGpuPrimitives;
  annotations: Awaited<ReturnType<typeof createReviewAnnotationRenderer>> | null;
  admit(bitmaps: readonly Size[]): void;
  signal: AbortSignal;
  sourceClip?: GpuPreviewLayer['clip'];
  retainAnnotationBatch?(
    batch: Awaited<
      ReturnType<Awaited<ReturnType<typeof createReviewAnnotationRenderer>>['prepareGpu']>
    >
  ): void;
}) {
  const { scene, dimensions, geometry, base, primitives } = args;
  const scale = dimensions.canonical.width / (scene.canvas?.width ?? scene.source.width);
  const density = reviewGpuAnnotationDensity(
    scene.source,
    args.annotationDimensions ?? dimensions,
    geometry.layout.videoTransform
  );
  const plans =
    args.annotations?.describe(
      geometry.resultTime,
      density,
      args.fps,
      scene.annotationEffects?.lane.instances
    ) ?? [];
  args.admit(plans.map(({ plan }) => plan.renderDimensions));
  const annotations = await args.annotations?.prepareGpu(
    geometry.resultTime,
    density,
    args.fps,
    args.signal,
    scene.annotationEffects?.lane.instances
  );
  try {
    if (annotations?.entries.length) {
      if (args.retainAnnotationBatch) args.retainAnnotationBatch(annotations);
      else primitives.retain(annotations.retain());
    }
    const comments = scene.comments
      .filter((comment) => isCanvasCommentVisibleAt(comment, args.sourceTime))
      .map((comment) =>
        scene.showEditorComments && !comment.renderToVideo
          ? { ...comment, renderToVideo: true }
          : comment
      );
    const content =
      annotations?.entries.filter((entry) => entry.instance.attachment === 'content') ?? [];
    const viewport =
      annotations?.entries.filter((entry) => entry.instance.attachment === 'viewport') ?? [];
    const borders = args.preparedWindow
      ? []
      : evaluateQuickEditBordersAtTime({
          regions: scene.zoomRegions,
          time: geometry.resultTime,
          output: dimensions.canonical,
          video: computeQuickEditSourceWindowTransform(base),
          scale,
        });
    const clicks = evaluateReviewClicks(scene.clicks, geometry.resultTime);
    const contentComments = comments.filter((comment) => comment.attachment === 'content');
    const viewportComments = comments.filter((comment) => comment.attachment === 'viewport');
    const clip = {
      rect: base.windowRect,
      radius: scene.background.enabled ? scene.background.layout.cornerRadius * scale : 0,
    };
    const contentLayers: GpuPreviewLayer[] = [];
    const layersWithoutWindowClip = new Set<GpuPreviewLayer>();
    const viewportLayers: GpuPreviewLayer[] = [];
    const full = { x: 0, y: 0, ...dimensions.canonical };
    if (borders.length)
      contentLayers.push(
        texture(
          primitives.raster('preview-gpu-borders', dimensions.canonical, (context) =>
            drawSceneBorders(context, dimensions.canonical, borders, clip, primitives.resources)
          ),
          full,
          geometry.inverse
        )
      );
    let pendingClicks: typeof clicks = [];
    const flushClicks = () => {
      if (!pendingClicks.length) return;
      const batch = pendingClicks;
      pendingClicks = [];
      const bounds = args.preparedWindow
        ? preparedClickBounds(batch, base.videoRect, scene.source.width, dimensions.canonical)
        : full;
      if (!bounds) return;
      contentLayers.push(
        texture(
          primitives.raster(
            args.preparedWindow ? 'preview-gpu-feedback:click' : 'preview-gpu-click',
            bounds,
            (context) => {
              if (args.preparedWindow) context.translate(-bounds.x, -bounds.y);
              clipCroppedContent(context, base);
              drawReviewClicks(context, batch, base.videoRect, scene.source.width, clip);
            }
          ),
          bounds,
          geometry.inverse
        )
      );
    };
    for (const [clickIndex, click] of clicks.entries()) {
      if (click.effect !== 'magnify' || !click.lens || click.lens.scale <= 1) {
        pendingClicks.push(click);
        continue;
      }
      flushClicks();
      const sourceScale = base.videoRect.width / scene.source.width;
      const point = {
        x: base.videoRect.x + click.point.x * base.videoRect.width,
        y: base.videoRect.y + click.point.y * base.videoRect.height,
      };
      const radius = click.radius * sourceScale;
      const bounds = {
        x: point.x - radius,
        y: point.y - radius,
        width: radius * 2,
        height: radius * 2,
      };
      const trace = (context: CanvasRenderingContext2D) => {
        context.beginPath();
        if (click.lens!.shape === 'circle') context.arc(point.x, point.y, radius, 0, Math.PI * 2);
        else context.roundRect(bounds.x, bounds.y, bounds.width, bounds.height, radius * 0.18);
      };
      const artworkBounds = pointerFeedbackLensPaintBounds({
        ...click,
        point,
        radius,
        stroke: click.stroke * sourceScale,
      });
      if (!artworkBounds) continue;
      const shadowBounds = clickPaintBounds(bounds, radius * (0.16 * 3 + 0.04) + 2);
      const shadow = primitives.raster('preview-gpu-click-shadow', shadowBounds, (context) => {
        context.translate(-shadowBounds.x, -shadowBounds.y);
        drawPointerFeedbackLensShadow(context, {
          ...click,
          point,
          radius,
          stroke: click.stroke * sourceScale,
        });
      });
      const lensSource = args.originalForLens?.(clickIndex) ?? args.original;
      const lensDensity = Math.max(
        1,
        lensSource.output.width / lensSource.logical.width,
        lensSource.output.height / lensSource.logical.height
      );
      const lens: GpuPreviewLayer = {
        source: lensSource,
        rect: full,
        inverse: identity,
        clip: {
          rect: bounds,
          radius: click.lens.shape === 'circle' ? radius : radius * 0.18,
          ...(click.lens.shape === 'circle' ? { shape: 'ellipse' as const } : {}),
        },
        lens: {
          bounds,
          scale: click.lens.scale,
          optics: click.lens.optics ?? 'flat',
          edgeWidth: click.lens.edgeWidth ?? 8,
          corner: click.lens.shape === 'circle' ? 'circle' : 0.18,
        },
      };
      const ringBounds = clickPaintBounds(bounds, (click.stroke * sourceScale) / 2 + 2);
      const ring = primitives.raster('preview-gpu-click-ring', ringBounds, (context) => {
        context.translate(-ringBounds.x, -ringBounds.y);
        trace(context);
        context.globalAlpha = click.opacity;
        context.strokeStyle = click.color;
        context.lineWidth = click.stroke * sourceScale;
        context.stroke();
      });
      const localToScene: QuickEditHomography = [
        1,
        0,
        artworkBounds.x,
        0,
        1,
        artworkBounds.y,
        0,
        0,
        1,
      ];
      const lensGroup: GpuPreviewGroup = {
        kind: 'group',
        logical: { width: artworkBounds.width, height: artworkBounds.height },
        output: {
          width: Math.ceil(artworkBounds.width * lensDensity),
          height: Math.ceil(artworkBounds.height * lensDensity),
        },
        layers: [texture(shadow, shadowBounds), lens, texture(ring, ringBounds)].map((layer) => ({
          ...layer,
          inverse: localToScene,
        })),
      };
      const layer = { source: lensGroup, rect: artworkBounds, inverse: geometry.inverse };
      contentLayers.push(layer);
      layersWithoutWindowClip.add(layer);
    }
    flushClicks();
    const lane = scene.annotationEffects?.lane;
    const annotationSegments = scene.annotationEffects?.segments;
    const annotationTextTime = args.annotationTextTime ?? geometry.resultTime;
    const nativeGraphics = lane?.enabled
      ? reviewGraphicsAt(lane, annotationTextTime, annotationSegments, dimensions.canonical)
      : [];
    const contentAnnotations = reviewAnnotationLayers(
      content,
      nativeGraphics,
      annotationTextTime,
      'content',
      annotationSegments
    );
    if (contentAnnotations.length) {
      const stack = gpuAnnotationStack<(typeof content)[number]>(
        'content',
        contentAnnotations,
        primitives,
        annotationTextTime,
        scene.source,
        dimensions.canonical,
        base.videoRect,
        full,
        (frame) => reviewGpuAnnotationLayer(frame, base.videoRect, frame.source),
        annotationSegments,
        args.preparedWindow ? { target: base.videoRect, density: density.content } : undefined
      );
      const clips = [
        clip,
        { rect: full, radius: 0 },
        ...(base.sourceCrop && base.visibleVideoRect
          ? [{ rect: base.visibleVideoRect, radius: 0 }]
          : []),
        ...(args.sourceClip ? [args.sourceClip] : []),
      ];
      const interior =
        args.preparedWindow && stack.length <= GPU_PREVIEW_LIMITS.layersPerPass - 16
          ? stack.map((layer) => projectInteriorGpuLayer(layer, geometry.inverse, clips))
          : [];
      if (interior.length && interior.every((layer) => layer !== null)) {
        contentLayers.push(...interior);
        for (const layer of interior) layersWithoutWindowClip.add(layer);
      } else {
        const mask = primitives.material(
          'preview-gpu-annotation-mask',
          JSON.stringify([dimensions.canonical, clip, base.sourceCrop, base.visibleVideoRect]),
          dimensions.canonical,
          (context) => {
            clipCroppedContent(context, base);
            context.beginPath();
            context.roundRect(
              clip.rect.x,
              clip.rect.y,
              clip.rect.width,
              clip.rect.height,
              clip.radius
            );
            context.fillStyle = '#ffffff';
            context.fill();
          }
        );
        const operationClip: NonNullable<GpuPreviewLayer['operationClip']> = {
          source: mask.source,
          ...(mask.revision
            ? { cache: { key: 'gallery-annotation-coverage', revision: mask.revision } }
            : {}),
        };
        // Scene coverage applies before projection, as in the Canvas content overlay.
        // A blend needs the video as its destination, outside the transparent clip group.
        let batch: GpuPreviewLayer[] = [];
        const flush = (blend?: GpuPreviewLayer['blend']) => {
          if (!batch.length) return;
          contentLayers.push({
            source: group(batch, {
              canonical: dimensions.canonical,
              backing: dimensions.canonical,
            }),
            rect: full,
            inverse: geometry.inverse,
            ...(blend ? { blend } : {}),
          });
          batch = [];
        };
        for (const { blend, ...layer } of stack) {
          if (blend) flush();
          batch.push({ ...layer, operationClip });
          if (blend) flush(blend);
        }
        flush();
      }
    }
    const localComments =
      args.preparedWindow &&
      2 * comments.length + contentAnnotations.length + viewport.length + nativeGraphics.length <
        GPU_PREVIEW_LIMITS.layersPerPass - 16;
    if (localComments && contentComments.length) {
      contentLayers.push(
        ...preparedReviewComments({
          comments: contentComments,
          primitives,
          output: dimensions.canonical,
          video: base.videoRect,
          time: args.sourceTime,
          inverse: geometry.inverse,
          clip: {
            key: JSON.stringify([clip, base.sourceCrop, base.visibleVideoRect]),
            apply(context) {
              clipCroppedContent(context, base);
              context.beginPath();
              context.roundRect(
                clip.rect.x,
                clip.rect.y,
                clip.rect.width,
                clip.rect.height,
                clip.radius
              );
              context.clip();
            },
          },
        })
      );
    } else if (contentComments.length) {
      const raster = primitives.raster('preview-gpu-content', dimensions.canonical, (context) => {
        context.save();
        clipCroppedContent(context, base);
        context.beginPath();
        context.roundRect(clip.rect.x, clip.rect.y, clip.rect.width, clip.rect.height, clip.radius);
        context.clip();
        drawReviewComments(context, contentComments, {
          attachment: 'content',
          canvas: dimensions.canonical,
          videoTransform: base.videoRect,
          scale: 1,
          sourceTime: args.sourceTime,
          resources: primitives.resources,
        });
        context.restore();
      });
      contentLayers.push(texture(raster, full, geometry.inverse));
    }
    if (localComments && viewportComments.length) {
      viewportLayers.push(
        ...preparedReviewComments({
          comments: viewportComments,
          primitives,
          output: dimensions.canonical,
          video: null,
          time: args.sourceTime,
          inverse: identity,
        })
      );
    } else if (viewportComments.length) {
      const raster = primitives.raster('preview-gpu-viewport', dimensions.canonical, (context) => {
        drawReviewComments(context, viewportComments, {
          attachment: 'viewport',
          canvas: dimensions.canonical,
          videoTransform: null,
          scale: 1,
          sourceTime: args.sourceTime,
          resources: primitives.resources,
        });
      });
      viewportLayers.push(texture(raster, full));
    }
    viewportLayers.push(
      ...reviewGpuViewportAnnotationLayers({
        packages: viewport,
        live:
          args.picture && nativeGraphics.some((c) => 'kind' in c && c.frame.sourceX !== undefined)
            ? {
                picture: args.picture,
                width: scene.source.width,
                height: scene.source.height,
                crop: base.sourceCrop,
              }
            : undefined,
        clips: args.includeAnnotationText !== false ? nativeGraphics : [],
        primitives,
        dimensions,
        time: annotationTextTime,
        segments: annotationSegments,
        preparedDensity:
          args.preparedWindow || args.prepareViewportText ? density.viewport : undefined,
        movingGraphics: args.movingGraphics,
      })
    );
    const sourceClip = args.sourceClip;
    return {
      contentLayers: sourceClip
        ? contentLayers.map((layer) =>
            layersWithoutWindowClip.has(layer) ? layer : { ...layer, clip: sourceClip }
          )
        : contentLayers,
      viewportLayers,
    };
  } finally {
    annotations?.release();
  }
}

/** Camera video remains an external texture; the existing silhouette painter supplies only alpha. */
function webcamLayers(
  scene: PreviewScene,
  dimensions: PreviewSceneDimensions,
  sourceTime: number,
  resultTime: number,
  camera: ReviewGpuCamera | undefined,
  primitives: ReviewGpuPrimitives,
  retainArtwork: boolean
): GpuPreviewLayer[] {
  const original = scene.webcam;
  if (!camera || !original) return [];
  const frame = camera.drawable.videoFrame?.();
  if (!frame) throw new Error('Camera GPU pixels are unavailable.');
  const screen = reviewSplitScreenAt(original, sourceTime, true, resultTime);
  const webcam = reviewSplitCameraStyle(original, screen);
  const output = dimensions.canonical;
  const placement = quickEditWebcamBounds(camera.placement, output, webcam.appearance.shape);
  const appearance = { ...webcam.appearance, ...camera.crop };
  const rect = {
    x: placement.x * output.width,
    y: placement.y * output.height,
    width: placement.width * output.width,
    height: placement.height * output.height,
  };
  const crop = cameraContentFrame(
    rect.width,
    rect.height,
    camera.source.width,
    camera.source.height,
    appearance
  );
  const full = { x: 0, y: 0, ...output };
  const layers: GpuPreviewLayer[] = [];
  const shadow = webcam.shadow;
  if (shadow?.intensity) {
    const direction = resolveCameraShadowVector(webcam.shadowDirection, rect, output);
    const paint = (context: CanvasRenderingContext2D) =>
      drawMediaFrameShadow(
        context,
        shadow.intensity,
        undefined,
        rect,
        Math.min(output.width, output.height) / 720,
        appearance,
        true,
        shadow.color,
        0,
        direction
      );
    const role = reviewGpuCameraShadowRole;
    if (retainArtwork) {
      const key = JSON.stringify([
        rect,
        appearance.shape,
        appearance.roundness,
        shadow.intensity,
        shadow.color,
        direction,
      ]);
      let painted = true;
      const material = primitives.material(role, key, output, (context) => {
        painted = paint(context);
      });
      if (painted)
        layers.push({
          ...texture(material.source, full),
          ...(material.revision ? { cache: { key: role, revision: material.revision } } : {}),
        });
    } else layers.push(texture(primitives.raster(role, output, paint), full));
  }
  const mask = primitives.material(
    reviewGpuCameraMaskRole,
    JSON.stringify([rect, appearance.shape, appearance.roundness]),
    output,
    (context) => {
      context.fillStyle = '#ffffff';
      traceCameraShape(context, rect, appearance);
      context.fill();
    }
  );
  const maskCache = mask.revision
    ? { cache: { key: reviewGpuCameraMaskRole, revision: mask.revision } }
    : {};
  const inverse: QuickEditHomography = webcam.mirrored
    ? [-1, 0, rect.x * 2 + rect.width, 0, 1, 0, 0, 0, 1]
    : identity;
  const video: GpuPreviewLayer = {
    source: frame,
    ...(camera.drawable.orientation ? { orientation: camera.drawable.orientation } : {}),
    rect: { x: rect.x + crop.x, y: rect.y + crop.y, width: crop.width, height: crop.height },
    inverse,
  };
  if (webcam.mirrored) {
    // Mirroring affects video coordinates; the silhouette stays in the destination plane.
    const masked = group(
      [video, { ...texture(mask.source, full), ...maskCache, blend: 'mask' }],
      dimensions
    );
    layers.push({ source: masked, rect: full, inverse: identity });
  } else layers.push({ ...video, alphaMask: { source: mask.source, rect: full, ...maskCache } });
  return layers;
}

/** Reuse the painted watermark between frames, including across changes in the underlying source. */
function preparedWatermarkLayer(
  primitives: ReviewGpuPrimitives,
  watermark: WatermarkRenderer,
  tiled: boolean,
  full: Rect
): GpuPreviewLayer | null {
  const { x, y, width, height } = watermark.bounds;
  if (width <= 0 || height <= 0) return null;
  const rect = tiled ? full : preparedArtworkBounds(full, x, y, x + width, y + height);
  if (!rect) return null;
  const role = 'preview-gpu-watermark';
  const material = primitives.material(
    role,
    watermark,
    { width: rect.width, height: rect.height },
    (context) => {
      context.translate(-rect.x, -rect.y);
      watermark.draw(context);
    }
  );
  return {
    source: material.source,
    rect,
    inverse: identity,
    ...(material.revision ? { cache: { key: role, revision: material.revision } } : {}),
  };
}

function intersectRect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

function projectSpotlightRectForSplit(rect: Rect, screen: CameraScreenPanel, output: Size): Rect {
  return {
    x: screen.x * output.width + rect.x * screen.width,
    y: screen.y * output.height + rect.y * screen.height,
    width: rect.width * screen.width,
    height: rect.height * screen.height,
  };
}

function projectSpotlightFramesForSplit(
  frames: readonly SceneSpotlightLayer[],
  screen: CameraScreenPanel,
  output: Size
): SceneSpotlightLayer[] {
  const splitForward: QuickEditHomography = [
    screen.width,
    0,
    screen.x * output.width,
    0,
    screen.height,
    screen.y * output.height,
    0,
    0,
    1,
  ];
  const screenClipRect = screen.clip
    ? {
        x: screen.clip.x * output.width,
        y: screen.clip.y * output.height,
        width: screen.clip.width * output.width,
        height: screen.clip.height * output.height,
      }
    : null;
  const uniformScale = Math.abs(screen.width - screen.height) < 1e-6;
  return frames.map((frame) => {
    if (!frame.projection && uniformScale) {
      const opening = projectSpotlightRectForSplit(frame.opening, screen, output);
      const protectionOpening = frame.protectionOpening
        ? projectSpotlightRectForSplit(frame.protectionOpening, screen, output)
        : undefined;
      const transformedClip = frame.clip
        ? {
            ...frame.clip,
            rect: projectSpotlightRectForSplit(frame.clip.rect, screen, output),
            radius: frame.clip.radius * screen.width,
          }
        : undefined;
      const clip = screenClipRect
        ? transformedClip
          ? { ...transformedClip, rect: intersectRect(transformedClip.rect, screenClipRect) }
          : { rect: screenClipRect, radius: 0 }
        : transformedClip;
      return {
        ...frame,
        opening,
        ...(protectionOpening ? { protectionOpening } : {}),
        ...(frame.protectionRadius !== undefined
          ? { protectionRadius: frame.protectionRadius * screen.width }
          : {}),
        radius: frame.radius * screen.width,
        ...(clip ? { clip } : {}),
      };
    }
    return {
      ...frame,
      projection: frame.projection
        ? multiplyQuickEditProjections(splitForward, frame.projection)
        : splitForward,
    };
  });
}

/** Screen-pane composition precedes camera, keys, watermark, captions and the final fades. */
export function reviewGpuFinishLayers(args: {
  scene: PreviewScene;
  dimensions: PreviewSceneDimensions;
  main: GpuPreviewGroup;
  background?: GpuPreviewLayer;
  spotlight?: SpotlightGeometry;
  styleFade?: GpuPreviewLayer;
  styleViewportLayers?: readonly GpuPreviewLayer[];
  preparedWindow?: boolean;
  camera?: ReviewGpuCamera;
  sourceTime: number;
  resultTime: number;
  primitives: ReviewGpuPrimitives;
  caption?: GpuPreviewLayer;
  finalAnnotationText?: readonly ReviewGraphic[];
  watermark: WatermarkRenderer | null;
  retainWatermark?: boolean;
  retainCameraArtwork?: boolean;
  blackout?: { opacity: number; color: string };
}) {
  const { scene, dimensions, primitives } = args;
  const output = dimensions.canonical;
  const full = { x: 0, y: 0, ...output };
  const screen = reviewSplitScreenAt(scene.webcam, args.sourceTime, !!args.camera, args.resultTime);
  const split = hasCameraSplitScreenTransform(screen);
  const finalText = args.finalAnnotationText;
  const finalTextLayers = finalText?.length
    ? reviewGpuViewportAnnotationLayers({
        clips: finalText,
        primitives,
        dimensions,
        time: args.resultTime,
        segments: scene.annotationEffects?.segments,
      })
    : [];
  const layers: GpuPreviewLayer[] = [];
  if (split) {
    const splitInverse = cameraSplitScreenInverse(screen, output);
    const clip = screen.clip;
    let cachedSplitMask: GpuPreviewLayer | undefined;
    const splitMaskLayer = (): GpuPreviewLayer | undefined => {
      if (!clip) return undefined;
      if (cachedSplitMask) return cachedSplitMask;
      const paint = (context: CanvasRenderingContext2D) => {
        context.fillStyle = '#ffffff';
        context.fillRect(
          clip.x * output.width,
          clip.y * output.height,
          clip.width * output.width,
          clip.height * output.height
        );
      };
      const mask = args.retainCameraArtwork
        ? primitives.material(reviewGpuSplitMaskRole, JSON.stringify(clip), output, paint)
        : { source: primitives.raster(reviewGpuSplitMaskRole, output, paint), revision: undefined };
      const cache = mask.revision
        ? { cache: { key: reviewGpuSplitMaskRole, revision: mask.revision } }
        : {};
      cachedSplitMask = { ...texture(mask.source, full), ...cache, blend: 'mask' };
      return cachedSplitMask;
    };
    const wrapSplitPane = (source: GpuPreviewGroup): GpuPreviewLayer => {
      const pane: GpuPreviewLayer = { source, rect: full, inverse: splitInverse };
      const mask = splitMaskLayer();
      return mask
        ? { source: group([pane, mask], dimensions), rect: full, inverse: identity }
        : pane;
    };
    const baseLayers: GpuPreviewLayer[] = [];
    if (args.background) baseLayers.push(args.background);
    const preSplitExtras: GpuPreviewLayer[] = [];
    if (!args.styleFade && args.styleViewportLayers?.length)
      preSplitExtras.push(...args.styleViewportLayers);
    preSplitExtras.push(...finalTextLayers);
    const splitMain = preSplitExtras.length
      ? group([{ source: args.main, rect: full, inverse: identity }, ...preSplitExtras], dimensions)
      : args.main;
    baseLayers.push(wrapSplitPane(splitMain));
    if (args.spotlight) {
      const frames = reviewGpuSpotlightFrames(args.spotlight);
      if (frames.length) {
        const projected = projectSpotlightFramesForSplit(frames, screen, output);
        const dimOnly =
          args.preparedWindow &&
          !projected.some((frame) => frame.blur > 0 || (frame.lens && frame.lens.scale > 1));
        if (dimOnly) {
          const masked = projected.filter((frame) => frame.dim > 0);
          if (masked.length) {
            const masks = primitives.spotlight(output, masked);
            primitives.retain({ release: masks.dispose });
            const dim = dimLayer(masks, full);
            layers.push(...baseLayers, ...(dim ? [dim] : []));
          } else layers.push(...baseLayers);
        } else {
          const focused = applyReviewGpuSpotlightFrames({
            dimensions,
            frames: projected,
            source: group(baseLayers, dimensions),
            primitives,
          });
          layers.push({ source: focused, rect: full, inverse: identity });
        }
      } else layers.push(...baseLayers);
    } else layers.push(...baseLayers);
    if (args.styleFade) {
      layers.push(args.styleFade);
      if (args.styleViewportLayers?.length)
        layers.push(wrapSplitPane(group(args.styleViewportLayers, dimensions)));
    }
  } else {
    layers.push({ source: args.main, rect: full, inverse: identity });
    if (args.styleFade) layers.push(args.styleFade);
    if (args.styleViewportLayers?.length) layers.push(...args.styleViewportLayers);
    layers.push(...finalTextLayers);
  }
  layers.push(
    ...webcamLayers(
      scene,
      dimensions,
      args.sourceTime,
      args.resultTime,
      args.camera,
      primitives,
      args.retainCameraArtwork === true
    )
  );
  const keys = scene.keys.length ? activeReviewKeys(scene.keys, args.resultTime) : [];
  if (args.preparedWindow) {
    for (const cue of keys) {
      const layer = preparedReviewKey(primitives, cue, args.resultTime, output);
      if (layer) layers.push(layer);
    }
  }
  const watermark = scene.watermark?.mode !== 'none' ? args.watermark : null;
  const inlineWatermark = args.retainWatermark ? null : watermark;
  if ((!args.preparedWindow && keys.length) || inlineWatermark) {
    const overlay = primitives.raster('preview-gpu-keys-watermark', output, (context) => {
      if (!args.preparedWindow) drawReviewKeys(context, keys, args.resultTime, output);
      inlineWatermark?.draw(context);
    });
    layers.push(texture(overlay, full));
  }
  if (args.retainWatermark && watermark) {
    const layer = preparedWatermarkLayer(
      primitives,
      watermark,
      scene.watermark?.layout === 'tiled',
      full
    );
    if (layer) layers.push(layer);
  }
  if (args.caption) layers.push(args.caption);
  const outer = scene.outerFadePlan
    ? presentationMainColorOpacity(scene.outerFadePlan, args.resultTime)
    : 0;
  if ((args.blackout?.opacity ?? 0) > 0 || outer > 0) {
    const fills: { color: string; opacity: number }[] = [];
    if (args.blackout && args.blackout.opacity > 0) fills.push(args.blackout);
    if (scene.outerFadePlan && outer > 0)
      fills.push({
        color: presentationMainColor(scene.outerFadePlan, args.resultTime),
        opacity: outer,
      });
    const solid = reviewGpuSolidFillSource(fills);
    if (solid) {
      layers.push(
        uniformViewportLayer(solid.source, output, {
          key: 'preview-gpu-final-fades',
          revision: solid.revision,
        })
      );
    } else {
      const fill = primitives.raster(
        'preview-gpu-final-fades',
        { width: 2, height: 2 },
        (context) => {
          if (args.blackout) {
            context.globalAlpha = args.blackout.opacity;
            context.fillStyle = args.blackout.color;
            context.fillRect(0, 0, 2, 2);
          }
          if (scene.outerFadePlan) {
            context.globalAlpha = outer;
            context.fillStyle = presentationMainColor(scene.outerFadePlan, args.resultTime);
            context.fillRect(0, 0, 2, 2);
          }
        }
      );
      layers.push(uniformViewportLayer(fill, output));
    }
  }
  return layers;
}

type SpotlightGeometry = {
  scene: PreviewScene;
  dimensions: PreviewSceneDimensions;
  geometry: ReviewPresentedGeometry;
  projection: QuickEditHomography;
};

function reviewGpuSpotlightFrames(args: SpotlightGeometry) {
  const { scene, dimensions, geometry } = args;
  const output = dimensions.canonical;
  const scale = output.width / (scene.canvas?.width ?? scene.source.width);
  const window = computeQuickEditSpatialWindow(geometry.layout, scene.background);
  const motion = computeQuickEditSceneCamera(geometry.layout, scene.background);
  const frames: SceneSpotlightLayer[] = evaluateQuickEditSpotlightsAtTime({
    regions: scene.zoomRegions,
    time: geometry.resultTime,
    output,
    video: computeQuickEditSourceWindowTransform(geometry.layout),
    scale: scale * geometry.camera.scale,
  }).map((frame) => ({
    ...frame,
    clip: {
      rect: geometry.layout.spatial ? window : motion.windowClip,
      radius: scene.background.enabled
        ? scene.background.layout.cornerRadius *
          scale *
          (geometry.layout.spatial ? window.width / geometry.layout.windowRect.width : motion.scale)
        : 0,
    },
    projection: geometry.layout.spatial ? args.projection : undefined,
  }));
  return frames;
}

type SpotlightMaterial = ReturnType<ReviewGpuPrimitives['spotlight']>;

function dimLayer(masks: SpotlightMaterial, rect: Rect): GpuPreviewLayer | null {
  if (!masks.dim) return null;
  return {
    source: masks.dim,
    rect,
    inverse: identity,
    ...(masks.cache?.dim ? { cache: masks.cache.dim } : {}),
  };
}

/** A dim mask reads coverage only. It can be drawn directly over the prepared video and cursor. */
export function reviewGpuDimSpotlightLayers(
  args: SpotlightGeometry & { primitives: ReviewGpuPrimitives }
) {
  const frames = reviewGpuSpotlightFrames(args);
  if (frames.some((frame) => frame.blur > 0 || (frame.lens && frame.lens.scale > 1))) return null;
  const masked = frames.filter((frame) => frame.dim > 0);
  if (!masked.length) return [];
  const output = args.dimensions.canonical;
  const masks = args.primitives.spotlight(output, masked);
  args.primitives.retain({ release: masks.dispose });
  const layer = dimLayer(masks, { x: 0, y: 0, ...output });
  return layer ? [layer] : null;
}

/** Spotlight lenses sample GPU scene groups; mask generation has no access to video pixels. */
export function reviewGpuSpotlightLayers(
  args: SpotlightGeometry & {
    source: GpuPreviewGroup;
    sourceForLens?: ((index: number) => GpuPreviewGroup) | undefined;
    primitives: ReviewGpuPrimitives;
  }
) {
  const { dimensions, primitives } = args;
  const frames = reviewGpuSpotlightFrames(args);
  return applyReviewGpuSpotlightFrames({
    dimensions,
    frames,
    source: args.source,
    sourceForLens: args.sourceForLens,
    primitives,
  });
}

/** Main and inspector previews consume the same evaluated masks, lenses and GPU groups. */
export function applyReviewGpuSpotlightFrames(args: {
  dimensions: PreviewSceneDimensions;
  frames: readonly SceneSpotlightLayer[];
  source: GpuPreviewGroup;
  sourceForLens?: ((index: number) => GpuPreviewGroup) | undefined;
  primitives: ReviewGpuPrimitives;
}) {
  const { dimensions, frames, primitives } = args;
  const output = dimensions.canonical;
  const full = { x: 0, y: 0, ...output };
  if (!frames.length) return args.source;
  const layers: GpuPreviewLayer[] = [{ source: args.source, rect: full, inverse: identity }];
  for (const [frameIndex, frame] of frames.entries()) {
    if (!frame.lens || frame.lens.scale <= 1) continue;
    const corners = [
      { x: frame.opening.x, y: frame.opening.y },
      { x: frame.opening.x + frame.opening.width, y: frame.opening.y },
      { x: frame.opening.x, y: frame.opening.y + frame.opening.height },
      { x: frame.opening.x + frame.opening.width, y: frame.opening.y + frame.opening.height },
    ].map((p) => (frame.projection ? projectQuickEditPoint(frame.projection, p) : p));
    if (corners.some((p) => !p)) throw new Error('Spotlight GPU bounds are unavailable.');
    const bounds = getCanvasPointsBounds(corners.map((point) => point!));
    const maskBounds = preparedArtworkBounds(
      output,
      bounds.x,
      bounds.y,
      bounds.x + bounds.width,
      bounds.y + bounds.height
    );
    if (!maskBounds) continue;
    const mask = primitives.raster('preview-gpu-lens-mask', maskBounds, (context) => {
      context.translate(-maskBounds.x, -maskBounds.y);
      if (frame.clip)
        context.clip(projectedOpening(frame.clip.rect, frame.clip.radius, frame.projection));
      context.fillStyle = '#ffffff';
      context.fill(projectedOpening(frame.opening, frame.radius, frame.projection));
    });
    layers.push({
      source: args.sourceForLens?.(frameIndex) ?? args.source,
      rect: full,
      inverse: identity,
      alphaMask: { source: mask, rect: maskBounds },
      clip: { rect: maskBounds, radius: 0, shape: 'hard-rect' },
      lens: {
        bounds,
        scale: frame.lens.scale,
        optics: frame.lens.optics ?? 'flat',
        edgeWidth: frame.lens.edgeWidth ?? 8,
        corner: Math.min(
          1,
          frame.radius / (Math.min(frame.opening.width, frame.opening.height) / 2)
        ),
      },
    });
  }
  const masked = frames.filter((frame) => frame.dim > 0 || frame.blur > 0);
  if (masked.length) {
    const masks = primitives.spotlight(output, masked);
    primitives.retain({ release: masks.dispose });
    if ('blur' in masks && masks.radius > 0) {
      const source = group(layers.slice(), dimensions);
      const blur = group(
        [
          { source, rect: full, inverse: identity, blur: masks.radius },
          {
            source: masks.blur,
            rect: full,
            inverse: identity,
            ...(masks.cache ? { cache: masks.cache.blur } : {}),
            blend: 'mask',
          },
        ],
        dimensions
      );
      layers.push({ source: blur, rect: full, inverse: identity });
    }
    const dim = masked.some((frame) => frame.dim > 0) ? dimLayer(masks, full) : null;
    if (dim) layers.push(dim);
  }
  return group(layers, dimensions);
}
