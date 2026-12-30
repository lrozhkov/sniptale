import { SourceImageFilterError } from './contract';
import type { SourceFilterStep, SourceImageFilterProgram, SourceFilterTexture } from './plan';
import { SOURCE_IMAGE_FILTER_SHADER } from './shader';
type Reservation = { release(): void };
type Uniform = { buffer: GPUBuffer; reservation: Reservation };
interface SourceImageFilterReuseKeyBase {
  readonly sampleToken: object;
  readonly textureWidth: number;
  readonly textureHeight: number;
  readonly textureFormat: GPUTextureFormat | undefined;
  readonly preparedNative: boolean;
  readonly codedWidth: number;
  readonly codedHeight: number;
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly frameFormat: VideoPixelFormat | null;
  readonly timestamp: number;
  readonly duration: number | null;
  readonly hasVisibleRect: boolean;
  readonly visibleX: number;
  readonly visibleY: number;
  readonly visibleWidth: number;
  readonly visibleHeight: number;
  readonly colorPrimaries: VideoColorPrimaries | null;
  readonly colorTransfer: VideoTransferCharacteristics | null;
  readonly colorMatrix: VideoMatrixCoefficients | null;
  readonly colorFullRange: boolean | null;
  readonly logicalWidth: number;
  readonly logicalHeight: number;
}
interface FixedSingleSharpenReuseKey extends SourceImageFilterReuseKeyBase {
  readonly staticProgram?: false;
  readonly strength: number;
  readonly intensity: number;
}
interface StaticProgramReuseKey extends SourceImageFilterReuseKeyBase {
  readonly staticProgram: true;
  readonly programResult: number;
  readonly programScratchCount: number;
  readonly programSteps: readonly SourceFilterStep[];
}
export type SourceImageFilterReuseKey = FixedSingleSharpenReuseKey | StaticProgramReuseKey;
const STATIC_STEP_KINDS: readonly string[] = [
  'color',
  'kawase',
  'threshold',
  'bloom',
  'kawase-bloom',
  'mix',
  'monochrome',
  'sepia',
  'sharpen',
  'pixelate',
  'vignette',
];
function isSingleSharpenProgram(program: SourceImageFilterProgram): boolean {
  if (
    program.steps.length !== 1 ||
    program.scratchCount !== 1 ||
    program.result !== 0 ||
    !Number.isFinite(program.logical.width) ||
    program.logical.width <= 0 ||
    !Number.isFinite(program.logical.height) ||
    program.logical.height <= 0
  )
    return false;
  const step = program.steps[0]!;
  return (
    step.kind === 'sharpen' &&
    step.input === -1 &&
    step.base === -1 &&
    step.output === 0 &&
    step.values.length === 2 &&
    Number.isFinite(step.values[0]) &&
    Number.isFinite(step.values[1])
  );
}
function isStaticSourceImageFilterProgram(program: SourceImageFilterProgram): boolean {
  if (
    !program.steps.length ||
    !Number.isSafeInteger(program.scratchCount) ||
    program.scratchCount < 1 ||
    program.scratchCount > 3 ||
    !Number.isSafeInteger(program.result) ||
    program.result < 0 ||
    program.result >= program.scratchCount ||
    !Number.isFinite(program.logical.width) ||
    program.logical.width <= 0 ||
    !Number.isFinite(program.logical.height) ||
    program.logical.height <= 0
  )
    return false;
  return program.steps.every(
    (step) =>
      STATIC_STEP_KINDS.includes(step.kind) &&
      (step.input === -1 ||
        (Number.isSafeInteger(step.input) &&
          step.input >= 0 &&
          step.input < program.scratchCount)) &&
      (step.base === -1 ||
        (Number.isSafeInteger(step.base) && step.base >= 0 && step.base < program.scratchCount)) &&
      Number.isSafeInteger(step.output) &&
      step.output >= 0 &&
      step.output < program.scratchCount &&
      step.values.length <= 8 &&
      step.values.every(Number.isFinite)
  );
}
function sameProgramStep(a: SourceFilterStep, b: SourceFilterStep): boolean {
  if (
    a.kind !== b.kind ||
    !Object.is(a.input, b.input) ||
    !Object.is(a.base, b.base) ||
    !Object.is(a.output, b.output) ||
    a.values.length !== b.values.length
  )
    return false;
  for (let index = 0; index < a.values.length; index++) {
    if (!Object.is(a.values[index], b.values[index])) return false;
  }
  return true;
}
function sameProgramSteps(a: readonly SourceFilterStep[], b: readonly SourceFilterStep[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) {
    if (!sameProgramStep(a[index]!, b[index]!)) return false;
  }
  return true;
}
function matchesReuseKey(
  key: SourceImageFilterReuseKey,
  width: number,
  height: number,
  textureFormat: GPUTextureFormat | undefined,
  program: SourceImageFilterProgram
): boolean {
  if (
    !Object.is(key.textureWidth, width) ||
    !Object.is(key.textureHeight, height) ||
    !Object.is(key.textureFormat, textureFormat) ||
    !Object.is(key.logicalWidth, program.logical.width) ||
    !Object.is(key.logicalHeight, program.logical.height)
  )
    return false;
  if (key.staticProgram) {
    return (
      isStaticSourceImageFilterProgram(program) &&
      Object.is(key.programResult, program.result) &&
      Object.is(key.programScratchCount, program.scratchCount) &&
      sameProgramSteps(key.programSteps, program.steps)
    );
  }
  if (!isSingleSharpenProgram(program)) return false;
  const step = program.steps[0]!;
  return Object.is(key.strength, step.values[0]) && Object.is(key.intensity, step.values[1]);
}
function sameReuseKey(a: SourceImageFilterReuseKey, b: SourceImageFilterReuseKey): boolean {
  if (
    a.sampleToken !== b.sampleToken ||
    !Object.is(a.textureWidth, b.textureWidth) ||
    !Object.is(a.textureHeight, b.textureHeight) ||
    !Object.is(a.textureFormat, b.textureFormat) ||
    a.preparedNative !== b.preparedNative ||
    !Object.is(a.codedWidth, b.codedWidth) ||
    !Object.is(a.codedHeight, b.codedHeight) ||
    !Object.is(a.displayWidth, b.displayWidth) ||
    !Object.is(a.displayHeight, b.displayHeight) ||
    !Object.is(a.frameFormat, b.frameFormat) ||
    !Object.is(a.timestamp, b.timestamp) ||
    !Object.is(a.duration, b.duration) ||
    a.hasVisibleRect !== b.hasVisibleRect ||
    !Object.is(a.visibleX, b.visibleX) ||
    !Object.is(a.visibleY, b.visibleY) ||
    !Object.is(a.visibleWidth, b.visibleWidth) ||
    !Object.is(a.visibleHeight, b.visibleHeight) ||
    !Object.is(a.colorPrimaries, b.colorPrimaries) ||
    !Object.is(a.colorTransfer, b.colorTransfer) ||
    !Object.is(a.colorMatrix, b.colorMatrix) ||
    !Object.is(a.colorFullRange, b.colorFullRange) ||
    !Object.is(a.logicalWidth, b.logicalWidth) ||
    !Object.is(a.logicalHeight, b.logicalHeight)
  )
    return false;
  if (a.staticProgram) {
    return (
      b.staticProgram === true &&
      Object.is(a.programResult, b.programResult) &&
      Object.is(a.programScratchCount, b.programScratchCount) &&
      sameProgramSteps(a.programSteps, b.programSteps)
    );
  }
  return (
    !b.staticProgram && Object.is(a.strength, b.strength) && Object.is(a.intensity, b.intensity)
  );
}
type Entry = {
  width: number;
  height: number;
  textures: GPUTexture[];
  reservations: Reservation[];
  uniforms: Uniform[];
  wantedTextures: number;
  wantedUniforms: number;
  failed: boolean;
  completedReuseKey?: SourceImageFilterReuseKey | undefined;
  pendingReuseKey?: SourceImageFilterReuseKey | undefined;
};
export const SOURCE_IMAGE_FILTER_GPU_LIMIT = 256 * 1024 * 1024;
const UNIFORM_BYTES = 64;
const TEXTURE_PIXEL_BYTES = 8;

