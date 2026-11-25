import { createGpuPreviewGroupContents } from './gpu-preview-content';
import {
  createSourceImageFilterGpu,
  type SourceImageFilterGpuPrograms,
  type SourceImageFilterReuseKey,
} from '../../../image-filters/gpu';
import type { SourceImageFilterProgram } from '../../../image-filters/plan';
import type { createGlTransitionGpu } from './gl-transition';
import { rasterizeGpuPreviewPaint } from './gpu-preview-primitive';
import { GpuPreviewDeviceError, GpuPreviewValidationError } from './gpu-preview-device-error';
import type { GpuPreviewLayer, GpuPreviewGroup, GpuPreviewPaintSource } from './gpu-preview-types';
import { createGpuPreviewDrawBounds } from './gpu-preview-bounds';
import { createGpuPreviewFilter } from './gpu-preview-filter';
import { createGpuPreviewCssFilter } from './gpu-preview-css-filter';
import {
  SPOTLIGHT_COVERAGE_STORAGE_USAGE,
  SPOTLIGHT_COVERAGE_TABLE_BYTES,
  encodeSpotlightCoveragePass,
  materializeStockDimFromAperture,
} from './gpu-preview-spotlight';
import {
  MAX_TEXTURE_BYTES,
  GPU_PREVIEW_UNIFORM_BYTES as UNIFORM_BYTES,
  isGroup,
  isPaintSource,
  isSpotlightDimSource,
  validSize,
  layerValues,
  previewPipelineVariant,
  previewPipelineKey,
  validateGpuPreviewFrame,
  omitLeadingGroupCopies,
  needsNativeRgbSource,
  requiresGpuPreviewFilter,
  type Raster,
  type GpuPreviewRequest,
  type PreviewPipelineVariant,
} from './gpu-preview-plan';
type Size = { width: number; height: number };
type Reservation = { release(): void };
// WebGPU IDL flag values; the DOM types omit the GPU*Usage namespace constants.
const TEXTURE_USAGE = 0x02 | 0x04 | 0x10;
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
  check,
  drain,
  preparePipelines,
  prepareSpotlightCoveragePipeline,
  glTransitions,
  imageFilterPrograms,
  fuseBloom,
}: {
  glTransitions: ReturnType<typeof createGlTransitionGpu>;
  imageFilterPrograms: SourceImageFilterGpuPrograms;
  fuseBloom: boolean;
  device: GPUDevice;
  format: GPUTextureFormat;
  sampler: GPUSampler;
  reserve(bytes: number): Reservation;
  check(signal: AbortSignal): void;
  drain(): Promise<void>;
  preparePipelines(
    variants: ReadonlyMap<string, PreviewPipelineVariant>,
    signal: AbortSignal
  ): Promise<Map<string, GPURenderPipeline>>;
  prepareSpotlightCoveragePipeline(): Promise<GPURenderPipeline | null>;
}) {
  const surface = new OffscreenCanvas(1, 1);
  const context = surface.getContext('webgpu');
  if (!context || !('configure' in context))
    throw new GpuPreviewDeviceError('GPU preview surface is unavailable.');
  let outputReservation: Reservation | null = null;
  const uniforms: { buffer: GPUBuffer; reservation: Reservation }[] = [];
  type TextureEntry = {
    source: Raster;
    revision: object | string | number | undefined;
    paintKey?: string;
    texture: GPUTexture;
    reservation: Reservation;
    bytes: number;
  };
  const textures = new Map<string, TextureEntry>();
  const groupContents = createGpuPreviewGroupContents();
  const transitionResources: { release(): void }[] = [];
  const pendingPaintRasters: { canvas: OffscreenCanvas; reservation: Reservation }[] = [];
  const coverageTables: { buffer: GPUBuffer; reservation: Reservation }[] = [];
  const pendingCoverageInputs: { texture: GPUTexture; reservation: Reservation; bytes: number }[] =
    [];
  const pendingCoverageFallbacks: { canvas: HTMLCanvasElement; reservation: Reservation }[] = [];
  const pendingCoverageTextures: { key: string; entry: TextureEntry }[] = [];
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
  const filter = await createGpuPreviewFilter(device, reserve).catch((error: unknown) => {
    context.unconfigure();
    return adaptPipelineError(error);
  });
  let cssFilter: Awaited<ReturnType<typeof createGpuPreviewCssFilter>> | null = null;
  let imageFilter: Awaited<ReturnType<typeof createSourceImageFilterGpu>> | null = null;
  const dropTexture = (key: string, entry: TextureEntry) => {
    textures.delete(key);
    entry.texture.destroy();
    entry.reservation.release();
  };
  const clean = () => {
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
    for (const entry of pendingCoverageInputs.splice(0)) {
      entry.texture.destroy();
      entry.reservation.release();
    }
    for (const entry of pendingCoverageFallbacks.splice(0)) {
      entry.canvas.width = entry.canvas.height = 0;
      entry.reservation.release();
    }
    pendingCoverageTextures.splice(0);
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
  const textureFor = (
    layer: Pick<GpuPreviewLayer, 'source' | 'cache'>,
    path: string,
    encoder: GPUCommandEncoder,
    nextCoverageTable: () => GPUBuffer,
    spotlightCoveragePipeline: GPURenderPipeline | null
  ): GPUTexture => {
    if (layer.source instanceof VideoFrame || isGroup(layer.source))
      throw new Error('GPU source is not a raster.');
    const key = layer.cache?.key ?? `transient:${path}`;
    const previous = textures.get(key);
    const paintKey = isPaintSource(layer.source) ? JSON.stringify(layer.source.paint) : undefined;
    if (
      previous &&
      paintKey !== undefined &&
      previous.paintKey === paintKey &&
      previous.texture.width === layer.source.width &&
      previous.texture.height === layer.source.height
    )
      return previous.texture;
    if (
      previous &&
      layer.cache &&
      previous.source === layer.source &&
      previous.revision === layer.cache.revision &&
      previous.texture.width === layer.source.width &&
      previous.texture.height === layer.source.height
    )
      return previous.texture;
    if (previous) dropTexture(key, previous);
    validSize(layer.source, device.limits.maxTextureDimension2D);
    const count = layer.source.width * layer.source.height * 4;
    const textureBytes =
      [...textures.values(), ...targets.values()].reduce((sum, entry) => sum + entry.bytes, 0) +
      pendingCoverageBytes();
    if (isSpotlightDimSource(layer.source) && spotlightCoveragePipeline) {
      const hasArea = layer.source.region.width > 0 && layer.source.region.height > 0;
      const inputCount = hasArea ? layer.source.region.width * layer.source.region.height * 4 : 0;
      if (count + inputCount + textureBytes <= MAX_TEXTURE_BYTES) {
        let resultReservation: Reservation | undefined;
        let inputReservation: Reservation | undefined;
        let tableBuffer: GPUBuffer | undefined;
        let admitted = false;
        try {
          resultReservation = reserve(count);
          if (hasArea) {
            inputReservation = reserve(inputCount);
            tableBuffer = nextCoverageTable();
          }
          admitted = true;
        } catch {
          inputReservation?.release();
          resultReservation?.release();
        }
        if (admitted && resultReservation) {
          let resultTexture: GPUTexture | undefined;
          let inputTexture: GPUTexture | undefined;
          try {
            resultTexture = device.createTexture({
              size: [layer.source.width, layer.source.height],
              format: 'rgba8unorm',
              usage: TEXTURE_USAGE,
            });
            if (hasArea && inputReservation && tableBuffer) {
              inputTexture = device.createTexture({
                size: [layer.source.region.width, layer.source.region.height],
                format: 'rgba8unorm',
                usage: TEXTURE_USAGE,
              });
              pendingCoverageInputs.push({
                texture: inputTexture,
                reservation: inputReservation,
                bytes: inputCount,
              });
              inputReservation = undefined;
              device.queue.copyExternalImageToTexture(
                {
                  source: layer.source.aperture,
                  origin: [layer.source.region.x, layer.source.region.y],
                },
                { texture: inputTexture, premultipliedAlpha: true },
                [layer.source.region.width, layer.source.region.height]
              );
              device.queue.writeBuffer(
                tableBuffer,
                0,
                layer.source.table.buffer,
                layer.source.table.byteOffset,
                layer.source.table.byteLength
              );
            }
            encodeSpotlightCoveragePass({
              device,
              encoder,
              pipeline: spotlightCoveragePipeline,
              inputTexture,
              resultTexture,
              tableBuffer,
              region: layer.source.region,
              outside: layer.source.outside,
            });
            const entry: TextureEntry = {
              source: layer.source,
              revision: layer.cache?.revision,
              texture: resultTexture,
              reservation: resultReservation,
              bytes: count,
            };
            textures.set(key, entry);
            pendingCoverageTextures.push({ key, entry });
            return resultTexture;
          } catch (error) {
            resultTexture?.destroy();
            resultReservation.release();
            inputReservation?.release();
            throw error;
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
      let upload: HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
      if (isPaintSource(layer.source)) {
        upload = paintRaster(layer.source, count);
      } else if (isSpotlightDimSource(layer.source)) {
        const fallbackReservation = reserve(count);
        try {
          const scratchBytes = layer.source.region.width * layer.source.region.height * 8;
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
      device.queue.copyExternalImageToTexture(
        { source: upload },
        { texture, premultipliedAlpha: true },
        [layer.source.width, layer.source.height]
      );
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

  /** Encode child targets before their parent pass without changing frame lifetime authority. */
  const encodeFrame = (
    request: GpuPreviewRequest,
    pipelines: ReadonlyMap<string, GPURenderPipeline>,
    nativeFrames: ReadonlySet<VideoFrame>,
    staticFilterFrames: ReturnType<typeof validateGpuPreviewFrame>['staticFilterFrames'],
    transitionPlans: ReadonlyMap<
      GpuPreviewGroup,
      {
        composition: NonNullable<GpuPreviewGroup['composition']>;
        prepared: Awaited<ReturnType<typeof glTransitions.prepare>>;
      }
    >,
    imageFilterPlans: ReadonlyMap<GpuPreviewLayer, SourceImageFilterProgram>,
    spotlightCoveragePipeline: GPURenderPipeline | null,
    outputTexture?: () => GPUTexture
  ) => {
    const drawBounds = createGpuPreviewDrawBounds();
    const encoder = device.createCommandEncoder();
    let uniformIndex = 0;
    let coverageTableIndex = 0;
    const nextCoverageTable = () => {
      const slotIndex = coverageTableIndex;
      let entry = coverageTables[slotIndex];
      if (!entry) {
        const reservation = reserve(SPOTLIGHT_COVERAGE_TABLE_BYTES);
        try {
          entry = {
            buffer: device.createBuffer({
              size: SPOTLIGHT_COVERAGE_TABLE_BYTES,
              usage: SPOTLIGHT_COVERAGE_STORAGE_USAGE,
            }),
            reservation,
          };
          coverageTables.push(entry);
        } catch (error) {
          reservation.release();
          throw error;
        }
      }
      coverageTableIndex++;
      return entry.buffer;
    };
    const renderedGroups = new Map<GpuPreviewGroup, GPUTexture>();
    const contentKey = groupContents();
    const preparedFrames = new Map<VideoFrame, GPUTexture>();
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
    const targetFor = (path: string, output: Size) => {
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
          format,
          usage: TEXTURE_USAGE,
        });
        targets.set(path, { texture, reservation, bytes: count });
        return texture;
      } catch (error) {
        reservation.release();
        throw error;
      }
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
      const reuseKey = staticProgramReuseKey(
        layer,
        frame.displayWidth,
        frame.displayHeight,
        expectedFormat,
        program,
        preparedNative
      );
      return reuseKey
        ? imageFilter.tryReuse(
            path,
            frame.displayWidth,
            frame.displayHeight,
            expectedFormat,
            program,
            reuseKey
          )
        : undefined;
    };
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
          const group = layer.source;
          source = renderedGroups.get(group) ?? targetFor(path, group.output);
          if (!renderedGroups.has(group)) {
            const transition = transitionPlans.get(group);
            if (transition) {
              const from = targetFor(`${path}/gl-from`, group.output),
                to = targetFor(`${path}/gl-to`, group.output);
              renderLayers([group.layers[0]!], group.output, group.logical, path, from, 0, true);
              renderLayers([group.layers[1]!], group.output, group.logical, path, to, 1, true);
              transitionResources.push(
                glTransitions.encode({
                  encoder,
                  prepared: transition.prepared,
                  selection: transition.composition.selection,
                  progress: transition.composition.progress,
                  ratio: group.logical.width / group.logical.height,
                  from,
                  to,
                  destination: source,
                })
              );
            } else
              renderLayers(
                group.layers,
                group.output,
                group.logical,
                path,
                source,
                0,
                inGlTransition
              );
            renderedGroups.set(group, source);
          }
        } else if (layer.source instanceof VideoFrame) {
          const prepared = preparedFrames.get(layer.source);
          if (prepared) source = prepared;
          else {
            if (
              !requiresGpuPreviewFilter(layer) &&
              !layer.cssFilter &&
              !imageFilterPlans.has(layer)
            )
              return device.importExternalTexture({
                source: layer.source,
              });
            const size = {
              width: layer.source.displayWidth,
              height: layer.source.displayHeight,
            };
            validSize(size, device.limits.maxTextureDimension2D);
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
        if (requiresGpuPreviewFilter(layer))
          source = filter.prepare(
            encoder,
            source,
            path,
            isGroup(layer.source) && !layer.cssFilter && !imageFilterPlan
              ? contentKey(layer.source)
              : undefined
          );
        return source.createView();
      });
      const masks = layers.map((layer, index) =>
        layer.alphaMask
          ? rasterFor(layer.alphaMask, `${prefix}/${index + startIndex}/alpha-mask`).createView()
          : null
      );
      const operationClips = layers.map((layer, index) =>
        layer.operationClip
          ? rasterFor(
              layer.operationClip,
              `${prefix}/${index + startIndex}/operation-clip`
            ).createView()
          : null
      );
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: destination.createView(),
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: [0, 0, 0, 0],
          },
        ],
      });
      let destinationCoverage: [number, number, number, number] = [0, 0, 0, 0];
      layers.forEach((layer, index) => {
        const slot = uniformIndex++;
        let uniform = uniforms[slot];
        if (!uniform) {
          const reservation = reserve(UNIFORM_BYTES);
          try {
            uniform = {
              buffer: device.createBuffer({ size: UNIFORM_BYTES, usage: UNIFORM_USAGE }),
              reservation,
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
        device.queue.writeBuffer(uniform.buffer, 0, layerValues(samplingLayer, output, logical));
        const external =
          layer.source instanceof VideoFrame &&
          !preparedNative &&
          !requiresGpuPreviewFilter(layer) &&
          !layer.cssFilter &&
          !imageFilterPlans.has(layer);
        const pipeline = pipelines.get(previewPipelineKey(previewPipelineVariant(layer, external)));
        const pixels = sources[index];
        const mask = masks[index];
        if (!pipeline || !pixels) throw new Error('GPU preview pipeline is unavailable.');
        pass.setPipeline(pipeline);
        pass.setBindGroup(
          0,
          device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: uniform.buffer } },
              { binding: 1, resource: sampler },
              { binding: 2, resource: pixels },
              ...(mask ? [{ binding: 3, resource: mask }] : []),
              ...(operationClips[index] ? [{ binding: 4, resource: operationClips[index] }] : []),
            ],
          })
        );
        const scissor = drawBounds(layer, output, logical, destinationCoverage);
        pass.setScissorRect(...scissor);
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
        pass.draw(3);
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
          const size = { width: source.displayWidth, height: source.displayHeight };
          validSize(size, device.limits.maxTextureDimension2D);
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
    renderLayers(
      request.layers,
      request.output,
      request.logical,
      '',
      outputTexture ? outputTexture() : context.getCurrentTexture()
    );
    return encoder.finish();
  };

  return {
    clean,
    async render(
      request: GpuPreviewRequest,
      releaseEncoding: () => void,
      outputTexture?: () => GPUTexture
    ) {
      check(request.signal);
      let plan = validateGpuPreviewFrame(request, device.limits.maxTextureDimension2D, fuseBloom);
      const normalized = omitLeadingGroupCopies(request);
      if (normalized !== request) {
        request = normalized;
        plan = validateGpuPreviewFrame(request, device.limits.maxTextureDimension2D, fuseBloom);
      }
      device.pushErrorScope('validation');
      let scopeOpen = true;
      let completed = false;
      try {
        const pipelines = await preparePipelines(plan.pipelines, request.signal);
        const transitionPlans = new Map(
          await Promise.all(
            [...plan.glTransitions].map(
              async ([group, composition]) =>
                [
                  group,
                  { composition, prepared: await glTransitions.prepare(composition.selection) },
                ] as const
            )
          )
        );
        if (!cssFilter && plan.hasCssFilter)
          cssFilter = await createGpuPreviewCssFilter(device, reserve).catch(adaptPipelineError);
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
          context.configure({ device, format, alphaMode: 'premultiplied' });
        }
        for (const [key, entry] of textures)
          if (!plan.retainedKeys.has(key)) dropTexture(key, entry);
        for (const [key, entry] of targets)
          if (!plan.targetKeys.has(key)) {
            targets.delete(key);
            entry.texture.destroy();
            entry.reservation.release();
          }
        device.queue.submit([
          encodeFrame(
            request,
            pipelines,
            plan.nativeFrames,
            plan.staticFilterFrames,
            transitionPlans,
            plan.imageFilters,
            spotlightCoveragePipeline,
            outputTexture
          ),
        ]);
        request.onSubmitted?.();
        scopeOpen = false;
        // Both completions retain borrowed sources; a rejection must not release the other barrier.
        const [submitted, validation] = await Promise.allSettled([
          drain(),
          Promise.resolve().then(() => {
            try {
              return device.popErrorScope();
            } finally {
              releaseEncoding();
            }
          }),
        ]);
        if (submitted.status === 'rejected') throw submitted.reason;
        if (validation.status === 'rejected') throw validation.reason;
        const error = validation.value;
        if (error) throw new GpuPreviewValidationError(error.message, { cause: error });
        check(request.signal);
        const result = outputTexture ? undefined : surface.transferToImageBitmap();
        completed = true;
        return result;
      } finally {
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
            for (const resource of transitionResources.splice(0)) resource.release();
            for (const retained of pendingPaintRasters.splice(0)) {
              retained.canvas.width = retained.canvas.height = 0;
              retained.reservation.release();
            }
            for (const entry of pendingCoverageInputs.splice(0)) {
              entry.texture.destroy();
              entry.reservation.release();
            }
            for (const entry of pendingCoverageFallbacks.splice(0)) {
              entry.canvas.width = entry.canvas.height = 0;
              entry.reservation.release();
            }
            for (const pending of pendingCoverageTextures.splice(0)) {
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
