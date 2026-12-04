import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { hasMagnificationDemand } from '../../features/video/composition/export-enhancement/prepared-source';
import { hasSourceImageFilters } from '../../features/image-filters/contract';
import { compileSourceImageFilters } from '../../features/image-filters/plan';
import { withSourceImageFilterCanvas } from '../../features/video/composition/canvas/source-image-filter';
import type { GlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { createGlTransitionCanvas } from '../../features/video/composition/canvas/gl-transition';
import type { VideoCompositionFrameSource } from '../../features/video/composition/draw/media-source';
import { createReviewPreviewFrameExecution } from './preview-frame-execution';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import { planReviewExportSource } from './export-source-plan';
import {
  canShareReviewGpuGlTransition,
  createReviewGpuPreview,
  reviewGpuPreviewConcurrency,
  type ReviewGpuFixedEndpointLease,
  type ReviewGpuPresentedFrame,
  type ReviewGpuPresentationExecution,
} from './gpu-preview';
import {
  MAX_PREPARED_PREVIEW_SURFACES,
  type PreviewGpuCanvasFactory,
} from './preview-render-resources';
import {
  reviewGpuPreviewAllocation,
  supportsReviewGpuAnnotationText,
  reviewPresentedGeometry,
  type ReviewPresentedGeometry,
} from './gpu-preview-geometry';
import type {
  PreviewRendererStatus,
  VideoPreviewRenderer,
} from '../../features/video/preview/preferences';
import type { ReviewRecordingRenderSource } from './recording-render';
import type { ReviewCursorRecordedFacts } from '../../features/video/review/advanced/cursor-appearance';
import { prepareReviewCameraPlans } from '../../features/video/review/advanced/camera-plan-preparation';
import { reviewWatermarkAssets } from './asset-bytes';
import {
  createReviewPreviewSceneCapture,
  reviewPreviewSceneKey,
  reviewPreviewPreparationKey,
  activeReviewPreviewScene,
  sameReviewPreviewSceneKey,
  sameReviewPreviewSceneSourceFilters,
  type PreviewSceneKey,
  type PreviewScene as Scene,
  type PreviewSceneDimensions as Dimensions,
} from './preview-scene';
import type { QuickEditSourceAppearance } from '../../features/video/review/advanced/source-style';
import {
  hasLocalStyleOnVideoTransitionSides,
  hasReviewPreviewSourceFilters,
  resolveReviewPreviewAppearance,
  resolveReviewPreviewAppearanceForSlice,
  resolveReviewPreviewBackgroundImage,
  resolveReviewPreviewHeaderImage,
  resolveReviewPreviewSceneAtTime,
  resolveReviewPreviewSceneForAppearance,
  resolveReviewPreviewSceneForSlice,
  resolveReviewPreviewStyleTransitionAtTime,
  reviewPreviewHeaderBacking,
  reviewPreviewHeaderKeyForAppearance,
  type ReviewPreviewStyleResources,
} from './preview-source-style';
import {
  assertDecodedStyleBackgroundSize,
  assertValidStyleBackgroundSize,
  collectReviewPreviewAllowedStyleAssets,
  collectReviewPreviewStyleAssetDemands,
  createReviewPreviewStyleAssetCache,
  hasStyleBackgroundAssetReference,
  type ReviewPreviewStyleAssetCache,
} from './preview-source-style-assets';
import { probeStoredBackgroundRaster } from '../background-images/intake';
import { quickEditRegionNeedsSpatialRenderer } from '../../features/video/review/advanced/spatial';
import { resolveQuickEditShadow } from '../../features/video/review/advanced/shadow';
import {
  paintPreviewOuterFade,
  paintReviewCameraSplitScreen,
  reviewSplitCameraStyle,
  reviewSplitRasterAt,
  reviewSplitScreenAt,
} from './camera-split-screen';
import type {
  RenderResources,
  RenderCanvasLease,
} from '../../features/video/composition/canvas/render-resources';
import type { QuickEditCameraTransform } from '../../features/video/review/advanced/types';
import { isCanvasCommentVisibleAt } from '../../features/video/review/comments';
import type { QuickEditWebcamPlacement } from '../../features/video/review/advanced/webcam';
import type { reviewCutTransitionAt } from '../../features/video/review/cuts';
import {
  computeQuickEditSceneLayout,
  evaluateQuickEditCameraAtTime,
} from '../../features/video/review/advanced/scene';
import { quickEditMotionBlurCameras } from '../../features/video/review/advanced/motion-blur';
import { resolveReviewAssetBytes } from './asset-bytes';
import { createReviewBackgroundPainter } from './scene-background';
import {
  createReviewWindowRaster,
  type ReviewWindowRaster,
  loadReviewWindowHeader,
  reviewWindowHeaderUrl,
  reviewWindowRasterBacking,
} from './window-header';
import { evaluateReviewClicks } from '../../features/video/review/click-animation';
import { measureWatermark } from '../../features/video/composition/canvas/watermark';
import type { createWatermarkRenderer } from '../../features/video/composition/canvas/watermark';
import {
  resolvePreviewRenderAllocation,
  calculatePreviewPreparationAllocation,
  calculatePreviewRenderAllocation,
  type PreviewRenderAllocationInput,
} from './preview-render-allocation';
import { createReviewSpatialRenderer } from '../../features/video/composition/canvas/spatial-renderer';
import { drawReviewSceneFrame, drawReviewExportSharpStage } from './scene-frame';
import {
  prepareReviewExportSourceSampling,
  reviewExportSamplingAllocation,
  type ReviewExportSamplingFrame,
} from './export-source-sampling';
import type { ExportEnhancer } from '../../features/video/composition/export-enhancement/enhancer';
import { selectReviewCutTransitionSource } from './cut-transition-frames';
import {
  drawReviewAnnotationText,
  reviewActiveAnnotationText,
  reviewAnnotationLayers,
} from './draw-annotation-text';
import { drawReviewSceneOverlays } from './render-scene-overlays';
import { drawReviewWebcam } from './render-webcam';
import { drawReviewKeys } from './render-key-animation';
import {
  paintReviewCutTransition,
  paintReviewCutDissolve,
  reviewCutTransitionResultTimes,
  type ReviewCutAnnotationInputs,
  supportsPreparedReviewCutSide,
  reviewCutTransitionSides,
  paintReviewCutBlackout,
  type ReviewTransitionFrames,
} from './cut-transition-frames';
import { QuickEditExportUnavailable } from './export-unavailable';
import { prepareReviewCaptions } from './render-captions';
import { prepareReviewAnnotationTextFonts } from './annotation-text-fonts';
import { reviewCaptionReservations } from './caption-reservations';
import {
  createReviewAnnotationRenderer,
  drawReviewAnnotationFrame,
  reviewAnnotationPreparationBytes,
} from './annotation-renderer';

type Size = { width: number; height: number };
type CanvasPublicationOutput = RenderCanvasLease & {
  outputKind: 'canvas2d';
  retainedProviderBytes?: never;
  isRetiredProvider?: never;
};
type PublicationOutput = CanvasPublicationOutput | ReviewGpuPresentedFrame;
type Drawable = Pick<VideoCompositionFrameSource, 'orientation'> & {
  prepare?(signal: AbortSignal): Promise<void>;
  videoFrame?(): VideoFrame; // Borrowed until the captured frame lease is released.
  draw(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number
  ): void;
};
type Frame = {
  /** Deadline requests may wait in the bounded output queue while GPU work keeps its own limit. */
  deadlineSlots?: 3 | 4;
  /** Optional caller gate run once after execution admission and before render allocation or draw. */
  beforePresentationDraw?(): void;
  /** A nearby composition sample for pipeline compilation with the captured source borrow. */
  boundary?: { resultTime: number; transition?: Frame['transition'] };
  annotationCutInputs?: ReviewCutAnnotationInputs;
  /** Set by the mounted Gallery session during playback. */
  playback?: boolean;
  /** Max pixels per scalable effect pass, independent of the presentation raster. */
  effectPixelLimit?: number | undefined;
  /** The presentation owner acquired the frame's intended media through its decoders. */
  hasDecodedInputs?: true;
  /** Allows the selected-quality paused frame to share the local motion material. */
  pausedAtPlaybackQuality?: boolean;
  exportEnhancer?: ExportEnhancer;
  recordingHistory?: ReviewRecordingRenderSource;
  recordedCursorAt?:
    | ((sourceTime: number, signal: AbortSignal) => Promise<ReviewCursorRecordedFacts | null>)
    | undefined;
  fps?: number;
  generation: number;
  sourceTime: number;
  resultTime: number;
  source: Drawable & {
    /** Actual source PTS, absent only for a draw-only RGB compatibility snapshot. */
    timestamp?: number;
    /** Opaque identity shared only by live GPU Freeze frames from the same retained sample. */
    freezeSampleIdentity?: object | undefined;
    backing: Size;
    prepare?(signal: AbortSignal): Promise<void>;
  };
  camera?: {
    representedMediaTime: number;
    generation: number;
    source: Size;
    placement: QuickEditWebcamPlacement;
    crop?: Pick<NonNullable<Scene['webcam']>['appearance'], 'zoom' | 'panX' | 'panY'>;
    drawable: Drawable;
  };
  /** Explicit editor target overrides suppress camera exposure sampling. */
  cameraTransform?: QuickEditCameraTransform;
  transition?: {
    blend: NonNullable<ReturnType<typeof reviewCutTransitionAt>>;
    frames: ReviewTransitionFrames;
    resultOffset?: number;
  };
};
type PreparedScene = { generation: number; scene: Scene; dimensions: Dimensions };
type Prepared = {
  generation: number;
  watermarkBounds: NonNullable<Assets['watermark']>['bounds'];
  allocationAssets: PreviewRenderAllocationInput['assets'];
  captionConflicts: Awaited<ReturnType<typeof prepareReviewCaptions>>['plan']['conflicts'];
  release(): void;
};
type Allocation = {
  describe(): PreviewRenderAllocationInput;
  replaceLimits(limits: { maximumManagedBytes: number; maximumCanvases: number }): void;
};
type Assets = {
  glJoin?: ReturnType<typeof createGlTransitionCanvas>;
  glJoinBytes?: number;
  borrowers: number;
  retired: boolean;
  closed: boolean;
  lifetime: AbortController;
  maximumInFlight: 1 | 2;
  warmBudgetBytes: number;
  preparedScene: boolean;
  renderer: VideoPreviewRenderer;
  onContextLost: (() => void) | undefined;
  gpu: ReturnType<typeof createReviewGpuPreview> | null;
  annotations: Awaited<ReturnType<typeof createReviewAnnotationRenderer>> | null;
  captions: Awaited<ReturnType<typeof prepareReviewCaptions>> | null;
  allocation: PreviewRenderAllocationInput['assets'];
  background: ImageBitmap | null;
  header: ImageBitmap | null;
  styleAssets: ReviewPreviewStyleAssetCache;
  styleAssetPreparation?: {
    attempted: WeakSet<NonNullable<Scene['sourceStyles']>[number]>;
    pending: boolean;
  };
  watermark: Awaited<ReturnType<typeof createWatermarkRenderer>> | null;
  painter: ReturnType<typeof createReviewBackgroundPainter>;
  spatial: ReturnType<typeof createReviewSpatialRenderer> | undefined;
  reservations: { release(): void }[];
  windowRaster: {
    key: string;
    lease: ReturnType<typeof createReviewWindowRaster>;
    view: ReviewWindowRaster;
  } | null;
};

function prepareSceneCameraPlans({ scene, dimensions }: PreparedScene) {
  // Raster composition and canonical exposure use distinct geometry cache entries.
  prepareReviewCameraPlans(scene.zoomRegions, scene);
  prepareReviewCameraPlans(scene.zoomRegions, { ...scene, output: dimensions.backing });
}

function validSize(size: Size) {
  if (![size.width, size.height].every((value) => Number.isSafeInteger(value) && value > 0))
    throw new Error('Invalid preview dimensions.');
}

function syncStyleAllocation(assets: Assets) {
  const snap = assets.styleAssets.snapshot();
  if (snap.backgroundSizes.length)
    assets.allocation.extraBackgroundBitmaps = [...snap.backgroundSizes];
  else delete assets.allocation.extraBackgroundBitmaps;
  if (snap.headerSizes.length) assets.allocation.extraHeaderBitmaps = [...snap.headerSizes];
  else delete assets.allocation.extraHeaderBitmaps;
}

function retainStyleAssetsForScene(assets: Assets, scene: Scene, dimensions: Dimensions) {
  const allowed = collectReviewPreviewAllowedStyleAssets(scene, dimensions);
  assets.styleAssets.retainAllowed(allowed.backgroundIds, allowed.headerKeys);
}

async function acquireFrameStyleAssets(
  prepared: PreparedScene,
  scene: Scene,
  assets: Assets,
  frame: Frame,
  readHistoryScene: (resultTime: number, sourceTime: number) => Promise<Scene>,
  signal: AbortSignal,
  onAllocationChange?: () => void
) {
  if (!prepared.scene.sourceStyles?.length) {
    return assets.styleAssets.acquire([], signal, onAllocationChange);
  }
  const samples: { scene: Scene; resultTime: number }[] = [{ scene, resultTime: frame.resultTime }];
  const transition = frame.transition;
  if (
    transition &&
    transition.blend.plan.scope !== 'video' &&
    transition.blend.plan.type !== 'fade-black'
  ) {
    if (frame.recordingHistory) {
      const sides = reviewCutTransitionSides(
        transition.blend,
        transition.frames,
        knownTransitionSource(frame.source),
        frame.resultTime,
        transition.resultOffset
      );
      for (const side of sides) {
        samples.push({
          scene: await readHistoryScene(side.resultTime, side.sample.timestamp),
          resultTime: side.resultTime,
        });
      }
    } else {
      const endpointTimes = reviewCutTransitionResultTimes(
        transition.blend,
        frame.resultTime,
        transition.resultOffset
      );
      if (endpointTimes) {
        for (const time of endpointTimes) samples.push({ scene, resultTime: time });
      }
    }
  }
  const demands = collectReviewPreviewStyleAssetDemands({
    scene: prepared.scene,
    dimensions: prepared.dimensions,
    samples,
    hasBaseBackground: assets.background !== null,
    hasBaseHeader: assets.header !== null,
    includeStyleTransitions: !transition,
  });
  return assets.styleAssets.acquire(demands, signal, onAllocationChange);
}

function borrowBoundaryStyleAssets(
  prepared: PreparedScene,
  scene: Scene,
  assets: Assets,
  boundary: NonNullable<Frame['boundary']>
) {
  const resultTimes: number[] = [boundary.resultTime];
  const transition = boundary.transition;
  if (
    transition &&
    transition.blend.plan.scope !== 'video' &&
    transition.blend.plan.type !== 'fade-black'
  ) {
    const endpointTimes = reviewCutTransitionResultTimes(
      transition.blend,
      boundary.resultTime,
      transition.resultOffset
    );
    if (endpointTimes) resultTimes.push(...endpointTimes);
  }
  const demands = collectReviewPreviewStyleAssetDemands({
    scene: prepared.scene,
    dimensions: prepared.dimensions,
    samples: resultTimes.map((resultTime) => ({ scene, resultTime })),
    hasBaseBackground: assets.background !== null,
    hasBaseHeader: assets.header !== null,
    includeStyleTransitions: !transition,
  });
  return assets.styleAssets.borrowAvailable(demands);
}

function borrowFixedCutStyleAssets(
  prepared: PreparedScene,
  assets: Assets,
  transition: NonNullable<Frame['transition']>
) {
  const { blend, resultOffset = 0 } = transition;
  const side = blend.beforeSeam ? 1 : 0;
  const time = reviewCutTransitionResultTimes(
    blend,
    blend.plan.seam + resultOffset,
    resultOffset
  )?.[side];
  if (time === undefined) return null;
  const demands = collectReviewPreviewStyleAssetDemands({
    scene: prepared.scene,
    dimensions: prepared.dimensions,
    resultTimes: [time],
    hasBaseBackground: assets.background !== null,
    hasBaseHeader: assets.header !== null,
    includeStyleTransitions: false,
  });
  return assets.styleAssets.borrowAvailable(demands);
}

function gpuPreviewPackageAnnotations(scene: Scene, assets: Assets) {
  const lane = scene.annotationEffects?.lane;
  return lane?.enabled && lane.instances.some((instance) => instance.enabled)
    ? assets.annotations
    : null;
}

function borrowPreparedFixedCutSide(
  prepared: PreparedScene,
  assets: Assets,
  transition: NonNullable<Frame['transition']>,
  resultTime: number,
  fps: number
) {
  const style = borrowFixedCutStyleAssets(prepared, assets, transition);
  if (!style) return;
  try {
    const annotations = gpuPreviewPackageAnnotations(prepared.scene, assets);
    return assets.gpu?.borrowFixedCutSide?.({
      scene: prepared.scene,
      dimensions: prepared.dimensions,
      resultTime,
      transition,
      fps,
      image: assets.background,
      header: assets.header,
      styleResources: style.resources,
      ...(annotations ? { annotations } : {}),
    });
  } finally {
    style.release();
  }
}

function prepareUpcomingStyleAssets(prepared: PreparedScene, assets: Assets, resultTime: number) {
  const warm = assets.styleAssetPreparation;
  const gpu = assets.gpu;
  if (!warm || warm.pending || assets.retired || !gpu?.prepareStyleArtwork) return;
  const { scene, dimensions } = prepared;
  const next = scene.sourceStyles?.find(
    (slice) =>
      slice.start > resultTime && slice.start <= resultTime + 1.25 && !warm.attempted.has(slice)
  );
  if (!next) return;
  warm.attempted.add(next);
  warm.pending = true;
  assets.borrowers++;
  const signal = assets.lifetime.signal;
  const prepare = async () => {
    signal.throwIfAborted();
    const demands = collectReviewPreviewStyleAssetDemands({
      scene,
      dimensions,
      resultTimes: [next.start],
      hasBaseBackground: assets.background !== null,
      hasBaseHeader: assets.header !== null,
      includeStyleTransitions: false,
    });
    const lease = await assets.styleAssets.acquire(demands, signal);
    try {
      if (resolveQuickEditShadow(resolveReviewPreviewAppearanceForSlice(scene, next).background))
        await gpu.prepareStyleArtwork({ scene, dimensions, resultTime: next.start, signal });
    } finally {
      lease.release();
    }
  };
  void new Promise<void>((ready) => setTimeout(ready, 0))
    .then(prepare)
    .catch(() => {})
    .finally(() => {
      warm.pending = false;
      assets.borrowers--;
      if (assets.retired) disposeAssets(assets);
    });
}

function disposeAssets(assets: Assets) {
  if (!assets.retired) {
    assets.retired = true;
    assets.lifetime.abort();
    assets.styleAssets.dispose();
    assets.gpu?.releaseScene();
    assets.gpu = null;
  }
  // A newer scene can already own the shared GPU when the final old borrower returns.
  if (assets.borrowers || assets.closed) return;
  assets.closed = true;
  assets.windowRaster?.lease.release();
  assets.windowRaster = null;
  assets.annotations?.dispose();
  assets.annotations = null;
  assets.captions = null;
  assets.watermark?.dispose();
  assets.watermark = null;
  assets.background?.close();
  assets.header?.close();
  assets.background = null;
  assets.header = null;
  assets.painter.dispose();
  assets.glJoin?.dispose();
  delete assets.glJoin;
  assets.spatial?.dispose();
  assets.spatial = undefined;
  for (const reservation of assets.reservations.splice(0)) reservation.release();
}

function scaledBackground(background: Scene['background'], scale: number): Scene['background'] {
  return background.enabled
    ? {
        ...background,
        layout: {
          ...background.layout,
          cornerRadius: background.layout.cornerRadius * scale,
          ...(background.layout.blur === undefined ? {} : { blur: background.layout.blur * scale }),
        },
      }
    : background;
}

/** Authored inputs feed both layouts; raster-dependent paint properties are scaled exactly once. */
function sceneRequest(
  prepared: PreparedScene,
  frame: Pick<Frame, 'cameraTransform' | 'resultTime'>,
  overrideAppearance?: QuickEditSourceAppearance
) {
  const { scene, dimensions } = prepared;
  const appearance = overrideAppearance ?? resolveReviewPreviewAppearance(scene, frame.resultTime);
  const resolvedScene = overrideAppearance
    ? resolveReviewPreviewSceneForAppearance(scene, overrideAppearance)
    : resolveReviewPreviewSceneAtTime(scene, frame.resultTime);
  const camera =
    frame.cameraTransform ??
    evaluateQuickEditCameraAtTime(resolvedScene.zoomRegions, frame.resultTime, {
      source: resolvedScene.source,
      canvas: resolvedScene.canvas,
      background: resolvedScene.background,
      windowHeader: resolvedScene.windowHeader,
      output: dimensions.backing,
    });
  const input = {
    source: resolvedScene.source,
    canvas: resolvedScene.canvas,
    background: resolvedScene.background,
    windowHeader: resolvedScene.windowHeader,
    camera,
  };
  const canonicalLayout = computeQuickEditSceneLayout({ ...input, output: dimensions.canonical });
  const layout = computeQuickEditSceneLayout({ ...input, output: dimensions.backing });
  const authoredWidth = scene.canvas?.width ?? scene.source.width;
  return {
    appearance,
    resolvedScene,
    camera,
    layout,
    canonicalLayout,
    sceneScale: dimensions.backing.width / authoredWidth,
    background: scaledBackground(
      resolvedScene.background,
      dimensions.backing.width / authoredWidth
    ),
    canonicalBackground: scaledBackground(
      resolvedScene.background,
      dimensions.canonical.width / authoredWidth
    ),
    scaleX: dimensions.backing.width / dimensions.canonical.width,
    scaleY: dimensions.backing.height / dimensions.canonical.height,
  };
}

async function prepareAssets(
  prepared: PreparedScene,
  assets: Assets,
  resources: RenderResources,
  signal: AbortSignal,
  readAsset: typeof resolveReviewAssetBytes,
  admit: (measurement: boolean) => void,
  annotationExecutor: Parameters<typeof createReviewAnnotationRenderer>[1]['createExecutor'],
  annotationWarmExecutor: Parameters<typeof createReviewAnnotationRenderer>[1]['createWarmExecutor']
) {
  const { scene, dimensions } = prepared;
  const annotationScene = scene.annotationEffects
    ? {
        ...scene.annotationEffects,
        planes: { content: scene.source, viewport: dimensions.canonical },
      }
    : undefined;
  if (annotationScene)
    assets.allocation.annotationSourceBytes = reviewAnnotationPreparationBytes(annotationScene);
  admit(false);
  if (scene.background.enabled && scene.background.type === 'image') {
    const blob = await readAsset(scene.background.assetId);
    signal.throwIfAborted();
    if (!blob) throw new QuickEditExportUnavailable(['asset-missing']);
    let declaredSize: Size | null = null;
    let pendingReservation: { release(): void } | null = null;
    if (hasStyleBackgroundAssetReference(scene.sourceStyles, scene.background.assetId)) {
      const probed = await probeStoredBackgroundRaster(blob, signal);
      signal.throwIfAborted();
      const declared = assertValidStyleBackgroundSize(probed);
      declaredSize = declared.size;
      assets.allocation.backgroundBitmap = declared.size;
      admit(false);
      pendingReservation = resources.bytes('preview-background-bitmap', declared.bytes);
    }
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(blob);
      signal.throwIfAborted();
      validSize(bitmap);
      if (declaredSize) {
        assertDecodedStyleBackgroundSize(bitmap, declaredSize);
        assets.allocation.backgroundBitmap = { width: bitmap.width, height: bitmap.height };
      } else {
        assets.allocation.backgroundBitmap = { width: bitmap.width, height: bitmap.height };
        admit(false);
        pendingReservation = resources.bytes(
          'preview-background-bitmap',
          bitmap.width * bitmap.height * 4
        );
      }
      if (pendingReservation) {
        assets.reservations.push(pendingReservation);
        pendingReservation = null;
      }
      assets.background = bitmap;
    } catch (failure) {
      bitmap?.close();
      pendingReservation?.release();
      throw failure;
    }
  }
  if (scene.windowHeader) {
    const backing = reviewPreviewHeaderBacking(scene, scene, dimensions);
    if (backing) {
      assets.allocation.headerBitmap = backing;
      admit(false);
      assets.reservations.push(
        resources.bytes('preview-header-bitmap', backing.width * backing.height * 4)
      );
      const bitmap = await loadReviewWindowHeader(
        reviewWindowHeaderUrl(scene.windowHeader, scene.source.width, scene.source.height),
        signal,
        { backing }
      );
      try {
        signal.throwIfAborted();
        assets.header = bitmap;
      } catch (failure) {
        bitmap.close();
        throw failure;
      }
    }
  }
  admit(scene.watermark?.mode === 'text' && Boolean(scene.watermark.text.value));
  const watermark = await measureWatermark(scene.watermark, dimensions.canonical, signal, {
    scaleX: dimensions.backing.width / dimensions.canonical.width,
    scaleY: dimensions.backing.height / dimensions.canonical.height,
    resources,
  });
  signal.throwIfAborted();
  assets.allocation.watermark = watermark.cache
    ? {
        cache: watermark.cache,
        preparation: watermark.source
          ? { kind: 'image', source: watermark.source }
          : { kind: 'text' },
      }
    : null;
  admit(false);
  assets.watermark = await watermark.paint(reviewWatermarkAssets(readAsset));
  signal.throwIfAborted();
  await prepareReviewAnnotationTextFonts(scene.annotationEffects?.lane.textClips, signal);
  if (document.fonts) await document.fonts.ready;
  signal.throwIfAborted();
  if (scene.captions) {
    admit(Boolean(scene.captions.settings?.enabled));
    assets.captions = await prepareSceneCaptions(prepared, assets, resources, signal);
    admit(false);
  }
  if (annotationScene) {
    assets.annotations = await createReviewAnnotationRenderer(annotationScene, {
      resources,
      signal,
      readAsset: async (reference, signal) => {
        signal.throwIfAborted();
        const blob = await readAsset(reference);
        signal.throwIfAborted();
        return blob;
      },
      ...(annotationExecutor ? { createExecutor: annotationExecutor } : {}),
      ...(annotationWarmExecutor ? { createWarmExecutor: annotationWarmExecutor } : {}),
    });
    signal.throwIfAborted();
  }
}

