import './fake-indexed-db.test-support';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  DB_NAME,
  DB_VERSION,
  EXPECTED_INDEXES,
  EXPECTED_STORES,
  MEDIA_LIBRARY_STORE,
  SCHEMA_CONTRACTS_STORE,
  STORE_NAME,
  SYNC_CAPTURE_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
} from './core.stores.ts';
import { betaV72Fixture } from './fixtures/beta-v72';
import { betaV73Fixture } from './fixtures/beta-v73';
import {
  CURRENT_SCHEMA_CONTRACTS,
  DATABASE_MIGRATIONS,
  buildDatabaseMigrationPlan,
} from './schema-contracts.ts';
import { executeDatabaseUpgrade, handleDatabaseUpgrade } from './upgrade/core.ts';

const SEEDED_STORES = [
  STORE_NAME,
  MEDIA_LIBRARY_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  SYNC_CAPTURE_STORE,
] as const;

type SeededStoreName = (typeof SEEDED_STORES)[number];

const SEEDED_RECORDS: Readonly<Record<SeededStoreName, readonly Record<string, unknown>[]>> = {
  [STORE_NAME]: [
    {
      id: 'style-source-rec',
      assetId: 'style-source-asset',
      createdAt: 1000,
      filename: 'style-source.webm',
      lifecycle: { savedAt: 1000, storageClass: 'library', updatedAt: 1000 },
      mimeType: 'video/webm',
      size: 24,
    },
  ],
  [MEDIA_LIBRARY_STORE]: [
    {
      id: 'recording:style-source-rec',
      kind: 'recording',
      createdAt: 1000,
      updatedAt: 1000,
      duration: 6,
      width: 1280,
      height: 720,
      filename: 'style-source.webm',
      originalFilename: 'style-source.webm',
      mimeType: 'video/webm',
      size: 24,
      source: { kind: 'recording', recordingId: 'style-source-rec' },
      sourceFavicon: null,
      sourceTitle: 'Style source',
      sourceUrl: 'https://example.test/style-source',
      tags: ['style-fence'],
    },
  ],
  [ASSET_REFS_STORE]: [
    {
      assetId: 'style-source-asset',
      createdAt: 1000,
      location: { kind: 'opfs', objectKey: 'objects/style-source-asset' },
      mimeType: 'video/webm',
      sha256: null,
      size: 24,
    },
  ],
  [ASSET_OWNERS_STORE]: [
    {
      assetId: 'style-source-asset',
      ownerKind: 'recording',
      ownerId: 'style-source-rec',
      role: 'body',
    },
  ],
  [VIDEO_WORKSPACES_STORE]: [
    {
      aggregateId: 'recording:style-source-rec',
      formatVersion: 5,
      revision: 3,
      cursor: 1,
      historyStart: 0,
      historyLength: 1,
      createdAt: 1000,
      updatedAt: 2000,
      sourceAssetId: 'style-source-asset',
      source: { duration: 6, width: 1280, height: 720, mimeType: 'video/webm', size: 24 },
      usageReferenceKeys: ['asset:style-source-asset'],
      project: {
        name: 'Retained source style project',
        lifecycle: { savedAt: 1000, storageClass: 'library', updatedAt: 2000 },
      },
    },
  ],
  [VIDEO_WORKSPACE_HISTORY_STORE]: [
    {
      aggregateId: 'recording:style-source-rec',
      ordinal: 0,
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: { schemaVersion: 36 },
      },
      ui: { panel: 'style' },
    },
    {
      aggregateId: 'recording:style-source-rec',
      ordinal: 1,
      operation: {
        id: 'op-retained-1',
        at: 1500,
        target: 'annotation',
        before: null,
        after: { id: 'note-1', text: 'Retained note', anchor: { kind: 'point', time: 1 } },
      },
    },
  ],
  [VIDEO_WORKSPACE_DRAFTS_STORE]: [
    {
      aggregateId: 'recording:style-source-rec',
      updatedAt: 2100,
      draftRevision: 3,
      note: 'Retained recovery draft',
    },
  ],
  [SYNC_CAPTURE_STORE]: [
    {
      key: '["change","legacy-inline-review"]',
      kind: 'captured-change',
      rootKey: '["space","video-review","recording:style-source-rec"]',
      createdAt: 2200,
      operationId: 'legacy-inline-review',
    },
  ],
};

const openedDatabases = new Set<IDBPDatabase>();
let estimateMock: ReturnType<typeof vi.fn>;

