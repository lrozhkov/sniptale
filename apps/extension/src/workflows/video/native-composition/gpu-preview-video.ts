import { hasWindowKeys } from '../../../features/video/project/scene/window-motion';
import type { VideoProject } from '../../../features/video/project/types';
import { sourceImageFilterPlaneSize } from '../../../features/image-filters/contract';
import { preparedSourceGpuLayers } from '../../../features/video/composition/export-enhancement/prepared-source';
import { sourceClickSamplingDemandId } from '../../../features/video/composition/draw/effects/actions';
import { resolveVideoMediaShadowParams } from '../../../features/video/composition/canvas/media-shadow';
import type { GpuPreviewLayer } from '../../../features/video/composition/canvas/gpu-preview';
import { setGpuPreviewBorder } from '../../../features/video/composition/canvas/gpu-preview-border';
import { compositionBorderShapes } from '../../../features/video/composition/draw/border';
import type {
  VideoCompositionFrame,
  VideoCompositionVisualLayer,
} from '../../../features/video/composition/types';
import {
  isVideoCompositionFrameSource,
  type VideoCompositionMediaSource,
} from '../../../features/video/composition/draw/media-source';

import { drawCompositionVisualLayer } from '../../../features/video/composition/draw';

import {
  invertQuickEditProjection,
  multiplyQuickEditProjections,
  projectQuickEditPoint,
  type QuickEditHomography,
} from '../../../features/video/composition/motion/spatial-geometry';
import { type SceneSpotlightLayer } from '../../../features/video/composition/draw/spotlight';
import { sampleCompositionSpotlightLayer } from '../../../features/video/composition/draw/project-spotlight';

import {
  getFittedMediaContentFrame,
  getFittedMediaOriginalWindowFrame,
  getFittedMediaWindowFrame,
  drawFittedMediaLayer,
  resolveFittedWindowRaster,
} from '../../../features/video/composition/draw/fitted-media';
import {
  resolveVideoWindowMedia,
  resolveVideoSourceActionPaintBounds,
} from '../../../features/video/composition/draw/video';
import {
  drawPointerFeedbackLensShadow,
  pointerFeedbackLensPaintBounds,
} from '../../../features/video/composition/draw/pointer-feedback';
import {
  DEFAULT_CAMERA_APPEARANCE,
  cameraWindowFrame,
} from '../../../features/video/project/camera/appearance';
import { traceCameraShape } from '../../../features/video/composition/draw/media-shadow';
import {
  roundedWindowRadius,
  resolveDecoratedMediaFrame,
} from '../../../features/video/project/window-geometry';
import { VideoMediaFitMode } from '../../../features/video/project/types';

type Layer = VideoCompositionVisualLayer;
type VideoLayer = Extract<Layer, { kind: 'video' }>;
const IDENTITY: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
type Raster = (
  paint: (context: CanvasRenderingContext2D) => void,
  padded?: boolean,
  bounds?: GpuPreviewLayer['rect']
) => GpuPreviewLayer;
type WindowMedia = ReturnType<typeof resolveVideoWindowMedia> & { frame: GpuPreviewLayer['rect'] };

/** Borrows immutable source-plane artwork until the requesting GPU plan releases its lease. */
export type NativeGpuSourceMaterial = (
  ownerDocument: Document,
  bounds: GpuPreviewLayer['rect'],
  key: string,
  paint: (context: CanvasRenderingContext2D) => void,
  identity?: object
) => { layer: GpuPreviewLayer; release(): void };

/** Canonical cache key for retained window-header pixels; paired with the HTMLImageElement identity. */
export function nativeGpuWindowHeaderKey(layer: VideoLayer, image: HTMLImageElement): string {
  return JSON.stringify([
    layer.clipId,
    layer.clip.assetId,
    layer.clip.windowHeader,
    image.currentSrc || image.src,
    image.naturalWidth,
    image.naturalHeight,
  ]);
}

/** Immutable source artwork is shared only by derived draws of the same resolved layer. */
interface NativeGpuVideoSourceBody {
  layers: readonly GpuPreviewLayer[];
  snapshot: GpuPreviewLayer;
}

