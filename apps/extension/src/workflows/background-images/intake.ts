import { sanitizeWebSnapshotSvgText } from '../../features/web-snapshot/sanitize-svg';
import { readWebSnapshotEncodedImageDimensionCandidates } from '../../features/web-snapshot/screenshot-validation';

export const BACKGROUND_IMAGE_ACCEPT =
  'image/png,image/jpeg,image/webp,image/avif,image/gif,image/bmp,image/x-icon,image/vnd.microsoft.icon,image/svg+xml';
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_SIDE = 16_384;
const MAX_PIXELS = 40_000_000;
const PROBE_CHUNK_BYTES = 64 * 1024;

type StoredRasterMimeType = 'image/png' | 'image/jpeg' | 'image/webp';

function assertDimensions(width: number, height: number) {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_SIDE ||
    height > MAX_SIDE ||
    width * height > MAX_PIXELS
  )
    throw new Error('Unsupported background dimensions');
}

function assertRasterDimensions(width: number, height: number): { width: number; height: number } {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) {
    throw new Error('Unsupported background dimensions');
  }
  assertDimensions(width, height);
  return { width, height };
}

function detectStoredRasterMimeType(bytes: Uint8Array): StoredRasterMimeType | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function hasValidPngIhdr(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 24 &&
    bytes[8] === 0x00 &&
    bytes[9] === 0x00 &&
    bytes[10] === 0x00 &&
    bytes[11] === 0x0d &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  );
}

function readCompactVp8lDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (
    bytes.length >= 25 &&
    bytes[12] === 0x56 &&
    bytes[13] === 0x50 &&
    bytes[14] === 0x38 &&
    bytes[15] === 0x4c &&
    bytes[20] === 0x2f
  ) {
    return {
      height: 1 + ((bytes[22]! >> 6) | (bytes[23]! << 2) | ((bytes[24]! & 0x0f) << 10)),
      width: 1 + bytes[21]! + ((bytes[22]! & 0x3f) << 8),
    };
  }
  return null;
}

function isJpegStartOfFrame(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

async function readSliceBytes(
  blob: Blob,
  start: number,
  end: number,
  signal?: AbortSignal
): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const slice = blob.slice(start, end);
  if (typeof slice.arrayBuffer !== 'function') {
    throw new Error('Unsupported background image');
  }
  const bytes = new Uint8Array(await slice.arrayBuffer());
  signal?.throwIfAborted();
  return bytes;
}

async function readJpegDimensionsBounded(
  blob: Blob,
  initialBytes: Uint8Array,
  signal?: AbortSignal
): Promise<{ width: number; height: number } | null> {
  const totalSize = blob.size;
  let buf = initialBytes;
  let bufStart = 0;

  const ensure = async (pos: number, needed: number): Promise<boolean> => {
    if (pos < 0 || needed < 0 || pos + needed > totalSize) return false;
    if (pos >= bufStart && pos + needed <= bufStart + buf.length) return true;
    const end = Math.min(totalSize, pos + Math.max(PROBE_CHUNK_BYTES, needed));
    buf = await readSliceBytes(blob, pos, end, signal);
    bufStart = pos;
    return pos + needed <= bufStart + buf.length;
  };

  const byteAt = (pos: number): number => buf[pos - bufStart]!;
  const uint16BE = (pos: number): number => byteAt(pos) * 256 + byteAt(pos + 1);

  let offset = 2;
  while (offset < totalSize) {
    if (!(await ensure(offset, 2))) return null;
    if (byteAt(offset) !== 0xff) return null;
    while (byteAt(offset + 1) === 0xff) {
      offset += 1;
      if (!(await ensure(offset, 2))) return null;
    }
    const marker = byteAt(offset + 1);
    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (!(await ensure(offset, 4))) return null;
    const segmentLength = uint16BE(offset + 2);
    if (segmentLength < 2 || offset + 2 + segmentLength > totalSize) return null;
    if (isJpegStartOfFrame(marker)) {
      if (segmentLength < 8 || !(await ensure(offset, 9))) return null;
      return {
        height: uint16BE(offset + 5),
        width: uint16BE(offset + 7),
      };
    }
    offset += 2 + segmentLength;
  }
  return null;
}

/**
 * Byte-only admission probe for stored Gallery background rasters (PNG, JPEG, WebP).
 * Verifies magic bytes, byte budget, and bounded pixel dimensions before browser decoding.
 */