/** All scratch targets and uniforms for a program stay live until the frame completes. */
export function sourceImageFilterGpuBytes(program: SourceImageFilterProgram, pixels: number) {
  return program.scratchCount * pixels * TEXTURE_PIXEL_BYTES + program.steps.length * UNIFORM_BYTES;
}

const modes = {
  color: 0,
  kawase: 1,
  threshold: 2,
  bloom: 3,
  mix: 4,
  monochrome: 5,
  sepia: 6,
  sharpen: 7,
  pixelate: 8,
  vignette: 9,
  grain: 10,
  'kawase-bloom': 11,
};
type SourceImageFilterEntryPoint = 'fragment' | 'fragmentKawaseBloom';
export type SourceImageFilterGpuPrograms = {
  get(entryPoint: SourceImageFilterEntryPoint, advisory?: boolean): Promise<GPURenderPipeline>;
};
/** Lazily compiles and validates source-filter pipelines once per GPUDevice lifetime. */
export function createSourceImageFilterGpuPrograms(
  device: GPUDevice,
  createValidationError: (error: GPUError) => Error = (error) =>
    new Error(error.message, { cause: error })
): SourceImageFilterGpuPrograms {
  let validatedModule: GPUShaderModule | null = null;
  const pipelines = new Map<
    SourceImageFilterEntryPoint,
    { promise: Promise<GPURenderPipeline>; advisory: boolean }
  >();
  const programs: SourceImageFilterGpuPrograms = {
    get(entryPoint, advisory = false) {
      const existing = pipelines.get(entryPoint);
      if (existing) {
        return existing.advisory && !advisory
          ? existing.promise.catch(() => programs.get(entryPoint))
          : existing.promise;
      }
      device.pushErrorScope('validation');
      let activeModule: GPUShaderModule | null = null;
      let compiling: Promise<GPURenderPipeline>;
      let validation: Promise<GPUError | null>;
      try {
        activeModule =
          validatedModule ?? device.createShaderModule({ code: SOURCE_IMAGE_FILTER_SHADER });
        compiling = device.createRenderPipelineAsync({
          layout: 'auto',
          vertex: { module: activeModule, entryPoint: 'vertex' },
          fragment: { module: activeModule, entryPoint, targets: [{ format: 'rgba16float' }] },
          primitive: { topology: 'triangle-list' },
        });
      } catch (error) {
        compiling = Promise.reject(error);
      } finally {
        try {
          validation = device.popErrorScope();
        } catch (error) {
          validation = Promise.reject(error);
        }
      }
      const pending = Promise.allSettled([compiling, validation]).then(([program, checked]) => {
        if (program.status === 'rejected') throw program.reason;
        if (checked.status === 'rejected') throw checked.reason;
        if (checked.value) throw createValidationError(checked.value);
        validatedModule ??= activeModule;
        return program.value;
      });
      const entry = { promise: pending, advisory };
      pipelines.set(entryPoint, entry);
      void pending.then(
        () => {
          entry.advisory = false;
        },
        () => {
          if (pipelines.get(entryPoint) === entry) pipelines.delete(entryPoint);
        }
      );
      return pending;
    },
  };
  return programs;
}
/** Borrows the existing compositor device. endFrame follows GPU completion, including aborted work. */
export async function createSourceImageFilterGpu(
  device: GPUDevice,
  reserve: (bytes: number) => Reservation,
  compiledPrograms: SourceImageFilterGpuPrograms = createSourceImageFilterGpuPrograms(device)
) {
  const pipeline = await compiledPrograms.get('fragment');
  let kawaseBloomPipeline: GPURenderPipeline | null = null;
  let kawaseBloomPending: Promise<GPURenderPipeline> | null = null;
  const sampler = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });
  const entries = new Map<string, Entry>(),
    used = new Set<string>();
  let active = false,
    disposed = false,
    allocatedBytes = 0;
  const admit = (bytes: number) => {
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > SOURCE_IMAGE_FILTER_GPU_LIMIT)
      throw new SourceImageFilterError();
    // Paths from a previous frame may otherwise prevent an equally sized new
    // frame from fitting. Reused textures already referenced by commands are in used.
    if (allocatedBytes + bytes > SOURCE_IMAGE_FILTER_GPU_LIMIT) {
      for (const [key, entry] of entries) {
        if (!used.has(key)) drop(key, entry);
        if (allocatedBytes + bytes <= SOURCE_IMAGE_FILTER_GPU_LIMIT) break;
      }
      if (allocatedBytes + bytes > SOURCE_IMAGE_FILTER_GPU_LIMIT)
        throw new SourceImageFilterError();
    }
    const reservation = reserve(bytes);
    allocatedBytes += bytes;
    let released = false;
    return {
      release() {
        if (released) return;
        released = true;
        allocatedBytes -= bytes;
        reservation.release();
      },
    };
  };
  const drop = (key: string, entry: Entry) => {
    entries.delete(key);
    for (const texture of entry.textures) texture.destroy();
    for (const reservation of entry.reservations) reservation.release();
    for (const uniform of entry.uniforms) {
      uniform.buffer.destroy();
      uniform.reservation.release();
    }
  };
  const trim = (entry: Entry) => {
    while (entry.textures.length > entry.wantedTextures) {
      entry.textures.pop()!.destroy();
      entry.reservations.pop()!.release();
    }
    while (entry.uniforms.length > entry.wantedUniforms) {
      const uniform = entry.uniforms.pop()!;
      uniform.buffer.destroy();
      uniform.reservation.release();
    }
  };
  const dropAll = () => {
    for (const [key, entry] of entries) drop(key, entry);
  };
  return {
    get allocatedBytes() {
      return allocatedBytes;
    },
    async prepare(programs: Iterable<SourceImageFilterProgram>) {
      if (disposed) throw new SourceImageFilterError();
      if (kawaseBloomPipeline) return;
      let needsKawaseBloom = false;
      for (const program of programs) {
        if (program.steps.some((step) => step.kind === 'kawase-bloom')) {
          needsKawaseBloom = true;
          break;
        }
      }
      if (!needsKawaseBloom) return;
      if (!kawaseBloomPending) {
        const pending = compiledPrograms.get('fragmentKawaseBloom').then(
          (created) => {
            if (kawaseBloomPending === pending) kawaseBloomPending = null;
            if (!disposed) kawaseBloomPipeline = created;
            return created;
          },
          (error: unknown) => {
            if (kawaseBloomPending === pending) kawaseBloomPending = null;
            throw error;
          }
        );
        kawaseBloomPending = pending;
      }
      await kawaseBloomPending;
      if (disposed) throw new SourceImageFilterError();
    },
    beginFrame() {
      if (active || disposed) throw new SourceImageFilterError();
      active = true;
      used.clear();
    },
    tryReuse(
      key: string,
      width: number,
      height: number,
      textureFormat: GPUTextureFormat | undefined,
      program: SourceImageFilterProgram,
      reuseKey?: SourceImageFilterReuseKey
    ): GPUTexture | undefined {
      if (!active || disposed) throw new SourceImageFilterError();
      if (
        used.has(key) ||
        !reuseKey?.staticProgram ||
        !Number.isSafeInteger(width) ||
        !Number.isSafeInteger(height) ||
        width <= 0 ||
        height <= 0 ||
        (!kawaseBloomPipeline && program.steps.some((step) => step.kind === 'kawase-bloom')) ||
        !matchesReuseKey(reuseKey, width, height, textureFormat, program)
      )
        return undefined;
      const entry = entries.get(key);
      if (
        !entry ||
        entry.failed ||
        entry.width !== width ||
        entry.height !== height ||
        !entry.completedReuseKey ||
        !sameReuseKey(entry.completedReuseKey, reuseKey) ||
        entry.textures.length < program.scratchCount ||
        !entry.textures[program.result]
      )
        return undefined;
      used.add(key);
      entry.wantedTextures = program.scratchCount;
      entry.wantedUniforms = program.steps.length;
      entry.pendingReuseKey = undefined;
      return entry.textures[program.result]!;
    },
    encode(
      encoder: GPUCommandEncoder,
      source: GPUTexture,
      key: string,
      program: SourceImageFilterProgram,
      reuseKey?: SourceImageFilterReuseKey
    ): GPUTexture {
      if (!active || disposed) throw new SourceImageFilterError();
      if (!program.steps.length) return source;
      if (
        used.has(key) ||
        !Number.isSafeInteger(source.width) ||
        !Number.isSafeInteger(source.height) ||
        source.width <= 0 ||
        source.height <= 0 ||
        program.scratchCount < 1 ||
        program.scratchCount > 3 ||
        (!kawaseBloomPipeline && program.steps.some((step) => step.kind === 'kawase-bloom'))
      )
        throw new SourceImageFilterError();
      used.add(key);
      let entry = entries.get(key);
      if (entry && (entry.width !== source.width || entry.height !== source.height)) {
        drop(key, entry);
        entry = undefined;
      }
      if (!entry) {
        entry = {
          width: source.width,
          height: source.height,
          textures: [],
          reservations: [],
          uniforms: [],
          wantedTextures: program.scratchCount,
          wantedUniforms: program.steps.length,
          failed: false,
          completedReuseKey: undefined,
          pendingReuseKey: undefined,
        };
        entries.set(key, entry);
      }
      entry.wantedTextures = program.scratchCount;
      entry.wantedUniforms = program.steps.length;
      const effectiveReuseKey =
        reuseKey && matchesReuseKey(reuseKey, source.width, source.height, source.format, program)
          ? reuseKey
          : undefined;
      if (
        effectiveReuseKey &&
        entry.completedReuseKey &&
        (effectiveReuseKey.staticProgram
          ? entry.textures.length >= program.scratchCount && Boolean(entry.textures[program.result])
          : entry.textures.length === 1) &&
        sameReuseKey(entry.completedReuseKey, effectiveReuseKey)
      ) {
        entry.pendingReuseKey = undefined;
        return entry.textures[effectiveReuseKey.staticProgram ? program.result : 0]!;
      }
      entry.completedReuseKey = undefined;
      entry.pendingReuseKey = effectiveReuseKey;
      try {
        trim(entry);
        while (entry.textures.length < program.scratchCount) {
          const reservation = admit(source.width * source.height * TEXTURE_PIXEL_BYTES);
          try {
            entry.textures.push(
              device.createTexture({
                size: [source.width, source.height],
                format: 'rgba16float',
                usage: 0x04 | 0x10,
              })
            );
            entry.reservations.push(reservation);
          } catch (error) {
            reservation.release();
            throw error;
          }
        }
        const retained = entry;
        const texture = (id: SourceFilterTexture) => (id === -1 ? source : retained.textures[id]!);
        for (const [index, step] of program.steps.entries()) {
          let uniform = entry.uniforms[index];
          if (!uniform) {
            const reservation = admit(UNIFORM_BYTES);
            try {
              uniform = {
                buffer: device.createBuffer({ size: UNIFORM_BYTES, usage: 0x08 | 0x40 }),
                reservation,
              };
              entry.uniforms.push(uniform);
            } catch (error) {
              reservation.release();
              throw error;
            }
          }
          const data = new ArrayBuffer(UNIFORM_BYTES),
            floats = new Float32Array(data);
          floats.set([source.width, source.height, program.logical.width, program.logical.height]);
          floats.set(step.values, 4);
          const flags = new Uint32Array(data);
          flags[12] = modes[step.kind];
          flags[13] = step.input === -1 ? 1 : 0;
          flags[14] = step.base === -1 ? 1 : 0;
          device.queue.writeBuffer(uniform.buffer, 0, data);
          const pass = encoder.beginRenderPass({
            colorAttachments: [
              {
                view: entry.textures[step.output]!.createView(),
                loadOp: 'clear',
                storeOp: 'store',
                clearValue: [0, 0, 0, 0],
              },
            ],
          });
          const activePipeline = step.kind === 'kawase-bloom' ? kawaseBloomPipeline! : pipeline;
          pass.setPipeline(activePipeline);
          pass.setBindGroup(
            0,
            device.createBindGroup({
              layout: activePipeline.getBindGroupLayout(0),
              entries: [
                { binding: 0, resource: { buffer: uniform.buffer } },
                { binding: 1, resource: texture(step.input).createView() },
                { binding: 2, resource: texture(step.base).createView() },
                { binding: 3, resource: sampler },
              ],
            })
          );
          pass.draw(3);
          pass.end();
        }
        return texture(program.result);
      } catch (error) {
        entry.failed = true;
        entry.completedReuseKey = undefined;
        entry.pendingReuseKey = undefined;
        throw error;
      }
    },
    endFrame(completed = false) {
      if (!active) return;
      active = false;
      if (disposed) {
        dropAll();
        return;
      }
      for (const [key, entry] of entries) {
        if (!used.has(key) || entry.failed) {
          drop(key, entry);
          continue;
        }
        trim(entry);
        if (completed) {
          if (entry.pendingReuseKey !== undefined) {
            entry.completedReuseKey = entry.pendingReuseKey;
          }
        } else {
          entry.completedReuseKey = undefined;
        }
        entry.pendingReuseKey = undefined;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      kawaseBloomPipeline = null;
      kawaseBloomPending = null;
      if (!active) dropAll();
    },
  };
}
