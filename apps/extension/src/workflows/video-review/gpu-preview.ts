import { reviewGraphicsAt } from '../../features/video/composition/draw/annotation-graphics';
import type {
  GpuPreviewPresentationMode,
  GpuPreviewPresentationStep,
  GpuPreviewRasterProgram,
} from '../../features/video/composition/canvas/gpu-preview-types';
import type {
  PreviewGlTransitionFixedSide,
  PreviewGpuDeviceTiming,
  PreviewGpuFenceState,
  PreviewPerformanceObserver,
  PreviewPerformanceOutcome,
} from '../video/preview-performance-observation';
import { createSceneSpotlightMaterialOwner } from '../../features/video/composition/draw/spotlight-material';
import {
  glTransitionUniforms,
  type GlTransitionSelection,
} from '../../features/video/project/transition/gl-catalog';
import { createPreparedSourceBudget } from '../../features/video/composition/export-enhancement/prepared-source';
import type { ExportEnhancer } from '../../features/video/composition/export-enhancement/enhancer';
import { prepareReviewExportSourceSampling } from './export-source-sampling';
import { reviewSplitScreenAt } from './camera-split-screen';
import { hasCameraSplitScreenTransform } from '../../features/video/project/camera/split';
import { reviewActiveAnnotationText } from '../../features/video/composition/draw/annotation-text';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import type { VideoCompositionFrameSource } from '../../features/video/composition/draw/media-source';
import {
  reviewGpuAnnotationLayer,
  reviewGpuAnnotationGroup,
  reviewGpuAnnotationDensity,
  planReviewGpuAnnotationInputs,
  reviewGpuStyleAnnotationGeometry,
  reviewGpuStyleAnnotationInstances,
} from './gpu-preview-annotations';
import type { ReviewAnnotationGpuFrameInputs } from './annotation-renderer';
import { prepareEffectRuntimeGpuScene } from '../../features/video/composition/effect-runtime/render/gpu-plan';
import { createRetainedRasterMaterialOwner } from '../../features/video/composition/canvas/retained-raster-material';
import {
  createEffectRuntimeGpuFrameLifetime,
  EFFECT_RUNTIME_RESOURCE_LIMITS,
} from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import {
  PreviewRenderResourceError,
  type MAX_PREPARED_PREVIEW_SURFACES,
  type PreviewGpuCanvasFactory,
  type PreviewGpuCanvasLease,
} from './preview-render-resources';
import {
  buildReviewGpuBackgroundLayer,
  buildReviewGpuScene,
  reviewGpuStaticBackgroundDrift,
  reviewGpuStaticBackgroundWave,
} from './gpu-preview-scene';
import { prepareReviewGpuScene } from './prepared-gpu-scene';
import {
  createPreviewEffectQuality,
  type PreviewEffectPlaybackPressure,
} from './preview-effect-quality';
import type { PreviewRendererStatus } from '../../features/video/preview/preferences';
import {
  reviewGpuArtworkGeometry,
  reviewPresentedGeometry,
  reviewPresentedStageProjection,
  type ReviewPresentedGeometry,
} from './gpu-preview-geometry';
import {
  createGpuPreviewRenderer,
  GpuPreviewDeviceError,
  type GpuPreviewGroup,
  type GpuPreviewLayer,
  type GpuPreviewMaterial,
  type GpuPreviewRenderer,
} from '../../features/video/composition/canvas/gpu-preview';
import type {
  RenderCanvasLease,
  RenderResources,
} from '../../features/video/composition/canvas/render-resources';
import type { QuickEditHomography } from '../../features/video/composition/motion/spatial-geometry';
import { computeQuickEditSceneLayout } from '../../features/video/review/advanced/scene';
import type { QuickEditCameraTransform } from '../../features/video/review/advanced/types';
import { hasSceneBackgroundMotion } from '../../features/video/project/scene/background-motion';
import { hasWindowKeys } from '../../features/video/project/scene/window-motion';
import { resolveQuickEditShadow } from '../../features/video/review/advanced/shadow';
import { drawReviewSceneShadow } from './scene-shadow';
import type { PreviewScene, PreviewSceneDimensions } from './preview-scene';
import {
  hasReviewPreviewSourceFilters,
  resolveReviewPreviewBackgroundImage,
  resolveReviewPreviewHeaderImage,
  reviewWindowOwner,
  resolveReviewPreviewSceneAtTime,
  resolveReviewPreviewSceneForSlice,
  resolveReviewPreviewStyleTransitionAtTime,
  type ReviewPreviewStyleResources,
} from './preview-source-style';
import { reviewCaptionInkBounds, type prepareReviewCaptions } from './render-captions';
import { reviewCaptionsAt } from '../../features/video/review/caption-plan';
import { createReviewBackgroundPainter } from './scene-background';
import {
  createReviewGpuPrimitives,
  reviewGpuCameraMaskRole,
  reviewGpuCameraShadowRole,
  reviewGpuSplitMaskRole,
  reviewGpuFinishLayers,
  reviewGpuSolidFillSource,
  reviewGpuViewportAnnotationLayers,
  type reviewGpuContentLayers,
  type ReviewGpuCamera,
} from './gpu-preview-layers';
import { hasActiveReviewAnnotationEffectAt } from '../../features/video/review/annotation-effects/timing';
import {
  reviewCutTransitionResultTimes,
  reviewCutTransitionSides,
  supportsPreparedReviewCutSide,
  supportsSampledReviewCutSide,
  type ReviewTransitionFrames,
  type ReviewTransitionSample,
  type ReviewCutAnnotationInputs,
  type ReviewFrameSampleDemand,
} from './cut-transition-frames';
import type { reviewCutTransitionAt } from '../../features/video/review/cuts';

export interface ReviewGpuPlaybackGroup {
  primary: VideoFrame;
  group: GpuPreviewGroup;
  mask?: { key: string; paint(ctx: CanvasRenderingContext2D): void };
}

interface ReviewGpuRenderInput {
  scene: PreviewScene;
  dimensions: Dimensions;
  geometry: ReviewPresentedGeometry;
  frame: VideoFrame;
  playbackGroup?: ReviewGpuPlaybackGroup;
  exportEnhancer?: ExportEnhancer | undefined;
  freezeSampleIdentity?: object | undefined;
  pausedSampleIdentity?: object | undefined;
  /** Stable camera and artwork for a gesture. Its graphic layers are rebound on every draw. */
  graphicsBaseline?: PreviewScene;
  sourceSample?: Pick<ReviewTransitionSample, 'timestamp' | 'draw'> | undefined;
  orientation?: VideoCompositionFrameSource['orientation'];
  sourceTime: number;
  context: CanvasRenderingContext2D;
  header: ImageBitmap | null;
  image: ImageBitmap | null;
  styleResources?: ReviewPreviewStyleResources | undefined;
  painter: ReturnType<typeof createReviewBackgroundPainter>;
  captions: Captions | null;
  signal: AbortSignal;
  fps?: number;
  camera?: ReviewGpuCamera;
  annotations?: Parameters<typeof reviewGpuContentLayers>[0]['annotations'];
  annotationInputs?: ReviewAnnotationGpuFrameInputs;
  watermark?: Parameters<typeof reviewGpuFinishLayers>[0]['watermark'];
  admit?(bitmaps: readonly { width: number; height: number }[]): void;
  sceneAt?(resultTime: number, sourceTime: number): Promise<PreviewScene>;
  cameraOverride?: QuickEditCameraTransform;
  annotationOverlap?: ReviewGpuAnnotationOverlap;
  videoDissolveRaster?: { width: number; height: number };
  fixedCutSide?: ReviewGpuFixedEndpointLease;
  /** Immutable authored scene behind per-sample cursor-only views, for exact fixed-side materials. */
  reusableFixedScene?: PreviewScene;
  /** Output clock and raster of the first future consumer, distinct from the fixed side clock. */
  fixedPreparation?: { resultTime: number; effectPixelLimit?: number | undefined };
  /** Exact admitted preparation interest; used only for residency, never frame substitution. */
  fixedPreparationKey?: object;
  annotationCutInputs?: ReviewCutAnnotationInputs;
  annotationModelSamples?: readonly ReviewFrameSampleDemand[];
  performanceObserver?: PreviewPerformanceObserver;
  preparationSignal?: AbortSignal;
  scenePreparationSignal?: AbortSignal;
  transition?: {
    blend: NonNullable<ReturnType<typeof reviewCutTransitionAt>>;
    frames: ReviewTransitionFrames;
    resultOffset?: number;
  };
}
type ReviewGpuSceneInput = Omit<ReviewGpuRenderInput, 'context'> & {
  pausedAtPlaybackQuality?: boolean;
};
export interface ReviewGpuFixedEndpointLease {
  bitmap: ImageBitmap;
  release(): void;
}
type FixedCutRequest = Pick<
  ReviewGpuSceneInput,
  | 'scene'
  | 'dimensions'
  | 'transition'
  | 'fps'
  | 'image'
  | 'header'
  | 'styleResources'
  | 'annotations'
> & { resultTime: number };
type ReviewGpuCutTransition = NonNullable<ReviewGpuSceneInput['transition']>;
type ReviewGpuAnnotationOverlap = 'one-required-batch' | 'borrow-ready-input';
type FixedCutPreparationInput = Omit<
  ReviewGpuSceneInput,
  'transition' | 'frame' | 'geometry' | 'sourceTime' | 'sourceSample' | 'orientation'
> & { transition: ReviewGpuCutTransition };
type PreparationOutput =
  | { kind: 'pipelines'; onSubmitted(completion: Promise<boolean>): void }
  | { kind: 'fixed-cut-side' };
/** The presentation caller holds either exclusive composition with input lookahead or a shared draw slot. */
export type ReviewGpuPresentationExecution = 'capture-ahead' | 'parallel';
export class ReviewGpuPreviewOverlapError extends Error {
  constructor() {
    super('GPU preview overlap is unavailable.');
  }
}
type ReviewGpuPresentationInput = ReviewGpuSceneInput & {
  acquireOutput: PreviewGpuCanvasFactory;
  playback?: boolean;
  effectPixelLimit?: number | undefined;
  readEffectPlaybackPressure?(): PreviewEffectPlaybackPressure | undefined;
  /** Stable prepared scene identity, independent of per-frame history or cursor values. */
  effectQualityScene?: PreviewScene | undefined;
  execution?: ReviewGpuPresentationExecution;
};
type BitmapOutput = { kind: 'bitmap'; context: CanvasRenderingContext2D };
type PresentationOutput = {
  kind: 'presentation';
  acquireOutput: PreviewGpuCanvasFactory;
  playback: boolean;
  effectPixelLimit: number | undefined;
  readEffectPlaybackPressure: (() => PreviewEffectPlaybackPressure | undefined) | undefined;
  effectQualityScene: PreviewScene | undefined;
  execution: ReviewGpuPresentationExecution | undefined;
};

/** Completed pixels retain their backend until publication releases this receipt. */
export interface ReviewGpuPresentedFrame {
  canvas: HTMLCanvasElement;
  release(): void;
  outputKind: 'gpu-surface';
  /** Deferred frames can reuse the matching display canvas at the accepted publication. */
  publishImage?(front?: HTMLCanvasElement): HTMLCanvasElement;
  /** Optional same-frame visible publication receipt for the active diagnostic recorder. */
  beginPublish?(): ((outcome: 'completed' | 'failed') => void) | undefined;
  /** This surface used the retained window draw list. */
  preparedWindow?: true;
  /** A completed primary-source GPU surface can be queued on the edited playback clock. */
  bufferedPlayback?: true;
  /** This composition can retain additional ready surfaces within the playback budget. */
  canStageAdditionalFrames?: true;
  retainedProviderBytes(): number;
  isRetiredProvider(): boolean;
}

const identity: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const decorationRole = 'preview-gpu-decoration';
type Captions = Awaited<ReturnType<typeof prepareReviewCaptions>>;
type Dimensions = PreviewSceneDimensions;

function describeShadowArtwork(
  { background, base, scale, decor }: ReturnType<typeof reviewGpuArtworkGeometry>,
  limit: Dimensions['canonical']
) {
  if (!background.enabled) return null;
  const shadow = resolveQuickEditShadow(background, scale);
  if (!shadow) return null;
  const radius = background.layout.cornerRadius;
  // Keep the entire logical penumbra for spatial moves, within the admitted canvas budget.
  const density = hasWindowKeys(background.motion?.keys)
    ? Math.min(1, limit.width / decor.width, limit.height / decor.height)
    : 1;
  const size =
    density === 1
      ? decor
      : {
          width: Math.max(1, Math.floor(decor.width * density)),
          height: Math.max(1, Math.floor(decor.height * density)),
        };
  return {
    size,
    key: JSON.stringify([shadow, base.windowRect, radius, decor, size.width, size.height]),
    paint(context: CanvasRenderingContext2D) {
      if (density !== 1) context.scale(size.width / decor.width, size.height / decor.height);
      context.translate(-decor.x, -decor.y);
      drawReviewSceneShadow(context, background, base.windowRect, radius, scale, density);
    },
  };
}

type CaptionRaster = { x: number; y: number; width: number; height: number };

function captionRasterBounds(
  resources: RenderResources,
  dimensions: Dimensions,
  cues: ReturnType<typeof reviewCaptionsAt>,
  prepared: boolean
): CaptionRaster {
  const full = { x: 0, y: 0, ...dimensions.backing };
  if (!prepared) return full;
  const probe = resources.canvas('preview-gpu-caption-measure', { width: 1, height: 1 });
  try {
    const ink = reviewCaptionInkBounds(cues, probe.context);
    if (!ink) return full;
    const sx = dimensions.backing.width / dimensions.canonical.width;
    const sy = dimensions.backing.height / dimensions.canonical.height;
    const x = Math.max(0, Math.floor(ink.x * sx) - 2);
    const y = Math.max(0, Math.floor(ink.y * sy) - 2);
    const right = Math.min(full.width, Math.ceil((ink.x + ink.width) * sx) + 2);
    const bottom = Math.min(full.height, Math.ceil((ink.y + ink.height) * sy) + 2);
    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : full;
  } finally {
    probe.release();
  }
}

function hasReachableMagnifyCue(scene: PreviewScene): boolean {
  return scene.clicks.some(
    (cue) =>
      !cue.gesture &&
      cue.settings.effect === 'magnify' &&
      Number.isFinite(cue.start) &&
      Number.isFinite(cue.end) &&
      cue.end > cue.start &&
      Number.isFinite(cue.settings.magnification ?? 1.6) &&
      (cue.settings.magnification ?? 1.6) > 1
  );
}

function hasReachableDepthOfField(scene: PreviewScene): boolean {
  return scene.zoomRegions.some(
    (region) =>
      !region.dormant &&
      ((region.depthOfField?.enabled && region.depthOfField.strength > 0) ||
        region.keys?.some(
          (key) => key.family === '3d' && key.depthOfField?.enabled && key.depthOfField.strength > 0
        ))
  );
}

function hasReachableAreaLens(scene: PreviewScene): boolean {
  return scene.zoomRegions.some(
    (region) =>
      !region.dormant &&
      ((region.spotlight?.effect === 'magnify' && (region.spotlight.magnification ?? 2) > 1) ||
        region.keys?.some((key) => key.family === 'lens' && (key.spotlight.magnification ?? 2) > 1))
  );
}

// 60 FPS live pixel budget (half of 720p): above this area, heavy overlapping effects during a GL
// transition start one step down as an unconfirmed trial and promote back up on fast GPUs.
const HEAVY_GL_SAFE_START_MIN_PIXELS = (1280 * 720) / 2;

