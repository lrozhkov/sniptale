import type { ExportSink } from './contracts';

/** One small entry without a descriptor, ZIP64 or a comment. Only the headers are edited. */
export async function createZipEntryFixture(
  filename: string,
  text: string,
  options: {
    stored?: boolean;
    method?: number;
    localMethod?: number;
    size?: number;
    crc32?: number;
  } = {}
): Promise<Blob> {
  const { TextReader, Uint8ArrayWriter, ZipWriter } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new Uint8ArrayWriter(), {
    dataDescriptor: false,
    useWebWorkers: false,
    zip64: false,
  });
  await writer.add(filename, new TextReader(text), { level: options.stored ? 0 : 6 });
  const bytes = Uint8Array.from(await writer.close());
  const view = new DataView(bytes.buffer);
  const central = view.getUint32(bytes.length - 22 + 16, true);
  if (view.getUint32(0, true) !== 0x04034b50 || view.getUint32(central, true) !== 0x02014b50) {
    throw new Error('Expected local and central ZIP headers.');
  }
  const localMethod = options.localMethod ?? options.method;
  if (localMethod !== undefined) view.setUint16(8, localMethod, true);
  if (options.method !== undefined) view.setUint16(central + 10, options.method, true);
  if (options.size !== undefined) {
    view.setUint32(22, options.size, true);
    view.setUint32(central + 24, options.size, true);
  }
  if (options.crc32 !== undefined) {
    view.setUint32(14, options.crc32, true);
    view.setUint32(central + 16, options.crc32, true);
  }
  return new Blob([bytes], { type: 'application/zip' });
}

const DEFAULT_MEMORY_SINK_BYTES = 64 * 1024 * 1024;

export function createArchiveMemorySink(maxBytes = DEFAULT_MEMORY_SINK_BYTES) {
  const chunks: ArrayBuffer[] = [];
  let aborted = false;
  let bytesWritten = 0;
  const sink: ExportSink = {
    writable: new WritableStream({
      write(chunk: Uint8Array) {
        if (bytesWritten + chunk.byteLength > maxBytes) {
          throw new Error('Archive memory sink exceeds its byte budget.');
        }
        const copy = new Uint8Array(chunk.byteLength);
        copy.set(chunk);
        chunks.push(copy.buffer);
        bytesWritten += chunk.byteLength;
      },
    }),
    close: async () => undefined,
    abort: async () => {
      aborted = true;
    },
  };
  return {
    sink,
    get aborted() {
      return aborted;
    },
    blob: () => new Blob(chunks, { type: 'application/zip' }),
    bytes: () => {
      const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(new Uint8Array(chunk), offset);
        offset += chunk.byteLength;
      }
      return bytes;
    },
  };
}
