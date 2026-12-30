import {
  MAX_CATALOG_ROOTS,
  MAX_CATALOG_METADATA_BYTES,
  MAX_CATALOG_MANIFEST_BYTES,
  MAX_CATALOG_HISTORY_ENTRIES,
  MAX_CATALOG_HISTORY_PARTS,
} from '../../composition/persistence/sync-catalog/limits';
import { SyncRemoteError, type SyncRemoteStore } from './remote-store';
import { hashSyncText } from './wire-record';

const MAX_PAGES = 1024;
const MANIFEST_NAME =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}-[a-f0-9]{64}\.json$/u;

/** Fixed scanner failures retain no provider body, credentials or untrusted message. */
export class SyncCatalogError extends Error {
  constructor(
    readonly code:
      | 'invalid-space'
      | 'metadata-limit'
      | 'pagination-cycle'
      | 'unavailable'
      | 'unsupported-format'
      | 'cancelled'
  ) {
    super(code);
    this.name = 'SyncCatalogError';
  }
}

export interface CatalogEntry {
  key: string;
  size: number;
}
export interface CatalogIssue {
  key: string;
  code: 'invalid-key' | 'invalid-manifest';
}

/** The one remote inventory remains visible to all readers. Partition only after
 * checking every page, key, declared size and the complete index budget. */
export async function listCatalogEntries(
  remote: SyncRemoteStore,
  spaceId: string,
  signal: AbortSignal
) {
  if (!spaceId || spaceId.length > 256) throw new SyncCatalogError('invalid-space');
  const prefix = `.sniptale/${hashSyncText(spaceId)}/records/`;
  const encoder = new TextEncoder();
  const invalid: CatalogIssue[] = [];
  const seen = new Map<string, number>();
  const cursors = new Set<string>();
  const parts: CatalogEntry[][] = [[]];
  let keyBytes = 0;
  let metadataBytes = 0;
  let partBytes = 0;
  let cursor: string | undefined;
  let pages = 0;
  for (;;) {
    signal.throwIfAborted();
    if (++pages > MAX_PAGES) throw new SyncCatalogError('metadata-limit');
    let page;
    try {
      page = await remote.list(prefix, { signal, ...(cursor ? { cursor } : {}) });
    } catch (error) {
      if (pages === 1 && error instanceof SyncRemoteError && error.code === 'missing') break;
      throw error;
    }
    for (const { key, size } of page.objects) {
      if (seen.has(key)) {
        if (seen.get(key) !== size) throw new SyncCatalogError('unavailable');
        continue;
      }
      const bytes = encoder.encode(key).byteLength;
      keyBytes += bytes;
      metadataBytes += bytes;
      if (
        keyBytes > MAX_CATALOG_METADATA_BYTES ||
        seen.size >= MAX_CATALOG_HISTORY_ENTRIES ||
        invalid.length >= MAX_CATALOG_ROOTS
      )
        throw new SyncCatalogError('metadata-limit');
      seen.set(key, size);
      if (!key.startsWith(prefix) || !MANIFEST_NAME.test(key.slice(prefix.length))) {
        invalid.push({ key: key.slice(0, 512), code: 'invalid-key' });
        continue;
      }
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_CATALOG_MANIFEST_BYTES) {
        invalid.push({ key, code: 'invalid-manifest' });
        continue;
      }
      if (partBytes + bytes + size > MAX_CATALOG_METADATA_BYTES) {
        if (parts.length >= MAX_CATALOG_HISTORY_PARTS) throw new SyncCatalogError('metadata-limit');
        parts.push([]);
        partBytes = 0;
      }
      metadataBytes += size;
      partBytes += bytes + size;
      parts[parts.length - 1]!.push({ key, size });
    }
    if (page.nextCursor === null) break;
    if (!page.nextCursor || cursors.has(page.nextCursor))
      throw new SyncCatalogError('pagination-cycle');
    cursors.add(page.nextCursor);
    cursor = page.nextCursor;
  }
  signal.throwIfAborted();
  if (invalid.length && metadataBytes > MAX_CATALOG_METADATA_BYTES)
    throw new SyncCatalogError('metadata-limit');
  return { parts, invalid, pages, metadataBytes, seen, partBytes };
}
