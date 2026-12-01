import { GpuPreviewDeviceError } from './gpu-preview-device-error';
import type {
  GpuPreviewSpotlightDimRegion,
  GpuPreviewSpotlightDimSource,
} from './gpu-preview-types';

// WebGPU IDL flag values; the DOM types omit GPUBufferUsage constants in some configs.
export const SPOTLIGHT_COVERAGE_STORAGE_USAGE = 0x08 | 0x80; // COPY_DST | STORAGE
export const SPOTLIGHT_COVERAGE_TABLE_BYTES = 272;

const SPOTLIGHT_COVERAGE_SHADER = `
struct Coverage {
  origin: vec2u,
  padding: vec2u,
  values: array<u32, 64>,
}
@group(0) @binding(0) var opening: texture_2d<f32>;
@group(0) @binding(1) var<storage, read> coverage: Coverage;

@vertex fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let screen = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(screen[index], 0, 1);
}

@fragment fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let coordinate = vec2i(vec2u(position.xy) - coverage.origin);
  let inputAlpha = u32(round(textureLoad(opening, coordinate, 0).a * 255.0));
  let word = coverage.values[inputAlpha >> 2u];
  let alpha = (word >> ((inputAlpha & 3u) * 8u)) & 255u;
  return vec4f(0, 0, 0, f32(alpha) / 255.0);
}
`;

/** Computes exact stock float64/Math.round dim bytes and packs the 272-byte GPU storage table. */
export function buildSpotlightCoverageTable(
  dim: number,
  weight: number,
  region: GpuPreviewSpotlightDimRegion
) {
  const lutBytes = new Uint8ClampedArray(256);
  for (let alpha = 0; alpha < 256; alpha++) {
    const outside = 1 - alpha / 255;
    lutBytes[alpha] = Math.round(255 * Math.max(0, dim * weight * outside));
  }
  const table = new Uint32Array(68);
  table[0] = region.x;
  table[1] = region.y;
  for (let alpha = 0; alpha < 256; alpha++) {
    table[4 + (alpha >> 2)]! |= lutBytes[alpha]! << ((alpha & 3) * 8);
  }
  return { table, lutBytes, outside: lutBytes[0]! / 255 };
}

/** Validates private spotlight-dim aperture dimensions, crop bounds, and coverage table before encode. */
export function validateSpotlightDimSource(
  source: GpuPreviewSpotlightDimSource,
  maximumTextureDimension: number
): void {
  const { width, height, aperture, region, table, lutBytes, outside } = source;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > maximumTextureDimension ||
    height > maximumTextureDimension
  )
    throw new Error('GPU preview dimensions are unavailable.');
  if (
    !aperture ||
    aperture.width !== width ||
    aperture.height !== height ||
    !Number.isSafeInteger(region.x) ||
    !Number.isSafeInteger(region.y) ||
    !Number.isSafeInteger(region.width) ||
    !Number.isSafeInteger(region.height) ||
    region.x < 0 ||
    region.y < 0 ||
    region.width < 0 ||
    region.height < 0 ||
    region.x + region.width > width ||
    region.y + region.height > height ||
    !(table instanceof Uint32Array) ||
    table.length !== 68 ||
    table[0] !== region.x ||
    table[1] !== region.y ||
    !(lutBytes instanceof Uint8ClampedArray) ||
    lutBytes.length !== 256 ||
    !Number.isFinite(outside) ||
    outside < 0 ||
    outside > 1
  )
    throw new Error('GPU preview spotlight source is unavailable.');
}

/** Compiles the optional spotlight coverage pipeline on the existing device; non-device failures return null. */
export async function createSpotlightCoveragePipeline(
  device: GPUDevice
): Promise<GPURenderPipeline | null> {
  try {
    const module = device.createShaderModule({ code: SPOTLIGHT_COVERAGE_SHADER });
    return await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] },
      primitive: { topology: 'triangle-list' },
    });
  } catch (error) {
    if (
      typeof GPUPipelineError !== 'undefined' &&
      error instanceof GPUPipelineError &&
      error.reason === 'internal'
    )
      throw new GpuPreviewDeviceError('GPU preview pipeline device failure.', { cause: error });
    return null;
  }
}

/** Records a single RGBA8 clear + scissored coverage draw into the existing frame encoder. */
export function encodeSpotlightCoveragePass(args: {
  device: GPUDevice;
  encoder: GPUCommandEncoder;
  pipeline: GPURenderPipeline;
  inputTexture: GPUTexture | undefined;
  resultTexture: GPUTexture;
  tableBuffer: GPUBuffer | undefined;
  region: GpuPreviewSpotlightDimRegion;
  outside: number;
}): void {
  const pass = args.encoder.beginRenderPass({
    colorAttachments: [
      {
        view: args.resultTexture.createView(),
        loadOp: 'clear',
        storeOp: 'store',
        clearValue: { r: 0, g: 0, b: 0, a: args.outside },
      },
    ],
  });
  if (args.inputTexture && args.tableBuffer && args.region.width > 0 && args.region.height > 0) {
    pass.setPipeline(args.pipeline);
    pass.setBindGroup(
      0,
      args.device.createBindGroup({
        layout: args.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: args.inputTexture.createView() },
          { binding: 1, resource: { buffer: args.tableBuffer } },
        ],
      })
    );
    pass.setScissorRect(args.region.x, args.region.y, args.region.width, args.region.height);
    pass.draw(3);
  }
  pass.end();
}

/** Exact stock CPU dim fallback used only if the GPU slot refuses coverage pipeline or admission. */
export function materializeStockDimFromAperture(
  source: GpuPreviewSpotlightDimSource
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const sourceContext = source.aperture.getContext('2d', { willReadFrequently: true });
  if (!context || !sourceContext) {
    canvas.width = canvas.height = 0;
    throw new Error('Spotlight stock fallback compositor is unavailable.');
  }
  const outsideByte = source.lutBytes[0] ?? 0;
  context.globalCompositeOperation = 'copy';
  context.fillStyle = `#000000${outsideByte.toString(16).padStart(2, '0')}`;
  context.fillRect(0, 0, source.width, source.height);
  const { x, y, width, height } = source.region;
  if (width > 0 && height > 0) {
    const opening = sourceContext.getImageData(x, y, width, height).data;
    const output = context.createImageData(width, height);
    const dst = output.data;
    const lut = source.lutBytes;
    for (let pixel = 3; pixel < dst.length; pixel += 4) {
      dst[pixel] = lut[opening[pixel]!]!;
    }
    context.putImageData(output, x, y);
  }
  return canvas;
}
