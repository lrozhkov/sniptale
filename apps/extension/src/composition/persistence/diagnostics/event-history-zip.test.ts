import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { expect, it, vi } from 'vitest';
import { openArchiveReader } from '../../archive-transfer/reader';
import { createZipEntryFixture } from '../../archive-transfer/test-support';
import {
  compressEventSegment,
  EVENT_SEGMENT_BYTES,
  exportEventSegments,
  readEventSegment,
} from './event-history-zip';

const row = {
  schemaVersion: 1,
  time: '2026-10-10T00:00:00.000Z',
  lastTime: '2026-10-10T00:00:00.000Z',
  level: 'debug',
  source: 'Capture',
  context: 'page',
  message: 'Capture complete',
  repeats: 1,
  dropped: 0,
};
const text = JSON.stringify(row) + '\n';

it('reads a compressed segment and exports only sanitized JSONL', async () => {
  const blob = await compressEventSegment(text);
  await expect(readEventSegment(blob)).resolves.toBe(text);
  const stored = JSON.stringify({ ...row, unexpected: 'extra data' });
  const segment = await createZipEntryFixture('events.jsonl', stored, { stored: true });
  await expect(readEventSegment(segment)).resolves.toBe(text);

  async function* segments() {
    yield '';
    yield await readEventSegment(blob);
  }
  const exportBlob = await exportEventSegments(segments(), 0);
  const reader = await openArchiveReader(exportBlob);
  try {
    expect(reader.entries()).toHaveLength(1);
    await expect(reader.entry('events-00001.jsonl')?.text()).resolves.toBe(text);
  } finally {
    await reader.close();
  }
});

it('refuses Deflate64 and a mismatched local header before parsing event data', async () => {
  const unsupported = await createZipEntryFixture('events.jsonl', text, { method: 9 });
  await expect(readEventSegment(unsupported)).rejects.toThrow('Unsupported ZIP compression');
  const mismatch = await createZipEntryFixture('events.jsonl', text, { localMethod: 9 });
  await expect(readEventSegment(mismatch)).rejects.toThrow('Ambiguous archive');
});

it('requires the native decoder after compressing an event segment', async () => {
  const blob = await compressEventSegment(text);
  try {
    vi.stubGlobal('DecompressionStream', undefined);
    await expect(readEventSegment(blob)).rejects.toThrow('DecompressionStream');
  } finally {
    vi.unstubAllGlobals();
  }
  await expect(readEventSegment(blob)).resolves.toBe(text);
});

it('enforces compressed, declared and actual event segment lengths', async () => {
  const oversized = new Blob([new Uint8Array(EVENT_SEGMENT_BYTES + 4097)]);
  await expect(readEventSegment(oversized)).rejects.toThrow('Invalid event archive size');
  const inflated = await createZipEntryFixture('events.jsonl', text, {
    size: EVENT_SEGMENT_BYTES + 1,
  });
  await expect(readEventSegment(inflated)).rejects.toThrow('Invalid event archive');
  const understated = await createZipEntryFixture('events.jsonl', text, { size: 1 });
  await expect(readEventSegment(understated)).rejects.toThrow('exceeds its declared size');
});

it('refuses additional members before opening the event payload', async () => {
  const zip = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
  await zip.add('events.jsonl', new TextReader(text));
  await zip.add('extra.jsonl', new TextReader(text));
  const blob = await zip.close();
  try {
    vi.stubGlobal('DecompressionStream', undefined);
    await expect(readEventSegment(blob)).rejects.toThrow('Invalid event archive');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('rejects invalid rows and archives outside the single segment format', async () => {
  const invalid = await createZipEntryFixture('events.jsonl', '{}');
  await expect(readEventSegment(invalid)).rejects.toThrow('Invalid event row');
  const wrongPath = await createZipEntryFixture('other.jsonl', text);
  await expect(readEventSegment(wrongPath)).rejects.toThrow('Invalid event archive');
  await expect(compressEventSegment(' '.repeat(EVENT_SEGMENT_BYTES + 1))).rejects.toThrow(
    'Event segment exceeds limit'
  );
});
