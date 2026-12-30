import type { RampFormat } from '../../features/video/review/speed-ramp-storage';
import type { CachedSyncManifest } from '../../composition/persistence/sync-catalog/catalog-cache';
import {
  MAX_CATALOG_ROOTS,
  MAX_CATALOG_METADATA_BYTES,
  MAX_CATALOG_MANIFEST_BYTES,
  MAX_CATALOG_HISTORY_ENTRIES,
  MAX_CATALOG_HISTORY_PARTS,
} from '../../composition/persistence/sync-catalog/limits';
import { projectSyncCatalog, syncCatalogRootKey, type CatalogAttempt } from './catalog-graph';
import { compactCatalogAttempt, expandCatalogAttempt } from './catalog-archive';
import { SyncCatalogError, type CatalogIssue } from './catalog-listing';
import { parseSyncAttemptText } from './wire-record';

const encoder = new TextEncoder();
const charge = (attempt: CatalogAttempt) => encoder.encode(JSON.stringify(attempt)).byteLength;
type CheckedAttempt = Awaited<ReturnType<typeof parseSyncAttemptText>>;
type Graph = ReturnType<typeof projectSyncCatalog>;

/** Coverage is derived from checked keys and bodies, never accepted from a remote index. */
interface CatalogCoverage {
  bytes: number;
  parts: number;
  partBytes: number;
  entries: number;
  indexBytes: number;
  heads: Map<string, number>;
}

export type ScannedCatalog = Graph & {
  pages: number;
  metadataBytes: number;
  invalid: CatalogIssue[];
  coverage?: CatalogCoverage;
};

function catalogAttempt(parsed: CheckedAttempt): CatalogAttempt {
  return {
    operationText: JSON.stringify(parsed.operation),
    operation: parsed.operation,
    recordKey: parsed.recordKey,
    attemptId: parsed.attemptId,
    objects: parsed.objects,
  };
}

function limit(): never {
  throw new SyncCatalogError('metadata-limit');
}

/** Keep immutable physical bytes in Blob storage. The working graph retains bounded causal
 * facts and checked file references for predecessors. Only live heads need full metadata. */
export function createCatalogProjection(spaceId: string, bytes: number, reader?: RampFormat) {
  const segmented = bytes > MAX_CATALOG_METADATA_BYTES;
  // A new physical record can be at most 4 MiB plus its relative key.
  const nearBoundary = bytes >= MAX_CATALOG_METADATA_BYTES - MAX_CATALOG_MANIFEST_BYTES - 2048;
  const attempts: CatalogAttempt[] = [];
  const roots = new Set<string>();
  const costs = new Map<string, number>();
  let indexBytes = 0;
  let parts = 1;
  let partBytes = 0;
  return {
    add(parsed: CheckedAttempt, body?: Blob) {
      const { operation, recordKey } = parsed;
      roots.add(syncCatalogRootKey(operation.rootKind, operation.rootId));
      if (roots.size > MAX_CATALOG_ROOTS || attempts.length >= MAX_CATALOG_HISTORY_ENTRIES) limit();
      const full = catalogAttempt(parsed);
      if (!nearBoundary) {
        attempts.push(full);
        return;
      }
      const raw = body ?? new Blob([parsed.recordText]);
      const size = raw.size + encoder.encode(recordKey).byteLength;
      if (partBytes + size > MAX_CATALOG_METADATA_BYTES) {
        if (++parts > MAX_CATALOG_HISTORY_PARTS) limit();
        partBytes = 0;
      }
      partBytes += size;
      costs.set(operation.operationId, Math.max(size, costs.get(operation.operationId) ?? 0));
      const compact = compactCatalogAttempt(full, raw, parsed.operationSha256);
      indexBytes += charge(compact);
      if (segmented && indexBytes > MAX_CATALOG_METADATA_BYTES) limit();
      attempts.push(segmented ? compact : full);
    },
    async finish(signal?: AbortSignal): Promise<Graph & { coverage?: CatalogCoverage }> {
      const graph = projectSyncCatalog(spaceId, attempts);
      if (!nearBoundary) return graph;
      const heads = new Map<string, number>();
      let headBytes = 0;
      for (const root of graph.roots.values()) {
        for (const id of root.heads) {
          const size = costs.get(id);
          if (!size) throw new SyncCatalogError('unavailable');
          heads.set(id, size);
          headBytes += size;
          if (headBytes > MAX_CATALOG_METADATA_BYTES) limit();
        }
      }
      const coverage = { bytes, parts, partBytes, entries: attempts.length, indexBytes, heads };
      if (!segmented) return { ...graph, coverage };
      const expanded = new Set<string>();
      const visible = attempts.slice();
      for (const [index, item] of attempts.entries()) {
        const id = item.operation.operationId;
        if (!heads.has(id) || expanded.has(id)) continue;
        signal?.throwIfAborted();
        visible[index] = await expandCatalogAttempt(item, spaceId, reader);
        expanded.add(id);
      }
      signal?.throwIfAborted();
      const active = projectSyncCatalog(spaceId, visible);
      for (const id of heads.keys()) {
        if (!active.operations.get(id)?.operationText) throw new SyncCatalogError('unavailable');
      }
      return { ...active, coverage };
    },
  };
}

