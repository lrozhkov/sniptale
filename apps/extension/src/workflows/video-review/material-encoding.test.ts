import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnimationEncoder, encodePcmWav } from './material-encoding';

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let index = 0; index < length; index++) {
    out += String.fromCharCode(bytes[offset + index] ?? 0);
  }
  return out;
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let index = 0; index < text.length; index++) {
    target[offset + index] = text.charCodeAt(index) & 0xff;
  }
}

function writeUint24LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
}

function makeFrame(
  width: number,
  height: number,
  paint: (x: number, y: number) => readonly [number, number, number, number]
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = paint(x, y);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }
  return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

function buildMinimalVp8Chunk(width: number, height: number, extraByteCount = 0): Uint8Array {
  const payloadSize = 10 + extraByteCount;
  const padded = payloadSize + (payloadSize & 1);
  const chunk = new Uint8Array(8 + padded);
  const view = new DataView(chunk.buffer);
  writeAscii(chunk, 0, 'VP8 ');
  view.setUint32(4, payloadSize, true);
  // Keyframe tag (bit 0 = 0) + VP8 start code 0x9d 0x01 0x2a + dimensions.
  chunk[8] = 0x10;
  chunk[11] = 0x9d;
  chunk[12] = 0x01;
  chunk[13] = 0x2a;
  view.setUint16(14, width & 0x3fff, true);
  view.setUint16(16, height & 0x3fff, true);
  return chunk;
}

function buildMinimalVp8lChunk(width: number, height: number, hasAlpha: boolean): Uint8Array {
  const chunk = new Uint8Array(8 + 6);
  const view = new DataView(chunk.buffer);
  writeAscii(chunk, 0, 'VP8L');
  view.setUint32(4, 5, true);
  chunk[8] = 0x2f;
  const packed =
    ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14) | ((hasAlpha ? 1 : 0) << 28);
  view.setUint32(9, packed >>> 0, true);
  return chunk;
}

