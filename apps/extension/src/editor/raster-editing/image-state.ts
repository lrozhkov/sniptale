import { isImageDataUrl } from '@sniptale/runtime-contracts/validation/data-url';
import {
  parseEditorRasterMetadata,
  type EditorRasterMetadata,
  type EditorRasterState,
} from '../../features/editor/document/raster-state';
import { applyRasterTiles } from './pixel-history';
import { dataUrlToBlob } from '../../platform/media-utils/data-url';
import { decodePngRgba, encodePngRgba } from '../../platform/media-utils/png-codec';
import {
  assertRasterSize,
  assertSelectionMask,
  type PixelBounds,
  type SelectionMask,
} from './contracts';
import {
  assertRasterPixelData,
  composeRasterPixels,
  composeRasterRegion,
  type RasterPixelData,
} from './pixels';

/** The encoded candidate cannot enter the existing editor image-resource profile. */
export class RasterImageResourceLimitError extends Error {
  override name = 'RasterImageResourceLimitError';

  constructor() {
    super('Raster result exceeds the supported image resource profile');
  }
}

function checkedMetadata(value: unknown): EditorRasterMetadata {
  const parsed = parseEditorRasterMetadata(
    value,
    (source, kind): source is string =>
      isImageDataUrl(source) && (kind === 'image' || source.startsWith('data:image/png;'))
  );
  if (!parsed) throw new Error('Invalid retained raster state');
  return parsed;
}

async function imageBlob(source: string, signal?: AbortSignal): Promise<Blob> {
  signal?.throwIfAborted();
  // Decode only admitted raster data URLs locally without any network request path.
  if (!isImageDataUrl(source)) throw new Error('Invalid retained raster state');
  try {
    return await dataUrlToBlob(source, signal);
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
}

function encodeRasterBase64(bytes: Uint8Array, signal?: AbortSignal): string {
  const native = bytes as Uint8Array & { toBase64?: () => string };
  if (native.toBase64) return native.toBase64();
  const chunks: string[] = [];
  // Each complete block contains a multiple of three bytes, so padding occurs only at the end.
  for (let offset = 0; offset < bytes.length; offset += 49_152) {
    signal?.throwIfAborted();
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + 49_152))));
  }
  return chunks.join('');
}

async function imageDataUrl(blob: Blob, signal?: AbortSignal): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  signal?.throwIfAborted();
  const source = `data:image/png;base64,${encodeRasterBase64(bytes, signal)}`;
  signal?.throwIfAborted();
  if (!isImageDataUrl(source)) throw new RasterImageResourceLimitError();
  return source;
}

async function encodeBytes(
  size: { width: number; height: number },
  rgba: Uint8ClampedArray,
  signal?: AbortSignal
): Promise<string> {
  const blob = await encodePngRgba({ ...size, rgba, ...(signal ? { signal } : {}) });
  return imageDataUrl(blob, signal);
}

function isOpaque(rgba: Uint8ClampedArray): boolean {
  for (let offset = 3; offset < rgba.length; offset += 4) {
    if (rgba[offset] !== 255) return false;
  }
  return true;
}

/** Canvas can encode opaque RGB exactly. Keep alpha-bearing planes on the byte-preserving codec. */
async function encodeColorPlane(pixels: RasterPixelData, signal?: AbortSignal): Promise<string> {
  const { width, height, color } = pixels;
  if (typeof OffscreenCanvas === 'function' && isOpaque(color)) {
    let canvas: OffscreenCanvas | undefined;
    try {
      canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d', { alpha: false });
      if (context) {
        const rgba = context.createImageData(width, height);
        rgba.data.set(color);
        context.putImageData(rgba, 0, 0);
        return await imageDataUrl(await canvas.convertToBlob({ type: 'image/png' }), signal);
      }
    } catch {
      signal?.throwIfAborted();
      // Some image sizes and browser encoders need the existing exact fallback.
    } finally {
      if (canvas) canvas.width = 0;
    }
  }
  return encodeBytes(pixels, color, signal);
}

async function browserPixels(
  blob: Blob,
  size: { width: number; height: number },
  signal?: AbortSignal
): Promise<Uint8ClampedArray> {
  const bitmap = await createImageBitmap(blob);
  try {
    signal?.throwIfAborted();
    if (bitmap.width !== size.width || bitmap.height !== size.height)
      throw new Error('Raster resource dimensions do not match its retained state');
    const canvas = new OffscreenCanvas(size.width, size.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Raster pixel context is unavailable');
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, size.width, size.height).data;
  } finally {
    bitmap.close();
  }
}

