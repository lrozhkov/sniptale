import { drawStyledLayer } from '../../features/video/composition/draw/layer-mask';
import { drawReviewGraphic } from '../../features/video/composition/draw/annotation-graphics';
import { projectCursorArtwork } from '../../features/video/project/cursor-motion/paint';
import {
  resolveReviewCursorFrame,
  type ReviewCursorRecordedFacts,
} from '../../features/video/review/advanced/cursor-appearance';
import { isCanvasCommentVisibleAt } from '../../features/video/review/comments';
import { quickEditPlaneProjection } from '../../features/video/composition/motion/spatial-geometry';
import {
  evaluateReviewClicks,
  type ReviewClickCue,
} from '../../features/video/review/click-animation';
import { evaluateQuickEditBordersAtTime } from '../../features/video/review/advanced/border';
import { evaluateQuickEditSpotlightsAtTime } from '../../features/video/review/advanced/focus';
import type {
  QuickEditCursorAppearance,
  QuickEditCursorMotion,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import {
  computeQuickEditSceneCamera,
  computeQuickEditSpatialWindow,
  computeQuickEditSpatialRasterLayout,
  computeQuickEditWindowTransform,
  computeQuickEditSourceWindowTransform,
  quickEditVisibleVideoTransform,
} from '../../features/video/review/advanced/scene';
import {
  clipReviewSceneContent,
  drawReviewSceneComments,
  spatialReviewCommentSpace,
} from './scene-frame';
import { drawReviewAnnotationFrame } from './annotation-renderer';
import { reviewAnnotationLayers } from '../../features/video/composition/draw/annotation-text';
import type { ReviewGraphic } from '../../features/video/review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import { drawReviewClicks } from './render-click-animation';
import { reviewSpatialOverlayBounds } from './spatial-overlay-bounds';
import { drawSceneBorders } from '../../features/video/composition/draw/border';
import { drawSceneSpotlights } from '../../features/video/composition/draw/spotlight';
import type { ReviewSpatialRenderer } from '../../features/video/composition/canvas/spatial-renderer';
import type { ReviewWindowRaster } from './window-header';
import type { ReviewExportSamplingFrame } from './export-source-sampling';

/** Sharp content annotations project together; viewport comments remain in output space. */
export function drawReviewSceneOverlays(args: {
  scene: Parameters<typeof drawReviewSceneComments>[1] & {
    cursorAppearance?: QuickEditCursorAppearance | undefined;
    cursorMotions?: QuickEditCursorMotion[] | undefined;
    recordedCursor?: ReviewCursorRecordedFacts | null | undefined;
    layout: ReturnType<
      typeof import('../../features/video/review/advanced/scene').computeQuickEditSceneLayout
    >;
  };
  renderer?: ReviewSpatialRenderer | undefined;
  context: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  spotlightScratch: HTMLCanvasElement | null;
  acquirePlaybackMasks?: Parameters<typeof drawSceneSpotlights>[5];
  acquireStockMasks?: Parameters<typeof drawSceneSpotlights>[6];
  regions: readonly QuickEditZoomRegion[];
  globalResultTime: number;
  cameraScale: number;
  sourceWidth: number;
  windowRaster?: ReviewWindowRaster | null | undefined;
  clicks?: readonly ReviewClickCue[] | undefined;
  /** A track viewport is part of the projected material. The final canvas is not. */
  projectTrackGraphics?: boolean;
  annotationFrames?: readonly Parameters<typeof drawReviewAnnotationFrame>[1][];
  annotationText?: {
    clips: readonly ReviewGraphic[];
    viewport: { width: number; height: number };
    content: { width: number; height: number };
    resultTime: number;
    includeViewport: boolean;
    live?:
      | import('../../features/video/composition/draw/live-region').CanvasRegionSource
      | undefined;
    segments?: readonly ReviewTimeSegment[];
  };
  exportSampling?: ReviewExportSamplingFrame;
  sharpPaint?: (
    context: CanvasRenderingContext2D,
    lens: ReviewExportSamplingFrame['plan']['lenses'][number]
  ) => void;
}) {
  const { scene, context, canvas, renderer: spatialRenderer } = args;
  const { layout, background, comments: burned = [] } = scene;
  const spatial = layout.spatial && spatialRenderer;
  const overlayLayout = spatial ? computeQuickEditSpatialRasterLayout(layout, background) : layout;
  const overlayBackground = spatial
    ? { ...background, zoomBehavior: 'fixed' as const }
    : background;
  const motion = computeQuickEditSceneCamera(overlayLayout, overlayBackground);
  const spotlightWindow = computeQuickEditSpatialWindow(layout, background);
  drawSceneSpotlights(
    context,
    canvas,
    args.spotlightScratch,
    (
      args.exportSampling?.plan.spotlightFrames ??
      evaluateQuickEditSpotlightsAtTime({
        regions: args.regions,
        time: args.globalResultTime,
        output: canvas,
        video: computeQuickEditSourceWindowTransform(layout),
        scale: (scene.sceneScale ?? 1) * args.cameraScale,
      })
    ).map((frame, index) => ({
      ...frame,
      ...(args.exportSampling &&
      args.sharpPaint &&
      args.exportSampling.plan.lenses.some((l) => l.kind === 'scene' && l.index === index)
        ? {
            sharpPaint: (target: CanvasRenderingContext2D) => {
              const lens = args.exportSampling!.plan.lenses.find(
                (l) => l.kind === 'scene' && l.index === index
              );
              if (!lens) throw new Error('Export scene lens demand is unavailable.');
              args.sharpPaint!(target, lens);
            },
          }
        : {}),
      clip: {
        rect: layout.spatial ? spotlightWindow : motion.windowClip,
        radius: background.enabled
          ? background.layout.cornerRadius *
            (layout.spatial ? spotlightWindow.width / layout.windowRect.width : motion.scale)
          : 0,
      },
      projection: layout.spatial
        ? quickEditPlaneProjection(spotlightWindow, spotlightWindow, layout.spatial)
        : undefined,
    })),
    scene.resources,
    args.acquirePlaybackMasks,
    args.acquireStockMasks
  );
  const borders = evaluateQuickEditBordersAtTime({
    regions: args.regions,
    time: args.globalResultTime,
    output: canvas,
    video: computeQuickEditSourceWindowTransform(overlayLayout),
    scale:
      (scene.sceneScale ?? 1) *
      (overlayLayout.videoTransform.width / overlayLayout.videoRect.width),
  });
  const clicks =
    args.exportSampling?.plan.clickFrames ??
    evaluateReviewClicks(args.clicks ?? [], args.globalResultTime);
  const resolvedCursor = resolveReviewCursorFrame({
    cursorMotions: scene.cursorMotions,
    cursorAppearance: scene.cursorAppearance,
    recordedFacts: scene.recordedCursor,
    sourceTime: scene.sourceTime,
    resultTime: args.globalResultTime,
  });
  const cursor = projectCursorArtwork(
    resolvedCursor,
    overlayLayout.videoTransform,
    (args.sourceWidth * overlayLayout.videoTransform.height) / overlayLayout.videoTransform.width
  );
  const hasContentComment = burned.some(
    (comment) =>
      comment.attachment === 'content' &&
      comment.renderToVideo &&
      (scene.sourceTime === undefined || isCanvasCommentVisibleAt(comment, scene.sourceTime))
  );
  const annotationFrames = args.annotationFrames ?? [];
  const text = args.annotationText;
  const contentLayers = reviewAnnotationLayers(
    annotationFrames.filter((frame) => frame.instance.attachment === 'content'),
    text?.clips ?? [],
    text?.resultTime ?? args.globalResultTime,
    'content',
    text?.segments
  );
  const viewportLayers = reviewAnnotationLayers(
    annotationFrames.filter((frame) => frame.instance.attachment === 'viewport'),
    text?.includeViewport ? text.clips : [],
    text?.resultTime ?? args.globalResultTime,
    'viewport',
    text?.segments
  );
  const projectViewport = spatial && args.projectTrackGraphics && viewportLayers.length > 0;
  const paintViewport = (
    target: CanvasRenderingContext2D,
    project?: (blend: GlobalCompositeOperation | undefined) => void
  ) => {
    for (const layer of viewportLayers) {
      const clip = layer.kind === 'package' ? undefined : layer.clip;
      const style =
        layer.kind === 'package' ? layer.frame.instance.layerStyle : layer.clip.layerStyle;
      project?.(style?.blend);
      let paintStyle = style;
      if (project && style?.blend) {
        paintStyle = style.mask || style.combine ? { ...style } : undefined;
        if (paintStyle) delete paintStyle.blend;
      }
      drawStyledLayer(
        target,
        scene.resources,
        paintStyle,
        layer.matte,
        text?.viewport ?? canvas,
        canvas,
        (paint) => {
          if (layer.kind === 'package')
            drawReviewAnnotationFrame(paint, layer.frame, {
              x: 0,
              y: 0,
              width: canvas.width,
              height: canvas.height,
            });
          else if (text)
            drawReviewGraphic(
              paint,
              layer.clip,
              text.resultTime,
              text.viewport,
              canvas,
              text.segments,
              text.live
            );
        },
        clip && 'kind' in clip ? clip : undefined
      );
    }
  };
  if (
    spatial &&
    !borders.length &&
    !clicks.length &&
    !hasContentComment &&
    !cursor &&
    !projectViewport &&
    !contentLayers.length
  ) {
    drawReviewSceneComments(context, {
      ...scene,
      comments: burned.filter((comment) => comment.attachment === 'viewport'),
      cameraScale: 1,
    });
    paintViewport(context);
    return;
  }
  const overlayDensity = args.exportSampling ? args.exportSampling.plan.overlayDensity : 1;
  const overlayBounds = reviewSpatialOverlayBounds({
    output: canvas,
    layout,
    background,
    sourceWidth: args.sourceWidth,
    clicks,
  });
  const overlay = spatial
    ? spatial.surface(
        'overlay',
        Math.ceil(overlayBounds.width * overlayDensity),
        Math.ceil(overlayBounds.height * overlayDensity)
      )
    : null;
  const overlayContext = overlay?.context ?? context;
  const overlayCanvas = canvas;
  let projectionBlend: GlobalCompositeOperation | undefined;
  const projectOverlay = () => {
    if (!overlay || !spatialRenderer || !layout.spatial) return;
    if (projectionBlend) {
      context.save();
      context.globalCompositeOperation = projectionBlend;
    }
    try {
      spatialRenderer.draw(context, {
        source: overlay.canvas,
        sourceRect: overlayBounds,
        output: canvas,
        base: layout.windowRect,
        target: computeQuickEditSpatialWindow(layout, background),
        frame: layout.spatial,
        sharp: true,
      });
    } finally {
      if (projectionBlend) context.restore();
    }
  };
  const flushOverlay = () => {
    if (!overlay) return;
    projectOverlay();
    projectionBlend = undefined;
    overlayContext.save();
    try {
      overlayContext.resetTransform();
      overlayContext.clearRect(0, 0, overlay.canvas.width, overlay.canvas.height);
    } finally {
      overlayContext.restore();
    }
  };
  overlayContext.save();
  try {
    if (overlay) {
      if (overlayDensity !== 1) overlayContext.scale(overlayDensity, overlayDensity);
      if (overlayBounds.x !== 0 || overlayBounds.y !== 0)
        overlayContext.translate(-overlayBounds.x, -overlayBounds.y);
    }
    drawSceneBorders(
      overlayContext,
      overlayCanvas,
      borders,
      {
        rect: motion.windowClip,
        radius: background.enabled ? background.layout.cornerRadius * motion.scale : 0,
      },
      scene.resources
    );
    drawReviewClicks(
      overlayContext,
      clicks,
      overlayLayout.videoTransform,
      args.sourceWidth,
      {
        rect: motion.windowClip,
        radius: background.enabled ? background.layout.cornerRadius * motion.scale : 0,
        ...(overlayLayout.sourceCrop
          ? { contentRect: quickEditVisibleVideoTransform(overlayLayout) }
          : {}),
      },
      args.windowRaster
        ? {
            rect: computeQuickEditWindowTransform(overlayLayout),
            draw: (target, x, y, width, height) => {
              const raster = args.windowRaster!;
              target.drawImage(
                raster.image,
                0,
                0,
                raster.width,
                raster.height,
                x,
                y,
                width,
                height
              );
            },
          }
        : {
            rect: overlayLayout.videoTransform,
            draw: (target, x, y, width, height) => scene.sample.draw(target, x, y, width, height),
          },
      ...(args.exportSampling && args.sharpPaint
        ? ([
            (index: number) => {
              const lens = args.exportSampling!.plan.lenses.find(
                (l) => l.kind === 'click' && l.index === index
              );
              return lens
                ? (target: CanvasRenderingContext2D) => args.sharpPaint!(target, lens)
                : undefined;
            },
          ] as const)
        : [])
    );
    if (cursor) {
      overlayContext.save();
      try {
        clipReviewSceneContent(overlayContext, overlayLayout, overlayBackground);
        overlayContext.drawImage(
          cursor.canvas,
          cursor.rect.x,
          cursor.rect.y,
          cursor.rect.width,
          cursor.rect.height
        );
      } finally {
        overlayContext.restore();
      }
    }
    let pending = !!(borders.length || clicks.length || cursor);
    const beginProjection = (blend: GlobalCompositeOperation | undefined) => {
      // A blended layer must see the video and every preceding projected layer.
      if (pending && (blend || projectionBlend)) flushOverlay();
      projectionBlend = blend;
      pending = true;
    };
    if (contentLayers.length) {
      for (const layer of contentLayers) {
        const blend =
          layer.kind === 'package'
            ? layer.frame.instance.layerStyle?.blend
            : layer.clip.layerStyle?.blend;
        if (overlay) beginProjection(blend);
        overlayContext.save();
        try {
          clipReviewSceneContent(overlayContext, overlayLayout, overlayBackground);
          if (!overlay && blend) overlayContext.globalCompositeOperation = blend;
          if (layer.kind === 'package')
            drawReviewAnnotationFrame(overlayContext, layer.frame, overlayLayout.videoTransform);
          else if (text)
            drawReviewGraphic(
              overlayContext,
              layer.clip,
              text.resultTime,
              text.content,
              overlayLayout.videoTransform,
              text.segments
            );
        } finally {
          overlayContext.restore();
        }
      }
    }
    if (projectViewport) paintViewport(overlayContext, beginProjection);
    if (projectionBlend && hasContentComment) flushOverlay();
    drawReviewSceneComments(overlayContext, {
      ...scene,
      canvas: overlayCanvas,
      layout: overlayLayout,
      commentSpace: overlay ? spatialReviewCommentSpace(scene.commentSpace) : scene.commentSpace,
      background: overlayBackground,
      comments: overlay ? burned.filter((c) => c.attachment === 'content') : burned,
      cameraScale: overlayLayout.videoTransform.width / overlayLayout.videoRect.width,
    });
  } finally {
    overlayContext.restore();
  }
  if (overlay && spatialRenderer && layout.spatial) {
    projectOverlay();
    drawReviewSceneComments(context, {
      ...scene,
      canvas,
      layout,
      background,
      comments: burned.filter((c) => c.attachment === 'viewport'),
      cameraScale: 1,
    });
  }
  if (!projectViewport) paintViewport(context);
}
