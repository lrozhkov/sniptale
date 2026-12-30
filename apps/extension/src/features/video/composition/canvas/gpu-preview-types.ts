import type { SourceImageFilterStack } from '../../../image-filters/contract';
import type { GlTransitionSelection } from '../../project/transition/gl-catalog';
import type { EffectRuntimeGpuPaint } from '../../../../contracts/effect-runtime/gpu-plan';
import type { CameraSpatialFrame, CameraSpatialRect } from '../../project/motion/spatial';
import type { QuickEditHomography } from '../motion/spatial-geometry';
import type { SceneBorderShape } from '../scene-border';

export type GpuPreviewBorder = Pick<
  SceneBorderShape,
  'bounds' | 'radius' | 'width' | 'perimeter' | 'start' | 'end'
> & {
  style: 'solid' | 'dashed';
  dashOffset: number;
  windowClip: { rect: SceneBorderShape['bounds']; radius: number };
};

type Size = { width: number; height: number };
type Raster = HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
/** An opaque immutable raster issued by the composition device. */
export type GpuPreviewMaterial = Readonly<{ kind: 'gpu-material'; width: number; height: number }>;
interface GpuPreviewMaterialLease {
  readonly source: GpuPreviewMaterial;
  release(): void;
}
export type GpuPreviewPaintSource = {
  kind: 'paint';
  width: number;
  height: number;
  paint: EffectRuntimeGpuPaint;
};
/** Premultiplied RGBA8 texels uploaded directly via queue.writeTexture without a 2D canvas. */
export type GpuPreviewRgbaSource = {
  kind: 'rgba-data';
  width: number;
  height: number;
  data: Uint8Array;
};
export type GpuPreviewSpotlightDimRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};
export type GpuPreviewSpotlightApertureCrop = {
  region: GpuPreviewSpotlightDimRegion;
  cache: NonNullable<GpuPreviewLayer['cache']>;
};
/** Private aperture inputs and exact byte coverage table for one mask channel. */
export type GpuPreviewSpotlightDimSource = {
  kind: 'spotlight-dim';
  width: number;
  height: number;
  aperture: HTMLCanvasElement;
  apertureCrop?: GpuPreviewSpotlightApertureCrop;
  protection?: HTMLCanvasElement;
  protectionCrop?: GpuPreviewSpotlightApertureCrop;
  region: GpuPreviewSpotlightDimRegion;
  table: Uint32Array;
  lutBytes: Uint8ClampedArray;
  outside: number;
};
export type GpuPreviewPhase =
  | 'gpuEncode'
  | 'gpuFence'
  | 'gpuValidation'
  | 'gpuSharedInputs'
  | 'gpuHandoff';

export type GpuPreviewPhaseObserver = (
  phase: GpuPreviewPhase
) => ((outcome: 'completed' | 'failed') => void) | undefined;

type GpuPreviewBarrier = 'fence' | 'validation';
type GpuPreviewBarrierOutcome = 'completed' | 'failed';
type GpuPreviewBarrierObserver = (
  barrier: GpuPreviewBarrier,
  outcome: GpuPreviewBarrierOutcome
) => void;
export interface GpuPreviewFenceState {
  readonly pendingQualityReadbacks: number;
  readonly pendingPreparations: number;
  readonly pendingMaterials: number;
  readonly pendingPresentations: number;
}
export interface GpuPreviewDeviceTiming {
  readonly startMs: number;
  readonly endMs: number;
}
export type GpuPreviewFenceStateObserver = (state: GpuPreviewFenceState) => void;
export type GpuPreviewPresentationMode = 'offscreen-bitmap' | 'offscreen-canvas' | 'direct-canvas';
export type GpuPreviewPresentationStep = 'acquireTexture' | 'handoff';
export type GpuPreviewPresentationObserver = {
  mode(mode: GpuPreviewPresentationMode): void;
  begin(
    step: GpuPreviewPresentationStep
  ): ((outcome: GpuPreviewBarrierOutcome) => void) | undefined;
};

type Request = Parameters<GpuPreviewRenderer['render']>[0];