function prepareSceneCaptions(
  prepared: PreparedScene,
  assets: Assets,
  resources: RenderResources,
  signal: AbortSignal
) {
  const { scene, dimensions } = prepared;
  if (!scene.captions) return Promise.resolve(null);
  return prepareReviewCaptions({
    ...scene.captions,
    output: dimensions.canonical,
    signal,
    resources,
    reservations: (context) =>
      reviewCaptionReservations({
        scene,
        context,
        output: dimensions.canonical,
        watermarkBounds: assets.watermark?.bounds ?? { x: 0, y: 0, width: 0, height: 0 },
      }),
  });
}

function prepareRetainedSceneCaptions(
  prepared: PreparedScene,
  assets: Assets,
  resources: RenderResources,
  allocation: Allocation | undefined,
  signal: AbortSignal
) {
  const enabled = !!prepared.scene.captions?.settings?.enabled;
  admitRender(allocation, prepared, assets, undefined, undefined, enabled);
  return enabled ? prepareSceneCaptions(prepared, assets, resources, signal) : null;
}

/** Transition membership requires actual sample PTS, independently of the authored clock. */
function knownTransitionSource(source: Frame['source']) {
  const timestamp = source.timestamp;
  if (timestamp === undefined || !Number.isFinite(timestamp))
    throw new Error('Transition source timestamp is unavailable.');
  return { ...source, timestamp };
}