async function colorPixels(
  source: string,
  size: { width: number; height: number },
  signal?: AbortSignal
): Promise<Uint8ClampedArray> {
  const blob = await imageBlob(source, signal);
  if (blob.type === 'image/png') {
    try {
      return await decodePngRgba({
        bytes: new Uint8Array(await blob.arrayBuffer()),
        ...size,
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      signal?.throwIfAborted();
      // Other admitted image profiles retain the browser's existing color conversion.
      if (typeof createImageBitmap !== 'function') throw error;
    }
  }
  return browserPixels(blob, size, signal);
}

async function maskPixels(
  source: string,
  size: { width: number; height: number },
  signal?: AbortSignal
): Promise<Uint8ClampedArray> {
  const blob = await imageBlob(source, signal);
  return decodePngRgba({
    bytes: new Uint8Array(await blob.arrayBuffer()),
    ...size,
    ...(signal ? { signal } : {}),
  });
}

/** Create the first retained state without changing the source or publishing a document. */
export function createEditorRasterMetadata(
  source: string,
  width: number,
  height: number,
  crop: EditorRasterState['crop'] = { x: 0, y: 0, width, height }
): EditorRasterMetadata {
  assertRasterSize({ width, height });
  return checkedMetadata({
    sniptaleRasterState: { version: 1, width, height, crop },
    sniptaleRasterOriginalData: source,
  });
}

/** Visibility and layer masks share the same lossless grayscale representation. */
export async function decodeRasterCoverage(
  source: string,
  size: { width: number; height: number },
  signal?: AbortSignal
) {
  const count = assertRasterSize(size);
  const rgba = await maskPixels(source, size, signal);
  const coverage = new Uint8Array(count);
  for (let index = 0; index < count; index++) {
    const offset = index * 4;
    const value = rgba[offset]!;
    if (value !== rgba[offset + 1] || value !== rgba[offset + 2] || rgba[offset + 3] !== 255)
      throw new Error('Raster visibility must be an opaque grayscale PNG');
    coverage[index] = value;
  }
  return coverage;
}

export async function encodeRasterCoverage(
  size: { width: number; height: number },
  coverage: Uint8Array,
  signal?: AbortSignal
) {
  const count = assertRasterSize(size);
  if (coverage.length !== count) throw new RangeError('Invalid mask dimensions');
  const rgba = new Uint8ClampedArray(count * 4);
  for (let index = 0; index < count; index++) {
    rgba.fill(coverage[index]!, index * 4, index * 4 + 3);
    rgba[index * 4 + 3] = 255;
  }
  return encodeBytes({ width: size.width, height: size.height }, rgba, signal);
}

/** Decode accepted planes. Key bytes bypass Canvas alpha premultiplication. */
export async function decodeEditorRasterPixels(
  metadata: unknown,
  signal?: AbortSignal
): Promise<RasterPixelData> {
  const state = checkedMetadata(metadata);
  const size = state.sniptaleRasterState;
  assertRasterSize(size);
  signal?.throwIfAborted();
  if (
    state.sniptaleRasterColorData &&
    state.sniptaleRasterColorData !== state.sniptaleRasterOriginalData
  ) {
    // A retained original must also have the declared source dimensions.
    await colorPixels(state.sniptaleRasterOriginalData, size, signal);
  }
  const color = await colorPixels(
    state.sniptaleRasterColorData ?? state.sniptaleRasterOriginalData,
    size,
    signal
  );
  const visibility = state.sniptaleRasterVisibilityData
    ? await decodeRasterCoverage(state.sniptaleRasterVisibilityData, size, signal)
    : null;
  const key = state.sniptaleRasterKeyData
    ? await maskPixels(state.sniptaleRasterKeyData, size, signal)
    : null;
  signal?.throwIfAborted();
  const pixels = { width: size.width, height: size.height, color, visibility, key };
  return state.sniptaleRasterTiles ? applyRasterTiles(pixels, state.sniptaleRasterTiles) : pixels;
}

function hasKey(key: Uint8ClampedArray | null): boolean {
  if (!key) return false;
  for (let offset = 3; offset < key.length; offset += 4) if (key[offset]) return true;
  return false;
}

function hasHiddenColor(color: Uint8ClampedArray): boolean {
  for (let offset = 0; offset < color.length; offset += 4) {
    if (color[offset + 3] === 0 && (color[offset] || color[offset + 1] || color[offset + 2]))
      return true;
  }
  return false;
}

function checkPlaneSize(metadata: EditorRasterMetadata, planes: RasterPixelData): void {
  assertRasterPixelData(planes);
  if (
    planes.width !== metadata.sniptaleRasterState.width ||
    planes.height !== metadata.sniptaleRasterState.height
  )
    throw new Error('Raster planes do not match the retained source dimensions');
}

/** Encode a candidate; unchanged plane references reuse their existing immutable resources. */
export async function encodeEditorRasterPixels(
  metadata: unknown,
  before: RasterPixelData,
  after: RasterPixelData,
  signal?: AbortSignal
): Promise<{ metadata: EditorRasterMetadata; visibleFullDataUrl: string }> {
  const state = checkedMetadata(metadata);
  checkPlaneSize(state, before);
  checkPlaneSize(state, after);
  signal?.throwIfAborted();
  const color =
    !state.sniptaleRasterTiles && after.color === before.color
      ? state.sniptaleRasterColorData
      : await encodeColorPlane(after, signal);
  let visibility = state.sniptaleRasterVisibilityData;
  if (state.sniptaleRasterTiles || after.visibility !== before.visibility) {
    visibility = undefined;
    if (after.visibility && !after.visibility.every((value) => value === 255)) {
      visibility = await encodeRasterCoverage(after, after.visibility, signal);
    }
  }
  let key = state.sniptaleRasterKeyData;
  if (state.sniptaleRasterTiles || after.key !== before.key)
    key = hasKey(after.key) && after.key ? await encodeBytes(after, after.key, signal) : undefined;
  const next: EditorRasterMetadata = {
    sniptaleRasterState: state.sniptaleRasterState,
    sniptaleRasterOriginalData: state.sniptaleRasterOriginalData,
    ...(color ? { sniptaleRasterColorData: color } : {}),
    ...(visibility ? { sniptaleRasterVisibilityData: visibility } : {}),
    ...(key ? { sniptaleRasterKeyData: key } : {}),
  };
  const visibleFullDataUrl =
    (!after.visibility || after.visibility.every((value) => value === 255)) &&
    !hasKey(after.key) &&
    !hasHiddenColor(after.color)
      ? (color ?? state.sniptaleRasterOriginalData)
      : await encodeBytes(after, composeRasterPixels(after), signal);
  signal?.throwIfAborted();
  return { metadata: checkedMetadata(next), visibleFullDataUrl };
}

/** Selection is binary and full-grid. Layer coverage has one alpha byte per copied pixel. */
export function applyFragmentCoverage(
  rgba: Uint8ClampedArray,
  stride: number,
  crop: PixelBounds,
  selection: SelectionMask,
  coverage?: Uint8Array,
  signal?: AbortSignal
) {
  if (coverage && coverage.length !== crop.width * crop.height)
    throw new RangeError('Invalid fragment coverage');
  if (!selection && !coverage) return;
  for (let y = 0; y < crop.height; y++) {
    signal?.throwIfAborted();
    for (let x = 0; x < crop.width; x++) {
      const index = y * crop.width + x;
      const offset = 4 * index;
      const selected = !selection || !!selection[(crop.y + y) * stride + crop.x + x];
      const alpha = selected
        ? Math.round((rgba[offset + 3]! * (coverage?.[index] ?? 255)) / 255)
        : 0;
      if (alpha) rgba[offset + 3] = alpha;
      else rgba.fill(0, offset, offset + 4);
    }
  }
}

/** Encode a source-coordinate fragment; unselected and hidden pixels contain no source RGB. */
export async function encodeRasterFragment(
  pixels: RasterPixelData,
  crop: PixelBounds,
  selection: SelectionMask = null,
  signal?: AbortSignal,
  coverage?: Uint8Array
): Promise<string> {
  assertRasterPixelData(pixels);
  assertSelectionMask(selection, pixels.width * pixels.height);
  if (
    ![crop.x, crop.y, crop.width, crop.height].every(Number.isInteger) ||
    crop.x < 0 ||
    crop.y < 0 ||
    crop.width < 1 ||
    crop.height < 1 ||
    crop.x + crop.width > pixels.width ||
    crop.y + crop.height > pixels.height
  )
    throw new RangeError('Raster fragment must be inside the source');
  signal?.throwIfAborted();
  const rgba = composeRasterRegion(pixels, crop);
  applyFragmentCoverage(rgba, pixels.width, crop, selection, coverage, signal);
  return encodeBytes(crop, rgba, signal);
}