/** Retain the header's own source alpha, with one logical boundary shared by the video. */
export function nativeGpuWindowHeader(media: WindowMedia, raster: Raster, inverse = IDENTITY) {
  const image = media.windowHeaderImage;
  if (!image) return null;
  const plane = resolveDecoratedMediaFrame({
    ...media,
    contentWidth: media.sourceWidth * (media.sourceCrop?.width ?? 1),
    contentHeight: media.sourceHeight * (media.sourceCrop?.height ?? 1),
    fit:
      media.fitMode === VideoMediaFitMode.CONTAIN
        ? 'contain'
        : media.fitMode === VideoMediaFitMode.COVER
          ? 'cover'
          : 'stretch',
  });
  const source = { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight };
  const pixels = raster(
    (context) => context.drawImage(image, 0, 0, source.width, source.height),
    false,
    source
  );
  return {
    ...pixels,
    rect: { x: plane.x, y: plane.y, width: plane.width, height: plane.headerHeight },
    inverse,
    clampSourceEdges: ['bottom'],
  } satisfies GpuPreviewLayer;
}

type RasterSize = { width: number; height: number };
export const NATIVE_WINDOW_PADDING = 128;

/** Preserve logical offscreen coverage. Only the pixel grid of an enlarged window is bounded. */
export function nativeWindowRaster(project: VideoProject, bounds: RasterSize) {
  const size = { width: Math.ceil(bounds.width), height: Math.ceil(bounds.height) };
  if (
    !hasWindowKeys(project.sceneBackground?.motion?.keys) ||
    project.sceneBackground?.enabled === false
  )
    return size;
  // A downsampled shadow still needs two physical bleed pixels plus two rounding pixels per edge.
  const available = (extent: number, pixels: number) => {
    const limit = extent + 2 * NATIVE_WINDOW_PADDING;
    return pixels <= limit ? 1 : (limit - 8) / pixels;
  };
  const scale = Math.min(
    available(project.width, size.width),
    available(project.height, size.height)
  );
  return scale === 1
    ? size
    : {
        width: Math.max(1, Math.floor(size.width * scale)),
        height: Math.max(1, Math.floor(size.height * scale)),
      };
}

export function windowMaterial(
  project: VideoProject,
  owner: NativeGpuSourceMaterial
): NativeGpuSourceMaterial {
  return (doc, bounds, key, paint, identity) => {
    const size = nativeWindowRaster(project, bounds);
    if (size.width === bounds.width && size.height === bounds.height)
      return owner(doc, bounds, key, paint, identity);
    const borrowed = owner(
      doc,
      { x: 0, y: 0, ...size },
      JSON.stringify([bounds, key]),
      (context) => {
        context.scale(size.width / bounds.width, size.height / bounds.height);
        context.translate(-bounds.x, -bounds.y);
        paint(context);
      },
      identity
    );
    return { ...borrowed, layer: { ...borrowed.layer, rect: bounds } };
  };
}

/** Decorations retain canonical shadow geometry without rasterizing an internal header edge. */
export function paintNativeGpuDecoration(context: CanvasRenderingContext2D, media: WindowMedia) {
  // Canvas shadows use physical pixels and can allocate an intermediate mask of their own.
  const scale = context.getTransform().a;
  if (scale > 0 && scale < 1) {
    const { x, y, width, height } = media.frame;
    context.save();
    try {
      context.scale(1 / scale, 1 / scale);
      drawFittedMediaLayer({
        ...media,
        frame: { x: x * scale, y: y * scale, width: width * scale, height: height * scale },
        displayScale: media.displayScale * scale,
        context,
        hideWindowHeader: true,
        render() {},
      });
    } finally {
      context.restore();
    }
    return;
  }
  drawFittedMediaLayer({ ...media, context, hideWindowHeader: true, render() {} });
}

/** A stroke can replace one raster layer without expanding the pass. */
export function nativeGpuBorderLayer(
  ink: (color: string) => GpuPreviewLayer,
  states: Parameters<typeof compositionBorderShapes>[0],
  window: GpuPreviewLayer['rect'],
  radius = 0,
  originalWindow?: GpuPreviewLayer['rect'],
  transform?: QuickEditHomography
): GpuPreviewLayer | undefined {
  const shapes = compositionBorderShapes(states, window, 1, originalWindow, transform).filter(
    (shape) =>
      shape.opacity > 0 &&
      shape.end > shape.start &&
      shape.bounds.width > 0 &&
      shape.bounds.height > 0
  );
  const [shape] = shapes;
  if (!shape || shapes.length !== 1 || shape.style === 'dotted') return undefined;
  const layer = { ...ink(shape.color) };
  setGpuPreviewBorder(layer, shape, { rect: window, radius });
  return layer;
}

