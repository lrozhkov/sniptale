import type { GlTransitionSelection } from '../../project/transition/gl-catalog';
import { createSourceImageFilterGpuPrograms } from '../../../image-filters/gpu';
import { createGlTransitionGpu, loadLocalGlTransitionAsset } from './gl-transition';
import { GpuPreviewDeviceError, GpuPreviewValidationError } from './gpu-preview-device-error';
export { GpuPreviewDeviceError } from './gpu-preview-device-error';
import { createGpuPreviewSlot } from './gpu-preview-slot';
import { createGpuPreviewCssFilterProgram } from './gpu-preview-css-filter';
import { createGpuPreviewFilterProgram } from './gpu-preview-filter';
import { createGpuPreviewSharedRasterStore } from './gpu-preview-shared-raster';
import { createSpotlightCoveragePipeline } from './gpu-preview-spotlight';
import { createGpuPreviewPresentationOwner } from './gpu-preview-presentation';
import {
  MAX_TEXTURE_BYTES,
  previewPipelineKey,
  validSize,
  isGroup,
  isGpuMaterial,
  validateGpuPreviewFrame,
  omitLeadingGroupCopies,
  type PreviewPipelineVariant,
  type GpuPreviewRequest,
} from './gpu-preview-plan';
export { GPU_PREVIEW_LIMITS, GPU_PREVIEW_UNIFORM_BYTES } from './gpu-preview-plan';
import { blendShader, gpuPreviewShader } from './gpu-preview-shaders';
import type {
  GpuPreviewFenceStateObserver,
  GpuPreviewMaterial,
  GpuPreviewLayer,
  GpuPreviewRasterProgram,
  GpuPreviewRenderer,
} from './gpu-preview-types';
export type {
  GpuPreviewDeviceTiming,
  GpuPreviewGroup,
  GpuPreviewMaterial,
  GpuPreviewLayer,
  GpuPreviewRenderer,
  GpuPreviewPresentationSurface,
} from './gpu-preview-types';
type Reservation = { release(): void };
const RASTER_EFFECTS_VARIANT: PreviewPipelineVariant = {
  blend: 0,
  external: false,
  effects: true,
  masked: false,
  clip: false,
  tint: false,
};
const MASKED_RASTER_EFFECTS_VARIANT: PreviewPipelineVariant = {
  ...RASTER_EFFECTS_VARIANT,
  masked: true,
};
const BORDER_VARIANT: PreviewPipelineVariant = {
  border: true,
  ...RASTER_EFFECTS_VARIANT,
  effects: false,
};
const BORDER_KEY = previewPipelineKey(BORDER_VARIANT);
const MASKED_VIDEO_VARIANT: PreviewPipelineVariant = {
  ...RASTER_EFFECTS_VARIANT,
  external: true,
  effects: false,
  masked: true,
};
const MASKED_VIDEO_KEY = previewPipelineKey(MASKED_VIDEO_VARIANT);
const rasterProgramVariants: Record<GpuPreviewRasterProgram, PreviewPipelineVariant> = {
  border: BORDER_VARIANT,
  'masked-video': MASKED_VIDEO_VARIANT,
  'raster-effects': RASTER_EFFECTS_VARIANT,
  'masked-raster-effects': MASKED_RASTER_EFFECTS_VARIANT,
};
function createPreviewPipelineCache(device: GPUDevice, format: GPUTextureFormat) {
  type Entry = { advisory: boolean; promise: Promise<GPURenderPipeline> };
  const modules = new Map<string, GPUShaderModule>();
  const pipelines = new Map<string, Entry>();
  const components: GPUBlendComponent[] = [
    { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    { srcFactor: 'one', dstFactor: 'one' },
    { srcFactor: 'zero', dstFactor: 'src-alpha' },
    { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' },
  ];
  const blends: GPUBlendState[] = [
    ...components.map((blend): GPUBlendState => ({ color: blend, alpha: blend })),
    {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    },
    {
      color: { srcFactor: 'dst-alpha', dstFactor: 'one-minus-src-alpha' },
      alpha: { srcFactor: 'dst-alpha', dstFactor: 'one-minus-src-alpha' },
    },
  ];
  const createEntry = (key: string, variant: PreviewPipelineVariant, advisory: boolean): Entry => {
    const { blend: _blend, ...shader } = variant;
    const shaderKey = JSON.stringify(variant.blend >= 6 ? variant : shader);
    let module = modules.get(shaderKey);
    if (!module) {
      module = device.createShaderModule({
        code: blendShader(
          gpuPreviewShader(variant.external, variant.effects, variant.masked, {
            ...(variant.border ? { border: true } : {}),
            ...(variant.backgroundWave ? { backgroundWave: true } : {}),
            clip: variant.clip,
            tint: variant.tint,
          }),
          variant.blend
        ),
      });
      modules.set(shaderKey, module);
    }
    const blend = blends[variant.blend];
    if (!blend && variant.blend < 6) throw new Error('GPU preview blend is unavailable.');
    let entry!: Entry;
    const promise = device
      .createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'vertex' },
        fragment: {
          module,
          entryPoint: 'fragment',
          targets: [blend ? { format, blend } : { format }],
        },
        primitive: { topology: 'triangle-list' },
      })
      .catch((error: unknown) => {
        if (pipelines.get(key) === entry) pipelines.delete(key);
        if (
          typeof GPUPipelineError !== 'undefined' &&
          error instanceof GPUPipelineError &&
          error.reason === 'internal'
        )
          throw new GpuPreviewDeviceError('GPU preview pipeline device failure.', {
            cause: error,
          });
        throw error;
      });
    entry = { advisory, promise };
    pipelines.set(key, entry);
    return entry;
  };
  return {
    has: (key: string) => pipelines.has(key),
    prepare: async (
      variants: Iterable<readonly [string, PreviewPipelineVariant]>,
      options?: { advisory?: boolean; retryAdvisory?: () => void }
    ) => {
      let settled = false;
      try {
        const required = [...variants].map(async ([key, variant]) => {
          let entry = pipelines.get(key);
          if (!entry) entry = createEntry(key, variant, options?.advisory ?? false);
          try {
            return [key, await entry.promise] as const;
          } catch (error) {
            if (settled || !entry.advisory || !options?.retryAdvisory) throw error;
            options.retryAdvisory();
            let retry = pipelines.get(key);
            if (!retry) retry = createEntry(key, variant, false);
            return [key, await retry.promise] as const;
          }
        });
        return new Map(await Promise.all(required));
      } finally {
        settled = true;
      }
    },
  };
}