/** Keep the admitted static window plane; camera and overlays do not change its pixels. */
function retainedWindowRaster(
  scene: Scene,
  assets: Assets,
  frame: Frame,
  layout: ReturnType<typeof sceneRequest>['layout'],
  headerImage: ImageBitmap | null,
  headerKey: string | null,
  resources: RenderResources,
  isTransition = Boolean(frame.transition)
): ReviewWindowRaster | undefined {
  // Click magnification changes raster density over time; its original lease path stays dynamic.
  if (
    frame.source.timestamp === undefined ||
    (!headerImage && !layout.sourceCrop) ||
    isTransition ||
    scene.clicks.some((cue) => cue.settings.effect === 'magnify')
  ) {
    assets.windowRaster?.lease.release();
    assets.windowRaster = null;
    return undefined;
  }
  const backing = reviewWindowRasterBacking({
    windowRect: layout.windowRect,
    sourceWidth: scene.source.width * (layout.sourceCrop?.width ?? 1),
    magnify: false,
  });
  const key = JSON.stringify([
    frame.source.timestamp,
    headerKey,
    backing,
    layout.videoRect,
    layout.visibleVideoRect,
    layout.windowRect,
  ]);
  if (assets.windowRaster?.key === key) return assets.windowRaster.view;
  assets.windowRaster?.lease.release();
  assets.windowRaster = null;
  const lease = createReviewWindowRaster({
    header: headerImage ?? undefined,
    resources,
    backing,
    videoRect: layout.videoRect,
    visibleVideoRect: layout.visibleVideoRect,
    windowRect: layout.windowRect,
    draw: frame.source.draw,
  });
  const view = { image: lease.image, width: lease.width, height: lease.height };
  assets.windowRaster = { key, lease, view };
  return view;
}

async function recordingHistoryScene(
  prepared: PreparedScene,
  frame: Frame,
  signal: AbortSignal
): Promise<Scene> {
  const history = await frame.recordingHistory?.read(
    frame.sourceTime,
    frame.resultTime,
    { ...prepared.dimensions.backing, frameDuration: 1 / (frame.fps ?? 30) },
    signal
  );
  return history
    ? {
        ...prepared.scene,
        zoomRegions: history.effective.zoomRegions,
        clicks: history.clickCues,
        keys: history.keyCues,
        recordedCursor: history.effective.recordedCursor,
      }
    : prepared.scene;
}

async function readRecordedCursorScene(
  scene: Scene,
  readRecordedCursor: NonNullable<Frame['recordedCursorAt']>,
  sourceTime: number,
  signal: AbortSignal
): Promise<Scene> {
  const recordedCursor = await readRecordedCursor(sourceTime, signal);
  return recordedCursor ? { ...scene, recordedCursor } : scene;
}

async function drawPreparedFrame(
  prepared: PreparedScene,
  assets: Assets,
  canvasOutput: () => CanvasPublicationOutput,
  frame: Frame,
  resources: RenderResources,
  signal: AbortSignal,
  admit: (frame: Frame, bitmaps: readonly Size[]) => void,
  acquireOutput: PreviewGpuCanvasFactory | undefined,
  beforeCanvas: () => Promise<void>,
  allowAnnotatedGlOverlap: boolean,
  fixedCutSide: ReviewGpuFixedEndpointLease | undefined,
  execution: ReviewGpuPresentationExecution | undefined
): Promise<{
  output: PublicationOutput;
  geometry?: ReviewPresentedGeometry;
  renderer: PreviewRendererStatus;
}> {
  signal.throwIfAborted();
  const historyScenes = new Map<string, Promise<Scene>>();
  const readHistoryScene = (resultTime: number, sourceTime: number): Promise<Scene> => {
    if (!frame.recordingHistory && !frame.recordedCursorAt) return Promise.resolve(prepared.scene);
    const key = frame.recordingHistory ? `${sourceTime}:${resultTime}` : `cursor:${sourceTime}`;
    let pending = historyScenes.get(key);
    if (!pending) {
      pending = frame.recordingHistory
        ? recordingHistoryScene(prepared, { ...frame, resultTime, sourceTime }, signal)
        : readRecordedCursorScene(prepared.scene, frame.recordedCursorAt!, sourceTime, signal);
      historyScenes.set(key, pending);
    }
    return pending;
  };
  const scene = await readHistoryScene(frame.resultTime, frame.sourceTime);
  const { dimensions } = prepared;
  const syncAndAdmit = () => {
    if (!signal.aborted && !assets.retired) admit(frame, []);
  };
  const styleLease = await acquireFrameStyleAssets(
    prepared,
    scene,
    assets,
    frame,
    readHistoryScene,
    signal,
    syncAndAdmit
  );
  try {
    const raw = frame.source.videoFrame?.();
    const videoDissolveRaster =
      acquireOutput && assets.preparedScene
        ? reviewGpuVideoDissolveRaster(scene, frame)
        : undefined;
    if (
      raw &&
      (frame.transition?.blend.plan.scope !== 'video' || videoDissolveRaster) &&
      assets.gpu &&
      supportsReviewGpuAnnotationText(scene, dimensions, assets.maximumInFlight)
    ) {
      const gpuStyleTransition = !frame.transition
        ? resolveReviewPreviewStyleTransitionAtTime(scene, frame.resultTime)
        : null;
      const resolvedScene =
        gpuStyleTransition?.transition.type === 'fade-black'
          ? resolveReviewPreviewSceneForSlice(
              scene,
              gpuStyleTransition.beforeMidpoint
                ? gpuStyleTransition.fromSlice
                : gpuStyleTransition.toSlice
            )
          : resolveReviewPreviewSceneAtTime(scene, frame.resultTime);
      const geometry = reviewPresentedGeometry(
        resolvedScene,
        dimensions,
        frame.resultTime,
        frame.cameraTransform
      );
      const input = {
        scene,
        dimensions,
        geometry,
        frame: raw,
        exportEnhancer: frame.exportEnhancer,
        ...(frame.source.freezeSampleIdentity
          ? { freezeSampleIdentity: frame.source.freezeSampleIdentity }
          : {}),
        sourceSample: {
          ...frame.source,
          timestamp: frame.source.timestamp ?? frame.sourceTime,
          draw: frame.source.draw.bind(frame.source),
        },
        orientation: frame.source.orientation,
        sourceTime: frame.sourceTime,
        header: assets.header,
        image: assets.background,
        styleResources: styleLease.resources,
        painter: assets.painter,
        captions: scene.captions?.settings?.enabled ? assets.captions : null,
        annotations: gpuPreviewPackageAnnotations(scene, assets),
        watermark: scene.watermark && scene.watermark.mode !== 'none' ? assets.watermark : null,
        fps: frame.fps ?? 30,
        ...(frame.camera ? { camera: frame.camera } : {}),
        ...(frame.cameraTransform ? { cameraOverride: frame.cameraTransform } : {}),
        ...(frame.transition ? { transition: frame.transition } : {}),
        ...(frame.annotationCutInputs ? { annotationCutInputs: frame.annotationCutInputs } : {}),
        ...(videoDissolveRaster ? { videoDissolveRaster } : {}),
        ...(fixedCutSide ? { fixedCutSide } : {}),
        ...(allowAnnotatedGlOverlap ? { allowAnnotatedGlOverlap: true } : {}),
        admit: (bitmaps: readonly Size[]) => admit(frame, bitmaps),
        ...(frame.recordingHistory || frame.recordedCursorAt
          ? {
              sceneAt: (resultTime: number, sourceTime: number) =>
                readHistoryScene(resultTime, sourceTime),
            }
          : {}),
        signal,
      };
      if (acquireOutput) {
        const output = await assets.gpu.renderPresentation({
          ...input,
          acquireOutput,
          playback: frame.playback === true,
          effectPixelLimit: frame.effectPixelLimit,
          pausedAtPlaybackQuality: frame.pausedAtPlaybackQuality === true,
          ...(execution ? { execution } : {}),
        });
        if (output) {
          if (
            frame.playback &&
            !frame.transition &&
            !frame.boundary &&
            !frame.recordingHistory &&
            !frame.recordedCursorAt &&
            !frame.camera &&
            !frame.cameraTransform &&
            !frame.exportEnhancer
          )
            prepareUpcomingStyleAssets(prepared, assets, frame.resultTime);
          const boundary = frame.boundary;
          if (boundary && !signal.aborted) {
            const boundaryStyleLease = borrowBoundaryStyleAssets(prepared, scene, assets, boundary);
            if (boundaryStyleLease) {
              try {
                const boundaryStyleTransition = !boundary.transition
                  ? resolveReviewPreviewStyleTransitionAtTime(scene, boundary.resultTime)
                  : null;
                const futureScene =
                  boundaryStyleTransition?.transition.type === 'fade-black'
                    ? resolveReviewPreviewSceneForSlice(
                        scene,
                        boundaryStyleTransition.beforeMidpoint
                          ? boundaryStyleTransition.fromSlice
                          : boundaryStyleTransition.toSlice
                      )
                    : resolveReviewPreviewSceneAtTime(scene, boundary.resultTime);
                const future = reviewPresentedGeometry(
                  futureScene,
                  dimensions,
                  boundary.resultTime
                );
                const {
                  transition: _transition,
                  freezeSampleIdentity: _freezeSampleIdentity,
                  ...source
                } = input;
                // Resource or decode contention here cannot cancel foreground publication.
                await assets.gpu
                  .prepareBoundaryPipelines({
                    ...source,
                    styleResources: boundaryStyleLease.resources,
                    geometry: future,
                    ...(boundary.transition ? { transition: boundary.transition } : {}),
                  })
                  .catch(() => {});
              } finally {
                boundaryStyleLease.release();
              }
            }
          }
          return { output, geometry, renderer: { backend: 'gpu' } };
        }
      } else {
        const output = canvasOutput();
        const rendered = await assets.gpu.render({ ...input, context: output.context });
        if (rendered) return { output, geometry, renderer: { backend: 'gpu' } };
      }
    }
    await beforeCanvas();
    const output = canvasOutput();
    const presentation = await drawPreparedCanvasFrame(
      { ...prepared, scene },
      assets,
      styleLease.resources,
      output,
      frame,
      resources,
      signal,
      admit,
      readHistoryScene
    );
    return { ...presentation, output };
  } finally {
    styleLease.release();
  }
}

