import type { RampFormat } from '../../features/video/review/speed-ramp-storage';
import type { CachedSyncManifest } from '../../composition/persistence/sync-catalog/catalog-cache';
import {
  MAX_CATALOG_ROOTS,
  MAX_CATALOG_METADATA_BYTES,
  MAX_CATALOG_HISTORY_ENTRIES,
  MAX_CATALOG_MANIFEST_BYTES,
} from '../../composition/persistence/sync-catalog/limits';
import { catalogRowText, createCatalogProjection, type ScannedCatalog } from './catalog-history';
import { listCatalogEntries, SyncCatalogError, type CatalogEntry } from './catalog-listing';
import type { SyncRemoteStore } from './remote-store';
import {
  hashSyncRecordText,
  parseSyncAttemptText,
  UnsupportedSyncVersionError,
} from './wire-record';
export { SyncCatalogError } from './catalog-listing';

class InvalidManifestError extends Error {}

async function readMetadata(
  remote: SyncRemoteStore,
  key: string,
  size: number,
  budget: { bytes: number },
  signal: AbortSignal
) {
  const stream = await remote.read(key, signal);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  try {
    await stream.pipeTo(
      new WritableStream<Uint8Array>({
        write(chunk) {
          bytes += chunk.byteLength;
          budget.bytes += chunk.byteLength;
          if (budget.bytes > MAX_CATALOG_METADATA_BYTES)
            throw new SyncCatalogError('metadata-limit');
          if (bytes > size || bytes > MAX_CATALOG_MANIFEST_BYTES) throw new InvalidManifestError();
          chunks.push(new Uint8Array(chunk));
        },
      }),
      { signal }
    );
  } catch (error) {
    if (signal.aborted) throw new SyncCatalogError('cancelled');
    if (error instanceof SyncCatalogError || error instanceof InvalidManifestError) throw error;
    throw new SyncCatalogError('unavailable');
  }
  if (bytes !== size) throw new InvalidManifestError();
  const payload = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    payload.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    // Preserve a BOM so exact-byte hashing and canonical JSON cannot silently strip it.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(payload);
  } catch {
    throw new InvalidManifestError();
  }
}

export async function checkedSyncCatalogManifest(
  text: string,
  key: string,
  spaceId: string,
  reader?: RampFormat
) {
  try {
    const parsed = await parseSyncAttemptText(text, reader);
    if (parsed.recordKey !== key || parsed.operation.spaceId !== spaceId)
      throw new InvalidManifestError();
    return parsed;
  } catch (error) {
    // A future version can block publication only when its immutable record digest matches.
    if (
      error instanceof UnsupportedSyncVersionError &&
      key.endsWith(`-${await hashSyncRecordText(text)}.json`)
    )
      throw new SyncCatalogError('unsupported-format');
    throw new InvalidManifestError();
  }
}

/** Complete bounded metadata enumeration without native persistence or media reads. */
export async function scanSyncCatalog(
  remote: SyncRemoteStore,
  spaceId: string,
  signal: AbortSignal,
  options: { cachedManifests?: readonly CachedSyncManifest[]; reader?: RampFormat } = {}
) {
  return (
    await scanCatalog(remote, spaceId, signal, options.cachedManifests ?? [], {}, options.reader)
  ).catalog;
}

interface CatalogProgress {
  resume?(): Promise<readonly CachedSyncManifest[]>;
  checkpoint?(rows: readonly CachedSyncManifest[]): Promise<void>;
}

async function checkedEntry(
  remote: SyncRemoteStore,
  item: CatalogEntry,
  spaceId: string,
  row: CachedSyncManifest | undefined,
  budget: { bytes: number },
  signal: AbortSignal,
  reader?: RampFormat
) {
  if (row?.size === item.size) {
    try {
      const text = await catalogRowText(row);
      const parsed = await checkedSyncCatalogManifest(text, item.key, spaceId, reader);
      budget.bytes += item.size;
      if (budget.bytes > MAX_CATALOG_METADATA_BYTES) throw new SyncCatalogError('metadata-limit');
      return { parsed, cachedBody: row.body };
    } catch (error) {
      // Neither a damaged draft nor a corrupt cache entry has authority over a remote record.
      if (error instanceof SyncCatalogError && error.code === 'metadata-limit') throw error;
    }
  }
  signal.throwIfAborted();
  const text = await readMetadata(remote, item.key, item.size, budget, signal);
  return {
    parsed: await checkedSyncCatalogManifest(text, item.key, spaceId, reader),
    cachedBody: undefined,
  };
}