function describeGlTransitionQuality(args: {
  scene: PreviewScene;
  transitionPlan: ReviewGpuCutTransition['blend']['plan'] | undefined;
  styleBlend: NonNullable<ReturnType<typeof resolveReviewPreviewStyleTransitionAtTime>> | null;
  resultOffset: number | undefined;
  pixels: number;
}): { workloadKey: string; initialLevel: number } {
  const { scene, transitionPlan, styleBlend, resultOffset, pixels } = args;
  const offset = resultOffset ?? 0;
  const windowStart = transitionPlan
    ? transitionPlan.seam - transitionPlan.before + offset
    : styleBlend!.window.start;
  const windowEnd = transitionPlan
    ? transitionPlan.seam + transitionPlan.after + offset
    : styleBlend!.window.end;
  const transition = transitionPlan ?? styleBlend!.transition;
  const selectionName = transition.type === 'gl' ? transition.selection.name : '';
  const transitionScope = transitionPlan?.scope ?? 'scene';

  let has3d = false;
  let hasDof = false;
  let hasLens = false;
  let hasSpotlight = false;
  let hasBorder = false;
  for (const region of scene.zoomRegions) {
    if (region.dormant || region.end < windowStart || region.start > windowEnd) continue;
    if (region.perspective?.enabled || region.keys?.some((key) => key.family === '3d'))
      has3d = true;
    if (
      (region.depthOfField?.enabled && region.depthOfField.strength > 0) ||
      region.keys?.some(
        (key) => key.family === '3d' && key.depthOfField?.enabled && key.depthOfField.strength > 0
      )
    )
      hasDof = true;
    if (
      (region.spotlight?.effect === 'magnify' && (region.spotlight.magnification ?? 2) > 1) ||
      region.keys?.some((key) => key.family === 'lens' && (key.spotlight.magnification ?? 2) > 1)
    )
      hasLens = true;
    if (
      (region.spotlight && region.spotlight.effect !== 'magnify') ||
      region.keys?.some((key) => key.family === 'spotlight')
    )
      hasSpotlight = true;
    if (region.border || region.keys?.some((key) => key.family === 'border')) hasBorder = true;
  }
  const hasMagnifyCue = scene.clicks.some(
    (cue) =>
      !cue.gesture &&
      cue.settings.effect === 'magnify' &&
      Number.isFinite(cue.start) &&
      Number.isFinite(cue.end) &&
      cue.end > cue.start &&
      cue.end >= windowStart &&
      cue.start <= windowEnd &&
      Number.isFinite(cue.settings.magnification ?? 1.6) &&
      (cue.settings.magnification ?? 1.6) > 1
  );
  const hasSourceFilters = hasReviewPreviewSourceFilters(scene);
  const hasAnnotations = Boolean(
    scene.annotationEffects?.lane.enabled &&
    scene.annotationEffects.lane.instances.some(
      (instance) => instance.enabled && instance.end >= windowStart && instance.start <= windowEnd
    )
  );
  const hasWebcam = Boolean(scene.webcam?.enabled);
  const hasBackgroundMotion =
    hasSceneBackgroundMotion(scene.background.motion) ||
    hasWindowKeys(scene.background.motion?.keys);

  const flags = [
    has3d ? '3d' : '',
    hasDof ? 'dof' : '',
    hasLens ? 'lens' : '',
    hasSpotlight ? 'spot' : '',
    hasBorder ? 'border' : '',
    hasMagnifyCue ? 'mcue' : '',
    hasSourceFilters ? 'flt' : '',
    hasAnnotations ? 'ann' : '',
    hasWebcam ? 'cam' : '',
    hasBackgroundMotion ? 'bgm' : '',
  ]
    .filter(Boolean)
    .join(',');

  const heavyOverlap = has3d || hasDof || hasLens || hasMagnifyCue || hasSourceFilters;
  return {
    workloadKey: `${transitionPlan ? 'cut' : 'style'}:${transitionScope}:${selectionName}:${flags}`,
    initialLevel: heavyOverlap && pixels > HEAVY_GL_SAFE_START_MIN_PIXELS ? 1 : 0,
  };
}

/** Request-owned artwork permits authored camera and overlay motion between pending frames. */
export function reviewGpuPreviewConcurrency(
  scene: PreviewScene,
  annotationMaximumInFlight: 1 | 2 = 1,
  allowCameraCaptureOverlap = false,
  resultTime?: number
): 1 | 2 {
  const plan = scene.outerFadePlan;
  const annotationBlocksOverlap =
    annotationMaximumInFlight !== 2 &&
    (resultTime !== undefined && Number.isFinite(resultTime)
      ? hasActiveReviewAnnotationEffectAt(
          scene.annotationEffects?.lane,
          scene.annotationEffects?.segments ?? [],
          resultTime
        )
      : Boolean(
          scene.annotationEffects?.lane.enabled &&
          scene.annotationEffects.lane.instances.some((instance) => instance.enabled)
        ));
  return (scene.webcam?.enabled && !allowCameraCaptureOverlap) ||
    annotationBlocksOverlap ||
    (plan &&
      (plan.segments.some(
        (segment) => segment.name !== 'main' || segment.content.kind !== 'main'
      ) ||
        (plan.joins?.length ?? 0) > 0))
    ? 1
    : 2;
}

/** Two draws can overlap when each consumes at most one sandbox frame slot. */
export function reviewGpuGlTransitionAnnotationOverlap(args: {
  scene: PreviewScene;
  transition: NonNullable<ReviewGpuRenderInput['transition']>;
  resultTime: number;
  annotationMaximumInFlight?: 1 | 2;
  presentation: boolean;
  playback: boolean;
  exportEnhancer?: boolean;
  camera?: boolean;
  cameraOverride?: boolean;
  recordingHistory?: boolean;
  boundary?: boolean;
  hasDeclaredCutInputs?: boolean;
}): ReviewGpuAnnotationOverlap | undefined {
  if (
    !args.presentation ||
    !args.playback ||
    args.exportEnhancer ||
    args.camera ||
    args.cameraOverride ||
    args.recordingHistory ||
    args.boundary ||
    args.transition.blend.plan.type !== 'gl' ||
    args.transition.blend.plan.scope === 'video' ||
    args.annotationMaximumInFlight !== 2 ||
    reviewGpuPreviewConcurrency(args.scene, args.annotationMaximumInFlight) !== 2
  )
    return;
  const annotations = args.scene.annotationEffects;
  if (!annotations?.lane.enabled) return;
  const times = reviewCutTransitionResultTimes(
    args.transition.blend,
    args.resultTime,
    args.transition.resultOffset
  );
  if (!times) return;
  const activeEndpoints = [...new Set(times)].filter((time) =>
    hasActiveReviewAnnotationEffectAt(annotations.lane, annotations.segments, time)
  ).length;
  if (activeEndpoints <= 1) return 'one-required-batch';
  if (args.hasDeclaredCutInputs) return 'borrow-ready-input';
}

