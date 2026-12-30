import { hash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createMediaLibraryEntry } from '../../composition/persistence/projects/index.storage.test-support';
import { scanSyncCatalogSnapshot } from './catalog';
import { parseRootEnvelope } from '../media-hub-backup/v6/codec';
import { createSyncAttempt, hashSyncText } from './wire-record';
import type { SyncRemoteStore } from './remote-store';

const ROOT_COUNT = 10_000;
const ORIGINAL_SIZE = 6 * 1024 * 1024;
const PAGE_SIZE = 64;
const SPACE_HASH = hashSyncText('capacity-space');
const RECORD_PREFIX = `.sniptale/${SPACE_HASH}/records/`;

function attemptId(index: number) {
  return `00000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`;
}

function createMediaOperation(index: number) {
  const sourceId = `source-${index}`;
  const rootId = `project-asset:${sourceId}`;
  const object = {
    objectId: 'sync-object-000001',
    path: '_sniptale/assets/sync-object-000001/original.png',
    filename: 'original.png',
    mimeType: 'image/png',
    size: ORIGINAL_SIZE,
  };
  const operationText = JSON.stringify({
    format: 'sniptale-sync-operation',
    version: 1,
    spaceId: 'capacity-space',
    operationId: `operation-${index}`,
    rootKind: 'media',
    rootId,
    kind: 'edit',
    parents: [],
    dependencies: [],
    envelope: parseRootEnvelope({
      descriptor: {
        rootKind: 'media',
        rootId,
        mediaSubtype: 'library-item',
        metadataPath: 'Metadata/sync-root.json',
        objectCount: 1,
        totalBytes: ORIGINAL_SIZE,
      },
      metadata: {
        entry: createMediaLibraryEntry({
          id: rootId,
          filename: object.filename,
          source: { kind: 'project-asset', projectAssetId: sourceId },
          mimeType: object.mimeType,
          size: object.size,
          workspaceRevision: 0,
          lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 },
        }),
        originalObjectId: object.objectId,
        projectAsset: {
          id: sourceId,
          mimeType: object.mimeType,
          size: object.size,
          createdAt: 1,
        },
      },
      objects: [object],
    }),
    objects: [{ objectId: object.objectId, sha256: 'a'.repeat(64) }],
  });
  return { object, operationText };
}

// Produce version-one inputs with an independent digest. The scanner validates every byte.
function createMediaManifest(index: number) {
  const { object, operationText } = createMediaOperation(index);
  const id = attemptId(index);
  const recordText = JSON.stringify({
    format: 'sniptale-sync-attempt',
    version: 1,
    attemptId: id,
    operationText,
    operationSha256: hash('sha256', operationText),
    objects: [
      {
        objectId: object.objectId,
        remoteKey: `Files/${SPACE_HASH}/${id}/${object.objectId}/${object.filename}`,
      },
    ],
  });
  return { recordKey: `${RECORD_PREFIX}${id}-${hash('sha256', recordText)}.json`, recordText };
}

function createCapacitySeed(count: number) {
  const records = new Map<string, Blob>();
  const cachedManifests = [];
  for (let index = 0; index < count; index++) {
    const manifest = createMediaManifest(index);
    const body = new Blob([manifest.recordText]);
    records.set(manifest.recordKey, body);
    cachedManifests.push({
      manifestKey: manifest.recordKey,
      size: body.size,
      text: manifest.recordText,
    });
  }
  return { records, cachedManifests };
}

type CapacitySeed = ReturnType<typeof createCapacitySeed>;

function createCapacityFixture(seed: CapacitySeed = createCapacitySeed(0)) {
  const records = new Map(seed.records);
  const listing = [...records].map(([key, body]) => ({ key, size: body.size }));
  let reads = 0;
  let pages = 0;
  const remote: SyncRemoteStore = {
    list: async (requestedPrefix, options) => {
      expect(requestedPrefix).toBe(RECORD_PREFIX);
      pages++;
      const offset = options.cursor ? Number(options.cursor) : 0;
      const end = offset + PAGE_SIZE;
      return {
        objects: listing.slice(offset, end),
        prefixes: [],
        nextCursor: end < listing.length ? String(end) : null,
      };
    },
    read: async (key) => {
      if (!key.startsWith(RECORD_PREFIX)) throw new Error('Catalog requested original bytes.');
      const body = records.get(key);
      if (!body) throw new Error('Catalog requested bytes outside the manifest inventory.');
      reads++;
      return body.stream();
    },
    stat: async () => {
      throw new Error('Catalog must not stat original bytes.');
    },
    write: async () => {
      throw new Error('Catalog must not write.');
    },
  };
  return { remote, records, listing, reads: () => reads, pages: () => pages };
}

