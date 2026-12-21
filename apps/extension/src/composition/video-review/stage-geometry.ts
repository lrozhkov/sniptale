import {
  reviewPresentedStageProjection,
  type ReviewPresentedGeometry,
} from '../../workflows/video-review/gpu-preview-geometry';
import { uncropMediaSourceRect } from '../../features/video/project/media-crop';
import { createReviewAnnotationGeometry } from './annotation-effects-geometry';
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { serializePaintToCss } from '@sniptale/foundation/paint';
import { VideoResolutionPreset } from '@sniptale/runtime-contracts/video/types/types';
import { resolveVideoExportDimensions } from '../../features/video/project/export/output-dimensions';
import { fitVideoRect } from '../../features/video/review/geometry';
import type { ReviewRegion, ReviewSource } from '../../features/video/review/types';
import { quickEditPlaneProjection } from '../../features/video/composition/motion/spatial-geometry';
import { evaluateQuickEditBordersAtTime } from '../../features/video/review/advanced/border';
import { evaluateQuickEditSpotlightsAtTime } from '../../features/video/review/advanced/focus';
import {
  sampleQuickEditWindow,
  computeQuickEditSceneLayout,
  quickEditCropCamera,
  computeQuickEditSpatialWindow,
  computeQuickEditSpatialRasterLayout,
  computeQuickEditSceneSize,
  computeQuickEditWindowTransform,
  computeQuickEditSourceWindowTransform,
  computeQuickEditSceneCamera,
  computeQuickEditVideoTransform,
} from '../../features/video/review/advanced/scene';
import {
  resolveQuickEditSourceAppearanceAtTime,
  type QuickEditSourceStyleSlice,
} from '../../features/video/review/advanced/source-style';
import type {
  QuickEditBackgroundSettings,
  QuickEditCameraTransform,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';

export type ReviewStageScene = {
  sourceFilters?: import('../../features/video/review/advanced/types').QuickEditAdvancedState['sourceFilters'];
  sourceStyles?: readonly QuickEditSourceStyleSlice[] | undefined;
  background: QuickEditBackgroundSettings;
  canvas?: { width: number; height: number } | undefined;
  windowHeader?:
    | import('../../features/video/review/advanced/types').QuickEditWindowHeader
    | undefined;
  camera: QuickEditCameraTransform;
  focus?: { regions: readonly QuickEditZoomRegion[]; time: number };
};

export type ReviewStageCommentGeometry = {
  output: { width: number; height: number };
  projection?:
    | import('../../features/video/composition/motion/spatial-geometry').QuickEditHomography
    | undefined;
  videoTransform: { x: number; y: number; width: number; height: number } | null;
};

export type ReviewStageDisplayScale = 'fit' | 'original';

type ReviewStageGeometryInput = {
  source: ReviewSource;
  scene?: ReviewStageScene;
  displayScale?: ReviewStageDisplayScale | undefined;
  zoom?: { region: QuickEditZoomRegion };
  comments?: { onGeometry?(geometry: ReviewStageCommentGeometry): void };
};

/** Stage pixels: the host box measured once and on every resize. */
export function useReviewStageViewport(host: RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({ width: 1, height: 1 });
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const measure = () =>
      setSize({ width: Math.max(1, node.clientWidth), height: Math.max(1, node.clientHeight) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [host]);
  return size;
}

function backgroundPaintOf(background: {
  type: 'solid' | 'gradient' | 'image';
  color?: string;
  gradient?: import('@sniptale/foundation/paint').Gradient;
}): string {
  if (background.type === 'solid' && background.color) return background.color;
  if (background.type === 'gradient' && background.gradient)
    return serializePaintToCss({ kind: 'gradient', gradient: background.gradient });
  return '#000000';
}

/** Align the stationary raster bounds; fractional video boxes expose the black stage edge. */
function snapPreviewRect(rect: ReviewRegion): ReviewRegion {
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  };
}

function previewSceneLayout(input: Parameters<typeof computeQuickEditSceneLayout>[0]) {
  const layout = computeQuickEditSceneLayout(input);
  if (layout.sourceCrop && layout.visibleVideoRect) {
    const visibleVideoRect = snapPreviewRect(layout.visibleVideoRect);
    const crop = layout.sourceCrop;
    const videoRect = uncropMediaSourceRect(visibleVideoRect, crop);
    const windowRect = {
      ...visibleVideoRect,
      y: Math.round(layout.windowRect.y),
      height: visibleVideoRect.y + visibleVideoRect.height - Math.round(layout.windowRect.y),
    };
    return {
      ...layout,
      videoRect,
      visibleVideoRect,
      windowRect,
      videoTransform: computeQuickEditVideoTransform({
        videoRect,
        windowRect,
        camera: input.camera,
      }),
    };
  }
  const videoRect = snapPreviewRect(layout.videoRect);
  const windowRect = {
    ...videoRect,
    y: Math.round(layout.windowRect.y),
    height: videoRect.height + videoRect.y - Math.round(layout.windowRect.y),
  };
  // Camera motion stays subpixel-smooth and overlays use the same displayed frame bounds.
  return {
    ...layout,
    videoRect,
    windowRect,
    videoTransform: computeQuickEditVideoTransform({ videoRect, windowRect, camera: input.camera }),
  };
}

/** Pure scene geometry keeps CSS fitting separate from canonical output pixels. */
export function resolveReviewStageGeometry(
  props: ReviewStageGeometryInput,
  viewport: { width: number; height: number },
  presented?: ReviewPresentedGeometry | null
) {
  const sceneSize = presented
    ? presented.logical
    : props.scene
      ? computeQuickEditSceneSize({ ...props.scene, source: props.source })
      : props.source;
  const appearanceScene =
    props.scene && !presented && props.scene.sourceStyles?.length
      ? (() => {
          const appearance = resolveQuickEditSourceAppearanceAtTime(
            {
              background: props.scene.background,
              ...(props.scene.windowHeader ? { windowHeader: props.scene.windowHeader } : {}),
              ...(props.scene.sourceFilters ? { sourceFilters: props.scene.sourceFilters } : {}),
            },
            props.scene.sourceStyles,
            props.scene.focus?.time ?? 0
          );
          return {
            ...props.scene,
            background: appearance.background,
            windowHeader: appearance.windowHeader,
            sourceFilters: appearance.sourceFilters,
          };
        })()
      : props.scene;
  const sampled =
    appearanceScene && !presented
      ? sampleQuickEditWindow(appearanceScene.background, appearanceScene.focus?.time ?? 0)
      : undefined;
  const resolvedScene =
    appearanceScene && sampled && sampled !== appearanceScene.background
      ? { ...appearanceScene, background: sampled }
      : appearanceScene;
  const resolvedProps: ReviewStageGeometryInput =
    resolvedScene && resolvedScene !== props.scene ? { ...props, scene: resolvedScene } : props;
  const displayRect =
    props.displayScale === 'original'
      ? {
          x: Math.max(0, (viewport.width - sceneSize.width) / 2),
          y: Math.max(0, (viewport.height - sceneSize.height) / 2),
          width: sceneSize.width,
          height: sceneSize.height,
        }
      : fitVideoRect(viewport, sceneSize);
  const size = snapPreviewRect(displayRect);
  const sceneLayout = presented
    ? scalePresentedLayout(presented, size)
    : resolvedScene
      ? previewSceneLayout({
          output: displayRect,
          canvas: resolvedScene.canvas,
          windowHeader: resolvedScene.windowHeader,
          source: props.source,
          background: resolvedScene.background,
          camera: resolvedScene.camera,
        })
      : null;
  const zoomLayout = props.zoom
    ? previewSceneLayout({
        output: displayRect,
        canvas: resolvedScene?.canvas,
        windowHeader: resolvedScene?.windowHeader,
        source: props.source,
        background: resolvedScene?.background ?? { enabled: false },
        camera:
          props.zoom.region.spotlight || props.zoom.region.border
            ? (resolvedScene?.camera ?? { scale: 1, centerX: 0.5, centerY: 0.5 })
            : quickEditCropCamera(
                props.zoom.region.transform,
                resolvedScene ? { ...resolvedScene, source: props.source } : undefined
              ),
      })
    : null;
  const backgroundPaint = resolvedScene?.background.enabled
    ? backgroundPaintOf(resolvedScene.background)
    : null;
  // Drawing maps into the represented pixels, so the post-camera rect is authoritative.
  const content = sceneLayout ? sceneLayout.videoTransform : fitVideoRect(size, props.source);
  const decorations = resolveStageDecorations(resolvedProps, size, sceneLayout);
  const watermarkOutput = resolveVideoExportDimensions(
    sceneSize.width,
    sceneSize.height,
    VideoResolutionPreset.SOURCE
  );
  return {
    size,
    watermarkOutput,
    annotationGeometry: createReviewAnnotationGeometry({
      source: props.source,
      output: watermarkOutput,
      background: resolvedScene?.background ?? { enabled: false },
      canvas: resolvedScene?.canvas,
      windowHeader: resolvedScene?.windowHeader,
      camera: resolvedScene?.camera ?? { scale: 1, centerX: 0.5, centerY: 0.5 },
    }),
    sceneLayout,
    zoomLayout,
    backgroundPaint,
    content,
    ...decorations,
  };
}

/** Reuse published layout values; CSS fitting must not evaluate another camera pose. */
function scalePresentedLayout(
  presented: ReviewPresentedGeometry,
  output: { width: number; height: number }
) {
  const x = output.width / presented.logical.width;
  const y = output.height / presented.logical.height;
  const rect = (value: ReviewRegion) => ({
    x: value.x * x,
    y: value.y * y,
    width: value.width * x,
    height: value.height * y,
  });
  const layout = presented.layout;
  return {
    ...layout,
    contentRect: rect(layout.contentRect),
    windowRect: rect(layout.windowRect),
    videoRect: rect(layout.videoRect),
    videoTransform: rect(layout.videoTransform),
    ...(layout.visibleVideoRect ? { visibleVideoRect: rect(layout.visibleVideoRect) } : {}),
  };
}

/** Focus decorations share one represented frame, scale, and clipping plane. */
function resolveStageDecorations(
  props: ReviewStageGeometryInput,
  size: { width: number; height: number },
  sceneLayout: ReturnType<typeof previewSceneLayout> | null
) {
  const scene = props.scene;
  if (!sceneLayout || !scene) return { spotlight: [], borders: [], overlayClip: undefined };
  const scale = size.width / Math.max(1, scene.canvas?.width ?? props.source.width);
  const focus = scene.focus
    ? {
        ...scene.focus,
        output: size,
        video: computeQuickEditSourceWindowTransform(sceneLayout),
        scale: scale * scene.camera.scale,
      }
    : null;
  const clip = computeQuickEditSceneCamera(sceneLayout, scene.background).windowClip;
  const overlayClip = {
    rect: clip,
    radius: scene.background.enabled
      ? ((scene.background.layout.cornerRadius * size.width) /
          Math.max(1, scene.canvas?.width ?? props.source.width)) *
        (clip.width / sceneLayout.windowRect.width)
      : 0,
  };
  return {
    spotlight: focus ? evaluateQuickEditSpotlightsAtTime(focus) : [],
    borders: focus ? evaluateQuickEditBordersAtTime(focus) : [],
    overlayClip,
  };
}

/** Rasterize before outer zoom: tilt can bring off-viewport click pixels back into view. */
export function resolveReviewClickRaster(
  layout: ReturnType<typeof previewSceneLayout>,
  background: QuickEditBackgroundSettings,
  clip: { rect: ReviewRegion; radius: number }
) {
  if (!layout.spatial)
    return {
      video: layout.videoTransform,
      clip,
      transform: undefined,
      window: {
        videoRect: layout.videoRect,
        visibleVideoRect: layout.visibleVideoRect,
        sourceCrop: layout.sourceCrop,
        windowRect: layout.windowRect,
        transform: computeQuickEditWindowTransform(layout),
      },
    };
  const raster = computeQuickEditSpatialRasterLayout(layout, background);
  const base = layout.windowRect;
  const scale = clip.rect.width / base.width;
  return {
    video: raster.videoTransform,
    clip: { rect: base, radius: clip.radius / scale },
    transform: { scale, x: clip.rect.x - scale * base.x, y: clip.rect.y - scale * base.y },
    window: {
      videoRect: raster.videoRect,
      visibleVideoRect: raster.visibleVideoRect,
      sourceCrop: raster.sourceCrop,
      windowRect: raster.windowRect,
      transform: computeQuickEditWindowTransform(raster),
    },
  };
}

/** Measures and reports the preview through the same scene model as export. */
export function useReviewStageGeometry(
  props: ReviewStageGeometryInput,
  host: RefObject<HTMLDivElement | null>,
  presented?: ReviewPresentedGeometry | null
) {
  return useReviewStageGeometryAtViewport(props, useReviewStageViewport(host), presented);
}

/** Local overlay consumers share the stage measurement without subscribing its media subtree. */
function useReviewStageGeometryAtViewport(
  props: ReviewStageGeometryInput,
  viewport: { width: number; height: number },
  presented?: ReviewPresentedGeometry | null
) {
  const represented =
    presented && props.scene
      ? {
          ...props,
          scene: {
            ...props.scene,
            ...presented.scene,
            canvas: presented.scene.canvas,
            windowHeader: presented.scene.windowHeader,
            camera: presented.camera,
            ...(props.scene.focus
              ? {
                  focus: {
                    ...props.scene.focus,
                    regions: presented.scene.zoomRegions,
                    time: presented.resultTime,
                  },
                }
              : {}),
          },
        }
      : props;
  const geometry = resolveReviewStageGeometry(represented, viewport, presented);
  const commentGeometry = reviewStageCommentGeometry(represented, geometry, presented);
  const reportGeometry = props.comments?.onGeometry;
  useLayoutEffect(() => {
    if (commentGeometry) reportGeometry?.(commentGeometry);
  }, [commentGeometry, reportGeometry]);

  return geometry;
}

/** Attachment conversion shares the same accepted frame plane as visible comment handles. */
export function reviewStageCommentGeometry(
  props: ReviewStageGeometryInput,
  geometry: ReturnType<typeof resolveReviewStageGeometry>,
  presented: ReviewPresentedGeometry | null | undefined
): ReviewStageCommentGeometry | null {
  const { size, sceneLayout } = geometry;
  if (!sceneLayout) return null;
  return {
    output: size,
    projection:
      sceneLayout.spatial && presented
        ? reviewPresentedStageProjection(presented, size)
        : sceneLayout.spatial
          ? quickEditPlaneProjection(
              computeQuickEditSpatialWindow(
                sceneLayout,
                props.scene?.background ?? { enabled: false }
              ),
              computeQuickEditSpatialWindow(
                sceneLayout,
                props.scene?.background ?? { enabled: false }
              ),
              sceneLayout.spatial
            )
          : undefined,
    videoTransform: sceneLayout.videoTransform,
  };
}