/** One Gallery preview session owns its GPU resources and failure fallback. */
export function createReviewGpuPreview(args: {
  resources: RenderResources;
  reserve(bytes: number): { release(): void };
  maximumInFlight?: 1 | 2;
  maximumPresentationSurfaces?: 5 | typeof MAX_PREPARED_PREVIEW_SURFACES;
  allowEarlyEffectsWarm?: boolean;
  managedScenePrograms?: boolean;
  preparedScene?: boolean;
  prepareTransitions?: boolean;
}) {
  let renderer: GpuPreviewRenderer | null = null;
  let initialization: Promise<GpuPreviewRenderer | null> | null = null;
  let disabled = false;
  let fallbackReason: PreviewRendererStatus['fallback'];
  let disposed = false;
  let active = 0;
  let publicationHolds = 0;
  const failedProviders = new WeakSet<GpuPreviewRenderer>();
  const pendingSubmissions = new WeakMap<GpuPreviewRenderer, number>();
  const warmedEffectsProviders = new WeakSet<GpuPreviewRenderer>();
  const inspectedWarmScenes = new WeakMap<GpuPreviewRenderer, PreviewScene>();
  const effectQuality = createPreviewEffectQuality();
  const scaledEffects = new WeakMap<Dimensions, Map<number, Dimensions>>();
  const effectDimensions = (display: Dimensions, limit: number | undefined): Dimensions => {
    const { width, height } = display.backing;
    if (!limit || !Number.isFinite(limit) || limit < 1 || width * height <= limit) return display;
    let cache = scaledEffects.get(display);
    if (!cache) {
      cache = new Map<number, Dimensions>();
      scaledEffects.set(display, cache);
    }
    const cached = cache.get(limit);
    if (cached) return cached;
    const scale = Math.sqrt(limit / (width * height));
    const dimensions = {
      canonical: display.canonical,
      backing: {
        width: Math.max(1, Math.floor(width * scale)),
        height: Math.max(1, Math.floor(height * scale)),
      },
    };
    // A base input raster and the narrower pass must keep independent stable identities.
    if (cache.size >= 4) {
      const first = cache.keys().next();
      if (!first.done) cache.delete(first.value);
    }
    cache.set(limit, dimensions);
    return dimensions;
  };
  const fixedSampleTokens = new WeakMap<
    ReviewTransitionSample,
    WeakMap<NonNullable<PreviewScene['sourceFilters']>, object>
  >();
  const fixedSampleToken = (
    sample: ReviewTransitionSample,
    filters: NonNullable<PreviewScene['sourceFilters']>
  ) => {
    let byFilters = fixedSampleTokens.get(sample);
    let token = byFilters?.get(filters);
    if (!token) {
      if (!byFilters) {
        byFilters = new WeakMap();
        fixedSampleTokens.set(sample, byFilters);
      }
      token = Object.freeze({});
      byFilters.set(filters, token);
    }
    return token;
  };
  const freezeStyleTokens = new WeakMap<
    object,
    WeakMap<NonNullable<PreviewScene['sourceFilters']>, object>
  >();
  const freezeStyleToken = (
    identity: object,
    filters: NonNullable<PreviewScene['sourceFilters']>
  ) => {
    let byFilters = freezeStyleTokens.get(identity);
    let token = byFilters?.get(filters);
    if (!token) {
      if (!byFilters) {
        byFilters = new WeakMap();
        freezeStyleTokens.set(identity, byFilters);
      }
      token = Object.freeze({});
      byFilters.set(filters, token);
    }
    return token;
  };
  let activeScene: PreviewScene | null = null;
  let activeDimensions: Dimensions | null = null;
  let activePainter: ReturnType<typeof createReviewBackgroundPainter> | null = null;
  let activeHeader: ImageBitmap | null = null;
  let activeImage: ImageBitmap | null = null;
  let activeWatermark: Parameters<typeof reviewGpuFinishLayers>[0]['watermark'] | undefined;
  let activeAnnotations: ReviewGpuSceneInput['annotations'] = undefined;
  let overlapSafe = false;
  let sceneReleased = false;
  let artworkRevision = 0;
  let coverage = createRetainedRasterMaterialOwner<HTMLCanvasElement>();
  const objectMaterials = new Map<
    string,
    {
      bytes: number;
      key: string;
      identity: object;
      owner: ReturnType<typeof createRetainedRasterMaterialOwner<HTMLCanvasElement>>;
    }
  >();
  let objectMaterialBytes = 0;
  const retireObjectMaterial = (role: string) => {
    const entry = objectMaterials.get(role);
    if (!entry) return;
    objectMaterials.delete(role);
    objectMaterialBytes -= entry.bytes;
    entry.owner.dispose();
  };
  let cameraCoverage: {
    key: string;
    owner: ReturnType<typeof createRetainedRasterMaterialOwner<HTMLCanvasElement>>;
  } | null = null;
  let spotlightMaterials = createSceneSpotlightMaterialOwner();
  const lifetime = new AbortController();
  let sceneLifetime = new AbortController();
  let annotationWarmSignal = AbortSignal.any([lifetime.signal, sceneLifetime.signal]);
  type AnnotationSource = NonNullable<ReviewGpuSceneInput['annotations']>;
  type FixedEndpointOutput = {
    scene: PreviewScene;
    dimensions: Dimensions;
    sample: Pick<ReviewTransitionSample, 'timestamp' | 'draw'>;
    resultTime: number;
    fps: number | undefined;
    image: ImageBitmap | null;
    header: ImageBitmap | null;
    annotations: AnnotationSource | undefined;
    cursor: PreviewScene['recordedCursor'];
    demandDriven: boolean;
    prepared: boolean;
    preparationKey?: object;
    omitAnnotationText: boolean;
    raster: Dimensions;
    annotationRaster: Dimensions;
    source: ImageBitmap | GpuPreviewMaterial;
    retain(): { release(): void };
    release(): void;
  };
  let fixedEndpoints:
    | {
        plan: ReviewGpuCutTransition['blend']['plan'];
        offset: number;
        scene: PreviewScene;
        sides: [FixedEndpointOutput?, FixedEndpointOutput?];
        pending: [object?, object?];
      }
    | undefined;
  const clearFixedEndpointOutput = () => {
    const previous = fixedEndpoints;
    fixedEndpoints = undefined;
    previous?.sides.forEach((side) => side?.release());
  };
  const borrowFixedCutSide = (input: FixedCutRequest): ReviewGpuFixedEndpointLease | undefined => {
    const transition = input.transition;
    if (
      !transition ||
      !fixedEndpoints ||
      fixedEndpoints.plan !== transition.blend.plan ||
      fixedEndpoints.offset !== (transition.resultOffset ?? 0)
    )
      return;
    const { blend, frames, resultOffset } = transition;
    const index = blend.beforeSeam ? 1 : 0;
    const retained = fixedEndpoints.sides[index];
    if (
      !retained ||
      retained.scene !== input.scene ||
      retained.dimensions !== input.dimensions ||
      retained.fps !== input.fps ||
      retained.annotations !== (input.annotations ?? undefined) ||
      retained.demandDriven ||
      retained.raster !== input.dimensions ||
      retained.annotationRaster !== input.dimensions
    )
      return;
    const times = reviewCutTransitionResultTimes(blend, input.resultTime, resultOffset);
    const sample = blend.beforeSeam ? frames.right : frames.left;
    if (retained.sample !== sample || retained.resultTime !== times?.[index]) return;
    const side = resolveReviewPreviewSceneAtTime(input.scene, retained.resultTime);
    if (
      retained.image !==
        resolveReviewPreviewBackgroundImage(side, input.scene, input.styleResources, input.image) ||
      retained.header !==
        resolveReviewPreviewHeaderImage(
          input.scene,
          side,
          input.dimensions,
          input.styleResources,
          input.header
        )
    )
      return;
    if ('kind' in retained.source) return;
    return { bitmap: retained.source, ...retained.retain() };
  };
  type WindowRole = 'main' | 'outgoing' | 'incoming';
  type PreparedWindow = {
    scene: PreviewScene;
    dimensions: Dimensions;
    header: ImageBitmap | null;
    program: ReturnType<typeof prepareReviewGpuScene>;
  };
  type Artwork = {
    painter: ReturnType<typeof createReviewBackgroundPainter>;
    background: RenderCanvasLease;
    decoration: RenderCanvasLease | null;
    overlay: { raster: RenderCanvasLease; pixels: CaptionRaster } | null;
    rect: { x: number; y: number; width: number; height: number };
    key: string;
    backgroundRevision: number;
    uniformBackground: boolean;
    windowOwner?: PreviewScene;
    image: ImageBitmap | null;
    captionKey: string;
    captionOwner: Captions | null;
    captionRevision: number;
    windows?: Partial<Record<WindowRole, PreparedWindow>>;
  };
  const slots: { active: boolean; artwork: Artwork | null }[] = Array.from(
    { length: args.maximumInFlight ?? 1 },
    () => ({ active: false, artwork: null })
  );
  const clearSlot = (slot: (typeof slots)[number]) => {
    slot.artwork?.painter.dispose();
    slot.artwork?.background.release();
    slot.artwork?.decoration?.release();
    slot.artwork?.overlay?.raster.release();
    slot.artwork = null;
  };
  const clearCameraCoverage = () => {
    cameraCoverage?.owner.dispose();
    cameraCoverage = null;
  };
  const clear = () => {
    renderer?.clearSharedRasters?.();
    for (const role of objectMaterials.keys()) retireObjectMaterial(role);
    spotlightMaterials.dispose();
    spotlightMaterials = createSceneSpotlightMaterialOwner();
    coverage.dispose();
    coverage = createRetainedRasterMaterialOwner<HTMLCanvasElement>();
    clearCameraCoverage();
    clearFixedEndpointOutput();
    for (const slot of slots) clearSlot(slot);
    sceneReleased = false;
  };
  const disposeRetiredRenderer = () => {
    if (!disposed || active || publicationHolds) return;
    const provider = renderer;
    renderer = null;
    provider?.dispose();
  };
  function initialize(enhancedExport: boolean) {
    initialization ??= createGpuPreviewRenderer({
      reserve: args.reserve,
      ...(args.prepareTransitions ? { prepareTransitions: true } : {}),
      ...(args.preparedScene && args.prepareTransitions && !enhancedExport
        ? { measureGpuWork: true }
        : {}),
      maximumInFlight: args.maximumInFlight ?? 1,
      ...(args.maximumPresentationSurfaces
        ? { maximumPresentationSurfaces: args.maximumPresentationSurfaces }
        : {}),
    }).then((provider) => {
      renderer = provider;
      disposeRetiredRenderer();
      return provider;
    });
    return initialization;
  }
  const canPrepareFixedCutSide = (
    input: Pick<
      ReviewGpuSceneInput,
      | 'scene'
      | 'annotations'
      | 'sceneAt'
      | 'cameraOverride'
      | 'reusableFixedScene'
      | 'fixedPreparation'
    >,
    plan: ReviewCutAnnotationInputs['cut']
  ) =>
    args.preparedScene &&
    !input.sceneAt &&
    !input.cameraOverride &&
    !input.scene.webcam?.enabled &&
    (!input.annotations || input.annotations.maximumInFlight === 2) &&
    reviewGpuPreviewConcurrency(input.scene, input.annotations?.maximumInFlight) === 2 &&
    (supportsPreparedReviewCutSide(plan, input.scene) ||
      (!!input.reusableFixedScene &&
        !!input.fixedPreparation &&
        supportsSampledReviewCutSide(plan)));
  const warmUpcoming = (
    input: ReviewGpuSceneInput,
    provider: GpuPreviewRenderer,
    effectPixelLimit?: number,
    playback = false
  ) => {
    if (!provider.preparePipelines || !input.annotations || input.signal.aborted || disposed)
      return;
    try {
      const cutInputs = input.annotationCutInputs;
      const sampleDimensions =
        cutInputs?.cut.type === 'gl'
          ? effectDimensions(input.dimensions, effectPixelLimit)
          : input.dimensions;
      const densityAt = (time: number, sizing: Dimensions) => {
        const futureScene = resolveReviewPreviewSceneAtTime(input.scene, time);
        const future = reviewPresentedGeometry(futureScene, input.dimensions, time);
        return reviewGpuAnnotationDensity(futureScene.source, sizing, future.layout.videoTransform);
      };
      const cutRasters = [sampleDimensions];
      if (
        cutInputs &&
        sampleDimensions !== input.dimensions &&
        cutInputs.cut.before > 0 &&
        cutInputs.cut.after > 0 &&
        canPrepareFixedCutSide(input, cutInputs.cut)
      )
        cutRasters.unshift(input.dimensions);
      const modelPreparationSignal = input.scenePreparationSignal ?? input.preparationSignal;
      input.annotations.warmUpcomingGpu({
        time: input.geometry.resultTime,
        fps: input.fps ?? 30,
        ...(input.scene.annotationEffects
          ? { instances: input.scene.annotationEffects.lane.instances }
          : {}),
        context: provider,
        inputs: [input.scene, input.dimensions],
        signal: annotationWarmSignal,
        ...(playback ? { playback: true } : {}),
        ...(input.performanceObserver ? { performanceObserver: input.performanceObserver } : {}),
        ...(modelPreparationSignal ? { preparationSignal: modelPreparationSignal } : {}),
        ...(input.annotationModelSamples ? { modelSamples: input.annotationModelSamples } : {}),
        ...(cutInputs
          ? {
              cutInputs: {
                ...cutInputs,
                rasters: cutRasters.map((sizing) => ({
                  identity: sizing,
                  densityAt: (time) => densityAt(time, sizing),
                })),
              },
            }
          : {}),
        densityAt: (time) => densityAt(time, input.dimensions),
        prepare(entry, time) {
          const futureScene = resolveReviewPreviewSceneAtTime(input.scene, time);
          const future = reviewPresentedGeometry(futureScene, input.dimensions, time);
          const base = computeQuickEditSceneLayout({
            ...futureScene,
            output: input.dimensions.canonical,
            camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
          });
          const marker = new OffscreenCanvas(1, 1);
          let reservation: { release(): void } | undefined;
          try {
            reservation = args.resources.bytes('annotation-warm-coverage', 4);
            const full = { x: 0, y: 0, ...input.dimensions.canonical };
            const annotation =
              entry.instance.attachment === 'content'
                ? reviewGpuAnnotationGroup(
                    [entry],
                    base.videoRect,
                    input.dimensions.canonical,
                    future.inverse,
                    { source: marker }
                  )
                : reviewGpuAnnotationLayer(entry, full, entry.source);
            // Real annotations follow scene content. Keep their non-leading group topology without future media.
            return provider.preparePipelines!({
              output: input.dimensions.backing,
              logical: input.dimensions.canonical,
              layers: [
                {
                  source: marker,
                  rect: { x: 0, y: 0, width: 1, height: 1 },
                  inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
                },
                annotation,
              ],
              signal: sceneLifetime.signal,
            });
          } finally {
            marker.width = 0;
            marker.height = 0;
            reservation?.release();
          }
        },
      });
    } catch {
      // Preparation is advisory; foreground publication already succeeded.
    }
  };
  const acquireMaterial: NonNullable<Parameters<typeof createReviewGpuPrimitives>[1]> = (
    role,
    key,
    size,
    paint
  ) => {
    const materialIdentity = typeof key === 'string' ? args.resources : key;
    const materialKey = JSON.stringify([role, typeof key === 'string' ? key : null, size]);
    const allocate = () => {
      const raster = args.resources.canvas(role, size);
      try {
        paint(raster.context);
        return { value: raster.canvas, release: () => raster.release() };
      } catch (error) {
        raster.release();
        throw error;
      }
    };
    let owner = coverage;
    if (
      role.startsWith('preview-gpu-figure:') ||
      role.startsWith('preview-gpu-matte:') ||
      role.startsWith('preview-gpu-region-shadow:') ||
      role.startsWith('preview-gpu-feedback:') ||
      role.startsWith('preview-gpu-border-ink:') ||
      role.startsWith('preview-gpu-annotation-text-material:') ||
      role === 'preview-gpu-watermark' ||
      role === reviewGpuCameraShadowRole ||
      role === reviewGpuSplitMaskRole ||
      role === decorationRole
    ) {
      const bytes = size.width * size.height * 4;
      const retainedRole = role === decorationRole ? `${role}:${materialKey}` : role;
      const previous = objectMaterials.get(retainedRole);
      if (previous?.key === materialKey && previous.identity === materialIdentity) {
        objectMaterials.delete(retainedRole);
        objectMaterials.set(retainedRole, previous);
        owner = previous.owner;
      } else {
        retireObjectMaterial(retainedRole);
        if (bytes > EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes) return allocate();
        if (role === decorationRole) {
          const shadows = [...objectMaterials.keys()].filter((key) => key.startsWith(`${role}:`));
          if (shadows.length >= 2) retireObjectMaterial(shadows[0]!);
        }
        while (
          objectMaterials.size &&
          (objectMaterials.size >= EFFECT_RUNTIME_RESOURCE_LIMITS.maxLiveCanvases ||
            objectMaterialBytes + bytes > EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes)
        )
          retireObjectMaterial(objectMaterials.keys().next().value!);
        owner = createRetainedRasterMaterialOwner<HTMLCanvasElement>();
        const lease = owner.borrow(materialIdentity, materialKey, allocate);
        objectMaterials.set(retainedRole, {
          identity: materialIdentity,
          key: materialKey,
          bytes,
          owner,
        });
        objectMaterialBytes += bytes;
        return lease;
      }
    } else if (role === reviewGpuCameraMaskRole) {
      // Retire changed masks while any submitted draw keeps its original pixels borrowed.
      if (cameraCoverage?.key !== materialKey) {
        clearCameraCoverage();
        cameraCoverage = {
          key: materialKey,
          owner: createRetainedRasterMaterialOwner<HTMLCanvasElement>(),
        };
      }
      owner = cameraCoverage.owner;
    }
    return owner.borrow(materialIdentity, materialKey, allocate);
  };

  function execute(
    input: ReviewGpuSceneInput,
    output: BitmapOutput | PreparationOutput
  ): Promise<boolean>;
  function execute(
    input: ReviewGpuSceneInput,
    output: PresentationOutput
  ): Promise<false | ReviewGpuPresentedFrame>;
  async function execute(
    input: ReviewGpuSceneInput,
    output: BitmapOutput | PresentationOutput | PreparationOutput
  ): Promise<boolean | ReviewGpuPresentedFrame> {
    if (disabled || disposed) return false;
    const { scene, dimensions, geometry } = input;
    const styleTransition = !input.transition
      ? resolveReviewPreviewStyleTransitionAtTime(scene, geometry.resultTime)
      : null;
    const styleBlend =
      styleTransition && styleTransition.transition.type !== 'fade-black' ? styleTransition : null;
    const graphicsWindow =
      output.kind === 'presentation' &&
      !output.playback &&
      !input.transition &&
      !styleTransition &&
      !input.exportEnhancer &&
      input.graphicsBaseline
        ? resolveReviewPreviewSceneAtTime(input.graphicsBaseline, geometry.resultTime)
        : undefined;
    const preparingEndpoint = output.kind === 'fixed-cut-side';
    const liveGpuPlayback =
      preparingEndpoint || (output.kind === 'presentation' && output.playback);
    const transitionPlan = input.transition?.blend.plan;
    const transitionInputDimensions =
      preparingEndpoint && input.reusableFixedScene && input.fixedPreparation
        ? effectDimensions(dimensions, input.fixedPreparation.effectPixelLimit)
        : output.kind === 'presentation' &&
            output.playback &&
            !input.exportEnhancer &&
            (transitionPlan ?? styleBlend?.transition)?.type === 'gl'
          ? effectDimensions(dimensions, output.effectPixelLimit)
          : dimensions;
    const scalableScope = transitionPlan ?? styleBlend?.window;
    const liveSpatialWindow =
      output.kind === 'presentation' &&
      output.playback &&
      args.preparedScene &&
      !input.exportEnhancer &&
      !input.transition &&
      !styleTransition &&
      !input.cameraOverride &&
      !!geometry.layout.spatial;
    const displayPixels = dimensions.backing.width * dimensions.backing.height;
    const glQualityDescriptor =
      output.kind === 'presentation' &&
      output.playback &&
      !input.exportEnhancer &&
      output.effectPixelLimit &&
      output.readEffectPlaybackPressure &&
      input.preparationSignal &&
      scalableScope &&
      (transitionPlan ?? styleBlend?.transition)?.type === 'gl'
        ? describeGlTransitionQuality({
            scene: output.effectQualityScene ?? scene,
            transitionPlan,
            styleBlend,
            resultOffset: input.transition?.resultOffset,
            pixels: Math.min(output.effectPixelLimit, displayPixels),
          })
        : undefined;
    const quality =
      glQualityDescriptor &&
      output.kind === 'presentation' &&
      output.effectPixelLimit &&
      input.preparationSignal &&
      scalableScope
        ? effectQuality.select({
            scene: output.effectQualityScene ?? scene,
            scope: scalableScope,
            workloadKey: glQualityDescriptor.workloadKey,
            initialLevel: glQualityDescriptor.initialLevel,
            resultTime: geometry.resultTime,
            fps: input.fps ?? 30,
            signal: input.preparationSignal,
            basePixels: output.effectPixelLimit,
            displayPixels,
          })
        : undefined;
    const transitionDimensions = quality
      ? effectDimensions(transitionInputDimensions, quality.pixelLimit)
      : transitionInputDimensions;
    const fixedAnnotationTime =
      input.annotationOverlap === 'borrow-ready-input' && input.transition && !input.sceneAt
        ? reviewCutTransitionResultTimes(
            input.transition.blend,
            geometry.resultTime,
            input.transition.resultOffset
          )?.[input.transition.blend.beforeSeam ? 1 : 0]
        : undefined;
    const readyEndpointBatch = (() => {
      if (fixedAnnotationTime === undefined || !input.annotations) return;
      const endpoint = resolveReviewPreviewSceneAtTime(scene, fixedAnnotationTime);
      const pose = reviewPresentedGeometry(endpoint, dimensions, fixedAnnotationTime);
      const density = reviewGpuAnnotationDensity(
        endpoint.source,
        transitionInputDimensions,
        pose.layout.videoTransform
      );
      return input.annotations.borrowReadyCutGpu(
        fixedAnnotationTime,
        density,
        input.fps ?? 30,
        endpoint.annotationEffects?.lane.instances
      );
    })();
    // Caption layout is immutable; each request slot owns its caption canvas and GPU texture.
    const canShareTransition =
      (!input.transition && !styleBlend) ||
      preparingEndpoint ||
      (output.kind === 'presentation' &&
        (!input.annotations ||
          (output.playback &&
            !input.exportEnhancer &&
            (input.videoDissolveRaster ||
              input.fixedCutSide ||
              ((input.annotationOverlap === 'one-required-batch' || !!readyEndpointBatch) &&
                input.transition?.blend.plan.type === 'gl')))));
    const hasSharedInputExecution =
      args.preparedScene === true &&
      output.kind === 'presentation' &&
      output.execution === 'parallel' &&
      !input.transition &&
      !styleBlend &&
      !input.sceneAt;
    const ordinaryNoActiveAnnotations =
      hasSharedInputExecution &&
      !output.playback &&
      !preparingEndpoint &&
      !input.annotationInputs &&
      Number.isFinite(geometry.resultTime) &&
      !hasActiveReviewAnnotationEffectAt(
        scene.annotationEffects?.lane,
        scene.annotationEffects?.segments ?? [],
        geometry.resultTime
      );
    const safe =
      reviewGpuPreviewConcurrency(
        scene,
        input.annotations?.maximumInFlight,
        hasSharedInputExecution,
        ordinaryNoActiveAnnotations ? geometry.resultTime : undefined
      ) === 2 &&
      (!input.camera || hasSharedInputExecution) &&
      canShareTransition &&
      !input.cameraOverride &&
      (!input.annotations ||
        input.annotations.maximumInFlight === 2 ||
        ordinaryNoActiveAnnotations);
    // A cursor-only view may change each tick. Its fixed side still has an exact
    // authored revision, sample, cursor input, text policy and raster.
    const materialScene = input.reusableFixedScene ?? scene;
    const onDemandFixedEndpoint =
      !!input.reusableFixedScene &&
      !!transitionPlan &&
      supportsSampledReviewCutSide(transitionPlan) &&
      !scene.webcam?.enabled &&
      !input.camera &&
      (!input.annotations || input.annotations.maximumInFlight === 2);
    const reuseFixedEndpoint =
      args.preparedScene &&
      liveGpuPlayback &&
      !input.exportEnhancer &&
      (!input.sceneAt || onDemandFixedEndpoint) &&
      !input.cameraOverride &&
      transitionPlan &&
      ((supportsPreparedReviewCutSide(transitionPlan, scene) &&
        (preparingEndpoint ||
          !!input.fixedCutSide ||
          (transitionPlan.type !== 'gl' && !!input.annotations))) ||
        onDemandFixedEndpoint);
    if (preparingEndpoint && !reuseFixedEndpoint) return false;
    if (
      active &&
      (active >= (args.maximumInFlight ?? 1) ||
        sceneReleased ||
        !overlapSafe ||
        !safe ||
        activeScene !== materialScene ||
        activeDimensions !== dimensions ||
        activePainter !== input.painter ||
        activeHeader !== input.header ||
        activeImage !== input.image ||
        activeWatermark !== input.watermark ||
        activeAnnotations !== input.annotations)
    ) {
      readyEndpointBatch?.release();
      throw new ReviewGpuPreviewOverlapError();
    }
    if (!active) {
      activeScene = materialScene;
      activeDimensions = dimensions;
      activePainter = input.painter;
      activeHeader = input.header;
      activeImage = input.image;
      activeWatermark = input.watermark;
      activeAnnotations = input.annotations;
      overlapSafe = safe;
    }
    const slot = slots.find((candidate) => !candidate.active);
    if (!slot) {
      readyEndpointBatch?.release();
      throw new ReviewGpuPreviewOverlapError();
    }
    if (!input.camera || !scene.webcam) clearCameraCoverage();
    const offset = input.transition?.resultOffset ?? 0;
    if (reuseFixedEndpoint && transitionPlan) {
      if (
        fixedEndpoints?.plan !== transitionPlan ||
        fixedEndpoints.offset !== offset ||
        fixedEndpoints.scene !== materialScene
      ) {
        clearFixedEndpointOutput();
        fixedEndpoints = {
          plan: transitionPlan,
          offset,
          scene: materialScene,
          sides: [],
          pending: [],
        };
      }
    } else if (
      output.kind === 'presentation' &&
      fixedEndpoints &&
      (!output.playback ||
        fixedEndpoints.scene !== materialScene ||
        input.transition ||
        geometry.resultTime >=
          fixedEndpoints.plan.seam + fixedEndpoints.plan.after + fixedEndpoints.offset)
    ) {
      clearFixedEndpointOutput();
    }
    const fixedPair = reuseFixedEndpoint ? fixedEndpoints : undefined;
    const fixedSide = input.transition?.blend.beforeSeam ? 1 : 0;
    slot.active = true;
    const sceneSignal = sceneLifetime.signal;
    const signal = AbortSignal.any([input.signal, lifetime.signal, sceneSignal]);
    active++;
    const shareArtwork =
      args.preparedScene === true &&
      !input.exportEnhancer &&
      (output.kind === 'presentation' || preparingEndpoint);
    const useGpuSpotlightCoverage =
      !input.exportEnhancer &&
      (liveGpuPlayback || (args.preparedScene && output.kind === 'pipelines'));
    const primitives = createReviewGpuPrimitives(
      args.resources,
      acquireMaterial,
      useGpuSpotlightCoverage
        ? args.preparedScene
          ? spotlightMaterials.acquireGpuMasks
          : spotlightMaterials.acquireGpuDim
        : spotlightMaterials.acquire
    );
    const ownedFrames: VideoFrame[] = [];
    const endpointOutputs: { release(): void }[] = [];
    const annotationHolds: { release(): void; independent: boolean }[] = [];
    let sharedAnnotationBatch:
      | Awaited<ReturnType<NonNullable<typeof input.annotations>['prepareGpu']>>
      | undefined;
    let acquiredOutput: PreviewGpuCanvasLease | null = null;
    let preparedEffects: Awaited<ReturnType<typeof prepareEffectRuntimeGpuScene>> | undefined;
    let preparedWindow = false;
    const borrowShadow = (
      artwork: ReturnType<typeof reviewGpuArtworkGeometry>,
      transientRole?: string
    ) => {
      const shadow = describeShadowArtwork(artwork, dimensions.canonical);
      if (!shadow) return null;
      if (transientRole)
        return {
          source: primitives.raster(transientRole, shadow.size, shadow.paint),
          revision: undefined,
        };
      return primitives.material(decorationRole, shadow.key, shadow.size, shadow.paint);
    };
    const releaseAnnotations = (start: number) => {
      for (const hold of annotationHolds.splice(start)) hold.release();
    };
    const observe =
      output.kind === 'presentation' && output.playback ? input.performanceObserver : undefined;
    const isGlTransition =
      !preparingEndpoint && (transitionPlan ?? styleBlend?.transition)?.type === 'gl';
    let glFixedSide: PreviewGlTransitionFixedSide = 'no-reuse';
    let finishSetup = observe?.('gpuSetup');
    let finishCompletion: ReturnType<PreviewPerformanceObserver>;
    let gpuFrame: ReturnType<NonNullable<PreviewPerformanceObserver['beginGpuFrame']>> | undefined;
    let gpuFrameFinished = false;
    const finishGpuFrame = (outcome: PreviewPerformanceOutcome) => {
      if (!gpuFrame || gpuFrameFinished) return;
      gpuFrameFinished = true;
      try {
        gpuFrame.finish?.(outcome);
      } catch {
        // Keep the frame outcome independent of the diagnostic receiver.
      }
    };
    let submittedProvider: GpuPreviewRenderer | undefined;
    const releaseSubmittedProvider = () => {
      if (!submittedProvider) return;
      const next = (pendingSubmissions.get(submittedProvider) ?? 1) - 1;
      if (next > 0) pendingSubmissions.set(submittedProvider, next);
      else pendingSubmissions.delete(submittedProvider);
      submittedProvider = undefined;
    };
    let diagnosticOutcome: PreviewPerformanceOutcome = 'discarded';
    try {
      try {
        await initialize(!!input.exportEnhancer);
      } catch (error) {
        if (signal.aborted || !(error instanceof GpuPreviewDeviceError)) throw error;
        diagnosticOutcome = 'failed';
        disabled = true;
        fallbackReason = 'device-failed';
        return false;
      }
      signal.throwIfAborted();
      if (!renderer || disposed) {
        disabled = true;
        fallbackReason = 'unavailable';
        return false;
      }
      if (output.kind === 'presentation' && !renderer.createSurface) {
        fallbackReason = 'unavailable';
        return false;
      }
      const currentScene =
        styleTransition?.transition.type === 'fade-black'
          ? resolveReviewPreviewSceneForSlice(
              scene,
              styleTransition.beforeMidpoint ? styleTransition.fromSlice : styleTransition.toSlice,
              geometry.resultTime
            )
          : resolveReviewPreviewSceneAtTime(scene, geometry.resultTime);
      const currentImage = resolveReviewPreviewBackgroundImage(
        currentScene,
        scene,
        input.styleResources,
        input.image
      );
      const currentHeader = resolveReviewPreviewHeaderImage(
        scene,
        currentScene,
        dimensions,
        input.styleResources,
        input.header
      );
      const {
        scale,
        background,
        base,
        decor: decorRect,
      } = reviewGpuArtworkGeometry(currentScene, dimensions);
      const drift = reviewGpuStaticBackgroundDrift(currentScene.background);
      const wave =
        args.preparedScene &&
        !input.exportEnhancer &&
        (output.kind === 'presentation' || preparingEndpoint || output.kind === 'pipelines')
          ? reviewGpuStaticBackgroundWave(currentScene.background)
          : null;
      const staticMotionPaint = drift || wave;
      const uniformBackground =
        shareArtwork &&
        (!background.enabled ||
          (background.type === 'solid' && background.zoomBehavior !== 'follow-video'));
      const paintDensity = staticMotionPaint
        ? Math.min(1, 2048 / Math.max(dimensions.backing.width, dimensions.backing.height))
        : 1;
      const paintSize = uniformBackground
        ? { width: 1, height: 1 }
        : {
            width: Math.max(1, Math.round(dimensions.backing.width * paintDensity)),
            height: Math.max(1, Math.round(dimensions.backing.height * paintDensity)),
          };
      const owner = reviewWindowOwner(graphicsWindow ?? currentScene);
      const windowOwner =
        shareArtwork && owner !== (graphicsWindow ?? currentScene) ? owner : undefined;
      const key = windowOwner
        ? JSON.stringify([
            dimensions,
            uniformBackground,
            Boolean(wave),
            !!resolveQuickEditShadow(background, scale),
          ])
        : JSON.stringify([
            dimensions,
            background,
            uniformBackground,
            shareArtwork,
            Boolean(wave),
            base.videoRect,
            base.windowRect,
            decorRect,
          ]);
      if (!slot.artwork || slot.artwork.key !== key || slot.artwork.windowOwner !== windowOwner) {
        clearSlot(slot);
        const retained: RenderCanvasLease[] = [];
        try {
          const bg = args.resources.canvas('preview-gpu-background', paintSize);
          retained.push(bg);
          const shadow = shareArtwork
            ? null
            : describeShadowArtwork(
                { background, base, scale, decor: decorRect },
                dimensions.canonical
              );
          const decoration = shadow ? args.resources.canvas(decorationRole, shadow.size) : null;
          if (decoration && shadow) {
            retained.push(decoration);
            shadow.paint(decoration.context);
          }
          slot.artwork = {
            ...(windowOwner ? { windowOwner } : {}),
            painter: createReviewBackgroundPainter(args.resources),
            background: bg,
            decoration,
            overlay: null,
            rect: decorRect,
            key,
            backgroundRevision: 0,
            uniformBackground,
            image: null,
            captionKey: '',
            captionOwner: null,
            captionRevision: 0,
          };
        } catch (error) {
          for (const lease of retained) lease.release();
          throw error;
        }
      }
      const art = slot.artwork;
      const sharedShadow = shareArtwork
        ? borrowShadow({ background, base, scale, decor: decorRect })
        : null;
      if (
        art.backgroundRevision === 0 ||
        art.image !== currentImage ||
        (currentScene.background.enabled &&
          hasSceneBackgroundMotion(currentScene.background.motion) &&
          !staticMotionPaint)
      ) {
        const bgScale = paintSize.width / (currentScene.canvas?.width ?? currentScene.source.width);
        const { motion: _motion, ...basePaint } = currentScene.background;
        const backgroundPaint = staticMotionPaint ? basePaint : currentScene.background;
        const paint = backgroundPaint.enabled
          ? {
              ...backgroundPaint,
              layout: {
                ...backgroundPaint.layout,
                cornerRadius: backgroundPaint.layout.cornerRadius * bgScale,
                blur: (backgroundPaint.layout.blur ?? 0) * bgScale,
              },
            }
          : backgroundPaint;
        art.painter.draw(art.background.context, {
          background: paint,
          image: currentImage,
          ...paintSize,
          currentTime: geometry.resultTime,
        });
        art.image = currentImage;
        art.backgroundRevision = ++artworkRevision;
      }
      const cues = input.captions ? reviewCaptionsAt(input.captions.plan, geometry.resultTime) : [];
      const captionKey = cues.map((cue) => cue.id).join('|');
      const captionSx = dimensions.backing.width / dimensions.canonical.width;
      const captionSy = dimensions.backing.height / dimensions.canonical.height;
      if (
        captionKey &&
        (art.captionOwner !== input.captions ||
          art.captionKey !== captionKey ||
          art.captionRevision === 0)
      ) {
        const pixels = captionRasterBounds(
          args.resources,
          dimensions,
          cues,
          !!args.preparedScene && output.kind === 'presentation' && !input.exportEnhancer
        );
        if (
          art.overlay &&
          (art.overlay.pixels.width !== pixels.width || art.overlay.pixels.height !== pixels.height)
        ) {
          art.overlay.raster.release();
          art.overlay = null;
        }
        const overlay = (art.overlay ??= {
          raster: args.resources.canvas('preview-gpu-captions', pixels),
          pixels,
        });
        overlay.pixels = pixels;
        const ctx = overlay.raster.context;
        ctx.clearRect(0, 0, pixels.width, pixels.height);
        ctx.save();
        try {
          if (pixels.x || pixels.y) ctx.translate(-pixels.x, -pixels.y);
          ctx.scale(captionSx, captionSy);
          input.captions?.draw(ctx, geometry.resultTime);
        } finally {
          ctx.restore();
        }
        art.captionRevision = ++artworkRevision;
      }
      art.captionOwner = input.captions;
      art.captionKey = captionKey;
      const full = { x: 0, y: 0, ...dimensions.canonical };
      const radius = background.enabled ? background.layout.cornerRadius : 0;
      const caption: GpuPreviewLayer | undefined =
        captionKey && art.overlay
          ? {
              source: art.overlay.raster.canvas,
              rect: {
                x: art.overlay.pixels.x / captionSx,
                y: art.overlay.pixels.y / captionSy,
                width: art.overlay.pixels.width / captionSx,
                height: art.overlay.pixels.height / captionSy,
              },
              inverse: identity,
              cache: { key: 'captions', revision: art.captionRevision },
            }
          : undefined;
      const lane = scene.annotationEffects?.lane;
      const annotationSegments = scene.annotationEffects?.segments;
      const deferStyleViewportAnnotations = styleTransition !== null;
      const screen = reviewSplitScreenAt(
        scene.webcam,
        input.sourceTime,
        !!input.camera,
        geometry.resultTime
      );
      const splitScreen = hasCameraSplitScreenTransform(screen);
      const retainCameraArtwork = shareArtwork && output.kind === 'presentation';
      if (retainCameraArtwork && !screen?.clip) retireObjectMaterial(reviewGpuSplitMaskRole);
      const transformMain = input.transition?.blend.plan.type === 'gl';
      const graphicTime =
        preparingEndpoint && input.fixedPreparation
          ? input.fixedPreparation.resultTime
          : geometry.resultTime;
      const finalAnnotationText =
        !deferStyleViewportAnnotations && transformMain && lane?.enabled
          ? reviewActiveAnnotationText(
              reviewGraphicsAt(lane, graphicTime, annotationSegments, dimensions.canonical),
              graphicTime,
              'viewport',
              annotationSegments
            )
          : [];
      const { viewport: styleViewportInstances, content: styleContentInstances } =
        deferStyleViewportAnnotations
          ? reviewGpuStyleAnnotationInstances(scene)
          : { viewport: [], content: [] };
      const stripViewportAnnotationPackages = (target: PreviewScene): PreviewScene => {
        if (!styleViewportInstances.length || !target.annotationEffects) return target;
        return {
          ...target,
          annotationEffects: {
            ...target.annotationEffects,
            lane: {
              ...target.annotationEffects.lane,
              instances: styleContentInstances,
            },
          },
        };
      };
      let deferredStyleViewportEntries: NonNullable<typeof sharedAnnotationBatch>['entries'] = [];
      const frameAnnotations =
        ordinaryNoActiveAnnotations && input.annotations && input.annotations.maximumInFlight !== 2
          ? null
          : input.annotationInputs && input.annotations
            ? { ...input.annotations, prepareGpu: input.annotationInputs.prepareGpu }
            : input.annotations;
      const annotations =
        readyEndpointBatch && frameAnnotations
          ? {
              ...frameAnnotations,
              prepareGpu: (
                ...request: Parameters<NonNullable<typeof input.annotations>['prepareGpu']>
              ) =>
                request[0] === fixedAnnotationTime
                  ? Promise.resolve({ ...readyEndpointBatch, release() {} })
                  : frameAnnotations.prepareGpu(...request),
            }
          : frameAnnotations;
      const unmeasuredAnnotations: ReviewGpuSceneInput['annotations'] =
        (output.kind === 'pipelines' || preparingEndpoint) && annotations
          ? {
              ...annotations,
              prepareGpu: (time, density, fps, prepareSignal, instances) =>
                annotations.prepareGpu(time, density, fps, prepareSignal, instances, {
                  advanceClock: false,
                }),
            }
          : annotations;
      const sceneAnnotations =
        observe && unmeasuredAnnotations && !input.annotationInputs
          ? {
              ...unmeasuredAnnotations,
              async prepareGpu(
                ...request: Parameters<
                  NonNullable<ReviewGpuSceneInput['annotations']>['prepareGpu']
                >
              ) {
                const finish = observe('annotationFrame');
                try {
                  const batch = await unmeasuredAnnotations.prepareGpu(...request);
                  finish?.('completed');
                  return batch;
                } catch (error) {
                  finish?.(signal.aborted ? 'aborted' : 'failed');
                  throw error;
                }
              },
            }
          : unmeasuredAnnotations;
      const sceneInputs = {
        dimensions,
        playback: liveGpuPlayback && !input.exportEnhancer,
        base,
        radius,
        header: currentHeader,
        artwork: {
          background: art.background.canvas,
          decoration: sharedShadow?.source ?? art.decoration?.canvas ?? null,
          rect: windowOwner ? decorRect : art.rect,
          backgroundRevision: art.backgroundRevision,
          uniformBackground: art.uniformBackground,
          retainedDrift: drift !== null,
          ...(wave ? { retainedWaveRaster: dimensions.backing } : {}),
          backgroundSettings: currentScene.background,
          backgroundImage: currentImage,
          decorationRevision: sharedShadow?.revision ?? sharedShadow?.source ?? art,
          sharedDecoration: sharedShadow?.revision !== undefined,
        },
        painter: art.painter,
        image: currentImage,
        resultTime: geometry.resultTime,
        omitAnnotationText: deferStyleViewportAnnotations || finalAnnotationText.length > 0,
        primitives,
        cameraOverride: input.cameraOverride,
        fps: input.fps,
        annotations: sceneAnnotations,
        retainAnnotationBatch(
          batch: Awaited<ReturnType<NonNullable<typeof input.annotations>['prepareGpu']>>
        ) {
          annotationHolds.push({ ...batch.retain(), independent: batch.independent });
        },
        admit: input.admit,
        signal,
      };
      const moving: Pick<ReviewTransitionSample, 'timestamp' | 'draw' | 'toVideoFrame'> = {
        timestamp: input.sourceSample?.timestamp ?? input.frame.timestamp / 1e6,
        draw(context, x, y, width, height) {
          if (!input.sourceSample) throw new Error('Enhanced GPU source pixels are unavailable.');
          input.sourceSample.draw(context, x, y, width, height);
        },
      };
      const samplingBudget = createPreparedSourceBudget();
      const buildScene = async (
        sceneInput: Parameters<typeof buildReviewGpuScene>[0],
        sample: Pick<ReviewTransitionSample, 'timestamp' | 'draw'>,
        role: WindowRole | undefined = input.transition || styleTransition ? undefined : 'main',
        onBackground?: (layer: GpuPreviewLayer) => void
      ) => {
        const current = sceneInput.scene;
        if (role && args.preparedScene && output.kind === 'presentation' && !input.exportEnhancer) {
          const windows = (art.windows ??= {});
          const programOwner = reviewWindowOwner(graphicsWindow ?? current);
          let window = windows[role];
          if (
            window?.scene !== programOwner ||
            window.dimensions !== sceneInput.dimensions ||
            window.header !== sceneInput.header
          ) {
            window = windows[role] = {
              scene: programOwner,
              dimensions: sceneInput.dimensions,
              header: sceneInput.header,
              program: prepareReviewGpuScene(sceneInput),
            };
          }
          const composed = await window.program.bind(sceneInput, !!graphicsWindow);
          if (composed) {
            preparedWindow = true;
            if (sceneInput.omitBackground && onBackground)
              onBackground(window.program.bindBackground(sceneInput));
            return composed;
          }
        }
        const sampling = input.exportEnhancer
          ? await prepareReviewExportSourceSampling({
              enhancer: input.exportEnhancer,
              budget: samplingBudget,
              scene: {
                sourceSize: current.source,
                sourceFilters: current.sourceFilters,
                ...(current.canvas ? { baseCanvas: current.canvas } : {}),
                windowHeader: current.windowHeader,
                background: current.background,
                zoomRegions: current.zoomRegions,
                clickCues: current.clicks,
                sceneScale:
                  dimensions.canonical.width / (current.canvas?.width ?? current.source.width),
              },
              output: dimensions.backing,
              sample,
              sourceTime: sceneInput.sourceTime,
              resultTime: sceneInput.geometry.resultTime,
              signal,
              ...(input.cameraOverride ? { camera: sceneInput.geometry.camera } : {}),
            })
          : null;
        if (sampling) primitives.retain({ release: sampling.dispose });
        if (sceneInput.omitBackground && onBackground)
          onBackground(buildReviewGpuBackgroundLayer(sceneInput));
        return buildReviewGpuScene({
          ...sceneInput,
          sampling,
          directLiveWindow: role === 'main' && liveSpatialWindow === true,
          prepareViewportText:
            args.preparedScene === true && output.kind === 'presentation' && !input.exportEnhancer,
          shareMotionMaterial:
            args.preparedScene === true &&
            output.kind === 'presentation' &&
            (output.playback || input.pausedAtPlaybackQuality === true) &&
            !input.exportEnhancer &&
            !input.transition &&
            !styleTransition,
        });
      };
      const createSharedEndpointAnnotations = (
        allInstances?: readonly ReviewAnnotationEffect[],
        splitViewport = false
      ) => {
        if (!sceneAnnotations) return undefined;
        let sharedAnnotationPlans:
          | ReturnType<NonNullable<typeof sceneAnnotations>['describe']>
          | undefined;
        return {
          ...sceneAnnotations,
          describe(
            time: number,
            density: Parameters<typeof sceneAnnotations.describe>[1],
            fps: number,
            instances?: readonly ReviewAnnotationEffect[]
          ) {
            sharedAnnotationPlans ??= sceneAnnotations.describe(
              time,
              density,
              fps,
              allInstances ?? instances
            );
            return sharedAnnotationPlans;
          },
          async prepareGpu(
            time: number,
            density: Parameters<typeof sceneAnnotations.prepareGpu>[1],
            fps: number,
            prepareSignal: AbortSignal,
            instances?: readonly ReviewAnnotationEffect[]
          ) {
            if (!sharedAnnotationBatch) {
              sharedAnnotationBatch = await sceneAnnotations.prepareGpu(
                time,
                density,
                fps,
                prepareSignal,
                allInstances ?? instances
              );
              if (splitViewport) {
                deferredStyleViewportEntries = sharedAnnotationBatch.entries.filter(
                  (entry) => entry.instance.attachment === 'viewport'
                );
              }
            }
            return {
              ...sharedAnnotationBatch,
              ...(splitViewport
                ? {
                    entries: sharedAnnotationBatch.entries.filter(
                      (entry) => entry.instance.attachment === 'content'
                    ),
                  }
                : {}),
              release() {},
            };
          },
        };
      };
      let dissolveTextLayers: GpuPreviewLayer[] | undefined;
      const currentDissolveText = () => {
        if (
          transitionPlan?.type !== 'dissolve' ||
          !lane?.enabled ||
          (!lane.textClips?.length && !lane.shapeClips?.length)
        )
          return [];
        dissolveTextLayers ??= reviewGpuViewportAnnotationLayers({
          clips: reviewGraphicsAt(
            lane,
            geometry.resultTime,
            annotationSegments,
            dimensions.canonical
          ),
          primitives,
          dimensions,
          time: geometry.resultTime,
          segments: annotationSegments,
          preparedDensity: reviewGpuAnnotationDensity(
            scene.source,
            dimensions,
            geometry.layout.videoTransform
          ).viewport,
        });
        return dissolveTextLayers;
      };
      const fixedEndpointWithCurrentText = (
        bitmap: ImageBitmap | GpuPreviewMaterial
      ): GpuPreviewGroup | ImageBitmap | GpuPreviewMaterial => {
        const layers = currentDissolveText();
        if (!layers.length) return bitmap;
        return {
          kind: 'group',
          output: dimensions.backing,
          logical: dimensions.canonical,
          layers: [
            {
              source: bitmap,
              rect: full,
              inverse: identity,
              cache: { key: 'preview-fixed-cut-endpoint', revision: bitmap },
            },
            ...layers,
          ],
        };
      };
      const buildTransitionEndpoint = async (endpointInput: {
        baseScene: PreviewScene;
        sideScene: PreviewScene;
        pose: ReviewPresentedGeometry;
        frame: VideoFrame;
        sample: Pick<ReviewTransitionSample, 'timestamp' | 'draw'>;
        sourceTime: number;
        orientation: ReviewGpuSceneInput['orientation'];
        annotations: ReviewGpuSceneInput['annotations'];
        windowRole?: WindowRole;
        retainEndpoint?: boolean;
        onBackground?: (layer: GpuPreviewLayer) => void;
        sourceFilterReuseToken?: object | undefined;
        sourceFilterReuseMode?: NonNullable<GpuPreviewLayer['imageFilters']>['reuseMode'];
      }): Promise<GpuPreviewGroup | ImageBitmap | GpuPreviewMaterial> => {
        const sideImage = resolveReviewPreviewBackgroundImage(
          endpointInput.sideScene,
          endpointInput.baseScene,
          input.styleResources,
          input.image
        );
        const sideHeader = resolveReviewPreviewHeaderImage(
          endpointInput.baseScene,
          endpointInput.sideScene,
          dimensions,
          input.styleResources,
          input.header
        );
        const fixedEligible =
          !splitScreen &&
          endpointInput.retainEndpoint &&
          fixedPair &&
          (!input.sceneAt || endpointInput.baseScene !== materialScene);
        const candidateOmitText =
          sceneInputs.omitAnnotationText ||
          (!!fixedEligible && transitionPlan?.type === 'dissolve');
        // Explicitly prepared sides have full-raster inputs; demand-driven sides
        // use the same raster and annotation density as the live graph.
        const candidateRaster =
          fixedEligible && !onDemandFixedEndpoint ? dimensions : transitionDimensions;
        const candidateAnnotationRaster =
          fixedEligible && !onDemandFixedEndpoint ? dimensions : transitionInputDimensions;
        let fixed = fixedEligible
          ? {
              scene: materialScene,
              dimensions,
              sample: endpointInput.sample,
              resultTime: endpointInput.pose.resultTime,
              fps: input.fps,
              image: sideImage,
              header: sideHeader,
              annotations: input.annotations ?? undefined,
              cursor: endpointInput.sideScene.recordedCursor,
              demandDriven: onDemandFixedEndpoint,
              prepared: preparingEndpoint,
              ...(input.fixedPreparationKey ? { preparationKey: input.fixedPreparationKey } : {}),
              omitAnnotationText: candidateOmitText,
              raster: candidateRaster,
              annotationRaster: candidateAnnotationRaster,
            }
          : undefined;
        if (fixed && fixedPair) {
          const previous = fixedPair.sides[fixedSide];
          if (
            previous &&
            previous.scene === fixed.scene &&
            previous.dimensions === fixed.dimensions &&
            previous.sample === fixed.sample &&
            previous.resultTime === fixed.resultTime &&
            previous.fps === fixed.fps &&
            previous.image === fixed.image &&
            previous.header === fixed.header &&
            previous.annotations === fixed.annotations &&
            previous.cursor === fixed.cursor &&
            previous.omitAnnotationText === fixed.omitAnnotationText &&
            previous.raster.backing.width === fixed.raster.backing.width &&
            previous.raster.backing.height === fixed.raster.backing.height &&
            previous.annotationRaster.backing.width === fixed.annotationRaster.backing.width &&
            previous.annotationRaster.backing.height === fixed.annotationRaster.backing.height
          ) {
            if (input.fixedPreparationKey) previous.preparationKey = input.fixedPreparationKey;
            if (observe && isGlTransition && !preparingEndpoint)
              glFixedSide = previous.prepared ? 'prepared-hit' : 'on-demand-reuse';
            primitives.retain(previous.retain());
            return preparingEndpoint
              ? previous.source
              : fixedEndpointWithCurrentText(previous.source);
          }
          if (fixedPair.pending[fixedSide]) {
            // Another draw owns this side's materialization. Use the live graph
            // rather than enqueue a second preraster or hold the ready-frame path.
            fixed = undefined;
          } else {
            delete fixedPair.sides[fixedSide];
            previous?.release();
            const claim = {};
            fixedPair.pending[fixedSide] = claim;
            primitives.retain({
              release() {
                if (fixedPair.pending[fixedSide] === claim) delete fixedPair.pending[fixedSide];
              },
            });
          }
        }
        const retainWithoutViewportText = !!fixed && transitionPlan?.type === 'dissolve';
        const omitAnnotationText = sceneInputs.omitAnnotationText || retainWithoutViewportText;
        const endpointDimensions = fixed?.raster ?? transitionDimensions;
        const annotationRaster = fixed?.annotationRaster ?? transitionInputDimensions;
        const sameAppearance =
          endpointInput.sideScene.background === currentScene.background &&
          endpointInput.sideScene.windowHeader === currentScene.windowHeader &&
          sideImage === currentImage;
        const sideArt = sameAppearance
          ? { base, scale, background, decor: decorRect }
          : reviewGpuArtworkGeometry(endpointInput.sideScene, dimensions);
        const sideRadius = sideArt.background.enabled ? sideArt.background.layout.cornerRadius : 0;
        const sideShadow = sameAppearance
          ? null
          : borrowShadow(sideArt, shareArtwork ? undefined : 'preview-gpu-transition-decoration');
        const sideArtwork = sameAppearance
          ? sceneInputs.artwork
          : {
              ...sceneInputs.artwork,
              decoration: sideShadow?.source ?? null,
              rect: sideArt.decor,
              decorationRevision: sideShadow?.revision ?? sideShadow?.source ?? sideArt.decor,
              sharedDecoration: sideShadow?.revision !== undefined,
            };
        const firstHold = annotationHolds.length;
        const endpoint = await buildScene(
          {
            ...sceneInputs,
            dimensions: endpointDimensions,
            annotationDimensions: annotationRaster,
            base: sideArt.base,
            radius: sideRadius,
            header: sideHeader,
            image: sideImage,
            artwork: sideArtwork,
            source: endpointInput.frame,
            scene: endpointInput.sideScene,
            geometry: endpointInput.pose,
            omitAnnotationText,
            ...(splitScreen ? { omitBackground: true } : {}),
            annotations: endpointInput.annotations,
            sourceTime: endpointInput.sourceTime,
            orientation: endpointInput.orientation,
            ...(endpointInput.sourceFilterReuseToken
              ? {
                  sourceFilterReuseToken: endpointInput.sourceFilterReuseToken,
                  ...(endpointInput.sourceFilterReuseMode
                    ? { sourceFilterReuseMode: endpointInput.sourceFilterReuseMode }
                    : {}),
                }
              : {}),
          },
          endpointInput.sample,
          sameAppearance ? endpointInput.windowRole : undefined,
          endpointInput.onBackground
        );
        const independent = annotationHolds.slice(firstHold).every((hold) => hold.independent);
        if (!fixed && independent) return endpoint;
        let reservation: { release(): void } | undefined;
        let preparedEndpoint: Awaited<ReturnType<typeof prepareEffectRuntimeGpuScene>> | undefined;
        let retained = false;
        try {
          // Retain sampled fixed pixels on the composition device. The existing
          // renderer's allocation accounts for the texture; no bitmap lease is needed.
          const deviceMaterial = fixed?.demandDriven && renderer!.renderMaterial;
          if (!deviceMaterial)
            reservation = args.resources.bytes(
              'preview-gpu-annotation-endpoint',
              endpointDimensions.backing.width * endpointDimensions.backing.height * 4
            );
          if (fixed || input.exportEnhancer)
            preparedEndpoint = await prepareEffectRuntimeGpuScene({
              boundTextures: !!input.exportEnhancer,
              layers: endpoint.layers,
              gpu: renderer!,
              signal,
            });
          const request = {
            output: endpointDimensions.backing,
            logical: dimensions.canonical,
            layers: preparedEndpoint?.layers ?? endpoint.layers,
            signal,
          };
          let source: ImageBitmap | GpuPreviewMaterial;
          let release: () => void;
          if (deviceMaterial) {
            const material = await deviceMaterial(request);
            source = material.source;
            release = () => material.release();
          } else {
            const bitmap = await renderer!.render(request);
            source = bitmap;
            release = () => {
              bitmap.close();
              reservation?.release();
            };
          }
          if (fixed && fixedPair && fixedEndpoints === fixedPair && !signal.aborted) {
            const lease = createEffectRuntimeGpuFrameLifetime(release);
            fixedPair.sides[fixedSide] = {
              ...fixed,
              source,
              retain: lease.retain,
              release: lease.dispose,
            };
            primitives.retain(lease.retain());
          } else endpointOutputs.push({ release });
          retained = true;
          signal.throwIfAborted();
          return retainWithoutViewportText && !preparingEndpoint
            ? fixedEndpointWithCurrentText(source)
            : source;
        } catch (error) {
          if (fixed && independent && error instanceof PreviewRenderResourceError) {
            const text = retainWithoutViewportText ? currentDissolveText() : [];
            return text.length ? { ...endpoint, layers: [...endpoint.layers, ...text] } : endpoint;
          }
          throw error;
        } finally {
          preparedEndpoint?.release();
          if (!retained) reservation?.release();
          // Each endpoint fence ends its raw annotation borrow before the next batch admission.
          if (retained || !independent) releaseAnnotations(firstHold);
        }
      };
      if (preparingEndpoint) {
        if (!input.transition || !input.sourceSample) return false;
        const sample = fixedSide ? input.transition.frames.right : input.transition.frames.left;
        const bitmap = await buildTransitionEndpoint({
          baseScene: scene,
          sideScene: currentScene,
          pose: geometry,
          frame: input.frame,
          sample,
          sourceTime: sample.timestamp,
          orientation: input.orientation,
          annotations: sceneAnnotations,
          retainEndpoint: true,
        });
        return fixedEndpoints === fixedPair && fixedPair?.sides[fixedSide]?.source === bitmap;
      }
      let main: GpuPreviewGroup;
      let stationaryBackground: GpuPreviewLayer | undefined;
      let splitSpotlight: Parameters<typeof reviewGpuFinishLayers>[0]['spotlight'];
      let styleFade: GpuPreviewLayer | undefined;
      if (input.transition && input.videoDissolveRaster) {
        const { blend, frames, resultOffset } = input.transition;
        const rect = { x: 0, y: 0, ...scene.source };
        const black = primitives.raster(
          'preview-gpu-dissolve-black',
          { width: 1, height: 1 },
          (context) => {
            context.fillStyle = '#000000';
            context.fillRect(0, 0, 1, 1);
          }
        );
        const clampSourceEdges = ['left', 'top', 'right', 'bottom'] as const;
        const layers: GpuPreviewLayer[] = [
          { source: black, rect, inverse: identity, clampSourceEdges },
        ];
        const sides = reviewCutTransitionSides(
          blend,
          frames,
          moving,
          geometry.resultTime,
          resultOffset
        );
        for (const [index, { sample }] of sides.entries()) {
          const native = sample === moving ? input.frame : sample.toVideoFrame?.();
          if (!native) throw new Error('Dissolve source pixels are unavailable.');
          if (native !== input.frame) ownedFrames.push(native);
          const orientation =
            sample === moving
              ? input.orientation
              : { rotation: sample.rotation ?? 0, flip: sample.flip ?? false };
          layers.push({
            source: native,
            rect,
            inverse: identity,
            clampSourceEdges,
            opacity: index === 0 ? 1 : blend.incoming,
            ...(orientation ? { orientation } : {}),
          });
        }
        main = await buildScene(
          {
            ...sceneInputs,
            ...(splitScreen ? { omitBackground: true, omitSpotlights: true } : {}),
            scene: currentScene,
            geometry,
            sourceTime: input.sourceTime,
            source: {
              kind: 'group',
              output: input.videoDissolveRaster,
              logical: scene.source,
              layers,
            },
          },
          moving,
          undefined,
          splitScreen
            ? (layer) => {
                stationaryBackground = layer;
              }
            : undefined
        );
        if (splitScreen) {
          splitSpotlight = {
            scene: currentScene,
            dimensions,
            geometry,
            projection: reviewPresentedStageProjection(geometry, dimensions.canonical),
          };
        }
      } else if (input.transition && input.transition.blend.plan.type !== 'fade-black') {
        const transition = input.transition.blend;
        if (
          transition.plan.type === 'gl' &&
          !glTransitionUniforms(
            transition.plan.selection,
            transition.incoming,
            dimensions.canonical.width / dimensions.canonical.height
          )
        )
          throw new Error('GL transition settings are unavailable.');
        const sides = reviewCutTransitionSides(
          input.transition.blend,
          input.transition.frames,
          moving,
          geometry.resultTime,
          input.transition.resultOffset
        );
        // Identical result clocks and scene geometry sample the same annotation pixels on both sides.
        // The render owns this batch until both endpoint graphs finish borrowing it.
        const endpointAnnotations =
          sceneAnnotations && !input.sceneAt && sides[0].resultTime === sides[1].resultTime
            ? createSharedEndpointAnnotations()
            : sceneAnnotations;
        const allowFixedSourceFilterReuse =
          output.kind === 'presentation' && !input.exportEnhancer && transition.plan.type === 'gl';
        const fixedSideIndex = transition.beforeSeam ? 1 : 0;
        const expectedFixedSample = transition.beforeSeam
          ? input.transition.frames.right
          : input.transition.frames.left;
        const sources: Array<GpuPreviewGroup | ImageBitmap | GpuPreviewMaterial> = [];
        const sideBackgrounds: GpuPreviewLayer[] = [];
        for (const [sideIndex, side] of sides.entries()) {
          if (
            !splitScreen &&
            input.fixedCutSide &&
            sideIndex === fixedSideIndex &&
            side.sample === expectedFixedSample
          ) {
            if (observe && isGlTransition) glFixedSide = 'prepared-hit';
            sources.push(fixedEndpointWithCurrentText(input.fixedCutSide.bitmap));
            continue;
          }
          const frame = side.sample === moving ? input.frame : side.sample.toVideoFrame?.();
          if (!frame) throw new Error('Transition GPU pixels are unavailable.');
          if (frame !== input.frame) ownedFrames.push(frame);
          const historyScene =
            (await input.sceneAt?.(side.resultTime, side.sample.timestamp)) ?? scene;
          const sideScene = resolveReviewPreviewSceneAtTime(historyScene, side.resultTime);
          const sourceFilterReuseToken =
            sideScene.sourceFilters &&
            allowFixedSourceFilterReuse &&
            sideIndex === fixedSideIndex &&
            side.sample !== moving &&
            side.sample === expectedFixedSample &&
            frame !== input.frame
              ? fixedSampleToken(expectedFixedSample, sideScene.sourceFilters)
              : undefined;
          const pose = reviewPresentedGeometry(
            sideScene,
            dimensions,
            side.resultTime,
            input.cameraOverride
          );
          const endpoint = await buildTransitionEndpoint({
            baseScene: historyScene,
            sideScene,
            pose,
            frame,
            sample: side.sample,
            sourceTime: side.sample.timestamp,
            orientation:
              side.sample === moving
                ? input.orientation
                : { rotation: side.sample.rotation ?? 0, flip: side.sample.flip ?? false },
            annotations: endpointAnnotations,
            windowRole: sideIndex === 0 ? 'outgoing' : 'incoming',
            retainEndpoint:
              reuseFixedEndpoint === true &&
              sideIndex === fixedSideIndex &&
              side.sample === expectedFixedSample,
            ...(splitScreen
              ? {
                  onBackground: (layer: GpuPreviewLayer) => {
                    sideBackgrounds.push(layer);
                  },
                }
              : {}),
            ...(sourceFilterReuseToken ? { sourceFilterReuseToken } : {}),
          });
          sources.push(endpoint);
        }
        if (splitScreen && sideBackgrounds.length === 2) {
          stationaryBackground = composeTransitionBackground({
            sides: [sideBackgrounds[0]!, sideBackgrounds[1]!],
            dimensions,
            transitionDimensions,
            full,
            progress: transition.incoming,
            glSelection: transition.plan.type === 'gl' ? transition.plan.selection : undefined,
          });
        }
        const retainedBitmap = input.fixedCutSide?.bitmap ?? fixedPair?.sides[fixedSide]?.source;
        main = {
          kind: 'group',
          output: transitionDimensions.backing,
          logical: dimensions.canonical,
          ...(transition.plan.type === 'gl'
            ? {
                composition: {
                  kind: 'gl-transition' as const,
                  selection: transition.plan.selection,
                  progress: transition.incoming,
                },
              }
            : {}),
          layers: transitionEndpointLayers({
            sources,
            full,
            isGl: transition.plan.type === 'gl',
            progress: transition.incoming,
            transparentEndpoints: Boolean(splitScreen),
            retainedBitmap,
          }),
        };
      } else if (styleBlend) {
        if (
          styleBlend.transition.type === 'gl' &&
          !glTransitionUniforms(
            styleBlend.transition.selection,
            styleBlend.progress,
            dimensions.canonical.width / dimensions.canonical.height
          )
        )
          throw new Error('GL transition settings are unavailable.');
        const { sideScenes, sidePoses, sameDensity } = reviewGpuStyleAnnotationGeometry(
          scene,
          dimensions,
          transitionInputDimensions,
          geometry.resultTime,
          styleBlend,
          input.cameraOverride
        );
        const endpointAnnotations =
          styleViewportInstances.length > 0 && styleContentInstances.length === 0
            ? undefined
            : sceneAnnotations && sameDensity
              ? createSharedEndpointAnnotations(
                  styleViewportInstances.length > 0 ? lane?.instances : undefined,
                  styleViewportInstances.length > 0
                )
              : sceneAnnotations;
        const sources: Array<GpuPreviewGroup | ImageBitmap | GpuPreviewMaterial> = [];
        const sideBackgrounds: GpuPreviewLayer[] = [];
        for (const sideIndex of [0, 1] as const) {
          const sideScene = stripViewportAnnotationPackages(sideScenes[sideIndex]);
          const freezeReuseToken =
            output.kind === 'presentation' &&
            output.playback &&
            !input.exportEnhancer &&
            sideScene.sourceFilters &&
            input.freezeSampleIdentity &&
            typeof input.freezeSampleIdentity === 'object'
              ? freezeStyleToken(input.freezeSampleIdentity, sideScene.sourceFilters)
              : undefined;
          sources.push(
            await buildTransitionEndpoint({
              baseScene: scene,
              sideScene,
              pose: sidePoses[sideIndex],
              frame: input.frame,
              sample: moving,
              sourceTime: input.sourceTime,
              orientation: input.orientation,
              annotations: endpointAnnotations,
              ...(splitScreen
                ? {
                    onBackground: (layer: GpuPreviewLayer) => {
                      sideBackgrounds.push(layer);
                    },
                  }
                : {}),
              ...(freezeReuseToken
                ? {
                    sourceFilterReuseToken: freezeReuseToken,
                    sourceFilterReuseMode: 'static-program' as const,
                  }
                : {}),
            })
          );
        }
        if (splitScreen && sideBackgrounds.length === 2) {
          stationaryBackground = composeTransitionBackground({
            sides: [sideBackgrounds[0]!, sideBackgrounds[1]!],
            dimensions,
            transitionDimensions,
            full,
            progress: styleBlend.progress,
            glSelection:
              styleBlend.transition.type === 'gl' ? styleBlend.transition.selection : undefined,
          });
        }
        main = {
          kind: 'group',
          output: transitionDimensions.backing,
          logical: dimensions.canonical,
          ...(styleBlend.transition.type === 'gl'
            ? {
                composition: {
                  kind: 'gl-transition' as const,
                  selection: styleBlend.transition.selection,
                  progress: styleBlend.progress,
                },
              }
            : {}),
          layers: transitionEndpointLayers({
            sources,
            full,
            isGl: styleBlend.transition.type === 'gl',
            progress: styleBlend.progress,
            transparentEndpoints: Boolean(splitScreen),
          }),
        };
      } else {
        let source: VideoFrame | GpuPreviewGroup = input.playbackGroup?.group ?? input.frame;
        if (input.playbackGroup?.mask) {
          const { group, mask } = input.playbackGroup;
          const role = 'preview-gpu-stack-mask';
          const material = primitives.material(role, mask.key, group.output, mask.paint);
          const alphaMask = {
            source: material.source,
            rect: { x: 0, y: 0, ...group.logical },
            ...(material.revision ? { cache: { key: role, revision: material.revision } } : {}),
          };
          source = {
            ...group,
            layers: group.layers.map((plane, i) =>
              i === group.layers.length - 1 ? { ...plane, alphaMask } : plane
            ),
          };
        }
        let sourceTime = input.sourceTime;
        let orientation = input.orientation;
        let selectedSample: Pick<ReviewTransitionSample, 'timestamp' | 'draw'> = moving;
        if (input.transition) {
          const sides = reviewCutTransitionSides(
            input.transition.blend,
            input.transition.frames,
            moving,
            geometry.resultTime,
            input.transition.resultOffset
          );
          const sample = sides[input.transition.blend.beforeSeam ? 0 : 1].sample;
          selectedSample = sample;
          if (sample !== moving) {
            const frame = sample.toVideoFrame?.();
            if (!frame) throw new Error('Transition GPU pixels are unavailable.');
            source = frame;
            ownedFrames.push(frame);
            sourceTime = sample.timestamp;
            orientation = { rotation: sample.rotation ?? 0, flip: sample.flip ?? false };
          }
        }
        const sampleIdentity =
          output.kind === 'presentation'
            ? output.playback
              ? input.freezeSampleIdentity
              : input.pausedSampleIdentity
            : undefined;
        const sourceReuseToken =
          !input.transition &&
          !input.exportEnhancer &&
          currentScene.sourceFilters &&
          source === input.frame &&
          sampleIdentity &&
          typeof sampleIdentity === 'object'
            ? scene.sourceStyles?.length
              ? freezeStyleToken(sampleIdentity, currentScene.sourceFilters)
              : sampleIdentity
            : undefined;
        const currentGeometry =
          styleTransition?.transition.type === 'fade-black' &&
          (geometry.scene.background !== currentScene.background ||
            geometry.scene.windowHeader !== currentScene.windowHeader)
            ? reviewPresentedGeometry(
                currentScene,
                dimensions,
                geometry.resultTime,
                input.cameraOverride
              )
            : geometry;
        const singleSideScene = deferStyleViewportAnnotations
          ? stripViewportAnnotationPackages(currentScene)
          : currentScene;
        const singleSideAnnotations =
          deferStyleViewportAnnotations && styleViewportInstances.length > 0
            ? styleContentInstances.length === 0
              ? undefined
              : createSharedEndpointAnnotations(lane?.instances, true)
            : sceneAnnotations;
        main = await buildScene(
          {
            ...sceneInputs,
            ...(splitScreen ? { omitBackground: true, omitSpotlights: true } : {}),
            annotations: singleSideAnnotations,
            source,
            scene: singleSideScene,
            geometry: currentGeometry,
            sourceTime,
            orientation,
            ...(sourceReuseToken
              ? {
                  sourceFilterReuseToken: sourceReuseToken,
                  sourceFilterReuseMode: 'static-program' as const,
                }
              : {}),
          },
          selectedSample,
          input.transition || styleTransition ? undefined : 'main',
          splitScreen
            ? (layer) => {
                stationaryBackground = layer;
              }
            : undefined
        );
        if (splitScreen) {
          splitSpotlight = {
            scene: singleSideScene,
            dimensions,
            geometry: currentGeometry,
            projection: reviewPresentedStageProjection(currentGeometry, dimensions.canonical),
          };
        }
        if (styleTransition?.transition.type === 'fade-black' && styleTransition.fadeOpacity > 0) {
          const solid = reviewGpuSolidFillSource([
            {
              color: styleTransition.transition.color ?? '#000000',
              opacity: styleTransition.fadeOpacity,
            },
          ]);
          const fillLayer: GpuPreviewLayer = solid
            ? {
                source: solid.source,
                rect: full,
                inverse: identity,
                cache: { key: 'preview-gpu-style-fade', revision: solid.revision },
              }
            : {
                source: primitives.raster(
                  'preview-gpu-style-fade',
                  { width: 2, height: 2 },
                  (context) => {
                    context.globalAlpha = styleTransition.fadeOpacity;
                    context.fillStyle = styleTransition.transition.color ?? '#000000';
                    context.fillRect(0, 0, 2, 2);
                  }
                ),
                rect: full,
                inverse: identity,
              };
          if (splitScreen) {
            styleFade = fillLayer;
          } else {
            main = {
              kind: 'group',
              output: dimensions.backing,
              logical: dimensions.canonical,
              layers: [{ source: main, rect: full, inverse: identity }, fillLayer],
            };
          }
        }
      }
      if (deferStyleViewportAnnotations && styleViewportInstances.length > 0 && sceneAnnotations) {
        if (sharedAnnotationBatch) {
          if (deferredStyleViewportEntries.length) {
            annotationHolds.push({
              ...sharedAnnotationBatch.retain(),
              independent: sharedAnnotationBatch.independent,
            });
          }
        } else {
          const viewportDensity = reviewGpuAnnotationDensity(
            currentScene.source,
            dimensions,
            geometry.layout.videoTransform
          );
          const viewportPlans = sceneAnnotations.describe(
            geometry.resultTime,
            viewportDensity,
            input.fps ?? 30,
            styleViewportInstances
          );
          input.admit?.(viewportPlans.map(({ plan }) => plan.renderDimensions));
          const batch = await sceneAnnotations.prepareGpu(
            geometry.resultTime,
            viewportDensity,
            input.fps ?? 30,
            signal,
            styleViewportInstances
          );
          try {
            if (batch.entries.length) {
              annotationHolds.push({ ...batch.retain(), independent: batch.independent });
              deferredStyleViewportEntries = batch.entries;
            }
          } finally {
            batch.release();
          }
        }
      }
      const styleViewportLayers: GpuPreviewLayer[] = [];
      if (deferStyleViewportAnnotations && lane?.enabled) {
        styleViewportLayers.push(
          ...reviewGpuViewportAnnotationLayers({
            packages: deferredStyleViewportEntries,
            clips: reviewGraphicsAt(
              lane,
              geometry.resultTime,
              annotationSegments,
              dimensions.canonical
            ),
            primitives,
            dimensions,
            time: geometry.resultTime,
            segments: annotationSegments,
          })
        );
      }
      const layers = reviewGpuFinishLayers({
        scene,
        dimensions,
        main,
        ...(stationaryBackground ? { background: stationaryBackground } : {}),
        ...(splitSpotlight ? { spotlight: splitSpotlight } : {}),
        ...(styleFade ? { styleFade } : {}),
        ...(styleViewportLayers.length ? { styleViewportLayers } : {}),
        preparedWindow: preparedWindow && !input.transition,
        sourceTime: input.sourceTime,
        resultTime: geometry.resultTime,
        primitives,
        finalAnnotationText,
        ...(caption ? { caption } : {}),
        watermark: input.watermark ?? null,
        retainWatermark:
          args.preparedScene === true && output.kind === 'presentation' && !input.exportEnhancer,
        retainCameraArtwork,
        ...(input.camera ? { camera: input.camera } : {}),
        ...(input.transition?.blend.plan.type === 'fade-black'
          ? {
              blackout: {
                opacity: input.transition.blend.black,
                color: input.transition.blend.plan.color ?? '#000000',
              },
            }
          : {}),
      });
      if (
        retainCameraArtwork &&
        !layers.some((layer) => layer.cache?.key === reviewGpuCameraShadowRole)
      )
        retireObjectMaterial(reviewGpuCameraShadowRole);
      preparedEffects = await prepareEffectRuntimeGpuScene({
        layers,
        gpu: renderer,
        signal,
        boundTextures: !!input.exportEnhancer,
      });
      let submittedAt: number | undefined;
      const provider = renderer;
      const measuresGpuWork = provider.measuresGpuWork === true;
      const sampleGpuWork = measuresGpuWork && quality?.sampleGpuWork;
      // Share a GL quality sample when one was already planned; otherwise take a bounded
      // diagnostic-only sample without altering quality adaptation.
      const recordGpuWork = observe?.sampleGpuWork?.();
      if (!measuresGpuWork) recordGpuWork?.(undefined);
      const deviceWorkRequested = Boolean(sampleGpuWork || recordGpuWork);
      const beginGpuFrame = observe?.beginGpuFrame;
      const frameTransfers = beginGpuFrame
        ? { uploads: 0, uploadBytes: 0, textures: 0, textureBytes: 0 }
        : undefined;
      const observePhase =
        observe && frameTransfers
          ? Object.assign((phase: Parameters<PreviewPerformanceObserver>[0]) => observe(phase), {
              recordGpuTransfer: (kind: 'upload' | 'texture', bytes: number) => {
                if (kind === 'upload') {
                  frameTransfers.uploads++;
                  frameTransfers.uploadBytes += bytes;
                } else {
                  frameTransfers.textures++;
                  frameTransfers.textureBytes += bytes;
                }
                observe.recordGpuTransfer?.(kind, bytes);
              },
            })
          : observe;
      let gpuFrameSubmitted = false;
      let earlyGpuWork:
        | { received: boolean; gpuMs: number | undefined; timing?: PreviewGpuDeviceTiming }
        | undefined =
        beginGpuFrame && !measuresGpuWork && recordGpuWork
          ? { received: true, gpuMs: undefined }
          : undefined;
      let measuredGpuMs: number | undefined | null =
        measuresGpuWork && !sampleGpuWork ? null : undefined;
      let timingReceived = false;
      let completion: { durationMs: number; pressure: PreviewEffectPlaybackPressure } | undefined;
      const reportQuality = (recheckHold = false) => {
        if (!quality || !completion || (sampleGpuWork && !timingReceived)) return;
        const settled = completion;
        completion = undefined;
        if (
          disposed ||
          disabled ||
          failedProviders.has(provider) ||
          signal.aborted ||
          input.preparationSignal?.aborted
        )
          return;
        const pressure =
          recheckHold &&
          !settled.pressure.holdAdaptation &&
          output.kind === 'presentation' &&
          output.readEffectPlaybackPressure?.()?.holdAdaptation === true
            ? { ...settled.pressure, holdAdaptation: true }
            : settled.pressure;
        quality.observe(settled.durationMs, pressure, measuredGpuMs);
      };
      const sourceRasterPixelLimit =
        output.kind === 'presentation' &&
        output.playback &&
        !input.exportEnhancer &&
        args.preparedScene
          ? effectQuality.sourceRasterPixelLimit(
              output.effectQualityScene ?? materialScene,
              quality?.pixelLimit ?? output.effectPixelLimit
            )
          : undefined;
      let presentationMode: GpuPreviewPresentationMode | undefined;
      let acquireTextureAtMs: number | undefined;
      let acquireTextureMs: number | undefined;
      const request = {
        ...(quality || observe
          ? {
              ...(observe
                ? {
                    ...(observePhase ? { observePhase } : {}),
                    ...(beginGpuFrame
                      ? {
                          observeBarriers: (
                            barrier: 'fence' | 'validation',
                            outcome: 'completed' | 'failed'
                          ) => {
                            gpuFrame?.barrier(barrier, outcome);
                          },
                          observeFenceState: (state: PreviewGpuFenceState) => {
                            gpuFrame?.fenceState?.(state);
                          },
                          observePresentation: {
                            mode: (mode: GpuPreviewPresentationMode) => {
                              presentationMode = mode;
                            },
                            begin: (step: GpuPreviewPresentationStep) => {
                              if (step === 'acquireTexture') {
                                const readTimeMs = observe.readTimeMs;
                                if (readTimeMs) {
                                  const startedAt = readTimeMs();
                                  if (startedAt === undefined) return undefined;
                                  return (outcome: 'completed' | 'failed') => {
                                    if (outcome !== 'completed') return;
                                    const finishedAt = readTimeMs();
                                    if (finishedAt === undefined) return;
                                    acquireTextureAtMs = finishedAt;
                                    acquireTextureMs = Math.max(0, finishedAt - startedAt);
                                  };
                                }
                                const startedAt = performance.now();
                                return (outcome: 'completed' | 'failed') => {
                                  if (outcome !== 'completed') return;
                                  acquireTextureMs = Math.max(0, performance.now() - startedAt);
                                };
                              }
                              return gpuFrame?.beginHandoff?.();
                            },
                          },
                        }
                      : {}),
                  }
                : {}),
              onSubmitted: () => {
                if (beginGpuFrame) {
                  const priorOutstanding = pendingSubmissions.get(provider) ?? 0;
                  pendingSubmissions.set(provider, priorOutstanding + 1);
                  submittedProvider = provider;
                  gpuFrameSubmitted = true;
                  gpuFrame = observe?.beginGpuFrame?.({
                    priorOutstanding,
                    deviceWorkSampled: deviceWorkRequested,
                    resultTime: geometry.resultTime,
                    deviceKey: provider,
                    ...(frameTransfers ? { transfers: { ...frameTransfers } } : {}),
                    ...(presentationMode ? { presentationMode } : {}),
                    ...(acquireTextureAtMs !== undefined ? { acquireTextureAtMs } : {}),
                    ...(acquireTextureMs !== undefined ? { acquireTextureMs } : {}),
                    workingWidth: transitionDimensions.backing.width,
                    workingHeight: transitionDimensions.backing.height,
                  });
                  if (earlyGpuWork?.received) {
                    if (earlyGpuWork.timing)
                      gpuFrame?.deviceWork(earlyGpuWork.gpuMs, earlyGpuWork.timing);
                    else gpuFrame?.deviceWork(earlyGpuWork.gpuMs);
                  }
                  earlyGpuWork = undefined;
                }
                observe?.recordGpuAllocation?.(provider.allocatedBytes);
                if (isGlTransition)
                  observe?.recordGlTransitionFrame?.(
                    glFixedSide,
                    transitionDimensions.backing.width,
                    transitionDimensions.backing.height
                  );
                if (quality) submittedAt = performance.now();
                finishSetup?.('completed');
                finishSetup = undefined;
                finishCompletion = observe?.('gpuCompletion');
              },
              ...(measuresGpuWork && deviceWorkRequested
                ? {
                    ...(sampleGpuWork ? {} : { diagnosticGpuWork: true as const }),
                    ...(beginGpuFrame ? { recordGpuTiming: true as const } : {}),
                    onGpuWork: (gpuMs: number | undefined, timing?: PreviewGpuDeviceTiming) => {
                      if (disposed || disabled || failedProviders.has(provider) || signal.aborted)
                        return;
                      if (sampleGpuWork) {
                        measuredGpuMs = gpuMs;
                        timingReceived = true;
                        reportQuality(true);
                      }
                      if (gpuFrame) {
                        if (timing) gpuFrame.deviceWork(gpuMs, timing);
                        else gpuFrame.deviceWork(gpuMs);
                      } else if (beginGpuFrame && !gpuFrameSubmitted) {
                        earlyGpuWork = timing
                          ? { received: true, gpuMs, timing }
                          : { received: true, gpuMs };
                      }
                      recordGpuWork?.(gpuMs);
                    },
                  }
                : {}),
            }
          : {}),
        output: dimensions.backing,
        logical: dimensions.canonical,
        layers: preparedEffects.layers,
        signal,
        ...(sourceRasterPixelLimit === undefined ? {} : { sourceRasterPixelLimit }),
        ...(preparedWindow && !input.transition ? { retainDraws: true as const } : {}),
      };
      if (output.kind === 'presentation') {
        const lease = output.acquireOutput(dimensions.backing, provider);
        acquiredOutput = lease;
        await lease.surface.present(request);
        releaseSubmittedProvider();
        signal.throwIfAborted();
        finishCompletion?.('completed');
        finishCompletion = undefined;
        finishGpuFrame('completed');
        if (quality && submittedAt !== undefined) {
          const pressure = output.readEffectPlaybackPressure?.();
          if (pressure) {
            completion = { durationMs: performance.now() - submittedAt, pressure };
            reportQuality();
          }
        }
        const warmScene = input.graphicsBaseline ?? input.scene;
        if (
          args.preparedScene &&
          !args.managedScenePrograms &&
          !input.exportEnhancer &&
          !disposed &&
          inspectedWarmScenes.get(provider) !== warmScene
        ) {
          inspectedWarmScenes.set(provider, warmScene);
          if (
            provider.prepareSourceImageFilterPipeline &&
            hasReviewPreviewSourceFilters(input.scene)
          ) {
            const includeBloom = hasReviewPreviewSourceFilters(input.scene, (stack) =>
              stack.filters.some(
                (filter) =>
                  filter.kind === 'bloom' &&
                  filter.enabled &&
                  filter.intensity > 0 &&
                  filter.parameters.radius > 0 &&
                  filter.parameters.gain > 0
              )
            );
            void provider.prepareSourceImageFilterPipeline(includeBloom).catch(() => {});
          }
          if (
            provider.warmBorderPipeline &&
            input.scene.zoomRegions.some(
              (region) => !region.dormant && region.border && region.border.style !== 'dotted'
            )
          )
            provider.warmBorderPipeline();
          if (input.scene.webcam?.enabled && !input.scene.webcam.mirrored)
            provider.warmMaskedVideoPipeline?.();
          if (args.allowEarlyEffectsWarm && hasReachableAreaLens(input.scene))
            provider.warmRasterEffectsPipeline?.('alpha-mask');
        }
        if (
          args.allowEarlyEffectsWarm &&
          !args.managedScenePrograms &&
          !input.exportEnhancer &&
          !disposed &&
          !warmedEffectsProviders.has(provider) &&
          provider.warmRasterEffectsPipeline &&
          (hasReachableMagnifyCue(input.scene) ||
            (args.preparedScene && hasReachableDepthOfField(input.scene)))
        ) {
          warmedEffectsProviders.add(provider);
          provider.warmRasterEffectsPipeline();
        }
        warmUpcoming(input, provider, output.effectPixelLimit, output.playback);
        publicationHolds++;
        acquiredOutput = null;
        let released = false;
        return {
          canvas: lease.canvas,
          outputKind: 'gpu-surface',
          ...(lease.publishImage ? { publishImage: lease.publishImage } : {}),
          ...(gpuFrame?.beginPublish
            ? {
                beginPublish: () => {
                  try {
                    const finish = gpuFrame?.beginPublish?.();
                    if (!finish) return undefined;
                    return (outcome: 'completed' | 'failed') => {
                      try {
                        finish(outcome);
                      } catch {
                        // Keep publication independent of the diagnostic receiver.
                      }
                    };
                  } catch {
                    return undefined;
                  }
                },
              }
            : {}),
          ...(preparedWindow ? { preparedWindow: true as const } : {}),
          ...(args.preparedScene &&
          !input.cameraOverride &&
          (!input.transition || safe || output.execution === 'capture-ahead') &&
          !input.exportEnhancer
            ? { bufferedPlayback: true as const }
            : {}),
          ...(safe && args.maximumInFlight === 2 && !scene.webcam?.enabled && !input.camera
            ? { canStageAdditionalFrames: true as const }
            : {}),
          retainedProviderBytes: () => (released ? 0 : provider.allocatedBytes),
          isRetiredProvider: () => disposed || failedProviders.has(provider),
          release() {
            if (released) return;
            released = true;
            try {
              lease.release();
            } finally {
              publicationHolds--;
              disposeRetiredRenderer();
            }
          },
        };
      }
      if (output.kind === 'pipelines') {
        if (!renderer.preparePipelines) return false;
        // The device builds immutable variants from the descriptors before any texture borrow ends.
        output.onSubmitted(
          renderer.preparePipelines(request).then(
            () => !signal.aborted,
            () => false
          )
        );
        return true;
      }
      const bitmap = await renderer.render(request);
      try {
        signal.throwIfAborted();
        output.context.drawImage(bitmap, 0, 0);
        warmUpcoming(input, renderer);
      } finally {
        bitmap.close();
      }
      return true;
    } catch (error) {
      diagnosticOutcome = signal.aborted ? 'aborted' : 'failed';
      // A shared device failure sends every pending request through the same Canvas fallback.
      if (
        disabled &&
        fallbackReason === 'device-failed' &&
        !disposed &&
        !input.signal.aborted &&
        !sceneSignal.aborted
      )
        return false;
      if (signal.aborted || !(error instanceof GpuPreviewDeviceError)) throw error;
      if (renderer) failedProviders.add(renderer);
      renderer?.dispose();
      renderer = null;
      disabled = true;
      fallbackReason = 'device-failed';
      sceneReleased = true;
      lifetime.abort();
      return false;
    } finally {
      const outcome =
        signal.aborted && diagnosticOutcome === 'discarded' ? 'aborted' : diagnosticOutcome;
      releaseSubmittedProvider();
      finishSetup?.(outcome);
      finishCompletion?.(outcome);
      finishGpuFrame(outcome);
      for (const window of Object.values(slot.artwork?.windows ?? {}))
        window?.program.releaseFrame();
      preparedEffects?.release();
      try {
        acquiredOutput?.release();
      } finally {
        releaseAnnotations(0);
        readyEndpointBatch?.release();
        sharedAnnotationBatch?.release();
        for (const output of endpointOutputs) output.release();
        primitives.dispose();
        for (const frame of ownedFrames) frame.close();
        slot.active = false;
        active--;
        if (!active) {
          activeScene = null;
          activeDimensions = null;
          activePainter = null;
          activeHeader = null;
          activeImage = null;
          activeWatermark = undefined;
          activeAnnotations = undefined;
          overlapSafe = false;
          if (disposed || sceneReleased) clear();
        }
        disposeRetiredRenderer();
      }
    }
  }
  return {
    borrowFixedCutSide,
    /** Open the advisory device without allocating a surface. Render owns failure classification. */
    async prepareDevice() {
      if (!disabled && !disposed) await initialize(false).catch(() => undefined);
    },
    hasFixedCutDependency(key: object) {
      return !!fixedEndpoints?.sides.some((side) => side?.preparationKey === key);
    },
    clearFixedCutSides: clearFixedEndpointOutput,
    async prepareStyleArtwork(input: {
      scene: PreviewScene;
      dimensions: Dimensions;
      resultTime: number;
      signal: AbortSignal;
    }): Promise<boolean> {
      const provider = renderer;
      if (!args.preparedScene || disposed || disabled || !provider?.prepareSharedRaster)
        return false;
      const signal = AbortSignal.any([input.signal, lifetime.signal, sceneLifetime.signal]);
      signal.throwIfAborted();
      const scene = resolveReviewPreviewSceneAtTime(input.scene, input.resultTime);
      const shadow = describeShadowArtwork(
        reviewGpuArtworkGeometry(scene, input.dimensions),
        input.dimensions.canonical
      );
      if (!shadow) return false;
      const lease = acquireMaterial(decorationRole, shadow.key, shadow.size, shadow.paint);
      try {
        return lease.revision
          ? await provider.prepareSharedRaster(lease.value, lease.revision, signal)
          : false;
      } finally {
        lease.release();
      }
    },
    async prepareFixedCutSide(input: FixedCutPreparationInput): Promise<boolean> {
      const { blend, frames, resultOffset = 0 } = input.transition;
      const index = blend.beforeSeam ? 1 : 0;
      const sample = index ? frames.right : frames.left;
      const time = reviewCutTransitionResultTimes(
        blend,
        blend.plan.seam + resultOffset,
        resultOffset
      )?.[index];
      if (
        !renderer ||
        time === undefined ||
        input.signal.aborted ||
        !canPrepareFixedCutSide(input, blend.plan)
      )
        return false;
      const frame = sample.toVideoFrame?.();
      if (!frame) return false;
      try {
        const sceneAtTime = resolveReviewPreviewSceneAtTime(input.scene, time);
        return await execute(
          {
            ...input,
            frame,
            sourceTime: sample.timestamp,
            sourceSample: sample,
            orientation: { rotation: sample.rotation ?? 0, flip: sample.flip ?? false },
            geometry: reviewPresentedGeometry(sceneAtTime, input.dimensions, time),
          },
          { kind: 'fixed-cut-side' }
        );
      } finally {
        frame.close();
      }
    },
    /** Declare moving raster inputs using the same baseline raster and geometry as the live graph. */
    planAnnotationInputs(
      input: Omit<Parameters<typeof planReviewGpuAnnotationInputs>[0], 'transitionDimensions'> & {
        effectPixelLimit?: number;
      }
    ) {
      const style = input.transition
        ? null
        : resolveReviewPreviewStyleTransitionAtTime(input.scene, input.resultTime);
      const scalable = (input.transition?.plan ?? style?.transition)?.type === 'gl';
      return planReviewGpuAnnotationInputs({
        ...input,
        transitionDimensions: scalable
          ? effectDimensions(input.dimensions, input.effectPixelLimit)
          : input.dimensions,
      });
    },
    get fallbackReason() {
      return fallbackReason;
    },
    get allocatedBytes() {
      return renderer?.allocatedBytes ?? 0;
    },
    render(input: ReviewGpuRenderInput) {
      return execute(input, { kind: 'bitmap', context: input.context });
    },
    /** Compile the sampled graph against the live device without acquiring a presentation surface. */
    async prepareBoundaryPipelines(input: ReviewGpuSceneInput) {
      let completion: Promise<boolean> | undefined;
      const submitted = await execute(input, {
        kind: 'pipelines',
        onSubmitted(value) {
          completion = value;
        },
      });
      return submitted && completion ? { completion } : undefined;
    },
    /** Compiler lifetime follows the declared consumer, not the frame that observed it. */
    prepareSourceFilterPrograms(
      includeBloom: boolean,
      signal: AbortSignal
    ): Promise<boolean> | undefined {
      if (disabled || disposed || !renderer?.prepareSourceImageFilterPipeline || signal.aborted)
        return;
      const combined = AbortSignal.any([signal, lifetime.signal, sceneLifetime.signal]);
      if (combined.aborted) return;
      try {
        return renderer.prepareSourceImageFilterPipeline(includeBloom, combined).then(
          () => !combined.aborted,
          () => false
        );
      } catch {
        return undefined;
      }
    },
    /** Prepare an immutable raster variant through the existing device cache. */
    prepareRasterProgram(
      program: GpuPreviewRasterProgram,
      signal: AbortSignal
    ): Promise<boolean> | undefined {
      if (disabled || disposed || !renderer?.prepareRasterProgram || signal.aborted) return;
      const combined = AbortSignal.any([signal, lifetime.signal, sceneLifetime.signal]);
      if (combined.aborted) return;
      try {
        return renderer.prepareRasterProgram(program, combined).then(
          () => !combined.aborted,
          () => false
        );
      } catch {
        return undefined;
      }
    },
    /** Track advisory program compilation without acquiring a frame slot. */
    prepareGlTransition(
      selection: GlTransitionSelection,
      signal: AbortSignal
    ): Promise<boolean> | undefined {
      if (disabled || disposed || !renderer?.prepareGlTransition || signal.aborted) return;
      const combined = AbortSignal.any([signal, lifetime.signal, sceneLifetime.signal]);
      if (combined.aborted) return;
      try {
        return renderer.prepareGlTransition(selection, combined).then(
          () => !combined.aborted,
          () => false
        );
      } catch {
        return undefined;
      }
    },
    /** The caller attaches each nonfront destination before the GPU writes its completed image. */
    renderPresentation(input: ReviewGpuPresentationInput) {
      return execute(input, {
        kind: 'presentation',
        acquireOutput: input.acquireOutput,
        playback: input.playback === true,
        effectPixelLimit: input.effectPixelLimit,
        readEffectPlaybackPressure: input.readEffectPlaybackPressure,
        effectQualityScene: input.effectQualityScene,
        execution: input.execution,
      });
    },
    releaseScene() {
      sceneLifetime.abort();
      sceneLifetime = new AbortController();
      annotationWarmSignal = AbortSignal.any([lifetime.signal, sceneLifetime.signal]);
      // Borrowed artwork remains valid until the active GPU transaction settles.
      if (active) sceneReleased = true;
      else clear();
    },
    dispose() {
      disposed = true;
      lifetime.abort();
      if (!active) clear();
      disposeRetiredRenderer();
    },
  };
}

