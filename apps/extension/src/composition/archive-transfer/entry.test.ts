import { BlobReader, ZipReader } from '@zip.js/zip.js';
import { afterEach, expect, it, vi } from 'vitest';
import { createZipEntry, type CheckedZipEntry } from './entry';
import { createZipEntryFixture } from './test-support';

afterEach(() => {
  vi.unstubAllGlobals();
});

async function withEntry(file: Blob, run: (entry: CheckedZipEntry) => Promise<void>) {
  const zip = new ZipReader(new BlobReader(file), { strictness: 'strict' });
  try {
    const [entry] = await zip.getEntries();
    if (!entry || entry.directory) throw new Error('Expected a file.');
    await run(createZipEntry(file, entry));
  } finally {
    await zip.close();
  }
}

function destination() {
  const abort = vi.fn();
  const close = vi.fn();
  const write = vi.fn();
  return { abort, close, write, writable: new WritableStream<Uint8Array>({ abort, close, write }) };
}

it('checks the local method before constructing a decoder', async () => {
  const file = await createZipEntryFixture('item', 'abc', { localMethod: 9 });
  await withEntry(file, async (entry) => {
    const decoder = vi.fn();
    vi.stubGlobal('DecompressionStream', decoder);
    await expect(entry.text()).rejects.toThrow('Ambiguous archive');
    expect(decoder).not.toHaveBeenCalled();
  });
});

it('stops on a native decoder constructor failure without a second attempt', async () => {
  const file = await createZipEntryFixture('item', 'abc');
  await withEntry(file, async (entry) => {
    const error = new Error('Native format unavailable');
    const decoder = vi.fn(
      class {
        constructor() {
          throw error;
        }
      }
    );
    vi.stubGlobal('DecompressionStream', decoder);
    const sink = destination();
    await expect(entry.pipeTo(sink.writable)).rejects.toBe(error);
    expect(decoder).toHaveBeenCalledExactlyOnceWith('deflate-raw');
    expect(sink.write).not.toHaveBeenCalled();
    expect(sink.abort).toHaveBeenCalledExactlyOnceWith(error);
    expect(sink.close).not.toHaveBeenCalled();
  });
});

it('aborts on an asynchronous decoder failure and allows a fresh read', async () => {
  const file = await createZipEntryFixture('item', 'abc');
  await withEntry(file, async (entry) => {
    const error = new Error('Native decoder failed');
    class FailedDecoder extends TransformStream<Uint8Array, Uint8Array> {
      constructor() {
        super({
          transform(_, controller) {
            controller.enqueue(Uint8Array.of(97));
          },
          flush() {
            throw error;
          },
        });
      }
    }
    vi.stubGlobal('DecompressionStream', FailedDecoder);
    const sink = destination();
    await expect(entry.pipeTo(sink.writable)).rejects.toBe(error);
    expect(sink.abort).toHaveBeenCalledExactlyOnceWith(error);
    expect(sink.close).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    await expect(entry.text()).resolves.toBe('abc');
  });
});

it('checks the actual byte count before forwarding an oversized chunk', async () => {
  const file = await createZipEntryFixture('item', 'abc', { size: 0 });
  await withEntry(file, async (entry) => {
    const sink = destination();
    await expect(entry.pipeTo(sink.writable)).rejects.toThrow('exceeds its declared size');
    expect(sink.write).not.toHaveBeenCalled();
    expect(sink.abort).toHaveBeenCalledOnce();
    expect(sink.close).not.toHaveBeenCalled();
  });
});

it('aborts a short entry before the destination can commit it', async () => {
  const file = await createZipEntryFixture('item', 'abc', { size: 4 });
  await withEntry(file, async (entry) => {
    const sink = destination();
    await expect(entry.pipeTo(sink.writable)).rejects.toThrow('did not match its declared size');
    expect(sink.abort).toHaveBeenCalledOnce();
    expect(sink.close).not.toHaveBeenCalled();
  });
});

it('rejects a Deflate payload when both headers agree on an incorrect CRC', async () => {
  const file = await createZipEntryFixture('item', 'abc', { crc32: 0 });
  await withEntry(file, async (entry) => {
    await expect(entry.blob('text/plain')).rejects.toThrow('CRC-32');
  });
});

it('reads Store without a decoder and keeps concurrent reads independent', async () => {
  const file = await createZipEntryFixture('item', 'test ✓', { stored: true });
  await withEntry(file, async (entry) => {
    vi.stubGlobal('DecompressionStream', undefined);
    const [text, blob] = await Promise.all([entry.text(), entry.blob('text/plain')]);
    expect(text).toBe('test ✓');
    expect(blob.type).toBe('text/plain');
    expect(await blob.text()).toBe(text);
  });
});

it('bounds compressed reads and stops the stream on a destination error', async () => {
  const text = Array.from({ length: 30_000 }, (_, index) => String(index)).join(',');
  const file = await createZipEntryFixture('item', text);
  await withEntry(file, async (entry) => {
    const error = new Error('Write failed');
    const close = vi.fn();
    const sink = new WritableStream<Uint8Array>({
      close,
      write() {
        throw error;
      },
    });
    await expect(entry.pipeTo(sink)).rejects.toBe(error);
    expect(close).not.toHaveBeenCalled();

    const slice = vi.spyOn(file, 'slice');
    try {
      await expect(entry.text()).resolves.toBe(text);
      expect(slice.mock.calls.length).toBeGreaterThan(1);
      const sizes = slice.mock.calls.map(([start, end]) => (end ?? file.size) - (start ?? 0));
      expect(Math.max(...sizes)).toBeLessThanOrEqual(8 * 1024);
      expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(entry.compressedSize);
    } finally {
      slice.mockRestore();
    }
  });
});

it('cancels before opening a payload and aborts its destination', async () => {
  const file = await createZipEntryFixture('item', 'abc');
  await withEntry(file, async (entry) => {
    const sink = destination();
    const signal = AbortSignal.abort();
    await expect(entry.pipeTo(sink.writable, signal)).rejects.toBe(signal.reason);
    expect(sink.write).not.toHaveBeenCalled();
    expect(sink.abort).toHaveBeenCalledExactlyOnceWith(signal.reason);
    expect(sink.close).not.toHaveBeenCalled();
  });
});

it('stops a multi-chunk transfer on cancellation without cancelling the next read', async () => {
  const text = 'stream'.repeat(50_000);
  const file = await createZipEntryFixture('item', text, { stored: true });
  await withEntry(file, async (entry) => {
    const controller = new AbortController();
    const close = vi.fn();
    const abort = vi.fn();
    let received = 0;
    const writable = new WritableStream<Uint8Array>({
      abort,
      close,
      write(chunk) {
        received += chunk.byteLength;
        controller.abort();
      },
    });
    await expect(entry.pipeTo(writable, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(received).toBeGreaterThan(0);
    expect(received).toBeLessThan(text.length);
    expect(abort).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    await expect(entry.text()).resolves.toBe(text);
  });
});
