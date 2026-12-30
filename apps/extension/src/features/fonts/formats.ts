import { FONT_EXPANDED_LIMIT, FONT_FILE_LIMIT, type FontMetadata } from './types';

const signatures: readonly [number, FontMetadata['format']][] = [
  [0x00010000, 'ttf'],
  [0x4f54544f, 'otf'],
  [0x774f4646, 'woff'],
  [0x774f4632, 'woff2'],
];

function formatFor(signature: number) {
  return signatures.find(([value]) => value === signature)?.[1];
}

export function checkFont(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid font data.');
}

export function detectFormat(data: DataView): FontMetadata['format'] {
  checkFont(data.byteLength >= 12 && data.byteLength <= FONT_FILE_LIMIT);
  const format = formatFor(data.getUint32(0));
  checkFont(format);
  if (format === 'woff' || format === 'woff2') {
    checkFont(data.getUint32(8) === data.byteLength && data.getUint16(14) === 0);
    checkFont(data.getUint32(16) > 0 && data.getUint32(16) <= FONT_EXPANDED_LIMIT);
    checkFont(['otf', 'ttf'].includes(formatFor(data.getUint32(4)) ?? ''));
  }
  return format;
}

export function sliceView(source: DataView, offset: number, size: number): DataView {
  checkFont(offset >= 0 && size >= 0 && offset + size <= source.byteLength);
  return new DataView(source.buffer, source.byteOffset + offset, size);
}

export async function inflateTable(source: DataView, size: number) {
  const input = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  const reader = new Blob([new Uint8Array(input)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'))
    .getReader();
  const output = new Uint8Array(size);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      checkFont(length + value.length <= size);
      output.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel();
  }
  checkFont(length === size);
  return new DataView(output.buffer);
}