function transitionEndpointLayers(args: {
  sources: readonly (GpuPreviewGroup | ImageBitmap | GpuPreviewMaterial)[];
  full: { x: number; y: number; width: number; height: number };
  isGl: boolean;
  progress: number;
  transparentEndpoints: boolean;
  retainedBitmap?: ImageBitmap | GpuPreviewMaterial | undefined;
}): GpuPreviewLayer[] {
  const clamped = Math.min(1, Math.max(0, args.progress));
  return scopeTransitionEndpointCaches(args.sources).map((source, index) => ({
    source,
    rect: args.full,
    inverse: identity,
    opacity: args.isGl
      ? 1
      : args.transparentEndpoints
        ? index === 0
          ? 1 - clamped
          : clamped
        : index === 0
          ? 1
          : args.progress,
    ...(!args.isGl && args.transparentEndpoints && index === 1 ? { blend: 'add' as const } : {}),
    ...(args.retainedBitmap && source === args.retainedBitmap
      ? { cache: { key: 'preview-fixed-cut-endpoint', revision: args.retainedBitmap } }
      : {}),
  }));
}

function sameBackgroundLayer(a: GpuPreviewLayer, b: GpuPreviewLayer): boolean {
  if (a.source !== b.source) return false;
  if (a.cache?.key !== b.cache?.key || a.cache?.revision !== b.cache?.revision) return false;
  if (
    a.rect.x !== b.rect.x ||
    a.rect.y !== b.rect.y ||
    a.rect.width !== b.rect.width ||
    a.rect.height !== b.rect.height
  )
    return false;
  for (let i = 0; i < 9; i++) if (a.inverse[i] !== b.inverse[i]) return false;
  if (Boolean(a.clip) !== Boolean(b.clip)) return false;
  if (a.clip && b.clip) {
    if (
      a.clip.rect.x !== b.clip.rect.x ||
      a.clip.rect.y !== b.clip.rect.y ||
      a.clip.rect.width !== b.clip.rect.width ||
      a.clip.rect.height !== b.clip.rect.height ||
      a.clip.radius !== b.clip.radius ||
      a.clip.shape !== b.clip.shape
    )
      return false;
  }
  return true;
}

