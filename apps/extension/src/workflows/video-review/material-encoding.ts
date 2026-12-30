type AnimationFormat = 'gif' | 'webp';

interface AnimationEncoder {
  add(frame: ImageData): Promise<void>;
  finish(): Blob;
}

const WAV_HEADER_BYTES = 44;
const WAV_PCM_FORMAT = 1;
const WAV_BITS_PER_SAMPLE = 16;
const WAV_BYTES_PER_SAMPLE = 2;
const MAX_UINT16 = 0xffff;
const MAX_UINT24 = 0xffffff;
const MAX_UINT32 = 0xffffffff;

const GIF_MAX_DIMENSION = MAX_UINT16;
const WEBP_MAX_DIMENSION = 16_383;
const GIF_UNITS_PER_SECOND = 100;
const WEBP_UNITS_PER_SECOND = 1000;
const MAX_ANIMATION_FPS = 1000;

const WEBP_VP8X_FLAG_ANIMATION = 0x02;
const WEBP_VP8X_FLAG_ALPHA = 0x10;
const WEBP_ANMF_FLAG_NO_BLEND = 0x02;
const WEBP_ANMF_HEADER_BYTES = 16;

const GIF_HISTOGRAM_SIZE = 32_768;
const GIF_LZW_MAX_CODE = 4096;
const GIF_LZW_TABLE_SIZE = 8192;
const GIF_LZW_TABLE_MASK = GIF_LZW_TABLE_SIZE - 1;

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let index = 0; index < text.length; index++) {
    target[offset + index] = text.charCodeAt(index) & 0xff;
  }
}

function readAscii(source: Uint8Array, offset: number, length: number): string {
  let result = '';
  for (let index = 0; index < length; index++) {
    result += String.fromCharCode(source[offset + index] ?? 0);
  }
  return result;
}

function writeUint24LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
}

