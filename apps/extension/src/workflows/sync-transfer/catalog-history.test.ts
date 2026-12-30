import { expect, it } from 'vitest';
import type { CachedSyncManifest } from '../../composition/persistence/sync-catalog/catalog-cache';
import { MAX_CATALOG_METADATA_BYTES } from '../../composition/persistence/sync-catalog/limits';
import { scanSyncCatalogSnapshot } from './catalog';
import { assertCatalogAppend, readCatalogHistory } from './catalog-history';
import { mediaEnvelope } from './incoming.test-support';
import type { SyncRemoteStore } from './remote-store';
import { createSyncAttempt } from './wire-record';

function revision(n: number, parent: string | null, padding = 0) {
  const { entry, envelope } = mediaEnvelope();
  // Each quote occupies four bytes after the two canonical JSON encodings.
  const label = '"'.repeat(Math.floor(padding / 4)) + 't'.repeat((padding % 4) + 1);
  const operationText = JSON.stringify({
    format: 'sniptale-sync-operation',
    version: 1,
    spaceId: 'space',
    operationId: 'v' + n,
    rootKind: 'media',
    rootId: entry.id,
    kind: 'edit',
    parents: parent ? [parent] : [],
    dependencies: [],
    envelope: {
      ...envelope,
      metadata: {
        entry: { ...entry, tags: [label] },
        originalObjectId: 'original',
        projectAsset: { id: 'source', mimeType: 'image/png', size: 3, createdAt: 1 },
      },
    },
    objects: [{ objectId: 'original', sha256: 'a'.repeat(64) }],
  });
  return createSyncAttempt(operationText, '00000000-0000-0000-0000-' + String(n).padStart(12, '0'));
}

function store(bodies: Map<string, Blob>) {
  const reads: string[] = [];
  const remote: SyncRemoteStore = {
    async list() {
      return {
        objects: [...bodies].map(([key, body]) => ({ key, size: body.size })),
        prefixes: [],
        nextCursor: null,
      };
    },
    async read(key) {
      const body = bodies.get(key);
      if (!body) throw new Error('Unlisted catalog entry or unexpected media read.');
      reads.push(key);
      return body.stream();
    },
    async stat() {
      throw new Error('Unexpected original stat.');
    },
    async write() {
      throw new Error('Catalog refresh cannot publish to the server.');
    },
  };
  return { remote, reads };
}

it('resumes across 64 MiB, rechecks another writer and recovers every branch without media reads', async () => {
  const bodies = new Map<string, Blob>();
  let total = 0;
  let previous: string | null = null;
  let count = 0;
  // A single real logical lifetime. Vary only metadata, never download the referenced image.
  while (total < MAX_CATALOG_METADATA_BYTES) {
    const n = ++count;
    const base = await revision(n, previous);
    const remaining =
      MAX_CATALOG_METADATA_BYTES - total - base.recordKey.length - new Blob([base.recordText]).size;
    const padding = remaining > 1800 * 1024 ? Math.min(1800 * 1024, remaining - 4096) : remaining;
    const record = await revision(n, previous, padding);
    const blob = new Blob([record.recordText]);
    bodies.set(record.recordKey, blob);
    total += record.recordKey.length + blob.size;
    previous = 'v' + n;
  }
  expect(total).toBe(MAX_CATALOG_METADATA_BYTES);
  const oldHead = previous!;
  const left = await revision(++count, oldHead);
  const right = await revision(++count, oldHead);
  const leftId = 'v' + (count - 1);
  const rightId = 'v' + count;
  bodies.set(left.recordKey, new Blob([left.recordText]));
  const { remote, reads } = store(bodies);
  let draft: readonly CachedSyncManifest[] = [];
  const interrupted = new AbortController();
  await expect(
    scanSyncCatalogSnapshot(remote, 'space', interrupted.signal, [], {
      async checkpoint(rows) {
        draft = rows.slice();
        interrupted.abort();
      },
    })
  ).rejects.toThrow();
  expect(draft.length).toBe(count - 2);
  expect(reads).not.toContain(left.recordKey);
  reads.length = 0;
  const signal = new AbortController().signal;
  const resumed = await scanSyncCatalogSnapshot(remote, 'space', signal, [], {
    async resume() {
      return draft;
    },
    async checkpoint() {
      bodies.set(right.recordKey, new Blob([right.recordText]));
    },
  });
  expect(reads).toEqual([left.recordKey, right.recordKey]);
  expect(resumed.catalog.metadataBytes).toBeGreaterThan(MAX_CATALOG_METADATA_BYTES);
  expect(resumed.catalog.coverage?.parts).toBe(2);
  expect(resumed.manifests).toHaveLength(count);
  expect(resumed.manifests.every((row) => !row.text && row.body?.size === row.size)).toBe(true);
  expect(resumed.catalog.operations.get(oldHead)?.operationText).toBe('');
  for (const id of [leftId, rightId]) {
    expect(resumed.catalog.operations.get(id)?.operation.envelope?.objects[0]?.filename).toBe(
      'original.png'
    );
  }
  const offline = await readCatalogHistory('space', resumed.manifests);
  expect([...offline.roots.values()]).toMatchObject([
    { conflict: true, heads: [leftId, rightId].sort() },
  ]);
  expect(offline.operations.size).toBe(count);
  const successor = await revision(++count, leftId);
  await assertCatalogAppend(resumed.catalog, successor);
  bodies.set(successor.recordKey, new Blob([successor.recordText]));
  reads.length = 0;
  const checked = await scanSyncCatalogSnapshot(remote, 'space', signal, resumed.manifests);
  expect(reads).toEqual([successor.recordKey]);
  expect([...checked.catalog.roots.values()]).toMatchObject([
    { conflict: true, heads: [rightId, 'v' + count].sort() },
  ]);
}, 60000);