export async function probeStoredBackgroundRaster(
  blob: Blob,
  signal?: AbortSignal
): Promise<{ width: number; height: number }> {
  signal?.throwIfAborted();
  if (
    !blob ||
    typeof blob.size !== 'number' ||
    !Number.isFinite(blob.size) ||
    blob.size < 12 ||
    blob.size > MAX_BYTES ||
    typeof blob.slice !== 'function'
  ) {
    throw new Error('Unsupported background image');
  }
  const initialBytes = await readSliceBytes(
    blob,
    0,
    Math.min(blob.size, PROBE_CHUNK_BYTES),
    signal
  );
  const mimeType = detectStoredRasterMimeType(initialBytes);
  if (!mimeType) {
    throw new Error('Unsupported background image');
  }
  if (mimeType === 'image/png') {
    if (!hasValidPngIhdr(initialBytes)) {
      throw new Error('Unsupported background image');
    }
    const size = readWebSnapshotEncodedImageDimensionCandidates(initialBytes, mimeType)[0];
    if (!size) throw new Error('Unsupported background image');
    return assertRasterDimensions(size.width, size.height);
  }
  if (mimeType === 'image/webp') {
    const size =
      readWebSnapshotEncodedImageDimensionCandidates(initialBytes, mimeType)[0] ??
      readCompactVp8lDimensions(initialBytes);
    if (!size) throw new Error('Unsupported background image');
    return assertRasterDimensions(size.width, size.height);
  }
  const size =
    readWebSnapshotEncodedImageDimensionCandidates(initialBytes, mimeType)[0] ??
    (await readJpegDimensionsBounded(blob, initialBytes, signal));
  if (!size) throw new Error('Unsupported background image');
  return assertRasterDimensions(size.width, size.height);
}

/** Prepare a passive SVG with explicit bounded dimensions before browser decoding. */
export function prepareBackgroundSvg(text: string): string {
  if (text.length > 2 * 1024 * 1024) throw new Error('Background SVG exceeds size limit');
  const clean = sanitizeWebSnapshotSvgText(text);
  const doc = new DOMParser().parseFromString(clean, 'image/svg+xml');
  const root = doc.documentElement;
  if (doc.querySelectorAll('*').length > 10000)
    throw new Error('Background SVG exceeds complexity limit');
  const view = root
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const length = (name: string, fallback: number | undefined) => {
    const value = root.getAttribute(name);
    if (!value) return fallback;
    const numeric = value.endsWith('px') ? value.slice(0, -2) : value;
    const parts = numeric.split('.');
    const decimal = parts.length <= 2 && parts.every((part) => /^[0-9]+$/.test(part));
    return decimal ? Number(numeric) : fallback;
  };
  const width = length('width', view?.[2]);
  const height = length('height', view?.[3]);
  if (width === undefined || height === undefined)
    throw new Error('Missing background SVG dimensions');
  assertDimensions(width, height);
  root.setAttribute('width', String(width));
  root.setAttribute('height', String(height));
  return new XMLSerializer().serializeToString(root);
}

/** SVG is rasterized once so all editor previews, projects and exporters use the same pixels. */
export async function prepareBackgroundImage(file: File, signal?: AbortSignal): Promise<File> {
  signal?.throwIfAborted();
  if (
    !BACKGROUND_IMAGE_ACCEPT.split(',').includes(file.type) ||
    !file.size ||
    file.size > MAX_BYTES
  )
    throw new Error('Unsupported background image');
  if (['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    const bitmap = await createImageBitmap(file);
    try {
      assertDimensions(bitmap.width, bitmap.height);
      signal?.throwIfAborted();
    } finally {
      bitmap.close();
    }
    return file;
  }
  const svg = file.type === 'image/svg+xml';
  const input = svg
    ? new Blob([prepareBackgroundSvg(await file.text())], { type: file.type })
    : file;
  signal?.throwIfAborted();
  const url = URL.createObjectURL(input);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    signal?.throwIfAborted();
    assertDimensions(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Background raster unavailable');
    context.drawImage(image, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Background encoding failed'))),
        'image/png'
      )
    );
    signal?.throwIfAborted();
    if (blob.size > MAX_BYTES) throw new Error('Background raster exceeds size limit');
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.png', { type: 'image/png' });
  } finally {
    URL.revokeObjectURL(url);
  }
}
