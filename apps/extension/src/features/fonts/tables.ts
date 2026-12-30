import { checkFont, detectFormat, inflateTable, sliceView } from './formats';
import { FONT_EXPANDED_LIMIT } from './types';

const names = Object.freeze({
  [0x6e616d65]: 'name',
  [0x4f532f32]: 'OS/2',
  [0x66766172]: 'fvar',
  [0x636d6170]: 'cmap',
});
const woff2Tags = Object.freeze({
  0: 'cmap',
  5: 'name',
  6: 'OS/2',
  47: 'fvar',
});

function tableName(labels: Readonly<Record<number, string>>, tag: number) {
  return Object.hasOwn(labels, tag) ? labels[tag] : undefined;
}

async function loadDecoder() {
  const [decoder, { default: url }] = await Promise.all([
    import('brotli-dec-wasm/web'),
    import('brotli-dec-wasm/web/bg.wasm?url&inline'),
  ]);
  // Only the fixed, packaged module is executable. A font supplies decoder input only.
  checkFont(url.startsWith('data:application/wasm;base64,'));
  const module = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (ch) => ch.charCodeAt(0));
  decoder.initSync({ module });
  return decoder;
}

let loaded: ReturnType<typeof loadDecoder> | undefined;

async function decompressTables(stream: DataView, total: number) {
  loaded ??= loadDecoder();
  const { BrotliDecStream, BrotliStreamResultCode } = await loaded;
  const decoder = new BrotliDecStream();
  try {
    const input = new Uint8Array(stream.buffer, stream.byteOffset, stream.byteLength);
    const result = decoder.decompress(input, total + 1);
    try {
      checkFont(result.code === BrotliStreamResultCode.ResultSuccess);
      const buffer = result.buf;
      checkFont(buffer.length === total);
      return new DataView(buffer.buffer, buffer.byteOffset, total);
    } finally {
      result.free();
    }
  } finally {
    decoder.free();
  }
}

// Only the container directory is read before the browser accepts a font. OTS validates
// the Brotli stream and the transformed glyph tables before our metadata decoder runs.
function woff2Directory(data: DataView, count: number) {
  let offset = 48;
  const uintBase128 = () => {
    let n = 0;
    for (let index = 0; index < 5; index++) {
      const next = data.getUint8(offset++);
      checkFont((index !== 0 || next !== 128) && n <= 0x1ffffff);
      n = n * 128 + (next & 127);
      if (next < 128) return n;
    }
    throw new Error('Invalid font directory.');
  };
  let total = 0;
  let expanded = 0;
  const entries = new Map<string, { start: number; length: number }>();
  for (let index = 0; index < count; index++) {
    const flags = data.getUint8(offset++);
    const tag = flags & 63;
    const transform = flags >>> 6;
    const name = tag === 63 ? tableName(names, data.getUint32(offset)) : tableName(woff2Tags, tag);
    if (tag === 63) offset += 4;
    const original = uintBase128();
    expanded += original;
    const transformed = tag === 10 || tag === 11 ? transform !== 3 : transform !== 0;
    const length = transformed ? uintBase128() : original;
    if (name) {
      checkFont(!transformed && !entries.has(name));
      entries.set(name, { start: total, length });
    }
    total += length;
    checkFont(total <= FONT_EXPANDED_LIMIT && expanded <= FONT_EXPANDED_LIMIT);
  }
  const stream = sliceView(data, offset, data.getUint32(20));
  return async () => {
    const decoded = await decompressTables(stream, total);
    return new Map(
      Array.from(entries, ([name, entry]) => [name, sliceView(decoded, entry.start, entry.length)])
    );
  };
}

export async function readFontTables(bytes: ArrayBuffer) {
  const data = new DataView(bytes);
  const format = detectFormat(data);
  const web = format === 'woff' || format === 'woff2';
  const count = data.getUint16(web ? 12 : 4);
  checkFont(count > 0 && count <= 256);
  const decode = format === 'woff2' ? woff2Directory(data, count) : null;
  await new FontFace('Sniptale-Import', bytes).load();
  const tables = new Map<string, DataView>();
  if (decode) return { format, tables: await decode() };
  let expanded = 0;
  for (let index = 0; index < count; index++) {
    const position = web ? 44 + 20 * index : 12 + 16 * index;
    const name = tableName(names, data.getUint32(position));
    const offset = data.getUint32(position + (web ? 4 : 8));
    const length = data.getUint32(position + (web ? 8 : 12));
    const size = data.getUint32(position + 12);
    expanded += size;
    checkFont(expanded <= FONT_EXPANDED_LIMIT && length <= size);
    const table = sliceView(data, offset, length);
    if (!name) continue;
    checkFont(!tables.has(name));
    tables.set(name, length === size ? table : await inflateTable(table, size));
  }
  return { format, tables };
}