async function checkCatalogReads(seed: CapacitySeed, count: number) {
  expect(seed.records.size).toBe(count);
  if (count > 0) {
    const index = count - 1;
    const { recordKey, recordText } = await createSyncAttempt(
      createMediaOperation(index).operationText,
      attemptId(index)
    );
    expect(seed.cachedManifests[index]).toMatchObject({ manifestKey: recordKey, text: recordText });
  }
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const fixture = createCapacityFixture(seed);
  const { remote } = fixture;
  const signal = new AbortController().signal;
  const cold = await scanSyncCatalogSnapshot(remote, 'capacity-space', signal);
  expect(cold.catalog.roots.size).toBe(count);
  expect(cold.catalog.operations.size).toBe(count);
  expect(cold.catalog.invalid).toEqual([]);
  expect(cold.catalog.pending).toEqual([]);
  expect(cold.catalog.quarantined).toEqual([]);
  expect(
    [...cold.catalog.roots.values()].every(
      (root) => !root.deleted && !root.conflict && !root.blocked && root.heads.length === 1
    )
  ).toBe(true);
  expect(cold.manifests).toEqual(seed.cachedManifests);
  expect(cold.catalog.metadataBytes).toBe(
    fixture.listing.reduce((sum, { key, size }) => sum + key.length + size, 0)
  );
  expect(fixture.reads()).toBe(count);
  expect(fixture.pages()).toBe(pages);
  const warm = await scanSyncCatalogSnapshot(remote, 'capacity-space', signal, cold.manifests);
  expect([...warm.catalog.roots]).toEqual([...cold.catalog.roots]);
  expect(warm.manifests).toEqual(cold.manifests);
  expect(warm.catalog.metadataBytes).toBe(cold.catalog.metadataBytes);
  expect(fixture.reads()).toBe(count);
  expect(fixture.pages()).toBe(2 * pages);
}

it.each([0, 1, 63, 64, 65, 129])('paginates and reuses %i cached roots', async (count) => {
  await checkCatalogReads(createCapacitySeed(count), count);
});

describe('catalog root limit', () => {
  let seed: CapacitySeed;
  beforeAll(() => {
    seed = createCapacitySeed(ROOT_COUNT);
  }, 60_000);

  it('scans and revalidates 10000 live roots without fetching their 50 GiB of original bytes', async () => {
    expect(ROOT_COUNT * ORIGINAL_SIZE).toBeGreaterThan(50 * 1024 ** 3);
    await checkCatalogReads(seed, ROOT_COUNT);
  }, 60_000);

  it('refuses a new root beyond 10000 and retains all checked cache entries', async () => {
    const fixture = createCapacityFixture(seed);
    const { remote, listing } = fixture;
    const cached = seed.cachedManifests.map((row) => ({ ...row }));
    const signal = new AbortController().signal;
    const overflow = await createSyncAttempt(
      createMediaOperation(ROOT_COUNT).operationText,
      attemptId(ROOT_COUNT)
    );
    const body = new Blob([overflow.recordText]);
    fixture.records.set(overflow.recordKey, body);
    listing.push({ key: overflow.recordKey, size: body.size });
    await expect(
      scanSyncCatalogSnapshot(remote, 'capacity-space', signal, cached)
    ).rejects.toMatchObject({ code: 'metadata-limit' });
    expect(fixture.reads()).toBe(1);
    expect(cached).toEqual(seed.cachedManifests);
  }, 60_000);
});

it('reads 9999, 10000 and 10001 attempts for one root and retains concurrent heads', async () => {
  const cached: CapacitySeed['cachedManifests'] = [];
  let previous = '';
  for (let index = 0; index < ROOT_COUNT; index++) {
    const operationId = `change-${index}`;
    const physical = await createSyncAttempt(
      JSON.stringify({
        format: 'sniptale-sync-operation',
        version: 1,
        spaceId: 'capacity-space',
        operationId,
        rootKind: 'video-project',
        rootId: 'single-project',
        kind: 'delete',
        parents: previous ? [previous] : [],
        dependencies: [],
        envelope: null,
        objects: [],
      }),
      attemptId(index)
    );
    cached.push({
      manifestKey: physical.recordKey,
      size: new Blob([physical.recordText]).size,
      text: physical.recordText,
    });
    previous = operationId;
  }
  const last = cached.at(-1)!;
  const duplicate = await createSyncAttempt(
    (JSON.parse(last.text) as { operationText: string }).operationText,
    '00000000-0000-0000-0000-999999999999'
  );
  cached.push({
    manifestKey: duplicate.recordKey,
    size: new Blob([duplicate.recordText]).size,
    text: duplicate.recordText,
  });
  const fixture = createCapacityFixture();
  const scan = (length: number) => {
    const rows = cached.slice(0, length);
    fixture.listing.splice(
      0,
      fixture.listing.length,
      ...rows.map(({ manifestKey, size }) => ({
        key: manifestKey,
        size,
      }))
    );
    return scanSyncCatalogSnapshot(
      fixture.remote,
      'capacity-space',
      new AbortController().signal,
      rows
    );
  };
  for (const length of [9999, 10000, 10001]) {
    const { catalog, manifests } = await scan(length);
    expect(manifests).toHaveLength(length);
    expect(catalog.roots.size).toBe(1);
    expect([...catalog.roots.values()][0]?.heads).toEqual([
      `change-${Math.min(length, 10000) - 1}`,
    ]);
    if (length === 10001) expect(catalog.operations.get(previous)?.attempts).toHaveLength(2);
  }
  const branch = await createSyncAttempt(
    JSON.stringify({
      format: 'sniptale-sync-operation',
      version: 1,
      spaceId: 'capacity-space',
      operationId: 'concurrent',
      rootKind: 'video-project',
      rootId: 'single-project',
      kind: 'delete',
      parents: ['change-9998'],
      dependencies: [],
      envelope: null,
      objects: [],
    }),
    '00000000-0000-0000-0000-999999999998'
  );
  cached.push({
    manifestKey: branch.recordKey,
    size: new Blob([branch.recordText]).size,
    text: branch.recordText,
  });
  const { catalog } = await scan(cached.length);
  expect([...catalog.roots.values()][0]).toMatchObject({
    conflict: true,
    heads: ['change-9999', 'concurrent'],
  });
  expect(fixture.reads()).toBe(0);
}, 60_000);