/** Raw checked manifests accompany only a complete scan. No partial graph is exposed. */
export async function scanSyncCatalogSnapshot(
  remote: SyncRemoteStore,
  spaceId: string,
  signal: AbortSignal,
  cachedManifests: readonly CachedSyncManifest[] = [],
  progress: CatalogProgress = {}
) {
  return scanCatalog(remote, spaceId, signal, cachedManifests, progress);
}

async function scanCatalog(
  remote: SyncRemoteStore,
  spaceId: string,
  signal: AbortSignal,
  cachedManifests: readonly CachedSyncManifest[],
  progress: CatalogProgress,
  reader?: RampFormat
): Promise<{ catalog: ScannedCatalog; manifests: CachedSyncManifest[] }> {
  const cached = new Map<string, CachedSyncManifest>();
  for (const entry of cachedManifests.slice(0, MAX_CATALOG_HISTORY_ENTRIES)) {
    cached.set(entry.manifestKey, { ...entry });
  }
  let listing = await listCatalogEntries(remote, spaceId, signal);
  const segmented = listing.parts.length > 1;
  if (segmented && progress.resume) {
    const drafts = await progress.resume();
    for (const entry of drafts.slice(0, MAX_CATALOG_HISTORY_ENTRIES)) {
      if (!cached.has(entry.manifestKey) && listing.seen.get(entry.manifestKey) === entry.size)
        cached.set(entry.manifestKey, { ...entry });
    }
  }
  const projection = createCatalogProjection(spaceId, listing.metadataBytes, reader);
  const manifests: CachedSyncManifest[] = [];
  const verified = new Set<string>();
  const invalid = listing.invalid.slice();
  let pages = listing.pages;
  // Reread the unmodified remote namespace after a long scan. Append-only changes may
  // cross part boundaries. Reuse only keys whose exact immutable body was checked here.
  for (let pass = 0; ; pass++) {
    for (const [index, part] of listing.parts.entries()) {
      const budget = { bytes: 0 };
      for (const item of part) {
        signal.throwIfAborted();
        if (verified.has(item.key)) continue;
        if (invalid.length >= MAX_CATALOG_ROOTS) throw new SyncCatalogError('metadata-limit');
        budget.bytes += item.key.length; // Canonical record keys contain ASCII only.
        try {
          const { parsed, cachedBody } = await checkedEntry(
            remote,
            item,
            spaceId,
            cached.get(item.key),
            budget,
            signal,
            reader
          );
          signal.throwIfAborted();
          const body = segmented ? (cachedBody ?? new Blob([parsed.recordText])) : undefined;
          projection.add(parsed, body);
          manifests.push({
            manifestKey: item.key,
            size: item.size,
            ...(body ? { text: '', body } : { text: parsed.recordText }),
          });
          verified.add(item.key);
        } catch (error) {
          if (!(error instanceof InvalidManifestError)) throw error;
          invalid.push({ key: item.key, code: 'invalid-manifest' });
        }
      }
      // A draft covers the entire prefix. Geometric checkpoints keep the cost of
      // rewriting previously verified parts linear even on a long initial scan.
      const completed = index + 1;
      if (
        segmented &&
        !invalid.length &&
        completed < listing.parts.length &&
        pass === 0 &&
        ((completed & index) === 0 || completed + 1 === listing.parts.length)
      )
        await progress.checkpoint?.(manifests);
    }
    signal.throwIfAborted();
    const graph = await projection.finish(signal);
    signal.throwIfAborted();
    if (graph.coverage) graph.coverage.bytes = listing.metadataBytes;
    const result = {
      catalog: { ...graph, invalid, metadataBytes: listing.metadataBytes, pages },
      manifests,
    };
    if (!segmented || invalid.length) return result;
    const fresh = await listCatalogEntries(remote, spaceId, signal);
    pages += fresh.pages;
    for (const [key, size] of listing.seen) {
      if (fresh.seen.get(key) !== size) throw new SyncCatalogError('unavailable');
    }
    if (fresh.seen.size === listing.seen.size) {
      result.catalog.pages = pages;
      return result;
    }
    if (pass >= 2) throw new SyncCatalogError('unavailable');
    listing = fresh;
  }
}
