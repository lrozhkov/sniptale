import {
  GL_TRANSITION_RESOURCES,
  glTransitionUniforms,
  resolveGlTransition,
  type GlTransitionGeometryLayout,
  type GlTransitionSelection,
} from '../../project/transition/gl-catalog';
import { GpuPreviewValidationError } from './gpu-preview-device-error';

const VERTEX = `
struct Vertex { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex fn vertex(@builtin(vertex_index) index: u32) -> Vertex {
  let points = array<vec2<f32>,3>(vec2<f32>(-1,-1),vec2<f32>(3,-1),vec2<f32>(-1,3));
  var result: Vertex;
  result.position = vec4<f32>(points[index],0,1);
  result.uv = points[index] * .5 + .5;
  return result;
}`;
type Reservation = { release(): void };
type AssetLoader = (path: string) => Promise<Uint8Array<ArrayBuffer>>;
type GeometryPreparation = {
  pipeline: GPUComputePipeline;
  workgroups: number;
  ratio?: number;
} & ({ buffer: GPUBuffer } | { texture: GPUTexture; workgroupsY: number });
type Prepared = {
  name: string;
  pipeline: GPURenderPipeline;
  textures: GPUTexture[];
  uniformBytes: number;
  geometry?: GeometryPreparation;
};
type GeometryFrame = {
  width?: number;
  height: number;
  ratio?: number;
  mixTexture?(): GPUTexture;
  retain(resource: Reservation): void;
};
type GeometryAllocation = {
  bytes: number;
  workgroups: number;
  ratio?: number;
  image?: { width: number; height: number };
};

function geometryAllocation(
  layout: GlTransitionGeometryLayout,
  frame: GeometryFrame
): GeometryAllocation | null {
  if (layout.kind === 'endpoint-mix') {
    const width = frame.width ?? 0;
    const height = frame.height;
    if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1)
      return null;
    return {
      bytes: width * height * 4,
      workgroups: Math.ceil(width / 8),
      image: { width, height },
    };
  }
  if (layout.kind === 'scanlines') {
    // Three bolts with three branches each. One vec4 describes a stroke at a given y.
    return { bytes: frame.height * 12 * 16, workgroups: Math.ceil(frame.height / 64) };
  }
  const ratio = Math.fround(frame.ratio ?? 0);
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  const columns = Math.ceil(ratio * layout.maximumShardsPerUnit) + layout.columnPadding;
  return { bytes: columns * layout.gridRows * layout.cellBytes, workgroups: 1, ratio };
}

function completed<T>(result: PromiseSettledResult<T>): T {
  if (result.status === 'rejected') throw result.reason;
  return result.value;
}