/** Builds one video material; the caller owns raster allocation and ordered scene composition. */
function buildNativeGpuVideoLayers(args: {
  layer: VideoLayer;
  source: VideoFrame;
  borrowed: VideoCompositionMediaSource | undefined;
  media: ReadonlyMap<string, VideoCompositionMediaSource>;
  imageBank: Record<string, HTMLImageElement>;
  inverse: QuickEditHomography;
  sourceOwner: VideoLayer;
  sourceContent?: GpuPreviewLayer['rect'];
  headerLayer?(header: GpuPreviewLayer): GpuPreviewLayer;
  sourceLayer(
    content: GpuPreviewLayer['rect'],
    inverse: QuickEditHomography,
    orientation: GpuPreviewLayer['orientation']
  ): GpuPreviewLayer;
  forDemand(layers: readonly GpuPreviewLayer[], demand: string): GpuPreviewLayer[];
  sourceBodies: Map<VideoLayer, NativeGpuVideoSourceBody>;
  preparedScene?: boolean;
  borderInk?: (color: string) => GpuPreviewLayer;
  raster: Raster;
  sourceMask?: (key: string, paint: (context: CanvasRenderingContext2D) => void) => GpuPreviewLayer;
  sourceDecoration?: (
    key: string,
    paint: (context: CanvasRenderingContext2D) => void
  ) => GpuPreviewLayer;
  sourceHeader?: (
    bounds: GpuPreviewLayer['rect'],
    key: string,
    paint: (context: CanvasRenderingContext2D) => void,
    identity: object
  ) => GpuPreviewLayer;
  groupLayer: (
    layers: readonly GpuPreviewLayer[],
    padded?: boolean,
    bounds?: GpuPreviewLayer['rect']
  ) => GpuPreviewLayer;
  spotlight: (
    layers: readonly GpuPreviewLayer[],
    frames: readonly (SceneSpotlightLayer & { sourceDemand?: string })[]
  ) => GpuPreviewLayer[];
}): GpuPreviewLayer[] {
  const { layer, source, inverse, raster, groupLayer, spotlight } = args;
  const borrowed = args.borrowed;
  const orientation = isVideoCompositionFrameSource(borrowed) ? borrowed.orientation : undefined;
  const appearance =
    layer.trackRole === 'CAMERA'
      ? (layer.clip.cameraAppearance ?? DEFAULT_CAMERA_APPEARANCE)
      : undefined;
  const dimensions = {
    sourceWidth: isVideoCompositionFrameSource(borrowed)
      ? borrowed.sourceWidth
      : source.displayWidth,
    sourceHeight: isVideoCompositionFrameSource(borrowed)
      ? borrowed.sourceHeight
      : source.displayHeight,
  };
  const media = {
    ...resolveVideoWindowMedia(layer, dimensions, 1, args.imageBank),
    frame: { x: layer.x, y: layer.y, width: layer.width, height: layer.height },
    ...(appearance ? { cameraAppearance: appearance } : {}),
  };
  const window = appearance
    ? cameraWindowFrame(media.frame, appearance.shape)
    : getFittedMediaWindowFrame(media);
  const content = args.sourceContent ?? getFittedMediaContentFrame(media);
  const bare: VideoLayer = {
    ...layer,
    rotation: 0,
    opacity: 1,
    renderState: {
      blurAmount: 0,
      opacityMultiplier: 1,
      scaleX: 1,
      scaleY: 1,
      translateX: 0,
      translateY: 0,
    },
    actions: [],
    borders: [],
    spotlights: [],
  };
  const traceWindow = (context: CanvasRenderingContext2D) => {
    context.fillStyle = '#fff';
    if (appearance) traceCameraShape(context, window, appearance);
    else {
      context.beginPath();
      context.roundRect(
        window.x,
        window.y,
        window.width,
        window.height,
        roundedWindowRadius(window.width, window.height, layer.clip.windowCornerRadius ?? 0)
      );
    }
    context.fill();
  };
  const hasMagnifier = layer.actions?.some(
    (action) =>
      action.gestureFeedback?.effect === 'magnify' &&
      action.gestureFeedback.lens &&
      action.gestureFeedback.lens.scale > 1
  );
  const needsSource = !layer.effectActionsOnly || hasMagnifier;
  let sourceBodyPlan = needsSource ? args.sourceBodies.get(args.sourceOwner) : undefined;
  if (needsSource && !sourceBodyPlan) {
    const mirror: QuickEditHomography =
      layer.trackRole === 'CAMERA' && layer.clip.cameraMirrored
        ? [-1, 0, layer.x * 2 + layer.width, 0, 1, 0, 0, 0, 1]
        : IDENTITY;
    const sourceInverse = invertQuickEditProjection(
      multiplyQuickEditProjections(layer.sourceContentTransform ?? IDENTITY, mirror)
    );
    if (!sourceInverse) throw new Error('Source projection is unavailable.');
    const picture = args.sourceLayer(content, sourceInverse, orientation);
    const sourceLayers: GpuPreviewLayer[] = [picture];
    let header: GpuPreviewLayer | null =
      layer.effectActionsOnly &&
      !layer.actions?.some((action) => action.gestureFeedback?.effect === 'magnify')
        ? null
        : nativeGpuWindowHeader(
            media,
            args.sourceHeader && media.windowHeaderImage
              ? (paint, _padded, bounds) => {
                  if (!bounds) throw new Error('Header raster dimensions are unavailable.');
                  const image = media.windowHeaderImage!;
                  return args.sourceHeader!(
                    bounds,
                    nativeGpuWindowHeaderKey(layer, image),
                    paint,
                    image
                  );
                }
              : raster,
            sourceInverse
          );
    if (header && args.headerLayer) header = args.headerLayer(header);
    const paintMask = (context: CanvasRenderingContext2D) => {
      traceWindow(context);
      if (layer.clip.sourceCrop && !header) {
        const crop = layer.clip.sourceCrop;
        context.globalCompositeOperation = 'destination-in';
        context.fillRect(
          content.x + content.width * crop.x,
          content.y + content.height * crop.y,
          content.width * crop.width,
          content.height * crop.height
        );
      }
    };
    const [sx, shearX, tx, shearY, sy, ty, px, py, w] = sourceInverse;
    const directWindow =
      args.preparedScene &&
      !appearance &&
      !header &&
      !layer.clip.sourceCrop &&
      !args.sourceOwner.spotlights?.length &&
      !args.sourceOwner.actions?.some((action) => action.gestureFeedback?.effect === 'magnify') &&
      !layer.renderState.blurAmount &&
      picture.source === source &&
      !picture.imageFilters &&
      !picture.clip &&
      sx > 0 &&
      sx === sy &&
      !shearX &&
      !shearY &&
      !px &&
      !py &&
      w === 1;
    if (header && layer.clip.sourceCrop) {
      const crop = layer.clip.sourceCrop;
      sourceLayers[0] = {
        ...sourceLayers[0]!,
        clip: {
          rect: {
            x: content.x + content.width * crop.x,
            y: header.rect.y + header.rect.height,
            width: content.width * crop.width,
            height: content.height * crop.height,
          },
          radius: 0,
          shape: 'hard-rect',
        },
      };
    }
    if (directWindow) {
      sourceLayers[0] = {
        ...picture,
        clip: {
          rect: {
            x: window.x * sx + tx,
            y: window.y * sy + ty,
            width: window.width * sx,
            height: window.height * sy,
          },
          radius:
            roundedWindowRadius(window.width, window.height, layer.clip.windowCornerRadius ?? 0) *
            sx,
        },
      };
    } else {
      const maskKey = JSON.stringify([
        window,
        appearance,
        layer.clip.windowCornerRadius ?? 0,
        !header && layer.clip.sourceCrop ? [layer.clip.sourceCrop, content] : null,
      ]);
      const mask = args.sourceMask ? args.sourceMask(maskKey, paintMask) : raster(paintMask, true);
      if (header) sourceLayers.unshift(header);
      sourceLayers.push({ ...mask, blend: 'mask' });
    }
    const decorationMedia = {
      ...resolveVideoWindowMedia(bare, dimensions, 1, args.imageBank),
      frame: bare,
    };
    const sourceBody: GpuPreviewLayer[] = [];
    if (
      resolveVideoMediaShadowParams(
        decorationMedia.shadowIntensity,
        decorationMedia.displayScale,
        decorationMedia.shadowMode,
        decorationMedia.camera
      )
    ) {
      const paint = (context: CanvasRenderingContext2D) =>
        paintNativeGpuDecoration(context, decorationMedia);
      const key = JSON.stringify([
        { x: bare.x, y: bare.y, width: bare.width, height: bare.height },
        decorationMedia.sourceWidth,
        decorationMedia.sourceHeight,
        decorationMedia.fitMode,
        decorationMedia.sourceCrop,
        decorationMedia.windowCornerRadius,
        decorationMedia.windowHeader,
        decorationMedia.windowHeaderImage
          ? [
              decorationMedia.windowHeaderImage.naturalWidth,
              decorationMedia.windowHeaderImage.naturalHeight,
            ]
          : null,
        decorationMedia.cameraAppearance,
        decorationMedia.camera,
        decorationMedia.displayScale,
        decorationMedia.shadowColor,
        decorationMedia.shadowIntensity,
        decorationMedia.shadowMode,
        decorationMedia.cameraShadowLocalVector,
      ]);
      sourceBody.push(
        args.sourceDecoration ? args.sourceDecoration(key, paint) : raster(paint, true)
      );
    }
    sourceBody.push(directWindow ? sourceLayers[0]! : groupLayer(sourceLayers, true));
    // A single same-grid child already is the complete source snapshot.
    sourceBodyPlan = {
      layers: sourceBody,
      snapshot: sourceBody.length === 1 ? sourceBody[0]! : groupLayer(sourceBody, true),
    };
    args.sourceBodies.set(args.sourceOwner, sourceBodyPlan);
  }
  const sourceBody = sourceBodyPlan?.layers ?? [];
  let body: GpuPreviewLayer[] = layer.effectActionsOnly ? [] : [...sourceBody];
  if (!layer.effectActionsOnly && layer.spotlights?.length) {
    const snapshot = groupLayer(body, true);
    const modified = spotlight(
      body,
      layer.spotlights.map((state) => ({
        ...sampleCompositionSpotlightLayer({
          state,
          window:
            state.coordinateSpace === 'source-window'
              ? getFittedMediaOriginalWindowFrame(media)
              : window,
          extent: window,
          projection: IDENTITY,
          scale: 1,
          clip: { rect: window, radius: layer.clip.windowCornerRadius ?? 0 },
        }),
        sourceDemand: `sceneLens:${state.id}`,
      }))
    );
    const windowMask = raster(traceWindow, true);
    body = [
      snapshot,
      { ...windowMask, blend: 'erase' },
      { ...groupLayer([...modified, { ...windowMask, blend: 'mask' }], true), blend: 'add' },
    ];
  }
  const sourceSnapshot = sourceBodyPlan?.snapshot;
  const magnifierBounds: GpuPreviewLayer['rect'][] = [];
  let boundedMagnifiers = true;
  for (const action of layer.actions ?? []) {
    const feedback = action.gestureFeedback;
    if (feedback?.effect !== 'magnify' || !feedback.lens || feedback.lens.scale <= 1) continue;
    if (!sourceSnapshot) throw new Error('Pointer lens source is unavailable.');
    const actionScale =
      (content.width / media.sourceWidth + content.height / media.sourceHeight) / 2;
    const sourcePoint = action.point ?? feedback.point;
    const point = {
      x: content.x + sourcePoint.x * content.width,
      y: content.y + sourcePoint.y * content.height,
    };
    if (layer.trackRole === 'CAMERA' && layer.clip.cameraMirrored)
      point.x = 2 * layer.x + layer.width - point.x;
    const projected = layer.sourceContentTransform
      ? projectQuickEditPoint(layer.sourceContentTransform, point)
      : point;
    if (!projected) throw new Error('Pointer lens projection is unavailable.');
    const innerScale = layer.sourceContentTransform
      ? Math.hypot(layer.sourceContentTransform[0], layer.sourceContentTransform[3])
      : 1;
    const radius = feedback.radius * actionScale * innerScale;
    const bounds = {
      x: projected.x - radius,
      y: projected.y - radius,
      width: radius * 2,
      height: radius * 2,
    };
    const shape = feedback.lens.shape;
    const shadowFeedback = {
      ...feedback,
      point: projected,
      radius,
      stroke: feedback.stroke * Math.max(0.2, actionScale) * innerScale,
    };
    const artworkBounds = pointerFeedbackLensPaintBounds({
      ...shadowFeedback,
      stroke: Math.max(shadowFeedback.stroke, feedback.stroke * Math.max(0.2, actionScale)),
    });
    if (artworkBounds) magnifierBounds.push(artworkBounds);
    else boundedMagnifiers = false;
    const trace = (context: CanvasRenderingContext2D) => {
      context.beginPath();
      if (shape === 'circle') context.arc(projected.x, projected.y, radius, 0, Math.PI * 2);
      else context.roundRect(bounds.x, bounds.y, bounds.width, bounds.height, radius * 0.18);
    };
    body.push(
      raster(
        (context) => drawPointerFeedbackLensShadow(context, shadowFeedback),
        true,
        artworkBounds ?? undefined
      )
    );
    body.push(
      groupLayer(
        [
          {
            ...args.forDemand([sourceSnapshot], sourceClickSamplingDemandId(action))[0]!,
            lens: {
              bounds,
              scale: feedback.lens.scale,
              optics: feedback.lens.optics ?? 'flat',
              edgeWidth: feedback.lens.edgeWidth ?? 8,
              corner: shape === 'circle' ? 'circle' : 0.18,
            },
            clip: {
              rect: bounds,
              radius: radius * 0.18,
              ...(shape === 'circle' ? { shape: 'ellipse' } : {}),
            },
          },
        ],
        true,
        artworkBounds ?? undefined
      )
    );
    body.push(
      raster(
        (context) => {
          context.save();
          trace(context);
          context.globalAlpha = feedback.opacity;
          context.strokeStyle = feedback.color;
          context.lineWidth = feedback.stroke * Math.max(0.2, actionScale);
          context.stroke();
          context.restore();
        },
        true,
        artworkBounds ?? undefined
      )
    );
  }
  const ordinaryActions =
    layer.actions?.filter((action) => action.gestureFeedback?.effect !== 'magnify') ?? [];
  const paintsBorders = !layer.effectActionsOnly || layer.deferSourceBorders === true;
  const stroke =
    args.borderInk &&
    !appearance &&
    paintsBorders &&
    !ordinaryActions.length &&
    layer.borders?.length
      ? nativeGpuBorderLayer(
          args.borderInk,
          layer.borders,
          window,
          roundedWindowRadius(window.width, window.height, layer.clip.windowCornerRadius ?? 0),
          getFittedMediaOriginalWindowFrame(media),
          layer.sourceContentTransform
        )
      : undefined;
  const rasterBorders = stroke ? [] : (layer.borders ?? []);
  if (stroke) body.push(stroke);
  const ordinaryBounds =
    ordinaryActions.length || rasterBorders.length
      ? resolveVideoSourceActionPaintBounds(
          { ...bare, actions: ordinaryActions, borders: rasterBorders },
          dimensions,
          1,
          args.imageBank
        )
      : null;
  if ((ordinaryActions.length || rasterBorders.length) && ordinaryBounds !== null)
    body.push(
      raster(
        (context) =>
          drawCompositionVisualLayer(
            context,
            {
              ...bare,
              effectActionsOnly: true,
              deferSourceBorders: !layer.effectActionsOnly || layer.deferSourceBorders === true,
              actions: ordinaryActions,
              borders: rasterBorders,
            },
            1,
            1,
            args.imageBank,
            args.media
          ),
        true,
        ordinaryBounds
      )
    );
  const [direct] = body;
  if (!direct) return [];
  // Keep the source as one draw in its parent pass, including when it has ink or feedback.
  if (
    args.preparedScene &&
    layer.opacity === 1 &&
    !layer.renderState.blurAmount &&
    body.length === 1 &&
    ((direct.source === source && direct.clip) || direct.border)
  ) {
    return [{ ...direct, inverse: multiplyQuickEditProjections(direct.inverse, inverse) }];
  }
  let feedbackBounds: GpuPreviewLayer['rect'] | undefined;
  if (
    layer.effectActionsOnly &&
    ordinaryBounds !== undefined &&
    !layer.borders?.length &&
    boundedMagnifiers &&
    (magnifierBounds.length || ordinaryBounds)
  ) {
    const footprints = ordinaryBounds ? [...magnifierBounds, ordinaryBounds] : magnifierBounds;
    const x = Math.min(...footprints.map((bounds) => bounds.x));
    const y = Math.min(...footprints.map((bounds) => bounds.y));
    feedbackBounds = {
      x,
      y,
      width: Math.max(...footprints.map((bounds) => bounds.x + bounds.width)) - x,
      height: Math.max(...footprints.map((bounds) => bounds.y + bounds.height)) - y,
    };
  }
  const material =
    sourceBodyPlan &&
    body.length === sourceBody.length &&
    body.every((entry, index) => entry === sourceBody[index])
      ? sourceBodyPlan.snapshot
      : groupLayer(body, true, feedbackBounds);
  return [
    {
      ...material,
      inverse:
        material.source === source
          ? multiplyQuickEditProjections(material.inverse, inverse)
          : inverse,
      opacity: layer.opacity,
      blur: layer.renderState.blurAmount,
    },
  ];
}