function installFakeStorage(quota = 16 * 1024 * 1024, usage = 0): void {
  estimateMock = vi.fn(async () => ({ quota, usage }));
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.stubGlobal('navigator', {
    storage: {
      estimate: estimateMock,
      persist: vi.fn(async () => true),
    },
  });
}

async function seedDatabase72(): Promise<void> {
  const db = await openDB(DB_NAME, 72, {
    upgrade(database, oldVersion, newVersion, transaction) {
      handleDatabaseUpgrade(database, oldVersion, newVersion, transaction);
      const contracts = transaction.objectStore(SCHEMA_CONTRACTS_STORE);
      for (const [domainId, schemaVersion] of Object.entries(betaV72Fixture.domainVersions)) {
        void contracts.put({ domainId, schemaVersion });
      }
    },
  });
  try {
    const tx = db.transaction([...SEEDED_STORES], 'readwrite');
    for (const storeName of SEEDED_STORES) {
      const store = tx.objectStore(storeName);
      for (const record of SEEDED_RECORDS[storeName]) {
        await store.put(structuredClone(record));
      }
    }
    await tx.done;
  } finally {
    db.close();
  }
}

async function readDatabaseSnapshot() {
  const db = await openDB(DB_NAME);
  try {
    const contracts = await db.getAll(SCHEMA_CONTRACTS_STORE);
    const stores: Record<SeededStoreName, readonly unknown[]> = {
      [STORE_NAME]: await db.getAll(STORE_NAME),
      [MEDIA_LIBRARY_STORE]: await db.getAll(MEDIA_LIBRARY_STORE),
      [ASSET_REFS_STORE]: await db.getAll(ASSET_REFS_STORE),
      [ASSET_OWNERS_STORE]: await db.getAll(ASSET_OWNERS_STORE),
      [VIDEO_WORKSPACES_STORE]: await db.getAll(VIDEO_WORKSPACES_STORE),
      [VIDEO_WORKSPACE_HISTORY_STORE]: await db.getAll(VIDEO_WORKSPACE_HISTORY_STORE),
      [VIDEO_WORKSPACE_DRAFTS_STORE]: await db.getAll(VIDEO_WORKSPACE_DRAFTS_STORE),
      [SYNC_CAPTURE_STORE]: await db.getAll(SYNC_CAPTURE_STORE),
    };
    return {
      version: db.version,
      storeNames: Array.from(db.objectStoreNames).sort(),
      contracts,
      stores,
      serialized: JSON.stringify(stores),
    };
  } finally {
    db.close();
  }
}

async function loadFreshCore() {
  vi.resetModules();
  return import('./core');
}

async function loadFreshAdmission() {
  vi.resetModules();
  return import('./admission');
}

beforeEach(() => {
  vi.clearAllMocks();
  installFakeStorage();
});

afterEach(() => {
  for (const db of openedDatabases) {
    db.close();
  }
  openedDatabases.clear();
  vi.doUnmock('./core.stores.ts');
  vi.resetModules();
  vi.unstubAllGlobals();
});