function readUint24LE(source: Uint8Array, offset: number): number {
  const b0 = source[offset] ?? 0;
  const b1 = source[offset + 1] ?? 0;
  const b2 = source[offset + 2] ?? 0;
  return b0 | (b1 << 8) | (b2 << 16);
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let totalLength = 0;
  for (const part of parts) {
    totalLength += part.byteLength;
  }
  const output = new Uint8Array(new ArrayBuffer(totalLength));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

function clampPcm16(sample: number): number {
  if (Number.isNaN(sample)) return 0;
  const clamped = Math.max(-1, Math.min(1, sample));
  const scaled = Math.round(clamped * (clamped < 0 ? 32_768 : 32_767));
  return Math.max(-32_768, Math.min(32_767, scaled));
}

/**
 * Encodes planar floating-point audio channels into an interleaved PCM16 little-endian RIFF WAVE
 * blob with strict container bounds checks.
 */
export function encodePcmWav(channels: readonly Float32Array[], sampleRate: number): Blob {
  const channelCount = channels.length;
  if (channelCount < 1 || channelCount > MAX_UINT16) {
    throw new RangeError('WAV encoding requires between 1 and 65535 audio channels.');
  }
  if (!Number.isInteger(sampleRate) || sampleRate <= 0 || sampleRate > MAX_UINT32) {
    throw new RangeError('WAV sampleRate must be a positive 32-bit integer.');
  }
  const firstChannel = channels[0];
  if (!firstChannel || firstChannel.length === 0) {
    throw new RangeError('WAV encoding requires at least one sample frame.');
  }
  const frameCount = firstChannel.length;
  for (let channelIndex = 1; channelIndex < channelCount; channelIndex++) {
    const channel = channels[channelIndex];
    if (!channel || channel.length !== frameCount) {
      throw new RangeError('All WAV channels must have identical sample lengths.');
    }
  }

  const blockAlign = channelCount * WAV_BYTES_PER_SAMPLE;
  if (blockAlign > MAX_UINT16) {
    throw new RangeError('WAV blockAlign exceeds 16-bit container limit.');
  }
  const byteRate = sampleRate * blockAlign;
  if (byteRate > MAX_UINT32) {
    throw new RangeError('WAV byteRate exceeds 32-bit container limit.');
  }
  const dataBytes = frameCount * blockAlign;
  const riffSize = WAV_HEADER_BYTES - 8 + dataBytes;
  if (riffSize > MAX_UINT32) {
    throw new RangeError('WAV payload exceeds 32-bit RIFF container limit.');
  }

  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataBytes);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  writeAscii(bytes, 0, 'RIFF');
  view.setUint32(4, riffSize, true);
  writeAscii(bytes, 8, 'WAVE');
  writeAscii(bytes, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, WAV_PCM_FORMAT, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, WAV_BITS_PER_SAMPLE, true);
  writeAscii(bytes, 36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = WAV_HEADER_BYTES;
  for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
    for (let channelIndex = 0; channelIndex < channelCount; channelIndex++) {
      const sample = channels[channelIndex]?.[frameIndex] ?? 0;
      view.setInt16(offset, clampPcm16(sample), true);
      offset += WAV_BYTES_PER_SAMPLE;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

interface DelayAccumulator {
  next(): number;
}

/** Compensates fractional frame-delay rounding by tracking cumulative target ticks. */
function createDelayAccumulator(
  fps: number,
  unitsPerSecond: number,
  maxDelay: number
): DelayAccumulator {
  let frameIndex = 0;
  let emittedUnits = 0;
  return {
    next(): number {
      frameIndex += 1;
      const targetUnits = Math.round((frameIndex * unitsPerSecond) / fps);
      const rawDelay = targetUnits - emittedUnits;
      const delay = Math.max(1, Math.min(maxDelay, rawDelay));
      emittedUnits += delay;
      return delay;
    },
  };
}

function validateAnimationDimensions(
  format: AnimationFormat,
  width: number,
  height: number,
  fps: number
): void {
  const maxDimension = format === 'gif' ? GIF_MAX_DIMENSION : WEBP_MAX_DIMENSION;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > maxDimension ||
    height > maxDimension
  ) {
    throw new RangeError(
      `Animation dimensions must be integers between 1 and ${maxDimension} for ${format}.`
    );
  }
  const unitsPerSecond = format === 'gif' ? GIF_UNITS_PER_SECOND : WEBP_UNITS_PER_SECOND;
  const maxDelay = format === 'gif' ? MAX_UINT16 : MAX_UINT24;
  if (!Number.isFinite(fps) || fps <= 0 || fps > MAX_ANIMATION_FPS) {
    throw new RangeError(`Animation fps must be finite and in (0, ${MAX_ANIMATION_FPS}].`);
  }
  if (Math.round(unitsPerSecond / fps) > maxDelay) {
    throw new RangeError(`Animation fps ${fps} exceeds maximum frame duration for ${format}.`);
  }
}

function validateFrame(frame: ImageData, width: number, height: number): void {
  if (!frame || frame.width !== width || frame.height !== height) {
    throw new RangeError(
      `Expected ${width}x${height} frame, received ${frame?.width ?? 0}x${frame?.height ?? 0}.`
    );
  }
  const expectedLength = width * height * 4;
  if (!(frame.data instanceof Uint8ClampedArray) || frame.data.byteLength !== expectedLength) {
    throw new RangeError('Frame RGBA data buffer does not match expected dimensions.');
  }
}

interface ParsedWebpFrame {
  payload: Uint8Array;
  hasAlpha: boolean;
}

function extractWebpFrame(bytes: Uint8Array, width: number, height: number): ParsedWebpFrame {
  if (bytes.byteLength < 12) {
    throw new Error('Encoded WebP frame is truncated.');
  }
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WEBP') {
    throw new Error('Encoded WebP frame is missing the RIFF/WEBP header.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffSize = view.getUint32(4, true);
  if (riffSize + 8 !== bytes.byteLength) {
    throw new Error('Encoded WebP RIFF size does not match byte length.');
  }

  let offset = 12;
  let alphChunk: Uint8Array | null = null;
  let vp8Chunk: Uint8Array | null = null;
  let vp8lChunk: Uint8Array | null = null;
  let hasAlpha = false;
  let verifiedDimensions = false;

  while (offset < bytes.byteLength) {
    if (offset + 8 > bytes.byteLength) {
      throw new Error('Encoded WebP contains a truncated chunk header.');
    }
    const fourCc = readAscii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const paddedSize = chunkSize + (chunkSize & 1);
    const chunkEnd = offset + 8 + chunkSize;
    const nextOffset = offset + 8 + paddedSize;
    if (nextOffset > bytes.byteLength) {
      throw new Error(`Encoded WebP chunk "${fourCc}" exceeds container bounds.`);
    }
    const payloadOffset = offset + 8;

    if (fourCc === 'VP8X') {
      if (chunkSize !== 10) {
        throw new Error('Encoded WebP VP8X chunk must be exactly 10 bytes.');
      }
      const vp8xWidth = readUint24LE(bytes, payloadOffset + 4) + 1;
      const vp8xHeight = readUint24LE(bytes, payloadOffset + 7) + 1;
      if (vp8xWidth !== width || vp8xHeight !== height) {
        throw new Error(`Encoded WebP VP8X dimensions ${vp8xWidth}x${vp8xHeight} mismatch.`);
      }
      if (((bytes[payloadOffset] ?? 0) & WEBP_VP8X_FLAG_ALPHA) !== 0) {
        hasAlpha = true;
      }
      verifiedDimensions = true;
    } else if (fourCc === 'ALPH') {
      if (alphChunk !== null) {
        throw new Error('Encoded WebP frame contains duplicate ALPH chunks.');
      }
      alphChunk = bytes.slice(offset, nextOffset);
      hasAlpha = true;
    } else if (fourCc === 'VP8 ') {
      if (vp8Chunk !== null || vp8lChunk !== null) {
        throw new Error('Encoded WebP frame contains multiple image bitstream chunks.');
      }
      if (chunkSize < 10) {
        throw new Error('Encoded WebP VP8 chunk is too small to hold a keyframe header.');
      }
      const isKeyframe = ((bytes[payloadOffset] ?? 1) & 1) === 0;
      const hasStartCode =
        bytes[payloadOffset + 3] === 0x9d &&
        bytes[payloadOffset + 4] === 0x01 &&
        bytes[payloadOffset + 5] === 0x2a;
      if (!isKeyframe || !hasStartCode) {
        throw new Error('Encoded WebP VP8 chunk is not a valid keyframe.');
      }
      const vp8Width = view.getUint16(payloadOffset + 6, true) & 0x3fff;
      const vp8Height = view.getUint16(payloadOffset + 8, true) & 0x3fff;
      if (vp8Width !== width || vp8Height !== height) {
        throw new Error(`Encoded WebP VP8 dimensions ${vp8Width}x${vp8Height} mismatch.`);
      }
      vp8Chunk = bytes.slice(offset, nextOffset);
      verifiedDimensions = true;
    } else if (fourCc === 'VP8L') {
      if (vp8Chunk !== null || vp8lChunk !== null) {
        throw new Error('Encoded WebP frame contains multiple image bitstream chunks.');
      }
      if (chunkSize < 5 || bytes[payloadOffset] !== 0x2f) {
        throw new Error('Encoded WebP VP8L chunk has an invalid header.');
      }
      const bits = view.getUint32(payloadOffset + 1, true);
      const vp8lWidth = (bits & 0x3fff) + 1;
      const vp8lHeight = ((bits >>> 14) & 0x3fff) + 1;
      if (vp8lWidth !== width || vp8lHeight !== height) {
        throw new Error(`Encoded WebP VP8L dimensions ${vp8lWidth}x${vp8lHeight} mismatch.`);
      }
      if (((bits >>> 28) & 1) !== 0) {
        hasAlpha = true;
      }
      vp8lChunk = bytes.slice(offset, nextOffset);
      verifiedDimensions = true;
    } else if (fourCc === 'ANIM' || fourCc === 'ANMF') {
      throw new Error(`Encoded WebP frame unexpectedly contains ${fourCc} animation chunk.`);
    }

    if (chunkEnd < nextOffset && bytes[chunkEnd] !== 0) {
      throw new Error(`Encoded WebP chunk "${fourCc}" has non-zero padding byte.`);
    }
    offset = nextOffset;
  }

  if (!verifiedDimensions) {
    throw new Error('Encoded WebP frame is missing verifiable image dimensions.');
  }
  if (vp8lChunk !== null) {
    if (alphChunk !== null) {
      throw new Error('Encoded WebP VP8L frame cannot also carry an ALPH chunk.');
    }
    return { payload: vp8lChunk, hasAlpha };
  }
  if (vp8Chunk === null) {
    throw new Error('Encoded WebP frame is missing a VP8 or VP8L bitstream chunk.');
  }
  const payload = alphChunk !== null ? concatBytes([alphChunk, vp8Chunk]) : vp8Chunk;
  return { payload, hasAlpha };
}

interface CompressedWebpFrame {
  payload: Uint8Array;
  durationMs: number;
}

function buildAnimatedWebp(
  width: number,
  height: number,
  frames: readonly CompressedWebpFrame[],
  hasAlpha: boolean
): Blob {
  // RIFF header (12) + VP8X (18) + ANIM (14) + ANMF chunks.
  let bodyBytes = 4 + 18 + 14;
  for (const frame of frames) {
    const anmfPayloadSize = WEBP_ANMF_HEADER_BYTES + frame.payload.byteLength;
    bodyBytes += 8 + anmfPayloadSize + (anmfPayloadSize & 1);
  }
  if (bodyBytes > MAX_UINT32) {
    throw new RangeError('Animated WebP exceeds 32-bit RIFF container limit.');
  }

  const buffer = new ArrayBuffer(8 + bodyBytes);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  writeAscii(bytes, 0, 'RIFF');
  view.setUint32(4, bodyBytes, true);
  writeAscii(bytes, 8, 'WEBP');

  // VP8X extended file header.
  writeAscii(bytes, 12, 'VP8X');
  view.setUint32(16, 10, true);
  bytes[20] = WEBP_VP8X_FLAG_ANIMATION | (hasAlpha ? WEBP_VP8X_FLAG_ALPHA : 0);
  writeUint24LE(bytes, 24, width - 1);
  writeUint24LE(bytes, 27, height - 1);

  // ANIM global parameters: transparent background, loopCount = 0 (infinite).
  writeAscii(bytes, 30, 'ANIM');
  view.setUint32(34, 6, true);
  view.setUint32(38, 0, true);
  view.setUint16(42, 0, true);

  let offset = 44;
  for (const frame of frames) {
    const anmfPayloadSize = WEBP_ANMF_HEADER_BYTES + frame.payload.byteLength;
    writeAscii(bytes, offset, 'ANMF');
    view.setUint32(offset + 4, anmfPayloadSize, true);
    // Frame X = 0, Frame Y = 0 (bytes offset+8..offset+13 remain zero).
    writeUint24LE(bytes, offset + 14, width - 1);
    writeUint24LE(bytes, offset + 17, height - 1);
    writeUint24LE(bytes, offset + 20, frame.durationMs);
    bytes[offset + 23] = WEBP_ANMF_FLAG_NO_BLEND;
    bytes.set(frame.payload, offset + 24);
    offset += 8 + anmfPayloadSize + (anmfPayloadSize & 1);
  }

  return new Blob([buffer], { type: 'image/webp' });
}

function createWebpAnimationEncoder(
  width: number,
  height: number,
  fps: number,
  signal: AbortSignal
): AnimationEncoder {
  const delays = createDelayAccumulator(fps, WEBP_UNITS_PER_SECOND, MAX_UINT24);
  const frames: CompressedWebpFrame[] = [];
  let canvas: OffscreenCanvas | null = null;
  let context: OffscreenCanvasRenderingContext2D | null = null;
  let hasAlpha = false;
  let busy = false;
  let finished = false;

  const release = () => {
    signal.removeEventListener('abort', release);
    frames.length = 0;
    canvas = null;
    context = null;
  };
  signal.addEventListener('abort', release, { once: true });

  return {
    async add(frame: ImageData): Promise<void> {
      signal.throwIfAborted();
      if (finished) {
        throw new Error('Animation encoder has already finished.');
      }
      if (busy) {
        throw new Error('Animation encoder does not support concurrent add() calls.');
      }
      validateFrame(frame, width, height);

      busy = true;
      try {
        if (!canvas) {
          if (typeof OffscreenCanvas !== 'function') {
            throw new Error('OffscreenCanvas is unavailable for WebP encoding.');
          }
          canvas = new OffscreenCanvas(width, height);
          context = canvas.getContext('2d');
        }
        if (!context) {
          throw new Error('OffscreenCanvas 2D context is unavailable for WebP encoding.');
        }
        context.clearRect(0, 0, width, height);
        context.putImageData(frame, 0, 0);

        const blob = await canvas.convertToBlob({ type: 'image/webp' });
        signal.throwIfAborted();
        if (blob.type !== 'image/webp') {
          throw new Error(`Expected image/webp frame blob, received "${blob.type || 'unknown'}".`);
        }

        const encodedBytes = new Uint8Array(await blob.arrayBuffer());
        signal.throwIfAborted();
        const parsed = extractWebpFrame(encodedBytes, width, height);
        if (parsed.hasAlpha) {
          hasAlpha = true;
        }
        frames.push({
          payload: parsed.payload,
          durationMs: delays.next(),
        });
      } finally {
        busy = false;
      }
    },

    finish(): Blob {
      signal.throwIfAborted();
      if (busy) {
        throw new Error('Cannot finish animation while a frame is still being encoded.');
      }
      if (finished) {
        throw new Error('Animation encoder has already finished.');
      }
      if (frames.length === 0) {
        throw new Error('Cannot finish animation with zero frames.');
      }
      finished = true;
      try {
        return buildAnimatedWebp(width, height, frames, hasAlpha);
      } finally {
        release();
      }
    },
  };
}

interface ColorBox {
  bins: number[];
  pixelCount: number;
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
}

interface QuantizedFrame {
  palette: Uint8Array;
  lctSizeField: number;
  indices: Uint8Array;
  hasTransparency: boolean;
  transparentIndex: number;
}

function buildColorBox(bins: number[], counts: Uint32Array): ColorBox {
  let pixelCount = 0;
  let rMin = 31;
  let rMax = 0;
  let gMin = 31;
  let gMax = 0;
  let bMin = 31;
  let bMax = 0;

  for (const bin of bins) {
    pixelCount += counts[bin] ?? 0;
    const r = (bin >>> 10) & 31;
    const g = (bin >>> 5) & 31;
    const b = bin & 31;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
  }

  return { bins, pixelCount, rMin, rMax, gMin, gMax, bMin, bMax };
}

function boxPriority(box: ColorBox): number {
  if (box.bins.length <= 1) return -1;
  const maxRange = Math.max(box.rMax - box.rMin, box.gMax - box.gMin, box.bMax - box.bMin);
  return maxRange * Math.sqrt(box.pixelCount);
}

function splitColorBox(box: ColorBox, counts: Uint32Array): [ColorBox, ColorBox] {
  const rRange = box.rMax - box.rMin;
  const gRange = box.gMax - box.gMin;
  const bRange = box.bMax - box.bMin;

  let shift = 0;
  if (rRange >= gRange && rRange >= bRange) {
    shift = 10;
  } else if (gRange >= bRange) {
    shift = 5;
  }

  const sorted = box.bins.slice().sort((left, right) => {
    const leftChannel = (left >>> shift) & 31;
    const rightChannel = (right >>> shift) & 31;
    return leftChannel - rightChannel;
  });

  const halfCount = box.pixelCount / 2;
  let accumulated = 0;
  let splitIndex = 1;
  for (let index = 0; index < sorted.length - 1; index++) {
    accumulated += counts[sorted[index] ?? 0] ?? 0;
    splitIndex = index + 1;
    if (accumulated >= halfCount) break;
  }

  return [
    buildColorBox(sorted.slice(0, splitIndex), counts),
    buildColorBox(sorted.slice(splitIndex), counts),
  ];
}

/** Quantizes one RGBA frame into an adaptive GIF palette using 5-bit median cut. */
function quantizeFrame(frame: ImageData): QuantizedFrame {
  const pixelCount = frame.width * frame.height;
  const rgba = frame.data;
  const counts = new Uint32Array(GIF_HISTOGRAM_SIZE);
  const sumR = new Float64Array(GIF_HISTOGRAM_SIZE);
  const sumG = new Float64Array(GIF_HISTOGRAM_SIZE);
  const sumB = new Float64Array(GIF_HISTOGRAM_SIZE);
  const activeBins: number[] = [];
  let hasTransparency = false;

  for (let pixelIndex = 0; pixelIndex < pixelCount; pixelIndex++) {
    const offset = pixelIndex * 4;
    const alpha = rgba[offset + 3] ?? 255;
    if (alpha < 128) {
      hasTransparency = true;
      continue;
    }
    const r = rgba[offset] ?? 0;
    const g = rgba[offset + 1] ?? 0;
    const b = rgba[offset + 2] ?? 0;
    const bin = ((r >>> 3) << 10) | ((g >>> 3) << 5) | (b >>> 3);
    const prevCount = counts[bin] ?? 0;
    if (prevCount === 0) {
      activeBins.push(bin);
    }
    counts[bin] = prevCount + 1;
    sumR[bin] = (sumR[bin] ?? 0) + r;
    sumG[bin] = (sumG[bin] ?? 0) + g;
    sumB[bin] = (sumB[bin] ?? 0) + b;
  }

  const maxOpaqueColors = hasTransparency ? 255 : 256;
  const boxes: ColorBox[] = [];
  if (activeBins.length > 0) {
    boxes.push(buildColorBox(activeBins, counts));
    while (boxes.length < maxOpaqueColors) {
      let bestIndex = -1;
      let bestScore = 0;
      for (let index = 0; index < boxes.length; index++) {
        const box = boxes[index];
        if (!box) continue;
        const score = boxPriority(box);
        if (score > bestScore) {
          bestScore = score;
          bestIndex = index;
        }
      }
      if (bestIndex < 0) break;
      const target = boxes[bestIndex];
      if (!target) break;
      const [leftBox, rightBox] = splitColorBox(target, counts);
      boxes.splice(bestIndex, 1, leftBox, rightBox);
    }
  }

  const opaqueColorCount = boxes.length;
  const totalNeeded = Math.max(2, opaqueColorCount + (hasTransparency ? 1 : 0));
  let lctSizeField = 0;
  while (1 << (lctSizeField + 1) < totalNeeded && lctSizeField < 7) {
    lctSizeField += 1;
  }
  const paletteEntries = 1 << (lctSizeField + 1);
  const palette = new Uint8Array(paletteEntries * 3);

  for (let index = 0; index < opaqueColorCount; index++) {
    const box = boxes[index];
    if (!box) continue;
    let totalR = 0;
    let totalG = 0;
    let totalB = 0;
    let totalCount = 0;
    for (const bin of box.bins) {
      totalR += sumR[bin] ?? 0;
      totalG += sumG[bin] ?? 0;
      totalB += sumB[bin] ?? 0;
      totalCount += counts[bin] ?? 0;
    }
    if (totalCount > 0) {
      palette[index * 3] = Math.round(totalR / totalCount);
      palette[index * 3 + 1] = Math.round(totalG / totalCount);
      palette[index * 3 + 2] = Math.round(totalB / totalCount);
    }
  }

  const transparentIndex = hasTransparency ? opaqueColorCount : 0;

  // Map every active 5-bit bin to its nearest palette entry for fast per-pixel lookup.
  const binToIndex = new Uint8Array(GIF_HISTOGRAM_SIZE);
  for (const bin of activeBins) {
    const count = counts[bin] ?? 1;
    const avgR = (sumR[bin] ?? 0) / count;
    const avgG = (sumG[bin] ?? 0) / count;
    const avgB = (sumB[bin] ?? 0) / count;
    let bestPaletteIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < opaqueColorCount; index++) {
      const dr = avgR - (palette[index * 3] ?? 0);
      const dg = avgG - (palette[index * 3 + 1] ?? 0);
      const db = avgB - (palette[index * 3 + 2] ?? 0);
      const distance = dr * dr + dg * dg + db * db;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestPaletteIndex = index;
        if (distance === 0) break;
      }
    }
    binToIndex[bin] = bestPaletteIndex;
  }

  const indices = new Uint8Array(pixelCount);
  for (let pixelIndex = 0; pixelIndex < pixelCount; pixelIndex++) {
    const offset = pixelIndex * 4;
    const alpha = rgba[offset + 3] ?? 255;
    if (alpha < 128) {
      indices[pixelIndex] = transparentIndex;
    } else {
      const r = rgba[offset] ?? 0;
      const g = rgba[offset + 1] ?? 0;
      const b = rgba[offset + 2] ?? 0;
      const bin = ((r >>> 3) << 10) | ((g >>> 3) << 5) | (b >>> 3);
      indices[pixelIndex] = binToIndex[bin] ?? 0;
    }
  }

  return {
    palette,
    lctSizeField,
    indices,
    hasTransparency,
    transparentIndex,
  };
}

/** Encodes palette indices into GIF89a LSB-first LZW sub-blocks terminated by 0x00. */
function encodeGifLzw(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;

  const keys = new Int32Array(GIF_LZW_TABLE_SIZE);
  const values = new Int16Array(GIF_LZW_TABLE_SIZE);
  keys.fill(-1);

  const subBlocks: Uint8Array[] = [];
  const currentBlock = new Uint8Array(256);
  let blockLength = 0;
  let bitBuffer = 0;
  let bitCount = 0;

  const flushBlock = () => {
    if (blockLength === 0) return;
    currentBlock[0] = blockLength;
    subBlocks.push(currentBlock.slice(0, blockLength + 1));
    blockLength = 0;
  };

  const emitCode = (code: number, size: number) => {
    bitBuffer |= code << bitCount;
    bitCount += size;
    while (bitCount >= 8) {
      blockLength += 1;
      currentBlock[blockLength] = bitBuffer & 0xff;
      bitBuffer >>>= 8;
      bitCount -= 8;
      if (blockLength === 255) {
        flushBlock();
      }
    }
  };

  let codeSize = minCodeSize + 1;
  let nextCode = clearCode + 2;

  emitCode(clearCode, codeSize);

  let prefix = indices[0] ?? 0;
  for (let index = 1; index < indices.length; index++) {
    const pixel = indices[index] ?? 0;
    const key = (prefix << 8) | pixel;
    let slot = (Math.imul(key, 2_654_435_761) >>> 19) & GIF_LZW_TABLE_MASK;
    let found = -1;

    while (keys[slot] !== -1) {
      if (keys[slot] === key) {
        found = values[slot] ?? -1;
        break;
      }
      slot = (slot + 1) & GIF_LZW_TABLE_MASK;
    }

    if (found !== -1) {
      prefix = found;
    } else {
      emitCode(prefix, codeSize);
      if (nextCode < GIF_LZW_MAX_CODE) {
        keys[slot] = key;
        values[slot] = nextCode;
        // GIF decoders lag the encoder by one entry, so bump codeSize when inserting 2^codeSize.
        if (nextCode === 1 << codeSize && codeSize < 12) {
          codeSize += 1;
        }
        nextCode += 1;
      } else {
        emitCode(clearCode, codeSize);
        keys.fill(-1);
        codeSize = minCodeSize + 1;
        nextCode = clearCode + 2;
      }
      prefix = pixel;
    }
  }

  emitCode(prefix, codeSize);
  emitCode(eoiCode, codeSize);
  if (bitCount > 0) {
    blockLength += 1;
    currentBlock[blockLength] = bitBuffer & 0xff;
  }
  flushBlock();

  // Prefix with minCodeSize byte and terminate with 0x00 block terminator.
  let totalBytes = 2;
  for (const block of subBlocks) {
    totalBytes += block.byteLength;
  }
  const output = new Uint8Array(totalBytes);
  output[0] = minCodeSize;
  let offset = 1;
  for (const block of subBlocks) {
    output.set(block, offset);
    offset += block.byteLength;
  }
  output[offset] = 0x00;
  return output;
}

function encodeGifFrameBlock(frame: ImageData, delayCs: number): Uint8Array {
  const quantized = quantizeFrame(frame);
  const minCodeSize = Math.max(2, quantized.lctSizeField + 1);
  const imageData = encodeGifLzw(quantized.indices, minCodeSize);

  // Graphic Control Extension (8) + Image Descriptor (10) + LCT + LZW image data.
  const totalBytes = 8 + 10 + quantized.palette.byteLength + imageData.byteLength;
  const output = new Uint8Array(totalBytes);
  const view = new DataView(output.buffer);

  // Graphic Control Extension.
  output[0] = 0x21;
  output[1] = 0xf9;
  output[2] = 0x04;
  // Disposal: restore to background (2) if transparent, else do not dispose (1).
  output[3] = quantized.hasTransparency ? 0x09 : 0x04;
  view.setUint16(4, delayCs, true);
  output[6] = quantized.transparentIndex;
  output[7] = 0x00;

  // Image Descriptor (full canvas, local color table enabled).
  output[8] = 0x2c;
  view.setUint16(9, 0, true);
  view.setUint16(11, 0, true);
  view.setUint16(13, frame.width, true);
  view.setUint16(15, frame.height, true);
  output[17] = 0x80 | quantized.lctSizeField;

  output.set(quantized.palette, 18);
  output.set(imageData, 18 + quantized.palette.byteLength);
  return output;
}

function buildAnimatedGif(width: number, height: number, frameBlocks: readonly Uint8Array[]): Blob {
  // Header (6) + Logical Screen Descriptor (7) + NETSCAPE2.0 App Extension (19).
  const preamble = new Uint8Array(32);
  const view = new DataView(preamble.buffer);
  writeAscii(preamble, 0, 'GIF89a');
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  preamble[10] = 0x70;
  preamble[11] = 0x00;
  preamble[12] = 0x00;

  preamble[13] = 0x21;
  preamble[14] = 0xff;
  preamble[15] = 0x0b;
  writeAscii(preamble, 16, 'NETSCAPE2.0');
  preamble[27] = 0x03;
  preamble[28] = 0x01;
  view.setUint16(29, 0, true);
  preamble[31] = 0x00;

  const trailer = new Uint8Array([0x3b]);
  const assembled = concatBytes([preamble, ...frameBlocks, trailer]);
  return new Blob([assembled], { type: 'image/gif' });
}

function createGifAnimationEncoder(
  width: number,
  height: number,
  fps: number,
  signal: AbortSignal
): AnimationEncoder {
  const delays = createDelayAccumulator(fps, GIF_UNITS_PER_SECOND, MAX_UINT16);
  const frameBlocks: Uint8Array[] = [];
  let finished = false;

  const release = () => {
    signal.removeEventListener('abort', release);
    frameBlocks.length = 0;
  };
  signal.addEventListener('abort', release, { once: true });

  return {
    async add(frame: ImageData): Promise<void> {
      signal.throwIfAborted();
      if (finished) {
        throw new Error('Animation encoder has already finished.');
      }
      validateFrame(frame, width, height);
      const delayCs = delays.next();
      frameBlocks.push(encodeGifFrameBlock(frame, delayCs));
    },

    finish(): Blob {
      signal.throwIfAborted();
      if (finished) {
        throw new Error('Animation encoder has already finished.');
      }
      if (frameBlocks.length === 0) {
        throw new Error('Cannot finish animation with zero frames.');
      }
      finished = true;
      try {
        return buildAnimatedGif(width, height, frameBlocks);
      } finally {
        release();
      }
    },
  };
}

/**
 * Creates a streaming fixed-size, fixed-fps, looping silent animation encoder that accumulates
 * only compressed frame payloads in memory.
 */
export function createAnimationEncoder(
  format: AnimationFormat,
  width: number,
  height: number,
  fps: number,
  signal: AbortSignal
): AnimationEncoder {
  signal.throwIfAborted();
  switch (format) {
    case 'gif':
      validateAnimationDimensions(format, width, height, fps);
      return createGifAnimationEncoder(width, height, fps, signal);
    case 'webp':
      validateAnimationDimensions(format, width, height, fps);
      return createWebpAnimationEncoder(width, height, fps, signal);
    default: {
      const exhaustive: never = format;
      throw new RangeError(`Unsupported animation format: ${String(exhaustive)}`);
    }
  }
}
