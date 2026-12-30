import { Reader, ZipReader } from '@zip.js/zip.js';
import type { ArchiveEntrySource, ArchiveReader, ArchiveResourceProfile } from './contracts';
import { MAX_MEDIA_ARCHIVE_CENTRAL_DIRECTORY_BYTES } from './contracts';
import { createZipEntry, type CheckedZipEntry } from './entry';
import { assertSafeArchivePath } from './path';
import {
  admitArchiveEntry,
  assertArchiveFileSize,
  assertArchiveTextSize,
  createArchiveBudget,
  normalizeArchiveResourceProfile,
} from './profile';

class BoundedArchiveBlobReader extends Reader<Blob> {
  readonly #blob: Blob;

  constructor(blob: Blob) {
    super(blob);
    this.#blob = blob;
    this.size = blob.size;
  }

  async readUint8Array(offset: number, length: number): Promise<Uint8Array> {
    if (
      !Number.isSafeInteger(offset) ||
      !Number.isSafeInteger(length) ||
      offset < 0 ||
      length < 0 ||
      length > MAX_MEDIA_ARCHIVE_CENTRAL_DIRECTORY_BYTES
    ) {
      throw new Error('Media archive central directory exceeds its byte budget.');
    }
    return new Uint8Array(await this.#blob.slice(offset, offset + length).arrayBuffer());
  }
}

export function createBoundedArchiveBlobReader(file: Blob): Reader<Blob> {
  return new BoundedArchiveBlobReader(file);
}

function createEntrySource(entry: CheckedZipEntry): ArchiveEntrySource {
  return {
    compressedSize: entry.compressedSize,
    crc32: entry.crc32,
    directory: false,
    path: entry.filename,
    size: entry.uncompressedSize,
    pipeTo: entry.pipeTo,
    async text(maxBytes) {
      assertArchiveTextSize(entry.uncompressedSize, maxBytes);
      return entry.text();
    },
  };
}

export async function openArchiveReader(
  file: Blob,
  options: { resourceProfile?: ArchiveResourceProfile } = {}
): Promise<ArchiveReader> {
  const resourceProfile = normalizeArchiveResourceProfile(options.resourceProfile);
  assertArchiveFileSize(file.size, resourceProfile);
  const zip = new ZipReader(createBoundedArchiveBlobReader(file), {
    checkAmbiguity: true,
    strictness: 'strict',
  });
  try {
    const budget = createArchiveBudget();
    const entries = new Map<string, ArchiveEntrySource>();
    const canonicalPaths = new Set<string>();
    for await (const rawEntry of zip.getEntriesGenerator({ checkAmbiguity: true })) {
      if (rawEntry.directory) throw new Error('Media archive directory entries are not supported.');
      assertSafeArchivePath(rawEntry.filename);
      const canonicalPath = rawEntry.filename.toLocaleLowerCase('en-US');
      if (entries.has(rawEntry.filename) || canonicalPaths.has(canonicalPath)) {
        throw new Error(`Duplicate media archive path: ${rawEntry.filename}.`);
      }
      admitArchiveEntry(budget, rawEntry.uncompressedSize, resourceProfile);
      canonicalPaths.add(canonicalPath);
      entries.set(rawEntry.filename, createEntrySource(createZipEntry(file, rawEntry)));
    }
    return {
      entries: () => Array.from(entries.values()),
      entry: (path) => entries.get(path) ?? null,
      close: () => zip.close(),
    };
  } catch (error) {
    await zip.close().catch(() => undefined);
    throw error;
  }
}