async function drawPreparedCanvasFrame(
  prepared: PreparedScene,
  assets: Assets,
  styleResources: ReviewPreviewStyleResources,
  output: RenderCanvasLease,
  frame: Frame,
  resources: RenderResources,
  signal: AbortSignal,
  admit: (frame: Frame, bitmaps: readonly Size[]) => void,
  readHistoryScene: (resultTime: number, sourceTime: number) => Promise<Scene>
): Promise<{ geometry: ReviewPresentedGeometry; renderer: PreviewRendererStatus }> {
  const { scene, dimensions } = prepared;
  const styleTransition = !frame.transition
    ? resolveReviewPreviewStyleTransitionAtTime(scene, frame.resultTime)
    : null;
  const activeFadeAppearance =
    styleTransition?.transition.type === 'fade-black'
      ? resolveReviewPreviewAppearanceForSlice(
          scene,
          styleTransition.beforeMidpoint ? styleTransition.fromSlice : styleTransition.toSlice
        )
      : undefined;
  const request = sceneRequest(prepared, frame, activeFadeAppearance);
  const { context, canvas } = output;
  const annotationTextTime = frame.resultTime;
  const splitScreen = reviewSplitScreenAt(
    scene.webcam,
    frame.sourceTime,
    !!frame.camera,
    frame.resultTime
  );
  const videoOnly = frame.transition?.blend.plan.scope === 'video';
  const deferStyleViewportAnnotations = styleTransition !== null;
  const transformMain =
    (!videoOnly && frame.transition?.blend.plan.type === 'gl') ||
    (splitScreen && (splitScreen.width < 1 || splitScreen.height < 1 || splitScreen.clip));
  const lane = scene.annotationEffects?.lane;
  const annotationSegments = scene.annotationEffects?.segments;
  const nativeText = lane?.enabled ? lane.textClips : undefined;
  const finalAnnotationText =
    !deferStyleViewportAnnotations && transformMain
      ? reviewActiveAnnotationText(
          nativeText ?? [],
          annotationTextTime,
          'viewport',
          annotationSegments
        )
      : [];
  let geometry: ReviewPresentedGeometry;
  await frame.source.prepare?.(signal);
  await frame.camera?.drawable.prepare?.(signal);
  signal.throwIfAborted();
  if (assets.retired) throw new Error('Preview scene is stale.');
  if (request.layout.spatial && !assets.spatial)
    assets.spatial = createReviewSpatialRenderer(assets.onContextLost, resources);
  let transition: RenderCanvasLease | undefined;
  let sharedAnnotations:
    | Awaited<ReturnType<NonNullable<Assets['annotations']>['render']>>
    | undefined;
  let styleContentAnnotationScope:
    | ReturnType<NonNullable<Assets['annotations']>['createFrameScope']>
    | undefined;
  let sharedAnnotationDensity:
    | {
        resultTime: number;
        contentWidth: number;
        contentHeight: number;
        viewportWidth: number;
        viewportHeight: number;
      }
    | undefined;
  const isTwoSideStyleTransition =
    styleTransition !== null && styleTransition.transition.type !== 'fade-black';
  const reuseAnnotations =
    !frame.recordingHistory &&
    ((!videoOnly &&
      frame.transition?.blend.plan.sourceSplit !== undefined &&
      frame.transition.blend.plan.type !== 'fade-black') ||
      isTwoSideStyleTransition);
  type AnnotationRenderer = NonNullable<Assets['annotations']>;
  const drawStreamedViewportAnnotations = async ({
    context,
    canvas,
    frame,
    renderer,
    plans,
    clips,
    density,
    fps,
    annotationScope,
  }: {
    context: CanvasRenderingContext2D;
    canvas: HTMLCanvasElement;
    frame: Frame;
    renderer: AnnotationRenderer;
    plans: ReturnType<AnnotationRenderer['describe']>;
    clips: Parameters<typeof reviewAnnotationLayers>[1];
    density: ReturnType<typeof annotationRasterDensity>;
    fps: number;
    annotationScope: Parameters<AnnotationRenderer['render']>[5];
  }) => {
    const layers = reviewAnnotationLayers(
      plans,
      clips,
      annotationTextTime,
      'viewport',
      annotationSegments
    );
    const target = { x: 0, y: 0, width: canvas.width, height: canvas.height };
    for (const layer of layers) {
      signal.throwIfAborted();
      if (layer.kind === 'text') {
        drawReviewAnnotationText(
          context,
          layer.clip,
          annotationTextTime,
          dimensions.canonical,
          canvas,
          annotationSegments
        );
        continue;
      }
      admit(frame, [layer.frame.plan.renderDimensions]);
      const bitmap = await renderer.render(
        frame.resultTime,
        density,
        fps,
        signal,
        [layer.frame.instance],
        annotationScope
      );
      try {
        for (const entry of bitmap.entries) drawReviewAnnotationFrame(context, entry, target);
      } finally {
        bitmap.release();
      }
    }
  };
  try {
    let sample: Drawable = frame.source;
    let preFilterVideoTransition = false;
    if (videoOnly && frame.transition) {
      const size = reviewVideoTransitionRaster(frame.source.backing);
      const moving = knownTransitionSource(frame.source);
      const sides = reviewCutTransitionSides(
        frame.transition.blend,
        frame.transition.frames,
        moving,
        frame.resultTime,
        frame.transition.resultOffset
      );
      const sampledSides =
        frame.transition.blend.plan.type === 'fade-black'
          ? [sides[frame.transition.blend.beforeSeam ? 0 : 1]]
          : sides;
      preFilterVideoTransition = hasLocalStyleOnVideoTransitionSides(
        scene,
        sampledSides.map((side) => side.resultTime)
      );
      transition = resources.canvas('preview-transition-source', size);
      await drawVideoTransition(
        scene,
        sides,
        frame.transition.blend,
        preFilterVideoTransition,
        transition,
        assets,
        resources,
        signal
      );
      const raster = transition.canvas;
      sample = {
        draw: (target, x, y, width, height) => target.drawImage(raster, x, y, width, height),
      };
    } else if (
      frame.transition &&
      frame.exportEnhancer &&
      frame.transition.blend.plan.type === 'fade-black'
    ) {
      sample = selectReviewCutTransitionSource(
        frame.transition.blend,
        frame.transition.frames,
        knownTransitionSource(frame.source)
      );
    } else if (frame.transition && frame.transition.blend.plan.type === 'fade-black') {
      validSize(frame.source.backing);
      transition = resources.canvas('preview-transition-source', frame.source.backing);
      paintReviewCutTransition(
        transition.context,
        transition.canvas,
        frame.transition.blend,
        frame.transition.frames,
        knownTransitionSource(frame.source)
      );
      const raster = transition.canvas;
      sample = {
        draw: (target, x, y, width, height) => target.drawImage(raster, x, y, width, height),
      };
    }
    const draw = async (
      context: CanvasRenderingContext2D,
      canvas: HTMLCanvasElement,
      frame: Frame,
      sample: Drawable,
      skipSourceFilters = false,
      overrideAppearance?: QuickEditSourceAppearance
    ) => {
      const scene = await readHistoryScene(frame.resultTime, frame.sourceTime);
      const request = sceneRequest({ ...prepared, scene }, frame, overrideAppearance);
      const resolvedScene = request.resolvedScene;
      const effectiveSourceFilters = skipSourceFilters ? undefined : resolvedScene.sourceFilters;
      const backgroundImage = resolveReviewPreviewBackgroundImage(
        request.appearance,
        scene,
        styleResources,
        assets.background
      );
      const headerImage = resolveReviewPreviewHeaderImage(
        scene,
        request.appearance,
        dimensions,
        styleResources,
        assets.header
      );
      const headerKey = reviewPreviewHeaderKeyForAppearance(scene, request.appearance, dimensions);
      if (request.layout.spatial && !assets.spatial)
        throw new Error('Preview spatial preparation is unavailable.');
      const drawScene = {
        canvas,
        sourceFilters: effectiveSourceFilters,
        sourceSize: resolvedScene.source,
        backgroundCacheContext: output.context,
        layout: request.layout,
        background: request.background,
        image: backgroundImage,
        headerImage,
        sample,
        deferComments: true,
        comments: resolvedScene.comments
          .filter((comment) => isCanvasCommentVisibleAt(comment, frame.sourceTime))
          .map((comment) =>
            resolvedScene.showEditorComments ? { ...comment, renderToVideo: true } : comment
          ),
        cursorAppearance: resolvedScene.cursorAppearance,
        cursorMotions: resolvedScene.cursorMotions,
        recordedCursor: resolvedScene.recordedCursor,
        sourceTime: frame.sourceTime,
        currentTime: frame.resultTime,
        cameraScale: request.camera.scale,
        sceneScale: request.sceneScale,
        resources,
        backgroundPainter: assets.painter,
        commentSpace: {
          canvas: dimensions.canonical,
          layout: request.canonicalLayout,
          background: request.canonicalBackground,
          cameraScale: request.camera.scale,
        },
      };
      const density = annotationRasterDensity(request.layout.videoTransform, scene, dimensions);
      const fps = frame.fps ?? 30;
      const drawInstances = deferStyleViewportAnnotations
        ? lane?.instances.filter((instance) => instance.attachment === 'content')
        : lane?.instances;
      const allPlans =
        assets.annotations?.describe(frame.resultTime, density, fps, drawInstances) ?? [];
      const viewportPlans = deferStyleViewportAnnotations
        ? []
        : allPlans.filter((entry) => entry.instance.attachment === 'viewport');
      const streamViewport =
        !deferStyleViewportAnnotations &&
        !!nativeText?.some((clip) => (clip.attachment ?? 'viewport') === 'viewport') &&
        viewportPlans.length > 0 &&
        allPlans.length > EFFECT_RUNTIME_RESOURCE_LIMITS.maxLiveCanvases;
      const plans = streamViewport
        ? allPlans.filter((entry) => entry.instance.attachment === 'content')
        : allPlans;
      admit(
        frame,
        plans.map(({ plan }) => plan.renderDimensions)
      );
      const canShareBatch = reuseAnnotations && !streamViewport;
      const matchesShared =
        canShareBatch &&
        sharedAnnotations !== undefined &&
        sharedAnnotationDensity !== undefined &&
        sharedAnnotationDensity.resultTime === frame.resultTime &&
        sharedAnnotationDensity.contentWidth === density.content.width &&
        sharedAnnotationDensity.contentHeight === density.content.height &&
        sharedAnnotationDensity.viewportWidth === density.viewport.width &&
        sharedAnnotationDensity.viewportHeight === density.viewport.height;
      if (canShareBatch && sharedAnnotations !== undefined && !matchesShared) {
        sharedAnnotations.release();
        sharedAnnotations = undefined;
        sharedAnnotationDensity = undefined;
      }
      const annotationScope =
        streamViewport || (deferStyleViewportAnnotations && plans.length > 0 && !matchesShared)
          ? assets.annotations?.createFrameScope()
          : undefined;
      const storeShared = canShareBatch && sharedAnnotations === undefined;
      const annotations = matchesShared
        ? sharedAnnotations
        : deferStyleViewportAnnotations && plans.length === 0
          ? undefined
          : await assets.annotations?.render(
              frame.resultTime,
              density,
              fps,
              signal,
              streamViewport ? plans.map((entry) => entry.instance) : drawInstances,
              annotationScope
            );
      if (
        deferStyleViewportAnnotations &&
        annotationScope &&
        annotations &&
        (!styleContentAnnotationScope ||
          annotationScope.snapshot().aggregatePixels >
            styleContentAnnotationScope.snapshot().aggregatePixels)
      ) {
        styleContentAnnotationScope = annotationScope;
      }
      if (storeShared && annotations) {
        sharedAnnotations = annotations;
        sharedAnnotationDensity = {
          resultTime: frame.resultTime,
          contentWidth: density.content.width,
          contentHeight: density.content.height,
          viewportWidth: density.viewport.width,
          viewportHeight: density.viewport.height,
        };
      }
      const retainsBatch = matchesShared || storeShared;
      let enhanced: ReviewExportSamplingFrame | null = null;
      try {
        signal.throwIfAborted();
        if (frame.exportEnhancer)
          enhanced = await prepareReviewExportSourceSampling({
            enhancer: frame.exportEnhancer,
            scene: {
              sourceSize: resolvedScene.source,
              sourceFilters: effectiveSourceFilters,
              ...(resolvedScene.canvas ? { baseCanvas: resolvedScene.canvas } : {}),
              windowHeader: resolvedScene.windowHeader,
              background: resolvedScene.background,
              zoomRegions: resolvedScene.zoomRegions,
              clickCues: resolvedScene.clicks,
              sceneScale: request.sceneScale,
            },
            output: canvas,
            sample,
            sourceTime: frame.sourceTime,
            resultTime: frame.resultTime,
            signal,
            ...(frame.cameraTransform ? { camera: frame.cameraTransform } : {}),
          });
        const sceneArgs: Parameters<typeof drawReviewSceneFrame>[1] = {
          ...drawScene,
          ...(enhanced ? { sample: enhanced.original } : {}),
          ...(enhanced
            ? { layout: enhanced.plan.layout, exportSampling: { frame: enhanced } }
            : {}),
          spatialRenderer: assets.spatial,
          windowRaster:
            enhanced || (effectiveSourceFilters && hasSourceImageFilters(effectiveSourceFilters))
              ? undefined
              : retainedWindowRaster(
                  resolvedScene,
                  assets,
                  frame,
                  request.layout,
                  headerImage,
                  headerKey,
                  resources,
                  Boolean(frame.transition || isTwoSideStyleTransition)
                ),
          windowRasterBacking: reviewWindowRasterBacking({
            windowRect: request.layout.windowRect,
            sourceWidth: resolvedScene.source.width * (request.layout.sourceCrop?.width ?? 1),
            magnify: evaluateReviewClicks(resolvedScene.clicks, frame.resultTime).some(
              (click) => (click.lens?.scale ?? 1) > 1
            ),
          }),
          motionBlur: frame.cameraTransform
            ? undefined
            : quickEditMotionBlurCameras(
                resolvedScene.zoomRegions,
                frame.resultTime,
                resolvedScene
              ),
          drawOverlays: (windowRaster) =>
            drawReviewSceneOverlays({
              scene: drawScene,
              renderer: assets.spatial,
              context,
              canvas,
              spotlightScratch: null,
              regions: scene.zoomRegions,
              globalResultTime: frame.resultTime,
              cameraScale: request.camera.scale,
              sourceWidth: scene.source.width,
              clicks: scene.clicks,
              windowRaster,
              ...(enhanced
                ? {
                    exportSampling: enhanced,
                    sharpPaint: (
                      target: CanvasRenderingContext2D,
                      lens: ReviewExportSamplingFrame['plan']['lenses'][number]
                    ) => drawReviewExportSharpStage(target, sceneArgs, enhanced!, lens),
                  }
                : {}),
              ...(annotations ? { annotationFrames: annotations.entries } : {}),
              ...(nativeText
                ? {
                    annotationText: {
                      clips: nativeText,
                      viewport: dimensions.canonical,
                      content: scene.source,
                      resultTime: annotationTextTime,
                      includeViewport:
                        !deferStyleViewportAnnotations && !streamViewport && !transformMain,
                      ...(annotationSegments ? { segments: annotationSegments } : {}),
                    },
                  }
                : {}),
            }),
        };
        drawReviewSceneFrame(context, sceneArgs);
      } finally {
        enhanced?.dispose();
        if (!retainsBatch) annotations?.release();
      }
      if (streamViewport && assets.annotations) {
        await drawStreamedViewportAnnotations({
          context,
          canvas,
          frame,
          renderer: assets.annotations,
          plans: viewportPlans,
          clips: transformMain ? [] : (nativeText ?? []),
          density,
          fps,
          annotationScope,
        });
      }
      return reviewPresentedGeometry(resolvedScene, dimensions, frame.resultTime, request.camera);
    };
    const paintJoin = async (
      surface: RenderCanvasLease,
      drawEndpoint: Parameters<typeof paintReviewCutDissolve>[3],
      plan: { type: 'gl'; selection: GlTransitionSelection } | { type: 'dissolve' | 'fade-black' },
      progress: number
    ) => {
      if (plan.type !== 'gl') {
        await paintReviewCutDissolve(context, surface, progress, drawEndpoint, canvas);
        return;
      }
      await drawEndpoint(context, canvas, 0);
      await drawEndpoint(surface.context, surface.canvas, 1);
      await previewGlJoin(assets, resources).render({
        context,
        from: canvas,
        to: surface.canvas,
        width: canvas.width,
        height: canvas.height,
        selection: plan.selection,
        progress,
        ratio: dimensions.canonical.width / dimensions.canonical.height,
        signal,
      });
    };
    if (!videoOnly && frame.transition && frame.transition.blend.plan.type !== 'fade-black') {
      geometry = reviewPresentedGeometry(
        request.resolvedScene,
        dimensions,
        frame.resultTime,
        request.camera
      );
      const { blend, frames, resultOffset } = frame.transition;
      const sides = reviewCutTransitionSides(
        blend,
        frames,
        knownTransitionSource(frame.source),
        frame.resultTime,
        resultOffset
      );
      transition = resources.canvas('preview-transition-source', dimensions.backing);
      const drawEndpoint = async (
        target: CanvasRenderingContext2D,
        surface: HTMLCanvasElement,
        side: 0 | 1
      ) => {
        const endpoint = sides[side];
        await draw(
          target,
          surface,
          { ...frame, resultTime: endpoint.resultTime, sourceTime: endpoint.sample.timestamp },
          { draw: endpoint.sample.draw.bind(endpoint.sample) }
        );
      };
      await paintJoin(transition, drawEndpoint, blend.plan, blend.incoming);
    } else if (styleTransition && styleTransition.transition.type !== 'fade-black') {
      geometry = reviewPresentedGeometry(
        request.resolvedScene,
        dimensions,
        frame.resultTime,
        request.camera
      );
      const sideAppearances = [
        resolveReviewPreviewAppearanceForSlice(scene, styleTransition.fromSlice),
        resolveReviewPreviewAppearanceForSlice(scene, styleTransition.toSlice),
      ] as const;
      transition = resources.canvas('preview-transition-source', dimensions.backing);
      const drawEndpoint = async (
        target: CanvasRenderingContext2D,
        surface: HTMLCanvasElement,
        side: 0 | 1
      ) => {
        await draw(target, surface, frame, sample, false, sideAppearances[side]);
      };
      await paintJoin(
        transition,
        drawEndpoint,
        styleTransition.transition,
        styleTransition.progress
      );
    } else {
      geometry = await draw(
        context,
        canvas,
        frame,
        sample,
        preFilterVideoTransition,
        activeFadeAppearance
      );
      if (styleTransition?.transition.type === 'fade-black' && styleTransition.fadeOpacity > 0) {
        context.save();
        try {
          context.setTransform(1, 0, 0, 1, 0, 0);
          context.globalCompositeOperation = 'source-over';
          context.globalAlpha = styleTransition.fadeOpacity;
          context.fillStyle = styleTransition.transition.color ?? '#000000';
          context.fillRect(0, 0, dimensions.backing.width, dimensions.backing.height);
        } finally {
          context.restore();
        }
      }
    }
    signal.throwIfAborted();
    sharedAnnotations?.release();
    sharedAnnotations = undefined;
    sharedAnnotationDensity = undefined;
    transition?.release();
    transition = undefined;
    paintReviewCameraSplitScreen(context, canvas, dimensions.backing, splitScreen, resources);
    if (deferStyleViewportAnnotations && lane?.enabled) {
      const styleViewportInstances = lane.instances.filter(
        (instance) => instance.attachment === 'viewport'
      );
      const viewportDensity = annotationRasterDensity(
        request.layout.videoTransform,
        scene,
        dimensions
      );
      const fps = frame.fps ?? 30;
      const viewportPlans =
        styleViewportInstances.length && assets.annotations
          ? assets.annotations.describe(
              frame.resultTime,
              viewportDensity,
              fps,
              styleViewportInstances
            )
          : [];
      const target = { x: 0, y: 0, width: canvas.width, height: canvas.height };
      const streamDeferredViewport =
        !!nativeText?.some((clip) => (clip.attachment ?? 'viewport') === 'viewport') &&
        viewportPlans.length > EFFECT_RUNTIME_RESOURCE_LIMITS.maxLiveCanvases;
      if (streamDeferredViewport && assets.annotations) {
        const annotationScope =
          styleContentAnnotationScope ?? assets.annotations.createFrameScope();
        await drawStreamedViewportAnnotations({
          context,
          canvas,
          frame,
          renderer: assets.annotations,
          plans: viewportPlans,
          clips: nativeText ?? [],
          density: viewportDensity,
          fps,
          annotationScope,
        });
      } else if (viewportPlans.length && assets.annotations) {
        admit(
          frame,
          viewportPlans.map(({ plan }) => plan.renderDimensions)
        );
        const bitmap = await assets.annotations.render(
          frame.resultTime,
          viewportDensity,
          fps,
          signal,
          viewportPlans.map((entry) => entry.instance),
          styleContentAnnotationScope
        );
        try {
          signal.throwIfAborted();
          const layers = reviewAnnotationLayers(
            bitmap.entries,
            nativeText ?? [],
            annotationTextTime,
            'viewport',
            annotationSegments
          );
          for (const layer of layers) {
            if (layer.kind === 'package') drawReviewAnnotationFrame(context, layer.frame, target);
            else
              drawReviewAnnotationText(
                context,
                layer.clip,
                annotationTextTime,
                dimensions.canonical,
                canvas,
                annotationSegments
              );
          }
        } finally {
          bitmap.release();
        }
      } else {
        for (const clip of reviewActiveAnnotationText(
          nativeText ?? [],
          annotationTextTime,
          'viewport',
          annotationSegments
        ))
          drawReviewAnnotationText(
            context,
            clip,
            annotationTextTime,
            dimensions.canonical,
            canvas,
            annotationSegments
          );
      }
    } else {
      for (const clip of finalAnnotationText)
        drawReviewAnnotationText(
          context,
          clip,
          annotationTextTime,
          dimensions.canonical,
          canvas,
          annotationSegments
        );
    }
    if (frame.camera && scene.webcam)
      drawReviewWebcam(
        context,
        dimensions.backing,
        reviewSplitCameraStyle(scene.webcam, splitScreen),
        frame.camera.placement,
        frame.camera.source,
        frame.camera.drawable,
        frame.camera.crop
      );
    context.save();
    try {
      context.scale(request.scaleX, request.scaleY);
      drawReviewKeys(context, scene.keys, frame.resultTime, dimensions.canonical);
      assets.watermark?.draw(context);
      assets.captions?.draw(context, frame.resultTime);
    } finally {
      context.restore();
    }
    if (!videoOnly)
      paintReviewCutBlackout(context, dimensions.backing, frame.transition?.blend ?? null);
    paintPreviewOuterFade(context, dimensions.backing, scene.outerFadePlan, frame.resultTime);
  } finally {
    sharedAnnotations?.release();
    transition?.release();
  }
  return {
    geometry,
    renderer: {
      backend: 'legacy',
      ...(assets.renderer === 'gpu' && !frame.exportEnhancer
        ? { fallback: assets.gpu?.fallbackReason ?? 'unavailable' }
        : {}),
    },
  };
}