function assertPresentationLimits(args: {
  maximumPresentationSurfaces?: number;
  maximumPresentationBytes?: number;
}) {
  if (
    args.maximumPresentationSurfaces !== undefined &&
    (!Number.isSafeInteger(args.maximumPresentationSurfaces) ||
      args.maximumPresentationSurfaces < 1 ||
      args.maximumPresentationSurfaces > 8)
  )
    throw new Error('GPU preview presentation surface limit is invalid.');
  if (
    args.maximumPresentationBytes !== undefined &&
    (!Number.isSafeInteger(args.maximumPresentationBytes) ||
      args.maximumPresentationBytes < 1 ||
      args.maximumPresentationBytes > 512 * 1024 * 1024)
  )
    throw new Error('GPU preview presentation byte limit is invalid.');
}

/** Creates one isolated device; missing WebGPU returns null without changing the current preview. */
export async function createGpuPreviewRenderer(
  args: {
    reserve?: (bytes: number) => Reservation;
    /** Complete requests retain private resources until both GPU barriers settle. Defaults to one. */
    maximumInFlight?: 1 | 2;
    /** Retained destination limit, independent of GPU jobs. Integer 1–8; defaults to jobs plus one. */
    maximumPresentationSurfaces?: number;
    /** Retained destination bytes, independent of textures. Positive integer, at most 512 MiB; default 256 MiB. */
    maximumPresentationBytes?: number;
    /** Use prepared GL programs and direct render targets in the interactive preview. */
    prepareTransitions?: boolean;
    /** Request optional GPU timestamp support for interactive quality feedback. */
    measureGpuWork?: boolean;
  } = {}
): Promise<GpuPreviewRenderer | null> {
  assertPresentationLimits(args);
  if (!navigator.gpu) return null;
  let device: GPUDevice;
  let fuseBloom: boolean;
  let measuresGpuWork = false;
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return null;
    const info = adapter.info;
    // Fusion replaces the intermediate linear lookup with a half-float value at the texel center.
    // Intel Gen9 preserves that value in validation. Other adapters keep the separate passes.
    fuseBloom =
      info?.vendor === 'intel' && info.architecture === 'gen-9' && info.isFallbackAdapter === false;
    if (args.measureGpuWork && adapter.features?.has('timestamp-query')) {
      try {
        device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] });
        measuresGpuWork = true;
      } catch {
        device = await adapter.requestDevice();
      }
    } else device = await adapter.requestDevice();
  } catch (error) {
    throw new GpuPreviewDeviceError('GPU preview device is unavailable.', { cause: error });
  }
  try {
    const format = navigator.gpu.getPreferredCanvasFormat();
    const pipelineCache = createPreviewPipelineCache(device, format);
    const preparePipelines = pipelineCache.prepare;
    const sampler = device.createSampler({
      minFilter: 'linear',
      magFilter: 'linear',
      mipmapFilter: 'linear',
    });
    let disposed = false;
    let failure: Error | null = null;
    let bytes = 0;
    let destroyed = false;
    let presentation: ReturnType<typeof createGpuPreviewPresentationOwner> | null = null;
    let encodingTail: Promise<void> | null = null;
    let pendingPreparations = 0;
    const advisoryRequested = new Set<string>();
    const advisoryTimers = new Map<string, ReturnType<typeof setTimeout>>();
    type Slot = Awaited<ReturnType<typeof createSlot>>;
    const slots: { busy: boolean; value?: Slot }[] = [{ busy: false }];
    type Material = {
      texture: GPUTexture;
      reservation: Reservation;
      ready: boolean;
      retired: boolean;
      readers: number;
    };
    const materials = new Map<GpuPreviewMaterial, Material>();
    let materialBytes = 0;
    const cleanAll = () => {
      if (
        destroyed ||
        !disposed ||
        pendingPreparations > 0 ||
        materials.size > 0 ||
        slots.some((slot) => slot.busy) ||
        presentation?.pending ||
        presentation?.allocatedBytes
      )
        return;
      destroyed = true;
      for (const slot of slots) slot.value?.clean();
      sharedRasters.clear();
      void glTransitions.dispose();
      device.removeEventListener('uncapturederror', uncaptured);
      device.destroy();
    };
    const warmPipeline = (key: string, variant: PreviewPipelineVariant) => {
      if (disposed || failure || advisoryRequested.has(key) || pipelineCache.has(key)) return;
      advisoryRequested.add(key);
      advisoryTimers.set(
        key,
        setTimeout(() => {
          advisoryTimers.delete(key);
          if (disposed || failure || pipelineCache.has(key)) return;
          pendingPreparations++;
          void preparePipelines([[key, variant]], { advisory: true })
            .catch(() => {})
            .finally(() => {
              pendingPreparations--;
              cleanAll();
            });
        }, 0)
      );
    };
    // Error scopes belong to the device stack. Encoding can overlap GPU completion only after pop is invoked.
    const enterEncoding = () => {
      const wait = encodingTail;
      let finish!: () => void;
      const completion = new Promise<void>((resolve) => {
        finish = resolve;
      });
      encodingTail = completion;
      let released = false;
      return {
        wait,
        release() {
          if (released) return;
          released = true;
          if (encodingTail === completion) encodingTail = null;
          finish();
        },
      };
    };
    const uncaptured = (event: GPUUncapturedErrorEvent) => {
      failure =
        typeof GPUOutOfMemoryError !== 'undefined' && event.error instanceof GPUOutOfMemoryError
          ? new GpuPreviewDeviceError(event.error.message)
          : typeof GPUValidationError !== 'undefined' && event.error instanceof GPUValidationError
            ? new GpuPreviewValidationError(event.error.message, { cause: event.error })
            : new Error(event.error.message);
    };
    device.addEventListener('uncapturederror', uncaptured);
    void device.lost.then((info) => {
      failure = new GpuPreviewDeviceError(info.message || 'GPU preview device was lost.');
    });

    const check = (signal: AbortSignal) => {
      signal.throwIfAborted();
      if (disposed) throw new Error('GPU preview is disposed.');
      if (failure) throw failure;
    };
    const prepareGlProgram = async (selection: GlTransitionSelection, signal: AbortSignal) => {
      pendingPreparations++;
      try {
        try {
          await glTransitions.prepareProgram(selection, signal);
        } catch (error) {
          check(signal);
          throw error;
        }
        check(signal);
      } finally {
        pendingPreparations--;
        cleanAll();
      }
    };
    const compilePreparedVariants = async (
      variants: ReadonlyMap<string, PreviewPipelineVariant>,
      transitions: readonly GlTransitionSelection[],
      signal: AbortSignal,
      includeSpotlightCoverage: boolean,
      includeCssFilter: boolean,
      sourceFilters: { includeBloom: boolean } | undefined
    ) => {
      pendingPreparations++;
      try {
        const ordinary = async () => {
          if (!variants.size) return;
          const encoding = enterEncoding();
          try {
            if (encoding.wait) await encoding.wait;
            check(signal);
            device.pushErrorScope('validation');
            let compiling: ReturnType<typeof preparePipelines>;
            let validation: Promise<GPUError | null>;
            try {
              // A required draw that joins an optional launch retains its one retry.
              compiling = preparePipelines(variants, { advisory: true });
            } finally {
              try {
                validation = device.popErrorScope();
              } catch (error) {
                validation = Promise.reject(error);
              } finally {
                // Only the synchronous launch uses the device error-scope stack.
                encoding.release();
              }
            }
            const [programs, checked] = await Promise.allSettled([compiling, validation]);
            if (programs.status === 'rejected') throw programs.reason;
            if (checked.status === 'rejected') throw checked.reason;
            if (checked.value)
              throw new GpuPreviewValidationError(checked.value.message, { cause: checked.value });
            check(signal);
          } finally {
            encoding.release();
          }
        };
        const results = await Promise.allSettled([
          ordinary(),
          ...(includeSpotlightCoverage
            ? [
                (async () => {
                  await prepareSpotlightCoveragePipeline();
                  check(signal);
                })(),
              ]
            : []),
          ...(includeCssFilter
            ? [
                (async () => {
                  await prepareCssFilterProgram();
                  check(signal);
                })(),
              ]
            : []),
          ...(sourceFilters
            ? [compileSourceFilterPrograms(sourceFilters.includeBloom, signal)]
            : []),
          ...transitions.map((selection) => prepareGlProgram(selection, signal)),
        ]);
        for (const result of results) if (result.status === 'rejected') throw result.reason;
      } finally {
        pendingPreparations--;
        cleanAll();
      }
    };
    const drain = async (onFenceState?: GpuPreviewFenceStateObserver) => {
      try {
        // A pending diagnostic map delays later fences on this device, including other slots.
        for (const slot of slots) slot.value?.cancelDiagnosticReadback?.();
        if (onFenceState) {
          let pendingQualityReadbacks = 0;
          for (const slot of slots)
            if (slot.value?.hasPendingQualityReadback?.()) pendingQualityReadbacks++;
          let pendingMaterials = 0;
          for (const entry of materials.values()) if (!entry.ready) pendingMaterials++;
          try {
            onFenceState({
              pendingQualityReadbacks,
              pendingPreparations,
              pendingMaterials,
              pendingPresentations: presentation?.pending ?? 0,
            });
          } catch {
            // Keep the frame outcome independent of the diagnostic receiver.
          }
        }
        await device.queue.onSubmittedWorkDone();
      } catch (error) {
        if (failure instanceof GpuPreviewDeviceError) throw failure;
        throw new GpuPreviewDeviceError('GPU preview queue failed.', { cause: error });
      }
    };
    const reserve = (count: number): Reservation => {
      const admitted = args.reserve?.(count);
      bytes += count;
      let released = false;
      return {
        release() {
          if (released) return;
          released = true;
          bytes -= count;
          admitted?.release();
        },
      };
    };
    const releaseMaterial = (source: GpuPreviewMaterial, entry: Material) => {
      if (!entry.retired || entry.readers || !materials.delete(source)) return;
      materialBytes -= source.width * source.height * 4;
      entry.texture.destroy();
      entry.reservation.release();
      cleanAll();
    };
    const retireMaterial = (source: GpuPreviewMaterial, entry: Material) => {
      entry.retired = true;
      releaseMaterial(source, entry);
    };
    const borrowMaterials = (layers: readonly GpuPreviewLayer[]) => {
      const borrowed = new Map<GpuPreviewMaterial, Material>();
      const visited = new Set<object>();
      const release = () => {
        for (const [source, entry] of borrowed) {
          entry.readers--;
          releaseMaterial(source, entry);
        }
        borrowed.clear();
      };
      const visit = (children: readonly GpuPreviewLayer[]) => {
        for (const { source } of children) {
          if (isGpuMaterial(source)) {
            if (borrowed.has(source)) continue;
            const entry = materials.get(source);
            if (!entry?.ready || entry.retired) throw new Error('GPU material is unavailable.');
            entry.readers++;
            borrowed.set(source, entry);
          } else if (isGroup(source) && !visited.has(source)) {
            visited.add(source);
            visit(source.layers);
          }
        }
      };
      try {
        visit(layers);
        return release;
      } catch (error) {
        release();
        throw error;
      }
    };
    const sharedRasters = createGpuPreviewSharedRasterStore(device, reserve);
    const glTransitions = createGlTransitionGpu({
      device,
      format,
      ...(args.prepareTransitions ? { prepareGeometry: true } : {}),
      load: loadLocalGlTransitionAsset,
      reserve,
      deviceFailure: () => (disposed ? new Error('GPU preview is disposed.') : failure),
    });
    const imageFilterPrograms = createSourceImageFilterGpuPrograms(
      device,
      (error) => new GpuPreviewValidationError(error.message, { cause: error })
    );
    const compileSourceFilterPrograms = async (includeBloom: boolean, signal?: AbortSignal) => {
      if (signal) check(signal);
      await imageFilterPrograms.get('fragment', true);
      if (signal) check(signal);
      if (includeBloom && fuseBloom && !disposed && !failure) {
        await imageFilterPrograms.get('fragmentKawaseBloom', true);
        if (signal) check(signal);
      }
    };
    let spotlightCoveragePipelinePromise: Promise<GPURenderPipeline | null> | null = null;
    const prepareSpotlightCoveragePipeline = (): Promise<GPURenderPipeline | null> => {
      if (!spotlightCoveragePipelinePromise) {
        spotlightCoveragePipelinePromise = createSpotlightCoveragePipeline(device).catch(
          (error: unknown) => {
            spotlightCoveragePipelinePromise = null;
            throw error;
          }
        );
      }
      return spotlightCoveragePipelinePromise;
    };
    let filterProgram: ReturnType<typeof createGpuPreviewFilterProgram> | undefined;
    const prepareFilterProgram = () => (filterProgram ??= createGpuPreviewFilterProgram(device));
    let cssFilterProgram: ReturnType<typeof createGpuPreviewCssFilterProgram> | undefined;
    const prepareCssFilterProgram = () =>
      (cssFilterProgram ??= createGpuPreviewCssFilterProgram(device).catch((error: unknown) => {
        cssFilterProgram = undefined;
        throw error;
      }));
    const createSlot = () =>
      createGpuPreviewSlot({
        device,
        format,
        sampler,
        reserve,
        sharedRasters,
        readMaterial(source) {
          const entry = materials.get(source);
          if (!entry?.ready || !entry.readers) throw new Error('GPU material is unavailable.');
          return entry.texture;
        },
        check,
        drain,
        preparePipelines: (variants, signal) =>
          preparePipelines(variants, { retryAdvisory: () => check(signal) }),
        prepareFilterProgram,
        prepareCssFilterProgram,
        prepareSpotlightCoveragePipeline,
        glTransitions,
        imageFilterPrograms,
        fuseBloom,
        directTransitions: args.prepareTransitions === true,
        measuresGpuWork,
      });
    slots[0]!.value = await createSlot();
    const execute = async (request: GpuPreviewRequest, outputTexture?: () => GPUTexture) => {
      check(request.signal);
      let slot = slots.find((entry) => !entry.busy);
      if (!slot && slots.length < (args.maximumInFlight ?? 1)) {
        slot = { busy: false };
        slots.push(slot);
      }
      if (!slot) throw new Error('GPU preview already has a frame in flight.');
      const releaseMaterials = borrowMaterials(request.layers);
      slot.busy = true;
      const encoding = enterEncoding();
      try {
        if (encoding.wait) await encoding.wait;
        check(request.signal);
        slot.value ??= await createSlot();
        return await slot.value.render(request, encoding.release, outputTexture);
      } finally {
        encoding.release();
        slot.busy = false;
        releaseMaterials();
        cleanAll();
      }
    };
    presentation = createGpuPreviewPresentationOwner({
      device,
      format,
      maximumSurfaces: args.maximumPresentationSurfaces ?? (args.maximumInFlight ?? 1) + 1,
      maximumBytes: args.maximumPresentationBytes ?? MAX_TEXTURE_BYTES,
      ...(args.reserve ? { reserve: args.reserve } : {}),
      check,
      execute: async (request, outputTexture) => {
        await execute(request, outputTexture);
      },
      onIdle: cleanAll,
      unavailable: () =>
        new GpuPreviewDeviceError('GPU preview presentation surface is unavailable.'),
    });
    const presentationOwner = presentation;
    return {
      measuresGpuWork,
      get allocatedBytes() {
        return bytes + presentationOwner.allocatedBytes;
      },
      clearSharedRasters: sharedRasters.clear,
      async prepareSharedRaster(source, revision, signal) {
        check(signal);
        validSize(source, device.limits.maxTextureDimension2D);
        const encoding = enterEncoding();
        pendingPreparations++;
        let lease: ReturnType<typeof sharedRasters.borrow>;
        try {
          if (encoding.wait) await encoding.wait;
          check(signal);
          device.pushErrorScope('validation');
          let uploadError: { cause: unknown } | undefined;
          try {
            lease = sharedRasters.borrow(source, revision);
          } catch (cause) {
            uploadError = { cause };
          }
          const [submitted, validation] = await Promise.allSettled([
            drain(),
            Promise.resolve().then(() => {
              try {
                return device.popErrorScope();
              } finally {
                encoding.release();
              }
            }),
          ]);
          if (uploadError) throw uploadError.cause;
          if (
            submitted.status !== 'fulfilled' ||
            validation.status !== 'fulfilled' ||
            validation.value
          )
            return false;
          lease?.finish?.(true);
          check(signal);
          return lease ? await lease.ready : false;
        } finally {
          lease?.finish?.(false);
          lease?.release();
          encoding.release();
          pendingPreparations--;
          cleanAll();
        }
      },
      preparePipelines(request) {
        check(request.signal);
        let plan = validateGpuPreviewFrame(request, device.limits.maxTextureDimension2D, fuseBloom);
        const normalized = omitLeadingGroupCopies(request);
        if (normalized !== request)
          plan = validateGpuPreviewFrame(
            normalized,
            device.limits.maxTextureDimension2D,
            fuseBloom
          );
        const transitions = new Map<string, GlTransitionSelection>();
        for (const composition of plan.glTransitions.values())
          if (!transitions.has(composition.selection.name))
            transitions.set(composition.selection.name, composition.selection);
        return compilePreparedVariants(
          plan.pipelines,
          [...transitions.values()],
          request.signal,
          plan.hasSpotlightDim,
          plan.hasCssFilter,
          plan.imageFilters.size
            ? {
                includeBloom: [...plan.imageFilters.values()].some((program) =>
                  program.steps.some((step) => step.kind === 'kawase-bloom')
                ),
              }
            : undefined
        );
      },
      prepareGlTransition(selection, signal) {
        check(signal);
        return prepareGlProgram(selection, signal);
      },
      prepareSourcePrepass(signal) {
        check(signal);
        const raster = { ...RASTER_EFFECTS_VARIANT, effects: false };
        const video = { ...raster, external: true };
        return compilePreparedVariants(
          new Map([
            [previewPipelineKey(raster), raster],
            [previewPipelineKey(video), video],
          ]),
          [],
          signal,
          false,
          false,
          { includeBloom: false }
        );
      },
      async prepareSourceImageFilterPipeline(includeBloom = false, signal) {
        if (disposed || failure) return;
        pendingPreparations++;
        try {
          await compileSourceFilterPrograms(includeBloom, signal);
        } finally {
          pendingPreparations--;
          cleanAll();
        }
      },
      prepareRasterProgram(program, signal) {
        check(signal);
        const variant = rasterProgramVariants[program];
        return compilePreparedVariants(
          new Map([[previewPipelineKey(variant), variant]]),
          [],
          signal,
          false,
          false,
          undefined
        );
      },
      warmRasterEffectsPipeline(masking) {
        const variant =
          masking === 'alpha-mask' ? MASKED_RASTER_EFFECTS_VARIANT : RASTER_EFFECTS_VARIANT;
        warmPipeline(previewPipelineKey(variant), variant);
      },
      warmBorderPipeline() {
        warmPipeline(BORDER_KEY, BORDER_VARIANT);
      },
      warmMaskedVideoPipeline() {
        warmPipeline(MASKED_VIDEO_KEY, MASKED_VIDEO_VARIANT);
      },
      createSurface: (canvas, options) => presentationOwner.create(canvas, options),
      async renderMaterial(request) {
        check(request.signal);
        const { width, height } = request.output;
        validSize(request.output, device.limits.maxTextureDimension2D);
        const count = width * height * 4;
        if (materialBytes + count > MAX_TEXTURE_BYTES)
          throw new Error('GPU material budget exceeded.');
        const reservation = reserve(count);
        const source: GpuPreviewMaterial = Object.freeze({ kind: 'gpu-material', width, height });
        let entry: Material;
        try {
          const texture = device.createTexture({
            size: [width, height],
            format,
            usage: 0x01 | 0x04 | 0x10, // COPY_SRC | TEXTURE_BINDING | RENDER_ATTACHMENT
          });
          entry = { texture, reservation, ready: false, retired: false, readers: 1 };
          materials.set(source, entry);
          materialBytes += count;
        } catch (error) {
          reservation.release();
          throw error;
        }
        try {
          await execute(request, () => entry.texture);
          check(request.signal);
          entry.ready = true;
          return { source, release: () => retireMaterial(source, entry) };
        } catch (error) {
          retireMaterial(source, entry);
          throw error;
        } finally {
          entry.readers--;
          releaseMaterial(source, entry);
        }
      },
      async render(request) {
        const bitmap = await execute(request);
        if (!bitmap) throw new Error('GPU preview bitmap output is unavailable.');
        return bitmap;
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const timer of advisoryTimers.values()) clearTimeout(timer);
        advisoryTimers.clear();
        presentationOwner.dispose();
        for (const [source, entry] of materials) retireMaterial(source, entry);
        cleanAll();
      },
    };
  } catch (error) {
    device.destroy();
    if (
      typeof GPUPipelineError !== 'undefined' &&
      error instanceof GPUPipelineError &&
      error.reason === 'internal'
    )
      throw new GpuPreviewDeviceError('GPU preview pipeline device failure.', { cause: error });
    throw error;
  }
}