function wrapRiffWebp(chunks: readonly Uint8Array[]): Blob {
  let chunksSize = 0;
  for (const chunk of chunks) chunksSize += chunk.byteLength;
  const total = new Uint8Array(12 + chunksSize);
  const view = new DataView(total.buffer);
  writeAscii(total, 0, 'RIFF');
  view.setUint32(4, 4 + chunksSize, true);
  writeAscii(total, 8, 'WEBP');
  let offset = 12;
  for (const chunk of chunks) {
    total.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Blob([total], { type: 'image/webp' });
}

function buildExtendedVp8AlphaWebp(width: number, height: number): Blob {
  const vp8x = new Uint8Array(18);
  const vp8xView = new DataView(vp8x.buffer);
  writeAscii(vp8x, 0, 'VP8X');
  vp8xView.setUint32(4, 10, true);
  vp8x[8] = 0x10;
  writeUint24LE(vp8x, 12, width - 1);
  writeUint24LE(vp8x, 15, height - 1);

  const alph = new Uint8Array(12);
  const alphView = new DataView(alph.buffer);
  writeAscii(alph, 0, 'ALPH');
  alphView.setUint32(4, 3, true);
  alph[8] = 0x00;
  alph[9] = 0xff;
  alph[10] = 0x80;

  return wrapRiffWebp([vp8x, alph, buildMinimalVp8Chunk(width, height, 1)]);
}

interface DecodedGifFrame {
  delayCs: number;
  disposal: number;
  hasTransparency: boolean;
  transparentIndex: number;
  width: number;
  height: number;
  palette: Uint8Array;
  indices: number[];
}

function decodeGifLzw(bytes: Uint8Array, startOffset: number): { indices: number[]; next: number } {
  const minCodeSize = bytes[startOffset] ?? 2;
  let offset = startOffset + 1;
  const stream: number[] = [];
  while (offset < bytes.byteLength) {
    const length = bytes[offset] ?? 0;
    offset += 1;
    if (length === 0) break;
    for (let index = 0; index < length; index++) {
      stream.push(bytes[offset + index] ?? 0);
    }
    offset += length;
  }

  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let bitPos = 0;
  const readCode = (size: number): number => {
    let value = 0;
    for (let bit = 0; bit < size; bit++) {
      const byteValue = stream[bitPos >> 3] ?? 0;
      if (((byteValue >>> (bitPos & 7)) & 1) !== 0) {
        value |= 1 << bit;
      }
      bitPos += 1;
    }
    return value;
  };

  let codeSize = minCodeSize + 1;
  let dictionary: number[][] = Array.from({ length: clearCode }, (_, index) => [index]);
  let nextCode = clearCode + 2;
  const output: number[] = [];
  let prev: number[] | null = null;

  while (bitPos < stream.length * 8) {
    const code = readCode(codeSize);
    if (code === clearCode) {
      codeSize = minCodeSize + 1;
      dictionary = Array.from({ length: clearCode }, (_, index) => [index]);
      nextCode = clearCode + 2;
      prev = null;
      continue;
    }
    if (code === eoiCode) break;
    let entry: number[];
    const existing = dictionary[code];
    if (existing) {
      entry = existing;
    } else if (code === nextCode && prev !== null) {
      entry = [...prev, prev[0] ?? 0];
    } else {
      throw new Error(`Invalid LZW code ${code} at nextCode=${nextCode}`);
    }
    output.push(...entry);
    if (prev !== null && nextCode < 4096) {
      dictionary[nextCode] = [...prev, entry[0] ?? 0];
      nextCode += 1;
      if (nextCode === 1 << codeSize && codeSize < 12) {
        codeSize += 1;
      }
    }
    prev = entry;
  }

  return { indices: output, next: offset };
}

function parseAnimatedGif(bytes: Uint8Array): {
  header: string;
  width: number;
  height: number;
  loopCount: number;
  frames: DecodedGifFrame[];
  hasTrailer: boolean;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = ascii(bytes, 0, 6);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);

  let offset = 13;
  let loopCount = -1;
  const frames: DecodedGifFrame[] = [];
  let pendingGce: {
    delayCs: number;
    disposal: number;
    hasTransparency: boolean;
    transparentIndex: number;
  } | null = null;
  let hasTrailer = false;

  while (offset < bytes.byteLength) {
    const sentinel = bytes[offset];
    if (sentinel === 0x3b) {
      hasTrailer = offset === bytes.byteLength - 1;
      break;
    }
    if (sentinel === 0x21) {
      const label = bytes[offset + 1];
      if (label === 0xff) {
        const appName = ascii(bytes, offset + 3, 11);
        if (appName === 'NETSCAPE2.0') {
          loopCount = view.getUint16(offset + 16, true);
        }
        offset += 19;
        continue;
      }
      if (label === 0xf9) {
        const packed = bytes[offset + 3] ?? 0;
        pendingGce = {
          delayCs: view.getUint16(offset + 4, true),
          disposal: (packed >>> 2) & 0x07,
          hasTransparency: (packed & 0x01) !== 0,
          transparentIndex: bytes[offset + 6] ?? 0,
        };
        offset += 8;
        continue;
      }
      throw new Error(`Unexpected GIF extension 0x${(label ?? 0).toString(16)}`);
    }
    if (sentinel === 0x2c) {
      const frameWidth = view.getUint16(offset + 5, true);
      const frameHeight = view.getUint16(offset + 7, true);
      const packed = bytes[offset + 9] ?? 0;
      const hasLct = (packed & 0x80) !== 0;
      const lctEntries = hasLct ? 1 << ((packed & 0x07) + 1) : 0;
      const lctStart = offset + 10;
      const lctEnd = lctStart + lctEntries * 3;
      const palette = bytes.slice(lctStart, lctEnd);
      const decoded = decodeGifLzw(bytes, lctEnd);
      frames.push({
        delayCs: pendingGce?.delayCs ?? 0,
        disposal: pendingGce?.disposal ?? 0,
        hasTransparency: pendingGce?.hasTransparency ?? false,
        transparentIndex: pendingGce?.transparentIndex ?? 0,
        width: frameWidth,
        height: frameHeight,
        palette,
        indices: decoded.indices,
      });
      pendingGce = null;
      offset = decoded.next;
      continue;
    }
    throw new Error(`Unexpected GIF block 0x${(sentinel ?? 0).toString(16)} at offset ${offset}`);
  }

  return { header, width, height, loopCount, frames, hasTrailer };
}