function annotationRasterDensity(videoTransform: Size, scene: Scene, dimensions: Dimensions) {
  return {
    content: {
      width: videoTransform.width / scene.source.width,
      height: videoTransform.height / scene.source.height,
    },
    viewport: {
      width: dimensions.backing.width / dimensions.canonical.width,
      height: dimensions.backing.height / dimensions.canonical.height,
    },
  };
}

function previewGlJoin(assets: Assets, resources: RenderResources) {
  assets.glJoin ??= createGlTransitionCanvas({
    ownerDocument: document,
    reserve: (bytes) => {
      const lease = resources.bytes('preview-gl-transition', bytes);
      assets.glJoinBytes = (assets.glJoinBytes ?? 0) + bytes;
      return {
        release() {
          assets.glJoinBytes = (assets.glJoinBytes ?? 0) - bytes;
          lease.release();
        },
      };
    },
  });
  return assets.glJoin;
}

function reviewVideoTransitionRaster(size: Size) {
  const scale = Math.min(1, Math.sqrt((3840 * 2160) / (size.width * size.height)));
  return {
    width: Math.max(1, Math.floor(size.width * scale)),
    height: Math.max(1, Math.floor(size.height * scale)),
  };
}

function reviewGpuVideoDissolveRaster(scene: Scene, frame: Frame): Size | undefined {
  const transition = frame.transition;
  if (
    transition?.blend.plan.scope !== 'video' ||
    transition.blend.plan.type !== 'dissolve' ||
    !frame.source.videoFrame ||
    !transition.frames.left.toVideoFrame ||
    !transition.frames.right.toVideoFrame ||
    frame.exportEnhancer ||
    hasReviewPreviewSourceFilters(scene)
  )
    return;
  return reviewVideoTransitionRaster(frame.source.backing);
}

/** Mix source frames before scene composition; pre-filter sides only when a local Style applies. */
async function drawVideoTransition(
  scene: Scene,
  sides: ReturnType<typeof reviewCutTransitionSides>,
  blend: NonNullable<Frame['transition']>['blend'],
  preFilter: boolean,
  target: RenderCanvasLease,
  assets: Assets,
  resources: RenderResources,
  signal: AbortSignal
) {
  const { canvas, context } = target;
  const drawSide = (destination: RenderCanvasLease, sideIndex: 0 | 1) => {
    const side = sides[sideIndex];
    if (preFilter) {
      const filters = resolveReviewPreviewAppearance(scene, side.resultTime).sourceFilters;
      if (filters && hasSourceImageFilters(filters)) {
        withSourceImageFilterCanvas(
          {
            stack: filters,
            projectTime: side.resultTime,
            logical: scene.source,
            raster: { width: canvas.width, height: canvas.height },
            resources,
            ownerDocument: destination.canvas.ownerDocument,
            paint(filterTarget, physical) {
              side.sample.draw(filterTarget, 0, 0, physical.width, physical.height);
            },
          },
          (filtered) => destination.context.drawImage(filtered, 0, 0, canvas.width, canvas.height)
        );
        return;
      }
    }
    side.sample.draw(destination.context, 0, 0, canvas.width, canvas.height);
  };
  if (blend.plan.type !== 'gl') {
    context.save();
    try {
      context.globalAlpha = 1;
      context.globalCompositeOperation = 'source-over';
      context.fillStyle = '#000000';
      context.fillRect(0, 0, canvas.width, canvas.height);
      if (blend.plan.type === 'fade-black') {
        drawSide(target, blend.beforeSeam ? 0 : 1);
      } else {
        drawSide(target, 0);
        context.globalAlpha = blend.incoming;
        drawSide(target, 1);
      }
    } finally {
      context.restore();
    }
    paintReviewCutBlackout(context, canvas, blend);
    return;
  }
  const scratch = resources.canvas('preview-transition-input', canvas);
  try {
    drawSide(target, 0);
    drawSide(scratch, 1);
    await previewGlJoin(assets, resources).render({
      context,
      from: canvas,
      to: scratch.canvas,
      width: canvas.width,
      height: canvas.height,
      selection: blend.plan.selection,
      progress: blend.incoming,
      ratio: canvas.width / canvas.height,
      signal,
    });
  } finally {
    scratch.release();
  }
}