describe('source style DB 72 to 73 admission fence', () => {
  it('retains DB 72 after blocked quota or aborted upgrade and succeeds on retry', async () => {
    await seedDatabase72();
    const before = await readDatabaseSnapshot();
    expect(before.version).toBe(72);
    expect(before.contracts).toContainEqual({ domainId: 'mediaLibrary', schemaVersion: 46 });

    estimateMock.mockResolvedValueOnce({ quota: 1024, usage: 1024 });
    const blockedAdmission = await loadFreshAdmission();
    await expect(blockedAdmission.inspectDatabaseAdmission()).resolves.toMatchObject({
      availableBytes: 0,
      databaseVersion: 72,
      requiredBytes: 64 * 1024,
      status: 'insufficient-space',
      targetDatabaseVersion: DB_VERSION,
    });

    estimateMock.mockResolvedValueOnce({ quota: 1024, usage: 1024 });
    const blockedCore = await loadFreshCore();
    await expect(blockedCore.initDB()).rejects.toMatchObject({
      admission: {
        databaseVersion: 72,
        status: 'insufficient-space',
        targetDatabaseVersion: DB_VERSION,
      },
    });
    const afterQuotaBlock = await readDatabaseSnapshot();
    expect(afterQuotaBlock.version).toBe(72);
    expect(afterQuotaBlock.contracts).toContainEqual({
      domainId: 'mediaLibrary',
      schemaVersion: 46,
    });
    expect(afterQuotaBlock.serialized).toBe(before.serialized);

    const migration72 = DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 72)!;
    const failingMigration = {
      ...migration72,
      validate() {
        throw new Error('Simulated DB 73 upgrade interruption.');
      },
    };
    await expect(
      openDB(DB_NAME, DB_VERSION, {
        upgrade(database, oldVersion, newVersion, transaction) {
          executeDatabaseUpgrade(database, oldVersion, newVersion, transaction, [failingMigration]);
        },
      })
    ).rejects.toThrow();

    const afterAbort = await readDatabaseSnapshot();
    expect(afterAbort.version).toBe(72);
    expect(afterAbort.contracts).toContainEqual({ domainId: 'mediaLibrary', schemaVersion: 46 });
    expect(afterAbort.contracts).not.toContainEqual({
      domainId: 'mediaLibrary',
      schemaVersion: 47,
    });
    expect(afterAbort.serialized).toBe(before.serialized);

    const readyCore = await loadFreshCore();
    const [firstOpen, secondOpen] = await Promise.all([readyCore.initDB(), readyCore.initDB()]);
    openedDatabases.add(firstOpen);
    expect(firstOpen).toBe(secondOpen);
    expect(firstOpen.version).toBe(DB_VERSION);

    const afterRetry = await readDatabaseSnapshot();
    expect(afterRetry.version).toBe(73);
    expect(afterRetry.storeNames).toEqual([...EXPECTED_STORES].sort());
    expect(afterRetry.contracts).toEqual(expect.arrayContaining([...CURRENT_SCHEMA_CONTRACTS]));
    expect(afterRetry.contracts).toHaveLength(CURRENT_SCHEMA_CONTRACTS.length);
    expect(afterRetry.contracts).toContainEqual({ domainId: 'mediaLibrary', schemaVersion: 47 });
    expect(afterRetry.serialized).toBe(before.serialized);
    expect(afterRetry.stores).toEqual(before.stores);

    const readyAdmission = await loadFreshAdmission();
    await expect(readyAdmission.inspectDatabaseAdmission()).resolves.toEqual({
      databaseVersion: 73,
      status: 'ready',
    });
  });

  it('causes a prior DB 72 reader to refuse DB 73 before mutation or restore', async () => {
    await seedDatabase72();
    const before = await readDatabaseSnapshot();
    const currentCore = await loadFreshCore();
    const upgraded = await currentCore.initDB();
    openedDatabases.add(upgraded);
    upgraded.close();
    openedDatabases.delete(upgraded);

    vi.resetModules();
    vi.doMock('./core.stores.ts', async (importOriginal) => ({
      ...(await importOriginal<typeof import('./core.stores.ts')>()),
      DB_VERSION: 72,
    }));
    const legacyAdmission = await import('./admission');
    const legacyCore = await import('./core');

    await expect(legacyAdmission.inspectDatabaseAdmission()).resolves.toEqual({
      databaseVersion: 73,
      reason: 'future-version',
      status: 'unsupported-version',
      targetDatabaseVersion: 72,
    });
    await expect(legacyCore.initDB()).rejects.toMatchObject({
      admission: {
        databaseVersion: 73,
        reason: 'future-version',
        status: 'unsupported-version',
        targetDatabaseVersion: 72,
      },
    });
    expect(buildDatabaseMigrationPlan(73, 72)).toBeNull();

    const afterLegacyRefusal = await readDatabaseSnapshot();
    expect(afterLegacyRefusal.version).toBe(73);
    expect(afterLegacyRefusal.contracts).toContainEqual({
      domainId: 'mediaLibrary',
      schemaVersion: 47,
    });
    expect(afterLegacyRefusal.serialized).toBe(before.serialized);
  });

  it('pins beta v73 fixture metadata to additive mediaLibrary 47 without rewrites', () => {
    expect(DB_VERSION).toBe(73);
    expect(betaV73Fixture.databaseVersion).toBe(73);
    expect(betaV73Fixture.stores).toEqual(EXPECTED_STORES);
    expect(betaV73Fixture.indexes).toEqual(EXPECTED_INDEXES);
    expect(betaV73Fixture.records).toEqual(betaV72Fixture.records);
    expect(betaV73Fixture.opfsObjects).toEqual(betaV72Fixture.opfsObjects);
    expect(betaV73Fixture.domainVersions).toEqual({
      ...betaV72Fixture.domainVersions,
      mediaLibrary: 47,
    });
    expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 72)).toMatchObject({
      backupCoverage: 'none',
      risk: 'additive',
      fromDatabaseVersion: 72,
      toDatabaseVersion: 73,
      stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
      domainVersions: [{ domainId: 'mediaLibrary', from: 46, to: 47 }],
    });
  });
});