function composeTransitionBackground(args: {
  sides: readonly [GpuPreviewLayer, GpuPreviewLayer];
  dimensions: Dimensions;
  transitionDimensions: Dimensions;
  full: { x: number; y: number; width: number; height: number };
  progress: number;
  glSelection?: GlTransitionSelection | undefined;
}): GpuPreviewLayer {
  const [outgoing, incoming] = args.sides;
  if (args.progress <= 0 || sameBackgroundLayer(outgoing, incoming)) return outgoing;
  if (args.progress >= 1) return incoming;
  const sideGroups: GpuPreviewGroup[] = [outgoing, incoming].map((layer) => ({
    kind: 'group',
    output: args.transitionDimensions.backing,
    logical: args.dimensions.canonical,
    layers: [layer],
  }));
  const scoped = scopeTransitionEndpointCaches(sideGroups);
  const transitionGroup: GpuPreviewGroup = {
    kind: 'group',
    output: args.transitionDimensions.backing,
    logical: args.dimensions.canonical,
    ...(args.glSelection
      ? {
          composition: {
            kind: 'gl-transition' as const,
            selection: args.glSelection,
            progress: args.progress,
          },
        }
      : {}),
    layers: scoped.map((source, index) => ({
      source,
      rect: args.full,
      inverse: identity,
      opacity: args.glSelection || index === 0 ? 1 : args.progress,
    })),
  };
  return {
    source: transitionGroup,
    rect: args.full,
    inverse: identity,
  };
}