/** Reuse the compositor's device. Immutable shader resources are shared; each encoded pass owns a uniform buffer. */
export function createGlTransitionGpu(args: {
  device: GPUDevice;
  format: GPUTextureFormat;
  load: AssetLoader;
  reserve(bytes: number): Reservation;
  deviceFailure?: () => Error | null;
  prepareGeometry?: boolean;
}) {
  const { device } = args;
  const programs = new Map<
    string,
    {
      promise: Promise<GPURenderPipeline>;
      signals: Set<AbortSignal | undefined>;
      settled: boolean;
    }
  >();
  const prepared = new Map<string, Promise<Prepared>>();
  const geometryPipelines = new WeakMap<
    GPURenderPipeline,
    {
      compute: GPUComputePipeline;
      canonical: string;
      layout: GlTransitionGeometryLayout;
      fallback?: { promise: Promise<GPURenderPipeline> };
    }
  >();
  const textures = new Map<string, Promise<{ texture: GPUTexture; reservation: Reservation }>>();
  const sampler = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });
  let disposed = false;
  const unavailable = () =>
    disposed ? new Error('GL transition backend is disposed.') : args.deviceFailure?.();
  const checkAvailable = () => {
    const error = unavailable();
    if (error) throw error;
  };
  const load = async (path: string, sha256: string, maximum: number) => {
    const bytes = await args.load(path);
    checkAvailable();
    if (bytes.byteLength > maximum) throw new Error('GL transition asset exceeds its budget.');
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      (value) => value.toString(16).padStart(2, '0')
    ).join('');
    checkAvailable();
    if (digest !== sha256) throw new Error('GL transition asset identity differs.');
    return bytes;
  };
  const texture = (name: string) => {
    let pending = textures.get(name);
    if (pending) return pending;
    pending = (async () => {
      const resource = GL_TRANSITION_RESOURCES.find((entry) => entry.name === name);
      if (!resource) throw new Error('GL transition texture is unavailable.');
      const bytes = await load(
        resource.path,
        resource.sha256,
        resource.width * resource.height * 4
      );
      if (bytes.byteLength !== resource.width * resource.height * 4)
        throw new Error('GL transition texture dimensions differ.');
      const reservation = args.reserve(bytes.byteLength);
      let result: GPUTexture | null = null;
      try {
        result = device.createTexture({
          size: [resource.width, resource.height],
          format: 'rgba8unorm',
          usage: 0x02 | 0x04,
        });
        device.queue.writeTexture({ texture: result }, bytes, { bytesPerRow: resource.width * 4 }, [
          resource.width,
          resource.height,
        ]);
        return { texture: result, reservation };
      } catch (error) {
        result?.destroy();
        reservation.release();
        throw error;
      }
    })();
    textures.set(name, pending);
    void pending.catch(() => {
      if (textures.get(name) === pending) textures.delete(name);
    });
    return pending;
  };
  const readShader = async (asset: { path: string; sha256: string }) =>
    new TextDecoder('utf-8', { fatal: true }).decode(
      await load(asset.path, asset.sha256, 1024 * 1024)
    );
  const compile = async (
    fragment: string,
    geometry?: { compute: string; canonical: string; layout: GlTransitionGeometryLayout }
  ) => {
    const renderProgram = async () => {
      const module = device.createShaderModule({ code: fragment + VERTEX });
      return device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'vertex' },
        fragment: {
          module,
          entryPoint: 'main',
          targets: [
            {
              format: args.format,
              blend: {
                color: { srcFactor: 'src-alpha', dstFactor: 'zero' },
                alpha: { srcFactor: 'one', dstFactor: 'zero' },
              },
            },
          ],
        },
        primitive: { topology: 'triangle-list' },
      });
    };
    const computeProgram = async () =>
      geometry === undefined
        ? undefined
        : device.createComputePipelineAsync({
            layout: 'auto',
            compute: {
              module: device.createShaderModule({ code: geometry.compute }),
              entryPoint:
                geometry.layout.kind === 'scanlines'
                  ? 'prepareRows'
                  : geometry.layout.kind === 'endpoint-mix'
                    ? 'prepareMix'
                    : 'prepareShards',
            },
          });
    // Both creations and the pop are issued synchronously within this device scope.
    device.pushErrorScope('validation');
    const [render, preparation, validation] = await Promise.allSettled([
      renderProgram(),
      computeProgram(),
      (async () => device.popErrorScope())(),
    ]);
    const pipeline = completed(render);
    const compute = completed(preparation);
    const error = completed(validation);
    if (error) throw new GpuPreviewValidationError(error.message, { cause: error });
    if (geometry && compute)
      geometryPipelines.set(pipeline, {
        compute,
        canonical: geometry.canonical,
        layout: geometry.layout,
      });
    return pipeline;
  };
  const prepareProgram = (
    selection: GlTransitionSelection,
    signal?: AbortSignal
  ): Promise<GPURenderPipeline> => {
    const error = unavailable();
    if (error) return Promise.reject(error);
    if (signal?.aborted) {
      try {
        signal.throwIfAborted();
      } catch (error) {
        return Promise.reject(error);
      }
    }
    const descriptor = resolveGlTransition(selection);
    if (!descriptor)
      return Promise.reject(new Error('GL transition implementation is unavailable.'));
    const existing = programs.get(descriptor.name);
    if (existing) {
      if (!existing.settled) existing.signals.add(signal);
      return existing.promise;
    }
    const signals = new Set<AbortSignal | undefined>([signal]);
    let entry!: {
      promise: Promise<GPURenderPipeline>;
      signals: Set<AbortSignal | undefined>;
      settled: boolean;
    };
    const promise = (async () => {
      try {
        const canonical = await readShader(descriptor.implementation.wgsl);
        const checkDemand = () => {
          checkAvailable();
          if ([...signals].every((item) => item?.aborted))
            throw new Error('GL transition preparation was aborted.');
        };
        checkDemand();
        let pipeline: GPURenderPipeline | undefined;
        if (
          args.prepareGeometry &&
          descriptor.geometry &&
          typeof device.createComputePipelineAsync === 'function'
        ) {
          const stages = descriptor.geometry;
          try {
            const [fragment, compute] = await Promise.allSettled([
              readShader(stages.fragment),
              readShader(stages.compute),
            ]);
            checkDemand();
            pipeline = await compile(completed(fragment), {
              compute: completed(compute),
              canonical,
              layout: stages.layout,
            });
          } catch {
            // The independently verified source program can still render on this device.
            checkDemand();
          }
        }
        pipeline ??= await compile(canonical);
        checkAvailable();
        entry.settled = true;
        signals.clear();
        return pipeline;
      } catch (error) {
        if (programs.get(descriptor.name) === entry) programs.delete(descriptor.name);
        throw error;
      }
    })();
    entry = { promise, signals, settled: false };
    programs.set(descriptor.name, entry);
    void promise.catch(() => {});
    return promise;
  };
  const prepare = (selection: GlTransitionSelection): Promise<Prepared> => {
    const error = unavailable();
    if (error) return Promise.reject(error);
    const descriptor = resolveGlTransition(selection);
    if (!descriptor)
      return Promise.reject(new Error('GL transition implementation is unavailable.'));
    let pending = prepared.get(descriptor.name);
    if (pending) return pending;
    pending = (async () => {
      try {
        const pipeline = await prepareProgram(selection);
        const resources = descriptor.textures.length
          ? await Promise.all(descriptor.textures.map((name) => texture(name)))
          : [];
        checkAvailable();
        return {
          name: descriptor.name,
          pipeline,
          textures: resources.map((entry) => entry.texture),
          uniformBytes: descriptor.layout.size,
        };
      } catch (error) {
        if (prepared.get(descriptor.name) === pending) prepared.delete(descriptor.name);
        throw error;
      }
    })();
    prepared.set(descriptor.name, pending);
    void pending.catch(() => {});
    return pending;
  };
  return {
    prepareProgram,
    async prepare(selection: GlTransitionSelection, frame?: GeometryFrame): Promise<Prepared> {
      const ready = await prepare(selection);
      const pipeline = geometryPipelines.get(ready.pipeline);
      if (!pipeline) return ready;
      const storage = frame && geometryAllocation(pipeline.layout, frame);
      if (
        frame &&
        storage &&
        Number.isSafeInteger(storage.bytes) &&
        storage.bytes > 0 &&
        (storage.image
          ? storage.image.width <= device.limits.maxTextureDimension2D &&
            storage.image.height <= device.limits.maxTextureDimension2D
          : !(
              storage.bytes > device.limits.maxStorageBufferBindingSize ||
              storage.bytes > device.limits.maxBufferSize
            ))
      ) {
        let held: Reservation | undefined;
        let resource: GPUBuffer | GPUTexture | undefined;
        const release = () => {
          try {
            resource?.destroy();
          } finally {
            resource = undefined;
            const reservation = held;
            held = undefined;
            reservation?.release();
          }
        };
        try {
          const mixTexture = storage.image ? frame.mixTexture : undefined;
          held = args.reserve(ready.uniformBytes + (mixTexture ? 0 : storage.bytes));
          const common = {
            pipeline: pipeline.compute,
            workgroups: storage.workgroups,
            ...(storage.ratio === undefined ? {} : { ratio: storage.ratio }),
          };
          let preparation: GeometryPreparation;
          if (storage.image) {
            const texture =
              mixTexture?.() ??
              device.createTexture({
                size: [storage.image.width, storage.image.height],
                format: 'rgba8unorm',
                usage: 0x04 | 0x08,
              });
            if (!mixTexture) resource = texture;
            preparation = { ...common, texture, workgroupsY: Math.ceil(storage.image.height / 8) };
          } else {
            const buffer = device.createBuffer({ size: storage.bytes, usage: 0x80 });
            resource = buffer;
            preparation = { ...common, buffer };
          }
          frame.retain({ release });
          return { ...ready, geometry: preparation };
        } catch {
          release();
          checkAvailable();
        }
      }
      const fallback = (pipeline.fallback ??= { promise: compile(pipeline.canonical) });
      try {
        const compiled = await fallback.promise;
        checkAvailable();
        return { ...ready, pipeline: compiled };
      } catch (error) {
        if (pipeline.fallback === fallback) delete pipeline.fallback;
        throw error;
      }
    },
    /** The frame slot releases this buffer only after its existing GPU completion barrier. */
    encode(request: {
      encoder: GPUCommandEncoder;
      prepared: Prepared;
      selection: GlTransitionSelection;
      progress: number;
      ratio: number;
      from: GPUTexture;
      to: GPUTexture;
      destination: GPUTexture;
    }): { release(): void } {
      if (disposed) throw new Error('GL transition backend is disposed.');
      if (request.selection.name !== request.prepared.name)
        throw new Error('GL transition pipeline identity differs.');
      const bytes = glTransitionUniforms(request.selection, request.progress, request.ratio);
      if (!bytes) throw new Error('GL transition parameters are invalid.');
      const geometry = request.prepared.geometry;
      if (geometry?.ratio !== undefined && geometry.ratio !== Math.fround(request.ratio))
        throw new Error('GL transition geometry aspect ratio differs.');
      const mixed = geometry && 'texture' in geometry ? geometry.texture : undefined;
      if (
        mixed &&
        [request.from, request.to, request.destination].some(
          (texture) => texture.width !== mixed.width || texture.height !== mixed.height
        )
      )
        throw new Error('GL transition mix dimensions differ.');
      const reservation = geometry ? null : args.reserve(bytes.byteLength);
      let buffer: GPUBuffer | null = null;
      try {
        buffer = device.createBuffer({ size: bytes.byteLength, usage: 0x08 | 0x40 });
        device.queue.writeBuffer(buffer, 0, bytes);
        const endpoints = [
          { binding: 2, resource: request.from.createView() },
          { binding: 3, resource: request.to.createView() },
        ];
        const preparedBinding = geometry && {
          binding: 4,
          resource:
            'texture' in geometry ? geometry.texture.createView() : { buffer: geometry.buffer },
        };
        if (geometry && preparedBinding) {
          const inputs = device.createBindGroup({
            layout: geometry.pipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer } },
              ...(mixed ? endpoints : []),
              preparedBinding,
            ],
          });
          const prepare = request.encoder.beginComputePass();
          prepare.setPipeline(geometry.pipeline);
          prepare.setBindGroup(0, inputs);
          if ('workgroupsY' in geometry)
            prepare.dispatchWorkgroups(geometry.workgroups, geometry.workgroupsY);
          else prepare.dispatchWorkgroups(geometry.workgroups);
          prepare.end();
        }
        const group = device.createBindGroup({
          layout: request.prepared.pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer } },
            { binding: 1, resource: sampler },
            ...endpoints,
            ...(preparedBinding ? [preparedBinding] : []),
            ...request.prepared.textures.map((texture, index) => ({
              binding: 4 + index,
              resource: texture.createView(),
            })),
          ],
        });
        const pass = request.encoder.beginRenderPass({
          colorAttachments: [
            {
              view: request.destination.createView(),
              clearValue: [0, 0, 0, 0],
              loadOp: 'clear',
              storeOp: 'store',
            },
          ],
        });
        pass.setPipeline(request.prepared.pipeline);
        pass.setBindGroup(0, group);
        pass.draw(3);
        pass.end();
        let released = false;
        return {
          release() {
            if (!released) {
              released = true;
              buffer?.destroy();
              reservation?.release();
            }
          },
        };
      } catch (error) {
        buffer?.destroy();
        reservation?.release();
        throw error;
      }
    },
    /** The compositor calls disposal after draining its frame slots. */
    async dispose() {
      if (disposed) return;
      disposed = true;
      const [results] = await Promise.all([
        Promise.allSettled(textures.values()),
        Promise.allSettled(Array.from(programs.values(), (entry) => entry.promise)),
      ]);
      for (const result of results)
        if (result.status === 'fulfilled') {
          result.value.texture.destroy();
          result.value.reservation.release();
        }
      textures.clear();
      prepared.clear();
      programs.clear();
    },
  };
}

