import type { FileEntry } from '@zip.js/zip.js';

const STORE = 0;
const DEFLATE = 8;
// Bound a single native inflate operation even when a small input expands substantially.
const DEFLATE_INPUT_BYTES = 8 * 1024;
const STORE_INPUT_BYTES = 64 * 1024;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});

function verifyOutput(size: number, expectedCrc: number) {
  let total = 0;
  let crc = 0xffffffff;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      total += chunk.byteLength;
      if (total > size) throw new Error('ZIP entry exceeds its declared size.');
      for (let index = 0; index < chunk.length; index++) {
        crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ chunk[index]!) & 255]!;
      }
      controller.enqueue(chunk);
    },
    flush() {
      if (total !== size) throw new Error('ZIP entry did not match its declared size.');
      if ((crc ^ 0xffffffff) >>> 0 !== expectedCrc) throw new Error('Invalid ZIP entry CRC-32.');
    },
  });
}

async function validateLocalHeader(entry: FileEntry, fileSize: number): Promise<number> {
  // zip.js checks the name, method, sizes, descriptor and ranges without running a codec.
  await entry.getData(new WritableStream(), {
    checkLocalDirectory: true,
    checkOverlappingEntryOnly: true,
    passThrough: true,
    useWebWorkers: false,
  });
  const offset = entry.localDirectory?.dataOffset;
  if (
    offset === undefined ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > fileSize - entry.compressedSize
  ) {
    throw new Error('Invalid ZIP entry data offset.');
  }
  return offset;
}

function readRange(file: Blob, offset: number, size: number, chunkSize: number) {
  const end = offset + size;
  let position = offset;
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      if (position === end) {
        controller.close();
        return;
      }
      const next = Math.min(end, position + chunkSize);
      const bytes = await file.slice(position, next).arrayBuffer();
      if (bytes.byteLength !== next - position) throw new Error('Incomplete ZIP entry data.');
      position = next;
      controller.enqueue(new Uint8Array(bytes));
    },
  });
}

function readPayload(file: Blob, entry: FileEntry, offset: number) {
  if (entry.compressionMethod === STORE) {
    return readRange(file, offset, entry.compressedSize, STORE_INPUT_BYTES);
  }
  // zip.js can fall back to a software decoder even when native compression is requested.
  if (typeof DecompressionStream !== 'function') {
    throw new Error('ZIP Deflate requires DecompressionStream.');
  }
  const decoder = new DecompressionStream('deflate-raw');
  return readRange(file, offset, entry.compressedSize, DEFLATE_INPUT_BYTES).pipeThrough(decoder);
}

/** Callers admit file paths and byte budgets before opening any payload. */
export function createZipEntry(file: Blob, entry: FileEntry) {
  const { compressedSize, compressionMethod, crc32, filename, uncompressedSize } = entry;
  if (entry.encrypted || entry.symlink) throw new Error('Unsupported ZIP entry.');
  if (compressionMethod !== STORE && compressionMethod !== DEFLATE) {
    throw new Error('Unsupported ZIP compression method.');
  }
  if (crc32 === undefined) throw new Error('ZIP entry has no CRC-32 identity.');
  if (
    !Number.isSafeInteger(compressedSize) ||
    !Number.isSafeInteger(uncompressedSize) ||
    compressedSize < 0 ||
    uncompressedSize < 0
  ) {
    throw new Error('Invalid ZIP entry size.');
  }

  // zip.js populates localDirectory on the entry. Share that check across concurrent reads.
  let localHeader: Promise<number> | undefined;
  const open = async (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    localHeader ??= validateLocalHeader(entry, file.size);
    const offset = await localHeader;
    signal?.throwIfAborted();
    return readPayload(file, entry, offset).pipeThrough(verifyOutput(uncompressedSize, crc32));
  };

  return {
    compressedSize,
    compressionMethod,
    crc32,
    filename,
    uncompressedSize,
    async pipeTo(writable: WritableStream<Uint8Array>, signal?: AbortSignal) {
      let stream;
      try {
        stream = await open(signal);
      } catch (error) {
        await writable.abort(error).catch(() => undefined);
        throw error;
      }
      return stream.pipeTo(writable, signal ? { signal } : {});
    },
    async text() {
      return new Response(await open()).text();
    },
    async blob(mimeType: string) {
      const blob = await new Response(await open()).blob();
      return blob.slice(0, blob.size, mimeType);
    },
  };
}

export type CheckedZipEntry = ReturnType<typeof createZipEntry>;