/** Scope conflicting endpoint artwork while retaining one upload for shared immutable rasters. */
function scopeTransitionEndpointCaches(
  roots: readonly (GpuPreviewGroup | ImageBitmap | GpuPreviewMaterial)[]
): (GpuPreviewGroup | ImageBitmap | GpuPreviewMaterial)[] {
  const owners = new Map<
    string,
    {
      source: GpuPreviewLayer['source'];
      revision: NonNullable<GpuPreviewLayer['cache']>['revision'];
    }
  >();
  const conflicts = new Set<string>();
  const visited = new WeakSet<GpuPreviewGroup>();
  const observe = (raster: Pick<GpuPreviewLayer, 'source' | 'cache'>) => {
    if (!raster.cache) return;
    const previous = owners.get(raster.cache.key);
    if (
      previous &&
      (previous.source !== raster.source || previous.revision !== raster.cache.revision)
    )
      conflicts.add(raster.cache.key);
    else owners.set(raster.cache.key, { source: raster.source, revision: raster.cache.revision });
  };
  const collect = (group: GpuPreviewGroup) => {
    if (visited.has(group)) return;
    visited.add(group);
    for (const layer of group.layers) {
      observe(layer);
      if (layer.alphaMask) observe(layer.alphaMask);
      if (layer.operationClip) observe(layer.operationClip);
      if ('kind' in layer.source && layer.source.kind === 'group') collect(layer.source);
    }
  };
  for (const root of roots) if ('kind' in root && root.kind === 'group') collect(root);
  if (!conflicts.size) return [...roots];
  return roots.map((root, side) => {
    if (!('kind' in root && root.kind === 'group')) return root;
    const groups = new WeakMap<GpuPreviewGroup, GpuPreviewGroup>();
    const cache = (value: NonNullable<GpuPreviewLayer['cache']>) =>
      conflicts.has(value.key)
        ? { ...value, key: JSON.stringify(['cut-endpoint', side, value.key]) }
        : value;
    const group = (source: GpuPreviewGroup): GpuPreviewGroup => {
      const known = groups.get(source);
      if (known) return known;
      const scoped: GpuPreviewGroup = { ...source, layers: [] };
      groups.set(source, scoped);
      scoped.layers = source.layers.map((layer) => ({
        ...layer,
        source:
          'kind' in layer.source && layer.source.kind === 'group'
            ? group(layer.source)
            : layer.source,
        ...(layer.cache ? { cache: cache(layer.cache) } : {}),
        ...(layer.alphaMask?.cache
          ? { alphaMask: { ...layer.alphaMask, cache: cache(layer.alphaMask.cache) } }
          : {}),
        ...(layer.operationClip?.cache
          ? { operationClip: { ...layer.operationClip, cache: cache(layer.operationClip.cache) } }
          : {}),
      }));
      return scoped;
    };
    return group(root);
  });
}
