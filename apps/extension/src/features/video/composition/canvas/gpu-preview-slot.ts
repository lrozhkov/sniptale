import { createGpuPreviewGroupContents } from './gpu-preview-content';
import {
  beginGpuPreviewPhase,
  createGpuPreviewTiming,
  type GpuPreviewTimingSample,
} from './gpu-preview-timing';
import type { createGpuPreviewSharedRasterStore } from './gpu-preview-shared-raster';
import {
  createSourceImageFilterGpu,
  type SourceImageFilterGpuPrograms,
  type SourceImageFilterReuseKey,
} from '../../../image-filters/gpu';
import type { SourceImageFilterProgram } from '../../../image-filters/plan';
import type { createGlTransitionGpu } from './gl-transition';
import { rasterizeGpuPreviewPaint } from './gpu-preview-primitive';
import { GpuPreviewDeviceError, GpuPreviewValidationError } from './gpu-preview-device-error';
import type {
  GpuPreviewFenceStateObserver,
  GpuPreviewLayer,
  GpuPreviewMaterial,
  GpuPreviewGroup,
  GpuPreviewPaintSource,
  GpuPreviewRgbaSource,
  GpuPreviewSpotlightDimRegion,
} from './gpu-preview-types';
import {
  computePassOccluders,
  createGpuPreviewDrawBounds,
  subtractOpaqueRect,
} from './gpu-preview-bounds';
import { createGpuPreviewFilter, type createGpuPreviewFilterProgram } from './gpu-preview-filter';
import {
  createGpuPreviewCssFilter,
  type createGpuPreviewCssFilterProgram,
} from './gpu-preview-css-filter';
import {
  SPOTLIGHT_COVERAGE_STORAGE_USAGE,
  encodeSpotlightCoveragePass,
  materializeStockDimFromAperture,
  spotlightCoverageInputs,
} from './gpu-preview-spotlight';
import {
  MAX_TEXTURE_BYTES,
  GPU_PREVIEW_UNIFORM_BYTES as UNIFORM_BYTES,
  isGroup,
  isGpuMaterial,
  isPaintSource,
  isRgbaSource,
  isSpotlightDimSource,
  validSize,
  layerValues,
  previewPipelineVariant,
  previewPipelineKey,
  validateGpuPreviewFrame,
  omitLeadingGroupCopies,
  isGpuPreviewGroupCopy,
  isGpuPreviewRetainedRasterCopy,
  needsNativeRgbSource,
  requiresGpuPreviewFilter,
  type Raster,
  type GpuPreviewRequest,
  type PreviewPipelineVariant,
} from './gpu-preview-plan';
type Size = { width: number; height: number };
type Reservation = { release(): void };
type DrawBinding = {
  pipeline: GPURenderPipeline;
  pixels: GPUTextureView;
  mask: GPUTextureView | null;
  clip: GPUTextureView | null;
  group: GPUBindGroup;
};
type DrawUniform = {
  buffer: GPUBuffer;
  reservation: Reservation;
  values: ReturnType<typeof layerValues> | undefined;
  binding: DrawBinding | undefined;
};
// WebGPU IDL flag values; the DOM types omit the GPU*Usage namespace constants.
const TEXTURE_USAGE = 0x01 | 0x02 | 0x04 | 0x10;
const UNIFORM_USAGE = 0x08 | 0x40;
function reuseKeyBase(
  frame: VideoFrame,
  sampleToken: object,
  textureWidth: number,
  textureHeight: number,
  textureFormat: GPUTextureFormat | undefined,
  program: SourceImageFilterProgram,
  preparedNative: boolean
) {
  const visible = frame.visibleRect;
  const colorSpace = frame.colorSpace;
  return {
    sampleToken,
    textureWidth,
    textureHeight,
    textureFormat,
    preparedNative,
    codedWidth: frame.codedWidth,
    codedHeight: frame.codedHeight,
    displayWidth: frame.displayWidth,
    displayHeight: frame.displayHeight,
    frameFormat: frame.format ?? null,
    timestamp: frame.timestamp,
    duration: frame.duration ?? null,
    hasVisibleRect: visible !== null && visible !== undefined,
    visibleX: visible?.x ?? 0,
    visibleY: visible?.y ?? 0,
    visibleWidth: visible?.width ?? 0,
    visibleHeight: visible?.height ?? 0,
    colorPrimaries: colorSpace?.primaries ?? null,
    colorTransfer: colorSpace?.transfer ?? null,
    colorMatrix: colorSpace?.matrix ?? null,
    colorFullRange: colorSpace?.fullRange ?? null,
    logicalWidth: program.logical.width,
    logicalHeight: program.logical.height,
  };
}
function fixedSingleSharpenReuseKey(
  layer: GpuPreviewLayer,
  sourceTexture: GPUTexture,
  program: SourceImageFilterProgram,
  preparedNative: boolean
): SourceImageFilterReuseKey | undefined {
  const imageFilters = layer.imageFilters;
  const sampleToken = imageFilters?.reuseToken;
  const frame = layer.source;
  if (
    imageFilters?.reuseMode === 'static-program' ||
    !sampleToken ||
    typeof sampleToken !== 'object' ||
    !(frame instanceof VideoFrame) ||
    !Number.isFinite(frame.timestamp)
  )
    return undefined;
  const filters = imageFilters.stack.filters;
  if (filters.some((entry) => entry.kind === 'grain')) return undefined;
  const enabled = filters.filter((entry) => entry.enabled);
  if (enabled.length !== 1 || enabled[0]?.kind !== 'sharpen') return undefined;
  const [strength, intensity] = program.steps[0]?.values ?? [];
  if (strength === undefined || intensity === undefined) return undefined;
  return {
    ...reuseKeyBase(
      frame,
      sampleToken,
      sourceTexture.width,
      sourceTexture.height,
      sourceTexture.format,
      program,
      preparedNative
    ),
    strength,
    intensity,
  };
}
function staticProgramReuseKey(
  layer: GpuPreviewLayer,
  textureWidth: number,
  textureHeight: number,
  textureFormat: GPUTextureFormat | undefined,
  program: SourceImageFilterProgram,
  preparedNative: boolean
): SourceImageFilterReuseKey | undefined {
  const imageFilters = layer.imageFilters;
  const sampleToken = imageFilters?.reuseToken;
  const frame = layer.source;
  if (
    imageFilters?.reuseMode !== 'static-program' ||
    !sampleToken ||
    typeof sampleToken !== 'object' ||
    !(frame instanceof VideoFrame) ||
    !Number.isFinite(frame.timestamp) ||
    !program.steps.length ||
    program.steps.some((step) => step.kind === 'grain')
  )
    return undefined;
  return {
    ...reuseKeyBase(
      frame,
      sampleToken,
      textureWidth,
      textureHeight,
      textureFormat,
      program,
      preparedNative
    ),
    staticProgram: true,
    programResult: program.result,
    programScratchCount: program.scratchCount,
    programSteps: program.steps,
  };
}
export async function createGpuPreviewSlot({
  device,
  format,
  sampler,
  reserve,
  sharedRasters,
  readMaterial,
  check,
  drain,
  preparePipelines,
  prepareFilterProgram,
  prepareCssFilterProgram,
  prepareSpotlightCoveragePipeline,
  glTransitions,
  imageFilterPrograms,
  fuseBloom,
  directTransitions,
  measuresGpuWork,
}: {
  glTransitions: ReturnType<typeof createGlTransitionGpu>;
  imageFilterPrograms: SourceImageFilterGpuPrograms;
  fuseBloom: boolean;
  directTransitions: boolean;
  measuresGpuWork: boolean;
  device: GPUDevice;
  format: GPUTextureFormat;
  sampler: GPUSampler;
  sharedRasters: ReturnType<typeof createGpuPreviewSharedRasterStore>;
  readMaterial(source: GpuPreviewMaterial): GPUTexture;
  reserve(bytes: number): Reservation;
  check(signal: AbortSignal): void;
  drain(onFenceState?: GpuPreviewFenceStateObserver): Promise<void>;
  preparePipelines(
    variants: ReadonlyMap<string, PreviewPipelineVariant>,
    signal: AbortSignal
  ): Promise<Map<string, GPURenderPipeline>>;
  prepareFilterProgram(): ReturnType<typeof createGpuPreviewFilterProgram>;
  prepareCssFilterProgram(): ReturnType<typeof createGpuPreviewCssFilterProgram>;
  prepareSpotlightCoveragePipeline(): Promise<GPURenderPipeline | null>;
}) {
  const surface = new OffscreenCanvas(1, 1);
  const context = surface.getContext('webgpu');
  if (!context || !('configure' in context))
    throw new GpuPreviewDeviceError('GPU preview surface is unavailable.');
  const gpuTiming = measuresGpuWork ? createGpuPreviewTiming(device, reserve) : undefined;
  let activeTransferObserver: ((kind: 'upload' | 'texture', bytes: number) => void) | undefined;
  const reportTransfer = (kind: 'upload' | 'texture', bytes: number) => {
    if (!activeTransferObserver) return;
    try {
      activeTransferObserver(kind, bytes);
    } catch {
      // Keep the frame outcome independent of the diagnostic receiver.
    }
  };
  let outputReservation: Reservation | null = null;
  const uniforms: DrawUniform[] = [];
  const textureViews = new WeakMap<GPUTexture, GPUTextureView>();
  type TextureEntry = {
    source: Raster;
    revision: object | string | number | undefined;
    paintKey?: string;
    crop?: GpuPreviewSpotlightDimRegion;
    texture: GPUTexture;
    reservation: Reservation;
    bytes: number;
  };
  const textures = new Map<string, TextureEntry>();
  const groupContents = createGpuPreviewGroupContents();
  const transitionResources: { release(): void }[] = [];
  const pendingPaintRasters: { canvas: OffscreenCanvas; reservation: Reservation }[] = [];
  const coverageTables: { buffer: GPUBuffer; bytes: number; reservation: Reservation }[] = [];
  const pendingCoverageInputs: { texture: GPUTexture; reservation: Reservation; bytes: number }[] =
    [];
  const pendingCoverageFallbacks: { canvas: HTMLCanvasElement; reservation: Reservation }[] = [];
  const pendingTextureUpdates: { key: string; entry: TextureEntry }[] = [];
  const sharedInputs = new Map<
    object,
    {
      source: HTMLCanvasElement;
      lease: NonNullable<ReturnType<typeof sharedRasters.borrow>>;
    }
  >();
  const targets = new Map<
    string,
    { texture: GPUTexture; reservation: Reservation; bytes: number }
  >();
  const adaptPipelineError = (error: unknown): never => {
    if (
      typeof GPUPipelineError !== 'undefined' &&
      error instanceof GPUPipelineError &&
      error.reason === 'internal'
    )
      throw new GpuPreviewDeviceError('GPU preview pipeline device failure.', { cause: error });
    throw error;
  };
  const filterProgram = await prepareFilterProgram().catch((error: unknown) => {
    context.unconfigure();
    return adaptPipelineError(error);
  });
  const filter = createGpuPreviewFilter(device, reserve, filterProgram);
  let cssFilter: Awaited<ReturnType<typeof createGpuPreviewCssFilter>> | null = null;
  let imageFilter: Awaited<ReturnType<typeof createSourceImageFilterGpu>> | null = null;
  const dropTexture = (key: string, entry: TextureEntry) => {
    textures.delete(key);
    entry.texture.destroy();
    entry.reservation.release();
  };
  const releasePendingCoverageInputs = () => {
    for (const entry of pendingCoverageInputs.splice(0)) {
      entry.texture.destroy();
      entry.reservation.release();
    }
    for (const entry of pendingCoverageFallbacks.splice(0)) {
      entry.canvas.width = entry.canvas.height = 0;
      entry.reservation.release();
    }
  };
  const releaseSharedInputs = () => {
    for (const { lease } of sharedInputs.values()) {
      lease.finish?.(false);
      lease.release();
    }
    sharedInputs.clear();
  };
  const clean = () => {
    gpuTiming?.dispose();
    for (const [key, entry] of textures) dropTexture(key, entry);
    for (const entry of targets.values()) {
      entry.texture.destroy();
      entry.reservation.release();
    }
    targets.clear();
    filter.dispose();
    cssFilter?.dispose();
    imageFilter?.dispose();
    for (const entry of uniforms.splice(0)) {
      entry.buffer.destroy();
      entry.reservation.release();
    }
    for (const entry of coverageTables.splice(0)) {
      entry.buffer.destroy();
      entry.reservation.release();
    }
    releasePendingCoverageInputs();
    releaseSharedInputs();
    pendingTextureUpdates.splice(0);
    context.unconfigure();
    outputReservation?.release();
    outputReservation = null;
  };
  const paintRaster = (source: GpuPreviewPaintSource, count: number) => {
    const reservation = reserve(count);
    try {
      const canvas = rasterizeGpuPreviewPaint(source);
      pendingPaintRasters.push({ canvas, reservation });
      return canvas;
    } catch (error) {
      reservation.release();
      throw error;
    }
  };
  const pendingCoverageBytes = () =>
    pendingCoverageInputs.reduce((sum, entry) => sum + entry.bytes, 0);
  const uploadRaster = (
    source: HTMLCanvasElement | OffscreenCanvas | ImageBitmap,
    texture: GPUTexture,
    size: Size
  ) => {
    device.queue.copyExternalImageToTexture({ source }, { texture, premultipliedAlpha: true }, [
      size.width,
      size.height,
    ]);
    reportTransfer('upload', size.width * size.height * 4);
  };
  const rgbaDataEqual = (a: Uint8Array, b: Uint8Array) => {
    if (a.byteLength !== b.byteLength) return false;
    for (let index = 0; index < a.byteLength; index++) if (a[index] !== b[index]) return false;
    return true;
  };
  const uploadRgba = (source: GpuPreviewRgbaSource, texture: GPUTexture) => {
    device.queue.writeTexture(
      { texture },
      source.data.buffer,
      {
        offset: source.data.byteOffset,
        bytesPerRow: source.width * 4,
        rowsPerImage: source.height,
      },
      [source.width, source.height]
    );
    reportTransfer('upload', source.data.byteLength);
  };
  const textureFor = (
    layer: Pick<GpuPreviewLayer, 'source' | 'cache'>,
    path: string,
    encoder: GPUCommandEncoder,
    nextCoverageTable: (bytes: number) => GPUBuffer,
    spotlightCoveragePipeline: GPURenderPipeline | null
  ): GPUTexture => {
    if (layer.source instanceof VideoFrame || isGroup(layer.source))
      throw new Error('GPU source is not a raster.');
    if (isGpuMaterial(layer.source)) return readMaterial(layer.source);
    const key = layer.cache?.key ?? `transient:${path}`;
    const previous = textures.get(key);
    const sameSize =
      !!previous &&
      previous.texture.width === layer.source.width &&
      previous.texture.height === layer.source.height;
    const paintKey = isPaintSource(layer.source) ? JSON.stringify(layer.source.paint) : undefined;
    if (previous && paintKey !== undefined && previous.paintKey === paintKey && sameSize)
      return previous.texture;
    if (
      previous &&
      layer.cache &&
      previous.source === layer.source &&
      previous.revision === layer.cache.revision &&
      sameSize
    )
      return previous.texture;
    if (previous && sameSize && isRgbaSource(previous.source) && isRgbaSource(layer.source)) {
      if (
        (layer.cache && previous.revision === layer.cache.revision) ||
        rgbaDataEqual(previous.source.data, layer.source.data)
      )
        return previous.texture;
      pendingTextureUpdates.push({ key, entry: previous });
      uploadRgba(layer.source, previous.texture);
      previous.source = layer.source;
      previous.revision = layer.cache?.revision;
      return previous.texture;
    }
    // This slot holds the texture through its fence, so a same-size raster can update in place.
    if (
      previous &&
      sameSize &&
      (!previous.texture.format || previous.texture.format === 'rgba8unorm') &&
      !isPaintSource(layer.source) &&
      !isSpotlightDimSource(layer.source) &&
      !isRgbaSource(layer.source) &&
      ((layer.cache &&
        typeof ImageBitmap !== 'undefined' &&
        previous.source instanceof ImageBitmap &&
        layer.source instanceof ImageBitmap) ||
        (!layer.cache &&
          previous.paintKey === undefined &&
          previous.crop === undefined &&
          !isPaintSource(previous.source) &&
          !isSpotlightDimSource(previous.source) &&
          !isRgbaSource(previous.source)))
    ) {
      pendingTextureUpdates.push({ key, entry: previous });
      uploadRaster(layer.source, previous.texture, layer.source);
      previous.source = layer.source;
      previous.revision = layer.cache?.revision;
      return previous.texture;
    }
    if (previous) dropTexture(key, previous);
    validSize(layer.source, device.limits.maxTextureDimension2D);
    const revision = layer.cache?.revision;
    if (
      layer.cache?.deviceShared &&
      revision &&
      typeof revision === 'object' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      layer.source instanceof HTMLCanvasElement
    ) {
      const current = sharedInputs.get(revision);
      if (current?.source === layer.source) return current.lease.texture;
      if (!current) {
        const lease = sharedRasters.borrow(
          layer.source,
          revision,
          activeTransferObserver ? reportTransfer : undefined
        );
        if (lease) {
          sharedInputs.set(revision, { source: layer.source, lease });
          return lease.texture;
        }
      }
    }
    const count = layer.source.width * layer.source.height * 4;
    const textureBytes =
      [...textures.values(), ...targets.values()].reduce((sum, entry) => sum + entry.bytes, 0) +
      pendingCoverageBytes();
    if (isSpotlightDimSource(layer.source) && spotlightCoveragePipeline) {
      const { region, table, outside } = layer.source;
      const inputs = spotlightCoverageInputs(layer.source).map((input) => {
        const previous = input.cache && textures.get(input.cache.key);
        const reused =
          previous?.source === input.canvas &&
          previous.revision === input.cache?.revision &&
          previous.crop?.x === input.region.x &&
          previous.crop?.y === input.region.y &&
          previous.crop?.width === input.region.width &&
          previous.crop?.height === input.region.height;
        return { ...input, previous, reused: reused ? previous.texture : undefined };
      });
      const inputBytes = inputs.reduce(
        (bytes, input) => bytes + (input.reused ? 0 : input.bytes),
        0
      );
      if (count + inputBytes + textureBytes <= MAX_TEXTURE_BYTES) {
        let resultReservation: Reservation | undefined;
        const inputReservations: (Reservation | undefined)[] = [];
        let tableBuffer: GPUBuffer | undefined;
        let admitted = false;
        try {
          resultReservation = reserve(count);
          for (const input of inputs)
            inputReservations.push(input.reused ? undefined : reserve(input.bytes));
          if (inputs.length) tableBuffer = nextCoverageTable(table.byteLength);
          admitted = true;
        } catch {
          for (const pending of inputReservations) pending?.release();
          resultReservation?.release();
        }
        if (admitted && resultReservation) {
          let resultTexture: GPUTexture | undefined;
          try {
            resultTexture = device.createTexture({
              size: [layer.source.width, layer.source.height],
              format: 'rgba8unorm',
              usage: TEXTURE_USAGE,
            });
            reportTransfer('texture', count);
            const [inputTexture, protectionTexture] = inputs.map((input, index) => {
              if (input.reused) return input.reused;
              const { canvas, region: crop, cache, previous } = input;
              const texture = device.createTexture({
                size: [crop.width, crop.height],
                format: 'rgba8unorm',
                usage: TEXTURE_USAGE,
              });
              reportTransfer('texture', input.bytes);
              const entry: TextureEntry = {
                source: canvas,
                revision: cache?.revision,
                crop,
                texture,
                reservation: inputReservations[index]!,
                bytes: input.bytes,
              };
              inputReservations[index] = undefined;
              if (cache) {
                if (previous) dropTexture(cache.key, previous);
                textures.set(cache.key, entry);
                pendingTextureUpdates.push({ key: cache.key, entry });
              } else {
                pendingCoverageInputs.push(entry);
              }
              device.queue.copyExternalImageToTexture(
                { source: canvas, origin: [crop.x, crop.y] },
                { texture, premultipliedAlpha: true },
                [crop.width, crop.height]
              );
              reportTransfer('upload', input.bytes);
              return texture;
            });
            if (tableBuffer)
              device.queue.writeBuffer(
                tableBuffer,
                0,
                table.buffer,
                table.byteOffset,
                table.byteLength
              );
            encodeSpotlightCoveragePass({
              device,
              encoder,
              pipeline: spotlightCoveragePipeline,
              inputTexture,
              ...(protectionTexture ? { protectionTexture } : {}),
              resultTexture,
              tableBuffer,
              region,
              outside,
            });
            const entry: TextureEntry = {
              source: layer.source,
              revision: layer.cache?.revision,
              texture: resultTexture,
              reservation: resultReservation,
              bytes: count,
            };
            textures.set(key, entry);
            pendingTextureUpdates.push({ key, entry });
            return resultTexture;
          } catch (error) {
            resultTexture?.destroy();
            resultReservation.release();
            throw error;
          } finally {
            for (const pending of inputReservations) pending?.release();
          }
        }
      }
    }
    if (count + textureBytes > MAX_TEXTURE_BYTES)
      throw new Error('GPU preview texture budget exceeded.');
    const reservation = reserve(count);
    let texture: GPUTexture | undefined;
    try {
      texture = device.createTexture({
        size: [layer.source.width, layer.source.height],
        format: 'rgba8unorm',
        usage: TEXTURE_USAGE,
      });
      reportTransfer('texture', count);
      if (isRgbaSource(layer.source)) {
        uploadRgba(layer.source, texture);
      } else {
        let upload: HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
        if (isPaintSource(layer.source)) {
          upload = paintRaster(layer.source, count);
        } else if (isSpotlightDimSource(layer.source)) {
          const fallbackReservation = reserve(count);
          try {
            const scratchBytes =
              layer.source.region.width *
              layer.source.region.height *
              (layer.source.protection ? 12 : 8);
            const scratch = scratchBytes > 0 ? reserve(scratchBytes) : undefined;
            let fallbackCanvas: HTMLCanvasElement;
            try {
              fallbackCanvas = materializeStockDimFromAperture(layer.source);
            } finally {
              scratch?.release();
            }
            pendingCoverageFallbacks.push({
              canvas: fallbackCanvas,
              reservation: fallbackReservation,
            });
            upload = fallbackCanvas;
          } catch (error) {
            fallbackReservation.release();
            throw error;
          }
        } else {
          upload = layer.source;
        }
        uploadRaster(upload, texture, layer.source);
      }
      textures.set(key, {
        source: layer.source,
        revision: layer.cache?.revision,
        ...(paintKey === undefined ? {} : { paintKey }),
        texture,
        reservation,
        bytes: count,
      });
      return texture;
    } catch (error) {
      texture?.destroy();
      reservation.release();
      throw error;
    }
  };

  const targetFor = (path: string, output: Size, textureFormat = format, usage = TEXTURE_USAGE) => {
    let target = targets.get(path);
    if (
      target &&
      (target.texture.width !== output.width || target.texture.height !== output.height)
    ) {
      targets.delete(path);
      target.texture.destroy();
      target.reservation.release();
      target = undefined;
    }
    if (target) return target.texture;
    const count = output.width * output.height * 4;
    const textureBytes = [...textures.values(), ...targets.values()].reduce(
      (sum, entry) => sum + entry.bytes,
      0
    );
    if (textureBytes + count + pendingCoverageBytes() > MAX_TEXTURE_BYTES)
      throw new Error('GPU preview texture budget exceeded.');
    const reservation = reserve(count);
    try {
      const texture = device.createTexture({
        size: [output.width, output.height],
        format: textureFormat,
        usage,
      });
      reportTransfer('texture', count);
      targets.set(path, { texture, reservation, bytes: count });
      return texture;
    } catch (error) {
      reservation.release();
      throw error;
    }
  };

  /** Encode child targets before their parent pass without changing frame lifetime authority. */
  const encodeFrame = (
    request: GpuPreviewRequest,
    pipelines: ReadonlyMap<string, GPURenderPipeline>,
    nativeFrames: ReadonlySet<VideoFrame>,
    nativeRasters: ReadonlyMap<VideoFrame, Size>,
    staticFilterFrames: ReturnType<typeof validateGpuPreviewFrame>['staticFilterFrames'],
    packedLayers: ReturnType<typeof validateGpuPreviewFrame>['packedLayers'],
    transitionPlans: ReadonlyMap<
      GpuPreviewGroup,
      {
        composition: NonNullable<GpuPreviewGroup['composition']>;
        prepared: Awaited<ReturnType<typeof glTransitions.prepare>>;
      }
    >,
    imageFilterPlans: ReadonlyMap<GpuPreviewLayer, SourceImageFilterProgram>,
    spotlightCoveragePipeline: GPURenderPipeline | null,
    outputTexture: (() => GPUTexture) | undefined,
    timing: GpuPreviewTimingSample | undefined
  ) => {
    const drawBounds = createGpuPreviewDrawBounds();
    const encoder = device.createCommandEncoder();
    timing?.start(encoder);
    const viewOf = (texture: GPUTexture) => {
      if (!request.retainDraws) return texture.createView();
      let view = textureViews.get(texture);
      if (!view) {
        view = texture.createView();
        textureViews.set(texture, view);
      }
      return view;
    };
    let uniformIndex = 0;
    let coverageTableIndex = 0;
    const nextCoverageTable = (bytes: number) => {
      const slotIndex = coverageTableIndex;
      let entry = coverageTables[slotIndex];
      if (!entry || entry.bytes < bytes) {
        const reservation = reserve(bytes);
        try {
          const buffer = device.createBuffer({
            size: bytes,
            usage: SPOTLIGHT_COVERAGE_STORAGE_USAGE,
          });
          entry?.buffer.destroy();
          entry?.reservation.release();
          entry = { buffer, bytes, reservation };
          coverageTables[slotIndex] = entry;
        } catch (error) {
          reservation.release();
          throw error;
        }
      }
      coverageTableIndex++;
      return entry.buffer;
    };
    const renderedGroups = new Map<GpuPreviewGroup, GPUTexture>();
    const groupFilterPaths = new Map<GpuPreviewGroup, string>();
    const contentKey = groupContents();
    const preparedFrames = new Map<VideoFrame, GPUTexture>();
    // External handles are valid for this encoding only. The common single-video path needs no map.
    let firstSource: VideoFrame | undefined;
    let firstTexture: GPUExternalTexture | undefined;
    let otherTextures: Map<VideoFrame, GPUExternalTexture> | undefined;
    const externalFor = (source: VideoFrame) => {
      if (source === firstSource && firstTexture) return firstTexture;
      const previous = otherTextures?.get(source);
      if (previous) return previous;
      const texture = device.importExternalTexture({ source });
      if (!firstSource) {
        firstSource = source;
        firstTexture = texture;
      } else {
        otherTextures ??= new Map();
        otherTextures.set(source, texture);
      }
      return texture;
    };
    const nativeRaster = (frame: VideoFrame) => {
      const size = nativeRasters.get(frame);
      if (!size) throw new Error('GPU preview source raster is unavailable.');
      return size;
    };
    const frameFiltered = new Map<
      VideoFrame,
      Map<NonNullable<GpuPreviewLayer['imageFilters']>, GPUTexture>
    >();
    let reusedStaticFilters: Map<GpuPreviewLayer, GPUTexture> | undefined;
    const frameRasters = new Map<GpuPreviewLayer['source'], GPUTexture>();
    const rasterFor = (layer: Pick<GpuPreviewLayer, 'source' | 'cache'>, path: string) => {
      const previous = !layer.cache && frameRasters.get(layer.source);
      if (previous) return previous;
      const texture = textureFor(
        layer,
        path,
        encoder,
        nextCoverageTable,
        spotlightCoveragePipeline
      );
      if (!layer.cache) frameRasters.set(layer.source, texture);
      return texture;
    };
    const tryReuseStaticFilter = (
      layer: GpuPreviewLayer,
      frame: VideoFrame,
      path: string,
      sourceTargetKey: string,
      program: SourceImageFilterProgram,
      preparedNative: boolean
    ): GPUTexture | undefined => {
      if (!outputTexture || !imageFilter) return undefined;
      const sourceTarget = targets.get(sourceTargetKey);
      const expectedFormat = sourceTarget ? sourceTarget.texture.format : format;
      const size = nativeRaster(frame);
      const reuseKey = staticProgramReuseKey(
        layer,
        size.width,
        size.height,
        expectedFormat,
        program,
        preparedNative
      );
      return reuseKey
        ? imageFilter.tryReuse(path, size.width, size.height, expectedFormat, program, reuseKey)
        : undefined;
    };
    function textureForGroup(
      group: GpuPreviewGroup,
      path: string,
      inGlTransition: boolean
    ): GPUTexture {
      const existing = renderedGroups.get(group);
      if (existing) return existing;
      const target = targetFor(path, group.output);
      drawGroup(group, path, target, inGlTransition);
      renderedGroups.set(group, target);
      return target;
    }
    function drawGroup(
      group: GpuPreviewGroup,
      path: string,
      destination: GPUTexture,
      inGlTransition: boolean
    ) {
      const transition = transitionPlans.get(group);
      if (!transition) {
        renderLayers(
          group.layers,
          group.output,
          group.logical,
          path,
          destination,
          0,
          inGlTransition
        );
        return;
      }
      const endpoint = (index: 0 | 1) => {
        const layer = group.layers[index]!;
        if (directTransitions && isGpuPreviewGroupCopy(layer, group))
          return textureForGroup(layer.source, path + '/' + index, true);
        if (directTransitions && isGpuPreviewRetainedRasterCopy(layer, group))
          return rasterFor(layer, path + '/' + index);
        const target = targetFor(path + (index === 0 ? '/gl-from' : '/gl-to'), group.output);
        renderLayers([layer], group.output, group.logical, path, target, index, true);
        return target;
      };
      transitionResources.push(
        glTransitions.encode({
          encoder,
          prepared: transition.prepared,
          selection: transition.composition.selection,
          progress: transition.composition.progress,
          ratio: group.logical.width / group.logical.height,
          from: endpoint(0),
          to: endpoint(1),
          destination,
        })
      );
    }
    const renderLayers = (
      layers: readonly GpuPreviewLayer[],
      output: Size,
      logical: Size,
      prefix: string,
      destination: GPUTexture,
      startIndex = 0,
      inGlTransition = false
    ) => {
      const sources = layers.map((layer, index) => {
        const path = `${prefix}/${index + startIndex}`;
        const imageFilterPlan = imageFilterPlans.get(layer);
        const filterFrame = layer.source instanceof VideoFrame ? layer.source : undefined;
        const filterDescriptor = imageFilterPlan && filterFrame ? layer.imageFilters : undefined;
        let reusedStatic = reusedStaticFilters?.get(layer);
        if (
          !reusedStatic &&
          !inGlTransition &&
          imageFilterPlan &&
          filterFrame &&
          !preparedFrames.has(filterFrame)
        ) {
          const usage = staticFilterFrames?.get(filterFrame);
          if (
            usage?.unique &&
            !usage.inGlTransition &&
            usage.layer === layer &&
            usage.path === path
          )
            reusedStatic = tryReuseStaticFilter(
              layer,
              filterFrame,
              path,
              `${path}/decoded`,
              imageFilterPlan,
              false
            );
        }
        const reusedFrameFilter =
          !reusedStatic && filterFrame && filterDescriptor
            ? frameFiltered.get(filterFrame)?.get(filterDescriptor)
            : undefined;
        let source: GPUTexture;
        if (reusedStatic) source = reusedStatic;
        else if (reusedFrameFilter) source = reusedFrameFilter;
        else if (isGroup(layer.source)) {
          source = textureForGroup(layer.source, path, inGlTransition);
        } else if (layer.source instanceof VideoFrame) {
          const prepared = preparedFrames.get(layer.source);
          if (prepared) source = prepared;
          else {
            if (
              !requiresGpuPreviewFilter(layer) &&
              !layer.cssFilter &&
              !imageFilterPlans.has(layer)
            )
              return externalFor(layer.source);
            const size = nativeRaster(layer.source);
            source = targetFor(`${path}/decoded`, size);
            renderLayers(
              [
                {
                  source: layer.source,
                  rect: { x: 0, y: 0, ...size },
                  inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
                },
              ],
              size,
              size,
              `${path}/decoded`,
              source
            );
          }
        } else source = rasterFor(layer, path);
        if (!reusedStatic && !reusedFrameFilter && imageFilterPlan) {
          if (!imageFilter) throw new Error('GPU source image filter is unavailable.');
          const preparedNative =
            layer.source instanceof VideoFrame && preparedFrames.get(layer.source) === source;
          const reuseKey = outputTexture
            ? inGlTransition
              ? fixedSingleSharpenReuseKey(layer, source, imageFilterPlan, preparedNative)
              : staticProgramReuseKey(
                  layer,
                  source.width,
                  source.height,
                  source.format,
                  imageFilterPlan,
                  preparedNative
                )
            : undefined;
          const filtered = imageFilter.encode(encoder, source, path, imageFilterPlan, reuseKey);
          if (filterFrame && filterDescriptor) {
            let byDescriptor = frameFiltered.get(filterFrame);
            if (!byDescriptor) {
              byDescriptor = new Map();
              frameFiltered.set(filterFrame, byDescriptor);
            }
            byDescriptor.set(filterDescriptor, filtered);
          }
          source = filtered;
        }
        if (layer.cssFilter) {
          if (!cssFilter) throw new Error('GPU preview CSS filter is unavailable.');
          source = cssFilter.prepare(encoder, source, path, layer.cssFilter);
        }
        if (requiresGpuPreviewFilter(layer)) {
          let filterPath = path;
          let content: string | undefined;
          if (isGroup(layer.source) && !layer.cssFilter && !imageFilterPlan) {
            filterPath = groupFilterPaths.get(layer.source) ?? path;
            groupFilterPaths.set(layer.source, filterPath);
            content = contentKey(layer.source);
          }
          source = filter.prepare(encoder, source, filterPath, content);
        }
        return viewOf(source);
      });
      const masks = layers.map((layer, index) =>
        layer.alphaMask
          ? viewOf(rasterFor(layer.alphaMask, `${prefix}/${index + startIndex}/alpha-mask`))
          : null
      );
      const operationClips = layers.map((layer, index) =>
        layer.operationClip
          ? viewOf(rasterFor(layer.operationClip, `${prefix}/${index + startIndex}/operation-clip`))
          : null
      );
      const begin = (loadOp: GPULoadOp) =>
        encoder.beginRenderPass({
          colorAttachments: [
            {
              view: destination.createView(),
              loadOp,
              storeOp: 'store',
              clearValue: [0, 0, 0, 0],
            },
          ],
        });
      let pass = begin('clear');
      const passOccluders = computePassOccluders(layers, output, logical, (layer) =>
        imageFilterPlans.has(layer)
      );
      let destinationCoverage: [number, number, number, number] = [0, 0, 0, 0];
      layers.forEach((layer, index) => {
        const scissor = drawBounds(layer, output, logical, destinationCoverage);
        if (layer.blend !== 'mask' && layer.blend !== 'erase' && layer.blend !== 'atop') {
          const [x, y, width, height] = destinationCoverage;
          if (width === 0 || height === 0) destinationCoverage = scissor;
          else if (scissor[2] > 0 && scissor[3] > 0) {
            const left = Math.min(x, scissor[0]),
              top = Math.min(y, scissor[1]);
            destinationCoverage = [
              left,
              top,
              Math.max(x + width, scissor[0] + scissor[2]) - left,
              Math.max(y + height, scissor[1] + scissor[3]) - top,
            ];
          }
        }
        const occluder = passOccluders[index] ?? null;
        const strips = occluder ? subtractOpaqueRect(scissor, occluder) : [scissor];
        if (!strips.length) return;
        const slot = uniformIndex++;
        let uniform = uniforms[slot];
        if (!uniform) {
          const reservation = reserve(UNIFORM_BYTES);
          try {
            uniform = {
              buffer: device.createBuffer({ size: UNIFORM_BYTES, usage: UNIFORM_USAGE }),
              reservation,
              values: undefined,
              binding: undefined,
            };
            uniforms.push(uniform);
          } catch (error) {
            reservation.release();
            throw error;
          }
        }
        const preparedNative =
          layer.source instanceof VideoFrame && preparedFrames.has(layer.source);
        const samplingLayer =
          preparedNative &&
          !requiresGpuPreviewFilter(layer) &&
          !layer.cssFilter &&
          !imageFilterPlans.has(layer)
            ? { ...layer, clampSourceEdges: ['left', 'top', 'right', 'bottom'] as const }
            : layer;
        const packed = packedLayers?.get(`${prefix}/${index + startIndex}`);
        const values =
          packed?.layer === samplingLayer
            ? packed.values
            : layerValues(samplingLayer, output, logical);
        const previous = uniform.values;
        if (!request.retainDraws || !previous || !values.every((value, i) => value === previous[i]))
          device.queue.writeBuffer(uniform.buffer, 0, values);
        uniform.values = request.retainDraws ? values : undefined;
        const external =
          layer.source instanceof VideoFrame &&
          !preparedNative &&
          !requiresGpuPreviewFilter(layer) &&
          !layer.cssFilter &&
          !imageFilterPlans.has(layer);
        const pipeline = pipelines.get(previewPipelineKey(previewPipelineVariant(layer, external)));
        const pixels = sources[index];
        const mask = masks[index] ?? null;
        const clip = operationClips[index] ?? null;
        if (!pipeline || !pixels) throw new Error('GPU preview pipeline is unavailable.');
        let backdrop: GPUTextureView | undefined;
        if (
          layer.blend === 'multiply' ||
          layer.blend === 'overlay' ||
          layer.blend === 'difference'
        ) {
          pass.end();
          const copy = targetFor(prefix + '/backdrop', output, destination.format);
          encoder.copyTextureToTexture({ texture: destination }, { texture: copy }, output);
          backdrop = viewOf(copy);
          pass = begin('load');
        }
        pass.setPipeline(pipeline);
        const existing = !backdrop && uniform.binding;
        if (
          request.retainDraws &&
          !external &&
          existing &&
          existing.pipeline === pipeline &&
          existing.pixels === pixels &&
          existing.mask === mask &&
          existing.clip === clip
        ) {
          pass.setBindGroup(0, existing.group);
        } else {
          const group = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: uniform.buffer } },
              { binding: 1, resource: sampler },
              { binding: 2, resource: pixels },
              ...(mask ? [{ binding: 3, resource: mask }] : []),
              ...(backdrop ? [{ binding: 5, resource: backdrop }] : []),
              ...(clip ? [{ binding: 4, resource: clip }] : []),
            ],
          });
          // Imported video textures belong to this frame, including on a static camera hold.
          uniform.binding =
            request.retainDraws && !external && !backdrop
              ? { pipeline, pixels: pixels as GPUTextureView, mask, clip, group }
              : undefined;
          pass.setBindGroup(0, group);
        }
        const vertices = layer.border ? 24 : 3;
        for (const strip of strips) {
          pass.setScissorRect(...strip);
          pass.draw(vertices);
        }
      });
      pass.end();
    };
    let nativeIndex = 0;
    for (const source of nativeFrames) {
      if (needsNativeRgbSource(source)) {
        const path = `native:${nativeIndex}`;
        const usage = staticFilterFrames?.get(source);
        const program =
          usage?.unique && !usage.inGlTransition ? imageFilterPlans.get(usage.layer) : undefined;
        const reused = program
          ? tryReuseStaticFilter(usage!.layer, source, usage!.path, path, program, true)
          : undefined;
        if (reused) {
          reusedStaticFilters ??= new Map();
          reusedStaticFilters.set(usage!.layer, reused);
        } else {
          const size = nativeRaster(source);
          const target = targetFor(path, size);
          renderLayers(
            [{ source, rect: { x: 0, y: 0, ...size }, inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1] }],
            size,
            size,
            path,
            target
          );
          preparedFrames.set(source, target);
        }
      }
      nativeIndex++;
    }
    const destination = outputTexture ? outputTexture() : context.getCurrentTexture();
    const root = request.layers.length === 1 ? request.layers[0] : undefined;
    if (
      directTransitions &&
      root &&
      isGpuPreviewGroupCopy(root, request) &&
      root.source.composition
    ) {
      drawGroup(root.source, '/0', destination, false);
    } else {
      renderLayers(request.layers, request.output, request.logical, '', destination);
    }
    for (let i = uniformIndex; i < uniforms.length; i++) {
      uniforms[i]!.binding = undefined;
      uniforms[i]!.values = undefined;
    }
    timing?.finish(encoder);
    return encoder.finish();
  };

  return {
    clean,
    cancelDiagnosticReadback: gpuTiming?.cancelDiagnosticReadback,
    hasPendingQualityReadback: gpuTiming?.hasPendingQualityReadback,
    async render(
      request: GpuPreviewRequest,
      releaseEncoding: () => void,
      outputTexture?: () => GPUTexture
    ) {
      check(request.signal);
      let plan = validateGpuPreviewFrame(
        request,
        device.limits.maxTextureDimension2D,
        fuseBloom,
        directTransitions
      );
      const normalized = omitLeadingGroupCopies(request);
      if (normalized !== request) {
        request = normalized;
        plan = validateGpuPreviewFrame(
          request,
          device.limits.maxTextureDimension2D,
          fuseBloom,
          directTransitions
        );
      }
      device.pushErrorScope('validation');
      let scopeOpen = true;
      let completed = false;
      let timing: GpuPreviewTimingSample | undefined;
      const rawObserve = request.observePhase;
      activeTransferObserver =
        rawObserve &&
        'recordGpuTransfer' in rawObserve &&
        typeof rawObserve.recordGpuTransfer === 'function'
          ? (rawObserve.recordGpuTransfer as (kind: 'upload' | 'texture', bytes: number) => void)
          : undefined;
      try {
        const pipelines = await preparePipelines(plan.pipelines, request.signal);
        const preparedTransitions = await Promise.allSettled(
          [...plan.glTransitions].map(async ([group, composition], index) => {
            const prepared = await glTransitions.prepare(composition.selection, {
              width: group.output.width,
              height: group.output.height,
              ratio: group.logical.width / group.logical.height,
              mixTexture: () => {
                const key = `transition-mix:${index}`;
                const texture = targetFor(key, group.output, 'rgba8unorm', 0x04 | 0x08);
                plan.targetKeys.add(key);
                return texture;
              },
              retain: (resource) => transitionResources.push(resource),
            });
            return [group, { composition, prepared }] as const;
          })
        );
        const transitionPlans = new Map(
          preparedTransitions.map((result) => {
            if (result.status === 'rejected') throw result.reason;
            return result.value;
          })
        );
        if (!cssFilter && plan.hasCssFilter)
          cssFilter = createGpuPreviewCssFilter(
            device,
            reserve,
            await prepareCssFilterProgram().catch(adaptPipelineError)
          );
        if (plan.imageFilters.size) {
          if (!imageFilter)
            imageFilter = await createSourceImageFilterGpu(
              device,
              reserve,
              imageFilterPrograms
            ).catch(adaptPipelineError);
          await imageFilter.prepare(plan.imageFilters.values()).catch(adaptPipelineError);
        }
        const spotlightCoveragePipeline = plan.hasSpotlightDim
          ? await prepareSpotlightCoveragePipeline()
          : null;
        check(request.signal);
        filter.beginFrame();
        cssFilter?.beginFrame();
        imageFilter?.beginFrame();
        if (
          !outputTexture &&
          (surface.width !== request.output.width ||
            surface.height !== request.output.height ||
            !outputReservation)
        ) {
          context.unconfigure();
          outputReservation?.release();
          outputReservation = null;
          outputReservation = reserve(request.output.width * request.output.height * 8);
          surface.width = request.output.width;
          surface.height = request.output.height;
          context.configure({ device, format, usage: 0x01 | 0x10, alphaMode: 'premultiplied' });
        }
        for (const [key, entry] of textures)
          if (!plan.retainedKeys.has(key)) dropTexture(key, entry);
        for (const [key, entry] of targets)
          if (!plan.targetKeys.has(key)) {
            targets.delete(key);
            entry.texture.destroy();
            entry.reservation.release();
          }
        if (request.onGpuWork)
          timing = gpuTiming?.begin(
            request.signal,
            request.onGpuWork,
            request.diagnosticGpuWork ? 'diagnostic' : 'quality',
            request.recordGpuTiming === true
          );
        const finishEncoding = beginGpuPreviewPhase(request.observePhase, 'gpuEncode');
        try {
          device.queue.submit([
            encodeFrame(
              request,
              pipelines,
              plan.nativeFrames,
              plan.nativeRasters,
              plan.staticFilterFrames,
              plan.packedLayers,
              transitionPlans,
              plan.imageFilters,
              spotlightCoveragePipeline,
              outputTexture,
              timing
            ),
          ]);
          finishEncoding?.('completed');
        } catch (error) {
          finishEncoding?.('failed');
          throw error;
        }
        request.onSubmitted?.();
        scopeOpen = false;
        // Both completions retain borrowed sources; a rejection must not release the other barrier.
        const finishFence = beginGpuPreviewPhase(request.observePhase, 'gpuFence');
        const fence = drain(request.observeFenceState);
        const finishValidation = beginGpuPreviewPhase(request.observePhase, 'gpuValidation');
        const observeBarriers = request.observeBarriers;
        const notifyBarrier = observeBarriers
          ? (barrier: 'fence' | 'validation', outcome: 'completed' | 'failed') => {
              try {
                observeBarriers(barrier, outcome);
              } catch {
                // Keep the frame outcome independent of the diagnostic receiver.
              }
            }
          : undefined;
        const errorScope = Promise.resolve().then(() => {
          try {
            return device.popErrorScope();
          } finally {
            releaseEncoding();
          }
        });
        const [submitted, validation] = await Promise.allSettled([
          finishFence || notifyBarrier
            ? fence.then(
                () => {
                  finishFence?.('completed');
                  notifyBarrier?.('fence', 'completed');
                },
                (error: unknown) => {
                  finishFence?.('failed');
                  notifyBarrier?.('fence', 'failed');
                  throw error;
                }
              )
            : fence,
          finishValidation || notifyBarrier
            ? errorScope.then(
                (error) => {
                  const outcome = error ? 'failed' : 'completed';
                  finishValidation?.(outcome);
                  notifyBarrier?.('validation', outcome);
                  return error;
                },
                (error: unknown) => {
                  finishValidation?.('failed');
                  notifyBarrier?.('validation', 'failed');
                  throw error;
                }
              )
            : errorScope,
        ]);
        if (submitted.status === 'rejected') throw submitted.reason;
        if (validation.status === 'rejected') throw validation.reason;
        const error = validation.value;
        if (error) throw new GpuPreviewValidationError(error.message, { cause: error });
        if (sharedInputs.size) {
          const finishShared = beginGpuPreviewPhase(request.observePhase, 'gpuSharedInputs');
          try {
            for (const { lease } of sharedInputs.values()) lease.finish?.(true);
            for (const { lease } of sharedInputs.values())
              if (!(await lease.ready))
                throw new GpuPreviewValidationError('Shared GPU raster unavailable.');
            finishShared?.('completed');
          } catch (error) {
            finishShared?.('failed');
            throw error;
          }
        }
        check(request.signal);
        const result = outputTexture ? undefined : surface.transferToImageBitmap();
        completed = true;
        // A timestamp map must not be a predecessor of this frame's queue fence or validation.
        timing?.submitted();
        return result;
      } finally {
        activeTransferObserver = undefined;
        if (!completed) timing?.cancel();
        // A failed encode can still contain texture uploads; drain before borrowed frames or resources leave scope.
        try {
          if (scopeOpen) await drain();
        } finally {
          try {
            if (scopeOpen) {
              let validation: Promise<GPUError | null>;
              try {
                validation = device.popErrorScope();
              } finally {
                releaseEncoding();
              }
              await validation;
            }
          } finally {
            if (!completed)
              for (const uniform of uniforms) {
                uniform.binding = undefined;
                uniform.values = undefined;
              }
            for (const resource of transitionResources.splice(0)) resource.release();
            for (const retained of pendingPaintRasters.splice(0)) {
              retained.canvas.width = retained.canvas.height = 0;
              retained.reservation.release();
            }
            releasePendingCoverageInputs();
            releaseSharedInputs();
            for (const pending of pendingTextureUpdates.splice(0)) {
              if (!completed && textures.get(pending.key) === pending.entry)
                dropTexture(pending.key, pending.entry);
            }
            filter.endFrame(completed);
            cssFilter?.endFrame();
            imageFilter?.endFrame(completed);
          }
        }
      }
    },
  };
}
