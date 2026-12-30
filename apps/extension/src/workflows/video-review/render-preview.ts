import { drawStyledLayer } from '../../features/video/composition/draw/layer-mask';
import {
  drawReviewGraphic,
  reviewGraphicsAt,
} from '../../features/video/composition/draw/annotation-graphics';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { hasMagnificationDemand } from '../../features/video/composition/export-enhancement/prepared-source';
import { hasSourceImageFilters } from '../../features/image-filters/contract';
import { compileSourceImageFilters } from '../../features/image-filters/plan';
import { withSourceImageFilterCanvas } from '../../features/video/composition/canvas/source-image-filter';
import type { GlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { createGlTransitionCanvas } from '../../features/video/composition/canvas/gl-transition';
import type { VideoCompositionFrameSource } from '../../features/video/composition/draw/media-source';
import { createReviewPreviewFrameExecution } from '../video/preview-frame-execution';
import type { PreviewPerformanceObserver } from '../video/preview-performance-observation';
import { createReviewFramePreparationScheduler } from '../video/preview-frame-preparation';
import {
  canPresentReviewPlaybackGroup,
  REVIEW_GPU_PROGRAM_PREPARATION_LEAD,
  type ReviewPreviewSceneResourceUses,
  type ReviewPreviewGpuProgramUse,
  type ReviewPreviewStyleMaterialUse,
} from './preview-frame-inputs';
import {
  createPreviewEffectQuality,
  type PreviewEffectPlaybackPressure,
} from './preview-effect-quality';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import { planReviewExportSource } from './export-source-plan';
import {
  reviewGpuGlTransitionAnnotationOverlap,
  createReviewGpuPreview,
  ReviewGpuPreviewOverlapError,
  reviewGpuPreviewConcurrency,
  type ReviewGpuFixedEndpointLease,
  type ReviewGpuPresentedFrame,
  type ReviewGpuPlaybackGroup,
  type ReviewGpuPresentationExecution,
} from './gpu-preview';
import {
  MAX_PREPARED_PREVIEW_SURFACES,
  PreviewRenderResourceError,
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
  captureReviewGraphicsMove,
  createReviewPreviewSceneCapture,
  reviewPreviewSceneKey,
  reviewPreviewPreparationKey,
  activeReviewPreviewScene,
  sameReviewPreviewCameraKey,
  sameReviewPreviewSceneKey,
  sameReviewPreviewSceneSourceFilters,
  sameReviewPreviewZoomRegionScalars,
  type PreviewSceneKey,
  type PreviewScene as Scene,
  type PreviewSceneDimensions as Dimensions,
} from './preview-scene';
import type { QuickEditSourceAppearance } from '../../features/video/review/advanced/source-style';
import { planQuickEditSourceStyleTransitions } from '../../features/video/review/advanced/source-style-transitions';
import {
  hasLocalStyleOnVideoTransitionSides,
  hasReviewPreviewSourceFilters,
  resolveReviewPreviewAppearance,
  resolveReviewPreviewAppearanceForSlice,
  resolveReviewPreviewBackgroundImage,
  resolveReviewPreviewHeaderImage,
  resolveReviewPreviewSceneAtTime,
  reviewWindowFrame,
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
  hasCameraSplitScreenTransform,
  type CameraScreenPanel,
} from '../../features/video/project/camera/split';
import { hasSceneBackgroundMotion } from '../../features/video/project/scene/background-motion';
import {
  drawSceneSpotlights,
  type SceneSpotlightLayer,
} from '../../features/video/composition/draw/spotlight';
import {
  multiplyQuickEditProjections,
  quickEditPlaneProjection,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import { evaluateQuickEditSpotlightsAtTime } from '../../features/video/review/advanced/focus';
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
  computeQuickEditSceneCamera,
  computeQuickEditSceneLayout,
  computeQuickEditSourceWindowTransform,
  computeQuickEditSpatialWindow,
  evaluateQuickEditCameraAtTime,
  type QuickEditRect,
} from '../../features/video/review/advanced/scene';
import { quickEditMotionBlurCameras } from '../../features/video/review/advanced/motion-blur';
import { resolveReviewAssetBytes } from './asset-bytes';
import { createReviewBackgroundPainter } from './scene-background';
import { createReviewExportShadowCache } from './scene-shadow';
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
import {
  drawReviewSceneBackground,
  drawReviewSceneFrame,
  drawReviewExportSharpStage,
} from './scene-frame';
import {
  prepareReviewExportSourceSampling,
  reviewExportSamplingAllocation,
  type ReviewExportSamplingFrame,
} from './export-source-sampling';
import type { ExportEnhancer } from '../../features/video/composition/export-enhancement/enhancer';
import { selectReviewCutTransitionSource } from './cut-transition-frames';
import {
  reviewActiveAnnotationText,
  reviewAnnotationLayers,
} from '../../features/video/composition/draw/annotation-text';
import { drawReviewSceneOverlays } from './render-scene-overlays';
import { drawReviewWebcam } from './render-webcam';
import { drawReviewKeys } from './render-key-animation';
import {
  paintReviewCutTransition,
  paintReviewCutDissolve,
  reviewCutTransitionResultTimes,
  type ReviewCutAnnotationInputs,
  type ReviewFrameSampleDemand,
  type ReviewCutProgramDependency,
  supportsPreparedReviewCutSide,
  supportsSampledReviewCutSide,
  reviewCutTransitionSides,
  paintReviewCutBlackout,
  type ReviewTransitionFrames,
} from './cut-transition-frames';
import { protectPreviewInputs } from './privacy';
import { QuickEditExportUnavailable } from './export-unavailable';
import { prepareReviewCaptions } from './render-captions';
import { prepareReviewTitleFonts, prepareReviewWatermarkFont } from './render-fonts';
import { reviewCaptionReservations } from './caption-reservations';
import {
  createReviewAnnotationRenderer,
  drawReviewAnnotationFrame,
  reviewAnnotationPreparationBytes,
} from './annotation-renderer';
import type { ReviewAnnotationGpuFrameInputs } from './annotation-renderer';

type Size = { width: number; height: number };
type CanvasPublicationOutput = RenderCanvasLease & {
  outputKind: 'canvas2d';
  retainedProviderBytes?: never;
  isRetiredProvider?: never;
};
type PublicationOutput = CanvasPublicationOutput | ReviewGpuPresentedFrame;
type Drawable = Pick<VideoCompositionFrameSource, 'orientation'> & {
  prepare?(signal: AbortSignal): Promise<void>;
  playbackGroup?: ReviewGpuPlaybackGroup;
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
  /** A nearby composition sample with its own lifetime and a borrow of the captured inputs. */
  boundary?: {
    key: object;
    firstUse: number;
    resultTime: number;
    transition?: Frame['transition'];
    signal: AbortSignal;
    retainInputs?(): () => void;
  };
  annotationCutInputs?: ReviewCutAnnotationInputs;
  annotationInputs?: ReviewAnnotationGpuFrameInputs;
  /** Model sample times from the accepted montage, independent of the near raster horizon. */
  annotationModelSamples?: readonly ReviewFrameSampleDemand[];
  /** Programs required by upcoming transitions, independent of their media endpoints. */
  transitionPrograms?: readonly ReviewCutProgramDependency[];
  sceneResources?: ReviewPreviewSceneResourceUses;
  /** Set by the mounted Gallery session during playback. */
  playback?: boolean;
  performanceObserver?: PreviewPerformanceObserver;
  /** Speculative inputs outlive the requesting frame within this playback scope. */
  preparationSignal?: AbortSignal;
  /** Stable scene dependency interest, shared by compatible paused and playing frames. */
  scenePreparationSignal?: AbortSignal;
  /** Max pixels per scalable effect pass, independent of the presentation raster. */
  effectPixelLimit?: number | undefined;
  /** Live clock and ready reserve for advisory working-raster feedback. */
  readEffectPlaybackPressure?(): PreviewEffectPlaybackPressure | undefined;
  /** The presentation owner acquired the frame's intended media through its decoders. */
  hasDecodedInputs?: true;
  /** Allows the selected-quality paused frame to share the local motion material. */
  pausedAtPlaybackQuality?: boolean;
  exportEnhancer?: ExportEnhancer;
  recordingHistory?: ReviewRecordingRenderSource;
  /** The prepared scene already contains the exact current frame's recording facts. */
  recordingHistoryPrepared?: true;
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
    /** A decoded sample token. A requested time or a composite timestamp cannot identify pixels. */
    pausedSampleIdentity?: object | undefined;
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
type PreparedScene = {
  generation: number;
  scene: Scene;
  dimensions: Dimensions;
  graphicsBaseline?: Scene;
};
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
  preparedGpuPrograms?: WeakSet<object>;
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
  exportShadow: ReturnType<typeof createReviewExportShadowCache>;
  spatial: ReturnType<typeof createReviewSpatialRenderer> | undefined;
  spatialQuality: ReturnType<typeof createPreviewEffectQuality>;
  reservations: { release(): void }[];
  graphicsBackdrop?: { baseline: Scene; sample: object; key: string; lease: RenderCanvasLease };
  windowRaster: {
    key: string;
    sample: object | undefined;
    lease: ReturnType<typeof createReviewWindowRaster>;
    view: ReviewWindowRaster;
  } | null;
};

function prepareSceneCameraPlans({ scene, dimensions }: PreparedScene) {
  // Raster composition and canonical exposure use distinct geometry cache entries.
  prepareReviewCameraPlans(scene.zoomRegions, scene);
  prepareReviewCameraPlans(scene.zoomRegions, { ...scene, output: dimensions.backing });
}

type AnnotationTextClips = NonNullable<Scene['annotationEffects']>['lane']['textClips'];

function collectAnnotationTextFonts(clips: AnnotationTextClips): Set<string> | null {
  if (!clips?.length) return null;
  let fonts: Set<string> | null = null;
  for (const clip of clips) {
    const appearance = clip.appearance;
    if (!clip.enabled || !clip.text.trim() || !appearance || appearance.family === 'legacy')
      continue;
    if (!fonts) fonts = new Set();
    fonts.add(`${appearance.family}:${appearance.weight}`);
  }
  return fonts;
}

function hasPreparedAnnotationTextFonts(
  previousClips: AnnotationTextClips,
  nextClips: AnnotationTextClips
): boolean {
  const required = collectAnnotationTextFonts(nextClips);
  if (!required) return true;
  const prepared = collectAnnotationTextFonts(previousClips);
  if (!prepared) return false;
  for (const key of required) {
    if (!prepared.has(key)) return false;
  }
  return true;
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

function offerGpuProgram(
  dependency: { key: object; firstUse: number },
  assets: Assets,
  scheduler: ReturnType<typeof createReviewFramePreparationScheduler>,
  scope: AbortSignal,
  isCurrent: () => boolean,
  prepare: (signal: AbortSignal) => Promise<boolean> | undefined
) {
  const completed = (assets.preparedGpuPrograms ??= new WeakSet());
  const { key, firstUse } = dependency;
  if (completed.has(key)) return;
  const signal = AbortSignal.any([scope, assets.lifetime.signal]);
  scheduler.offer({
    key,
    scope,
    firstUse,
    signal,
    tryStart() {
      if (!isCurrent() || completed.has(key)) return false;
      return prepare(signal)?.then((ready) => {
        if (ready && !signal.aborted) completed.add(key);
      });
    },
  });
}

function prepareUpcomingTransitionPrograms(
  frame: Frame,
  assets: Assets,
  scheduler: ReturnType<typeof createReviewFramePreparationScheduler>,
  isCurrent: () => boolean
) {
  const { preparationSignal, transitionPrograms } = frame;
  const gpu = assets.gpu;
  if (!preparationSignal || !transitionPrograms?.length || !gpu) return;
  for (const dependency of transitionPrograms)
    offerGpuProgram(dependency, assets, scheduler, preparationSignal, isCurrent, (signal) =>
      gpu.prepareGlTransition(dependency.selection, signal)
    );
}

function prepareDeclaredGpuProgram(
  gpu: NonNullable<Assets['gpu']>,
  dependency: ReviewPreviewGpuProgramUse,
  signal: AbortSignal
) {
  switch (dependency.kind) {
    case 'source-filter':
      return gpu.prepareSourceFilterPrograms(dependency.includeBloom, signal);
    case 'transition':
      return gpu.prepareGlTransition(dependency.selection, signal);
    case 'raster-pipeline':
      return gpu.prepareRasterProgram(dependency.variant, signal);
  }
}

function prepareUpcomingGpuPrograms(
  frame: Frame,
  assets: Assets,
  scheduler: ReturnType<typeof createReviewFramePreparationScheduler>,
  isCurrent: () => boolean
) {
  const { scenePreparationSignal, sceneResources } = frame;
  const gpuPrograms = sceneResources?.gpuPrograms;
  const gpu = assets.gpu;
  if (!scenePreparationSignal || !gpuPrograms?.length || !gpu) return;
  const earliest = frame.resultTime + 2 / (frame.fps ?? 30);
  const latest = frame.resultTime + REVIEW_GPU_PROGRAM_PREPARATION_LEAD;
  for (const dependency of gpuPrograms) {
    // Paused montage pixels arrive prefiltered on a separate device. The publication
    // device first needs the active plane shader on the next playback tick.
    const onResume =
      !frame.playback &&
      dependency.kind === 'source-filter' &&
      dependency.playbackPlane &&
      dependency.firstUse <= frame.resultTime;
    if (!onResume && (dependency.firstUse < earliest || dependency.firstUse > latest)) continue;
    const use = onResume
      ? { key: dependency.key, firstUse: frame.resultTime + 1 / (frame.fps ?? 30) }
      : dependency;
    offerGpuProgram(use, assets, scheduler, scenePreparationSignal, isCurrent, (signal) =>
      prepareDeclaredGpuProgram(gpu, dependency, signal)
    );
  }
}

type StyleSlices = NonNullable<Scene['sourceStyles']>;
type StyleAssetUse = { readonly slice: StyleSlices[number]; readonly firstUse: number };
const styleAssetUses = new WeakMap<StyleSlices, readonly StyleAssetUse[]>();

function planStyleAssetUses(slices: StyleSlices): readonly StyleAssetUse[] {
  const cached = styleAssetUses.get(slices);
  if (cached) return cached;
  const firstUses = new Map<StyleSlices[number], number>();
  for (const window of planQuickEditSourceStyleTransitions(slices)) {
    if (!window.toSlice) continue;
    const firstUse =
      window.transition.type === 'fade-black' ? window.start + window.duration / 2 : window.start;
    firstUses.set(window.toSlice, Math.min(firstUses.get(window.toSlice) ?? Infinity, firstUse));
  }
  const planned = slices.map((slice) => ({ slice, firstUse: firstUses.get(slice) ?? slice.start }));
  planned.sort((a, b) => a.firstUse - b.firstUse);
  styleAssetUses.set(slices, planned);
  return planned;
}

function prepareUpcomingStyleAssets(
  prepared: PreparedScene,
  assets: Assets,
  resultTime: number,
  scheduler: ReturnType<typeof createReviewFramePreparationScheduler>,
  execution: ReturnType<typeof createReviewPreviewFrameExecution>,
  isCurrent: () => boolean,
  interest: AbortSignal | undefined,
  declared: readonly ReviewPreviewStyleMaterialUse[] | undefined
) {
  const warm = assets.styleAssetPreparation;
  const gpu = assets.gpu;
  if (!warm || assets.retired || !gpu?.prepareStyleArtwork) return;
  const { scene, dimensions } = prepared;
  const slices = scene.sourceStyles;
  if (!slices?.length) return;
  const pending = (slice: StyleSlices[number] | undefined, firstUse: number) =>
    slice && firstUse > resultTime && firstUse <= resultTime + 1.25 && !warm.attempted.has(slice);
  const declaredNext = declared?.find(({ sliceIndex, firstUse }) =>
    pending(slices[sliceIndex], firstUse)
  );
  const upcoming = declared
    ? declaredNext && { slice: slices[declaredNext.sliceIndex]!, firstUse: declaredNext.firstUse }
    : planStyleAssetUses(slices).find(({ slice, firstUse }) => pending(slice, firstUse));
  if (!upcoming) return;
  const { slice: next, firstUse } = upcoming;
  const scope = interest ?? assets;
  const signal = interest
    ? AbortSignal.any([interest, assets.lifetime.signal])
    : assets.lifetime.signal;
  const demands = collectReviewPreviewStyleAssetDemands({
    scene,
    dimensions,
    samples: [{ scene, resultTime: next.start, slice: next }],
    hasBaseBackground: assets.background !== null,
    hasBaseHeader: assets.header !== null,
    includeStyleTransitions: false,
  });
  const needsArtwork = !!resolveQuickEditShadow(
    resolveReviewPreviewAppearanceForSlice(scene, next).background
  );
  const releaseAssets = () => {
    assets.borrowers--;
    if (assets.retired) disposeAssets(assets);
  };
  const prepare = async () => {
    try {
      signal.throwIfAborted();
      const lease = await assets.styleAssets.acquire(demands, signal);
      lease.release();
      if (!needsArtwork || signal.aborted || !isCurrent()) return;
      assets.borrowers++;
      scheduler.offer({
        key: {},
        scope,
        firstUse,
        signal,
        rendersPixels: true,
        tryStart(admit) {
          if (!isCurrent()) return false;
          if (admit && !admit()) return;
          const release = execution.tryAcquireSharedPreparation();
          if (!release) return;
          return gpu
            .prepareStyleArtwork({ scene, dimensions, resultTime: next.start, signal })
            .finally(release);
        },
        release() {
          if (signal.aborted) warm.attempted.delete(next);
          releaseAssets();
        },
      });
    } finally {
      warm.pending = false;
      if (signal.aborted) warm.attempted.delete(next);
    }
  };
  assets.borrowers++;
  scheduler.offer({
    key: next,
    scope,
    firstUse,
    signal,
    tryStart() {
      if (!isCurrent()) return false;
      if (warm.pending) return;
      warm.attempted.add(next);
      warm.pending = true;
      return prepare();
    },
    release: releaseAssets,
  });
}

function releaseGraphicsBackdrop(assets: Assets) {
  assets.graphicsBackdrop?.lease.release();
  delete assets.graphicsBackdrop;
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
  releaseGraphicsBackdrop(assets);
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
  assets.exportShadow?.dispose();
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
    ? reviewWindowFrame(
        resolveReviewPreviewSceneForAppearance(scene, overrideAppearance),
        frame.resultTime
      )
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
  annotationWarmExecutor: Parameters<
    typeof createReviewAnnotationRenderer
  >[1]['createWarmExecutor'],
  scheduler: ReturnType<typeof createReviewFramePreparationScheduler>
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
  const pendingFont = prepareReviewWatermarkFont(scene.watermark, signal);
  if (pendingFont) await pendingFont;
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
  await prepareReviewTitleFonts(scene.annotationEffects?.lane.textClips, signal);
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
      scheduler,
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
    scene.annotationEffects?.lane.shapeClips?.some((clip) => clip.privacy) ||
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
    frame.source.orientation,
    frame.source.backing,
    headerKey,
    backing,
    layout.videoRect,
    layout.visibleVideoRect,
    layout.windowRect,
  ]);
  const sample = frame.source.pausedSampleIdentity;
  if (assets.windowRaster?.key === key && assets.windowRaster.sample === sample)
    return assets.windowRaster.view;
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
  assets.windowRaster = { key, sample, lease, view };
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
  admit: (frame: Frame, bitmaps: readonly Size[], interest?: AbortSignal) => void,
  acquireOutput: PreviewGpuCanvasFactory | undefined,
  requireExclusiveDraw: () => Promise<void>,
  annotationOverlap: ReturnType<typeof reviewGpuGlTransitionAnnotationOverlap>,
  fixedCutSide: ReviewGpuFixedEndpointLease | undefined,
  execution: ReviewGpuPresentationExecution | undefined
): Promise<{
  output: PublicationOutput;
  geometry?: ReviewPresentedGeometry;
  renderer: PreviewRendererStatus;
  prepareBoundary?(
    signal: AbortSignal,
    acquireExecution: () => (() => void) | undefined,
    releaseInputs: () => void
  ): Promise<void> | undefined;
}> {
  signal.throwIfAborted();
  const historyScenes = new Map<string, Promise<Scene>>();
  const readHistoryScene = (resultTime: number, sourceTime: number): Promise<Scene> => {
    if (!frame.recordingHistory && !frame.recordedCursorAt) return Promise.resolve(prepared.scene);
    if (
      frame.recordingHistoryPrepared &&
      resultTime === frame.resultTime &&
      sourceTime === frame.sourceTime
    )
      return Promise.resolve(prepared.scene);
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
    const stack =
      acquireOutput &&
      frame.playback &&
      !frame.exportEnhancer &&
      canPresentReviewPlaybackGroup(scene, !!frame.transition)
        ? frame.source.playbackGroup
        : undefined;
    const gpu = assets.gpu;
    const raw = gpu ? (stack?.primary ?? frame.source.videoFrame?.()) : undefined;
    const videoDissolveRaster =
      acquireOutput && assets.preparedScene
        ? reviewGpuVideoDissolveRaster(scene, frame)
        : undefined;
    if (
      raw &&
      (frame.transition?.blend.plan.scope !== 'video' || videoDissolveRaster) &&
      gpu &&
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
                : gpuStyleTransition.toSlice,
              frame.resultTime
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
        ...(acquireOutput && !frame.playback && !frame.transition && !frame.exportEnhancer
          ? {
              pausedSampleIdentity: frame.source.pausedSampleIdentity,
              ...(!frame.recordingHistory && !frame.recordedCursorAt && prepared.graphicsBaseline
                ? { graphicsBaseline: prepared.graphicsBaseline }
                : {}),
            }
          : {}),
        ...(stack ? { playbackGroup: stack } : {}),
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
        ...(frame.annotationInputs ? { annotationInputs: frame.annotationInputs } : {}),
        watermark: scene.watermark && scene.watermark.mode !== 'none' ? assets.watermark : null,
        fps: frame.fps ?? 30,
        ...(frame.camera ? { camera: frame.camera } : {}),
        ...(frame.cameraTransform ? { cameraOverride: frame.cameraTransform } : {}),
        ...(frame.transition ? { transition: frame.transition } : {}),
        ...(frame.annotationCutInputs ? { annotationCutInputs: frame.annotationCutInputs } : {}),
        ...(frame.annotationModelSamples
          ? { annotationModelSamples: frame.annotationModelSamples }
          : {}),
        ...(frame.preparationSignal ? { preparationSignal: frame.preparationSignal } : {}),
        ...(frame.scenePreparationSignal
          ? { scenePreparationSignal: frame.scenePreparationSignal }
          : {}),
        ...(frame.performanceObserver ? { performanceObserver: frame.performanceObserver } : {}),
        ...(videoDissolveRaster ? { videoDissolveRaster } : {}),
        ...(fixedCutSide ? { fixedCutSide } : {}),
        ...(annotationOverlap ? { annotationOverlap } : {}),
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
        const renderGpu = (mode: ReviewGpuPresentationExecution | undefined) =>
          gpu.renderPresentation({
            ...input,
            acquireOutput,
            playback: frame.playback === true,
            ...(assets.preparedScene &&
            frame.transition &&
            frame.playback &&
            !frame.recordingHistory &&
            !frame.exportEnhancer &&
            !prepared.scene.annotationEffects?.lane.shapeClips?.some((clip) => clip.privacy) &&
            (frame.recordedCursorAt ||
              !supportsPreparedReviewCutSide(frame.transition.blend.plan, prepared.scene))
              ? { reusableFixedScene: prepared.scene }
              : {}),
            effectPixelLimit: frame.effectPixelLimit,
            ...(frame.readEffectPlaybackPressure
              ? {
                  readEffectPlaybackPressure: frame.readEffectPlaybackPressure,
                  effectQualityScene: prepared.scene,
                }
              : {}),
            pausedAtPlaybackQuality: frame.pausedAtPlaybackQuality === true,
            ...(mode ? { execution: mode } : {}),
          });
        let output: Awaited<ReturnType<typeof renderGpu>>;
        try {
          output = await renderGpu(execution);
        } catch (error) {
          if (execution !== 'parallel' || !(error instanceof ReviewGpuPreviewOverlapError))
            throw error;
          await requireExclusiveDraw();
          frame.beforePresentationDraw?.();
          output = await renderGpu('capture-ahead');
        }
        if (output) {
          const boundary = frame.boundary;
          return {
            output,
            geometry,
            renderer: { backend: 'gpu' },
            ...(boundary
              ? {
                  prepareBoundary(
                    interest: AbortSignal,
                    acquireExecution: () => (() => void) | undefined,
                    releaseInputs: () => void
                  ) {
                    interest.throwIfAborted();
                    const lease = borrowBoundaryStyleAssets(prepared, scene, assets, boundary);
                    if (!lease) return;
                    const releaseExecution = acquireExecution();
                    if (!releaseExecution) {
                      lease.release();
                      return;
                    }
                    const prepare = async () => {
                      let receipt: Awaited<ReturnType<typeof gpu.prepareBoundaryPipelines>>;
                      try {
                        const style = !boundary.transition
                          ? resolveReviewPreviewStyleTransitionAtTime(scene, boundary.resultTime)
                          : null;
                        const futureScene =
                          style?.transition.type === 'fade-black'
                            ? resolveReviewPreviewSceneForSlice(
                                scene,
                                style.beforeMidpoint ? style.fromSlice : style.toSlice,
                                boundary.resultTime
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
                          annotationInputs: _annotationInputs,
                          ...source
                        } = input;
                        receipt = await gpu.prepareBoundaryPipelines({
                          ...source,
                          styleResources: lease.resources,
                          geometry: future,
                          signal: interest,
                          admit: (bitmaps) => admit(frame, bitmaps, interest),
                          ...(boundary.transition ? { transition: boundary.transition } : {}),
                        });
                      } finally {
                        try {
                          lease.release();
                        } finally {
                          try {
                            releaseExecution();
                          } finally {
                            releaseInputs();
                          }
                        }
                      }
                      await receipt?.completion;
                    };
                    return prepare();
                  },
                }
              : {}),
          };
        }
      } else {
        const output = canvasOutput();
        const rendered = await gpu.render({ ...input, context: output.context });
        if (rendered) return { output, geometry, renderer: { backend: 'gpu' } };
      }
    }
    await frame.annotationInputs?.release();
    await requireExclusiveDraw();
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

/** Legacy spatial output keeps the selected raster and authored projection; only its body pass scales. */
function selectLegacySpatialQuality(assets: Assets, frame: Frame, output: Size) {
  if (
    !assets.spatial ||
    !frame.playback ||
    frame.exportEnhancer ||
    frame.transition ||
    !frame.effectPixelLimit ||
    !frame.preparationSignal ||
    !frame.readEffectPlaybackPressure
  )
    return undefined;
  const ticket = assets.spatialQuality.select({
    scene: assets,
    scope: assets.spatial,
    signal: frame.preparationSignal,
    resultTime: frame.resultTime,
    fps: frame.fps ?? 30,
    basePixels: frame.effectPixelLimit,
    displayPixels: output.width * output.height,
  });
  const scale = Math.min(1, Math.sqrt(ticket.pixelLimit / (output.width * output.height)));
  return {
    workingOutput: {
      width: Math.max(1, Math.floor(output.width * scale)),
      height: Math.max(1, Math.floor(output.height * scale)),
    },
    observe(durationMs: number) {
      const pressure = frame.readEffectPlaybackPressure?.();
      if (pressure) ticket.observe(durationMs, pressure);
    },
  };
}

type SplitBackgroundSample = {
  request: ReturnType<typeof sceneRequest>;
  scene: Scene;
  currentTime: number;
};

function sameSplitBackground(a: SplitBackgroundSample, b: SplitBackgroundSample): boolean {
  if (
    a.request.appearance.background !== b.request.appearance.background &&
    JSON.stringify(a.request.background) !== JSON.stringify(b.request.background)
  )
    return false;
  if (
    a.request.background.enabled &&
    a.request.background.zoomBehavior === 'follow-video' &&
    (a.request.layout.videoTransform.x !== b.request.layout.videoTransform.x ||
      a.request.layout.videoTransform.y !== b.request.layout.videoTransform.y ||
      a.request.layout.videoTransform.width !== b.request.layout.videoTransform.width ||
      a.request.layout.videoTransform.height !== b.request.layout.videoTransform.height)
  )
    return false;
  if (
    a.currentTime !== b.currentTime &&
    a.request.background.enabled &&
    a.request.background.type !== 'solid' &&
    hasSceneBackgroundMotion(a.request.background.motion)
  )
    return false;
  return true;
}

function intersectRect(a: QuickEditRect, b: QuickEditRect): QuickEditRect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

function projectSplitSpotlights(args: {
  scene: Scene;
  request: ReturnType<typeof sceneRequest>;
  canvas: { width: number; height: number };
  splitScreen: CameraScreenPanel;
  resultTime: number;
  exportSpotlightFrames?: ReviewExportSamplingFrame['plan']['spotlightFrames'] | undefined;
}): SceneSpotlightLayer[] {
  const { scene, request, canvas, splitScreen, resultTime, exportSpotlightFrames } = args;
  const frames =
    exportSpotlightFrames ??
    evaluateQuickEditSpotlightsAtTime({
      regions: scene.zoomRegions,
      time: resultTime,
      output: canvas,
      video: computeQuickEditSourceWindowTransform(request.layout),
      scale: request.sceneScale * request.camera.scale,
    });
  if (!frames.length) return [];
  const { layout, background } = request;
  const motion = computeQuickEditSceneCamera(layout, background);
  const spotlightWindow = computeQuickEditSpatialWindow(layout, background);
  const baseClipRect = layout.spatial ? spotlightWindow : motion.windowClip;
  const baseClipRadius = background.enabled
    ? background.layout.cornerRadius *
      (layout.spatial ? spotlightWindow.width / layout.windowRect.width : motion.scale)
    : 0;
  const uniformAffine = !layout.spatial && splitScreen.width === splitScreen.height;
  const paneClip = splitScreen.clip
    ? {
        x: splitScreen.clip.x * canvas.width,
        y: splitScreen.clip.y * canvas.height,
        width: splitScreen.clip.width * canvas.width,
        height: splitScreen.clip.height * canvas.height,
      }
    : null;
  if (uniformAffine) {
    const scale = splitScreen.width;
    const dx = splitScreen.x * canvas.width;
    const dy = splitScreen.y * canvas.height;
    const mapRect = (rect: QuickEditRect): QuickEditRect => ({
      x: dx + rect.x * scale,
      y: dy + rect.y * scale,
      width: rect.width * scale,
      height: rect.height * scale,
    });
    const mappedClip = mapRect(baseClipRect);
    const clipRect = paneClip ? intersectRect(mappedClip, paneClip) : mappedClip;
    const clipRadius = Math.min(baseClipRadius * scale, clipRect.width / 2, clipRect.height / 2);
    return frames.map((frame) => ({
      ...frame,
      opening: mapRect(frame.opening),
      radius: frame.radius * scale,
      ...(frame.protectionOpening ? { protectionOpening: mapRect(frame.protectionOpening) } : {}),
      ...(frame.protectionRadius !== undefined
        ? { protectionRadius: frame.protectionRadius * scale }
        : {}),
      clip: { rect: clipRect, radius: clipRadius },
    }));
  }
  const splitMatrix: QuickEditHomography = [
    splitScreen.width,
    0,
    splitScreen.x * canvas.width,
    0,
    splitScreen.height,
    splitScreen.y * canvas.height,
    0,
    0,
    1,
  ];
  const baseProjection = layout.spatial
    ? quickEditPlaneProjection(spotlightWindow, spotlightWindow, layout.spatial)
    : undefined;
  const projection = baseProjection
    ? multiplyQuickEditProjections(splitMatrix, baseProjection)
    : splitMatrix;
  return frames.map((frame) => ({
    ...frame,
    clip: { rect: baseClipRect, radius: baseClipRadius },
    projection,
  }));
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
  const splitTransformsScreen = hasCameraSplitScreenTransform(splitScreen);
  const videoOnly = frame.transition?.blend.plan.scope === 'video';
  const deferStyleViewportAnnotations = styleTransition !== null;
  const transformMain = !videoOnly && frame.transition?.blend.plan.type === 'gl';
  const lane = scene.annotationEffects?.lane;
  const annotationSegments = scene.annotationEffects?.segments;
  const nativeGraphics =
    lane?.enabled && (lane.textClips || lane.shapeClips)
      ? reviewGraphicsAt(lane, annotationTextTime, annotationSegments, dimensions.canonical)
      : undefined;
  const hasLiveRegion = nativeGraphics?.some((c) => 'kind' in c && c.frame.sourceX !== undefined);
  const finalAnnotationText =
    !deferStyleViewportAnnotations && transformMain
      ? reviewActiveAnnotationText(
          nativeGraphics ?? [],
          annotationTextTime,
          'viewport',
          annotationSegments
        )
      : [];
  const baseline = prepared.graphicsBaseline;
  const identity = frame.source.pausedSampleIdentity;
  const backdropKey =
    baseline &&
    identity &&
    assets.allocation.graphicsBackdrop &&
    !frame.playback &&
    !frame.transition &&
    !styleTransition &&
    !frame.exportEnhancer &&
    !frame.recordingHistory &&
    !frame.recordedCursorAt &&
    !frame.camera &&
    !splitTransformsScreen
      ? JSON.stringify([
          frame.resultTime,
          frame.sourceTime,
          frame.source.timestamp,
          frame.source.orientation,
          frame.source.backing,
          !!frame.cameraTransform,
          request.camera,
        ])
      : undefined;
  const retained = assets.graphicsBackdrop;
  const reuseBackdrop =
    retained &&
    retained.baseline === baseline &&
    retained.sample === identity &&
    retained.key === backdropKey;
  let geometry: ReviewPresentedGeometry;
  if (reuseBackdrop) context.drawImage(retained.lease.canvas, 0, 0);
  else {
    releaseGraphicsBackdrop(assets);
    await frame.source.prepare?.(signal);
  }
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
      if (layer.kind !== 'package') {
        drawStyledLayer(
          context,
          resources,
          layer.clip.layerStyle,
          layer.matte,
          dimensions.canonical,
          canvas,
          (paint) =>
            drawReviewGraphic(
              paint,
              layer.clip,
              annotationTextTime,
              dimensions.canonical,
              canvas,
              annotationSegments
            ),
          'kind' in layer.clip ? layer.clip : undefined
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
        for (const entry of bitmap.entries)
          drawStyledLayer(
            context,
            resources,
            entry.instance.layerStyle,
            layer.matte,
            dimensions.canonical,
            canvas,
            (paint) => drawReviewAnnotationFrame(paint, entry, target)
          );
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
    const drawBackgroundForSample = (
      target: CanvasRenderingContext2D,
      bgSample: SplitBackgroundSample
    ) => {
      drawReviewSceneBackground(target, {
        canvas,
        layout: bgSample.request.layout,
        background: bgSample.request.background,
        image: resolveReviewPreviewBackgroundImage(
          bgSample.request.appearance,
          bgSample.scene,
          styleResources,
          assets.background
        ),
        backgroundCacheContext: output.context,
        backgroundPainter: assets.painter,
        currentTime: bgSample.currentTime,
      });
    };
    let splitBackground: SplitBackgroundSample | undefined;
    let splitBackgroundTransition:
      | {
          from: SplitBackgroundSample;
          to: SplitBackgroundSample;
          progress: number;
          glSelection?: GlTransitionSelection | undefined;
        }
      | undefined;
    let deferredSpotlightFrames: ReviewExportSamplingFrame['plan']['spotlightFrames'] | undefined;
    if (
      splitTransformsScreen &&
      !assets.painter.retainedCacheSize &&
      request.background.enabled &&
      request.background.type !== 'solid' &&
      ((request.background.layout.blur ?? 0) > 0 ||
        hasSceneBackgroundMotion(request.background.motion))
    ) {
      drawBackgroundForSample(context, { request, scene, currentTime: frame.resultTime });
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
        exportShadow: assets.exportShadow,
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
        !!nativeGraphics?.some((clip) => (clip.attachment ?? 'viewport') === 'viewport') &&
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
        const spatialQuality =
          request.layout.spatial && !styleTransition
            ? selectLegacySpatialQuality(assets, frame, canvas)
            : undefined;
        const overlayRegions =
          splitTransformsScreen && scene.zoomRegions.some((region) => region.spotlight)
            ? scene.zoomRegions.map(({ spotlight: _spotlight, ...region }) => region)
            : scene.zoomRegions;
        const overlayExportSampling =
          enhanced && splitTransformsScreen
            ? { ...enhanced, plan: { ...enhanced.plan, spotlightFrames: [] } }
            : enhanced;
        if (splitTransformsScreen && enhanced)
          deferredSpotlightFrames = enhanced.plan.spotlightFrames;
        const sceneArgs: Parameters<typeof drawReviewSceneFrame>[1] = {
          ...drawScene,
          ...(splitTransformsScreen ? { planeOnly: true } : {}),
          ...(enhanced ? { sample: enhanced.original } : {}),
          ...(enhanced
            ? { layout: enhanced.plan.layout, exportSampling: { frame: enhanced } }
            : {}),
          spatialRenderer: assets.spatial,
          spatialWorkingOutput: spatialQuality?.workingOutput,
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
                  Boolean(
                    frame.transition ||
                    isTwoSideStyleTransition ||
                    (prepared.graphicsBaseline && !frame.source.pausedSampleIdentity)
                  )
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
              regions: overlayRegions,
              globalResultTime: frame.resultTime,
              cameraScale: request.camera.scale,
              sourceWidth: scene.source.width,
              clicks: scene.clicks,
              windowRaster,
              ...(overlayExportSampling
                ? {
                    exportSampling: overlayExportSampling,
                    sharpPaint: (
                      target: CanvasRenderingContext2D,
                      lens: ReviewExportSamplingFrame['plan']['lenses'][number]
                    ) => drawReviewExportSharpStage(target, sceneArgs, enhanced!, lens),
                  }
                : {}),
              ...(annotations ? { annotationFrames: annotations.entries } : {}),
              ...(nativeGraphics
                ? {
                    annotationText: {
                      clips: nativeGraphics,
                      live: hasLiveRegion
                        ? {
                            sample,
                            width: scene.source.width,
                            height: scene.source.height,
                            time: frame.resultTime,
                            resources,
                            crop: request.layout.sourceCrop,
                            filters: effectiveSourceFilters,
                          }
                        : undefined,
                      viewport: dimensions.canonical,
                      content: scene.source,
                      resultTime: annotationTextTime,
                      includeViewport:
                        !backdropKey &&
                        !deferStyleViewportAnnotations &&
                        !streamViewport &&
                        !transformMain,
                      ...(annotationSegments ? { segments: annotationSegments } : {}),
                    },
                  }
                : {}),
            }),
        };
        const started = spatialQuality && performance.now();
        if (splitTransformsScreen) context.clearRect(0, 0, canvas.width, canvas.height);
        drawReviewSceneFrame(context, sceneArgs);
        if (spatialQuality && started !== undefined)
          spatialQuality.observe(performance.now() - started);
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
          clips: transformMain ? [] : (nativeGraphics ?? []),
          density,
          fps,
          annotationScope,
        });
      }
      return {
        geometry: reviewPresentedGeometry(
          resolvedScene,
          dimensions,
          frame.resultTime,
          request.camera
        ),
        backgroundSample: {
          request,
          scene,
          currentTime: frame.resultTime,
        } satisfies SplitBackgroundSample,
      };
    };
    const paintJoin = async (
      surface: RenderCanvasLease,
      drawEndpoint: Parameters<typeof paintReviewCutDissolve>[3],
      plan: { type: 'gl'; selection: GlTransitionSelection } | { type: 'dissolve' | 'fade-black' },
      progress: number
    ) => {
      if (plan.type !== 'gl') {
        await paintReviewCutDissolve(
          context,
          surface,
          progress,
          drawEndpoint,
          canvas,
          splitTransformsScreen
        );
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
    if (reuseBackdrop) {
      geometry = reviewPresentedGeometry(
        request.resolvedScene,
        dimensions,
        frame.resultTime,
        request.camera
      );
    } else if (
      !videoOnly &&
      frame.transition &&
      frame.transition.blend.plan.type !== 'fade-black'
    ) {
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
      const sideSamples: [SplitBackgroundSample | undefined, SplitBackgroundSample | undefined] = [
        undefined,
        undefined,
      ];
      transition = resources.canvas('preview-transition-source', dimensions.backing);
      const drawEndpoint = async (
        target: CanvasRenderingContext2D,
        surface: HTMLCanvasElement,
        side: 0 | 1
      ) => {
        const endpoint = sides[side];
        const drawn = await draw(
          target,
          surface,
          { ...frame, resultTime: endpoint.resultTime, sourceTime: endpoint.sample.timestamp },
          { draw: endpoint.sample.draw.bind(endpoint.sample) }
        );
        sideSamples[side] = drawn.backgroundSample;
      };
      await paintJoin(transition, drawEndpoint, blend.plan, blend.incoming);
      if (splitTransformsScreen && sideSamples[0] && sideSamples[1]) {
        splitBackgroundTransition = {
          from: sideSamples[0],
          to: sideSamples[1],
          progress: blend.incoming,
          ...(blend.plan.type === 'gl' ? { glSelection: blend.plan.selection } : {}),
        };
      }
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
      const sideSamples: [SplitBackgroundSample | undefined, SplitBackgroundSample | undefined] = [
        undefined,
        undefined,
      ];
      transition = resources.canvas('preview-transition-source', dimensions.backing);
      const drawEndpoint = async (
        target: CanvasRenderingContext2D,
        surface: HTMLCanvasElement,
        side: 0 | 1
      ) => {
        const drawn = await draw(target, surface, frame, sample, false, sideAppearances[side]);
        sideSamples[side] = drawn.backgroundSample;
      };
      await paintJoin(
        transition,
        drawEndpoint,
        styleTransition.transition,
        styleTransition.progress
      );
      if (splitTransformsScreen && sideSamples[0] && sideSamples[1]) {
        splitBackgroundTransition = {
          from: sideSamples[0],
          to: sideSamples[1],
          progress: styleTransition.progress,
          ...(styleTransition.transition.type === 'gl'
            ? { glSelection: styleTransition.transition.selection }
            : {}),
        };
      }
    } else {
      const drawn = await draw(
        context,
        canvas,
        frame,
        sample,
        preFilterVideoTransition,
        activeFadeAppearance
      );
      geometry = drawn.geometry;
      splitBackground = drawn.backgroundSample;
    }
    signal.throwIfAborted();
    sharedAnnotations?.release();
    sharedAnnotations = undefined;
    sharedAnnotationDensity = undefined;
    transition?.release();
    transition = undefined;
    const paintGraphic = (
      clip: Parameters<typeof drawReviewGraphic>[1],
      matte?: import('../../features/video/composition/draw/layer-mask').Matte
    ) =>
      drawStyledLayer(
        context,
        resources,
        clip.layerStyle,
        matte,
        dimensions.canonical,
        canvas,
        (paint) =>
          drawReviewGraphic(
            paint,
            clip,
            annotationTextTime,
            dimensions.canonical,
            canvas,
            annotationSegments
          ),
        'kind' in clip ? clip : undefined
      );
    const paintGraphics = (clips: Parameters<typeof reviewAnnotationLayers>[1]) => {
      for (const layer of reviewAnnotationLayers(
        [],
        clips,
        annotationTextTime,
        'viewport',
        annotationSegments
      )) {
        if (layer.kind !== 'package') paintGraphic(layer.clip, layer.matte);
      }
    };
    const drawDeferredStyleViewportAnnotations = async () => {
      if (!deferStyleViewportAnnotations || !lane?.enabled) return;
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
        !!nativeGraphics?.some((clip) => (clip.attachment ?? 'viewport') === 'viewport') &&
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
          clips: nativeGraphics ?? [],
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
            nativeGraphics ?? [],
            annotationTextTime,
            'viewport',
            annotationSegments
          );
          for (const layer of layers) {
            if (layer.kind === 'package')
              drawStyledLayer(
                context,
                resources,
                layer.frame.instance.layerStyle,
                layer.matte,
                dimensions.canonical,
                canvas,
                (paint) => drawReviewAnnotationFrame(paint, layer.frame, target)
              );
            else paintGraphic(layer.clip, layer.matte);
          }
        } finally {
          bitmap.release();
        }
      } else {
        paintGraphics(nativeGraphics ?? []);
      }
    };
    const isStyleFadeBlack = styleTransition?.transition.type === 'fade-black';
    if (baseline && identity && backdropKey) {
      // The viewport stack is last in the ordinary scene, before the existing finish passes.
      // Keep all of it out of the clean image so intervening unselected layers keep their order.
      if (!reuseBackdrop && !assets.retired && assets.allocation.graphicsBackdrop) {
        admit(frame, []);
        let lease: RenderCanvasLease | undefined;
        try {
          lease = resources.canvas('graphics-backdrop', dimensions.backing, { alpha: false });
          lease.context.drawImage(canvas, 0, 0);
          assets.graphicsBackdrop = { baseline, sample: identity, key: backdropKey, lease };
        } catch (error) {
          lease?.release();
          if (!(error instanceof PreviewRenderResourceError)) throw error;
        }
      }
      paintGraphics(nativeGraphics ?? []);
    } else if (deferStyleViewportAnnotations && !isStyleFadeBlack) {
      await drawDeferredStyleViewportAnnotations();
    } else if (finalAnnotationText.length) {
      paintGraphics(finalAnnotationText);
    }
    const paintSplitBackground = (target: CanvasRenderingContext2D): void | Promise<void> => {
      if (splitBackgroundTransition) {
        const { from, to, progress, glSelection } = splitBackgroundTransition;
        if (progress <= 0 || sameSplitBackground(from, to)) {
          drawBackgroundForSample(target, from);
        } else if (progress >= 1) {
          drawBackgroundForSample(target, to);
        } else {
          drawBackgroundForSample(target, from);
          const bgScratch = resources.canvas('preview-transition-source', dimensions.backing);
          if (glSelection) {
            return (async () => {
              try {
                drawBackgroundForSample(bgScratch.context, to);
                await previewGlJoin(assets, resources).render({
                  context: target,
                  from: canvas,
                  to: bgScratch.canvas,
                  width: canvas.width,
                  height: canvas.height,
                  selection: glSelection,
                  progress,
                  ratio: dimensions.canonical.width / dimensions.canonical.height,
                  signal,
                });
              } finally {
                bgScratch.release();
              }
            })();
          }
          try {
            drawBackgroundForSample(bgScratch.context, to);
            target.save();
            try {
              target.globalCompositeOperation = 'source-over';
              target.globalAlpha = progress;
              target.drawImage(bgScratch.canvas, 0, 0);
            } finally {
              target.restore();
            }
          } finally {
            bgScratch.release();
          }
        }
      } else if (splitBackground) {
        drawBackgroundForSample(target, splitBackground);
      }
    };
    await paintReviewCameraSplitScreen(
      context,
      canvas,
      dimensions.backing,
      splitScreen,
      resources,
      splitTransformsScreen ? paintSplitBackground : undefined
    );
    if (splitTransformsScreen) {
      const spotlightSource = splitBackground ?? {
        request,
        scene,
        currentTime: frame.resultTime,
      };
      const spotlightLayers = projectSplitSpotlights({
        scene: spotlightSource.scene,
        request: spotlightSource.request,
        canvas,
        splitScreen,
        resultTime: frame.resultTime,
        exportSpotlightFrames: deferredSpotlightFrames,
      });
      if (spotlightLayers.length)
        drawSceneSpotlights(context, canvas, null, spotlightLayers, resources);
    }
    if (isStyleFadeBlack && styleTransition.fadeOpacity > 0) {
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
    if (deferStyleViewportAnnotations && isStyleFadeBlack && lane?.enabled) {
      if (splitTransformsScreen) {
        context.save();
        try {
          if (splitScreen.clip) {
            context.beginPath();
            context.rect(
              splitScreen.clip.x * canvas.width,
              splitScreen.clip.y * canvas.height,
              splitScreen.clip.width * canvas.width,
              splitScreen.clip.height * canvas.height
            );
            context.clip();
          }
          context.translate(splitScreen.x * canvas.width, splitScreen.y * canvas.height);
          context.scale(splitScreen.width, splitScreen.height);
          await drawDeferredStyleViewportAnnotations();
        } finally {
          context.restore();
        }
      } else {
        await drawDeferredStyleViewportAnnotations();
      }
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
      const programs = [];
      for (const side of sampledSides) {
        const filters = resolveReviewPreviewAppearance(
          prepared.scene,
          side.resultTime
        ).sourceFilters;
        if (filters && hasSourceImageFilters(filters)) {
          programs.push(compileSourceImageFilters(filters, prepared.scene.source));
        }
      }
      if (programs.length) {
        base.scene.sourceFilter = {
          raster: glRaster,
          programs,
        };
      } else {
        delete base.scene.sourceFilter;
      }
    }
  }
  const retainedSpatial = assets.spatial?.allocations ?? [];
  const enhancement = frame?.exportEnhancer ?? exportEnhancer;
  if (enhancement && frame && frame.source.timestamp === undefined)
    throw new Error('Export enhancement source timestamp is unavailable.');
  // Both the sampling density and the filter radius belong to one endpoint.
  // Admit each pass with its own time and appearance before taking the peak.
  const candidates: ReturnType<typeof calculatePreviewRenderAllocation>[] = [];
  function addCandidate(
    candidate: PreviewRenderAllocationInput,
    resultTime: number,
    sourceTime: number,
    appearance?: QuickEditSourceAppearance
  ) {
    const target = candidate.scene;
    if (enhancement) {
      const request = sceneRequest(prepared, { ...frame, resultTime }, appearance);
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
          sourceTime,
          passTime: resultTime,
          sourceSize: resolvedScene.source,
        },
        resultTime,
        ...(frame?.cameraTransform ? { camera: frame.cameraTransform } : {}),
      });
      if (target.sourceFilter) {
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
          target.sourceFilter = {
            ...target.sourceFilter,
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
        target.exportWindowRaster = physical.window;
      if (physical.active && (target.spatial || retainedSpatial.length))
        target.spatial = {
          output: prepared.dimensions.backing,
          halfFloat: target.spatial?.halfFloat ?? true,
          plane: physical.plane,
          overlay: physical.overlay,
          retained: retainedSpatial,
        };
    }
    if (retainedSpatial.length) {
      target.spatial = {
        output: prepared.dimensions.backing,
        plane: target.spatial?.plane ?? { width: 1, height: 1 },
        halfFloat: target.spatial?.halfFloat ?? true,
        ...target.spatial,
        retained: retainedSpatial,
      };
    }
    candidates.push(calculatePreviewRenderAllocation(candidate));
  }
  const activeFadeAppearance =
    enhancement && styleTransition?.transition.type === 'fade-black'
      ? resolveReviewPreviewAppearanceForSlice(
          prepared.scene,
          styleTransition.beforeMidpoint ? styleTransition.fromSlice : styleTransition.toSlice
        )
      : undefined;
  addCandidate(base, frame?.resultTime ?? 0, frame?.source.timestamp ?? 0, activeFadeAppearance);
  const addTransitionCandidate = (
    frame: Frame,
    scene: Scene,
    resultTime: number,
    sourceTime: number,
    hasTransitionRaster: boolean,
    appearance?: QuickEditSourceAppearance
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
      ...(input.scene.spatial ? { spatialHalfFloat: input.scene.spatial.halfFloat } : {}),
    });
    addCandidate(
      {
        ...base,
        background: graph.background,
        scene: {
          ...graph.scene,
          ...(hasTransitionRaster ? { transitionRaster: prepared.dimensions.backing } : {}),
          splitRaster,
          ...(annotationBitmaps ? { annotationBitmaps } : {}),
        },
      },
      resultTime,
      sourceTime,
      appearance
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
      const sideScene = resolveReviewPreviewSceneForSlice(
        prepared.scene,
        sideSlice,
        frame.resultTime
      );
      addTransitionCandidate(
        frame,
        sideScene,
        frame.resultTime,
        frame.source.timestamp ?? frame.sourceTime,
        isTwoSide,
        resolveReviewPreviewAppearanceForSlice(prepared.scene, sideSlice)
      );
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
      (assets.exportShadow?.bytes ?? 0) +
      assets.warmBudgetBytes,
    maximumCanvases:
      Math.max(...candidates.map((value) => value.maximumCanvases)) +
      (captionMeasurement ? 1 : 0) +
      (assets.exportShadow ? 1 : 0) +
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
  /** Ordinary frame export only. Direct GPU presentation has its own decoration cache. */
  cacheExportShadow?: boolean;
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
  readPreparationTime?(): number | undefined;
  preparationScheduler?: ReturnType<typeof createReviewFramePreparationScheduler>;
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
  const preparationScheduler =
    args.preparationScheduler ??
    createReviewFramePreparationScheduler(undefined, args.readPreparationTime);
  let gpu: ReturnType<typeof createReviewGpuPreview> | null = null;
  const sessionGpu = () => {
    if (args.renderer === 'legacy' || typeof navigator === 'undefined' || !navigator.gpu)
      return null;
    if (!gpu) {
      const preparedPreview = preparedScene && !args.exportEnhancer;
      const managed = preparedPreview && args.allowBoundaryStaging && args.preparationScheduler;
      const transitions = preparedPreview && (args.allowBoundaryStaging || args.prepareTransitions);
      gpu = createReviewGpuPreview({
        resources: args.resources,
        reserve: (bytes) => args.resources.bytes('preview-gpu', bytes),
        maximumInFlight: args.maximumInFlight ?? 1,
        ...(preparedScene ? { preparedScene: true } : {}),
        ...(managed ? { managedScenePrograms: true } : {}),
        ...(transitions ? { prepareTransitions: true } : {}),
        ...(args.allowBoundaryStaging
          ? {
              maximumPresentationSurfaces: preparedPreview ? MAX_PREPARED_PREVIEW_SURFACES : 5,
              ...(!args.exportEnhancer ? { allowEarlyEffectsWarm: true } : {}),
            }
          : {}),
      });
    }
    return gpu;
  };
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
    const frameStyleTransition =
      current && !frame.transition && Number.isFinite(frame.resultTime)
        ? resolveReviewPreviewStyleTransitionAtTime(current.prepared.scene, frame.resultTime)
        : null;
    const frameStyleBlend =
      frameStyleTransition && frameStyleTransition.transition.type !== 'fade-black'
        ? frameStyleTransition
        : null;
    const ordinaryResultTime =
      !!acquireOutput && !frame.playback && !frame.transition && !frameStyleBlend && !frame.boundary
        ? frame.resultTime
        : undefined;
    const capacity =
      current?.assets.renderer === 'gpu' &&
      reviewGpuPreviewConcurrency(
        current.prepared.scene,
        current.assets.annotations?.maximumInFlight,
        args.allowCameraCaptureOverlap &&
          !!acquireOutput &&
          !frame.exportEnhancer &&
          !args.exportEnhancer,
        ordinaryResultTime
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
    if (acquireOutput && captured.assets.gpu && !frame.exportEnhancer) {
      if (frame.playback)
        prepareUpcomingTransitionPrograms(
          frame,
          captured.assets,
          preparationScheduler,
          () => !disposed && current?.assets === captured.assets
        );
      if (frame.playback || (frame.scenePreparationSignal && frame.sceneResources))
        prepareUpcomingStyleAssets(
          captured.prepared,
          captured.assets,
          frame.resultTime,
          preparationScheduler,
          execution,
          () => !disposed && current === captured,
          frame.scenePreparationSignal ?? frame.preparationSignal,
          frame.sceneResources?.styleMaterials
        );
    }
    const transitionCanOverlap =
      !!queued ||
      ((transitionPlan?.sourceSplit !== undefined || videoDissolve) &&
        !!acquireOutput &&
        frame.playback === true &&
        hasGpuSource);
    const annotationOverlap =
      !!frame.transition &&
      !!captured.assets.annotations &&
      transitionCanOverlap &&
      capacity === 2 &&
      !frame.boundary &&
      hasGpuSource
        ? reviewGpuGlTransitionAnnotationOverlap({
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
            hasDeclaredCutInputs:
              preparedScene && frame.annotationCutInputs?.cut === transitionPlan,
          })
        : undefined;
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
      (!!frameStyleBlend && !styleTransitionCanOverlap) ||
      (!!frame.transition &&
        !fixedCutSide &&
        (!transitionCanOverlap ||
          (!!captured.assets.annotations &&
            !(hasGpuSource && videoDissolve) &&
            !annotationOverlap)));
    captured.assets.borrowers++;
    rendering++;
    let releaseExecution: (() => void) | undefined;
    const requireExclusiveDraw = async () => {
      if (!exclusive) {
        // Return the shared slot before waiting so multiple frames can request exclusive access.
        releaseExecution?.();
        releaseExecution = undefined;
        exclusive = true;
        releaseExecution = await execution.acquire(true, renderingSignal);
      }
      checkCurrent();
    };
    const splitTransformsScreen = hasCameraSplitScreenTransform(
      reviewSplitScreenAt(
        captured.prepared.scene.webcam,
        frame.sourceTime,
        !!frame.camera,
        frame.resultTime
      )
    );
    let output: PublicationOutput | undefined;
    let privacy: Awaited<ReturnType<typeof protectPreviewInputs>>;
    const canvasOutput = (): CanvasPublicationOutput => {
      if (output) {
        if (output.outputKind !== 'canvas2d')
          throw new Error('Preview output context is unavailable.');
        return output;
      }
      // Split composition renders a transparent foreground pass onto this surface before
      // painting the stationary background, so it cannot use an opaque (alpha: false) backing.
      output = {
        ...(splitTransformsScreen
          ? args.resources.canvas('preview-publication', captured.prepared.dimensions.backing)
          : args.resources.canvas('preview-publication', captured.prepared.dimensions.backing, {
              alpha: false,
            })),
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
      if (captured.prepared.scene.annotationEffects?.lane.shapeClips?.some((clip) => clip.privacy))
        privacy = await protectPreviewInputs(
          captured.prepared.scene,
          frame,
          args.resources,
          renderingSignal
        );
      if (privacy) {
        // A speculative boundary owns different media and has no protected inputs yet.
        const { boundary: _boundary, ...currentFrame } = frame;
        frame = {
          ...currentFrame,
          source: privacy.source,
          ...(privacy.transition ? { transition: privacy.transition } : {}),
        };
        checkCurrent();
      }
      const presentation = await drawPreparedFrame(
        captured.prepared,
        captured.assets,
        canvasOutput,
        frame,
        args.resources,
        renderingSignal,
        (endpoint, bitmaps, interest) => {
          interest?.throwIfAborted();
          if (disposed || current !== captured || (!interest && !leases.has(prepared)))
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
        requireExclusiveDraw,
        annotationOverlap,
        fixedCutSide,
        exclusive ? (canQueueInputs ? 'capture-ahead' : undefined) : 'parallel'
      );
      output = presentation.output;
      renderingSignal.throwIfAborted();
      if (disposed || current !== captured || !leases.has(prepared))
        throw new Error('Preview scene is stale.');
      if (acquireOutput)
        preparationScheduler.observe(args.readPreparationTime?.() ?? frame.resultTime);
      if (acquireOutput && !frame.exportEnhancer && presentation.renderer.backend === 'gpu')
        prepareUpcomingGpuPrograms(
          frame,
          captured.assets,
          preparationScheduler,
          () => !disposed && current?.assets === captured.assets
        );
      const prepareBoundary = presentation.prepareBoundary;
      const boundary = frame.boundary;
      if (prepareBoundary && boundary?.retainInputs) {
        const interest = AbortSignal.any([renderingSignal, boundary.signal]);
        if (!interest.aborted) {
          const release = boundary.retainInputs();
          let inputsReleased = false;
          const releaseInputs = () => {
            if (inputsReleased) return;
            inputsReleased = true;
            release();
          };
          captured.assets.borrowers++;
          preparationScheduler.offer({
            key: boundary.key,
            scope: boundary.signal,
            firstUse: boundary.firstUse,
            signal: interest,
            rendersPixels: true,
            tryStart: (admit) => {
              if (admit && !admit()) return;
              return prepareBoundary(interest, execution.tryAcquireExclusive, releaseInputs);
            },
            release() {
              try {
                releaseInputs();
              } finally {
                captured.assets.borrowers--;
                if (captured.assets.retired) disposeAssets(captured.assets);
              }
            },
          });
        }
      }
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
      privacy?.release();
      void frame.annotationInputs?.release();
      fixedCutSide?.release();
      releaseExecution?.();
      preparationScheduler.retry();
      rendering--;
      captured.assets.borrowers--;
      if (captured.assets.retired) disposeAssets(captured.assets);
    }
  };
  return {
    /** Start the accepted frame's exact package inputs before its decoded media is available. */
    prepareFrameInputs(
      prepared: Prepared,
      input: {
        resultTime: number;
        firstUse: number;
        fps: number;
        transition?: NonNullable<Frame['transition']>;
        effectPixelLimit?: number;
        cameraOverride?: QuickEditCameraTransform;
      },
      signal: AbortSignal
    ) {
      const captured = current;
      if (
        disposed ||
        !preparedScene ||
        !captured ||
        !leases.has(prepared) ||
        captured.prepared.generation !== prepared.generation ||
        args.exportEnhancer ||
        signal.aborted ||
        captured.assets.retired
      )
        return;
      const { scene, dimensions } = captured.prepared;
      const annotations = gpuPreviewPackageAnnotations(scene, captured.assets);
      const gpu = captured.assets.gpu;
      if (
        !annotations ||
        !gpu ||
        !supportsReviewGpuAnnotationText(scene, dimensions, captured.assets.maximumInFlight)
      )
        return;
      const plan = input.transition?.blend.plan;
      if (
        plan?.scope === 'video' &&
        (plan.type !== 'dissolve' ||
          !input.transition?.frames.left.toVideoFrame ||
          !input.transition.frames.right.toVideoFrame ||
          hasReviewPreviewSourceFilters(scene))
      )
        return;
      const demands = gpu.planAnnotationInputs({
        scene,
        dimensions,
        resultTime: input.resultTime,
        firstUse: input.firstUse,
        fps: input.fps,
        transition: input.transition?.blend ?? null,
        ...(input.effectPixelLimit !== undefined
          ? { effectPixelLimit: input.effectPixelLimit }
          : {}),
        ...(input.cameraOverride ? { cameraOverride: input.cameraOverride } : {}),
      });
      return annotations.createGpuFrameInputs(
        demands,
        AbortSignal.any([signal, captured.assets.lifetime.signal])
      );
    },
    prepareDevice() {
      if (!disposed && !args.exportEnhancer) return sessionGpu()?.prepareDevice();
      return undefined;
    },
    /** Report capacity from the prepared owner; the first publication initializes it serially. */
    maximumInFlight(scene: Scene, resultTime?: number): 1 | 2 {
      return scene === preparedSource &&
        current?.assets.renderer === 'gpu' &&
        args.maximumInFlight === 2
        ? reviewGpuPreviewConcurrency(
            scene,
            current.assets.annotations?.maximumInFlight,
            args.allowCameraCaptureOverlap && !args.exportEnhancer,
            resultTime !== undefined &&
              Number.isFinite(resultTime) &&
              !resolveReviewPreviewStyleTransitionAtTime(scene, resultTime)
              ? resultTime
              : undefined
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
      if (current?.prepared.graphicsBaseline) {
        releaseGraphicsBackdrop(current.assets);
        delete current.assets.allocation.graphicsBackdrop;
      }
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
        const previousBackground = captured.prepared.scene.background;
        const previousShadow = previousBackground.enabled
          ? previousBackground.layout.shadow
          : undefined;
        const nextShadow = scene.background.enabled ? scene.background.layout.shadow : undefined;
        const shadowChanged =
          previousShadow?.intensity !== nextShadow?.intensity ||
          previousShadow?.color !== nextShadow?.color;
        const sourceFiltersChanged = !sameReviewPreviewSceneSourceFilters(
          captured.prepared.scene,
          scene
        );
        const prepared = {
          generation: ++generation,
          scene: captureScene(scene),
          dimensions: captured.prepared.dimensions,
        };
        const sourceStylesChanged =
          captured.prepared.scene.sourceStyles !== prepared.scene.sourceStyles &&
          (Boolean(captured.prepared.scene.sourceStyles?.length) ||
            Boolean(prepared.scene.sourceStyles?.length));
        const cameraChanged =
          !sameReviewPreviewCameraKey(captured.key, key) ||
          !sameReviewPreviewZoomRegionScalars(
            captured.prepared.scene.zoomRegions,
            prepared.scene.zoomRegions
          );
        const cameraContextChanged =
          prepared.scene.zoomRegions.length !== captured.prepared.scene.zoomRegions.length ||
          prepared.scene.zoomRegions.some(
            (region, index) =>
              region.cursorFocus !== captured.prepared.scene.zoomRegions[index]?.cursorFocus
          );
        if (cameraChanged || cameraContextChanged) {
          prepareSceneCameraPlans(prepared);
        }
        const captionsEnabled = Boolean(prepared.scene.captions?.settings?.enabled);
        const captionsNeedRefresh = captionsEnabled && (!captured.assets.captions || cameraChanged);
        const fontsNeedRefresh = !hasPreparedAnnotationTextFonts(
          captured.prepared.scene.annotationEffects?.lane.textClips,
          prepared.scene.annotationEffects?.lane.textClips
        );
        if (!captionsNeedRefresh && !fontsNeedRefresh) {
          signal.throwIfAborted();
          if (disposed || current !== captured) throw new Error('Preview scene is stale.');
          if (sourceStylesChanged) {
            retainStyleAssetsForScene(captured.assets, prepared.scene, prepared.dimensions);
          }
          if (shadowChanged || sourceFiltersChanged || sourceStylesChanged || cameraChanged) {
            admitRender(
              args.allocation,
              prepared,
              captured.assets,
              undefined,
              undefined,
              false,
              args.exportEnhancer
            );
          }
          current = { ...captured, prepared, key, revision };
          preparedSource = sourceScene;
          return lease(prepared, current.assets, signal);
        }
        const controller = new AbortController();
        captionRefresh = controller;
        const abort = () => controller.abort(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        try {
          const refresh = captionsNeedRefresh
            ? prepareRetainedSceneCaptions(
                prepared,
                captured.assets,
                args.resources,
                args.allocation,
                controller.signal
              )
            : null;
          const [captions] = await Promise.all([
            refresh ?? captured.assets.captions,
            fontsNeedRefresh
              ? prepareReviewTitleFonts(
                  prepared.scene.annotationEffects?.lane.textClips,
                  controller.signal
                )
              : undefined,
          ]);
          controller.signal.throwIfAborted();
          if (disposed || current !== captured) throw new Error('Preview scene is stale.');
          if (sourceStylesChanged) {
            retainStyleAssetsForScene(captured.assets, prepared.scene, prepared.dimensions);
          }
          if (
            refresh ||
            shadowChanged ||
            sourceFiltersChanged ||
            sourceStylesChanged ||
            cameraChanged
          )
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
      const device = sessionGpu();
      const assets: Assets = {
        borrowers: 0,
        retired: false,
        closed: false,
        lifetime: new AbortController(),
        maximumInFlight: args.maximumInFlight ?? 1,
        warmBudgetBytes:
          device &&
          args.annotationWarmExecutor &&
          prepared.scene.annotationEffects?.lane.enabled &&
          prepared.scene.annotationEffects.lane.instances.some((instance) => instance.enabled)
            ? EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes + 4
            : 0,
        preparedScene,
        renderer: args.renderer ?? 'gpu',
        onContextLost: args.onContextLost,
        gpu: device,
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
        exportShadow:
          args.cacheExportShadow && args.allocation
            ? createReviewExportShadowCache(
                args.resources,
                prepared.dimensions.backing,
                prepared.scene.background
              )
            : undefined,
        spatial: undefined,
        spatialQuality: createPreviewEffectQuality(),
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
          args.annotationWarmExecutor,
          preparationScheduler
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
    /** A gesture owns one isolated baseline. Each pose has a distinct publication generation. */
    prepareGraphicsMove(
      baseline: Scene,
      scene: Scene,
      dimensions: Dimensions,
      signal: AbortSignal
    ): Prepared | null {
      signal.throwIfAborted();
      if (
        disposed ||
        !current ||
        preparedSource !== baseline ||
        current.assets.retired ||
        args.exportEnhancer ||
        current.prepared.dimensions.canonical.width !== dimensions.canonical.width ||
        current.prepared.dimensions.canonical.height !== dimensions.canonical.height ||
        current.prepared.dimensions.backing.width !== dimensions.backing.width ||
        current.prepared.dimensions.backing.height !== dimensions.backing.height
      )
        return null;
      const graphicsBaseline = current.prepared.graphicsBaseline ?? current.prepared.scene;
      const moved = captureReviewGraphicsMove(baseline, graphicsBaseline, scene);
      if (!moved) return null;
      const prepared = {
        ...current.prepared,
        generation: ++generation,
        graphicsBaseline,
        scene: moved,
      };
      const { assets } = current;
      const { backing } = prepared.dimensions;
      const lane = moved.annotationEffects!.lane;
      assets.annotations?.setGeometryPreview?.(null);
      if (
        !assets.gpu &&
        !lane.instances.length &&
        !lane.textClips?.some((clip) => clip.attachment === 'content') &&
        backing.width * backing.height * 4 <= EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes
      )
        assets.allocation.graphicsBackdrop = backing;
      current = {
        ...current,
        prepared,
        key: { ...current.key, context: `graphics-move:${generation}` },
        revision: undefined,
      };
      return lease(prepared, assets, signal);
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
        current.prepared.graphicsBaseline ||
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
    /** A decoder's announced future consumer can share the scene's device program queue. */
    offerSceneProgram(
      revision: object,
      dependency: ReviewPreviewGpuProgramUse,
      signal: AbortSignal
    ) {
      const captured = current;
      const gpu = captured?.assets.gpu;
      if (
        disposed ||
        !preparedScene ||
        !args.allowBoundaryStaging ||
        args.exportEnhancer ||
        !captured ||
        captured.revision !== revision ||
        captured.assets.retired ||
        !gpu
      )
        return;
      offerGpuProgram(
        dependency,
        captured.assets,
        preparationScheduler,
        signal,
        () => !disposed && current?.assets === captured.assets,
        (interest) => prepareDeclaredGpuProgram(gpu, dependency, interest)
      );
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
    /** Residency of an exact future dependency is independent of eligibility for a live frame. */
    hasPreparedCutDependency(revision: object, key: object): boolean {
      return (
        !disposed &&
        current?.revision === revision &&
        !current.assets.retired &&
        current.assets.gpu?.hasFixedCutDependency(key) === true
      );
    },
    /** Prepare fixed material for the accepted scene when a shared execution slot is free. */
    prepareFixedCutSide(
      revision: object,
      transition: NonNullable<Frame['transition']>,
      fps: number,
      signal: AbortSignal,
      demand?: {
        admit?: () => boolean;
        key?: object;
        resultTime: number;
        effectPixelLimit?: number | undefined;
        recordedCursorAt?: Frame['recordedCursorAt'];
      }
    ): Promise<boolean> | undefined {
      if (
        disposed ||
        !args.allowBoundaryStaging ||
        args.exportEnhancer ||
        signal.aborted ||
        current?.revision !== revision
      )
        return;
      const { prepared: captured, assets } = current;
      const { scene, dimensions } = captured;
      const { gpu } = assets;
      const annotations = gpuPreviewPackageAnnotations(scene, assets);
      // A prepared GL side has no per-sample protection. A protected draw owns both inputs.
      if (scene.annotationEffects?.lane.shapeClips?.some((clip) => clip.privacy)) return;
      const full =
        supportsPreparedReviewCutSide(transition.blend.plan, scene) && !demand?.recordedCursorAt;
      const sampled = !full && !!demand && supportsSampledReviewCutSide(transition.blend.plan);
      if (
        assets.retired ||
        !gpu ||
        reviewGpuPreviewConcurrency(scene, annotations?.maximumInFlight) !== 2 ||
        (!full && !sampled) ||
        !supportsReviewGpuAnnotationText(scene, dimensions, assets.maximumInFlight)
      )
        return;
      const admitted = () => {
        try {
          return !demand?.admit || demand.admit();
        } catch {
          return false;
        }
      };
      if (!admitted()) return;
      const styleLease = borrowFixedCutStyleAssets(captured, assets, transition);
      if (!styleLease) return;
      const warmSignal = AbortSignal.any([signal, assets.lifetime.signal]);
      const immediate = execution.tryAcquireSharedPreparation();
      const reserved =
        !immediate && demand?.admit
          ? execution.reserveSharedPreparation(admitted, warmSignal)
          : undefined;
      if (!immediate && !reserved) {
        styleLease.release();
        return;
      }
      assets.borrowers++;
      const prepare = async (release: (() => void) | undefined) => {
        if (!release) return false;
        try {
          if (warmSignal.aborted || current?.revision !== revision || assets.retired || !admitted())
            return false;
          const sample = transition.blend.beforeSeam
            ? transition.frames.right
            : transition.frames.left;
          const cursor = demand?.recordedCursorAt
            ? await demand.recordedCursorAt(sample.timestamp, warmSignal)
            : undefined;
          warmSignal.throwIfAborted();
          if (!admitted() || (demand?.recordedCursorAt && !cursor)) return false;
          return await gpu.prepareFixedCutSide({
            scene: cursor ? { ...scene, recordedCursor: cursor } : scene,
            ...(demand?.key ? { fixedPreparationKey: demand.key } : {}),
            ...(sampled && demand
              ? {
                  reusableFixedScene: scene,
                  fixedPreparation: {
                    resultTime: demand.resultTime,
                    effectPixelLimit: demand.effectPixelLimit,
                  },
                }
              : {}),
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
          });
        } finally {
          release();
        }
      };
      const work = immediate ? prepare(immediate) : reserved!.then(prepare);
      return work.finally(() => {
        styleLease.release();
        preparationScheduler.retry();
        assets.borrowers--;
        if (assets.retired) disposeAssets(assets);
      });
    },
    clearFixedCutSides() {
      current?.assets.gpu?.clearFixedCutSides();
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
