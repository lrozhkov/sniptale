import { SourceImageFilterError, type SourceImageFilterStack } from './contract';
import { createSourceImageFilterGpu } from './gpu';
import { compileSourceImageFilters } from './plan';
import { applySourceImageFilters } from './reference';

// The shared engine returns a premultiplied float texture. Present it on an
// owned RGBA canvas before reading back straight bytes for the raster editor.
const uploadTextureUsage = 0x02 | 0x04 | 0x10; // COPY_DST | TEXTURE_BINDING | RENDER_ATTACHMENT

const presentation = `
@group(0) @binding(0) var source: texture_2d<f32>;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let vertices = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(vertices[i], 0, 1);
}
@fragment fn fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  return textureLoad(source, vec2i(pixel.xy), 0);
}
`;

async function renderOnGpu(
  image: ImageData,
  stack: SourceImageFilterStack
): Promise<Uint8ClampedArray<ArrayBuffer> | null> {
  const gpu = globalThis.navigator?.gpu;
  const adapter = await gpu?.requestAdapter();
  if (!gpu || !adapter || adapter.info?.isFallbackAdapter || typeof OffscreenCanvas === 'undefined')
    return null;
  const { width, height } = image;
  if (Math.max(width, height) > adapter.limits.maxTextureDimension2D) return null;
  const program = compileSourceImageFilters(stack, { width, height }, 0, { fuseBloom: true });
  if (!program.steps.length) return new Uint8ClampedArray(image.data);
  const device = await adapter.requestDevice();
  const surface = new OffscreenCanvas(width, height);
  const backing = surface.getContext('webgpu');
  const gpuContext = backing && 'configure' in backing ? backing : null;
  let source: GPUTexture | undefined;
  let filters: Awaited<ReturnType<typeof createSourceImageFilterGpu>> | undefined;
  let checking = false;
  try {
    if (!gpuContext || Math.max(width, height) > device.limits.maxTextureDimension2D) return null;
    if (width * height * (20 + program.scratchCount * 8) > 512 * 1024 * 1024) return null;
    device.pushErrorScope('validation');
    checking = true;
    const upload = new OffscreenCanvas(width, height).getContext('2d');
    if (!upload) return null;
    upload.putImageData(image, 0, 0);
    const format = gpu.getPreferredCanvasFormat();
    gpuContext.configure({ device, format, alphaMode: 'premultiplied' });
    source = device.createTexture({
      size: [width, height],
      format: 'rgba8unorm',
      usage: uploadTextureUsage,
    });
    device.queue.copyExternalImageToTexture(
      { source: upload.canvas },
      { texture: source, premultipliedAlpha: true },
      [width, height]
    );
    filters = await createSourceImageFilterGpu(device, () => ({ release() {} }));
    await filters.prepare([program]);
    const module = device.createShaderModule({ code: presentation });
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vertex' },
      fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    filters.beginFrame();
    const encoder = device.createCommandEncoder();
    const result = filters.encode(encoder, source, 'static-image', program);
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: gpuContext.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: [0, 0, 0, 0],
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: result.createView() }],
      })
    );
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    const validation = device.popErrorScope();
    checking = false;
    const [error] = await Promise.all([validation, device.queue.onSubmittedWorkDone()]);
    if (error) return null;
    filters.endFrame(true);
    upload.clearRect(0, 0, width, height);
    upload.drawImage(surface, 0, 0);
    return upload.getImageData(0, 0, width, height).data;
  } finally {
    if (checking) await device.popErrorScope().catch(() => undefined);
    filters?.endFrame(false);
    filters?.dispose();
    source?.destroy();
    gpuContext?.unconfigure();
    device.destroy();
  }
}

/** Runs in the raster compute worker so GPU fallback never blocks inspector input. */
export async function renderStaticSourceFilters(
  image: ImageData,
  stack: SourceImageFilterStack
): Promise<Uint8ClampedArray> {
  try {
    const rendered = await renderOnGpu(image, stack);
    if (rendered) return rendered;
  } catch {
    // GPU loss or an unsupported backend leaves the original pixels available for CPU rendering.
  }
  if (image.width <= 0 || image.height <= 0) throw new SourceImageFilterError();
  return applySourceImageFilters(image.data, image.width, image.height, stack);
}