/** Only generated package paths reach this loader; redirects and external origins are not admitted. */
export async function loadLocalGlTransitionAsset(path: string): Promise<Uint8Array<ArrayBuffer>> {
  if (!/^video-effects\/transitions\/[A-Za-z0-9_/-]+\.(?:wgsl|glsl|rgba)$/u.test(path))
    throw new Error('GL transition asset path is invalid.');
  const url = new URL(path, new URL('/', location.href));
  const response = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error('GL transition asset is unavailable.');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('GL transition asset has no body.');
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      length += item.value.byteLength;
      if (length > 1024 * 1024) throw new Error('GL transition asset exceeds its budget.');
      chunks.push(item.value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

const GL_VERTEX = `#version 300 es
precision highp float;
out vec2 _sniptaleUv;
void main() {
  vec2 points[3]=vec2[3](vec2(-1,-1),vec2(3,-1),vec2(-1,3));
  vec2 p=points[gl_VertexID];gl_Position=vec4(p,0,1);_sniptaleUv=p*.5+.5;
}`;
const GL_FRAGMENT_PREFIX = `#version 300 es
precision highp float;
precision highp int;
in vec2 _sniptaleUv;
out vec4 _sniptaleResult;
uniform sampler2D _sniptaleFrom;
uniform sampler2D _sniptaleTo;
uniform float progress;
uniform float ratio;
vec4 _sniptaleStraight(vec4 c){return c.a>0.0?vec4(c.rgb/c.a,c.a):vec4(0);}
vec4 getFromColor(vec2 uv){return _sniptaleStraight(texture(_sniptaleFrom,uv));}
vec4 getToColor(vec2 uv){return _sniptaleStraight(texture(_sniptaleTo,uv));}
`;

/** The fallback graphics owner supplies its context and serializes drawing and publication. */
function createGlTransitionWebGl(args: { gl: WebGL2RenderingContext; load: AssetLoader }) {
  const { gl } = args;
  const programs = new Map<string, Promise<WebGLProgram>>();
  const extras = new Map<string, Promise<WebGLTexture>>();
  const sources: WebGLTexture[] = [];
  const configureBoundTexture = () => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  let disposed = false;
  const check = () => {
    if (disposed || gl.isContextLost()) throw new Error('GL transition fallback is unavailable.');
  };
  const load = async (path: string, identity: string, maximum: number) => {
    const bytes = await args.load(path);
    check();
    if (bytes.byteLength > maximum) throw new Error('GL transition asset exceeds its budget.');
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (value) =>
      value.toString(16).padStart(2, '0')
    ).join('');
    check();
    if (sha !== identity) throw new Error('GL transition asset identity differs.');
    return bytes;
  };
  const shader = (kind: number, source: string) => {
    const result = gl.createShader(kind);
    if (!result) throw new Error('GL transition shader is unavailable.');
    gl.shaderSource(result, source);
    gl.compileShader(result);
    if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) {
      const reason = gl.getShaderInfoLog(result);
      gl.deleteShader(result);
      throw new Error(`GL transition shader failed: ${reason}`);
    }
    return result;
  };
  const prepare = (selection: GlTransitionSelection): Promise<WebGLProgram> => {
    check();
    const descriptor = resolveGlTransition(selection);
    if (!descriptor)
      return Promise.reject(new Error('GL transition implementation is unavailable.'));
    let pending = programs.get(descriptor.name);
    if (pending) return pending;
    pending = (async () => {
      const bytes = await load(
        descriptor.implementation.glsl3.path,
        descriptor.implementation.glsl3.sha256,
        1024 * 1024
      );
      const vertex = shader(gl.VERTEX_SHADER, GL_VERTEX);
      let fragment: WebGLShader | null = null,
        program: WebGLProgram | null = null;
      try {
        fragment = shader(
          gl.FRAGMENT_SHADER,
          GL_FRAGMENT_PREFIX +
            new TextDecoder('utf-8', { fatal: true }).decode(bytes) +
            '\nvoid main(){vec4 c=transition(_sniptaleUv);_sniptaleResult=vec4(c.rgb*c.a,c.a);}\n'
        );
        program = gl.createProgram();
        if (!program) throw new Error('GL transition program is unavailable.');
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS))
          throw new Error(`GL transition link failed: ${gl.getProgramInfoLog(program)}`);
        for (const name of descriptor.textures) {
          if (extras.has(name)) {
            await extras.get(name);
            continue;
          }
          const pendingTexture = (async () => {
            const resource = GL_TRANSITION_RESOURCES.find((entry) => entry.name === name);
            if (!resource) throw new Error('GL transition texture is unavailable.');
            const pixels = await load(
              resource.path,
              resource.sha256,
              resource.width * resource.height * 4
            );
            if (pixels.byteLength !== resource.width * resource.height * 4)
              throw new Error('GL transition texture dimensions differ.');
            const texture = gl.createTexture();
            if (!texture) throw new Error('GL transition texture allocation failed.');
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texImage2D(
              gl.TEXTURE_2D,
              0,
              gl.RGBA8,
              resource.width,
              resource.height,
              0,
              gl.RGBA,
              gl.UNSIGNED_BYTE,
              pixels
            );
            configureBoundTexture();
            return texture;
          })();
          extras.set(name, pendingTexture);
          void pendingTexture.catch(() => {
            if (extras.get(name) === pendingTexture) extras.delete(name);
          });
          await pendingTexture;
        }
        check();
        return program;
      } catch (error) {
        if (program) gl.deleteProgram(program);
        throw error;
      } finally {
        gl.deleteShader(vertex);
        if (fragment) gl.deleteShader(fragment);
      }
    })();
    programs.set(descriptor.name, pending);
    void pending.catch(() => {
      if (programs.get(descriptor.name) === pending) programs.delete(descriptor.name);
    });
    return pending;
  };
  return {
    prepare,
    /** Inputs already have source selection, color interpretation, orientation and geometry applied. */
    async render(request: {
      selection: GlTransitionSelection;
      progress: number;
      ratio: number;
      width: number;
      height: number;
      from: HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
      to: HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
      signal: AbortSignal;
      destination?: WebGLFramebuffer | null;
    }) {
      request.signal.throwIfAborted();
      check();
      const packed = glTransitionUniforms(request.selection, request.progress, request.ratio);
      const descriptor = resolveGlTransition(request.selection);
      if (
        !packed ||
        !descriptor ||
        !Number.isSafeInteger(request.width) ||
        !Number.isSafeInteger(request.height) ||
        request.width < 1 ||
        request.height < 1 ||
        request.width * request.height > 3840 * 2160
      )
        throw new Error('GL transition frame is invalid.');
      const program = await prepare(request.selection);
      request.signal.throwIfAborted();
      check();
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, request.destination ?? null);
      gl.viewport(0, 0, request.width, request.height);
      gl.disable(gl.BLEND);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.colorMask(true, true, true, true);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      for (const [index, input] of [request.from, request.to].entries()) {
        let texture = sources[index];
        if (!texture) {
          texture = gl.createTexture() ?? undefined;
          if (!texture) throw new Error('GL transition input allocation failed.');
          sources[index] = texture;
        }
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, input!);
        configureBoundTexture();
        gl.uniform1i(
          gl.getUniformLocation(program, index === 0 ? '_sniptaleFrom' : '_sniptaleTo'),
          index
        );
      }
      for (const [index, name] of descriptor.textures.entries()) {
        const texture = await extras.get(name);
        request.signal.throwIfAborted();
        check();
        if (!texture) throw new Error('GL transition texture is unavailable.');
        gl.activeTexture(gl.TEXTURE0 + index + 2);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(gl.getUniformLocation(program, name), index + 2);
      }
      const bytes = new DataView(packed);
      for (const uniform of descriptor.layout.uniforms) {
        const location = gl.getUniformLocation(program, uniform.name);
        switch (uniform.type) {
          case 'bool':
          case 'int':
            gl.uniform1i(location, bytes.getInt32(uniform.offset, true));
            break;
          case 'float':
            gl.uniform1f(location, bytes.getFloat32(uniform.offset, true));
            break;
          case 'ivec2':
            gl.uniform2iv(location, new Int32Array(packed, uniform.offset, 2));
            break;
          case 'vec2':
            gl.uniform2fv(location, new Float32Array(packed, uniform.offset, 2));
            break;
          case 'vec3':
            gl.uniform3fv(location, new Float32Array(packed, uniform.offset, 3));
            break;
          case 'vec4':
            gl.uniform4fv(location, new Float32Array(packed, uniform.offset, 4));
            break;
        }
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('GL transition drawing failed.');
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      const [compiled, loaded] = await Promise.all([
        Promise.allSettled(programs.values()),
        Promise.allSettled(extras.values()),
      ]);
      for (const result of compiled)
        if (result.status === 'fulfilled') gl.deleteProgram(result.value);
      for (const result of loaded)
        if (result.status === 'fulfilled') gl.deleteTexture(result.value);
      for (const source of sources) gl.deleteTexture(source);
      programs.clear();
      extras.clear();
      sources.length = 0;
    },
  };
}