/** A retained scene description becomes a GPU render target, never a CPU-composited screenshot. */
export interface GpuPreviewGroup {
  kind: 'group';
  output: Size;
  logical: Size;
  layers: readonly GpuPreviewLayer[];
  /** Two prepared child images are combined by the pinned shader, not source-over. */
  composition?: { kind: 'gl-transition'; selection: GlTransitionSelection; progress: number };
}

/** A layer borrows its source through completion; inverse maps output logical points to its plane. */
export interface GpuPreviewLayer {
  source:
    | Raster
    | VideoFrame
    | GpuPreviewGroup
    | GpuPreviewMaterial
    | GpuPreviewPaintSource
    | GpuPreviewRgbaSource
    | GpuPreviewSpotlightDimSource;
  rect: CameraSpatialRect;
  inverse: QuickEditHomography;
  /** Sample a retained background through the authored 96-strip wave mapping. */
  backgroundWave?: { time: number; amount: number; rasterHeight: number };
  /** Draw the authored contour with a retained one-pixel ink texture. */
  border?: GpuPreviewBorder;
  /** Hard rectangles partition adjoining source planes; exterior contours retain antialiasing. */
  clip?: { rect: CameraSpatialRect; radius: number; shape?: 'ellipse' | 'hard-rect' };
  lens?: {
    bounds: CameraSpatialRect;
    scale: number;
    optics: 'flat' | 'optical';
    edgeWidth: number;
    corner: number | 'circle';
  };
  blur?: number;
  depth?: {
    frame: CameraSpatialFrame;
    window: CameraSpatialRect;
    planeInverse?: QuickEditHomography;
  };
  opacity?: number;
  orientation?: { rotation: 0 | 90 | 180 | 270; flip: boolean };
  /** Raster texel edges adjoining another plane; retain sampled alpha without transparent padding. */
  clampSourceEdges?: readonly ('left' | 'top' | 'right' | 'bottom')[];
  /** Fuses an RGBA8 source write and destination-in raster mask in the source plane. */
  alphaMask?: {
    source: Raster;
    rect: CameraSpatialRect;
    cache?: { key: string; revision: object | string | number };
  };
  blend?:
    | 'over'
    | 'add'
    | 'mask'
    | 'erase'
    | 'screen'
    | 'atop'
    | 'multiply'
    | 'overlay'
    | 'difference';
  /** Source-plane processing precedes camera, masks, and independent overlay layers. */
  imageFilters?: {
    stack: SourceImageFilterStack;
    logical: Size;
    projectTime?: number | undefined;
    /** Stable identity shared only by clones of the same retained decoded sample. */
    reuseToken?: object | undefined;
    /** Narrow reuse scope: default GL endpoint single-Sharpen vs live Freeze static program. */
    reuseMode?: 'gl-sharpen' | 'static-program' | undefined;
  };
  cssFilter?: { blur?: number; brightness?: number; saturate?: number };
  tint?: readonly [number, number, number, number];
  /** Coverage of the destination operation, not a mask in the source plane. */
  operationClip?: {
    source: Raster | GpuPreviewPaintSource;
    cache?: { key: string; revision: object | string | number };
  };
  cache?: { key: string; revision: object | string | number; deviceShared?: true };
}

/** Immutable device shader variants, independent of pixels or presentation slots. */
export type GpuPreviewRasterProgram =
  | 'border'
  | 'masked-video'
  | 'raster-effects'
  | 'masked-raster-effects';