describe('encodePcmWav', () => {
  it('encodes interleaved stereo PCM16 LE RIFF WAVE with clamped boundary samples', async () => {
    const left = new Float32Array([-1.5, -1, 0, 0.5, 1, 1.5, Number.NaN]);
    const right = new Float32Array([
      1,
      -0.5,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      0,
      -1,
      0.25,
    ]);

    const blob = encodePcmWav([left, right], 48_000);
    expect(blob.type).toBe('audio/wav');

    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const expectedDataBytes = left.length * 2 * 2;

    expect(bytes.byteLength).toBe(44 + expectedDataBytes);
    expect(ascii(bytes, 0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + expectedDataBytes);
    expect(ascii(bytes, 8, 4)).toBe('WAVE');
    expect(ascii(bytes, 12, 4)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48_000);
    expect(view.getUint32(28, true)).toBe(48_000 * 4);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(bytes, 36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(expectedDataBytes);

    const samples = Array.from({ length: left.length * 2 }, (_, index) =>
      view.getInt16(44 + index * 2, true)
    );
    expect(samples).toEqual([
      -32768, 32767, -32768, -16384, 0, -32768, 16384, 32767, 32767, 0, 32767, -32768, 0, 8192,
    ]);
  });

  it('rejects invalid channel counts, sample rates, and mismatched channel lengths', () => {
    expect(() => encodePcmWav([], 48_000)).toThrow(RangeError);
    expect(() => encodePcmWav([new Float32Array(0)], 48_000)).toThrow(RangeError);
    expect(() => encodePcmWav([new Float32Array(4), new Float32Array(3)], 48_000)).toThrow(
      RangeError
    );
    expect(() => encodePcmWav([new Float32Array(2)], 0)).toThrow(RangeError);
    expect(() => encodePcmWav([new Float32Array(2)], 44_100.5)).toThrow(RangeError);
    expect(() => encodePcmWav([new Float32Array(2)], 0xffffffff)).toThrow(RangeError);
  });
});

describe('createAnimationEncoder (webp)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('assembles a looping multi-frame RIFF/VP8X/ANIM/ANMF WebP with compensated delays', async () => {
    const convertCalls: ImageEncodeOptions[] = [];
    let canvasCreations = 0;
    const responses = [
      wrapRiffWebp([buildMinimalVp8Chunk(8, 6, 1)]),
      buildExtendedVp8AlphaWebp(8, 6),
      wrapRiffWebp([buildMinimalVp8lChunk(8, 6, true)]),
    ];

    class FakeOffscreenCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        canvasCreations += 1;
        this.width = width;
        this.height = height;
      }
      getContext() {
        return {
          clearRect: vi.fn(),
          putImageData: vi.fn(),
        };
      }
      async convertToBlob(options?: ImageEncodeOptions): Promise<Blob> {
        convertCalls.push(options ?? {});
        return responses.shift() ?? wrapRiffWebp([buildMinimalVp8Chunk(8, 6)]);
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);

    const controller = new AbortController();
    const encoder = createAnimationEncoder('webp', 8, 6, 30, controller.signal);
    const frame = makeFrame(8, 6, () => [200, 100, 50, 255]);

    await encoder.add(frame);
    await encoder.add(frame);
    await encoder.add(frame);
    const blob = encoder.finish();

    expect(blob.type).toBe('image/webp');
    expect(canvasCreations).toBe(1);
    expect(convertCalls).toEqual([
      { type: 'image/webp' },
      { type: 'image/webp' },
      { type: 'image/webp' },
    ]);

    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    expect(ascii(bytes, 0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(bytes.byteLength - 8);
    expect(ascii(bytes, 8, 4)).toBe('WEBP');

    // VP8X chunk.
    expect(ascii(bytes, 12, 4)).toBe('VP8X');
    expect(view.getUint32(16, true)).toBe(10);
    expect(bytes[20]).toBe(0x12);
    expect(readUint24LE(bytes, 24) + 1).toBe(8);
    expect(readUint24LE(bytes, 27) + 1).toBe(6);

    // ANIM chunk.
    expect(ascii(bytes, 30, 4)).toBe('ANIM');
    expect(view.getUint32(34, true)).toBe(6);
    expect(view.getUint32(38, true)).toBe(0);
    expect(view.getUint16(42, true)).toBe(0);

    // Three ANMF chunks with cumulative delay compensation at 30fps: 33 + 34 + 33 = 100 ms.
    let offset = 44;
    const durations: number[] = [];
    const innerFourCcs: string[][] = [];
    while (offset < bytes.byteLength) {
      expect(ascii(bytes, offset, 4)).toBe('ANMF');
      const chunkSize = view.getUint32(offset + 4, true);
      expect(readUint24LE(bytes, offset + 8)).toBe(0);
      expect(readUint24LE(bytes, offset + 11)).toBe(0);
      expect(readUint24LE(bytes, offset + 14) + 1).toBe(8);
      expect(readUint24LE(bytes, offset + 17) + 1).toBe(6);
      durations.push(readUint24LE(bytes, offset + 20));
      expect(bytes[offset + 23]).toBe(0x02);

      const subChunks: string[] = [];
      let subOffset = offset + 24;
      const anmfEnd = offset + 8 + chunkSize;
      while (subOffset < anmfEnd) {
        const subFourCc = ascii(bytes, subOffset, 4);
        const subSize = view.getUint32(subOffset + 4, true);
        subChunks.push(subFourCc);
        subOffset += 8 + subSize + (subSize & 1);
      }
      innerFourCcs.push(subChunks);
      offset += 8 + chunkSize + (chunkSize & 1);
    }

    expect(durations).toEqual([33, 34, 33]);
    expect(durations.reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(innerFourCcs).toEqual([['VP8 '], ['ALPH', 'VP8 '], ['VP8L']]);
  });

  it('rejects wrong MIME type, malformed chunks, dimension mismatch, and abort', async () => {
    let nextBlob: () => Promise<Blob> = async () =>
      new Blob([new Uint8Array(16)], { type: 'image/png' });

    class FakeOffscreenCanvas {
      getContext() {
        return { clearRect: vi.fn(), putImageData: vi.fn() };
      }
      convertToBlob(): Promise<Blob> {
        return nextBlob();
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);

    const controller = new AbortController();
    const encoder = createAnimationEncoder('webp', 4, 4, 15, controller.signal);
    const frame = makeFrame(4, 4, () => [10, 20, 30, 255]);

    await expect(encoder.add(frame)).rejects.toThrow(/image\/webp/);

    nextBlob = async () => wrapRiffWebp([buildMinimalVp8Chunk(6, 4)]);
    await expect(encoder.add(frame)).rejects.toThrow(/dimensions/);

    nextBlob = async () => new Blob([new Uint8Array(16)], { type: 'image/webp' });
    await expect(encoder.add(frame)).rejects.toThrow(/RIFF\/WEBP/);

    // Concurrent add() while previous frame conversion is still pending must reject.
    let resolvePending!: (blob: Blob) => void;
    nextBlob = () =>
      new Promise<Blob>((resolve) => {
        resolvePending = resolve;
      });
    const pending = encoder.add(frame);
    await expect(encoder.add(frame)).rejects.toThrow(/concurrent/i);

    // Abort mid-encode.
    controller.abort(new Error('cancelled'));
    resolvePending(wrapRiffWebp([buildMinimalVp8Chunk(4, 4)]));
    await expect(pending).rejects.toThrow(/cancelled/);
    expect(() => encoder.finish()).toThrow(/cancelled/);
  });
});

describe('createAnimationEncoder (gif)', () => {
  it('encodes multi-frame GIF89a with loop, compensated delays, palette, transparency, and LZW', async () => {
    const controller = new AbortController();
    const encoder = createAnimationEncoder('gif', 4, 2, 30, controller.signal);

    // Frame 1: solid red + blue halves.
    await encoder.add(makeFrame(4, 2, (x) => (x < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255])));
    // Frame 2: green + transparent pixels.
    await encoder.add(
      makeFrame(4, 2, (x, y) => (x === 0 && y === 0 ? [0, 0, 0, 0] : [0, 255, 0, 255]))
    );
    // Frame 3: white + black checkerboard.
    await encoder.add(
      makeFrame(4, 2, (x, y) => ((x + y) % 2 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 255]))
    );

    const blob = encoder.finish();
    expect(blob.type).toBe('image/gif');

    const bytes = new Uint8Array(await blob.arrayBuffer());
    const parsed = parseAnimatedGif(bytes);

    expect(parsed.header).toBe('GIF89a');
    expect(parsed.width).toBe(4);
    expect(parsed.height).toBe(2);
    expect(parsed.loopCount).toBe(0);
    expect(parsed.hasTrailer).toBe(true);
    expect(parsed.frames).toHaveLength(3);

    // 30fps in centiseconds: 3 + 4 + 3 = 10 cs = 100 ms exact.
    expect(parsed.frames.map((frame) => frame.delayCs)).toEqual([3, 4, 3]);

    // Verify frame 1 decoded pixels reproduce red and blue accurately.
    const frame1 = parsed.frames[0]!;
    expect(frame1.hasTransparency).toBe(false);
    expect(frame1.disposal).toBe(1);
    expect(frame1.indices).toHaveLength(8);
    const f1Pixel0 = frame1.indices[0]!;
    const f1Pixel2 = frame1.indices[2]!;
    expect([
      frame1.palette[f1Pixel0 * 3],
      frame1.palette[f1Pixel0 * 3 + 1],
      frame1.palette[f1Pixel0 * 3 + 2],
    ]).toEqual([255, 0, 0]);
    expect([
      frame1.palette[f1Pixel2 * 3],
      frame1.palette[f1Pixel2 * 3 + 1],
      frame1.palette[f1Pixel2 * 3 + 2],
    ]).toEqual([0, 0, 255]);

    // Verify frame 2 transparency and disposal.
    const frame2 = parsed.frames[1]!;
    expect(frame2.hasTransparency).toBe(true);
    expect(frame2.disposal).toBe(2);
    expect(frame2.indices[0]).toBe(frame2.transparentIndex);
    const f2Opaque = frame2.indices[1]!;
    expect([
      frame2.palette[f2Opaque * 3],
      frame2.palette[f2Opaque * 3 + 1],
      frame2.palette[f2Opaque * 3 + 2],
    ]).toEqual([0, 255, 0]);
  });

  it('quantizes rich multi-color frames and handles LZW dictionary clears cleanly', async () => {
    const controller = new AbortController();
    const width = 64;
    const height = 64;
    const encoder = createAnimationEncoder('gif', width, height, 10, controller.signal);

    // Deterministic high-entropy RGB gradient (>256 distinct colors, triggers >4096 LZW clear).
    const richFrame = makeFrame(width, height, (x, y) => [
      (x * 4) & 0xff,
      (y * 4) & 0xff,
      ((x * 7 + y * 13) * 3) & 0xff,
      255,
    ]);
    await encoder.add(richFrame);
    const blob = encoder.finish();

    const parsed = parseAnimatedGif(new Uint8Array(await blob.arrayBuffer()));
    expect(parsed.frames).toHaveLength(1);
    const decoded = parsed.frames[0]!;
    expect(decoded.indices).toHaveLength(width * height);
    expect(decoded.palette.byteLength).toBe(256 * 3);

    // Verify mean absolute channel error stays within acceptable 256-color quantization bounds.
    let totalError = 0;
    for (let index = 0; index < width * height; index++) {
      const paletteIndex = decoded.indices[index]!;
      const r = decoded.palette[paletteIndex * 3] ?? 0;
      const g = decoded.palette[paletteIndex * 3 + 1] ?? 0;
      const b = decoded.palette[paletteIndex * 3 + 2] ?? 0;
      totalError +=
        Math.abs(r - (richFrame.data[index * 4] ?? 0)) +
        Math.abs(g - (richFrame.data[index * 4 + 1] ?? 0)) +
        Math.abs(b - (richFrame.data[index * 4 + 2] ?? 0));
    }
    const meanChannelError = totalError / (width * height * 3);
    expect(meanChannelError).toBeLessThan(18);
  });

  it('enforces dimension, fps, lifecycle, and abort errors', async () => {
    const aborted = new AbortController();
    aborted.abort(new Error('already-aborted'));
    expect(() => createAnimationEncoder('gif', 4, 4, 10, aborted.signal)).toThrow(
      /already-aborted/
    );

    const active = new AbortController();
    expect(() => createAnimationEncoder('gif', 0, 4, 10, active.signal)).toThrow(RangeError);
    expect(() => createAnimationEncoder('gif', 4, 70_000, 10, active.signal)).toThrow(RangeError);
    expect(() => createAnimationEncoder('gif', 4, 4, 0, active.signal)).toThrow(RangeError);
    expect(() => createAnimationEncoder('gif', 4, 4, Number.NaN, active.signal)).toThrow(
      RangeError
    );

    const encoder = createAnimationEncoder('gif', 4, 4, 10, active.signal);
    expect(() => encoder.finish()).toThrow(/zero frames/);

    await expect(encoder.add(makeFrame(2, 4, () => [0, 0, 0, 255]))).rejects.toThrow(RangeError);

    await encoder.add(makeFrame(4, 4, () => [12, 34, 56, 255]));
    const blob = encoder.finish();
    expect(blob.size).toBeGreaterThan(0);

    expect(() => encoder.finish()).toThrow(/already finished/);
    await expect(encoder.add(makeFrame(4, 4, () => [12, 34, 56, 255]))).rejects.toThrow(
      /already finished/
    );
  });
});