/** Decode the exact original bytes, preserving a BOM for the canonical wire check. */
export async function catalogRowText(row: CachedSyncManifest) {
  if (row.size < 1 || row.size > MAX_CATALOG_MANIFEST_BYTES) limit();
  if (!row.body) {
    if (
      row.text.length > MAX_CATALOG_MANIFEST_BYTES ||
      encoder.encode(row.text).byteLength !== row.size
    )
      throw new SyncCatalogError('unavailable');
    return row.text;
  }
  if (row.text !== '' || row.body.size !== row.size) throw new SyncCatalogError('unavailable');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
    await row.body.arrayBuffer()
  );
}

/** Rebuild all current and competing heads before exposing any part of an offline snapshot. */
export async function readCatalogHistory(
  spaceId: string,
  rows: readonly CachedSyncManifest[],
  reader?: RampFormat
) {
  const bytes = rows.reduce(
    (sum, row) => sum + encoder.encode(row.manifestKey).byteLength + row.size,
    0
  );
  const projection = createCatalogProjection(spaceId, bytes, reader);
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.manifestKey)) throw new SyncCatalogError('unavailable');
    seen.add(row.manifestKey);
    const parsed = await parseSyncAttemptText(await catalogRowText(row), reader);
    if (parsed.recordKey !== row.manifestKey || parsed.operation.spaceId !== spaceId)
      throw new SyncCatalogError('unavailable');
    projection.add(parsed, row.body);
  }
  const graph = await projection.finish();
  if (graph.pending.length || graph.quarantined.length || graph.invalidOperations.length)
    throw new SyncCatalogError('unavailable');
  return graph;
}

/** Check the proposed head set and the historical index before creating an attempt.
 * An ordinary small snapshot does not need a large-history index. */
export async function assertCatalogAppend(
  catalog: Pick<ScannedCatalog, 'metadataBytes' | 'coverage'> | undefined,
  attempt: { recordKey: string; recordText: string }
) {
  if (!catalog) return;
  const body = new Blob([attempt.recordText]);
  const size = body.size + encoder.encode(attempt.recordKey).byteLength;
  if (catalog.metadataBytes + size <= MAX_CATALOG_METADATA_BYTES) return;
  const coverage = catalog.coverage;
  if (
    !coverage ||
    coverage.bytes !== catalog.metadataBytes ||
    coverage.entries >= MAX_CATALOG_HISTORY_ENTRIES ||
    (coverage.parts >= MAX_CATALOG_HISTORY_PARTS &&
      coverage.partBytes + size > MAX_CATALOG_METADATA_BYTES)
  )
    limit();
  const physical = await parseSyncAttemptText(attempt.recordText);
  if (physical.recordKey !== attempt.recordKey) throw new SyncCatalogError('unavailable');
  const compact = compactCatalogAttempt(catalogAttempt(physical), body, physical.operationSha256);
  if (coverage.indexBytes + charge(compact) > MAX_CATALOG_METADATA_BYTES) limit();
  const { operationId, parents } = physical.operation;
  const heads = new Map(coverage.heads);
  for (const id of parents) heads.delete(id);
  heads.set(operationId, Math.max(size, heads.get(operationId) ?? 0));
  let total = 0;
  for (const bytes of heads.values()) {
    total += bytes;
    if (total > MAX_CATALOG_METADATA_BYTES) limit();
  }
}
