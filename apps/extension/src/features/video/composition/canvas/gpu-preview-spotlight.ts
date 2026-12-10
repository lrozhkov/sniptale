import { GpuPreviewDeviceError } from './gpu-preview-device-error';
import type {
  GpuPreviewSpotlightDimRegion,
  GpuPreviewSpotlightDimSource,
} from './gpu-preview-types';

// WebGPU IDL flag values; the DOM types omit GPUBufferUsage constants in some configs.
export const SPOTLIGHT_COVERAGE_STORAGE_USAGE = 0x08 | 0x80; // COPY_DST | STORAGE
const COVERAGE_HEADER_WORDS = 8;
const SPOTLIGHT_COVERAGE_SHADER = `
struct Coverage {
  openingOrigin: vec2i,
  protectionOrigin: vec2i,
  hasProtection: u32,
  cropped: u32,
  padding: vec2u,
  values: array<u32>,
}
@group(0) @binding(0) var opening: texture_2d<f32>;
@group(0) @binding(1) var<storage, read> coverage: Coverage;
@group(0) @binding(2) var protection: texture_2d<f32>;

@vertex fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let screen = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(screen[index], 0, 1);
}

fn alphaAt(input: texture_2d<f32>, position: vec2i, origin: vec2i) -> u32 {
  let coordinate = position - origin;
  if (coverage.cropped != 0u &&
      (any(coordinate < vec2i(0)) || any(coordinate >= vec2i(textureDimensions(input))))) {
    return 0u;
  }
  return u32(round(textureLoad(input, coordinate, 0).a * 255.0));
}

@fragment fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let point = vec2i(position.xy);
  let inputAlpha = alphaAt(opening, point, coverage.openingOrigin);
  var index = inputAlpha;
  if (coverage.hasProtection != 0u) {
    let protectedAlpha = alphaAt(protection, point, coverage.protectionOrigin);
    index = inputAlpha * 256u + protectedAlpha;
  }
  let word = coverage.values[index >> 2u];
  let alpha = (word >> ((index & 3u) * 8u)) & 255u;
  return vec4f(0, 0, 0, f32(alpha) / 255.0);
}
`;

/** Packs the stock rounded alpha bytes for an opening and optional second protection raster. */
export function buildSpotlightCoverageTable(
  strength: number,
  weight: number,
  region: GpuPreviewSpotlightDimRegion,
  {
    radius = 1,
    protectionPresence,
    openingCrop,
    protectionCrop,
  }: {
    radius?: number;
    protectionPresence?: number;
    openingCrop?: GpuPreviewSpotlightDimRegion;
    protectionCrop?: GpuPreviewSpotlightDimRegion;
  } = {}
) {
  const protectedValues = protectionPresence === undefined ? 1 : 256;
  const lutBytes = new Uint8ClampedArray(256 * protectedValues);
  const table = new Uint32Array(COVERAGE_HEADER_WORDS + lutBytes.length / 4);
  table[0] = (openingCrop ?? region).x;
  table[1] = (openingCrop ?? region).y;
  table[2] = (protectionCrop ?? region).x;
  table[3] = (protectionCrop ?? region).y;
  table[4] = protectionPresence === undefined ? 0 : 1;
  table[5] = openingCrop || protectionCrop ? 1 : 0;
  for (let alpha = 0; alpha < 256; alpha++) {
    for (let protectedAlpha = 0; protectedAlpha < protectedValues; protectedAlpha++) {
      const outside =
        (1 - alpha / 255) * (1 - Math.min(1, ((protectionPresence ?? 0) * protectedAlpha) / 255));
      const index = alpha * protectedValues + protectedAlpha;
      lutBytes[index] = Math.round((255 * Math.max(0, strength * weight * outside)) / radius);
      table[COVERAGE_HEADER_WORDS + (index >> 2)]! |= lutBytes[index]! << ((index & 3) * 8);
    }
  }
  return { table, lutBytes, outside: lutBytes[0]! / 255 };
}

/** Input footprints stay independent of the output scissor and of each other. */
export function spotlightCoverageInputs(source: GpuPreviewSpotlightDimSource) {
  if (source.region.width === 0 || source.region.height === 0) return [];
  return [
    { source: source.aperture, crop: source.apertureCrop },
    ...(source.protection ? [{ source: source.protection, crop: source.protectionCrop }] : []),
  ].map(({ source: canvas, crop }) => {
    const region = crop?.region ?? source.region;
    return { canvas, region, bytes: region.width * region.height * 4, cache: crop?.cache };
  });
}

/** Validates private spotlight-dim aperture dimensions, crop bounds, and coverage table before encode. */
export function validateSpotlightDimSource(
  source: GpuPreviewSpotlightDimSource,
  maximumTextureDimension: number
): void {
  const { width, height, aperture, protection, region, table, lutBytes, outside } = source;
  const openingCrop = source.apertureCrop?.region ?? region;
  const protectionCrop = source.protectionCrop?.region ?? region;
  const validRegion = (value: GpuPreviewSpotlightDimRegion) =>
    [value.x, value.y, value.width, value.height].every(Number.isSafeInteger) &&
    value.x >= 0 &&
    value.y >= 0 &&
    value.width >= 0 &&
    value.height >= 0 &&
    value.x + value.width <= width &&
    value.y + value.height <= height;
  const lutLength = protection ? 65536 : 256;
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
    (protection && (protection.width !== width || protection.height !== height)) ||
    !validRegion(region) ||
    !validRegion(openingCrop) ||
    !validRegion(protectionCrop) ||
    (source.apertureCrop && (!openingCrop.width || !openingCrop.height)) ||
    (source.protectionCrop && (!protection || !protectionCrop.width || !protectionCrop.height)) ||
    !(table instanceof Uint32Array) ||
    table.length !== COVERAGE_HEADER_WORDS + lutLength / 4 ||
    table[0] !== openingCrop.x ||
    table[1] !== openingCrop.y ||
    table[2] !== protectionCrop.x ||
    table[3] !== protectionCrop.y ||
    table[4] !== (protection ? 1 : 0) ||
    table[5] !== (source.apertureCrop || source.protectionCrop ? 1 : 0) ||
    !(lutBytes instanceof Uint8ClampedArray) ||
    lutBytes.length !== lutLength ||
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
  protectionTexture?: GPUTexture;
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
    const opening = args.inputTexture.createView();
    pass.setPipeline(args.pipeline);
    pass.setBindGroup(
      0,
      args.device.createBindGroup({
        layout: args.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: opening },
          { binding: 1, resource: { buffer: args.tableBuffer } },
          { binding: 2, resource: args.protectionTexture?.createView() ?? opening },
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
  const protectionContext = source.protection?.getContext('2d', { willReadFrequently: true });
  if (!context || !sourceContext || (source.protection && !protectionContext)) {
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
    const protection = protectionContext?.getImageData(x, y, width, height).data;
    const output = context.createImageData(width, height);
    const dst = output.data;
    const lut = source.lutBytes;
    for (let pixel = 3; pixel < dst.length; pixel += 4) {
      const alpha = opening[pixel]!;
      const index = protection ? alpha * 256 + protection[pixel]! : alpha;
      dst[pixel] = lut[index]!;
    }
    context.putImageData(output, x, y);
  }
  return canvas;
}