function admitRender(
  allocation: Allocation | undefined,
  prepared: PreparedScene,
  assets: Assets,
  frame?: Frame,
  annotationBitmaps?: readonly Size[],
  captionMeasurement = false,
  exportEnhancer?: ExportEnhancer
) {
  if (!allocation) return;
  syncStyleAllocation(assets);
  const splitRaster = reviewSplitRasterAt(
    prepared.scene.webcam,
    frame?.sourceTime ?? 0,
    !!frame?.camera,
    prepared.dimensions.backing,
    frame?.resultTime ?? 0
  );
  const input = allocation.describe();
  const previousCache = assets.painter.retainedCacheSize;
  const queued = input.publication.maximumInFlight;
  const staging = frame?.deadlineSlots;
  const maximumInFlight: 1 | 2 | 3 | 4 =
    queued === 4 || staging === 4 ? 4 : queued === 3 || staging === 3 ? 3 : assets.maximumInFlight;
  const base = {
    ...input,
    publication: {
      ...input.publication,
      backing: prepared.dimensions.backing,
      maximumInFlight,
    },
    assets: assets.allocation,
    background: input.background ? { ...input.background, previousCache } : null,
    scene: {
      ...input.scene,
      splitRaster,
      exportWindowRaster: null as Size | null,
      ...(annotationBitmaps ? { annotationBitmaps } : {}),
    },
  };
  const transition = frame?.transition?.blend.plan;
  const styleTransition =
    frame && !frame.transition
      ? resolveReviewPreviewStyleTransitionAtTime(prepared.scene, frame.resultTime)
      : null;
  const videoOnly = frame && transition?.scope === 'video';
  const glRaster = videoOnly
    ? reviewVideoTransitionRaster(frame.source.backing)
    : prepared.dimensions.backing;
  const glAdmissionBytes =
    transition?.type === 'gl' || styleTransition?.transition.type === 'gl'
      ? glRaster.width * glRaster.height * 12 + 32768
      : 0;
  let preFilterVideoTransition = false;
  if (videoOnly && frame.transition) {
    base.scene.transitionRaster = glRaster;
    if (transition.type === 'gl') base.scene.transitionInputRaster = glRaster;
    const sides = reviewCutTransitionSides(
      frame.transition.blend,
      frame.transition.frames,
      knownTransitionSource(frame.source),
      frame.resultTime,
      frame.transition.resultOffset
    );
    const sampledSides =
      frame.transition.blend.plan.type === 'fade-black'
        ? [sides[frame.transition.blend.beforeSeam ? 0 : 1]]
        : sides;
    preFilterVideoTransition = hasLocalStyleOnVideoTransitionSides(
      prepared.scene,
      sampledSides.map((side) => side.resultTime)
    );
    if (preFilterVideoTransition) {
      let maxScratch = -1;
      for (const side of sampledSides) {
        const filters = resolveReviewPreviewAppearance(
          prepared.scene,
          side.resultTime
        ).sourceFilters;
        if (filters && hasSourceImageFilters(filters)) {
          maxScratch = Math.max(
            maxScratch,
            compileSourceImageFilters(filters, prepared.scene.source).scratchCount
          );
        }
      }
      if (maxScratch >= 0) {
        base.scene.sourceFilter = {
          raster: glRaster,
          scratchCount: maxScratch,
        };
      } else {
        delete base.scene.sourceFilter;
      }
    }
  }
  const retainedSpatial = assets.spatial?.allocations ?? [];
  const enhancement = frame?.exportEnhancer ?? exportEnhancer;
  if (enhancement) {
    if (frame && frame.source.timestamp === undefined)
      throw new Error('Export enhancement source timestamp is unavailable.');
    const activeFadeAppearance =
      styleTransition?.transition.type === 'fade-black'
        ? resolveReviewPreviewAppearanceForSlice(
            prepared.scene,
            styleTransition.beforeMidpoint ? styleTransition.fromSlice : styleTransition.toSlice
          )
        : undefined;
    const request = sceneRequest(prepared, frame ?? { resultTime: 0 }, activeFadeAppearance);
    const resolvedScene = request.resolvedScene;
    const plan = planReviewExportSource({
      scene: {
        sourceSize: resolvedScene.source,
        sourceFilters: preFilterVideoTransition ? undefined : resolvedScene.sourceFilters,
        ...(resolvedScene.canvas ? { baseCanvas: resolvedScene.canvas } : {}),
        windowHeader: resolvedScene.windowHeader,
        background: resolvedScene.background,
        zoomRegions: resolvedScene.zoomRegions,
        clickCues: resolvedScene.clicks,
        sceneScale: request.sceneScale,
      },
      output: prepared.dimensions.backing,
      identity: {
        sourceKey: prepared.scene,
        sourceTime: frame?.source.timestamp ?? 0,
        passTime: frame?.resultTime ?? 0,
        sourceSize: resolvedScene.source,
      },
      resultTime: frame?.resultTime ?? 0,
      ...(frame?.cameraTransform ? { camera: frame.cameraTransform } : {}),
    });
    if (base.scene.sourceFilter) {
      const magnified = plan.demands.filter((demand) => hasMagnificationDemand([demand]));
      if (magnified.length) {
        const source = plan.identity.sourceSize;
        const density = Math.max(
          ...magnified.flatMap((demand) => [
            demand.targetRasterSize.width / demand.originalPixelROI.width,
            demand.targetRasterSize.height / demand.originalPixelROI.height,
          ])
        );
        // Full-source tile materialization rounds first; its reconstruction uses the rounded density.
        const preparedDensity = Math.max(
          Math.ceil(source.width * density) / source.width,
          Math.ceil(source.height * density) / source.height
        );
        base.scene.sourceFilter = {
          ...base.scene.sourceFilter,
          preparedRaster: {
            width: Math.ceil(source.width * preparedDensity),
            height: Math.ceil(source.height * preparedDensity),
          },
        };
      }
    }
    const physical = reviewExportSamplingAllocation(
      plan,
      prepared.dimensions.backing,
      resolvedScene.background,
      request.sceneScale
    );
    if (
      physical.active &&
      (resolvedScene.windowHeader ||
        (!prepared.scene.sourceStyles?.length && assets.header) ||
        plan.layout.sourceCrop)
    )
      base.scene.exportWindowRaster = physical.window;
    if (physical.active && (base.scene.spatial || retainedSpatial.length))
      base.scene.spatial = {
        output: prepared.dimensions.backing,
        halfFloat: base.scene.spatial?.halfFloat ?? true,
        plane: physical.plane,
        overlay: physical.overlay,
        retained: retainedSpatial,
      };
  }
  if (retainedSpatial.length) {
    base.scene.spatial = {
      output: prepared.dimensions.backing,
      plane: base.scene.spatial?.plane ?? { width: 1, height: 1 },
      halfFloat: base.scene.spatial?.halfFloat ?? true,
      ...base.scene.spatial,
      retained: retainedSpatial,
    };
  }
  const candidates = [calculatePreviewRenderAllocation(base)];
  const addTransitionCandidate = (
    frame: Frame,
    scene: Scene,
    resultTime: number,
    sourceTime: number,
    hasTransitionRaster: boolean
  ) => {
    const graph = resolvePreviewRenderAllocation({
      scene,
      dimensions: prepared.dimensions,
      resultTime,
      sourceTime,
      ...(frame.cameraTransform ? { cameraTransform: frame.cameraTransform } : {}),
      sourceAllocationBytes: null,
      sourceBacking: frame.source.backing,
      camera: { retainedBytes: null, activeBytes: null },
      transitionBytes: null,
      previousFront: input.publication.previousFront,
      assets: assets.allocation,
      previousBackgroundCache: previousCache,
    });
    candidates.push(
      calculatePreviewRenderAllocation({
        ...base,
        background: graph.background,
        scene: {
          ...graph.scene,
          spatial: base.scene.spatial,
          exportWindowRaster: base.scene.exportWindowRaster,
          ...(hasTransitionRaster ? { transitionRaster: prepared.dimensions.backing } : {}),
          splitRaster,
          ...(annotationBitmaps ? { annotationBitmaps } : {}),
        },
      })
    );
  };
  if (!videoOnly && frame?.transition && frame.transition.blend.plan.type !== 'fade-black') {
    const sides = reviewCutTransitionSides(
      frame.transition.blend,
      frame.transition.frames,
      knownTransitionSource(frame.source),
      frame.resultTime,
      frame.transition.resultOffset
    );
    for (const side of sides) {
      addTransitionCandidate(frame, prepared.scene, side.resultTime, side.sample.timestamp, true);
    }
  } else if (frame && styleTransition) {
    const isTwoSide = styleTransition.transition.type !== 'fade-black';
    const sideSlices = isTwoSide
      ? [styleTransition.fromSlice, styleTransition.toSlice]
      : [styleTransition.beforeMidpoint ? styleTransition.fromSlice : styleTransition.toSlice];
    for (const sideSlice of sideSlices) {
      const sideScene = resolveReviewPreviewSceneForSlice(prepared.scene, sideSlice);
      addTransitionCandidate(frame, sideScene, frame.resultTime, frame.sourceTime, isTwoSide);
    }
  }
  const gpu =
    assets.renderer === 'gpu' && typeof navigator !== 'undefined' && navigator.gpu
      ? reviewGpuPreviewAllocation(prepared.scene, prepared.dimensions, assets.maximumInFlight)
      : { maximumManagedBytes: 0, maximumCanvases: 0 };
  allocation.replaceLimits({
    // Caption refresh retains the scene resources while borrowing one 1×1 measurement canvas.
    maximumManagedBytes:
      Math.max(...candidates.map((value) => value.maximumManagedBytes)) +
      (captionMeasurement ? 4 : 0) +
      gpu.maximumManagedBytes +
      (assets.glJoinBytes ?? 0) +
      glAdmissionBytes +
      assets.warmBudgetBytes,
    maximumCanvases:
      Math.max(...candidates.map((value) => value.maximumCanvases)) +
      (captionMeasurement ? 1 : 0) +
      gpu.maximumCanvases,
  });
}

const needsSpatialRenderer = (scene: Scene) =>
  scene.zoomRegions.some(quickEditRegionNeedsSpatialRenderer);