/** Serial fallback owner. Inputs stay borrowed until the completed shader result is copied to the caller. */
export function createGlTransitionCanvas(
  args: {
    ownerDocument: Pick<Document, 'createElement'>;
    reserve(bytes: number): Reservation;
  },
  createBackend: typeof createGlTransitionWebGl = createGlTransitionWebGl
) {
  let surface:
    | {
        canvas: HTMLCanvasElement;
        gl: WebGL2RenderingContext;
        backend: ReturnType<typeof createGlTransitionWebGl>;
        reservation: Reservation;
      }
    | undefined;
  let active = false,
    disposed = false;
  const lifetime = new AbortController();
  const retire = () => {
    if (active || !disposed || !surface) return;
    const previous = surface;
    surface = undefined;
    const release = () => {
      try {
        previous.gl.getExtension('WEBGL_lose_context')?.loseContext();
      } finally {
        previous.canvas.width = previous.canvas.height = 0;
        previous.reservation.release();
      }
    };
    void previous.backend.dispose().then(release, release);
  };
  return {
    dispose() {
      disposed = true;
      lifetime.abort();
      retire();
    },
    async render(
      request: Omit<
        Parameters<ReturnType<typeof createGlTransitionWebGl>['render']>[0],
        'destination'
      > & { context: CanvasRenderingContext2D }
    ): Promise<void> {
      if (disposed) throw new Error('GL transition fallback is disposed.');
      if (active) throw new Error('GL transition fallback frame is already in flight.');
      const signal = AbortSignal.any([request.signal, lifetime.signal]);
      signal.throwIfAborted();
      if (
        !Number.isSafeInteger(request.width) ||
        !Number.isSafeInteger(request.height) ||
        request.width <= 0 ||
        request.height <= 0 ||
        request.width * request.height > 3840 * 2160 ||
        !glTransitionUniforms(request.selection, request.progress, request.ratio)
      )
        throw new Error('GL transition frame is invalid.');
      active = true;
      try {
        const bytes = request.width * request.height * 12 + 32768;
        if (!surface) {
          const reservation = args.reserve(bytes);
          let gl: WebGL2RenderingContext | null = null;
          try {
            const canvas = args.ownerDocument.createElement('canvas');
            canvas.width = request.width;
            canvas.height = request.height;
            gl = canvas.getContext('webgl2', {
              alpha: true,
              premultipliedAlpha: true,
              antialias: false,
              depth: false,
              stencil: false,
            });
            if (!gl) throw new Error('GL transition fallback is unavailable.');
            surface = {
              canvas,
              gl,
              backend: createBackend({ gl, load: loadLocalGlTransitionAsset }),
              reservation,
            };
          } catch (error) {
            try {
              gl?.getExtension('WEBGL_lose_context')?.loseContext();
            } finally {
              reservation.release();
            }
            throw error;
          }
        } else if (
          surface.canvas.width !== request.width ||
          surface.canvas.height !== request.height
        ) {
          const reservation = args.reserve(bytes);
          surface.reservation.release();
          surface.reservation = reservation;
          surface.canvas.width = request.width;
          surface.canvas.height = request.height;
        }
        await surface.backend.render({ ...request, signal });
        signal.throwIfAborted();
        request.context.save();
        try {
          request.context.setTransform(1, 0, 0, 1, 0, 0);
          request.context.globalAlpha = 1;
          request.context.globalCompositeOperation = 'copy';
          request.context.filter = 'none';
          request.context.shadowColor = 'transparent';
          request.context.shadowBlur = 0;
          request.context.shadowOffsetX = request.context.shadowOffsetY = 0;
          request.context.drawImage(surface.canvas, 0, 0);
        } finally {
          request.context.restore();
        }
      } finally {
        active = false;
        retire();
      }
    },
  };
}