/** The caller retains frame/publication authority and closes each returned bitmap. */
export interface GpuPreviewRenderer {
  readonly allocatedBytes: number;
  /** Direct GPU command timing is available for opt-in interactive requests. */
  readonly measuresGpuWork?: boolean;
  /** Retire the scene's reusable uploads while GPU readers finish their current requests. */
  clearSharedRasters?(): void;
  /** Upload an immutable future raster without borrowing a frame slot or presentation surface. */
  prepareSharedRaster?(
    source: HTMLCanvasElement,
    revision: object,
    signal: AbortSignal
  ): Promise<boolean>;
  /**
   * Validates and snapshots pipeline requirements synchronously. Sources are borrowed only
   * until this call returns, including when compilation is pending. No pixels are uploaded
   * or drawn, and no frame slot or output surface is acquired.
   */
  preparePipelines?(args: Pick<Request, 'output' | 'logical' | 'layers' | 'signal'>): Promise<void>;
  /**
   * Validates, loads, and compiles one packaged GL transition shader without acquiring
   * a frame slot, uploading lookup textures, or sampling pixels.
   */
  prepareGlTransition?(selection: GlTransitionSelection, signal: AbortSignal): Promise<void>;
  /** Compiles the requested source-filter programs without acquiring frame textures or a surface. */
  prepareSourceImageFilterPipeline?(includeBloom?: boolean, signal?: AbortSignal): Promise<void>;
  /** Prepare external conversion, filtering and raster output without reading a video sample. */
  prepareSourcePrepass?(signal: AbortSignal): Promise<void>;
  prepareRasterProgram?(program: GpuPreviewRasterProgram, signal: AbortSignal): Promise<void>;
  /**
   * Advisory background warm-up of a source-over raster effects pipeline on this device.
   * Defers compilation to a later task without acquiring a frame slot, encoding lock, or surface.
   */
  warmRasterEffectsPipeline?(masking?: 'alpha-mask'): void;
  /** Compiles the procedural border program in a later task without taking a frame slot. */
  warmBorderPipeline?(): void;
  /** Compiles direct alpha masking for external video without acquiring a frame slot. */
  warmMaskedVideoPipeline?(): void;
  /**
   * The caller leases a nonfront canvas and publishes matching geometry after completion.
   * Offscreen mode moves completed GPU images into a fixed-size HTML bitmaprenderer.
   * Callers release each transferred image when their output lease ends. They must not resize
   * or select a context on that canvas. The default preserves caller-owned HTML WebGPU resize.
   */
  createSurface?(
    canvas: HTMLCanvasElement,
    options?: { offscreen?: boolean }
  ): GpuPreviewPresentationSurface;
  /** Materialize an immutable subgraph without transferring pixels out of this device. */
  renderMaterial?(args: Request): Promise<GpuPreviewMaterialLease>;
  render(args: {
    output: Size;
    logical: Size;
    layers: readonly GpuPreviewLayer[];
    signal: AbortSignal;
    /** Live consumers may bound physical source rasters; all logical sampling remains unchanged. */
    sourceRasterPixelLimit?: number;
    /** The scene owner holds these layer descriptors immutable until the request settles. */
    retainDraws?: true;
    /** Synchronous notice after submit; inputs remain borrowed until this request settles. */
    onSubmitted?: () => void;
    /** Optional wall-clock observation; does not control submission or publication. */
    observePhase?: GpuPreviewPhaseObserver;
    /** Optional same-frame barrier settlement notice; does not control submission or publication. */
    observeBarriers?: GpuPreviewBarrierObserver;
    /** Optional same-renderer in-flight counts at queue fence registration. */
    observeFenceState?: GpuPreviewFenceStateObserver;
    /** Optional presentation surface mode and CPU sync step observation; never controls presentation. */
    observePresentation?: GpuPreviewPresentationObserver;
    /** Advisory asynchronous execution duration, undefined if timing becomes unavailable. */
    onGpuWork?: (gpuMs: number | undefined, timing?: GpuPreviewDeviceTiming) => void;
    /** A later quality sample may replace this diagnostic-only readback in the same slot. */
    diagnosticGpuWork?: true;
    /** Include relative device execution span on onGpuWork when diagnostics are active. */
    recordGpuTiming?: true;
  }): Promise<ImageBitmap>;
  dispose(): void;
}

/** The frontend owns placement and publication; this surface borrows inputs until execution settles. */
export interface GpuPreviewPresentationSurface {
  readonly canvas: HTMLCanvasElement;
  present(request: Request): Promise<void>;
  /** Transfer a completed offscreen image to its caller without touching the canvas frontend. */
  capture?(request: Request): Promise<ImageBitmap>;
  /** End the frontend lease; retain the bounded idle image until replacement or retirement. */
  releaseImage?(): void;
  dispose(): void;
}