/** Owns prepared scenes and one session GPU; callers retain capture and publication. */
export function createReviewPreviewRenderer(args: {
  maximumInFlight?: 1 | 2;
  /** Select prepared GPU execution for this owner. */
  preparedScene?: boolean | undefined;
  /** Mounted Gallery may queue a second camera request; GPU executions remain exclusive. */
  allowCameraCaptureOverlap?: boolean;
  allowBoundaryStaging?: boolean;
  /** Use prepared GL programs without opting into live boundary staging. */
  prepareTransitions?: boolean;
  renderer?: VideoPreviewRenderer;
  resources: RenderResources;
  exportEnhancer?: ExportEnhancer;
  allocation?: Allocation;
  readAsset?: (assetId: string, signal: AbortSignal) => Promise<Blob | null>;
  onContextLost?: () => void;
  annotationExecutor?: Parameters<typeof createReviewAnnotationRenderer>[1]['createExecutor'];
  annotationWarmExecutor?: Parameters<
    typeof createReviewAnnotationRenderer
  >[1]['createWarmExecutor'];
}) {
  const preparedScene =
    args.preparedScene ?? import.meta.env['VITE_SNIPTALE_PREPARED_PREVIEW'] === '1';
  const captureScene = createReviewPreviewSceneCapture();
  let generation = 0;
  let disposed = false;
  let current: {
    prepared: PreparedScene;
    assets: Assets;
    key: PreviewSceneKey;
    preparationKey: string;
    revision: object | undefined;
  } | null = null;
  let preparedSource: Scene | null = null;
  let preparation: AbortController | null = null;
  let captionRefresh: AbortController | null = null;
  let rendering = 0;
  const execution = createReviewPreviewFrameExecution(args.maximumInFlight ?? 1);
  let gpu: ReturnType<typeof createReviewGpuPreview> | null = null;
  const leases = new Set<Prepared>();
  const clear = () => {
    if (current) disposeAssets(current.assets);
    current = null;
    preparedSource = null;
  };
  const lease = (prepared: PreparedScene, assets: Assets, signal: AbortSignal): Prepared => {
    const handle: Prepared = {
      generation: prepared.generation,
      watermarkBounds: structuredClone(
        assets.watermark?.bounds ?? { x: 0, y: 0, width: 0, height: 0 }
      ),
      allocationAssets: structuredClone(assets.allocation),
      captionConflicts: structuredClone(assets.captions?.plan.conflicts ?? []),
      release() {
        leases.delete(handle);
        signal.removeEventListener('abort', handle.release);
      },
    };
    leases.add(handle);
    signal.addEventListener('abort', handle.release, { once: true });
    return handle;
  };
  const renderFrame = async (
    prepared: Prepared,
    frame: Frame,
    signal?: AbortSignal,
    acquireOutput?: PreviewGpuCanvasFactory
  ) => {
    const capacity =
      current?.assets.renderer === 'gpu' &&
      reviewGpuPreviewConcurrency(
        current.prepared.scene,
        current.assets.annotations?.maximumInFlight,
        args.allowCameraCaptureOverlap &&
          !!acquireOutput &&
          !frame.exportEnhancer &&
          !args.exportEnhancer
      ) === 2
        ? (args.maximumInFlight ?? 1)
        : 1;
    const queued = args.allowBoundaryStaging && acquireOutput ? frame.deadlineSlots : undefined;
    if (rendering >= (queued ?? capacity)) throw new Error('Preview frame is already admitted.');
    if (disposed || !leases.has(prepared) || current?.prepared.generation !== prepared.generation)
      throw new Error('Preview scene is stale.');
    if (
      ![frame.sourceTime, frame.resultTime].every(Number.isFinite) ||
      (frame.source.timestamp !== undefined && !Number.isFinite(frame.source.timestamp)) ||
      (frame.source.videoFrame !== undefined && frame.source.timestamp === undefined)
    )
      throw new Error('Invalid preview frame time.');
    if ((frame.exportEnhancer || args.exportEnhancer) && frame.source.timestamp === undefined)
      throw new Error('Export enhancement source timestamp is unavailable.');
    const transition = frame.transition;
    if (
      acquireOutput &&
      frame.source.timestamp === undefined &&
      transition &&
      (transition.blend.plan.sourceSplit !== undefined || transition.blend.plan.standaloneSplice)
    ) {
      // HTML compatibility capture supplies pixels but no verified PTS. Present the already
      // admitted endpoint for this side instead of treating the requested time as its timestamp.
      const endpoint = transition.blend.beforeSeam
        ? transition.frames.left
        : transition.frames.right;
      frame = {
        ...frame,
        source: {
          ...frame.source,
          timestamp: endpoint.timestamp,
          draw: endpoint.draw.bind(endpoint),
        },
      };
    }
    const captured = current;
    const callerSignal = signal ?? preparation?.signal;
    if (!callerSignal) throw new Error('Preview scene is stale.');
    const renderingSignal = AbortSignal.any([callerSignal, captured.assets.lifetime.signal]);
    renderingSignal.throwIfAborted();
    const checkCurrent = () => {
      renderingSignal.throwIfAborted();
      if (disposed || current !== captured || !leases.has(prepared))
        throw new Error('Preview scene is stale.');
    };
    const transitionPlan = frame.transition?.blend.plan;
    const videoDissolve =
      preparedScene &&
      !!acquireOutput &&
      frame.playback === true &&
      !!reviewGpuVideoDissolveRaster(captured.prepared.scene, frame);
    const hasGpuSource =
      !!captured.assets.gpu &&
      (transitionPlan?.scope !== 'video' || videoDissolve) &&
      frame.source.videoFrame !== undefined &&
      supportsReviewGpuAnnotationText(
        captured.prepared.scene,
        captured.prepared.dimensions,
        captured.assets.maximumInFlight
      );
    const transitionCanOverlap =
      !!queued ||
      ((transitionPlan?.sourceSplit !== undefined || videoDissolve) &&
        !!acquireOutput &&
        frame.playback === true &&
        hasGpuSource);
    const shareAnnotatedTransition =
      !!frame.transition &&
      !!captured.assets.annotations &&
      transitionCanOverlap &&
      capacity === 2 &&
      !frame.boundary &&
      hasGpuSource &&
      canShareReviewGpuGlTransition({
        scene: captured.prepared.scene,
        transition: frame.transition,
        resultTime: frame.resultTime,
        annotationMaximumInFlight: captured.assets.annotations.maximumInFlight,
        presentation: !!acquireOutput,
        playback: frame.playback === true,
        exportEnhancer: !!(frame.exportEnhancer || args.exportEnhancer),
        camera: !!frame.camera,
        cameraOverride: !!frame.cameraTransform,
        recordingHistory: Boolean(frame.recordingHistory || frame.recordedCursorAt),
        boundary: !!frame.boundary,
      });
    const frameStyleTransition = !frame.transition
      ? resolveReviewPreviewStyleTransitionAtTime(captured.prepared.scene, frame.resultTime)
      : null;
    const frameStyleBlend =
      frameStyleTransition && frameStyleTransition.transition.type !== 'fade-black'
        ? frameStyleTransition
        : null;
    const boundaryStyleTransition =
      frame.boundary && !frame.boundary.transition
        ? resolveReviewPreviewStyleTransitionAtTime(
            captured.prepared.scene,
            frame.boundary.resultTime
          )
        : null;
    const boundaryStyleBlend =
      boundaryStyleTransition && boundaryStyleTransition.transition.type !== 'fade-black'
        ? boundaryStyleTransition
        : null;
    const styleTransitionCanOverlap =
      !!frameStyleBlend && !!acquireOutput && !captured.assets.annotations;
    const fixedCutSide =
      frame.transition &&
      transitionPlan &&
      supportsPreparedReviewCutSide(transitionPlan, captured.prepared.scene) &&
      hasGpuSource &&
      acquireOutput &&
      capacity === 2 &&
      frame.playback === true &&
      !frame.boundary &&
      !frame.exportEnhancer &&
      !args.exportEnhancer &&
      !frame.camera &&
      !frame.cameraTransform &&
      !frame.recordingHistory &&
      !frame.recordedCursorAt &&
      !captured.prepared.scene.webcam?.enabled
        ? borrowPreparedFixedCutSide(
            captured.prepared,
            captured.assets,
            frame.transition,
            frame.resultTime,
            frame.fps ?? 30
          )
        : undefined;
    const canQueueInputs =
      args.allowBoundaryStaging === true &&
      frame.hasDecodedInputs === true &&
      !frame.recordingHistory &&
      !frame.recordedCursorAt;
    const canShareDecodedInputs =
      canQueueInputs &&
      args.allowCameraCaptureOverlap &&
      frame.playback === true &&
      !!acquireOutput &&
      hasGpuSource &&
      (!frame.camera || !!frame.camera.drawable.videoFrame) &&
      !frame.transition &&
      !frame.boundary &&
      !frameStyleBlend &&
      !args.exportEnhancer;
    let exclusive =
      capacity === 1 ||
      !!frame.recordingHistory ||
      !!frame.exportEnhancer ||
      (!!(captured.prepared.scene.webcam?.enabled || frame.camera) && !canShareDecodedInputs) ||
      !!frame.cameraTransform ||
      // Transition pipeline preparation uses an exclusive slot in the GPU owner.
      (!!acquireOutput && (!!frame.boundary?.transition || !!boundaryStyleBlend)) ||
      (!!frameStyleBlend && !styleTransitionCanOverlap) ||
      (!!frame.transition &&
        !fixedCutSide &&
        (!transitionCanOverlap ||
          (!!captured.assets.annotations &&
            !(hasGpuSource && videoDissolve) &&
            !shareAnnotatedTransition)));
    captured.assets.borrowers++;
    rendering++;
    let releaseExecution: (() => void) | undefined;
    const beforeCanvas = async () => {
      if (!exclusive) {
        // Finish the shared GPU attempt before requesting exclusive fallback; two upgrades must not deadlock.
        releaseExecution?.();
        releaseExecution = undefined;
        exclusive = true;
        releaseExecution = await execution.acquire(true, renderingSignal);
      }
      checkCurrent();
    };
    let output: PublicationOutput | undefined;
    const canvasOutput = (): CanvasPublicationOutput => {
      if (output) {
        if (output.outputKind !== 'canvas2d')
          throw new Error('Preview output context is unavailable.');
        return output;
      }
      output = {
        ...args.resources.canvas('preview-publication', captured.prepared.dimensions.backing, {
          alpha: false,
        }),
        outputKind: 'canvas2d',
      };
      // Export and preview share source filtering, including after a pooled context reset.
      output.context.imageSmoothingEnabled = true;
      output.context.imageSmoothingQuality = 'high';
      return output;
    };
    try {
      releaseExecution = await execution.acquire(exclusive, renderingSignal);
      checkCurrent();
      frame.beforePresentationDraw?.();
      admitRender(
        args.allocation,
        captured.prepared,
        captured.assets,
        frame,
        undefined,
        false,
        args.exportEnhancer
      );
      const presentation = await drawPreparedFrame(
        captured.prepared,
        captured.assets,
        canvasOutput,
        frame,
        args.resources,
        renderingSignal,
        (endpoint, bitmaps) => {
          if (disposed || current !== captured || !leases.has(prepared))
            throw new Error('Preview scene is stale.');
          admitRender(
            args.allocation,
            captured.prepared,
            captured.assets,
            endpoint,
            bitmaps,
            false,
            args.exportEnhancer
          );
        },
        acquireOutput,
        beforeCanvas,
        shareAnnotatedTransition,
        fixedCutSide,
        exclusive ? (canQueueInputs ? 'capture-ahead' : undefined) : 'parallel'
      );
      output = presentation.output;
      renderingSignal.throwIfAborted();
      if (disposed || current !== captured || !leases.has(prepared))
        throw new Error('Preview scene is stale.');
      return {
        ...output,
        generation: frame.generation,
        sceneGeneration: prepared.generation,
        sourceTime: frame.sourceTime,
        resultTime: frame.resultTime,
        representedMediaTime: frame.source.timestamp ?? null,
        cameraMediaTime: frame.camera?.representedMediaTime ?? null,
        cameraGeneration: frame.camera?.generation ?? null,
        captionConflicts: prepared.captionConflicts,
        renderer: presentation.renderer,
        geometry: presentation.geometry
          ? {
              ...presentation.geometry,
              generation: frame.generation,
              sceneGeneration: prepared.generation,
            }
          : null,
      };
    } catch (failure) {
      output?.release();
      throw failure;
    } finally {
      fixedCutSide?.release();
      releaseExecution?.();
      rendering--;
      captured.assets.borrowers--;
      if (captured.assets.retired) disposeAssets(captured.assets);
    }
  };
  return {
    /** Report capacity from the prepared owner; the first publication initializes it serially. */
    maximumInFlight(scene: Scene): 1 | 2 {
      return scene === preparedSource &&
        current?.assets.renderer === 'gpu' &&
        args.maximumInFlight === 2
        ? reviewGpuPreviewConcurrency(
            scene,
            current.assets.annotations?.maximumInFlight,
            args.allowCameraCaptureOverlap && !args.exportEnhancer
          )
        : 1;
    },
    async prepare(
      sourceScene: Scene,
      dimensions: Dimensions,
      signal: AbortSignal,
      /** An optional token from the owner of the immutable scene snapshot. */
      revision?: object
    ): Promise<Prepared> {
      if (disposed) throw new Error('Preview renderer is disposed.');
      signal.throwIfAborted();
      captionRefresh?.abort();
      captionRefresh = null;
      current?.assets.annotations?.setGeometryPreview?.(null);
      const currentDimensions = current?.prepared.dimensions;
      const retained =
        revision &&
        revision === current?.revision &&
        sourceScene === preparedSource &&
        currentDimensions?.canonical.width === dimensions.canonical.width &&
        currentDimensions.canonical.height === dimensions.canonical.height &&
        currentDimensions.backing.width === dimensions.backing.width &&
        currentDimensions.backing.height === dimensions.backing.height
          ? current
          : null;
      const scene = retained?.prepared.scene ?? activeReviewPreviewScene(sourceScene);
      validSize(scene.source);
      validSize(dimensions.canonical);
      validSize(dimensions.backing);
      const key = retained?.key ?? reviewPreviewSceneKey(scene, dimensions);
      if (current && (retained || sameReviewPreviewSceneKey(current.key, key))) {
        current.key = key;
        admitRender(
          args.allocation,
          current.prepared,
          current.assets,
          undefined,
          undefined,
          false,
          args.exportEnhancer
        );
        current.revision = revision;
        preparedSource = sourceScene;
        return lease(current.prepared, current.assets, signal);
      }
      const assetsKey = reviewPreviewPreparationKey(scene, dimensions, needsSpatialRenderer(scene));
      const beforeSources = current?.prepared.scene.annotationEffects?.snapshots ?? [];
      const nextSources = scene.annotationEffects?.snapshots ?? [];
      const sameSources =
        beforeSources.length === nextSources.length &&
        beforeSources.every((snapshot, index) => snapshot.source === nextSources[index]?.source);
      if (current?.preparationKey === assetsKey && sameSources) {
        const captured = current;
        const sourceFiltersChanged = !sameReviewPreviewSceneSourceFilters(
          captured.prepared.scene,
          scene
        );
        const sourceStylesChanged =
          captured.prepared.scene.sourceStyles !== scene.sourceStyles ||
          Boolean(captured.prepared.scene.sourceStyles?.length) !==
            Boolean(scene.sourceStyles?.length);
        const prepared = {
          generation: ++generation,
          scene: captureScene(scene),
          dimensions: structuredClone(dimensions),
        };
        if (sourceStylesChanged) {
          retainStyleAssetsForScene(captured.assets, prepared.scene, prepared.dimensions);
        }
        prepareSceneCameraPlans(prepared);
        const controller = new AbortController();
        captionRefresh = controller;
        const abort = () => controller.abort(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        try {
          const refresh = prepareRetainedSceneCaptions(
            prepared,
            captured.assets,
            args.resources,
            args.allocation,
            controller.signal
          );
          const [captions] = await Promise.all([
            refresh ?? captured.assets.captions,
            prepareReviewAnnotationTextFonts(
              scene.annotationEffects?.lane.textClips,
              controller.signal
            ),
          ]);
          controller.signal.throwIfAborted();
          if (disposed || current !== captured) throw new Error('Preview scene is stale.');
          if (refresh || sourceFiltersChanged || sourceStylesChanged)
            admitRender(
              args.allocation,
              prepared,
              captured.assets,
              undefined,
              undefined,
              false,
              args.exportEnhancer
            );
          captured.assets.captions = captions;
          current = { ...captured, prepared, key, revision };
          preparedSource = sourceScene;
          return lease(prepared, current.assets, signal);
        } finally {
          signal.removeEventListener('abort', abort);
          if (captionRefresh === controller) captionRefresh = null;
        }
      }
      preparation?.abort();
      clear();
      const controller = new AbortController();
      preparation = controller;
      const abort = () => controller.abort(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      const prepared = {
        generation: ++generation,
        scene: captureScene(scene),
        dimensions: structuredClone(dimensions),
      };
      prepareSceneCameraPlans(prepared);
      const useGpu =
        args.renderer !== 'legacy' && typeof navigator !== 'undefined' && !!navigator.gpu;
      if (useGpu && !gpu)
        gpu = createReviewGpuPreview({
          resources: args.resources,
          reserve: (bytes) => args.resources.bytes('preview-gpu', bytes),
          maximumInFlight: args.maximumInFlight ?? 1,
          ...(preparedScene ? { preparedScene: true } : {}),
          ...(preparedScene &&
          (args.allowBoundaryStaging || args.prepareTransitions) &&
          !args.exportEnhancer
            ? { prepareTransitions: true }
            : {}),
          ...(args.allowBoundaryStaging
            ? {
                maximumPresentationSurfaces:
                  preparedScene && !args.exportEnhancer ? MAX_PREPARED_PREVIEW_SURFACES : 5,
                ...(!args.exportEnhancer ? { allowEarlyEffectsWarm: true } : {}),
              }
            : {}),
        });
      const assets: Assets = {
        borrowers: 0,
        retired: false,
        closed: false,
        lifetime: new AbortController(),
        maximumInFlight: args.maximumInFlight ?? 1,
        warmBudgetBytes:
          useGpu &&
          args.annotationWarmExecutor &&
          prepared.scene.annotationEffects?.lane.enabled &&
          prepared.scene.annotationEffects.lane.instances.some((instance) => instance.enabled)
            ? EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes + 4
            : 0,
        preparedScene,
        renderer: args.renderer ?? 'gpu',
        onContextLost: args.onContextLost,
        gpu: useGpu ? gpu : null,
        annotations: null,
        captions: null,
        allocation: {
          backgroundBitmap: null,
          headerBitmap: null,
          watermark: null,
          previousWatermarkCache: null,
        },
        background: null,
        header: null,
        styleAssets: null as unknown as ReviewPreviewStyleAssetCache,
        ...(preparedScene && args.allowBoundaryStaging && !args.exportEnhancer
          ? { styleAssetPreparation: { attempted: new WeakSet(), pending: false } }
          : {}),
        watermark: null,
        painter: createReviewBackgroundPainter(args.resources),
        spatial: undefined,
        reservations: [],
        windowRaster: null,
      };
      assets.styleAssets = createReviewPreviewStyleAssetCache({
        resources: args.resources,
        readAsset: (reference, assetSignal) =>
          (args.readAsset ?? resolveReviewAssetBytes)(reference, assetSignal),
        onAllocationChange: () => syncStyleAllocation(assets),
      });
      const releaseAssets = () => disposeAssets(assets);
      controller.signal.addEventListener('abort', releaseAssets, { once: true });
      try {
        await prepareAssets(
          prepared,
          assets,
          args.resources,
          controller.signal,
          (reference) => (args.readAsset ?? resolveReviewAssetBytes)(reference, controller.signal),
          (measurement) => {
            controller.signal.throwIfAborted();
            if (!args.allocation) return;
            const input = args.allocation.describe();
            const limits = calculatePreviewPreparationAllocation({
              previousFront: input.publication.previousFront,
              ...(input.publication.previousFrontKind
                ? { previousFrontKind: input.publication.previousFrontKind }
                : {}),
              ...(input.publication.previousProviderBytes !== undefined
                ? { previousProviderBytes: input.publication.previousProviderBytes }
                : {}),
              retainedCamera: input.admission.camera.retained,
              retainedTransition: input.admission.transition,
              backgroundBitmap: assets.allocation.backgroundBitmap,
              headerBitmap: assets.allocation.headerBitmap,
              ...(assets.allocation.extraBackgroundBitmaps
                ? { extraBackgroundBitmaps: assets.allocation.extraBackgroundBitmaps }
                : {}),
              ...(assets.allocation.extraHeaderBitmaps
                ? { extraHeaderBitmaps: assets.allocation.extraHeaderBitmaps }
                : {}),
              watermark: assets.allocation.watermark,
              measurement,
              annotationSourceBytes: assets.allocation.annotationSourceBytes ?? 0,
            });
            const previousFront = input.publication.previousFront;
            const sharedFrontBytes =
              gpu &&
              previousFront &&
              input.publication.previousFrontKind === 'gpu-surface' &&
              !input.publication.previousProviderBytes
                ? previousFront.width * previousFront.height * 8
                : 0;
            args.allocation.replaceLimits({
              ...limits,
              // The current provider already owns the GPU front storage counted by preparation.
              maximumManagedBytes:
                limits.maximumManagedBytes +
                // One isolated advisory packet must not reduce the two foreground packet budgets.
                assets.warmBudgetBytes +
                Math.max(0, (gpu?.allocatedBytes ?? 0) - sharedFrontBytes),
            });
          },
          args.annotationExecutor,
          args.annotationWarmExecutor
        );
        controller.signal.throwIfAborted();
        admitRender(
          args.allocation,
          prepared,
          assets,
          undefined,
          undefined,
          false,
          args.exportEnhancer
        );
        if (needsSpatialRenderer(prepared.scene) && !assets.gpu)
          assets.spatial = createReviewSpatialRenderer(args.onContextLost, args.resources);
        current = { prepared, assets, key, preparationKey: assetsKey, revision };
        preparedSource = sourceScene;
        return lease(prepared, assets, signal);
      } catch (failure) {
        disposeAssets(assets);
        throw failure;
      } finally {
        controller.signal.removeEventListener('abort', releaseAssets);
        signal.removeEventListener('abort', abort);
      }
    },
    /** Complete geometry edits retain admitted scene assets; content changes use normal preparation. */
    prepareAnnotationMove(
      baseline: Scene,
      instance: ReviewAnnotationEffect,
      dimensions: Dimensions,
      signal: AbortSignal
    ): Prepared | null {
      signal.throwIfAborted();
      if (
        disposed ||
        !current ||
        preparedSource !== baseline ||
        current.assets.renderer !== 'gpu' ||
        current.assets.retired ||
        current.prepared.dimensions.backing.width !== dimensions.backing.width ||
        current.prepared.dimensions.backing.height !== dimensions.backing.height
      )
        return null;
      const annotations = current.prepared.scene.annotationEffects;
      const previous = annotations?.lane.instances.find((entry) => entry.id === instance.id);
      if (!previous || !annotations) return null;
      const { transform: _oldTransform, anchors: oldAnchors, ...oldContent } = previous;
      const { transform, anchors, ...content } = instance;
      const anchorIds = Object.keys(oldAnchors ?? {});
      const matchingAnchors =
        anchorIds.length === Object.keys(anchors ?? {}).length &&
        anchorIds.every((id) => anchors?.[id] !== undefined);
      if (
        !matchingAnchors ||
        JSON.stringify(oldContent) !== JSON.stringify(content) ||
        !Object.values(transform).every(Number.isFinite) ||
        transform.width <= 0 ||
        transform.height <= 0
      )
        return null;
      const rasterBaseline = baseline.annotationEffects?.lane.instances.find(
        (entry) => entry.id === instance.id
      );
      if (!rasterBaseline) return null;
      current.assets.annotations?.setGeometryPreview?.(rasterBaseline);
      const prepared = {
        ...current.prepared,
        generation: ++generation,
        scene: {
          ...current.prepared.scene,
          annotationEffects: {
            ...annotations,
            lane: {
              ...annotations.lane,
              instances: annotations.lane.instances.map((entry) =>
                entry.id === instance.id ? { ...instance, transform: { ...transform } } : entry
              ),
            },
          },
        },
      };
      current = {
        ...current,
        prepared,
        key: { ...current.key, context: `annotation-move:${generation}` },
        revision: undefined,
      };
      return lease(prepared, current.assets, signal);
    },
    /** Admit decoded captures before their owner reserves or paints the next frame. */
    admit(prepared: Prepared, frame: Frame) {
      if (disposed || !leases.has(prepared) || current?.prepared.generation !== prepared.generation)
        throw new Error('Preview scene is stale.');
      admitRender(
        args.allocation,
        current.prepared,
        current.assets,
        frame,
        undefined,
        false,
        args.exportEnhancer
      );
    },
    async render(prepared: Prepared, frame: Frame, signal?: AbortSignal) {
      const output = await renderFrame(prepared, frame, signal);
      if (output.outputKind !== 'canvas2d') {
        output.release();
        throw new Error('Preview output context is unavailable.');
      }
      return output;
    },
    /** The mounted caller leases nonfront GPU canvases and owns visible publication. */
    renderPresentation(
      prepared: Prepared,
      frame: Frame,
      signal: AbortSignal,
      acquireOutput: PreviewGpuCanvasFactory
    ) {
      return renderFrame(prepared, frame, signal, acquireOutput);
    },
    /** Test availability for the exact phase and scene revision through the draw path's cache. */
    hasPreparedCutSide(
      revision: object,
      transition: NonNullable<Frame['transition']>,
      resultTime: number,
      fps: number
    ): boolean {
      if (
        disposed ||
        !args.allowBoundaryStaging ||
        args.exportEnhancer ||
        current?.revision !== revision ||
        current.assets.retired
      )
        return false;
      const { prepared, assets } = current;
      const lease = borrowPreparedFixedCutSide(prepared, assets, transition, resultTime, fps);
      if (!lease) return false;
      lease.release();
      return true;
    },
    /** Prepare one fixed cut side only when foreground work has left an execution slot free. */
    prepareFixedCutSide(
      prepared: Prepared,
      transition: NonNullable<Frame['transition']>,
      fps: number,
      signal: AbortSignal
    ): Promise<boolean> | undefined {
      if (
        disposed ||
        !args.allowBoundaryStaging ||
        args.exportEnhancer ||
        signal.aborted ||
        !leases.has(prepared) ||
        current?.prepared.generation !== prepared.generation
      )
        return;
      const { prepared: captured, assets } = current;
      const { scene, dimensions } = captured;
      const { gpu } = assets;
      const annotations = gpuPreviewPackageAnnotations(scene, assets);
      if (
        assets.retired ||
        !gpu ||
        reviewGpuPreviewConcurrency(scene, annotations?.maximumInFlight) !== 2 ||
        !supportsPreparedReviewCutSide(transition.blend.plan, scene) ||
        !supportsReviewGpuAnnotationText(scene, dimensions, assets.maximumInFlight)
      )
        return;
      const release = execution.tryAcquireShared();
      if (!release) return;
      const styleLease = borrowFixedCutStyleAssets(captured, assets, transition);
      if (!styleLease) {
        release();
        return;
      }
      assets.borrowers++;
      const warmSignal = AbortSignal.any([signal, assets.lifetime.signal]);
      return gpu
        .prepareFixedCutSide({
          scene,
          dimensions,
          transition,
          fps,
          annotations,
          signal: warmSignal,
          header: assets.header,
          image: assets.background,
          painter: assets.painter,
          styleResources: styleLease.resources,
          captions: scene.captions?.settings?.enabled ? assets.captions : null,
          watermark: scene.watermark && scene.watermark.mode !== 'none' ? assets.watermark : null,
          admit: (bitmaps) => {
            warmSignal.throwIfAborted();
            admitRender(args.allocation, captured, assets, undefined, bitmaps, false);
          },
        })
        .finally(() => {
          styleLease.release();
          release();
          assets.borrowers--;
          if (assets.retired) disposeAssets(assets);
        });
    },
    clearFixedCutSides() {
      current?.assets.gpu?.clearFixedCutSides();
    },
    /** Start advisory GL shader compilation on the active GPU device for the current prepared scene. */
    prepareGlTransition(
      prepared: Prepared,
      selection: GlTransitionSelection,
      signal: AbortSignal
    ): boolean {
      if (
        disposed ||
        !leases.has(prepared) ||
        current?.prepared.generation !== prepared.generation ||
        current.assets.retired ||
        !current.assets.gpu ||
        signal.aborted
      )
        return false;
      const warmSignal = AbortSignal.any([signal, current.assets.lifetime.signal]);
      return current.assets.gpu.prepareGlTransition(selection, warmSignal);
    },
    cancelWarmAnnotations(options?: { preserveCutInputs?: boolean }) {
      current?.assets.annotations?.cancelWarm(true, options);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      captionRefresh?.abort();
      captionRefresh = null;
      for (const handle of leases) handle.release();
      preparation?.abort();
      preparation = null;
      clear();
      gpu?.dispose();
      gpu = null;
    },
  };
}