/** One selected source pose owns body/sharp reuse and source decoration leases. */
export function createNativeGpuVideoLayerBuilder(args: {
  preparedScene?: boolean;
  borderInk?: (color: string) => GpuPreviewLayer;
  select(
    layer: VideoLayer,
    frame: Pick<VideoCompositionFrame, 'visualLayers'>,
    time: number,
    demand?: string
  ): {
    frames: ReadonlyMap<string, VideoFrame>;
    media: ReadonlyMap<string, VideoCompositionMediaSource>;
    sourceRasterScale?: (clipId: string) => number | undefined;
  };
  imageBank: Record<string, HTMLImageElement>;
  inverse(layer: VideoLayer): QuickEditHomography | null;
  raster: Raster;
  groupLayer: Parameters<typeof buildNativeGpuVideoLayers>[0]['groupLayer'];
  spotlight: Parameters<typeof buildNativeGpuVideoLayers>[0]['spotlight'];
  ownerDocument: Document;
  plane: GpuPreviewLayer['rect'];
  retain(lease: { release(): void }): void;
  density(value: number): void;
  sourceMask?: NativeGpuSourceMaterial;
  sourceDecoration?: NativeGpuSourceMaterial;
  sourceHeader?: NativeGpuSourceMaterial;
}) {
  const demands = new WeakMap<object, { demand: string; build(demand: string): GpuPreviewLayer }>();
  const forDemand = (layers: readonly GpuPreviewLayer[], prefix: string): GpuPreviewLayer[] =>
    layers.map((layer) => {
      const descriptor = demands.get(layer.source);
      if (descriptor) {
        const demand = descriptor.demand === 'body' ? prefix : `${prefix}/${descriptor.demand}`;
        const replacement = descriptor.build(demand);
        demands.set(replacement.source, { ...descriptor, demand });
        return { ...layer, ...replacement, inverse: layer.inverse };
      }
      if ('kind' in layer.source && layer.source.kind === 'group') {
        const group = layer.source;
        const children = forDemand(group.layers, prefix);
        if (children.some((child, index) => child !== group.layers[index]))
          return { ...layer, source: { ...layer.source, layers: children } };
      }
      return layer;
    });
  const bodies = new Map<
    Pick<VideoCompositionFrame, 'visualLayers'>,
    Map<number, Map<VideoLayer, NativeGpuVideoSourceBody>>
  >();
  const material =
    (owner: NativeGpuSourceMaterial) =>
    (key: string, paint: (context: CanvasRenderingContext2D) => void) => {
      const lease = owner(args.ownerDocument, args.plane, key, paint);
      args.retain(lease);
      return lease.layer;
    };
  const headerMaterial = args.sourceHeader
    ? (
        bounds: GpuPreviewLayer['rect'],
        key: string,
        paint: (context: CanvasRenderingContext2D) => void,
        identity: object
      ) => {
        const lease = args.sourceHeader!(args.ownerDocument, bounds, key, paint, identity);
        args.retain(lease);
        return lease.layer;
      }
    : undefined;
  const build = (
    layer: VideoLayer,
    sourceOwner: VideoLayer,
    frame: Pick<VideoCompositionFrame, 'visualLayers'>,
    time: number
  ) => {
    const selected = args.select(sourceOwner, frame, time);
    const placement = (demand: string) => {
      const selectedDemand = args.select(sourceOwner, frame, time, demand);
      const borrowed = selectedDemand.media.get(layer.clipId);
      const density = selectedDemand.sourceRasterScale?.(layer.clipId);
      if (!isVideoCompositionFrameSource(borrowed) || density === undefined) return undefined;
      const media = {
        ...resolveVideoWindowMedia(sourceOwner, borrowed, 1, args.imageBank),
        frame: sourceOwner,
      };
      const image = media.windowHeaderImage;
      if (!image) return undefined;
      const raster = resolveFittedWindowRaster(media, density, image.naturalHeight);
      const window = getFittedMediaWindowFrame(media);
      return {
        content: raster.source,
        header: {
          x: window.x,
          y: window.y,
          width: window.width,
          height: raster.visible.y - window.y,
        },
      };
    };
    const source = selected.frames.get(layer.clipId);
    if (!source) throw new Error('GPU video source is unavailable.');
    const filters = sourceOwner.clip.sourceFilters;
    const original = selected.media.get(layer.clipId);
    const logical = isVideoCompositionFrameSource(original)
      ? { width: original.sourceWidth, height: original.sourceHeight }
      : { width: source.displayWidth, height: source.displayHeight };
    const sourceFilter = (orientation?: GpuPreviewLayer['orientation']) =>
      filters
        ? {
            imageFilters: {
              stack: filters,
              projectTime: time,
              logical: sourceImageFilterPlaneSize(logical, orientation?.rotation),
            },
          }
        : {};
    const inverse = args.inverse(layer);
    if (!inverse) throw new Error('Visual layer projection is unavailable.');
    let frameBodies = bodies.get(frame);
    if (!frameBodies) {
      frameBodies = new Map();
      bodies.set(frame, frameBodies);
    }
    let sourceBodies = frameBodies.get(time);
    if (!sourceBodies) {
      sourceBodies = new Map();
      frameBodies.set(time, sourceBodies);
    }
    return buildNativeGpuVideoLayers({
      preparedScene: args.preparedScene === true,
      layer,
      source,
      borrowed: selected.media.get(layer.clipId),
      media: selected.media,
      imageBank: args.imageBank,
      inverse,
      sourceOwner,
      sourceBodies,
      ...(args.borderInk ? { borderInk: args.borderInk } : {}),
      forDemand,
      ...(placement('body') ? { sourceContent: placement('body')!.content } : {}),
      headerLayer(header) {
        if (!selected.sourceRasterScale?.(layer.clipId)) return header;
        const create = (demand: string) => {
          const target = placement(demand);
          return {
            ...args.groupLayer(
              [{ ...header, rect: target?.header ?? header.rect, inverse: IDENTITY }],
              true,
              target?.header ?? header.rect
            ),
            inverse: header.inverse,
          };
        };
        const leaf = create('body');
        demands.set(leaf.source, { demand: 'body', build: create });
        return leaf;
      },
      sourceLayer(content, sourceInverse, orientation) {
        const borrowed = selected.media.get(layer.clipId);
        if (
          (!isVideoCompositionFrameSource(borrowed) || !borrowed.preparedSampling) &&
          selected.sourceRasterScale?.(layer.clipId) === undefined
        )
          return {
            source,
            ...sourceFilter(orientation),
            rect: content,
            inverse: sourceInverse,
            ...(orientation ? { orientation } : {}),
          };
        const create = (demand: string): GpuPreviewLayer => {
          const selectedDemand = args.select(sourceOwner, frame, time, demand);
          const borrowed = selectedDemand.media.get(layer.clipId);
          const sampling = isVideoCompositionFrameSource(borrowed)
            ? borrowed.preparedSampling
            : undefined;
          const target = placement(demand);
          const destination = target?.content ?? content;
          const clip =
            sourceOwner.clip.sourceCrop && target
              ? {
                  rect: {
                    x: destination.x + sourceOwner.clip.sourceCrop.x * destination.width,
                    y: target.header.y + target.header.height,
                    width: destination.width * sourceOwner.clip.sourceCrop.width,
                    height: destination.height * sourceOwner.clip.sourceCrop.height,
                  },
                  radius: 0,
                  shape: 'hard-rect' as const,
                }
              : undefined;
          const prepared = sampling
            ? preparedSourceGpuLayers(sampling, 'body', destination, filters, time)
            : null;
          if (prepared) {
            args.density(prepared.density);
            if (prepared.layers.length === 1) {
              const tile = prepared.layers[0]!;
              return {
                ...tile,
                inverse: multiplyQuickEditProjections(tile.inverse, sourceInverse),
                ...(clip ? { clip } : {}),
              };
            }
            const x = Math.min(...prepared.layers.map((layer) => layer.rect.x));
            const y = Math.min(...prepared.layers.map((layer) => layer.rect.y));
            const bounds = {
              x,
              y,
              width:
                Math.max(...prepared.layers.map((layer) => layer.rect.x + layer.rect.width)) - x,
              height:
                Math.max(...prepared.layers.map((layer) => layer.rect.y + layer.rect.height)) - y,
            };
            const grouped = args.groupLayer(prepared.layers, true, bounds);
            return { ...grouped, inverse: sourceInverse, ...(clip ? { clip } : {}) };
          }
          const source = selectedDemand.frames.get(layer.clipId);
          if (!source) throw new Error('GPU video source is unavailable.');
          return {
            ...args.groupLayer(
              [
                {
                  source,
                  ...sourceFilter(orientation),
                  rect: destination,
                  inverse: IDENTITY,
                  ...(orientation ? { orientation } : {}),
                },
              ],
              true
            ),
            inverse: sourceInverse,
            ...(clip ? { clip } : {}),
          };
        };
        const leaf = create('body');
        demands.set(leaf.source, { demand: 'body', build: create });
        return leaf;
      },
      raster: args.raster,
      groupLayer: args.groupLayer,
      spotlight: args.spotlight,
      ...(args.sourceMask ? { sourceMask: material(args.sourceMask) } : {}),
      ...(args.sourceDecoration ? { sourceDecoration: material(args.sourceDecoration) } : {}),
      ...(headerMaterial ? { sourceHeader: headerMaterial } : {}),
    });
  };
  return Object.assign(build, {
    forDemand,
    retainDemandSnapshots(layer: GpuPreviewLayer, variants: ReadonlyMap<string, GpuPreviewLayer>) {
      demands.set(layer.source, {
        demand: 'body',
        build(demand) {
          const replacement = variants.get(demand);
          if (!replacement) throw new Error('Enhanced exposure demand snapshot is unavailable.');
          return replacement;
        },
      });
    },
  });
}
